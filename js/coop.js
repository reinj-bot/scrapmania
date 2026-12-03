'use strict';
// CO-OP: two pilots against the robots, over the same player-to-player connection as duels
// (js/net.js; the duel screen connects them, js/duel.js passes the messages on).
// The HOST's game is the real one: it runs the robots, the Warden and the pickups, and ~20 times a
// second sends a picture of them ('w'). The friend's game (GUEST) shows that picture: its robots are
// stand-ins (RemoteRobot) - shooting one sends the damage to the host. Robots on the host chase
// whichever pilot is closer; the friend is a Mate there, and hurting it sends 'hurt' to the friend.
// A destroyed pilot goes DOWN; standing next to them for a few seconds brings them back. Both down = game over.

const COOP = { SEND_EVERY: 0.05, REVIVE_TIME: 3, REVIVE_RANGE: 1.4, REVIVE_HP: 50 };

// The other pilot, seen in your game.
class Mate {
  constructor(x, y) {
    this.x = this.tx = x; this.y = this.ty = y;
    this.angle = 0;
    this.downed = false;
    this.moving = 0;
    this.animTime = 0;
    this.flash = 0;
    this.dashTime = 0; this.dashX = 0; this.dashY = 0; // robots read these off whoever they chase
  }

  get alive() { return !this.downed; }

  update(dt) {
    this.animTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    const k = Math.min(1, dt * 14);
    if (Math.hypot(this.tx - this.x, this.ty - this.y) > 3) { this.x = this.tx; this.y = this.ty; }
    else { this.x += (this.tx - this.x) * k; this.y += (this.ty - this.y) * k; }
  }

  // a robot hit them (only happens in the host's game): their game takes the damage
  hurt(amount, game) {
    if (this.downed || Coop.ending) return;
    Net.send({ t: 'hurt', d: Math.max(1, Math.round(amount)) });
    this.flash = 0.08;
  }

  sprite() {
    const p = Game.player;
    let da = this.angle - Math.atan2(p.y - this.y, p.x - this.x);
    da = Math.abs(Math.atan2(Math.sin(da), Math.cos(da)));
    const img = (da > 1.9 ? Duel.rivalBack : Duel.rivalSprite) || Art.sprites.basic.walk0;
    if (this.downed) return { x: this.x, y: this.y, z: 0, h: 0.5, sprite: Duel.rivalBack || img, flash: ((this.animTime * 3) | 0) & 1 ? 0.5 : 0 };
    const bob = this.moving > 0 ? Math.abs(Math.sin(this.animTime * 10)) * 0.05 : 0;
    return { x: this.x, y: this.y, z: bob, h: img === Duel.rivalSprite || img === Duel.rivalBack ? 1.13 : 0.95, sprite: img, flash: this.flash > 0 ? 0.6 : 0 };
  }
}

// A robot in the friend's game: it only shows what the host's robot is doing.
class RemoteRobot extends Robot {
  constructor(id, type, x, y, game) {
    super(type, x, y, game.diff, true);
    this.nid = id;
    this.tx = x; this.ty = y;
    this.look = null;
    this.isAlive = true;
    this.canHit = true;
    this.timer = 1;
  }

  get alive() { return this.isAlive; }
  get targetable() { return this.canHit; }

  update(dt) {
    this.flash = Math.max(0, this.flash - dt);
    const k = Math.min(1, dt * 14);
    if (Math.hypot(this.tx - this.x, this.ty - this.y) > 2) { this.x = this.tx; this.y = this.ty; }
    else { this.x += (this.tx - this.x) * k; this.y += (this.ty - this.y) * k; }
  }

  hurt(amount, dirX, dirY, game, explosive = false, source = null) {
    if (!this.canHit || Coop.ending) return;
    Net.send({ t: 'dmg', i: this.nid, d: +amount.toFixed(1), x: +dirX.toFixed(2), y: +dirY.toFixed(2), e: explosive ? 1 : 0, s: source ? String(source).slice(0, 12) : '' });
    this.flash = 0.1;
    if (game.settings.damageNumbers && amount >= 1 && !(this.def.boss && Coop.shield)) Effects.damageNumber(this, amount);
    game.playAt('robot_hurt', this.x, this.y, 0.7, 0.05);
  }

  sprite() {
    const l = this.look;
    if (!l) return { x: this.x, y: this.y, z: 0, h: this.def.height, sprite: Art.sprites[this.type].walk0 };
    return Object.assign({}, l, { x: this.x, y: this.y, flash: this.flash > 0 ? 0.75 : l.flash });
  }
}

const Coop = {
  active: false,
  role: null,          // 'host' / 'guest'
  mode: 'mission',     // 'mission' / 'endless'
  map: null,
  hostDiff: 10,
  mate: null,
  ending: false,
  paused: false,       // the host paused (the world stops for both)
  sendT: 0,
  reviveT: 0,
  shield: false,
  outbox: { snd: [], msg: [], boom: [] }, // host: sounds, messages and explosions for the friend
  muted: 0,            // host: >0 while its own pilot acts (those sounds/messages are personal)
  shots: [],           // guest: robot plasma bolts from the host's picture
  fx: [],              // guest: the Warden's laser, shield links and missile marks
  took: new Map(),     // guest: pickups I took that the host may not know about yet (id -> time)
  ids: 0,

  // ---------- start / stop ----------
  begin(role, mode, map, diff, bot = false) {
    this.active = true;
    this.role = role;
    this.bot = !!bot; // offline, with GLITCH as your teammate (js/coopbot.js)
    this.mode = mode === 'endless' ? 'endless' : 'mission';
    this.map = map;
    this.hostDiff = diff;
    this.ending = false;
    this.paused = false;
    Game.start({ mode: this.mode, map, coop: role });
  },

  // Game.start calls this once the world is built.
  setupWorld(game) {
    const p = game.player;
    const host = this.role === 'host';
    const s = host ? Level.playerStart : this.besideStart();
    p.x = s.x; p.y = s.y;
    const ms = host ? this.besideStart() : Level.playerStart;
    this.mate = this.bot ? new AllyBot(ms.x, ms.y) : new Mate(ms.x, ms.y);
    CoopTeam.reset();
    game.allies = [this.mate];
    this.shots = []; this.fx = [];
    this.took.clear();
    this.outbox = { snd: [], msg: [], boom: [] };
    this.reviveT = 0;
    this.sendT = 0;
    this.lastPickups = '';
    this.bossMusic = false;
    if (!host) {
      game.robots = [];
      game.pickups = [];
      game.miniAt = Infinity;
      game.run.level = this.hostDiff;
    }
    this.say('CO-OP ' + (this.mode === 'endless' ? 'ENDLESS' : 'MISSION') + ' WITH ' + Duel.rivalName + '!', '#40e0ff');
  },

  // the friend starts right next to the host
  besideStart() {
    const s = Level.playerStart;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
      if (!Level.isBlocked(s.x + dx, s.y + dy) && Level.hasLOS(s.x, s.y, s.x + dx, s.y + dy)) return { x: s.x + dx, y: s.y + dy };
    }
    return { x: s.x, y: s.y };
  },

  // a message just for this game
  say(text, color) { this.muted++; try { Game.message(text, color); } finally { this.muted--; } },

  leave() {
    this.active = false;
    this.bot = false;
    this.mate = null;
  },

  // ---------- every frame (both games) ----------
  update(dt, game) {
    const p = game.player, m = this.mate;
    if (!m) { if (!game.player.alive && !this.ending) this.end(false); return; } // your friend left while you were down
    m.update(dt, game);
    CoopTeam.update(dt, game);
    Duel.chat(dt, game);
    for (const s of this.shots) { s.x += s.vx * dt; s.y += s.vy * dt; s.t += dt; }
    // standing next to your downed friend brings them back
    if (m.downed && p.alive && Math.hypot(m.x - p.x, m.y - p.y) < COOP.REVIVE_RANGE) {
      this.reviveT += dt;
      if (this.reviveT >= COOP.REVIVE_TIME) {
        this.reviveT = 0;
        m.downed = false;
        if (m.revived) m.revived();
        if (this.role === 'host') CoopTeam.res.h.revives++;
        Net.send({ t: 'rev' });
        this.say('YOU BROUGHT ' + Duel.rivalName + ' BACK!', '#60ff80');
        Sound.play('pickup_health');
      }
    } else this.reviveT = Math.max(0, this.reviveT - dt * 2);
    // both down: the host ends the game for both
    if (this.role === 'host' && !p.alive && m.downed && !this.ending) { CoopTeam.finish(game, false); Net.send({ t: 'end', won: 0 }); this.end(false); return; }
    if (this.bot) return; // nobody to send to
    this.sendT -= dt;
    if (this.sendT > 0) return;
    this.sendT = COOP.SEND_EVERY;
    Net.send({ t: 's', x: +p.x.toFixed(2), y: +p.y.toFixed(2), a: +p.angle.toFixed(2), m: p.moveAmount > 0.2 ? 1 : 0, d: p.alive ? 0 : 1 });
    if (this.role === 'host') this.sendWorld(game);
  },

  // ---------- host: robots chase the closer pilot ----------
  // Robots only know game.player, so for each robot the closer living pilot stands in as "the player".
  updateRobots(dt, game) {
    const me = game.player, m = this.mate;
    for (const r of game.robots) {
      let target = me;
      if (m && m.alive && (!me.alive || Math.hypot(m.x - r.x, m.y - r.y) < Math.hypot(me.x - r.x, me.y - r.y))) target = m;
      game.player = target;
      try { r.update(dt, game); } finally { game.player = me; }
      if (r.elite) Elites.tick(r, dt);
    }
  },

  // what the robots walk towards when they can't see anyone
  flowGoal(game) {
    const m = this.mate;
    return !game.player.alive && m && m.alive ? m : game.player;
  },

  // explosions and plasma bolts hurt the friend too (called by Blast and Effects in the host's game)
  blastMate(x, y, R, dmg, game) {
    const m = this.mate;
    if (!m || !m.alive) return;
    const d = Math.hypot(m.x - x, m.y - y);
    if (d < R && Level.hasLOS(x, y, m.x, m.y)) m.hurt(Math.round(5 + dmg * (1 - d / R)), game);
  },
  boltHitsMate(b, game) {
    const m = this.mate;
    if (!m || !m.alive || Math.hypot(b.x - m.x, b.y - m.y) >= 0.35) return false;
    m.hurt(b.damage, game);
    return true;
  },

  // host: things the friend should hear and see (Game.playAt / Game.message / Effects.explode call these)
  relaySound(name, x, y, vol) {
    if (this.muted || name === 'robot_hurt' || this.outbox.snd.length >= 12) return;
    this.outbox.snd.push([name, +x.toFixed(1), +y.toFixed(1), +vol.toFixed(2)]);
  },
  relayMessage(text, color) {
    if (this.muted || this.outbox.msg.length >= 4 || /^(MOUSE|YOU: )/.test(text)) return;
    this.outbox.msg.push([text, color]);
  },
  relayBoom(x, y, scale, palette) {
    if (this.outbox.boom.length >= 8) return;
    const name = Object.keys(Art.palettes).find(k => Art.palettes[k] === palette) || 'barrel';
    this.outbox.boom.push([+x.toFixed(2), +y.toFixed(2), +scale.toFixed(2), name]);
  },

  // ---------- host: the picture of the world ----------
  spriteKey(img) {
    if (!this.keyOf) {
      this.keyOf = new Map();
      const walk = (o, path) => {
        if (!o || typeof o !== 'object') return;
        if (o.data && o.w) { this.keyOf.set(o, path); return; }
        for (const k of Object.keys(o)) walk(o[k], path ? path + '.' + k : k);
      };
      walk(Art.sprites, '');
    }
    return this.keyOf.get(img) || null;
  },
  spriteFromKey(key) {
    let o = Art.sprites;
    for (const k of String(key).split('.')) { o = o && o[k]; }
    return o && o.data ? o : null;
  },

  sendWorld(game) {
    const robots = [];
    for (const r of game.robots) {
      if (!r.nid) r.nid = ++this.ids;
      let s;
      try { s = r.sprite(); } catch (e) { continue; }
      const key = this.spriteKey(s.sprite);
      if (!key) continue;
      robots.push([r.nid, r.type, +r.x.toFixed(2), +r.y.toFixed(2), +(s.z || 0).toFixed(2), +(s.h || 1).toFixed(2), key,
        +(s.fade === undefined ? 1 : s.fade).toFixed(2), s.flash ? 1 : 0, s.mirror ? 1 : 0, s.outline || 0, s.sink ? 1 : 0,
        r.alive ? 1 : 0, r.targetable ? 1 : 0, Math.round(r.hp), r.maxHp, r.bossPhase]);
    }
    const shots = Effects.projectiles.map(b => [+b.x.toFixed(2), +b.y.toFixed(2), +b.vx.toFixed(2), +b.vy.toFixed(2)]);
    const extra = [];
    WardenMoves.addSprites(extra, game);
    const fx = [];
    for (const s of extra) {
      const key = this.spriteKey(s.sprite);
      if (key) fx.push([+s.x.toFixed(2), +s.y.toFixed(2), +s.z.toFixed(2), +s.h.toFixed(2), key]);
    }
    const msg = { t: 'w', r: robots, b: shots, fx, tm: +game.time.toFixed(2), sc: game.score, k: game.kills, wv: game.wave,
      na: +(BossFight.nextAt || 0).toFixed(1), boss: game.boss ? game.boss.nid || 0 : 0, sh: WardenMoves.shielded(game) ? 1 : 0 };
    const o = this.outbox;
    if (o.snd.length) msg.snd = o.snd;
    if (o.msg.length) msg.msg = o.msg;
    if (o.boom.length) msg.boom = o.boom;
    this.outbox = { snd: [], msg: [], boom: [] };
    // pickups only when they change
    for (const p of game.pickups) if (!p.nid) p.nid = ++this.ids;
    const pk = game.pickups.filter(p => !p.taken).map(p => [p.nid, p.type, +p.x.toFixed(2), +p.y.toFixed(2), p.weapon === undefined ? -1 : p.weapon,
      p.type === 'weapon' ? p.ammo || 0 : p.type === 'health' ? p.amt || 0 : p.shared || 0, p.by || 0]);
    const pkText = JSON.stringify(pk);
    if (pkText !== this.lastPickups || Math.random() < 0.05) { msg.pk = pk; this.lastPickups = pkText; }
    Net.send(msg);
  },

  // ---------- guest: show the host's world ----------
  applyWorld(m, game) {
    if (!Array.isArray(m.r)) return;
    const old = new Map(game.robots.map(r => [r.nid, r]));
    const list = [];
    for (const a of m.r) {
      const [id, type, x, y, z, h, key, fade, flash, mirror, outline, sink, alive, canHit, hp, maxHp, phase] = a;
      if (!ROBOTS[type]) continue;
      let r = old.get(id);
      if (!r) { r = new RemoteRobot(id, type, x, y, game); }
      else if (r.isAlive && !alive && !ROBOTS[type].explodes) Effects.explode(r.x, r.y, r.def.height, Art.palettes[type] || Art.palettes.basic);
      r.tx = x; r.ty = y;
      r.isAlive = !!alive; r.canHit = !!canHit;
      r.hp = hp; r.maxHp = maxHp; r.bossPhase = phase;
      r.state = alive ? 'active' : 'dying';
      const img = this.spriteFromKey(key);
      r.look = img ? { z, h, sprite: img, fade, flash: flash ? 0.75 : 0, mirror: !!mirror, outline, sink: !!sink } : null;
      list.push(r);
    }
    game.robots = list;
    game.boss = m.boss ? list.find(r => r.nid === m.boss) || null : null;
    const bossOn = !!(game.boss && game.boss.alive);
    if (bossOn !== !!this.bossMusic) { this.bossMusic = bossOn; Music.play(bossOn ? 'boss' : 'fight'); }
    this.shield = !!m.sh;
    this.shots = (m.b || []).map(([x, y, vx, vy]) => ({ x, y, vx, vy, t: Math.random() }));
    this.fx = (m.fx || []).map(([x, y, z, h, key]) => ({ x, y, z, h, sprite: this.spriteFromKey(key), bright: true })).filter(s => s.sprite);
    if (typeof m.tm === 'number') game.time = m.tm;
    game.score = m.sc | 0; game.kills = m.k | 0; game.wave = m.wv || 1;
    BossFight.nextAt = m.na || 0;
    for (const [name, x, y, vol] of m.snd || []) game.playAt(name, x, y, vol, 0.03);
    for (const [text, color] of m.msg || []) this.say(String(text).slice(0, 60), color);
    for (const [x, y, scale, pal] of m.boom || []) {
      Effects.explode(x, y, scale, Art.palettes[pal] || Art.palettes.barrel);
      game.shake(Math.max(0.1, 0.8 - Math.hypot(game.player.x - x, game.player.y - y) * 0.07));
    }
    if (Array.isArray(m.pk)) {
      const now = game.time;
      for (const [id, t] of this.took) if (now - t > 2) this.took.delete(id);
      game.pickups = m.pk.filter(p => !this.took.has(p[0]) && PICKUPS[p[1]]).map(([nid, type, x, y, weapon, extra, by]) => {
        const o = { nid, type, x, y, spot: -1, taken: false, life: Infinity };
        if (type === 'weapon') { o.weapon = weapon; if (Array.isArray(extra)) { o.ammo = extra; o.dropped = true; } }
        else if (type === 'health' && extra > 0) o.amt = Math.min(PICKUPS.health.amount, extra);
        else if (type === 'ammo' && extra) o.shared = 1;
        if (by === 'h' || by === 'g') o.by = by;
        return o;
      });
    }
  },

  // guest took a pickup (Player.collectPickups): tell the host it's gone
  onTake(p) {
    if (this.role !== 'guest' || !p.nid) return;
    this.took.set(p.nid, Game.time);
    Net.send({ t: 'take', i: p.nid });
  },

  addSprites(list) {
    if (this.role !== 'guest') return;
    for (const s of this.shots) list.push({ x: s.x, y: s.y, z: 0.42, h: 0.18, sprite: Art.sprites.plasma[((s.t * 12) | 0) & 1], bright: true });
    for (const s of this.fx) list.push(s);
  },

  // ---------- messages from the other game ----------
  onMessage(m) {
    const g = Game, mate = this.mate;
    if (!mate) return;
    if (m.t === 's') {
      if (typeof m.x === 'number' && typeof m.y === 'number') { mate.tx = m.x; mate.ty = m.y; }
      if (typeof m.a === 'number') mate.angle = m.a;
      mate.moving = m.m ? 1 : 0;
      const down = !!m.d;
      if (down && !mate.downed && this.role === 'host') CoopTeam.res.g.downs++;
      if (down && !mate.downed) this.say(Duel.rivalName + ' IS DOWN! STAND NEXT TO THEM TO BRING THEM BACK', '#ff6040');
      mate.downed = down;
    } else if (m.t === 'w' && this.role === 'guest') {
      this.applyWorld(m, g);
    } else if (m.t === 'f') {
      if (WEAPONS.some(w => w.id === m.w)) g.playAt(m.w, mate.x, mate.y, 0.6, 0.03);
      Effects.addLight(mate.x, mate.y, [1, 0.8, 0.45], 3, 1, 0.07);
      if (m.w === 'flamer') Duel.flameFx(mate);
    } else if (m.t === 'p') {
      Duel.ghostShot(m);
    } else if (m.t === 'dmg' && this.role === 'host') {
      const r = g.robots.find(x => x.nid === m.i);
      const d = Math.max(0, Math.min(2000, Number(m.d) || 0));
      if (r && d) CoopTeam.mateHit(r, d, Number(m.x) || 0, Number(m.y) || 0, g, !!m.e, m.s || 'coop');
    } else if (m.t === 'drop' && this.role === 'host') {
      const d = m.k ? CoopTeam.fromMessage(m) : Duel.dropFrom(m);
      if (d) g.pickups.push(d);
    } else if (m.t === 'ping') {
      CoopTeam.onPing(m, g);
    } else if (m.t === 'res' && this.role === 'guest') {
      CoopTeam.onResults(m, g);
    } else if (m.t === 'take' && this.role === 'host') {
      const p = g.pickups.find(q => q.nid === m.i);
      if (p) p.taken = true;
    } else if (m.t === 'hurt') {
      const d = Math.max(0, Math.min(300, Number(m.d) || 0));
      if (d) this.takeHit(d);
    } else if (m.t === 'rev') {
      if (this.role === 'host' && !g.player.alive) CoopTeam.res.g.revives++;
      this.revive(g);
    } else if (m.t === 'pause') {
      this.paused = !!m.on;
      if (this.paused) this.say(Duel.rivalName + ' PAUSED THE GAME', '#e0a030');
    } else if (m.t === 'end') {
      this.end(!!m.won);
    } else if (m.t === 'c') {
      const c = DUEL_CHAT[m.i];
      if (c) this.say(Duel.rivalName + ': ' + c.text, '#ff9a40');
    }
  },

  // a robot in the host's game hit you (works even on your pause screen)
  takeHit(d) {
    const g = Game, p = g.player;
    if (!p.alive || this.ending) return;
    if (g.state === 'playing') { p.hurt(d, g, null); return; }
    const soaked = Math.min(p.armor, d);
    p.armor -= soaked;
    p.hp -= d - soaked;
    if (p.hp <= 0) { p.hp = 0; this.downed(); }
  },

  // Game.gameOver calls this in co-op: you go down instead of losing
  downed() {
    const g = Game, p = g.player;
    p.alive = false; p.hp = 0;
    if (this.role === 'host') CoopTeam.res.h.downs++;
    g.playAt('player_hurt', p.x, p.y, 1);
    g.flashScreen('#ff0000', 0.5);
    g.applyVideo(0.8);
    this.say('YOU ARE DOWN! ' + Duel.rivalName + ' CAN BRING YOU BACK', '#ff4030');
    if (this.bot) return;
    Net.send({ t: 's', x: +p.x.toFixed(2), y: +p.y.toFixed(2), a: +p.angle.toFixed(2), m: 0, d: 1 });
  },

  revive(g) {
    const p = g.player;
    if (p.alive || this.ending) return;
    p.alive = true; p.hp = COOP.REVIVE_HP; p.hurtTimer = 0; p.killer = null;
    g.applyVideo();
    this.say(Duel.rivalName + ' BROUGHT YOU BACK!', '#60ff80');
    Sound.play('pickup_health');
  },

  // the game is over for both (won = the Warden is down in a Mission)
  end(won) {
    if (this.ending) return;
    this.ending = true;
    const g = Game;
    if (g.state === 'paused') g.unpause();
    if (won) {
      if (this.role === 'guest') { g.run.bossKills++; g.run.bossMaps[Level.mapId] = 1; }
      g.win();
    } else {
      g.player.alive = false;
      g.gameOver();
    }
  },

  // the host's game says the Warden is down for good (Game.win)
  onWin() { if (this.role === 'host' && !this.ending) { this.ending = true; CoopTeam.finish(Game, true); Net.send({ t: 'end', won: 1 }); } },

  onPause(on) { if (this.role === 'host') Net.send({ t: 'pause', on: on ? 1 : 0 }); },

  lost() {
    const g = Game;
    if (!this.active) return;
    if (g.state === 'playing' || g.state === 'paused') {
      this.say(Duel.rivalName + ' LEFT THE GAME', '#ff6040');
      if (this.role === 'guest') { this.ending = true; if (!CoopTeam.res.done) CoopTeam.res = null; g.player.alive = false; if (g.state === 'paused') g.unpause(); g.gameOver(); }
      else if (this.mate) { this.mate.downed = true; g.allies = []; this.mate = null; }
    }
  },

  // ---------- HUD ----------
  draw(ctx, cam, game) {
    const W = CONFIG.WIDTH, VH = CONFIG.VIEW_H, m = this.mate, p = game.player;
    if (m && Level.hasLOS(p.x, p.y, m.x, m.y)) {
      const top = Effects.project(cam, m.x, m.y, m.downed ? 0.6 : 1.05);
      if (top) Font.draw(ctx, m.downed ? Duel.rivalName + ' - DOWN' : Duel.rivalName, Math.round(top.sx), Math.round(top.sy) - 8, m.downed ? '#ff6040' : '#40e0ff', 1, 'center');
    }
    if (m && m.downed && p.alive) {
      const txt = this.reviveT > 0 ? 'BRINGING ' + Duel.rivalName + ' BACK...' : Duel.rivalName + ' IS DOWN - GO TO THEM!';
      Font.draw(ctx, txt, W / 2, VH - 30, '#ff9a40', 1, 'center');
      if (this.reviveT > 0) {
        ctx.fillStyle = '#20262e'; ctx.fillRect(W / 2 - 40, VH - 21, 80, 4);
        ctx.fillStyle = '#60ff80'; ctx.fillRect(W / 2 - 40, VH - 21, Math.round(80 * this.reviveT / COOP.REVIVE_TIME), 4);
      }
    }
    if (!p.alive && !this.ending) {
      ctx.fillStyle = 'rgba(60,0,0,0.4)'; ctx.fillRect(0, 0, W, VH);
      Font.draw(ctx, 'YOU ARE DOWN', W / 2, VH / 2 - 10, '#ff4030', 1, 'center');
      Font.draw(ctx, m ? 'WAIT FOR ' + Duel.rivalName + ' TO BRING YOU BACK' : 'YOUR TEAMMATE LEFT', W / 2, VH / 2, '#ffffff', 1, 'center');
    }
    if (this.paused && this.role === 'guest') Font.draw(ctx, Duel.rivalName + ' PAUSED THE GAME', W / 2, 30, '#e0a030', 1, 'center');
    CoopTeam.draw(ctx, cam, game);
  },
};
