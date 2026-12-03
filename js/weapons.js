'use strict';
// The guns: firing, reloading, switching, the sniper scope and the gun drawn on screen.
// Numbers for each gun are in WEAPONS (config.js).

class WeaponSystem {
  constructor(game) {
    this.unseen = new Set(); // guns picked up but not picked in the hotbar yet
    this.newGun = null;      // the latest pickup, for the NEW WEAPON banner
    this.game = game;
    this.ammo = WEAPONS.map(w => ({ mag: w.mag, reserve: w.startReserve }));
    this.shotgunOnly = game.mods.includes('shotgun');
    // you carry TWO guns, picked in the main menu. Other guns lie on the floor (crates, vaults, dropped
    // guns): walk up and press E to swap the gun in your hands for it (floorGun).
    const a = game.settings.startWeapon, b = game.settings.startWeapon2;
    this.slots = this.shotgunOnly ? [0] : [a, b];
    this.owned = WEAPONS.map((w, i) => this.slots.includes(i));
    this.levels = WEAPONS.map(() => ({ dmg: 0, mag: 0, reload: 0 })); // upgrade chips
    this.current = this.slots[0];
    this.floorPrompt = null;
    Melee.reset();
    this.cooldown = 0;
    this.reloadTimer = 0;
    this.switchTimer = 0;
    this.switchTo = -1;
    this.bloom = 0;
    this.fireAnim = 0;
    this.recoil = 0;
    this.scoped = false;
    this.swayTime = 0;
    this.lagX = 0;      // the gun trails behind when you turn
    this.grenades = CONFIG.GRENADE.start;
    this.throwAnim = 0;
  }

  get def() { return WEAPONS[this.current]; }
  get state() { return this.ammo[this.current]; }
  get reloading() { return this.reloadTimer > 0; }
  get switching() { return this.switchTimer > 0; }

  // Numbers after upgrades.
  magSize(i = this.current) { return Math.round(WEAPONS[i].mag * (1 + UPGRADES[1].per * this.levels[i].mag)); }
  reloadTime(i = this.current) { return WEAPONS[i].reloadTime * Math.max(RELOAD_FLOOR, Math.pow(1 - UPGRADES[2].per, this.levels[i].reload)); }
  damageMult(i = this.current) { return 1 + UPGRADES[0].per * this.levels[i].dmg; }
  upgradeCount(i = this.current) { const l = this.levels[i]; return l.dmg + l.mag + l.reload; }

  update(dt) {
    const def = this.def, st = this.state;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.fireAnim = Math.max(0, this.fireAnim - dt);
    this.recoil *= Math.pow(0.0005, dt);
    this.bloom = Math.max(0, this.bloom - dt * 0.12);
    this.swayTime += dt;
    this.throwAnim = Math.max(0, this.throwAnim - dt);
    const turn = -Input.mouseDX * 0.12 - Controls.pad.lookX * 7;
    this.lagX += (Math.max(-14, Math.min(14, turn)) - this.lagX) * Math.min(1, dt * 9);
    if (Melee.update(dt, this.game, this)) { this.scoped = false; return; } // the metal arm is out (js/melee.js)
    if (this.game.player.grabbed > 0) { this.scoped = false; return; } // being choked: no shooting

    // number keys pick a hotbar slot (an empty slot does nothing); wheel / bumpers go round the hotbar
    const sharing = this.game.coop && (CoopTeam.shareT > 0 || CoopTeam.eatT > 0); // the number keys pick what to share
    for (let n = 0; n < this.slots.length && !sharing; n++) {
      if (Controls.pressed('gun' + (n + 1))) this.select(this.slots[n]);
    }
    let step = Input.wheel;
    if (Controls.padPressed(PAD.RB)) step = 1;
    if (Controls.padPressed(PAD.LB)) step = -1;
    if (step) {
      const at = this.slots.indexOf(this.switching ? this.switchTo : this.current);
      this.select(this.slots[(at + Math.sign(step) + this.slots.length) % this.slots.length]);
    }

    if (this.switchTimer > 0) {
      const before = this.switchTimer;
      this.switchTimer -= dt;
      if (before > 0.18 && this.switchTimer <= 0.18) { this.current = this.switchTo; this.bloom = 0; }
      this.scoped = false;
      return;
    }

    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const take = Math.min(this.magSize() - st.mag, st.reserve);
        st.mag += take;
        st.reserve -= take;
        Sound.play('reload_end');
      }
    }

    if (Controls.pressed('reload') || Controls.padPressed(PAD.X)) this.startReload();
    if ((Controls.pressed('grenade') || Controls.padPressed(PAD.Y)) && !this.switching) this.throwGrenade();
    this.scoped = !!def.scope && (Input.rightDown || Controls.padHeld(PAD.LT)) && !this.reloading;

    const wantsFire = def.auto
      ? Input.mouseDown || Controls.padHeld(PAD.RT)
      : Input.mouseClicked || Controls.padPressed(PAD.RT);
    if (wantsFire && this.cooldown <= 0 && !this.reloading) {
      if (st.mag > 0) this.fire();
      else {
        Sound.play('empty');
        this.cooldown = 0.3;
        this.startReload();
      }
    }
    // reload by itself once the magazine runs dry
    if (st.mag === 0 && this.cooldown <= 0 && !this.reloading) this.startReload();
  }

  select(i) {
    if (this.shotgunOnly && i !== 0) { this.game.message('SHOTGUN ONLY!', '#ff6040'); return; }
    if (!this.owned[i]) return;
    this.unseen.delete(i); // picked it: no more NEW mark
    if (i === this.current && !this.switching) return;
    if (this.switching && i === this.switchTo) return;
    this.reloadTimer = 0; // switching cancels a reload
    this.switchTo = i;
    this.switchTimer = 0.36;
    Sound.play('switch');
  }

  startReload() {
    const def = this.def, st = this.state;
    if (def.infinite || this.reloading || this.switching || st.mag >= this.magSize() || st.reserve <= 0) return;
    this.reloadTimer = this.reloadTime();
    this.scoped = false;
    Sound.play('reload_start');
  }

  // Sniper scope drifts slowly, so timing the shot matters.
  swayOffset() {
    if (!this.scoped) return 0;
    const t = this.swayTime, move = this.game.player.moveAmount;
    return (Math.sin(t * 1.3) * 0.0035 + Math.sin(t * 2.9) * 0.0015) * (1 + move * 3);
  }

  currentSpread() {
    const def = this.def;
    if (def.scope) return this.scoped ? def.scopedSpread : def.spread;
    return def.spread + this.bloom;
  }

  fire() {
    const def = this.def, st = this.state, game = this.game, p = game.player;
    if (!def.infinite) st.mag--; // the Tesla Cannon never runs out
    game.run.fired[def.id] = true;
    this.cooldown = def.fireDelay;
    this.fireAnim = 0.07;
    this.recoil = def.kick;
    Sound.play(def.id, def.flame ? 0.5 : 0.9, 0, def.flame ? 0.12 : 0);
    game.shake(def.shake);
    game.alertRobots(p.x, p.y, def.id === 'sniper' ? 18 : 12);
    if (game.mode === 'duel' || game.coop) Duel.onFire(def.id); // the other player hears it
    if (!def.flame) Effects.addLight(p.x + Math.cos(p.angle) * 0.6, p.y + Math.sin(p.angle) * 0.6, def.projectile === 'plasma' ? [0.3, 0.8, 1] : [1, 0.8, 0.45], 4, 1.2, 0.07);

    const spread = this.currentSpread();
    const aim = p.angle + this.swayOffset();
    const damage = def.damage * this.damageMult() * game.dmgMult;
    let hitAny = false;
    if (def.projectile) {
      PlayerShots.fire(game, def, aim + (Math.random() * 2 - 1) * spread, damage);
    } else if (def.flame) {
      hitAny = PlayerShots.flame(game, def, aim, damage);
    } else {
      const shot = Object.assign({}, def, { damage: def.damage * this.damageMult() }); // hitscan adds the Glass Cannon bonus itself
      for (let i = 0; i < def.pellets; i++) {
        // shotgun pellets are spread evenly with a little jitter, other guns are random within the spread
        const t = def.pellets > 1 ? (i / (def.pellets - 1)) * 2 - 1 + (Math.random() - 0.5) * 0.3 : (Math.random() * 2 - 1);
        if (game.hitscan(p.x, p.y, aim + t * spread, shot)) hitAny = true;
      }
    }
    if (hitAny) game.hitMarker = 0.12;
    if (def.bloom) this.bloom = Math.min(def.maxBloom, this.bloom + def.bloom);
  }

  // A gun on the floor you don't have: show "PRESS E TO TAKE IT" and swap on E.
  // Runs after switches and gadgets, so their E prompts come first.
  floorGun() {
    const g = this.game, p = g.player;
    if (g.usePrompt && g.usePrompt === this.floorPrompt) g.usePrompt = null;
    this.floorPrompt = null;
    if (!p.alive || g.usePrompt || this.shotgunOnly || g.state !== 'playing') return;
    let best = null, bd = CONFIG.PICKUP_RANGE;
    for (const q of g.pickups) {
      if (q.taken || q.type !== 'weapon' || this.owned[q.weapon]) continue;
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bd) { bd = d; best = q; }
    }
    if (!best) return;
    const hold = this.switching ? this.switchTo : this.current;
    const key = Controls.pad.active ? 'A' : Controls.name('use');
    g.usePrompt = this.floorPrompt = 'PRESS ' + key + ' TO TAKE THE ' + WEAPONS[best.weapon].name + (this.slots.length < 2 ? '' : ' (DROPS YOUR ' + WEAPONS[hold].name + ')');
    if (!(Controls.pressed('use') || Controls.padPressed(PAD.A))) return;
    g.usePrompt = this.floorPrompt = null;
    best.taken = true;
    if (g.mode === 'duel') Duel.onTake(best); else if (g.coop) Coop.onTake(best);
    const old = this.swapIn(best.weapon, best.ammo);
    if (old) this.dropGun(old.weapon, old.ammo, p.x, p.y);
    Sound.play('weapon_pickup');
    g.message('YOU TOOK THE ' + WEAPONS[best.weapon].name, '#40e0ff');
    g.flashScreen('#ffffff', 0.12);
  }

  // the new gun goes in your hands in place of the one you held (or the empty slot); returns the old one
  swapIn(i, ammo) {
    const old = this.switching ? this.switchTo : this.current, st = this.ammo[old];
    const free = this.slots.length < 2;
    if (free) this.slots.push(i);
    else { this.slots[Math.max(0, this.slots.indexOf(old))] = i; this.owned[old] = false; }
    this.owned[i] = true;
    const ns = this.ammo[i];
    if (Array.isArray(ammo)) { ns.mag = Math.min(this.magSize(i), ammo[0] | 0); ns.reserve = Math.min(WEAPONS[i].maxReserve, ammo[1] | 0); }
    else { ns.mag = this.magSize(i); ns.reserve = WEAPONS[i].startReserve; }
    this.current = i; this.switchTo = i; this.switchTimer = 0.17; // brings the new gun up
    this.reloadTimer = 0; this.bloom = 0; this.scoped = false;
    this.unseen.delete(i);
    return free ? null : { weapon: old, ammo: [st.mag, st.reserve] };
  }

  // co-op SHARE: drop the gun in your hands for your teammate (you keep the other one)
  dropHeld() {
    if (this.slots.length < 2) return false;
    const i = this.switching ? this.switchTo : this.current, st = this.ammo[i], p = this.game.player;
    this.slots = this.slots.filter(j => j !== i);
    this.owned[i] = false;
    this.current = this.switchTo = this.slots[0];
    this.switchTimer = 0.17; this.reloadTimer = 0; this.scoped = false; this.bloom = 0;
    const c = Math.cos(p.angle), s = Math.sin(p.angle);
    const x = Level.isBlocked(p.x + c * 0.7, p.y + s * 0.7) ? p.x : p.x + c * 0.7, y = x === p.x ? p.y : p.y + s * 0.7;
    this.dropGun(i, [st.mag, st.reserve], x, y);
    return true;
  }

  // your old gun lands at your feet with the ammo it had (and your friend sees it too)
  dropGun(weapon, ammo, x, y) {
    const g = this.game, q = { x, y, type: 'weapon', weapon, ammo, dropped: true, spot: -1, taken: false, life: Infinity };
    if (g.coop && Coop.role === 'guest') { Net.send({ t: 'drop', x: +x.toFixed(3), y: +y.toFixed(3), w: weapon, a: ammo }); return; } // the host adds it
    g.pickups.push(q);
    if (g.mode === 'duel' && !Duel.bot) Net.send({ t: 'drop', x: +x.toFixed(3), y: +y.toFixed(3), w: weapon, a: ammo });
  }

  // Walking over a gun you already carry: ammo for it. Returns false if there was nothing to take.
  giveWeapon(i) {
    const w = WEAPONS[i], st = this.ammo[i];
    if (!this.owned[i]) {
      this.owned[i] = true;
      this.slots.push(i); // the first empty hotbar slot
      st.mag = this.magSize(i);
      st.reserve = w.startReserve;
      // you keep the gun in your hands: the new one waits in the hotbar, marked NEW (HUD.newWeapon)
      this.unseen.add(i);
      this.newGun = { i, at: this.game.time };
      Sound.play('switch_on', 0.5);
      return true;
    }
    if (w.infinite || st.reserve >= w.maxReserve) return false;
    st.reserve = Math.min(w.maxReserve, st.reserve + w.ammoPickup * 2);
    this.game.message(w.name + ' AMMO', '#ffd040');
    return true;
  }

  throwGrenade() {
    const game = this.game;
    if (this.grenades <= 0) { game.message('NO GRENADES - AMMO BOXES HAVE THEM', '#ff6040'); Sound.play('empty'); return; }
    if (this.throwAnim > 0) return;
    this.grenades--;
    this.throwAnim = 0.35;
    PlayerShots.throwGrenade(game, game.player.angle);
    Sound.play('throw');
  }

  // Upgrade chip: upgrades the gun in your hands (damage -> magazine -> reload, round and round, no limit).
  upgrade() {
    const i = this.switching ? this.switchTo : this.current, lv = this.levels[i];
    // a gun that never runs out only gets stronger (magazine and reload mean nothing for it)
    // a reload already at its fastest is skipped, so every chip still does something
    const next = UPGRADES.filter(u => (!WEAPONS[i].infinite || u.id === 'dmg') &&
        !(u.id === 'reload' && Math.pow(1 - u.per, lv.reload) <= RELOAD_FLOOR))
      .sort((a, b) => lv[a.id] - lv[b.id] || UPGRADES.indexOf(a) - UPGRADES.indexOf(b))[0];
    lv[next.id]++;
    this.game.message(WEAPONS[i].name + ': ' + next.name + ' UP (LEVEL ' + lv[next.id] + ')', '#40ffb0');
  }

  addGrenade() {
    if (this.grenades >= CONFIG.GRENADE.max) return false;
    this.grenades++;
    return true;
  }

  // Ammo box: some ammo for every gun you have. Returns false if everything is already full.
  addAmmoPack() {
    let added = false;
    WEAPONS.forEach((w, i) => {
      if (!this.owned[i] || w.infinite) return;
      const st = this.ammo[i];
      if (st.reserve < w.maxReserve) {
        st.reserve = Math.min(w.maxReserve, st.reserve + w.ammoPickup);
        added = true;
      }
    });
    return added;
  }

  // Draws the gun in the bottom middle of the screen, with bob, recoil and reload dip.
  // The GOLDEN gun skin twinkles: a few bright pixels on the gun itself.
  sparkle(ctx, img, x, y) {
    if (!Cosmetics.chosen(this.game, 'gunSkin').sparkle) return;
    if (!img._solid) {
      const d = img.getContext('2d').getImageData(0, 0, img.width, img.height).data, pts = [];
      for (let i = 0; i < img.width * img.height; i += 3) if (d[i * 4 + 3] > 200) pts.push(i);
      img._solid = pts;
    }
    const pts = img._solid, t = (performance.now() / 120) | 0;
    for (let k = 0; k < 5 && pts.length; k++) {
      const i = pts[(t * 7919 + k * 104729) % pts.length], px = x + i % img.width, py = y + Math.floor(i / img.width);
      ctx.fillStyle = k % 2 ? '#ffffff' : '#fff6c0';
      ctx.fillRect(px, py, 1, 1);
      if (k === 0) { ctx.fillRect(px - 1, py, 3, 1); ctx.fillRect(px, py - 1, 1, 3); }
    }
  }

  draw(ctx, lightLevel) {
    const p = this.game.player;
    if (this.scoped) return;
    const W = CONFIG.WIDTH, VH = CONFIG.VIEW_H;
    const def = this.def;
    const shade = lightLevel > 0.75 ? 0 : lightLevel > 0.5 ? 1 : lightLevel > 0.3 ? 2 : 3;
    const set = Art.weapons[def.id];
    const img = this.fireAnim > 0 ? set.fire[shade] : set.idle[shade];
    const bx = Math.sin(p.bobPhase * 0.5) * 5 * p.moveAmount;
    const by = Math.abs(Math.cos(p.bobPhase * 0.5)) * 4 * p.moveAmount;
    let lower = 0, tilt = 0;
    if (this.reloading) {
      const prog = 1 - this.reloadTimer / this.reloadTime();
      lower = Math.sin(prog * Math.PI) * 30;
      tilt = Math.sin(prog * Math.PI) * 0.35; // the gun rolls over while you swap the magazine
    }
    if (this.switching) lower = (1 - Math.abs(this.switchTimer - 0.18) / 0.18) * 70;
    if (this.throwAnim > 0) lower = Math.max(lower, Math.sin(this.throwAnim / 0.35 * Math.PI) * 26);
    lower = Math.max(lower, Melee.gunDrop());
    const x = Math.round(W / 2 - img.width / 2 + 12 * CONFIG.GUN_SCALE + bx + this.lagX);
    const y = Math.round(VH - img.height + 6 + by + lower + this.recoil);
    if (!tilt) { ctx.drawImage(img, x, y); this.sparkle(ctx, img, x, y); }
    else {
      ctx.save();
      ctx.translate(x + img.width / 2, y + img.height);
      ctx.rotate(-tilt);
      ctx.drawImage(img, -img.width / 2, -img.height);
      ctx.restore();
    }
    Melee.draw(ctx, shade);
  }
}
