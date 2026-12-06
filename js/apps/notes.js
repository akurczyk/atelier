// Notes: quick notes, each one a window of full-bleed text (no paper). Notes are plain
// text files in Home/Notes, so Files, Terminal and the Launcher see them too.
// The list of notes, search, pinning, color tags and appearance live in the inspector.
import { h, toast, formatDate } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { load, save } from '../core/storage.js';
import { shortWhen } from './lib/store.js';

import { COLORS, colorEntry } from '../core/colors.js';
// A note's colour is its file's colour tag (the shared palette); older notes kept it in meta.color.
const noteColor = n => colorEntry(n.tags?.[0])?.color || colorEntry(n.meta?.color)?.color || null;
const FONTS = { sans: 'var(--font)', serif: 'var(--font-serif)', mono: 'var(--font-mono)' };
const prefs = Object.assign({ tint: true, font: 'sans', size: 16 }, load('notes-prefs', {}));
const savePrefs = () => { save('notes-prefs', prefs); bus.emit('notes-prefs'); };

const isNote = n => n?.kind === 'text' && n.meta?.note;
const allNotes = () => vfs.all().filter(isNote).sort((a, b) => (!!b.meta.pinned - !!a.meta.pinned) || b.modified - a.modified);
export const noteTitle = n => (n.content || '').split('\n').find(l => l.trim())?.trim().slice(0, 60) || 'New Note';
const snippet = n => (n.content || '').split('\n').filter(l => l.trim()).slice(1).join(' ').slice(0, 80);
const fileName = t => t.replace(/[/\\:]/g, '-').slice(0, 40).trim() + '.txt';

class Notes {
  mount(el, params, ctx) {
    this.ctx = ctx;
    vfs.ensureNotes();
    this.q = '';
    this.area = h('textarea', { class: 'note-text', spellcheck: true, placeholder: 'Start typing — the first line is the title', 'aria-label': 'Note' });
    this.empty = h('div', { class: 'note-empty' }, 'No note open.', h('small', null, 'Create one with + in the inspector.'));
    this.root = h('div', { class: 'note' }, this.area, this.empty);
    el.append(this.root);
    this.area.addEventListener('input', () => this.dirty());
    this.area.addEventListener('keydown', e => {
      // a little list help: Enter continues "- " and "1. " lists
      if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      const v = this.area.value, s = this.area.selectionStart;
      const line = v.slice(v.lastIndexOf('\n', s - 1) + 1, s);
      const m = /^(\s*)([-•*]|\d+\.|\[ \]|\[x\])\s+(.*)$/.exec(line);
      if (!m) return;
      e.preventDefault();
      if (!m[3]) { this.area.setRangeText('', s - line.length, s, 'end'); this.dirty(); return; }
      const next = /^\d+\.$/.test(m[2]) ? (parseInt(m[2], 10) + 1) + '.' : m[2] === '[x]' ? '[ ]' : m[2];
      this.area.setRangeText('\n' + m[1] + next + ' ', s, this.area.selectionEnd, 'end');
      this.dirty();
    });
    this.off = [
      bus.on('vfs', ev => this.onVfs(ev)),
      bus.on('notes-prefs', () => { this.applyLook(); this.ctx.refresh(); }),
    ];
    const n = vfs.get(params.id);
    this.show(isNote(n) ? n.id : params.new ? this.newNote(true).id : allNotes()[0]?.id || this.newNote(true).id);
  }
  unmount() { this.off.forEach(f => f()); this.flush(); this.dropIfEmpty(); }
  focus() { this.area.focus({ preventScroll: true }); }
  serialize() { return { id: this.id }; }
  get node() { return vfs.get(this.id); }
  emit() { this.ctx.emit('selectionchange', { id: this.id, q: this.q }); }

  onVfs(ev) {
    if (this.saving) return;
    if (this.id && !this.node) { this.id = null; this.show(allNotes()[0]?.id || null); return; }
    if (ev.id === this.id && ev.type === 'update' && document.activeElement !== this.area && this.node.content !== this.area.value) this.area.value = this.node.content;
    this.applyLook();
    this.updateTitle();
    this.emit();
  }
  show(id, newWindow = false) {
    if (newWindow) { this.ctx.open('notes', { id }); return; }
    if (id !== this.id) { this.flush(); this.dropIfEmpty(); }
    this.id = id;
    const n = this.node;
    this.area.value = n?.content || '';
    this.root.classList.toggle('none', !n);
    this.applyLook();
    this.updateTitle();
    this.area.scrollTop = 0;
    this.emit();
    if (n) requestAnimationFrame(() => this.area.focus({ preventScroll: true }));
  }
  applyLook() {
    const n = this.node;
    const c = n?.meta?.color;
    this.root.style.setProperty('--note-c', c || 'transparent');
    this.root.classList.toggle('tinted', !!(c && prefs.tint));
    this.area.style.fontFamily = FONTS[n?.meta?.font || prefs.font] || FONTS.sans;
    this.area.style.fontSize = (n?.meta?.size || prefs.size) + 'px';
  }
  updateTitle() { this.ctx.setTitle(this.node ? noteTitle({ content: this.area.value }) : 'Notes'); }

  // ------------------------------------------------------------------ saving
  dirty() {
    this.updateTitle();
    clearTimeout(this.t);
    this.t = setTimeout(() => this.flush(), 500);
  }
  flush() {
    clearTimeout(this.t);
    const n = this.node;
    if (!n || n.content === this.area.value) return;
    this.saving = true;
    try {
      const meta = { ...n.meta };
      delete meta.fresh;
      vfs.update(n.id, { content: this.area.value, meta });
      const want = fileName(noteTitle(n));
      if (want !== n.name) vfs.rename(n.id, want);
    } finally { this.saving = false; }
    this.emit();
  }
  /** A brand-new note you never typed into disappears when you leave it. */
  dropIfEmpty() {
    const n = this.node;
    if (n && n.meta?.fresh && !(this.area.value || '').trim()) { this.saving = true; vfs.remove(n.id); this.saving = false; }
  }
  newNote(silent = false) {
    const f = vfs.ensureNotes();
    this.saving = true;
    const n = vfs.create(f.id, 'New Note.txt', { kind: 'text', content: '', meta: { note: true, fresh: true } });
    this.saving = false;
    if (!silent) this.show(n.id);
    return n;
  }
  /** A new note is a new document: its own window (this one is reused while it is a blank new note). */
  newNoteWindow() {
    if (this.node?.meta?.fresh && !this.area.value.trim()) { this.area.focus(); return; }
    this.ctx.open('notes', { new: true });
  }
  setMeta(patch) {
    const n = this.node;
    if (!n) return;
    vfs.update(n.id, { meta: { ...n.meta, ...patch }, modified: n.modified });
  }
  setColor(v) {
    const n = this.node;
    if (!n) return;
    const { color, ...meta } = n.meta || {};
    vfs.update(n.id, { tags: v ? [colorEntry(v).id] : [], meta, modified: n.modified });
  }
  duplicate() {
    const n = this.node;
    if (!n) return;
    this.flush();
    const c = vfs.create(n.parent, n.name, { kind: 'text', content: n.content, meta: { ...n.meta, pinned: false } });
    this.show(c.id, true);
  }
  mailIt() { const n = this.node; if (!n) return; this.flush(); this.ctx.open('mail', { compose: { subject: noteTitle(n), body: '\n\n' + this.area.value } }); }
  async remove() {
    const n = this.node;
    if (!n) return;
    if (n.content.trim() && !(await this.ctx.confirm({ title: `Delete “${noteTitle(n)}”?`, message: 'This can’t be undone.', ok: 'Delete', danger: true }))) return;
    const list = allNotes(), i = list.findIndex(x => x.id === n.id);
    const next = list[i + 1] || list[i - 1];
    this.saving = true; vfs.remove(n.id); this.saving = false;
    this.id = null;
    this.show(next?.id || null);
  }

  acceptsDrop(p) { return p.type === 'text' || p.type === 'link' || (p.type === 'file' && ['text', 'link', 'doc'].includes(vfs.get(p.id)?.kind)); }
  onDrop(p) {
    if (!this.node) return;
    const n = p.type === 'file' ? vfs.get(p.id) : null;
    const t = p.type === 'text' ? p.text : p.type === 'link' ? (p.title ? p.title + ' — ' : '') + p.url : n.kind === 'link' ? n.url : n.name;
    const s = this.area.selectionStart ?? this.area.value.length;
    this.area.setRangeText(t, s, this.area.selectionEnd ?? s, 'end');
    this.dirty();
  }

  // ------------------------------------------------------------------ menus & inspector
  getMenu() {
    const n = this.node;
    return [
      { title: 'File', items: [
        { label: 'New Note', icon: 'plus', shortcut: 'Alt+N', action: () => this.newNoteWindow() },
        { label: 'Open in New Window', icon: 'external', disabled: !n, action: () => { this.flush(); this.ctx.open('notes', { id: n.id }); } },
        '-',
        { label: 'Duplicate', icon: 'copy', disabled: !n, action: () => this.duplicate() },
        { label: 'Show in Files', icon: 'folder', disabled: !n, action: () => this.ctx.reveal(n.id) },
        '-',
        { label: 'Delete…', icon: 'trash', disabled: !n, action: () => this.remove() },
      ] },
      { title: 'Note', items: [
        { label: n?.meta?.pinned ? 'Unpin' : 'Pin to Top', icon: 'pin', disabled: !n, action: () => this.setMeta({ pinned: !n.meta.pinned }) },
        { label: 'Send by Email', icon: 'mail', disabled: !n, action: () => this.mailIt() },
      ] },
    ];
  }
  getInspector() {
    const n = this.node, q = this.q.trim().toLowerCase();
    const list = allNotes().filter(x => !q || (x.content || '').toLowerCase().includes(q));
    const sections = [
      // 1 · always open: all notes and search
      { title: 'Notes', action: { icon: 'plus', title: 'New Note (Alt+N)', action: () => this.newNoteWindow() }, fields: [
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search notes', onInput: v => { this.q = v; this.emit(); } },
        { type: 'list', id: 'list', maxRows: 8, empty: q ? 'No notes match.' : 'No notes yet.',
          items: list.map(x => ({ id: x.id, label: x.id === this.id ? noteTitle({ content: this.area.value }) : noteTitle(x), sub: (x.meta.pinned ? 'Pinned · ' : '') + shortWhen(x.modified) + (snippet(x) ? ' · ' + snippet(x) : ''),
            color: noteColor(x) || undefined, icon: noteColor(x) ? undefined : x.meta.pinned ? 'pin' : 'note', active: x.id === this.id, action: e => this.show(x.id, e?.altKey) })) },
        { type: 'note', id: 'althint', text: 'Alt-click opens in a new window.' },
      ] },
    ];
    if (!n) return { scope: 'notes', sections };
    const text = this.area.value;
    // 2 · open: this note
    sections.push({ title: 'This Note', fields: [
      { type: 'toggle', id: 'pin', label: 'Pinned to the top', value: !!n.meta.pinned, onChange: v => this.setMeta({ pinned: v }) },
      { type: 'color', id: 'color', label: 'Color tag', value: noteColor(n), allowNone: true, noneLabel: 'No color', swatches: COLORS.map(c => c.color), custom: false, onChange: v => this.setColor(v) },
      { type: 'buttons', id: 'acts', grow: true, buttons: [
        { label: 'Duplicate', icon: 'copy', action: () => this.duplicate() },
        { icon: 'mail', title: 'Send by Email', action: () => this.mailIt() },
        { icon: 'trash', title: 'Delete…', danger: true, action: () => this.remove() },
      ] },
    ] });
    // 3 · collapsed: details and appearance
    sections.push({ title: 'Info', collapsed: true, fields: [
      { type: 'info', id: 'info', rows: [['Words', (text.match(/\S+/g) || []).length], ['Characters', text.length], ['Created', formatDate(n.created)], ['Modified', formatDate(n.modified)], ['File', vfs.pathOf(n.id)]] },
      { type: 'buttons', id: 'fileacts', grow: true, buttons: [
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) },
        { label: 'Copy', icon: 'copy', action: () => { navigator.clipboard?.writeText(text).catch(() => {}); toast('Note copied'); } },
      ] },
    ] });
    sections.push({ title: 'Appearance', collapsed: true, fields: [
      { type: 'segmented', id: 'font', label: 'Font', value: n.meta.font || prefs.font, options: [{ value: 'sans', label: 'Sans' }, { value: 'serif', label: 'Serif' }, { value: 'mono', label: 'Mono' }], onChange: v => { this.setMeta({ font: v }); prefs.font = v; savePrefs(); } },
      { type: 'slider', id: 'size', label: 'Text size', min: 12, max: 28, value: n.meta.size || prefs.size, default: 16, unit: ' px', onInput: v => { this.area.style.fontSize = v + 'px'; }, onChange: v => { this.setMeta({ size: v }); prefs.size = v; savePrefs(); } },
      { type: 'toggle', id: 'tint', label: 'Tint window with the note color', value: prefs.tint, onChange: v => { prefs.tint = v; savePrefs(); } },
    ] });
    return { scope: 'notes', sections };
  }
}

export default {
  id: 'notes', name: 'Notes', icon: 'sticky-note', description: 'Quick notes, one per window', keywords: 'memo jot sticky text todo',
  defaultSize: { w: 520, h: 560 },
  create: () => new Notes(),
};
