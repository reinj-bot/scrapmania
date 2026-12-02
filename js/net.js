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
