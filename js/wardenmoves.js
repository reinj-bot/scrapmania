'use strict';
// The Warden's attacks besides the stomp:
// - volley: it stands in one spot and turns while firing, so the 5 bolts sweep across like a fan
// - missile rain: red circles on the floor around you, missiles crash down on them 1.5 s later
// - charge (from stage 2): it flashes red, then runs straight at you; if it hits a wall it is
//   stunned for 2 s and takes extra damage.
// - laser: it charges up, then sweeps a red beam across the room (walls block it, a dash goes through)
// - shield pylons: at half health it raises 2 pylons; it can't be hurt until both are destroyed

const WardenMoves = {
  SWEEP_SHOTS: 5, SWEEP_GAP: 0.1, SWEEP_STEP: 0.17,
  MISSILE_DELAY: 1.5, MISSILE_RADIUS: 1.1,
  CHARGE_WINDUP: 1.0, CHARGE_SPEED: 7.5, CHARGE_MAX: 11, STUN: 2, STUN_DAMAGE: 1.5,
  LASER_CHARGE: 0.9, LASER_TIME: 2.4, LASER_ARC: 1.3, LASER_DPS: 45, LASER_TICK: 0.2,
  missiles: [],
  laserBoss: null,

  reset() { this.missiles = []; this.laserBoss = null; },

  // Which attack the Warden winds up next.
  pick(b, dist) {
    if (b.bossPhase >= 2 && dist < b.def.stompRange) return 'stomp';
    const r = Math.random();
    if (b.bossPhase === 1) return r < 0.3 ? 'missiles' : r < 0.45 ? 'laser' : 'volley';
    if (r < 0.25) return 'missiles';
    if (r < 0.45) return 'laser';
    if (r < 0.7 && dist > 3) return 'charge';
    return 'volley';
  },

  hitDamage(b) { return Math.round(b.def.stompDamage * b.diff.damage * (b.bossPhase === 3 ? 0.6 : 1)); },

  // ---------- turning volley ----------
  startSweep(b, game) {
    const p = game.player, base = Math.atan2(p.y - b.y, p.x - b.x);
    b.sweepDir = -(b.sweepDir || 1); // left to right, then right to left
    b.sweep = { i: 0, t: 0, base, mx: b.x + Math.cos(base) * 0.7, my: b.y + Math.sin(base) * 0.7 };
  },

  sweepTick(b, dt, game) {
    const s = b.sweep, n = this.SWEEP_SHOTS;
    s.t += dt;
    while (s.i < n && s.t >= s.i * this.SWEEP_GAP) {
      const k = (s.i - (n - 1) / 2) * b.sweepDir;
      const a = s.base + k * this.SWEEP_STEP + (Math.random() - 0.5) * b.aimError * 0.5;
      Effects.shootPlasma(s.mx, s.my, a, b.def.projectileSpeed, b.damage, b);
      game.playAt('plasma', b.x, b.y, 0.8, 0.05);
      b.mirror = k > 0; // it turns as it fires
      s.i++;
    }
    if (s.i >= n && s.t >= n * this.SWEEP_GAP) b.sweep = null;
  },

  // ---------- missile rain ----------
  missileRain(b, game) {
    const p = game.player, n = b.bossPhase >= 2 ? 6 : 4, damage = this.hitDamage(b);
    const spots = [{ x: p.x, y: p.y }];
    for (let i = 0; spots.length < n && i < 60; i++) {
      const a = Math.random() * Math.PI * 2, d = 1.4 + Math.random() * 2.2;
      const x = p.x + Math.cos(a) * d, y = p.y + Math.sin(a) * d;
      if (Level.isBlocked(x, y) || spots.some(s => Math.hypot(s.x - x, s.y - y) < 1.3)) continue;
      spots.push({ x, y });
    }
    spots.forEach((s, i) => this.missiles.push({ x: s.x, y: s.y, t: -i * 0.12, damage, done: false, owner: b }));
    game.playAt('boss_charge', b.x, b.y, 1);
    Effects.burst(b.x, b.y, 1.9, { count: 18, colors: ['#ff6030', '#ffd080', '#ffffff'], speed: 1.5, up: 6, size: 0.04, life: 0.6 });
    game.message('INCOMING MISSILES - GET OUT OF THE RED CIRCLES!', '#ff6040');
  },

  update(dt, game) {
    for (const m of this.missiles) {
      m.t += dt;
      if (m.t >= this.MISSILE_DELAY) {
        m.done = true;
        Blast.at(m.x, m.y, game, { owner: m.owner, radius: this.MISSILE_RADIUS, robotDamage: 0, playerDamage: m.damage, scale: 0.8, palette: Art.palettes.boss, source: 'bomber' });
      }
    }
    this.missiles = this.missiles.filter(m => !m.done);
  },

  // ---------- charge ----------
  startCharge(b, game) {
    const p = game.player, d = Math.hypot(p.x - b.x, p.y - b.y) || 1;
    b.charge = { dx: (p.x - b.x) / d, dy: (p.y - b.y) / d, left: this.CHARGE_MAX, t: 0, hit: false, stun: false, damage: this.hitDamage(b) };
    game.playAt('boss_roar', b.x, b.y, 0.8);
    game.playAt('dash', b.x, b.y, 1);
  },

  chargeTick(b, dt, game) {
    const c = b.charge;
    c.t += dt;
    if (c.stun) {
      if (Math.random() < dt * 12) Effects.burst(b.x, b.y, b.def.height + 0.1, { count: 1, colors: ['#ffd040', '#ffffff'], speed: 0.7, up: 0.4, size: 0.03, life: 0.4, gravity: 0 });
      if (c.t >= this.STUN) { b.charge = null; b.attackCooldown = 1; }
      return;
    }
    const step = this.CHARGE_SPEED * dt, p = game.player;
    if (Math.random() < dt * 30) Effects.burst(b.x, b.y, 0.08, { count: 2, colors: ['#8a8070', '#ff6030'], speed: 1, up: 1, size: 0.04, life: 0.4 });
    if (!c.hit && p.alive && Math.hypot(p.x - b.x, p.y - b.y) < b.def.radius + 0.45) {
      c.hit = true;
      p.hurt(c.damage, game, b);
      const side = (p.x - b.x) * -c.dy + (p.y - b.y) * c.dx >= 0 ? 1 : -1; // knocked out of its way, to the side
      Level.move(p, -c.dy * side * 1.1, c.dx * side * 1.1, 0.25);
      game.shake(0.8);
    }
    const nx = b.x + c.dx * step, ny = b.y + c.dy * step;
    if (Level.isBlocked(nx + c.dx * b.def.radius, ny + c.dy * b.def.radius)) {
      // crashed into a wall: dizzy and open to attack
      c.stun = true; c.t = 0;
      game.playAt('stomp', b.x, b.y, 1.3);
      game.playAt('barrel', b.x, b.y, 0.6);
      game.shake(0.9);
      Effects.burst(b.x + c.dx * 0.6, b.y + c.dy * 0.6, 1, { count: 26, colors: ['#ffd040', '#ffffff', '#8a8070'], speed: 3, up: 3, size: 0.04, life: 0.6 });
      game.message('THE WARDEN HIT THE WALL - IT IS STUNNED! HIT IT NOW!', '#60ff80');
      return;
    }
    b.x = nx; b.y = ny;
    c.left -= step;
    if (c.left <= 0) { b.charge = null; b.attackCooldown = 0.8; }
  },

  // ---------- laser ----------
  startLaser(b, game) {
    const p = game.player, aim = Math.atan2(p.y - b.y, p.x - b.x), dir = Math.random() < 0.5 ? 1 : -1;
    const dmg = Math.max(1, Math.round(this.LASER_DPS * this.LASER_TICK * b.diff.damage * (b.bossPhase === 3 ? 0.6 : 1)));
    // it starts to one side of you and sweeps across, so standing still gets you hit
    b.laser = { t: 0, from: aim - dir * this.LASER_ARC / 2, to: aim + dir * this.LASER_ARC / 2, tick: 0, dmg, fired: false, len: 0 };
    this.laserBoss = b;
    game.playAt('boss_charge', b.x, b.y, 1);
    game.message('LASER! HIDE BEHIND A WALL OR DASH THROUGH IT!', '#ff4040');
  },

  laserAngle(b) {
    const L = b.laser, k = Math.max(0, Math.min(1, (L.t - this.LASER_CHARGE) / this.LASER_TIME));
    return L.from + (L.to - L.from) * k;
  },

  // how far the beam reaches before a wall stops it
  beamLength(x, y, a) {
    const c = Math.cos(a), s = Math.sin(a);
    let d = 0.5;
    while (d < 14 && !Level.isBlocked(x + c * d, y + s * d)) d += 0.1;
    return d;
  },

  laserTick(b, dt, game) {
    const L = b.laser;
    L.t += dt;
    if (L.t >= this.LASER_CHARGE + this.LASER_TIME) { b.laser = null; b.attackCooldown = 0.6; return; }
    const a = this.laserAngle(b), c = Math.cos(a), s = Math.sin(a);
    L.len = this.beamLength(b.x, b.y, a);
    if (L.t < this.LASER_CHARGE) return; // charging: a thin flickering aim line
    if (!L.fired) { L.fired = true; game.playAt('zap', b.x, b.y, 1); game.shake(0.3); }
    if (Math.random() < dt * 4) game.playAt('zap', b.x, b.y, 0.3, 0.15);
    if (Math.random() < dt * 25) Effects.burst(b.x + c * L.len, b.y + s * L.len, 0.45, { count: 2, colors: ['#ff3020', '#ffd080'], speed: 1.5, up: 1.5, size: 0.03, life: 0.3 });
    L.tick -= dt;
    const p = game.player, dx = p.x - b.x, dy = p.y - b.y;
    const along = dx * c + dy * s, side = Math.abs(-dx * s + dy * c);
    if (L.tick <= 0 && p.alive && along > 0 && along < L.len + 0.2 && side < 0.4) {
      L.tick = this.LASER_TICK;
      p.hurt(L.dmg, game, b);
    }
  },

  // ---------- shield pylons ----------
  shielded(game) { return game.robots.some(r => r.def.pylon && r.alive); },

  spawnPylons(b, game) {
    const ok = (x, y) => !Level.isWallTile(Math.floor(x), Math.floor(y)) && Level.hasLOS(b.x, b.y, x, y) &&
      [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]].every(([ox, oy]) => !Level.isBlocked(x + ox, y + oy));
    const spots = [];
    for (const d of [3.5, 2.6, 1.8]) {
      for (let k = 0; k < 24; k++) {
        const a = k / 24 * Math.PI * 2, x = b.x + Math.cos(a) * d, y = b.y + Math.sin(a) * d;
        if (ok(x, y)) spots.push({ x, y });
      }
      if (spots.length >= 2) break;
    }
    if (!spots.length) return;
    const first = spots[(Math.random() * spots.length) | 0];
    const second = spots.reduce((best, s) => Math.hypot(s.x - first.x, s.y - first.y) > Math.hypot(best.x - first.x, best.y - first.y) ? s : best, first);
    for (const s of second === first ? [first] : [first, second]) {
      const r = new Robot('pylon', s.x, s.y, b.diff, true);
      r.alerted = true;
      game.robots.push(r);
      Effects.burst(s.x, s.y, 0.6, { count: 20, colors: ['#40c0ff', '#ffffff'], speed: 2, up: 3, size: 0.04, life: 0.6 });
    }
    game.playAt('shield_ping', b.x, b.y, 1);
    game.message('THE WARDEN RAISED A SHIELD - DESTROY THE PYLONS!', '#40c0ff');
  },

  // ---------- drawing ----------
  addSprites(list, game) {
    // the laser: a line of glowing dots at eye height (thin and flickering while it charges)
    const b = this.laserBoss;
    if (b && b.alive && b.laser) {
      const L = b.laser, a = this.laserAngle(b), c = Math.cos(a), s = Math.sin(a);
      const charging = L.t < this.LASER_CHARGE, frame = ((performance.now() / 50) | 0) & 1;
      if (!charging || frame) {
        for (let d = 0.7; d < (L.len || 0); d += charging ? 0.45 : 0.18) {
          list.push({ x: b.x + c * d, y: b.y + s * d, z: 0.42, h: charging ? 0.05 : 0.14, sprite: Art.sprites.laser[frame], bright: true });
        }
      }
    }
    // shield pylons send a blue stream of energy to the Warden
    const boss = game && game.boss;
    if (boss && boss.alive) {
      const t = performance.now() / 1000;
      for (const r of game.robots) {
        if (!r.def.pylon || !r.alive) continue;
        const dx = boss.x - r.x, dy = boss.y - r.y, len = Math.hypot(dx, dy);
        for (let d = (t * 2) % 0.45; d < len; d += 0.45) {
          const k = d / len;
          list.push({ x: r.x + dx * k, y: r.y + dy * k, z: 1.15 + k * 0.5, h: 0.08, sprite: Art.sprites.link, bright: true });
        }
      }
    }

    const D = this.MISSILE_DELAY;
    for (const m of this.missiles) {
      if (m.t < 0) continue;
      // the target circle blinks faster as the missile gets close
      const blink = ((m.t * (4 + m.t * 10)) | 0) & 1;
      list.push({ x: m.x, y: m.y, z: 0, h: 0.12, sprite: Art.sprites.target[blink], bright: true });
      const fall = (m.t - (D - 0.35)) / 0.35;
      if (fall > 0) list.push({ x: m.x, y: m.y, z: 4 * (1 - fall), h: 0.5, sprite: Art.sprites.missile, bright: true });
    }
  },
};
