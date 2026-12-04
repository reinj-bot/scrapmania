'use strict';
// GLITCH as your co-op teammate (offline: PLAY WITH GLITCH on the co-op screen).
// He is the Mate in your game, but thinks for himself: he shoots the robots (your pinged robot first),
// follows you around, comes to bring you back when you go down, and you can bring him back too.
// He uses what he learned about you in your 1v1s (js/duelbot.js, BotBrain): he plays as well as you do,
// and keeps the distance you're weakest at, so he covers it for you.
// He also hacks turrets, heals at health stations and blows up barrels and electric floors full of
// robots (js/glitchtricks.js).

const ALLY_LINES = {
  start: ['TEAM GLITCH, ONLINE.', 'I\'LL COVER YOU. TRY TO KEEP UP.', 'FINALLY, SOMETHING WORTH SHOOTING.'],
  revive: ['UP YOU GET, PILOT.', 'YOU OWE ME ONE.', 'NO NAPPING ON THE JOB.'],
  down: ['I\'M DOWN! A LITTLE HELP?', 'SYSTEMS CRITICAL... COME GET ME!'],
  thanks: ['BACK IN THE FIGHT. THANKS.', 'REBOOTED. LET\'S GO.'],
  kill: ['SCRAPPED.', 'TOO EASY.', 'ANOTHER ONE FOR THE PILE.', 'DID YOU SEE THAT?'],
};

const ALLY = { DAMAGE: 11, FIRE_EVERY: 0.14, MAG: 28, RELOAD: 1.9, RANGE: 18, SPEED: 3.4, ARMOR: 0.75 };

class AllyBot extends Mate {
  constructor(x, y) {
    super(x, y);
    this.hp = CONFIG.PLAYER_MAX_HP;
    this.fireT = 1.5;
    this.mag = ALLY.MAG;
    this.reloadT = 0;
    this.target = null;
    this.thinkT = 0;
    this.strafeT = 0;
    this.side = 1;
    this.calmT = 0;      // time since he was last hit (he heals slowly when left alone)
    this.reviveT = 0;    // bringing you back
    this.lineT = -99;
    this.line('start', true);
  }

  get skill() { return Math.max(0.3, Math.min(1, BotBrain.baseSkill())); }

  line(kind, always = false) {
    const g = Game;
    if (!always && (g.time - this.lineT < 6 || Math.random() < 0.5)) return;
    this.lineT = g.time;
    const list = ALLY_LINES[kind];
    Coop.say('GLITCH: ' + list[(Math.random() * list.length) | 0], '#ff3cc8');
  }

  update(dt, game) {
    this.animTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    if (this.downed || !game || Coop.ending) { this.moving = 0; return; }
    const p = game.player, s = this.skill;
    this.fireT -= dt;
    this.calmT += dt;
    if (this.calmT > 5) this.hp = Math.min(CONFIG.PLAYER_MAX_HP, this.hp + dt * 5);
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) this.mag = ALLY.MAG; }

    // ----- where to go -----
    let goal = null;
    const pd = Math.hypot(p.x - this.x, p.y - this.y);
    if (!p.alive) {
      if (pd < COOP.REVIVE_RANGE * 0.8) {
        this.reviveT += dt;
        if (this.reviveT >= COOP.REVIVE_TIME) {
          this.reviveT = 0;
          CoopTeam.res.g.revives++;
          Coop.revive(game);
          this.line('revive', true);
        }
      } else { this.reviveT = 0; goal = p; }
    } else this.reviveT = 0;

    this.thinkT -= dt;
    if (this.thinkT <= 0) { this.thinkT = 0.3; this.target = this.pickTarget(game); }
    const t = this.target && this.target.alive && this.target.targetable ? this.target : null;

    const trick = !goal && p.alive ? GlitchTricks.allyGoal(this, game, t) : null;
    if (trick) GlitchTricks.arrive(this, trick, game, false);
    GlitchTricks.allyTick(this, game, dt);

    let mx = 0, my = 0;
    if (goal) {
      [mx, my] = this.toward(goal.x, goal.y, game);
    } else if (trick) {
      if (Math.hypot(trick.x - this.x, trick.y - this.y) > 0.6) [mx, my] = this.toward(trick.x, trick.y, game); // (he keeps shooting on the way)
    } else if (t && p.alive) {
      // keep the distance you're weakest at (he covers it), side-stepping
      const dx = t.x - this.x, dy = t.y - this.y, d = Math.hypot(dx, dy) || 0.01;
      const want = this.hp < 35 ? 8 : BOT_DIST[BotBrain.favoriteRange()];
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.side = -this.side; this.strafeT = 0.5 + Math.random() * (1.4 - s * 0.6); }
      const nx = dx / d, ny = dy / d, go = d > want + 1.5 ? 1 : d < want - 1.5 ? -0.8 : 0;
      mx = nx * go - ny * this.side * 0.7;
      my = ny * go + nx * this.side * 0.7;
      if (pd > 9) [mx, my] = this.toward(p.x, p.y, game); // don't wander off from you
    } else if (pd > 2.5) {
      [mx, my] = this.toward(p.x, p.y, game); // follow you
    }
    const len = Math.hypot(mx, my);
    this.moving = len > 0.01 ? 1 : 0;
    if (len > 0.01) {
      const sp = ALLY.SPEED * (pd > 6 && !t ? 1.3 : 1) * dt;
      const bx = this.x, by = this.y;
      Level.move(this, mx / len * sp, my / len * sp, CONFIG.PLAYER_RADIUS);
      if (Math.hypot(this.x - bx, this.y - by) < sp * 0.2) this.side = -this.side;
    }
    this.angle = t ? Math.atan2(t.y - this.y, t.x - this.x) : len > 0.01 ? Math.atan2(my, mx) : this.angle;
    this.tx = this.x; this.ty = this.y;

    // ----- shooting -----
    if (t && !goal && this.fireT <= 0 && this.reloadT <= 0) this.fire(game, t);
  }

  // a step towards (x, y): straight if he can see it, else along the map
  toward(x, y, game) {
    if (Level.hasLOS(this.x, this.y, x, y)) return [x - this.x, y - this.y];
    const st = BotPath.step(this.x, this.y, x, y, game.time);
    return st ? [st.x - this.x, st.y - this.y] : [0, 0];
  }

  // your pinged robot first, then whatever is closest to you (it's coming for you), then closest to him
  pickTarget(game) {
    const sees = r => r && r.alive && r.targetable && Math.hypot(r.x - this.x, r.y - this.y) < ALLY.RANGE && Level.hasLOS(this.x, this.y, r.x, r.y);
    const pinged = CoopTeam.pingedRobot(game);
    if (sees(pinged)) return pinged;
    const p = game.player;
    let best = null, bd = Infinity;
    for (const r of game.robots) {
      if (!sees(r)) continue;
      const d = Math.min(Math.hypot(r.x - p.x, r.y - p.y) * 0.7, Math.hypot(r.x - this.x, r.y - this.y));
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  }

  fire(game, t) {
    const s = this.skill, d = Math.hypot(t.x - this.x, t.y - this.y);
    this.fireT = ALLY.FIRE_EVERY * (1.25 - 0.35 * s);
    this.mag--;
    if (this.mag <= 0) this.reloadT = ALLY.RELOAD;
    game.playAt('ar', this.x, this.y, 0.45, 0.03);
    Effects.addLight(this.x, this.y, [1, 0.3, 0.8], 2.5, 1, 0.06);
    const hit = Math.random() < (0.5 + 0.4 * s) * Math.max(0.4, 1 - d / 30);
    const ang = Math.atan2(t.y - this.y, t.x - this.x) + (hit ? 0 : (Math.random() - 0.5) * 0.25);
    const end = hit ? { x: t.x, y: t.y } : { x: this.x + Math.cos(ang) * d, y: this.y + Math.sin(ang) * d };
    const n = Math.ceil(d * 2);
    for (let i = 1; i < n; i += 2) {
      const k = i / n;
      Effects.burst(this.x + (end.x - this.x) * k, this.y + (end.y - this.y) * k, 0.45, { count: 1, colors: ['#ff3cc8', '#ffffff'], speed: 0, up: 0, size: 0.02, life: 0.08, gravity: 0 });
    }
    if (!hit) return;
    const alive = t.alive;
    CoopTeam.mateHit(t, ALLY.DAMAGE * (0.8 + 0.4 * s), Math.cos(ang), Math.sin(ang), game, false, 'glitch');
    if (alive && !t.alive) this.line('kill');
  }

  // robots, blasts and bolts hit him here (no network: it's his own health)
  hurt(amount, game) {
    if (this.downed || Coop.ending) return;
    this.hp -= amount * ALLY.ARMOR;
    this.flash = 0.08;
    this.calmT = 0;
    if (this.hp > 0) return;
    this.hp = 0;
    this.downed = true;
    CoopTeam.res.g.downs++;
    this.line('down', true);
    Coop.say('GLITCH IS DOWN! STAND NEXT TO HIM TO BRING HIM BACK', '#ff6040');
  }

  // you brought him back (Coop.update)
  revived() {
    this.hp = COOP.REVIVE_HP;
    this.calmT = 0;
    this.line('thanks', true);
  }
}
