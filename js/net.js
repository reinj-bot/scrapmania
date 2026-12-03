'use strict';
// Player-to-player connection for 1v1 duels, with no game server: the two games talk to each
// other directly (WebRTC). To find each other they swap two codes by hand:
//   host:  host()   -> code A (send it to your friend)
//   guest: join(A)  -> code B (send it back)
//   host:  accept(B) -> connected
// The only outside help is a free public "STUN" address that tells each game its own internet
// address; no game data goes through it. Messages are small JSON objects.

const Net = {
  ICE: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
  PREFIX: 'SCRAP1-',
  pc: null,
  ch: null,
  onOpen: null,     // the channel opened: you're connected
  onMessage: null,  // (message object)
  onClose: null,    // the other player left or the connection dropped

  get open() { return !!this.ch && this.ch.readyState === 'open'; },

  send(m) { if (this.open) this.ch.send(JSON.stringify(m)); },

  // Hang up without telling anyone (we started it).
  close() {
    const pc = this.pc, ch = this.ch;
    this.pc = null; this.ch = null;
    try { if (ch) ch.close(); } catch (e) { /* already closed */ }
    try { if (pc) pc.close(); } catch (e) { /* already closed */ }
  },

  // The connection went away by itself: tell the game once.
  lost(pc) {
    if (pc !== this.pc) return;
    this.close();
    if (this.onClose) this.onClose();
  },

  newPeer() {
    this.close();
    const pc = this.pc = new RTCPeerConnection({ iceServers: this.ICE });
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.lost(pc); };
    return pc;
  },

  wire(ch, pc) {
    this.ch = ch;
    ch.onopen = () => { if (this.onOpen) this.onOpen(); };
    ch.onmessage = e => {
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m && typeof m.t === 'string' && this.onMessage) this.onMessage(m);
    };
    ch.onclose = () => this.lost(pc);
  },

  async host() {
    const pc = this.newPeer();
    this.wire(pc.createDataChannel('duel', { ordered: true }), pc);
    await pc.setLocalDescription(await pc.createOffer());
    await this.gathered(pc);
    return this.encode(pc.localDescription);
  },

  async join(code) {
    const desc = await this.decode(code);
    if (desc.type !== 'offer') throw new Error('THAT IS A REPLY CODE - YOU NEED THE HOST CODE');
    const pc = this.newPeer();
    pc.ondatachannel = e => this.wire(e.channel, pc);
    await pc.setRemoteDescription(desc);
    await pc.setLocalDescription(await pc.createAnswer());
    await this.gathered(pc);
    return this.encode(pc.localDescription);
  },

  async accept(code) {
    const desc = await this.decode(code);
    if (desc.type !== 'answer') throw new Error('THAT IS A HOST CODE - YOU NEED YOUR FRIEND\'S REPLY CODE');
    if (!this.pc) throw new Error('PRESS HOST AGAIN');
    await this.pc.setRemoteDescription(desc);
  },

  // Wait until the game knows all the ways it can be reached (at most 4 seconds).
  gathered(pc) {
    return new Promise(done => {
      if (pc.iceGatheringState === 'complete') { done(); return; }
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
      setTimeout(done, 4000);
    });
  },

  // ---------- codes: the connection details, squeezed and turned into copyable text ----------
  async encode(desc) {
    const json = JSON.stringify({ t: desc.type, s: desc.sdp });
    const packed = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
    let bin = '';
    for (const b of new Uint8Array(packed)) bin += String.fromCharCode(b);
    return this.PREFIX + btoa(bin);
  },

  async decode(code) {
    const clean = String(code || '').replace(/\s+/g, '');
    if (!clean.startsWith(this.PREFIX)) throw new Error('THAT DOES NOT LOOK LIKE A DUEL CODE');
    let obj;
    try {
      const bin = atob(clean.slice(this.PREFIX.length));
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
      obj = JSON.parse(text);
    } catch (e) {
      throw new Error('THE CODE IS BROKEN - COPY ALL OF IT AGAIN');
    }
    if (!obj || (obj.t !== 'offer' && obj.t !== 'answer') || typeof obj.s !== 'string') throw new Error('THE CODE IS BROKEN - COPY ALL OF IT AGAIN');
    return { type: obj.t, sdp: obj.s };
  },
};

// Short 8-letter duel codes. The long connection details (the codes above) are passed through
// ntfy.sh, a free public message service: the host posts its details there, locked with the short
// code; the friend types the code, fetches and unlocks them, and posts its reply the same way.
// The service only ever sees locked data, under a name made from the code. If it can't be reached,
// the duel screen falls back to swapping the long codes by hand.
const Relay = {
  URL: 'https://ntfy.sh/',
  ALPHABET: '23456789ABCDEFGHJKMNPQRSTUVWXYZ', // no 0/O, 1/I/L: easy to read out loud
  LENGTH: 8,
  es: null,

  newCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(this.LENGTH));
    return Array.from(bytes, b => this.ALPHABET[b % this.ALPHABET.length]).join('');
  },

  clean(code) { return String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, ''); },

  // the code gives a hidden topic name on the service and the key that locks the data
  async keys(code) {
    const enc = new TextEncoder();
    const topicHash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('scrapmania-topic:' + code)));
    const topic = 'scrapmania_' + Array.from(topicHash.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    const raw = await crypto.subtle.digest('SHA-256', enc.encode('scrapmania-key:' + code));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { topic, key };
  },

  async seal(key, text) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
    const all = new Uint8Array(12 + ct.length);
    all.set(iv); all.set(ct, 12);
    let bin = '';
    for (const b of all) bin += String.fromCharCode(b);
    return btoa(bin);
  },

  async unseal(key, b64) {
    const all = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12));
    return new TextDecoder().decode(pt);
  },

  async post(topic, obj) {
    const r = await fetch(this.URL + topic, { method: 'POST', body: JSON.stringify(obj) });
    if (!r.ok) throw new Error('service ' + r.status);
    return r.json();
  },

  // messages already on the topic (the last 15 minutes)
  async recent(topic) {
    const r = await fetch(this.URL + topic + '/json?poll=1&since=15m');
    if (!r.ok) throw new Error('service ' + r.status);
    const out = [];
    for (const line of (await r.text()).split('\n')) {
      try { const ev = JSON.parse(line); if (ev.event === 'message') out.push(JSON.parse(ev.message)); } catch (e) { /* not ours */ }
    }
    return out;
  },

  listen(topic, sinceId, onMsg) {
    this.stop();
    const es = this.es = new EventSource(this.URL + topic + '/sse?since=' + encodeURIComponent(sinceId));
    es.onmessage = e => {
      let m;
      try { m = JSON.parse(JSON.parse(e.data).message); } catch (err) { return; }
      if (m && typeof m.k === 'string') onMsg(m);
    };
  },

  stop() { if (this.es) this.es.close(); this.es = null; },

  // Host: make a short code and wait for a friend to use it. Resolves with the code.
  async host() {
    const code = this.newCode();
    const { topic, key } = await this.keys(code);
    const offer = await Net.host();
    const posted = await this.post(topic, { k: 'o', d: await this.seal(key, offer) });
    this.listen(topic, posted.id, async m => {
      if (m.k !== 'a' || Net.open) return;
      try { await Net.accept(await this.unseal(key, m.d)); this.stop(); } catch (e) { /* someone else's junk */ }
    });
    return code;
  },

  // Guest: find the host's details with the code and send back the reply.
  async join(rawCode) {
    const code = this.clean(rawCode);
    if (code.length !== this.LENGTH) throw new Error('A DUEL CODE HAS ' + this.LENGTH + ' LETTERS AND NUMBERS');
    const { topic, key } = await this.keys(code);
    const offers = (await this.recent(topic)).filter(m => m.k === 'o');
    if (!offers.length) throw new Error('NO DUEL WITH THAT CODE - CHECK IT, OR ASK FOR A NEW ONE');
    const offer = await this.unseal(key, offers[offers.length - 1].d);
    const answer = await Net.join(offer);
    await this.post(topic, { k: 'a', d: await this.seal(key, answer) });
  },
};


// Public games: a host announces its game on one public topic of the same message service, and
// everyone on the PUBLIC GAMES screen sees it and joins with one click (the short code is in the
// announcement, so no typing). Announcements are public on purpose and hold only the callsign,
// mode, map and rules. Games are 2 players: the host says the game is gone once someone joins.
const Lobby = {
  TOPIC: 'scrapmania_public_games_v1',
  EVERY: 60,      // seconds between a host's announcements
  FORGET: 135,    // a game not announced for this long is gone (the host left)
  me: null,       // the game this player is announcing
  timer: null, refresh: null,
  es: null, sweep: null,
  rooms: new Map(),
  onChange: null, // (list of games) the list changed
  onCode: null,   // (code) the host got a fresh code

  clip(v, n) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9 _.!?-]/g, '').trim().slice(0, n); },

  // a game from the list, checked (anyone can post on the topic): only known values get through
  parse(m) {
    if (!m || m.k !== 'room' || typeof m.id !== 'string') return null;
    const code = Relay.clean(m.code);
    if (code.length !== Relay.LENGTH || !['duel', 'mission', 'endless'].includes(m.mode) || !LEVELS[m.map]) return null;
    const num = (v, lo, hi) => Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : null;
    return {
      id: m.id.slice(0, 16), code, mode: m.mode, map: m.map,
      name: this.clip(m.name, 12) || 'PILOT',
      win: DUEL_WINS.includes(m.win) ? m.win : 5,
      armor: DUEL_ARMOR.includes(m.armor) ? m.armor : 0,
      diff: num(m.diff, 1, 99), rating: num(m.r, 0, 9999),
    };
  },

  // ----- hosting -----
  async host(info) {
    this.stopHosting();
    const code = await Relay.host();
    this.me = Object.assign({ k: 'room', id: Relay.newCode(), code }, info);
    await this.announce();
    this.timer = setInterval(() => { this.announce().catch(() => { /* try again next time */ }); }, this.EVERY * 1000);
    // the connection details on the service only last 15 minutes: fresh ones every 12
    this.refresh = setInterval(async () => {
      if (!this.me || Net.open) return;
      try { this.me.code = await Relay.host(); await this.announce(); if (this.onCode) this.onCode(this.me.code); } catch (e) { /* keep the old one */ }
    }, 12 * 60 * 1000);
    return code;
  },
  announce() { return this.me ? Relay.post(this.TOPIC, this.me) : Promise.resolve(); },
  // someone joined, or the host left: take the game off the list
  stopHosting(beacon = false) {
    clearInterval(this.timer); clearInterval(this.refresh);
    this.timer = this.refresh = null;
    if (!this.me) return;
    const gone = JSON.stringify({ k: 'gone', id: this.me.id });
    this.me = null;
    if (beacon && navigator.sendBeacon) navigator.sendBeacon(Relay.URL + this.TOPIC, gone);
    else fetch(Relay.URL + this.TOPIC, { method: 'POST', body: gone }).catch(() => { /* it drops off the list by itself */ });
  },

  // ----- the list -----
  async browse(onChange) {
    this.stopBrowsing();
    this.onChange = onChange;
    this.rooms.clear();
    const r = await fetch(Relay.URL + this.TOPIC + '/json?poll=1&since=' + this.FORGET + 's');
    if (!r.ok) throw new Error('service ' + r.status);
    let last = null;
    for (const line of (await r.text()).split('\n')) {
      try { const ev = JSON.parse(line); if (ev.event === 'message') { this.take(JSON.parse(ev.message), ev.time * 1000); last = ev.id; } } catch (e) { /* not ours */ }
    }
    if (this.onChange !== onChange) return; // left the screen meanwhile
    const es = this.es = new EventSource(Relay.URL + this.TOPIC + '/sse' + (last ? '?since=' + encodeURIComponent(last) : ''));
    es.onmessage = e => {
      try { this.take(JSON.parse(JSON.parse(e.data).message), Date.now()); this.changed(); } catch (err) { /* not ours */ }
    };
    this.sweep = setInterval(() => this.changed(), 5000);
    this.changed();
  },
  take(m, time) {
    if (!m) return;
    if (m.k === 'gone' && typeof m.id === 'string') { this.rooms.delete(m.id); return; }
    const g = this.parse(m);
    if (!g || (this.me && g.id === this.me.id)) return;
    g.seen = Math.min(Date.now(), time || Date.now());
    this.rooms.set(g.id, g);
  },
  list() {
    const old = Date.now() - this.FORGET * 1000;
    for (const [id, g] of this.rooms) if (g.seen < old) this.rooms.delete(id);
    return [...this.rooms.values()].sort((a, b) => b.seen - a.seen);
  },
  changed() { if (this.onChange) this.onChange(this.list()); },
  stopBrowsing() {
    if (this.es) this.es.close();
    clearInterval(this.sweep);
    this.es = null; this.sweep = null; this.onChange = null;
  },
};
// closing the game while hosting: take it off the list right away
addEventListener('pagehide', () => Lobby.stopHosting(true));
