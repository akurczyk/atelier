// Photos: a picture library made entirely of file properties. Every image file in Home is a photo
// (drawings excluded); albums are smart folders in Home/Pictures/Albums (a saved query: `album="X"`
// for a plain album, anything else — "rating>=4 place:Lisbon" — for a smart album); people, places,
// likes, ratings, titles and captions are stored properties of the files. Views are documents
// navigated in place (Library, Favourites, an album, People, a person, Places, a place, one photo)
// with back/forward; Alt opens one in a new window.
import { h, formatBytes, formatDate, modDown, toast } from '../core/util.js';
import { icon } from '../core/icons.js';
import { vfs } from '../core/vfs.js';
import { norm, toMs } from '../core/query.js';
import { bus } from '../core/bus.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload, nodesToPayload } from '../core/payload.js';
import { showMenu } from '../core/popover.js';
import { load, save } from '../core/storage.js';
import { sortedContacts, avatarOf, colorFor } from './lib/people.js';
import { ALBUMS, LISBON, STOCKHOLM, IMPORTS, albumQuery } from './lib/photos-seed.js';
import { readPhoto } from './lib/photos-import.js';
import { placeCity, coordsFor, project, landPaths, MAP_W, MAP_H } from './lib/photos-map.js';

// A photo can be in several albums: `album` is a list (dropping onto an album adds to it).
vfs.describeProp('album', { label: 'Album', type: 'list' });
vfs.describeProp('taken', { label: 'Date taken', type: 'date' });
vfs.describeProp('caption', { label: 'Caption' });

const ADJ = { brightness: 100, contrast: 100, saturate: 100, hue: 0, rotate: 0, flip: false };
const SIZES = { s: 'Small', m: 'Medium', l: 'Large' };
const SORTS = [['date', 'Newest First'], ['date-asc', 'Oldest First'], ['name', 'Title'], ['rating', 'Rating']];
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const MONTHF = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const MONTH = { format: t => { const s = MONTHF.format(t); return s.charAt(0).toUpperCase() + s.slice(1); } };
const DAYF = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

// The last pointer position: menus opened from inspector buttons appear there.
let lastPt = { x: 400, y: 300 };
window.addEventListener('pointerdown', e => { lastPt = { x: e.clientX, y: e.clientY }; }, true);
const atPt = () => ({ left: lastPt.x, right: lastPt.x, top: lastPt.y, bottom: lastPt.y, width: 0, height: 0 });

// ------------------------------------------------------------------ the data: files + properties
// Figures inside documents' folders (a wireframe in Documents/Project X) aren't photos, unless
// someone gave them photo properties.
const PHOTO_KEYS = ['album', 'people', 'place', 'liked', 'rating', 'taken'];
const isPhoto = n => !!n && n.type === 'file' && n.kind === 'image' && !n.virtual && !n.meta?.drawing
  && (!vfs.isAncestor('documents', n.id) || PHOTO_KEYS.some(k => n.props?.[k] != null));
const listOf = v => (Array.isArray(v) ? v : v ? [v] : []);
const has = (list, name) => listOf(list).some(x => norm(x) === norm(name));
const takenOf = n => { const t = toMs(n.props?.taken); return isNaN(t) ? n.created : t; };
const titleOf = n => n.props?.title || n.name.replace(/\.\w+$/, '');
const adjOf = n => ({ ...ADJ, ...(n.meta?.adjust || {}) });
const filterOf = a => (a.brightness !== 100 || a.contrast !== 100 || a.saturate !== 100 || a.hue ? `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturate}%) hue-rotate(${a.hue}deg)` : '');
const plural = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;

/** A plain album's name (its query is just `album="X"` / `album:X`), or null for a smart album. */
function albumName(a) {
  const p = vfs.parseQuery(a?.meta?.query || '');
  if (p.clauses.length !== 1 || p.clauses[0].length !== 1) return null;
  const t = p.clauses[0][0];
  return t.key === 'album' && !t.neg && (t.op === ':' || t.op === '=') && t.values.length === 1 ? t.values[0] : null;
}
function albumsFolder() {
  return vfs.get(ALBUMS) || vfs.ensureFolder(ALBUMS);
}
const albums = () => (vfs.get(ALBUMS) ? vfs.children(ALBUMS).filter(n => vfs.isSmart(n)).sort((a, b) => a.name.localeCompare(b.name)) : []);
const inAlbum = (n, a) => vfs.matches(n, a.meta.query) && (!a.meta.scope || vfs.isAncestor(a.meta.scope, n.id));

/** Albums named in photos' properties but without an album folder get one. */
function syncAlbumFolders(photos) {
  const known = new Set(albums().map(a => norm(albumName(a) || '')));
  const names = new Map();
  photos.forEach(n => listOf(n.props?.album).forEach(x => { if (x && !known.has(norm(x))) names.set(norm(x), x); }));
  if (!names.size) return;
  const dir = albumsFolder();
  if (dir) names.forEach(name => vfs.createSmartFolder(dir.id, name, albumQuery(name)));
}

function importsFolder() {
  if (vfs.get(IMPORTS)) return vfs.get(IMPORTS);
  const parent = vfs.get('pictures') ? 'pictures' : 'root';
  return vfs.create(parent, 'Imports', { type: 'dir', id: IMPORTS });
}

/** Stored properties of `ids` now → a function that puts them back (for Undo). */
function keepProps(ids) {
  const before = ids.map(id => [id, vfs.storedProps(id)]);
  return () => before.forEach(([id, p]) => {
    if (!vfs.get(id)) return;
    const cur = vfs.storedProps(id), patch = {};
    for (const k of new Set([...Object.keys(cur), ...Object.keys(p)])) patch[k] = p[k] ?? null;
    vfs.setProps(id, patch);
  });
}

// ---------------------------------------------------------------------------------- the app
class Photos {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.el = el;
    this.size = params.size || load('photos-size', 'm');
    this.sort = params.sort || 'date';
    this.q = '';
    this.sel = new Set();
    this.anchor = null;
    this.albumSel = new Set();
    this.tiles = new Map(); // id → { el, stamp }
    this.cur = [];
    if (!load('photos-seeded', false)) { [ALBUMS, LISBON, STOCKHOLM].forEach(id => vfs.ensureFolder(id)); save('photos-seeded', true); }
    syncAlbumFolders(this.photos());

    let start = params.view || { v: 'library' };
    const n = vfs.get(params.id);
    if (n && vfs.isSmart(n)) start = { v: 'album', id: n.id };
    else if (isPhoto(n)) start = { v: 'photo', id: n.id, ctx: { v: 'library' } };
    this.hist = [start];
    this.hi = 0;

    this.content = h('div', { class: 'ph-content', tabIndex: 0 });
    el.append(this.content);
    this.content.addEventListener('pointerdown', e => this.rubberBand(e));
    this.content.addEventListener('keydown', e => this.onKey(e));
    this.ro = new ResizeObserver(() => this.fit());
    this.ro.observe(this.content);
    // pictures from the computer
    el.addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; el.classList.add('ph-os-drop'); } });
    el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('ph-os-drop'); });
    el.addEventListener('drop', e => {
      if (!e.dataTransfer?.files?.length) return;
      e.preventDefault();
      el.classList.remove('ph-os-drop');
      this.importFiles([...e.dataTransfer.files]);
    });
    this.off = bus.on('vfs', ev => {
      if (ev?.type === 'blob') { this.blobReady(ev.id); return; }
      this._photos = null;
      this.schedule();
    });
    this.render();
    this.emitSel();
  }
  unmount() { this.off?.(); this.ro?.disconnect(); cancelAnimationFrame(this.raf); }
  focus() { this.content.focus({ preventScroll: true }); }
  serialize() { return { view: this.view, size: this.size, sort: this.sort }; }

  // shared hooks
  document() {
    const v = this.view;
    if (v.v === 'album') return vfs.get(v.id) ? v.id : null;
    if (v.v === 'photo') return vfs.get(v.id) ? v.id : null;
    return null;
  }
  selectedNodes() { return this.selected().map(n => n.id); }

  get view() { return this.hist[this.hi]; }
  photos() {
    if (!this._photos) this._photos = vfs.query('kind:image', { limit: 5000 }).filter(isPhoto);
    return this._photos;
  }
  selected() {
    if (this.view.v === 'photo') { const n = vfs.get(this.view.id); return isPhoto(n) ? [n] : []; }
    return [...this.sel].map(id => vfs.get(id)).filter(isPhoto);
  }

  /** The photos a view shows (search and sort applied). */
  photosFor(v, { search = true } = {}) {
    let list = this.photos();
    switch (v.v) {
      case 'favs': list = list.filter(n => n.props?.liked); break;
      case 'album': { const a = vfs.get(v.id); list = a && vfs.isSmart(a) ? list.filter(n => inAlbum(n, a)) : []; break; }
      case 'person': list = list.filter(n => has(n.props?.people, v.name)); break;
      case 'place': list = list.filter(n => norm(placeCity(n.props?.place)) === norm(v.name)); break;
      default: break;
    }
    if (search && this.q.trim()) list = list.filter(n => vfs.matches(n, this.q));
    const by = {
      date: (a, b) => takenOf(b) - takenOf(a),
      'date-asc': (a, b) => takenOf(a) - takenOf(b),
      name: (a, b) => titleOf(a).localeCompare(titleOf(b), undefined, { numeric: true }),
      rating: (a, b) => (+b.props?.rating || 0) - (+a.props?.rating || 0) || takenOf(b) - takenOf(a),
    }[this.sort] || ((a, b) => takenOf(b) - takenOf(a));
    return list.slice().sort(by);
  }
  titleFor(v) {
    switch (v.v) {
      case 'favs': return 'Favourites';
      case 'album': return vfs.get(v.id)?.name || 'Album';
      case 'people': return 'People';
      case 'person': return v.name;
      case 'places': return 'Places';
      case 'place': return v.name;
      case 'photo': { const n = vfs.get(v.id); return n ? titleOf(n) : 'Photo'; }
      default: return 'Library';
    }
  }

  // --------------------------------------------------------------------------- navigation
  go(view, newWindow = false) {
    if (newWindow) { this.ctx.open('photos', { view, size: this.size, sort: this.sort }); return; }
    if (JSON.stringify(view) === JSON.stringify(this.view)) return;
    this.hist = this.hist.slice(0, this.hi + 1);
    this.hist.push(view);
    if (this.hist.length > 60) this.hist.shift();
    this.hi = this.hist.length - 1;
    this.afterNav();
  }
  replace(view) { this.hist[this.hi] = view; this.afterNav(); }
  back() { if (this.hi > 0) { this.hi--; this.afterNav(); } }
  forward() { if (this.hi < this.hist.length - 1) { this.hi++; this.afterNav(); } }
  afterNav() {
    const prev = this.view.v === 'photo' ? null : this.lastShown;
    this.sel.clear();
    if (this.view.v !== 'photo' && prev) { this.sel = new Set([prev]); this.anchor = prev; this.lastShown = null; }
    this.content.scrollTop = 0;
    this.render();
    this.emitSel();
    this.ctx.persist();
    if (this.sel.size) requestAnimationFrame(() => this.content.querySelector(`.ph-tile[data-id="${CSS.escape([...this.sel][0])}"]`)?.scrollIntoView({ block: 'nearest' }));
  }
  openPhoto(n, newWindow = false) {
    const from = this.view.v === 'photo' ? this.view.ctx : this.view;
    this.go({ v: 'photo', id: n.id, ctx: from }, newWindow);
  }
  step(d) {
    const v = this.view;
    if (v.v !== 'photo') return;
    const list = this.photosFor(v.ctx || { v: 'library' });
    if (!list.length) return;
    const i = list.findIndex(x => x.id === v.id);
    const next = list[(i + d + list.length) % list.length];
    this.replace({ ...v, id: next.id });
  }

  // ------------------------------------------------------------------------------- render
  schedule() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      const v = this.view;
      if ((v.v === 'album' && !vfs.isSmart(vfs.get(v.id))) || (v.v === 'photo' && !isPhoto(vfs.get(v.id)))) {
        this.hist = this.hist.filter(x => !(x.id && !vfs.get(x.id)));
        if (!this.hist.length) this.hist = [{ v: 'library' }];
        this.hi = Math.min(this.hi, this.hist.length - 1);
      }
      this.render();
      const shown = new Set(this.cur.map(n => n.id));
      [...this.sel].forEach(id => shown.has(id) || this.sel.delete(id));
      this.syncSel(false);
      this.emitSel();
    });
  }
  render() {
    const v = this.view;
    this.ctx.setTitle(this.titleFor(v));
    this.content.className = `ph-content ph-v-${v.v} ph-size-${this.size}`;
    this.cur = [];
    if (v.v === 'photo') this.renderPhoto();
    else if (v.v === 'people') this.renderPeople();
    else if (v.v === 'places') this.renderPlaces();
    else this.renderGrid();
  }

  header(title, sub) {
    return h('header', { class: 'ph-head' }, h('h1', null, title), sub ? h('p', null, sub) : null);
  }

  renderGrid() {
    const v = this.view;
    const list = this.cur = this.photosFor(v);
    const all = this.q.trim() ? null : list;
    const span = list.length ? (() => { const ts = list.map(takenOf); const a = MONTH.format(Math.min(...ts)), b = MONTH.format(Math.max(...ts)); return a === b ? a : `${a} – ${b}`; })() : '';
    let sub = plural(list.length, 'photo') + (span ? ' · ' + span : '');
    if (this.q.trim()) sub = `${plural(list.length, 'photo')} matching “${this.q.trim()}”`;
    const a = v.v === 'album' ? vfs.get(v.id) : null;
    if (a && !albumName(a)) sub += ' · Smart album: ' + a.meta.query;
    const out = [this.header(this.titleFor(v), sub)];
    if (!list.length) {
      const msg = this.q.trim() ? ['search', 'No photos match', 'Search looks at titles, captions, places, people and albums'] : {
        favs: ['heart', 'No favourites yet', 'Like a photo with the heart in the inspector'],
        album: ['image', 'This album is empty', albumName(a) ? 'Drag photos here, or onto the album in the inspector' : 'No photo matches this smart album yet'],
        person: ['user', `No photos of ${v.name}`, 'Drag photos here to add them'],
        place: ['map-pin', 'No photos here', ''],
      }[v.v] || ['image', 'No photos yet', 'Use Import… in the inspector, or drop pictures from your computer here'];
      out.push(h('div', { class: 'ph-empty' }, icon(msg[0], 40, 1.2), h('div', null, msg[1]), h('small', null, msg[2])));
    }
    const dated = this.sort.startsWith('date');
    let grid = null, key = null;
    const seen = new Set();
    for (const n of list) {
      const k = dated ? MONTH.format(takenOf(n)) : '';
      if (!grid || k !== key) {
        key = k;
        if (dated) out.push(h('h2', { class: 'ph-sec' }, k));
        grid = h('div', { class: 'ph-grid' });
        out.push(grid);
      }
      grid.append(this.tile(n));
      seen.add(n.id);
    }
    for (const id of [...this.tiles.keys()]) if (!seen.has(id)) this.tiles.delete(id);
    void all;
    this.content.replaceChildren(...out);
    this.syncSel(false);
  }

  tile(n) {
    const src = vfs.imageURL(n);
    const p = n.props || {};
    const stamp = `${n.modified}|${n.pv || 0}|${src ? src.length + src.slice(-24) : ''}`;
    const hit = this.tiles.get(n.id);
    if (hit && hit.stamp === stamp) return hit.el;
    const img = h('img', { src: src || BLANK, alt: '', loading: 'lazy', draggable: false });
    this.styleImg(img, n);
    const el = h('div', { class: 'ph-tile' + (src ? '' : ' loading'), dataset: { id: n.id }, title: titleOf(n) },
      img,
      p.liked ? h('span', { class: 'ph-badge' }, icon('heart', 14, 2.2)) : null);
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      if (!this.sel.has(n.id) && !modDown(e) && !e.shiftKey) { this.sel = new Set([n.id]); this.anchor = n.id; this.syncSel(); }
    });
    el.addEventListener('click', e => {
      if (modDown(e)) { this.sel.has(n.id) ? this.sel.delete(n.id) : this.sel.add(n.id); this.anchor = n.id; }
      else if (e.shiftKey && this.anchor) {
        const ids = this.cur.map(x => x.id);
        const [a, b] = [ids.indexOf(this.anchor), ids.indexOf(n.id)].sort((x, y) => x - y);
        if (a >= 0) this.sel = new Set(ids.slice(a, b + 1));
      } else { this.sel = new Set([n.id]); this.anchor = n.id; }
      this.syncSel();
    });
    el.addEventListener('dblclick', e => { const x = vfs.get(n.id); if (x) this.openPhoto(x, e.altKey); });
    dnd.draggable(el, () => {
      const list = this.sel.has(n.id) && this.sel.size > 1 ? this.cur.filter(x => this.sel.has(x.id)) : [vfs.get(n.id)].filter(Boolean);
      return list.length ? nodesToPayload(list) : null;
    });
    this.tiles.set(n.id, { el, stamp });
    return el;
  }
  styleImg(img, n) {
    const a = adjOf(n);
    img.style.filter = filterOf(a);
    img.style.transform = a.rotate || a.flip ? `rotate(${a.rotate}deg) scaleX(${a.flip ? -1 : 1})` : '';
  }
  blobReady(id) {
    const n = vfs.get(id);
    if (!n) return;
    const src = vfs.imageURL(n);
    this.content.querySelectorAll(`[data-id="${CSS.escape(id)}"] img, img[data-photo="${CSS.escape(id)}"]`).forEach(img => { img.src = src; img.closest('.ph-tile')?.classList.remove('loading'); });
    this.tiles.delete(id);
    this.ctx.refresh();
  }

  renderPhoto() {
    const n = vfs.get(this.view.id);
    if (!isPhoto(n)) { this.content.replaceChildren(); return; }
    this.cur = [n];
    this.lastShown = n.id;
    const img = h('img', { class: 'ph-big', src: vfs.imageURL(n) || BLANK, alt: titleOf(n), draggable: false, dataset: { photo: n.id } });
    this.styleImg(img, n);
    dnd.draggable(img, () => { const x = vfs.get(n.id); return x ? fileToPayload(x) : null; });
    const p = n.props || {};
    const meta = [p.place, DAYF.format(takenOf(n)), listOf(p.people).join(', ')].filter(Boolean).join(' · ');
    const list = this.photosFor(this.view.ctx || { v: 'library' });
    const i = list.findIndex(x => x.id === n.id);
    const nav = d => { const b = h('button', { class: 'ph-step ph-step-' + (d < 0 ? 'prev' : 'next'), title: d < 0 ? 'Previous (←)' : 'Next (→)', 'aria-label': d < 0 ? 'Previous photo' : 'Next photo' }, icon(d < 0 ? 'chevron-left' : 'chevron-right', 22, 2)); b.addEventListener('click', () => this.step(d)); b.addEventListener('pointerdown', e => e.stopPropagation()); return b; };
    this.stage = h('div', { class: 'ph-stage' }, img);
    this.bigImg = img;
    img.addEventListener('dblclick', () => this.back());
    this.content.replaceChildren(
      this.stage,
      list.length > 1 ? nav(-1) : null, list.length > 1 ? nav(1) : null,
      h('div', { class: 'ph-cap' },
        p.caption ? h('div', { class: 'ph-cap-text' }, p.caption) : null,
        h('div', { class: 'ph-cap-meta' }, meta + (i >= 0 && list.length > 1 ? ` · ${i + 1} of ${list.length}` : ''))));
    this.fit();
  }
  fit() {
    if (this.view.v !== 'photo' || !this.bigImg?.isConnected) return;
    const n = vfs.get(this.view.id);
    if (!n) return;
    const a = adjOf(n), { w, h: hh } = vfs.imageSize(n);
    const sw = Math.max(50, this.stage.clientWidth - 40), sh = Math.max(50, this.stage.clientHeight - 30);
    const rot = a.rotate % 180 !== 0;
    const s = Math.min(sw / (rot ? hh : w), sh / (rot ? w : hh), 4);
    Object.assign(this.bigImg.style, { width: w * s + 'px', height: hh * s + 'px' });
  }

  /** People: everyone in Contacts, and anyone else named in a photo's `people`. */
  peopleList() {
    const counts = new Map();
    for (const n of this.photos()) for (const name of listOf(n.props?.people)) {
      const k = norm(name);
      const e = counts.get(k) || { name, photos: [] };
      e.photos.push(n);
      counts.set(k, e);
    }
    const contacts = sortedContacts();
    const out = contacts.map(c => ({ name: c.name, contact: c, photos: counts.get(norm(c.name))?.photos || [] }));
    counts.forEach((e, k) => { if (!contacts.some(c => norm(c.name) === k)) out.push({ ...e, contact: null }); });
    out.forEach(e => e.photos.sort((a, b) => (+b.props?.rating || 0) - (+a.props?.rating || 0)));
    return out.sort((a, b) => (b.photos.length > 0) - (a.photos.length > 0) || a.name.localeCompare(b.name));
  }
  renderPeople() {
    const list = this.peopleList();
    const withPhotos = list.filter(e => e.photos.length), without = list.filter(e => !e.photos.length);
    const card = e => {
      const cover = e.photos[0];
      const av = avatarOf(e.name, e.contact?.id);
      const face = cover ? h('img', { src: vfs.imageURL(cover) || BLANK, alt: '', draggable: false, dataset: { photo: cover.id } }) : h('span', { class: 'ph-initials', style: { background: av.color } }, av.text);
      if (cover) this.styleImg(face, cover);
      const el = h('button', { class: 'ph-card ph-person' + (cover ? '' : ' none'), dataset: { person: e.name } },
        h('span', { class: 'ph-face' }, face), h('span', { class: 'ph-card-name' }, e.name), h('span', { class: 'ph-card-sub' }, e.photos.length ? plural(e.photos.length, 'photo') : 'No photos'));
      el.addEventListener('click', ev => this.go({ v: 'person', name: e.name }, ev.altKey));
      dnd.register(el, { accepts: p => this.imagesOf(p).some(n => !has(n.props?.people, e.name)), onDrop: p => this.addPerson(this.imagesOf(p), e.name) });
      return el;
    };
    this.content.replaceChildren(
      this.header('People', `${withPhotos.length} ${withPhotos.length === 1 ? 'person' : 'people'} in your photos`),
      h('div', { class: 'ph-cards' }, withPhotos.map(card)),
      without.length ? h('h2', { class: 'ph-sec' }, 'Not in any photos yet') : null,
      without.length ? h('div', { class: 'ph-cards small' }, without.map(card)) : null,
      h('p', { class: 'ph-hint' }, 'People come from Contacts. Drop photos on someone to say they are in them.'));
  }

  placesList() {
    const m = new Map();
    for (const n of this.photos()) {
      const city = placeCity(n.props?.place);
      if (!city) continue;
      const k = norm(city);
      const e = m.get(k) || { name: city, photos: [], spots: new Set() };
      e.photos.push(n);
      e.spots.add(n.props.place);
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.photos.length - a.photos.length || a.name.localeCompare(b.name));
  }
  renderPlaces() {
    const list = this.placesList();
    const pinned = list.map(e => ({ ...e, xy: coordsFor(e.name) && project(coordsFor(e.name)) })).filter(e => e.xy);
    const ns = 'http://www.w3.org/2000/svg';
    const map = document.createElementNS(ns, 'svg');
    map.setAttribute('viewBox', `0 0 ${MAP_W} ${MAP_H}`);
    map.setAttribute('class', 'ph-map');
    map.innerHTML = `<rect width="${MAP_W}" height="${MAP_H}" class="sea"/><path d="${landPaths()}" class="land"/>`;
    for (const e of pinned) {
      const g = document.createElementNS(ns, 'g');
      g.setAttribute('class', 'pin');
      g.setAttribute('transform', `translate(${e.xy[0].toFixed(1)} ${e.xy[1].toFixed(1)})`);
      const r = 8 + Math.min(7, e.photos.length);
      g.innerHTML = `<circle r="${r}"/><text y="4" text-anchor="middle">${e.photos.length}</text><text class="lbl" x="${r + 5}" y="4" text-anchor="start"></text>`;
      g.querySelector('.lbl').textContent = e.name;
      g.addEventListener('click', ev => this.go({ v: 'place', name: e.name }, ev.altKey));
      map.append(g);
    }
    const card = e => {
      const cover = e.photos.slice().sort((a, b) => (+b.props?.rating || 0) - (+a.props?.rating || 0))[0];
      const img = h('img', { src: vfs.imageURL(cover) || BLANK, alt: '', draggable: false, dataset: { photo: cover.id } });
      this.styleImg(img, cover);
      const el = h('button', { class: 'ph-card ph-place' }, h('span', { class: 'ph-cover' }, img),
        h('span', { class: 'ph-card-name' }, e.name), h('span', { class: 'ph-card-sub' }, plural(e.photos.length, 'photo') + (e.spots.size > 1 ? ` · ${e.spots.size} places` : '')));
      el.addEventListener('click', ev => this.go({ v: 'place', name: e.name }, ev.altKey));
      return el;
    };
    this.content.replaceChildren(
      this.header('Places', `${plural(list.length, 'place')} · from each photo’s place property`),
      h('div', { class: 'ph-places-body' },
        h('div', { class: 'ph-map-wrap' }, map),
        list.length ? h('div', { class: 'ph-cards places' }, list.map(card)) : h('div', { class: 'ph-empty' }, icon('map-pin', 40, 1.2), h('div', null, 'No places yet'), h('small', null, 'Give a photo a place in the inspector'))));
  }

  syncSel(emit = true) {
    this.content.querySelectorAll('.ph-tile').forEach(el => el.classList.toggle('sel', this.sel.has(el.dataset.id)));
    if (emit) this.emitSel();
  }
  emitSel() { this.ctx.emit('selectionchange', { ids: [...this.sel], view: this.view }); }

  // ------------------------------------------------------------------------- rubber band
  rubberBand(e) {
    if (e.button !== 0 || e.target.closest('.ph-tile, button, .ph-big, .ph-map')) return;
    if (this.view.v === 'photo' || this.view.v === 'people' || this.view.v === 'places') return;
    const add = modDown(e) || e.shiftKey;
    const base = add ? new Set(this.sel) : new Set();
    const c = this.content, box = c.getBoundingClientRect();
    const ox = e.clientX - box.left + c.scrollLeft, oy = e.clientY - box.top + c.scrollTop;
    const items = [...c.querySelectorAll('.ph-tile')];
    let band = null;
    const move = ev => {
      const x = ev.clientX - box.left + c.scrollLeft, y = ev.clientY - box.top + c.scrollTop;
      if (!band) { if (Math.hypot(x - ox, y - oy) < 4) return; band = h('div', { class: 'f-band' }); c.append(band); }
      const l = Math.min(x, ox), t = Math.min(y, oy), w = Math.abs(x - ox), hh = Math.abs(y - oy);
      Object.assign(band.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
      const r = { l: l - c.scrollLeft + box.left, t: t - c.scrollTop + box.top };
      r.r = r.l + w; r.b = r.t + hh;
      const next = new Set(base);
      for (const it of items) { const b = it.getBoundingClientRect(); if (b.right > r.l && b.left < r.r && b.bottom > r.t && b.top < r.b) next.add(it.dataset.id); }
      this.sel = next;
      this.syncSel(false);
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
    c.focus({ preventScroll: true });
  }

  onKey(e) {
    const v = this.view;
    if (v.v === 'photo') {
      if (e.key === 'ArrowLeft') { e.preventDefault(); this.step(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); this.step(1); }
      else if (e.key === 'Escape') { e.preventDefault(); this.hi > 0 ? this.back() : this.replace(v.ctx || { v: 'library' }); }
      else if (e.key === 'Delete' || (e.key === 'Backspace' && modDown(e))) { e.preventDefault(); this.deletePhotos(this.selected()); }
      return;
    }
    if (e.key === 'Escape' && this.sel.size) { this.sel.clear(); this.syncSel(); return; }
    if (e.key === 'Escape' && this.hi > 0) { this.back(); return; }
    if (e.key === 'Enter') { e.preventDefault(); const s = this.selected(); if (s.length) this.openPhoto(s[0], e.altKey); return; }
    if (e.key === 'Delete' || (e.key === 'Backspace' && modDown(e))) { e.preventDefault(); this.deletePhotos(this.selected()); return; }
    const arrows = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 };
    if (e.key in arrows && !modDown(e) && this.cur.length) {
      e.preventDefault();
      const ids = this.cur.map(x => x.id);
      let step = arrows[e.key];
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const grid = this.content.querySelector('.ph-grid');
        step *= grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
      }
      const i = this.anchor && ids.includes(this.anchor) ? ids.indexOf(this.anchor) : -1;
      const next = ids[Math.max(0, Math.min(ids.length - 1, i < 0 ? 0 : i + step))];
      this.sel = new Set([next]); this.anchor = next;
      this.syncSel();
      this.content.querySelector(`.ph-tile[data-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }

  // ---------------------------------------------------------------------------- commands
  imagesOf(p) {
    if (p?.type !== 'file') return [];
    return (p.ids?.length ? p.ids : [p.id]).map(id => vfs.get(id)).filter(isPhoto);
  }
  setQuery(v) {
    this.q = v;
    if (['people', 'places', 'photo'].includes(this.view.v)) { this.replace({ v: 'library' }); return; }
    this.render();
    this.emitSel();
  }
  setSize(s) { this.size = s; save('photos-size', s); this.render(); this.ctx.refresh(); this.ctx.persist(); }
  setSort(s) { this.sort = s; this.tiles.clear(); this.render(); this.ctx.refresh(); this.ctx.persist(); }

  setLiked(list, liked) {
    const undo = keepProps(list.map(n => n.id));
    list.forEach(n => vfs.setProp(n.id, 'liked', liked ? true : null));
    if (list.length > 1) toast(liked ? `Liked ${plural(list.length, 'photo')}` : `Unliked ${plural(list.length, 'photo')}`, { undo });
  }
  setRating(list, r) {
    const undo = keepProps(list.map(n => n.id));
    list.forEach(n => vfs.setProp(n.id, 'rating', r || null));
    if (list.length > 1) toast(r ? `Rated ${plural(list.length, 'photo')} ${'★'.repeat(r)}` : 'Cleared the rating', { undo });
  }
  /** Add photos to an album: the same as dropping them on the smart folder (vfs.applyQueryProps). */
  addToAlbum(list, a, { quiet = false } = {}) {
    const ok = list.filter(n => !inAlbum(n, a) && vfs.accepts(a.id, { type: 'file', id: n.id }));
    if (!ok.length) { if (!quiet) toast(list.every(n => inAlbum(n, a)) ? `Already in “${a.name}”` : `“${a.name}” is a smart album: it decides by itself`); return 0; }
    const undo = keepProps(ok.map(n => n.id));
    ok.forEach(n => vfs.applyQueryProps(n.id, a.meta.query));
    if (!quiet) toast(`Added ${plural(ok.length, 'photo')} to “${a.name}”`, { undo });
    return ok.length;
  }
  removeFromAlbum(list, a) {
    const name = albumName(a);
    if (!name) return;
    const hit = list.filter(n => has(n.props?.album, name));
    if (!hit.length) return;
    const undo = keepProps(hit.map(n => n.id));
    hit.forEach(n => { const rest = listOf(n.props.album).filter(x => norm(x) !== norm(name)); vfs.setProp(n.id, 'album', rest.length ? rest : null); });
    toast(`Removed ${plural(hit.length, 'photo')} from “${a.name}”`, { undo });
  }
  addPerson(list, name) {
    const hit = list.filter(n => !has(n.props?.people, name));
    if (!hit.length) return;
    const undo = keepProps(hit.map(n => n.id));
    hit.forEach(n => vfs.setProp(n.id, 'people', [...listOf(n.props?.people), name]));
    toast(`${name} is in ${plural(hit.length, 'photo')}`, { undo });
  }
  removePerson(list, name) {
    const hit = list.filter(n => has(n.props?.people, name));
    if (!hit.length) return;
    const undo = keepProps(hit.map(n => n.id));
    hit.forEach(n => { const rest = listOf(n.props.people).filter(x => norm(x) !== norm(name)); vfs.setProp(n.id, 'people', rest.length ? rest : null); });
    if (list.length > 1) toast(`Removed ${name} from ${plural(hit.length, 'photo')}`, { undo });
  }
  async setPlace(list) {
    const common = list.every(n => n.props?.place === list[0].props?.place) ? list[0].props?.place || '' : '';
    const v = await this.ctx.prompt({ title: 'Set Place', message: `Where ${list.length === 1 ? 'was this photo' : `were these ${list.length} photos`} taken? The last part is the city they are grouped by, e.g. “Alfama, Lisbon”.`, value: common, placeholder: 'Place, City', ok: 'Set Place' });
    if (v == null) return;
    const undo = keepProps(list.map(n => n.id));
    list.forEach(n => vfs.setProp(n.id, 'place', v));
    toast(`Set the place of ${plural(list.length, 'photo')}`, { undo });
  }
  async deletePhotos(list) {
    if (!list.length) return;
    const ok = await this.ctx.confirm({ title: list.length === 1 ? `Delete “${titleOf(list[0])}”?` : `Delete ${list.length} photos?`, message: 'The picture files are deleted from Home. This can’t be undone.', ok: 'Delete', danger: true });
    if (!ok) return;
    if (this.view.v === 'photo' && list.some(n => n.id === this.view.id)) { const ctxView = this.view.ctx || { v: 'library' }; this.hi > 0 ? this.back() : this.replace(ctxView); }
    list.forEach(n => vfs.remove(n.id));
    this.sel.clear();
    this.emitSel();
  }
  async renamePhoto(n) {
    const v = await this.ctx.prompt({ title: 'Rename', message: 'The file’s name in Home/' + vfs.pathOf(n.parent).slice(1) + '.', value: n.name, ok: 'Rename' });
    if (v) vfs.rename(n.id, v);
  }
  duplicate(n) {
    const c = vfs.copy(n.id);
    if (c) toast(`Duplicated “${n.name}”`, { undo: () => vfs.remove(c.id) });
  }

  async newAlbum(list = this.selected(), { open = true } = {}) {
    const name = await this.ctx.prompt({ title: 'New Album', message: list.length ? `A new album with the ${plural(list.length, 'selected photo')}. Albums are smart folders in Pictures/Albums: a photo is in one when its album property says so.` : 'Albums are smart folders in Pictures/Albums: a photo is in one when its album property says so.', value: 'Untitled Album', ok: 'Create' });
    if (!name) return null;
    const dir = albumsFolder();
    if (!dir) return null;
    const a = vfs.createSmartFolder(dir.id, name, albumQuery(name));
    list.forEach(n => vfs.applyQueryProps(n.id, a.meta.query));
    if (open) this.go({ v: 'album', id: a.id }, true);
    else toast(`Added ${plural(list.length, 'photo')} to the new album “${a.name}”`);
    return a;
  }
  async newSmartAlbum() {
    const q = await this.ctx.prompt({ title: 'New Smart Album', message: 'A smart album shows every photo that matches a search, live. For example: rating>=4 place:Lisbon, people:Maya, is:liked.', value: 'rating>=4', ok: 'Next' });
    if (!q) return;
    const name = await this.ctx.prompt({ title: 'New Smart Album', message: `Name the album for “${q}”.`, value: q, ok: 'Create' });
    if (!name) return;
    const a = vfs.createSmartFolder(albumsFolder().id, name, q);
    this.go({ v: 'album', id: a.id }, true);
  }
  async renameAlbum(a, name) {
    if (name == null) name = await this.ctx.prompt({ title: 'Rename Album', message: albumName(a) ? 'The photos’ album property is renamed too.' : '', value: a.name, ok: 'Rename' });
    name = (name || '').trim();
    if (!name || name === a.name) return;
    const old = albumName(a);
    if (old) {
      for (const n of this.photos()) if (has(n.props?.album, old)) vfs.setProp(n.id, 'album', listOf(n.props.album).map(x => (norm(x) === norm(old) ? name : x)));
      vfs.update(a.id, { meta: { ...a.meta, query: albumQuery(name) } });
    }
    vfs.rename(a.id, name);
  }
  setAlbumQuery(a, q) {
    q = (q || '').trim();
    if (!q || q === a.meta.query) return;
    vfs.update(a.id, { meta: { ...a.meta, query: q } });
  }
  deleteAlbums(list) {
    if (!list.length) return;
    const saved = list.map(a => ({ name: a.name, meta: { ...a.meta }, parent: a.parent, members: this.photos().filter(n => inAlbum(n, a)) }));
    const touched = [...new Set(saved.flatMap(s => (albumName(s) ? s.members.map(n => n.id) : [])))];
    void touched;
    const ids = [...new Set(saved.flatMap(s => s.members.map(n => n.id)))];
    const undoProps = keepProps(ids);
    for (const s of saved) {
      const name = albumName(s);
      if (name) s.members.forEach(n => { const cur = vfs.get(n.id); const rest = listOf(cur?.props?.album).filter(x => norm(x) !== norm(name)); vfs.setProp(n.id, 'album', rest.length ? rest : null); });
    }
    if (list.some(a => this.view.v === 'album' && this.view.id === a.id)) this.replace({ v: 'library' });
    list.forEach(a => vfs.remove(a.id));
    this.albumSel.clear();
    toast(list.length === 1 ? `Deleted the album “${list[0].name}”. Its photos stay in the Library.` : `Deleted ${list.length} albums. Their photos stay in the Library.`, { undo: () => {
      saved.forEach(s => vfs.create(vfs.get(s.parent) ? s.parent : albumsFolder().id, s.name, { type: 'dir', meta: s.meta }));
      undoProps();
    } });
  }

  importPick() {
    const inp = h('input', { type: 'file', multiple: true, accept: 'image/*', style: { display: 'none' } });
    inp.addEventListener('change', () => { this.importFiles([...inp.files]); inp.remove(); });
    document.body.append(inp);
    inp.click();
  }
  async importFiles(files) {
    const imgs = files.filter(f => /^image\//.test(f.type));
    if (!imgs.length) { toast('Only pictures can be imported'); return; }
    const dir = importsFolder();
    const made = [];
    for (const f of imgs) {
      const info = await readPhoto(f);
      if (!info) continue;
      made.push(vfs.create(dir.id, f.name || 'Photo.jpg', { kind: 'image', blob: f, meta: { width: info.width, height: info.height }, props: { taken: info.taken } }));
    }
    if (!made.length) { toast('These pictures can’t be shown'); return; }
    const v = this.view;
    const a = v.v === 'album' ? vfs.get(v.id) : null;
    if (a && albumName(a)) made.forEach(n => vfs.applyQueryProps(n.id, a.meta.query));
    else if (v.v === 'person') made.forEach(n => vfs.setProp(n.id, 'people', [v.name]));
    else if (v.v === 'favs') made.forEach(n => vfs.setProp(n.id, 'liked', true));
    else if (v.v !== 'library') this.replace({ v: 'library' });
    this.q = '';
    this.sel = new Set(made.map(n => n.id));
    toast(`Imported ${plural(made.length, 'photo')} into Pictures/Imports`, { undo: () => made.forEach(n => vfs.remove(n.id)) });
    this.schedule();
  }

  // ----------------------------------------------------------------------- edits (Preview's)
  setAdj(list, patch, commit = true) {
    for (const n of list) {
      n.meta = { ...(n.meta || {}), adjust: { ...adjOf(n), ...patch } };
      this.content.querySelectorAll(`.ph-tile[data-id="${CSS.escape(n.id)}"] img, img[data-photo="${CSS.escape(n.id)}"]`).forEach(img => this.styleImg(img, n));
      if (commit) vfs.update(n.id, { meta: n.meta });
    }
    if (this.view.v === 'photo') this.fit();
    this.ctx.refresh();
  }

  // ------------------------------------------------------------------------------ drops
  acceptsDrop(p) {
    const list = this.imagesOf(p), v = this.view;
    if (!list.length) return false;
    if (v.v === 'album') { const a = vfs.get(v.id); return !!a && list.some(n => !inAlbum(n, a) && vfs.accepts(a.id, { type: 'file', id: n.id })); }
    if (v.v === 'person') return list.some(n => !has(n.props?.people, v.name));
    if (v.v === 'favs') return list.some(n => !n.props?.liked);
    return false;
  }
  onDrop(p) {
    const list = this.imagesOf(p), v = this.view;
    if (v.v === 'album') { const a = vfs.get(v.id); if (a) this.addToAlbum(list, a); }
    else if (v.v === 'person') this.addPerson(list, v.name);
    else if (v.v === 'favs') this.setLiked(list.filter(n => !n.props?.liked), true);
  }
  /** Inspector list items can't take drops declaratively: wire the album rows after a render. */
  wireDrops(albumList) {
    requestAnimationFrame(() => {
      const rows = document.querySelectorAll('#panel .ph-albums .li');
      rows.forEach((el, i) => {
        const a = albumList[i];
        if (!a) return;
        dnd.register(el, { accepts: p => { const l = this.imagesOf(p); return l.length > 0 && l.some(n => !inAlbum(n, a) && vfs.accepts(a.id, { type: 'file', id: n.id })); }, onDrop: p => this.addToAlbum(this.imagesOf(p), a) });
      });
      const fav = document.querySelectorAll('#panel .ph-nav .li')[1];
      if (fav) dnd.register(fav, { accepts: p => this.imagesOf(p).some(n => !n.props?.liked), onDrop: p => this.setLiked(this.imagesOf(p).filter(n => !n.props?.liked), true) });
    });
  }

  // ------------------------------------------------------------------------------ menus
  albumPicker(list) {
    const all = albums();
    showMenu(atPt(), [
      { header: 'Add to Album' },
      ...all.filter(a => albumName(a)).map(a => ({ label: a.name, icon: 'image', checked: list.every(n => inAlbum(n, a)), action: () => this.addToAlbum(list, a) })),
      '-',
      { label: 'New Album…', icon: 'plus', action: () => this.newAlbum(list, { open: false }) },
    ]);
  }
  personPicker(list) {
    const known = sortedContacts();
    const extra = this.peopleList().filter(e => !e.contact).map(e => ({ name: e.name }));
    showMenu(atPt(), [
      { header: 'Who is in the photo?' },
      ...[...known, ...extra].map(c => {
        const on = list.every(n => has(n.props?.people, c.name));
        return { label: c.name, color: colorFor(c.id || c.name), checked: on, action: () => (on ? this.removePerson(list, c.name) : this.addPerson(list, c.name)) };
      }),
      '-',
      { label: 'Someone Else…', icon: 'user-plus', action: async () => { const v = await this.ctx.prompt({ title: 'Add Person', message: 'Their name, as it should appear in People.', ok: 'Add' }); if (v) this.addPerson(list, v); } },
    ]);
  }
  albumMenu(a) {
    const sel = this.albumSel.has(a.id) && this.albumSel.size > 1 ? albums().filter(x => this.albumSel.has(x.id)) : null;
    if (sel) return [{ header: `${sel.length} Albums` }, { label: 'Open in New Windows', icon: 'plus', action: () => sel.forEach(x => this.go({ v: 'album', id: x.id }, true)) }, '-', { label: `Delete ${sel.length} Albums`, icon: 'trash', danger: true, action: () => this.deleteAlbums(sel) }];
    const photos = this.selected();
    return [
      { label: 'Open', icon: 'external', action: () => this.go({ v: 'album', id: a.id }) },
      { label: 'Open in New Window', icon: 'plus', action: () => this.go({ v: 'album', id: a.id }, true) },
      photos.length && albumName(a) ? { label: `Add ${plural(photos.length, 'Selected Photo')}`, icon: 'image', action: () => this.addToAlbum(photos, a) } : null,
      '-',
      { label: 'Rename…', icon: 'pencil', action: () => this.renameAlbum(a) },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(a.id) },
      '-',
      { label: 'Delete Album', icon: 'trash', danger: true, action: () => this.deleteAlbums([a]) },
    ].filter(Boolean);
  }
  currentAlbum() { const v = this.view; const a = v.v === 'album' ? vfs.get(v.id) : null; return a && vfs.isSmart(a) ? a : null; }

  photoItems(list) {
    const n = list[0], one = list.length === 1;
    const liked = list.every(x => x.props?.liked);
    const a = this.currentAlbum();
    const person = this.view.v === 'person' ? this.view.name : null;
    return [
      one ? { label: 'Open', icon: 'image', action: () => this.openPhoto(n) } : null,
      one ? { label: 'Open in New Window', icon: 'plus', action: () => this.openPhoto(n, true) } : null,
      one ? { label: 'Open With Preview', icon: 'external', action: () => this.ctx.open('viewer', { id: n.id }) } : null,
      one ? '-' : null,
      { label: liked ? 'Unlike' : 'Like', icon: 'heart', action: () => this.setLiked(list, !liked) },
      { label: 'Add to Album', icon: 'plus', action: () => this.albumPicker(list) },
      { label: 'Add Person', icon: 'user-plus', action: () => this.personPicker(list) },
      { label: 'Set Place…', icon: 'map-pin', action: () => this.setPlace(list) },
      a && albumName(a) ? { label: 'Remove from Album', icon: 'minus', action: () => this.removeFromAlbum(list, a) } : null,
      person ? { label: `Remove ${person}`, icon: 'minus', action: () => this.removePerson(list, person) } : null,
      '-',
      one ? { label: 'Rename…', icon: 'pencil', action: () => this.renamePhoto(n) } : null,
      one ? { label: 'Duplicate', icon: 'copy', action: () => this.duplicate(n) } : null,
      one ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) } : null,
      one ? '-' : null,
      { label: 'Delete…', icon: 'trash', danger: true, action: () => this.deletePhotos(list) },
    ].filter(Boolean);
  }

  getContextMenu(e) {
    const tile = e.target.closest('.ph-tile');
    if (tile) {
      const id = tile.dataset.id;
      if (!this.sel.has(id)) { this.sel = new Set([id]); this.anchor = id; this.syncSel(); }
      const list = this.selected();
      return list.length ? [list.length > 1 ? { header: `${list.length} Photos` } : null, ...this.photoItems(list)].filter(Boolean) : null;
    }
    if (this.view.v === 'photo' && e.target.closest('.ph-big, .ph-stage')) {
      const n = vfs.get(this.view.id);
      if (!n) return null;
      return [...this.photoItems([n]), '-', { label: 'Rotate Left', icon: 'rotate-ccw', action: () => this.setAdj([n], { rotate: (adjOf(n).rotate + 270) % 360 }) }, { label: 'Rotate Right', icon: 'rotate-cw', action: () => this.setAdj([n], { rotate: (adjOf(n).rotate + 90) % 360 }) }, { label: 'Back', icon: 'arrow-left', action: () => this.back(), disabled: this.hi === 0 }];
    }
    const person = e.target.closest('.ph-person');
    if (person) { const name = person.dataset.person; return [{ label: 'Open', icon: 'user', action: () => this.go({ v: 'person', name }) }, { label: 'Open in New Window', icon: 'plus', action: () => this.go({ v: 'person', name }, true) }]; }
    const a = this.currentAlbum();
    return [
      { label: 'Import…', icon: 'download', action: () => this.importPick() },
      { label: 'New Album…', icon: 'plus', action: () => this.newAlbum([]) },
      this.cur.length && this.view.v !== 'photo' ? { label: 'Select All', action: () => { this.sel = new Set(this.cur.map(x => x.id)); this.syncSel(); } } : null,
      a ? '-' : null,
      a ? { label: 'Show Album in Files', icon: 'folder', action: () => this.ctx.reveal(a.id) } : null,
      '-',
      { header: 'Thumbnails' },
      ...Object.entries(SIZES).map(([k, l]) => ({ label: l, checked: this.size === k, action: () => this.setSize(k) })),
      { header: 'Sort by' },
      ...SORTS.map(([k, l]) => ({ label: l, checked: this.sort === k, action: () => this.setSort(k) })),
      this.hi > 0 ? '-' : null,
      this.hi > 0 ? { label: 'Back', icon: 'arrow-left', action: () => this.back() } : null,
    ].filter(Boolean);
  }

  getMenu() {
    const sel = this.selected(), k = sel.length, n = sel[0];
    const go = view => () => this.go(view);
    const liked = k > 0 && sel.every(x => x.props?.liked);
    return [
      { title: 'File', items: [
        { label: 'New Album…', icon: 'plus', shortcut: 'Alt+N', action: () => this.newAlbum() },
        { label: 'New Smart Album…', icon: 'search', action: () => this.newSmartAlbum() },
        { label: 'Import…', icon: 'download', shortcut: 'Alt+I', action: () => this.importPick() },
        '-',
        { label: 'Open in New Window', icon: 'plus', disabled: k !== 1 && this.view.v === 'photo', action: () => (k === 1 && this.view.v !== 'photo' ? this.openPhoto(n, true) : this.go(this.view, true)) },
        '-',
        { label: 'Rename…', icon: 'pencil', disabled: k !== 1, action: () => this.renamePhoto(n) },
        { label: 'Duplicate', icon: 'copy', disabled: k !== 1, action: () => this.duplicate(n) },
        { label: 'Show in Files', icon: 'folder', disabled: k !== 1 && !this.currentAlbum(), action: () => this.ctx.reveal(k === 1 ? n.id : this.currentAlbum().id) },
        '-',
        { label: 'Delete…', icon: 'trash', danger: true, shortcut: 'Mod+Backspace', disabled: !k, action: () => this.deletePhotos(sel) },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', disabled: this.view.v === 'photo' || !this.cur.length, action: () => { this.sel = new Set(this.cur.map(x => x.id)); this.syncSel(); } },
        { label: 'Select None', disabled: !this.sel.size, action: () => { this.sel.clear(); this.syncSel(); } },
        '-',
        { label: liked ? 'Unlike' : 'Like', icon: 'heart', disabled: !k, action: () => this.setLiked(sel, !liked) },
        { label: 'Set Place…', icon: 'map-pin', disabled: !k, action: () => this.setPlace(sel) },
        '-',
        { label: 'Rotate Left', icon: 'rotate-ccw', disabled: !k, action: () => sel.forEach(x => this.setAdj([x], { rotate: (adjOf(x).rotate + 270) % 360 })) },
        { label: 'Rotate Right', icon: 'rotate-cw', disabled: !k, action: () => sel.forEach(x => this.setAdj([x], { rotate: (adjOf(x).rotate + 90) % 360 })) },
      ] },
      { title: 'View', items: [
        ...Object.entries(SIZES).map(([key, l], i) => ({ label: `${l} Thumbnails`, checked: this.size === key, shortcut: `Alt+${i + 1}`, action: () => this.setSize(key) })),
        '-', { header: 'Sort by' },
        ...SORTS.map(([key, l]) => ({ label: l, checked: this.sort === key, action: () => this.setSort(key) })),
      ] },
      { title: 'Go', items: [
        { label: 'Back', icon: 'arrow-left', shortcut: 'Mod+[', disabled: this.hi === 0, action: () => this.back() },
        { label: 'Forward', icon: 'arrow-right', shortcut: 'Mod+]', disabled: this.hi >= this.hist.length - 1, action: () => this.forward() },
        { label: 'Previous Photo', icon: 'chevron-left', disabled: this.view.v !== 'photo', action: () => this.step(-1) },
        { label: 'Next Photo', icon: 'chevron-right', disabled: this.view.v !== 'photo', action: () => this.step(1) },
        '-',
        { label: 'Library', icon: 'image', action: go({ v: 'library' }) },
        { label: 'Favourites', icon: 'heart', action: go({ v: 'favs' }) },
        { label: 'People', icon: 'users', action: go({ v: 'people' }) },
        { label: 'Places', icon: 'map-pin', action: go({ v: 'places' }) },
        { header: 'Albums' },
        ...albums().map(a => ({ label: a.name, icon: albumName(a) ? 'image' : 'search', action: go({ v: 'album', id: a.id }) })),
      ] },
    ];
  }

  // -------------------------------------------------------------------------- inspector
  getInspector() {
    const v = this.view;
    const photos = this.photos();
    const all = albums();
    const sel = this.selected();
    const navTo = (view, e) => this.go(view, e?.altKey);
    const sections = [{
      title: 'Browse', action: { icon: 'plus', title: 'New Album (Alt+N)', action: () => this.newAlbum() }, fields: [
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search photos', onInput: q => this.setQuery(q) },
        { type: 'list', id: 'nav', className: 'ph-nav', items: [
          { id: 'library', label: 'Library', icon: 'image', badge: photos.length, active: v.v === 'library', action: e => navTo({ v: 'library' }, e) },
          { id: 'favs', label: 'Favourites', icon: 'heart', badge: photos.filter(n => n.props?.liked).length, active: v.v === 'favs', action: e => navTo({ v: 'favs' }, e) },
          { id: 'people', label: 'People', icon: 'users', active: v.v === 'people' || v.v === 'person', action: e => navTo({ v: 'people' }, e) },
          { id: 'places', label: 'Places', icon: 'map-pin', active: v.v === 'places' || v.v === 'place', action: e => navTo({ v: 'places' }, e) },
        ] },
        { type: 'list', id: 'albums', label: 'Albums', className: 'ph-albums', multi: true, empty: 'No albums yet',
          onSelectMany: ids => { this.albumSel = new Set(ids); this.ctx.refresh(); },
          items: all.map(a => ({ id: a.id, label: a.name, icon: albumName(a) ? 'image' : 'search', badge: photos.filter(n => inAlbum(n, a)).length,
            active: this.albumSel.size > 1 ? this.albumSel.has(a.id) : v.v === 'album' && v.id === a.id,
            menu: () => this.albumMenu(a), action: e => { this.albumSel = new Set([a.id]); navTo({ v: 'album', id: a.id }, e); } })) },
        { type: 'buttons', id: 'imp', grow: true, buttons: [{ label: 'Import…', icon: 'download', title: 'Import pictures from your computer into Pictures/Imports', action: () => this.importPick() }] },
        { type: 'note', id: 'hint', text: 'Alt-click opens in a new window. Drop photos on an album to add them.' },
      ] }];
    this.wireDrops(all);

    if (sel.length === 1) sections.push(this.photoSection(sel[0]));
    else if (sel.length > 1) sections.push(this.multiSection(sel));

    if (sel.length === 1) {
      const n = sel[0], { w, h: hh } = vfs.imageSize(n), a = adjOf(n);
      sections.push({ title: 'Info', collapsed: true, fields: [
        { type: 'info', id: 'info', rows: [['Dimensions', `${w} × ${hh}`], ['Size', formatBytes(vfs.size(n.id))], ['Taken', formatDate(takenOf(n))], ['File', n.name], ['Where', vfs.pathOf(n.parent)]] },
        { type: 'buttons', id: 'infobtn', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) }, { label: 'Open With Preview', icon: 'external', action: () => this.ctx.open('viewer', { id: n.id }) }] },
      ] });
      sections.push({ title: 'Edit', collapsed: true, fields: [
        { type: 'slider', id: 'b', label: 'Brightness', min: 0, max: 200, value: a.brightness, default: 100, unit: '%', onInput: x => this.setAdj([n], { brightness: x }, false), onChange: x => this.setAdj([n], { brightness: x }) },
        { type: 'slider', id: 'c', label: 'Contrast', min: 0, max: 200, value: a.contrast, default: 100, unit: '%', onInput: x => this.setAdj([n], { contrast: x }, false), onChange: x => this.setAdj([n], { contrast: x }) },
        { type: 'slider', id: 's', label: 'Saturation', min: 0, max: 200, value: a.saturate, default: 100, unit: '%', onInput: x => this.setAdj([n], { saturate: x }, false), onChange: x => this.setAdj([n], { saturate: x }) },
        { type: 'slider', id: 'h', label: 'Hue', min: -180, max: 180, value: a.hue, default: 0, unit: '°', onInput: x => this.setAdj([n], { hue: x }, false), onChange: x => this.setAdj([n], { hue: x }) },
        { type: 'buttons', id: 'rot', buttons: [
          { icon: 'rotate-ccw', title: 'Rotate Left', action: () => this.setAdj([n], { rotate: (a.rotate + 270) % 360 }) },
          { icon: 'rotate-cw', title: 'Rotate Right', action: () => this.setAdj([n], { rotate: (a.rotate + 90) % 360 }) },
          { icon: 'flip-h', title: 'Flip', active: a.flip, action: () => this.setAdj([n], { flip: !a.flip }) },
        ] },
        { type: 'buttons', id: 'reset', grow: true, buttons: [{ label: 'Revert to Original', icon: 'history', disabled: JSON.stringify(a) === JSON.stringify(ADJ), action: () => this.setAdj([n], { ...ADJ }) }] },
        { type: 'note', id: 'editnote', text: 'Edits are kept with the file, so Preview shows them too. Double-click a slider to reset it.' },
      ] });
    }

    const a = this.currentAlbum();
    if (a) {
      const plain = albumName(a);
      sections.push({ title: 'Album', collapsed: true, fields: [
        { type: 'text', id: 'aname', label: 'Name', value: a.name, onChange: x => this.renameAlbum(a, x) },
        { type: 'text', id: 'aq', label: 'Finds', icon: 'search', value: a.meta.query, onChange: x => this.setAlbumQuery(a, x) },
        { type: 'note', id: 'anote', text: plain ? `A smart folder in Pictures/Albums: it shows every picture whose album property includes “${plain}”. Adding a photo sets that property.` : 'A smart album: it shows every photo that matches the search, live.' },
        { type: 'buttons', id: 'abtn', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(a.id) }] },
      ] });
    }
    sections.push({ title: 'View Options', collapsed: true, fields: [
      { type: 'segmented', id: 'size', label: 'Thumbnails', value: this.size, options: Object.entries(SIZES).map(([value, label]) => ({ value, label })), onChange: s => this.setSize(s) },
      { type: 'select', id: 'sort', label: 'Sort by', value: this.sort, options: SORTS.map(([value, label]) => ({ value, label })), onChange: s => this.setSort(s) },
    ] });
    return { scope: 'photos', sections };
  }

  photoSection(n) {
    const p = n.props || {};
    const liked = !!p.liked, r = +p.rating || 0;
    const member = albums().filter(a => inAlbum(n, a));
    const people = listOf(p.people);
    const contacts = sortedContacts();
    return { title: 'Photo', fields: [
      this.view.v !== 'photo' ? { type: 'preview', id: 'pv', src: vfs.imageURL(n) || undefined, icon: 'image', style: filterOf(adjOf(n)) ? `filter:${filterOf(adjOf(n))}` : null } : null,
      { type: 'text', id: 'title', label: 'Title', value: p.title || '', placeholder: n.name.replace(/\.\w+$/, ''), onChange: x => vfs.setProp(n.id, 'title', x.trim() || null) },
      { type: 'textarea', id: 'caption', label: 'Caption', rows: 2, value: p.caption || '', placeholder: 'Add a caption', onChange: x => vfs.setProp(n.id, 'caption', x.trim() || null) },
      { type: 'buttons', id: 'like', className: 'ph-like', buttons: [{ icon: 'heart', label: 'Like', title: liked ? 'Unlike' : 'Like', active: liked, action: () => this.setLiked([n], !liked) }] },
      { type: 'buttons', id: 'rating', label: 'Rating', className: 'f-rating', buttons: [1, 2, 3, 4, 5].map(i => ({ icon: 'star', title: `${i} star${i > 1 ? 's' : ''}`, active: i <= r, action: () => this.setRating([n], i === r ? null : i) })) },
      { type: 'list', id: 'inalb', label: 'Albums', empty: 'In no album', items: member.map(a => ({ id: a.id, label: a.name, icon: albumName(a) ? 'image' : 'search',
        action: e => this.go({ v: 'album', id: a.id }, e.altKey), menu: () => this.albumMenu(a),
        actions: albumName(a) ? [{ icon: 'x', title: 'Remove from Album', action: () => this.removeFromAlbum([n], a) }] : [] })) },
      { type: 'buttons', id: 'addalb', grow: true, buttons: [{ label: 'Add to Album', icon: 'plus', action: () => this.albumPicker([n]) }] },
      { type: 'list', id: 'ppl', label: 'People', empty: 'Nobody yet', avatarSize: 22, items: people.map(name => {
        const c = contacts.find(x => norm(x.name) === norm(name));
        return { id: name, label: name, avatar: avatarOf(name, c?.id), action: e => this.go({ v: 'person', name }, e.altKey),
          menu: [{ label: `Photos of ${name}`, icon: 'image', action: () => this.go({ v: 'person', name }) }, c ? { label: 'Open Contact', icon: 'contact', action: () => this.ctx.openNode(vfs.get(c.id)) } : null, '-', { label: 'Remove from Photo', icon: 'x', action: () => this.removePerson([n], name) }].filter(Boolean),
          actions: [{ icon: 'x', title: 'Remove from Photo', action: () => this.removePerson([n], name) }] };
      }) },
      { type: 'buttons', id: 'addppl', grow: true, buttons: [{ label: 'Add Person', icon: 'user-plus', action: () => this.personPicker([n]) }] },
      { type: 'text', id: 'place', label: 'Place', icon: 'map-pin', value: p.place || '', placeholder: 'Place, City', onChange: x => vfs.setProp(n.id, 'place', x.trim() || null) },
    ] };
  }

  multiSection(sel) {
    const liked = sel.every(n => n.props?.liked);
    const r0 = +sel[0].props?.rating || 0, r = sel.every(n => (+n.props?.rating || 0) === r0) ? r0 : 0;
    const a = this.currentAlbum();
    const person = this.view.v === 'person' ? this.view.name : null;
    return { title: `${sel.length} Selected`, fields: [
      { type: 'buttons', id: 'm1', className: 'ph-multi', buttons: [
        { label: 'Add to Album', icon: 'plus', action: () => this.albumPicker(sel) },
        { icon: 'heart', title: liked ? 'Unlike' : 'Like', active: liked, action: () => this.setLiked(sel, !liked) },
        { icon: 'trash', title: 'Delete…', danger: true, action: () => this.deletePhotos(sel) },
      ] },
      { type: 'buttons', id: 'mrate', label: 'Rating', className: 'f-rating', buttons: [1, 2, 3, 4, 5].map(i => ({ icon: 'star', title: `${i} star${i > 1 ? 's' : ''}`, active: i <= r, action: () => this.setRating(sel, i === r ? null : i) })) },
      { type: 'buttons', id: 'm2', grow: true, buttons: [{ label: 'Add Person', icon: 'user-plus', action: () => this.personPicker(sel) }, { label: 'Set Place…', icon: 'map-pin', action: () => this.setPlace(sel) }] },
      a && albumName(a) ? { type: 'buttons', id: 'm3', grow: true, buttons: [{ label: 'Remove from Album', icon: 'minus', action: () => this.removeFromAlbum(sel, a) }] } : null,
      person ? { type: 'buttons', id: 'm4', grow: true, buttons: [{ label: `Remove ${person}`, icon: 'minus', action: () => this.removePerson(sel, person) }] } : null,
      { type: 'note', id: 'mnote', text: 'Drag the selection onto an album, a person or another window.' },
    ] };
  }
}

export default {
  id: 'photos', name: 'Photos', icon: 'image', description: 'Albums, people and places — all made of file properties', keywords: 'photo picture album gallery images people places import',
  defaultSize: { w: 980, h: 680 },
  create: () => new Photos(),
};
