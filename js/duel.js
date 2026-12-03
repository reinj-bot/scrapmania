'use strict';
// 1v1 DUEL over a direct player-to-player connection (js/net.js). Each game runs its own pilot and
// sends where it is ~20 times a second. The other pilot is a Rival: a stand-in "robot" in
// game.robots, so every gun, rocket and blast that can hit a robot can hit it too. Its hurt() doesn't
// hurt it here - it tells the other game "you took N damage", and that game hurts its own pilot.
// A death sends 'dead'; the other side scores. The host's rules (first to N, guns, armor) are used.
//
// Messages: hello (name, look, duel rating), start (map + rules), s (where I am), f (I fired),
// p (a rocket/plasma/tesla/grenade left my gun - shown as a harmless copy), take (I took a pickup),
// hit, dead, re (respawned), c (quick chat), rm (I want a rematch).

const DUEL = { DAMAGE: 0.5, RESPAWN: 3, SEND_EVERY: 0.05, REFILL: 20, CHAT_WAIT: 1.5 };
const DUEL_WINS = [3, 5, 10];
const DUEL_ARMOR = [0, 50, 100];
const DUEL_CHAT = [
  { key: 'KeyZ', label: 'Z', text: 'GOOD GAME!' },
  { key: 'KeyX', label: 'X', text: 'NICE SHOT!' },
  { key: 'KeyC', label: 'C', text: 'HA HA!' },
  { key: 'KeyV', label: 'V', text: 'COME GET ME!' },
];
// Duel rank from your duel rating (everyone starts at 1000)
const DUEL_RANKS = [[0, 'SCRAP'], [900, 'BRONZE'], [1050, 'SILVER'], [1200, 'GOLD'], [1400, 'PLATINUM'], [1650, 'CHAMPION']];

class Rival extends Robot {
  constructor(x, y, game) {
    super('rival', x, y, game.diff, true);
    this.state = 'active';
    this.tx = x; this.ty = y;
    this.angle = 0;
    this.dead = false;
    this.moving = 0;
  }

  get alive() { return !this.dead; }

  // just glide to where the other game says it is
  update(dt) {
    this.animTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    this.windup = Math.max(0, this.windup - dt);
    if (this.held > 0) { this.held -= dt; return; } // in your metal hand (js/melee.js)
    const k = Math.min(1, dt * 14);
    const step = Math.hypot(this.tx - this.x, this.ty - this.y);
    if (step > 3) { this.x = this.tx; this.y = this.ty; } // too far behind (a respawn): jump there
    else { this.x += (this.tx - this.x) * k; this.y += (this.ty - this.y) * k; }
  }

  hurt(amount, dirX, dirY, game) {
    if (this.dead || Duel.result) return;
    const d = Math.max(1, Math.round(amount * DUEL.DAMAGE));
    Net.send({ t: 'hit', d });
    this.flash = 0.08;
    if (game.settings.damageNumbers) Effects.damageNumber(this, d);
  }

  sprite() {
    // front when they look your way, their back (darker) when they look away
    const p = Game.player;
    let da = this.angle - Math.atan2(p.y - this.y, p.x - this.x);
    da = Math.abs(Math.atan2(Math.sin(da), Math.cos(da)));
    const img = (da > 1.9 ? Duel.rivalBack : Duel.rivalSprite) || Art.sprites.basic.walk0;
    // a little hop with each step while walking
    const bob = this.moving > 0 ? Math.abs(Math.sin(this.animTime * 10)) * 0.05 : 0;
    return { x: this.x, y: this.y, z: bob, h: img === Duel.rivalSprite || img === Duel.rivalBack ? 1.07 : 0.95, sprite: img, flash: this.flash > 0 ? 0.75 : 0 };
  }
}

const Duel = {
  STORE: 'scrapProtocol.duel.v1',
  active: false,
  role: null,        // 'host' or 'guest'
  rival: null,
  rivalName: 'RIVAL',
  rivalRating: 1000,
  rivalSprite: null,
  rivalBack: null,
  opts: { mode: 'duel', win: 5, guns: 'pistol', armor: 0, bot: 'learn' }, // what you play when you host (saved)
  rules: null,       // the rules of the match being played (the host's)
  me: 0, them: 0,    // destroys
  sendT: 0,
  respawnT: 0,
  result: null,      // 'win' / 'lose' / 'left' at the end
  wantRematch: false, theyWantRematch: false,
  chatT: 0,
  refill: [],        // seconds each empty pickup spot has been empty
  onLobby: null,     // the menu listens: (event, text)

  // ---------- saved rules and stats ----------
  loadOpts() {
    let s = null;
    try { s = JSON.parse(Store.get(this.STORE) || 'null'); } catch (e) { s = null; }
    if (s && typeof s === 'object') {
      if (DUEL_WINS.includes(s.win)) this.opts.win = s.win;
      if (s.guns === 'all' || s.guns === 'pistol') this.opts.guns = s.guns;
      if (DUEL_ARMOR.includes(s.armor)) this.opts.armor = s.armor;
      if (['duel', 'mission', 'endless'].includes(s.mode)) this.opts.mode = s.mode;
      if (BOT_LEVELS[s.bot]) this.opts.bot = s.bot;
    }
  },
  saveOpts() { Store.set(this.STORE, JSON.stringify(this.opts)); },

  stats() {
    const t = Records.data.totals;
    if (!t.duel || typeof t.duel !== 'object') t.duel = {};
    const d = t.duel;
    for (const k of ['wins', 'losses', 'destroys', 'deaths', 'flawless']) if (!Number.isFinite(d[k])) d[k] = 0;
    if (!Number.isFinite(d.rating)) d.rating = 1000;
    return d;
  },
  rankName(rating) {
    let name = DUEL_RANKS[0][1];
    for (const [at, n] of DUEL_RANKS) if (rating >= at) name = n;
    return name;
  },
  statsText() {
    const d = this.stats();
    return 'DUEL RANK: ' + this.rankName(d.rating) + ' (' + d.rating + ')   WINS ' + d.wins + '   LOSSES ' + d.losses;
  },

  // win or lose changes your rating more when the other pilot is rated far above or below you
  record(result) {
    const d = this.stats();
    const won = result === 'win';
    const expect = 1 / (1 + Math.pow(10, (this.rivalRating - d.rating) / 400));
    const change = Math.round(32 * ((won ? 1 : 0) - expect));
    d.rating = Math.max(0, d.rating + change);
    if (won) { d.wins++; if (this.them === 0) d.flawless++; } else d.losses++;
    // new duel achievements
    const fresh = Records.check(null);
    Records.data.totals.xp += fresh.length * ACHIEVEMENT_XP;
    Records.save();
    for (const a of fresh) { Game.toasts.push({ a, t: 0 }); Sound.play('achievement'); }
    return change;
  },

  // ---------- connecting (the DUEL screen in menu.js calls these) ----------
  setup(role) {
    this.role = role;
    this.bot = false;
    this.active = false;
    this.result = null;
    Net.onOpen = () => {
      Lobby.stopHosting(); // a public game is full now: off the list
      Net.send({ t: 'hello', name: Game.settings.username || 'PILOT', av: Game.settings.avatar, r: this.stats().rating });
      if (this.role === 'host') this.lobby('connected', 'CONNECTED! STARTING...');
      else this.lobby('connected', 'CONNECTED! WAITING FOR THE HOST TO START...');
    };
    Net.onMessage = m => this.onMessage(m);
    Net.onClose = () => this.lost();
  },

  lobby(ev, text) { if (this.onLobby) this.onLobby(ev, text); },

  // PLAY VS BOT: an offline duel against GLITCH (js/duelbot.js), with your duel rules
  startBot() {
    this.role = 'host';
    this.bot = true;
    this.rivalName = 'GLITCH';
    const s = BotArt.sprites();
    this.rivalSprite = s.front; this.rivalBack = s.back;
    // co-op mode on this screen: GLITCH is your teammate instead (js/coopbot.js)
    if (this.opts.mode !== 'duel') { Coop.begin('host', this.opts.mode, Game.settings.map, Game.settings.difficulty, true); return; }
    this.begin(Game.settings.map, { win: this.opts.win, guns: this.opts.guns, armor: this.opts.armor });
  },

  // the host starts (or restarts) the match for both games with the host's rules
  hostStart() {
    const map = Game.settings.map;
    if (this.opts.mode !== 'duel') { // co-op (js/coop.js)
      Net.send({ t: 'start', map, coop: this.opts.mode, diff: Game.settings.difficulty });
      Coop.begin('host', this.opts.mode, map, Game.settings.difficulty);
      return;
    }
    const rules = { win: this.opts.win, guns: this.opts.guns, armor: this.opts.armor };
    Net.send(Object.assign({ t: 'start', map }, rules));
    this.begin(map, rules);
  },

  onMessage(m) {
    const g = Game;
    if (m.t === 'hello') {
      this.rivalName = String(m.name || 'RIVAL').toUpperCase().slice(0, 12);
      this.rivalRating = Math.max(0, Math.min(5000, Math.round(Number(m.r) || 1000)));
      this.makeSprites(m.av);
      if (this.role === 'host' && !this.active) this.hostStart();
      return;
    }
    if (m.t === 'start' && this.role === 'guest' && (!this.active || this.result)) {
      if (!LEVELS[m.map]) return;
      if (m.coop) { Coop.begin('guest', m.coop, m.map, Difficulty.clamp(m.diff)); return; }
      this.begin(m.map, {
        win: DUEL_WINS.includes(m.win) ? m.win : 5,
        guns: m.guns === 'all' ? 'all' : 'pistol',
        armor: DUEL_ARMOR.includes(m.armor) ? m.armor : 0,
      });
      return;
    }
    if (Coop.active) { Coop.onMessage(m); return; }
    if (!this.active || !this.rival) return;
    const r = this.rival;
    if (m.t === 's') {
      if (typeof m.x === 'number' && typeof m.y === 'number' && !(r.held > 0)) { r.tx = m.x; r.ty = m.y; }
      if (typeof m.a === 'number') r.angle = m.a;
      r.moving = m.m ? 1 : 0;
    } else if (m.t === 'f') {
      // they fired: hear it and see the flash where they stand
      if (WEAPONS.some(w => w.id === m.w)) g.playAt(m.w, r.x, r.y, 0.8, 0.03);
      Effects.addLight(r.x, r.y, [1, 0.8, 0.45], 3, 1, 0.07);
      r.windup = 0.08;
      if (m.w === 'flamer') this.flameFx(r);
    } else if (m.t === 'p') {
      this.ghostShot(m);
    } else if (m.t === 'take') {
      const p = g.pickups.find(q => !q.taken && Math.abs(q.x - m.x) < 0.05 && Math.abs(q.y - m.y) < 0.05);
      if (p) p.taken = true;
    } else if (m.t === 'drop') {
      const d = Duel.dropFrom(m);
      if (d) g.pickups.push(d);
    } else if (m.t === 'c') {
      const c = DUEL_CHAT[m.i];
      if (c) g.message(this.rivalName + ': ' + c.text, '#ff9a40');
    } else if (m.t === 'rm') {
      this.theyWantRematch = true;
      if (this.result && this.result !== 'left') g.message(this.rivalName + ' WANTS A REMATCH!', '#40e0ff');
      this.tryRematch();
    } else if (m.t === 'grab') {
      // they're choking you: you hang in their hand where their game says (never through a wall)
      const p = g.player;
      if (!p.alive || !Number.isFinite(m.x) || !Number.isFinite(m.y) || Math.hypot(m.x - p.x, m.y - p.y) > 3) return;
      if (!(p.grabbed > 0)) g.message(this.rivalName + ' IS CHOKING YOU!', '#ff6040');
      Level.move(p, m.x - p.x, m.y - p.y, CONFIG.PLAYER_RADIUS);
      p.grabbed = 0.3;
    } else if (m.t === 'hit') {
      const d = Math.max(0, Math.min(200, Number(m.d) || 0));
      if (d) this.takeHit(d);
    } else if (m.t === 'dead') {
      if (this.result) return;
      this.me++;
      if (!this.bot) this.stats().destroys++;
      r.dead = true;
      g.robots = g.robots.filter(x => x !== r);
      Effects.explode(r.x, r.y, 0.9, Art.palettes.basic);
      g.playAt('robot_die', r.x, r.y, 1);
      g.hitStop = 0.06;
      g.message('YOU DESTROYED ' + this.rivalName + '!', '#60ff80');
      if (this.me >= this.rules.win) this.finish('win');
    } else if (m.t === 're') {
      r.dead = false;
      r.x = r.tx = m.x; r.y = r.ty = m.y;
      if (!g.robots.includes(r)) g.robots.push(r);
    }
  },

  makeSprites(av) {
    // their pilot with their own look (anything broken falls back to the default look)
    const safe = {};
    for (const key of Object.keys(AVATAR_OPTIONS)) {
      const v = av && Number.isInteger(av[key]) ? av[key] : 0;
      safe[key] = v >= 0 && v < AVATAR_OPTIONS[key].length ? v : 0;
    }
    const front = Art.avatarCanvas(safe);
    this.rivalSprite = Art.spriteFromCanvas(front);
    // seen from behind: the same shape in shadow, with the suit color down the middle
    const back = document.createElement('canvas');
    back.width = front.width; back.height = front.height;
    const ctx = back.getContext('2d');
    ctx.drawImage(front, 0, 0);
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(8,10,14,0.72)';
    ctx.fillRect(0, 0, back.width, back.height);
    ctx.fillStyle = Art.shadeHex(AVATAR_OPTIONS.suit[safe.suit].color, 0.7);
    ctx.fillRect(9, 12, 6, 10);
    this.rivalBack = Art.spriteFromCanvas(back);
  },

  // ---------- the match ----------
  begin(map, rules) {
    this.active = true;
    this.map = map;
    this.rules = rules;
    this.me = 0; this.them = 0;
    this.result = null;
    this.respawnT = 0;
    this.wantRematch = false; this.theyWantRematch = false;
    Game.start({ mode: 'duel', map });
  },

  // Game.start calls this once the world is built.
  setupWorld(game) {
    const host = this.role === 'host';
    const mine = host ? Level.playerStart : Level.bossSpawn, theirs = host ? Level.bossSpawn : Level.playerStart;
    const p = game.player;
    p.x = mine.x; p.y = mine.y;
    p.angle = Math.atan2(theirs.y - mine.y, theirs.x - mine.x);
    p.armor = this.rules.armor;
    game.robots = []; // just the two of you
    this.rival = this.bot ? new DuelBot(theirs.x, theirs.y, game) : new Rival(theirs.x, theirs.y, game);
    game.robots.push(this.rival);
    this.refill = Level.pickupSpots.map(() => 0);
    this.startedAt = game.time;
    const tag = this.bot ? 'BOT, ' + (BOT_LEVELS[this.opts.bot] || BOT_LEVELS.learn).label : this.rankName(this.rivalRating);
    game.message('1V1 DUEL VS ' + this.rivalName + ' (' + tag + ') - FIRST TO ' + this.rules.win + ' WINS!', '#e0a030');
  },

  update(dt, game) {
    const p = game.player;
    this.updatePickups(dt, game);
    if (this.bot) Spawner.updateCrates(dt, game); // weapon crates drop now and then (GLITCH wants them too)
    // the bot comes back 3 seconds after you destroy it
    if (this.bot && this.rival && this.rival.dead && !this.result) {
      this.botRespawnT -= dt;
      if (this.botRespawnT <= 0) {
        const s = this.farSpot(p);
        this.rival.reset();
        this.onMessage({ t: 're', x: s.x, y: s.y });
      }
    }
    if (this.result) {
      if (Input.pressed.KeyN) { this.toLobby(); return; }
      if (Input.pressed.KeyY && this.result !== 'left' && !this.wantRematch) {
        this.wantRematch = true;
        Net.send({ t: 'rm' });
        game.message('WAITING FOR ' + this.rivalName + '...', '#40e0ff');
        this.tryRematch();
      }
      return;
    }
    this.chat(dt, game);
    if (!p.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawn(game);
      return;
    }
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = DUEL.SEND_EVERY;
      Net.send({ t: 's', x: +p.x.toFixed(2), y: +p.y.toFixed(2), a: +p.angle.toFixed(2), m: p.moveAmount > 0.2 ? 1 : 0 });
    }
  },

  // quick chat keys (duels and co-op)
  chat(dt, game) {
    this.chatT -= dt;
    if (this.chatT > 0) return;
    const i = DUEL_CHAT.findIndex(c => Input.pressed[c.key]);
    if (i < 0) return;
    this.chatT = DUEL.CHAT_WAIT;
    Net.send({ t: 'c', i });
    game.message('YOU: ' + DUEL_CHAT[i].text, '#a0b0c0');
  },

  // both said yes: the host starts the next match
  tryRematch() {
    if (this.bot) { if (this.wantRematch && this.result) this.begin(this.map, this.rules); return; }
    if (this.wantRematch && this.theyWantRematch && this.result && this.result !== 'left' && this.role === 'host') this.hostStart();
  },

  // empty pickup spots fill up again after a while (both games count the same way)
  updatePickups(dt, game) {
    Level.pickupSpots.forEach((spot, i) => {
      if (spot.once) return;
      if (game.pickups.some(p => p.spot === i && !p.taken)) { this.refill[i] = 0; return; }
      this.refill[i] = (this.refill[i] || 0) + dt;
      if (this.refill[i] >= DUEL.REFILL) { this.refill[i] = 0; Spawner.placePickup(game, i); }
    });
  },

  // Player.collectPickups calls this: the pickup is gone for the other player too
  // a gun the other player dropped (checked: a real gun, sane ammo)
  dropFrom(m) {
    const w = m.w | 0;
    if (!WEAPONS[w] || !Number.isFinite(+m.x) || !Number.isFinite(+m.y)) return null;
    const a = Array.isArray(m.a) ? [Math.max(0, Math.min(999, m.a[0] | 0)), Math.max(0, Math.min(999, m.a[1] | 0))] : null;
    return { x: +m.x, y: +m.y, type: 'weapon', weapon: w, ammo: a, dropped: true, spot: -1, taken: false, life: Infinity };
  },

  onTake(p) { Net.send({ t: 'take', x: +p.x.toFixed(3), y: +p.y.toFixed(3) }); },

  onFire(id) { Net.send({ t: 'f', w: id }); },

  // PlayerShots calls this for every rocket, plasma bolt, tesla ball and grenade you send out
  onShot(b) {
    const m = { t: 'p', k: b.kind, x: +b.x.toFixed(2), y: +b.y.toFixed(2), vx: +b.vx.toFixed(2), vy: +b.vy.toFixed(2), l: +b.life.toFixed(2) };
    if (b.kind === 'grenade') { m.z = +b.z.toFixed(2); m.vz = +b.vz.toFixed(2); }
    Net.send(m);
  },

  // their shot, flying on your screen. It can't hurt anything here: the real damage comes from
  // their game ('hit'). It only shows where it goes and blows up where it lands.
  ghostShot(m) {
    if (!['rocket', 'plasma', 'tesla', 'grenade'].includes(m.k)) return;
    const n = k => (Number.isFinite(m[k]) ? m[k] : 0);
    const b = { kind: m.k, x: n('x'), y: n('y'), vx: n('vx'), vy: n('vy'), life: Math.min(4, Math.max(0.05, n('l'))), t: 0, ghost: true, damage: 0, radius: 0 };
    if (m.k === 'grenade') { b.z = n('z'); b.vz = n('vz'); }
    if (Math.hypot(b.vx, b.vy) > 60 || Level.isBlocked(b.x, b.y)) return;
    PlayerShots.list.push(b);
  },

  // a copy shot reached something (a wall, you, or the end of its flight)
  ghostHit(b, game) {
    if (b.botReal) { DuelBot.blast(b, game); return; } // GLITCH's rocket or grenade: a real blast
    const x = b.x - b.vx * 0.02, y = b.y - b.vy * 0.02;
    if ((b.kind === 'rocket' || b.kind === 'grenade') && game.coop) return; // in co-op the host's game sends its explosions
    if (b.kind === 'rocket' || b.kind === 'grenade') {
      Effects.explode(x, y, b.kind === 'grenade' ? 1.3 : 1.2, Art.palettes.barrel);
      Effects.burst(x, y, 0.4, { count: 20, colors: ['#ffe070', '#ff8020', '#ff4010'], speed: 5, up: 3, size: 0.06, life: 0.6 });
      game.playAt('barrel', x, y, 1.3);
      game.shake(Math.max(0.15, 0.8 - Math.hypot(game.player.x - x, game.player.y - y) * 0.07));
    } else if (b.kind === 'tesla') {
      Effects.burst(x, y, 0.45, { count: 14, colors: ['#ffffff', '#60e0ff', '#a070ff'], speed: 2.5, up: 1.5, size: 0.03, life: 0.35 });
      Effects.addLight(x, y, [0.5, 0.85, 1], 3.5, 1.6, 0.2);
      game.playAt('zap', x, y, 0.9, 0.04);
    } else {
      Effects.burst(x, y, 0.45, { count: 7, colors: ['#40e0ff', '#ffffff', '#2080ff'], speed: 2, up: 1.5, size: 0.03, life: 0.3 });
      Effects.addLight(x, y, [0.3, 0.8, 1], 2.5, 0.8, 0.15);
      game.playAt('impact', x, y, 0.4);
    }
  },

  // their flamethrower: fire coming out of them the way they face
  flameFx(r) {
    const cols = ['#ffe070', '#ff9a20', '#ff5010', '#ffffff'].map(c => Effects.color(c));
    for (let i = 0; i < 4; i++) {
      const a = r.angle + (Math.random() - 0.5) * 0.5, sp = 5 + Math.random() * 3, life = 0.35 + Math.random() * 0.25;
      Effects.particles.push({
        x: r.x + Math.cos(r.angle) * 0.4, y: r.y + Math.sin(r.angle) * 0.4, z: 0.45 + Math.random() * 0.08,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 0.3 + Math.random() * 0.5,
        life, maxLife: life, color: cols[(Math.random() * cols.length) | 0], size: 0.04 + Math.random() * 0.04, gravity: -0.5, bright: true,
      });
    }
  },

  // damage from the other player (works even while you're on the pause screen)
  takeHit(d) {
    const g = Game, p = g.player;
    if (!p.alive || this.result) return;
    if (g.state === 'playing') { p.hurt(d, g, this.rival); return; }
    if (p.dashTime > 0) return;
    const soaked = Math.min(p.armor, d);
    p.armor -= soaked;
    p.hp -= d - soaked;
    if (p.hp <= 0) { p.hp = 0; p.alive = false; this.died(); }
  },

  // Game.gameOver calls this in a duel instead of ending the game.
  died() {
    const g = Game, p = g.player;
    p.alive = false;
    if (this.result) return;
    this.them++;
    if (!this.bot) this.stats().deaths++;
    else if (this.rival && !this.rival.dead) this.rival.onScore();
    Net.send({ t: 'dead' });
    g.playAt('player_hurt', p.x, p.y, 1);
    g.flashScreen('#ff0000', 0.5);
    g.message(this.rivalName + ' DESTROYED YOU!', '#ff4030');
    this.respawnT = DUEL.RESPAWN;
    if (this.them >= this.rules.win) this.finish('lose');
  },

  // one of the two spots farthest from someone, so nobody gets shot the moment they come back
  farSpot(from) {
    const spots = [Level.playerStart, Level.bossSpawn];
    for (const room of Level.layout.rooms) if (!room.name.startsWith('SECRET')) spots.push({ x: room.x + room.w / 2, y: room.y + room.h / 2 });
    const ok = spots.filter(s => !Level.isBlocked(s.x, s.y));
    ok.sort((a, b) => Math.hypot(b.x - from.x, b.y - from.y) - Math.hypot(a.x - from.x, a.y - from.y));
    return ok[Math.min(ok.length - 1, (Math.random() * 2) | 0)] || Level.playerStart;
  },

  respawn(game) {
    const p = game.player;
    const s = this.farSpot(this.rival);
    p.x = s.x; p.y = s.y;
    p.hp = CONFIG.PLAYER_MAX_HP; p.armor = this.rules.armor;
    p.alive = true; p.killer = null; p.hurtTimer = 0;
    game.applyVideo();
    Net.send({ t: 're', x: +s.x.toFixed(2), y: +s.y.toFixed(2) });
    game.message('BACK IN THE FIGHT!', '#40e0ff');
  },

  finish(result) {
    this.result = result;
    const g = Game;
    Sound.play(result === 'win' ? 'win' : 'gameover');
    Music.play(null);
    let change = 0;
    if (result !== 'left' && !this.bot) change = this.record(result); // bot games don't change your rating
    if (this.bot) { this.theyWantRematch = true; BotBrain.onEnd(result, this.me, this.them); }
    this.ratingChange = change;
    g.message(result === 'win' ? 'YOU WIN THE DUEL!' : result === 'lose' ? 'YOU LOST THE DUEL' : this.rivalName + ' LEFT THE DUEL', result === 'win' ? '#60ff80' : '#ff6040');
  },

  // the connection dropped
  lost() {
    if (Coop.active) { Coop.lost(); return; }
    if (this.active && !this.result) { this.finish('left'); return; }
    if (this.active && this.result) { this.result = 'left'; this.wantRematch = false; Game.message(this.rivalName + ' LEFT', '#ff6040'); return; }
    this.lobby('lost', 'THE CONNECTION WAS LOST. TRY AGAIN.');
  },

  // back to the DUEL screen with the score
  toLobby() {
    const text = this.me + this.them === 0 && this.result === 'left' ? this.rivalName + ' LEFT THE DUEL.'
      : this.me > this.them ? 'YOU WON ' + this.me + ' - ' + this.them + ' AGAINST ' + this.rivalName + '!'
        : this.me < this.them ? 'YOU LOST ' + this.me + ' - ' + this.them + ' AGAINST ' + this.rivalName + '.'
          : 'DUEL OVER ' + this.me + ' - ' + this.them + '.';
    this.leave();
    Game.toMenu();
    Menu.openDuel(text);
  },

  // stop the duel and hang up (quit to menu, back button, end of match)
  leave() {
    this.active = false;
    this.rival = null;
    Net.onClose = null;
    Coop.leave();
    Lobby.stopHosting();
    Lobby.stopBrowsing();
    Relay.stop();
    Net.close();
  },

  // ---------- HUD ----------
  draw(ctx, cam, game) {
    const W = CONFIG.WIDTH, VH = CONFIG.VIEW_H;
    const win = this.rules ? this.rules.win : 5;
    // the score, top left
    Font.draw(ctx, 'YOU ' + this.me + ' - ' + this.them + ' ' + this.rivalName, 4, 4, '#e0a030', 1, 'left');
    Font.draw(ctx, 'FIRST TO ' + win, 4, 12, '#7a8898', 1, 'left');
    // the quick chat keys, for the first few seconds
    if (game.time - (this.startedAt || 0) < 10 && !this.result) {
      Font.draw(ctx, 'CHAT: ' + DUEL_CHAT.map(c => c.label + ' ' + c.text).join('  '), 4, 20, '#5a6878', 1, 'left');
    }
    // the rival's name over their head
    const r = this.rival;
    if (r && !r.dead && Level.hasLOS(game.player.x, game.player.y, r.x, r.y)) {
      const top = Effects.project(cam, r.x, r.y, 1.05);
      if (top) Font.draw(ctx, this.rivalName, Math.round(top.sx), Math.round(top.sy) - 8, '#ff6040', 1, 'center');
    }
    if (this.result) {
      const big = this.result === 'win' ? 'YOU WIN!' : this.result === 'lose' ? 'YOU LOSE' : 'DUEL OVER';
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, VH / 2 - 22, W, 50);
      Font.draw(ctx, big, W / 2, VH / 2 - 16, this.result === 'win' ? '#60ff80' : '#ff6040', 2, 'center');
      const ch = this.ratingChange || 0;
      Font.draw(ctx, this.me + ' - ' + this.them + (ch ? '   RATING ' + (ch > 0 ? '+' : '') + ch : ''), W / 2, VH / 2, '#ffffff', 1, 'center');
      const hint = this.result === 'left' ? 'N = BACK TO THE DUEL SCREEN'
        : this.wantRematch ? 'WAITING FOR ' + this.rivalName + '...   N = LEAVE'
          : (this.theyWantRematch ? this.rivalName + ' WANTS A REMATCH!   ' : '') + 'Y = REMATCH   N = LEAVE';
      Font.draw(ctx, hint, W / 2, VH / 2 + 12, '#40e0ff', 1, 'center');
    } else if (!game.player.alive) {
      ctx.fillStyle = 'rgba(60,0,0,0.45)'; ctx.fillRect(0, 0, W, VH);
      Font.draw(ctx, 'DESTROYED BY ' + this.rivalName, W / 2, VH / 2 - 10, '#ff4030', 1, 'center');
      Font.draw(ctx, 'BACK IN ' + Math.max(1, Math.ceil(this.respawnT)), W / 2, VH / 2, '#ffffff', 1, 'center');
    }
  },
};
