'use strict';
// Co-op teamwork extras (js/coop.js runs the co-op game itself):
// - PING (Q): marks the robot under your crosshair (it follows the robot) or the spot you look at.
//   Your teammate sees it, with an arrow at the screen edge when it's out of sight.
// - TEAMMATE ARROW: an arrow at the screen edge points to your teammate whenever you can't see them.
// - SHARE (B, then 1/2/3): drop an ammo box (paid with your own ammo), a medkit (paid with 40 of your
//   health) or the gun in your hands, for your teammate. You can't pick up what you shared yourself.
// - TEAM RESULTS: the host counts robots destroyed, damage, revives and times down for both pilots and
//   sends them ('res') just before the game ends, for the results screen and the co-op achievements.

const PING_LIFE = 6;
const SHARE = { OPEN: 4, MED_COST: 40, MED_MIN_HP: 45 };

const CoopTeam = {
  pings: [],      // { who: 'me'/'mate', x, y, rid, t }
  shareT: 0,      // > 0 while the share menu is open
  eatT: 0,        // > 0 right after sharing: that number key doesn't also switch guns
  res: null,      // the results for both pilots: { h: {...}, g: {...} } (host: kept live)

  reset() {
    this.pings = [];
    this.shareT = 0;
    const blank = () => ({ kills: 0, dmg: 0, revives: 0, downs: 0 });
    this.res = { h: blank(), g: blank(), done: false };
  },

  // 'h' or 'g': whose numbers are "mine"
  mine() { return Coop.role === 'host' ? 'h' : 'g'; },
  theirs() { return Coop.role === 'host' ? 'g' : 'h'; },

  // ---------- every frame ----------
  update(dt, game) {
    for (const q of this.pings) q.t += dt;
    this.eatT -= dt;
    this.pings = this.pings.filter(q => q.t < PING_LIFE && (!q.rid || this.pingRobot(q, game)));
    if (Coop.role === 'host') this.countDamage(game);
    const p = game.player;
    if (!p.alive || game.state !== 'playing') { this.shareT = 0; return; }
    if (Controls.pressed('ping') || Controls.padPressed(PAD.UP)) this.ping(game);
    if (this.shareT > 0) {
      this.shareT -= dt;
      const pick = [1, 2, 3].find(n => Controls.pressed('gun' + n)) ||
        (Controls.padPressed(PAD.LEFT) ? 1 : Controls.padPressed(PAD.RIGHT) ? 2 : Controls.padPressed(PAD.DOWN) ? 3 : 0);
      if (pick) this.share(pick, game);
      else if (Controls.pressed('share')) this.shareT = 0;
    } else if (Controls.pressed('share') || Controls.padPressed(PAD.DOWN)) {
      if (Coop.bot) Coop.say('GLITCH DOESN\'T NEED YOUR STUFF - KEEP IT', '#ff3cc8');
      else this.shareT = SHARE.OPEN;
    }
  },

  // host: all robot health lost this frame; what the teammate did is counted in mateHit, the rest is the host's
  countDamage(game) {
    for (const r of game.robots) {
      const hp = Math.max(0, r.hp);
      if (r._hpSeen === undefined) { r._hpSeen = hp; continue; }
      if (hp < r._hpSeen) this.res.h.dmg += r._hpSeen - hp;
      r._hpSeen = hp;
    }
  },

  // host: the teammate hit a robot (a 'dmg' message, or GLITCH's own shot)
  mateHit(r, amount, dirX, dirY, game, explosive, source) {
    const before = Math.max(0, r.hp), alive = r.alive;
    r.hurt(amount, dirX, dirY, game, explosive, source);
    const lost = Math.max(0, before - Math.max(0, r.hp));
    this.res.g.dmg += lost;
    if (r._hpSeen !== undefined) r._hpSeen = Math.max(0, r.hp); // not the host's damage
    if (alive && !r.alive) this.res.g.kills++;
  },

  // ---------- pings ----------
  ping(game) {
    const p = game.player;
    let best = null, bestScore = Infinity;
    for (const r of game.robots) {
      if (!r.alive || !r.targetable) continue;
      const dx = r.x - p.x, dy = r.y - p.y, d = Math.hypot(dx, dy);
      if (d > 30 || !Level.hasLOS(p.x, p.y, r.x, r.y)) continue;
      let da = Math.atan2(dy, dx) - p.angle;
      da = Math.abs(Math.atan2(Math.sin(da), Math.cos(da)));
      if (da < 0.06 + 0.45 / d && da < bestScore) { bestScore = da; best = r; }
    }
    let x, y, rid = 0;
    if (best) {
      if (!best.nid) best.nid = ++Coop.ids;
      rid = best.nid; x = best.x; y = best.y;
    } else {
      // the spot you look at: walk along your aim until a wall
      const c = Math.cos(p.angle), s = Math.sin(p.angle);
      let d = 0.3;
      while (d < 30 && !Level.isBlocked(p.x + c * (d + 0.1), p.y + s * (d + 0.1))) d += 0.1;
      x = p.x + c * d; y = p.y + s * d;
    }
    this.addPing('me', x, y, rid);
    Net.send({ t: 'ping', x: +x.toFixed(2), y: +y.toFixed(2), r: rid });
    Sound.play('switch', 0.5);
    Coop.say('YOU PINGED ' + (best ? 'A ' + best.def.name : 'THIS SPOT'), '#40e0ff');
  },

  addPing(who, x, y, rid) {
    this.pings = this.pings.filter(q => q.who !== who); // one ping each
    this.pings.push({ who, x, y, rid, t: 0 });
  },

  // the teammate pinged something
  onPing(m, game) {
    if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) return;
    const rid = m.r | 0;
    this.addPing('mate', m.x, m.y, rid);
    const r = rid && game.robots.find(q => q.nid === rid);
    Sound.play('switch', 0.5);
    Coop.say(Duel.rivalName + ' PINGED ' + (r ? 'A ' + r.def.name : 'A SPOT'), '#ffb040');
  },

  // a robot ping follows its robot; it ends when the robot is gone
  pingRobot(q, game) {
    const r = game.robots.find(o => o.nid === q.rid);
    if (!r || !r.alive) return false;
    q.x = r.x; q.y = r.y; q.h = r.def.height;
    return true;
  },

  // the robot GLITCH should go for (your latest robot ping)
  pingedRobot(game) {
    const q = this.pings.find(o => o.who === 'me' && o.rid);
    return q ? game.robots.find(r => r.nid === q.rid && r.alive) || null : null;
  },

  // ---------- sharing ----------
  share(n, game) {
    const ws = game.weapons, p = game.player;
    const no = text => { Coop.say(text, '#ff6040'); Sound.play('empty'); this.shareT = 0; this.eatT = 0.05; };
    if (n === 1) {
      let took = 0;
      for (const i of ws.slots) {
        const w = WEAPONS[i], st = ws.ammo[i];
        if (w.infinite) continue;
        const k = Math.min(st.reserve, w.ammoPickup);
        st.reserve -= k; took += k;
      }
      if (!took) return no('NO SPARE AMMO TO SHARE');
      this.drop(game, 'ammo', 1);
      Coop.say('YOU DROPPED AN AMMO BOX FOR ' + Duel.rivalName, '#ffd040');
    } else if (n === 2) {
      if (game.mods.includes('nomeds')) return no('NO MEDKITS IN THIS CHALLENGE');
      if (p.hp < SHARE.MED_MIN_HP) return no('YOU ARE TOO HURT TO SHARE A MEDKIT');
      p.hp -= SHARE.MED_COST;
      this.drop(game, 'health', SHARE.MED_COST);
      Coop.say('YOU DROPPED A MEDKIT FOR ' + Duel.rivalName + ' (-' + SHARE.MED_COST + ' HEALTH)', '#60ff80');
    } else {
      const i = ws.switching ? ws.switchTo : ws.current;
      if (!ws.dropHeld()) return no('KEEP AT LEAST ONE GUN');
      Coop.say('YOU DROPPED YOUR ' + WEAPONS[i].name + ' FOR ' + Duel.rivalName, '#40e0ff');
    }
    Sound.play('throw', 0.6);
    this.shareT = 0;
    this.eatT = 0.05;
  },

  // an ammo box or medkit in front of you, marked as yours (only your teammate can take it)
  drop(game, type, n) {
    const p = game.player, c = Math.cos(p.angle), s = Math.sin(p.angle);
    let x = p.x + c * 0.7, y = p.y + s * 0.7;
    if (Level.isBlocked(x, y)) { x = p.x; y = p.y; }
    const by = this.mine();
    if (Coop.role === 'guest') { Net.send({ t: 'drop', k: type, x: +x.toFixed(3), y: +y.toFixed(3), n, by }); return; } // the host adds it
    game.pickups.push(this.item(type, x, y, n, by));
  },

  item(type, x, y, n, by) {
    const q = { x, y, type, spot: -1, taken: false, life: Infinity, by };
    if (type === 'health') q.amt = n;
    else q.shared = 1;
    return q;
  },

  // host: the friend dropped an ammo box or medkit
  fromMessage(m) {
    if ((m.k !== 'ammo' && m.k !== 'health') || !Number.isFinite(m.x) || !Number.isFinite(m.y)) return null;
    return this.item(m.k, m.x, m.y, Math.max(1, Math.min(SHARE.MED_COST, m.n | 0)), m.by === 'h' ? 'h' : 'g');
  },

  // Player.collectPickups asks: can I take this one?
  canTake(q) { return !q.by || !Coop.active || q.by !== this.mine(); },

  // ---------- results ----------
  // host: both pilots' numbers, sent before the game ends; both games keep co-op totals
  finish(game, won) {
    const r = this.res;
    if (!r || r.done) return;
    r.done = true;
    r.won = !!won;
    r.h.kills = Math.max(0, game.kills - r.g.kills);
    for (const k of ['h', 'g']) r[k].dmg = Math.round(r[k].dmg);
    Net.send({ t: 'res', h: r.h, g: r.g, won: r.won ? 1 : 0 });
    this.commit(game);
  },

  // guest: the host's numbers arrived
  onResults(m, game) {
    const clean = o => {
      const n = v => Math.max(0, Math.min(1e7, Math.round(Number(v) || 0)));
      return { kills: n(o && o.kills), dmg: n(o && o.dmg), revives: n(o && o.revives), downs: n(o && o.downs) };
    };
    if (this.res && this.res.done) return;
    this.res = { h: clean(m.h), g: clean(m.g), won: !!m.won, done: true };
    this.commit(game);
    const box = document.getElementById('over-team');
    if (box && game.state === 'over') box.innerHTML = this.html(game);
  },

  // co-op totals (for the achievements)
  stats() {
    const t = Records.data.totals;
    if (!t.coop || typeof t.coop !== 'object') t.coop = {};
    for (const k of ['games', 'wins', 'flawless', 'revives', 'kills']) if (!Number.isFinite(t.coop[k])) t.coop[k] = 0;
    return t.coop;
  },

  commit(game) {
    const r = this.res, me = r[this.mine()], c = this.stats();
    c.games++;
    c.revives += me.revives;
    c.kills += me.kills;
    if (r.won) { c.wins++; if (!r.h.downs && !r.g.downs) c.flawless++; }
    Records.save();
  },

  // the TEAM RESULTS table on the game-over screen
  html(game) {
    const r = this.res;
    if (!r) return '';
    if (!r.done) return '<div class="team-results"><div class="team-wait">WAITING FOR THE TEAM RESULTS...</div></div>';
    const me = r[this.mine()], them = r[this.theirs()];
    const you = String(game.settings.username || 'YOU').toUpperCase().slice(0, 12), mate = Duel.rivalName;
    const score = o => o.kills * 100 + o.dmg + o.revives * 600 - o.downs * 250;
    const mvp = score(me) === score(them) ? 'A TIE - GREAT TEAMWORK!' : 'MVP: ' + (score(me) > score(them) ? you : mate);
    const row = (label, a, b) => `<span>${label}</span><b>${a}</b><b>${b}</b>`;
    return '<div class="team-results"><div class="team-title">TEAM RESULTS</div><div class="team-grid">' +
      row('', you, mate) +
      row('ROBOTS DESTROYED', me.kills, them.kills) +
      row('DAMAGE DEALT', me.dmg, them.dmg) +
      row('REVIVES', me.revives, them.revives) +
      row('TIMES DOWN', me.downs, them.downs) +
      `</div><div class="team-mvp">${mvp}</div></div>`;
  },

  // ---------- HUD ----------
  draw(ctx, cam, game) {
    const p = game.player, m = Coop.mate;
    for (const q of this.pings) {
      const color = q.who === 'me' ? '#40e0ff' : '#ffb040';
      const fade = q.t > PING_LIFE - 1 ? ((q.t * 8) | 0) % 2 : 1;
      if (!fade) continue;
      const top = Effects.project(cam, q.x, q.y, (q.h || 0.4) + 0.25);
      const d = Math.round(Math.hypot(q.x - p.x, q.y - p.y)) + 'M';
      if (top) {
        this.diamond(ctx, top.sx, top.sy, color);
        Font.draw(ctx, d, top.sx, top.sy - 12, color, 1, 'center');
      } else this.edgeArrow(ctx, p, q.x, q.y, color, d);
    }
    if (m && !Effects.project(cam, m.x, m.y, 0.6)) {
      const d = Math.round(Math.hypot(m.x - p.x, m.y - p.y));
      this.edgeArrow(ctx, p, m.x, m.y, m.downed ? '#ff6040' : '#40e0ff', Duel.rivalName + (m.downed ? ' DOWN ' : ' ') + d + 'M');
    }
    if (Coop.bot && m && !m.downed) {
      const W = CONFIG.WIDTH;
      Font.draw(ctx, 'GLITCH ' + Math.ceil(m.hp), W - 6, 30, m.hp < 35 ? '#ff6040' : '#ff3cc8', 1, 'right');
    }
    if (this.shareT > 0) {
      const W = CONFIG.WIDTH, VH = CONFIG.VIEW_H, pad = Controls.pad.active;
      const k = n => pad ? ['', 'LEFT', 'RIGHT', 'DOWN'][n] : Controls.name('gun' + n);
      const lines = ['SHARE WITH ' + Duel.rivalName + ':', k(1) + ' AMMO BOX', k(2) + ' MEDKIT (-' + SHARE.MED_COST + ' HEALTH)', k(3) + ' THE GUN IN YOUR HANDS'];
      ctx.fillStyle = 'rgba(8,12,18,0.75)';
      ctx.fillRect(W / 2 - 80, VH - 78, 160, 44);
      lines.forEach((t, i) => Font.draw(ctx, t, W / 2, VH - 74 + i * 10, i ? '#ffffff' : '#40e0ff', 1, 'center'));
    }
  },

  diamond(ctx, x, y, color) {
    ctx.fillStyle = '#000000';
    for (let i = -4; i <= 4; i++) { const w = 4 - Math.abs(i); ctx.fillRect(x - w - 1, y + i, w * 2 + 3, 1); }
    ctx.fillStyle = color;
    for (let i = -3; i <= 3; i++) { const w = 3 - Math.abs(i); ctx.fillRect(x - w, y + i, w * 2 + 1, 1); }
  },

  // an arrow on an oval near the screen edge, pointing at (x, y) in the world
  edgeArrow(ctx, p, x, y, color, label) {
    const W = CONFIG.WIDTH, VH = CONFIG.VIEW_H;
    const dx = x - p.x, dy = y - p.y, c = Math.cos(p.angle), s = Math.sin(p.angle);
    const a = Math.atan2(-dx * s + dy * c, dx * c + dy * s); // 0 = straight ahead, + = to the right
    const ux = Math.sin(a), uy = -Math.cos(a);
    const ax = Math.round(W / 2 + ux * (W / 2 - 26)), ay = Math.round(VH / 2 + uy * (VH / 2 - 22));
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(a);
    ctx.fillStyle = '#000000';
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(7, 5); ctx.lineTo(-7, 5); ctx.closePath(); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(5, 4); ctx.lineTo(-5, 4); ctx.closePath(); ctx.fill();
    ctx.restore();
    Font.draw(ctx, label, Math.max(40, Math.min(W - 40, ax - ux * 4)), ay + (uy > 0.3 ? -16 : 9), color, 1, 'center');
  },
};
