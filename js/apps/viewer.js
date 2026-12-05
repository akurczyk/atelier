// Preview: shows pictures and PDF documents from the virtual FS.
// Pictures: adjustments are CSS filters, stored with the file so they survive reopening.
// PDFs: the browser's built-in viewer in an iframe with its own chrome hidden; page, zoom
// and the table of contents are driven from the inspector through the URL hash
// (#page=N&zoom=Z / view=FitH). Chrome's viewer ignores hash changes on a loaded document,
// so a navigation loads a fresh iframe underneath and swaps it in once it has drawn.
import { h, formatBytes, formatDate } from '../core/util.js';
import { vfs, TAG_COLORS, KIND_LABEL } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload } from '../core/payload.js';

const DEFAULT = { brightness: 100, contrast: 100, saturate: 100, hue: 0, rotate: 0, flip: false };
const ZOOMS = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];

// ---------------------------------------------------------------------------
// A tiny PDF reader: page count, byte size and the outline (bookmarks), read from the
// file's uncompressed object dictionaries. Anything it can't read just stays empty.
const pdfCache = new Map();
function pdfInfo(url) {
  if (!pdfCache.has(url)) pdfCache.set(url, fetch(url).then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status)))).then(parsePdf).catch(() => null));
  return pdfCache.get(url);
}

function parsePdf(buf) {
  const bytes = new Uint8Array(buf);
  const s = new TextDecoder('latin1').decode(bytes);
  const info = { size: bytes.length, pages: 0, outline: [] };
  try {
    const objs = new Map();
    const re = /(\d+)\s+0\s+obj\b/g;
    let m;
    while ((m = re.exec(s))) {
      const end = s.indexOf('endobj', re.lastIndex);
      const stream = s.indexOf('stream', re.lastIndex);
      const stop = stream > -1 && stream < end ? stream : end;
      if (stop < 0) break;
      objs.set(+m[1], s.slice(re.lastIndex, stop));
      re.lastIndex = end > -1 ? end : stop;
    }
    const ref = (d, key) => { const r = new RegExp('/' + key + '\\s+(\\d+)\\s+0\\s+R').exec(d || ''); return r ? +r[1] : null; };
    const cat = [...objs.values()].find(d => /\/Type\s*\/Catalog/.test(d));
    // page objects in reading order, via the page tree
    const order = new Map();
    const walk = (id, depth = 0) => {
      const d = objs.get(id);
      if (!d || depth > 20) return;
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(d);
      if (kids && /\/Type\s*\/Pages/.test(d)) [...kids[1].matchAll(/(\d+)\s+0\s+R/g)].forEach(k => walk(+k[1], depth + 1));
      else order.set(id, order.size + 1);
    };
    if (cat) walk(ref(cat, 'Pages'));
    info.pages = order.size || (s.match(/\/Type\s*\/Page(?!s)/g) || []).length;
    // the outline: top level and one level of sections
    const readItems = (first, level, out) => {
      for (let id = first, guard = 0; id != null && guard < 500; guard++) {
        const d = objs.get(id);
        if (!d) break;
        const dest = /\/Dest\s*\[\s*(\d+)\s+0\s+R/.exec(d) || /\/D\s*\[\s*(\d+)\s+0\s+R/.exec(d);
        const title = cleanTitle(readString(d, '/Title'));
        if (title) out.push({ title, page: dest ? order.get(+dest[1]) || 1 : 1, level });
        if (level < 1) readItems(ref(d, 'First'), level + 1, out);
        id = ref(d, 'Next');
      }
    };
    const root = objs.get(ref(cat, 'Outlines'));
    if (root) readItems(ref(root, 'First'), 0, info.outline);
  } catch (e) { console.warn('[preview] could not read the PDF outline', e); }
  return info;
}

function readString(d, key) {
  const i = d.indexOf(key);
  if (i < 0) return '';
  let j = i + key.length;
  while (/\s/.test(d[j])) j++;
  if (d[j] === '<') { // hex string, usually UTF-16BE with a BOM
    const hex = d.slice(j + 1, d.indexOf('>', j)).replace(/\s/g, '');
    const b = hex.match(/../g)?.map(x => parseInt(x, 16)) || [];
    return decodeBytes(b);
  }
  if (d[j] !== '(') return '';
  const b = [];
  for (let k = j + 1, depth = 1; k < d.length; k++) {
    const c = d[k];
    if (c === '\\') {
      const n = d[++k];
      const esc = { n: 10, r: 13, t: 9, b: 8, f: 12 }[n];
      if (esc) b.push(esc);
      else if (/[0-7]/.test(n)) { let o = n; while (o.length < 3 && /[0-7]/.test(d[k + 1])) o += d[++k]; b.push(parseInt(o, 8)); }
      else if (n !== '\n' && n !== '\r') b.push(n.charCodeAt(0));
      continue;
    }
    if (c === '(') depth++;
    if (c === ')' && --depth === 0) break;
    b.push(c.charCodeAt(0));
  }
  return decodeBytes(b);
}
function decodeBytes(b) {
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(new Uint8Array(b.slice(2)));
  return String.fromCharCode(...b);
}
// "1Documents, not applications" → "Documents, not applications" (the number was a separate span)
const cleanTitle = t => t.replace(/^\d+(?=\p{Lu})/u, '').replace(/,(?=\S)/g, ', ').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------
class Viewer {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.body = el;
    this.id = params.id || vfs.all().find(n => n.kind === 'image')?.id;
    this.zoom = 1;
    // pictures
    this.img = h('img', { class: 'viewer-img', alt: '', draggable: false });
    this.stage = h('div', { class: 'viewer-stage' }, this.img);
    // documents: iframes stack inside; a shield takes the first click of an inactive window
    this.page = Math.max(1, params.page || 1);
    this.view = params.view || 'FitH';           // 'FitH' | 'Fit' | a zoom percentage
    this.shield = h('div', { class: 'pdf-shield', 'aria-hidden': 'true' });
    this.doc = h('div', { class: 'pdf-stage', hidden: true }, this.shield);
    // previous / next, the position counter and zoom live in the inspector
    el.append(this.stage, this.doc);
    el.tabIndex = 0;
    el.addEventListener('keydown', e => this.onKey(e));
    // after a click on the title bar or the shield, keys come to us, not to the PDF viewer
    ctx.el.addEventListener('pointerdown', e => {
      if (this.isPdf && (!el.contains(e.target) || e.target === this.shield)) setTimeout(() => { if (ctx.isActive()) el.focus({ preventScroll: true }); });
    });
    this.stage.addEventListener('dblclick', () => this.setZoom(this.zoom === 1 ? 2 : 1));
    dnd.draggable(this.img, () => (this.node ? fileToPayload(this.node) : null));
    new ResizeObserver(() => this.fit()).observe(this.stage);
    this.off = bus.on('vfs', ev => { if (!this.node) this.id = null; if (!ev.id || ev.id === this.id || ev.type !== 'update') this.show(false); });
    this.show();
  }
  unmount() { this.off?.(); this.stopShow(); }
  focus() { this.body.focus({ preventScroll: true }); }
  serialize() { return this.isPdf ? { id: this.id, page: this.page, view: this.view } : { id: this.id }; }
  get node() { return vfs.get(this.id); }
  get isPdf() { return this.node?.kind === 'pdf'; }
  get adj() { return { ...DEFAULT, ...(this.node?.meta?.adjust || {}) }; }

  onKey(e) {
    if (e.target !== this.body) return;
    if (this.isPdf) {
      const go = { ArrowLeft: -1, ArrowUp: -1, PageUp: -1, ArrowRight: 1, ArrowDown: 1, PageDown: 1, ' ': e.shiftKey ? -1 : 1 }[e.key];
      if (go) { e.preventDefault(); this.goPage(this.page + go); }
      if (e.key === 'Home') { e.preventDefault(); this.goPage(1); }
      if (e.key === 'End') { e.preventDefault(); this.goPage(this.pages || this.page); }
      return;
    }
    if (e.key === 'ArrowLeft') this.step(-1);
    if (e.key === 'ArrowRight') this.step(1);
    if (e.key === ' ') { e.preventDefault(); this.toggleShow(); }
  }

  show(emit = true) {
    const n = this.node;
    const pdf = n?.kind === 'pdf';
    this.stage.hidden = pdf;
    this.doc.hidden = !pdf;
    this.body.classList.toggle('is-pdf', pdf);
    if (!n) { this.img.removeAttribute('src'); this.clearDoc(); this.ctx.setTitle('Preview'); if (emit) this.ctx.emit('selectionchange', null); return; }
    this.ctx.setTitle(n.name);
    if (pdf) {
      this.stopShow();
      this.img.removeAttribute('src');
      this.loadDoc();
    } else {
      this.clearDoc();
      const src = vfs.imageURL(n);
      if (this.img.getAttribute('src') !== src) {
        this.img.src = src;
        this.img.classList.remove('fade'); void this.img.offsetWidth; this.img.classList.add('fade');
      }
      this.apply();
    }
    if (emit) this.ctx.emit('selectionchange', { id: n.id });
  }

  // ---- PDF ---------------------------------------------------------------
  docURL() {
    const n = this.node;
    const v = typeof this.view === 'number' ? `zoom=${this.view}` : `view=${this.view}`;
    return `${vfs.fileURL(n)}#toolbar=0&navpanes=0&scrollbar=1&page=${this.page}&${v}`;
  }
  /** Load (or reload at a new page / zoom) the document; the old frame stays until the new one has drawn. */
  loadDoc() {
    const n = this.node, url = this.docURL();
    if (this.frame?.dataset.url === url) return;
    this.doc.classList.toggle('crop', this.view === 'FitH');
    const fresh = !this.frame || this.frame.dataset.src !== vfs.fileURL(n);
    const f = h('iframe', { class: 'pdf-frame' + (fresh ? ' fade' : ''), title: n.name, src: url, dataset: { url, src: vfs.fileURL(n) } });
    const old = this.frame;
    this.frame = f;
    if (old) old.classList.add('leaving');
    this.doc.insertBefore(f, this.shield);
    const swap = () => { if (this.frame === f) this.doc.querySelectorAll('.pdf-frame').forEach(x => x !== f && x.remove()); };
    f.addEventListener('load', () => setTimeout(swap, 260), { once: true });
    setTimeout(swap, 2500); // never keep two frames around for long
    if (fresh) this.readInfo();
  }
  clearDoc() { this.doc.querySelectorAll('.pdf-frame').forEach(x => x.remove()); this.frame = null; this.info = null; }
  async readInfo() {
    const n = this.node;
    const id = n.id;
    this.info = null;
    const info = await pdfInfo(vfs.fileURL(n));
    if (this.id !== id) return;
    this.info = info || { size: 0, pages: 0, outline: [] };
    this.ctx.emit('selectionchange', { id });
  }
  get pages() { return this.info?.pages || this.node?.meta?.pages || 0; }
  get outline() { const o = this.node?.meta?.outline; return o?.length ? o : (this.info?.outline || []); }
  goPage(p) {
    const max = this.pages || Infinity;
    p = Math.max(1, Math.min(max, Math.round(p) || 1));
    if (p === this.page && this.frame) return;
    this.page = p;
    this.loadDoc();
    this.ctx.refresh();
    this.ctx.persist();
  }
  setView(v) {
    this.view = v;
    this.loadDoc();
    this.ctx.refresh();
  }
  zoomBy(d) {
    const cur = typeof this.view === 'number' ? this.view : 100;
    const next = d > 0 ? ZOOMS.find(z => z > cur) : [...ZOOMS].reverse().find(z => z < cur);
    if (next) this.setView(next);
  }
  viewLabel() { return this.view === 'FitH' ? 'fit width' : this.view === 'Fit' ? 'whole page' : this.view + '%'; }
  mailIt() {
    const n = this.node;
    if (!n) return;
    this.ctx.open('mail', { compose: { subject: n.name.replace(/\.[^.]+$/, ''), attachments: [{ name: n.name, kind: n.kind, vfsId: n.id, content: n.content || '' }] } });
  }
  openInTab() { const n = this.node; if (n) window.open(vfs.fileURL(n), '_blank', 'noopener'); }
  present() { this.doc.requestFullscreen?.().catch(() => {}); }

  // ---- pictures ------------------------------------------------------------
  siblings() { const n = this.node; return n && n.kind === 'image' ? vfs.sorted(n.parent).filter(x => x.kind === 'image') : []; }
  step(d) {
    const s = this.siblings();
    if (s.length < 2) return;
    const i = s.findIndex(x => x.id === this.id);
    this.id = s[(i + d + s.length) % s.length].id;
    this.zoom = 1;
    this.show();
    this.ctx.persist();
  }
  // slideshow: steps through the folder's pictures
  get interval() { return this._iv || 4; }
  playShow() {
    this.stopShow();
    this.playing = true;
    this.timer = setInterval(() => this.step(1), this.interval * 1000);
    this.ctx.refresh();
  }
  stopShow() { clearInterval(this.timer); this.timer = null; if (this.playing) { this.playing = false; this.ctx.refresh(); } }
  toggleShow() { this.playing ? this.stopShow() : this.playShow(); }
  apply() {
    const a = this.adj;
    this.img.style.filter = `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturate}%) hue-rotate(${a.hue}deg)`;
    this.fit();
  }
  fit() {
    const n = this.node;
    if (!n || n.kind !== 'image') return;
    const a = this.adj, { w, h: hh } = vfs.imageSize(n);
    const sw = this.stage.clientWidth - 48, sh = this.stage.clientHeight - 48;
    const rotated = a.rotate % 180 !== 0;
    const s = Math.min(sw / (rotated ? hh : w), sh / (rotated ? w : hh)) * this.zoom;
    Object.assign(this.img.style, { width: w * s + 'px', height: hh * s + 'px', transform: `rotate(${a.rotate}deg) scaleX(${a.flip ? -1 : 1})` });
  }
  setAdj(patch, commit = true) {
    const n = this.node;
    if (!n || n.kind !== 'image') return;
    n.meta = { ...(n.meta || {}), adjust: { ...this.adj, ...patch } };
    this.apply();
    if (commit) { clearTimeout(this.t); this.t = setTimeout(() => vfs.update(n.id, { meta: n.meta }), 300); }
    this.ctx.refresh();
  }
  setZoom(z) { this.zoom = Math.round(Math.max(0.25, Math.min(4, z)) * 100) / 100; this.fit(); this.stage.classList.toggle('zoomed', this.zoom > 1); this.ctx.refresh(); }
  rotate(d) { this.setAdj({ rotate: (this.adj.rotate + d + 360) % 360 }); }

  acceptsDrop(p) { return p.type === 'file' && ['image', 'pdf'].includes(vfs.get(p.id)?.kind) && p.id !== this.id; }
  onDrop(p) { this.id = p.id; this.zoom = 1; this.page = 1; this.show(); this.ctx.persist(); }

  // ---- menus & inspector ---------------------------------------------------
  getMenu() {
    const has = !!this.node;
    const file = { title: 'File', items: [
      { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', disabled: !has, action: () => this.ctx.open('viewer', this.serialize()) },
      '-',
      this.isPdf
        ? { label: 'Open in Browser Tab', icon: 'external', disabled: !has, action: () => this.openInTab() }
        : { label: 'Insert into New Document', icon: 'file-plus', disabled: !has, action: () => { const w = this.ctx.open('editor', {}); w?.inst.insertPayload(fileToPayload(this.node)); } },
      { label: 'Mail as Attachment', icon: 'mail', disabled: !has, action: () => this.mailIt() },
      '-',
      { label: 'Show in Files', icon: 'folder', disabled: !has, action: () => this.ctx.reveal(this.id) },
    ] };
    if (this.isPdf) {
      const max = this.pages;
      return [file,
        { title: 'View', items: [
          { label: 'Fit Width', checked: this.view === 'FitH', action: () => this.setView('FitH') },
          { label: 'Whole Page', checked: this.view === 'Fit', action: () => this.setView('Fit') },
          { label: 'Actual Size', checked: this.view === 100, shortcut: 'Mod+0', action: () => this.setView(100) },
          '-',
          { label: 'Zoom In', icon: 'zoom-in', shortcut: 'Mod+=', action: () => this.zoomBy(1) },
          { label: 'Zoom Out', icon: 'zoom-out', shortcut: 'Mod+-', action: () => this.zoomBy(-1) },
          '-',
          { label: 'Full Screen', icon: 'maximize', action: () => this.present() },
        ] },
        { title: 'Go', items: [
          { label: 'Previous Page', icon: 'chevron-left', disabled: this.page <= 1, action: () => this.goPage(this.page - 1) },
          { label: 'Next Page', icon: 'chevron-right', disabled: !!max && this.page >= max, action: () => this.goPage(this.page + 1) },
          '-',
          { label: 'First Page', action: () => this.goPage(1) },
          { label: 'Last Page', disabled: !max, action: () => this.goPage(max) },
        ] },
      ];
    }
    return [file,
      { title: 'View', items: [
        { label: this.playing ? 'Stop Slideshow' : 'Start Slideshow', shortcut: 'Alt+P', action: () => this.toggleShow() },
        '-',
        { label: 'Previous Image', icon: 'chevron-left', action: () => this.step(-1) },
        { label: 'Next Image', icon: 'chevron-right', action: () => this.step(1) },
        '-',
        { label: 'Zoom In', icon: 'zoom-in', shortcut: 'Mod+=', action: () => this.setZoom(this.zoom * 1.25) },
        { label: 'Zoom Out', icon: 'zoom-out', shortcut: 'Mod+-', action: () => this.setZoom(this.zoom / 1.25) },
        { label: 'Fit to Window', shortcut: 'Mod+0', action: () => this.setZoom(1) },
      ] },
      { title: 'Image', items: [
        { label: 'Rotate Left', icon: 'rotate-ccw', shortcut: 'Mod+[', action: () => this.rotate(-90) },
        { label: 'Rotate Right', icon: 'rotate-cw', shortcut: 'Mod+]', action: () => this.rotate(90) },
        { label: 'Flip Horizontal', icon: 'flip-h', action: () => this.setAdj({ flip: !this.adj.flip }) },
        '-',
        { label: 'Reset Adjustments', action: () => this.setAdj({ ...DEFAULT }) },
      ] },
    ];
  }

  getInspector() {
    const n = this.node;
    if (!n) return { empty: 'Nothing to show. Drop a picture or a PDF onto this window.' };
    return n.kind === 'pdf' ? this.pdfInspector(n) : this.imageInspector(n);
  }

  pdfInspector(n) {
    const max = this.pages, outline = this.outline;
    // the contents entry the current page falls under
    let cur = -1;
    outline.forEach((o, i) => { if (o.page <= this.page) cur = i; });
    if (outline[this.tocSel]?.page === this.page) cur = this.tocSel;
    return { scope: 'viewer', sections: [
      // 1 · always open: move through the document, look closer
      { title: 'Document', fields: [
        { type: 'buttons', id: 'nav', buttons: [
          { icon: 'chevron-left', title: 'Previous Page (←)', disabled: this.page <= 1, action: () => this.goPage(this.page - 1) },
          { icon: 'chevron-right', title: 'Next Page (→)', disabled: !!max && this.page >= max, action: () => this.goPage(this.page + 1) },
          { icon: 'zoom-out', title: 'Zoom Out', action: () => this.zoomBy(-1) },
          { icon: 'zoom-in', title: 'Zoom In', action: () => this.zoomBy(1) },
          { icon: 'maximize', title: 'Full Screen', action: () => this.present() },
        ] },
        { type: 'number', id: 'page', label: 'Page', value: this.page, min: 1, max: max || 9999, onChange: v => this.goPage(v) },
        { type: 'segmented', id: 'fit', value: this.view, options: [{ value: 'FitH', label: 'Width', title: 'Fit the page width' }, { value: 'Fit', label: 'Page', title: 'Show whole pages' }, { value: 100, label: '100%', title: 'Actual size' }], onChange: v => this.setView(v) },
        { type: 'note', id: 'pos', text: `Page ${this.page}${max ? ' of ' + max : ''} · ${this.viewLabel()}` },
        outline.length ? { type: 'list', id: 'toc', label: 'Contents', className: 'pv-toc', maxRows: 10,
          items: outline.map((o, i) => ({ id: 'toc' + i, label: o.title, labelStyle: o.level ? { paddingLeft: '14px', color: 'var(--fg-2)' } : { fontWeight: 600 }, badge: o.page, active: i === cur, action: () => { this.tocSel = i; this.goPage(o.page); this.ctx.refresh(); } })) } : null,
      ] },
      // 2 · open: what you do with the document
      { title: 'Share', fields: [
        { type: 'text', id: 'drag', label: 'Drag the document', value: n.name, icon: 'file-text', grip: () => fileToPayload(n), gripTitle: 'Drag onto a window, into Files or into a mail', onChange: v => vfs.rename(n.id, v) },
        { type: 'buttons', id: 'acts', grow: true, className: 'pv-acts', buttons: [
          { icon: 'external', label: 'Open in Browser Tab', action: () => this.openInTab() },
          { icon: 'mail', title: 'Mail as Attachment', action: () => this.mailIt() },
        ] },
      ] },
      // 3 · collapsed: details
      { title: 'Info', collapsed: true, fields: [
        { type: 'info', id: 'meta', rows: [['Name', n.name], ['Kind', KIND_LABEL.pdf], ['Size', this.info ? formatBytes(this.info.size) : '…'], ['Pages', max || '…'], ['Where', vfs.pathOf(n.parent)], ['Created', formatDate(n.created)]] },
        { type: 'tags', id: 'tags', label: 'Tags', value: n.tags || [], options: TAG_COLORS, onChange: tags => vfs.update(n.id, { tags }) },
        { type: 'buttons', id: 'reveal', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) }] },
      ] },
    ] };
  }

  imageInspector(n) {
    const a = this.adj, { w, h: hh } = vfs.imageSize(n);
    const sib = this.siblings(), pos = sib.findIndex(x => x.id === n.id) + 1;
    return { scope: 'viewer', sections: [
      // 1 · always open: move through the pictures, look closer
      { title: 'Browse', fields: [
        { type: 'buttons', id: 'nav', buttons: [
          { icon: 'chevron-left', title: 'Previous Image (←)', disabled: sib.length < 2, action: () => this.step(-1) },
          { icon: 'chevron-right', title: 'Next Image (→)', disabled: sib.length < 2, action: () => this.step(1) },
          { icon: this.playing ? 'pause' : 'play', title: this.playing ? 'Stop Slideshow (Space)' : 'Start Slideshow (Space)', active: this.playing, disabled: sib.length < 2, action: () => this.toggleShow() },
          { icon: 'zoom-out', title: 'Zoom Out', action: () => this.setZoom(this.zoom / 1.25) },
          { icon: 'zoom-in', title: 'Zoom In', action: () => this.setZoom(this.zoom * 1.25) },
          { icon: 'minimize', title: 'Fit to Window', active: this.zoom === 1, action: () => this.setZoom(1) },
        ] },
        { type: 'note', id: 'pos', text: `${pos} of ${sib.length} in ${vfs.get(n.parent)?.name || 'folder'} · ${Math.round(this.zoom * 100)}%` },
      ] },
      // 3 · collapsed: editing and details
      { title: 'Rotate', collapsed: true, fields: [
        { type: 'buttons', id: 'rot', grow: true, buttons: [
          { icon: 'rotate-ccw', label: 'Left', action: () => this.rotate(-90) },
          { icon: 'rotate-cw', label: 'Right', action: () => this.rotate(90) },
          { icon: 'flip-h', label: 'Flip', active: a.flip, action: () => this.setAdj({ flip: !a.flip }) },
        ] },
      ] },
      { title: 'Slideshow', collapsed: true, fields: [
        { type: 'slider', id: 'iv', label: 'Show each picture for', min: 2, max: 12, value: this.interval, default: 4, unit: ' s', onChange: v => { this._iv = v; if (this.playing) this.playShow(); } },
        { type: 'buttons', id: 'ss', grow: true, buttons: [
          { label: 'Full Screen', icon: 'maximize', action: () => { this.stage.requestFullscreen?.().catch(() => {}); } },
        ] },
        { type: 'note', id: 'ssnote', text: 'Start and stop the slideshow with the play button above, or Space.' },
      ] },
      { title: 'Adjust', collapsed: true, fields: [
        { type: 'slider', id: 'b', label: 'Brightness', min: 0, max: 200, value: a.brightness, default: 100, unit: '%', onInput: v => this.setAdj({ brightness: v }, false), onChange: v => this.setAdj({ brightness: v }) },
        { type: 'slider', id: 'c', label: 'Contrast', min: 0, max: 200, value: a.contrast, default: 100, unit: '%', onInput: v => this.setAdj({ contrast: v }, false), onChange: v => this.setAdj({ contrast: v }) },
        { type: 'slider', id: 's', label: 'Saturation', min: 0, max: 200, value: a.saturate, default: 100, unit: '%', onInput: v => this.setAdj({ saturate: v }, false), onChange: v => this.setAdj({ saturate: v }) },
        { type: 'slider', id: 'h', label: 'Hue', min: -180, max: 180, value: a.hue, default: 0, unit: '°', onInput: v => this.setAdj({ hue: v }, false), onChange: v => this.setAdj({ hue: v }) },
        { type: 'buttons', id: 'reset', buttons: [{ label: 'Reset Adjustments', icon: 'rotate-ccw', action: () => this.setAdj({ ...DEFAULT }) }] },
      ] },
      { title: 'Info', collapsed: true, fields: [
        { type: 'text', id: 'name', label: 'Name', value: n.name, icon: 'image', grip: () => fileToPayload(n), gripTitle: 'Drag the picture', onChange: v => vfs.rename(n.id, v) },
        { type: 'info', id: 'meta', rows: [['Dimensions', `${w} × ${hh}`], ['Format', n.src || /^data:/.test(n.content) ? 'Bitmap' : 'SVG (vector)'], ['Size', formatBytes(vfs.size(n.id))], ['Created', formatDate(n.created)], ['Where', vfs.pathOf(n.parent)], ['Rotation', a.rotate + '°']] },
        { type: 'tags', id: 'tags', label: 'Tags', value: n.tags || [], options: TAG_COLORS, onChange: tags => vfs.update(n.id, { tags }) },
        { type: 'buttons', id: 'reveal', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) }] },
      ] },
    ] };
  }
}

/** The welcome document: Home/Documents/Atelier.pdf, created once per profile. */
export const WELCOME_PDF = { id: 'atelier-pdf', name: 'Atelier.pdf', src: 'assets/docs/Atelier.pdf' };

export default {
  id: 'viewer', name: 'Preview', icon: 'image', description: 'Pictures and PDF documents',
  keywords: 'pdf document image photo picture viewer preview read pages',
  create: () => new Viewer(),
};
