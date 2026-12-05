// Calendar: the window is the calendar itself (day, week or month). Drag in the time grid
// to create an event, drag events to move them, drag their bottom edge to change the end.
// Everything else — the month navigator, Today, the view, the selected event's details,
// calendars and view options — lives in the inspector.
import { h, toast, clamp } from '../core/util.js';
import { isoDate, isoLocal, parseLocal, sameDay } from './lib/store.js';
import { view, calendars, calOf as calOfStore, events, eventById, eventOf, birthdays, onChange, defaultCal, createEvent, updateEvent, removeEvent as removeEventFile, createCalendar, setCalendar, FOLDER } from './lib/calstore.js';
import { vfs } from '../core/vfs.js';

const DAY = 864e5;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayOf = s => parseLocal(s.slice(0, 10));
const mins = s => { const d = parseLocal(s); return d.getHours() * 60 + d.getMinutes(); };
const atMin = (date, m) => isoLocal(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, m));
const fmtTime = m => { const d = new Date(2000, 0, 1, 0, m); return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };
const shiftDays = (s, n) => { const d = parseLocal(s); return isoLocal(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes())); };
const fmtDur = m => (m >= 60 ? `${Math.floor(m / 60)} h` + (m % 60 ? ` ${m % 60} min` : '') : `${m} min`);

// Events are .ics files in Home/Calendar/<Calendar>/ (see lib/calstore.js); view prefs are a small store.
const S = () => view.data;
const calOf = id => calOfStore(id);
function allEvents(around = new Date(), extra = null) {
  const y = around.getFullYear();
  const list = [...events(), ...birthdays(y - 1, y + 1)];
  if (extra && !list.some(e => e.id === extra.id)) list.push(extra);
  return list;
}
const visibleEvents = (around, extra) => allEvents(around, extra).filter(e => calOf(e.cal)?.visible !== false);
const onDay = (e, day) => (e.allDay ? dayOf(e.start) <= day && day <= dayOf(e.end) : sameDay(parseLocal(e.start), day));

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
    this.date = opened ? dayOf(opened.start) : params.date ? dayOf(params.date) : new Date();
    this.date = new Date(this.date.getFullYear(), this.date.getMonth(), this.date.getDate());
    this.selId = opened ? opened.id : params.event || null;
    this.root = h('div', { class: 'cal', tabIndex: 0 });
    el.append(this.root);
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.off = [onChange(() => { if (this.selId && !this.sel) this.selId = null; this.render(); })];
    this.render();
    this.scrollToMorning();
    this.tick = setInterval(() => this.placeNow(), 60_000);
  }
  unmount() { this.off.forEach(f => f()); clearInterval(this.tick); }
  focus() { this.root.focus({ preventScroll: true }); }
  serialize() { return { view: this.view, date: isoDate(this.date), event: this.selId, ...(this.extId ? { id: this.extId } : null) }; }
  get extra() { return this.extId ? eventOf(vfs.get(this.extId)) : null; }
  visible(around) { return visibleEvents(around, this.extra); }
  get sel() { return this.selId ? allEvents(this.date, this.extra).find(e => e.id === this.selId) || eventById(this.selId) : null; }
  get hh() { return S().settings.hourH; }
  emit() { this.ctx.emit('selectionchange', { date: isoDate(this.date), view: this.view, sel: this.selId }); }

  // ------------------------------------------------------------------ navigation
  days() {
    if (this.view === 'day') return [this.date];
    const ws = S().settings.weekStart;
    const start = addDays(this.date, -((this.date.getDay() - ws + 7) % 7));
    const all = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    return S().settings.weekends ? all : all.filter(d => d.getDay() % 6 !== 0);
  }
  go(date, view = this.view) {
    const keepScroll = this.view === view && view !== 'month';
    this.date = date; this.view = view;
    this.render();
    if (!keepScroll) this.scrollToMorning();
    this.ctx.persist();
  }
  step(dir) {
    const d = this.date;
    if (this.view === 'month') this.go(new Date(d.getFullYear(), d.getMonth() + dir, 1));
    else this.go(addDays(d, dir * (this.view === 'week' ? 7 : 1)));
  }
  today() { const n = new Date(); this.go(new Date(n.getFullYear(), n.getMonth(), n.getDate())); }
  scrollToMorning() { requestAnimationFrame(() => { if (this.scroller) this.scroller.scrollTop = this.hh * 7.5; }); }
  select(id) {
    this.selId = id;
    this.root.querySelectorAll('.cev').forEach(x => x.classList.toggle('sel', x.dataset.id === id));
    this.emit();
  }
  onKey(e) {
    if (e.target !== this.root) return;
    const ev = this.sel;
    if ((e.key === 'Delete' || e.key === 'Backspace') && ev && !ev.readOnly) { e.preventDefault(); this.remove(ev); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); this.step(-1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); this.step(1); }
    else if (e.key === 't' || e.key === 'T') this.today();
    else if (e.key === 'Escape') this.select(null);
  }

  // ------------------------------------------------------------------ rendering
  render() {
    this.root.className = 'cal cal-' + this.view;
    const t = this.view === 'month'
      ? this.date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
      : this.view === 'day' ? this.date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
        : (() => { const d = this.days(); const a = d[0], b = d[d.length - 1]; return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${b.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}` : `${a.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} – ${b.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`; })();
    this.ctx.setTitle(t);
    const top = this.scroller?.scrollTop;
    this.root.replaceChildren(this.view === 'month' ? this.monthView() : this.weekView());
    if (top != null && this.scroller) this.scroller.scrollTop = top;
    this.emit();
  }
  chip(e, cls = '') {
    const c = calOf(e.cal);
    const el = h('div', { class: 'cev ' + cls + (e.id === this.selId ? ' sel' : '') + (e.readOnly ? ' ro' : ''), dataset: { id: e.id }, style: { '--ec': c.color }, title: e.title },
      h('span', { class: 'cev-t' }, e.title || 'New Event'));
    return el;
  }
  weekView() {
    const days = this.days(), hh = this.hh, today = new Date();
    const evs = this.visible(this.date);
    const head = h('div', { class: 'cw-head' }, h('div', { class: 'cw-gut' }), days.map(d => {
      const b = h('button', { class: 'cw-day' + (sameDay(d, today) ? ' today' : '') + (sameDay(d, this.date) ? ' cur' : '') }, h('span', null, d.toLocaleDateString(undefined, { weekday: 'short' })), h('b', null, d.getDate()));
      b.addEventListener('click', () => { this.date = d; this.render(); });
      b.addEventListener('dblclick', () => this.go(d, 'day'));
      return b;
    }));
    const allday = h('div', { class: 'cw-allday' }, h('div', { class: 'cw-gut' }, 'all-day'), days.map(d => {
      const cell = h('div', { class: 'cw-adcell' }, evs.filter(e => e.allDay && onDay(e, d)).map(e => { const x = this.chip(e, 'allday'); this.wireChip(x, e); return x; }));
      cell.addEventListener('dblclick', ev => { if (ev.target === cell) this.create(d, 0, 0, true); });
      return cell;
    }));
    const gutter = h('div', { class: 'cw-gut cw-hours' }, Array.from({ length: 24 }, (_, i) => h('span', { style: { top: i * hh + 'px' } }, i ? fmtTime(i * 60) : '')));
    this.cols = days.map(d => {
      const col = h('div', { class: 'cw-col' + (sameDay(d, today) ? ' today' : '') + (d.getDay() % 6 === 0 ? ' weekend' : ''), style: { height: 24 * hh + 'px' } });
      col._day = d;
      for (const L of lanes(evs.filter(e => !e.allDay && onDay(e, d)))) {
        const e = L.e, s = mins(e.start), en = Math.max(s + 15, mins(e.end) || 24 * 60);
        const x = this.chip(e, 'timed');
        Object.assign(x.style, { top: s / 60 * hh + 'px', height: Math.max(18, (en - s) / 60 * hh - 2) + 'px', left: `calc(${L.lane / L.lanes * 100}% + 2px)`, width: `calc(${100 / L.lanes}% - 4px)` });
        x.append(h('span', { class: 'cev-time' }, fmtTime(s) + (e.location ? ' · ' + e.location : '')));
        if (en - s <= 30) x.classList.add('short');
        if (!e.readOnly) x.append(h('span', { class: 'cev-grip' }));
        this.wireTimed(x, e);
        col.append(x);
      }
      col.addEventListener('pointerdown', ev => { if (ev.target === col && ev.button === 0) this.dragCreate(ev, col); });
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
    const d = this.date, ws = S().settings.weekStart, today = new Date();
    const first = new Date(d.getFullYear(), d.getMonth(), 1);
    const start = addDays(first, -((first.getDay() - ws + 7) % 7));
    const evs = this.visible(d);
    const dows = h('div', { class: 'cm-dows' }, Array.from({ length: 7 }, (_, i) => h('span', null, addDays(start, i).toLocaleDateString(undefined, { weekday: 'short' }))));
    this.cells = [];
    const grid = h('div', { class: 'cm-grid' }, Array.from({ length: 42 }, (_, i) => {
      const day = addDays(start, i);
      const list = evs.filter(e => onDay(e, day)).sort((a, b) => (b.allDay - a.allDay) || a.start.localeCompare(b.start));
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
      cell.addEventListener('click', ev => { if (!ev.target.closest('.cev, .cm-more')) { this.date = day; this.selId = null; this.render(); } });
      cell.addEventListener('dblclick', ev => { if (!ev.target.closest('.cev, .cm-more')) this.create(day, 9 * 60, 10 * 60); });
      this.cells.push(cell);
      return cell;
    }));
    return h('div', { class: 'cm' }, dows, grid);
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
  dragCreate(e, col) {
    e.preventDefault();
    this.root.focus({ preventScroll: true });
    const m0 = Math.floor(this.minuteAt(col, e.clientY - this.hh / 8) / 15) * 15;
    const ghost = h('div', { class: 'cev timed ghost', style: { '--ec': calOf(this.defaultCal()).color } }, h('span', { class: 'cev-t' }, 'New Event'), h('span', { class: 'cev-time' }));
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
      else { this.date = col._day; this.select(null); this.render(); }
    });
  }
  wireTimed(x, e) {
    x.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      ev.stopPropagation(); ev.preventDefault();
      this.root.focus({ preventScroll: true });
      if (e.readOnly) { this.select(e.id); return; }
      const resizing = ev.target.classList.contains('cev-grip');
      const s0 = mins(e.start), e0 = Math.max(s0 + 15, mins(e.end) || 24 * 60), dur = e0 - s0;
      const grabbed = this.minuteAt(x.parentElement, ev.clientY) - s0;
      let moved = false, day = dayOf(e.start), s = s0, en = e0;
      this.select(e.id);
      this.drag(mv => {
        if (!moved && Math.hypot(mv.clientX - ev.clientX, mv.clientY - ev.clientY) < 4) return;
        moved = true;
        x.classList.add('dragging');
        if (resizing) { en = Math.max(s0 + 15, this.minuteAt(x.parentElement, mv.clientY)); x.style.height = (en - s0) / 60 * this.hh - 2 + 'px'; }
        else {
          const col = this.colAt(mv.clientX) || x.parentElement;
          s = clamp(this.minuteAt(col, mv.clientY) - grabbed, 0, 24 * 60 - dur); en = s + dur; day = col._day;
          if (x.parentElement !== col) col.append(x);
          Object.assign(x.style, { top: s / 60 * this.hh + 'px', left: '2px', width: 'calc(100% - 4px)' });
        }
        x.querySelector('.cev-time').textContent = `${fmtTime(s)} – ${fmtTime(en)}`;
      }, () => {
        if (!moved) return;
        this.update(e, { start: atMin(day, s), end: atMin(day, en) });
      });
    });
  }
  wireChip(x, e) {
    // all-day and month chips: click selects, drag moves to another day
    x.addEventListener('pointerdown', ev => {
      if (ev.button !== 0) return;
      ev.stopPropagation(); ev.preventDefault();
      this.root.focus({ preventScroll: true });
      this.select(e.id);
      if (e.readOnly) return;
      const targets = this.view === 'month' ? this.cells : [...this.root.querySelectorAll('.cw-adcell')].map((c, i) => Object.assign(c, { _day: this.days()[i] }));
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
        this.update(e, { start: shiftDays(e.start, shift), end: shiftDays(e.end, shift) });
      });
    });
    x.addEventListener('dblclick', ev => { ev.stopPropagation(); if (this.view === 'month') this.go(dayOf(e.start), 'day'); });
  }

  // ------------------------------------------------------------------ model
  defaultCal() { return defaultCal(); }
  create(day, a, b, allDay = false, fields = {}) {
    this.date = day;
    const e = createEvent({ cal: this.defaultCal(), title: 'New Event', ...fields, ...this.norm({ start: atMin(day, a), end: atMin(day, allDay ? 0 : b), allDay }) });
    this.selId = e.id;
    this.render();
    if (!fields.title) setTimeout(() => { const f = document.querySelector('#panel .f-evtitle input'); f?.focus(); f?.select(); }, 60);
    return e;
  }
  /** Public hook (Companion): add an event on `date` (minutes from midnight) and select it. */
  addEvent({ date, startMin = 0, endMin = 0, allDay = false, id, readOnly, ...fields }) {
    const { start, end, ...rest } = fields;
    const e = this.create(date, startMin, endMin, allDay, rest);
    return start ? this.update(e, { start, end: end || start, allDay }) || e : e;
  }
  /** Public hook (Companion): delete an event by id. */
  removeEvent(id) {
    const e = eventById(id);
    if (e) this.remove(e);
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
  update(e, patch) {
    if (!e || e.readOnly) return null;
    const next = this.norm({ ...e, ...patch });
    const changed = {};
    for (const k of Object.keys(next)) if (next[k] !== e[k]) changed[k] = next[k];
    return Object.keys(changed).length ? updateEvent(e.id, changed) : e;
  }
  /** Delete an event at once; Undo puts the same file back (same id, folder, name and content). */
  remove(e) {
    if (!e || e.readOnly) return;
    const n = vfs.get(e.id);
    const snap = n && { id: n.id, parent: n.parent, name: n.name, kind: n.kind, content: n.content, meta: n.meta ? { ...n.meta } : undefined };
    const wasExt = e.id === this.extId;
    this.selId = null;
    if (wasExt) this.extId = null;
    removeEventFile(e.id);
    toast(`Deleted “${e.title || 'New Event'}”`, snap ? { undo: () => {
      if (vfs.get(snap.id) || vfs.get(snap.parent)?.type !== 'dir') return;
      vfs.create(snap.parent, snap.name, { id: snap.id, kind: snap.kind, content: snap.content, ...(snap.meta ? { meta: snap.meta } : null) });
      if (wasExt) this.extId = snap.id;
      this.selId = snap.id;
      this.render();
    } } : undefined);
  }
  duplicate(e) {
    const { id, uid, ...rest } = e;
    const c = createEvent({ ...rest, start: shiftDays(e.start, 1), end: shiftDays(e.end, 1) });
    this.selId = c.id;
    this.render();
  }
  async newCalendar() {
    const name = await this.ctx.prompt({ title: 'New Calendar', message: 'A calendar is a folder in Home/Calendar; it groups events and gives them a color.', value: 'Untitled', ok: 'Create' });
    if (name) createCalendar(name);
  }

  // ------------------------------------------------------------------ menus & inspector
  getMenu() {
    const e = this.sel;
    return [
      { title: 'File', items: [
        { label: 'New Event', icon: 'plus', shortcut: 'Alt+N', action: () => this.newEventNow() },
        { label: 'New Calendar…', icon: 'folder-plus', action: () => this.newCalendar() },
        '-',
        { label: 'Duplicate', icon: 'copy', disabled: !e || e.readOnly, action: () => this.duplicate(e) },
        { label: 'Show in Files', icon: 'folder', disabled: !e || !vfs.get(e.id), action: () => this.ctx.reveal(e.id) },
        '-',
        { label: 'Delete', icon: 'trash', shortcut: 'Mod+Backspace', disabled: !e || e.readOnly, action: () => this.remove(e) },
      ] },
      { title: 'View', items: [
        { label: 'Day', checked: this.view === 'day', shortcut: 'Alt+1', action: () => this.go(this.date, 'day') },
        { label: 'Week', checked: this.view === 'week', shortcut: 'Alt+2', action: () => this.go(this.date, 'week') },
        { label: 'Month', checked: this.view === 'month', shortcut: 'Alt+3', action: () => this.go(this.date, 'month') },
        '-',
        { label: 'Today', icon: 'calendar', action: () => this.today() },
        { label: 'Previous', icon: 'chevron-left', action: () => this.step(-1) },
        { label: 'Next', icon: 'chevron-right', action: () => this.step(1) },
      ] },
    ];
  }

  getInspector() {
    const e = this.sel, st = S().settings, commit = () => view.commit({});
    const near = this.visible(this.date);
    const marks = [...new Set(near.flatMap(x => (x.allDay ? Array.from({ length: Math.round((dayOf(x.end) - dayOf(x.start)) / DAY) + 1 }, (_, i) => isoDate(addDays(dayOf(x.start), i))) : [x.start.slice(0, 10)])))];
    const sections = [
      // 1 · always open: moving around in time
      { title: 'Navigate', action: { icon: 'plus', title: 'New Event (Alt+N)', action: () => this.newEventNow() }, fields: [
        { type: 'calendar', id: 'month', value: isoDate(this.date), marks, weekStart: st.weekStart, range: this.view === 'week' ? this.days().map(isoDate) : null, onChange: v => this.go(dayOf(v)) },
        { type: 'buttons', id: 'step', grow: true, buttons: [
          { label: 'Today', icon: 'calendar', title: 'Go to today (T) · ← and → step', action: () => this.today() },
        ] },
        { type: 'segmented', id: 'view', value: this.view, options: [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }], onChange: v => this.go(this.date, v) },
      ] },
    ];
    // 2 · open: the selected event, or the selected day
    if (e) {
      const ro = !!e.readOnly;
      const s = mins(e.start), en = mins(e.end);
      sections.push({ title: 'Event', fields: ro ? [
        { type: 'info', id: 'ro', rows: [['Event', e.title], ['Date', dayOf(e.start).toLocaleDateString(undefined, { dateStyle: 'full' })], ['Calendar', calOf(e.cal).name]] },
        { type: 'note', id: 'ronote', text: e.notes + ' Birthdays come from Contacts.' },
        { type: 'buttons', id: 'roacts', grow: true, buttons: [{ label: 'Open Contact', icon: 'user', action: () => this.ctx.open('contacts', { id: e.contactId }) }, { label: 'Message', icon: 'message-circle', action: () => this.ctx.open('messages', { with: e.contactId }) }] },
      ] : [
        { type: 'text', id: 'title', className: 'f-evtitle', value: e.title, placeholder: 'Event title', onInput: v => this.update(e, { title: v }) },
        { type: 'toggle', id: 'allday', label: 'All-day', value: e.allDay, onChange: v => this.update(e, v ? { allDay: true, start: atMin(dayOf(e.start), 0), end: atMin(dayOf(e.start), 0) } : { allDay: false, start: atMin(dayOf(e.start), 9 * 60), end: atMin(dayOf(e.start), 10 * 60) }) },
        { type: 'date', id: 'sdate', label: e.allDay ? 'Starts' : 'Date', value: e.start.slice(0, 10), onChange: v => { const span = dayOf(e.end) - dayOf(e.start); const d = dayOf(v); this.update(e, { start: atMin(d, s), end: atMin(e.allDay ? new Date(d.getTime() + span) : d, en) }); this.date = d; } },
        e.allDay
          ? { type: 'date', id: 'edate', label: 'Ends', value: e.end.slice(0, 10), min: e.start.slice(0, 10), onChange: v => this.update(e, { end: atMin(dayOf(v), 0) }) }
          : { type: 'time', id: 'stime', label: 'Starts', value: e.start.slice(11, 16), step: 300, onChange: v => { const [hh, mm] = v.split(':').map(Number); const ns = hh * 60 + mm; this.update(e, { start: atMin(dayOf(e.start), ns), end: atMin(dayOf(e.start), Math.min(24 * 60, ns + (en - s))) }); } },
        e.allDay ? null : { type: 'time', id: 'etime', label: 'Ends', value: e.end.slice(11, 16), step: 300, onChange: v => { const [hh, mm] = v.split(':').map(Number); this.update(e, { end: atMin(dayOf(e.start), hh * 60 + mm) }); } },
        { type: 'select', id: 'cal', label: 'Calendar', value: e.cal || '', options: [...(e.cal ? [] : [{ value: '', label: 'Not in a calendar' }]), ...calendars().filter(c => !c.virtual).map(c => ({ value: c.id, label: c.name }))], onChange: v => { if (v) { this.update(e, { cal: v }); if (e.id === this.extId) this.extId = null; } } },
        { type: 'text', id: 'loc', icon: 'map-pin', value: e.location, placeholder: 'Location', onChange: v => this.update(e, { location: v.trim() }) },
        { type: 'textarea', id: 'notes', rows: 3, value: e.notes, placeholder: 'Notes', onChange: v => this.update(e, { notes: v }) },
        { type: 'note', id: 'dur', text: e.allDay ? `${Math.round((dayOf(e.end) - dayOf(e.start)) / DAY) + 1} day(s)` : `${fmtTime(s)} – ${fmtTime(en)} · ${fmtDur(Math.max(0, en - s))}` },
        { type: 'buttons', id: 'eacts', grow: true, buttons: [
          { label: 'Duplicate', icon: 'copy', title: 'Duplicate to the next day', action: () => this.duplicate(e) },
          { icon: 'mail', title: 'Invite by email', action: () => this.ctx.open('mail', { compose: { subject: 'Invitation: ' + e.title, body: `\n\nYou are invited to “${e.title}”\n${dayOf(e.start).toLocaleDateString(undefined, { dateStyle: 'full' })}${e.allDay ? '' : ', ' + fmtTime(s) + ' – ' + fmtTime(en)}${e.location ? '\n' + e.location : ''}\n` } }) },
          { icon: 'trash', title: 'Delete', danger: true, action: () => this.remove(e) },
        ] },
      ] });
      const file = vfs.get(e.id);
      if (file) sections.push({ title: 'Info', collapsed: true, fields: [
        { type: 'info', id: 'finfo', rows: [['Calendar', e.cal ? calOf(e.cal).name : 'Not in a calendar'], ['File', vfs.pathOf(e.id)]] },
        { type: 'buttons', id: 'fileacts', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(e.id) }] },
      ] });
    } else {
      const today = this.visible(this.date).filter(x => onDay(x, this.date)).sort((a, b) => (b.allDay - a.allDay) || a.start.localeCompare(b.start));
      sections.push({ title: 'Day', fields: [
        { type: 'note', id: 'daylabel', text: this.date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) },
        { type: 'list', id: 'dayevs', empty: 'Nothing planned. Drag in the calendar to add an event.',
          items: today.map(x => ({ id: x.id, label: x.title, sub: x.allDay ? 'All day' : `${fmtTime(mins(x.start))} – ${fmtTime(mins(x.end))}${x.location ? ' · ' + x.location : ''}`, color: calOf(x.cal).color, action: () => this.select(x.id) })) },
      ] });
      const now = Date.now();
      const up = this.visible(this.date).filter(x => parseLocal(x.end || x.start).getTime() + (x.allDay ? DAY : 0) > now).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 6);
      sections.push({ title: 'Upcoming', fields: [{
        type: 'list', id: 'up', empty: 'Nothing coming up.',
        items: up.map(x => ({ id: x.id, label: x.title, sub: dayOf(x.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + (x.allDay ? '' : ' · ' + fmtTime(mins(x.start))), color: calOf(x.cal).color, action: () => { this.date = dayOf(x.start); this.selId = x.id; this.render(); } })),
      }] });
    }
    // 3 · collapsed: calendars and view options
    sections.push({ title: 'Calendars', collapsed: true, fields: [
      { type: 'list', id: 'cals', items: calendars().map(c => ({ id: c.id, label: c.name, sub: c.visible ? 'Shown' : 'Hidden', color: c.color, active: c.visible, action: e2 => (e2?.altKey && !c.virtual ? this.ctx.open('files', { id: c.id }) : setCalendar(c.id, { visible: !c.visible })) })) },
      e && !e.readOnly && e.cal ? { type: 'color', id: 'calcolor', label: `Color of “${calOf(e.cal).name}”`, value: calOf(e.cal).color, onChange: v => { if (v) setCalendar(e.cal, { color: v }); } } : null,
      { type: 'buttons', id: 'newcal', grow: true, buttons: [{ label: 'New Calendar…', icon: 'plus', action: () => this.newCalendar() }, { icon: 'folder', title: 'Show in Files', action: () => { const c = e && !e.readOnly && e.cal && vfs.get(e.cal) ? e.cal : FOLDER; if (vfs.get(c)) this.ctx.reveal(c); else this.ctx.open('files', { id: 'root' }); } }] },
    ] });
    sections.push({ title: 'View Options', collapsed: true, fields: [
      { type: 'segmented', id: 'ws', label: 'Week starts on', value: st.weekStart, options: [{ value: 1, label: 'Monday' }, { value: 0, label: 'Sunday' }], onChange: v => { st.weekStart = v; commit(); } },
      { type: 'toggle', id: 'we', label: 'Show weekends', value: st.weekends, onChange: v => { st.weekends = v; commit(); } },
      { type: 'segmented', id: 'hh', label: 'Hour height', value: st.hourH, options: [{ value: 32, label: 'Compact' }, { value: 44, label: 'Regular' }, { value: 60, label: 'Roomy' }], onChange: v => { st.hourH = v; commit(); this.scrollToMorning(); } },
    ] });
    return { scope: 'calendar', sections };
  }
}

export default {
  id: 'calendar', name: 'Calendar', icon: 'calendar', description: 'Days, weeks and months', keywords: 'events schedule agenda date meeting',
  defaultSize: { w: 900, h: 640 },
  create: () => new Calendar(),
};
