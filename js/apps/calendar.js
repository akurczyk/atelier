// Calendar: the window is the calendar itself (day, week, month or year). Drag in the time grid
// to create an event, drag events to move them, drag their bottom edge to change the end.
// Click / Mod-click / Shift-click select events; Mod- or Shift-drag on empty grid (or any drag
// on empty month cells) draws a selection rectangle. Repeating events are one .ics file with an
// RRULE: changing one occurrence asks "This Event / All Events" (This Event = an EXDATE in the
// series plus a new single event). Everything else — the month navigator, Today, the view, the
// selected event's details, repeat, alert, travel time, invitees, calendars and view options —
// lives in the inspector.
import { h, toast, clamp, modDown } from '../core/util.js';
import { icon } from '../core/icons.js';
import { isoDate, isoLocal, parseLocal, sameDay } from './lib/store.js';
import {
  view, calendars, calOf as calOfStore, events, eventById, eventOf, birthdays, tasks, expand, onChange, defaultCal, createEvent, updateEvent,
  createCalendar, setCalendar, describeRule, sendInvitations, ALERTS, FOLDER,
} from './lib/calstore.js';
import { sortedContacts, avatarOf, byEmail } from './lib/people.js';
import { vfs } from '../core/vfs.js';
import { COLORS } from '../core/colors.js';

const DAY = 864e5;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayOf = s => parseLocal(s.slice(0, 10));
const mins = s => { const d = parseLocal(s); return d.getHours() * 60 + d.getMinutes(); };
const atMin = (date, m) => isoLocal(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, m));
const fmtTime = m => { const d = new Date(2000, 0, 1, 0, m); return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };
const shiftDays = (s, n) => { const d = parseLocal(s); return isoLocal(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes())); };
const shiftMs = (s, ms) => isoLocal(new Date(parseLocal(s).getTime() + ms));
const fmtDur = m => (m >= 60 ? `${Math.floor(m / 60)} h` + (m % 60 ? ` ${m % 60} min` : '') : `${m} min`);
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const TRAVEL = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120];
const PART = { ACCEPTED: 'Accepted', DECLINED: 'Declined', TENTATIVE: 'Maybe', 'NEEDS-ACTION': 'No reply yet' };
const PART_ICON = { ACCEPTED: 'check', DECLINED: 'x', TENTATIVE: 'clock', 'NEEDS-ACTION': 'mail' };
/** Fields that make an event (no ids): for copies, duplicates and detached occurrences. */
const fieldsOf = e => ({ cal: e.cal, title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, notes: e.notes, alarms: [...(e.alarms || [])], travel: e.travel || 0, attendees: (e.attendees || []).map(a => ({ ...a })), extra: [...(e.extra || [])] });

let clip = null; // copied events: [fields], shared by all Calendar windows

// Events are .ics files in Home/Calendar/<Calendar>/ (see lib/calstore.js); view prefs are a small store.
const S = () => view.data;
const calOf = id => calOfStore(id);
const onDay = (e, day) => (e.allDay ? dayOf(e.start) <= day && day <= dayOf(e.end) : sameDay(parseLocal(e.start), day));
const overlaps = (e, from, to) => { const s = parseLocal(e.start), en = parseLocal(e.end).getTime() + (e.allDay ? DAY : 0); return s < to && Math.max(en, s.getTime() + 1) > from; };

/** Lay out overlapping timed events side by side: adds .lane and .lanes */
function lanes(list) {
  const sorted = [...list].sort((a, b) => mins(a.start) - mins(b.start) || mins(b.end) - mins(a.end));
  let cluster = [], end = -1;
  const out = [];
  const flush = () => { const n = Math.max(...cluster.map(x => x.lane)) + 1; cluster.forEach(x => { x.lanes = n; out.push(x); }); cluster = []; };
  for (const e of sorted) {
    const s = mins(e.start), en = Math.max(s + 15, mins(e.end) || 24 * 60);
    if (s >= end && cluster.length) flush();
    const used = new Set(cluster.filter(x => x.e2 > s).map(x => x.lane));
    let lane = 0; while (used.has(lane)) lane++;
    cluster.push({ e, lane, s, e2: en });
    end = Math.max(end, en);
  }
  if (cluster.length) flush();
  return out;
}

class Calendar {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.view = params.view || 'week';
    // params.id: an event file opened from Files (it may live outside Home/Calendar)
    const opened = params.id ? eventOf(vfs.get(params.id)) : null;
    if (opened && !opened.cal) this.extId = opened.id;
    const ev0 = !opened && params.event ? eventById(params.event) : null;
    this.date = opened ? dayOf(opened.start) : ev0 ? dayOf(ev0.start) : params.date ? dayOf(params.date) : new Date();
    this.date = new Date(this.date.getFullYear(), this.date.getMonth(), this.date.getDate());
    this.selId = opened ? opened.id : params.event || null;
    this.picked = new Set(this.selId ? [this.selId] : []);
    this.root = h('div', { class: 'cal', tabIndex: 0 });
    el.append(this.root);
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.off = [onChange(() => { if (this.selId && !this.sel) this.setSel([]); this.render(); })];
    this.render();
    this.scrollToMorning();
    this.tick = setInterval(() => this.placeNow(), 60_000);
  }
  unmount() { this.off.forEach(f => f()); clearInterval(this.tick); }
  focus() { this.root.focus({ preventScroll: true }); }
  serialize() { return { view: this.view, date: isoDate(this.date), event: this.selId, ...(this.extId ? { id: this.extId } : null) }; }
  get extra() { return this.extId ? eventOf(vfs.get(this.extId)) : null; }
  get hh() { return S().settings.hourH; }
  emit() { this.ctx.emit('selectionchange', { date: isoDate(this.date), view: this.view, sel: this.selId, n: this.picked.size }); }

  /** Visible events, occurrences, birthdays and tasks overlapping [from, to). */
  list(from, to) {
    const ex = this.extra, base = events();
    const evs = expand(from, to, ex && !base.some(e => e.id === ex.id) ? [...base, ex] : base);
    const more = [...birthdays(from.getFullYear(), to.getFullYear()), ...tasks()].filter(e => overlaps(e, from, to));
    return [...evs, ...more].filter(e => calOf(e.cal)?.visible !== false);
  }
  range() {
    const d = this.date;
    if (this.view === 'year') return [new Date(d.getFullYear(), 0, 1), new Date(d.getFullYear() + 1, 0, 1)];
    if (this.view === 'month') { const first = new Date(d.getFullYear(), d.getMonth(), 1), s = addDays(first, -((first.getDay() - S().settings.weekStart + 7) % 7)); return [s, addDays(s, 42)]; }
    const days = this.days(); return [days[0], addDays(days[days.length - 1], 1)];
  }
  visible() { const [a, b] = this.range(); return this.list(a, b); }
  find(id) {
    if (!id) return null;
    const [a, b] = this.range();
    return this.list(addDays(a, -40), addDays(b, 40)).find(e => e.id === id) || eventById(id);
  }
  get sel() { return this.find(this.selId); }
  get selection() { return [...this.picked].map(id => this.find(id)).filter(Boolean); }

  // ------------------------------------------------------------------ shared hooks
  /** The .ics file of the selected event (or the file this window was opened with). */
  document() { return this.sel?.file && vfs.get(this.sel.file) ? this.sel.file : this.extId || null; }
  selectedNodes() { return [...new Set(this.selection.map(e => e.file).filter(id => id && vfs.get(id)))]; }

  // ------------------------------------------------------------------ navigation
  days() {
    if (this.view === 'day') return [this.date];
    const ws = S().settings.weekStart;
    const start = addDays(this.date, -((this.date.getDay() - ws + 7) % 7));
    const all = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    return S().settings.weekends ? all : all.filter(d => d.getDay() % 6 !== 0);
  }
  go(date, view = this.view) {
    const keepScroll = this.view === view && (view === 'day' || view === 'week');
    this.date = date; this.view = view;
    this.render();
    if (!keepScroll) this.scrollToMorning();
    this.ctx.persist();
  }
  step(dir) {
    const d = this.date;
    if (this.view === 'year') this.go(new Date(d.getFullYear() + dir, d.getMonth(), 1));
    else if (this.view === 'month') this.go(new Date(d.getFullYear(), d.getMonth() + dir, 1));
    else this.go(addDays(d, dir * (this.view === 'week' ? 7 : 1)));
  }
  today() { const n = new Date(); this.go(new Date(n.getFullYear(), n.getMonth(), n.getDate())); }
  scrollToMorning() { requestAnimationFrame(() => { if (this.scroller) this.scroller.scrollTop = this.hh * 7.5; }); }
  /** Set the selection (ids); the last one is the primary selection shown in the inspector. */
  setSel(ids) {
    const prevFile = this.sel?.file;
    this.picked = new Set(ids);
    this.selId = ids.length ? ids[ids.length - 1] : null;
    if (this.sel?.file !== prevFile) this.scopeAll = null;
    this.root.querySelectorAll('.cev[data-id]').forEach(x => x.classList.toggle('sel', this.picked.has(x.dataset.id)));
    this.emit();
  }
  select(id) { this.setSel(id ? [id] : []); }
  /** Click on an event: plain selects it, Mod toggles, Shift adds. */
  pick(e, ev) {
    if (modDown(ev)) { const s = new Set(this.picked); s.has(e.id) ? s.delete(e.id) : s.add(e.id); this.setSel([...s].filter(x => x !== e.id).concat(s.has(e.id) ? [e.id] : [])); return; }
    if (ev.shiftKey) { this.setSel([...[...this.picked].filter(x => x !== e.id), e.id]); return; }
    if (!this.picked.has(e.id) || this.picked.size === 1) this.select(e.id);
    else { this.selId = e.id; this.emit(); }
  }
  onKey(e) {
    if (e.target !== this.root) return;
    const list = this.selection.filter(x => !x.readOnly);
    if ((e.key === 'Delete' || e.key === 'Backspace') && list.length) { e.preventDefault(); this.removeMany(list); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); this.step(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); this.step(1); }
    else if (e.key === 't' || e.key === 'T') this.today();
    else if (e.key === 'Escape') this.select(null);
  }

  // ------------------------------------------------------------------ rendering
  render() {
    this.root.className = 'cal cal-' + this.view;
    const d = this.date;
    const t = this.view === 'year' ? String(d.getFullYear())
      : this.view === 'month' ? d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
        : this.view === 'day' ? d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
          : (() => { const x = this.days(); const a = x[0], b = x[x.length - 1]; return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${b.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}` : `${a.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${b.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`; })();
    this.ctx.setTitle(t);
    const top = this.scroller?.scrollTop;
    this.root.replaceChildren(this.view === 'year' ? this.yearView() : this.view === 'month' ? this.monthView() : this.weekView());
    if (top != null && this.scroller) this.scroller.scrollTop = top;
    this.emit();
  }
  chip(e, cls = '') {
    const c = calOf(e.cal);
    const el = h('div', { class: 'cev ' + cls + (this.picked.has(e.id) ? ' sel' : '') + (e.readOnly ? ' ro' : '') + (e.task ? ' task' : '') + (e.done ? ' done' : ''), dataset: { id: e.id }, style: { '--ec': c.color }, title: e.task ? `${e.title} — click to open the task` : e.title },
      h('span', { class: 'cev-t' }, e.task ? h('span', { class: 'cev-box' }, e.done ? icon('check', 9, 3) : null) : null, e.title || 'New Event', e.rrule ? h('span', { class: 'cev-rep', title: describeRule(e.rrule) }, icon('repeat', 10, 2.2)) : null));
    return el;
  }
  weekView() {
    this.cells = null;
    const days = this.days(), hh = this.hh, today = new Date();
    const evs = this.visible();
    const head = h('div', { class: 'cw-head' }, h('div', { class: 'cw-gut' }), days.map(d => {
      const b = h('button', { class: 'cw-day' + (sameDay(d, today) ? ' today' : '') + (sameDay(d, this.date) ? ' cur' : '') }, h('span', null, d.toLocaleDateString(undefined, { weekday: 'short' })), h('b', null, d.getDate()));
      b.addEventListener('click', () => { this.date = d; this.render(); });
      b.addEventListener('dblclick', () => this.go(d, 'day'));
      return b;
    }));
    const allday = h('div', { class: 'cw-allday' }, h('div', { class: 'cw-gut' }, 'all-day'), days.map(d => {
      const cell = h('div', { class: 'cw-adcell' }, evs.filter(e => e.allDay && onDay(e, d)).sort((a, b) => !!a.task - !!b.task).map(e => { const x = this.chip(e, 'allday'); this.wireChip(x, e); return x; }));
      cell._day = d;
      cell.addEventListener('dblclick', ev => { if (ev.target === cell) this.create(d, 0, 0, true); });
      return cell;
    }));
    const gutter = h('div', { class: 'cw-gut cw-hours' }, Array.from({ length: 24 }, (_, i) => h('span', { style: { top: i * hh + 'px' } }, i ? fmtTime(i * 60) : '')));
    this.cols = days.map(d => {
      const col = h('div', { class: 'cw-col' + (sameDay(d, today) ? ' today' : '') + (d.getDay() % 6 === 0 ? ' weekend' : ''), style: { height: 24 * hh + 'px' } });
      col._day = d;
      for (const L of lanes(evs.filter(e => !e.allDay && onDay(e, d)))) {
        const e = L.e, s = mins(e.start), en = Math.max(s + 15, mins(e.end) || 24 * 60);
        const pos = { left: `calc(${L.lane / L.lanes * 100}% + 2px)`, width: `calc(${100 / L.lanes}% - 4px)` };
        const x = this.chip(e, 'timed');
        Object.assign(x.style, { top: s / 60 * hh + 'px', height: Math.max(18, (en - s) / 60 * hh - 2) + 'px', ...pos });
        x.append(h('span', { class: 'cev-time' }, fmtTime(s) + (e.location ? ' · ' + e.location : '')));
        if (en - s <= 30) x.classList.add('short');
        if (!e.readOnly) x.append(h('span', { class: 'cev-grip' }));
        if (e.travel > 0 && s > 0) {
          const tv = Math.min(e.travel, s);
          x._travel = h('div', { class: 'cev-travel', style: { '--ec': calOf(e.cal).color, top: (s - tv) / 60 * hh + 'px', height: tv / 60 * hh + 'px', ...pos }, title: `Travel time: ${fmtDur(e.travel)}` },
            tv / 60 * hh >= 16 ? h('span', null, icon('map-pin', 10), fmtDur(e.travel)) : null);
          x._tv = tv;
          col.append(x._travel);
        }
        this.wireTimed(x, e);
        col.append(x);
      }
      col.addEventListener('pointerdown', ev => {
        if (ev.target !== col || ev.button !== 0) return;
        if (modDown(ev) || ev.shiftKey) this.rubberBand(ev); else this.dragCreate(ev, col);
      });
      return col;
    });
    this.nowLine = h('div', { class: 'cw-now' });
    const grid = h('div', { class: 'cw-grid', style: { '--hh': hh + 'px' } }, gutter, h('div', { class: 'cw-cols' }, this.cols));
    this.scroller = h('div', { class: 'cw-scroll' }, grid);
    this.placeNow();
    return h('div', { class: 'cw', style: { '--n': days.length } }, head, allday, this.scroller);
  }
  placeNow() {
    if (!this.cols) return;
    const now = new Date();
    const col = this.cols.find(c => sameDay(c._day, now));
    this.nowLine.remove();
    if (col) { this.nowLine.style.top = (now.getHours() * 60 + now.getMinutes()) / 60 * this.hh + 'px'; col.append(this.nowLine); }
  }
  monthView() {
    this.cols = null; this.scroller = null;
    const d = this.date, today = new Date();
    const [start] = this.range();
    const evs = this.visible();
    const dows = h('div', { class: 'cm-dows' }, Array.from({ length: 7 }, (_, i) => h('span', null, addDays(start, i).toLocaleDateString(undefined, { weekday: 'short' }))));
    this.cells = [];
    const grid = h('div', { class: 'cm-grid' }, Array.from({ length: 42 }, (_, i) => {
      const day = addDays(start, i);
      const list = evs.filter(e => onDay(e, day)).sort((a, b) => (b.allDay - a.allDay) || !!a.task - !!b.task || a.start.localeCompare(b.start));
      const cell = h('div', { class: 'cm-cell' + (day.getMonth() !== d.getMonth() ? ' out' : '') + (sameDay(day, today) ? ' today' : '') + (sameDay(day, d) ? ' cur' : '') },
        h('span', { class: 'cm-num' }, day.getDate() === 1 ? day.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : day.getDate()),
        list.slice(0, 3).map(e => {
          const x = this.chip(e, e.allDay ? 'allday' : 'inline');
          if (!e.allDay) x.prepend(h('span', { class: 'cev-at' }, fmtTime(mins(e.start))));
          this.wireChip(x, e);
          return x;
        }),
        list.length > 3 ? h('button', { class: 'cm-more', onclick: () => this.go(day, 'day') }, `+${list.length - 3} more`) : null);
      cell._day = day;
      cell.addEventListener('pointerdown', ev => { if (ev.button === 0 && !ev.target.closest('.cev, .cm-more')) this.rubberBand(ev, () => { this.date = day; this.setSel([]); this.render(); }); });
      cell.addEventListener('dblclick', ev => { if (!ev.target.closest('.cev, .cm-more')) this.create(day, 9 * 60, 10 * 60); });
      this.cells.push(cell);
      return cell;
    }));
    return h('div', { class: 'cm' }, dows, grid);
  }
  /** Twelve small months; dots show how busy each day is. Click a day for its day view. */
  yearView() {
    this.cols = null; this.scroller = null; this.cells = null;
    const y = this.date.getFullYear(), ws = S().settings.weekStart, today = new Date();
    const count = new Map();
    for (const e of this.visible()) {
      if (e.allDay) for (let d = dayOf(e.start), n = 0; d <= dayOf(e.end) && n < 400; d = addDays(d, 1), n++) count.set(isoDate(d), (count.get(isoDate(d)) || 0) + 1);
      else count.set(e.start.slice(0, 10), (count.get(e.start.slice(0, 10)) || 0) + 1);
    }
    const months = Array.from({ length: 12 }, (_, m) => {
      const first = new Date(y, m, 1), lead = (first.getDay() - ws + 7) % 7, n = new Date(y, m + 1, 0).getDate();
      const title = h('button', { class: 'cy-title' + (today.getFullYear() === y && today.getMonth() === m ? ' now' : ''), title: 'Show this month' }, first.toLocaleDateString(undefined, { month: 'long' }));
      title.addEventListener('click', () => this.go(first, 'month'));
      const cells = [];
      for (let i = 0; i < 7; i++) cells.push(h('span', { class: 'cy-dow' }, new Date(2024, 0, 7 + ws + i).toLocaleDateString(undefined, { weekday: 'narrow' })));
      for (let i = 0; i < lead; i++) cells.push(h('span'));
      for (let dd = 1; dd <= n; dd++) {
        const day = new Date(y, m, dd), c = count.get(isoDate(day)) || 0;
        const b = h('button', { class: 'cy-day' + (sameDay(day, today) ? ' today' : '') + (sameDay(day, this.date) ? ' cur' : '') + (day.getDay() % 6 === 0 ? ' we' : ''), title: day.toLocaleDateString(undefined, { dateStyle: 'full' }) + (c ? ` · ${c} event${c > 1 ? 's' : ''}` : '') },
          h('span', null, dd), h('i', { class: 'cy-dot', dataset: { n: c >= 4 ? 4 : c } }));
        b.addEventListener('click', () => this.go(day, 'day'));
        cells.push(b);
      }
      return h('div', { class: 'cy-month' }, title, h('div', { class: 'cy-grid' }, cells));
    });
    return h('div', { class: 'cy' }, months);
  }

  // ------------------------------------------------------------------ pointer interactions
  minuteAt(col, y) { const r = col.getBoundingClientRect(); return clamp(Math.round((y - r.top) / this.hh * 60 / 15) * 15, 0, 24 * 60); }
  colAt(x) { return this.cols.find(c => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; }); }
  drag(onMove, onUp) {
    const mv = e => onMove(e);
    const up = e => { window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); document.body.classList.remove('cal-dragging'); onUp(e); };
    window.addEventListener('pointermove', mv, true);
    window.addEventListener('pointerup', up, true);
    document.body.classList.add('cal-dragging');
  }
  /** A selection rectangle over the events (Mod/Shift add to the selection). `onClick`: no drag happened. */
  rubberBand(e, onClick) {
    e.preventDefault();
    this.root.focus({ preventScroll: true });
    const add = modDown(e) || e.shiftKey, base = add ? [...this.picked] : [];
    const r0 = this.root.getBoundingClientRect();
    let band = null;
    const chips = [...this.root.querySelectorAll('.cev[data-id]')];
    const mv = ev => {
      if (!band) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
        band = h('div', { class: 'cal-band' });
        this.root.append(band);
      }
      const l = Math.min(ev.clientX, e.clientX), t = Math.min(ev.clientY, e.clientY), rr = Math.max(ev.clientX, e.clientX), b = Math.max(ev.clientY, e.clientY);
      Object.assign(band.style, { left: l - r0.left + 'px', top: t - r0.top + 'px', width: rr - l + 'px', height: b - t + 'px' });
      const hit = chips.filter(c => { const q = c.getBoundingClientRect(); return q.right > l && q.left < rr && q.bottom > t && q.top < b; }).map(c => c.dataset.id);
      this.setSel([...new Set([...base, ...hit])]);
    };
    this.drag(mv, () => {
      if (band) band.remove();
      else if (onClick) onClick();
      else if (!add) this.select(null);
    });
  }
  dragCreate(e, col) {
    e.preventDefault();
    this.root.focus({ preventScroll: true });
    const m0 = Math.floor(this.minuteAt(col, e.clientY - this.hh / 8) / 15) * 15;
    const ghost = h('div', { class: 'cev timed ghost', style: { '--ec': calOf(defaultCal()).color } }, h('span', { class: 'cev-t' }, 'New Event'), h('span', { class: 'cev-time' }));
    let a = m0, b = m0 + 30, moved = false;
    const place = () => { Object.assign(ghost.style, { top: a / 60 * this.hh + 'px', height: (b - a) / 60 * this.hh - 2 + 'px', left: '2px', right: '2px' }); ghost.lastChild.textContent = `${fmtTime(a)} – ${fmtTime(b)}`; };
    this.drag(ev => {
      const m = this.minuteAt(col, ev.clientY);
      if (!moved && Math.abs(ev.clientY - e.clientY) < 5) return;
      if (!moved) { moved = true; col.append(ghost); }
      if (m >= m0) { a = m0; b = Math.max(m0 + 15, m); } else { a = m; b = m0 + 15; }
      place();
    }, () => {
      ghost.remove();
      if (moved) this.create(col._day, a, b);
      else { this.date = col._day; this.setSel([]); this.render(); }
    });
  }
  /** The other selected, editable events that move along with a dragged one. */
  companions(e) { return this.picked.has(e.id) && this.picked.size > 1 ? this.selection.filter(x => x.id !== e.id && !x.readOnly) : []; }
  wireTimed(x, e) {
    x.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      ev.stopPropagation(); ev.preventDefault();
      this.root.focus({ preventScroll: true });
      if (e.task) return;
      this.pick(e, ev);
      if (e.readOnly || modDown(ev) || ev.shiftKey) return;
      const resizing = ev.target.classList.contains('cev-grip');
      const s0 = mins(e.start), e0 = Math.max(s0 + 15, mins(e.end) || 24 * 60), dur = e0 - s0;
      const grabbed = this.minuteAt(x.parentElement, ev.clientY) - s0;
      let moved = false, day = dayOf(e.start), s = s0, en = e0;
      this.drag(mv => {
        if (!moved && Math.hypot(mv.clientX - ev.clientX, mv.clientY - ev.clientY) < 4) return;
        moved = true;
        x.classList.add('dragging');
        if (resizing) { en = Math.max(s0 + 15, this.minuteAt(x.parentElement, mv.clientY)); x.style.height = (en - s0) / 60 * this.hh - 2 + 'px'; }
        else {
          const col = this.colAt(mv.clientX) || x.parentElement;
          s = clamp(this.minuteAt(col, mv.clientY) - grabbed, 0, 24 * 60 - dur); en = s + dur; day = col._day;
          if (x.parentElement !== col) { col.append(x); if (x._travel) col.append(x._travel); }
          Object.assign(x.style, { top: s / 60 * this.hh + 'px', left: '2px', width: 'calc(100% - 4px)' });
          if (x._travel) Object.assign(x._travel.style, { top: Math.max(0, s - x._tv) / 60 * this.hh + 'px', left: '2px', width: 'calc(100% - 4px)' });
        }
        x.querySelector('.cev-time').textContent = `${fmtTime(s)} – ${fmtTime(en)}`;
      }, () => {
        if (!moved) return;
        const changes = [{ e, patch: { start: atMin(day, s), end: atMin(day, en) } }];
        if (!resizing) {
          const delta = parseLocal(atMin(day, s)) - parseLocal(e.start);
          for (const o of this.companions(e)) changes.push({ e: o, patch: { start: shiftMs(o.start, delta), end: shiftMs(o.end, delta) } });
        }
        this.apply(changes, 'Move');
      });
    });
    x.addEventListener('click', ev => { if (e.task && !modDown(ev) && !ev.shiftKey) this.openTask(e, ev.altKey); });
  }
  wireChip(x, e) {
    // all-day and month chips: click selects, drag moves to another day (with the rest of the selection)
    x.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      ev.stopPropagation(); ev.preventDefault();
      this.root.focus({ preventScroll: true });
      if (e.task) return;
      this.pick(e, ev);
      if (e.readOnly || modDown(ev) || ev.shiftKey) return;
      const targets = this.view === 'month' ? this.cells : [...this.root.querySelectorAll('.cw-adcell')];
      let over = null, moved = false;
      this.drag(mv => {
        if (!moved && Math.hypot(mv.clientX - ev.clientX, mv.clientY - ev.clientY) < 4) return;
        moved = true;
        x.classList.add('dragging');
        x.style.transform = `translate(${mv.clientX - ev.clientX}px, ${mv.clientY - ev.clientY}px)`;
        const t = targets.find(c => { const r = c.getBoundingClientRect(); return mv.clientX >= r.left && mv.clientX < r.right && mv.clientY >= r.top && mv.clientY < r.bottom; });
        if (t !== over) { over?.classList.remove('drop'); over = t; over?.classList.add('drop'); }
      }, () => {
        over?.classList.remove('drop');
        if (!moved) return;
        if (!over) { this.render(); return; }
        const shift = Math.round((over._day - dayOf(e.start)) / DAY);
        if (!shift) { this.render(); return; }
        this.apply([e, ...this.companions(e)].map(o => ({ e: o, patch: { start: shiftDays(o.start, shift), end: shiftDays(o.end, shift) } })), 'Move');
      });
    });
    x.addEventListener('click', ev => { if (e.task && !modDown(ev) && !ev.shiftKey) this.openTask(e, ev.altKey); });
    x.addEventListener('dblclick', ev => { ev.stopPropagation(); if (this.view === 'month' && !e.task) this.go(dayOf(e.start), 'day'); });
  }
  openTask(e, newWindow = false) { const n = vfs.get(e.file); if (n) this.ctx.openNode(n, newWindow ? { newWindow: true } : {}); }

  // ------------------------------------------------------------------ model
  create(day, a, b, allDay = false, fields = {}) {
    this.date = day;
    const e = createEvent({ cal: defaultCal(), title: 'New Event', ...fields, ...this.norm({ start: atMin(day, a), end: atMin(day, allDay ? 0 : b), allDay }) });
    this.picked = new Set([e.id]); this.selId = e.id;
    this.render();
    if (!fields.title) setTimeout(() => { const f = document.querySelector('#panel .f-evtitle input'); f?.focus(); f?.select(); }, 60);
    return e;
  }
  /** Public hook (Companion): add an event on `date` (minutes from midnight) and select it. */
  addEvent({ date, startMin = 0, endMin = 0, allDay = false, id, readOnly, ...fields }) {
    const { start, end, ...rest } = fields;
    const e = this.create(date, startMin, endMin, allDay, rest);
    return start ? updateEvent(e.id, this.norm({ ...e, start, end: end || start, allDay })) || e : e;
  }
  /** Public hook (Companion): delete an event (a whole series for a repeating one) by id. */
  removeEvent(id) {
    const e = eventById(id);
    if (e) this.removeMany([e.master || e], { series: true });
  }
  newEventNow() {
    const n = new Date();
    const m = sameDay(this.date, n) ? Math.min(23 * 60, (n.getHours() + 1) * 60) : 9 * 60;
    this.create(this.date, m, m + 60);
  }
  /** Keep end after start (timed) / not before start (all-day). */
  norm(e) {
    const x = { ...e };
    if (!x.allDay && mins(x.end) <= mins(x.start) && sameDay(parseLocal(x.end), parseLocal(x.start))) x.end = atMin(dayOf(x.start), Math.min(24 * 60, mins(x.start) + 30));
    if (x.allDay && x.end < x.start) x.end = x.start;
    return x;
  }
  /** Change one event (inspector fields). Repeating occurrences ask This Event / All Events. */
  update(e, patch) { return e && !e.readOnly ? this.apply([{ e, patch }]) : null; }
  askScope(verb = 'Change') {
    return this.ctx.sheet({
      title: `${verb} a Repeating Event`,
      message: 'Change only this occurrence, or every event in the series?',
      buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: 'This Event', value: 'this' }, { label: 'All Events', primary: true, value: 'all' }],
    });
  }
  /** Apply [{ e, patch }]: single events are rewritten; occurrences of a series either detach
   *  (This Event: EXDATE + a new single event) or change the series (All Events). */
  async apply(changes, verb = 'Change') {
    changes = changes.filter(c => c.e && !c.e.readOnly);
    const rec = changes.filter(c => c.e.recurring);
    let scope = 'all';
    if (rec.length && !rec.every(c => c.e.file === this.scopeAll)) {
      scope = await this.askScope(verb);
      if (!scope) { this.render(); return null; }
      if (scope === 'all' && rec.length === 1) this.scopeAll = rec[0].e.file;
    }
    const newSel = [];
    let primary = null;
    for (const { e, patch } of changes) {
      const next = this.norm({ ...e, ...patch });
      let out;
      if (!e.recurring) {
        const changed = {};
        for (const k of Object.keys(patch)) if (JSON.stringify(next[k]) !== JSON.stringify(e[k])) changed[k] = next[k];
        if ('start' in patch || 'end' in patch || 'allDay' in patch) Object.assign(changed, { start: next.start, end: next.end });
        out = Object.keys(changed).length ? updateEvent(e.file || e.id, changed) : e;
      } else if (scope === 'this') out = this.detach(e, next);
      else out = this.changeSeries(e, next, patch);
      if (!out) continue;
      const id = out.rrule ? `${out.id}~${next.start}` : out.id;
      newSel.push(id);
      if (e.id === this.selId) primary = id;
      if (e.id === this.extId && patch.cal) this.extId = null;
    }
    if (newSel.length) {
      if (primary) newSel.push(...newSel.splice(newSel.indexOf(primary), 1));
      const keepScope = this.scopeAll;
      this.picked = new Set(newSel); this.selId = newSel[newSel.length - 1];
      this.scopeAll = keepScope;
      if (patch0(changes, 'start')) this.date = dayOf(this.find(this.selId)?.start || isoDate(this.date));
      this.render();
    }
    return newSel.length ? this.find(this.selId) : null;
  }
  /** This Event: skip the occurrence in its series and make it a single event of its own. */
  detach(o, next) {
    const m = eventOf(vfs.get(o.file));
    if (!m) return null;
    updateEvent(m.id, { exdates: [...new Set([...(m.exdates || []), o.occ])] });
    return createEvent({ ...fieldsOf(m), ...fieldsOf(next), cal: m.cal || undefined });
  }
  /** All Events: move the series by the occurrence's change; other fields go to the series. */
  changeSeries(o, next, patch) {
    const m = eventOf(vfs.get(o.file));
    if (!m) return null;
    const delta = parseLocal(next.start) - parseLocal(o.start), len = parseLocal(next.end) - parseLocal(next.start);
    const up = {};
    for (const k of ['title', 'location', 'notes', 'cal', 'alarms', 'travel', 'attendees', 'allDay']) if (k in patch) up[k] = next[k];
    if (delta || 'end' in patch || 'allDay' in patch) {
      const start = shiftMs(m.start, delta);
      Object.assign(up, { start, end: shiftMs(start, len), exdates: (m.exdates || []).map(x => shiftMs(x, delta)) });
      const dd = Math.round((dayOf(next.start) - dayOf(o.start)) / DAY);
      if (dd && m.rrule?.byday?.length) up.rrule = { ...m.rrule, byday: m.rrule.byday.map(d => WD[(WD.indexOf(d) + dd % 7 + 7) % 7]) };
    }
    return updateEvent(m.id, up);
  }
  /** The repeat rule belongs to the series: set it on the file directly. */
  setRule(e, rule) {
    const m = e.master || eventOf(vfs.get(e.file));
    if (!m) return;
    const next = updateEvent(m.id, { rrule: rule, ...(rule ? {} : { exdates: [] }) });
    if (!next) return;
    const id = rule ? `${next.id}~${(e.occ && e.master && e.master.rrule && rule ? e.occ : next.start)}` : next.id;
    this.picked = new Set([id]); this.selId = id; this.scopeAll = rule ? next.id : null;
    this.render();
  }
  /** Snapshot files (for Undo) and put them back. */
  snap(ids) { return ids.map(id => vfs.get(id)).filter(Boolean).map(n => ({ id: n.id, parent: n.parent, name: n.name, kind: n.kind, content: n.content, meta: n.meta ? { ...n.meta } : undefined })); }
  restore(snaps) {
    for (const s of snaps) {
      if (vfs.get(s.id)) vfs.update(s.id, { content: s.content });
      else if (vfs.get(s.parent)?.type === 'dir') vfs.create(s.parent, s.name, { id: s.id, kind: s.kind, content: s.content, ...(s.meta ? { meta: s.meta } : null) });
    }
  }
  /** Delete one event; a repeating occurrence asks whether to skip it or delete the series. */
  async remove(e) {
    if (!e || e.readOnly) return;
    if (e.recurring) {
      const scope = await this.ctx.sheet({
        title: `Delete “${e.title}”?`, message: 'This is a repeating event.',
        buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: 'Delete This Event', value: 'this' }, { label: 'Delete All Events', primary: true, danger: true, value: 'all' }],
      });
      if (!scope) return;
      return this.removeMany([e], { series: scope === 'all' });
    }
    this.removeMany([e]);
  }
  /** Delete events at once (occurrences are skipped with EXDATE unless `series`); Undo restores the files. */
  removeMany(list, { series = false } = {}) {
    list = list.filter(e => e && !e.readOnly && e.file && vfs.get(e.file));
    if (!list.length) return;
    const files = [...new Set(list.map(e => e.file))];
    const snaps = this.snap(files);
    const wasExt = this.extId && files.includes(this.extId);
    const skip = new Map();
    for (const e of list) if (e.recurring && !series) skip.set(e.file, [...(skip.get(e.file) || []), e.occ]);
    for (const f of files) {
      if (skip.has(f)) { const m = eventOf(vfs.get(f)); updateEvent(f, { exdates: [...new Set([...(m.exdates || []), ...skip.get(f)])] }); }
      else vfs.remove(f);
    }
    if (wasExt) this.extId = null;
    this.setSel([]);
    this.render();
    const label = list.length === 1 ? `Deleted “${list[0].title || 'New Event'}”` : `Deleted ${list.length} events`;
    toast(label, { undo: () => { this.restore(snaps); if (wasExt) this.extId = snaps.find(s => s.id === wasExt)?.id || null; this.render(); } });
  }
  duplicate(list) {
    const made = list.filter(e => !e.readOnly).map(e => createEvent({ ...fieldsOf(e), cal: e.cal || undefined, start: shiftDays(e.start, 1), end: shiftDays(e.end, 1), attendees: (e.attendees || []).map(a => ({ ...a, partstat: 'NEEDS-ACTION', sent: false })) }));
    if (!made.length) return;
    this.picked = new Set(made.map(e => e.id)); this.selId = made[made.length - 1].id;
    this.render();
  }
  moveTo(list, cal) {
    const files = [...new Set(list.filter(e => !e.readOnly && e.file).map(e => e.file))];
    files.forEach(f => updateEvent(f, { cal }));
    if (files.includes(this.extId)) this.extId = null;
    toast(`Moved ${files.length === 1 ? 'the event' : files.length + ' events'} to ${calOf(cal).name}`);
  }
  copy(list) {
    list = list.filter(e => !e.readOnly);
    if (!list.length) return;
    clip = list.map(fieldsOf).sort((a, b) => a.start.localeCompare(b.start));
    toast(list.length === 1 ? `Copied “${list[0].title}”` : `Copied ${list.length} events`);
  }
  /** Paste the copied events: the first starts at `at` (a local ISO; default: the same time on the current day). */
  paste(at = null) {
    if (!clip?.length) return;
    const first = clip[0];
    const target = at || atMin(this.date, first.allDay ? 0 : mins(first.start));
    const delta = parseLocal(target) - parseLocal(first.start);
    const made = clip.map(f => createEvent({ ...f, cal: f.cal || undefined, start: shiftMs(f.start, delta), end: shiftMs(f.end, delta), attendees: f.attendees.map(a => ({ ...a, partstat: 'NEEDS-ACTION', sent: false })) }));
    this.date = dayOf(made[0].start);
    this.picked = new Set(made.map(e => e.id)); this.selId = made[made.length - 1].id;
    this.render();
  }
  selectAll() { this.setSel(this.visible().filter(e => !e.task).map(e => e.id)); }
  invite(e) {
    const n = sendInvitations(e.file);
    toast(n ? `Sent ${n === 1 ? 'an invitation' : n + ' invitations'} — replies will arrive in Mail` : 'Everyone has been invited already');
  }
  async newCalendar() {
    const name = await this.ctx.prompt({ title: 'New Calendar', message: 'A calendar is a folder in Home/Calendar; it groups events and gives them a color.', value: 'Untitled', ok: 'Create' });
    if (name) createCalendar(name);
  }

  // ------------------------------------------------------------------ menus & inspector
  /** Commands for events (right-click menus, inspector list items). */
  eventItems(list) {
    const e = list[list.length - 1];
    if (!e) return [];
    if (e.task) return [
      { label: 'Open Task', icon: 'check', action: () => this.openTask(e) },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(e.file) },
    ];
    if (e.readOnly) return [
      { label: 'Open Contact', icon: 'user', action: () => this.ctx.open('contacts', { id: e.contactId }) },
      { label: 'Send Message', icon: 'message-circle', action: () => this.ctx.open('messages', { with: e.contactId }) },
    ];
    const ed = list.filter(x => !x.readOnly);
    const cals = calendars().filter(c => !c.virtual);
    return [
      list.length > 1 ? { header: `${list.length} Events` } : null,
      { label: 'Copy', icon: 'copy', shortcut: 'Mod+C', action: () => this.copy(ed) },
      { label: 'Duplicate', icon: 'copy', action: () => this.duplicate(ed) },
      list.length === 1 && e.attendees?.length ? { label: 'Send Invitations', icon: 'send', disabled: !e.attendees.some(a => !a.sent), action: () => this.invite(e) } : null,
      '-',
      { header: 'Move to Calendar' },
      ...cals.map(c => ({ label: c.name, color: c.color, checked: ed.every(x => x.cal === c.id), action: () => this.moveTo(ed, c.id) })),
      '-',
      list.length === 1 ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(e.file) } : null,
      { label: 'Delete', icon: 'trash', danger: true, shortcut: 'Mod+Backspace', action: () => (ed.length === 1 ? this.remove(ed[0]) : this.removeMany(ed)) },
    ].filter(Boolean);
  }
  getContextMenu(ev) {
    const chip = ev.target.closest?.('.cev[data-id]');
    if (chip) {
      if (!this.picked.has(chip.dataset.id)) this.select(chip.dataset.id);
      return this.eventItems(this.selection);
    }
    // empty space: a time slot, an all-day cell, a month cell or a day of the year view
    let at = null, allDay = false;
    const col = ev.target.closest?.('.cw-col'), ad = ev.target.closest?.('.cw-adcell'), cell = ev.target.closest?.('.cm-cell');
    if (col) at = atMin(col._day, Math.floor(this.minuteAt(col, ev.clientY - this.hh / 4) / 30) * 30);
    else if (ad) { at = atMin(ad._day, 0); allDay = true; }
    else if (cell) at = atMin(cell._day, 9 * 60);
    if (!at) return [{ label: 'New Event', icon: 'plus', action: () => this.newEventNow() }, { label: 'Today', icon: 'calendar', action: () => this.today() }];
    const day = dayOf(at), m = mins(at);
    return [
      { label: 'New Event Here', icon: 'plus', action: () => this.create(day, m, m + 60, allDay) },
      { label: clip?.length > 1 ? `Paste ${clip.length} Events` : 'Paste', icon: 'copy', shortcut: 'Mod+V', disabled: !clip?.length, action: () => this.paste(allDay || !clip ? atMin(day, clip?.[0]?.allDay ? 0 : m) : at) },
      '-',
      this.view !== 'day' ? { label: 'Show Day', icon: 'calendar', action: () => this.go(day, 'day') } : null,
    ].filter(Boolean);
  }
  getMenu() {
    const e = this.sel, list = this.selection, ed = list.filter(x => !x.readOnly);
    return [
      { title: 'File', items: [
        { label: 'New Event', icon: 'plus', shortcut: 'Alt+N', action: () => this.newEventNow() },
        { label: 'New Calendar…', icon: 'folder-plus', action: () => this.newCalendar() },
        '-',
        { label: 'Duplicate', icon: 'copy', disabled: !ed.length, action: () => this.duplicate(ed) },
        { label: 'Show in Files', icon: 'folder', disabled: !e?.file || !vfs.get(e.file), action: () => this.ctx.reveal(e.file) },
        '-',
        { label: 'Delete', icon: 'trash', shortcut: 'Mod+Backspace', disabled: !ed.length, action: () => (ed.length === 1 ? this.remove(ed[0]) : this.removeMany(ed)) },
      ] },
      { title: 'Edit', items: [
        { label: 'Copy', icon: 'copy', shortcut: 'Mod+C', disabled: !ed.length, action: () => this.copy(ed) },
        { label: clip?.length > 1 ? `Paste ${clip.length} Events` : 'Paste', shortcut: 'Mod+V', disabled: !clip?.length, action: () => this.paste() },
        '-',
        { label: 'Select All', shortcut: 'Mod+A', action: () => this.selectAll() },
      ] },
      { title: 'View', items: [
        { label: 'Day', checked: this.view === 'day', shortcut: 'Alt+1', action: () => this.go(this.date, 'day') },
        { label: 'Week', checked: this.view === 'week', shortcut: 'Alt+2', action: () => this.go(this.date, 'week') },
        { label: 'Month', checked: this.view === 'month', shortcut: 'Alt+3', action: () => this.go(this.date, 'month') },
        { label: 'Year', checked: this.view === 'year', shortcut: 'Alt+4', action: () => this.go(this.date, 'year') },
        '-',
        { label: 'Today', icon: 'calendar', action: () => this.today() },
        { label: 'Previous', icon: 'chevron-left', action: () => this.step(-1) },
        { label: 'Next', icon: 'chevron-right', action: () => this.step(1) },
      ] },
      { title: 'Event', items: [
        { label: 'Send Invitations', icon: 'send', disabled: !e?.attendees?.some(a => !a.sent) || list.length > 1, action: () => this.invite(e) },
        { label: 'Send Invitations Again', disabled: !e?.attendees?.length || list.length > 1, action: () => { const n = sendInvitations(e.file, { all: true }); toast(`Sent ${n} invitation${n === 1 ? '' : 's'} again`); } },
        '-',
        { label: 'Don’t Repeat', disabled: !e?.rrule, action: () => this.setRule(e, null) },
      ] },
    ];
  }

  repeatPreset(r) {
    if (!r) return 'none';
    if (r.until || r.count) { /* the end is a separate field */ }
    if (r.freq === 'DAILY' && r.interval === 1) return 'daily';
    if (r.freq === 'WEEKLY' && r.interval === 1 && r.byday?.join() === 'MO,TU,WE,TH,FR') return 'weekdays';
    if (r.freq === 'WEEKLY' && r.interval === 1) return 'weekly';
    if (r.freq === 'WEEKLY' && r.interval === 2) return 'biweekly';
    if (r.freq === 'MONTHLY' && r.interval === 1) return 'monthly';
    if (r.freq === 'YEARLY' && r.interval === 1) return 'yearly';
    return 'custom';
  }
  ruleFor(preset, e, old) {
    const keep = { until: old?.until || '', count: old?.count || 0 };
    const wd = WD[parseLocal(e.start).getDay()];
    switch (preset) {
      case 'daily': return { freq: 'DAILY', interval: 1, byday: [], ...keep };
      case 'weekdays': return { freq: 'WEEKLY', interval: 1, byday: ['MO', 'TU', 'WE', 'TH', 'FR'], ...keep };
      case 'weekly': return { freq: 'WEEKLY', interval: 1, byday: [wd], ...keep };
      case 'biweekly': return { freq: 'WEEKLY', interval: 2, byday: [wd], ...keep };
      case 'monthly': return { freq: 'MONTHLY', interval: 1, byday: [], ...keep };
      case 'yearly': return { freq: 'YEARLY', interval: 1, byday: [], ...keep };
      default: return null;
    }
  }

  getInspector() {
    const e = this.sel, st = S().settings, commit = () => view.commit({});
    const list = this.selection;
    const [m0, m1] = [new Date(this.date.getFullYear(), this.date.getMonth() - 1, 20), new Date(this.date.getFullYear(), this.date.getMonth() + 1, 12)];
    const marks = [...new Set(this.list(m0, m1).flatMap(x => (x.allDay ? Array.from({ length: Math.min(60, Math.round((dayOf(x.end) - dayOf(x.start)) / DAY) + 1) }, (_, i) => isoDate(addDays(dayOf(x.start), i))) : [x.start.slice(0, 10)])))];
    const sections = [
      // 1 · always open: moving around in time
      { title: 'Navigate', action: { icon: 'plus', title: 'New Event (Alt+N)', action: () => this.newEventNow() }, fields: [
        { type: 'calendar', id: 'month', value: isoDate(this.date), marks, weekStart: st.weekStart, range: this.view === 'week' ? this.days().map(isoDate) : null, onChange: v => this.go(dayOf(v)) },
        { type: 'buttons', id: 'step', grow: true, buttons: [
          { label: 'Today', icon: 'calendar', title: 'Go to today (T) · ← and → step', action: () => this.today() },
        ] },
        { type: 'segmented', id: 'view', value: this.view, options: [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }], onChange: v => this.go(this.date, v) },
      ] },
    ];
    // 2 · open: the selection (several events, one event, a task, a birthday) or the selected day
    if (list.length > 1) {
      const ed = list.filter(x => !x.readOnly), cals = calendars().filter(c => !c.virtual);
      sections.push({ title: `${list.length} Selected`, fields: [
        { type: 'list', id: 'selevs', maxRows: 6, items: list.map(x => ({ id: x.id, label: x.title, sub: dayOf(x.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + (x.allDay ? '' : ' · ' + fmtTime(mins(x.start))), color: calOf(x.cal).color, active: x.id === this.selId, action: () => this.select(x.id), menu: () => this.eventItems([x]) })) },
        { type: 'select', id: 'selcal', label: 'Calendar', value: ed.length && ed.every(x => x.cal === ed[0].cal) ? ed[0].cal || '' : '', options: [{ value: '', label: 'Mixed' }, ...cals.map(c => ({ value: c.id, label: c.name }))], onChange: v => { if (v) this.moveTo(ed, v); } },
        { type: 'buttons', id: 'selacts', grow: true, buttons: [
          { label: 'Duplicate', icon: 'copy', disabled: !ed.length, action: () => this.duplicate(ed) },
          { label: 'Copy', icon: 'copy', disabled: !ed.length, action: () => this.copy(ed) },
          { icon: 'trash', title: 'Delete', danger: true, disabled: !ed.length, action: () => this.removeMany(ed) },
        ] },
        { type: 'note', id: 'selnote', text: 'Repeating events: only the selected occurrences are deleted.' },
      ] });
    } else if (e?.task) {
      sections.push({ title: 'Task', fields: [
        { type: 'info', id: 'tinfo', rows: [['Task', e.title], ['Due', dayOf(e.start).toLocaleDateString(undefined, { dateStyle: 'full' }) + (e.allDay ? '' : ', ' + fmtTime(mins(e.start)))], ['Status', e.done ? 'Done' : 'Open']] },
        { type: 'buttons', id: 'tacts', grow: true, buttons: [{ label: 'Open Task', icon: 'check', action: () => this.openTask(e) }, { icon: 'folder', title: 'Show in Files', action: () => this.ctx.reveal(e.file) }] },
        { type: 'note', id: 'tnote', text: 'Tasks with a due date come from Tasks.' },
      ] });
    } else if (e) {
      this.eventSections(e, sections);
    } else {
      const today = this.list(this.date, addDays(this.date, 1)).filter(x => onDay(x, this.date)).sort((a, b) => (b.allDay - a.allDay) || a.start.localeCompare(b.start));
      sections.push({ title: 'Day', fields: [
        { type: 'note', id: 'daylabel', text: this.date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) },
        { type: 'list', id: 'dayevs', multi: true, empty: 'Nothing planned. Drag in the calendar to add an event.',
          onSelectMany: ids => this.setSel(ids),
          items: today.map(x => ({ id: x.id, label: x.title, sub: (x.task ? (x.done ? 'Task · done' : 'Task') + (x.allDay ? '' : ' · ' + fmtTime(mins(x.start))) : x.allDay ? 'All day' : `${fmtTime(mins(x.start))} – ${fmtTime(mins(x.end))}${x.location ? ' · ' + x.location : ''}`), color: calOf(x.cal).color, active: this.picked.has(x.id), action: ev => (x.task ? this.openTask(x, ev?.altKey) : this.select(x.id)), menu: () => this.eventItems([x]) })) },
      ] });
      const now = new Date();
      const up = this.list(now, addDays(now, 45)).filter(x => !x.task || !x.done).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 6);
      sections.push({ title: 'Upcoming', fields: [{
        type: 'list', id: 'up', empty: 'Nothing coming up.',
        items: up.map(x => ({ id: x.id, label: x.title, sub: dayOf(x.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + (x.allDay ? '' : ' · ' + fmtTime(mins(x.start))), color: calOf(x.cal).color, menu: () => this.eventItems([x]),
          action: ev => (x.task ? this.openTask(x, ev?.altKey) : (this.date = dayOf(x.start), this.picked = new Set([x.id]), this.selId = x.id, this.render())) })),
      }] });
    }
    // 3 · collapsed: calendars and view options
    sections.push({ title: 'Calendars', collapsed: true, fields: [
      { type: 'list', id: 'cals', items: calendars().map(c => ({ id: c.id, label: c.name, sub: c.visible ? 'Shown' : 'Hidden', color: c.color, active: c.visible, action: e2 => (e2?.altKey && !c.virtual ? this.ctx.open('files', { id: c.id }) : setCalendar(c.id, { visible: !c.visible })) })) },
      e && !e.readOnly && e.cal && list.length === 1 ? { type: 'color', id: 'calcolor', label: `Color of “${calOf(e.cal).name}”`, value: calOf(e.cal).color, swatches: COLORS.map(c => c.color), custom: false, onChange: v => { if (v) setCalendar(e.cal, { color: v }); } } : null,
      { type: 'buttons', id: 'newcal', grow: true, buttons: [{ label: 'New Calendar…', icon: 'plus', action: () => this.newCalendar() }, { icon: 'folder', title: 'Show in Files', action: () => { const c = e && !e.readOnly && e.cal && vfs.get(e.cal) ? e.cal : FOLDER; if (vfs.get(c)) this.ctx.reveal(c); else this.ctx.open('files', { id: 'root' }); } }] },
    ] });
    sections.push({ title: 'View Options', collapsed: true, fields: [
      { type: 'segmented', id: 'ws', label: 'Week starts on', value: st.weekStart, options: [{ value: 1, label: 'Monday' }, { value: 0, label: 'Sunday' }], onChange: v => { st.weekStart = v; commit(); } },
      { type: 'toggle', id: 'we', label: 'Show weekends', value: st.weekends, onChange: v => { st.weekends = v; commit(); } },
      { type: 'segmented', id: 'hh', label: 'Hour height', value: st.hourH, options: [{ value: 32, label: 'Compact' }, { value: 44, label: 'Regular' }, { value: 60, label: 'Roomy' }], onChange: v => { st.hourH = v; commit(); this.scrollToMorning(); } },
      { type: 'note', id: 'selhint', text: 'Mod- or Shift-drag on empty time to select several events.' },
    ] });
    return { scope: 'calendar', sections };
  }

  eventSections(e, sections) {
    const ro = !!e.readOnly;
    const s = mins(e.start), en = mins(e.end);
    if (ro) {
      sections.push({ title: 'Event', fields: [
        { type: 'info', id: 'ro', rows: [['Event', e.title], ['Date', dayOf(e.start).toLocaleDateString(undefined, { dateStyle: 'full' })], ['Calendar', calOf(e.cal).name]] },
        { type: 'note', id: 'ronote', text: e.notes + ' Birthdays come from Contacts.' },
        { type: 'buttons', id: 'roacts', grow: true, buttons: [{ label: 'Open Contact', icon: 'user', action: () => this.ctx.open('contacts', { id: e.contactId }) }, { label: 'Message', icon: 'message-circle', action: () => this.ctx.open('messages', { with: e.contactId }) }] },
      ] });
      return;
    }
    const rec = !!e.recurring;
    // the title of a repeating occurrence is committed on Enter/blur (it may ask This/All Events)
    const title = { type: 'text', id: 'title', className: 'f-evtitle', value: e.title, placeholder: 'Event title' };
    if (rec) title.onChange = v => this.update(e, { title: v }); else title.onInput = v => this.update(e, { title: v });
    sections.push({ title: 'Event', fields: [
      title,
      { type: 'toggle', id: 'allday', label: 'All-day', value: e.allDay, onChange: v => this.update(e, v ? { allDay: true, start: atMin(dayOf(e.start), 0), end: atMin(dayOf(e.start), 0) } : { allDay: false, start: atMin(dayOf(e.start), 9 * 60), end: atMin(dayOf(e.start), 10 * 60) }) },
      { type: 'date', id: 'sdate', label: e.allDay ? 'Starts' : 'Date', value: e.start.slice(0, 10), onChange: v => { const span = dayOf(e.end) - dayOf(e.start); const d = dayOf(v); this.update(e, { start: atMin(d, s), end: atMin(e.allDay ? new Date(d.getTime() + span) : d, en) }); } },
      e.allDay
        ? { type: 'date', id: 'edate', label: 'Ends', value: e.end.slice(0, 10), min: e.start.slice(0, 10), onChange: v => this.update(e, { end: atMin(dayOf(v), 0) }) }
        : { type: 'time', id: 'stime', label: 'Starts', value: e.start.slice(11, 16), step: 300, onChange: v => { const [hh, mm] = v.split(':').map(Number); const ns = hh * 60 + mm; this.update(e, { start: atMin(dayOf(e.start), ns), end: atMin(dayOf(e.start), Math.min(24 * 60, ns + (en - s))) }); } },
      e.allDay ? null : { type: 'time', id: 'etime', label: 'Ends', value: e.end.slice(11, 16), step: 300, onChange: v => { const [hh, mm] = v.split(':').map(Number); this.update(e, { end: atMin(dayOf(e.start), hh * 60 + mm) }); } },
      { type: 'select', id: 'cal', label: 'Calendar', value: e.cal || '', options: [...(e.cal ? [] : [{ value: '', label: 'Not in a calendar' }]), ...calendars().filter(c => !c.virtual).map(c => ({ value: c.id, label: c.name }))], onChange: v => { if (v) this.update(e, { cal: v }); } },
      { type: 'text', id: 'loc', icon: 'map-pin', value: e.location, placeholder: 'Location', onChange: v => this.update(e, { location: v.trim() }) },
      { type: 'textarea', id: 'notes', rows: 3, value: e.notes, placeholder: 'Notes', onChange: v => this.update(e, { notes: v }) },
      { type: 'note', id: 'dur', text: (e.allDay ? `${Math.round((dayOf(e.end) - dayOf(e.start)) / DAY) + 1} day(s)` : `${fmtTime(s)} – ${fmtTime(en)} · ${fmtDur(Math.max(0, en - s))}`) + (rec ? ` · ${describeRule(e.rrule)}` : '') },
      { type: 'buttons', id: 'eacts', grow: true, buttons: [
        { label: 'Duplicate', icon: 'copy', title: 'Duplicate to the next day', action: () => this.duplicate([e]) },
        { icon: 'trash', title: 'Delete', danger: true, action: () => this.remove(e) },
      ] },
    ] });
    // repeat, alert, travel time
    const r = e.rrule, preset = this.repeatPreset(r);
    const ends = !r ? 'never' : r.until ? 'on' : r.count ? 'after' : 'never';
    const setR = patch => this.setRule(e, { ...r, ...patch });
    sections.push({ title: 'Repeat & Alert', fields: [
      { type: 'select', id: 'repeat', label: 'Repeat', value: preset, options: [
        { value: 'none', label: 'Never' }, { value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Every weekday' }, { value: 'weekly', label: 'Every week' },
        { value: 'biweekly', label: 'Every 2 weeks' }, { value: 'monthly', label: 'Every month' }, { value: 'yearly', label: 'Every year' }, ...(preset === 'custom' ? [{ value: 'custom', label: 'Custom' }] : []),
      ], onChange: v => { if (v !== 'custom') this.setRule(e, this.ruleFor(v, e, r)); } },
      r?.freq === 'WEEKLY' ? { type: 'buttons', id: 'wdays', label: 'On', grow: true, buttons: [1, 2, 3, 4, 5, 6, 0].map(i => {
        const d = WD[i], on = (r.byday?.length ? r.byday : [WD[parseLocal(e.start).getDay()]]).includes(d);
        return { label: new Date(2024, 0, 7 + i).toLocaleDateString(undefined, { weekday: 'narrow' }), title: new Date(2024, 0, 7 + i).toLocaleDateString(undefined, { weekday: 'long' }), active: on,
          action: () => { const cur = r.byday?.length ? r.byday : [WD[parseLocal(e.start).getDay()]]; const next = on ? cur.filter(x => x !== d) : [...cur, d]; if (next.length) setR({ byday: WD.filter(x => next.includes(x)) }); } };
      }) } : null,
      r ? { type: 'select', id: 'ends', label: 'Ends', value: ends, options: [{ value: 'never', label: 'Never' }, { value: 'on', label: 'On date' }, { value: 'after', label: 'After' }],
        onChange: v => setR(v === 'on' ? { until: isoDate(addDays(dayOf(e.start), 90)), count: 0 } : v === 'after' ? { until: '', count: 10 } : { until: '', count: 0 }) } : null,
      r && ends === 'on' ? { type: 'date', id: 'until', label: 'Last day', value: r.until, min: (e.master || e).start.slice(0, 10), onChange: v => setR({ until: v, count: 0 }) } : null,
      r && ends === 'after' ? { type: 'number', id: 'count', label: 'Occurrences', value: r.count, min: 1, max: 999, unit: 'times', onChange: v => setR({ count: Math.round(v), until: '' }) } : null,
      { type: 'select', id: 'alert', label: 'Alert', value: e.alarms?.length ? String(e.alarms[0]) : '', options: [{ value: '', label: 'None' }, ...ALERTS.map(a => ({ value: String(a.value), label: a.label }))],
        onChange: v => this.update(e, { alarms: v === '' ? [] : [+v, ...(e.alarms || []).slice(1).filter(x => x !== +v)] }) },
      e.allDay ? null : { type: 'select', id: 'travel', label: 'Travel time', value: String(TRAVEL.includes(e.travel || 0) ? e.travel || 0 : 0), options: TRAVEL.map(m => ({ value: String(m), label: m ? fmtDur(m) : 'None' })), onChange: v => this.update(e, { travel: +v }) },
    ] });
    // invitees: contacts, their replies (PARTSTAT) and Send Invitations
    const att = e.attendees || [];
    const invited = new Set(att.map(a => a.email.toLowerCase()));
    const counts = att.reduce((o, a) => ((o[a.partstat] = (o[a.partstat] || 0) + 1), o), {});
    const summary = att.length ? [['ACCEPTED', 'accepted'], ['TENTATIVE', 'maybe'], ['DECLINED', 'declined'], ['NEEDS-ACTION', 'no reply']].filter(([k]) => counts[k]).map(([k, l]) => `${counts[k]} ${l}`).join(' · ') : '';
    const unsent = att.filter(a => !a.sent).length;
    const setAtt = list => this.update(e, { attendees: list });
    sections.push({ title: 'Invitees', fields: [
      { type: 'list', id: 'att', empty: 'Nobody invited yet.', items: att.map(a => ({
        id: a.email, label: a.name || a.email, avatar: avatarOf(a.name || a.email, a.email),
        sub: a.sent ? PART[a.partstat] || a.partstat : 'Not invited yet', badge: a.sent ? undefined : '',
        actions: [{ icon: 'x', title: 'Remove', action: () => setAtt(att.filter(x => x !== a)) }],
        action: () => { const c = byEmail(a.email); if (c) this.ctx.open('contacts', { id: c.id }); },
        menu: [
          { label: 'Open Contact', icon: 'user', disabled: !byEmail(a.email), action: () => this.ctx.open('contacts', { id: byEmail(a.email).id }) },
          { label: 'Send Email', icon: 'mail', action: () => this.ctx.open('mail', { compose: { to: `${a.name} <${a.email}>`, subject: e.title } }) },
          '-',
          { label: 'Remove', icon: 'x', action: () => setAtt(att.filter(x => x !== a)) },
        ],
      })) },
      att.length ? { type: 'note', id: 'attsum', text: summary } : null,
      { type: 'select', id: 'addatt', label: 'Invite', value: '', options: [{ value: '', label: 'Add a contact…' }, ...sortedContacts().filter(c => c.email && !invited.has(c.email.toLowerCase())).map(c => ({ value: c.id, label: c.name }))],
        onChange: v => { const c = sortedContacts().find(x => x.id === v); if (c) setAtt([...att, { name: c.name, email: c.email, partstat: 'NEEDS-ACTION', sent: false }]); } },
      { type: 'buttons', id: 'sendinv', grow: true, buttons: [{ label: 'Send Invitations', icon: 'send', disabled: !unsent, title: unsent ? `Mail the invitation to ${unsent} invitee${unsent > 1 ? 's' : ''}` : 'Everyone has been invited', action: () => this.invite(e) }] },
    ] });
    const file = vfs.get(e.file);
    if (file) sections.push({ title: 'Info', collapsed: true, fields: [
      { type: 'info', id: 'finfo', rows: [['Calendar', e.cal ? calOf(e.cal).name : 'Not in a calendar'], ['File', vfs.pathOf(e.file)]] },
      { type: 'buttons', id: 'fileacts', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(e.file) }] },
    ] });
  }
}
const patch0 = (changes, k) => changes.some(c => k in c.patch);

export default {
  id: 'calendar', name: 'Calendar', icon: 'calendar', description: 'Days, weeks, months and years', keywords: 'events schedule agenda date meeting repeat alert invite year',
  defaultSize: { w: 900, h: 640 },
  create: () => new Calendar(),
};
