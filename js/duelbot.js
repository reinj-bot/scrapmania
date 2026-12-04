'use strict';
// PLAY VS BOT: an offline 1v1 duel against GLITCH, a robot pilot with its own look.
// It plugs into js/duel.js as the Rival: nothing goes over the internet. Its hits call Duel.takeHit.
//
// GLITCH LEARNS (the default level): it keeps a skill number (saved) that goes up when you beat it and
// down when it beats you, and shifts a little during a match too - so it stays a fair fight however you
// play. It also learns your habits: the range you hurt it from most (it then fights at the range you're
// weakest at), whether you keep moving (it leads its shots and uses splash) and your favorite gun.
// It also READS YOU (BotBrain, saved, and updated during the match):
// - WHEN YOU SHOOT: how fast you open fire after you see it (it dashes just before), how long you hold the
//   trigger and how well you aim (it breaks line of sight from good shooters), and it rushes you while you reload.
// - HOW YOU DODGE: which side you step to when it shoots, how often you dash, and how often you change
//   direction - it aims where you're going, and right after you dash (while your dash recharges) it
//   fires its best shot.
// - HIDDEN HABITS (readMore): whether you shoot your magazine dry or reload early (it counts your bullets
//   and pushes in when you're about to run out), whether you run for a medkit when you're low (it meets
//   you there), your favorite spots on each map (it's ready when you show up there), whether you throw a
//   grenade around a corner (it stops following you there), whether you chase it when it's hurt (it waits
//   around a corner for you instead), and whether you use the metal arm (it stays out of reach).
// - YOUR GUNS (BOT_COUNTERS): it sees the gun in your hands and remembers which guns you fight with most.
//   It fights each one its own way (shotgun: keeps its distance; sniper: side-steps all the time and
//   dashes when you scope in; rockets: gets in your face...), better the more it has seen that gun,
//   and picks its own two guns to beat your favorite one.
// - YOUR STYLE (readStyle): the side you miss it on most (it steps that way more), how fast you turn
//   (slow turners get flanked), which way you dash (it shoots where you land), which way you run from its
//   grenades (it throws them there), whether you rush in angry after it gets you (it sets a trap), whether
//   you play safe when ahead and rush when behind (it pushes or waits), where you go after you come back
//   (it waits on that path) and which pickups you go for (it gets there first or camps them).
// - YOUR MAPS (BotBrain.maps): how well you do on each map against it. On a map where you do better than
//   usual it plays harder (LEARNS level only), and it tells you it knows.
// - YOUR TIME OF DAY (BotBrain.times): the same for morning / afternoon / evening / night (your computer's clock).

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
  bestMap: ['THIS IS YOUR BEST MAP. I CAME PREPARED.', 'YOU WIN A LOT HERE. NOT TODAY.', 'YOUR FAVORITE MAP? I STUDIED IT TOO.'],
  worstMap: ['YOU NEVER DO WELL ON THIS MAP. SHOW ME SOMETHING NEW.', 'THIS MAP IS MINE AND YOU KNOW IT.'],
  bestTime: ['YOU ALWAYS PLAY WELL AT THIS HOUR. I SET AN ALARM.', 'YOUR BEST TIME OF DAY? MINE TOO.'],
  worstTime: ['YOU ARE NOT AT YOUR BEST AT THIS HOUR. I KNOW.', 'GETTING TIRED? YOU ALWAYS STRUGGLE AT THIS HOUR.'],
  learned: ['I HAVE STUDIED YOUR MOVES.', 'I REMEMBER HOW YOU PLAY.', 'LOADING YOUR HABITS... DONE.'],
  scored: ['CALCULATED.', 'DELETED.', 'TOO SLOW, PILOT.', 'ERROR 404: YOUR DODGE NOT FOUND.', 'THAT ONE IS GOING IN MY HIGHLIGHT REEL.', 'PREDICTABLE.'],
  died: ['REBOOTING... THAT WAS A FLUKE.', 'OUCH. NOTED IN MY LOGS.', 'LUCKY SHOT. PROBABLY.', 'SYSTEM DAMAGE. I WILL REMEMBER THAT.', 'RECALCULATING...'],
  adapt: ['ADAPTING TO YOUR STYLE...', 'UPGRADING MY AIM...', 'OK. NO MORE MR. NICE ROBOT.'],
  readLeft: ['YOU ALWAYS DODGE LEFT.', 'LEFT AGAIN? I SAW THAT COMING.'],
  readRight: ['YOU ALWAYS DODGE RIGHT.', 'RIGHT AGAIN? PREDICTABLE.'],
  readDash: ['YOU DASH EVERY TIME I SHOOT. NOW YOUR DASH IS EMPTY.', 'NICE DASH. NOW WHAT?'],
  readOpen: ['YOU SHOOT THE MOMENT YOU SEE ME. I KNOW.', 'I KNOW WHEN YOU WILL PULL THE TRIGGER.'],
  readReload: ['RELOADING? BAD IDEA.', 'I HEARD THAT RELOAD.'],
  readAmmo: ['YOU ALWAYS SHOOT UNTIL YOU ARE EMPTY. I COUNTED.', 'THAT WAS YOUR LAST BULLET, WASN\'T IT?'],
  readEarly: ['YOU RELOAD AFTER EVERY BURST. I KNOW THE PAUSE.'],
  readMed: ['GOING FOR A MEDKIT? I\'LL MEET YOU THERE.', 'I KNOW WHERE YOU GO WHEN YOU\'RE HURT.'],
  readSpot: ['THIS IS YOUR FAVORITE SPOT. I CHECKED.', 'YOU ALWAYS COME BACK HERE.'],
  readNade: ['NOT FALLING FOR THAT GRENADE AGAIN.', 'I KNOW YOU THROW ONE AROUND THE CORNER.'],
  readChase: ['I KNEW YOU WOULD FOLLOW ME.', 'CHASING A HURT ROBOT? CLASSIC MISTAKE.'],
  readArm: ['KEEPING MY DISTANCE FROM THAT ARM.', 'NO MORE PUNCHES FOR YOU.'],
  readWeak: ['YOU MISS A LOT WHEN I GO THIS WAY.', 'FOUND YOUR WEAK SIDE.'],
  readTurn: ['YOU TURN TOO SLOWLY. I AM BEHIND YOU.', 'LOOK BEHIND YOU. TOO LATE.'],
  readDashDir: ['I KNEW WHICH WAY YOU WOULD DASH.', 'SAME DASH AS ALWAYS.'],
  readNadeEsc: ['YOU ALWAYS RUN THE SAME WAY FROM MY GRENADES.', 'RUNNING FROM MY GRENADE? THAT WAY IS COVERED.'],
  readTilt: ['ANGRY? YOU ALWAYS RUSH IN AFTER I GET YOU.', 'COME AT ME. I AM WAITING.'],
  readLead: ['PLAYING IT SAFE NOW THAT YOU ARE AHEAD? I AM COMING.', 'HIDING WITH THE LEAD? NOT TODAY.'],
  readBehind: ['YOU RUSH WHEN YOU ARE BEHIND. I CAN BE PATIENT.', 'DESPERATE? I CAN WAIT.'],
  readRespawn: ['I KNOW WHERE YOU GO AFTER YOU COME BACK.', 'SAME ROUTE AS LAST TIME.'],
  readPickup: ['WAITING FOR THIS PICKUP? ME TOO.', 'YOUR FAVORITE PICKUP IS MINE NOW.'],
  readAim: ['YOUR AIM IS GOOD. I WILL NOT STAND STILL.', 'SHARP SHOOTER DETECTED. TAKING COVER.'],
  won: ['VICTORY.EXE COMPLETE. GG.', 'GG. UPLOADING YOUR MISTAKES TO MY BRAIN.'],
  lost: ['IMPOSSIBLE... RECALIBRATING FOR NEXT TIME.', 'YOU WIN THIS ONE. I AM LEARNING.'],
};

// How GLITCH fights each of your guns. min/max: the distance it keeps; jukes: how often it changes
// side-step direction (2 = twice as often); dodge: extra chance to dash out of your projectiles;
// pick: its own two guns against it; line: what it says when it sees you holding it.
const BOT_COUNTERS = {
  shotgun:   { min: 7, jukes: 1.2, pick: ['ar', 'sniper'], line: 'SHOTGUN AGAIN? I WILL STAY RIGHT OVER HERE.' },
  flamer:    { min: 6, jukes: 1.2, pick: ['ar', 'sniper'], line: 'A FLAMETHROWER ONLY WORKS UP CLOSE. I KNOW.' },
  smg:       { min: 8, jukes: 1.3, pick: ['ar', 'sniper'], line: 'SMG FAN? I WILL KEEP MY DISTANCE.' },
  sniper:    { jukes: 3, scopeDash: true, pick: ['smg', 'shotgun'], line: 'SNIPER? GOOD LUCK HITTING A MOVING TARGET.' },
  ar:        { jukes: 1.6, pick: ['shotgun', 'smg'], line: 'ASSAULT RIFLE? LET\'S SEE WHO AIMS BETTER.' },
  rocket:    { max: 2.8, jukes: 1.5, dodge: 0.25, pick: ['shotgun', 'smg'], line: 'ROCKETS? YOU WON\'T FIRE ONE AT YOUR OWN FEET.' },
  plasmagun: { jukes: 1.3, dodge: 0.3, pick: ['ar', 'sniper'], line: 'PLASMA IS SLOW. I CAN SEE IT COMING.' },
  tesla:     { jukes: 1.3, dodge: 0.3, pick: ['ar', 'sniper'], line: 'THAT LIGHTNING BALL IS SLOW. I SEE IT.' },
};

// What GLITCH remembers about you between games (saved in the browser).
const BotBrain = {
  KEY: 'scrapProtocol.glitch.v1',
  data: null,

  load() {
    if (this.data) return this.data;
    let d = null;
    try { d = JSON.parse(Store.get(this.KEY) || 'null'); } catch (e) { d = null; }
    const ok = v => Number.isFinite(v), obj = v => !!v && typeof v === 'object' && !Array.isArray(v);
    d = d && typeof d === 'object' ? d : {};
    this.data = {
      skill: ok(d.skill) ? Math.max(0.1, Math.min(1, d.skill)) : 0.45,
      dist: Array.isArray(d.dist) && d.dist.length === 3 && d.dist.every(ok) ? d.dist : [1, 1, 1], // your damage by range
      moving: ok(d.moving) ? d.moving : 0.5,  // how often you move while fighting (0-1)
      guns: d.guns && typeof d.guns === 'object' ? d.guns : {},
      matches: ok(d.matches) ? d.matches : 0,
      // how you shoot and dodge (running averages)
      openDelay: ok(d.openDelay) ? d.openDelay : 0.6,     // seconds from seeing GLITCH to your first shot
      burst: ok(d.burst) ? d.burst : 0.8,                 // how long you hold the trigger
      accuracy: ok(d.accuracy) ? d.accuracy : 0.3,        // your shots that hit it
      dodgeSide: ok(d.dodgeSide) ? d.dodgeSide : 0,       // which way you step when it shoots: +1 = its right (your left), -1 = its left
      dashOnFire: ok(d.dashOnFire) ? d.dashOnFire : 0.3,  // how often you dash right after it shoots
      rhythm: ok(d.rhythm) ? d.rhythm : 1.0,              // seconds between your side-step direction changes
      reads: ok(d.reads) ? d.reads : 0,                   // how much it has seen (confidence)
      // hidden habits
      reloadAt: ok(d.reloadAt) ? d.reloadAt : 0.3,        // how full your magazine is when you reload (0 = you shoot it dry)
      medRun: ok(d.medRun) ? d.medRun : 0.4,              // how often you go for a medkit when you're low
      cornerNade: ok(d.cornerNade) ? d.cornerNade : 0.2,  // how often you throw a grenade after it leaves your sight
      chase: ok(d.chase) ? d.chase : 0.4,                 // how often you chase it when it's hurt and backs off
      melee: ok(d.melee) ? d.melee : 0.1,                 // how often you punch or choke it up close
      spots: d.spots && typeof d.spots === 'object' ? d.spots : {}, // per map: the rooms you fight it from
      held: d.held && typeof d.held === 'object' ? d.held : {},     // seconds you fought it with each gun
      maps: d.maps && typeof d.maps === 'object' ? d.maps : {},     // per map: { me: your destroys, them: its destroys, games, wins }
      times: d.times && typeof d.times === 'object' ? d.times : {}, // the same per time of day (morning / afternoon / evening / night)
      scopeTime: ok(d.scopeTime) ? d.scopeTime : 0.8,               // how long you aim the scope before the shot
      // your style
      weak: obj(d.weak) ? d.weak : {},                              // your shots and hits while it steps left / right (ls, lh, rs, rh)
      turnTime: ok(d.turnTime) ? d.turnTime : 0.45,                 // seconds you need to turn around to it
      dashDir: obj(d.dashDir) ? d.dashDir : {},                     // your dashes: f (at it), b (away), l, r
      nadeEsc: ok(d.nadeEsc) ? d.nadeEsc : 0,                       // which way you run from its grenades (+1 / -1 sideways)
      nadeBack: ok(d.nadeBack) ? d.nadeBack : 0.5,                  // how often you run straight back from them
      nadeSeen: ok(d.nadeSeen) ? d.nadeSeen : 0,
      tilt: ok(d.tilt) ? d.tilt : 0.3,                              // how often you rush in right after it gets you
      aggAhead: ok(d.aggAhead) ? d.aggAhead : 0.4,                  // how much you push at it when you are ahead
      aggBehind: ok(d.aggBehind) ? d.aggBehind : 0.4,               // ... and when you are behind
      after: obj(d.after) ? d.after : {},                           // per map: 'from room>to room' where you go after you come back
      picks: obj(d.picks) ? d.picks : {},                           // per map: the pickup spots you take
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
  // a running average: new readings count more while it knows little about you
  learn(key, value, rate = 0.15) {
    const d = this.load();
    d[key] += (value - d[key]) * rate;
    d.reads = Math.min(200, d.reads + 1);
  },
  // the gun you fight it with most (or null), and how well it knows a gun (0..1)
  favoriteHeld() {
    let best = null, n = 20;
    for (const [k, v] of Object.entries(this.load().held)) if (v > n && BOT_COUNTERS[k]) { n = v; best = k; }
    return best;
  },
  knows(gun) { return Math.min(1, (this.load().held[gun] || 0) / 60); },

  // ----- your style -----
  // your shots (hit = false) and hits (hit = true) while it side-steps one way (side: -1 / +1)
  noteSide(side, hit) {
    const w = this.load().weak, k = (side > 0 ? 'r' : 'l') + (hit ? 'h' : 's');
    w[k] = (w[k] || 0) + 1;
    if ((w.ls || 0) + (w.rs || 0) > 400) for (const x of Object.keys(w)) w[x] *= 0.5;
  },
  // the side you miss it on (-1 / +1), or 0 when it is not sure yet
  weakSide() {
    const w = this.load().weak, ls = w.ls || 0, rs = w.rs || 0;
    if (ls < 15 || rs < 15) return 0;
    const l = (w.lh || 0) / ls, r = (w.rh || 0) / rs;
    return Math.abs(l - r) < 0.08 ? 0 : l < r ? -1 : 1;
  },
  // your usual dash ('f' / 'b' / 'l' / 'r'), or null
  favoriteDash() {
    const t = this.load().dashDir;
    let n = 0, best = null, bn = 0;
    for (const k of ['f', 'b', 'l', 'r']) { const v = t[k] || 0; n += v; if (v > bn) { bn = v; best = k; } }
    return n >= 8 && bn / n > 0.45 ? best : null;
  },
  bump(table, key, amount = 1) {
    const m = this.load()[table], map = Level.mapId;
    if (!m[map] || typeof m[map] !== 'object') m[map] = {};
    m[map][key] = Math.min(200, (m[map][key] || 0) + amount);
  },
  // the most common key in a per-map table (keys starting with 'prefix'), if it is clearly the favorite
  favorite(table, prefix = '', min = 4, share = 0.4) {
    const m = this.load()[table][Level.mapId];
    if (!m) return null;
    let n = 0, best = null, bn = 0;
    for (const [k, v] of Object.entries(m)) { if (!k.startsWith(prefix)) continue; n += v; if (v > bn) { bn = v; best = k; } }
    return bn >= min && bn / n >= share ? best : null;
  },

  // the room you fight it from most on this map (or null)
  favoriteSpot() {
    const s = this.load().spots[Level.mapId];
    if (!s) return null;
    let best = null, n = 40; // only once it's clearly your spot
    for (const [k, v] of Object.entries(s)) if (v > n) { n = v; best = k; }
    return best;
  },
  noteSpot(room, amount) {
    if (!room) return;
    const s = this.load().spots, m = Level.mapId;
    if (!s[m]) s[m] = {};
    s[m][room] = Math.min(500, (s[m][room] || 0) + amount);
  },

  // 0..1: how sure it is about your habits (it uses them more the more it has seen)
  confidence() { return Math.min(1, this.load().reads / 40); },
  // 0..1: how predictable your dodging is
  predictable() {
    const d = this.load();
    return Math.min(1, Math.abs(d.dodgeSide) * 0.7 + Math.max(0, 1.2 - d.rhythm) * 0.4) * this.confidence();
  },

  // ----- your maps and your time of day -----
  // table: 'maps' (key = map id) or 'times' (key = 'morning' / 'afternoon' / 'evening' / 'night')
  period() { const h = new Date().getHours(); return h >= 6 && h < 12 ? 'morning' : h >= 12 && h < 18 ? 'afternoon' : h >= 18 && h < 23 ? 'evening' : 'night'; },
  stat(table, id) {
    const m = this.load()[table];
    if (!m[id] || typeof m[id] !== 'object') m[id] = {};
    for (const k of ['me', 'them', 'games', 'wins']) if (!Number.isFinite(m[id][k])) m[id][k] = 0;
    return m[id];
  },
  mapStats(id = Level.mapId) { return this.stat('maps', id); },
  // who scored ('me' = you destroyed it, 'them' = it destroyed you): counted for this map and this time of day
  noteMap(who) { this.stat('maps', Level.mapId)[who]++; this.stat('times', this.period())[who]++; },
  // how much better (+) or worse (-) you do there than overall, about -1..+1 (0 = not sure yet)
  edge(table, id) {
    const m = this.load()[table], s = this.stat(table, id);
    let me = 0, them = 0;
    for (const k of Object.keys(m)) { me += m[k].me || 0; them += m[k].them || 0; }
    const here = (s.me + 2) / (s.them + 2), all = (me + 2) / (them + 2);
    const sure = Math.min(1, (s.me + s.them) / 15);
    return Math.max(-1, Math.min(1, Math.log(here / all) * 1.5)) * sure;
  },
  mapEdge(id = Level.mapId) { return this.edge('maps', id); },
  timeEdge(id = this.period()) { return this.edge('times', id); },
  best(table, ok = () => true) {
    let best = null, e = 0.15;
    for (const id of Object.keys(this.load()[table])) {
      if (!ok(id)) continue;
      const v = this.edge(table, id);
      if (v > e) { e = v; best = id; }
    }
    return best;
  },
  bestMap() { return this.best('maps', id => !!LEVELS[id]); },
  bestTime() { return this.best('times', id => ['morning', 'afternoon', 'evening', 'night'].includes(id)); },

  // the match is over: the saved skill moves towards a fair fight
  onEnd(result, me, them) {
    const d = this.load();
    d.matches++;
    for (const st of [this.mapStats(), this.stat('times', this.period())]) { st.games++; if (result === 'win') st.wins++; }
    if (this.learning()) {
      const margin = Math.abs(me - them) / Math.max(1, me, them); // 5-0 counts more than 5-4
      d.skill += (result === 'win' ? 1 : -1) * (0.04 + 0.08 * margin);
      d.skill = Math.max(0.1, Math.min(1, d.skill));
    }
    // older habits fade slowly so it keeps up with how you play now
    d.dist = d.dist.map(v => Math.max(0.5, v * 0.85));
    d.reads = Math.min(d.reads, 120); // stays sure, but keeps re-checking
    for (const m of Object.keys(d.spots)) for (const r of Object.keys(d.spots[m])) d.spots[m][r] *= 0.9;
    for (const k of Object.keys(d.held)) d.held[k] *= 0.9;
    const fade = (o, f) => { for (const k of Object.keys(o)) if (Number.isFinite(o[k])) o[k] *= f; else if (o[k] && typeof o[k] === 'object') fade(o[k], f); };
    fade(d.weak, 0.85); fade(d.dashDir, 0.85); fade(d.after, 0.9); fade(d.picks, 0.9);
    for (const k of Object.keys(d.guns)) d.guns[k] *= 0.85;
    this.save();
    Bot.taunt(result === 'win' ? 'lost' : 'won', true);
  },

  statsText() {
    const d = this.load();
    const best = this.bestMap(), time = this.bestTime();
    return (this.learning() ? 'GLITCH SKILL: ' + Math.round(d.skill * 100) + '%' + (d.skill >= 0.995 ? ' (MAX POWER)' : '') : 'GLITCH: ' + BOT_LEVELS[Duel.opts.bot].label) +
      (best ? '   YOUR BEST MAP VS GLITCH: ' + LEVELS[best].name : '') +
      (time ? '   YOU PLAY BEST IN THE ' + time.toUpperCase() : '');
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
  taunt(kind, always = false, text = null) {
    const g = Game;
    if (!always && (g.time - this.lastTaunt < 5 || Math.random() < 0.4)) return;
    this.lastTaunt = g.time;
    if (text) { g.message('GLITCH: ' + text, '#ff3cc8'); return; }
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
    // it knows your favorite gun: it brings the two guns that beat it
    const fav = BotBrain.favoriteHeld();
    if (fav && BotBrain.baseSkill() > 0.35 && BotBrain.knows(fav) > 0.5) {
      this.guns = new Set(BOT_COUNTERS[fav].pick);
      this.counterFav = fav;
    }
    this.rockets = this.guns.has('rocket') ? 4 : 0;
    this.grenades = CONFIG.GRENADE.start;
    this.adj = 0;               // in-match skill shift (it gets better while you're ahead)
    this.pvx = 0; this.pvy = 0; // your speed (to lead its shots)
    this.lastP = null;
    this.lastSeen = null;       // where and when it last saw you
    this.goal = null;
    // reading you
    this.prevFA = 0;            // your gun's fire flash last frame (it jumps when you fire)
    this.seeSince = -1;         // when it last came into your view (to time your first shot)
    this.fireStart = -1;        // when your current burst started
    this.lastShotAt = -99;
    this.shots = 0; this.hits = 0; this.hitShot = -1;
    this.watch = null;          // its last shot: how you dodge it
    this.latSign = 0; this.latSince = 0; // your side-step direction and since when
    this.wasDashing = false;
    this.punishT = 0;           // you just dashed: your dash is recharging
    this.preDashAt = -1;        // planned dash just before you start shooting
    this.wasReloading = false;
    this.scopedAt = -1; this.scopeDashAt = -1;
    // hidden habits
    this.lowSince = -1;         // you dropped low on health at this time (did you go for a medkit?)
    this.hpWas = 100;
    this.lostSightAt = -1;      // it left your sight (do you throw a grenade?)
    this.nadesWas = -1;
    this.retreatAt = -1;        // it backed off hurt (do you chase?)
    this.ambushT = 0;           // waiting around a corner for you
    this.closeT = 0; this.punched = false; // up close (do you use the arm?)
    // your style
    this.turnFrom = -1;         // it got out of your view (how fast do you turn to it?)
    this.dashRead = 0;          // it called your dash right: easier shots for a moment
    this.nadeWatch = null;      // its last grenade: which way do you run?
    this.pAlive = true;         // to see you come back after it got you
    this.tiltWatch = null;      // after it got you: do you rush in?
    this.routeWatch = null;     // after you came back: where do you go?
    this.routeGoal = null;      // where it thinks you are going
    this.camp = null;           // a pickup of yours it is camping
    this.aggT = 0;
    this.thinkT = 0;
    this.reset();
    const learned = BotBrain.learning() && BotBrain.load().matches > 0;
    // your maps: harder where you do well (only on LEARNS; the fixed levels stay fixed)
    // and your time of day: the same idea (the two together never add more than +0.2 / -0.1)
    const edge = BotBrain.mapEdge(), tEdge = BotBrain.timeEdge();
    this.mapAdj = BotBrain.learning() ? Math.max(-0.1, Math.min(0.2, Math.max(-0.08, Math.min(0.15, edge * 0.15)) + tEdge * 0.08)) : 0;
    const line = edge > 0.3 ? 'bestMap' : edge < -0.3 ? 'worstMap' : tEdge > 0.3 ? 'bestTime' : tEdge < -0.3 ? 'worstTime' : null;
    if (this.maxPower >= 1) setTimeout(() => Bot.taunt('x', true, 'MAXIMUM POWER. YOU CANNOT WIN.'), 1500);
    else setTimeout(() => Bot.taunt(line || (learned ? 'learned' : 'start'), true), 1500);
  }

  // MAX POWER: from 90% to 100% saved skill (LEARNS only, HARD is 85%) it ramps up to almost unbeatable:
  // instant reactions, near-perfect aim, dodges almost everything, faster, and takes less damage. 0..1
  get maxPower() { return BotBrain.learning() ? Math.max(0, Math.min(1, (BotBrain.baseSkill() - 0.9) / 0.0999)) : 0; }

  // (+0.08: a bit stronger all round; on LEARNS it also plays harder on your best maps and eases off on your worst)
  get skill() { return Math.max(0.05, Math.min(1, BotBrain.baseSkill() + this.adj + 0.08 + (this.mapAdj || 0))); }

  reset() {
    this.hp = CONFIG.PLAYER_MAX_HP;
    this.armor = Duel.rules ? Duel.rules.armor : 0;
    this.fireT = 1;
    this.seenT = 0;
    this.strafeT = 0;
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.stuckT = 0;
    this.mag = BOT_MAG; this.reloadT = 0;
    this.dashT = 0; this.dashCd = 0.6; this.dashX = 0; this.dashY = 0;
    this.aimT = 0; this.aimGun = null;
    this.grenadeCd = 4;
  }

  // after each destroy, GLITCH gets a bit better if you're ahead (and eases off if it's ahead)
  rescore() {
    const before = this.adj;
    this.adj = Math.max(-0.25, Math.min(0.25, (Duel.me - Duel.them) * 0.06));
    if (this.adj > before + 0.01) Bot.taunt('adapt');
  }

  update(dt, game) {
    this.animTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    if (this.dead || Duel.result) { this.moving = 0; return; }
    if (this.held > 0) { this.held -= dt; this.moving = 0; return; } // in your metal hand (js/melee.js)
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

    this.dashCd -= dt; this.grenadeCd -= dt; this.fireT -= dt; this.punishT -= dt;
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) this.mag = BOT_MAG; }
    this.read(game, p, sees, dx, dy, dist);
    this.readMore(game, p, sees, dist, dt);
    this.readStyle(game, p, sees, dist, dt);
    this.dodge(game);
    this.grabPickups(game);
    GlitchTricks.duelTick(this, game, dt); // turrets, stations, barrels and fuse boxes (js/glitchtricks.js)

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
        // while you're shooting at it, it jukes more often (more if you aim well)
        const underFire = game.time - this.lastShotAt < 0.25;
        if (underFire && this.strafeT > 0.3 && Math.random() < dt * (2 + 4 * BotBrain.load().accuracy) * s) this.strafeT = 0;
        const cn = this.counter(game);
        if (this.strafeT <= 0) {
          this.side = -this.side; this.strafeT = (0.3 + Math.random() * (1.2 - s * 0.7)) / (cn ? 1 + (cn.jukes - 1) * cn.k : 1);
          // you turn slowly: it steps away from your crosshair (around to your side and back)
          if (this.slowTurner() && Math.random() < 0.7) { this.side = -Math.sign(this.offAim(p)) || this.side; this.say('readTurn'); }
          // you miss it more one way: it steps that way for longer
          const weak = BotBrain.weakSide();
          if (weak && s > 0.4 && BotBrain.confidence() > 0.3) { this.strafeT *= this.side === weak ? 1.6 : 0.6; if (this.side === weak) this.say('readWeak'); }
        }
        const nx = dx / dist, ny = dy / dist;
        let want = this.hp < 35 ? 9 : s > 0.3 ? BOT_DIST[BotBrain.favoriteRange()] : 5;
        if (game.weapons.reloading && this.hp > 40 && s > 0.35) want = 2.4; // you're reloading: it rushes you
        else if (this.almostEmpty(game) && this.hp > 40 && s > 0.45) want = 3; // it counted your bullets: you're about to run dry
        else if (cn && cn.min) want = Math.max(want, cn.min * cn.k + want * (1 - cn.k));   // your gun is deadly up close: it stays back
        else if (cn && cn.max) want = Math.min(want, cn.max * cn.k + want * (1 - cn.k));   // your gun is bad up close: it moves in
        const plan = this.leadPlan();
        if (plan === 'push' && this.hp > 50) want = Math.min(want, 4);   // you play safe when ahead: it comes to you
        else if (plan === 'wait') want = Math.max(want, 8);               // you rush when behind: it keeps away and lets you come
        if (BotBrain.load().melee > 0.3 && BotBrain.confidence() > 0.3) want = Math.max(want, 2.6); // out of your arm's reach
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
        const sp = (2.9 + 1.5 * s) * (1 + 0.3 * this.maxPower) * dt;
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
    let reaction = 0.6 - 0.5 * s;
    reaction += (0.04 - reaction) * this.maxPower;
    if (this.ambushT > 0) reaction = 0.08;                                  // it was waiting for you
    else if (this.inFavSpot(p) && s > 0.4) reaction *= 0.55;               // it expected you there
    if (this.punishT > 0 && sees && this.fireT > 0.12 && this.reloadT <= 0 && s > 0.4) this.fireT = 0.12; // your dash is recharging: shoot now
    if (sees && this.grenades > 0 && this.grenadeCd <= 0 && dist > 3 && dist < 6.5 && s > 0.5 && this.knowsNades() && Math.random() < dt * 0.5) this.throwGrenade(game, p.x, p.y);
    else if (sees && this.seenT >= reaction && this.fireT <= 0 && this.reloadT <= 0) this.shoot(game, p, dist);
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
    const d = BotBrain.load(), sure = BotBrain.confidence() > 0.3 && s > 0.4;
    // hurt, and you always chase: it waits around a corner for you instead of running
    if (this.ambushT > 0) { const c = this.ambushSpot; if (c) return c; }
    if (this.hp < 35 && sees && sure && d.chase > 0.55 && !this.ambushSpot) {
      const c = this.cover(p);
      if (c) { this.ambushT = 4; this.ambushSpot = c; this.say('readChase'); return c; }
    }
    if (this.hp < 30 + 25 * s) {
      // a medkit or a health station (js/glitchtricks.js), whichever is closer
      const mk = near('health', 14), hs = GlitchTricks.station(this, 'health');
      const far = q => q ? Math.hypot(q.x - this.x, q.y - this.y) : Infinity;
      const m = far(hs) < far(mk) ? hs : mk;
      if (m) { if (this.retreatAt < 0) this.retreatAt = game.time; return m; }
    }
    // a turret to hack or a station to use (js/glitchtricks.js)
    const trick = GlitchTricks.duelGoal(this, game, sees, dist);
    if (trick) return trick;
    // you're low and you always run for a medkit: it goes to the medkit nearest to you
    if (p.alive && p.hp < 40 && sure && d.medRun > 0.55) {
      let best = null, bd = 12;
      for (const q of game.pickups) {
        if (q.taken || q.type !== 'health') continue;
        const dd = Math.hypot(q.x - p.x, q.y - p.y);
        if (dd < bd) { bd = dd; best = q; }
      }
      if (best) { this.say('readMed'); return { x: best.x, y: best.y, kind: 'intercept' }; }
    }
    // it just left your sight and you like grenades around corners: don't stand where you saw it
    if (!sees && sure && d.cornerNade > 0.4 && this.lostSightAt >= 0 && game.time - this.lostSightAt < 2) {
      const c = this.cover(p);
      if (c) { this.say('readNade'); return c; }
    }
    if (!sees || dist > 8) {
      const c = near('weapon', 18, q => !q.byBot && !this.guns.has(WEAPONS[q.weapon].id) && BOT_GUNS[WEAPONS[q.weapon].id]);
      if (c) return c;
    }
    if (!sees && ((this.guns.has('rocket') && this.rockets === 0) || this.grenades === 0)) { const a = near('ammo', 10); if (a) return a; }
    if (sees && this.reloadT > 0 && s > 0.35) { const c = this.cover(p); if (c) return c; }
    // a sharp shooter firing at it: sometimes it ducks out of sight instead of trading shots
    const acc = BotBrain.load().accuracy;
    if (sees && game.time - this.lastShotAt < 0.3 && acc > 0.4 && this.hp < 70 && s > 0.5 && Math.random() < (acc - 0.35) * 0.5) {
      const c = this.cover(p);
      if (c) { if (acc > 0.5) this.say('readAim'); return c; }
    }
    if (sees) return 'fight';
    if (this.lastSeen && game.time - this.lastSeen.t < 6) return { x: this.lastSeen.x, y: this.lastSeen.y, kind: 'seen' };
    // it knows where you go after you come back: it waits on the way
    if (this.routeGoal && game.time < this.routeGoal.until) return this.routeGoal;
    // your favorite pickup: it takes it first or waits next to it
    const camp = this.campSpot(game);
    if (camp) return camp;
    // you turn slowly: it comes at you from behind
    if (this.slowTurner()) {
      const bx = p.x - Math.cos(p.angle) * 3, by = p.y - Math.sin(p.angle) * 3;
      if (!Level.isBlocked(bx, by)) return { x: bx, y: by, kind: 'hunt' };
    }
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
      const cn = this.counter(game);
      if (Math.random() < 0.2 + 0.7 * s + 0.3 * this.maxPower + (cn && cn.dodge ? cn.dodge * cn.k : 0)) { this.dash(off >= 0 ? uy : -uy, off >= 0 ? -ux : ux, game); return; }
    }
  }

  dash(nx, ny, game) {
    const s = this.skill;
    if (this.dashCd > 0) return;
    this.dashT = 0.18;
    this.dashX = nx * 12; this.dashY = ny * 12;
    this.dashCd = (3.2 - 2 * s) * (1 - 0.4 * this.maxPower);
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
    this.fireT = g.cooldown * (1.4 - 0.6 * s) * (1 - 0.35 * this.maxPower) * (gun === 'ar' || gun === 'smg' ? 0.8 + Math.random() * 0.5 : 1);
    Effects.addLight(this.x, this.y, [1, 0.8, 0.45], 3, 1, 0.07);
    this.flash = 0.03;
    if (g.cost) { this.mag -= g.cost; if (this.mag <= 0) { this.mag = 0; this.reloadT = 1.5 - 0.6 * s; } }
    if (gun === 'flamer') {
      Duel.flameFx(this);
      game.playAt('flamer', this.x, this.y, 0.5, 0.12);
      if (dist < g.range) Duel.takeHit(Math.round(g.damage * (1 + 0.5 * this.maxPower)));
      return;
    }
    if (!this.watch) this.watch = { t: game.time, lat: 0, n: 0, dashed: false }; // how you dodge this shot (read)
    if (g.speed) { // a real rocket or plasma bolt, aimed where you're going
      const t = dist / g.speed * s;
      const [lx, ly] = this.predictStep(p, t);
      const ax = p.x + this.pvx * t + lx, ay = p.y + this.pvy * t + ly;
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
    // moving makes you harder to hit - unless it has learned how you move
    const read = BotBrain.predictable();
    let chance = (0.22 + 0.46 * s) * (1 - Math.min(0.6, dist / g.range * 0.8)) * (p.moveAmount > 0.5 ? Math.min(1, 0.6 + 0.3 * s + 0.35 * read) : 1);
    if (this.punishT > 0) chance *= 1.3; // your dash is recharging
    if (this.dashRead > 0) chance = Math.min(0.9, chance * 1.6); // it called your dash: it aimed where you land
    if (gun === 'shotgun') chance = Math.min(0.9, chance * 2.2);
    if (gun === 'sniper') chance = Math.min(0.85, 0.3 + 0.55 * s) * (p.moveAmount > 0.5 ? 0.6 + 0.3 * read : 1) * (this.punishT > 0 ? 1.3 : 1);
    chance += (0.92 - chance) * 0.6 * this.maxPower; // max power: it almost never misses
    const a = Math.atan2(p.y - this.y, p.x - this.x);
    let end;
    if (Math.random() < chance) {
      Duel.takeHit(Math.round(g.damage * (1 + 0.5 * this.maxPower)));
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
    const G = CONFIG.GRENADE, a0 = Math.atan2(y - this.y, x - this.x);
    // it knows which way you run from its grenades: it throws there instead
    if (this.knowsNades() && this.skill > 0.4) {
      const d = BotBrain.load(), k = Math.min(1, d.nadeSeen / 6);
      x += (-Math.sin(a0) * d.nadeEsc * 1.6 + Math.cos(a0) * (d.nadeBack - 0.5) * 2) * k;
      y += (Math.cos(a0) * d.nadeEsc * 1.6 + Math.sin(a0) * (d.nadeBack - 0.5) * 2) * k;
      this.say('readNadeEsc');
    }
    const a = Math.atan2(y - this.y, x - this.x);
    this.nadeWatch = { t: game.time, a: a0, x: game.player.x, y: game.player.y };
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
    if (source !== 'glitch') GlitchTricks.hurt(this, game); // shooting it stops its turret hack
    if (source === 'glitch') amount *= 0.5; // its own blasts hurt it less
    const d = Math.max(1, Math.round(amount * DUEL.DAMAGE * (1 - 0.5 * this.maxPower))); // max power: tougher plating
    const soaked = Math.min(this.armor, d);
    this.armor -= soaked;
    this.hp -= d - soaked;
    this.flash = 0.08;
    this.seenT = Math.max(this.seenT, 0.3); // getting shot makes it notice you
    const p = game.player;
    if (source !== 'glitch') {
      BotBrain.noteHit(Math.hypot(p.x - this.x, p.y - this.y), source, d);
      if (this.hitShot !== this.shots) { this.hitShot = this.shots; this.hits++; if (!explosive && source !== 'punch' && source !== 'choke' && source !== 'throw') BotBrain.noteSide(this.side, true); } // one hit per shot (shotgun pellets count once)
      if (source === 'punch' || source === 'choke' || source === 'throw') { BotBrain.learn('melee', 1, 0.2); this.punched = true; }
      BotBrain.noteSpot(this.roomOf(p), d);
    }
    if (game.settings.damageNumbers) Effects.damageNumber(this, d);
    game.playAt('robot_hurt', this.x, this.y, 0.6, 0.05);
    // a good bot dashes out of a stream of bullets
    if (this.hp > 0 && Math.random() < 0.08 + 0.25 * this.skill) {
      const a = Math.atan2(dirY, dirX) + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
      this.dash(Math.cos(a), Math.sin(a), game);
    }
    if (this.hp <= 0) {
      if (!Duel.result) BotBrain.noteMap('me');
      Duel.onMessage({ t: 'dead' });
      Duel.botRespawnT = DUEL.RESPAWN;
      if (!Duel.result) { Bot.taunt('died'); this.rescore(); }
    }
  }

  // ----- reading you -----
  read(game, p, sees, dx, dy, dist) {
    const s = this.skill, t = game.time, ws = game.weapons;
    // you fired (your gun's flash just started)
    const fired = ws.fireAnim > this.prevFA + 0.001;
    this.prevFA = ws.fireAnim;
    if (sees && this.seeSince < 0) {
      this.seeSince = t;
      // it knows how fast you open fire: it dashes just before
      const o = BotBrain.load().openDelay;
      if (s > 0.4 && BotBrain.confidence() > 0.3 && Math.random() < 0.25 + 0.55 * s) this.preDashAt = t + Math.max(0.05, o - 0.12);
    }
    if (!sees) { this.seeSince = -1; this.preDashAt = -1; }
    if (this.preDashAt > 0 && t >= this.preDashAt) {
      this.preDashAt = -1;
      const a = Math.atan2(dy, dx) + (this.side > 0 ? 1 : -1) * Math.PI / 2;
      this.dash(Math.cos(a), Math.sin(a), game);
      if (this.dashT > 0) this.say('readOpen');
    }
    if (fired) {
      if (sees) {
        this.shots++;
        BotBrain.noteSide(this.side, false);
        if (this.seeSince >= 0 && t - this.lastShotAt > 1.5) BotBrain.learn('openDelay', Math.min(2, t - this.seeSince)); // your first shot after seeing it
        if (t - this.lastShotAt > 0.35) this.fireStart = t;
      }
      this.lastShotAt = t;
    } else if (this.fireStart >= 0 && t - this.lastShotAt > 0.35) {
      BotBrain.learn('burst', Math.min(4, this.lastShotAt - this.fireStart + 0.1), 0.1);
      this.fireStart = -1;
    }
    if (this.shots >= 10) { // your aim, every 10 shots
      BotBrain.learn('accuracy', this.hits / this.shots, 0.25);
      this.shots = 0; this.hits = 0; this.hitShot = -1;
    }
    // you reload in front of it
    const rl = ws.reloading;
    if (rl && !this.wasReloading && sees && s > 0.35) this.say('readReload');
    this.wasReloading = rl;
    // your dash: right after it, you can't dash again for a moment
    const dashing = p.dashTime > 0;
    if (dashing && !this.wasDashing) { this.punishT = CONFIG.DASH.cooldown * 0.8; if (this.watch) this.watch.dashed = true; if (sees) this.noteDash(p); }
    this.wasDashing = dashing;
    // which way you side-step (seen from GLITCH), and how often you switch
    if (sees && dist > 0.5) {
      const lat = (-this.pvx * dy + this.pvy * dx) / dist; // + = to its right
      const sign = lat > 1 ? 1 : lat < -1 ? -1 : 0;
      if (sign && sign !== this.latSign) {
        if (this.latSign && t - this.latSince < 3) BotBrain.learn('rhythm', t - this.latSince, 0.08);
        this.latSign = sign; this.latSince = t;
      }
      // after each of its shots: where did you go?
      const w = this.watch;
      if (w && t - w.t < 0.5) { w.lat += lat; w.n++; }
      else if (w) {
        if (w.n > 3 && Math.abs(w.lat / w.n) > 0.8) BotBrain.learn('dodgeSide', w.lat > 0 ? 1 : -1, 0.08);
        BotBrain.learn('dashOnFire', w.dashed ? 1 : 0, 0.1);
        this.watch = null;
        const d = BotBrain.load();
        if (BotBrain.confidence() > 0.5) {
          if (d.dodgeSide > 0.5) this.say('readLeft'); else if (d.dodgeSide < -0.5) this.say('readRight'); // its right = your left
          else if (d.dashOnFire > 0.55 && w.dashed) this.say('readDash');
        }
      }
    }
  }

  // ----- your guns -----
  // how it fights the gun in your hands right now (null if nothing special); k = how well it knows it (0..1)
  counter(game) {
    const id = game.weapons.def.id, c = BOT_COUNTERS[id];
    if (!c || this.skill < 0.3) return null;
    return Object.assign({ jukes: 1 }, c, { k: Math.min(1, (0.35 + 0.65 * BotBrain.knows(id)) * (0.5 + this.skill * 0.6)) });
  }

  readGuns(game, p, sees, dist, dt) {
    const ws = game.weapons, id = ws.def.id, d = BotBrain.load(), t = game.time;
    if (sees && BOT_COUNTERS[id]) {
      d.held[id] = Math.min(600, (d.held[id] || 0) + dt);
      // the first time this match it sees you with a gun it knows well
      if (!this.gunSaid) this.gunSaid = {};
      if (!this.gunSaid[id] && BotBrain.knows(id) > 0.5 && this.skill > 0.4) { this.gunSaid[id] = true; Bot.taunt('x', true, BOT_COUNTERS[id].line); }
    }
    // the sniper scope: it learns how long you aim, and dashes just before you shoot
    if (ws.scoped && sees && this.scopedAt < 0) {
      this.scopedAt = t;
      const c = this.counter(game);
      if (c && c.scopeDash && Math.random() < 0.3 + 0.6 * c.k) this.scopeDashAt = t + Math.max(0.15, d.scopeTime - 0.15);
    }
    if (!ws.scoped) { this.scopedAt = -1; this.scopeDashAt = -1; }
    if (this.scopedAt >= 0 && ws.fireAnim > 0.06 && id === 'sniper') { BotBrain.learn('scopeTime', Math.min(3, t - this.scopedAt), 0.2); this.scopedAt = t; }
    if (this.scopeDashAt > 0 && t >= this.scopeDashAt) {
      this.scopeDashAt = -1;
      const a = Math.atan2(p.y - this.y, p.x - this.x) + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
      this.dash(Math.cos(a), Math.sin(a), game);
    }
    // up close against a shotgun or flamethrower it knows: it dashes back out
    const c = this.counter(game);
    if (c && c.min && dist < c.min * 0.5 && sees && this.dashCd <= 0 && Math.random() < dt * 3 * c.k) {
      const a = Math.atan2(this.y - p.y, this.x - p.x) + (Math.random() - 0.5) * 0.8;
      this.dash(Math.cos(a), Math.sin(a), game);
    }
  }

  // ----- hidden habits -----
  readMore(game, p, sees, dist, dt) {
    this.readGuns(game, p, sees, dist, dt);
    const t = game.time, ws = game.weapons, d = BotBrain.load();
    // your magazine when you reload: early (lots left) or dry
    if (ws.reloading && !this.wasReloadingM) {
      const left = ws.state.mag / Math.max(1, ws.magSize());
      BotBrain.learn('reloadAt', left, 0.12);
      if (BotBrain.confidence() > 0.5 && sees) this.say(d.reloadAt < 0.15 ? 'readAmmo' : d.reloadAt > 0.5 ? 'readEarly' : '');
    }
    this.wasReloadingM = ws.reloading;
    // low on health: did you go for a medkit?
    if (p.alive && p.hp < 40 && this.hpWas >= 40) this.lowSince = t;
    if (this.lowSince >= 0) {
      if (p.hp > this.hpWas + 20) { BotBrain.learn('medRun', 1, 0.2); this.lowSince = -1; }       // you healed
      else if (t - this.lowSince > 8 || !p.alive) { BotBrain.learn('medRun', 0, 0.2); this.lowSince = -1; }
    }
    this.hpWas = p.hp;
    // it left your sight: a grenade from you soon after?
    if (!sees && this.seenBefore) this.lostSightAt = t;
    this.seenBefore = sees;
    const nades = ws.grenades;
    if (this.nadesWas >= 0 && nades < this.nadesWas && this.lostSightAt >= 0 && t - this.lostSightAt < 3) { BotBrain.learn('cornerNade', 1, 0.2); this.lostSightAt = -1; }
    else if (this.lostSightAt >= 0 && t - this.lostSightAt > 3) { BotBrain.learn('cornerNade', 0, 0.06); this.lostSightAt = -1; }
    this.nadesWas = nades;
    // it backed off hurt: did you come after it?
    if (this.retreatAt >= 0 && t - this.retreatAt > 3) {
      BotBrain.learn('chase', sees && dist < 9 ? 1 : 0, 0.2);
      this.retreatAt = -1;
    }
    // the ambush ends when you show up (it shoots first) or after a while
    if (this.ambushT > 0) { this.ambushT -= dt; if (this.ambushT <= 0 || (sees && this.seenT > 0.3)) { this.ambushT = 0; this.ambushSpot = null; } }
    else if (this.hp > 60) this.ambushSpot = null;
    // up close: did you use the arm?
    if (dist < 2) this.closeT += dt;
    else if (dist > 2.8 && this.closeT > 0.5) {
      if (!this.punched) BotBrain.learn('melee', 0, 0.08);
      else this.say('readArm');
      this.closeT = 0; this.punched = false;
    }
  }

  // ----- your style -----
  readStyle(game, p, sees, dist, dt) {
    const t = game.time, d = BotBrain.load(), s = this.skill;
    this.dashRead -= dt;
    // how fast you turn: it left your view, how long until you face it?
    if (sees && p.alive) {
      const off = Math.abs(this.offAim(p));
      if (off > 1.3 && this.turnFrom < 0) this.turnFrom = t;
      else if (off < 0.2 && this.turnFrom >= 0) { BotBrain.learn('turnTime', Math.min(2, t - this.turnFrom), 0.15); this.turnFrom = -1; }
    }
    if (this.turnFrom >= 0 && (t - this.turnFrom > 3 || !sees)) this.turnFrom = -1; // you did not try to turn
    // its grenade: which way did you run?
    const nw = this.nadeWatch;
    if (nw && t - nw.t > 1.1) {
      if (p.alive) {
        const ex = p.x - nw.x, ey = p.y - nw.y;
        const lat = -ex * Math.sin(nw.a) + ey * Math.cos(nw.a), back = ex * Math.cos(nw.a) + ey * Math.sin(nw.a);
        if (Math.hypot(ex, ey) > 0.6) {
          BotBrain.learn('nadeEsc', Math.abs(lat) > 0.5 ? Math.sign(lat) : 0, 0.2);
          BotBrain.learn('nadeBack', back > Math.abs(lat) ? 1 : 0, 0.2);
          d.nadeSeen = Math.min(50, d.nadeSeen + 1);
        }
      }
      this.nadeWatch = null;
    }
    // you came back after it got you
    if (p.alive && !this.pAlive) this.onYouBack(game, p);
    this.pAlive = p.alive;
    // after it got you: did you rush right at it?
    const tw = this.tiltWatch;
    if (tw && tw.back >= 0) {
      if (p.alive && dist < 6 && sees) { BotBrain.learn('tilt', 1, 0.2); this.tiltWatch = null; }
      else if (t - tw.back > 9) { BotBrain.learn('tilt', 0, 0.2); this.tiltWatch = null; }
    }
    // after you came back: where did you go?
    const rw = this.routeWatch;
    if (rw && t - rw.t > 5) { const to = this.roomOf(p); if (p.alive && to && to !== rw.from) BotBrain.bump('after', rw.from + '>' + to); this.routeWatch = null; }
    if (this.routeGoal && (sees || Math.hypot(this.routeGoal.x - this.x, this.routeGoal.y - this.y) < 1)) { if (sees) this.routeGoal = null; }
    // ahead or behind: do you push at it?
    this.aggT -= dt;
    if (this.aggT <= 0 && p.alive && dist < 16) {
      this.aggT = 0.5;
      const lead = Duel.me - Duel.them;
      const push = ((this.x - p.x) * this.pvx + (this.y - p.y) * this.pvy) / dist > 1.2 ? 1 : 0;
      if (lead > 0) BotBrain.learn('aggAhead', push, 0.03);
      else if (lead < 0) BotBrain.learn('aggBehind', push, 0.03);
    }
    // camping a pickup ends after a while or when you show up
    if (this.camp && (t > this.camp.until || sees)) this.camp = null;
  }

  // how far off your crosshair it is (radians, + / -)
  offAim(p) {
    const a = Math.atan2(this.y - p.y, this.x - p.x) - p.angle;
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  slowTurner() { return BotBrain.load().turnTime > 0.55 && BotBrain.confidence() > 0.3 && this.skill > 0.4; }

  knowsNades() { const d = BotBrain.load(); return d.nadeSeen >= 3 && (Math.abs(d.nadeEsc) > 0.4 || Math.abs(d.nadeBack - 0.5) > 0.25); }

  // your dash just started: which way, seen from it? If it called it, it gets an easy shot where you land.
  noteDash(p) {
    const len = Math.hypot(this.x - p.x, this.y - p.y) || 1, nx = (this.x - p.x) / len, ny = (this.y - p.y) / len;
    const fwd = p.dashX * nx + p.dashY * ny, lat = -p.dashX * ny + p.dashY * nx;
    const k = Math.abs(fwd) > Math.abs(lat) ? (fwd > 0 ? 'f' : 'b') : (lat > 0 ? 'l' : 'r');
    const guess = BotBrain.favoriteDash();
    const t = BotBrain.load().dashDir;
    t[k] = Math.min(200, (t[k] || 0) + 1);
    if (guess === k && this.skill > 0.4 && BotBrain.confidence() > 0.3) {
      this.dashRead = 0.6;
      if (this.reloadT <= 0) this.fireT = Math.min(this.fireT, 0.15 + CONFIG.DASH.time);
      this.say('readDashDir');
    }
  }

  // you came back in the fight
  onYouBack(game, p) {
    const t = game.time, d = BotBrain.load(), from = this.roomOf(p) || 'START';
    if (this.tiltWatch) this.tiltWatch.back = t;
    this.routeWatch = { t, from };
    const sure = BotBrain.confidence() > 0.3 && this.skill > 0.4;
    // you rush in angry after it gets you: it hides and waits for you
    if (sure && this.tiltWatch && d.tilt > 0.55) {
      const c = this.cover(p) || (!Level.hasLOS(p.x, p.y, this.x, this.y) ? { x: this.x, y: this.y, kind: 'cover' } : null); // or right where it is, if you cannot see it
      if (c) { this.ambushT = 7; this.ambushSpot = c; this.say('readTilt'); return; }
    }
    // it knows where you go from here: it waits on the way
    const fav = sure && BotBrain.favorite('after', from + '>');
    if (fav) {
      const r = Level.layout.rooms.find(x => x.name === fav.split('>')[1]);
      if (r) { this.routeGoal = { x: r.x + r.w / 2, y: r.y + r.h / 2, kind: 'route', until: t + 10 }; this.say('readRespawn'); }
    }
  }

  // ahead and you play safe: push. Behind and you rush: wait. (null = nothing special)
  leadPlan() {
    const d = BotBrain.load(), lead = Duel.me - Duel.them;
    if (BotBrain.confidence() < 0.3 || this.skill < 0.4) return null;
    if (lead > 0 && d.aggAhead < 0.25) { this.say('readLead'); return 'push'; }
    if (lead < 0 && d.aggBehind > 0.5) { this.say('readBehind'); return 'wait'; }
    return null;
  }

  // the pickup you take most on this map: it grabs it first, or waits next to it
  campSpot(game) {
    if (this.skill < 0.45 || BotBrain.confidence() < 0.3) return null;
    if (this.camp) return this.camp;
    const fav = BotBrain.favorite('picks', '', 4, 0.25);
    const spot = fav != null && Level.pickupSpots[+fav];
    if (!spot || Math.random() < 0.5) return null;
    this.camp = { x: spot.x, y: spot.y, kind: 'camp', until: game.time + 12 };
    this.say('readPickup');
    return this.camp;
  }

  // it counts your bullets: you shoot until empty, and there are only a few left
  almostEmpty(game) {
    const ws = game.weapons, d = BotBrain.load();
    if (ws.def.infinite || ws.reloading || BotBrain.confidence() < 0.3 || d.reloadAt > 0.25) return false;
    return ws.state.mag / Math.max(1, ws.magSize()) < 0.2;
  }

  roomOf(p) {
    for (const r of Level.layout.rooms) if (p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) return r.name;
    return null;
  }

  inFavSpot(p) {
    const fav = BotBrain.favoriteSpot();
    if (!fav || this.roomOf(p) !== fav) return false;
    if (this.seenT < 0.05) this.say('readSpot');
    return true;
  }

  // where your side-steps will take you in t seconds (its learned guess)
  predictStep(p, t) {
    const d = BotBrain.load(), c = BotBrain.confidence() * this.skill;
    const a = Math.atan2(p.y - this.y, p.x - this.x), rx = -Math.sin(a), ry = Math.cos(a);
    let side = d.dodgeSide * 0.6;
    // you usually change direction about now: aim at the turn
    if (this.latSign && Game.time - this.latSince > d.rhythm * 0.8) side -= this.latSign * 0.8;
    const step = side * Math.min(1.2, t * 4) * c;
    return [rx * step, ry * step];
  }

  // a line about what it figured out (not too often)
  say(kind) {
    if (!kind || !BOT_TAUNTS[kind]) return;
    if (!this.said) this.said = {};
    if (Game.time - (this.said[kind] || -99) < 25) return;
    this.said[kind] = Game.time;
    Bot.taunt(kind, true);
  }

  // GLITCH destroyed you
  onScore() {
    BotBrain.noteMap('them');
    this.tiltWatch = { back: -1 }; // do you rush in when you come back?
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
