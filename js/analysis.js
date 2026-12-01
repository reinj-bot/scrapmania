'use strict';
// The machine eye studies every new kind of robot: the first time one comes into view in a game,
// brackets close around it and a short note says how to beat it. (The pilot never speaks: this
// is how he shows that he is always a step ahead.)

const SCAN_NOTES = {
  basic: 'BALANCED DESIGN. PREDICTABLE. AIM AND FIRE.',
  fast: 'FAST BUT FRAGILE. ONE CLEAN HIT IS ENOUGH.',
  ranged: 'KEEPS ITS DISTANCE. SIDESTEP THE PLASMA, THEN CLOSE IN.',
  heavy: 'SLOW, BUT HITS HARD. KEEP YOUR DISTANCE.',
  bomber: 'UNSTABLE CORE. SHOOT IT BEFORE IT REACHES YOU.',
  shield: 'THE SHIELD DROPS WHEN IT ATTACKS. STRIKE THEN.',
  phantom: 'TELEPORTS BEHIND ITS TARGET. WATCH YOUR BACK.',
  carrier: 'LAUNCHES DRONES. REMOVE THE SOURCE FIRST.',
  splitter: 'BREAKS INTO 3 SHARDS. AN EXPLOSION STOPS THE SPLIT.',
  magnet: 'PULLS YOU IN. DASH SIDEWAYS OR BACK TO BREAK FREE.',
  medic: 'REPAIRS THE OTHERS. DESTROY IT FIRST.',
  boss: 'LEAVE THE RED CIRCLES. LURE ITS CHARGE INTO A WALL.',
  pylon: 'POWERS THE WARDEN SHIELD. DESTROY BOTH PYLONS.',
};

const Analysis = {
  TIME: 3.6, BRACKETS: 1.6, RANGE: 12,
  seen: {}, current: null, check: 0,

  reset() { this.seen = {}; this.current = null; this.check = 0; },

  update(dt, game) {
    if (this.current) {
      this.current.t += dt;
      if (this.current.t < this.TIME) return;
      this.current = null;
    }
    if ((this.check -= dt) > 0) return;
    this.check = 0.25;
    const p = game.player;
    for (const r of game.robots) {
      if (r.state !== 'active') continue;
      const type = r.def.boss ? 'boss' : r.type;
      if (this.seen[type] || !SCAN_NOTES[type]) continue;
      const dx = r.x - p.x, dy = r.y - p.y;
      if (Math.hypot(dx, dy) > this.RANGE) continue;
      let da = Math.atan2(dy, dx) - p.angle;
      da = Math.atan2(Math.sin(da), Math.cos(da));
      if (Math.abs(da) > CONFIG.FOV * 0.4 || !Level.hasLOS(p.x, p.y, r.x, r.y)) continue;
      this.seen[type] = true;
      this.current = { r, type, t: 0 };
      Sound.play('switch_on', 0.35);
      return;
    }
  },

  draw(ctx, cam) {
    const c = this.current;
    if (!c) return;
    const r = c.r, W = CONFIG.WIDTH;
    const fade = Math.min(1, (this.TIME - c.t) * 2.5);
    // brackets close in around the robot, and a scan line runs down it
    if (r.alive && c.t < this.BRACKETS) {
      const z0 = r.def.z || 0, top = Effects.project(cam, r.x, r.y, z0 + r.def.height), bot = Effects.project(cam, r.x, r.y, z0);
      if (top && bot) {
        const h = Math.max(8, bot.sy - top.sy), close = 1 - Cutscene.ease(c.t / 0.35);
        const w = h * 0.7 + 10 * close, hh = h + 10 * close, x0 = Math.round(top.sx - w / 2), y0 = Math.round(top.sy - 5 * close), L = 4;
        ctx.fillStyle = '#40e0ff';
        for (const [x, y, sx, sy] of [[x0, y0, 1, 1], [x0 + w, y0, -1, 1], [x0, y0 + hh, 1, -1], [x0 + w, y0 + hh, -1, -1]]) {
          ctx.fillRect(Math.round(sx > 0 ? x : x - L), Math.round(y), L, 1);
          ctx.fillRect(Math.round(x - (sx > 0 ? 0 : 1)), Math.round(sy > 0 ? y : y - L), 1, L);
        }
        ctx.globalAlpha = 0.5;
        ctx.fillRect(x0, Math.round(y0 + hh * ((c.t * 1.4) % 1)), Math.round(w), 1);
        ctx.globalAlpha = 1;
      }
    }
    // the note, on the right below the messages, typed out
    const name = c.type === 'boss' ? 'THE WARDEN' : ROBOTS[c.type].name;
    const lines = this.wrap(SCAN_NOTES[c.type], 30);
    ctx.globalAlpha = fade * 0.75; ctx.fillStyle = '#000';
    ctx.fillRect(W - 132, 40, 128, 12 + lines.length * 8);
    ctx.globalAlpha = fade;
    Font.draw(ctx, Cutscene.type('ANALYSIS: ' + name, c.t, 0, 40), W - 128, 43, '#40e0ff', 1, 'left', null);
    lines.forEach((l, i) => Font.draw(ctx, Cutscene.type(l, c.t, 0.4 + i * 0.5, 40), W - 128, 52 + i * 8, '#c8d0d8', 1, 'left', null));
    ctx.globalAlpha = 1;
  },

  wrap(text, max) {
    const out = [];
    let line = '';
    for (const w of text.split(' ')) {
      if (line && (line + ' ' + w).length > max) { out.push(line); line = w; } else line = line ? line + ' ' + w : w;
    }
    if (line) out.push(line);
    return out;
  },
};
