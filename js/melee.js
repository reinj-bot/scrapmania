'use strict';
// The metal arm: one button (F, or right stick click), two moves.
// - Small robots (light ones: 60 health or less, like Drones, Skitters, Bombers), Shield Bots and other
//   pilots: you grab them by the neck and CHOKE them. They hang in your hand for 1.5 seconds (they can't
//   move or attack, and walking or dashing drags them along), then get crushed for 2.5x a punch.
//   The grip goes around a Shield Bot's shield. An online pilot's game is told where to put them.
//   LEFT CLICK while choking THROWS them where you look: they fly until they hit a robot or a wall,
//   and both the thrown one and the one it hits take damage. Then the thrown robot blows up.
// - Everything bigger: a PUNCH that knocks them back.
// No ammo, but a 1 second wait between moves, and no shooting while the arm is out.

const MELEE = { RANGE: 1.6, CONE: 0.75, COOLDOWN: 1.0, PUNCH: 35, CHOKE_BONUS: 2.5, PUNCH_TIME: 0.32, PUNCH_HIT: 0.1, CHOKE_TIME: 1.5, CHOKE_LET_GO: 2.8, GRAB_SEND: 0.05, WHIFF_COOLDOWN: 0.5,
  THROW_SPEED: 14, THROW_TIME: 0.6, THROW_DAMAGE: 60,
  BLAST_RADIUS: 2.4, BLAST_ROBOT: 40, BLAST_PLAYER: 15 };

const Melee = {
  t: 0,          // time left in the move
  kind: null,    // 'punch' / 'choke'
  target: null,
  hit: false,    // the punch landed (or missed) already
  cd: 0,
  sendT: 0,
  thrown: [],    // robots flying through the air: { r, vx, vy, t }

  reset() { this.t = 0; this.kind = null; this.target = null; this.cd = 0; this.thrown = []; },

  get busy() { return this.t > 0; },

  // light robots that walk (60 health or less), Shield Bots and pilots get choked; bosses and pylons get punched
  small(r) {
    if (r.type === 'rival' || r.type === 'shield') return true;
    const d = ROBOTS[r.type];
    return !!d && !d.boss && d.speed > 0 && d.hp <= 60;
  },

  // the robot right in front of you, in arm's reach
  find(game) {
    const p = game.player;
    let best = null, bd = Infinity;
    for (const r of game.robots) {
      if (!r.alive || !r.targetable) continue;
      const dx = r.x - p.x, dy = r.y - p.y, d = Math.hypot(dx, dy);
      if (d > MELEE.RANGE + (r.def.radius || 0.3)) continue;
      let da = Math.atan2(dy, dx) - p.angle;
      da = Math.abs(Math.atan2(Math.sin(da), Math.cos(da)));
      if (da > MELEE.CONE || !Level.hasLOS(p.x, p.y, r.x, r.y)) continue;
      if (d < bd) { bd = d; best = r; }
    }
    return best;
  },

  // WeaponSystem.update calls this first. Returns true while the arm is out (no shooting then).
  update(dt, game, ws) {
    this.cd -= dt;
    if (this.thrown.length) this.fly(dt, game);
    if (this.t > 0) { this.tick(dt, game); return this.t > 0; }
    const pressed = Controls.pressed('melee') || Controls.padPressed(PAD.RS);
    if (!pressed || this.cd > 0 || ws.switching || ws.throwAnim > 0 || !game.player.alive) return false;
    ws.reloadTimer = 0; // the arm cancels a reload
    ws.scoped = false;
    const r = this.find(game);
    this.target = r;
    this.hit = false;
    if (r && this.small(r)) {
      this.kind = 'choke';
      this.t = MELEE.CHOKE_TIME;
      this.armed = !Input.mouseDown; // holding the trigger when you grab doesn't throw; a new press does
      r.held = MELEE.CHOKE_TIME;
      game.playAt('clink', r.x, r.y, 0.6);
    } else {
      this.kind = 'punch';
      this.t = MELEE.PUNCH_TIME;
      Sound.play('dash', 0.4); // the swing
    }
    this.cd = r ? MELEE.COOLDOWN : MELEE.WHIFF_COOLDOWN;
    return true;
  },

  tick(dt, game) {
    const p = game.player, r = this.target;
    this.t -= dt;
    if (this.kind === 'choke') {
      if (!r || !r.alive) { this.t = Math.min(this.t, 0.1); return; }
      r.held = Math.max(r.held || 0, 0.05);
      // left click throws. The button being down counts too (a click during a split-second freeze
      // on a kill would be missed otherwise), once it was let go after the grab.
      if (!Input.mouseDown) this.armed = true;
      if (Input.mouseClicked || (this.armed && Input.mouseDown) || Controls.padPressed(PAD.RT)) { this.throwIt(game, r); return; }
      this.drag(dt, game, r);
      if (Math.random() < dt * 25) Effects.sparks(r.x, r.y, r.def.height * 0.7, 2);
      if (this.t <= 0) {
        this.strike(game, r, MELEE.PUNCH * MELEE.CHOKE_BONUS, 'choke');
        r.held = 0;
      }
      return;
    }
    // punch: it lands a moment into the swing, on whoever is in front of you then
    if (!this.hit && MELEE.PUNCH_TIME - this.t >= MELEE.PUNCH_HIT) {
      this.hit = true;
      const t = r && r.alive && Math.hypot(r.x - p.x, r.y - p.y) < MELEE.RANGE + 0.6 ? r : this.find(game);
      if (t) this.strike(game, t, MELEE.PUNCH, 'punch');
    }
  },

  // the held one stays at arm's length in front of you: walk, dash or turn and it comes along
  drag(dt, game, r) {
    const p = game.player, rad = (r.def && r.def.radius) || 0.3;
    const reach = CONFIG.PLAYER_RADIUS + rad + 0.35;
    const hx = p.x + Math.cos(p.angle) * reach, hy = p.y + Math.sin(p.angle) * reach;
    if (!(r instanceof RemoteRobot)) { // a co-op guest's robots are moved by the host's game
      let dx = hx - r.x, dy = hy - r.y;
      const d = Math.hypot(dx, dy);
      if (d > 1) { dx /= d; dy /= d; } // at most 1 tile a frame, so it can't be pulled through a wall
      Level.move(r, dx, dy, rad);
      r.knockX = 0; r.knockY = 0;
      if (r.tx !== undefined) { r.tx = r.x; r.ty = r.y; } // a pilot: stay where the hand put them
    }
    // pulled away (stuck on a wall, or you went out of sight): let go and crush now
    if (Math.hypot(r.x - p.x, r.y - p.y) > MELEE.CHOKE_LET_GO || !Level.hasLOS(p.x, p.y, r.x, r.y)) { this.t = Math.min(this.t, 0); return; }
    // an online pilot: their game puts them in your hand too
    if (r.type === 'rival' && !Duel.bot && game.mode === 'duel') {
      this.sendT -= dt;
      if (this.sendT <= 0) { this.sendT = MELEE.GRAB_SEND; Net.send({ t: 'grab', x: +r.x.toFixed(2), y: +r.y.toFixed(2) }); }
    }
  },

  // let go with a swing: it flies off the way you look
  throwIt(game, r) {
    const p = game.player;
    this.kind = 'punch'; this.t = MELEE.PUNCH_TIME; this.hit = true; // the arm swings out (no punch on top)
    this.target = null;
    Sound.play('dash', 0.5);
    game.shake(0.12);
    if (r instanceof RemoteRobot) { this.impact(game, r, null); return; } // a co-op guest can't move the host's robots
    const vx = Math.cos(p.angle) * MELEE.THROW_SPEED, vy = Math.sin(p.angle) * MELEE.THROW_SPEED;
    r.held = MELEE.THROW_TIME + 0.4; // helpless while flying, and a moment after
    this.thrown.push({ r, vx, vy, t: MELEE.THROW_TIME });
  },

  fly(dt, game) {
    for (const f of this.thrown) {
      const r = f.r, rad = (r.def && r.def.radius) || 0.3;
      f.t -= dt;
      if (!r.alive) { f.t = 0; continue; }
      const ox = r.x, oy = r.y, sx = f.vx * dt, sy = f.vy * dt;
      Level.move(r, sx, sy, rad);
      r.knockX = 0; r.knockY = 0;
      if (r.tx !== undefined) { r.tx = r.x; r.ty = r.y; }
      if (Math.random() < 0.7) Effects.sparks(r.x, r.y, r.def.height * 0.5, 1);
      // an online pilot flies on their screen too
      if (r.type === 'rival' && !Duel.bot && game.mode === 'duel') Net.send({ t: 'grab', x: +r.x.toFixed(2), y: +r.y.toFixed(2) });
      // it hit a robot on the way
      const hit = game.robots.find(o => o !== r && o.alive && o.targetable &&
        Math.hypot(o.x - r.x, o.y - r.y) < rad + ((o.def && o.def.radius) || 0.3));
      if (hit) { this.impact(game, r, hit); f.t = 0; continue; }
      // it hit a wall (it moved much less than it should have)
      if (Math.hypot(r.x - ox, r.y - oy) < Math.hypot(sx, sy) * 0.5) { this.impact(game, r, null); f.t = 0; continue; }
      if (f.t <= 0) r.held = 0.4; // landed on the floor without hitting anything: no damage
    }
    this.thrown = this.thrown.filter(f => f.t > 0);
  },

  // the thrown robot slams into another robot (other) or a wall (other = null): the one it hits takes
  // the damage, and the thrown robot blows up (a pilot only takes the damage and the blast)
  impact(game, r, other) {
    const d = MELEE.THROW_DAMAGE;
    const p = game.player, len = Math.hypot(r.x - p.x, r.y - p.y) || 1, dx = (r.x - p.x) / len, dy = (r.y - p.y) / len;
    const x = r.x, y = r.y;
    r.held = 0.4;
    if (other) other.hurt(d, dx * 1.2, dy * 1.2, game, false, 'throw');
    r.hurt(r.type === 'rival' ? d : Math.max(d, r.hp + 1), dx * 0.4, dy * 0.4, game, true, 'throw');
    Blast.at(x, y, game, { radius: MELEE.BLAST_RADIUS, robotDamage: MELEE.BLAST_ROBOT, playerDamage: MELEE.BLAST_PLAYER,
      scale: 1, palette: Art.palettes[r.type] || Art.palettes.basic, source: 'throw' });
    game.playAt('crunch', x, y, 1);
    Effects.sparks(x, y, r.def.height * 0.5, 16);
    game.shake(0.22);
    game.hitMarker = 0.15;
    game.hitStop = Math.max(game.hitStop || 0, 0.06);
  },

  strike(game, r, amount, source) {
    const p = game.player, d = Math.hypot(r.x - p.x, r.y - p.y) || 1;
    const dx = (r.x - p.x) / d, dy = (r.y - p.y) / d;
    const push = source === 'punch' ? 1.6 : 0.6; // a punch knocks them back; a choke drops them where they stand
    r.hurt(amount, dx * push, dy * push, game, false, source);
    game.playAt(source === 'punch' ? 'punch' : 'crunch', r.x, r.y, 0.9);
    Effects.sparks(r.x, r.y, r.def.height * (source === 'punch' ? 0.55 : 0.75), 10);
    game.shake(source === 'punch' ? 0.25 : 0.18);
    game.hitMarker = 0.15;
    game.hitStop = Math.max(game.hitStop || 0, 0.05);
  },

  // ---------- the arm on screen ----------
  // returns how far the gun drops while the arm is out
  gunDrop() {
    if (this.t <= 0) return 0;
    const len = this.kind === 'choke' ? MELEE.CHOKE_TIME : MELEE.PUNCH_TIME;
    const k = 1 - this.t / len;
    return Math.sin(Math.min(1, k * 1.4) * Math.PI / 2) * 80 * (k > 0.8 ? (1 - k) * 5 : 1);
  },

  draw(ctx, shade) {
    if (this.t <= 0) return;
    const W = CONFIG.WIDTH, VH = CONFIG.VIEW_H;
    const dark = [1, 0.85, 0.65, 0.45][shade] || 1;
    let fx, fy, size, close;
    if (this.kind === 'punch') {
      const k = 1 - this.t / MELEE.PUNCH_TIME;               // 0 .. 1
      const out = k < 0.35 ? k / 0.35 : 1 - (k - 0.35) / 0.65; // out fast, back slower
      fx = W / 2 + 6 + (1 - out) * 70;
      fy = VH / 2 + 18 + (1 - out) * 70;
      size = 34 - out * 10;
      close = 1;
    } else {
      const k = 1 - this.t / MELEE.CHOKE_TIME;
      const reach = Math.min(1, k / 0.25);
      const shake = k > 0.25 ? (Math.random() - 0.5) * 3 : 0;
      fx = W / 2 + 4 + (1 - reach) * 60 + shake;
      fy = VH / 2 - 6 + (1 - reach) * 70 + shake; // up at its neck
      size = 36;
      close = k < 0.25 ? 0 : Math.min(1, (k - 0.25) / 0.5); // fingers squeeze shut
    }
    this.drawArm(ctx, Math.round(fx), Math.round(fy), size, close, dark, W, VH);
  },

  // a chunky metal forearm from the bottom right corner to the hand at (fx, fy)
  drawArm(ctx, fx, fy, size, close, dark, W, VH) {
    const c = (r, g, b) => 'rgb(' + Math.round(r * dark) + ',' + Math.round(g * dark) + ',' + Math.round(b * dark) + ')';
    const sx = W - 30, sy = VH + 40;
    const dx = fx - sx, dy = fy - sy, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
    // a tapered slab from (sx, sy) to the wrist, w0 wide at the elbow and w1 at the wrist
    const slab = (t0, t1, w0, w1, off = 0) => {
      const ax = sx + dx * t0 + nx * off, ay = sy + dy * t0 + ny * off, bx = sx + dx * t1 + nx * off, by = sy + dy * t1 + ny * off;
      ctx.beginPath();
      ctx.moveTo(ax + nx * w0 / 2, ay + ny * w0 / 2); ctx.lineTo(bx + nx * w1 / 2, by + ny * w1 / 2);
      ctx.lineTo(bx - nx * w1 / 2, by - ny * w1 / 2); ctx.lineTo(ax - nx * w0 / 2, ay - ny * w0 / 2);
      ctx.closePath(); ctx.fill();
    };
    ctx.fillStyle = '#000'; slab(0, 1, 36, 24);
    ctx.fillStyle = c(96, 106, 120); slab(0, 1, 32, 20);
    ctx.fillStyle = c(150, 162, 178); slab(0, 1, 10, 6, -7);           // shine along the top
    ctx.fillStyle = c(60, 68, 80); slab(0, 1, 6, 4, 11);               // shadow along the bottom
    ctx.fillStyle = '#000'; slab(0.48, 0.6, 36, 34);                   // armored bracer
    ctx.fillStyle = c(70, 78, 92); slab(0.49, 0.59, 33, 31);
    ctx.fillStyle = c(40, 220, 255); slab(0.53, 0.55, 8, 8);           // glowing power cell
    ctx.fillStyle = '#000'; slab(0.9, 1, 26, 24);                      // wrist joint
    ctx.fillStyle = c(80, 88, 102); slab(0.91, 0.99, 23, 21);
    // the hand
    const s = size, hx = fx - (s >> 1), hy = fy - (s >> 1);
    ctx.fillStyle = '#000'; ctx.fillRect(hx - 1, hy - 1, s + 2, s + 2);
    ctx.fillStyle = c(128, 138, 152); ctx.fillRect(hx, hy, s, s);
    ctx.fillStyle = c(176, 188, 202); ctx.fillRect(hx + 2, hy + 2, s - 4, 3);
    const fw = Math.max(3, Math.round(s / 5));
    if (close >= 1 && this.kind === 'punch') {
      // a fist: four knuckles on top
      for (let f = 0; f < 4; f++) {
        const x = hx + 1 + f * Math.round((s - 2) / 4);
        ctx.fillStyle = c(90, 98, 112); ctx.fillRect(x, hy + 4, fw, s - 8);
        ctx.fillStyle = c(200, 210, 222); ctx.fillRect(x + 1, hy + 5, fw - 2, 2);
      }
    } else {
      // an open hand: fingers reaching up, curling in as it squeezes
      const reach = Math.round((1 - close) * 14 + 4);
      for (let f = 0; f < 4; f++) {
        const x = hx + 1 + f * Math.round((s - 2) / 4) + Math.round(close * (f < 2 ? 2 : -2));
        ctx.fillStyle = '#000'; ctx.fillRect(x - 1, hy - reach - 1, fw + 2, reach + 2);
        ctx.fillStyle = c(120, 130, 144); ctx.fillRect(x, hy - reach, fw, reach);
        ctx.fillStyle = c(40, 220, 255); ctx.fillRect(x + 1, hy - reach, fw - 2, 1);
      }
      // the thumb
      ctx.fillStyle = '#000'; ctx.fillRect(hx - 8 + Math.round(close * 5) - 1, hy + 5, 10, 7);
      ctx.fillStyle = c(120, 130, 144); ctx.fillRect(hx - 8 + Math.round(close * 5), hy + 6, 8, 5);
    }
  },
};
