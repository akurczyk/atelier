// Web Browser: one page per window (no tabs). Content in an iframe, with a clear
// fallback for sites that refuse to be embedded (X-Frame-Options / CSP).
import { h, toast } from '../core/util.js';
import { icon } from '../core/icons.js';
import { load, save } from '../core/storage.js';
import { dnd } from '../core/dnd.js';
import { bus } from '../core/bus.js';
import { vfs } from '../core/vfs.js';

const START = 'about:start';
// Sites known to send X-Frame-Options/CSP frame-ancestors (they render blank in a frame).
const BLOCKED = ['google.', 'youtube.com', 'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'github.com', 'reddit.com',
  'amazon.', 'linkedin.com', 'apple.com', 'microsoft.com', 'stackoverflow.com', 'netflix.com', 'bing.com', 'duckduckgo.com',
  'chatgpt.com', 'openai.com', 'claude.ai', 'anthropic.com', 'news.ycombinator.com', 'medium.com', 'nytimes.com', 'bbc.', 'cnn.com',
  'developer.mozilla.org', 'figma.com', 'notion.so', 'slack.com', 'twitch.tv', 'tiktok.com', 'yahoo.com', 'wikimedia.org/wiki'];
const ALLOW = ['youtube.com/embed', 'youtube-nocookie.com/embed', 'google.com/maps/embed'];

export const START_PAGES = [
  { title: 'NeXTSTEP', sub: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/NeXTSTEP', color: '#8e96ad' },
  { title: 'Xerox Star', sub: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Xerox_Star', color: '#e3a173' },
  { title: 'Random article', sub: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Special:Random', color: '#93a6c4' },
  { title: 'OpenStreetMap', sub: 'Embeddable map', url: 'https://www.openstreetmap.org/export/embed.html?bbox=2.29%2C48.85%2C2.35%2C48.875&layer=mapnik', color: '#74c69a' },
  { title: 'The first website', sub: 'info.cern.ch', url: 'https://info.cern.ch/hypertext/WWW/TheProject.html', color: '#7f9ce6' },
  { title: 'example.com', sub: 'IANA example domain', url: 'https://example.com', color: '#ab8deb' },
  { title: 'Wiby', sub: 'Search the old web', url: 'https://wiby.me', color: '#e891b6' },
  { title: 'Aqua UI', sub: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Aqua_(user_interface)', color: '#6db8e8' },
];

const DEFAULT_BOOKMARKS = [
  { title: 'NeXTSTEP — Wikipedia', url: 'https://en.wikipedia.org/wiki/NeXTSTEP' },
  { title: 'OpenStreetMap', url: START_PAGES[3].url },
];
// Bookmarks are link files (.url) in Home/Bookmarks: the star adds or removes one, and any link
// file dropped into the folder (from Files, say) is a bookmark too. A fresh folder starts with
// the bookmarks an older version kept in localStorage, or with the defaults.
const BM = 'bookmarks';
const bmName = title => (title || 'Link').replace(/[/\\:]/g, '-').slice(0, 80).trim() + '.url';
vfs.registerFolder({
  id: BM, name: 'Bookmarks',
  fill: (dir, add) => (load('bookmarks', DEFAULT_BOOKMARKS) || []).forEach(b => b?.url && add(dir, bmName(b.title || titleFor(b.url)), { url: b.url })),
});
/** [{ id, url, title }] — the link files in Home/Bookmarks, in folder order. */
function bookmarks() {
  return vfs.children(BM).filter(n => n.kind === 'link' && n.url).map(n => ({ id: n.id, url: n.url, title: n.name.replace(/\.(url|webloc)$/i, '') }));
}
const bookmarkFor = url => bookmarks().find(b => b.url === url);
let history = load('history', []); // [{url, title, t}], newest first
if (!Array.isArray(history)) history = [];
// Pages of windows closed during this session (newest first) — reopen from any browser window.
let closed = [];

export function normalizeURL(input) {
  const s = (input || '').trim();
  if (!s || s === START || s === 'start') return START;
  if (/^[a-z]+:\/\//i.test(s) || s.startsWith('about:')) return s;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(s) || /^localhost(:\d+)?/.test(s)) return 'https://' + s;
  return 'https://en.wikipedia.org/w/index.php?search=' + encodeURIComponent(s);
}
const isBlocked = url => !ALLOW.some(a => url.includes(a)) && (() => { try { const u = new URL(url); return BLOCKED.some(b => (u.hostname + u.pathname).includes(b)); } catch { return false; } })();

export function titleFor(url) {
  if (url === START) return 'Start Page';
  try {
    const u = new URL(url);
    const wiki = /wikipedia\.org$/.test(u.hostname) && u.pathname.startsWith('/wiki/') ? decodeURIComponent(u.pathname.slice(6)).replace(/_/g, ' ') : null;
    if (wiki) return wiki + ' — Wikipedia';
    const search = u.searchParams.get('search');
    if (search) return `“${search}” — Wikipedia search`;
    return u.hostname.replace(/^www\./, '');
  } catch { return url; }
}

class Browser {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.hist = params.hist?.length ? params.hist : [];
    this.idx = params.hist?.length ? params.idx : -1;
    this.zoom = params.zoom || 1;
    // The address bar and navigation live in the inspector (see getInspector):
    // the window is only the page.
    this.progress = h('div', { class: 'browser-progress' });
    this.view = h('div', { class: 'browser-view' });
    el.append(this.progress, this.view);
    this.offBm = bus.on('bookmarks', () => this.ctx.refresh());
    // Refresh when the Bookmarks folder changes (the star, Files, the Terminal…).
    this.bmSig = this.bmSignature();
    this.offVfs = bus.on('vfs', () => {
      const sig = this.bmSignature();
      if (sig === this.bmSig) return;
      this.bmSig = sig;
      if (this.url === START) this.load(); else this.ctx.refresh();
    });
    if (this.idx >= 0) this.load();
    else this.navigate(params.url || START);
  }
  unmount() {
    this.offBm?.();
    this.offVfs?.();
    if (this.url !== START) { closed = [{ url: this.url, title: titleFor(this.url), t: Date.now(), hist: this.hist, idx: this.idx }, ...closed.filter(c => c.url !== this.url)].slice(0, 10); bus.emit('bookmarks'); }
  }
  reopenClosed(c = closed[0]) {
    if (!c) return;
    closed = closed.filter(x => x !== c);
    this.ctx.open('browser', { hist: c.hist, idx: c.idx });
  }
  serialize() { return { hist: this.hist.slice(-30), idx: Math.min(this.idx, 29), zoom: this.zoom, url: this.url }; }
  get url() { return this.hist[this.idx] || START; }

  navigate(raw) {
    const url = normalizeURL(raw);
    this.hist = this.hist.slice(0, this.idx + 1);
    this.hist.push(url);
    this.idx = this.hist.length - 1;
    if (url !== START) {
      history.unshift({ url, title: titleFor(url), t: Date.now() });
      history = history.filter((x, i) => history.findIndex(y => y.url === x.url) === i).slice(0, 25);
      save('history', history);
    }
    this.load();
  }
  go(d) {
    const i = this.idx + d;
    if (i < 0 || i >= this.hist.length) return;
    this.idx = i;
    this.load();
  }
  load() {
    const url = this.url;
    this.view.replaceChildren();
    this.frame = null;
    this.blocked = false;
    if (url === START) this.view.append(this.startPage());
    else if (isBlocked(url)) { this.blocked = true; this.view.append(this.fallback(url)); }
    else {
      this.frame = h('iframe', { src: url, title: titleFor(url), referrerpolicy: 'no-referrer', sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox', allow: 'fullscreen' });
      this.progress.classList.remove('done');
      this.progress.classList.add('loading');
      this.frame.addEventListener('load', () => { this.progress.classList.add('done'); setTimeout(() => this.progress.classList.remove('loading', 'done'), 400); });
      this.view.append(this.frame);
      this.applyZoom();
    }
    this.updateChrome();
    this.ctx.setTitle(titleFor(url));
    this.ctx.emit('selectionchange', { url });
    this.ctx.persist();
  }
  updateChrome() { this.ctx.refresh(); }
  applyZoom() {
    const z = this.zoom;
    if (this.frame) Object.assign(this.frame.style, { width: 100 / z + '%', height: 100 / z + '%', transform: `scale(${z})` });
    const sp = this.view.querySelector('.start');
    if (sp) sp.style.zoom = z;
  }
  setZoom(z) { this.zoom = Math.round(Math.max(0.5, Math.min(2, z)) * 100) / 100; this.applyZoom(); this.ctx.refresh(); this.ctx.persist(); }
  bmSignature() { return bookmarks().map(b => b.id + b.url + b.title).join('|'); }
  toggleBookmark() {
    if (this.url === START) return;
    const b = bookmarkFor(this.url);
    if (b) { this.removeBookmark(b); return; }
    const dir = vfs.ensureFolder(BM);
    if (!dir) return;
    if (!bookmarkFor(this.url)) vfs.create(dir.id, bmName(titleFor(this.url)), { url: this.url });
    toast('Bookmarked — saved to Home/Bookmarks');
  }

  /** Removing a bookmark happens at once; Undo puts the link file back. */
  removeBookmark(b) {
    const { parent, name, url } = b;
    vfs.remove(b.id);
    toast('Bookmark removed', { undo: () => vfs.get(parent) && vfs.create(parent, name, { url }) });
  }
  /** Bookmarked pages and history: click opens here, Alt-click in a new window. */
  visit(url, e) { if (e?.altKey) this.ctx.openURL(url); else this.navigate(url); }

  link(p, cls = 'sp-tile') {
    const a = h('a', { class: cls, href: p.url, style: { '--c': p.color || 'color-mix(in srgb, var(--accent) 65%, white)' } },
      h('span', { class: 'sp-ic' }, icon('globe', 20)), h('span', { class: 'sp-t' }, p.title), h('span', { class: 'sp-s' }, p.sub || new URL(p.url).hostname));
    a.addEventListener('click', e => {
      e.preventDefault();
      if (e.altKey) this.ctx.openURL(p.url); // Alt: open in a new window
      else this.navigate(p.url);             // links open in this window
    });
    dnd.draggable(a, () => ({ type: 'link', url: p.url, title: p.title }));
    return a;
  }

  startPage() {
    const q = h('input', { class: 'sp-search', placeholder: 'Search Wikipedia or type an address', spellcheck: false });
    q.addEventListener('keydown', e => { if (e.key === 'Enter' && q.value.trim()) this.navigate(q.value); });
    const bms = bookmarks();
    return h('div', { class: 'start' },
      h('div', { class: 'sp-hero' }, h('h1', null, 'Start Page'), h('p', null, 'Links open in this window — hold Alt (⌥) to open one in a new window.')),
      q,
      h('h2', null, 'Pages that work inside a window'),
      h('div', { class: 'sp-grid' }, START_PAGES.map(p => this.link(p))),
      bms.length ? h('h2', null, 'Bookmarks') : null,
      bms.length ? h('div', { class: 'sp-grid small' }, bms.map(b => this.link({ ...b, sub: (() => { try { return new URL(b.url).hostname; } catch { return ''; } })() }))) : null,
      h('p', { class: 'sp-note' }, 'Many sites (Google, GitHub, YouTube…) refuse to be shown inside frames. Those open a notice with a button to view them in a real browser tab.'));
  }

  fallback(url) {
    return h('div', { class: 'fallback' },
      h('div', { class: 'fb-icon' }, icon('lock', 34, 1.5)),
      h('h2', null, 'This site can’t be shown inside a window'),
      h('p', null, h('b', null, new URL(url).hostname), ' tells browsers not to display it inside frames (X-Frame-Options / Content-Security-Policy). That is a security decision of the site, not an error in Atelier.'),
      h('div', { class: 'fb-actions' },
        h('button', { class: 'btn primary', onclick: () => window.open(url, '_blank', 'noopener') }, icon('external', 15), 'Open in Browser Tab'),
        h('button', { class: 'btn', onclick: () => this.navigate(START) }, icon('home', 15), 'Start Page')),
      h('h3', null, 'Try one of these instead'),
      h('div', { class: 'sp-grid small' }, START_PAGES.slice(0, 6).map(p => this.link(p))));
  }

  acceptsDrop(p) {
    if (p.type === 'file') return vfs.get(p.id)?.kind === 'link' && !!vfs.get(p.id).url;
    return p.type === 'link' || (p.type === 'text' && /^\S+\.\S+$/.test(p.text.trim()));
  }
  onDrop(p) { this.navigate(p.type === 'file' ? vfs.get(p.id).url : p.type === 'link' ? p.url : p.text); }

  /** Show in Files: this page's bookmark if it has one, else the Bookmarks folder. */
  showBookmarks() { const b = bookmarkFor(this.url) || vfs.ensureFolder(BM); if (b) this.ctx.reveal(b.id); }

  getMenu() {
    const onPage = this.url !== START;
    const marked = !!bookmarkFor(this.url);
    return [
      { title: 'File', items: [
        { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('browser', {}) },
        { label: 'Open in New Window', icon: 'plus', disabled: !onPage, action: () => this.ctx.openURL(this.url) },
        { label: 'Open Location…', icon: 'search', shortcut: 'Mod+L', action: () => { const f = document.querySelector('#panel .f-url input'); f?.focus(); f?.select(); } },
        { label: 'Open in Browser Tab', icon: 'external', disabled: !onPage, action: () => window.open(this.url, '_blank', 'noopener') },
        { label: 'Reopen Closed Window', icon: 'history', shortcut: 'Alt+Shift+T', disabled: !closed.length, action: () => this.reopenClosed() },
      ] },
      { title: 'View', items: [
        { label: 'Zoom In', icon: 'zoom-in', shortcut: 'Mod+=', action: () => this.setZoom(this.zoom + 0.1) },
        { label: 'Zoom Out', icon: 'zoom-out', shortcut: 'Mod+-', action: () => this.setZoom(this.zoom - 0.1) },
        { label: 'Actual Size', shortcut: 'Mod+0', action: () => this.setZoom(1) },
      ] },
      { title: 'Go', items: [
        { label: 'Back', icon: 'arrow-left', shortcut: 'Mod+[', disabled: this.idx <= 0, action: () => this.go(-1) },
        { label: 'Forward', icon: 'arrow-right', shortcut: 'Mod+]', disabled: this.idx >= this.hist.length - 1, action: () => this.go(1) },
        { label: 'Reload', icon: 'rotate-cw', shortcut: 'Alt+R', action: () => this.load() },
        { label: 'Start Page', icon: 'home', shortcut: 'Alt+Shift+H', action: () => this.navigate(START) },
      ] },
      { title: 'Bookmarks', items: [
        { label: marked ? 'Remove Bookmark' : 'Bookmark This Page', icon: 'star', shortcut: 'Mod+D', disabled: !onPage, action: () => this.toggleBookmark() },
        '-',
        ...bookmarks().map(b => ({ label: b.title, icon: 'globe', action: () => this.navigate(b.url) })),
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => this.showBookmarks() },
      ] },
    ];
  }

  getInspector() {
    const url = this.url, onPage = url !== START;
    let host = '—', secure = false;
    try { const u = new URL(url); host = u.hostname; secure = u.protocol === 'https:'; } catch { /* start page */ }
    const recent = history.slice(0, 10);
    const marked = !!bookmarkFor(url);
    return { scope: 'browser', sections: [
      // 1 · always open: where am I, how do I move
      { title: 'Address', fields: [
        { type: 'buttons', id: 'nav', buttons: [
          { icon: 'arrow-left', title: 'Back', disabled: this.idx <= 0, action: () => this.go(-1) },
          { icon: 'arrow-right', title: 'Forward', disabled: this.idx >= this.hist.length - 1, action: () => this.go(1) },
          { icon: 'rotate-cw', title: 'Reload', action: () => this.load() },
          { icon: 'home', title: 'Start Page', action: () => this.navigate(START) },
          { icon: 'star', title: marked ? 'Remove Bookmark' : 'Bookmark This Page', active: marked, disabled: !onPage, action: () => this.toggleBookmark() },
        ] },
        { type: 'text', id: 'url', className: 'f-url', value: onPage ? url : '', placeholder: 'Search or type an address', selectOnFocus: true,
          icon: 'globe', grip: () => (onPage ? { type: 'link', url, title: titleFor(url) } : null), gripTitle: 'Drag this link onto another window',
          onChange: v => v.trim() && this.navigate(v) },
        { type: 'note', id: 'navhint', text: 'Alt-click opens in a new window.' },
      ] },
      // 2 · open: places you go back to
      { title: 'Bookmarks', fields: [{
        type: 'list', id: 'bm', empty: 'Star a page to keep it here',
        items: bookmarks().map(b => ({ id: b.id, label: b.title, sub: (() => { try { return new URL(b.url).hostname; } catch { return b.url; } })(), icon: 'star', active: b.url === url,
          action: e => this.visit(b.url, e),
          actions: [{ icon: 'x', title: 'Remove Bookmark', action: () => this.removeBookmark(b) }] })),
      }, { type: 'buttons', id: 'bmfolder', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', title: 'Bookmarks are link files in Home/Bookmarks', action: () => this.showBookmarks() }] }] },
      // 3 · collapsed: needed now and then
      { title: 'History', collapsed: true, fields: [{
        type: 'list', id: 'hist', empty: 'Pages you visit appear here',
        items: recent.map(x => ({ id: x.url, label: x.title, sub: new Date(x.t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), icon: 'clock', active: x.url === url, action: e => this.visit(x.url, e) })),
      }] },
      { title: 'Recently Closed', collapsed: true, fields: [{
        type: 'list', id: 'closed', empty: 'Windows you close appear here, to reopen them with their back history',
        items: closed.map(c => ({ id: c.url + c.t, label: c.title, sub: 'Closed ' + new Date(c.t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }), icon: 'history', action: () => this.reopenClosed(c) })),
      }] },
      { title: 'Page Info', collapsed: true, fields: [
        { type: 'info', id: 'pi', rows: [
          ['Host', onPage ? host : 'Start Page'],
          ['Connection', onPage ? (secure ? 'Secure (HTTPS)' : 'Not secure') : 'Local'],
          ['Embedding', !onPage ? '—' : this.blocked ? 'Refused by site' : 'Allowed (iframe)'],
        ] },
        { type: 'buttons', id: 'pa', grow: true, buttons: [
          { label: 'Copy Link', icon: 'copy', disabled: !onPage, action: () => { navigator.clipboard?.writeText(url).catch(() => {}); toast('Link copied'); } },
          { label: 'Open in Browser Tab', icon: 'external', title: 'Open this page in a real browser tab', disabled: !onPage, action: () => window.open(url, '_blank', 'noopener') },
        ] },
      ] },
      { title: 'Text Size', collapsed: true, fields: [
        { type: 'slider', id: 'zoom', label: 'Zoom', min: 0.5, max: 2, step: 0.05, value: this.zoom, default: 1, format: v => Math.round(v * 100) + '%', onInput: v => { this.zoom = v; this.applyZoom(); }, onChange: v => this.setZoom(v) },
      ] },
    ] };
  }
}

export default {
  id: 'browser', name: 'Web Browser', icon: 'globe', description: 'One page per window', keywords: 'web internet safari chrome www',
  create: () => new Browser(),
};
