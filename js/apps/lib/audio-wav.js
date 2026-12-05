// Small audio helpers for Voice Memos: WAV encoding, waveform peaks, trimming, and the
// synthesised sample memos (speechless hummed "notes") seeded on first run.
let actx = null;
export const audioCtx = () => (actx ||= new (window.AudioContext || window.webkitAudioContext)());

/** Float32 channels → 16-bit PCM WAV Blob. */
export function encodeWAV(channels, sampleRate) {
  const n = channels[0].length, ch = channels.length;
  const buf = new ArrayBuffer(44 + n * ch * 2), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * ch * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, channels[c][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return new Blob([buf], { type: 'audio/wav' });
}

/** Decode a Blob into an AudioBuffer. */
export async function decode(blob) {
  const ab = await blob.arrayBuffer();
  return await audioCtx().decodeAudioData(ab);
}

/** `count` peak values (0…1) across the buffer (first channel). */
export function peaks(buffer, count = 120) {
  const d = buffer.getChannelData(0), step = Math.max(1, Math.floor(d.length / count)), out = [];
  for (let i = 0; i < count; i++) {
    let m = 0;
    for (let j = i * step, e = Math.min(d.length, j + step); j < e; j += 4) m = Math.max(m, Math.abs(d[j]));
    out.push(m);
  }
  const top = Math.max(0.05, ...out);
  return out.map(x => +(x / top).toFixed(3));
}

/** The part of a buffer between `start` and `end` seconds, as a WAV Blob. */
export function trimToWAV(buffer, start, end) {
  const sr = buffer.sampleRate, a = Math.max(0, Math.floor(start * sr)), b = Math.min(buffer.length, Math.ceil(end * sr));
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c).subarray(a, b), out = new Float32Array(src.length);
    out.set(src);
    const fade = Math.min(out.length >> 1, Math.round(sr * 0.008)); // tiny fades against clicks
    for (let i = 0; i < fade; i++) { out[i] *= i / fade; out[out.length - 1 - i] *= i / fade; }
    chans.push(out);
  }
  return encodeWAV(chans, sr);
}

/** A short synthesised memo: a hummed melody with breath noise and a soft room. → { blob, duration } */
export function synthMemo(seed = 1, { seconds = 6, notes = null } = {}) {
  const sr = 16000, n = Math.floor(sr * seconds), out = new Float32Array(n);
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const scale = [0, 2, 4, 7, 9, 12, 14];
  const mel = notes || Array.from({ length: Math.round(seconds * 1.6) }, () => scale[Math.floor(rnd() * scale.length)]);
  const per = n / mel.length;
  let phase = 0, phase2 = 0;
  for (let i = 0; i < n; i++) {
    const k = Math.min(mel.length - 1, Math.floor(i / per)), local = (i % per) / per;
    const f = 196 * 2 ** (mel[k] / 12) * (1 + 0.006 * Math.sin(i / sr * 2 * Math.PI * 5.2)); // vibrato
    phase += 2 * Math.PI * f / sr; phase2 += 2 * Math.PI * f * 2 / sr;
    const env = Math.min(1, local * 10) * Math.min(1, (1 - local) * 6) * (0.75 + 0.25 * Math.sin(i / sr * 3));
    const voice = Math.sin(phase) * 0.5 + Math.sin(phase2) * 0.18 + Math.sin(phase * 3) * 0.06;
    out[i] = voice * env * 0.55 + (rnd() - 0.5) * 0.015;
  }
  // a cheap room: two feedback delays
  for (const [ms, g] of [[53, 0.22], [97, 0.14]]) { const d = Math.round(sr * ms / 1000); for (let i = d; i < n; i++) out[i] += out[i - d] * g; }
  const fade = sr * 0.3;
  for (let i = 0; i < fade; i++) out[n - 1 - i] *= i / fade;
  return { blob: encodeWAV([out], sr), duration: seconds };
}

export const fmtTime = s => { s = Math.max(0, s || 0); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
export const fmtTimeTenths = s => `${fmtTime(s)}.${Math.floor(((s || 0) % 1) * 10)}`;
