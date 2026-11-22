'use strict';
// DRAW PILOT: a small paint program for your pilot (24 x 32 pixels). The drawing is saved in the
// settings as settings.avatar.art (768 pixels, each "rrggbb" or "......" for see-through), and when
// "use my drawing" is on, Art.drawAvatar draws it instead of the pilot built from the menu options.

const Designer = {
  W: 24, H: 32, SCALE: 10,
  PALETTE: [
    '#000000', '#16181c', '#4a4f58', '#8a9098', '#c4cad2', '#ffffff',
    '#f0c8a0', '#d8a07a', '#b07850', '#8a5a3a', '#5a3a24', '#3a2a1c',
    '#e8c048', '#c86020', '#8a1a1a', '#e02828', '#ff80b0', '#8040c0',
    '#2848c0', '#40a0ff', '#40e0ff', '#40c080', '#3a8a3a', '#1e4a2a',
  ],
  px: [], undoStack: [], tool: 'pencil', color: '#d8a07a', drawing: false, inited: false,

  // ---------- turning a drawing into text and back ----------
  encode(px) { return px.map(c => c ? c.slice(1) : '......').join(''); },
  decode(s) {
    const out = [];
    for (let i = 0; i < this.W * this.H; i++) {
      const c = s.slice(i * 6, i * 6 + 6);
      out.push(c === '......' || c.length < 6 ? '' : '#' + c);
    }
    return out;
  },
  valid(s) { return typeof s === 'string' && s.length === 24 * 32 * 6 && /^([0-9a-f]{6}|\.{6})+$/.test(s); },

  // The pilot built from the menu options, as pixels (the starting point for a drawing).
  fromAvatar(av) {
    const c = Art.avatarCanvas(Object.assign({}, av, { useArt: false }));
    const d = c.getContext('2d').getImageData(0, 0, this.W, this.H).data, out = [];
    for (let i = 0; i < this.W * this.H; i++) {
      out.push(d[i * 4 + 3] < 128 ? '' : '#' + [0, 1, 2].map(k => d[i * 4 + k].toString(16).padStart(2, '0')).join(''));
    }
    return out;
  },

  // Draws a saved drawing (used by Art.drawAvatar).
  draw(ctx, art, ox = 0, oy = 0) {
    const px = this.decode(art);
    px.forEach((c, i) => { if (c) { ctx.fillStyle = c; ctx.fillRect(ox + i % this.W, oy + Math.floor(i / this.W), 1, 1); } });
  },

  // ---------- the screen ----------
  open(game) {
    const av = game.settings.avatar, $ = id => document.getElementById(id);
    this.game = game;
    this.px = av.art ? this.decode(av.art) : this.fromAvatar(av);
    this.undoStack = [];
    $('designer-use').checked = av.art ? !!av.useArt : true;
    if (!this.inited) this.init();
    this.setTool('pencil');
    this.setColor(this.color);
    this.render();
  },

  init() {
    this.inited = true;
    const $ = id => document.getElementById(id);
    $('designer-title').appendChild(Font.toCanvas('DRAW YOUR PILOT', '#e0a030', '#5a2a08'));
    const pal = $('designer-palette');
    for (const c of this.PALETTE) {
      const b = document.createElement('button');
      b.className = 'swatch'; b.style.background = c; b.title = c;
      b.addEventListener('click', () => { this.setColor(c); if (this.tool === 'eraser' || this.tool === 'pick') this.setTool('pencil'); });
      pal.appendChild(b);
    }
    $('designer-color').addEventListener('input', e => { this.setColor(e.target.value); if (this.tool !== 'fill') this.setTool('pencil'); });
    document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => { Sound.play('click'); this.setTool(b.dataset.tool); }));
    $('designer-undo').addEventListener('click', () => { Sound.play('click'); this.undo(); });
    $('designer-from').addEventListener('click', () => { Sound.play('click'); this.remember(); this.px = this.fromAvatar(this.game.settings.avatar); this.render(); });
    $('designer-clear').addEventListener('click', () => { Sound.play('click'); this.remember(); this.px = this.px.map(() => ''); this.render(); });
    $('designer-save').addEventListener('click', () => { Sound.play('click'); this.save(); });
    $('designer-back').addEventListener('click', () => { Sound.play('click'); Menu.show('main'); });
    window.addEventListener('keydown', e => {
      if (Menu.current === 'designer' && (e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); this.undo(); }
    });

    const cv = $('designer-canvas');
    const cell = e => {
      const r = cv.getBoundingClientRect();
      const x = Math.floor((e.clientX - r.left) / r.width * this.W), y = Math.floor((e.clientY - r.top) / r.height * this.H);
      return x >= 0 && y >= 0 && x < this.W && y < this.H ? y * this.W + x : -1;
    };
    cv.addEventListener('pointerdown', e => {
      const i = cell(e);
      if (i < 0) return;
      e.preventDefault();
      cv.setPointerCapture(e.pointerId);
      if (this.tool === 'pick') { if (this.px[i]) { this.setColor(this.px[i]); this.setTool('pencil'); } return; }
      this.remember();
      if (this.tool === 'fill') { this.fill(i); this.render(); return; }
      this.drawing = true;
      this.last = i;
      this.paint(i);
    });
    cv.addEventListener('pointermove', e => {
      if (!this.drawing) return;
      const i = cell(e);
      if (i < 0 || i === this.last) return;
      this.line(this.last, i); // fast mouse moves skip cells: join them up
      this.last = i;
    });
    const stop = () => { this.drawing = false; };
    cv.addEventListener('pointerup', stop);
    cv.addEventListener('pointercancel', stop);
  },

  setTool(t) {
    this.tool = t;
    document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  },
  setColor(c) {
    this.color = c;
    document.getElementById('designer-color').value = c;
    document.querySelectorAll('#designer-palette .swatch').forEach(b => b.classList.toggle('active', b.title === c));
  },

  remember() {
    this.undoStack.push(this.px.slice());
    if (this.undoStack.length > 60) this.undoStack.shift();
  },
  undo() {
    if (!this.undoStack.length) return;
    this.px = this.undoStack.pop();
    this.render();
  },

  paint(i) {
    const c = this.tool === 'eraser' ? '' : this.color;
    if (this.px[i] === c) return;
    this.px[i] = c;
    this.render();
  },

  line(a, b) {
    let x0 = a % this.W, y0 = Math.floor(a / this.W);
    const x1 = b % this.W, y1 = Math.floor(b / this.W), dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.paint(y0 * this.W + x0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  },

  // Paint bucket: fills the touching area of the same color.
  fill(start) {
    const from = this.px[start], to = this.color;
    if (from === to) return;
    const stack = [start];
    while (stack.length) {
      const i = stack.pop();
      if (this.px[i] !== from) continue;
      this.px[i] = to;
      const x = i % this.W, y = Math.floor(i / this.W);
      if (x > 0) stack.push(i - 1);
      if (x < this.W - 1) stack.push(i + 1);
      if (y > 0) stack.push(i - this.W);
      if (y < this.H - 1) stack.push(i + this.W);
    }
  },

  render() {
    const cv = document.getElementById('designer-canvas'), ctx = cv.getContext('2d'), S = this.SCALE;
    for (let y = 0; y < this.H; y++) {
      for (let x = 0; x < this.W; x++) {
        const c = this.px[y * this.W + x];
        // see-through pixels show a dark checkerboard
        ctx.fillStyle = c || ((x + y) % 2 ? '#20262e' : '#181c22');
        ctx.fillRect(x * S, y * S, S, S);
      }
    }
    ctx.fillStyle = 'rgba(255,255,255,0.06)'; // grid lines
    for (let x = 0; x <= this.W; x++) ctx.fillRect(x * S, 0, 1, this.H * S);
    for (let y = 0; y <= this.H; y++) ctx.fillRect(0, y * S, this.W * S, 1);
    const pv = document.getElementById('designer-preview').getContext('2d');
    pv.clearRect(0, 0, this.W, this.H);
    this.draw(pv, this.encode(this.px));
  },

  save() {
    const s = this.game.settings;
    s.avatar.art = this.encode(this.px);
    s.avatar.useArt = document.getElementById('designer-use').checked;
    this.game.saveSettings();
    HUD.setAvatar(s.avatar);
    Menu.show('main');
    Menu.drawAvatar();
  },
};
