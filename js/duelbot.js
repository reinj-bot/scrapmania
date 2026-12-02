'use strict';
// PLAY VS BOT: an offline 1v1 duel against GLITCH, a robot pilot with its own look.
// It plugs into js/duel.js as the Rival: nothing goes over the internet; the bot's game logic
// lives here (walk, take cover, shoot, grab medkits) and its hits call Duel.takeHit directly.

const BOT_LEVELS = {
  easy:   { label: 'EASY',   speed: 2.8, reaction: 0.7,  aim: 0.22, fireMult: 1.35 },
  normal: { label: 'NORMAL', speed: 3.4, reaction: 0.45, aim: 0.36, fireMult: 1 },
  hard:   { label: 'HARD',   speed: 3.9, reaction: 0.25, aim: 0.52, fireMult: 0.8 },
};
// the bot's guns: damage is what reaches you (already halved like player-vs-player)
const BOT_GUNS = {
  ar:      { cooldown: 0.16, damage: 6 },
  shotgun: { cooldown: 0.95, damage: 26 },
  plasma:  { cooldown: 1.1,  damage: 16, speed: 11 }, // a real bolt you can dodge
};

class DuelBot extends Rival {
  constructor(x, y, game) {
    super(x, y, game);
    this.lv = BOT_LEVELS[Duel.opts.bot] || BOT_LEVELS.normal;
    this.reset();
  }

  reset() {
    this.hp = CONFIG.PLAYER_MAX_HP;
    this.armor = Duel.rules ? Duel.rules.armor : 0;
    this.fireT = 1;
    this.seenT = 0;            // how long it has seen you (it needs a moment to react)
    this.strafeT = 0;
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.stuckT = 0;
  }

  update(dt, game) {
    this.animTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    if (this.dead || Duel.result) { this.moving = 0; return; }
    const p = game.player;
    const dx = p.x - this.x, dy = p.y - this.y, dist = Math.hypot(dx, dy) || 0.01;
    const sees = p.alive && dist < 20 && Level.hasLOS(this.x, this.y, p.x, p.y);
    this.seenT = sees ? this.seenT + dt : 0;

    // where to go: a medkit when hurt, otherwise you
    let mx = 0, my = 0;
    const med = this.hp < 45 ? this.nearestMed(game) : null;
    if (med && Level.hasLOS(this.x, this.y, med.x, med.y)) {
      mx = med.x - this.x; my = med.y - this.y;
      if (Math.hypot(mx, my) < 0.5) this.takeMed(med, game);
    } else if (sees) {
      // keep a fighting distance and side-step so it's harder to hit
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.side = -this.side; this.strafeT = 0.6 + Math.random() * 1.1; }
      const nx = dx / dist, ny = dy / dist;
      const want = this.hp < 35 ? 8 : 5;
      const toward = dist > want + 1.5 ? 1 : dist < want - 2 ? -0.8 : 0;
      mx = nx * toward - ny * this.side * 0.8;
      my = ny * toward + nx * this.side * 0.8;
    } else if (p.alive) {
      const step = Level.flowStep(this.x, this.y); // around the walls towards you
      if (step) { mx = step.x - this.x; my = step.y - this.y; }
    }
    const len = Math.hypot(mx, my);
    this.moving = len > 0.01 ? 1 : 0;
    if (len > 0.01) {
      const sp = this.lv.speed * dt;
      const bx = this.x, by = this.y;
      Level.move(this, mx / len * sp, my / len * sp, this.def.radius);
      // walked into a wall: try the other way next time
      if (Math.hypot(this.x - bx, this.y - by) < sp * 0.2) { this.stuckT += dt; if (this.stuckT > 0.3) { this.side = -this.side; this.stuckT = 0; } }
      else this.stuckT = 0;
    }
    this.tx = this.x; this.ty = this.y;
    this.angle = sees ? Math.atan2(dy, dx) : len > 0.01 ? Math.atan2(my, mx) : this.angle;

    // shooting
    this.fireT -= dt;
    if (sees && this.seenT >= this.lv.reaction && this.fireT <= 0) this.shoot(game, p, dist);
  }

  shoot(game, p, dist) {
    const gun = dist < 3 ? 'shotgun' : dist > 8 && Math.random() < 0.3 ? 'plasma' : 'ar';
    const g = BOT_GUNS[gun];
    this.fireT = g.cooldown * this.lv.fireMult * (gun === 'ar' ? 0.8 + Math.random() * 0.5 : 1);
    const a = Math.atan2(p.y - this.y, p.x - this.x);
    Effects.addLight(this.x, this.y, [1, 0.8, 0.45], 3, 1, 0.07);
    this.flash = 0.03;
    if (gun === 'plasma') {
      Effects.shootPlasma(this.x + Math.cos(a) * 0.4, this.y + Math.sin(a) * 0.4, a + (Math.random() - 0.5) * 0.08, g.speed, g.damage, this);
      game.playAt('plasma', this.x, this.y, 0.8);
      return;
    }
    game.playAt(gun, this.x, this.y, 0.7, 0.03);
    // harder to hit you far away or while you move
    let chance = this.lv.aim * (1 - Math.min(0.6, dist / 25)) * (p.moveAmount > 0.5 ? 0.75 : 1);
    if (gun === 'shotgun') chance = Math.min(0.9, chance * 2.2);
    if (Math.random() < chance) {
      Duel.takeHit(g.damage);
      Effects.sparks(p.x - Math.cos(a) * 0.3, p.y - Math.sin(a) * 0.3, 0.5, 4);
    } else {
      const off = (Math.random() - 0.5) * 1.2;
      Effects.sparks(p.x - Math.sin(a) * off, p.y + Math.cos(a) * off, 0.3 + Math.random() * 0.5, 3);
      game.playAt('ricochet', p.x, p.y, 0.3, 0.08);
    }
  }

  nearestMed(game) {
    let best = null, bd = 12;
    for (const q of game.pickups) {
      if (q.taken || q.type !== 'health') continue;
      const d = Math.hypot(q.x - this.x, q.y - this.y);
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  }

  takeMed(q, game) {
    q.taken = true;
    this.hp = Math.min(CONFIG.PLAYER_MAX_HP, this.hp + PICKUPS.health.amount);
    game.playAt('pickup_health', this.x, this.y, 0.6);
  }

  // your shots really hurt it (half damage, like against a player)
  hurt(amount, dirX, dirY, game) {
    if (this.dead || Duel.result) return;
    let d = Math.max(1, Math.round(amount * DUEL.DAMAGE));
    const soaked = Math.min(this.armor, d);
    this.armor -= soaked;
    this.hp -= d - soaked;
    this.flash = 0.08;
    this.seenT = Math.max(this.seenT, this.lv.reaction * 0.5); // getting shot makes it notice you
    if (game.settings.damageNumbers) Effects.damageNumber(this, d);
    game.playAt('robot_hurt', this.x, this.y, 0.6, 0.05);
    if (this.hp <= 0) { Duel.onMessage({ t: 'dead' }); Duel.botRespawnT = DUEL.RESPAWN; }
  }
}

// GLITCH's look: a chrome duel robot with a red visor, magenta core and twin antennas (24x32, front and back).
const BotArt = {
  draw(back) {
    const c = document.createElement('canvas');
    c.width = 24; c.height = 32;
    const ctx = c.getContext('2d');
    const r = (x, y, w, h, col) => { ctx.fillStyle = col; ctx.fillRect(x, y, w, h); };
    const chrome = '#b8c0cc', chromeD = '#6a7280', chromeL = '#e8eef6', dark = '#22202c', core = '#ff3cc8', red = '#ff2a2a';
    // antennas
    r(8, 0, 1, 3, chromeD); r(15, 0, 1, 3, chromeD); r(8, 0, 1, 1, core); r(15, 0, 1, 1, core);
    // head
    r(6, 3, 12, 8, chrome); r(6, 3, 12, 1, chromeL); r(6, 10, 12, 1, chromeD); r(5, 5, 1, 4, chromeD); r(18, 5, 1, 4, chromeD);
    if (!back) { r(7, 6, 10, 2, red); r(8, 6, 3, 1, '#ffb0b0'); r(10, 9, 4, 1, dark); }
    else { r(8, 5, 8, 4, chromeD); r(9, 6, 6, 2, dark); r(11, 6, 2, 2, core); } // vents
    // neck + shoulders
    r(10, 11, 4, 1, dark);
    r(3, 12, 18, 3, chromeD); r(3, 12, 18, 1, chrome); r(2, 13, 2, 3, chrome); r(20, 13, 2, 3, chrome);
    // body
    r(5, 15, 14, 8, dark); r(5, 15, 1, 8, '#3a3648'); r(18, 15, 1, 8, '#3a3648');
    if (!back) { r(10, 16, 4, 4, core); r(11, 17, 2, 2, '#ffd0f0'); r(6, 21, 12, 1, chromeD); }
    else { r(7, 15, 10, 7, chromeD); r(8, 16, 3, 5, '#4a5260'); r(13, 16, 3, 5, '#4a5260'); r(9, 21, 1, 2, core); r(14, 21, 1, 2, core); } // thruster pack
    // arms
    r(2, 16, 3, 7, chrome); r(19, 16, 3, 7, chrome); r(2, 22, 3, 2, chromeD); r(19, 22, 3, 2, chromeD);
    // legs + feet
    r(7, 23, 4, 7, chromeD); r(13, 23, 4, 7, chromeD); r(7, 23, 1, 7, chrome); r(13, 23, 1, 7, chrome);
    r(8, 26, 2, 1, core); r(14, 26, 2, 1, core);
    r(6, 30, 5, 2, dark); r(13, 30, 5, 2, dark);
    return c;
  },
  sprites() { return { front: Art.spriteFromCanvas(this.draw(false)), back: Art.spriteFromCanvas(this.draw(true)) }; },
};
