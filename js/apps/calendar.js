// Calendar: the window is the calendar itself (day, week or month). Drag in the time grid
// to create an event, drag events to move them, drag their bottom edge to change the end.
// Everything else — the month navigator, Today, the view, the selected event's details,
// calendars and view options — lives in the inspector.
import { h, toast, clamp } from '../core/util.js';
import { makeStore, newId, isoDate, isoLocal, parseLocal, sameDay } from './lib/store.js';
import { people } from './lib/people.js';

const DAY = 864e5;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dayOf = s => parseLocal(s.slice(0, 10));
const mins = s => { const d = parseLocal(s); return d.getHours() * 60 + d.getMinutes(); };
const atMin = (date, m) => isoLocal(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, m));
const fmtTime = m => { const d = new Date(2000, 0, 1, 0, m); return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };
const shiftDays = (s, n) => { const d = parseLocal(s); return isoLocal(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes())); };
const fmtDur = m => (m >= 60 ? `${Math.floor(m / 60)} h` + (m % 60 ? ` ${m % 60} min` : '') : `${m} min`);

function seed() {
  const now = new Date();
  const mon = addDays(now, -((now.getDay() + 6) % 7));
  const at = (dd, hh, mm = 0) => isoLocal(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + dd, hh, mm));
  const e = (cal, title, start, end, extra = {}) => ({ id: newId('e'), cal, title, start, end, allDay: false, location: '', notes: '', ...extra });
  return {
    calendars: [
      { id: 'work', name: 'Work', color: '#3b82f6', visible: true },
      { id: 'home', name: 'Home', color: '#10b981', visible: true },
      { id: 'personal', name: 'Personal', color: '#8b5cf6', visible: true },
      { id: 'birthdays', name: 'Birthdays', color: '#ec4899', visible: true, virtual: true },
    ],
    settings: { weekStart: 1, weekends: true, hourH: 44 },
    events: [
      e('work', 'Design review', at(0, 10), at(0, 11, 30), { location: 'Studio', notes: 'Inspector mockups, round two.' }),
      e('work', 'Roadmap sync', at(1, 14), at(1, 15), { location: 'Room 3', notes: 'Agenda in Project X/Roadmap.doc' }),
      e('personal', 'Climbing', at(3, 19), at(3, 21), { location: 'Boulder gym' }),
      e('work', 'Focus time', at(2, 9), at(2, 12)),
      e('work', 'Lunch with Priya', at(2, 12, 30), at(2, 13, 30), { location: 'Café Lumen' }),
      e('home', 'Groceries', at(4, 17, 30), at(4, 18, 15)),
      e('work', '1:1 Theo', at(4, 11), at(4, 11, 30)),
      e('home', 'Sunday lunch at Mum’s', at(6, 13), at(6, 16), { location: 'Mum’s place' }),
      e('personal', 'Essay deadline', at(9, 0), at(9, 0), { allDay: true, notes: 'Send to Priya.' }),
      e('personal', 'Weekend in the mountains', at(12, 0), at(13, 0), { allDay: true }),
      e('work', 'Team offsite', at(-5, 0), at(-4, 0), { allDay: true }),
      e('work', 'Standup', at(7, 9, 30), at(7, 9, 45)),
      e('work', 'Design review', at(7, 10), at(7, 11, 30)),
    ],
  };
}
const store = makeStore('calendar', seed);
const S = () => store.data;
const calOf = id => S().calendars.find(c => c.id === id) || S().calendars[0];

// Birthdays come from Contacts (read-only events).
function birthdays(y0, y1) {
  const out = [];
  for (const c of people.data.list) {
    if (!/^\d{4}-\d\d-\d\d$/.test(c.birthday || '')) continue;
    for (let y = y0; y <= y1; y++) {
      const d = `${y}${c.birthday.slice(4)}T00:00`;
      out.push({ id: `bd-${c.id}-${y}`, cal: 'birthdays', title: `${c.name.split(' ')[0]}’s birthday`, start: d, end: d, allDay: true, readOnly: true, contactId: c.id, location: '', notes: `${c.name} turns ${y - +c.birthday.slice(0, 4)}.` });
    }
  }
  return out;
}
function allEvents(around = new Date()) {
  const y = around.getFullYear();
  return [...S().events, ...birthdays(y - 1, y + 1)];
}
const visibleEvents = around => allEvents(around).filter(e => calOf(e.cal)?.visible !== false);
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
    this.date = params.date ? dayOf(params.date) : new Date();
    this.date = new Date(this.date.getFullYear(), this.date.getMonth(), this.date.getDate());
    this.selId = params.event || null;
    this.root = h('div', { class: 'cal', tabIndex: 0 });
    el.append(this.root);
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.off = [store.on(() => this.render()), people.on(() => this.render())];
    this.render();
    this.scrollToMorning();
    this.tick = setInterval(() => this.placeNow(), 60_000);
  }
  unmount() { this.off.forEach(f => f()); clearInterval(this.tick); }
  focus() { this.root.focus({ preventScroll: true }); }
  serialize() { return { view: this.view, date: isoDate(this.date), event: this.selId }; }
  get sel() { return this.selId ? allEvents(this.date).find(e => e.id === this.selId) || null : null; }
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
    const evs = visibleEvents(this.date);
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
    const evs = visibleEvents(d);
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
  defaultCal() { return S().calendars.find(c => !c.virtual && c.visible)?.id || 'work'; }
  create(day, a, b, allDay = false) {
    const e = { id: newId('e'), cal: this.defaultCal(), title: 'New Event', start: atMin(day, a), end: atMin(day, allDay ? 0 : b), allDay, location: '', notes: '' };
    S().events.push(e);
    this.selId = e.id;
    this.date = day;
    store.commit({ id: e.id });
    setTimeout(() => { const f = document.querySelector('#panel .f-evtitle input'); f?.focus(); f?.select(); }, 60);
    return e;
  }
  /** Public hook (Companion): add an event on `date` (minutes from midnight) and select it. */
  addEvent({ date, startMin = 0, endMin = 0, allDay = false, ...fields }) {
    const e = this.create(date, startMin, endMin, allDay);
    this.update(e, fields);
    return e;
  }
  /** Public hook (Companion): delete an event by id. */
  removeEvent(id) {
    const e = S().events.find(x => x.id === id);
    if (e) this.remove(e);
  }
  newEventNow() {
    const n = new Date();
    const m = sameDay(this.date, n) ? Math.min(23 * 60, (n.getHours() + 1) * 60) : 9 * 60;
    this.create(this.date, m, m + 60);
  }
  update(e, patch) {
    if (e.readOnly) return;
    Object.assign(e, patch);
    if (!e.allDay && mins(e.end) <= mins(e.start) && sameDay(parseLocal(e.end), parseLocal(e.start))) e.end = atMin(dayOf(e.start), Math.min(24 * 60, mins(e.start) + 30));
    if (e.allDay && e.end < e.start) e.end = e.start;
    store.commit({ id: e.id });
  }
  remove(e) {
    if (e.readOnly) return;
    S().events = S().events.filter(x => x !== e);
    this.selId = null;
    store.commit({});
    toast(`Deleted “${e.title}”`);
  }
  duplicate(e) {
    const c = { ...e, id: newId('e'), title: e.title };
    Object.assign(c, { start: shiftDays(e.start, 1), end: shiftDays(e.end, 1) });
    S().events.push(c);
    this.selId = c.id;
    store.commit({ id: c.id });
  }
  async newCalendar() {
    const name = await this.ctx.prompt({ title: 'New Calendar', message: 'Calendars group events and give them a color.', value: 'Untitled', ok: 'Create' });
    if (!name) return;
    const colors = ['#f97316', '#06b6d4', '#eab308', '#ef4444', '#64748b'];
    S().calendars.splice(S().calendars.length - 1, 0, { id: newId('cal'), name, color: colors[S().calendars.length % colors.length], visible: true });
    store.commit({});
  }

  // ------------------------------------------------------------------ menus & inspector
  getMenu() {
    const e = this.sel;
    return [
      { title: 'Event', items: [
        { label: 'New Event', icon: 'plus', shortcut: 'Alt+N', action: () => this.newEventNow(), pin: true },
        { label: 'Duplicate', icon: 'copy', disabled: !e || e.readOnly, action: () => this.duplicate(e) },
        { label: 'Delete', icon: 'trash', shortcut: 'Mod+Backspace', disabled: !e || e.readOnly, action: () => this.remove(e) },
        '-',
        { label: 'New Calendar…', icon: 'plus', action: () => this.newCalendar() },
      ] },
      { title: 'View', items: [
        { label: 'Day', checked: this.view === 'day', shortcut: 'Alt+1', action: () => this.go(this.date, 'day') },
        { label: 'Week', checked: this.view === 'week', shortcut: 'Alt+2', action: () => this.go(this.date, 'week') },
        { label: 'Month', checked: this.view === 'month', shortcut: 'Alt+3', action: () => this.go(this.date, 'month') },
        '-',
        { label: 'Today', icon: 'home', action: () => this.today(), pin: true },
        { label: 'Previous', icon: 'chevron-left', action: () => this.step(-1) },
        { label: 'Next', icon: 'chevron-right', action: () => this.step(1) },
      ] },
    ];
  }

  getInspector() {
    const e = this.sel, st = S().settings;
    const near = visibleEvents(this.date);
    const marks = [...new Set(near.flatMap(x => (x.allDay ? Array.from({ length: Math.round((dayOf(x.end) - dayOf(x.start)) / DAY) + 1 }, (_, i) => isoDate(addDays(dayOf(x.start), i))) : [x.start.slice(0, 10)])))];
    const sections = [
      // 1 · always open: moving around in time
      { title: 'Navigate', fields: [
        { type: 'calendar', id: 'month', value: isoDate(this.date), marks, weekStart: st.weekStart, range: this.view === 'week' ? this.days().map(isoDate) : null, onChange: v => this.go(dayOf(v)) },
        { type: 'buttons', id: 'step', grow: true, buttons: [
          { icon: 'chevron-left', title: 'Previous (←)', action: () => this.step(-1) },
          { label: 'Today', action: () => this.today() },
          { icon: 'chevron-right', title: 'Next (→)', action: () => this.step(1) },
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
        { type: 'select', id: 'cal', label: 'Calendar', value: e.cal, options: S().calendars.filter(c => !c.virtual).map(c => ({ value: c.id, label: c.name })), onChange: v => this.update(e, { cal: v }) },
        { type: 'text', id: 'loc', icon: 'map-pin', value: e.location, placeholder: 'Location', onChange: v => this.update(e, { location: v.trim() }) },
        { type: 'textarea', id: 'notes', rows: 3, value: e.notes, placeholder: 'Notes', onChange: v => this.update(e, { notes: v }) },
        { type: 'note', id: 'dur', text: e.allDay ? `${Math.round((dayOf(e.end) - dayOf(e.start)) / DAY) + 1} day(s)` : `${fmtTime(s)} – ${fmtTime(en)} · ${fmtDur(Math.max(0, en - s))}` },
        { type: 'buttons', id: 'eacts', grow: true, buttons: [
          { label: 'Duplicate', icon: 'copy', title: 'Duplicate to the next day', action: () => this.duplicate(e) },
          { icon: 'mail', title: 'Invite by email', action: () => this.ctx.open('mail', { compose: { subject: 'Invitation: ' + e.title, body: `\n\nYou are invited to “${e.title}”\n${dayOf(e.start).toLocaleDateString(undefined, { dateStyle: 'full' })}${e.allDay ? '' : ', ' + fmtTime(s) + ' – ' + fmtTime(en)}${e.location ? '\n' + e.location : ''}\n` } }) },
          { icon: 'trash', title: 'Delete event', danger: true, action: () => this.remove(e) },
        ] },
      ] });
    } else {
      const today = visibleEvents(this.date).filter(x => onDay(x, this.date)).sort((a, b) => (b.allDay - a.allDay) || a.start.localeCompare(b.start));
      sections.push({ title: 'Day', fields: [
        { type: 'note', id: 'daylabel', text: this.date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) },
        { type: 'list', id: 'dayevs', empty: 'Nothing planned. Drag in the calendar to add an event.',
          items: today.map(x => ({ id: x.id, label: x.title, sub: x.allDay ? 'All day' : `${fmtTime(mins(x.start))} – ${fmtTime(mins(x.end))}${x.location ? ' · ' + x.location : ''}`, color: calOf(x.cal).color, action: () => this.select(x.id) })) },
        { type: 'buttons', id: 'new', grow: true, buttons: [{ label: 'New Event', icon: 'plus', action: () => this.newEventNow() }] },
      ] });
      const now = Date.now();
      const up = visibleEvents(this.date).filter(x => parseLocal(x.end || x.start).getTime() + (x.allDay ? DAY : 0) > now).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 6);
      sections.push({ title: 'Upcoming', fields: [{
        type: 'list', id: 'up', empty: 'Nothing coming up',
        items: up.map(x => ({ id: x.id, label: x.title, sub: dayOf(x.start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + (x.allDay ? '' : ' · ' + fmtTime(mins(x.start))), color: calOf(x.cal).color, action: () => { this.date = dayOf(x.start); this.selId = x.id; this.render(); } })),
      }] });
    }
    // 3 · collapsed: calendars and view options
    sections.push({ title: 'Calendars', collapsed: true, fields: [
      { type: 'list', id: 'cals', items: S().calendars.map(c => ({ id: c.id, label: c.name, sub: c.visible ? 'Shown' : 'Hidden', color: c.color, active: c.visible, action: () => { c.visible = !c.visible; store.commit({}); } })) },
      e && !e.readOnly ? { type: 'color', id: 'calcolor', label: `Color of “${calOf(e.cal).name}”`, value: calOf(e.cal).color, onChange: v => { if (v) { calOf(e.cal).color = v; store.commit({}); } } } : null,
      { type: 'buttons', id: 'newcal', grow: true, buttons: [{ label: 'New Calendar…', icon: 'plus', action: () => this.newCalendar() }] },
    ] });
    sections.push({ title: 'View Options', collapsed: true, fields: [
      { type: 'segmented', id: 'ws', label: 'Week starts on', value: st.weekStart, options: [{ value: 1, label: 'Monday' }, { value: 0, label: 'Sunday' }], onChange: v => { st.weekStart = v; store.commit({}); } },
      { type: 'toggle', id: 'we', label: 'Show weekends', value: st.weekends, onChange: v => { st.weekends = v; store.commit({}); } },
      { type: 'segmented', id: 'hh', label: 'Hour height', value: st.hourH, options: [{ value: 32, label: 'Compact' }, { value: 44, label: 'Regular' }, { value: 60, label: 'Roomy' }], onChange: v => { st.hourH = v; store.commit({}); this.scrollToMorning(); } },
    ] });
    return { scope: 'calendar', sections };
  }
}

export default {
  id: 'calendar', name: 'Calendar', icon: 'calendar', description: 'Days, weeks and months', keywords: 'events schedule agenda date meeting',
  defaultSize: { w: 900, h: 640 },
  create: () => new Calendar(),
};
