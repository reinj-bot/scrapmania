'use strict';
// Background music, played live from note patterns (no music files), like the sound effects.
// High-energy electronic: four-on-the-floor drums, octave and wobble bass, robotic arps and a
// "robot choir", and big supersaw drops with a heroic lead (the "you are saving the world" part).
// All melodies are original. Three tracks:
//   menu  - a slow anthem that builds up
//   fight - a verse (robotic arp, octave bass) then a drop (wobble bass, supersaw chords, lead);
//           when many robots are around it stays in drop mode
//   boss  - a heavy intro, a half-time wobble drop, then a heroic climax, round and round
// A step sequencer plays 16 steps per bar.

const Music = {
  gain: null,
  volume: 0.6,
  duck: 1,          // turned down while paused
  track: null,      // what is playing now
  want: null,       // what should play (switches at the next bar)
  step: 0,
  nextTime: 0,
  intensity: 0,     // 0 calm, 1 busy fight (set by the game)
  busy: false,      // intensity, read once per bar so a section never changes mid-bar

  // chords: [root note (MIDI number), minor? 1/0], one per bar, looping.
  // lead: one list per bar of [step, note, length in steps].
  TRACKS: {
    menu: {
      bpm: 100,
      chords: [[45, 1], [41, 0], [48, 0], [43, 0]],          // Am F C G
      lead: [
        [[0, 72, 6], [6, 71, 2], [8, 69, 8]],
        [[0, 72, 4], [4, 74, 4], [8, 76, 8]],
        [[0, 79, 6], [6, 77, 2], [8, 76, 4], [12, 74, 4]],
        [[0, 74, 8], [8, 71, 8]],
        [[0, 76, 6], [6, 74, 2], [8, 72, 8]],
        [[0, 77, 4], [4, 76, 4], [8, 72, 8]],
        [[0, 76, 4], [4, 79, 4], [8, 84, 8]],
        [[0, 83, 12], [12, 79, 4]],
      ],
    },
    fight: {
      bpm: 150,
      chords: [[45, 1], [41, 0], [48, 0], [43, 0], [45, 1], [41, 0], [43, 0], [40, 0]], // Am F C G Am F G E
      lead: [
        [[0, 76, 3], [3, 74, 1], [4, 72, 2], [6, 71, 2], [8, 72, 3], [11, 74, 1], [12, 76, 4]],
        [[0, 77, 3], [3, 76, 1], [4, 74, 2], [6, 72, 2], [8, 69, 4], [12, 72, 4]],
        [[0, 79, 3], [3, 77, 1], [4, 76, 2], [6, 74, 2], [8, 76, 3], [11, 79, 1], [12, 84, 4]],
        [[0, 83, 4], [4, 79, 2], [6, 81, 2], [8, 79, 2], [10, 77, 2], [12, 74, 4]],
        [[0, 76, 2], [2, 76, 1], [3, 77, 1], [4, 79, 4], [8, 81, 2], [10, 79, 2], [12, 76, 4]],
        [[0, 77, 2], [2, 77, 1], [3, 79, 1], [4, 81, 4], [8, 84, 2], [10, 81, 2], [12, 77, 4]],
        [[0, 79, 3], [3, 81, 1], [4, 83, 4], [8, 86, 4], [12, 83, 4]],
        [[0, 80, 6], [6, 83, 2], [8, 88, 8]],
      ],
    },
    boss: {
      bpm: 160,
      chords: [[38, 1], [34, 0], [43, 1], [45, 0]],          // Dm Bb Gm A
      lead: [
        [[0, 74, 2], [2, 77, 2], [4, 81, 4], [8, 79, 2], [10, 77, 2], [12, 76, 4]],
        [[0, 77, 4], [4, 74, 2], [6, 77, 2], [8, 82, 6], [14, 81, 2]],
        [[0, 79, 2], [2, 77, 2], [4, 74, 2], [6, 70, 2], [8, 74, 4], [12, 79, 4]],
        [[0, 81, 4], [4, 85, 4], [8, 88, 8]],
      ],
    },
  },

  init() {
    if (this.gain || !Sound.ctx) return;
    const ctx = Sound.ctx;
    this.gain = ctx.createGain();
    this.gain.gain.value = this.level();
    // a compressor glues the layers together and keeps the drops from clipping
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
    this.gain.connect(comp);
    comp.connect(ctx.destination);
    setInterval(() => this.schedule(), 50);
  },

  level() { return this.volume * this.duck * 0.55; },

  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.setTargetAtTime(this.level(), Sound.ctx.currentTime, 0.05);
  },

  setDuck(d) {
    this.duck = d;
    if (this.gain) this.gain.gain.setTargetAtTime(this.level(), Sound.ctx.currentTime, 0.2);
  },

  // name: 'menu' | 'fight' | 'boss' | null (silence). Takes effect at the start of the next bar.
  play(name) {
    this.want = name;
    if (!this.track && Sound.ctx) { this.track = name; this.step = 0; this.nextTime = Sound.ctx.currentTime + 0.1; }
  },

  schedule() {
    const ctx = Sound.ctx;
    if (!ctx || !this.gain) return;
    if (!this.track) {
      if (this.want) { this.track = this.want; this.step = 0; this.nextTime = ctx.currentTime + 0.1; }
      return;
    }
    if (this.nextTime < ctx.currentTime - 0.5) this.nextTime = ctx.currentTime + 0.05; // tab was asleep
    while (this.nextTime < ctx.currentTime + 0.15) {
      if (this.step % 16 === 0 && this.want !== this.track) {
        this.track = this.want;
        this.step = 0;
        if (!this.track) return;
      }
      const T = this.TRACKS[this.track];
      this.playStep(this.track, T, this.step, this.nextTime);
      this.nextTime += 60 / T.bpm / 4;
      this.step++;
    }
  },

  freq(m) { return 440 * Math.pow(2, (m - 69) / 12); },

  // ---------- instruments ----------
  // One synth voice: oscillators (detuned for a fat "supersaw") -> filter -> volume envelope.
  // o: wave, voices, detune (cents between voices), cut, cutEnd, q, ft (filter type), gain,
  //    attack, release (seconds of fade at the end), wob { rate (Hz), depth (Hz) }
  synth(t, m, dur, o) {
    const ctx = Sound.ctx;
    const f = ctx.createBiquadFilter();
    f.type = o.ft || 'lowpass';
    f.frequency.setValueAtTime(o.cut || 2000, t);
    if (o.cutEnd) f.frequency.exponentialRampToValueAtTime(o.cutEnd, t + dur);
    f.Q.value = o.q || 0.7;
    const g = ctx.createGain();
    const a = o.attack || 0.005, rel = Math.min(dur - a, o.release === undefined ? dur * 0.85 : o.release);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain, t + a);
    g.gain.setValueAtTime(o.gain, t + dur - rel);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const n = o.voices || 1, hz = this.freq(m);
    for (let i = 0; i < n; i++) {
      const osc = ctx.createOscillator();
      osc.type = o.wave || 'sawtooth';
      osc.frequency.setValueAtTime(hz, t);
      if (o.slide) osc.frequency.exponentialRampToValueAtTime(hz * o.slide, t + dur);
      osc.detune.value = n > 1 ? (i - (n - 1) / 2) * (o.detune || 10) : 0;
      osc.connect(f);
      osc.start(t); osc.stop(t + dur + 0.05);
    }
    if (o.wob) { // the "wobble": the filter opens and closes over and over
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.type = 'sine'; lfo.frequency.value = o.wob.rate; lg.gain.value = o.wob.depth;
      lfo.connect(lg); lg.connect(f.frequency);
      lfo.start(t); lfo.stop(t + dur + 0.05);
    }
    f.connect(g); g.connect(this.gain);
  },

  // a noise sweep that rises into a drop
  riser(t, dur, g = 0.07) {
    const ctx = Sound.ctx, src = ctx.createBufferSource();
    src.buffer = Sound.noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(7000, t + dur);
    const v = ctx.createGain();
    v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(g, t + dur * 0.95);
    v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(v); v.connect(this.gain);
    src.start(t); src.stop(t + dur + 0.05);
  },

  kick(t, g = 0.75) {
    Sound.tone(t, 0.22, { type: 'sine', freq: 160, freqEnd: 42, gain: g }, this.gain);
    Sound.noise(t, 0.015, { type: 'lowpass', freq: 3000, gain: g * 0.3 }, this.gain); // the click
  },
  clap(t, g = 0.3) {
    for (let i = 0; i < 3; i++) Sound.noise(t + i * 0.012, 0.03, { type: 'bandpass', freq: 1300, q: 1.2, gain: g * 0.6 }, this.gain);
    Sound.noise(t + 0.036, 0.16, { type: 'bandpass', freq: 1500, q: 0.9, gain: g }, this.gain);
  },
  snare(t, g = 0.3) {
    Sound.noise(t, 0.14, { type: 'bandpass', freq: 2000, q: 0.8, gain: g }, this.gain);
    Sound.tone(t, 0.08, { type: 'triangle', freq: 220, freqEnd: 150, gain: g * 0.6 }, this.gain);
  },
  hat(t, g = 0.05, open = false) {
    Sound.noise(t, open ? 0.13 : 0.03, { type: 'highpass', freq: 8000, gain: g }, this.gain);
  },
  crash(t, g = 0.09) { Sound.noise(t, 1.4, { type: 'highpass', freq: 4500, gain: g }, this.gain); },
  tom(t, m, g = 0.35) { Sound.tone(t, 0.25, { type: 'sine', freq: this.freq(m), freqEnd: this.freq(m) * 0.6, gain: g }, this.gain); },
  sub(t, m, dur, g = 0.2) { this.synth(t, m, dur, { wave: 'sine', gain: g, attack: 0.01, release: dur * 0.4 }); },

  // short plucked note (octave bass and arps)
  pluck(t, m, dur, g, wave = 'sawtooth', cut = 2600) {
    this.synth(t, m, dur, { wave, voices: 2, detune: 9, cut, cutEnd: 250, q: 2, gain: g, release: dur * 0.9 });
  },
  // the "robot choir": a buzzy saw through a narrow vowel filter
  choir(t, notes, dur, g, vowel = 900) {
    for (const m of notes) this.synth(t, m, dur, { wave: 'sawtooth', voices: 2, detune: 14, ft: 'bandpass', cut: vowel, cutEnd: vowel * 1.4, q: 5, gain: g, attack: Math.min(0.3, dur * 0.3), release: dur * 0.4 });
  },
  // big detuned supersaw chord, with a slow attack so it "pumps" after every kick
  stab(t, notes, dur, g, attack = 0.08) {
    for (const m of notes) this.synth(t, m, dur, { wave: 'sawtooth', voices: 3, detune: 20, cut: 3600, q: 0.8, gain: g, attack, release: dur * 0.35 });
  },
  // the heroic lead
  lead(t, m, dur, g = 0.045) {
    this.synth(t, m, dur, { wave: 'sawtooth', voices: 3, detune: 14, cut: 4500, q: 1, gain: g, attack: 0.012, release: Math.min(dur * 0.4, 0.25) });
    this.synth(t, m - 12, dur, { wave: 'square', cut: 1800, gain: g * 0.4, attack: 0.012, release: Math.min(dur * 0.4, 0.25) });
  },
  // play the lead notes that start on this step
  melody(T, barN, s, t, st, g) {
    for (const [at, m, len] of T.lead[barN % T.lead.length]) if (at === s) this.lead(t, m, len * st * 0.95, g);
  },

  playStep(name, T, step, t) {
    const s = step % 16, barN = Math.floor(step / 16);
    if (s === 0) this.busy = this.intensity > 0;
    const [root, minor] = T.chords[barN % T.chords.length];
    const chord = [0, minor ? 3 : 4, 7];
    const beat = 60 / T.bpm, st = beat / 4;
    const up = (o) => chord.map(c => root + o + c);

    if (name === 'menu') {
      // an anthem: pads and a plucked arp, then drums and the melody join in for the second half
      const full = barN % 16 >= 8;
      if (s === 0) {
        this.stab(t, up(24), beat * 4, 0.012, 0.6);
        this.choir(t, up(12), beat * 4, 0.03);
        if (full && barN % 8 === 0) this.crash(t, 0.06);
      }
      if (s % 2 === 0) {
        const order = [0, 1, 2, 1, 2, 1, 0, 1];
        this.pluck(t, root + 24 + chord[order[(s / 2) % 8]] + (s >= 8 ? 12 : 0), st * 2.5, 0.022);
      }
      if (s === 0 || s === 8) this.sub(t, root, beat * 1.8, 0.16);
      if (full) {
        if (s === 0 || s === 10) this.kick(t, 0.6);
        if (s === 8) { this.snare(t, 0.22); this.clap(t, 0.2); }
        if (s % 4 === 2) this.hat(t, 0.035, true);
        this.melody(T, barN, s, t, st, 0.035);
        if (barN % 8 === 7 && s >= 12) this.tom(t, 50 - (s - 12) * 3, 0.3);
      }
      return;
    }

    if (name === 'fight') {
      const sec = barN % 16;
      const drop = sec >= 8 || this.busy;
      const build = !drop && sec === 7;
      // drums: four on the floor, claps on 2 and 4, offbeat open hats
      if (s % 4 === 0 && !(build && s >= 8)) this.kick(t);
      if (s === 4 || s === 12) this.clap(t, drop ? 0.3 : 0.24);
      if (s % 4 === 2) this.hat(t, 0.06, true);
      else if (s % 2 === 1) this.hat(t, 0.03);
      if (build) {
        // snare roll and a riser into the drop
        if (s === 0) this.riser(t, beat * 4);
        if (s >= 8 || s % 2 === 0) this.snare(t, 0.08 + s * 0.012);
      }
      if ((sec === 0 || sec === 8) && s === 0) this.crash(t);
      if (!drop) {
        // verse: bouncing octave bass, a robotic arp and robot-choir stabs
        if (s % 2 === 0) this.pluck(t, root + (s % 4 === 2 ? 12 : 0), st * 1.8, 0.13, 'sawtooth', 1500);
        if (s % 4 === 0) this.sub(t, root - 12, st * 3, 0.14);
        const arp = [0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 1, 2, 1, 0, 2];
        this.pluck(t, root + 24 + chord[arp[s]], st * 1.2, 0.018, 'square', 2200);
        if (s === 0 || s === 10) this.choir(t, up(12), beat * 1.3, 0.035, s ? 1200 : 800);
        return;
      }
      // drop: wobble bass, pumping supersaw chords and the heroic lead
      if (s % 4 === 0) {
        const rate = T.bpm / 60 * (barN % 2 ? 4 : 2); // 8th or 16th note wobbles
        this.synth(t, root, beat * 0.98, { wave: 'sawtooth', voices: 2, detune: 8, cut: 500, q: 6, gain: 0.12, release: beat * 0.2, wob: { rate, depth: 700 } });
        this.sub(t, root - 12, beat * 0.9, 0.17);
        this.stab(t, up(24), beat * 0.95, 0.014);
      }
      this.melody(T, barN, s, t, st, 0.045);
      return;
    }

    // boss
    const sec = barN % 16;
    if (sec < 4) {
      // intro: huge half-time drums, the robot choir and a siren
      if (s === 0 || s === 10) this.kick(t, 0.85);
      if (s === 8) { this.snare(t, 0.32); this.clap(t, 0.28); }
      if (s % 2 === 0) this.hat(t, 0.035);
      if (s === 0) {
        this.choir(t, up(12), beat * 4, 0.04, 700);
        this.sub(t, root, beat * 4, 0.16);
        Sound.tone(t, beat * 1.8, { type: 'square', freq: this.freq(root + 36), freqEnd: this.freq(root + 37), gain: 0.022, attack: 0.08 }, this.gain);
        if (sec === 0) this.crash(t);
      }
      if (sec === 3) {
        if (s === 0) this.riser(t, beat * 4);
        if (s >= 12) this.tom(t, 52 - (s - 12) * 3);
      }
      return;
    }
    if (sec < 12) {
      // the drop: half-time beat and a growling wobble bass that speeds up and slows down
      if (s === 0 || s === 6 || s === 10) this.kick(t, 0.9);
      if (s === 8) { this.snare(t, 0.35); this.clap(t, 0.3); }
      this.hat(t, s % 2 ? 0.025 : 0.045);
      if (sec === 4 && s === 0) this.crash(t);
      if (s % 4 === 0) {
        const div = [1, 2, 4, 3][s / 4] * (sec % 2 ? 2 : 1);
        this.synth(t, root, beat * 0.98, { wave: 'sawtooth', voices: 3, detune: 12, cut: 380, q: 8, gain: 0.13, release: beat * 0.15, wob: { rate: T.bpm / 60 * div, depth: 900 } });
        this.synth(t, root + 12, beat * 0.98, { wave: 'square', cut: 600, q: 4, gain: 0.04, release: beat * 0.15, wob: { rate: T.bpm / 60 * div, depth: 500 } });
        this.sub(t, root - 12, beat * 0.95, 0.18);
      }
      if (s === 14 || s === 15) this.pluck(t, root + 24, st * 0.9, 0.03, 'square', 3000); // robotic glitch stabs
      return;
    }
    // the climax: four on the floor, pumping chords, eurobeat octave bass and the heroic lead
    if (s % 4 === 0) this.kick(t, 0.85);
    if (s === 4 || s === 12) this.clap(t, 0.3);
    if (s % 4 === 2) this.hat(t, 0.06, true); else this.hat(t, 0.03);
    if (sec === 12 && s === 0) this.crash(t, 0.1);
    if (s % 2 === 0) this.pluck(t, root + (s % 4 === 2 ? 12 : 0), st * 1.8, 0.13, 'sawtooth', 1600);
    if (s % 4 === 0) { this.sub(t, root - 12, st * 3, 0.14); this.stab(t, up(24), beat * 0.95, 0.014); }
    this.melody(T, sec - 12, s, t, st, 0.045);
  },
};
