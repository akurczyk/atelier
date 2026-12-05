// Voice Memos: recordings are audio files in Home/Voice Memos (.webm / .m4a from the microphone,
// .wav after trimming), with properties (duration, recorded, place) so search and Files see them.
// The window shows one memo: its waveform big, played back with a moving playhead; the list,
// recording, trimming and renaming live in the inspector. Without a microphone (or permission)
// it says so kindly, and the seeded memos still play.
import { h, toast, formatDate, formatBytes } from '../core/util.js';
import { icon } from '../core/icons.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { load, save } from '../core/storage.js';
import { shortWhen } from './lib/store.js';
import { decode, peaks as peaksOf, trimToWAV, synthMemo, fmtTime, fmtTimeTenths, audioCtx } from './lib/audio-wav.js';

const FOLDER = 'voicememos';
vfs.registerFolder({ id: FOLDER, name: 'Voice Memos' });
vfs.registerExtractor('audio', n => ({
  duration: n.meta?.duration != null ? Math.round(n.meta.duration * 10) / 10 : undefined,
  recorded: n.meta?.recorded || n.created,
}));
vfs.describeProp('recorded', { label: 'Recorded', type: 'date' });

/** The two sample memos, rendered once per profile (after the file system has loaded). */
(function seedWhenBooted() {
  if (!window.__atelierBooted) { setTimeout(seedWhenBooted, 200); return; }
  if (load('voicememos-seeded', false)) return;
  save('voicememos-seeded', true);
  const dir = vfs.ensureFolder(FOLDER);
  const day = 864e5;
  [
    { name: 'Melody Idea.wav', seed: 3, seconds: 7, notes: [0, 4, 7, 9, 7, 4, 2, 4, 0, 0, 2, 4], place: 'Alfama, Lisbon', ago: 2 * day },
    { name: 'Rehearsal with Inês.wav', seed: 11, seconds: 9, notes: null, place: 'Studio, Porto', ago: 6 * day },
  ].forEach(m => {
    const { blob, duration } = synthMemo(m.seed, { seconds: m.seconds, notes: m.notes });
    const n = vfs.create(dir.id, m.name, { kind: 'audio', blob, meta: { duration, recorded: Date.now() - m.ago, memo: true }, props: { place: m.place } });
    decode(blob).then(b => { const x = vfs.get(n.id); if (x) vfs.update(n.id, { meta: { ...x.meta, peaks: peaksOf(b, 160) }, modified: x.modified }); }).catch(() => {});
  });
})();

const memos = () => {
  const dir = vfs.get(FOLDER);
  const inDir = dir ? vfs.children(FOLDER).filter(n => n.kind === 'audio') : [];
  const others = vfs.all().filter(n => n.kind === 'audio' && n.meta?.memo && n.parent !== FOLDER);
  return [...inDir, ...others].sort((a, b) => (b.meta?.recorded || b.created) - (a.meta?.recorded || a.created));
};
const title = n => n.name.replace(/\.[^.]+$/, '');
const prefs = Object.assign({ rate: 1 }, load('voicememos-prefs', {}));

class VoiceMemos {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.multi = [];
    this.trim = [0, 1];
    this.canvas = h('canvas', { class: 'vm-wave' });
    this.timeEl = h('div', { class: 'vm-time' });
    this.nameEl = h('div', { class: 'vm-name' });
    this.subEl = h('div', { class: 'vm-sub' });
    this.stage = h('div', { class: 'vm-stage' }, this.nameEl, this.subEl, h('div', { class: 'vm-wave-wrap' }, this.canvas), this.timeEl);
    this.msg = h('div', { class: 'vm-msg' });
    this.root = h('div', { class: 'vm', tabindex: -1 }, this.stage, this.msg);
    el.append(this.root);
    this.audio = new Audio();
    this.audio.preload = 'auto';
    ['play', 'pause', 'ended', 'loadedmetadata'].forEach(t => this.audio.addEventListener(t, () => { this.loop(); this.emit(); }));
    this.audio.addEventListener('ended', () => { this.audio.currentTime = this.trim[0] * this.dur(); });
    this.canvas.addEventListener('pointerdown', e => this.seekDrag(e));
    this.root.addEventListener('keydown', e => {
      if (e.target !== this.root) return;
      if (e.key === ' ') { e.preventDefault(); this.togglePlay(); }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); this.audio.currentTime = Math.max(0, Math.min(this.dur(), this.audio.currentTime + (e.key === 'ArrowLeft' ? -5 : 5))); this.draw(); }
    });
    this.off = [
      bus.on('vfs', ev => this.onVfs(ev)),
    ];
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.canvas);
    vfs.ensureFolder(FOLDER);
    const n = vfs.get(params.id);
    if (params.record) { this.show(null); this.record(); }
    else this.show(n?.kind === 'audio' ? n.id : memos()[0]?.id || null);
  }
  unmount() { this.off.forEach(f => f()); this.ro.disconnect(); this.audio.pause(); this.audio.src = ''; this.stopRecording(true); cancelAnimationFrame(this.raf); }
  focus() { this.root.focus({ preventScroll: true }); }
  serialize() { return { id: this.id || undefined }; }
  get node() { return vfs.get(this.id); }
  emit() { this.ctx.emit('selectionchange', { id: this.id, multi: this.multi, rec: this.rec?.state, playing: !this.audio.paused, trim: this.trim }); }
  document() { return this.node ? this.id : null; }
  selectedNodes() { return this.multi.length ? this.multi.filter(id => vfs.get(id)) : this.node ? [this.id] : []; }
  dur() { return this.node?.meta?.duration || (Number.isFinite(this.audio.duration) ? this.audio.duration : 0); }

  onVfs(ev) {
    if (this.busy) return;
    if (this.id && !this.node) { this.show(memos()[0]?.id || null); return; }
    if (ev.id === this.id && (ev.type === 'update' || ev.type === 'rename' || ev.type === 'blob')) this.paint();
    this.multi = this.multi.filter(id => vfs.get(id));
    this.emit();
  }
  async show(id, newWindow = false) {
    if (newWindow) { this.ctx.open('voicememos', { id }); return; }
    this.audio.pause();
    this.id = id;
    this.trim = [0, 1];
    this.buffer = null;
    this.multi = [];
    this.paint();
    this.emit();
    const n = this.node;
    if (!n) return;
    const url = await vfs.blobURL(n.id);
    if (this.id !== n.id) return;
    this.audio.src = url;
    this.audio.playbackRate = prefs.rate;
    if (!n.meta?.peaks || n.meta?.duration == null) this.analyse(n.id);
  }
  /** Decode once for duration + peaks (stored in node.meta so lists and reloads are instant). */
  async analyse(id) {
    try {
      const blob = await vfs.readBlob(id);
      if (!blob) return;
      const b = await decode(blob);
      if (this.id === id) this.buffer = b;
      const n = vfs.get(id);
      if (!n) return;
      this.busy = true;
      vfs.update(id, { meta: { ...n.meta, duration: b.duration, peaks: peaksOf(b, 160) }, modified: n.modified });
      this.busy = false;
      this.paint();
      this.emit();
    } catch (e) { console.warn('[voicememos] could not decode', e); }
  }
  paint() {
    const n = this.node;
    this.root.classList.toggle('recording', !!this.rec);
    if (this.rec) { this.root.classList.remove('empty'); this.ctx.setTitle('New Recording'); this.nameEl.textContent = 'Recording'; this.subEl.textContent = 'Stop in the inspector to save it in Voice Memos.'; return; }
    this.root.classList.toggle('empty', !n);
    if (!n) {
      this.ctx.setTitle('Voice Memos');
      this.msg.replaceChildren(...(this.asking
        ? [icon('mic', 40, 1.4), h('div', null, 'Waiting for the microphone…'), h('small', null, 'Allow Atelier to use the microphone when the browser asks.')]
        : this.denied
        ? [icon('mic', 40, 1.4), h('div', null, 'No microphone available'), h('small', null, this.denied), h('small', null, 'Your memos are still here — pick one in the inspector.')]
        : [icon('mic', 40, 1.4), h('div', null, memos().length ? 'No memo open' : 'No memos yet'), h('small', null, 'Record one with + in the inspector (Alt+N).')]));
      return;
    }
    this.ctx.setTitle(title(n));
    this.nameEl.textContent = title(n);
    const p = vfs.props(n);
    this.subEl.textContent = [formatDate(p.recorded), p.place].filter(Boolean).join(' · ');
    this.draw();
  }
  draw() {
    const c = this.canvas, r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (!r.width) return;
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    const g = c.getContext('2d'), W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    const cs = getComputedStyle(this.root);
    const red = cs.getPropertyValue('--vm-red').trim() || '#e03131', dim = cs.getPropertyValue('--vm-dim').trim() || '#ced4da';
    if (this.rec) { this.drawLive(g, W, H, red); return; }
    const pk = this.node?.meta?.peaks;
    const d = this.dur() || 1, pos = (this.audio.currentTime || 0) / d;
    const bars = Math.floor(W / (4 * dpr)), bw = 2.4 * dpr;
    for (let i = 0; i < bars; i++) {
      const f = i / bars;
      const v = pk ? pk[Math.floor(f * pk.length)] : 0.08;
      const bh = Math.max(2 * dpr, v * H * 0.86);
      const inTrim = f >= this.trim[0] && f <= this.trim[1];
      g.globalAlpha = inTrim ? 1 : 0.28;
      g.fillStyle = f <= pos ? red : dim;
      g.beginPath(); g.roundRect?.(i * 4 * dpr, (H - bh) / 2, bw, bh, bw / 2) ?? g.rect(i * 4 * dpr, (H - bh) / 2, bw, bh); g.fill();
    }
    g.globalAlpha = 1;
    if (this.trim[0] > 0 || this.trim[1] < 1) {
      g.fillStyle = '#fab005';
      for (const t of this.trim) g.fillRect(t * W - dpr, 0, 2 * dpr, H);
    }
    g.fillStyle = red;
    g.fillRect(pos * W - dpr, 0, 2 * dpr, H);
    g.beginPath(); g.arc(pos * W, 4 * dpr, 4 * dpr, 0, 7); g.fill();
    this.timeEl.textContent = `${fmtTimeTenths(this.audio.currentTime || 0)}  /  ${fmtTime(d)}`;
  }
  drawLive(g, W, H, red) {
    const lv = this.rec.levels;
    const bw = 4 * (devicePixelRatio || 1), n = Math.floor(W / bw);
    g.fillStyle = red;
    lv.slice(-n).forEach((v, i, a) => { const bh = Math.max(2, v * H * 0.9); g.fillRect(W - (a.length - i) * bw, (H - bh) / 2, bw * 0.6, bh); });
    this.timeEl.textContent = fmtTimeTenths((performance.now() - this.rec.t0) / 1000);
  }
  loop() {
    cancelAnimationFrame(this.raf);
    if (this.audio.paused && !this.rec) { this.draw(); return; }
    const step = () => {
      if (this.rec) {
        const a = this.rec.analyser, buf = new Uint8Array(a.fftSize);
        a.getByteTimeDomainData(buf);
        let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128) / 128);
        if (performance.now() - (this.rec.lastLv || 0) > 50) { this.rec.levels.push(Math.min(1, m * 1.6)); this.rec.lastLv = performance.now(); }
      } else if (this.audio.currentTime >= this.trim[1] * this.dur() && this.trim[1] < 1) { this.audio.pause(); this.audio.currentTime = this.trim[0] * this.dur(); }
      this.draw();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  seekDrag(e) {
    if (!this.node || this.rec) return;
    const r = this.canvas.getBoundingClientRect();
    const go = ev => { this.audio.currentTime = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * this.dur(); this.draw(); };
    go(e);
    const up = () => { window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', go); window.addEventListener('pointerup', up);
  }
  togglePlay() {
    if (!this.node) return;
    if (this.audio.paused) {
      const d = this.dur();
      if (this.audio.currentTime < this.trim[0] * d || this.audio.currentTime >= this.trim[1] * d - 0.05) this.audio.currentTime = this.trim[0] * d;
      this.audio.play().catch(err => toast('Could not play this memo'));
    } else this.audio.pause();
  }
  setRate(v) { prefs.rate = v; save('voicememos-prefs', prefs); this.audio.playbackRate = v; this.emit(); }

  // ------------------------------------------------------------------ recording
  newRecording() {
    if (!this.node && !this.rec) { this.record(); return; }
    this.ctx.open('voicememos', { record: true });
  }
  async record() {
    if (this.rec) return;
    this.denied = null;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { this.denied = 'This browser can’t record audio.'; this.paint(); this.emit(); return; }
    let stream;
    this.asking = true; this.paint();
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (err) {
      this.asking = false;
      this.denied = err?.name === 'NotAllowedError' ? 'Atelier wasn’t allowed to use the microphone. Allow it in the browser’s site settings, then try again.' : 'No microphone was found on this computer.';
      this.paint(); this.emit(); return;
    }
    this.asking = false;
    this.audio.pause();
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(m => MediaRecorder.isTypeSupported?.(m)) || '';
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const src = audioCtx().createMediaStreamSource(stream), analyser = audioCtx().createAnalyser();
    analyser.fftSize = 1024;
    src.connect(analyser);
    const chunks = [];
    mr.ondataavailable = e => e.data.size && chunks.push(e.data);
    mr.onstop = () => this.finishRecording(new Blob(chunks, { type: mr.mimeType || mime || 'audio/webm' }));
    this.rec = { mr, stream, analyser, levels: [], t0: performance.now(), state: 'recording' };
    mr.start(250);
    this.paint(); this.loop(); this.emit();
  }
  stopRecording(discard = false) {
    if (!this.rec) return;
    const r = this.rec;
    if (discard) r.mr.onstop = null;
    try { r.mr.state !== 'inactive' && r.mr.stop(); } catch { /* already stopped */ }
    r.stream.getTracks().forEach(t => t.stop());
    this.rec = null;
    if (!discard) { this.paint(); this.emit(); }
  }
  async finishRecording(blob) {
    const ext = /mp4/.test(blob.type) ? 'm4a' : 'webm';
    const n = memos().filter(m => /^New Recording/.test(m.name)).length + 1;
    let meta = { recorded: Date.now(), memo: true };
    try { const b = await decode(blob); meta = { ...meta, duration: b.duration, peaks: peaksOf(b, 160) }; } catch { /* undecodable: duration from the element later */ }
    const node = vfs.create(vfs.ensureFolder(FOLDER).id, `New Recording ${n}.${ext}`, { kind: 'audio', blob, meta });
    this.show(node.id);
    toast(`Saved “${title(node)}”`);
  }

  // ------------------------------------------------------------------ editing
  async applyTrim() {
    const n = this.node;
    if (!n || (this.trim[0] <= 0 && this.trim[1] >= 1)) return;
    try {
      const old = await vfs.readBlob(n.id);
      const buf = this.buffer || await decode(old);
      const d = buf.duration, [a, b] = this.trim;
      const wav = trimToWAV(buf, a * d, b * d);
      const before = { name: n.name, meta: { ...n.meta }, blob: old };
      this.busy = true;
      vfs.writeBlob(n.id, wav);
      const nb = await decode(wav);
      vfs.update(n.id, { meta: { ...n.meta, duration: nb.duration, peaks: peaksOf(nb, 160) } });
      if (!/\.wav$/i.test(n.name)) vfs.rename(n.id, title(n) + '.wav');
      this.busy = false;
      toast(`Trimmed to ${fmtTime(nb.duration)}`, { undo: () => { vfs.writeBlob(n.id, before.blob); vfs.update(n.id, { meta: before.meta }); vfs.rename(n.id, before.name); this.show(n.id); } });
      this.show(n.id);
    } catch (e) { this.busy = false; console.warn(e); toast('Could not trim this memo'); }
  }
  rename(v) {
    const n = this.node;
    if (!n || !v.trim()) return;
    const ext = (n.name.match(/\.[^.]+$/) || [''])[0];
    vfs.rename(n.id, v.trim() + ext);
  }
  async renamePrompt(id = this.id) {
    const n = vfs.get(id);
    if (!n) return;
    const v = await this.ctx.prompt({ title: 'Rename Memo', label: 'Name', value: title(n), ok: 'Rename' });
    if (v) vfs.rename(id, v + (n.name.match(/\.[^.]+$/) || [''])[0]);
  }
  /** Delete at once; Undo recreates the files (bytes kept in memory). */
  async remove(ids) {
    const list = ids.map(id => vfs.get(id)).filter(Boolean);
    if (!list.length) return;
    const kept = await Promise.all(list.map(async n => ({ parent: n.parent, name: n.name, meta: n.meta, props: n.props, blob: await vfs.readBlob(n.id) })));
    const order = memos(), i = order.findIndex(m => m.id === this.id);
    list.forEach(n => vfs.remove(n.id));
    if (!this.node) this.show(memos().find((m, j) => j >= i)?.id || memos()[0]?.id || null);
    toast(list.length === 1 ? `Deleted “${title(list[0])}”` : `Deleted ${list.length} memos`, {
      undo: () => { const made = kept.map(k => vfs.create(vfs.get(k.parent) ? k.parent : FOLDER, k.name, { kind: 'audio', blob: k.blob || undefined, meta: k.meta, props: k.props })); this.show(made[0].id); },
    });
  }
  duplicate() {
    const n = this.node;
    if (!n) return;
    const c = vfs.copy(n.id);
    if (c) toast(`Duplicated “${title(n)}”`, { undo: () => vfs.remove(c.id) });
  }
  sendToMessages() { if (this.node) this.ctx.open('messages', {}); }

  // ------------------------------------------------------------------ menus & inspector
  getMenu() {
    const n = this.node;
    return [
      { title: 'File', items: [
        { label: 'New Recording', icon: 'mic', shortcut: 'Alt+N', action: () => this.newRecording() },
        { label: 'Open in New Window', icon: 'external', disabled: !n, action: () => this.show(n.id, true) },
        '-',
        { label: 'Rename…', icon: 'pencil', disabled: !n, action: () => this.renamePrompt() },
        { label: 'Duplicate', icon: 'copy', disabled: !n, action: () => this.duplicate() },
        { label: 'Show in Files', icon: 'folder', disabled: !n, action: () => this.ctx.reveal(n.id) },
        '-',
        { label: 'Delete', icon: 'trash', disabled: !n, action: () => this.remove([n.id]) },
      ] },
      { title: 'Memo', items: [
        { label: this.audio.paused ? 'Play' : 'Pause', icon: this.audio.paused ? 'play' : 'pause', shortcut: 'Space', disabled: !n || !!this.rec, action: () => this.togglePlay() },
        { label: 'Skip Back 5 Seconds', icon: 'skip-back', disabled: !n, action: () => { this.audio.currentTime = Math.max(0, this.audio.currentTime - 5); this.draw(); } },
        { label: 'Skip Forward 5 Seconds', icon: 'skip-forward', disabled: !n, action: () => { this.audio.currentTime = Math.min(this.dur(), this.audio.currentTime + 5); this.draw(); } },
        '-',
        { label: this.rec ? 'Stop Recording' : 'Record', icon: 'mic', action: () => this.rec ? this.stopRecording() : this.newRecording() },
      ] },
      { title: 'Go', items: memos().slice(0, 9).map((m, i) => ({ label: title(m), shortcut: `Mod+${i + 1}`, checked: m.id === this.id, action: () => this.show(m.id) })) },
    ];
  }
  getContextMenu() {
    const n = this.node;
    if (this.rec) return [{ label: 'Stop Recording', icon: 'mic', action: () => this.stopRecording() }, { label: 'Discard Recording', icon: 'trash', danger: true, action: () => { this.stopRecording(true); this.paint(); this.emit(); } }];
    if (!n) return [{ label: 'New Recording', icon: 'mic', action: () => this.newRecording() }];
    return [
      { label: this.audio.paused ? 'Play' : 'Pause', icon: this.audio.paused ? 'play' : 'pause', action: () => this.togglePlay() },
      '-',
      { label: 'Rename…', icon: 'pencil', action: () => this.renamePrompt() },
      { label: 'Duplicate', icon: 'copy', action: () => this.duplicate() },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) },
      '-',
      { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove([n.id]) },
    ];
  }
  itemMenu(m) {
    const ids = this.multi.includes(m.id) ? this.multi : [m.id];
    if (ids.length > 1) return [{ header: `${ids.length} Memos` }, { label: 'Open in New Windows', icon: 'external', action: () => ids.forEach(id => this.show(id, true)) }, '-', { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove(ids) }];
    return [
      { label: 'Open', icon: 'external', action: () => this.show(m.id) },
      { label: 'Open in New Window', icon: 'plus', action: () => this.show(m.id, true) },
      '-',
      { label: 'Rename…', icon: 'pencil', action: () => this.renamePrompt(m.id) },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(m.id) },
      '-',
      { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove([m.id]) },
    ];
  }
  getInspector() {
    const n = this.node, list = memos();
    const sections = [{ title: 'Voice Memos', action: { icon: 'plus', title: 'New Recording (Alt+N)', action: () => this.newRecording() }, fields: [
      { type: 'list', id: 'memos', maxRows: 8, multi: true, onSelectMany: ids => { this.multi = ids; this.emit(); }, empty: 'No memos yet.',
        items: list.map(m => ({ id: m.id, label: title(m), icon: 'mic', sub: `${shortWhen(m.meta?.recorded || m.created)} · ${fmtTime(m.meta?.duration)}${m.props?.place ? ' · ' + m.props.place : ''}`,
          active: this.multi.length ? this.multi.includes(m.id) : m.id === this.id, action: e => this.show(m.id, e?.altKey), menu: () => this.itemMenu(m) })) },
      { type: 'note', id: 'althint', text: 'Alt-click opens in a new window.' },
    ] }];
    if (this.rec) {
      sections.push({ title: 'Recording', fields: [
        { type: 'buttons', id: 'recbtns', grow: true, buttons: [{ label: 'Stop', icon: 'square', primary: true, action: () => this.stopRecording() }, { icon: 'trash', title: 'Discard', danger: true, action: () => { this.stopRecording(true); this.paint(); this.emit(); } }] },
      ] });
      return { scope: 'voicememos', sections };
    }
    if (this.denied) sections.push({ title: 'Microphone', fields: [{ type: 'note', id: 'den', text: this.denied }, { type: 'buttons', id: 'retry', grow: true, buttons: [{ label: 'Try Again', icon: 'mic', action: () => this.record() }] }] });
    if (this.multi.length > 1) {
      sections.push({ title: `${this.multi.length} Selected`, fields: [{ type: 'buttons', id: 'bulk', grow: true, buttons: [
        { label: 'Open All', icon: 'external', action: () => this.multi.forEach(id => this.show(id, true)) },
        { icon: 'trash', title: 'Delete', danger: true, action: () => this.remove(this.multi) },
      ] }] });
      return { scope: 'voicememos', sections };
    }
    if (!n) return { scope: 'voicememos', sections };
    const d = this.dur();
    sections.push({ title: 'This Memo', fields: [
      { type: 'buttons', id: 'play', grow: true, buttons: [
        { icon: 'skip-back', title: 'Back 5 seconds', action: () => { this.audio.currentTime = Math.max(0, this.audio.currentTime - 5); this.draw(); } },
        { label: this.audio.paused ? 'Play' : 'Pause', icon: this.audio.paused ? 'play' : 'pause', primary: true, action: () => this.togglePlay() },
        { icon: 'skip-forward', title: 'Forward 5 seconds', action: () => { this.audio.currentTime = Math.min(d, this.audio.currentTime + 5); this.draw(); } },
      ] },
      { type: 'segmented', id: 'rate', label: 'Speed', value: prefs.rate, options: [{ value: 0.75, label: '¾×' }, { value: 1, label: '1×' }, { value: 1.5, label: '1½×' }, { value: 2, label: '2×' }], onChange: v => this.setRate(v) },
      { type: 'text', id: 'name', label: 'Name', value: title(n), onChange: v => this.rename(v) },
      { type: 'text', id: 'place', label: 'Place', value: n.props?.place || '', placeholder: 'Where was this?', onChange: v => vfs.setProp(n.id, 'place', v.trim()) },
    ] });
    const fmtT = f => fmtTimeTenths(f * d);
    sections.push({ title: 'Trim', fields: [
      { type: 'slider', id: 'tstart', label: 'Start', min: 0, max: 1000, value: Math.round(this.trim[0] * 1000), format: v => fmtT(v / 1000), onInput: v => { this.trim[0] = Math.min(v / 1000, this.trim[1] - 0.02); this.draw(); }, onChange: () => this.emit() },
      { type: 'slider', id: 'tend', label: 'End', min: 0, max: 1000, value: Math.round(this.trim[1] * 1000), format: v => fmtT(v / 1000), onInput: v => { this.trim[1] = Math.max(v / 1000, this.trim[0] + 0.02); this.draw(); }, onChange: () => this.emit() },
      { type: 'buttons', id: 'trimbtns', grow: true, buttons: [
        { label: 'Trim', icon: 'ruler', primary: this.trim[0] > 0 || this.trim[1] < 1, disabled: this.trim[0] <= 0 && this.trim[1] >= 1, action: () => this.applyTrim() },
        { label: 'Reset', disabled: this.trim[0] <= 0 && this.trim[1] >= 1, action: () => { this.trim = [0, 1]; this.draw(); this.emit(); } },
      ] },
      { type: 'note', id: 'trimnote', text: 'Playback stays inside the yellow marks. Trim keeps only that part (Undo is offered).' },
    ] });
    const p = vfs.props(n);
    sections.push({ title: 'Info', collapsed: true, fields: [
      { type: 'info', id: 'info', rows: [['Duration', fmtTimeTenths(d)], ['Recorded', formatDate(p.recorded)], ['Format', (n.blob?.type || 'audio').replace('audio/', '').split(';')[0].toUpperCase()], ['Size', formatBytes(p.size || 0)], ['File', vfs.pathOf(n.id)]] },
      { type: 'buttons', id: 'fileacts', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) }, { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove([n.id]) }] },
    ] });
    return { scope: 'voicememos', sections };
  }

  acceptsDrop(p) { return p.type === 'file' && vfs.get(p.id)?.kind === 'audio'; }
  onDrop(p) { this.show(p.id); }
}

export default {
  id: 'voicememos', name: 'Voice Memos', icon: 'mic', description: 'Record, play and trim voice memos', keywords: 'record microphone audio memo voice dictation',
  defaultSize: { w: 640, h: 420 },
  iconSpec: {
    color: '#e03131',
    glyph: c => `<rect x="12.4" y="6" width="7.2" height="12.4" rx="3.6" fill="#fff"/>`
      + `<path d="M9.6 14.6a6.4 6.4 0 0 0 12.8 0" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`
      + `<path d="M16 21v3.4M12.6 24.6h6.8" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`
      + `<path d="M14.6 10.2v4M17.4 9.4v5.6" stroke="${c}" stroke-width="1.1" stroke-linecap="round" opacity=".55"/>`,
  },
  create: () => new VoiceMemos(),
};
