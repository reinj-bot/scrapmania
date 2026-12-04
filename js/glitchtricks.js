'use strict';
// GLITCH uses the map like you do: turrets and stations (js/gadgets.js), electric floors (js/traps.js)
// and barrels (js/barrels.js).
// - 1v1 (DuelBot, js/duelbot.js): he hacks a turret so it shoots YOU (he can take yours over too, and
//   you can hack his back). Shooting him while he hacks stops it. He uses the health, shield and ammo
//   stations, shoots a fuse box when you stand on its electric floor, and shoots a barrel you stand by.
// - Co-op (AllyBot, js/coopbot.js): the same tricks against the robots. His turrets shoot robots, he
//   heals at health stations, and he only blows up barrels and floors with robots on them, never you.

const TRICKS = {
  HACK_AGAIN: 25,     // seconds before he hacks another turret
  LOOK_EVERY: 0.3,    // how often he checks for a barrel or fuse box to shoot
  AFTER_TRICK: 2.5,   // and the wait after he used one
  SEE: 18,            // how far he spots barrels and fuse boxes
  BARREL_NEAR: 2.2,   // a target this close to a barrel gets blown up
  BARREL_SAFE: 3.6,   // he never blows up a barrel this close to himself or a friend
  TURRET_DIST: 20,    // how far he walks for a turret (1v1)
  STATION_DIST: 14,   // and for a station
  USE_DIST: 1.3,      // close enough to use it
  TURRET_SHOT: 8,     // damage of his turret's shots at you (1v1)
  TURRET_EVERY: 0.45, // seconds between those shots
  TURRET_AIM: 0.55,   // how often they hit
};

const GlitchTricks = {
  // the closest gadget within range that ok() accepts
  nearest(x, y, range, ok) {
    let best = null, bd = range;
    for (const g of Gadgets.list) {
      if (!ok(g)) continue;
      const d = Math.hypot(g.x - x, g.y - y);
      if (d < bd) { bd = d; best = g; }
    }
    return best;
  },

  goal(g, kind) { return { x: g.x, y: g.y, kind, gadget: g }; },

  // a turret he can hack: a free one, or (1v1) one that fights for you
  hackable(g, duel) {
    return g.kind === 'turret' && (g.state === 'ready' || (duel && g.state === 'active' && g.owner !== 'glitch'));
  },

  hacking(bot) { const g = bot.hackG; return g && g.state === 'hacking' && g.hacker === bot ? g : null; },

  // standing at the gadget it walked to: hack it or use it
  arrive(bot, goal, game, duel) {
    const g = goal && goal.gadget;
    if (!g || Math.hypot(g.x - bot.x, g.y - bot.y) > TRICKS.USE_DIST) return;
    if (goal.kind === 'hack' && this.hackable(g, duel)) this.startHack(bot, g, game, duel);
    else if (goal.kind === 'station' && g.state === 'ready') this.useStation(bot, g, game, duel);
  },

  startHack(bot, g, game, duel) {
    g.prev = g.state === 'active' ? { timer: g.timer, owner: g.owner } : null; // yours comes back if he's stopped
    g.state = 'hacking'; g.progress = 0; g.hacker = bot;
    bot.hackG = g;
    bot.hackCd = game.time + TRICKS.HACK_AGAIN;
    game.playAt('switch_on', g.x, g.y, 0.9);
    if (duel) game.message(g.prev ? 'GLITCH IS HACKING YOUR TURRET! SHOOT HIM TO STOP IT' : 'GLITCH IS HACKING A TURRET! SHOOT HIM TO STOP IT', '#ff3cc8');
    else Coop.say('GLITCH: HACKING A TURRET FOR US. COVER ME.', '#ff3cc8');
  },

  // Gadgets.updateTurret: his hack is done
  hacked(g, game) {
    game.playAt('switch_on', g.x, g.y, 1);
    if (game.mode === 'duel') game.message('GLITCH HACKED A TURRET - IT SHOOTS YOU NOW!', '#ff3cc8');
    else Coop.say('GLITCH: TURRET ONLINE. IT\'S ON OUR SIDE.', '#ff3cc8');
  },

  // 1v1: he got shot while hacking - the hack stops
  hurt(bot, game) {
    const g = this.hacking(bot);
    if (g) Gadgets.stopHack(g, game, 'YOU STOPPED GLITCH\'S HACK!');
  },

  useStation(bot, g, game, duel) {
    const def = GADGETS[g.kind];
    if (g.kind === 'health') bot.hp = Math.min(CONFIG.PLAYER_MAX_HP, bot.hp + def.amount);
    else if (g.kind === 'shield') bot.armor = Math.min(CONFIG.ARMOR_MAX, (bot.armor || 0) + def.amount);
    else if (g.kind === 'ammo') {
      bot.grenades = Math.min(CONFIG.GRENADE.max, (bot.grenades || 0) + 1);
      if (bot.guns && bot.guns.has('rocket')) bot.rockets = Math.min(8, bot.rockets + 2);
    } else return;
    Gadgets.recharge(g, def);
    game.playAt(g.kind === 'ammo' ? 'pickup_ammo' : 'pickup_health', g.x, g.y, 0.8);
    const name = g.kind.toUpperCase() + ' STATION';
    if (duel) game.message('GLITCH USED THE ' + name, '#ff3cc8');
    else Coop.say('GLITCH: USED THE ' + name + '.', '#ff3cc8');
  },

  // a shot at a barrel or fuse box: you see a magenta tracer and hear it
  shot(bot, x, y, game) {
    bot.angle = Math.atan2(y - bot.y, x - bot.x);
    bot.flash = 0.03;
    game.playAt('ar', bot.x, bot.y, 0.6, 0.03);
    Effects.addLight(bot.x, bot.y, [1, 0.3, 0.8], 2.5, 1, 0.06);
    const n = Math.ceil(Math.hypot(x - bot.x, y - bot.y) * 2);
    for (let i = 1; i < n; i++) {
      const k = i / n;
      Effects.burst(bot.x + (x - bot.x) * k, bot.y + (y - bot.y) * k, 0.45, { count: 1, colors: ['#ff3cc8', '#ffffff'], speed: 0, up: 0, size: 0.02, life: 0.1, gravity: 0 });
    }
  },

  // a barrel next to enough foes (and not next to a friend) that he can see: shoot it
  tryBarrel(bot, game, foes, friends, need) {
    for (const b of Barrels.list) {
      if (!b.alive || b.fuse > 0) continue;
      const d = Math.hypot(b.x - bot.x, b.y - bot.y);
      if (d < TRICKS.BARREL_SAFE || d > TRICKS.SEE) continue;
      if (friends.some(f => Math.hypot(f.x - b.x, f.y - b.y) < TRICKS.BARREL_SAFE)) continue;
      if (foes.filter(f => Math.hypot(f.x - b.x, f.y - b.y) < TRICKS.BARREL_NEAR).length < need) continue;
      if (!Level.hasLOS(bot.x, bot.y, b.x, b.y)) continue;
      this.shot(bot, b.x, b.y, game);
      Barrels.ignite(b, 0.05);
      return true;
    }
    return false;
  },

  // an electric floor with enough foes on it (and no friend): shoot its fuse box
  tryFuse(bot, game, foes, friends, need, duel) {
    for (const t of Traps.list) {
      if (t.active > 0 || t.cooldown > 0) continue;
      if (friends.some(f => Traps.onTrap(t, f.x, f.y))) continue;
      if (foes.filter(f => Traps.onTrap(t, f.x, f.y)).length < need) continue;
      const face = this.fuseFace(bot, t);
      if (!face) continue;
      this.shot(bot, face.x, face.y, game);
      if (Traps.trigger(t.fx, t.fy, game)) {
        if (duel) game.message('GLITCH SHOT THE FUSE BOX - GET OFF THE FLOOR!', '#ff3cc8');
        else Coop.say('GLITCH: FRYING THEM.', '#ff3cc8');
      }
      return true;
    }
    return false;
  },

  // the side of the fuse box's wall he can see (it sits in a wall)
  fuseFace(bot, t) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (Level.isWallTile(t.fx + dx, t.fy + dy)) continue;
      const x = t.fx + 0.5 + dx * 0.55, y = t.fy + 0.5 + dy * 0.55;
      if (Math.hypot(x - bot.x, y - bot.y) < TRICKS.SEE && Level.hasLOS(bot.x, bot.y, x, y)) return { x, y };
    }
    return null;
  },

  // ---------- 1v1 ----------
  // the closest ready station of this kind he would walk to (or null)
  station(bot, kind) {
    const g = this.nearest(bot.x, bot.y, TRICKS.STATION_DIST, s => s.kind === kind && s.state === 'ready');
    return g && this.goal(g, 'station');
  },

  // DuelBot.pickGoal: a turret to hack or a station to use (or null)
  duelGoal(bot, game, sees, dist) {
    const s = bot.skill, hg = this.hacking(bot);
    if (hg) return this.goal(hg, 'hack'); // keep hacking
    const station = kind => this.station(bot, kind);
    if (bot.hp < 30 + 25 * s) { const g = station('health'); if (g) return g; }
    if (!sees && (bot.armor || 0) < 40) { const g = station('shield'); if (g) return g; }
    if (!sees && (bot.grenades === 0 || (bot.guns.has('rocket') && bot.rockets === 0))) { const g = station('ammo'); if (g) return g; }
    if (s > 0.2 && bot.hp > 45 && (!sees || dist > 9) && game.time >= (bot.hackCd || 0)) {
      const g = this.nearest(bot.x, bot.y, TRICKS.TURRET_DIST, t => this.hackable(t, true));
      if (g) return this.goal(g, 'hack');
    }
    return null;
  },

  // DuelBot.update: use the gadget it reached, then now and then a barrel or fuse box next to you
  duelTick(bot, game, dt) {
    this.arrive(bot, bot.goal, game, true);
    if ((bot.trickT = (bot.trickT || 0) - dt) > 0) return;
    bot.trickT = TRICKS.LOOK_EVERY;
    const p = game.player;
    if (!p.alive || Math.random() > 0.35 + 0.6 * bot.skill) return;
    if (this.tryBarrel(bot, game, [p], [bot], 1) || this.tryFuse(bot, game, [p], [bot], 1, true)) bot.trickT = TRICKS.AFTER_TRICK;
  },

  // his turret's shot at you (Gadgets.updateTurret)
  turretShoot(g, dt, game) {
    g.fireTimer -= dt;
    if (g.fireTimer > 0) return;
    const p = game.player, d = Math.hypot(p.x - g.x, p.y - g.y);
    if (!p.alive || d > GADGETS.turret.range || !Level.hasLOS(g.x, g.y, p.x, p.y)) return;
    g.fireTimer = TRICKS.TURRET_EVERY;
    g.aim = Math.atan2(p.y - g.y, p.x - g.x);
    const hit = Math.random() < TRICKS.TURRET_AIM * (p.moveAmount > 0.5 ? 0.75 : 1);
    const a = g.aim, off = hit ? 0 : (Math.random() - 0.5) * 1.4;
    const end = { x: p.x - Math.sin(a) * off, y: p.y + Math.cos(a) * off };
    if (hit) Duel.takeHit(TRICKS.TURRET_SHOT);
    Effects.sparks(end.x, end.y, 0.5, 3);
    Effects.addLight(g.x, g.y, [1, 0.3, 0.8], 3, 1, 0.06);
    for (let k = 1; k < 4; k++) {
      const t = k / 4;
      Effects.burst(g.x + (end.x - g.x) * t, g.y + (end.y - g.y) * t, 0.55, { count: 1, colors: ['#ff80e0'], speed: 0.1, up: 0, size: 0.025, life: 0.08, gravity: 0 });
    }
    game.playAt('smg', g.x, g.y, 0.5, 0.05);
  },

  // ---------- co-op ----------
  // AllyBot.update: a health station when he's hurt, a turret when no robot is in sight (near you)
  allyGoal(bot, game, target) {
    const hg = this.hacking(bot);
    if (hg) return this.goal(hg, 'hack');
    const p = game.player;
    const near = (kind, range) => this.nearest(bot.x, bot.y, range, g => g.kind === kind && g.state === 'ready' && Math.hypot(g.x - p.x, g.y - p.y) < 12);
    if (bot.hp < 50) { const g = near('health', 12); if (g) return this.goal(g, 'station'); }
    if (!target && game.time >= (bot.hackCd || 0)) { const g = near('turret', 14); if (g) return this.goal(g, 'hack'); }
    return null;
  },

  // AllyBot.update: barrels and electric floors with 2 or more robots by them (never you or him)
  allyTick(bot, game, dt) {
    if ((bot.trickT = (bot.trickT || 0) - dt) > 0) return;
    bot.trickT = TRICKS.LOOK_EVERY;
    const foes = game.robots.filter(r => r.alive && r.targetable);
    if (foes.length < 2) return;
    const friends = [game.player, bot];
    if (this.tryBarrel(bot, game, foes, friends, 2) || this.tryFuse(bot, game, foes, friends, 2, false)) bot.trickT = TRICKS.AFTER_TRICK;
  },
};
