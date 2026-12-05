// Files: the property file system's browser (Xerox Star-like): folders, smart folders (saved
// queries) and file drawers (mounts) are all browsed the same way; the inspector is a property
// sheet for the selection. Double-click a folder → opens in this window; Alt → in a new window.
import { h, formatBytes, formatDate, modDown, toast } from '../core/util.js';
import { icon } from '../core/icons.js';
import { appIcon } from '../core/appicons.js';
import { vfs, TAG_COLORS, KIND_LABEL, isStructured } from '../core/vfs.js';
import { norm, toMs } from '../core/query.js';
import { bus } from '../core/bus.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload, nodesToPayload, KIND_ICON } from '../core/payload.js';
import { apps, appForNode } from '../core/apps.js';
import { stationery } from '../core/samples.js';

// Line glyphs the shared icon set doesn't have: a file drawer (mount) and a smart folder.
const GLYPH = {
  drawer: '<rect x="4" y="3" width="16" height="18" rx="2.2"/><path d="M4 12h16"/><path d="M10 7.5h4M10 16.5h4"/>',
  smart: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z"/><circle cx="11.5" cy="13" r="2.6"/><path d="m13.4 14.9 2.1 2.1"/>',
};
function glyph(name, size, stroke = 1.6) {
  const s = h('span', { class: 'fglyph', style: { width: size + 'px', height: size + 'px' } });
  s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${GLYPH[name]}</svg>`;
  return s;
}

/** The icon of a node at `size`: picture, app tile, drawer, smart folder, folder or kind icon. */
export function nodeThumb(n, size = 56) {
  if (n.appIcon && apps[n.appIcon]) return h('span', { class: 'fthumb-app' }, appIcon(apps[n.appIcon], Math.round(size * 0.95)));
  if (n.kind === 'image' || n.thumb) {
    const src = vfs.imageURL(n);
    if (src) return h('img', { class: 'fthumb-img', src, alt: '', loading: 'lazy' });
  }
  if (vfs.isSmart(n)) return h('span', { class: 'fthumb-ic dir smart' }, glyph('smart', size, 1.3));
  if (n.mountRoot) return h('span', { class: 'fthumb-ic dir drawer' }, glyph('drawer', size, 1.3));
  if (n.type === 'dir') return h('span', { class: 'fthumb-ic dir' }, icon(n.icon || 'folder', size, 1.3));
  return h('span', { class: 'fthumb-ic' }, icon(n.icon || KIND_ICON[n.kind] || 'file', size, 1.3));
}
/** The small icon of a list row. */
function miniIcon(n) {
  if (n.appIcon && apps[n.appIcon]) return appIcon(apps[n.appIcon], 20);
  if (n.kind === 'image' || n.thumb) { const src = vfs.imageURL(n); if (src) return h('img', { src, alt: '' }); }
  if (vfs.isSmart(n)) return glyph('smart', 17);
  if (n.mountRoot) return glyph('drawer', 17);
  return icon(n.icon || (n.type === 'dir' ? 'folder' : KIND_ICON[n.kind]) || 'file', 16);
}

const tagDots = n => (n.tags?.length ? h('span', { class: 'ftags' }, n.tags.map(t => h('i', { style: { background: TAG_COLORS.find(c => c.id === t)?.color } }))) : null);

/** A document's text with one line per paragraph, list item or heading. */
export function docText(html) {
  const t = document.createElement('template'); // inert: pictures in the document don't load
  t.innerHTML = String(html || '')
    .replace(/<li[^>]*>/gi, '$&• ').replace(/<img[^>]*>/gi, '[picture]\n').replace(/<hr[^>]*>/gi, '———\n')
    .replace(/<\/(p|h[1-6]|li|blockquote|pre|div)>|<br\s*\/?>/gi, '$&\n');
  return t.content.textContent.replace(/\n{3,}/g, '\n\n').trim();
}

export function previewFor(n) {
  if (!n) return { icon: 'file' };
  if ((n.kind === 'image' || n.thumb) && vfs.imageURL(n)) return { src: vfs.imageURL(n) };
  if (vfs.isSmart(n)) return { icon: 'search', caption: n.meta.query || 'Smart Folder' };
  if (n.type === 'dir') { const c = vfs.list(n.id).length; return { icon: n.mountRoot ? 'layers' : 'folder', caption: `${c} item${c === 1 ? '' : 's'}` }; }
  if (n.virtual) return n.text || n.props?.description ? { icon: n.icon || KIND_ICON[n.kind] || 'file', caption: n.props?.description || n.text.slice(0, 120) } : { icon: n.icon || KIND_ICON[n.kind] || 'file', caption: KIND_LABEL[n.kind] || n.kind };
  if (n.kind === 'link') return { icon: 'link', caption: n.url };
  if (n.kind === 'doc') return { text: docText(n.content).slice(0, 400) };
  const card = cardFor(n);
  if (card) return card.preview;
  if (n.kind === 'pdf' || (n.src && !n.content)) return { icon: KIND_ICON[n.kind] || 'file', caption: KIND_LABEL[n.kind] || 'Document' };
  return { text: (n.content || '').slice(0, 400) };
}

// ---------------------------------------------------------------- reading document kinds
// Contacts (.vcf), events (.ics) and mail (.eml) are text in their standard formats;
// conversations (.chat) are JSON or plain text. Everything here is best effort: anything that
// does not parse falls back to a plain text preview.
const unfold = t => String(t || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '');
const unescape = v => v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1').trim();
/** First value of a vCard/iCalendar property (parameters ignored). */
function prop(text, key) {
  const m = new RegExp(`^${key}(?:;[^:\\n]*)?:(.*)$`, 'mi').exec(text);
  return m ? unescape(m[1]) : '';
}
/** 20261205, 20261205T140000(Z) → Date (null if unreadable). */
function icsDate(text, key) {
  const m = new RegExp(`^${key}(;[^:\\n]*)?:(\\d{4})(\\d\\d)(\\d\\d)(?:T(\\d\\d)(\\d\\d)(\\d\\d)?(Z)?)?`, 'mi').exec(text);
  if (!m) return null;
  const [, , y, mo, d, hh, mm, , z] = m;
  const allDay = hh == null;
  const date = z ? new Date(Date.UTC(+y, mo - 1, +d, +hh, +mm)) : new Date(+y, mo - 1, +d, +(hh || 0), +(mm || 0));
  return isNaN(date) ? null : { date, allDay };
}
const decodeWords = s => s.replace(/=\?([\w-]+)\?([BQ])\?([^?]*)\?=/gi, (all, cs, enc, data) => {
  try {
    const bytes = enc.toUpperCase() === 'B'
      ? Uint8Array.from(atob(data), c => c.charCodeAt(0))
      : Uint8Array.from(data.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), c => c.charCodeAt(0));
    return new TextDecoder(cs).decode(bytes);
  } catch { return all; }
});
/** RFC 822 headers + body. */
function parseMail(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n');
  const cut = t.indexOf('\n\n');
  const head = unfold(cut < 0 ? t : t.slice(0, cut)), body = cut < 0 ? '' : t.slice(cut + 2);
  const get = k => { const m = new RegExp(`^${k}:[ \\t]*(.*)$`, 'mi').exec(head); return m ? decodeWords(m[1]).trim() : ''; };
  return { from: get('From'), to: get('To'), subject: get('Subject'), date: get('Date'), body };
}
const fmtWhen = ({ date, allDay }, end) => {
  const d = date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  if (allDay) return d + ' · all day';
  const tm = x => x.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${d} · ${tm(date)}${end && !end.allDay ? '–' + tm(end.date) : ''}`;
};
const nameOnly = s => s.replace(/<[^>]*>/, '').replace(/"/g, '').trim() || s;

/** { preview, rows } describing a contact, event, mail or conversation; null if unreadable. */
export function cardFor(n) {
  try {
    const text = n.content || '';
    if (n.kind === 'contact') {
      const t = unfold(text);
      const name = prop(t, 'FN') || prop(t, 'N').split(';').filter(Boolean).reverse().join(' ');
      if (!name && !prop(t, 'EMAIL')) return null;
      return { preview: { icon: 'contact', caption: name || n.name.replace(/\.\w+$/, '') }, rows: [
        ['Email', prop(t, 'EMAIL') || '—'], ['Phone', prop(t, 'TEL') || '—'],
        ['Company', [prop(t, 'TITLE'), prop(t, 'ORG').split(';')[0]].filter(Boolean).join(', ') || '—'],
      ] };
    }
    if (n.kind === 'event') {
      const t = unfold(text);
      const start = icsDate(t, 'DTSTART'), title = prop(t, 'SUMMARY');
      if (!start && !title) return null;
      return { preview: { icon: 'calendar', caption: title || n.name.replace(/\.\w+$/, '') }, rows: [
        ['When', start ? fmtWhen(start, icsDate(t, 'DTEND')) : '—'], ['Where', prop(t, 'LOCATION') || '—'],
      ] };
    }
    if (n.kind === 'mail') {
      const m = parseMail(text);
      if (!m.from && !m.subject) return null;
      const d = m.date && new Date(m.date);
      return { preview: m.body.trim() ? { text: m.body.trim().slice(0, 300) } : { icon: 'mail', caption: m.subject || '(no subject)' }, rows: [
        ['From', nameOnly(m.from) || '—'], ['Subject', m.subject || '(no subject)'],
        ['Date', d && !isNaN(d) ? formatDate(d.getTime()) : m.date || '—'],
      ] };
    }
    if (n.kind === 'chat') {
      let c = null;
      try { c = JSON.parse(text); } catch { /* the text format below */ }
      if (!c || typeof c !== 'object') {
        // "With: c-maya (Maya Lindqvist)" headers, a blank line, then "2026-12-05 10:02 · c-maya: text".
        const t = text.replace(/\r\n?/g, '\n');
        const head = t.split('\n\n')[0];
        const withLine = (/^With:[ \t]*(.*)$/mi.exec(head) || [])[1] || '';
        const who = [...withLine.matchAll(/\(([^)]+)\)/g)].map(m => m[1]).join(', ') || withLine.trim();
        const title = (/^(?:Title|Name):[ \t]*(.*)$/mi.exec(head) || [])[1];
        const msgs = t.split('\n').map(l => /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d\s*·\s*[^:]+:\s?(.*)$/.exec(l)).filter(Boolean);
        if (!who && !msgs.length) return null;
        const last = msgs[msgs.length - 1]?.[1] || '';
        return { preview: { icon: 'message-circle', caption: title || who || n.name.replace(/\.\w+$/, '') }, rows: [
          ['With', who || '—'], ['Messages', String(msgs.length)], ['Last', last ? last.slice(0, 80) : '—'],
        ] };
      }
      const msgs = Array.isArray(c) ? c : c.messages || [];
      const people = c.with || c.participants || c.members || [];
      const who = (Array.isArray(people) ? people : [people]).map(p => (typeof p === 'string' ? p : p?.name || p?.email || '')).filter(Boolean).join(', ');
      const last = msgs[msgs.length - 1];
      const lastText = typeof last === 'string' ? last : last?.text || last?.body || '';
      return { preview: { icon: 'message-circle', caption: c.title || c.name || who || n.name.replace(/\.\w+$/, '') }, rows: [
        ['With', who || '—'], ['Messages', String(msgs.length)], ['Last', lastText ? lastText.slice(0, 80) : '—'],
      ] };
    }
  } catch { /* fall through to the plain preview */ }
  return null;
}


/** Size column: items for folders; asset-backed files (a PDF) report meta.size if they know it. */
const countLabel = c => `${c} item${c === 1 ? '' : 's'}`;
const sizeLabel = n => (n.type === 'dir' ? (n.virtual || vfs.isSmart(n) ? (vfs.isSmart(n) ? 'Smart' : '—') : countLabel(n.children.length))
  : n.virtual ? (n.size ? formatBytes(n.size) : '—')
  : n.src && !n.content && !n.blob ? (n.meta?.size ? formatBytes(n.meta.size) : '—') : formatBytes(vfs.size(n.id)));

/** Name of the app a file opens in ("Open in Contacts"). */
const openerName = n => (n.virtual && n.kind === 'app' ? null : apps[n.kind === 'link' ? 'browser' : appForNode(n)]?.name);

// ------------------------------------------------------------------ property display
const stars = v => '★★★★★'.slice(0, Math.max(0, Math.min(5, Math.round(+v || 0)))) + '☆☆☆☆☆'.slice(0, 5 - Math.max(0, Math.min(5, Math.round(+v || 0))));
function fmtDateValue(v) {
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v)) return new Date(toMs(v)).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const t = toMs(v);
  return isNaN(t) ? String(v) : formatDate(t);
}
/** A property value as text, by its described type. */
export function formatProp(key, v) {
  if (v == null || v === '') return '—';
  const info = vfs.propInfo(key, v);
  if (key === 'size') return formatBytes(v);
  if (key === 'tags') return (v || []).map(t => TAG_COLORS.find(c => c.id === t)?.name || t).join(', ') || '—';
  if (info.type === 'rating') return stars(v);
  if (typeof v === 'boolean' || info.type === 'bool') return v ? 'Yes' : 'No';
  if (info.type === 'date') return fmtDateValue(v);
  if (Array.isArray(v)) return v.join(', ') || '—';
  if (key === 'duration' && typeof v === 'number') return `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;
  return String(v);
}
/** "12" → 12, "yes" → true, "a, b" → [a, b] for list properties, by the key's type. */
function coerce(key, raw) {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  const t = vfs.propInfo(key).type;
  if (t === 'number') return Number.isNaN(+v) ? v : +v;
  if (t === 'rating') return Math.max(0, Math.min(5, Math.round(+v) || 0)) || null;
  if (t === 'bool') return /^(yes|true|1|on|y)$/i.test(v);
  if (t === 'list') return v.split(',').map(x => x.trim()).filter(Boolean);
  if (/^(yes|true)$/i.test(v)) return true;
  if (/^(no|false)$/i.test(v)) return false;
  if (/^-?\d+(\.\d+)?$/.test(v)) return +v;
  return v;
}

// List-view columns for a folder that holds mostly one kind of thing.
const COLUMNS = {
  mail: [['From', p => nameOnly(p.from)], ['Subject', p => p.subject], ['Date', p => formatProp('date', p.date)]],
  contact: [['Email', p => p.email], ['Phone', p => p.phone], ['Company', p => p.company]],
  event: [['Starts', p => formatProp('start', p.start)], ['Calendar', p => p.calendar], ['Location', p => p.location]],
  image: [['Album', p => p.album], ['Place', p => p.place], ['Rating', p => (p.rating ? stars(p.rating) : '')]],
  chat: [['With', p => (p.with || []).join(', ')], ['Messages', p => p.messages], ['Modified', p => formatDate(p.modified)]],
  app: [['Category', p => p.category], ['Description', p => p.description], ['', () => '']],
  track: [['Artist', p => p.artist], ['Album', p => p.album], ['Time', p => formatProp('duration', p.duration)]],
  video: [['Channel', p => p.channel || p.artist], ['Duration', p => formatProp('duration', p.duration)], ['Year', p => p.year]],
};
const DEFAULT_COLS = [['Kind', p => p.kindLabel], ['Size', (p, n) => sizeLabel(n)], ['Modified', p => formatDate(p.modified)]];
function columnsFor(list) {
  const files = list.filter(n => n.type === 'file');
  if (files.length < 2) return DEFAULT_COLS;
  const count = {};
  for (const n of files) count[n.kind] = (count[n.kind] || 0) + 1;
  const [kind, c] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return c / list.length >= 0.6 && COLUMNS[kind] ? COLUMNS[kind] : DEFAULT_COLS;
}

const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
  kind: (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
  modified: (a, b) => b.modified - a.modified,
  size: (a, b) => vfs.size(b.id) - vfs.size(a.id),
};
const sortNodes = (list, sort) => list.sort((a, b) => (a.type === b.type ? (SORTS[sort] || SORTS.name)(a, b) : a.type === 'dir' ? -1 : 1));

// Query examples for the Search Help section: [query, what it finds].
const EXAMPLES = [
  ['tag:red', 'Red-tagged files'],
  ['kind:image album:Lisbon', 'Pictures in the Lisbon album'],
  ['is:flagged', 'Flagged mail'],
  ['from:maya', 'Mail from Maya'],
  ['modified:week', 'Changed in the last 7 days'],
  ['rating>3', 'Rated four stars or more'],
  ['kind:contact is:favorite', 'Favourite people'],
  ['tag:red OR tag:orange', 'Either colour'],
  ['-kind:dir lisbon', 'Files mentioning Lisbon'],
];

// New documents: a blank document and plain text, plus everything in Home/Stationery. A
// stationery file is an ordinary document; {{date}} in it becomes today's date in the copy.
const STATIONERY = 'stationery';
const SMART_HOME = 'smart';
vfs.registerFolder({
  id: STATIONERY, name: 'Stationery',
  fill: (dir, add) => stationery.forEach(([name, content]) => add(dir, name, { content })),
});
const BUILTIN = [
  { id: 'doc', label: 'Blank Document', icon: 'file-text', name: 'Untitled.doc', kind: 'doc', content: '<h1>Untitled</h1><p><br></p>' },
  { id: 'text', label: 'Plain Text', icon: 'note', name: 'Untitled.txt', kind: 'text', content: '' },
];
const fillIn = s => String(s || '').replace(/\{\{\s*date\s*\}\}/gi, () => new Date().toLocaleDateString(undefined, { dateStyle: 'long' }));
function templates() {
  const pads = vfs.children(STATIONERY).filter(n => n.type === 'file' && (n.kind === 'doc' || n.kind === 'text'))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(n => ({ id: n.id, label: n.name.replace(/\.\w+$/, ''), icon: KIND_ICON[n.kind], name: n.name, kind: n.kind, content: () => fillIn(n.content) }));
  return [BUILTIN[0], ...pads, BUILTIN[1]];
}

class Files {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.el = el;
    this.folder = vfs.get(params.id)?.type === 'dir' ? params.id : 'root';
    this.view = params.view || 'icons';
    this.sort = params.sort || 'name';
    this.sel = new Set();
    this.anchor = null;
    this.q = params.q || '';
    this.scope = params.scope || 'folder'; // search 'folder' (and below) or 'all' (everywhere)
    this.cur = [];                          // the items on screen, in order
    // The path and the item count live in the inspector; the window is only the folder.
    this.content = h('div', { class: 'files-content', tabIndex: 0 });
    el.append(this.content);
    this.content.addEventListener('pointerdown', e => this.rubberBand(e));
    this.content.addEventListener('keydown', e => this.onKey(e));
    this.off = bus.on('vfs', () => {
      if (!vfs.get(this.folder)) this.folder = 'root';
      this.render();
      const shown = new Set(this.cur.map(n => n.id));
      [...this.sel].forEach(id => shown.has(id) || this.sel.delete(id)); // moved away or deleted
      this.syncSel(false);
      this.emitSel();
    });
    this.offV = bus.on('vfs:versions', ({ id }) => { if (this.ver?.id === id) { this.ver = null; this.emitSel(); } });
    const pick = vfs.get(params.select);
    this.render();
    if (pick && this.cur.some(n => n.id === pick.id)) { this.sel = new Set([pick.id]); this.anchor = pick.id; this.syncSel(false); }
    this.emitSel();
    if (pick) requestAnimationFrame(() => this.content.querySelector(`.fitem[data-id="${CSS.escape(pick.id)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }
  unmount() { this.off?.(); this.offV?.(); }
  focus() { this.content.focus({ preventScroll: true }); }
  serialize() { return { id: this.folder, view: this.view, sort: this.sort }; }

  get folderNode() { return vfs.get(this.folder); }
  /** Can new things be made / dropped in the current folder? (not in smart folders or read-only mounts) */
  get canCreate() { const f = this.folderNode; return !!f && !f.virtual && !vfs.isSmart(f); }

  // -------------------------------------------------------------------------
  render() {
    const f = this.folderNode;
    this.ctx.setTitle(f.id === 'root' ? 'Home' : f.name);
    const list = this.cur = this.listing();
    this.content.className = 'files-content ' + this.view + (f.virtual ? ' is-mount' : '') + (vfs.isSmart(f) ? ' is-smart' : '');
    const grid = h('div', { class: 'files-grid' });
    this.cols = this.view === 'list' ? columnsFor(list) : null;
    if (this.view === 'list') grid.append(h('div', { class: 'frow fhead' }, h('span', null, 'Name'), ...this.cols.map(([l]) => h('span', null, l))));
    for (const n of list) grid.append(this.item(n));
    if (!list.length) grid.append(this.q
      ? h('div', { class: 'files-empty' }, icon('search', 40, 1.2), `Nothing matches “${this.q}”`, h('small', null, this.scope === 'all' ? 'Searched everywhere: names, contents and properties' : 'Searched names, contents and properties in this folder and below'))
      : vfs.isSmart(f)
        ? h('div', { class: 'files-empty' }, glyph('smart', 40, 1.2), 'Nothing matches this smart folder', h('small', null, f.meta.query))
        : h('div', { class: 'files-empty' }, icon('folder', 40, 1.2), 'This folder is empty', h('small', null, this.canCreate ? 'Drop files here, or use File → New' : '')));
    this.content.replaceChildren(grid);
    this.syncSel(false);
  }

  /** The folder's items, or — while searching — matches in it (and below), or everywhere. */
  listing() {
    const q = this.q.trim();
    if (!q) return vfs.sorted(this.folder, this.sort);
    const root = this.scope === 'all' ? 'root' : this.folder;
    return sortNodes(vfs.query(q, { root, limit: 2000 }), this.sort);
  }
  setQuery(v) { this.q = v; this.render(); this.emitSel(); }
  setScope(v) { this.scope = v; this.render(); this.emitSel(); }

  item(n) {
    const name = h('span', { class: 'fname' }, n.name);
    let el;
    if (this.view === 'list') {
      const p = vfs.props(n);
      el = h('div', { class: 'frow fitem', dataset: { id: n.id } },
        h('span', { class: 'fcell-name' }, h('span', { class: 'fmini' }, miniIcon(n)), name, tagDots(n)),
        ...this.cols.map(([, get]) => { const v = get(p, n); return h('span', { title: v == null ? '' : String(v) }, v == null || v === '' ? '' : String(v)); }));
    } else {
      el = h('div', { class: 'ficon fitem' + (n.virtual ? ' is-virtual' : ''), dataset: { id: n.id } }, h('div', { class: 'fthumb' }, nodeThumb(n)), h('div', { class: 'flabel' }, name, tagDots(n)));
    }
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (!this.sel.has(n.id) && !modDown(e) && !e.shiftKey) { this.sel = new Set([n.id]); this.anchor = n.id; this.syncSel(); }
    });
    el.addEventListener('click', e => {
      if (modDown(e)) { this.sel.has(n.id) ? this.sel.delete(n.id) : this.sel.add(n.id); this.anchor = n.id; }
      else if (e.shiftKey && this.anchor) {
        const ids = this.cur.map(x => x.id);
        const [a, b] = [ids.indexOf(this.anchor), ids.indexOf(n.id)].sort((x, y) => x - y);
        this.sel = new Set(ids.slice(a, b + 1));
      } else { this.sel = new Set([n.id]); this.anchor = n.id; }
      this.syncSel();
    });
    el.addEventListener('dblclick', e => this.openNode(n, e.altKey));
    dnd.draggable(el, () => (this.sel.has(n.id) && this.sel.size > 1 ? nodesToPayload(this.cur.filter(x => this.sel.has(x.id))) : fileToPayload(n)));
    if (n.type === 'dir') {
      const real = !n.virtual && !vfs.isSmart(n);
      dnd.register(el, {
        accepts: p => vfs.accepts(n.id, p) || (real && p.type === 'link'),
        onDrop: p => (p.type === 'link' ? this.saveLink(p, n.id) : this.dropInto(n.id, p)),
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
      const ids = this.cur.map(x => x.id);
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
      this.content.querySelector(`[data-id="${CSS.escape(ids[next])}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }

  // ------------------------------------------------------------------ commands
  async newFolder() {
    if (!this.canCreate) return;
    const name = await this.ctx.prompt({ title: 'New Folder', message: `Create a folder in “${this.folderNode.name}”.`, value: 'untitled folder', ok: 'Create' });
    if (!name) return;
    const n = vfs.mkdir(this.folder, name);
    this.sel = new Set([n.id]); this.syncSel();
  }
  newDoc(tid = 'doc') {
    const t = templates().find(x => x.id === tid) || BUILTIN[0];
    const where = this.canCreate ? this.folder : 'documents';
    const n = vfs.create(vfs.get(where) ? where : 'root', t.name, { kind: t.kind, content: typeof t.content === 'function' ? t.content() : t.content });
    this.q = '';
    if (where === this.folder) { this.sel = new Set([n.id]); this.syncSel(); }
    this.ctx.openNode(n);
  }
  /** Home/Smart Folders, created if someone deleted it. */
  smartHome() {
    return vfs.get(SMART_HOME) || vfs.create('root', 'Smart Folders', { type: 'dir', id: SMART_HOME, meta: { smartHome: true } });
  }
  /** Save the current search (or a new query) as a smart folder in Home/Smart Folders. */
  async saveSmart(query = this.q.trim()) {
    const fresh = !query;
    const q = fresh ? await this.ctx.prompt({ title: 'New Smart Folder', message: 'A smart folder lists everything that matches a search, live. For example: tag:red, kind:image album:Lisbon, is:flagged.', value: 'tag:red', ok: 'Next' }) : query;
    if (!q) return;
    const suggestion = q.replace(/\b(\w+):/g, '').replace(/["|]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^./, c => c.toUpperCase()) || 'Smart Folder';
    const name = await this.ctx.prompt({ title: 'Save as Smart Folder', message: `“${q}” — saved in Home/Smart Folders.`, value: suggestion, ok: 'Save' });
    if (!name) return;
    const scope = !fresh && this.scope === 'folder' && this.folder !== 'root' && !vfs.isSmart(this.folderNode) ? this.folder : null;
    const sf = vfs.createSmartFolder(this.smartHome().id, name, q, { scope });
    this.navigate(sf.id);
    toast(`Saved smart folder “${sf.name}”`, { undo: () => vfs.remove(sf.id) });
  }
  setSmartQuery(id, q) {
    const n = vfs.get(id);
    if (!vfs.isSmart(n) || !q.trim() || q.trim() === n.meta.query) return;
    vfs.update(id, { meta: { ...n.meta, query: q.trim() } });
  }
  /** Rename in place: the name label becomes editable (Enter saves, Esc cancels). */
  rename() {
    const [n] = this.selected();
    if (!n || !vfs.isWritable(n)) return;
    const label = this.content.querySelector(`.fitem[data-id="${CSS.escape(n.id)}"] .fname`);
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
    const list = this.selected().filter(n => vfs.isWritable(n));
    if (!list.length) return;
    const fromSmart = vfs.isSmart(this.folderNode) || this.q;
    const ok = await this.ctx.confirm({
      title: list.length === 1 ? `Delete “${list[0].name}”?` : `Delete ${list.length} items?`,
      message: (fromSmart && list.some(n => !vfs.isSmart(n)) ? 'This deletes the file itself, not just the search result. ' : '') + 'This removes the item from the virtual file system. This can’t be undone.',
      ok: 'Delete', danger: true,
    });
    if (ok) { list.forEach(n => vfs.remove(n.id)); this.sel.clear(); this.emitSel(); }
  }
  /** A copy of the selected file next to it ("Name 2.doc"), selected; Undo removes it. */
  duplicate() {
    const [n] = this.selected();
    if (!n || n.type !== 'file' || n.virtual) return;
    const c = vfs.copy(n.id);
    if (!c) return;
    if (c.parent === this.folder) { this.sel = new Set([c.id]); this.anchor = c.id; this.syncSel(); }
    toast(`Duplicated “${n.name}”`, { undo: () => vfs.remove(c.id) });
  }
  setView(v) { this.view = v; this.render(); this.emitSel(); this.ctx.persist(); }
  setSort(s) { this.sort = s; this.render(); this.emitSel(); this.ctx.persist(); }

  /** Toggle `tag:x` terms of the search (Find by Tag). */
  setTagFilter(tags) {
    let q = this.q.replace(/(^|\s)(OR\s+)?-?tags?:\S+/gi, ' ').replace(/^\s*OR\s+/, '').replace(/\s+/g, ' ').trim();
    if (tags.length) q = (q ? q + ' ' : '') + tags.map(t => `tag:${t}`).join(' OR ');
    this.setQuery(q);
  }
  tagFilter() { return [...this.q.matchAll(/(?:^|\s)tags?:(\S+)/gi)].map(m => m[1].toLowerCase()); }

  async addProperty(n) {
    const keys = vfs.describedProps().filter(d => !['name', 'kind', 'ext', 'size', 'created', 'modified', 'path', 'folder', 'tags', 'type'].includes(d.key));
    const keyIn = h('input', { class: 'field field-full', type: 'text', placeholder: 'Property, e.g. album, rating, people', list: 'f-prop-keys', spellcheck: false, 'aria-label': 'Property' });
    const valIn = h('input', { class: 'field field-full', type: 'text', placeholder: 'Value', spellcheck: false, 'aria-label': 'Value' });
    const content = h('div', { class: 'f-addprop' },
      keyIn, h('datalist', { id: 'f-prop-keys' }, keys.map(d => h('option', { value: d.key }, d.label))), valIn,
      h('p', { class: 'f-addprop-note' }, 'Numbers, yes/no and dates (2026-12-05) are understood; separate list items (people) with commas. An empty value removes the property.'));
    const r = await this.ctx.sheet({ title: 'Add Property', message: `A property of “${n.name}” you can search for, e.g. album:Lisbon.`, content,
      buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: 'Add', primary: true, value: () => ({ key: keyIn.value.trim(), value: valIn.value }) }] });
    if (!r?.key) return;
    const key = r.key.toLowerCase().replace(/\s+/g, '-');
    vfs.setProp(n.id, key, coerce(key, r.value));
  }

  /** Earlier versions of a file (loaded once per selection; the inspector refreshes when they arrive). */
  versionsOf(n) {
    if (this.ver?.id === n.id) return this.ver.list;
    this.ver = { id: n.id, list: null };
    vfs.versions(n.id).then(list => { if (this.ver?.id === n.id) { this.ver.list = list; this.emitSel(); } });
    return null;
  }
  async restore(n, v) {
    const before = n.modified;
    if (!(await vfs.restoreVersion(n.id, v.t))) return;
    toast(`Restored the version from ${formatDate(v.t)}`, { undo: () => vfs.restoreVersion(n.id, before) });
  }

  // ------------------------------------------------------------------ rubber band
  /** Drag on empty space: a selection rectangle (Mod/Shift add to the selection). A click on
   *  empty space without modifiers clears the selection. */
  rubberBand(e) {
    if (e.button !== 0 || e.target.closest('.fitem, .fhead')) return;
    const add = modDown(e) || e.shiftKey;
    const base = add ? new Set(this.sel) : new Set();
    const box = this.content.getBoundingClientRect();
    const ox = e.clientX - box.left + this.content.scrollLeft, oy = e.clientY - box.top + this.content.scrollTop;
    let band = null;
    const items = [...this.content.querySelectorAll('.fitem')];
    const move = ev => {
      const x = ev.clientX - box.left + this.content.scrollLeft, y = ev.clientY - box.top + this.content.scrollTop;
      if (!band) {
        if (Math.hypot(x - ox, y - oy) < 4) return;
        band = h('div', { class: 'f-band' });
        this.content.append(band);
      }
      const l = Math.min(x, ox), t = Math.min(y, oy), w = Math.abs(x - ox), hh = Math.abs(y - oy);
      Object.assign(band.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
      const r = { l: l - this.content.scrollLeft + box.left, t: t - this.content.scrollTop + box.top };
      r.r = r.l + w; r.b = r.t + hh;
      const next = new Set(base);
      for (const it of items) {
        const b = (it.querySelector('.fthumb, .fcell-name') || it).getBoundingClientRect();
        if (b.right > r.l && b.left < r.r && b.bottom > r.t && b.top < r.b) next.add(it.dataset.id);
      }
      this.sel = next;
      this.syncSel(false);
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      if (band) { band.remove(); this.anchor = [...this.sel].pop() || null; }
      else if (!add) this.sel.clear();
      this.syncSel();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    e.preventDefault(); // never start a text selection
    this.content.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ context menus
  /** Apps that can also open a node (besides its default app): "Open With ‹App›". */
  openWithApps(n) {
    if (n.type === 'dir' || n.virtual) return [];
    const OPEN_WITH = { image: ['viewer', 'draw', 'photos'], doc: ['editor'], text: ['editor', 'notes'], pdf: ['viewer', 'reader'],
      contact: ['contacts', 'editor'], event: ['calendar', 'editor'], mail: ['mail', 'editor'], chat: ['messages', 'editor'], link: ['browser', 'editor'] };
    const def = n.kind === 'link' ? 'browser' : appForNode(n);
    return (OPEN_WITH[n.kind] || ['editor']).filter(id => apps[id] && id !== def);
  }
  toggleTag(list, tag) {
    const all = list.every(n => n.tags?.includes(tag));
    list.filter(n => !n.virtual).forEach(n => vfs.update(n.id, { tags: all ? (n.tags || []).filter(t => t !== tag) : [...new Set([...(n.tags || []), tag])] }));
  }
  /** Scroll the inspector to the Properties section and flash it. */
  showProperties() {
    requestAnimationFrame(() => {
      const sec = document.querySelector('#panel .insp-section[data-title="Properties"]');
      if (!sec) return;
      sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
      sec.classList.remove('f-flash'); void sec.offsetWidth; sec.classList.add('f-flash');
    });
  }
  copyLink(n) {
    const link = n.virtual ? vfs.pathOf(n.id) : `vfs:${n.id}`;
    navigator.clipboard?.writeText(link).catch(() => {});
    toast(`Copied link to “${n.name}”`);
  }
  tagItems(list) {
    return [{ header: 'Tags' }, ...TAG_COLORS.map(t => ({ label: t.name, color: t.color, checked: list.every(n => n.tags?.includes(t.id)), action: () => this.toggleTag(list, t.id) }))];
  }

  getContextMenu(e) {
    if (e.target.closest('.fname[contenteditable="plaintext-only"]')) return null; // renaming: the text field's menu
    const itemEl = e.target.closest('.fitem');
    if (itemEl) {
      const id = itemEl.dataset.id;
      if (!this.sel.has(id)) { this.sel = new Set([id]); this.anchor = id; this.syncSel(); }
      const list = this.selected();
      const writable = list.every(n => vfs.isWritable(n));
      const real = list.filter(n => !n.virtual);
      if (list.length > 1) {
        return [
          { header: `${list.length} Items` },
          { label: 'Open All', icon: 'external', action: () => list.forEach(n => this.openNode(n)) },
          real.length ? '-' : null,
          ...(real.length ? this.tagItems(real) : []),
          '-',
          { label: 'Duplicate', icon: 'copy', disabled: !real.some(n => n.type === 'file'), action: () => { const made = real.filter(n => n.type === 'file').map(n => vfs.copy(n.id)).filter(Boolean); toast(`Duplicated ${made.length} items`, { undo: () => made.forEach(c => vfs.remove(c.id)) }); } },
          writable ? '-' : null,
          writable ? { label: 'Delete…', icon: 'trash', danger: true, action: () => this.deleteSel() } : null,
        ].filter(Boolean);
      }
      const n = list[0];
      const others = this.openWithApps(n);
      return [
        { label: 'Open', icon: 'external', action: () => this.openNode(n) },
        { label: 'Open in New Window', icon: 'plus', action: () => this.openNode(n, true) },
        ...(others.length ? [{ header: 'Open With' }, ...others.map(id => ({ label: `Open With ${apps[id].name}`, icon: apps[id].icon && typeof apps[id].icon === 'string' ? apps[id].icon : 'external', action: () => this.ctx.open(id, { id: n.id }) }))] : []),
        '-',
        writable ? { label: 'Rename…', icon: 'pencil', action: () => this.rename() } : null,
        n.type === 'file' && !n.virtual ? { label: 'Duplicate', icon: 'copy', action: () => this.duplicate() } : null,
        { label: 'Show Properties', icon: 'info', action: () => this.showProperties() },
        (this.q || vfs.isSmart(this.folderNode)) ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) } : null,
        ...(n.virtual ? [] : ['-', ...this.tagItems([n])]),
        '-',
        { label: 'Copy Link', icon: 'link', action: () => this.copyLink(n) },
        writable ? '-' : null,
        writable ? { label: 'Delete…', icon: 'trash', danger: true, action: () => this.deleteSel() } : null,
      ].filter(Boolean);
    }
    // empty space: the folder itself
    const f = this.folderNode;
    return [
      this.canCreate ? { label: 'New Folder…', icon: 'folder-plus', action: () => this.newFolder() } : null,
      this.canCreate ? { label: 'New Document', icon: 'file-plus', action: () => this.newDoc() } : null,
      ...(this.canCreate ? [{ header: 'New from Stationery' }, ...templates().slice(1).map(t => ({ label: t.label, icon: t.icon, action: () => this.newDoc(t.id) }))] : []),
      this.q.trim() ? { label: 'Save Search as Smart Folder…', icon: 'search', action: () => this.saveSmart() } : null,
      this.canCreate || this.q.trim() ? '-' : null,
      { label: 'Icons', icon: 'grid', checked: this.view === 'icons', action: () => this.setView('icons') },
      { label: 'List', icon: 'rows', checked: this.view === 'list', action: () => this.setView('list') },
      { header: 'Sort by' },
      ...[['name', 'Name'], ['kind', 'Kind'], ['modified', 'Date Modified'], ['size', 'Size']].map(([k, l]) => ({ label: l, checked: this.sort === k, action: () => this.setSort(k) })),
      f.id !== 'root' ? '-' : null,
      f.id !== 'root' ? { label: 'Show in Enclosing Folder', icon: 'arrow-up', action: () => this.ctx.reveal(f.id) } : null,
    ].filter(Boolean);
  }

  getMenu() {
    const n = this.sel.size;
    const go = id => () => this.navigate(id);
    const sel = this.selected();
    const writable = sel.length > 0 && sel.every(x => vfs.isWritable(x));
    return [
      { title: 'File', items: [
        { label: 'New Document', icon: 'file-plus', shortcut: 'Alt+N', action: () => this.newDoc() },
        { label: 'New Folder…', icon: 'folder-plus', shortcut: 'Alt+Shift+N', disabled: !this.canCreate, action: () => this.newFolder() },
        { label: 'New Smart Folder…', icon: 'search', action: () => this.saveSmart(this.q.trim() || '') },
        { header: 'New from Stationery' },
        ...templates().slice(1).map(t => ({ label: t.label, icon: t.icon, action: () => this.newDoc(t.id) })),
        vfs.get(STATIONERY) ? { label: 'Edit Stationery', icon: 'folder', action: () => this.navigate(STATIONERY) }
          : { label: 'Restore Stationery Folder', icon: 'folder-plus', action: () => vfs.ensureFolder(STATIONERY) },
        '-',
        { label: 'Open', icon: 'external', shortcut: 'Mod+O', disabled: !n, action: () => this.selected().forEach(x => this.openNode(x)) },
        { label: 'Open in New Window', icon: 'plus', disabled: !n, action: () => this.selected().forEach(x => this.openNode(x, true)) },
        '-',
        { label: 'Rename…', icon: 'pencil', shortcut: 'F2', disabled: n !== 1 || !writable, action: () => this.rename() },
        { label: 'Duplicate', icon: 'copy', disabled: n !== 1 || sel[0]?.type !== 'file' || sel[0]?.virtual, action: () => this.duplicate() },
        { label: 'Show in Files', icon: 'folder', disabled: n !== 1 || !this.q && !vfs.isSmart(this.folderNode), action: () => this.ctx.reveal(sel[0].id) },
        '-',
        { label: 'Delete…', icon: 'trash', danger: true, shortcut: 'Mod+Backspace', disabled: !n || !writable, action: () => this.deleteSel() },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', action: () => { this.sel = new Set(this.cur.map(x => x.id)); this.syncSel(); } },
        { label: 'Select None', action: () => { this.sel.clear(); this.syncSel(); } },
        '-',
        { label: 'Add Property…', icon: 'tag', disabled: n !== 1 || !(writable || vfs.mountOf(sel[0])?.setProp), action: () => this.addProperty(sel[0]) },
        { label: 'Save Search as Smart Folder…', icon: 'search', disabled: !this.q.trim(), action: () => this.saveSmart() },
      ] },
      { title: 'View', items: [
        { label: 'Icons', icon: 'grid', checked: this.view === 'icons', shortcut: 'Alt+1', action: () => this.setView('icons') },
        { label: 'List', icon: 'rows', checked: this.view === 'list', shortcut: 'Alt+2', action: () => this.setView('list') },
        '-', { header: 'Sort by' },
        ...[['name', 'Name'], ['kind', 'Kind'], ['modified', 'Date Modified'], ['size', 'Size']].map(([k, l]) => ({ label: l, checked: this.sort === k, action: () => this.setSort(k) })),
      ] },
      { title: 'Go', items: [
        { label: 'Enclosing Folder', icon: 'arrow-up', shortcut: 'Mod+ArrowUp', disabled: this.folder === 'root', action: () => this.navigate(this.folderNode.parent) },
        '-',
        { label: 'Home', icon: 'home', action: go('root') },
        { label: 'Documents', icon: 'folder', action: go('documents') },
        { label: 'Pictures', icon: 'image', action: go('pictures') },
        { label: 'Downloads', icon: 'download', action: go('downloads') },
        { label: 'Smart Folders', icon: 'search', disabled: !vfs.get(SMART_HOME), action: go(SMART_HOME) },
        { label: 'Applications', icon: 'grid', disabled: !vfs.get('mnt:apps'), action: go('mnt:apps') },
        { label: 'Stationery', icon: 'file-plus', disabled: !vfs.get(STATIONERY), action: go(STATIONERY) },
      ] },
    ];
  }

  getInspector() {
    const nodes = this.selected();
    const f = this.folderNode;
    const smart = vfs.isSmart(f);
    const chain = [];
    for (let n = f; n; n = vfs.get(n.parent)) chain.unshift(n);
    const count = this.cur.length;
    const where = f.id === 'root' ? 'Home' : f.name;
    const sections = [
      // 1 · always open: where am I, how do I move, how is it shown, find
      { title: 'Location', action: { icon: 'plus', title: 'New Document (Alt+N)', action: () => this.newDoc() }, fields: [
        { type: 'list', id: 'path-' + chain.length, items: chain.map((n, i) => ({
          id: n.id, label: n.id === 'root' ? 'Home' : n.name, icon: i === 0 ? 'home' : vfs.isSmart(n) ? 'search' : n.virtual ? 'layers' : 'folder', active: n.id === f.id,
          labelStyle: `padding-left:${i * 12}px`, action: () => this.navigate(n.id),
          menu: () => [
            { label: 'Open', icon: 'external', action: () => this.navigate(n.id) },
            { label: 'Open in New Window', icon: 'plus', action: () => this.ctx.open('files', { id: n.id, view: this.view, sort: this.sort }) },
            n.id !== 'root' ? { label: 'Show in Enclosing Folder', icon: 'arrow-up', action: () => this.ctx.reveal(n.id) } : null,
            '-', { label: 'Copy Link', icon: 'link', action: () => this.copyLink(n) },
          ].filter(Boolean),
        })) },
        { type: 'buttons', id: 'locbtns', buttons: [
          { icon: 'arrow-up', title: 'Enclosing folder', disabled: f.id === 'root', action: () => this.navigate(f.parent) },
          { icon: 'grid', title: 'Icons', active: this.view === 'icons', action: () => this.setView('icons') },
          { icon: 'rows', title: 'List', active: this.view === 'list', action: () => this.setView('list') },
        ] },
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: this.scope === 'all' ? 'Search everywhere' : `Search in ${where}`, onInput: v => this.setQuery(v) },
        // while searching: where to search, and keeping the search as a smart folder
        this.q ? { type: 'segmented', id: 'scope', value: this.scope, options: [{ value: 'folder', label: f.id === 'root' ? 'Home and Below' : 'This Folder and Below' }, { value: 'all', label: 'Everywhere' }], onChange: v => this.setScope(v) } : null,
        this.q ? { type: 'buttons', id: 'savesmart', grow: true, buttons: [{ label: 'Save as Smart Folder…', icon: 'search', disabled: !this.q.trim(), title: 'Keep this search as a folder that updates itself', action: () => this.saveSmart() }] } : null,
        { type: 'note', id: 'count', text: (this.q ? `${count} found` : `${countLabel(count)}${f.virtual || smart || !vfs.size(f.id) ? '' : ' · ' + formatBytes(vfs.size(f.id))}`) + (nodes.length ? ` · ${nodes.length} selected` : '') },
        { type: 'note', id: 'hint', text: 'Alt + double-click opens in a new window.' },
      ].filter(Boolean) },
    ];
    // 2 · open: what kind of folder this is, when it is not an ordinary one
    if (smart) {
      sections.push({ title: 'Smart Folder', fields: [
        { type: 'text', id: 'smartq', label: 'Finds', icon: 'search', value: f.meta.query, onChange: v => this.setSmartQuery(f.id, v) },
        { type: 'note', id: 'smartnote', text: (f.meta.scope && vfs.get(f.meta.scope) ? `Searches ${vfs.pathOf(f.meta.scope)}. ` : 'Searches all of Home. ')
          + (this.dropHint(f) || 'Its contents update by themselves.') },
      ] });
    } else if (f.virtual) {
      const m = vfs.mountOf(f);
      sections.push({ title: 'File Drawer', fields: [
        { type: 'note', id: 'mountnote', text: `${m?.description || m?.name || 'Mounted folder'}. ${m?.writable ? 'You can change what is in it.' : 'Read-only: open, drag out or search what is in it.'}` },
      ] });
    }
    // 2 · open: the selection and what you do with it
    if (nodes.length === 1) {
      const n = nodes[0];
      const opener = n.type === 'dir' ? null : openerName(n);
      const isPad = n.parent === STATIONERY && templates().some(t => t.id === n.id);
      const writable = vfs.isWritable(n);
      sections.push({ title: 'Selection', fields: [
        { type: 'preview', id: 'pv', ...previewFor(n) },
        writable ? { type: 'text', id: 'name', label: 'Name', value: n.name, onChange: v => vfs.rename(n.id, v) } : null,
        vfs.isSmart(n) ? { type: 'text', id: 'selq', label: 'Finds', icon: 'search', value: n.meta.query, onChange: v => this.setSmartQuery(n.id, v) } : null,
        { type: 'buttons', id: 'acts', grow: true, className: 'f-files-acts', buttons: [
          isPad ? { label: 'New', icon: 'file-plus', title: 'Make a new document from this stationery', action: () => this.newDoc(n.id) } : null,
          { label: isPad ? 'Edit' : opener ? `Open in ${opener}` : 'Open', icon: isPad ? 'pencil' : 'external', title: isPad ? 'Edit the stationery itself' : null, action: () => this.openNode(n) },
          writable ? { icon: 'trash', title: 'Delete…', danger: true, action: () => this.deleteSel() } : null,
        ].filter(Boolean) },
      ].filter(Boolean) });
      sections.push(this.propertySheet(n));
    } else if (nodes.length > 1) {
      sections.push({ title: `${nodes.length} Selected`, fields: [
        { type: 'buttons', id: 'acts', grow: true, buttons: [
          { label: 'Open All', icon: 'external', action: () => nodes.forEach(n => this.openNode(n)) },
          nodes.every(n => vfs.isWritable(n)) ? { icon: 'trash', title: 'Delete…', danger: true, action: () => this.deleteSel() } : null,
        ].filter(Boolean) },
      ] });
    }
    // 3 · collapsed: details you need now and then
    if (nodes.length === 1 && nodes[0].type === 'file' && !nodes[0].virtual && !nodes[0].blob && typeof nodes[0].content === 'string' && !nodes[0].src) {
      const n = nodes[0];
      const list = this.versionsOf(n);
      sections.push({ title: 'Versions', collapsed: true, fields: [
        { type: 'list', id: 'versions', maxRows: 6, empty: list ? 'No earlier versions yet' : 'Loading…', items: (list || []).map(v => ({
          id: 'v' + v.t, label: formatDate(v.t), sub: formatBytes(v.size), icon: 'history', action: () => this.restore(n, v),
          menu: [{ label: 'Restore This Version', icon: 'history', action: () => this.restore(n, v) }],
        })) },
        { type: 'buttons', id: 'verbtns', grow: true, buttons: [{ label: 'Save Version Now', icon: 'save', action: () => vfs.snapshot(n.id).then(() => toast('Saved a version')) }] },
        { type: 'note', id: 'vernote', text: 'Up to 20 earlier versions are kept, one every couple of minutes while you edit. Click one to restore it; restoring can be undone.' },
      ] });
    }
    if (nodes.length > 1 && nodes.every(n => !n.virtual)) {
      const common = TAG_COLORS.filter(t => nodes.every(n => n.tags?.includes(t.id))).map(t => t.id);
      sections.push({ title: 'Tags', collapsed: true, fields: [{ type: 'tags', id: 'tags', value: common, options: TAG_COLORS, onChange: tags => {
        const added = tags.filter(t => !common.includes(t)), removed = common.filter(t => !tags.includes(t));
        nodes.forEach(n => vfs.update(n.id, { tags: [...new Set([...(n.tags || []).filter(t => !removed.includes(t)), ...added])] }));
      } }] });
    }
    sections.push({ title: 'Find by Tag', collapsed: true, fields: [
      { type: 'tags', id: 'findtags', value: this.tagFilter(), options: TAG_COLORS, onChange: tags => this.setTagFilter(tags) },
      { type: 'note', id: 'findnote', text: 'Pick colours to search for files tagged with any of them.' },
    ] });
    sections.push({ title: 'Search Help', collapsed: true, fields: [
      { type: 'list', id: 'examples', items: EXAMPLES.map(([q, sub]) => ({ id: q, label: q, sub, icon: 'search', action: () => this.setQuery(q) })) },
      { type: 'note', id: 'qnote', text: 'Words search names, text and properties. key:value matches a property (quote values with spaces), key>3 and key<2026-01-01 compare, -key:value excludes, OR joins alternatives. Click an example to try it.' },
    ] });
    const hasPads = !!vfs.get(STATIONERY);
    const pads = templates().filter(t => !BUILTIN.includes(t));
    sections.push({ title: 'Stationery', collapsed: true, fields: [
      pads.length ? { type: 'list', id: 'tpl', items: pads.map(t => ({ id: t.id, label: t.label, icon: t.icon, action: () => this.newDoc(t.id) })) } : null,
      { type: 'buttons', id: 'padfolder', grow: true, buttons: [
        hasPads ? { label: 'Edit Stationery', icon: 'folder', title: 'Templates are documents in Home/Stationery — edit them, or add your own', action: () => this.navigate(STATIONERY) }
          : { label: 'Restore Stationery', icon: 'file-plus', title: 'Recreate Home/Stationery with the sample templates', action: () => vfs.ensureFolder(STATIONERY) },
      ] },
      { type: 'note', id: 'padnote', text: 'Click a template to start a new document from it.' },
    ] });
    sections.push({ title: 'Sort', collapsed: true, fields: [
      { type: 'select', id: 'sort', label: 'Sort by', value: this.sort, options: [{ value: 'name', label: 'Name' }, { value: 'kind', label: 'Kind' }, { value: 'modified', label: 'Date Modified' }, { value: 'size', label: 'Size' }], onChange: v => this.setSort(v) },
      { type: 'note', text: 'F2 renames in place.' },
    ] });
    return { scope: 'files', sections };
  }

  /** "Drop files here to set album: Lisbon." for a smart folder whose query implies properties. */
  dropHint(f) {
    const parsed = vfs.parseQuery(f.meta.query);
    const sample = this.cur[0] || vfs.list(f.id)[0];
    const derived = sample ? vfs.derivedProps(sample) : {}; // read from content: can't be set by a drop
    const terms = parsed.clauses.filter(g => g.length === 1 && !g[0].neg && g[0].key && (g[0].op === ':' || g[0].op === '=') && !['in', 'kind', 'name', 'ext', 'path', 'modified', 'created', 'size', 'type', 'folder', 'has'].includes(g[0].key))
      .filter(g => !(norm(g[0].key === 'is' ? g[0].values[0].replace(/^un/, '') : g[0].key) in derived) && !(g[0].key === 'is' && norm(g[0].values[0]) in derived))
      .map(g => (g[0].key === 'is' ? g[0].values[0] : `${g[0].key}: ${g[0].values[0]}`));
    return terms.length ? `Drop files here to give them ${terms.join(', ')}.` : '';
  }

  /** The Star-like property sheet of one node: what it is (read-only), what you said about it (editable). */
  propertySheet(n) {
    const p = vfs.props(n);
    const writable = vfs.isWritable(n) || !!vfs.mountOf(n)?.setProp;
    const derived = n.virtual ? {} : vfs.derivedProps(n);
    const stored = vfs.storedProps(n);
    const rows = [['Kind', p.kindLabel]];
    if (n.type === 'dir') rows.push(['Items', String(vfs.list(n.id).length)]);
    else rows.push(['Size', sizeLabel(n)]);
    if (!n.virtual) rows.push(['Created', formatDate(n.created)], ['Modified', formatDate(n.modified)]);
    rows.push(['Where', vfs.pathOf(n.parent) || '/']);
    for (const [k, v] of Object.entries(derived)) {
      if (v == null || v === '' || (Array.isArray(v) && !v.length) || k === 'note') continue;
      rows.push([vfs.propInfo(k, v).label, formatProp(k, v)]);
    }
    const fields = [{ type: 'info', id: 'props-ro', rows }];
    if (n.kind === 'link' && !n.virtual) fields.push({ type: 'text', id: 'url', label: 'Address', value: n.url, onChange: v => vfs.update(n.id, { url: v.trim() }) });
    const keys = Object.keys(stored).sort();
    if (keys.length && !writable) fields.push({ type: 'info', id: 'props-st', rows: keys.map(k => [vfs.propInfo(k, stored[k]).label, formatProp(k, stored[k])]) });
    if (writable) for (const k of keys) fields.push(this.propField(n, k, stored[k]));
    if (!n.virtual) fields.push({ type: 'tags', id: 'tags', label: 'Tags', value: n.tags || [], options: TAG_COLORS, onChange: tags => vfs.update(n.id, { tags }) });
    if (writable) {
      fields.push({ type: 'buttons', id: 'addprop', grow: true, buttons: [{ label: 'Add Property…', icon: 'plus', title: 'Album, place, people, rating, status… anything you want to find it by', action: () => this.addProperty(n) }] });
      fields.push({ type: 'note', id: 'propnote', text: keys.length ? 'Find files by their properties: album:Lisbon, rating>3. Clear a value to remove it.' : 'Give it properties (album, people, rating…) to find it by them: album:Lisbon, rating>3.' });
    }
    return { title: 'Properties', fields };
  }

  /** An editable inspector field for one stored property, by its type. */
  propField(n, key, value) {
    const info = vfs.propInfo(key, value);
    const id = 'prop-' + key;
    const set = v => vfs.setProp(n.id, key, v);
    switch (info.type) {
      case 'rating': {
        const r = Math.round(+value || 0);
        return { type: 'buttons', id, label: info.label, className: 'f-rating', buttons: [1, 2, 3, 4, 5].map(i => ({ icon: 'star', title: `${i} star${i > 1 ? 's' : ''}`, active: i <= r, action: () => set(i === r ? null : i) })) };
      }
      case 'bool': return { type: 'toggle', id, label: info.label, value: !!value, onChange: v => set(v) };
      case 'number': return { type: 'number', id, label: info.label, value: +value || 0, onChange: v => set(v) };
      case 'date': return { type: 'date', id, label: info.label, inline: true, value: typeof value === 'string' ? value.slice(0, 10) : new Date(toMs(value)).toISOString().slice(0, 10), onChange: v => set(v || null) };
      case 'list': return { type: 'text', id, label: info.label, inline: true, value: (Array.isArray(value) ? value : [value]).join(', '), onChange: v => set(coerce(key, v)) };
      default: return { type: 'text', id, label: info.label, inline: true, value: String(value), onChange: v => set(v.trim() || null) };
    }
  }

  // ------------------------------------------------------------------ drops
  /** A file dropped on a folder: moved; on a smart folder: given its properties; on a drawer: handed over. */
  dropInto(destId, p) {
    const dest = vfs.get(destId);
    if (p.ids?.length > 1 && vfs.isSmart(dest)) {
      const ids = p.ids.filter(id => vfs.accepts(destId, { type: 'file', id }));
      const before = ids.map(id => ({ id, props: vfs.storedProps(id), tags: [...(vfs.get(id).tags || [])] }));
      ids.forEach(id => vfs.applyQueryProps(id, dest.meta.query));
      toast(`${ids.length} items now match “${dest.name}”`, { undo: () => before.forEach(b => {
        const now = vfs.storedProps(b.id), undo = { tags: b.tags };
        for (const k of Object.keys(now)) if (!(k in b.props)) undo[k] = null;
        vfs.setProps(b.id, { ...undo, ...b.props });
      }) });
      return;
    }
    if (vfs.isSmart(dest)) {
      const patch = vfs.applyQueryProps(p.id, dest.meta.query);
      const n = vfs.get(p.id);
      if (patch && Object.keys(patch).length) {
        const before = vfs.storedProps(n), tagsBefore = [...(n.tags || [])];
        const what = Object.entries(patch).map(([k, v]) => (k === 'tags' ? `tag ${v.filter(t => !tagsBefore.includes(t)).join(', ')}` : `${vfs.propInfo(k).label.toLowerCase()} ${formatProp(k, v)}`)).join(', ');
        toast(`“${n.name}” now has ${what}`, { undo: () => {
          const undo = {};
          for (const k of Object.keys(patch)) if (k !== 'tags') undo[k] = before[k] ?? null;
          if ('tags' in patch) undo.tags = tagsBefore;
          vfs.setProps(n.id, undo);
        } });
      } else toast(`“${n?.name}” already matches`);
      return;
    }
    vfs.drop(destId, p);
  }
  /** A dragged link becomes a .url file (in Home/Bookmarks: a bookmark). */
  saveLink(p, folderId) {
    let host = p.url;
    try { host = new URL(p.url).hostname; } catch { /* keep the raw text */ }
    if (vfs.children(folderId).some(c => c.kind === 'link' && c.url === p.url)) return;
    vfs.create(folderId, (p.title || host).replace(/[/\\:]/g, '-').slice(0, 60) + '.url', { url: p.url });
  }
  acceptsDrop(p) {
    if (p.type === 'file') return vfs.accepts(this.folder, p);
    return this.canCreate && (p.type === 'link' || p.type === 'text');
  }
  onDrop(p) {
    if (p.type === 'file') this.dropInto(this.folder, p);
    else if (p.type === 'link') this.saveLink(p, this.folder);
    else if (p.type === 'text') vfs.create(this.folder, 'Clipping.txt', { content: p.text });
  }
}

export default {
  id: 'files', name: 'Files', icon: 'folder', description: 'Browse documents, pictures and downloads', keywords: 'finder explorer folder',
  create: () => new Files(),
};
