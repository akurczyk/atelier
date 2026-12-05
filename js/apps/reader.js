// Reader: a reading list of ordinary files — links, documents, texts and PDFs carrying the stored
// property `toread: yes` (js/apps/lib/reader-store.js; the list is the smart folder
// Home/Smart Folders/Reading List). The window shows one article in a calm reading layout;
// documents and texts are rendered as text, PDFs in the page, web links as a readable summary
// card (sites often refuse frames). Selected text can become a highlight (the `highlights`
// property) or a note in Home/Notes that links back to the article.
import { h, toast, formatDate } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { icon } from '../core/icons.js';
import { load, save } from '../core/storage.js';
import { articleFor } from './lib/reader-articles.js';
import { ensureReader, readingList, onList, isReadable, addToList, removeFromList, saveLink, LIST } from './lib/reader-store.js';

const prefs = Object.assign({ font: 'serif', size: 18, width: 'medium', theme: 'auto', filter: 'unread' }, load('reader-prefs', {}));
const savePrefs = () => { save('reader-prefs', prefs); bus.emit('reader-prefs'); };
const FONTS = { serif: 'var(--font-serif)', sans: 'var(--font)', mono: 'var(--font-mono)' };
const WIDTHS = { narrow: '34em', medium: '40em', wide: '50em' };
const KIND_ICON = { link: 'globe', doc: 'file-text', text: 'note', pdf: 'file-text' };
const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trim() + '…' : s);

/** The article title of a file. */
export function titleOf(n) {
  if (!n) return 'Reader';
  if (n.kind === 'link') return articleFor(n.url, n.name.replace(/\.(url|webloc)$/i, '')).title;
  return vfs.props(n).title || n.name.replace(/\.\w+$/, '');
}
const subOf = n => {
  const p = vfs.props(n);
  const where = n.kind === 'link' ? hostOf(n.url) : n.kind === 'pdf' ? 'PDF' : p.words ? `${Math.max(1, Math.round(p.words / 220))} min read` : p.kindLabel;
  const prog = p.read ? 'Read' : p.progress ? Math.round(p.progress * 100) + '%' : 'New';
  return `${where} · ${prog}${p.highlights?.length ? ` · ${p.highlights.length} highlight${p.highlights.length > 1 ? 's' : ''}` : ''}`;
};

/** Sanitise a document's HTML for reading (no scripts, no handlers). */
function cleanHTML(html) {
  const t = document.createElement('template');
  t.innerHTML = String(html || '');
  t.content.querySelectorAll('script, style, iframe, object, embed, link, meta').forEach(x => x.remove());
  t.content.querySelectorAll('*').forEach(el => [...el.attributes].forEach(a => {
    if (/^on/i.test(a.name) || (a.name === 'href' && /^javascript:/i.test(a.value))) el.removeAttribute(a.name);
    if (a.name === 'style' && el.tagName !== 'P') el.removeAttribute('style');
  }));
  return t.content;
}

/** Wrap every occurrence of each highlight (it may cross element boundaries) in <mark>. */
function markHighlights(root, list) {
  if (!list?.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let text = '';
  for (let t = walker.nextNode(); t; t = walker.nextNode()) { nodes.push({ t, start: text.length }); text += t.data; }
  const norm = s => s.replace(/\s+/g, ' ');
  const flat = norm(text);
  // map flat (whitespace-collapsed) offsets back to raw offsets
  const map = []; let prevSpace = false;
  for (let i = 0; i < text.length; i++) { const sp = /\s/.test(text[i]); if (sp && prevSpace) continue; map.push(i); prevSpace = sp; }
  const ranges = [];
  list.forEach((hl, k) => {
    const q = norm(hl).trim();
    if (!q) return;
    const at = flat.indexOf(q);
    if (at < 0) return;
    ranges.push({ s: map[at], e: map[at + q.length - 1] + 1, k });
  });
  ranges.sort((a, b) => b.s - a.s);
  for (const r of ranges) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const { t, start } = nodes[i];
      const end = start + t.data.length;
      if (end <= r.s || start >= r.e) continue;
      const a = Math.max(r.s, start) - start, b = Math.min(r.e, end) - start;
      const range = document.createRange();
      range.setStart(t, a); range.setEnd(t, b);
      const m = h('mark', { class: 'rd-hl', dataset: { k: String(r.k) } });
      try { range.surroundContents(m); } catch { /* skip odd boundaries */ }
    }
  }
}

class Reader {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ensureReader();
    this.multi = new Set();
    this.selText = '';
    this.page = h('article', { class: 'rd-page' });
    this.scroller = h('div', { class: 'rd', tabIndex: 0 }, this.page);
    el.append(this.scroller);
    this.scroller.addEventListener('scroll', () => this.onScroll(), { passive: true });
    this.scroller.addEventListener('click', e => this.onClick(e));
    this.onSel = () => {
      const s = window.getSelection();
      const t = s && !s.isCollapsed && this.page.contains(s.anchorNode) && this.page.contains(s.focusNode) ? s.toString().replace(/\s+/g, ' ').trim() : '';
      if (t === this.selText) return;
      const had = !!this.selText;
      this.selText = t;
      if (had !== !!t) this.emit();
    };
    document.addEventListener('selectionchange', this.onSel);
    this.off = [
      bus.on('vfs', ev => this.onVfs(ev)),
      bus.on('reader-prefs', () => { this.applyLook(); this.emit(); }),
    ];
    this.applyLook();
    const n = vfs.get(params.id);
    this.show(isReadable(n) ? n.id : this.list()[0]?.id || null);
  }
  unmount() { this.off.forEach(f => f()); document.removeEventListener('selectionchange', this.onSel); this.saveProgress(); }
  focus() { this.scroller.focus({ preventScroll: true }); }
  serialize() { return { id: this.id }; }
  document() { return this.node ? this.id : null; }
  selectedNodes() { return this.multi.size ? [...this.multi].filter(id => vfs.get(id)) : this.node ? [this.id] : []; }
  get node() { return vfs.get(this.id); }
  emit() { this.ctx.emit('selectionchange', { id: this.id, multi: [...this.multi], sel: !!this.selText, f: prefs.filter }); }

  list(filter = prefs.filter) {
    const all = readingList();
    if (filter === 'archived') return all.filter(n => vfs.props(n).archived);
    if (filter === 'unread') return all.filter(n => !vfs.props(n).archived && (!vfs.props(n).read || n.id === this.id));
    return all.filter(n => !vfs.props(n).archived);
  }

  onVfs() {
    if (this.id && !this.node) { this.id = null; this.show(this.list()[0]?.id || null); return; }
    [...this.multi].forEach(id => vfs.get(id) || this.multi.delete(id));
    const n = this.node;
    if (n && this.renderKey() !== this.shownKey) { const top = this.scroller.scrollTop; this.renderArticle(); this.scroller.scrollTop = top; }
    if (n) this.ctx.setTitle(titleOf(n));
    this.emit();
  }
  renderKey() { const n = this.node; return n ? [n.id, n.modified, n.url, (vfs.props(n).highlights || []).join('\u0001')].join('|') : ''; }

  show(id, newWindow = false) {
    if (newWindow) { this.ctx.open('reader', { id }); return; }
    if (this.id && this.id !== id) this.saveProgress();
    this.id = id;
    this.multi.clear();
    this.renderArticle();
    const p = this.node ? vfs.props(this.node) : {};
    requestAnimationFrame(() => {
      const max = this.scroller.scrollHeight - this.scroller.clientHeight;
      this.scroller.scrollTop = p.progress && !p.read ? p.progress * max : 0;
    });
    this.ctx.setTitle(titleOf(this.node));
    this.emit();
  }

  renderArticle() {
    const n = this.node;
    this.shownKey = this.renderKey();
    this.selText = '';
    if (!n) {
      this.page.className = 'rd-page rd-none';
      this.page.replaceChildren(icon('bookmark', 34, 1.4), h('h2', null, 'Nothing to read'),
        h('p', null, 'Drop a link, a document or a PDF on this window, or choose “Add to Reading List” in Files.'));
      return;
    }
    this.page.className = 'rd-page rd-' + n.kind;
    const p = vfs.props(n);
    const meta = [];
    let body;
    if (n.kind === 'link') {
      const a = articleFor(n.url, n.name.replace(/\.(url|webloc)$/i, ''));
      meta.push(a.site, `${a.minutes} min read`);
      body = h('div', { class: 'rd-body' },
        h('div', { class: 'rd-card' }, h('span', { class: 'rd-fav' }, icon('globe', 16)), h('span', { class: 'rd-host' }, hostOf(n.url)), h('span', { class: 'rd-url' }, n.url)),
        a.paras.map(t => h('p', null, t)),
        h('p', { class: 'rd-orig' }, h('a', { href: n.url, dataset: { browser: '1' } }, 'Open in Browser Tab', icon('external', 13))));
      this.page.replaceChildren(h('header', { class: 'rd-head' }, h('div', { class: 'rd-kicker' }, meta.join(' · ')), h('h1', null, a.title)), body);
    } else if (n.kind === 'pdf') {
      const src = vfs.fileURL(n);
      if (!src) vfs.blobURL?.(n.id)?.then(() => { if (this.id === n.id) this.renderArticle(); });
      this.page.replaceChildren(h('header', { class: 'rd-head' }, h('div', { class: 'rd-kicker' }, ['PDF', p.pages ? `${p.pages} pages` : null].filter(Boolean).join(' · ')), h('h1', null, titleOf(n))),
        src ? h('iframe', { class: 'rd-pdf', src: src + '#toolbar=0&navpanes=0&view=FitH', title: n.name }) : h('p', { class: 'rd-note' }, 'Loading…'),
        h('p', { class: 'rd-note' }, 'Highlights work in documents, texts and web summaries; PDFs are shown as they are.'));
    } else {
      let frag;
      if (n.kind === 'doc') frag = cleanHTML(n.content);
      else {
        const lines = String(n.content || '').split(/\n\s*\n/);
        frag = document.createDocumentFragment();
        lines.forEach((para, i) => frag.append(i === 0 && para.length < 90 && !para.includes('\n') ? h('h1', null, para) : h('p', null, para)));
      }
      if (p.words) meta.push(`${Math.max(1, Math.round(p.words / 220))} min read`);
      meta.push(vfs.pathOf(n.parent).replace(/^\//, 'Home/'));
      body = h('div', { class: 'rd-body' }, frag);
      this.page.replaceChildren(h('header', { class: 'rd-head' }, h('div', { class: 'rd-kicker' }, meta.join(' · '))), body);
      if (!body.querySelector('h1')) body.prepend(h('h1', null, titleOf(n)));
    }
    if (body) markHighlights(body, p.highlights);
  }
  applyLook() {
    const s = this.scroller.style;
    s.setProperty('--rd-font', FONTS[prefs.font] || FONTS.serif);
    s.setProperty('--rd-size', prefs.size + 'px');
    s.setProperty('--rd-width', WIDTHS[prefs.width] || WIDTHS.medium);
    this.scroller.dataset.theme = prefs.theme;
  }

  // ---- reading progress
  onScroll() {
    clearTimeout(this.scrollT);
    this.scrollT = setTimeout(() => this.saveProgress(), 600);
  }
  saveProgress() {
    clearTimeout(this.scrollT);
    const n = this.node;
    if (!n || !onList(n) || n.kind === 'pdf') return;
    const max = this.scroller.scrollHeight - this.scroller.clientHeight;
    if (max <= 4) return;
    const v = Math.round(Math.min(1, this.scroller.scrollTop / max) * 100) / 100;
    const p = vfs.props(n);
    if (Math.abs((p.progress || 0) - v) < 0.03 && !(v >= 0.98 && !p.read)) return;
    const patch = { progress: v || null };
    if (v >= 0.98 && !p.read) { patch.read = true; toast(`Finished “${clip(titleOf(n), 40)}”`, { undo: () => vfs.setProps(n.id, { read: false }) }); }
    vfs.setProps(n.id, patch);
  }

  onClick(e) {
    const a = e.target.closest('a[href]');
    if (a) {
      e.preventDefault();
      const href = a.getAttribute('href');
      if (href.startsWith('vfs:')) {
        const t = vfs.get(href.slice(4));
        if (!t) return toast('That file no longer exists');
        if (isReadable(t) && t.kind !== 'link' && !e.altKey) this.show(t.id); else this.ctx.openNode(t, { newWindow: e.altKey });
      } else this.ctx.openURL(href);
      return;
    }
    const m = e.target.closest('mark.rd-hl');
    if (m && !window.getSelection()?.toString()) toast('Highlight — right-click to remove it or make a note');
  }

  // ---- actions
  setP(ids, patch) { ids.forEach(id => vfs.setProps(id, patch)); }
  markRead(ids, v) { this.setP(ids, { read: v, ...(v ? {} : { progress: null }) }); }
  archive(ids, v = true) {
    this.setP(ids, { archived: v || null, ...(v ? { read: true } : {}) });
    if (v) toast(ids.length > 1 ? `Archived ${ids.length} articles` : 'Archived', { undo: () => this.setP(ids, { archived: null }) });
  }
  removeFromList(ids) {
    const before = ids.map(id => ({ id, p: { ...vfs.storedProps(id) } }));
    ids.forEach(removeFromList);
    toast(ids.length > 1 ? `Removed ${ids.length} items from the reading list` : 'Removed from the reading list', { undo: () => before.forEach(b => vfs.setProps(b.id, { toread: b.p.toread, read: b.p.read, archived: b.p.archived, progress: b.p.progress, added: b.p.added })) });
  }
  add(id) { if (addToList(id)) { toast('Added to the reading list'); this.emit(); } }
  highlight(text = this.selText) {
    const n = this.node;
    if (!n || !text || n.kind === 'pdf') return;
    const list = [...(vfs.props(n).highlights || [])];
    if (list.includes(text)) return;
    if (!onList(n)) addToList(n.id);
    vfs.setProps(n.id, { highlights: [...list, text] });
    window.getSelection()?.removeAllRanges();
    this.selText = '';
  }
  removeHighlight(i) {
    const n = this.node;
    const list = [...(vfs.props(n).highlights || [])];
    const [gone] = list.splice(i, 1);
    vfs.setProps(n.id, { highlights: list.length ? list : null });
    toast('Highlight removed', { undo: () => vfs.setProps(n.id, { highlights: [...(vfs.props(n).highlights || []).slice(0, i), gone, ...(vfs.props(n).highlights || []).slice(i)] }) });
  }
  jumpTo(i) {
    const m = this.page.querySelector(`mark.rd-hl[data-k="${i}"]`);
    if (!m) return;
    m.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    this.page.querySelectorAll(`mark.rd-hl[data-k="${i}"]`).forEach(x => { x.classList.remove('flash'); void x.offsetWidth; x.classList.add('flash'); });
  }
  /** A note in Home/Notes quoting the passages, with a link back to the article. */
  makeNote(quotes) {
    const n = this.node;
    if (!n || !quotes?.length) return;
    const notes = vfs.ensureNotes();
    const title = `Notes on ${titleOf(n)}`;
    const body = `${title}\n\n${quotes.map(q => `“${q}”`).join('\n\n')}\n\nSource: ${n.kind === 'link' ? n.url + ' · ' : ''}vfs:${n.id}\n`;
    const note = vfs.create(notes.id, title.replace(/[/\\:]/g, '-').slice(0, 40).trim() + '.txt', { kind: 'text', content: body, meta: { note: true, source: n.id } });
    window.getSelection()?.removeAllRanges();
    this.ctx.open('notes', { id: note.id });
    toast('Note saved in Home/Notes');
  }
  async addLink() {
    const url = await this.ctx.prompt({ title: 'Add to Reading List', message: 'The address of a page to read later.', placeholder: 'https://…', ok: 'Add' });
    if (!url) return;
    const u = /^[a-z]+:\/\//i.test(url) ? url : 'https://' + url;
    const n = saveLink(u, '');
    this.show(n.id);
  }

  acceptsDrop(p) { return p.type === 'link' || (p.type === 'file' && (p.ids || [p.id]).some(id => isReadable(vfs.get(id)))); }
  onDrop(p) {
    if (p.type === 'link') { const n = saveLink(p.url, p.title); toast('Added to the reading list'); this.show(n.id); return; }
    const ids = (p.ids || [p.id]).filter(id => isReadable(vfs.get(id)));
    ids.forEach(addToList);
    if (prefs.filter === 'archived') { prefs.filter = 'unread'; savePrefs(); }
    toast(ids.length > 1 ? `Added ${ids.length} items to the reading list` : 'Added to the reading list');
    this.show(ids[0]);
  }

  // ---- menus
  itemMenu(x) {
    const p = vfs.props(x);
    const ids = this.multi.has(x.id) && this.multi.size > 1 ? [...this.multi] : [x.id];
    if (ids.length > 1) return [
      { header: `${ids.length} Items` },
      { label: 'Mark as Read', icon: 'check', action: () => this.markRead(ids, true) },
      { label: 'Mark as Unread', icon: 'eye', action: () => this.markRead(ids, false) },
      { label: 'Archive', icon: 'archive', action: () => this.archive(ids) },
      '-',
      { label: 'Remove from Reading List', icon: 'x', action: () => this.removeFromList(ids) },
    ];
    return [
      { label: 'Open', icon: 'bookmark', action: () => this.show(x.id) },
      { label: 'Open in New Window', icon: 'plus', action: () => this.show(x.id, true) },
      x.kind === 'link' ? { label: 'Open in Browser Tab', icon: 'globe', action: () => this.ctx.openURL(x.url) } : null,
      '-',
      { label: p.read ? 'Mark as Unread' : 'Mark as Read', icon: p.read ? 'eye' : 'check', action: () => this.markRead([x.id], !p.read) },
      { label: p.archived ? 'Move Back to the List' : 'Archive', icon: 'archive', action: () => this.archive([x.id], !p.archived) },
      { label: 'Remove from Reading List', icon: 'x', action: () => this.removeFromList([x.id]) },
      '-',
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(x.id) },
    ].filter(Boolean);
  }
  getContextMenu(e) {
    const n = this.node;
    if (!n) return [{ label: 'Add to Reading List…', icon: 'plus', action: () => this.addLink() }];
    const sel = this.selText;
    const m = e.target.closest('mark.rd-hl');
    return [
      sel ? { label: 'Highlight', icon: 'pen-tool', shortcut: 'Alt+H', action: () => this.highlight(sel) } : null,
      sel ? { label: 'Make Note', icon: 'sticky-note', action: () => this.makeNote([sel]) } : null,
      sel ? { label: 'Copy', icon: 'copy', action: () => navigator.clipboard?.writeText(sel).catch(() => {}) } : null,
      m ? { label: 'Remove Highlight', icon: 'x', action: () => this.removeHighlight(+m.dataset.k) } : null,
      m ? { label: 'Make Note from Highlight', icon: 'sticky-note', action: () => this.makeNote([(vfs.props(n).highlights || [])[+m.dataset.k]].filter(Boolean)) } : null,
      sel || m ? '-' : null,
      ...(onList(n) ? this.itemMenu(n).filter(x => x?.label !== 'Open' && x?.label !== 'Open in New Window') : [{ label: 'Add to Reading List', icon: 'plus', action: () => this.add(n.id) }, '-', { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) }]),
    ].filter(Boolean).filter((x, i, a) => !(x === '-' && (i === 0 || a[i - 1] === '-')));
  }
  getMenu() {
    const n = this.node, p = n ? vfs.props(n) : {};
    return [
      { title: 'File', items: [
        { label: 'Add to Reading List…', icon: 'plus', shortcut: 'Alt+N', action: () => this.addLink() },
        { label: 'Open in New Window', icon: 'external', disabled: !n, action: () => this.show(n.id, true) },
        { label: 'Open in Browser Tab', icon: 'globe', disabled: n?.kind !== 'link', action: () => this.ctx.openURL(n.url) },
        '-',
        { label: 'Show in Files', icon: 'folder', disabled: !n, action: () => this.ctx.reveal(n.id) },
        { label: 'Show Reading List in Files', icon: 'search', action: () => this.ctx.open('files', { id: LIST }) },
        '-',
        { label: 'Remove from Reading List', icon: 'x', disabled: !n || !onList(n), action: () => this.removeFromList([n.id]) },
      ] },
      { title: 'Edit', items: [
        { label: 'Highlight', icon: 'pen-tool', shortcut: 'Alt+H', disabled: !this.selText || n?.kind === 'pdf', action: () => this.highlight() },
        { label: 'Make Note', icon: 'sticky-note', disabled: !this.selText, action: () => this.makeNote([this.selText]) },
        { label: 'Make Note from Highlights', icon: 'sticky-note', disabled: !p.highlights?.length, action: () => this.makeNote(p.highlights) },
      ] },
      { title: 'View', items: [
        ...[['serif', 'Serif'], ['sans', 'Sans Serif'], ['mono', 'Monospace']].map(([v, l]) => ({ label: l, checked: prefs.font === v, action: () => { prefs.font = v; savePrefs(); } })),
        '-',
        { label: 'Bigger Text', icon: 'zoom-in', shortcut: 'Mod+=', action: () => { prefs.size = Math.min(28, prefs.size + 1); savePrefs(); } },
        { label: 'Smaller Text', icon: 'zoom-out', shortcut: 'Mod+-', action: () => { prefs.size = Math.max(13, prefs.size - 1); savePrefs(); } },
        '-',
        ...[['auto', 'Match System'], ['light', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark']].map(([v, l]) => ({ label: l, checked: prefs.theme === v, action: () => { prefs.theme = v; savePrefs(); } })),
      ] },
      { title: 'Article', items: [
        { label: p.read ? 'Mark as Unread' : 'Mark as Read', icon: 'check', disabled: !n || !onList(n), action: () => this.markRead([n.id], !p.read) },
        { label: p.archived ? 'Move Back to the List' : 'Archive', icon: 'archive', disabled: !n || !onList(n), action: () => this.archive([n.id], !p.archived) },
        '-',
        { label: 'Next Article', icon: 'arrow-down', shortcut: 'Alt+ArrowDown', action: () => this.step(1) },
        { label: 'Previous Article', icon: 'arrow-up', shortcut: 'Alt+ArrowUp', action: () => this.step(-1) },
      ] },
    ];
  }
  step(d) {
    const l = this.list(), i = l.findIndex(x => x.id === this.id);
    const nx = l[i + d] || (i < 0 ? l[0] : null);
    if (nx) this.show(nx.id);
  }

  // ---- inspector
  getInspector() {
    const n = this.node, list = this.list();
    const sections = [
      { title: 'Reading List', action: { icon: 'plus', title: 'Add to Reading List (Alt+N)', action: () => this.addLink() }, fields: [
        { type: 'segmented', id: 'filter', value: prefs.filter, options: [{ value: 'unread', label: 'Unread' }, { value: 'all', label: 'All' }, { value: 'archived', label: 'Archived' }], onChange: v => { prefs.filter = v; this.multi.clear(); savePrefs(); } },
        { type: 'list', id: 'items', maxRows: 8, multi: true, empty: prefs.filter === 'archived' ? 'Nothing archived.' : prefs.filter === 'unread' ? 'All read. Drop links or files here to add more.' : 'The reading list is empty.',
          items: list.map(x => ({ id: x.id, label: titleOf(x), sub: subOf(x), icon: KIND_ICON[x.kind] || 'file', strong: !vfs.props(x).read,
            active: this.multi.size ? this.multi.has(x.id) : x.id === this.id,
            action: e => { this.multi.clear(); this.show(x.id, e?.altKey); }, menu: () => this.itemMenu(x) })),
          onSelectMany: ids => { this.multi = new Set(ids); this.emit(); } },
        { type: 'note', id: 'althint', text: 'Alt-click opens in a new window. Mod-click selects several.' },
      ] },
    ];
    if (this.multi.size > 1) {
      const ids = [...this.multi];
      sections.push({ title: `${ids.length} Selected`, fields: [
        { type: 'buttons', id: 'macts', grow: true, buttons: [
          { label: 'Read', icon: 'check', action: () => { this.markRead(ids, true); } },
          { label: 'Archive', icon: 'archive', action: () => { this.archive(ids); this.multi.clear(); this.emit(); } },
          { icon: 'x', title: 'Remove from Reading List', action: () => { this.removeFromList(ids); this.multi.clear(); this.emit(); } },
        ] },
      ] });
    }
    if (n && this.selText && n.kind !== 'pdf') sections.push({ title: 'Selection', fields: [
      { type: 'note', id: 'selq', text: '“' + clip(this.selText, 120) + '”' },
      { type: 'buttons', id: 'selacts', grow: true, buttons: [
        { label: 'Highlight', icon: 'pen-tool', primary: true, action: () => this.highlight() },
        { label: 'Make Note', icon: 'sticky-note', action: () => this.makeNote([this.selText]) },
      ] },
    ] });
    if (n) {
      const p = vfs.props(n), hl = p.highlights || [];
      const fields = onList(n) ? [
        { type: 'toggle', id: 'read', label: 'Read', value: !!p.read, onChange: v => this.markRead([n.id], v) },
        { type: 'toggle', id: 'arch', label: 'Archived', value: !!p.archived, onChange: v => this.archive([n.id], v) },
        n.kind !== 'pdf' ? { type: 'progress', id: 'prog', label: 'Progress', value: p.read ? 1 : p.progress || 0 } : null,
      ] : [
        { type: 'note', id: 'notonlist', text: 'This isn’t on your reading list.' },
        { type: 'buttons', id: 'addit', grow: true, buttons: [{ label: 'Add to Reading List', icon: 'plus', primary: true, action: () => this.add(n.id) }] },
      ];
      fields.push(
        { type: 'list', id: 'hls', label: hl.length ? `Highlights (${hl.length})` : 'Highlights', empty: n.kind === 'pdf' ? 'PDFs can’t be highlighted here.' : 'Select text, then Highlight.',
          items: hl.map((q, i) => ({ id: 'h' + i + q.slice(0, 12), label: clip(q, 70), icon: 'pen-tool', action: () => this.jumpTo(i),
            menu: [{ label: 'Go to Highlight', icon: 'arrow-right', action: () => this.jumpTo(i) }, { label: 'Make Note', icon: 'sticky-note', action: () => this.makeNote([q]) }, '-', { label: 'Remove Highlight', icon: 'x', danger: true, action: () => this.removeHighlight(i) }] })) },
        { type: 'buttons', id: 'artacts', grow: true, buttons: [
          { label: 'Make Note', icon: 'sticky-note', title: 'Make a note from all highlights', disabled: !hl.length, action: () => this.makeNote(hl) },
          n.kind === 'link' ? { label: 'Browser Tab', icon: 'globe', title: 'Open in Browser Tab', action: () => this.ctx.openURL(n.url) } : null,
        ].filter(Boolean) });
      sections.push({ title: 'Article', fields: fields.filter(Boolean) });
    }
    sections.push({ title: 'Appearance', collapsed: true, fields: [
      { type: 'segmented', id: 'font', label: 'Font', value: prefs.font, options: [{ value: 'serif', label: 'Serif' }, { value: 'sans', label: 'Sans' }, { value: 'mono', label: 'Mono' }], onChange: v => { prefs.font = v; savePrefs(); } },
      { type: 'slider', id: 'size', label: 'Text size', min: 13, max: 28, value: prefs.size, default: 18, unit: ' px', onInput: v => this.scroller.style.setProperty('--rd-size', v + 'px'), onChange: v => { prefs.size = v; savePrefs(); } },
      { type: 'segmented', id: 'width', label: 'Line width', value: prefs.width, options: [{ value: 'narrow', label: 'Narrow' }, { value: 'medium', label: 'Medium' }, { value: 'wide', label: 'Wide' }], onChange: v => { prefs.width = v; savePrefs(); } },
      { type: 'segmented', id: 'theme', label: 'Page', value: prefs.theme, options: [{ value: 'auto', label: 'Auto' }, { value: 'light', label: 'Light' }, { value: 'sepia', label: 'Sepia' }, { value: 'dark', label: 'Dark' }], onChange: v => { prefs.theme = v; savePrefs(); } },
    ] });
    if (n) {
      const p = vfs.props(n);
      sections.push({ title: 'Info', collapsed: true, fields: [
        { type: 'info', id: 'info', rows: [['Kind', p.kindLabel], [n.kind === 'link' ? 'Address' : 'File', n.kind === 'link' ? n.url : vfs.pathOf(n.id)], ['Added', p.added ? formatDate(p.added) : '—'], ['Words', p.words ?? '—'], ['Modified', formatDate(n.modified)]] },
        { type: 'buttons', id: 'reveal', grow: true, buttons: [
          { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) },
          n.kind !== 'link' ? { label: 'Open', icon: 'external', title: 'Open in its own app', action: () => this.ctx.openNode(n) } : null,
        ].filter(Boolean) },
      ] });
    }
    return { scope: 'reader', sections };
  }
}

export default {
  id: 'reader', name: 'Reader', icon: 'bookmark', description: 'A reading list with highlights that become notes', keywords: 'read later articles highlights pdf reading list',
  defaultSize: { w: 760, h: 680 },
  iconSpec: {
    color: '#a0522d',
    // an open book with a bookmark ribbon (knocked out)
    glyph: c => `<path d="M6 9.5c3.4-1.3 6.6-1 10 1v14c-3.4-2-6.6-2.3-10-1z" fill="#fff"/>`
      + `<path d="M26 9.5c-3.4-1.3-6.6-1-10 1v14c3.4-2 6.6-2.3 10-1z" fill="#fff" opacity=".82"/>`
      + `<path d="M19.5 9.6v6.6l1.6-1.3 1.6 1.3V9.3" fill="${c}"/>`
      + `<path d="M8.5 13.4c1.9-.5 3.8-.3 5.6.5M8.5 16.6c1.9-.5 3.8-.3 5.6.5" stroke="${c}" stroke-width="1.1" stroke-linecap="round" opacity=".55"/>`,
  },
  create: () => new Reader(),
};
