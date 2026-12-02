'use strict';
// 1v1 DUEL over a direct player-to-player connection (js/net.js). Each game runs its own pilot and
// sends where it is ~20 times a second. The other pilot is a Rival: a stand-in "robot" in
// game.robots, so every gun, rocket and blast that can hit a robot can hit it too. Its hurt() doesn't
// hurt it here - it tells the other game "you took N damage", and that game hurts its own pilot.
// A death sends 'dead'; the other side scores. First to DUEL.WIN destroys wins.

const DUEL = { WIN: 5, DAMAGE: 0.5, RESPAWN: 3, SEND_EVERY: 0.05 };

class Rival extends Robot {
  constructor(x, y, game) {
    super('rival', x, y, game.diff, true);
    this.state = 'active';
    this.tx = x; this.ty = y;
    this.dead = false;
    this.moving = 0;
  }

  get alive() { return !this.dead; }

  // just glide to where the other game says it is
  update(dt) {
    this.animTime += dt;
    this.flash = Math.max(0, this.flash - dt);
    this.windup = Math.max(0, this.windup - dt);
    const k = Math.min(1, dt * 14);
    const step = Math.hypot(this.tx - this.x, this.ty - this.y);
    if (step > 3) { this.x = this.tx; this.y = this.ty; } // too far behind (a respawn): jump there
    else { this.x += (this.tx - this.x) * k; this.y += (this.ty - this.y) * k; }
  }

  hurt(amount, dirX, dirY, game) {
    if (this.dead) return;
    const d = Math.max(1, Math.round(amount * DUEL.DAMAGE));
    Net.send({ t: 'hit', d });
    this.flash = 0.08;
    if (game.settings.damageNumbers) Effects.damageNumber(this, d);
  }

  sprite() {
    const img = Duel.rivalSprite || Art.sprites.basic.walk0;
    const bob = this.moving > 0 ? Math.abs(Math.sin(this.animTime * 10)) * 0.04 : 0;
    return { x: this.x, y: this.y, z: bob, h: 0.95, sprite: img, flash: this.flash > 0 ? 0.75 : 0 };
  }
}

const Duel = {
  active: false,
  role: null,        // 'host' or 'guest'
  rival: null,
  rivalName: 'RIVAL',
  rivalSprite: null,
  me: 0, them: 0,    // destroys
  sendT: 0,
  respawnT: 0,
  result: null,      // 'win' / 'lose' / 'left' at the end
  endT: 0,
  onLobby: null,     // the menu listens: (event, text)

  // ---------- connecting (the DUEL screen in menu.js calls these) ----------
  setup(role) {
    this.role = role;
    this.active = false;
    this.result = null;
    Net.onOpen = () => {
      Net.send({ t: 'hello', name: Game.settings.username || 'PILOT', av: Game.settings.avatar });
      if (this.role === 'host') this.lobby('connected', 'CONNECTED! STARTING...');
      else this.lobby('connected', 'CONNECTED! WAITING FOR THE HOST TO START...');
    };
    Net.onMessage = m => this.onMessage(m);
    Net.onClose = () => this.lost();
  },

  lobby(ev, text) { if (this.onLobby) this.onLobby(ev, text); },

  onMessage(m) {
    const g = Game;
    if (m.t === 'hello') {
      this.rivalName = String(m.name || 'RIVAL').toUpperCase().slice(0, 12);
      this.rivalSprite = this.makeSprite(m.av);
      // the host picks the map and starts both games
      if (this.role === 'host' && !this.active) {
        const map = g.settings.map;
        Net.send({ t: 'start', map });
        this.begin(map);
      }
      return;
    }
    if (m.t === 'start' && this.role === 'guest' && !this.active) { if (LEVELS[m.map]) this.begin(m.map); return; }
    if (!this.active || !this.rival) return;
    const r = this.rival;
    if (m.t === 's') {
      if (typeof m.x === 'number' && typeof m.y === 'number') { r.tx = m.x; r.ty = m.y; }
      r.moving = m.m ? 1 : 0;
    } else if (m.t === 'f') {
      // they fired: hear it and see the flash where they stand
      if (WEAPONS.some(w => w.id === m.w)) g.playAt(m.w, r.x, r.y, 0.8, 0.03);
      Effects.addLight(r.x, r.y, [1, 0.8, 0.45], 3, 1, 0.07);
      r.windup = 0.08;
    } else if (m.t === 'hit') {
      const d = Math.max(0, Math.min(200, Number(m.d) || 0));
      if (d) this.takeHit(d);
    } else if (m.t === 'dead') {
      this.me++;
      r.dead = true;
      g.robots = g.robots.filter(x => x !== r);
      Effects.explode(r.x, r.y, 0.9, Art.palettes.basic);
      g.playAt('robot_die', r.x, r.y, 1);
      g.hitStop = 0.06;
      g.message('YOU DESTROYED ' + this.rivalName + '!', '#60ff80');
      if (this.me >= DUEL.WIN) this.finish('win');
    } else if (m.t === 're') {
      r.dead = false;
      r.x = r.tx = m.x; r.y = r.ty = m.y;
      if (!g.robots.includes(r)) g.robots.push(r);
    }
  },

  makeSprite(av) {
    // their pilot with their own look (anything broken falls back to the default look)
    const safe = {};
    for (const key of Object.keys(AVATAR_OPTIONS)) {
      const v = av && Number.isInteger(av[key]) ? av[key] : 0;
      safe[key] = v >= 0 && v < AVATAR_OPTIONS[key].length ? v : 0;
    }
    return Art.spriteFromCanvas(Art.avatarCanvas(safe));
  },

  // ---------- the match ----------
  begin(map) {
    this.active = true;
    this.me = 0; this.them = 0;
    this.result = null;
    this.respawnT = 0;
    Game.start({ mode: 'duel', map });
  },

  // Game.start calls this once the world is built.
  setupWorld(game) {
    const host = this.role === 'host';
    const mine = host ? Level.playerStart : Level.bossSpawn, theirs = host ? Level.bossSpawn : Level.playerStart;
    const p = game.player;
    p.x = mine.x; p.y = mine.y;
    p.angle = Math.atan2(theirs.y - mine.y, theirs.x - mine.x);
    this.rival = new Rival(theirs.x, theirs.y, game);
    game.robots.push(this.rival);
    game.message('1V1 DUEL VS ' + this.rivalName + ' - FIRST TO ' + DUEL.WIN + ' WINS!', '#e0a030');
  },

  update(dt, game) {
    const p = game.player;
    if (this.result) {
      this.endT -= dt;
      if (this.endT <= 0) this.toLobby();
      return;
    }
    if (!p.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawn(game);
      return;
    }
    this.sendT -= dt;
    if (this.sendT <= 0) {
      this.sendT = DUEL.SEND_EVERY;
      Net.send({ t: 's', x: +p.x.toFixed(2), y: +p.y.toFixed(2), m: p.moveAmount > 0.2 ? 1 : 0 });
    }
  },

  onFire(id) { Net.send({ t: 'f', w: id }); },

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
    this.them++;
    Net.send({ t: 'dead' });
    g.playAt('player_hurt', p.x, p.y, 1);
    g.flashScreen('#ff0000', 0.5);
    g.message(this.rivalName + ' DESTROYED YOU!', '#ff4030');
    this.respawnT = DUEL.RESPAWN;
    if (this.them >= DUEL.WIN) this.finish('lose');
  },

  respawn(game) {
    const p = game.player, r = this.rival;
    // the spot farthest from the rival, so nobody gets shot the moment they come back
    const spots = [Level.playerStart, Level.bossSpawn];
    for (const room of Level.layout.rooms) if (!room.name.startsWith('SECRET')) spots.push({ x: room.x + room.w / 2, y: room.y + room.h / 2 });
    const ok = spots.filter(s => !Level.isBlocked(s.x, s.y));
    ok.sort((a, b) => Math.hypot(b.x - r.x, b.y - r.y) - Math.hypot(a.x - r.x, a.y - r.y));
    const s = ok[Math.min(ok.length - 1, (Math.random() * 2) | 0)] || Level.playerStart;
    p.x = s.x; p.y = s.y;
    p.hp = CONFIG.PLAYER_MAX_HP; p.armor = 0;
    p.alive = true; p.killer = null; p.hurtTimer = 0;
    game.applyVideo();
    Net.send({ t: 're', x: +s.x.toFixed(2), y: +s.y.toFixed(2) });
    game.message('BACK IN THE FIGHT!', '#40e0ff');
  },

  finish(result) {
    this.result = result;
    this.endT = 4;
    const g = Game;
    Sound.play(result === 'win' ? 'win' : 'gameover');
    Music.play(null);
    g.message(result === 'win' ? 'YOU WIN THE DUEL!' : result === 'lose' ? 'YOU LOST THE DUEL' : this.rivalName + ' LEFT THE DUEL', result === 'win' ? '#60ff80' : '#ff6040');
  },

  // the connection dropped
  lost() {
    if (this.active && !this.result) { this.finish('left'); return; }
    if (!this.active) this.lobby('lost', 'THE CONNECTION WAS LOST. TRY AGAIN.');
  },

  // back to the DUEL screen with the score
  toLobby() {
    const text = this.result === 'win' ? 'YOU WON ' + this.me + ' - ' + this.them + ' AGAINST ' + this.rivalName + '!'
      : this.result === 'lose' ? 'YOU LOST ' + this.me + ' - ' + this.them + ' AGAINST ' + this.rivalName + '.'
        : this.rivalName + ' LEFT THE DUEL.';
    this.leave();
    Game.toMenu();
    Menu.openDuel(text);
  },

  // stop the duel and hang up (quit to menu, back button, end of match)
  leave() {
    this.active = false;
    this.rival = null;
    Net.onClose = null;
    Relay.stop();
    Net.close();
  },

  // ---------- HUD ----------
  draw(ctx, cam, game) {
    const W = CONFIG.WIDTH, VH = CONFIG.VIEW_H;
    // the score, top left
    Font.draw(ctx, 'YOU ' + this.me + ' - ' + this.them + ' ' + this.rivalName, 4, 4, '#e0a030', 1, 'left');
    Font.draw(ctx, 'FIRST TO ' + DUEL.WIN, 4, 12, '#7a8898', 1, 'left');
    // the rival's name over their head
    const r = this.rival;
    if (r && !r.dead && Level.hasLOS(game.player.x, game.player.y, r.x, r.y)) {
      const top = Effects.project(cam, r.x, r.y, 1.05);
      if (top) Font.draw(ctx, this.rivalName, Math.round(top.sx), Math.round(top.sy) - 8, '#ff6040', 1, 'center');
    }
    if (this.result) {
      const big = this.result === 'win' ? 'YOU WIN!' : this.result === 'lose' ? 'YOU LOSE' : 'DUEL OVER';
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(0, VH / 2 - 18, W, 30);
      Font.draw(ctx, big, W / 2, VH / 2 - 12, this.result === 'win' ? '#60ff80' : '#ff6040', 2, 'center');
      Font.draw(ctx, this.me + ' - ' + this.them, W / 2, VH / 2 + 4, '#ffffff', 1, 'center');
    } else if (!game.player.alive) {
      ctx.fillStyle = 'rgba(60,0,0,0.45)'; ctx.fillRect(0, 0, W, VH);
      Font.draw(ctx, 'DESTROYED BY ' + this.rivalName, W / 2, VH / 2 - 10, '#ff4030', 1, 'center');
      Font.draw(ctx, 'BACK IN ' + Math.max(1, Math.ceil(this.respawnT)), W / 2, VH / 2, '#ffffff', 1, 'center');
    }
  },
};
