// Tasks: to-dos as tiny documents. Each task is a readable `.task` file (js/apps/lib/taskfile.js);
// a list is a folder in Home/Tasks (manual order in the folder's meta.order), the smart lists
// (Today, Upcoming, Flagged, Done) are smart folders there. The window is the list: checkboxes,
// inline title editing, drag to reorder (drag out of the window to drop the tasks elsewhere),
// rubber-band and Mod/Shift selection, right-click menus. Everything else is in the inspector.
import { h, toast, modDown, formatDate } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { icon } from '../core/icons.js';
import { dnd } from '../core/dnd.js';
import { nodesToPayload } from '../core/payload.js';
import { load, save } from '../core/storage.js';
import { isoDate } from './lib/store.js';
import { ROOT, INBOX, SMART, PRIORITIES, PRIORITY_COLOR, parseTask, formatTask, taskFileName, ensureTasks, isTask, taskLists, smartLists, readTask } from './lib/taskfile.js';

const prefs = Object.assign({ showDone: false, showNotes: true }, load('tasks-prefs', {}));
const savePrefs = () => { save('tasks-prefs', prefs); bus.emit('tasks-prefs'); };
const dayISO = n => { const d = new Date(); d.setDate(d.getDate() + n); return isoDate(d); };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** "Today", "Tomorrow", "Mon", "12 Dec" (+ time) and whether it is overdue. */
function dueLabel(due) {
  if (!due) return null;
  const [d, t] = due.split('T');
  const today = dayISO(0);
  const day = d === today ? 'Today' : d === dayISO(1) ? 'Tomorrow' : d === dayISO(-1) ? 'Yesterday'
    : new Date(d + 'T00:00').toLocaleDateString(undefined, Math.abs(new Date(d + 'T00:00') - Date.now()) < 6 * 864e5 ? { weekday: 'short' } : { day: 'numeric', month: 'short' });
  return { text: day + (t && t !== '00:00' ? ' ' + t : ''), overdue: d < today, today: d === today };
}

class Tasks {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ensureTasks();
    this.sel = new Set();
    this.anchor = null;
    this.recent = new Set(); // just completed: still shown for a moment
    this.cur = [];
    this.title = h('h1', { class: 'tk-h1' });
    this.count = h('div', { class: 'tk-count' });
    this.rows = h('div', { class: 'tk-rows' });
    this.empty = h('div', { class: 'tk-empty' });
    this.content = h('div', { class: 'tasks', tabIndex: 0 }, h('header', { class: 'tk-head' }, this.title, this.count), this.rows, this.empty);
    el.append(this.content);
    this.content.addEventListener('pointerdown', e => this.onDown(e));
    this.content.addEventListener('dblclick', e => { const r = e.target.closest('.tk-row'); if (r && !e.target.closest('.tk-check')) this.startEdit(r.dataset.id); });
    this.content.addEventListener('keydown', e => this.onKey(e));
    this.off = [
      bus.on('vfs', () => this.onVfs()),
      bus.on('tasks-prefs', () => { this.render(); this.emit(); }),
    ];
    const n = vfs.get(params.id);
    if (isTask(n)) { this.list = n.parent; this.sel.add(n.id); this.anchor = n.id; }
    else if (n?.type === 'dir' && (n.parent === ROOT)) this.list = n.id;
    else this.list = vfs.get(params.list) ? params.list : (vfs.get(INBOX) ? INBOX : taskLists()[0]?.id || null);
    this.render();
    this.emit();
    if (this.sel.size) requestAnimationFrame(() => this.rowEl([...this.sel][0])?.scrollIntoView({ block: 'nearest' }));
  }
  unmount() { this.off.forEach(f => f()); clearTimeout(this.recentT); }
  focus() { if (!this.editing) this.content.focus({ preventScroll: true }); }
  serialize() { return { list: this.list }; }

  // ---- shared hooks
  document() { return this.listNode?.id || null; }
  selectedNodes() { return [...this.sel].filter(id => vfs.get(id)); }

  get listNode() { return vfs.get(this.list); }
  get isSmart() { return vfs.isSmart(this.listNode); }
  smartSpec() { return SMART.find(s => s.id === this.list); }
  selected() { return this.cur.filter(n => this.sel.has(n.id)); }
  rowEl(id) { return this.rows.querySelector(`.tk-row[data-id="${CSS.escape(id)}"]`); }
  emit() { this.ctx.emit('selectionchange', { list: this.list, sel: [...this.sel] }); }

  onVfs() {
    if (this.busy) return;
    if (!this.listNode) this.list = vfs.get(INBOX) ? INBOX : taskLists()[0]?.id || null;
    if (this.editing) { this.emit(); return; } // re-render after the edit
    this.render();
    this.emit();
  }

  // ---- data
  /** All tasks of a real list, in manual order (unknown ones appended, oldest first). */
  ordered(listId) {
    const f = vfs.get(listId);
    const kids = vfs.children(listId).filter(isTask);
    const pos = new Map((f?.meta?.order || []).map((id, i) => [id, i]));
    return kids.sort((a, b) => (pos.get(a.id) ?? 1e6 + a.created / 1e13) - (pos.get(b.id) ?? 1e6 + b.created / 1e13));
  }
  /** What the window shows. */
  listing() {
    const f = this.listNode;
    if (!f) return [];
    if (vfs.isSmart(f)) {
      const all = vfs.list(f.id).filter(isTask);
      const key = n => vfs.props(n).due || '9999';
      return this.list === 'tasks-done' ? all.sort((a, b) => b.modified - a.modified)
        : all.sort((a, b) => key(a).localeCompare(key(b)) || PRIORITIES.indexOf(vfs.props(a).priority) - PRIORITIES.indexOf(vfs.props(b).priority));
    }
    return this.ordered(f.id).filter(n => prefs.showDone || !vfs.props(n).done || this.recent.has(n.id));
  }
  saveOrder(listId, ids) {
    const f = vfs.get(listId);
    if (!f) return;
    this.busy = true;
    try { vfs.update(listId, { meta: { ...f.meta, order: ids } }); } finally { this.busy = false; }
  }
  /** Change fields of a task file (and its name when the title changes). */
  setTask(id, patch) {
    const n = vfs.get(id);
    if (!isTask(n)) return;
    const x = { ...parseTask(n.content), ...patch, list: vfs.get(n.parent)?.name || '' };
    const content = formatTask(x);
    if (content !== n.content) vfs.update(id, { content });
    const want = taskFileName(x.title);
    if ('title' in patch && want.toLowerCase() !== n.name.toLowerCase()) vfs.rename(id, vfs.uniqueName(n.parent, want, id));
  }
  setMany(ids, patch) { ids.forEach(id => this.setTask(id, patch)); }

  toggleDone(ids, value) {
    const list = ids.map(id => vfs.get(id)).filter(isTask);
    if (!list.length) return;
    const v = value ?? !list.every(n => vfs.props(n).done);
    if (v && !prefs.showDone && !this.isSmart) {
      list.forEach(n => this.recent.add(n.id));
      clearTimeout(this.recentT);
      this.recentT = setTimeout(() => { this.recent.clear(); this.render(); this.emit(); }, 1100);
    }
    this.setMany(list.map(n => n.id), { done: v });
    if (v && list.length > 1) toast(`Completed ${list.length} tasks`, { undo: () => this.setMany(list.map(n => n.id), { done: false }) });
  }
  moveTo(ids, listId) {
    const dest = vfs.get(listId);
    if (!dest) return;
    const order = this.ordered(listId).map(n => n.id);
    for (const id of ids) {
      const n = vfs.get(id);
      if (!isTask(n) || n.parent === listId) continue;
      vfs.move(id, listId);
      order.push(id);
      this.setTask(id, {});
    }
    this.saveOrder(listId, order);
    if (!this.isSmart) { ids.forEach(id => this.sel.delete(id)); this.render(); this.emit(); }
  }
  remove(ids) {
    const list = ids.map(id => vfs.get(id)).filter(isTask);
    if (!list.length) return;
    const backup = list.map(n => ({ parent: n.parent, name: n.name, id: n.id, content: n.content, order: vfs.get(n.parent)?.meta?.order?.slice() }));
    list.forEach(n => { this.sel.delete(n.id); vfs.remove(n.id); });
    this.emit();
    toast(list.length > 1 ? `Deleted ${list.length} tasks` : `Deleted “${parseTask(list[0].content).title || list[0].name}”`, { undo: () => {
      for (const b of backup) {
        if (!vfs.get(b.parent) || vfs.get(b.id)) continue;
        vfs.create(b.parent, b.name, { id: b.id, kind: 'task', content: b.content });
        if (b.order) this.saveOrder(b.parent, b.order);
      }
    } });
  }
  duplicate(ids) {
    const made = ids.map(id => vfs.get(id)).filter(isTask).map(n => {
      const c = vfs.create(n.parent, n.name, { kind: 'task', content: n.content });
      const order = this.ordered(n.parent).map(x => x.id).filter(x => x !== c.id);
      order.splice(order.indexOf(n.id) + 1, 0, c.id);
      this.saveOrder(n.parent, order);
      return c;
    });
    if (!made.length) return;
    this.sel = new Set(made.map(c => c.id));
    this.render(); this.emit();
  }
  /** A new task in this list (in a smart list: in the Inbox, matching the smart list) — edited in place. */
  newTask(fields = {}, edit = true) {
    ensureTasks();
    let dest = this.listNode;
    const preset = {};
    if (!dest || vfs.isSmart(dest)) {
      if (this.list === 'tasks-today') preset.due = dayISO(0);
      if (this.list === 'tasks-upcoming') preset.due = dayISO(1);
      if (this.list === 'tasks-flagged') preset.flagged = true;
      dest = vfs.get(INBOX) || taskLists()[0];
    }
    if (!dest) return null;
    const x = { title: '', done: false, ...preset, ...fields, list: dest.name };
    this.busy = true;
    let n;
    try {
      n = vfs.create(dest.id, taskFileName(x.title || 'New Task'), { kind: 'task', content: formatTask(x), meta: edit && !x.title ? { fresh: true } : {} });
      const order = this.ordered(dest.id).map(t => t.id).filter(id => id !== n.id);
      const after = [...this.sel].filter(id => order.includes(id)).pop();
      order.splice(after ? order.indexOf(after) + 1 : order.length, 0, n.id);
      this.saveOrder(dest.id, order);
    } finally { this.busy = false; }
    this.sel = new Set([n.id]); this.anchor = n.id;
    this.render(); this.emit();
    if (edit) requestAnimationFrame(() => this.startEdit(n.id));
    return n;
  }
  async newList() {
    const name = await this.ctx.prompt({ title: 'New List', message: 'A list is a folder in Home/Tasks.', value: 'New List', ok: 'Create' });
    if (!name?.trim()) return;
    ensureTasks();
    const f = vfs.create(ROOT, name.trim(), { type: 'dir', meta: { tasklist: true, order: [] } });
    this.go(f.id);
  }
  async renameList(id = this.list) {
    const f = vfs.get(id);
    if (!f || vfs.isSmart(f)) return;
    const name = await this.ctx.prompt({ title: 'Rename List', value: f.name, ok: 'Rename' });
    if (!name?.trim() || name.trim() === f.name) return;
    vfs.rename(id, name.trim());
    this.ordered(id).forEach(n => this.setTask(n.id, {}));
  }
  async deleteList(id = this.list) {
    const f = vfs.get(id);
    if (!f || id === INBOX) return;
    const nTasks = vfs.isSmart(f) ? 0 : vfs.children(id).filter(isTask).length;
    if (!(await this.ctx.confirm({ title: `Delete the list “${f.name}”?`, message: nTasks ? `Its ${nTasks} task${nTasks > 1 ? 's' : ''} will be deleted too. This can’t be undone.` : 'This can’t be undone.', ok: 'Delete', danger: true }))) return;
    if (this.list === id) this.list = INBOX;
    vfs.remove(id);
  }
  go(listId, newWindow = false) {
    if (newWindow) { this.ctx.open('tasks', { list: listId }); return; }
    if (this.editing) this.commitEdit();
    this.list = listId;
    this.sel.clear(); this.anchor = null; this.recent.clear();
    this.render(); this.emit();
    this.content.scrollTop = 0;
  }

  // ---- rendering
  render() {
    const f = this.listNode;
    this.ctx.setTitle(f ? f.name : 'Tasks');
    const list = this.cur = this.listing();
    const shown = new Set(list.map(n => n.id));
    [...this.sel].forEach(id => shown.has(id) || this.sel.delete(id));
    this.title.textContent = f ? f.name : 'Tasks';
    this.title.style.color = this.isSmart ? 'var(--tk-accent)' : '';
    const open = list.filter(n => !vfs.props(n).done).length;
    this.count.textContent = this.list === 'tasks-done' ? `${list.length} completed` : `${open} open`;
    const prev = new Map([...this.rows.children].map(r => [r.dataset.id, r]));
    this.rows.replaceChildren(...list.map(n => this.row(n, prev.get(n.id))));
    this.empty.hidden = !!list.length;
    this.empty.replaceChildren(icon(this.smartSpec()?.icon || 'check', 30, 1.4),
      h('div', null, this.list === 'tasks-done' ? 'Nothing completed yet.' : this.isSmart ? 'Nothing here — well done.' : 'No tasks.'),
      this.list !== 'tasks-done' ? h('small', null, 'Add one with + in the inspector (Alt+N).') : null);
  }
  row(n, old) {
    const x = readTask(n);
    const p = vfs.props(n);
    const due = dueLabel(x.due);
    const subs = [];
    if (due) subs.push(h('span', { class: 'tk-due' + (due.overdue && !x.done ? ' over' : due.today ? ' today' : '') }, icon('calendar', 12), due.text));
    if (this.isSmart) subs.push(h('span', { class: 'tk-list' }, p.list));
    if (x.notes && prefs.showNotes) subs.push(h('span', { class: 'tk-notes' }, x.notes.split('\n')[0]));
    const check = h('button', { class: 'tk-check', title: x.done ? 'Mark as Not Done' : 'Mark as Done', 'aria-label': x.done ? 'Mark as Not Done' : 'Mark as Done', 'aria-pressed': String(x.done), style: { '--pc': PRIORITY_COLOR[x.priority] || null } }, icon('check', 12, 3));
    const r = h('div', { class: 'tk-row' + (x.done ? ' done' : '') + (this.sel.has(n.id) ? ' sel' : '') + (this.recent.has(n.id) ? ' leaving' : '') + (x.priority ? ' pr-' + x.priority : ''), dataset: { id: n.id }, role: 'listitem' },
      check,
      h('div', { class: 'tk-main' },
        h('div', { class: 'tk-title' }, x.priority === 'high' ? h('span', { class: 'tk-bang' }, '!! ') : x.priority === 'medium' ? h('span', { class: 'tk-bang' }, '! ') : null, h('span', { class: 'tk-tx' }, x.title || 'Untitled')),
        subs.length ? h('div', { class: 'tk-sub' }, subs) : null),
      x.flagged ? h('span', { class: 'tk-flag', title: 'Flagged' }, icon('flag', 14)) : null);
    if (old && !old.classList.contains('done') && x.done) r.classList.add('just-done');
    return r;
  }
  syncSel() {
    this.rows.querySelectorAll('.tk-row').forEach(r => r.classList.toggle('sel', this.sel.has(r.dataset.id)));
    this.emit();
  }

  // ---- pointer: select, check, reorder, drag out, rubber band
  onDown(e) {
    if (e.button !== 0) return;
    const r = e.target.closest('.tk-row');
    if (e.target.closest('.tk-check')) { e.preventDefault(); if (r) this.toggleDone(this.sel.has(r.dataset.id) && this.sel.size > 1 ? [...this.sel] : [r.dataset.id]); return; }
    if (r && this.editing === r.dataset.id && e.target.closest('.tk-tx')) return; // caret placement
    if (this.editing) this.commitEdit();
    if (!r) { this.rubberBand(e); return; }
    e.preventDefault();
    this.content.focus({ preventScroll: true });
    const id = r.dataset.id;
    const ids = this.cur.map(n => n.id);
    let deferSingle = false;
    if (modDown(e)) { this.sel.has(id) ? this.sel.delete(id) : this.sel.add(id); this.anchor = id; }
    else if (e.shiftKey && this.anchor && ids.includes(this.anchor)) {
      const a = ids.indexOf(this.anchor), b = ids.indexOf(id);
      ids.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(x => this.sel.add(x));
    } else if (!this.sel.has(id)) { this.sel = new Set([id]); this.anchor = id; }
    else deferSingle = true;
    this.syncSel();
    const wasOnlySel = this.sel.size === 1 && this.sel.has(id);
    const sx = e.clientX, sy = e.clientY;
    let mode = null, marker = null, target = null;
    const box = () => this.content.getBoundingClientRect();
    const move = ev => {
      if (!mode) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5 || !this.sel.has(id)) return;
        mode = this.isSmart ? 'out' : 'reorder';
        if (mode === 'out') { cleanup(); dnd.begin(ev, nodesToPayload(this.selected())); return; }
        this.rows.querySelectorAll('.tk-row.sel').forEach(x => x.classList.add('dragging'));
        marker = h('div', { class: 'tk-marker' });
        this.rows.append(marker);
      }
      const b = box();
      if (ev.clientX < b.left - 8 || ev.clientX > b.right + 8 || ev.clientY < b.top - 8 || ev.clientY > b.bottom + 8) {
        cleanup();
        dnd.begin(ev, nodesToPayload(this.selected()));
        return;
      }
      // the insertion point: before the first unselected row whose middle is below the pointer
      const rows = [...this.rows.querySelectorAll('.tk-row')];
      target = null;
      let y = null;
      for (const row of rows) {
        const rb = row.getBoundingClientRect();
        if (ev.clientY < rb.top + rb.height / 2) { target = row.dataset.id; y = row.offsetTop; break; }
      }
      if (y == null) { const last = rows[rows.length - 1]; y = last ? last.offsetTop + last.offsetHeight : 0; }
      marker.style.top = (y - 1) + 'px';
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      marker?.remove();
      this.rows.querySelectorAll('.dragging').forEach(x => x.classList.remove('dragging'));
    };
    const up = () => {
      const was = mode;
      cleanup();
      if (was === 'reorder') { this.reorder([...this.sel], target); return; }
      if (!was && deferSingle) {
        // a click on an already selected row: select only it; a second click on the title edits it
        if (wasOnlySel && e.target.closest('.tk-tx') && !e.shiftKey) { clearTimeout(this.editT); this.editT = setTimeout(() => { if (this.sel.size === 1 && this.sel.has(id)) this.startEdit(id); }, 350); }
        this.sel = new Set([id]); this.anchor = id; this.syncSel();
      }
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }
  reorder(ids, beforeId) {
    const full = this.ordered(this.list).map(n => n.id);
    const moving = full.filter(x => ids.includes(x));
    let rest = full.filter(x => !ids.includes(x));
    let at = beforeId && !ids.includes(beforeId) ? rest.indexOf(beforeId) : beforeId ? rest.indexOf(full.slice(full.indexOf(beforeId)).find(x => !ids.includes(x))) : rest.length;
    if (at < 0) at = rest.length;
    rest.splice(at, 0, ...moving);
    if (rest.join() === full.join()) return;
    this.saveOrder(this.list, rest);
    this.render(); this.emit();
  }
  rubberBand(e) {
    const add = modDown(e) || e.shiftKey;
    const base = add ? new Set(this.sel) : new Set();
    const box = this.content.getBoundingClientRect();
    const ox = e.clientX - box.left, oy = e.clientY - box.top + this.content.scrollTop;
    let band = null;
    const move = ev => {
      const x = ev.clientX - box.left, y = ev.clientY - box.top + this.content.scrollTop;
      if (!band) { if (Math.hypot(x - ox, y - oy) < 4) return; band = h('div', { class: 'f-band' }); this.content.append(band); }
      const l = Math.min(x, ox), t = Math.min(y, oy), w = Math.abs(x - ox), hh = Math.abs(y - oy);
      Object.assign(band.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
      const top = t - this.content.scrollTop + box.top, bottom = top + hh;
      const next = new Set(base);
      this.rows.querySelectorAll('.tk-row').forEach(r => { const b = r.getBoundingClientRect(); if (b.bottom > top && b.top < bottom && b.right > l + box.left && b.left < l + w + box.left) next.add(r.dataset.id); });
      this.sel = next;
      this.rows.querySelectorAll('.tk-row').forEach(r => r.classList.toggle('sel', this.sel.has(r.dataset.id)));
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      if (band) { band.remove(); this.anchor = [...this.sel].pop() || null; } else if (!add) this.sel.clear();
      this.syncSel();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    e.preventDefault();
    this.content.focus({ preventScroll: true });
  }

  // ---- inline title editing
  startEdit(id) {
    clearTimeout(this.editT);
    const r = this.rowEl(id);
    if (!r) return;
    if (this.editing && this.editing !== id) this.commitEdit();
    const tx = r.querySelector('.tk-tx');
    this.editing = id;
    r.classList.add('editing');
    tx.contentEditable = 'plaintext-only';
    tx.spellcheck = true;
    if (!readTask(vfs.get(id)).title) tx.textContent = '';
    tx.focus();
    const range = document.createRange(); range.selectNodeContents(tx);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(range);
    tx.onkeydown = ev => {
      ev.stopPropagation();
      if (ev.key === 'Enter') { ev.preventDefault(); const fresh = vfs.get(id)?.meta?.fresh; this.commitEdit(); if (ev.altKey || fresh) this.newTask(); }
      if (ev.key === 'Escape') { ev.preventDefault(); this.commitEdit(true); }
    };
    tx.onblur = () => { if (this.editing === id) this.commitEdit(); };
  }
  commitEdit(cancel = false) {
    const id = this.editing;
    if (!id) return;
    this.editing = null;
    const r = this.rowEl(id), tx = r?.querySelector('.tk-tx');
    if (tx) { tx.onblur = null; tx.onkeydown = null; tx.contentEditable = 'false'; }
    const n = vfs.get(id);
    const text = (tx?.textContent || '').replace(/\s+/g, ' ').trim();
    if (n) {
      const fresh = n.meta?.fresh;
      if (fresh && (cancel || !text)) { this.busy = true; vfs.remove(id); this.busy = false; this.sel.delete(id); }
      else {
        if (!cancel && text && text !== readTask(n).title) this.setTask(id, { title: text });
        if (fresh) { const m = { ...vfs.get(id).meta }; delete m.fresh; vfs.update(id, { meta: m }); }
      }
    }
    this.render(); this.emit();
    this.content.focus({ preventScroll: true });
  }

  onKey(e) {
    if (this.editing) return;
    const ids = this.cur.map(n => n.id);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const last = [...this.sel].pop();
      let i = last ? ids.indexOf(last) + (e.key === 'ArrowDown' ? 1 : -1) : 0;
      i = Math.max(0, Math.min(ids.length - 1, i));
      if (!ids[i]) return;
      if (e.shiftKey) this.sel.add(ids[i]); else this.sel = new Set([ids[i]]);
      this.anchor = ids[i];
      this.syncSel();
      this.rowEl(ids[i])?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === ' ' && this.sel.size) { e.preventDefault(); this.toggleDone([...this.sel]); }
    else if (e.key === 'Enter' && this.sel.size === 1) { e.preventDefault(); this.startEdit([...this.sel][0]); }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && this.sel.size) { e.preventDefault(); this.remove([...this.sel]); }
    else if (e.key === 'Escape' && this.sel.size) { this.sel.clear(); this.syncSel(); }
  }

  // ---- drops: tasks move here; text, links and other files become tasks
  acceptsDrop(p) {
    if (p.type === 'text' || p.type === 'link') return true;
    if (p.type !== 'file') return false;
    const n = vfs.get(p.id);
    return !!n && n.type === 'file';
  }
  onDrop(p) {
    if (p.type === 'text') { this.newTask({ title: p.text.split('\n')[0].slice(0, 120), notes: p.text.includes('\n') ? p.text : '' }, false); return; }
    if (p.type === 'link') { this.newTask({ title: 'Read: ' + (p.title || p.url), notes: p.url }, false); return; }
    const nodes = (p.ids || [p.id]).map(id => vfs.get(id)).filter(Boolean);
    const tasks = nodes.filter(isTask), others = nodes.filter(n => !isTask(n));
    if (tasks.length) {
      const s = this.smartSpec();
      if (!s) this.moveTo(tasks.map(n => n.id), this.list);
      else if (s.id === 'tasks-today') this.setMany(tasks.map(n => n.id), { due: dayISO(0), done: false });
      else if (s.id === 'tasks-upcoming') this.setMany(tasks.map(n => n.id), { due: dayISO(1), done: false });
      else if (s.id === 'tasks-flagged') this.setMany(tasks.map(n => n.id), { flagged: true });
      else if (s.id === 'tasks-done') this.setMany(tasks.map(n => n.id), { done: true });
    }
    for (const n of others) {
      const t = vfs.props(n).subject || vfs.props(n).title || n.name.replace(/\.\w+$/, '');
      this.newTask({ title: (n.kind === 'mail' ? 'Reply: ' : n.kind === 'link' ? 'Read: ' : 'Look at ') + t, notes: `vfs:${n.id}` }, false);
    }
  }

  // ---- menus
  dueItems(ids) {
    return [{ header: 'Due' },
      { label: 'Today', icon: 'sun', action: () => this.setMany(ids, { due: dayISO(0) }) },
      { label: 'Tomorrow', icon: 'calendar', action: () => this.setMany(ids, { due: dayISO(1) }) },
      { label: 'Next Week', icon: 'calendar', action: () => this.setMany(ids, { due: dayISO(7) }) },
      { label: 'No Due Date', icon: 'x', action: () => this.setMany(ids, { due: '' }) }];
  }
  moveItems(ids) {
    return [{ header: 'Move To' }, ...taskLists().map(l => ({ label: l.name, icon: l.id === INBOX ? 'inbox' : 'list', checked: ids.every(id => vfs.get(id)?.parent === l.id), action: () => this.moveTo(ids, l.id) }))];
  }
  getContextMenu(e) {
    if (e.target.closest('.tk-row.editing .tk-tx')) return null;
    const r = e.target.closest('.tk-row');
    if (r) {
      const id = r.dataset.id;
      if (!this.sel.has(id)) { this.sel = new Set([id]); this.anchor = id; this.syncSel(); }
      const ids = [...this.sel], list = this.selected();
      const allDone = list.every(n => vfs.props(n).done), allFlag = list.every(n => vfs.props(n).flagged);
      return [
        list.length > 1 ? { header: `${list.length} Tasks` } : null,
        { label: allDone ? 'Mark as Not Done' : 'Mark as Done', icon: 'check', shortcut: 'Space', action: () => this.toggleDone(ids, !allDone) },
        list.length === 1 ? { label: 'Edit Title', icon: 'pencil', shortcut: 'Enter', action: () => this.startEdit(id) } : null,
        { label: allFlag ? 'Unflag' : 'Flag', icon: 'flag', action: () => this.setMany(ids, { flagged: !allFlag }) },
        { header: 'Priority' },
        ...['high', 'medium', 'low', ''].map(p => ({ label: p ? cap(p) : 'None', color: PRIORITY_COLOR[p], checked: list.every(n => (vfs.props(n).priority || '') === p), action: () => this.setMany(ids, { priority: p }) })),
        ...this.dueItems(ids),
        ...this.moveItems(ids),
        '-',
        { label: 'Duplicate', icon: 'copy', action: () => this.duplicate(ids) },
        list.length === 1 ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(id) } : null,
        list.length === 1 ? { label: 'Open as Text', icon: 'file-text', action: () => this.ctx.open('editor', { id }) } : null,
        '-',
        { label: 'Delete', icon: 'trash', danger: true, shortcut: 'Backspace', action: () => this.remove(ids) },
      ].filter(Boolean);
    }
    const f = this.listNode;
    return [
      { label: 'New Task', icon: 'plus', shortcut: 'Alt+N', action: () => this.newTask() },
      this.cur.length ? { label: 'Select All', icon: 'check', action: () => { this.sel = new Set(this.cur.map(n => n.id)); this.syncSel(); } } : null,
      '-',
      !this.isSmart ? { label: 'Show Completed', icon: 'eye', checked: prefs.showDone, action: () => { prefs.showDone = !prefs.showDone; savePrefs(); } } : null,
      f && !this.isSmart ? { label: 'Rename List…', icon: 'pencil', action: () => this.renameList() } : null,
      f ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(f.id) } : null,
    ].filter(Boolean);
  }
  getMenu() {
    const ids = [...this.sel], n = ids.length, f = this.listNode;
    return [
      { title: 'File', items: [
        { label: 'New Task', icon: 'plus', shortcut: 'Alt+N', action: () => this.newTask() },
        { label: 'New List…', icon: 'folder-plus', action: () => this.newList() },
        { label: 'Open in New Window', icon: 'external', disabled: !f, action: () => this.go(this.list, true) },
        '-',
        { label: 'Rename List…', icon: 'pencil', disabled: !f || this.isSmart, action: () => this.renameList() },
        { label: 'Duplicate', icon: 'copy', disabled: !n, action: () => this.duplicate(ids) },
        { label: 'Show in Files', icon: 'folder', disabled: !f, action: () => this.ctx.reveal(n === 1 ? ids[0] : f.id) },
        '-',
        { label: 'Delete List…', icon: 'trash', danger: true, disabled: !f || this.list === INBOX, action: () => this.deleteList() },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', icon: 'check', shortcut: 'Mod+A', disabled: !this.cur.length, action: () => { this.sel = new Set(this.cur.map(x => x.id)); this.syncSel(); } },
        { label: 'Edit Title', icon: 'pencil', disabled: n !== 1, action: () => this.startEdit(ids[0]) },
        '-',
        { label: 'Delete', icon: 'trash', disabled: !n, action: () => this.remove(ids) },
      ] },
      { title: 'Task', items: [
        { label: 'Mark as Done', icon: 'check', disabled: !n, action: () => this.toggleDone(ids) },
        { label: 'Flag', icon: 'flag', disabled: !n, action: () => this.setMany(ids, { flagged: !this.selected().every(x => vfs.props(x).flagged) }) },
        ...(n ? this.dueItems(ids) : []),
      ] },
      { title: 'View', items: [
        { label: 'Show Completed', icon: 'eye', checked: prefs.showDone, action: () => { prefs.showDone = !prefs.showDone; savePrefs(); } },
        { label: 'Show Notes in the List', icon: 'note', checked: prefs.showNotes, action: () => { prefs.showNotes = !prefs.showNotes; savePrefs(); } },
      ] },
      { title: 'Go', items: [
        ...smartLists().map(s => ({ label: s.name, icon: s.icon, checked: this.list === s.id, action: () => this.go(s.id) })),
        '-',
        ...taskLists().map(l => ({ label: l.name, icon: l.id === INBOX ? 'inbox' : 'list', checked: this.list === l.id, action: () => this.go(l.id) })),
      ] },
    ];
  }

  // ---- inspector
  listItems() {
    const open = id => vfs.isSmart(vfs.get(id)) ? vfs.list(id).filter(isTask).filter(n => id === 'tasks-done' || !vfs.props(n).done).length
      : vfs.children(id).filter(n => isTask(n) && !vfs.props(n).done).length;
    const drop = l => ({
      accepts: p => p.type === 'file' && (p.ids || [p.id]).some(id => isTask(vfs.get(id))),
      onDrop: p => {
        const ids = (p.ids || [p.id]).filter(id => isTask(vfs.get(id)));
        const s = SMART.find(x => x.id === l.id);
        if (!s) { this.moveTo(ids, l.id); toast(`Moved to ${l.name}`); return; }
        this.setMany(ids, s.id === 'tasks-today' ? { due: dayISO(0) } : s.id === 'tasks-upcoming' ? { due: dayISO(1) } : s.id === 'tasks-flagged' ? { flagged: true } : { done: true });
      },
    });
    const menu = (l, smart) => () => [
      { label: 'Open', icon: 'external', action: () => this.go(l.id) },
      { label: 'Open in New Window', icon: 'plus', action: () => this.go(l.id, true) },
      '-',
      !smart ? { label: 'Rename List…', icon: 'pencil', action: () => this.renameList(l.id) } : null,
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(l.id) },
      l.id !== INBOX ? '-' : null,
      l.id !== INBOX ? { label: smart ? 'Delete Smart List…' : 'Delete List…', icon: 'trash', danger: true, action: () => this.deleteList(l.id) } : null,
    ].filter(Boolean);
    return [
      ...smartLists().map(s => ({ id: s.id, label: s.name, icon: s.icon, badge: open(s.id) || '', active: this.list === s.id, action: e => this.go(s.id, e?.altKey), menu: menu(s, true), drop: drop(s) })),
      ...taskLists().map(l => ({ id: l.id, label: l.name, icon: l.id === INBOX ? 'inbox' : 'list', badge: open(l.id) || '', active: this.list === l.id, action: e => this.go(l.id, e?.altKey), menu: menu(l, false), drop: drop(l) })),
    ];
  }
  getInspector() {
    const sections = [
      { title: 'Lists', action: { icon: 'plus', title: 'New Task (Alt+N)', action: () => this.newTask() }, fields: [
        { type: 'list', id: 'lists', items: this.listItems() },
        { type: 'buttons', id: 'newlist', grow: true, buttons: [{ label: 'New List…', icon: 'folder-plus', action: () => this.newList() }] },
        { type: 'note', id: 'althint', text: 'Alt-click opens in a new window. Drop tasks on a list to move them.' },
      ] },
    ];
    const sel = this.selected();
    if (sel.length === 1) {
      const n = sel[0], x = readTask(n);
      const [d, t] = (x.due || '').split('T');
      sections.push({ title: 'Task', fields: [
        { type: 'text', id: 'title', value: x.title, placeholder: 'Title', onChange: v => v.trim() && this.setTask(n.id, { title: v.trim() }) },
        { type: 'toggle', id: 'done', label: 'Done', value: x.done, onChange: v => this.toggleDone([n.id], v) },
        { type: 'date', id: 'due', label: 'Due date', value: d || '', onChange: v => this.setTask(n.id, { due: v + (t ? 'T' + t : '') }) },
        { type: 'time', id: 'time', label: 'Time', value: t || '', disabled: !d, onChange: v => d && this.setTask(n.id, { due: d + (v ? 'T' + v : '') }) },
        { type: 'buttons', id: 'quickdue', grow: true, buttons: [
          { label: 'Today', action: () => this.setTask(n.id, { due: dayISO(0) + (t ? 'T' + t : '') }) },
          { label: 'Tomorrow', action: () => this.setTask(n.id, { due: dayISO(1) + (t ? 'T' + t : '') }) },
          { label: 'No Date', disabled: !x.due, action: () => this.setTask(n.id, { due: '' }) },
        ] },
        { type: 'segmented', id: 'prio', label: 'Priority', value: x.priority || '', options: [{ value: '', label: 'None' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }], onChange: v => this.setTask(n.id, { priority: v }) },
        { type: 'toggle', id: 'flag', label: 'Flagged', value: x.flagged, onChange: v => this.setTask(n.id, { flagged: v }) },
        { type: 'select', id: 'list', label: 'List', value: n.parent, options: taskLists().map(l => ({ value: l.id, label: l.name })), onChange: v => this.moveTo([n.id], v) },
        { type: 'textarea', id: 'notes', label: 'Notes', rows: 4, value: x.notes, placeholder: 'Notes', onChange: v => this.setTask(n.id, { notes: v.replace(/\s+$/, '') }) },
        { type: 'buttons', id: 'acts', grow: true, buttons: [
          { label: 'Duplicate', icon: 'copy', action: () => this.duplicate([n.id]) },
          { icon: 'trash', title: 'Delete', danger: true, action: () => this.remove([n.id]) },
        ] },
      ] });
    } else if (sel.length > 1) {
      const ids = sel.map(n => n.id);
      const allDone = sel.every(n => vfs.props(n).done);
      sections.push({ title: `${sel.length} Selected`, fields: [
        { type: 'buttons', id: 'macts', grow: true, buttons: [
          { label: allDone ? 'Not Done' : 'Complete', icon: 'check', action: () => this.toggleDone(ids, !allDone) },
          { label: 'Flag', icon: 'flag', action: () => this.setMany(ids, { flagged: !sel.every(n => vfs.props(n).flagged) }) },
          { icon: 'trash', title: 'Delete', danger: true, action: () => this.remove(ids) },
        ] },
        { type: 'date', id: 'mdue', label: 'Set due date', value: '', onChange: v => this.setMany(ids, { due: v }) },
        { type: 'select', id: 'mlist', label: 'Move to', value: '', options: [{ value: '', label: 'Choose a list' }, ...taskLists().map(l => ({ value: l.id, label: l.name }))], onChange: v => v && this.moveTo(ids, v) },
        { type: 'segmented', id: 'mprio', label: 'Priority', value: null, options: [{ value: '', label: 'None' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }], onChange: v => this.setMany(ids, { priority: v }) },
      ] });
    }
    const one = sel.length === 1 ? sel[0] : null, f = this.listNode;
    const target = one || f;
    if (target) sections.push({ title: 'Info', collapsed: true, fields: [
      { type: 'info', id: 'info', rows: one
        ? [['Created', formatDate(one.created)], ['Modified', formatDate(one.modified)], ['File', vfs.pathOf(one.id)]]
        : [['List', f.name], ['Tasks', String(this.cur.length)], ['Folder', vfs.pathOf(f.id)], ['Query', vfs.isSmart(f) ? f.meta.query : '—']] },
      { type: 'buttons', id: 'reveal', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(target.id) }] },
    ] });
    sections.push({ title: 'Options', collapsed: true, fields: [
      { type: 'toggle', id: 'showdone', label: 'Show completed tasks', value: prefs.showDone, onChange: v => { prefs.showDone = v; savePrefs(); } },
      { type: 'toggle', id: 'shownotes', label: 'Show notes in the list', value: prefs.showNotes, onChange: v => { prefs.showNotes = v; savePrefs(); } },
      { type: 'note', id: 'opnote', text: 'Each task is a .task text file; due dates show up in Calendar.' },
    ] });
    return { scope: 'tasks', sections };
  }
}

export default {
  id: 'tasks', name: 'Tasks', icon: 'check', description: 'To-dos as small documents', keywords: 'todo reminders checklist due',
  defaultSize: { w: 560, h: 620 },
  iconSpec: {
    color: '#3b5bdb',
    // a checklist card: a big tick in a circle above two lines
    glyph: c => `<rect x="7.5" y="6.5" width="17" height="19" rx="3" fill="#fff"/>`
      + `<circle cx="12" cy="12.4" r="2.6" fill="${c}"/><path d="M10.9 12.4l.9.9 1.5-1.7" stroke="#fff" stroke-width="1.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<path d="M16 12.4h5.5" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/>`
      + `<circle cx="12" cy="19.4" r="2.4" fill="none" stroke="${c}" stroke-width="1.2"/><path d="M16 19.4h5.5" stroke="${c}" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>`,
  },
  create: () => new Tasks(),
};
