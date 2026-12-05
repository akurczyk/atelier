// Files: spatial-ish file browser over the virtual FS.
// Double-click a folder → opens in this window; Alt+double-click → in a new window.
import { h, formatBytes, formatDate, stripHtml, modDown } from '../core/util.js';
import { icon } from '../core/icons.js';
import { vfs, TAG_COLORS, KIND_LABEL } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload, KIND_ICON } from '../core/payload.js';

export function nodeThumb(n, size = 56) {
  if (n.kind === 'image') return h('img', { class: 'fthumb-img', src: vfs.imageURL(n), alt: '', loading: 'lazy' });
  if (n.type === 'dir') return h('span', { class: 'fthumb-ic dir' }, icon('folder', size, 1.3));
  return h('span', { class: 'fthumb-ic' }, icon(KIND_ICON[n.kind] || 'file', size, 1.3));
}

const tagDots = n => (n.tags?.length ? h('span', { class: 'ftags' }, n.tags.map(t => h('i', { style: { background: TAG_COLORS.find(c => c.id === t)?.color } }))) : null);

export function previewFor(n) {
  if (!n) return { icon: 'file' };
  if (n.kind === 'image') return { src: vfs.imageURL(n) };
  if (n.type === 'dir') return { icon: 'folder', caption: `${n.children.length} item${n.children.length === 1 ? '' : 's'}` };
  if (n.kind === 'link') return { icon: 'link', caption: n.url };
  if (n.kind === 'doc') return { text: stripHtml(n.content).slice(0, 400) };
  return { text: (n.content || '').slice(0, 400) };
}

// Templates for File → New from Template (and the inspector's New section).
const TEMPLATES = [
  { id: 'doc', label: 'Blank Document', icon: 'file-text', name: 'Untitled.doc', kind: 'doc', content: '<h1>Untitled</h1><p><br></p>' },
  { id: 'letter', label: 'Letter', icon: 'file-text', name: 'Letter.doc', kind: 'doc', content: () => `<p style="text-align:right">${new Date().toLocaleDateString(undefined, { dateStyle: 'long' })}</p><p>Dear …,</p><p><br></p><p>Kind regards,<br>Alex</p>` },
  { id: 'meeting', label: 'Meeting Notes', icon: 'file-text', name: 'Meeting notes.doc', kind: 'doc', content: () => `<h1>Meeting notes</h1><p><b>Date:</b> ${new Date().toLocaleDateString(undefined, { dateStyle: 'medium' })}<br><b>People:</b> </p><h2>Agenda</h2><ol><li><br></li></ol><h2>Decisions</h2><ul><li><br></li></ul><h2>Next steps</h2><ul><li><br></li></ul>` },
  { id: 'todo', label: 'To-do List', icon: 'list', name: 'To-do.txt', kind: 'text', content: 'To do\n\n[ ] \n[ ] \n[ ] ' },
  { id: 'text', label: 'Plain Text', icon: 'note', name: 'Untitled.txt', kind: 'text', content: '' },
];

class Files {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.el = el;
    this.folder = vfs.get(params.id)?.type === 'dir' ? params.id : 'root';
    this.view = params.view || 'icons';
    this.sort = params.sort || 'name';
    this.sel = new Set();
    this.anchor = null;
    this.q = '';
    // The path and the item count live in the inspector; the window is only the folder.
    this.content = h('div', { class: 'files-content', tabIndex: 0 });
    el.append(this.content);
    this.content.addEventListener('pointerdown', e => {
      if (e.target === this.content || e.target.classList.contains('files-grid')) { this.sel.clear(); this.syncSel(); }
    });
    this.content.addEventListener('keydown', e => this.onKey(e));
    this.off = bus.on('vfs', ev => {
      if (!vfs.get(this.folder)) this.folder = 'root';
      [...this.sel].forEach(id => vfs.get(id) || this.sel.delete(id));
      this.render();
      this.emitSel();
    });
    this.render();
    this.emitSel();
  }
  unmount() { this.off?.(); }
  focus() { this.content.focus({ preventScroll: true }); }
  serialize() { return { id: this.folder, view: this.view, sort: this.sort }; }

  // -------------------------------------------------------------------------
  render() {
    const f = vfs.get(this.folder);
    this.ctx.setTitle(f.id === 'root' ? 'Home' : f.name);
    const list = this.listing();
    this.content.className = 'files-content ' + this.view;
    const grid = h('div', { class: 'files-grid' });
    if (this.view === 'list') {
      grid.append(h('div', { class: 'frow fhead' }, h('span', null, 'Name'), h('span', null, 'Kind'), h('span', null, 'Size'), h('span', null, 'Modified')));
    }
    for (const n of list) grid.append(this.item(n));
    if (!list.length) grid.append(this.q
      ? h('div', { class: 'files-empty' }, icon('search', 40, 1.2), `Nothing matches “${this.q}”`, h('small', null, 'Searched names and contents in this folder and its subfolders'))
      : h('div', { class: 'files-empty' }, icon('folder', 40, 1.2), 'This folder is empty', h('small', null, 'Drop files here, or use File → New')));
    this.content.replaceChildren(grid);
    this.syncSel(false);
  }

  /** The folder's items, or — while searching — matches anywhere below it. */
  listing() {
    const q = this.q.trim().toLowerCase();
    if (!q) return vfs.sorted(this.folder, this.sort);
    const out = [];
    const walk = id => vfs.sorted(id, this.sort).forEach(n => {
      const text = n.kind === 'doc' ? stripHtml(n.content) : n.kind === 'link' ? n.url : n.type === 'dir' ? '' : n.kind === 'image' ? '' : n.content;
      if (n.name.toLowerCase().includes(q) || (text || '').toLowerCase().includes(q)) out.push(n);
      if (n.type === 'dir') walk(n.id);
    });
    walk(this.folder);
    return out;
  }
  setQuery(v) { this.q = v; this.render(); this.emitSel(); }

  item(n) {
    const name = h('span', { class: 'fname' }, n.name);
    const el = this.view === 'list'
      ? h('div', { class: 'frow fitem', dataset: { id: n.id } },
          h('span', { class: 'fcell-name' }, h('span', { class: 'fmini' }, n.kind === 'image' ? h('img', { src: vfs.imageURL(n), alt: '' }) : icon(n.type === 'dir' ? 'folder' : KIND_ICON[n.kind], 16)), name, tagDots(n)),
          h('span', null, KIND_LABEL[n.kind] || 'File'),
          h('span', null, n.type === 'dir' ? `${n.children.length} items` : formatBytes(vfs.size(n.id))),
          h('span', null, formatDate(n.modified)))
      : h('div', { class: 'ficon fitem', dataset: { id: n.id } }, h('div', { class: 'fthumb' }, nodeThumb(n)), h('div', { class: 'flabel' }, name, tagDots(n)));
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (!this.sel.has(n.id) && !modDown(e) && !e.shiftKey) { this.sel = new Set([n.id]); this.anchor = n.id; this.syncSel(); }
    });
    el.addEventListener('click', e => {
      if (modDown(e)) { this.sel.has(n.id) ? this.sel.delete(n.id) : this.sel.add(n.id); this.anchor = n.id; }
      else if (e.shiftKey && this.anchor) {
        const ids = this.listing().map(x => x.id);
        const [a, b] = [ids.indexOf(this.anchor), ids.indexOf(n.id)].sort((x, y) => x - y);
        this.sel = new Set(ids.slice(a, b + 1));
      } else { this.sel = new Set([n.id]); this.anchor = n.id; }
      this.syncSel();
    });
    el.addEventListener('dblclick', e => this.openNode(n, e.altKey));
    dnd.draggable(el, () => fileToPayload(n));
    if (n.type === 'dir') {
      dnd.register(el, {
        accepts: p => p.type === 'file' && p.id !== n.id && vfs.get(p.id) && !vfs.isAncestor(p.id, n.id) && vfs.get(p.id).parent !== n.id,
        onDrop: p => vfs.move(p.id, n.id),
      });
    }
    return el;
  }

  syncSel(emit = true) {
    this.content.querySelectorAll('.fitem').forEach(el => el.classList.toggle('sel', this.sel.has(el.dataset.id)));
    if (emit) this.emitSel();
  }
  emitSel() { this.ctx.emit('selectionchange', { ids: [...this.sel], folder: this.folder }); }

  navigate(id) {
    if (vfs.get(id)?.type !== 'dir') return;
    this.folder = id;
    this.q = '';
    this.sel.clear();
    this.render();
    this.emitSel();
    this.ctx.persist();
  }

  openNode(n, newWindow = false) {
    if (n.type === 'dir') {
      if (newWindow) this.ctx.open('files', { id: n.id, view: this.view, sort: this.sort });
      else this.navigate(n.id);
    } else this.ctx.openNode(n);
  }

  selected() { return [...this.sel].map(id => vfs.get(id)).filter(Boolean); }

  onKey(e) {
    if (e.key === 'Enter') { e.preventDefault(); this.selected().forEach(n => this.openNode(n, e.altKey)); return; }
    if (e.key === 'F2') { e.preventDefault(); this.rename(); return; }
    if (e.key === 'Delete' || (e.key === 'Backspace' && modDown(e))) { e.preventDefault(); this.deleteSel(); return; }
    const arrows = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 };
    if (e.key in arrows && !modDown(e)) {
      e.preventDefault();
      const ids = this.listing().map(x => x.id);
      if (!ids.length) return;
      let step = arrows[e.key];
      if (this.view === 'icons' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        const first = this.content.querySelector('.fitem');
        const cols = first ? Math.max(1, Math.floor(this.content.clientWidth / (first.offsetWidth + 8))) : 1;
        step *= cols;
      }
      const cur = this.anchor && ids.includes(this.anchor) ? ids.indexOf(this.anchor) : -1;
      const next = Math.max(0, Math.min(ids.length - 1, cur < 0 ? 0 : cur + step));
      this.sel = new Set([ids[next]]); this.anchor = ids[next];
      this.syncSel();
      this.content.querySelector(`[data-id="${ids[next]}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }

  // ------------------------------------------------------------------ commands
  async newFolder() {
    const name = await this.ctx.prompt({ title: 'New Folder', message: `Create a folder in “${vfs.get(this.folder).name}”.`, value: 'untitled folder', ok: 'Create' });
    if (!name) return;
    const n = vfs.mkdir(this.folder, name);
    this.sel = new Set([n.id]); this.syncSel();
  }
  newDoc(tid = 'doc') {
    const t = TEMPLATES.find(x => x.id === tid) || TEMPLATES[0];
    const n = vfs.create(this.folder, t.name, { kind: t.kind, content: typeof t.content === 'function' ? t.content() : t.content });
    this.q = '';
    this.sel = new Set([n.id]); this.syncSel();
    this.ctx.openNode(n);
  }
  /** Rename in place: the name label becomes editable (Enter saves, Esc cancels). */
  rename() {
    const [n] = this.selected();
    if (!n) return;
    const label = this.content.querySelector(`.fitem[data-id="${n.id}"] .fname`);
    if (!label) return;
    const item = label.closest('.fitem');
    item.classList.add('renaming');
    label.contentEditable = 'plaintext-only';
    label.spellcheck = false;
    label.focus();
    const dot = n.type === 'dir' ? -1 : n.name.lastIndexOf('.');
    const r = document.createRange();
    const tn = label.firstChild;
    r.setStart(tn, 0); r.setEnd(tn, dot > 0 ? dot : n.name.length);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    let done = false;
    const finish = save => {
      if (done) return;
      done = true;
      const v = label.textContent.trim();
      label.contentEditable = 'false';
      item.classList.remove('renaming');
      if (save && v && v !== n.name) vfs.rename(n.id, v); else label.textContent = n.name;
      this.content.focus({ preventScroll: true });
    };
    label.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    label.addEventListener('pointerdown', e => e.stopPropagation());
    label.addEventListener('blur', () => finish(true), { once: true });
  }
  async deleteSel() {
    const list = this.selected();
    if (!list.length) return;
    const ok = await this.ctx.confirm({
      title: list.length === 1 ? `Delete “${list[0].name}”?` : `Delete ${list.length} items?`,
      message: 'This removes the item from the virtual file system. This can’t be undone.',
      ok: 'Delete', danger: true,
    });
    if (ok) { list.forEach(n => vfs.remove(n.id)); this.sel.clear(); this.emitSel(); }
  }
  setView(v) { this.view = v; this.render(); this.emitSel(); this.ctx.persist(); }
  setSort(s) { this.sort = s; this.render(); this.emitSel(); this.ctx.persist(); }

  getMenu() {
    const n = this.sel.size;
    const go = id => () => this.navigate(id);
    return [
      { title: 'File', items: [
        { label: 'New Folder…', icon: 'folder-plus', shortcut: 'Alt+Shift+N', action: () => this.newFolder(), pin: true },
        { label: 'New Document', icon: 'file-plus', shortcut: 'Alt+N', action: () => this.newDoc(), pin: true },
        { header: 'New from Template' },
        ...TEMPLATES.slice(1).map(t => ({ label: t.label, icon: t.icon, action: () => this.newDoc(t.id) })),
        '-',
        { label: 'Open', icon: 'external', shortcut: 'Mod+O', disabled: !n, action: () => this.selected().forEach(x => this.openNode(x)) },
        { label: 'Open in New Window', icon: 'plus', disabled: !n, action: () => this.selected().forEach(x => this.openNode(x, true)) },
        { label: 'Rename', icon: 'pencil', shortcut: 'F2', disabled: n !== 1, action: () => this.rename(), pin: true },
        '-',
        { label: 'Delete…', icon: 'trash', danger: true, shortcut: 'Mod+Backspace', disabled: !n, action: () => this.deleteSel(), pin: true },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', action: () => { this.sel = new Set(vfs.children(this.folder).map(x => x.id)); this.syncSel(); } },
        { label: 'Select None', action: () => { this.sel.clear(); this.syncSel(); } },
      ] },
      { title: 'View', items: [
        { label: 'as Icons', icon: 'grid', checked: this.view === 'icons', shortcut: 'Alt+1', action: () => this.setView('icons') },
        { label: 'as List', icon: 'rows', checked: this.view === 'list', shortcut: 'Alt+2', action: () => this.setView('list') },
        '-', { header: 'Sort by' },
        ...[['name', 'Name'], ['kind', 'Kind'], ['modified', 'Date Modified'], ['size', 'Size']].map(([k, l]) => ({ label: l, checked: this.sort === k, action: () => this.setSort(k) })),
      ] },
      { title: 'Go', items: [
        { label: 'Enclosing Folder', icon: 'arrow-up', shortcut: 'Mod+ArrowUp', disabled: this.folder === 'root', action: () => this.navigate(vfs.get(this.folder).parent) },
        '-',
        { label: 'Home', icon: 'home', action: go('root') },
        { label: 'Documents', icon: 'folder', action: go('documents') },
        { label: 'Pictures', icon: 'image', action: go('pictures') },
        { label: 'Downloads', icon: 'download', action: go('downloads') },
      ] },
    ];
  }

  getInspector() {
    const nodes = this.selected();
    const f = vfs.get(this.folder);
    const chain = [];
    for (let n = f; n; n = vfs.get(n.parent)) chain.unshift(n);
    const count = f.children.length;
    const sections = [
      // 1 · always open: where am I, how do I move, how is it shown
      { title: 'Location', fields: [
        { type: 'list', id: 'path-' + chain.length, items: chain.map((n, i) => ({
          id: n.id, label: n.id === 'root' ? 'Home' : n.name, icon: i === 0 ? 'home' : 'folder', active: n.id === f.id,
          labelStyle: `padding-left:${i * 12}px`, action: () => this.navigate(n.id),
        })) },
        { type: 'buttons', id: 'locbtns', buttons: [
          { icon: 'arrow-up', title: 'Enclosing folder', disabled: f.id === 'root', action: () => this.navigate(f.parent) },
          { icon: 'grid', title: 'View as icons', active: this.view === 'icons', action: () => this.setView('icons') },
          { icon: 'rows', title: 'View as list', active: this.view === 'list', action: () => this.setView('list') },
        ] },
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: `Search in ${f.id === 'root' ? 'Home' : f.name}`, onInput: v => this.setQuery(v) },
        { type: 'note', id: 'count', text: (this.q ? `${this.listing().length} found` : `${count} item${count === 1 ? '' : 's'} · ${formatBytes(vfs.size(f.id))}`) + (nodes.length ? ` · ${nodes.length} selected` : '') },
      ] },
    ];
    // 2 · open: the selection and what you do with it
    if (nodes.length === 1) {
      const n = nodes[0];
      sections.push({ title: 'Selection', fields: [
        { type: 'preview', id: 'pv', ...previewFor(n) },
        { type: 'text', id: 'name', label: 'Name', value: n.name, onChange: v => vfs.rename(n.id, v) },
        { type: 'buttons', id: 'acts', grow: true, buttons: [
          { label: n.type === 'dir' ? 'Open' : 'Open', icon: 'external', action: () => this.openNode(n) },
          { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteSel() },
        ] },
      ] });
    } else if (nodes.length > 1) {
      sections.push({ title: `${nodes.length} Items Selected`, fields: [
        { type: 'buttons', id: 'acts', grow: true, buttons: [
          { label: 'Open All', icon: 'external', action: () => nodes.forEach(n => this.openNode(n)) },
          { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteSel() },
        ] },
      ] });
    }
    // 3 · collapsed: details you need now and then
    if (nodes.length === 1) {
      const n = nodes[0];
      sections.push({ title: 'Info', collapsed: true, fields: [
        n.kind === 'link' ? { type: 'text', id: 'url', label: 'Address', value: n.url, onChange: v => vfs.update(n.id, { url: v.trim() }) } : null,
        { type: 'info', id: 'info', rows: [
          ['Kind', KIND_LABEL[n.kind] || 'File'],
          ['Size', n.type === 'dir' ? `${n.children.length} items` : formatBytes(vfs.size(n.id))],
          n.kind === 'image' ? ['Dimensions', (({ w, h: hh }) => `${w} × ${hh}`)(vfs.imageSize(n))] : ['Created', formatDate(n.created)],
          ['Modified', formatDate(n.modified)],
          ['Where', vfs.pathOf(n.parent)],
        ] },
      ] });
    }
    if (nodes.length) {
      const common = TAG_COLORS.filter(t => nodes.every(n => n.tags?.includes(t.id))).map(t => t.id);
      sections.push({ title: 'Tags', collapsed: true, fields: [{ type: 'tags', id: 'tags', value: common, options: TAG_COLORS, onChange: tags => {
        const added = tags.filter(t => !common.includes(t)), removed = common.filter(t => !tags.includes(t));
        nodes.forEach(n => vfs.update(n.id, { tags: [...new Set([...(n.tags || []).filter(t => !removed.includes(t)), ...added])] }));
      } }] });
    }
    sections.push({ title: 'New', collapsed: true, fields: [
      { type: 'list', id: 'tpl', items: TEMPLATES.map(t => ({ id: t.id, label: t.label, icon: t.icon, action: () => this.newDoc(t.id) })) },
      { type: 'buttons', id: 'newfolder', grow: true, buttons: [{ label: 'New Folder…', icon: 'folder-plus', action: () => this.newFolder() }] },
    ] });
    sections.push({ title: 'Sort', collapsed: true, fields: [
      { type: 'select', id: 'sort', label: 'Sort by', value: this.sort, options: [{ value: 'name', label: 'Name' }, { value: 'kind', label: 'Kind' }, { value: 'modified', label: 'Date Modified' }, { value: 'size', label: 'Size' }], onChange: v => this.setSort(v) },
      { type: 'note', text: 'Double-click a folder to open it here. Alt (⌥) + double-click opens it in a new window. F2 renames in place.' },
    ] });
    return { scope: 'files', sections };
  }

  // ------------------------------------------------------------------ drops
  acceptsDrop(p) {
    if (p.type === 'file') { const n = vfs.get(p.id); return !!n && n.parent !== this.folder && !vfs.isAncestor(p.id, this.folder); }
    return p.type === 'link' || p.type === 'text';
  }
  onDrop(p) {
    if (p.type === 'file') vfs.move(p.id, this.folder);
    else if (p.type === 'link') vfs.create(this.folder, (p.title || new URL(p.url).hostname).replace(/[/\\]/g, '-').slice(0, 60) + '.url', { url: p.url });
    else if (p.type === 'text') vfs.create(this.folder, 'Clipping.txt', { content: p.text });
  }
}

export default {
  id: 'files', name: 'Files', icon: 'folder', description: 'Browse documents, pictures and downloads', keywords: 'finder explorer folder',
  create: () => new Files(),
};
