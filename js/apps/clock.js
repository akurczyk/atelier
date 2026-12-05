// Clock: World Clock, Alarms, Timers and Stopwatch. Alarms and timers are documents (.alarm /
// .timer text files in Home/Clock, see lib/clock-store.js) so Files, search and Companion see
// them; timers keep running when no Clock window is open (one module-level ticker). The window
// shows the current view big (analog faces drawn in SVG); every tool lives in the inspector.
import { h, toast, formatDate } from '../core/util.js';
import { icon } from '../core/icons.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { load, save } from '../core/storage.js';
import { nodesToPayload } from '../core/payload.js';
import { selectable } from './lib/selection.js';
import {
  DAYS, folder, alarms, timers, parseAlarm, parseTimer, alarmText, timerText, createAlarm, createTimer, updateAlarm, updateTimer,
  startTimer, pauseTimer, resetTimer, toggleTimer, timeLeft, nextRing, repeatLabel, fmtDur, parseDur, clockPrefs, chime,
} from './lib/clock-store.js';

const SVG = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

// ------------------------------------------------------------------ cities
export const CITY_CATALOG = [
  ['Lisbon', 'Europe/Lisbon'], ['Porto', 'Europe/Lisbon'], ['Stockholm', 'Europe/Stockholm'], ['Berlin', 'Europe/Berlin'],
  ['Tokyo', 'Asia/Tokyo'], ['New York', 'America/New_York'], ['London', 'Europe/London'], ['Paris', 'Europe/Paris'],
  ['Madrid', 'Europe/Madrid'], ['Rome', 'Europe/Rome'], ['Athens', 'Europe/Athens'], ['Helsinki', 'Europe/Helsinki'],
  ['Reykjavík', 'Atlantic/Reykjavik'], ['São Paulo', 'America/Sao_Paulo'], ['Mexico City', 'America/Mexico_City'],
  ['Chicago', 'America/Chicago'], ['Denver', 'America/Denver'], ['San Francisco', 'America/Los_Angeles'], ['Honolulu', 'Pacific/Honolulu'],
  ['Dubai', 'Asia/Dubai'], ['Mumbai', 'Asia/Kolkata'], ['Singapore', 'Asia/Singapore'], ['Hong Kong', 'Asia/Hong_Kong'],
  ['Seoul', 'Asia/Seoul'], ['Sydney', 'Australia/Sydney'], ['Auckland', 'Pacific/Auckland'], ['Cairo', 'Africa/Cairo'], ['Nairobi', 'Africa/Nairobi'],
];
const DEFAULT_CITIES = ['Lisbon', 'Stockholm', 'Berlin', 'Tokyo', 'New York', 'Porto'];
let cities = load('clock-cities', null) || DEFAULT_CITIES.map(n => ({ id: 'c-' + n.toLowerCase().replace(/\W+/g, ''), name: n, tz: CITY_CATALOG.find(c => c[0] === n)[1] }));
const saveCities = () => { save('clock-cities', cities); bus.emit('clock:cities'); };
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const fmts = new Map();
function partsIn(tz, t = Date.now()) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  const o = {};
  for (const p of fmts.get(tz).formatToParts(t)) o[p.type] = +p.value || p.value;
  return { y: o.year, mo: o.month, d: o.day, h: o.hour % 24, m: o.minute, s: o.second };
}
/** Minutes the zone is ahead of UTC. */
function offsetOf(tz, t = Date.now()) {
  const p = partsIn(tz, t);
  return Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.m, p.s) - Math.floor(t / 1000) * 1000) / 60000);
}
function relLabel(tz) {
  const diff = offsetOf(tz) - offsetOf(LOCAL_TZ);
  const a = partsIn(tz), b = partsIn(LOCAL_TZ);
  const day = a.d === b.d ? 'Today' : (Date.UTC(a.y, a.mo - 1, a.d) > Date.UTC(b.y, b.mo - 1, b.d) ? 'Tomorrow' : 'Yesterday');
  if (!diff) return `${day}, same time`;
  const hh = Math.trunc(Math.abs(diff) / 60), mm = Math.abs(diff) % 60;
  return `${day}, ${diff > 0 ? '+' : '−'}${hh}${mm ? ':' + String(mm).padStart(2, '0') : ''} h`;
}
const hhmm = (p, h24 = clockPrefs.get('h24') ?? true) => h24 ? `${String(p.h).padStart(2, '0')}:${String(p.m).padStart(2, '0')}` : `${(p.h % 12) || 12}:${String(p.m).padStart(2, '0')} ${p.h < 12 ? 'AM' : 'PM'}`;

// ------------------------------------------------------------------ an analog face
function analogFace({ stopwatch = false } = {}) {
  const svg = s('svg', { viewBox: '0 0 100 100', class: 'ck-face' + (stopwatch ? ' sw' : '') });
  svg.append(s('circle', { cx: 50, cy: 50, r: 48, class: 'ck-dial' }));
  const ticks = s('g', { class: 'ck-ticks' });
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0;
    ticks.append(s('line', { x1: 50, y1: 4.5, x2: 50, y2: major ? 10.5 : 7.5, class: major ? 'maj' : 'min', transform: `rotate(${i * 6} 50 50)` }));
  }
  svg.append(ticks);
  const nums = s('g', { class: 'ck-nums' });
  (stopwatch ? [60, 15, 30, 45] : [12, 3, 6, 9]).forEach((n, i) => {
    const a = (i * 90 - 90) * Math.PI / 180;
    const t = s('text', { x: 50 + Math.cos(a) * 32, y: 50 + Math.sin(a) * 32 + 4.2, 'text-anchor': 'middle' });
    t.textContent = n;
    nums.append(t);
  });
  svg.append(nums);
  const hand = (cls, len, w, tail = 6) => { const g = s('g', { class: 'ck-hand ' + cls }); g.append(s('line', { x1: 50, y1: 50 + tail, x2: 50, y2: 50 - len, 'stroke-width': w })); svg.append(g); return g; };
  const hr = stopwatch ? null : hand('hr', 24, 3.6, 4);
  const mn = hand('mn', stopwatch ? 0 : 36, 2.6, 4);
  const sc = hand('sc', 40, 1.1, 10);
  svg.append(s('circle', { cx: 50, cy: 50, r: 2.4, class: 'ck-pin' }));
  return {
    el: svg,
    set(hh, mm, ss) {
      hr?.setAttribute('transform', `rotate(${(hh % 12) * 30 + mm * 0.5} 50 50)`);
      mn.setAttribute('transform', `rotate(${mm * 6 + ss * 0.1} 50 50)`);
      sc.setAttribute('transform', `rotate(${ss * 6} 50 50)`);
    },
    setStopwatch(ms) { sc.setAttribute('transform', `rotate(${(ms / 1000) * 6} 50 50)`); mn.setAttribute('transform', `rotate(${(ms / 60000) * 6} 50 50)`); },
  };
}

// ------------------------------------------------------------------ stopwatch (module state)
const sw = Object.assign({ running: false, start: 0, acc: 0, laps: [] }, load('clock-stopwatch', {}));
const swSave = () => { save('clock-stopwatch', sw); bus.emit('clock:sw'); };
const swElapsed = () => sw.acc + (sw.running ? Date.now() - sw.start : 0);
const swToggle = () => { if (sw.running) { sw.acc += Date.now() - sw.start; sw.running = false; } else { sw.start = Date.now(); sw.running = true; } swSave(); };
const swLap = () => { if (!sw.running) return; sw.laps.unshift(swElapsed()); swSave(); };
const swReset = () => { Object.assign(sw, { running: false, start: 0, acc: 0, laps: [] }); swSave(); };

const VIEWS = [
  { value: 'world', label: 'World', icon: 'globe', title: 'World Clock' },
  { value: 'alarms', label: 'Alarms', icon: 'clock', title: 'Alarms' },
  { value: 'timers', label: 'Timers', icon: 'timer', title: 'Timers' },
  { value: 'stopwatch', label: 'Stopwatch', icon: 'history', title: 'Stopwatch' },
];
const PRESETS = [[60, '1 min', '1m'], [180, '3 min', '3m'], [300, '5 min', '5m'], [600, '10 min', '10m'], [900, '15 min', '15m'], [1500, '25 min', '25m']];

class Clock {
  mount(el, params, ctx) {
    this.ctx = ctx;
    folder();
    this.view = VIEWS.some(v => v.value === params.view) ? params.view : 'world';
    const n = vfs.get(params.id);
    if (n?.kind === 'alarm') this.view = 'alarms';
    if (n?.kind === 'timer') this.view = 'timers';
    this.content = h('div', { class: 'ck-content', tabindex: -1 });
    this.root = h('div', { class: 'ck' }, this.content);
    el.append(this.root);
    this.sel = selectable(this.content, {
      item: '.ck-item',
      onChange: () => this.emit(),
      payload: ids => { const ns = ids.map(id => vfs.get(id)).filter(Boolean); return ns.length ? nodesToPayload(ns) : null; },
    });
    this.content.addEventListener('keydown', e => {
      if (e.target !== this.content) return;
      if (e.key === ' ' && this.view === 'stopwatch') { e.preventDefault(); swToggle(); }
      if ((e.key === 'Backspace' || e.key === 'Delete') && this.sel.ids().length) { e.preventDefault(); this.deleteSel(); }
    });
    this.off = [
      bus.on('clock:tick', () => this.tick()),
      bus.on('clock:cities', () => this.render()),
      bus.on('clock:sw', () => { if (this.view === 'stopwatch') this.render(); }),
      bus.on('clock:prefs', () => { this.render(); }),
      bus.on('vfs', ev => {
        if (this.view !== 'alarms' && this.view !== 'timers') return;
        const k = this.view === 'alarms' ? 'alarm' : 'timer';
        const node = vfs.get(ev.id);
        if (ev.type === 'remove' || ev.type === 'reset' || node?.kind === k) this.render();
      }),
    ];
    this.render();
    if (n && (n.kind === 'alarm' || n.kind === 'timer')) this.sel.set([n.id]);
  }
  unmount() { this.off.forEach(f => f()); cancelAnimationFrame(this.raf); }
  focus() { this.content.focus({ preventScroll: true }); }
  serialize() { return { view: this.view, id: this.document() || undefined }; }
  emit() { this.ctx.emit('selectionchange', { view: this.view, sel: this.sel.ids() }); }

  // shared hooks
  document() { const ids = this.selectedNodes(); return ids.length === 1 ? ids[0] : null; }
  selectedNodes() { return this.view === 'alarms' || this.view === 'timers' ? this.sel.ids().filter(id => vfs.get(id)) : []; }

  setView(v) {
    if (v === this.view) return;
    this.view = v;
    this.sel.clear(false);
    this.render();
    this.content.scrollTop = 0;
    this.ctx.persist();
  }

  // ------------------------------------------------------------------ rendering
  render() {
    const v = VIEWS.find(x => x.value === this.view);
    this.ctx.setTitle(v.title);
    this.root.dataset.view = this.view;
    cancelAnimationFrame(this.raf);
    this.live = [];
    const body = this['render_' + this.view]();
    this.content.replaceChildren(body);
    this.sel.sync();
    this.tick();
    this.emit();
  }
  render_world() {
    const list = [{ id: 'local', name: 'Here', tz: LOCAL_TZ, local: true }, ...cities];
    return h('div', { class: 'ck-grid world' }, list.map(c => {
      const face = analogFace();
      const time = h('div', { class: 'ck-digital' }), rel = h('div', { class: 'ck-sub' });
      const card = h('div', { class: 'ck-item ck-city' + (c.local ? ' local' : ''), dataset: { id: c.id }, title: c.tz },
        h('div', { class: 'ck-face-wrap' }, face.el), h('div', { class: 'ck-name' }, c.local ? `Here · ${c.tz.split('/').pop().replace(/_/g, ' ')}` : c.name), time, rel);
      this.live.push(() => {
        const p = partsIn(c.tz);
        face.set(p.h, p.m, p.s);
        time.textContent = hhmm(p);
        rel.textContent = c.local ? 'Local time' : relLabel(c.tz);
        card.classList.toggle('night', p.h < 6 || p.h >= 19);
      });
      return card;
    }));
  }
  render_alarms() {
    const list = alarms();
    if (!list.length) return this.emptyState('clock', 'No alarms', 'Add one with + in the inspector (Alt+N).');
    return h('div', { class: 'ck-list' }, list.map(n => {
      const a = parseAlarm(n.content);
      const tog = h('button', { class: 'toggle', role: 'switch', 'aria-checked': String(a.enabled), 'aria-label': 'Enabled', 'data-nosel': '' });
      tog.addEventListener('click', e => { e.stopPropagation(); updateAlarm(n.id, { enabled: !a.enabled }); });
      const nx = nextRing(a);
      return h('div', { class: 'ck-item ck-alarm' + (a.enabled ? '' : ' off'), dataset: { id: n.id } },
        h('div', { class: 'ck-alarm-time' }, hhmm({ h: +a.time.slice(0, 2), m: +a.time.slice(3) })),
        h('div', { class: 'ck-alarm-tx' }, h('div', { class: 'ck-name' }, a.label),
          h('div', { class: 'ck-sub' }, repeatLabel(a.repeat) + (nx ? ' · rings ' + ringsIn(nx) : ''))),
        tog);
    }));
  }
  render_timers() {
    const list = timers();
    if (!list.length) return this.emptyState('timer', 'No timers', 'Start one from the inspector.');
    return h('div', { class: 'ck-grid timers' }, list.map(n => {
      const C = 2 * Math.PI * 44;
      const ring = s('circle', { cx: 50, cy: 50, r: 44, class: 'ck-ring-fg', 'stroke-dasharray': C.toFixed(2) });
      const svg = s('svg', { viewBox: '0 0 100 100', class: 'ck-ring' });
      svg.append(s('circle', { cx: 50, cy: 50, r: 44, class: 'ck-ring-bg' }), ring);
      const left = h('div', { class: 'ck-left' }), tot = h('div', { class: 'ck-sub' });
      const play = h('button', { class: 'ck-round play', 'data-nosel': '', title: 'Start' });
      const reset = h('button', { class: 'ck-round', 'data-nosel': '', title: 'Reset' }, icon('rotate-ccw', 16));
      play.addEventListener('click', e => { e.stopPropagation(); toggleTimer(n.id); });
      reset.addEventListener('click', e => { e.stopPropagation(); resetTimer(n.id); });
      const card = h('div', { class: 'ck-item ck-timer', dataset: { id: n.id } },
        h('div', { class: 'ck-ring-wrap' }, svg, h('div', { class: 'ck-ring-tx' }, left, tot)),
        h('div', { class: 'ck-name' }, parseTimer(n.content).label),
        h('div', { class: 'ck-timer-btns' }, reset, play));
      let lastState = '';
      this.live.push(() => {
        const t = parseTimer(vfs.get(n.id)?.content);
        const l = timeLeft(t);
        left.textContent = fmtDur(Math.ceil(l - 0.001));
        tot.textContent = t.state === 'running' ? 'ends ' + new Date(t.ends).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : t.state === 'paused' ? 'paused' : fmtDur(t.duration);
        ring.setAttribute('stroke-dashoffset', (C * (1 - l / t.duration)).toFixed(2));
        if (lastState !== t.state) {
          lastState = t.state;
          card.dataset.state = t.state;
          play.replaceChildren(icon(t.state === 'running' ? 'pause' : 'play', 16));
          play.title = t.state === 'running' ? 'Pause' : 'Start';
        }
      });
      return card;
    }));
  }
  render_stopwatch() {
    const face = analogFace({ stopwatch: true });
    const dig = h('div', { class: 'ck-sw-digital' });
    face.el.addEventListener('click', () => swToggle());
    const laps = sw.laps.map((t, i) => {
      const prev = sw.laps[i + 1] || 0;
      return h('div', { class: 'ck-lap' }, h('span', null, `Lap ${sw.laps.length - i}`), h('span', null, fmtDur((t - prev) / 1000, { tenths: true })), h('span', { class: 'ck-sub' }, fmtDur(t / 1000, { tenths: true })));
    });
    const curLap = h('span');
    const wrap = h('div', { class: 'ck-sw' },
      h('div', { class: 'ck-sw-face', title: sw.running ? 'Click to stop (Space)' : 'Click to start (Space)' }, face.el),
      dig,
      sw.laps.length || sw.running ? h('div', { class: 'ck-laps' }, sw.running ? h('div', { class: 'ck-lap cur' }, h('span', null, `Lap ${sw.laps.length + 1}`), curLap, h('span')) : null, laps) : h('div', { class: 'ck-sub ck-hint' }, 'Space or a click on the dial starts and stops.'));
    const draw = () => {
      const ms = swElapsed();
      face.setStopwatch(ms);
      dig.textContent = fmtDur(ms / 1000, { tenths: true });
      curLap.textContent = fmtDur((ms - (sw.laps[0] || 0)) / 1000, { tenths: true });
    };
    this.live.push(draw);
    if (sw.running) {
      const loop = () => { draw(); this.raf = requestAnimationFrame(loop); };
      this.raf = requestAnimationFrame(loop);
    }
    return wrap;
  }
  emptyState(ic, title, sub) {
    return h('div', { class: 'ck-empty' }, icon(ic, 40, 1.4), h('div', null, title), h('small', null, sub));
  }
  tick() { for (const f of this.live || []) f(); if (this.view === 'alarms' && this.ctx.isActive()) { /* labels refresh on render */ } }

  // ------------------------------------------------------------------ actions
  async newAlarm() {
    this.setView('alarms');
    const time = h('input', { class: 'field', type: 'time', value: '07:30', 'aria-label': 'Time' });
    const label = h('input', { class: 'field field-full', type: 'text', value: '', placeholder: 'Label', spellcheck: false, 'aria-label': 'Label' });
    const days = new Set();
    const dayBtns = DAYS.map(d => { const b = h('button', { class: 'ck-day', type: 'button' }, d.slice(0, 2)); b.addEventListener('click', () => { days.has(d) ? days.delete(d) : days.add(d); b.classList.toggle('on', days.has(d)); }); return b; });
    const r = await this.ctx.sheet({ title: 'New Alarm', content: h('div', { class: 'ck-sheet' }, time, label, h('div', { class: 'ck-days' }, dayBtns)),
      buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: 'Add', primary: true, value: () => ({ time: time.value || '07:30', label: label.value.trim() || 'Alarm' }) }] });
    if (!r) return;
    const n = createAlarm({ ...r, repeat: [...days] });
    this.sel.set([n.id]);
  }
  async newTimer(preset) {
    this.setView('timers');
    if (preset) { const n = createTimer({ duration: preset[0], label: preset[1], start: true }); this.sel.set([n.id]); return; }
    const dur = h('input', { class: 'field', type: 'text', value: '5:00', placeholder: 'mm:ss', spellcheck: false, 'aria-label': 'Duration' });
    const label = h('input', { class: 'field field-full', type: 'text', value: '', placeholder: 'Label', spellcheck: false, 'aria-label': 'Label' });
    const r = await this.ctx.sheet({ title: 'New Timer', message: 'Duration as minutes:seconds (or h:mm:ss).', content: h('div', { class: 'ck-sheet' }, dur, label),
      buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: 'Start', primary: true, value: () => ({ duration: parseDur(dur.value) || 300, label: label.value.trim() || 'Timer' }) }] });
    if (!r) return;
    const n = createTimer({ ...r, start: true });
    this.sel.set([n.id]);
  }
  async addCity() {
    this.setView('world');
    const have = new Set(cities.map(c => c.name));
    const sel = h('select', { class: 'field field-full', 'aria-label': 'City' }, CITY_CATALOG.filter(c => !have.has(c[0])).map(c => h('option', { value: c[0] }, `${c[0]} — ${c[1].replace(/_/g, ' ')}`)));
    const r = await this.ctx.sheet({ title: 'Add City', content: sel, buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: 'Add', primary: true, value: () => sel.value }] });
    const c = CITY_CATALOG.find(x => x[0] === r);
    if (!c) return;
    const id = 'c-' + c[0].toLowerCase().replace(/\W+/g, '') + '-' + Date.now().toString(36).slice(-3);
    cities.push({ id, name: c[0], tz: c[1] });
    saveCities();
    this.sel.set([id]);
  }
  removeCities(ids) {
    const before = cities.slice();
    cities = cities.filter(c => !ids.includes(c.id));
    if (cities.length === before.length) return;
    saveCities();
    toast(ids.length === 1 ? `Removed ${before.find(c => c.id === ids[0])?.name}` : `Removed ${ids.length} cities`, { undo: () => { cities = before; saveCities(); } });
  }
  moveCity(id, dir) {
    const i = cities.findIndex(c => c.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= cities.length) return;
    [cities[i], cities[j]] = [cities[j], cities[i]];
    saveCities();
    this.sel.set([id]);
  }
  /** Delete documents at once; Undo puts them back. */
  deleteNodes(ids) {
    const ns = ids.map(id => vfs.get(id)).filter(Boolean);
    if (!ns.length) return;
    const saved = ns.map(n => ({ parent: n.parent, name: n.name, kind: n.kind, content: n.content }));
    ns.forEach(n => vfs.remove(n.id));
    toast(ns.length === 1 ? `Deleted “${saved[0].name.replace(/\.\w+$/, '')}”` : `Deleted ${ns.length} items`, {
      undo: () => { const made = saved.map(x => vfs.create(vfs.get(x.parent) ? x.parent : folder().id, x.name, { kind: x.kind, content: x.content })); this.sel.set(made.map(m => m.id)); },
    });
  }
  deleteSel() {
    const ids = this.sel.ids();
    if (this.view === 'world') this.removeCities(ids.filter(id => id !== 'local'));
    else this.deleteNodes(ids);
  }
  duplicate(id) {
    const n = vfs.get(id);
    if (!n) return;
    const c = n.kind === 'timer' ? vfs.create(n.parent, n.name, { kind: 'timer', content: timerText({ ...parseTimer(n.content), state: 'idle', ends: null, left: null }) })
      : vfs.create(n.parent, n.name, { kind: n.kind, content: n.content });
    this.sel.set([c.id]);
  }
  async rename(id) {
    const n = vfs.get(id);
    if (!n) return;
    const cur = n.kind === 'alarm' ? parseAlarm(n.content).label : parseTimer(n.content).label;
    const v = await this.ctx.prompt({ title: 'Rename', label: 'Label', value: cur, ok: 'Rename' });
    if (!v) return;
    n.kind === 'alarm' ? updateAlarm(id, { label: v }) : updateTimer(id, { label: v });
  }

  // ------------------------------------------------------------------ menus
  getMenu() {
    const one = this.document();
    const ids = this.sel.ids();
    return [
      { title: 'File', items: [
        { label: 'New Alarm…', icon: 'clock', shortcut: this.view === 'alarms' ? 'Alt+N' : undefined, action: () => this.newAlarm() },
        { label: 'New Timer…', icon: 'timer', shortcut: this.view === 'alarms' ? undefined : 'Alt+N', action: () => this.newTimer() },
        { label: 'Add City…', icon: 'globe', action: () => this.addCity() },
        { label: 'New Window', icon: 'plus', action: () => this.ctx.open('clock', { view: this.view }) },
        '-',
        { label: 'Rename…', icon: 'pencil', disabled: !one, action: () => this.rename(one) },
        { label: 'Duplicate', icon: 'copy', disabled: !one, action: () => this.duplicate(one) },
        { label: 'Show in Files', icon: 'folder', action: () => one ? this.ctx.reveal(one) : this.ctx.open('files', { id: folder().id }) },
        '-',
        { label: this.view === 'world' ? 'Remove City' : 'Delete', icon: 'trash', disabled: !ids.filter(i => i !== 'local').length, action: () => this.deleteSel() },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', action: () => this.sel.set([...this.content.querySelectorAll('.ck-item')].map(e => e.dataset.id)) },
      ] },
      { title: 'View', items: VIEWS.map((v, i) => ({ label: v.title, icon: v.icon, shortcut: `Mod+${i + 1}`, checked: this.view === v.value, action: () => this.setView(v.value) })) },
      { title: 'Stopwatch', items: [
        { label: sw.running ? 'Stop' : 'Start', icon: sw.running ? 'pause' : 'play', action: () => { this.setView('stopwatch'); swToggle(); } },
        { label: 'Lap', icon: 'flag', disabled: !sw.running, action: swLap },
        { label: 'Reset', icon: 'rotate-ccw', disabled: sw.running || !swElapsed(), action: swReset },
      ] },
    ];
  }
  getContextMenu(e) {
    const el = e.target.closest('.ck-item');
    if (el) {
      this.sel.ensure(el.dataset.id);
      const ids = this.sel.ids();
      if (this.view === 'world') {
        const rm = ids.filter(i => i !== 'local');
        return [
          ids.length === 1 && rm.length ? { label: 'Move Left', icon: 'arrow-left', action: () => this.moveCity(rm[0], -1) } : null,
          ids.length === 1 && rm.length ? { label: 'Move Right', icon: 'arrow-right', action: () => this.moveCity(rm[0], 1) } : null,
          rm.length ? { label: rm.length > 1 ? `Remove ${rm.length} Cities` : 'Remove City', icon: 'trash', danger: true, action: () => this.removeCities(rm) } : null,
          !rm.length ? { label: 'Add City…', icon: 'globe', action: () => this.addCity() } : null,
        ].filter(Boolean);
      }
      const ns = ids.map(id => vfs.get(id)).filter(Boolean);
      const multi = ns.length > 1;
      const items = multi ? [{ header: `${ns.length} Items` }] : [];
      if (this.view === 'alarms') {
        const allOn = ns.every(n => parseAlarm(n.content).enabled);
        items.push({ label: allOn ? 'Turn Off' : 'Turn On', icon: 'clock', action: () => ns.forEach(n => updateAlarm(n.id, { enabled: !allOn })) });
      } else {
        const anyRun = ns.some(n => parseTimer(n.content).state === 'running');
        items.push({ label: anyRun ? 'Pause' : 'Start', icon: anyRun ? 'pause' : 'play', action: () => ns.forEach(n => anyRun ? pauseTimer(n.id) : startTimer(n.id)) },
          { label: 'Reset', icon: 'rotate-ccw', action: () => ns.forEach(n => resetTimer(n.id)) });
      }
      if (!multi) items.push('-', { label: 'Rename…', icon: 'pencil', action: () => this.rename(ns[0].id) }, { label: 'Duplicate', icon: 'copy', action: () => this.duplicate(ns[0].id) }, { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(ns[0].id) });
      items.push('-', { label: 'Delete', icon: 'trash', danger: true, action: () => this.deleteNodes(ns.map(n => n.id)) });
      return items;
    }
    return [
      this.view === 'world' ? { label: 'Add City…', icon: 'globe', action: () => this.addCity() } : null,
      this.view === 'alarms' ? { label: 'New Alarm…', icon: 'clock', action: () => this.newAlarm() } : null,
      this.view === 'timers' ? { label: 'New Timer…', icon: 'timer', action: () => this.newTimer() } : null,
      this.view === 'stopwatch' ? { label: sw.running ? 'Stop' : 'Start', icon: sw.running ? 'pause' : 'play', action: swToggle } : null,
      '-',
      ...VIEWS.map(v => ({ label: v.title, icon: v.icon, checked: this.view === v.value, action: () => this.setView(v.value) })),
    ].filter(Boolean);
  }

  // ------------------------------------------------------------------ inspector
  getInspector() {
    const add = { world: { title: 'Add City…', fn: () => this.addCity() }, alarms: { title: 'New Alarm (Alt+N)', fn: () => this.newAlarm() }, timers: { title: 'New Timer (Alt+N)', fn: () => this.newTimer() } }[this.view];
    const nav = [{ type: 'segmented', id: 'view', value: this.view, iconsOnly: true, options: VIEWS.map(v => ({ value: v.value, label: v.label, icon: v.icon, title: v.title })), onChange: v => this.setView(v) }];
    if (this.view === 'timers') nav.push({ type: 'buttons', id: 'presets', label: 'Quick start', grow: true, buttons: PRESETS.map(p => ({ label: p[2], title: `Start a ${p[1]} timer`, action: () => this.newTimer(p) })) });
    if (this.view === 'stopwatch') nav.push({ type: 'buttons', id: 'swbtns', grow: true, buttons: [
      { label: sw.running ? 'Stop' : 'Start', icon: sw.running ? 'pause' : 'play', primary: !sw.running, action: swToggle },
      { label: 'Lap', icon: 'flag', disabled: !sw.running, action: swLap },
      { label: 'Reset', icon: 'rotate-ccw', disabled: sw.running || !swElapsed(), action: swReset },
    ] });
    const sections = [{ title: 'Clock', action: add ? { icon: 'plus', title: add.title, action: add.fn } : null, fields: nav }];
    const ids = this.sel.ids();
    if (this.view === 'world') this.inspWorld(sections, ids);
    if (this.view === 'alarms') this.inspAlarms(sections, ids);
    if (this.view === 'timers') this.inspTimers(sections, ids);
    if (this.view === 'stopwatch') sections.push({ title: 'Laps', collapsed: true, fields: [{ type: 'info', id: 'lapinfo', rows: [['Laps', sw.laps.length], ['Fastest', sw.laps.length ? fmtDur(Math.min(...sw.laps.map((t, i) => t - (sw.laps[i + 1] || 0))) / 1000, { tenths: true }) : '—']] }] });
    const one = this.document();
    if (one) {
      const n = vfs.get(one);
      sections.push({ title: 'Info', collapsed: true, fields: [
        { type: 'info', id: 'finfo', rows: [['File', n.name], ['Created', formatDate(n.created)], ['Modified', formatDate(n.modified)]] },
        { type: 'buttons', id: 'reveal', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(one) }] },
      ] });
    }
    sections.push({ title: 'Settings', collapsed: true, fields: [
      { type: 'toggle', id: 'sound', label: 'Play a chime', value: clockPrefs.get('sound'), onChange: v => { clockPrefs.set('sound', v); if (v) chime(1); } },
      { type: 'toggle', id: 'h24', label: '24-hour time', value: clockPrefs.get('h24') ?? true, onChange: v => clockPrefs.set('h24', v) },
      { type: 'buttons', id: 'folder', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.open('files', { id: folder().id }) }] },
    ] });
    return { scope: 'clock', sections };
  }
  inspWorld(sections, ids) {
    const rm = ids.filter(i => i !== 'local');
    if (ids.length > 1) {
      sections.push({ title: `${ids.length} Selected`, fields: [{ type: 'buttons', id: 'rmall', grow: true, buttons: [{ label: 'Remove Cities', icon: 'trash', danger: true, disabled: !rm.length, action: () => this.removeCities(rm) }] }] });
      return;
    }
    const c = ids[0] === 'local' ? { name: 'Here', tz: LOCAL_TZ, local: true } : cities.find(x => x.id === ids[0]);
    if (!c) return;
    const off = offsetOf(c.tz);
    sections.push({ title: 'City', fields: [
      { type: 'info', id: 'cinfo', rows: [['City', c.local ? c.tz.split('/').pop().replace(/_/g, ' ') : c.name], ['Time zone', c.tz.replace(/_/g, ' ')], ['UTC offset', `UTC${off >= 0 ? '+' : '−'}${Math.floor(Math.abs(off) / 60)}${Math.abs(off) % 60 ? ':' + String(Math.abs(off) % 60).padStart(2, '0') : ''}`]] },
      c.local ? { type: 'note', id: 'lnote', text: 'Your own time zone, from the browser.' } : { type: 'buttons', id: 'cacts', grow: true, buttons: [
        { icon: 'arrow-left', title: 'Move Left', action: () => this.moveCity(c.id, -1) },
        { icon: 'arrow-right', title: 'Move Right', action: () => this.moveCity(c.id, 1) },
        { label: 'Weather', icon: 'sun', action: () => this.ctx.open('weather', { city: c.name }) },
        { icon: 'trash', title: 'Remove City', danger: true, action: () => this.removeCities([c.id]) },
      ] },
    ] });
  }
  inspAlarms(sections, ids) {
    const ns = ids.map(id => vfs.get(id)).filter(Boolean);
    if (ns.length > 1) {
      sections.push({ title: `${ns.length} Selected`, fields: [{ type: 'buttons', id: 'bulk', grow: true, buttons: [
        { label: 'Turn On', action: () => ns.forEach(n => updateAlarm(n.id, { enabled: true })) },
        { label: 'Turn Off', action: () => ns.forEach(n => updateAlarm(n.id, { enabled: false })) },
        { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteNodes(ids) },
      ] }] });
      return;
    }
    const n = ns[0];
    if (!n) return;
    const a = parseAlarm(n.content);
    sections.push({ title: 'Alarm', fields: [
      { type: 'time', id: 'time', label: 'Time', value: a.time, onChange: v => updateAlarm(n.id, { time: v }) },
      { type: 'text', id: 'label', label: 'Label', value: a.label, onChange: v => v.trim() && updateAlarm(n.id, { label: v.trim() }) },
      { type: 'buttons', id: 'repeat', label: 'Repeat', grow: true, buttons: DAYS.map(d => ({ label: d.slice(0, 2), title: d, active: a.repeat.includes(d), action: () => {
        const cur = parseAlarm(vfs.get(n.id).content).repeat;
        updateAlarm(n.id, { repeat: cur.includes(d) ? cur.filter(x => x !== d) : [...cur, d] });
      } })) },
      { type: 'toggle', id: 'enabled', label: 'On', value: a.enabled, onChange: v => updateAlarm(n.id, { enabled: v }) },
      { type: 'note', id: 'next', text: a.enabled ? `Rings ${ringsIn(nextRing(a))} (${repeatLabel(a.repeat).toLowerCase()}).` : 'Off.' },
      { type: 'buttons', id: 'acts', grow: true, buttons: [
        { label: 'Duplicate', icon: 'copy', action: () => this.duplicate(n.id) },
        { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteNodes([n.id]) },
      ] },
    ] });
  }
  inspTimers(sections, ids) {
    const ns = ids.map(id => vfs.get(id)).filter(Boolean);
    if (ns.length > 1) {
      sections.push({ title: `${ns.length} Selected`, fields: [{ type: 'buttons', id: 'bulk', grow: true, buttons: [
        { label: 'Start', icon: 'play', action: () => ns.forEach(n => parseTimer(n.content).state !== 'running' && startTimer(n.id)) },
        { label: 'Pause', icon: 'pause', action: () => ns.forEach(n => pauseTimer(n.id)) },
        { icon: 'rotate-ccw', title: 'Reset', action: () => ns.forEach(n => resetTimer(n.id)) },
        { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteNodes(ids) },
      ] }] });
      return;
    }
    const n = ns[0];
    if (!n) return;
    const t = parseTimer(n.content);
    sections.push({ title: 'Timer', fields: [
      { type: 'text', id: 'label', label: 'Label', value: t.label, onChange: v => v.trim() && updateTimer(n.id, { label: v.trim() }) },
      { type: 'text', id: 'dur', label: 'Duration (mm:ss)', value: fmtDur(t.duration), onChange: v => { const d = parseDur(v); if (d > 0) updateTimer(n.id, { duration: d, state: 'idle', ends: null, left: null }); } },
      { type: 'buttons', id: 'acts', grow: true, buttons: [
        { label: t.state === 'running' ? 'Pause' : t.state === 'paused' ? 'Resume' : 'Start', icon: t.state === 'running' ? 'pause' : 'play', primary: t.state !== 'running', action: () => toggleTimer(n.id) },
        { icon: 'rotate-ccw', title: 'Reset', disabled: t.state === 'idle', action: () => resetTimer(n.id) },
        { icon: 'copy', title: 'Duplicate', action: () => this.duplicate(n.id) },
        { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteNodes([n.id]) },
      ] },
    ] });
  }
}

function ringsIn(t) {
  if (!t) return '';
  const m = Math.round((t - Date.now()) / 60000);
  if (m < 60) return `in ${m} min`;
  if (m < 24 * 60) return `in ${Math.floor(m / 60)} h ${m % 60} min`;
  return new Date(t).toLocaleDateString(undefined, { weekday: 'long' }) + ' at ' + new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export default {
  id: 'clock', name: 'Clock', icon: 'clock', description: 'World clock, alarms, timers and a stopwatch', keywords: 'time alarm timer stopwatch world zone countdown',
  defaultSize: { w: 760, h: 560 },
  iconSpec: {
    color: '#343a40',
    glyph: c => `<circle cx="16" cy="16" r="9.6" fill="#f8f9fa"/>`
      + `<g stroke="${c}" stroke-linecap="round"><path d="M16 9.2v1.4M16 21.4v1.4M9.2 16h1.4M21.4 16h1.4" stroke-width="1.2" opacity=".55"/>`
      + `<path d="M16 16V11.4" stroke-width="2"/><path d="M16 16l3.6 2.2" stroke-width="2"/></g>`
      + `<path d="M16 16l-3.8-3.4" stroke="#fa5252" stroke-width=".9" stroke-linecap="round"/><circle cx="16" cy="16" r="1.3" fill="#fa5252"/>`,
  },
  create: () => new Clock(),
};
