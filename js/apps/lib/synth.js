// Music engine for the Music app: a made-up catalog of generative "songs" synthesized live
// with the Web Audio API (no audio files), a lookahead step scheduler, and one global player.
//
// Every song is a parametric description (tempo, key, scale, chord progression, layers).
// renderStep() turns (song, 16th-note step) into notes deterministically — the same step always
// sounds the same — so seeking just restarts the scheduler at another step.
//
// Signal chain:  session gain(s) ─┬─────────────── dry ─┐
//                                  └→ convolver → wet ───┴→ bass → mid → treble → compressor → volume → analyser → out
import { load, save } from '../../core/storage.js';

// ---------------------------------------------------------------------------- catalog
// The catalog (artists, albums, songs, playlists, artwork) lives in music-catalog.js; songs are
// parametric descriptions this engine renders.
import { SCALES, ALBUMS, trackById, collection } from './music-catalog.js';

// ---------------------------------------------------------------------------- note rendering
const mtof = m => 440 * 2 ** ((m - 69) / 12);
function hash(seed, a, b = 0) {
  let x = (seed ^ Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x27d4eb2f, 0xc2b2ae35)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d); x ^= x >>> 15; x = Math.imul(x, 0x846ca68b); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
function degreeToMidi(tr, deg, octave = 0) {
  const sc = SCALES[tr.scale];
  const o = Math.floor(deg / 7);
  return tr.root + sc[((deg % 7) + 7) % 7] + 12 * (o + octave);
}
function chordNotes(tr, deg, size = 4) {
  const out = [];
  for (let i = 0; i < size; i++) out.push(degreeToMidi(tr, deg + i * 2));
  return out;
}

class Voices {
  constructor(ac, noise) { this.ac = ac; this.noise = noise; }
  env(t, a, peak, hold, rel) {
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    if (hold > 0) g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.setTargetAtTime(0, t + a + Math.max(0, hold), rel / 4);
    return g;
  }
  osc(type, freq, t, end, detune = 0) {
    const o = this.ac.createOscillator();
    o.type = type; o.frequency.value = freq; o.detune.value = detune;
    o.start(t); o.stop(end);
    return o;
  }
  pan(out, p) { if (!p || !this.ac.createStereoPanner) return out; const s = this.ac.createStereoPanner(); s.pan.value = p; s.connect(out); return s; }
  lp(freq, q = 0.5) { const f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq; f.Q.value = q; return f; }

  pad(out, t, notes, dur, vel) {
    const end = t + dur + 3;
    const f = this.lp(1100, 0.3); f.connect(out);
    const g = this.env(t, Math.min(1.4, dur * 0.4), vel * 0.028, dur - 0.6, 2.2); g.connect(f);
    notes.forEach((m, i) => {
      const p = this.pan(g, (i % 2 ? 0.35 : -0.35));
      this.osc('sawtooth', mtof(m), t, end, -7).connect(p);
      this.osc('triangle', mtof(m), t, end, 6).connect(p);
    });
  }
  keys(out, t, notes, vel, short = false) {
    const decay = short ? 0.35 : 1.9;
    notes.forEach((m, i) => {
      const tt = t + i * (short ? 0.004 : 0.018); // a little strum
      const f = this.lp(short ? 1800 : 2400, 0.4); f.connect(this.pan(out, (i - 1.5) * 0.12));
      const g = this.ac.createGain();
      g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(vel * 0.06, tt + 0.008);
      g.gain.setTargetAtTime(0, tt + 0.02, decay / 3.5);
      g.connect(f);
      const end = tt + decay * 1.8;
      this.osc('sine', mtof(m), tt, end).connect(g);
      const g2 = this.ac.createGain(); g2.gain.value = 0.22; g2.connect(g);
      this.osc('sine', mtof(m) * 2, tt, end, 3).connect(g2);
      const g3 = this.ac.createGain(); g3.gain.value = 0.25; g3.connect(g);
      this.osc('triangle', mtof(m), tt, end, -4).connect(g3);
    });
  }
  pluck(out, t, m, vel, wave = 'triangle', pan = 0, len = 0.35) {
    const f = this.ac.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = wave === 'sine' ? 0.1 : 2;
    const top = wave === 'sawtooth' ? 2600 : wave === 'square' ? 2000 : 3800;
    f.frequency.setValueAtTime(top, t); f.frequency.exponentialRampToValueAtTime(480, t + len);
    f.connect(this.pan(out, pan));
    const lvl = { sawtooth: 0.022, square: 0.018, triangle: 0.05, sine: 0.06 }[wave] * vel;
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + 0.006); g.gain.setTargetAtTime(0, t + 0.01, len / 3);
    g.connect(f);
    this.osc(wave, mtof(m), t, t + len * 2.2 + 0.1).connect(g);
  }
  bass(out, t, m, dur, vel) {
    const f = this.lp(420, 0.7); f.connect(out);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * 0.16, t + 0.012);
    g.gain.setTargetAtTime(vel * 0.09, t + 0.03, 0.12);
    g.gain.setTargetAtTime(0, t + dur, 0.06);
    g.connect(f);
    const end = t + dur + 0.5;
    this.osc('sine', mtof(m), t, end).connect(g);
    const g2 = this.ac.createGain(); g2.gain.value = 0.35; g2.connect(g);
    this.osc('triangle', mtof(m), t, end).connect(g2);
  }
  bell(out, t, m, vel) {
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * 0.03, t + 0.005); g.gain.setTargetAtTime(0, t + 0.01, 0.7);
    g.connect(this.pan(out, (hash(m, t * 10 | 0) - 0.5) * 0.8));
    this.osc('sine', mtof(m), t, t + 4).connect(g);
    const g2 = this.ac.createGain(); g2.gain.setValueAtTime(0.3, t); g2.gain.setTargetAtTime(0, t, 0.25); g2.connect(g);
    this.osc('sine', mtof(m) * 2.76, t, t + 2).connect(g2);
  }
  noiseHit(out, t, { type = 'highpass', freq = 7000, q = 0.7, decay = 0.05, level = 0.05, pan = 0 }) {
    const s = this.ac.createBufferSource(); s.buffer = this.noise;
    const f = this.ac.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(level, t + 0.002); g.gain.setTargetAtTime(0, t + 0.004, decay / 3);
    s.connect(f); f.connect(g); g.connect(this.pan(out, pan));
    s.start(t, Math.random() * 0.5); s.stop(t + decay * 2.5 + 0.05);
  }
  kick(out, t, vel) {
    const o = this.ac.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(115, t); o.frequency.exponentialRampToValueAtTime(44, t + 0.13);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * 0.42, t + 0.004); g.gain.setTargetAtTime(0, t + 0.02, 0.09);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.6);
  }
  snare(out, t, vel, clap = false) {
    if (clap) {
      [0, 0.011, 0.023].forEach(d => this.noiseHit(out, t + d, { type: 'bandpass', freq: 1500, q: 0.9, decay: d === 0.023 ? 0.14 : 0.02, level: vel * 0.12 }));
      return;
    }
    this.noiseHit(out, t, { type: 'bandpass', freq: 1900, q: 0.6, decay: 0.16, level: vel * 0.1 });
    const o = this.ac.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    const g = this.ac.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * 0.07, t + 0.003); g.gain.setTargetAtTime(0, t + 0.01, 0.03);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.3);
  }
}

const DRUMS = {
  //          kick steps (prob)                      snare steps              hats: every n steps
  lofi:     { kick: { 0: 1, 7: 0.35, 10: 0.9 }, snare: { 4: 1, 12: 1 }, hat: 2, hatLvl: 0.03 },
  electro:  { kick: { 0: 1, 4: 1, 8: 1, 12: 1 }, snare: { 4: 0.9, 12: 1 }, hat: 1, hatLvl: 0.02, offbeat: true },
  funk:     { kick: { 0: 1, 3: 0.5, 8: 0.8, 10: 1 }, snare: { 4: 1, 12: 1 }, ghost: { 7: 0.4, 15: 0.35, 9: 0.2 }, hat: 1, hatLvl: 0.026 },
  light:    { kick: { 0: 1, 8: 0.7 }, snare: { 12: 0.8 }, hat: 2, hatLvl: 0.022 },
  halftime: { kick: { 0: 1, 3: 0.3, 10: 0.7 }, snare: { 8: 1 }, ghost: { 14: 0.3 }, hat: 2, hatLvl: 0.024 },
};

/** Schedule everything that sounds at `step` of `tr`, at audio time `t`, into `out`. */
function renderStep(V, tr, step, t, out, first = false) {
  const bar = Math.floor(step / 16), s = step % 16, B = tr.bars, sd = tr.stepDur;
  const mid = Math.floor(B / 2);
  const phase = bar < 4 ? 'intro' : bar >= B - 4 ? 'outro' : (bar >= mid - 2 && bar < mid + 2 && B >= 32) ? 'break' : 'main';
  const pos = step * sd;
  const fade = Math.min(1, (pos + 0.6) / 2.5) * Math.max(0, Math.min(1, (tr.duration - pos) / 5));
  if (fade <= 0) return;
  if (s % 2) t += tr.swing * sd;
  const ci = Math.floor(bar / tr.chordBars) % tr.prog.length;
  const deg = tr.prog[ci];
  const chordStart = bar % tr.chordBars === 0 && s === 0;
  const L = tr.layers, R = (salt) => hash(tr.seed, step, salt);

  // a sustained chord already under way when playback starts mid-chord (after a seek) is picked up
  const chordLen = tr.chordBars * 16 * sd, intoChord = ((bar % tr.chordBars) * 16 + s) * sd;
  if (L.pad && (chordStart || first)) V.pad(out, t, chordNotes(tr, deg, 4).map(m => m - 12), chordLen - intoChord, L.pad.level * fade);

  if (L.keys && bar < B - 2) {
    const k = L.keys, notes = chordNotes(tr, deg, 4);
    if (k.style === 'lofi') {
      if (s === 0 && (bar % tr.chordBars === 0)) V.keys(out, t, notes, k.level * fade * (0.85 + R(1) * 0.2));
      else if (s === 10 && R(2) < 0.55) V.keys(out, t, notes.slice(1), k.level * fade * 0.55);
    } else if (k.style === 'soft') {
      if (chordStart) V.keys(out, t + 0.12, notes.map(m => m + 12), k.level * fade * 0.7);
    } else if (k.style === 'stabs' && phase !== 'intro') {
      if ((s === 2 || s === 6 || (s === 11 && R(3) < 0.5)) && R(4) < 0.85) V.keys(out, t, notes.slice(0, 3).map(m => m + 12), k.level * fade * 0.65, true);
    }
  }

  if (L.arp && bar >= (L.arp.from ?? 2) && phase !== 'outro' && s % L.arp.rate === 0) {
    const a = L.arp, base = chordNotes(tr, deg, 4);
    const pool = [...base, ...base.map(m => m + 12)];
    const idx = Math.floor(s / a.rate) + bar * Math.floor(16 / a.rate);
    let n;
    if (a.pattern === 'up') n = pool[idx % pool.length];
    else if (a.pattern === 'updown') { const k = idx % (pool.length * 2 - 2); n = pool[k < pool.length ? k : pool.length * 2 - 2 - k]; }
    else n = pool[Math.floor(R(5) * pool.length)];
    const accent = s % 4 === 0 ? 1 : 0.72;
    const breakLvl = phase === 'break' ? 0.6 : 1;
    V.pluck(out, t, n, a.level * fade * accent * breakLvl, a.wave, (idx % 2 ? 0.3 : -0.3), a.rate >= 4 ? 1.2 : a.rate === 2 ? 0.5 : 0.28);
  }

  if (L.bass && bar >= 2 && (phase !== 'outro' || bar < B - 2)) {
    const b = L.bass, root = degreeToMidi(tr, deg) - 24, fifth = degreeToMidi(tr, deg + 4) - 24;
    const lv = b.level * fade;
    if (b.style === 'root') { if (s === 0) V.bass(out, t, root, sd * 7, lv); else if (s === 10 && R(6) < 0.6) V.bass(out, t, root, sd * 4, lv * 0.8); }
    else if (b.style === 'pulse') { if (s % 2 === 0 && phase !== 'break') V.bass(out, t, s === 8 && R(7) < 0.3 ? fifth : root, sd * 1.4, lv * (s % 4 ? 0.7 : 0.95)); else if (s === 0) V.bass(out, t, root, sd * 12, lv); }
    else if (b.style === 'walk') {
      if (s === 0) V.bass(out, t, root, sd * 5, lv);
      else if (s === 6 && R(8) < 0.7) V.bass(out, t, fifth, sd * 2, lv * 0.8);
      else if (s === 8) V.bass(out, t, root + 12 * (R(9) < 0.3 ? 1 : 0), sd * 3, lv * 0.85);
      else if (s === 14 && R(10) < 0.6) V.bass(out, t, degreeToMidi(tr, tr.prog[(ci + 1) % tr.prog.length]) - 25, sd * 1.5, lv * 0.7);
    } else if (b.style === 'long' && (chordStart || first)) V.bass(out, t, root, chordLen - intoChord - 0.2, lv * 0.8);
  }

  if (L.drums && phase === 'main') {
    const d = DRUMS[L.drums.style], lv = L.drums.level * fade;
    if (d.kick[s] && R(11) < d.kick[s]) V.kick(out, t, lv * (s === 0 ? 1 : 0.8));
    if (d.snare[s] && R(12) < d.snare[s]) V.snare(out, t, lv, !!L.drums.clap);
    if (d.ghost?.[s] && R(13) < d.ghost[s]) V.snare(out, t, lv * 0.3);
    if (s % d.hat === 0 && !(d.offbeat && s % 4 === 0)) {
      const acc = d.offbeat ? (s % 4 === 2 ? 1.6 : 0.6) : (s % 4 === 0 ? 1 : 0.7);
      V.noiseHit(out, t, { freq: 7500, decay: s % 8 === 6 && R(14) < 0.25 ? 0.16 : 0.045, level: d.hatLvl * lv * acc * (0.8 + R(15) * 0.4), pan: 0.25 });
    }
  }

  if (L.bell && bar >= 4 && s % 2 === 0 && R(16) < L.bell.density * (s % 4 === 0 ? 1.4 : 0.7)) {
    const pent = [0, 1, 2, 4, 5];
    const dg = deg + pent[Math.floor(R(17) * pent.length)];
    V.bell(out, t, degreeToMidi(tr, dg, 1), L.bell.level * fade);
  }

  if (L.crackle && R(18) < 0.35) V.noiseHit(out, t + R(19) * sd, { type: 'bandpass', freq: 2500 + R(20) * 3000, q: 1.5, decay: 0.004, level: 0.014 * L.crackle.level * fade, pan: R(21) - 0.5 });

}

// ---------------------------------------------------------------------------- player
const LOOKAHEAD = 1.0;   // seconds scheduled ahead (generous so background-tab timer throttling never starves it)
const TICK = 60;         // ms between scheduler runs

class Session {
  constructor(P, track, offset) {
    this.P = P; this.track = track; this.offset = offset;
    const ac = P.ac;
    this.gain = ac.createGain();
    this.gain.gain.setValueAtTime(0, ac.currentTime);
    this.gain.gain.linearRampToValueAtTime(track.gain || 1, ac.currentTime + 0.12);
    this.gain.connect(P.dry); this.gain.connect(P.send);
    this.t0 = ac.currentTime + 0.05;
    this.nextStep = Math.ceil(offset / track.stepDur - 1e-6);
  }
  pos() { return this.offset + Math.max(0, this.P.ac.currentTime - this.t0); }
  schedule(until) {
    const tr = this.track;
    for (;;) {
      const tp = this.nextStep * tr.stepDur;
      if (tp >= tr.duration) break;
      const t = this.t0 + tp - this.offset;
      if (t > until) break;
      if (t >= this.P.ac.currentTime - 0.02) { renderStep(this.P.V, tr, this.nextStep, Math.max(t, this.P.ac.currentTime), this.gain, !this.started); this.started = true; }
      this.nextStep++;
    }
  }
  stop(fade = 0.08) {
    const ac = this.P.ac, g = this.gain.gain, now = ac.currentTime;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + fade);
    this.dead = true;
    setTimeout(() => { try { this.gain.disconnect(); } catch { /* already */ } }, fade * 1000 + 120);
  }
}

const PREFS_KEY = 'music-prefs';
const DEFAULT_PREFS = { volume: 45, shuffle: false, repeat: 'off', crossfade: 0, bass: 0, mid: 0, treble: 0, room: 50, preset: 'flat', visualizer: true };
export const EQ_PRESETS = {
  flat: { label: 'Flat', bass: 0, mid: 0, treble: 0 },
  warm: { label: 'Warm', bass: 3, mid: 1, treble: -3 },
  bright: { label: 'Bright', bass: -1, mid: 0, treble: 4 },
  bass: { label: 'Bass Boost', bass: 6, mid: -1, treble: 0 },
  night: { label: 'Late Night', bass: -3, mid: 1, treble: -4 },
};

export const player = {
  ac: null, cur: null, fading: [], queue: [], qi: -1, source: null, owner: null,
  paused: true, pausedAt: 0, track: null, radio: null,
  prefs: { ...DEFAULT_PREFS, ...load(PREFS_KEY, {}) },
  listeners: new Set(),

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  notify(kind = 'state') { for (const fn of this.listeners) try { fn(kind); } catch (e) { console.error(e); } },

  ensure() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    const ac = this.ac = new (window.AudioContext || window.webkitAudioContext)();
    const noise = ac.createBuffer(1, ac.sampleRate * 1, ac.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.V = new Voices(ac, noise);
    // room: generated stereo impulse response (soft, darkish tail)
    const len = Math.floor(ac.sampleRate * 2.8), ir = ac.createBuffer(2, len, ac.sampleRate);
    for (let c = 0; c < 2; c++) { const ch = ir.getChannelData(c); let lp = 0; for (let i = 0; i < len; i++) { lp = lp * 0.6 + (Math.random() * 2 - 1) * 0.4; ch[i] = lp * (1 - i / len) ** 2.6; } }
    this.dry = ac.createGain();
    this.send = ac.createGain();
    const conv = ac.createConvolver(); conv.buffer = ir;
    this.wet = ac.createGain();
    this.send.connect(conv); conv.connect(this.wet);
    const bq = (type, f, q) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q) b.Q.value = q; return b; };
    this.eqBass = bq('lowshelf', 180); this.eqMid = bq('peaking', 1100, 0.8); this.eqTreble = bq('highshelf', 4200);
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 14; comp.ratio.value = 3; comp.attack.value = 0.012; comp.release.value = 0.25;
    this.vol = ac.createGain();
    this.analyser = ac.createAnalyser(); this.analyser.fftSize = 4096; this.analyser.smoothingTimeConstant = 0.8; this.analyser.minDecibels = -92; this.analyser.maxDecibels = -28;
    this.dry.connect(this.eqBass); this.wet.connect(this.eqBass);
    this.eqBass.connect(this.eqMid); this.eqMid.connect(this.eqTreble); this.eqTreble.connect(comp); comp.connect(this.vol);
    this.vol.connect(this.analyser); this.analyser.connect(ac.destination);
    this.applyPrefs();
    this.timer = setInterval(() => this.tick(), TICK);
  },
  applyPrefs() {
    const p = this.prefs;
    if (!this.ac) return;
    const now = this.ac.currentTime;
    const v = (p.volume / 100) ** 2 * 1.4; // perceptual curve
    this.vol.gain.setTargetAtTime(v, now, 0.03);
    this.eqBass.gain.setTargetAtTime(p.bass, now, 0.03);
    this.eqMid.gain.setTargetAtTime(p.mid, now, 0.03);
    this.eqTreble.gain.setTargetAtTime(p.treble, now, 0.03);
    const room = (this.track?.room ?? 0.4) * (p.room / 50);
    this.wet.gain.setTargetAtTime(room * 0.55, now, 0.2);
    this.dry.gain.setTargetAtTime(1 - Math.min(0.35, room * 0.2), now, 0.2);
  },
  setPref(k, v) {
    this.prefs[k] = v;
    if (['bass', 'mid', 'treble'].includes(k)) this.prefs.preset = 'custom';
    if (k === 'preset' && EQ_PRESETS[v]) Object.assign(this.prefs, { bass: EQ_PRESETS[v].bass, mid: EQ_PRESETS[v].mid, treble: EQ_PRESETS[v].treble });
    if (k === 'shuffle') this.reshuffle();
    save(PREFS_KEY, this.prefs);
    this.applyPrefs();
    this.notify('prefs');
  },

  get position() { return this.cur ? Math.min(this.cur.pos(), this.track.duration) : this.pausedAt; },
  get playing() { return !this.paused && !!this.cur; },

  /** Start playing `trackId` (default: first) from collection `colId` (album, playlist, artist…). */
  playCollection(colId, trackId, owner) {
    const col = collection(colId);
    if (!col || !col.tracks.length) return;
    this.playTracks(colId, col.tracks.map(t => t.id), trackId, owner);
  },
  /** Play an explicit list of song ids; `source` names where they came from (for "now playing" marks). */
  playTracks(source, ids, trackId, owner) {
    ids = ids.filter(id => trackById(id));
    if (!ids.length) return;
    this.radio = null;
    this.source = source;
    if (owner) this.owner = owner;
    const first = trackId && ids.includes(trackId) ? trackId : (this.prefs.shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0]);
    this.order = ids.slice();
    this.queue = this.prefs.shuffle ? [first, ...shuffle(ids.filter(x => x !== first))] : ids.slice();
    this.qi = this.queue.indexOf(first);
    this.start(trackById(first), 0);
  },
  /** Radio: an endless queue. `more(exclude, n)` returns more song ids; the queue is topped up
   *  whenever fewer than four songs are left. `label` names it ("Tea at Dusk Radio"). */
  playRadio(source, label, first, more, owner) {
    const ids = [first, ...more(new Set([first]), 8)];
    this.playTracks(source, ids, first, owner);
    this.radio = { label, more };
    this.notify('queue');
  },
  topUp() {
    if (!this.radio || this.queue.length - this.qi > 4) return;
    const add = this.radio.more(new Set(this.queue), 8).filter(id => trackById(id));
    if (!add.length) return;
    this.queue.push(...add);
    this.order = (this.order || []).concat(add);
    if (this.queue.length > 200) { const cut = this.queue.length - 200; this.queue.splice(0, Math.min(cut, this.qi)); this.qi = this.queue.indexOf(this.track?.id); }
  },
  reshuffle() {
    if (this.radio) return;
    if (!this.track || !this.order) return;
    const cur = this.track.id;
    if (this.prefs.shuffle) { this.queue = [cur, ...shuffle(this.order.filter(x => x !== cur))]; this.qi = 0; }
    else { this.queue = this.order.slice(); this.qi = this.queue.indexOf(cur); }
  },
  start(track, offset = 0, { crossfade = 0 } = {}) {
    this.ensure();
    if (this.cur) {
      if (crossfade > 0) { this.cur.stop(crossfade); this.fading.push(this.cur); }
      else this.cur.stop();
    }
    const changed = this.track !== track;
    this.track = track;
    this.cur = new Session(this, track, offset);
    this.paused = false;
    this.applyPrefs();
    this.tick();
    this.notify(changed ? 'track' : 'state');
  },
  play() {
    if (this.playing) return;
    if (!this.track) { this.playCollection(this.source || ALBUMS[0].id); return; }
    this.start(this.track, this.pausedAt >= this.track.duration - 0.5 ? 0 : this.pausedAt);
  },
  pause() {
    if (!this.cur) return;
    this.pausedAt = this.position;
    this.cur.stop(0.12); this.cur = null;
    this.fading.forEach(s => s.stop(0.12)); this.fading = [];
    this.paused = true;
    this.notify('state');
  },
  toggle() { this.playing ? this.pause() : this.play(); },
  stop() {
    this.pause();
    this.track = null; this.pausedAt = 0; this.queue = []; this.qi = -1; this.owner = null; this.radio = null;
    this.notify('track');
  },
  seek(sec) {
    if (!this.track) return;
    sec = Math.max(0, Math.min(this.track.duration - 0.25, sec));
    if (this.playing) this.start(this.track, sec);
    else { this.pausedAt = sec; this.notify('state'); }
  },
  nextIndex(manual) {
    if (!this.queue.length) return -1;
    this.topUp();
    if (!manual && this.prefs.repeat === 'one') return this.qi;
    if (this.qi + 1 < this.queue.length) return this.qi + 1;
    if (this.prefs.repeat !== 'off') {
      if (this.prefs.shuffle) { this.queue = shuffle(this.queue); }
      return 0;
    }
    return -1;
  },
  next(manual = true, crossfade = 0) {
    const i = this.nextIndex(manual);
    if (i < 0) {
      // end of the queue: back to the start of the first song, paused
      if (this.cur) { this.cur.stop(crossfade || 0.1); this.cur = null; }
      this.fading.forEach(x => x.stop(0.3)); this.fading = [];
      this.paused = true; this.qi = 0; this.track = trackById(this.queue[0]) || this.track; this.pausedAt = 0;
      this.notify('track');
      return;
    }
    this.qi = i;
    const t = trackById(this.queue[i]);
    if (!this.playing && manual) { this.track = t; this.pausedAt = 0; this.notify('track'); return; }
    this.start(t, 0, { crossfade });
  },
  prev() {
    if (!this.track) return;
    if (this.position > 3 || this.qi <= 0) { this.seek(0); return; }
    this.qi--;
    const t = trackById(this.queue[this.qi]);
    if (this.playing) this.start(t, 0); else { this.track = t; this.pausedAt = 0; this.notify('track'); }
  },
  jumpTo(qIndex) {
    if (qIndex < 0 || qIndex >= this.queue.length) return;
    this.qi = qIndex;
    this.start(trackById(this.queue[qIndex]), 0);
  },
  playNext(trackId) {
    if (!this.track) { this.playCollection(this.source || ALBUMS[0].id); }
    const at = this.qi + 1;
    const existing = this.queue.indexOf(trackId);
    if (existing > this.qi) this.queue.splice(existing, 1);
    if (trackId !== this.track?.id) this.queue.splice(at, 0, trackId);
    this.notify('queue');
  },
  upNext(n = 6) {
    if (!this.queue.length) return [];
    this.topUp();
    const out = [];
    for (let i = this.qi + 1; i < this.queue.length && out.length < n; i++) out.push({ qi: i, track: trackById(this.queue[i]) });
    return out;
  },

  tick() {
    if (!this.ac) return;
    const until = this.ac.currentTime + LOOKAHEAD;
    this.fading = this.fading.filter(s => { if (s.pos() >= s.track.duration + 0.5) return false; s.schedule(until); return true; });
    if (!this.cur) return;
    this.cur.schedule(until);
    const xf = this.prefs.crossfade, pos = this.cur.pos(), dur = this.track.duration;
    if (xf > 0 && this.prefs.repeat !== 'one' && pos >= dur - xf && !this.cur.handedOff) {
      this.cur.handedOff = true;
      // keep the old session sounding while it fades; start the next one alongside
      const old = this.cur;
      const i = this.nextIndex(false);
      if (i >= 0) {
        this.qi = i;
        this.fading.push(old);
        const g = old.gain.gain, now = this.ac.currentTime;
        g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + xf);
        setTimeout(() => { try { old.gain.disconnect(); } catch { /* */ } }, xf * 1000 + 1500);
        this.cur = null;
        this.start(trackById(this.queue[i]), 0);
        return;
      }
    }
    if (pos >= dur) { this.next(false); return; }
    const now = performance.now();
    if (now - (this.lastUi || 0) > 250) { this.lastUi = now; this.notify('tick'); }
  },
};

function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
