'use strict';
// PLAY VS BOT: an offline 1v1 duel against GLITCH, a robot pilot with its own look.
// It plugs into js/duel.js as the Rival: nothing goes over the internet. Its hits call Duel.takeHit.
//
// GLITCH LEARNS (the default level): it keeps a skill number (saved) that goes up when you beat it and
// down when it beats you, and shifts a little during a match too - so it stays a fair fight however you
// play. It also learns your habits: the range you hurt it from most (it then fights at the range you're
// weakest at), whether you keep moving (it leads its shots and uses splash) and your favorite gun.

const BOT_LEVELS = {
  learn:  { label: 'LEARNS' },          // skill from the saved profile
  easy:   { label: 'EASY', skill: 0.2 },
  normal: { label: 'NORMAL', skill: 0.5 },
  hard:   { label: 'HARD', skill: 0.85 },
};

// the bot's guns: damage is what reaches you (already about half, like player-vs-player)
const BOT_GUNS = {
  smg:       { cooldown: 0.1,  damage: 4,  cost: 1, range: 13 },
  ar:        { cooldown: 0.14, damage: 6,  cost: 1, range: 28 },
  shotgun:   { cooldown: 0.95, damage: 26, cost: 3, range: 8 },
  sniper:    { cooldown: 1.9,  damage: 45, cost: 4, range: 70, aimTime: 0.6 },
  flamer:    { cooldown: 0.1,  damage: 3,  cost: 0, range: 3.6 },
  plasmagun: { cooldown: 0.5,  damage: 10, cost: 0, speed: 18, range: 40 },
  rocket:    { cooldown: 1.6,  damage: 40, cost: 0, speed: 10, range: 30 },
};
const BOT_MAG = 20, BOT_DIST = [2.6, 5.5, 10]; // close / mid / far fighting distance

const BOT_TAUNTS = {
  start: ['GLITCH ONLINE. LET\'S DANCE.', 'SCANNING PILOT... THREAT LEVEL: SNACK.', 'MY CIRCUITS ARE WARM. ARE YOU READY?'],
  learned: ['I HAVE STUDIED YOUR MOVES.', 'I REMEMBER HOW YOU PLAY.', 'LOADING YOUR HABITS... DONE.'],
  scored: ['CALCULATED.', 'DELETED.', 'TOO SLOW, PILOT.', 'ERROR 404: YOUR DODGE NOT FOUND.', 'THAT ONE IS GOING IN MY HIGHLIGHT REEL.', 'PREDICTABLE.'],
  died: ['REBOOTING... THAT WAS A FLUKE.', 'OUCH. NOTED IN MY LOGS.', 'LUCKY SHOT. PROBABLY.', 'SYSTEM DAMAGE. I WILL REMEMBER THAT.', 'RECALCULATING...'],
  adapt: ['ADAPTING TO YOUR STYLE...', 'UPGRADING MY AIM...', 'OK. NO MORE MR. NICE ROBOT.'],
  won: ['VICTORY.EXE COMPLETE. GG.', 'GG. UPLOADING YOUR MISTAKES TO MY BRAIN.'],
  lost: ['IMPOSSIBLE... RECALIBRATING FOR NEXT TIME.', 'YOU WIN THIS ONE. I AM LEARNING.'],
};

// What GLITCH remembers about you between games (saved in the browser).
const BotBrain = {
  KEY: 'scrapProtocol.glitch.v1',
  data: null,

  load() {
    if (this.data) return this.data;
    let d = null;
    try { d = JSON.parse(Store.get(this.KEY) || 'null'); } catch (e) { d = null; }
    const ok = v => Number.isFinite(v);
    d = d && typeof d === 'object' ? d : {};
    this.data = {
      skill: ok(d.skill) ? Math.max(0.1, Math.min(1, d.skill)) : 0.45,
      dist: Array.isArray(d.dist) && d.dist.length === 3 && d.dist.every(ok) ? d.dist : [1, 1, 1], // your damage by range
      moving: ok(d.moving) ? d.moving : 0.5,  // how often you move while fighting (0-1)
      guns: d.guns && typeof d.guns === 'object' ? d.guns : {},
      matches: ok(d.matches) ? d.matches : 0,
    };
    return this.data;
  },
  save() { try { Store.set(this.KEY, JSON.stringify(this.data)); } catch (e) { /* no storage */ } },

  baseSkill() {
    const lv = BOT_LEVELS[Duel.opts.bot] || BOT_LEVELS.learn;
    return lv.skill !== undefined ? lv.skill : this.load().skill;
  },
  learning() { return !BOT_LEVELS[Duel.opts.bot] || Duel.opts.bot === 'learn'; },

  // the fighting distance you're weakest at
  favoriteRange() {
    const d = this.load().dist, total = d[0] + d[1] + d[2];
    let best = 1;
    for (let i = 0; i < 3; i++) if (d[i] / total < d[best] / total) best = i;
    return best;
  },
  favoriteGun() {
    let best = null, n = 0;
    for (const [k, v] of Object.entries(this.load().guns)) if (v > n) { n = v; best = k; }
    return best;
  },

  // you hurt GLITCH from this far with this gun
  noteHit(dist, source, amount) {
    const d = this.load();
    d.dist[dist < 4 ? 0 : dist < 9 ? 1 : 2] += amount;
    if (source) d.guns[source] = (d.guns[source] || 0) + amount;
  },
  noteMoving(moving) {
    const d = this.load();
    d.moving += ((moving ? 1 : 0) - d.moving) * 0.01;
  },

  // the match is over: the saved skill moves towards a fair fight
  onEnd(result, me, them) {
    const d = this.load();
    d.matches++;
    if (this.learning()) {
      const margin = Math.abs(me - them) / Math.max(1, me, them); // 5-0 counts more than 5-4
      d.skill += (result === 'win' ? 1 : -1) * (0.04 + 0.08 * margin);
      d.skill = Math.max(0.1, Math.min(1, d.skill));
    }
    // older habits fade slowly so it keeps up with how you play now
    d.dist = d.dist.map(v => Math.max(0.5, v * 0.85));
    for (const k of Object.keys(d.guns)) d.guns[k] *= 0.85;
    this.save();
    Bot.taunt(result === 'win' ? 'lost' : 'won', true);
  },

  statsText() {
    const d = this.load();
    return this.learning() ? 'GLITCH SKILL: ' + Math.round(d.skill * 100) + '%' : 'GLITCH: ' + BOT_LEVELS[Duel.opts.bot].label;
  },
};

// Grid paths so GLITCH can walk to anything (a medkit, a crate, where it last saw you).
const BotPath = {
  dist: null, target: -1, at: 0,

  // next tile center towards (tx, ty), or null
  step(x, y, tx, ty, time) {
    const W = Level.W, H = Level.H;
    const t = Math.floor(ty) * W + Math.floor(tx);
    if (!this.dist || this.dist.length !== W * H) this.dist = new Int32Array(W * H);
    if (t !== this.target || time - this.at > 1) {
      this.target = t; this.at = time;
      const dist = this.dist, q = new Int32Array(W * H);
      dist.fill(-1);
      let h = 0, tl = 0;
      dist[t] = 0; q[tl++] = t;
      while (h < tl) {
        const i = q[h++], cx = i % W, cy = (i / W) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (dist[j] !== -1 || !Level.passable(j)) continue;
          dist[j] = dist[i] + 1; q[tl++] = j;
        }
      }
    }
    const fx = Math.floor(x), fy = Math.floor(y), here = this.dist[fy * W + fx];
    let best = here < 0 ? 1e9 : here, bx = -1, by = -1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = fx + dx, ny = fy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (dx && dy && (!Level.passable(fy * W + nx) || !Level.passable(ny * W + fx))) continue;
        const f = this.dist[ny * W + nx];
        if (f >= 0 && f < best) { best = f; bx = nx; by = ny; }
      }
    }
    return bx < 0 ? null : { x: bx + 0.5, y: by + 0.5 };
  },
};

// helpers the duel calls
const Bot = {
  lastTaunt: -99,
  taunt(kind, always = false) {
    const g = Game;
    if (!always && (g.time - this.lastTaunt < 5 || Math.random() < 0.4)) return;
    this.lastTaunt = g.time;
    const list = BOT_TAUNTS[kind];
    g.message('GLITCH: ' + list[(Math.random() * list.length) | 0], '#ff3cc8');
  },
};

class DuelBot extends Rival {
  constructor(x, y, game) {
    super(x, y, game);
    // two guns, like you: two different starting guns at random
    const base = WEAPONS.slice(0, BASE_WEAPONS).map(w => w.id).sort(() => Math.random() - 0.5);
    this.guns = new Set(base.slice(0, 2));
    this.rockets = this.guns.has('rocket') ? 4 : 0;
    this.grenades = CONFIG.GRENADE.start;
    this.adj = 0;               // in-match skill shift (it gets better while you're ahead)
    this.pvx = 0; this.pvy = 0; // your speed (to lead its shots)
    this.lastP = null;
    this.lastSeen = null;       // where and when it last saw you
    this.goal = null;
    this.thinkT = 0;
    this.reset();
    const learned = BotBrain.learning() && BotBrain.load().matches > 0;
    setTimeout(() => Bot.taunt(learned ? 'learned' : 'start', true), 1500);
  }

  get skill() { return Math.max(0.05, Math.min(1, BotBrain.baseSkill() + this.adj)); }

  reset() {
    this.hp = CONFIG.PLAYER_MAX_HP;
    this.armor = Duel.rules ? Duel.rules.armor : 0;
    this.fireT = 1;
    this.seenT = 0;
    this.strafeT = 0;
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.stuckT = 0;
    this.mag = BOT_MAG; this.reloadT = 0;
    this.dashT = 0; this.dashCd = 1; this.dashX = 0; this.dashY = 0;
    this.aimT = 0; this.aimGun = null;
    this.grenadeCd = 4;
  }

  // after each destroy, GLITCH gets a bit better if you're ahead (and eases off if it's ahead)
  rescore() {
    const before = this.adj;
    this.adj = Math.max(-0.2, Math.min(0.2, (Duel.me - Duel.them) * 0.05));
    if (this.adj > before + 0.01) Bot.taunt('adapt');
  }

  update(dt, game) {
    this.animTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    if (this.dead || Duel.result) { this.moving = 0; return; }
    const p = game.player, s = this.skill;
    // your speed, smoothed (for leading shots)
    if (this.lastP && dt > 0) {
      this.pvx += ((p.x - this.lastP.x) / dt - this.pvx) * Math.min(1, dt * 8);
      this.pvy += ((p.y - this.lastP.y) / dt - this.pvy) * Math.min(1, dt * 8);
    }
    this.lastP = { x: p.x, y: p.y };

    const dx = p.x - this.x, dy = p.y - this.y, dist = Math.hypot(dx, dy) || 0.01;
    const sees = p.alive && dist < 22 && Level.hasLOS(this.x, this.y, p.x, p.y);
    this.seenT = sees ? this.seenT + dt : 0;
    if (sees) this.lastSeen = { x: p.x, y: p.y, t: game.time };

    this.dashCd -= dt; this.grenadeCd -= dt; this.fireT -= dt;
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) this.mag = BOT_MAG; }
    this.dodge(game);
    this.grabPickups(game);

    // ----- moving -----
    if (this.dashT > 0) {
      this.dashT -= dt;
      Level.move(this, this.dashX * dt, this.dashY * dt, this.def.radius);
      this.moving = 1;
    } else {
      this.thinkT -= dt;
      if (this.thinkT <= 0) { this.thinkT = 0.25; this.goal = this.pickGoal(game, sees, dist); }
      let mx = 0, my = 0;
      if (this.goal === 'fight') {
        // keep the distance you're weakest at, side-stepping (it changes step more often when it's good)
        this.strafeT -= dt;
        if (this.strafeT <= 0) { this.side = -this.side; this.strafeT = 0.35 + Math.random() * (1.3 - s * 0.7); }
        const nx = dx / dist, ny = dy / dist;
        const want = this.hp < 35 ? 9 : s > 0.3 ? BOT_DIST[BotBrain.favoriteRange()] : 5;
        const toward = dist > want + 1.5 ? 1 : dist < want - 1.5 ? -0.8 : 0;
        mx = nx * toward - ny * this.side * 0.85;
        my = ny * toward + nx * this.side * 0.85;
      } else if (this.goal) {
        const g = this.goal;
        if (Level.hasLOS(this.x, this.y, g.x, g.y)) { mx = g.x - this.x; my = g.y - this.y; }
        else { const st = BotPath.step(this.x, this.y, g.x, g.y, game.time); if (st) { mx = st.x - this.x; my = st.y - this.y; } }
        if (g.kind === 'seen' && Math.hypot(g.x - this.x, g.y - this.y) < 0.8) this.lastSeen = null; // not here any more
      }
      const len = Math.hypot(mx, my);
      this.moving = len > 0.01 ? 1 : 0;
      if (len > 0.01) {
        const sp = (2.7 + 1.4 * s) * dt;
        const bx = this.x, by = this.y;
        Level.move(this, mx / len * sp, my / len * sp, this.def.radius);
        if (Math.hypot(this.x - bx, this.y - by) < sp * 0.2) { this.stuckT += dt; if (this.stuckT > 0.3) { this.side = -this.side; this.stuckT = 0; this.thinkT = 0; } }
        else this.stuckT = 0;
      }
      this.angle = sees ? Math.atan2(dy, dx) : len > 0.01 ? Math.atan2(my, mx) : this.angle;
    }
    this.tx = this.x; this.ty = this.y;

    // ----- shooting -----
    if (sees) BotBrain.noteMoving(p.moveAmount > 0.5);
    if (this.aimT > 0) { // sniper: a red glint warns you
      this.aimT -= dt;
      Effects.addLight(this.x, this.y, [1, 0.15, 0.15], 2, 1.2, 0.05);
      if (this.aimT <= 0) { if (sees) this.fire(game, p, dist, this.aimGun); }
      return;
    }
    const reaction = 0.75 - 0.55 * s;
    if (sees && this.seenT >= reaction && this.fireT <= 0 && this.reloadT <= 0) this.shoot(game, p, dist);
    else if (!sees && this.lastSeen && game.time - this.lastSeen.t < 3 && this.grenades > 0 && this.grenadeCd <= 0 && s > 0.3) {
      // you ducked around a corner: a grenade where you were
      const L = this.lastSeen, d = Math.hypot(L.x - this.x, L.y - this.y);
      if (d > 2.5 && d < 6.5 && Math.random() < 0.02 + 0.04 * s) this.throwGrenade(game, L.x, L.y);
    }
  }

  // ----- deciding where to go -----
  pickGoal(game, sees, dist) {
    const s = this.skill, p = game.player;
    const near = (type, range, ok = () => true) => {
      let best = null, bd = range;
      for (const q of game.pickups) {
        if (q.taken || q.type !== type || !ok(q)) continue;
        const d = Math.hypot(q.x - this.x, q.y - this.y);
        if (d < bd) { bd = d; best = q; }
      }
      return best && { x: best.x, y: best.y, kind: 'pickup' };
    };
    if (this.hp < 30 + 25 * s) { const m = near('health', 14); if (m) return m; }
    if (!sees || dist > 8) {
      const c = near('weapon', 18, q => !q.byBot && !this.guns.has(WEAPONS[q.weapon].id) && BOT_GUNS[WEAPONS[q.weapon].id]);
      if (c) return c;
    }
    if (!sees && ((this.guns.has('rocket') && this.rockets === 0) || this.grenades === 0)) { const a = near('ammo', 10); if (a) return a; }
    if (sees && this.reloadT > 0 && s > 0.35) { const c = this.cover(p); if (c) return c; }
    if (sees) return 'fight';
    if (this.lastSeen && game.time - this.lastSeen.t < 6) return { x: this.lastSeen.x, y: this.lastSeen.y, kind: 'seen' };
    return { x: p.x, y: p.y, kind: 'hunt' }; // it hears you somewhere: go looking
  }

  // a spot close by where you can't see it (to reload)
  cover(p) {
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2, d = 1.5 + Math.random() * 2;
      const x = this.x + Math.cos(a) * d, y = this.y + Math.sin(a) * d;
      if (Level.isBlocked(x, y) || !Level.hasLOS(this.x, this.y, x, y) || Level.hasLOS(p.x, p.y, x, y)) continue;
      return { x, y, kind: 'cover' };
    }
    return null;
  }

  grabPickups(game) {
    for (const q of game.pickups) {
      if (q.taken || Math.hypot(q.x - this.x, q.y - this.y) > 0.6) continue;
      if (q.type === 'health') {
        if (this.hp >= CONFIG.PLAYER_MAX_HP) continue;
        this.hp = Math.min(CONFIG.PLAYER_MAX_HP, this.hp + PICKUPS.health.amount);
        game.playAt('pickup_health', this.x, this.y, 0.6);
      } else if (q.type === 'armor') {
        this.armor = Math.min(CONFIG.ARMOR_MAX, this.armor + PICKUPS.armor.amount);
        game.playAt('clink', this.x, this.y, 0.6);
      } else if (q.type === 'weapon') {
        const id = WEAPONS[q.weapon] && WEAPONS[q.weapon].id;
        if (!BOT_GUNS[id] || this.guns.has(id) || q.byBot) continue;
        // swap: it drops one of its two guns (with a full magazine) for you to grab
        const drop = [...this.guns][(Math.random() * this.guns.size) | 0];
        this.guns.delete(drop);
        this.guns.add(id);
        const di = WEAPONS.findIndex(w => w.id === drop);
        if (di >= 0) game.pickups.push({ x: this.x, y: this.y, type: 'weapon', weapon: di, dropped: true, byBot: true, spot: -1, taken: false, life: Infinity });
        if (id === 'rocket') this.rockets = 4;
        game.message('GLITCH GRABBED THE ' + WEAPONS[q.weapon].name + '!', '#ff3cc8');
        game.playAt('weapon_pickup', this.x, this.y, 0.7);
      } else if (q.type === 'ammo') {
        if (this.guns.has('rocket')) this.rockets = Math.min(8, this.rockets + 2);
        this.grenades = Math.min(CONFIG.GRENADE.max, this.grenades + 1);
        game.playAt('pickup_ammo', this.x, this.y, 0.6);
      } else continue;
      q.taken = true;
    }
  }

  // ----- dodging and dashing -----
  dodge(game) {
    if (this.dashCd > 0) return;
    const s = this.skill;
    for (const b of PlayerShots.list) {
      if (b.ghost || b.botSeen || b.kind === 'grenade') continue;
      const rx = this.x - b.x, ry = this.y - b.y, d = Math.hypot(rx, ry);
      if (d > 6) continue;
      const v = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / v, uy = b.vy / v;
      const along = rx * ux + ry * uy, off = rx * uy - ry * ux;
      if (along <= 0 || Math.abs(off) > 1.2) continue;
      b.botSeen = true; // decide once per shot
      if (Math.random() < 0.15 + 0.7 * s) { this.dash(off >= 0 ? uy : -uy, off >= 0 ? -ux : ux, game); return; }
    }
  }

  dash(nx, ny, game) {
    const s = this.skill;
    if (this.dashCd > 0) return;
    this.dashT = 0.18;
    this.dashX = nx * 12; this.dashY = ny * 12;
    this.dashCd = 4 - 2.5 * s;
    Effects.burst(this.x, this.y, 0.3, { count: 8, colors: ['#ff3cc8', '#e8eef6'], speed: 1.5, up: 0.6, size: 0.03, life: 0.3 });
    game.playAt('dash', this.x, this.y, 0.6, 0.05);
  }

  // ----- shooting -----
  pickGun(dist, p) {
    const has = id => this.guns.has(id);
    const moving = BotBrain.load().moving > 0.55 || p.moveAmount > 0.5;
    if (dist < 3.4 && has('flamer')) return 'flamer';
    if (dist < 3.4 && has('shotgun')) return 'shotgun';
    if (has('rocket') && this.rockets > 0 && dist > 3.5 && dist < 16 && Math.random() < (moving ? 0.3 : 0.15)) return 'rocket';
    if (dist > 9 && has('sniper') && Math.random() < (moving ? 0.15 : 0.4)) return 'sniper';
    if (has('plasmagun') && dist > 5 && Math.random() < 0.3) return 'plasmagun';
    if (dist < 6 && has('smg')) return 'smg';
    if (has('ar')) return 'ar';
    return [...this.guns].find(g => BOT_GUNS[g]) || 'ar';
  }

  shoot(game, p, dist) {
    const gun = this.pickGun(dist, p), g = BOT_GUNS[gun];
    if (g.aimTime) { this.aimT = g.aimTime * (1.3 - 0.5 * this.skill); this.aimGun = gun; this.fireT = g.cooldown; return; }
    this.fire(game, p, dist, gun);
  }

  fire(game, p, dist, gun) {
    const s = this.skill, g = BOT_GUNS[gun];
    this.fireT = g.cooldown * (1.4 - 0.6 * s) * (gun === 'ar' || gun === 'smg' ? 0.8 + Math.random() * 0.5 : 1);
    Effects.addLight(this.x, this.y, [1, 0.8, 0.45], 3, 1, 0.07);
    this.flash = 0.03;
    if (g.cost) { this.mag -= g.cost; if (this.mag <= 0) { this.mag = 0; this.reloadT = 1.5 - 0.6 * s; } }
    if (gun === 'flamer') {
      Duel.flameFx(this);
      game.playAt('flamer', this.x, this.y, 0.5, 0.12);
      if (dist < g.range) Duel.takeHit(g.damage);
      return;
    }
    if (g.speed) { // a real rocket or plasma bolt, aimed where you're going
      const t = dist / g.speed * s;
      const ax = p.x + this.pvx * t, ay = p.y + this.pvy * t;
      const a = Math.atan2(ay - this.y, ax - this.x) + (Math.random() - 0.5) * (0.12 - 0.1 * s);
      const x = this.x + Math.cos(a) * 0.4, y = this.y + Math.sin(a) * 0.4;
      if (gun === 'rocket') {
        this.rockets--;
        PlayerShots.list.push({ kind: 'rocket', x, y, vx: Math.cos(a) * g.speed, vy: Math.sin(a) * g.speed, life: 3, t: 0, ghost: true, botReal: true, damage: 0, radius: 0 });
        game.playAt('rocket', this.x, this.y, 0.8);
      } else {
        Effects.shootPlasma(x, y, a, g.speed, g.damage, this);
        game.playAt('plasma', this.x, this.y, 0.7);
      }
      return;
    }
    game.playAt(gun, this.x, this.y, 0.7, 0.03);
    // harder to hit you far away or while you move (a good bot cares less)
    let chance = (0.18 + 0.42 * s) * (1 - Math.min(0.6, dist / g.range * 0.8)) * (p.moveAmount > 0.5 ? 0.6 + 0.3 * s : 1);
    if (gun === 'shotgun') chance = Math.min(0.9, chance * 2.2);
    if (gun === 'sniper') chance = Math.min(0.85, 0.3 + 0.55 * s) * (p.moveAmount > 0.5 ? 0.6 : 1);
    const a = Math.atan2(p.y - this.y, p.x - this.x);
    let end;
    if (Math.random() < chance) {
      Duel.takeHit(g.damage);
      end = { x: p.x - Math.cos(a) * 0.3, y: p.y - Math.sin(a) * 0.3 };
      Effects.sparks(end.x, end.y, 0.5, 4);
    } else {
      const off = (Math.random() - 0.5) * 1.4;
      end = { x: p.x - Math.sin(a) * off, y: p.y + Math.cos(a) * off };
      Effects.sparks(end.x, end.y, 0.3 + Math.random() * 0.5, 3);
      game.playAt('ricochet', p.x, p.y, 0.3, 0.08);
    }
    if (gun === 'sniper') this.tracer(end, '#ff5050');
  }

  tracer(end, color) {
    const len = Math.hypot(end.x - this.x, end.y - this.y), n = Math.ceil(len * 3);
    for (let i = 1; i < n; i++) {
      const k = i / n;
      Effects.burst(this.x + (end.x - this.x) * k, this.y + (end.y - this.y) * k, 0.45, { count: 1, colors: [color, '#ffffff'], speed: 0, up: 0, size: 0.02, life: 0.12, gravity: 0 });
    }
  }

  throwGrenade(game, x, y) {
    const G = CONFIG.GRENADE, a = Math.atan2(y - this.y, x - this.x);
    this.grenades--;
    this.grenadeCd = 7 - 3 * this.skill;
    PlayerShots.list.push({ kind: 'grenade', x: this.x + Math.cos(a) * 0.3, y: this.y + Math.sin(a) * 0.3, z: 0.45,
      vx: Math.cos(a) * G.speed, vy: Math.sin(a) * G.speed, vz: G.up, life: G.fuse, t: 0, ghost: true, botReal: true, damage: 0 });
    game.playAt('throw', this.x, this.y, 0.7);
  }

  // its own rocket or grenade landed: a real blast (it can hurt itself too)
  static blast(b, game) {
    const G = CONFIG.GRENADE;
    Blast.at(b.x - b.vx * 0.02, b.y - b.vy * 0.02, game, { radius: b.kind === 'grenade' ? G.radius : 2.4, robotDamage: 0, playerDamage: 40,
      scale: b.kind === 'grenade' ? 1.3 : 1.2, palette: Art.palettes.barrel, source: 'glitch', owner: Duel.rival });
  }

  // your shots really hurt it (half damage, like against a player)
  hurt(amount, dirX, dirY, game, explosive = false, source = null) {
    if (this.dead || Duel.result) return;
    if (source === 'glitch') amount *= 0.5; // its own blasts hurt it less
    const d = Math.max(1, Math.round(amount * DUEL.DAMAGE));
    const soaked = Math.min(this.armor, d);
    this.armor -= soaked;
    this.hp -= d - soaked;
    this.flash = 0.08;
    this.seenT = Math.max(this.seenT, 0.3); // getting shot makes it notice you
    const p = game.player;
    if (source !== 'glitch') BotBrain.noteHit(Math.hypot(p.x - this.x, p.y - this.y), source, d);
    if (game.settings.damageNumbers) Effects.damageNumber(this, d);
    game.playAt('robot_hurt', this.x, this.y, 0.6, 0.05);
    // a good bot dashes out of a stream of bullets
    if (this.hp > 0 && Math.random() < 0.08 + 0.25 * this.skill) {
      const a = Math.atan2(dirY, dirX) + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
      this.dash(Math.cos(a), Math.sin(a), game);
    }
    if (this.hp <= 0) {
      Duel.onMessage({ t: 'dead' });
      Duel.botRespawnT = DUEL.RESPAWN;
      if (!Duel.result) { Bot.taunt('died'); this.rescore(); }
    }
  }

  // GLITCH destroyed you
  onScore() {
    Bot.taunt('scored');
    this.rescore();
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
