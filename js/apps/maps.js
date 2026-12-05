// Maps: places are documents. Every `.place` file (Home/Places; js/apps/lib/placefile.js) is a pin
// on a stylised, locally generated map (js/apps/lib/place-map.js); photos whose `place` and
// events whose `location` name a place show up around its pin. Drag to pan, wheel or pinch to
// zoom, Shift-drag to select pins with a rectangle. A pin drags out as its file (onto Calendar,
// Mail, a folder…). Everything else — search, the list, the selected place — is in the inspector.
import { h, toast, modDown, formatDate } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { icon } from '../core/icons.js';
import { dnd } from '../core/dnd.js';
import { nodesToPayload } from '../core/payload.js';
import { load, save } from '../core/storage.js';
import { settings } from '../core/settings.js';
import { PlaceMap, CITIES } from './lib/place-map.js';
import { FOLDER, CATEGORIES, catStyle, parsePlace, formatPlace, placeFileName, ensurePlaces, isPlace, allPlaces, readPlace, placeFor, refsAt } from './lib/placefile.js';

const prefs = Object.assign({ style: 'auto', photos: true, events: true, labels: true }, load('maps-prefs', {}));
const savePrefs = () => { save('maps-prefs', prefs); bus.emit('maps-prefs'); };
const fmtCoord = (lat, lon) => `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? 'E' : 'W'}`;

class Maps {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ensurePlaces();
    this.sel = new Set();
    this.q = '';
    this.placing = false;
    this.canvas = h('canvas', { class: 'mp-canvas' });
    this.pins = h('div', { class: 'mp-pins' });
    this.hint = h('div', { class: 'mp-hint' }, icon('map-pin', 14), 'Click the map to drop the new place · Esc cancels');
    this.root = h('div', { class: 'maps', tabIndex: 0 }, this.canvas, this.pins, this.hint);
    el.append(this.root);
    this.map = new PlaceMap(this.canvas, { onChange: () => this.placePins() });
    this.applyStyle();
    this.ro = new ResizeObserver(() => { const r = this.root.getBoundingClientRect(); this.map.resize(r.width, r.height); });
    this.ro.observe(this.root);
    this.bindPointer();
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.off = [
      bus.on('vfs', () => this.refresh()),
      bus.on('maps-prefs', () => { this.applyStyle(); this.refresh(); }),
      bus.on('settings', () => this.applyStyle()),
    ];
    this.refresh(false);
    const n = vfs.get(params.id);
    const r = this.root.getBoundingClientRect();
    this.map.resize(r.width || 800, r.height || 600);
    if (isPlace(n)) this.select(n.id, { fly: true, instant: true, z: 15 });
    else if (n && (n.kind === 'event' || n.kind === 'image')) { const p = placeFor(n.kind === 'event' ? vfs.props(n).location : vfs.props(n).place); if (p) this.select(p.id, { fly: true, instant: true, z: 15 }); }
    else if (params.view) { this.map.view = { ...params.view }; this.map.draw(); }
    else { const s = vfs.get('place-lumen') || this.places[0]; if (s) { const p = readPlace(s); this.map.flyTo(p.lat, p.lon, 14, true); } }
    this.emit();
  }
  unmount() { this.off.forEach(f => f()); this.ro.disconnect(); this.map.stopFly(); }
  focus() { this.root.focus({ preventScroll: true }); }
  serialize() { return { view: { ...this.map.view }, id: this.one?.id }; }
  document() { return this.one?.id || null; }
  selectedNodes() { return [...this.sel].filter(id => vfs.get(id)); }
  emit() { this.ctx.emit('selectionchange', { sel: [...this.sel], q: this.q, placing: this.placing }); }
  get one() { return this.sel.size === 1 ? vfs.get([...this.sel][0]) : null; }

  applyStyle() {
    const s = prefs.style === 'auto' ? (settings.resolvedTheme?.() === 'dark' ? 'night' : 'day') : prefs.style;
    this.map.setStyle(s);
    this.map.labels = prefs.labels;
    this.root.dataset.style = s;
    this.map.draw();
  }

  // ---- data → pins
  refresh(draw = true) {
    this.places = allPlaces();
    [...this.sel].forEach(id => this.places.some(p => p.id === id) || this.sel.delete(id));
    this.info = this.places.map(n => ({ n, p: readPlace(n) })).filter(x => Number.isFinite(x.p.lat) && Number.isFinite(x.p.lon));
    this.map.setAnchors(this.info.map(x => x.p));
    // photos and events around their place
    const extras = new Map();
    const add = (pid, kind, node) => { if (!extras.has(pid)) extras.set(pid, []); extras.get(pid).push({ kind, node }); };
    if (prefs.photos) vfs.query('kind:image').forEach(i => { const pl = vfs.props(i).place; const m = pl && placeFor(pl, this.places); if (m) add(m.id, 'photo', i); });
    if (prefs.events) vfs.query('kind:event').forEach(e => { const loc = vfs.props(e).location; const m = loc && placeFor(loc, this.places); if (m) add(m.id, 'event', e); });
    this.pins.replaceChildren(...this.info.map(({ n, p }) => this.pinEl(n, p, extras.get(n.id) || [])));
    if (this.one) this.ctx.setTitle(readPlace(this.one).name); else this.ctx.setTitle('Maps');
    if (draw) { this.placePins(); this.emit(); }
  }
  pinEl(n, p, extras) {
    const st = catStyle(p.category);
    const sats = extras.slice(0, 6).map((x, i) => {
      const a = -Math.PI / 2 + (i - (Math.min(extras.length, 6) - 1) / 2) * 0.62;
      const s = h('button', { class: 'mp-sat ' + x.kind, title: x.kind === 'photo' ? x.node.name : vfs.props(x.node).title || x.node.name, style: { '--sx': Math.cos(a) * 30 + 'px', '--sy': Math.sin(a) * 30 - 18 + 'px' } },
        x.kind === 'photo' && vfs.imageURL(x.node) ? h('img', { src: vfs.imageURL(x.node), alt: '' }) : icon(x.kind === 'photo' ? 'image' : 'calendar', 11));
      s.addEventListener('pointerdown', e => e.stopPropagation());
      s.addEventListener('click', e => { e.stopPropagation(); this.ctx.openNode(x.node); });
      dnd.draggable(s, () => nodesToPayload([x.node]));
      return s;
    });
    const el = h('div', { class: 'mp-pin' + (this.sel.has(n.id) ? ' sel' : ''), dataset: { id: n.id }, style: { '--pc': st.color } },
      h('div', { class: 'mp-head' }, icon(st.icon, 13, 2)),
      h('div', { class: 'mp-label' }, p.name),
      sats);
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.stopPropagation();
      this.root.focus({ preventScroll: true });
      if (modDown(e) || e.shiftKey) { this.sel.has(n.id) ? this.sel.delete(n.id) : this.sel.add(n.id); this.syncSel(); return; }
      if (!this.sel.has(n.id)) this.select(n.id);
    });
    el.addEventListener('dblclick', e => { e.stopPropagation(); this.select(n.id, { fly: true, z: Math.max(this.map.view.z, 16) }); });
    dnd.draggable(el, () => nodesToPayload(this.sel.has(n.id) ? this.selectedNodes().map(id => vfs.get(id)) : [n]));
    return el;
  }
  placePins() {
    const z = this.map.view.z;
    this.root.classList.toggle('far', z < 9);
    this.root.classList.toggle('labels', z >= 11.5);
    for (const el of this.pins.children) {
      const x = this.info.find(i => i.n.id === el.dataset.id);
      if (!x) continue;
      const s = this.map.project(x.p.lat, x.p.lon);
      const vis = s.x > -60 && s.x < this.map.w + 60 && s.y > -60 && s.y < this.map.h + 60;
      el.style.display = vis ? '' : 'none';
      if (vis) el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px)`;
    }
  }
  syncSel() {
    for (const el of this.pins.children) el.classList.toggle('sel', this.sel.has(el.dataset.id));
    this.ctx.setTitle(this.one ? readPlace(this.one).name : 'Maps');
    this.emit();
  }
  select(id, { fly = false, instant = false, z, newWindow = false } = {}) {
    if (newWindow) { this.ctx.open('maps', { id }); return; }
    this.sel = new Set(id ? [id] : []);
    this.syncSel();
    const n = vfs.get(id);
    if (fly && n) { const p = readPlace(n); if (Number.isFinite(p.lat)) this.map.flyTo(p.lat, p.lon, z ?? Math.max(this.map.view.z, 14), instant); }
  }

  // ---- pointer: pan, zoom, pinch, rubber band, drop a new pin
  bindPointer() {
    const pts = new Map();
    let pinch = null, pan = null;
    this.root.addEventListener('pointerdown', e => {
      if (e.target.closest('.mp-pin, .mp-sat')) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.root.focus({ preventScroll: true });
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.root.setPointerCapture(e.pointerId);
      e.preventDefault();
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: this.map.view.z };
        pan = null; this.endBand();
        return;
      }
      if (e.shiftKey || modDown(e)) { this.startBand(e); return; }
      pan = { x: e.clientX, y: e.clientY, moved: 0, sx: e.clientX, sy: e.clientY };
    });
    this.root.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y), r = this.root.getBoundingClientRect();
        this.map.zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, pinch.z + Math.log2(d / pinch.d) - this.map.view.z);
        return;
      }
      if (this.band) { this.moveBand(e); return; }
      if (pan) {
        this.map.panBy(e.clientX - pan.x, e.clientY - pan.y);
        pan.moved = Math.max(pan.moved, Math.hypot(e.clientX - pan.sx, e.clientY - pan.sy));
        pan.x = e.clientX; pan.y = e.clientY;
        if (pan.moved > 3) this.root.classList.add('panning');
      }
    });
    const end = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      this.root.classList.remove('panning');
      if (this.band) { this.endBand(); return; }
      if (pinch) { if (pts.size < 2) pinch = null; return; }
      if (pan && pan.moved < 4 && e.type === 'pointerup') {
        const r = this.root.getBoundingClientRect();
        if (this.placing) this.dropPin(e.clientX - r.left, e.clientY - r.top);
        else if (this.sel.size) { this.sel.clear(); this.syncSel(); }
      }
      pan = null;
    };
    this.root.addEventListener('pointerup', end);
    this.root.addEventListener('pointercancel', end);
    this.root.addEventListener('wheel', e => {
      e.preventDefault();
      const r = this.root.getBoundingClientRect();
      const k = e.ctrlKey ? 0.012 : e.deltaMode === 1 ? 0.06 : 0.0022;
      this.map.zoomAt(e.clientX - r.left, e.clientY - r.top, -e.deltaY * k);
    }, { passive: false });
    this.root.addEventListener('dblclick', e => {
      if (e.target.closest('.mp-pin')) return;
      const r = this.root.getBoundingClientRect();
      const ll = this.map.unproject(e.clientX - r.left, e.clientY - r.top);
      this.map.flyTo(ll.lat, ll.lon, this.map.view.z + (e.altKey ? -1 : 1));
    });
  }
  startBand(e) {
    const r = this.root.getBoundingClientRect();
    this.band = { x: e.clientX - r.left, y: e.clientY - r.top, base: new Set(this.sel), el: h('div', { class: 'f-band' }) };
    this.root.append(this.band.el);
  }
  moveBand(e) {
    const r = this.root.getBoundingClientRect(), b = this.band;
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const l = Math.min(x, b.x), t = Math.min(y, b.y), w = Math.abs(x - b.x), hh = Math.abs(y - b.y);
    Object.assign(b.el.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
    const next = new Set(b.base);
    for (const { n, p } of this.info) { const s = this.map.project(p.lat, p.lon); if (s.x >= l && s.x <= l + w && s.y >= t && s.y <= t + hh) next.add(n.id); }
    this.sel = next;
    for (const el of this.pins.children) el.classList.toggle('sel', this.sel.has(el.dataset.id));
  }
  endBand() { if (!this.band) return; this.band.el.remove(); this.band = null; this.syncSel(); }

  // ---- places
  setPlacing(v) { this.placing = v; this.root.classList.toggle('placing', v); this.emit(); }
  nearestCity(lat, lon) {
    let best = null, d = Infinity;
    for (const [name, a, b] of CITIES) { const x = Math.hypot(a - lat, (b - lon) * Math.cos(lat * Math.PI / 180)); if (x < d) { d = x; best = name; } }
    return d < 0.6 ? best : '';
  }
  dropPin(px, py) {
    const { lat, lon } = this.map.unproject(px, py);
    this.setPlacing(false);
    this.createPlace({ name: 'New Place', category: 'Other', lat, lon, city: this.nearestCity(lat, lon) });
  }
  createPlace(p) {
    const dir = ensurePlaces();
    const n = vfs.create(dir.id, placeFileName(p.name), { kind: 'place', content: formatPlace(p) });
    this.select(n.id);
    toast(`Added “${p.name}” to Home/Places`, { undo: () => vfs.remove(n.id) });
    requestAnimationFrame(() => document.querySelector('#panel .insp-section[data-title="Place"] input')?.select());
    return n;
  }
  newPlace() { this.setPlacing(!this.placing); if (this.placing) this.root.focus({ preventScroll: true }); }
  setPlace(id, patch) {
    const n = vfs.get(id);
    if (!isPlace(n)) return;
    const p = { ...parsePlace(n.content), ...patch };
    const content = formatPlace(p);
    if (content !== n.content) vfs.update(id, { content });
    if ('name' in patch) { const want = placeFileName(p.name); if (want.toLowerCase() !== n.name.toLowerCase()) vfs.rename(id, vfs.uniqueName(n.parent, want, id)); }
  }
  moveHere(px, py) {
    const { lat, lon } = this.map.unproject(px, py);
    const n = this.one; if (!n) return;
    const before = readPlace(n);
    this.setPlace(n.id, { lat, lon });
    toast(`Moved “${before.name}”`, { undo: () => this.setPlace(n.id, { lat: before.lat, lon: before.lon }) });
  }
  remove(ids) {
    const list = ids.map(id => vfs.get(id)).filter(isPlace);
    if (!list.length) return;
    const backup = list.map(n => ({ id: n.id, parent: n.parent, name: n.name, content: n.content }));
    list.forEach(n => vfs.remove(n.id));
    this.sel.clear(); this.emit();
    toast(list.length > 1 ? `Deleted ${list.length} places` : `Deleted “${readPlace(list[0]).name}”`, { undo: () => backup.forEach(b => vfs.get(b.parent) && !vfs.get(b.id) && vfs.create(b.parent, b.name, { id: b.id, kind: 'place', content: b.content })) });
  }
  zoomToFit(ids) {
    const pts = (ids?.length ? this.info.filter(x => ids.includes(x.n.id)) : this.info).map(x => x.p);
    if (pts.length === 1) this.map.flyTo(pts[0].lat, pts[0].lon, 15); else this.map.fit(pts);
  }

  onKey(e) {
    if (e.key === 'Escape') { if (this.placing) this.setPlacing(false); else if (this.sel.size) { this.sel.clear(); this.syncSel(); } return; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && this.sel.size) { e.preventDefault(); this.remove([...this.sel]); return; }
    const pan = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
    if (pan) { e.preventDefault(); this.map.panBy(...pan); return; }
    if (e.key === '+' || e.key === '=') this.map.zoomAt(this.map.w / 2, this.map.h / 2, 1);
    if (e.key === '-') this.map.zoomAt(this.map.w / 2, this.map.h / 2, -1);
  }

  acceptsDrop(p) {
    if (p.type !== 'file') return false;
    const n = vfs.get(p.id);
    return isPlace(n) || n?.kind === 'event' || n?.kind === 'image' || n?.kind === 'contact';
  }
  onDrop(p) {
    const n = vfs.get(p.id);
    let pl = isPlace(n) ? n : n.kind === 'event' ? placeFor(vfs.props(n).location, this.places) : n.kind === 'image' ? placeFor(vfs.props(n).place || '', this.places) : null;
    if (n.kind === 'contact') pl = this.places.find(x => readPlace(x).people.some(w => w.toLowerCase() === n.name.replace(/\.vcf$/i, '').toLowerCase())) || null;
    if (pl) this.select(pl.id, { fly: true, z: 15 }); else toast('No place on the map for that');
  }

  // ---- menus
  getContextMenu(e) {
    const pin = e.target.closest('.mp-pin');
    if (pin) {
      const id = pin.dataset.id;
      if (!this.sel.has(id)) this.select(id);
      const ids = [...this.sel];
      if (ids.length > 1) return [{ header: `${ids.length} Places` }, { label: 'Zoom to Fit', icon: 'zoom-in', action: () => this.zoomToFit(ids) }, '-', { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove(ids) }];
      return [
        { label: 'Zoom In Here', icon: 'zoom-in', action: () => this.select(id, { fly: true, z: Math.max(16, this.map.view.z + 1) }) },
        { label: 'Open in New Window', icon: 'plus', action: () => this.select(id, { newWindow: true }) },
        '-',
        { label: 'New Event Here', icon: 'calendar', action: () => this.newEvent(id) },
        { label: 'Send by Email', icon: 'mail', action: () => this.mailPlace(id) },
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(id) },
        { label: 'Open as Text', icon: 'file-text', action: () => this.ctx.open('editor', { id }) },
        '-',
        { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove([id]) },
      ];
    }
    const r = this.root.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const ll = this.map.unproject(px, py);
    return [
      { header: fmtCoord(ll.lat, ll.lon) },
      { label: 'New Place Here', icon: 'map-pin', action: () => this.createPlace({ name: 'New Place', category: 'Other', lat: ll.lat, lon: ll.lon, city: this.nearestCity(ll.lat, ll.lon) }) },
      this.one ? { label: `Move “${readPlace(this.one).name}” Here`, icon: 'arrow-right', action: () => this.moveHere(px, py) } : null,
      '-',
      { label: 'Zoom In', icon: 'zoom-in', action: () => this.map.flyTo(ll.lat, ll.lon, this.map.view.z + 1) },
      { label: 'Zoom Out', icon: 'zoom-out', action: () => this.map.zoomAt(px, py, -1) },
      { label: 'Show All Places', icon: 'map-pin', action: () => this.zoomToFit() },
      '-',
      { label: 'Copy Coordinates', icon: 'copy', action: () => { navigator.clipboard?.writeText(`${ll.lat.toFixed(5)}, ${ll.lon.toFixed(5)}`).catch(() => {}); toast('Coordinates copied'); } },
    ].filter(Boolean);
  }
  mailPlace(id) {
    const p = readPlace(vfs.get(id));
    this.ctx.open('mail', { compose: { subject: p.name, body: `\n\n${p.name}\n${[p.address, p.city, p.country].filter(Boolean).join(', ')}\n${fmtCoord(p.lat, p.lon)}\n`, attachments: [{ name: vfs.get(id).name, kind: 'place', vfsId: id, content: vfs.get(id).content }] } });
  }
  /** A new event at this place, in Calendar (public hook addEvent). */
  newEvent(id) {
    const p = readPlace(vfs.get(id));
    const w = this.ctx.open('calendar', {});
    const h0 = Math.min(22, new Date().getHours() + 1) * 60;
    w?.inst?.addEvent?.({ date: new Date(), startMin: h0, endMin: h0 + 60, title: '', location: p.name });
  }
  getMenu() {
    const n = this.one, ids = [...this.sel];
    return [
      { title: 'File', items: [
        { label: 'New Place', icon: 'plus', shortcut: 'Alt+N', action: () => this.newPlace() },
        { label: 'Open in New Window', icon: 'external', disabled: !n, action: () => this.select(n.id, { newWindow: true }) },
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => (n ? this.ctx.reveal(n.id) : this.ctx.open('files', { id: FOLDER })) },
        '-',
        { label: 'Delete', icon: 'trash', disabled: !ids.length, action: () => this.remove(ids) },
      ] },
      { title: 'View', items: [
        { label: 'Zoom In', icon: 'zoom-in', shortcut: 'Mod+=', action: () => this.map.zoomAt(this.map.w / 2, this.map.h / 2, 1) },
        { label: 'Zoom Out', icon: 'zoom-out', shortcut: 'Mod+-', action: () => this.map.zoomAt(this.map.w / 2, this.map.h / 2, -1) },
        { label: 'Show All Places', icon: 'map-pin', action: () => this.zoomToFit() },
        '-',
        { label: 'Photos on the Map', icon: 'image', checked: prefs.photos, action: () => { prefs.photos = !prefs.photos; savePrefs(); } },
        { label: 'Events on the Map', icon: 'calendar', checked: prefs.events, action: () => { prefs.events = !prefs.events; savePrefs(); } },
        { label: 'Area Names', icon: 'type', checked: prefs.labels, action: () => { prefs.labels = !prefs.labels; savePrefs(); } },
      ] },
      { title: 'Go', items: [
        ...[['Stockholm', 59.3205, 18.0640, 13.5], ['Lisbon', 38.7150, -9.1330, 14], ['Kandersteg', 46.4970, 7.7000, 13]].map(([l, a, b, z]) => ({ label: l, icon: 'map-pin', action: () => this.map.flyTo(a, b, z) })),
        '-',
        { label: 'The Whole World', icon: 'globe', action: () => this.map.flyTo(30, 10, 2.5) },
      ] },
    ];
  }

  // ---- inspector
  matching() {
    const q = this.q.trim();
    if (!q) return this.places;
    const words = q.toLowerCase();
    if (/[:<>=]/.test(q)) { try { return vfs.query('kind:place ' + q).filter(isPlace); } catch { return []; } }
    return this.places.filter(n => vfs.matches(n, q) || readPlace(n).name.toLowerCase().includes(words));
  }
  getInspector() {
    const list = this.matching().slice().sort((a, b) => readPlace(a).name.localeCompare(readPlace(b).name));
    const sections = [
      { title: 'Places', action: { icon: 'plus', title: 'New Place (Alt+N)', action: () => this.newPlace() }, fields: [
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search places', onInput: v => { this.q = v; this.emit(); },
          onChange: () => { const m = this.matching(); if (m.length && this.q.trim()) this.zoomToFit(m.map(n => n.id)); } },
        this.placing ? { type: 'note', id: 'placing', text: 'Click the map where the new place is. Esc cancels.' } : null,
        { type: 'list', id: 'places', maxRows: 8, multi: true, empty: this.q ? 'No places match.' : 'No places yet.',
          items: list.map(n => { const p = readPlace(n), st = catStyle(p.category); return {
            id: n.id, label: p.name, sub: [p.category, p.city].filter(Boolean).join(' · '), color: st.color, active: this.sel.has(n.id),
            action: e => this.select(n.id, { fly: true, newWindow: e?.altKey, z: Math.max(14, this.map.view.z) }),
            menu: [
              { label: 'Show on the Map', icon: 'map-pin', action: () => this.select(n.id, { fly: true, z: 15 }) },
              { label: 'Open in New Window', icon: 'plus', action: () => this.select(n.id, { newWindow: true }) },
              { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) },
              '-',
              { label: 'Delete', icon: 'trash', danger: true, action: () => this.remove(this.sel.has(n.id) ? [...this.sel] : [n.id]) },
            ] }; }),
          onSelectMany: ids => { this.sel = new Set(ids); this.syncSel(); } },
        { type: 'note', id: 'althint', text: 'Alt-click opens in a new window. Try “city:Lisbon” or “category:Café”.' },
      ].filter(Boolean) },
    ];
    const n = this.one;
    if (n) {
      const p = readPlace(n), refs = refsAt(n, this.places);
      const items = [
        ...refs.events.map(e => ({ id: e.id, label: vfs.props(e).title || e.name, sub: vfs.props(e).start ? new Date(vfs.props(e).start).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Event', icon: 'calendar' })),
        ...refs.photos.map(i => ({ id: i.id, label: i.name.replace(/\.\w+$/, ''), sub: 'Photo' + (vfs.props(i).album ? ' · ' + vfs.props(i).album : ''), icon: 'image' })),
        ...refs.contacts.map(c => ({ id: c.id, label: c.name.replace(/\.vcf$/i, ''), sub: 'Contact', icon: 'contact' })),
      ].map(it => ({ ...it, action: () => this.ctx.openNode(vfs.get(it.id)), menu: [{ label: 'Open', icon: 'external', action: () => this.ctx.openNode(vfs.get(it.id)) }, { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(it.id) }] }));
      sections.push({ title: 'Place', fields: [
        { type: 'text', id: 'name', value: p.name, placeholder: 'Name', grip: () => nodesToPayload([n]), gripTitle: 'Drag the place onto Calendar, Mail or a folder', icon: 'map-pin', onChange: v => v.trim() && this.setPlace(n.id, { name: v.trim() }) },
        { type: 'select', id: 'cat', label: 'Category', value: CATEGORIES.includes(p.category) ? p.category : 'Other', options: CATEGORIES.map(c => ({ value: c, label: c })), onChange: v => this.setPlace(n.id, { category: v }) },
        { type: 'text', id: 'addr', label: 'Address', value: p.address, placeholder: 'Street and number', onChange: v => this.setPlace(n.id, { address: v.trim() }) },
        { type: 'text', id: 'city', label: 'City', value: p.city, placeholder: 'City', onChange: v => this.setPlace(n.id, { city: v.trim() }) },
        { type: 'textarea', id: 'notes', label: 'Notes', rows: 3, value: p.notes, placeholder: 'Notes', onChange: v => this.setPlace(n.id, { notes: v.replace(/\s+$/, '') }) },
        { type: 'list', id: 'refs', label: 'At this place', empty: 'No events, photos or people here yet.', items },
        { type: 'buttons', id: 'acts', grow: true, buttons: [
          { label: 'New Event', icon: 'calendar', action: () => this.newEvent(n.id) },
          { icon: 'mail', title: 'Send by Email', action: () => this.mailPlace(n.id) },
          { icon: 'trash', title: 'Delete', danger: true, action: () => this.remove([n.id]) },
        ] },
      ] });
    } else if (this.sel.size > 1) {
      const ids = [...this.sel];
      sections.push({ title: `${ids.length} Selected`, fields: [
        { type: 'buttons', id: 'macts', grow: true, buttons: [
          { label: 'Zoom to Fit', icon: 'zoom-in', action: () => this.zoomToFit(ids) },
          { label: 'Category…', icon: 'tag', action: async () => { const v = await this.ctx.prompt({ title: 'Set Category', value: 'Other', ok: 'Set' }); if (v) ids.forEach(id => this.setPlace(id, { category: v })); } },
          { icon: 'trash', title: 'Delete', danger: true, action: () => this.remove(ids) },
        ] },
      ] });
    }
    sections.push({ title: 'Map', collapsed: true, fields: [
      { type: 'segmented', id: 'style', label: 'Style', value: prefs.style, options: [{ value: 'auto', label: 'Auto' }, { value: 'day', label: 'Day' }, { value: 'night', label: 'Night' }, { value: 'mono', label: 'Mono' }], onChange: v => { prefs.style = v; savePrefs(); } },
      { type: 'toggle', id: 'photos', label: 'Photos around places', value: prefs.photos, onChange: v => { prefs.photos = v; savePrefs(); } },
      { type: 'toggle', id: 'events', label: 'Events around places', value: prefs.events, onChange: v => { prefs.events = v; savePrefs(); } },
      { type: 'toggle', id: 'labels', label: 'Area names', value: prefs.labels, onChange: v => { prefs.labels = v; savePrefs(); } },
      { type: 'buttons', id: 'fit', grow: true, buttons: [{ label: 'Show All Places', icon: 'map-pin', action: () => this.zoomToFit() }] },
      { type: 'note', id: 'mapnote', text: 'The map is drawn on this computer from generated shapes — no tiles are downloaded.' },
    ] });
    sections.push({ title: 'Info', collapsed: true, fields: [
      { type: 'info', id: 'info', rows: n
        ? [['Coordinates', fmtCoord(readPlace(n).lat, readPlace(n).lon)], ['Country', readPlace(n).country || '—'], ['Created', formatDate(n.created)], ['Modified', formatDate(n.modified)], ['File', vfs.pathOf(n.id)]]
        : [['Places', String(this.places.length)], ['Folder', vfs.pathOf(FOLDER)]] },
      { type: 'buttons', id: 'reveal', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => (n ? this.ctx.reveal(n.id) : this.ctx.open('files', { id: FOLDER })) }] },
    ] });
    return { scope: 'maps', sections };
  }
}

export default {
  id: 'maps', name: 'Maps', icon: 'map-pin', description: 'Places are documents', keywords: 'map place location pin directions',
  defaultSize: { w: 860, h: 620 },
  iconSpec: {
    color: '#20c997',
    // a folded map with a pin
    glyph: c => `<path d="M6.5 10.2l6-2.2 7 2.4 6-2.2v14.6l-6 2.2-7-2.4-6 2.2z" fill="#fff"/>`
      + `<path d="M12.5 8v14.4M19.5 10.4v14.4" stroke="${c}" stroke-width="1" opacity=".35"/>`
      + `<path d="M19.2 9.2a3.6 3.6 0 0 1 3.6 3.6c0 2.6-3.6 6.2-3.6 6.2s-3.6-3.6-3.6-6.2a3.6 3.6 0 0 1 3.6-3.6z" fill="${c}"/>`
      + `<circle cx="19.2" cy="12.8" r="1.3" fill="#fff"/>`,
  },
  create: () => new Maps(),
};
