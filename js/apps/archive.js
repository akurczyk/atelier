// Archive Utility: real .zip documents (lib/zip.js). Drop files or folders on an empty window to
// pack them into an archive next to them; open a .zip to see what is inside and extract all of it,
// or the selected entries, into a folder beside the archive. Dropping files on an open archive
// adds them. Files' "Compress" uses the same library (zipNodes).
import { h, toast, formatDate, formatBytes } from '../core/util.js';
import { icon } from '../core/icons.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { load, save } from '../core/storage.js';
import { KIND_ICON } from '../core/payload.js';
import { selectable } from './lib/selection.js';
import { readZip, writeZip, zipNodes, unzipInto, collect, MANIFEST } from './lib/zip.js';

vfs.registerKind({ ext: ['zip'], kind: 'zip', label: 'ZIP Archive', app: 'archive', icon: 'archive' });
vfs.registerExtractor('zip', n => ({ entries: n.meta?.entries, unpacked: n.meta?.unpacked }));
vfs.describeProp('entries', { label: 'Items', type: 'number' });
vfs.describeProp('unpacked', { label: 'Expanded size', type: 'number' });

const prefs = Object.assign({ compress: true }, load('archive-prefs', {}));
const archives = () => vfs.all().filter(n => n.kind === 'zip' && n.type === 'file').sort((a, b) => b.modified - a.modified);
const extIcon = name => KIND_ICON[kindOf(name)] || vfs.kindInfo(kindOf(name))?.icon || 'file';
function kindOf(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return { png: 'image', jpg: 'image', jpeg: 'image', svg: 'image', gif: 'image', webp: 'image', pdf: 'pdf', txt: 'text', md: 'text', doc: 'doc', html: 'doc', vcf: 'contact', ics: 'event', eml: 'mail', chat: 'chat', url: 'link', wav: 'audio', webm: 'audio', m4a: 'audio', mp3: 'audio', mp4: 'video', zip: 'zip' }[ext] || ext;
}

class Archive {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.entries = [];
    this.content = h('div', { class: 'ar-content', tabindex: -1 });
    this.root = h('div', { class: 'ar' }, this.content);
    el.append(this.root);
    this.sel = selectable(this.content, { item: '.ar-row', onChange: () => this.emit(), onOpen: (id, e) => this.openEntry(id, e) });
    this.content.addEventListener('keydown', e => { if (e.target === this.content && (e.key === 'Backspace' || e.key === 'Delete') && this.sel.ids().length) { e.preventDefault(); this.removeEntries(this.sel.ids()); } });
    this.off = [bus.on('vfs', ev => {
      if (this.busy) return;
      if (this.id && !this.node) { this.open(null); return; }
      if (ev.id === this.id && (ev.type === 'update' || ev.type === 'blob')) this.load();
      else if (ev.id === this.id && ev.type === 'rename') this.render();
      else if (vfs.get(ev.id)?.kind === 'zip' || ev.type === 'remove') this.emit();
    })];
    if (params.pack?.length) { this.open(null); this.pack(params.pack); }
    else this.open(vfs.get(params.id)?.kind === 'zip' ? params.id : null);
  }
  unmount() { this.off.forEach(f => f()); }
  focus() { this.content.focus({ preventScroll: true }); }
  serialize() { return { id: this.id || undefined }; }
  get node() { return vfs.get(this.id); }
  emit() { this.ctx.emit('selectionchange', { id: this.id, sel: this.sel.ids(), n: this.entries.length, err: this.error }); }
  document() { return this.node ? this.id : null; }
  selectedNodes() { return this.node && !this.sel.ids().length ? [this.id] : []; }

  open(id, newWindow = false) {
    if (newWindow) { this.ctx.open('archive', { id }); return; }
    this.id = id;
    this.entries = [];
    this.error = null;
    this.sel.clear(false);
    this.render();
    if (id) this.load();
    this.ctx.persist();
  }
  async load() {
    const n = this.node;
    if (!n) return;
    try {
      const blob = await vfs.readBlob(n.id);
      if (!blob) throw new Error('This archive has no contents.');
      const list = await readZip(blob);
      if (this.id !== n.id) return;
      this.entries = list.filter(e => e.name !== MANIFEST && !/(^|\/)__MACOSX\//.test(e.name));
      this.error = null;
      const unpacked = this.entries.reduce((s, e) => s + e.size, 0), count = this.entries.filter(e => !e.dir).length;
      if (n.meta?.entries !== count || n.meta?.unpacked !== unpacked) { this.busy = true; vfs.update(n.id, { meta: { ...n.meta, entries: count, unpacked }, modified: n.modified }); this.busy = false; }
    } catch (e) { this.entries = []; this.error = e.message || 'This file can’t be read as a ZIP archive.'; }
    this.render();
  }

  render() {
    const n = this.node;
    this.root.classList.toggle('empty', !n);
    if (!n) {
      this.ctx.setTitle('Archive Utility');
      this.content.replaceChildren(h('div', { class: 'ar-drop' },
        h('div', { class: 'ar-drop-ic' }, icon('archive', 44, 1.3)),
        h('div', { class: 'ar-drop-t' }, 'Drop files or folders here'),
        h('small', null, 'They are packed into a .zip next to them. Open an archive from the inspector to look inside.')));
      this.emit();
      return;
    }
    this.ctx.setTitle(n.name);
    const files = this.entries.filter(e => !e.dir);
    const size = files.reduce((s, e) => s + e.size, 0), csize = vfs.props(n).size || 0;
    const head = h('div', { class: 'ar-head' },
      h('div', { class: 'ar-badge' }, icon('archive', 30, 1.5)),
      h('div', { class: 'ar-head-tx' }, h('div', { class: 'ar-title' }, n.name),
        h('div', { class: 'ar-sub' }, this.error ? this.error : `${files.length} item${files.length === 1 ? '' : 's'} · ${formatBytes(size)} expanded · ${formatBytes(csize)} packed${size > csize ? ` (${Math.round((1 - csize / size) * 100)}% smaller)` : ''}`)));
    const rows = this.entries.map(e => {
      const depth = e.name.replace(/\/$/, '').split('/').length - 1;
      const base = e.name.replace(/\/$/, '').split('/').pop();
      return h('div', { class: 'ar-row ck-item' + (e.dir ? ' dir' : ''), dataset: { id: e.name } },
        h('span', { class: 'ar-name', style: { paddingLeft: depth * 18 + 'px' } }, icon(e.dir ? 'folder' : extIcon(base), 16), h('span', null, base)),
        h('span', { class: 'ar-num' }, e.dir ? '—' : formatBytes(e.size)),
        h('span', { class: 'ar-num' }, e.dir ? '' : e.method === 8 ? `${Math.max(0, Math.round((1 - e.csize / Math.max(1, e.size)) * 100))}%` : 'stored'),
        h('span', { class: 'ar-date' }, new Date(e.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })));
    });
    this.content.replaceChildren(head,
      h('div', { class: 'ar-table' },
        h('div', { class: 'ar-th' }, h('span', null, 'Name'), h('span', { class: 'ar-num' }, 'Size'), h('span', { class: 'ar-num' }, 'Saved'), h('span', { class: 'ar-date' }, 'Modified')),
        rows.length ? rows : h('div', { class: 'ar-none' }, this.error ? '' : 'This archive is empty.')));
    this.sel.sync();
    this.emit();
  }

  // ------------------------------------------------------------------ actions
  /** Pack nodes into a new archive next to the first one, and show it. */
  async pack(ids) {
    const list = ids.map(id => vfs.get(id)).filter(n => n && !n.virtual);
    if (!list.length) { toast('Only files and folders can be compressed'); return; }
    const dest = list[0].parent || 'root';
    const name = (list.length === 1 ? list[0].name.replace(/\.[^.]+$/, '') : 'Archive') + '.zip';
    this.root.classList.add('working');
    try {
      const blob = await zipNodes(list.map(n => n.id), { vfs, compress: prefs.compress });
      const z = vfs.create(dest, name, { blob });
      this.open(z.id);
      toast(`Compressed ${list.length === 1 ? '“' + list[0].name + '”' : list.length + ' items'}`, { undo: () => vfs.remove(z.id) });
    } catch (e) { console.warn(e); toast('Could not compress these items'); }
    this.root.classList.remove('working');
  }
  /** Add nodes to the open archive (rebuilds it). */
  async addToArchive(ids) {
    const n = this.node;
    if (!n || this.error) return;
    const old = await vfs.readBlob(n.id);
    const cur = await readZip(old);
    const kept = [];
    let manifest = {};
    for (const e of cur) {
      if (e.name === MANIFEST) { try { manifest = JSON.parse(new TextDecoder().decode(await e.data())); } catch { /* none */ } continue; }
      kept.push({ name: e.name, dir: e.dir, date: e.date, data: e.dir ? null : await e.data() });
    }
    const add = await collect(ids, { vfs });
    const names = new Set(kept.map(e => e.name));
    const fresh = add.entries.filter(e => !names.has(e.name));
    if (!fresh.length) { toast('Those items are already in the archive'); return; }
    Object.assign(manifest, add.manifest);
    const blob = await writeZip([...kept, ...fresh, { name: MANIFEST, data: JSON.stringify(manifest) }], { compress: prefs.compress });
    vfs.writeBlob(n.id, blob);
    toast(`Added ${fresh.filter(e => !e.dir).length} item(s) to “${n.name}”`, { undo: () => vfs.writeBlob(n.id, old) });
  }
  async removeEntries(names) {
    const n = this.node;
    if (!n || !names.length) return;
    const old = await vfs.readBlob(n.id);
    const cur = await readZip(old);
    const gone = e => names.some(x => e.name === x || (x.endsWith('/') && e.name.startsWith(x)));
    const keep = [];
    for (const e of cur) if (!gone(e)) keep.push({ name: e.name, dir: e.dir, date: e.date, data: e.dir ? null : await e.data() });
    vfs.writeBlob(n.id, await writeZip(keep, { compress: prefs.compress }));
    this.sel.clear(false);
    toast(`Removed ${names.length} item${names.length === 1 ? '' : 's'} from the archive`, { undo: () => vfs.writeBlob(n.id, old) });
  }
  async extract(only = null, { openAfter = false } = {}) {
    const n = this.node;
    if (!n || this.error) return;
    try {
      const all = await readZip(await vfs.readBlob(n.id));
      const { folder, count } = await unzipInto(n.id, n.parent || 'root', { vfs, only, entries: all });
      if (openAfter && only?.length === 1 && !only[0].endsWith('/')) {
        const f = vfs.query(`in:${folder.id}`).find(x => x.name === only[0].split('/').pop());
        if (f) { this.ctx.openNode(f); return; }
      }
      toast(`Extracted ${count} item${count === 1 ? '' : 's'} into “${folder.name}”`, { undo: () => vfs.remove(folder.id) });
      if (!openAfter) this.ctx.reveal(folder.id);
    } catch (e) { console.warn(e); toast('Could not extract this archive'); }
  }
  openEntry(name, e) {
    const en = this.entries.find(x => x.name === name);
    if (!en) return;
    if (en.dir) { this.extract([name]); return; }
    this.extract([name], { openAfter: true });
  }
  async rename() {
    const n = this.node;
    if (!n) return;
    const v = await this.ctx.prompt({ title: 'Rename Archive', label: 'Name', value: n.name.replace(/\.zip$/i, ''), ok: 'Rename' });
    if (v) vfs.rename(n.id, v + '.zip');
  }
  async remove() {
    const n = this.node;
    if (!n || !(await this.ctx.confirm({ title: `Delete “${n.name}”?`, message: 'The archive is deleted; files you already extracted stay. This can’t be undone.', ok: 'Delete', danger: true }))) return;
    vfs.remove(n.id);
  }

  acceptsDrop(p) {
    if (p.type !== 'file') return false;
    const ids = p.ids || [p.id];
    return ids.some(id => { const x = vfs.get(id); return x && !x.virtual && x.id !== this.id; });
  }
  onDrop(p) {
    const ids = (p.ids || [p.id]).filter(id => id !== this.id);
    const one = vfs.get(ids[0]);
    if (!this.node && ids.length === 1 && one?.kind === 'zip') { this.open(one.id); return; }
    this.node ? this.addToArchive(ids) : this.pack(ids);
  }

  // ------------------------------------------------------------------ menus & inspector
  getMenu() {
    const n = this.node, sel = this.sel.ids();
    return [
      { title: 'File', items: [
        { label: 'New Archive', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('archive', {}) },
        { label: 'Open in New Window', icon: 'external', disabled: !n, action: () => this.open(n.id, true) },
        '-',
        { label: 'Rename…', icon: 'pencil', disabled: !n, action: () => this.rename() },
        { label: 'Show in Files', icon: 'folder', disabled: !n, action: () => this.ctx.reveal(n.id) },
        '-',
        { label: 'Delete…', icon: 'trash', disabled: !n, action: () => this.remove() },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', disabled: !this.entries.length, action: () => this.sel.set(this.entries.map(e => e.name)) },
        { label: 'Remove from Archive', icon: 'trash', disabled: !sel.length, action: () => this.removeEntries(sel) },
      ] },
      { title: 'Archive', items: [
        { label: 'Extract All', icon: 'download', shortcut: 'Mod+E', disabled: !n || !!this.error, action: () => this.extract() },
        { label: 'Extract Selected', icon: 'download', disabled: !sel.length, action: () => this.extract(sel) },
      ] },
    ];
  }
  getContextMenu(e) {
    const row = e.target.closest('.ar-row');
    if (row) {
      this.sel.ensure(row.dataset.id);
      const sel = this.sel.ids();
      const one = sel.length === 1 ? this.entries.find(x => x.name === sel[0]) : null;
      return [
        sel.length > 1 ? { header: `${sel.length} Items` } : null,
        one && !one.dir ? { label: 'Extract and Open', icon: 'external', action: () => this.extract(sel, { openAfter: true }) } : null,
        { label: sel.length > 1 ? `Extract ${sel.length} Items` : 'Extract', icon: 'download', action: () => this.extract(sel) },
        '-',
        { label: 'Remove from Archive', icon: 'trash', danger: true, action: () => this.removeEntries(sel) },
      ].filter(Boolean);
    }
    if (!this.node) return [{ label: 'New Archive Window', icon: 'plus', action: () => this.ctx.open('archive', {}) }];
    return [
      { label: 'Extract All', icon: 'download', action: () => this.extract() },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(this.id) },
      { label: 'Select All', action: () => this.sel.set(this.entries.map(x => x.name)) },
    ];
  }
  getInspector() {
    const n = this.node, sel = this.sel.ids();
    const list = archives();
    const sections = [{ title: 'Archives', action: { icon: 'plus', title: 'New Archive (Alt+N)', action: () => this.ctx.open('archive', {}) }, fields: [
      n ? { type: 'buttons', id: 'main', grow: true, buttons: [{ label: 'Extract All', icon: 'download', primary: true, disabled: !!this.error, action: () => this.extract() }, { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) }] } : null,
      { type: 'list', id: 'list', maxRows: 6, empty: 'No archives yet.', items: list.map(z => ({ id: z.id, label: z.name, icon: 'archive', sub: `${z.meta?.entries != null ? z.meta.entries + ' items · ' : ''}${formatBytes(vfs.props(z).size || 0)}`, active: z.id === this.id,
        action: e => this.open(z.id, e?.altKey), menu: [{ label: 'Open', icon: 'external', action: () => this.open(z.id) }, { label: 'Open in New Window', icon: 'plus', action: () => this.open(z.id, true) }, { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(z.id) }] })) },
      { type: 'note', id: 'hint', text: n ? 'Drop files on the window to add them. Alt-click opens in a new window.' : 'Drop files or folders on the window to compress them. Alt-click opens in a new window.' },
    ] }];
    if (n && sel.length) {
      const items = this.entries.filter(e => sel.includes(e.name));
      sections.push({ title: sel.length === 1 ? 'Selected Item' : `${sel.length} Selected`, fields: [
        sel.length === 1 ? { type: 'info', id: 'one', rows: [['Name', items[0]?.name], ['Size', items[0]?.dir ? '—' : formatBytes(items[0]?.size || 0)], ['Packed', items[0]?.dir ? '—' : formatBytes(items[0]?.csize || 0)], ['Modified', formatDate(items[0]?.date)]] }
          : { type: 'info', id: 'many', rows: [['Items', sel.length], ['Size', formatBytes(items.reduce((s, e) => s + e.size, 0))]] },
        { type: 'buttons', id: 'selacts', grow: true, buttons: [
          { label: 'Extract', title: 'Extract the selected items', icon: 'download', action: () => this.extract(sel) },
          { icon: 'trash', title: 'Remove from Archive', danger: true, action: () => this.removeEntries(sel) },
        ] },
      ] });
    }
    if (n) {
      const p = vfs.props(n);
      sections.push({ title: 'Info', collapsed: true, fields: [
        { type: 'info', id: 'info', rows: [['Items', p.entries ?? '—'], ['Expanded', formatBytes(p.unpacked || 0)], ['Packed', formatBytes(p.size || 0)], ['Created', formatDate(n.created)], ['File', vfs.pathOf(n.id)]] },
        { type: 'buttons', id: 'manage', grow: true, buttons: [{ label: 'Rename…', icon: 'pencil', action: () => this.rename() }, { label: 'Delete…', icon: 'trash', danger: true, action: () => this.remove() }] },
      ] });
    }
    sections.push({ title: 'Settings', collapsed: true, fields: [
      { type: 'toggle', id: 'compress', label: 'Compress (deflate)', value: prefs.compress, onChange: v => { prefs.compress = v; save('archive-prefs', prefs); } },
      { type: 'note', id: 'cnote', text: 'Off: files are only stored, which is faster. Archives are ordinary ZIP files either way.' },
    ] });
    return { scope: 'archive', sections };
  }
}

export default {
  id: 'archive', name: 'Archive Utility', icon: 'archive', description: 'Pack and unpack .zip archives', keywords: 'zip unzip compress extract archive',
  defaultSize: { w: 640, h: 460 },
  iconSpec: {
    color: '#5c7cfa',
    glyph: c => `<rect x="8" y="7" width="16" height="18.5" rx="2.4" fill="#fff"/>`
      + `<g fill="${c}"><rect x="14.6" y="7" width="2.8" height="1.8"/><rect x="14.6" y="10.4" width="2.8" height="1.8"/><rect x="14.6" y="13.8" width="2.8" height="1.8"/></g>`
      + `<rect x="13.6" y="16.4" width="4.8" height="5.4" rx="1.2" fill="${c}"/><rect x="15" y="18.6" width="2" height="1.6" rx=".5" fill="#fff"/>`,
  },
  create: () => new Archive(),
};
