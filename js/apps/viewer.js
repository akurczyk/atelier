// Preview: shows pictures and PDF documents from the virtual FS.
// Pictures: adjustments are CSS filters, stored with the file so they survive reopening.
// PDFs: the browser's built-in viewer in an iframe with its own chrome hidden; page, zoom
// and the table of contents are driven from the inspector through the URL hash
// (#page=N&zoom=Z / view=FitH). Chrome's viewer ignores hash changes on a loaded document,
// so a navigation loads a fresh iframe underneath and swaps it in once it has drawn.
import { h, formatBytes, formatDate, toast, escapeHtml, modDown } from '../core/util.js';
import { vfs, TAG_COLORS, KIND_LABEL } from '../core/vfs.js';
import { load, save } from '../core/storage.js';
import { bus } from '../core/bus.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload } from '../core/payload.js';

const DEFAULT = { brightness: 100, contrast: 100, saturate: 100, hue: 0, rotate: 0, flip: false };

// ---------------------------------------------------------------------------
// Markup: annotations drawn in an SVG overlay above the picture or the PDF page. They are kept
// beside the file in node.meta.annotations — { shapes: [...] } for a picture, { pages: { 3: [...] } }
// for a PDF — so they reappear, can be hidden or cleared, and (pictures) flattened into a PNG.
// Coordinates are fractions of the frame (0…1), line widths fractions of its width.
const TOOLS = [
  { id: 'pen', icon: 'pencil', label: 'Pen' },
  { id: 'hl', icon: 'highlighter', label: 'Highlighter' },
  { id: 'rect', icon: 'square', label: 'Rectangle' },
  { id: 'arrow', icon: 'arrow-right', label: 'Arrow' },
  { id: 'text', icon: 'type', label: 'Text' },
  { id: 'sig', icon: 'pen-tool', label: 'Signature' },
];
const INK = ['#e03131', '#f59f00', '#2f9e44', '#1c7ed6', '#7048e8', '#111111', '#ffffff'];
const HL = ['#ffe066', '#8ce99a', '#74c0fc', '#faa2c1'];
const f2 = v => Math.round(v * 10) / 10;
/** SVG markup of shapes in a W×H box. */
function shapesSVG(shapes, W, H) {
  const P = ([x, y]) => `${f2(x * W)},${f2(y * H)}`;
  return (shapes || []).map((s, i) => {
    const sw = Math.max(1, (s.w || 0.004) * W);
    const tag = `data-i="${i}"`;
    if (s.t === 'pen' || s.t === 'hl') {
      const d = s.pts.length === 1 ? `M${P(s.pts[0])}l0.1,0` : 'M' + s.pts.map(P).join('L');
      return `<path ${tag} d="${d}" fill="none" stroke="${s.c}" stroke-width="${f2(sw)}" stroke-linecap="round" stroke-linejoin="round"${s.t === 'hl' ? ' stroke-opacity=".38" style="mix-blend-mode:multiply"' : ''}/>`;
    }
    if (s.t === 'rect') {
      const x = Math.min(s.x, s.x2) * W, y = Math.min(s.y, s.y2) * H, w = Math.abs(s.x2 - s.x) * W, hh = Math.abs(s.y2 - s.y) * H;
      return `<rect ${tag} x="${f2(x)}" y="${f2(y)}" width="${f2(w)}" height="${f2(hh)}" rx="${f2(sw)}" fill="none" stroke="${s.c}" stroke-width="${f2(sw)}"/>`;
    }
    if (s.t === 'arrow') {
      const x1 = s.x * W, y1 = s.y * H, x2 = s.x2 * W, y2 = s.y2 * H;
      const a = Math.atan2(y2 - y1, x2 - x1), L = Math.max(10, sw * 4.2);
      const p1 = [x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45)], p2 = [x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45)];
      return `<g ${tag} stroke="${s.c}" stroke-width="${f2(sw)}" stroke-linecap="round" stroke-linejoin="round" fill="${s.c}"><line x1="${f2(x1)}" y1="${f2(y1)}" x2="${f2(x2 - Math.cos(a) * L * 0.6)}" y2="${f2(y2 - Math.sin(a) * L * 0.6)}"/><path d="M${f2(x2)},${f2(y2)}L${f2(p1[0])},${f2(p1[1])}L${f2(p2[0])},${f2(p2[1])}Z"/></g>`;
    }
    if (s.t === 'text') {
      const fs = Math.max(8, (s.s || 0.035) * H);
      return `<text ${tag} x="${f2(s.x * W)}" y="${f2(s.y * H)}" fill="${s.c}" font-size="${f2(fs)}" font-family="-apple-system, BlinkMacSystemFont, Inter, system-ui, sans-serif" font-weight="600" dominant-baseline="middle">${escapeHtml(s.text)}</text>`;
    }
    if (s.t === 'sig') {
      const bx = s.x * W, by = s.y * H, bw = s.sw * W, bh = s.sh * W; // the box keeps its aspect: both from W
      const d = (s.paths || []).map(pts => 'M' + pts.map(([x, y]) => `${f2(bx + x * bw)},${f2(by + y * bh)}`).join('L')).join('');
      return `<path ${tag} d="${d}" fill="none" stroke="${s.c}" stroke-width="${f2(Math.max(1.2, bw * 0.012))}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    return '';
  }).join('');
}
// "Annotated" is a property: is:annotated finds marked-up pictures and PDFs.
const hasAnn = n => { const a = n.meta?.annotations; return !!(a && ((a.shapes && a.shapes.length) || (a.pages && Object.values(a.pages).some(x => x?.length)))); };
vfs.registerExtractor('image', n => (hasAnn(n) ? { annotated: true } : {}));
vfs.registerExtractor('pdf', n => (hasAnn(n) ? { annotated: true } : {}));
vfs.describeProp('annotated', { label: 'Annotated', type: 'bool' });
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
    this.markup = false; this.tool = 'pen'; this.ink = INK[0]; this.hlInk = HL[0]; this.size = 3; this.showAnn = true;
    this.overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.overlay.setAttribute('class', 'markup-layer');
    this.overlay.addEventListener('pointerdown', e => this.markDown(e));
    this.frame2 = h('div', { class: 'viewer-frame' }, this.img);
    this.stage = h('div', { class: 'viewer-stage' }, this.frame2);
    // documents: iframes stack inside; a shield takes the first click of an inactive window
    this.page = Math.max(1, params.page || 1);
    this.view = params.view || 'FitH';           // 'FitH' | 'Fit' | a zoom percentage
    this.shield = h('div', { class: 'pdf-shield', 'aria-hidden': 'true' });
    this.doc = h('div', { class: 'pdf-stage', hidden: true }, this.shield);
    // previous / next, the position counter and zoom live in the inspector
    el.append(this.stage, this.doc);
    new ResizeObserver(() => this.drawMarkup()).observe(this.doc);
    el.tabIndex = 0;
    el.addEventListener('keydown', e => this.onKey(e));
    // after a click on the title bar or the shield, keys come to us, not to the PDF viewer
    ctx.el.addEventListener('pointerdown', e => {
      if (this.isPdf && (!el.contains(e.target) || e.target === this.shield)) setTimeout(() => { if (ctx.isActive()) el.focus({ preventScroll: true }); });
    });
    this.stage.addEventListener('dblclick', () => this.setZoom(this.zoom === 1 ? 2 : 1));
    dnd.draggable(this.img, () => (this.node && !this.markup ? fileToPayload(this.node) : null));
    new ResizeObserver(() => this.fit()).observe(this.stage);
    this.off = bus.on('vfs', ev => { if (!this.node) this.id = null; if (!ev.id || ev.id === this.id || ev.type !== 'update') this.show(false); });
    this.show();
  }
  unmount() { this.off?.(); this.stopShow(); }
  // shared hooks
  document() { return this.node ? this.id : null; }
  selectedNodes() { return []; }
  focus() { this.body.focus({ preventScroll: true }); }
  serialize() { return this.isPdf ? { id: this.id, page: this.page, view: this.view } : { id: this.id }; }
  get node() { return vfs.get(this.id); }
  get isPdf() { return this.node?.kind === 'pdf'; }
  get adj() { return { ...DEFAULT, ...(this.node?.meta?.adjust || {}) }; }

  onKey(e) {
    if (e.target !== this.body) return;
    if (this.markup && e.key === 'Escape') { e.preventDefault(); this.setMarkup(false); return; }
    if (this.markup && modDown(e) && e.key.toLowerCase() === 'z') { e.preventDefault(); this.undoMark(); return; }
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
    this.drawMarkup();
    if (emit) this.ctx.emit('selectionchange', { id: n.id });
  }

  // ---- markup ----------------------------------------------------------------
  /** The shapes of what is on screen: the picture, or the current PDF page. */
  get shapes() {
    const a = this.node?.meta?.annotations;
    if (!a) return [];
    return (this.isPdf ? a.pages?.[this.page] : a.shapes) || [];
  }
  setShapes(list, undoable = null) {
    const n = this.node;
    if (!n) return;
    const before = n.meta?.annotations || null;
    const a = { ...(before || {}) };
    if (this.isPdf) { a.pages = { ...(a.pages || {}) }; if (list.length) a.pages[this.page] = list; else delete a.pages[this.page]; }
    else a.shapes = list;
    const empty = !(a.shapes?.length) && !(a.pages && Object.keys(a.pages).length);
    const meta = { ...(n.meta || {}) };
    if (empty) delete meta.annotations; else meta.annotations = a;
    vfs.update(n.id, { meta });
    if (undoable) toast(undoable, { undo: () => { const m = { ...(vfs.get(n.id)?.meta || {}) }; if (before) m.annotations = before; else delete m.annotations; vfs.update(n.id, { meta: m }); } });
    this.drawMarkup();
    this.ctx.refresh();
  }
  /** Where the overlay lives: over the picture's frame, or over the whole PDF stage. */
  markHost() { return this.isPdf ? this.doc : this.frame2; }
  drawMarkup() {
    const n = this.node;
    const host = n ? this.markHost() : null;
    if (!host) { this.overlay.remove(); return; }
    if (this.overlay.parentNode !== host) host.append(this.overlay);
    const W = host.clientWidth || 1, H = host.clientHeight || 1;
    this.overlay.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.overlay.classList.toggle('on', this.markup);
    this.overlay.classList.toggle('hidden', !this.showAnn && !this.markup);
    this.overlay.dataset.tool = this.tool;
    this.overlay.innerHTML = shapesSVG(this.shapes, W, H) + '<g class="cur"></g>';
  }
  setMarkup(on) {
    this.markup = on;
    if (on) { this.stopShow(); if (this.zoom !== 1 && !this.isPdf) this.setZoom(1); }
    this.body.classList.toggle('marking', on);
    this.drawMarkup();
    this.ctx.refresh();
  }
  setTool(t) {
    this.tool = t;
    if (!this.markup) this.setMarkup(true); else { this.drawMarkup(); this.ctx.refresh(); }
    if (t === 'sig' && !load('signature', null)) this.signatureSheet();
  }
  get inkColor() { return this.tool === 'hl' ? this.hlInk : this.ink; }
  /** Pointer down on the overlay: draw a stroke, a box, an arrow; place text or the signature. */
  markDown(e) {
    if (!this.markup || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    this.body.focus({ preventScroll: true });
    const box = this.overlay.getBoundingClientRect();
    const pt = ev => [Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)), Math.max(0, Math.min(1, (ev.clientY - box.top) / box.height))];
    const [x, y] = pt(e);
    const W = box.width, c = this.inkColor;
    if (this.tool === 'text') { this.placeText(x, y); return; }
    if (this.tool === 'sig') { this.placeSignature(x, y); return; }
    const w = (this.tool === 'hl' ? this.size * 5 : this.size) / W;
    const s = this.tool === 'pen' || this.tool === 'hl' ? { t: this.tool, c, w, pts: [[x, y]] } : { t: this.tool, c, w, x, y, x2: x, y2: y };
    const cur = this.overlay.querySelector('g.cur');
    const draw = () => { cur.innerHTML = shapesSVG([s], box.width, box.height); };
    const move = ev => {
      const p = pt(ev);
      if (s.pts) { const l = s.pts[s.pts.length - 1]; if (Math.hypot((p[0] - l[0]) * W, (p[1] - l[1]) * box.height) > 1.5) s.pts.push(p.map(v => Math.round(v * 1e4) / 1e4)); }
      else if (ev.shiftKey && s.t === 'rect') { const d = Math.max(Math.abs(p[0] - x) * W, Math.abs(p[1] - y) * box.height); s.x2 = x + Math.sign(p[0] - x) * d / W; s.y2 = y + Math.sign(p[1] - y) * d / box.height; }
      else { s.x2 = p[0]; s.y2 = p[1]; }
      draw();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      const tiny = s.pts ? false : Math.hypot((s.x2 - s.x) * W, (s.y2 - s.y) * box.height) < 4;
      if (tiny) { cur.innerHTML = ''; return; }
      this.setShapes([...this.shapes, s]);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    draw();
  }
  async placeText(x, y) {
    const text = await this.ctx.prompt({ title: 'Add Text', message: 'The text is placed where you clicked.', placeholder: 'Text', ok: 'Add' });
    if (!text?.trim()) return;
    this.setShapes([...this.shapes, { t: 'text', c: this.ink, x, y, s: 0.012 * (this.size + 2), text: text.trim() }]);
  }
  placeSignature(x, y) {
    const sig = load('signature', null);
    if (!sig) { this.signatureSheet(); return; }
    const sw = 0.26, sh = sw * sig.ratio;
    this.setShapes([...this.shapes, { t: 'sig', c: this.ink === '#ffffff' ? '#111111' : this.ink, x: Math.max(0, x - sw / 2), y: Math.max(0, y - sh * 0.6), sw, sh, paths: sig.paths }]);
  }
  /** Draw your signature once; it is kept (in this browser) and placed with the Signature tool. */
  async signatureSheet() {
    const Wd = 400, Hd = 150;
    const paths = [];
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${Wd} ${Hd}`);
    svg.setAttribute('class', 'sig-pad');
    const redraw = () => { svg.innerHTML = '<line x1="24" x2="376" y1="118" y2="118" class="sig-line"/>' + paths.map(p => `<path d="M${p.map(q => q.join(',')).join('L')}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`).join(''); };
    svg.addEventListener('pointerdown', e => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      const pt = ev => [f2((ev.clientX - r.left) / r.width * Wd), f2((ev.clientY - r.top) / r.height * Hd)];
      const p = [pt(e)];
      paths.push(p);
      const mv = ev => { p.push(pt(ev)); redraw(); };
      const up = () => { window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); };
      window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
      redraw();
    });
    redraw();
    const clear = h('button', { class: 'btn', type: 'button' }, 'Clear');
    clear.addEventListener('click', () => { paths.length = 0; redraw(); });
    const content = h('div', { class: 'sig-sheet' }, svg, h('div', { class: 'sig-row' }, h('span', null, 'Sign above the line with the mouse or trackpad.'), clear));
    const ok = await this.ctx.sheet({ title: 'Your Signature', message: 'Draw it once; the Signature tool places it wherever you click.', content, width: 460,
      buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: 'Save Signature', primary: true, value: true }] });
    if (!ok || !paths.length) return;
    // normalise to its bounding box
    const all = paths.flat();
    const minX = Math.min(...all.map(p => p[0])), maxX = Math.max(...all.map(p => p[0])), minY = Math.min(...all.map(p => p[1])), maxY = Math.max(...all.map(p => p[1]));
    const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
    save('signature', { ratio: bh / bw, paths: paths.map(p => p.map(([x, y]) => [Math.round((x - minX) / bw * 1000) / 1000, Math.round((y - minY) / bh * 1000) / 1000])) });
    this.tool = 'sig';
    if (!this.markup) this.setMarkup(true); else this.ctx.refresh();
    toast('Signature saved — click where it should go');
  }
  undoMark() { const l = this.shapes; if (l.length) this.setShapes(l.slice(0, -1)); }
  clearMarks() { const l = this.shapes; if (l.length) this.setShapes([], this.isPdf ? `Cleared the markup on page ${this.page}` : 'Cleared the markup'); }
  deleteMark(i) { const l = this.shapes.slice(); l.splice(i, 1); this.setShapes(l, 'Deleted the annotation'); }
  toggleAnn() { this.showAnn = !this.showAnn; this.drawMarkup(); this.ctx.refresh(); }
  /** Pictures: flatten the picture (with its adjustments) and its markup into a new PNG beside it. */
  async exportMarked() {
    const n = this.node;
    if (!n || this.isPdf) return;
    const { w, h: hh } = vfs.imageSize(n);
    const src = vfs.imageURL(n) || await vfs.blobURL?.(n.id);
    const loadImg = url => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    try {
      const img = await loadImg(src);
      const W = Math.round(w || img.naturalWidth || 1200), H = Math.round(hh || img.naturalHeight || 900);
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d');
      const a = this.adj;
      g.filter = `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturate}%) hue-rotate(${a.hue}deg)`;
      g.drawImage(img, 0, 0, W, H);
      g.filter = 'none';
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${shapesSVG(this.shapes, W, H)}</svg>`;
      const over = await loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
      g.drawImage(over, 0, 0, W, H);
      const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
      const base = n.name.replace(/\.[^.]+$/, '');
      const c = vfs.create(n.parent, `${base} (marked up).png`, { blob, meta: { width: W, height: H } });
      toast(`Saved “${c.name}”`, { undo: () => vfs.remove(c.id) });
    } catch (err) { console.warn('[preview] export failed', err); toast('Could not export this picture'); }
  }
  markupSection() {
    const n = this.node, count = this.shapes.length, sig = load('signature', null);
    const total = this.isPdf ? Object.values(n.meta?.annotations?.pages || {}).reduce((s, l) => s + l.length, 0) : count;
    return { title: 'Markup', fields: [
      { type: 'toggle', id: 'mk', label: 'Markup mode', value: this.markup, onChange: v => this.setMarkup(v) },
      this.markup ? { type: 'segmented', id: 'tool', value: this.tool, iconsOnly: true, options: TOOLS.map(t => ({ value: t.id, icon: t.icon, title: t.label })), onChange: v => this.setTool(v) } : null,
      this.markup ? { type: 'color', id: 'ink', label: this.tool === 'hl' ? 'Highlight' : 'Color', value: this.inkColor, swatches: this.tool === 'hl' ? HL : INK, onChange: c => { if (this.tool === 'hl') this.hlInk = c; else this.ink = c; this.ctx.refresh(); } } : null,
      this.markup && !['sig'].includes(this.tool) ? { type: 'slider', id: 'size', label: this.tool === 'text' ? 'Text size' : 'Line width', min: 1, max: 12, value: this.size, unit: '', onInput: v => { this.size = v; } } : null,
      this.markup && this.tool === 'sig' ? { type: 'buttons', id: 'sigb', grow: true, buttons: [{ label: sig ? 'Draw New Signature…' : 'Draw Signature…', icon: 'pen-tool', action: () => this.signatureSheet() }] } : null,
      { type: 'buttons', id: 'mkacts', grow: true, buttons: [
        { label: 'Undo', icon: 'rotate-ccw', title: 'Remove the last annotation (Mod+Z while marking up)', disabled: !count, action: () => this.undoMark() },
        { icon: this.showAnn ? 'eye' : 'minus', title: this.showAnn ? 'Hide Markup' : 'Show Markup', active: !this.showAnn, disabled: !total, action: () => this.toggleAnn() },
        { icon: 'trash', title: this.isPdf ? 'Clear This Page' : 'Clear Markup', danger: true, disabled: !count, action: () => this.clearMarks() },
      ] },
      !this.isPdf && count ? { type: 'buttons', id: 'mkexp', grow: true, buttons: [{ label: 'Export Marked-Up Copy', icon: 'download', title: 'A new PNG with the markup drawn in, next to this picture', action: () => this.exportMarked() }] } : null,
      { type: 'note', id: 'mknote', text: this.markup
        ? (this.tool === 'text' ? 'Click where the text goes.' : this.tool === 'sig' ? 'Click where your signature goes.' : 'Drag on the ' + (this.isPdf ? 'page' : 'picture') + ' to draw. Esc ends Markup mode.')
        : total ? `${total} annotation${total === 1 ? '' : 's'}${this.isPdf ? ` (${count} on this page)` : ''}, kept with the file. Find marked-up files with is:annotated.`
        : 'Draw, highlight, box, point, type or sign on the ' + (this.isPdf ? 'page' : 'picture') + '. The markup is kept with the file, not in it.' },
    ].filter(Boolean) };
  }
  getContextMenu(e) {
    const n = this.node;
    if (!n) return null;
    const shapeEl = e.target.closest?.('[data-i]');
    const items = [
      shapeEl && this.markup ? { label: 'Delete Annotation', icon: 'trash', action: () => this.deleteMark(+shapeEl.dataset.i) } : null,
      shapeEl && this.markup ? '-' : null,
      { label: 'Markup', icon: 'pencil', checked: this.markup, shortcut: 'Alt+A', action: () => this.setMarkup(!this.markup) },
      this.shapes.length || this.markup ? { label: this.showAnn ? 'Hide Markup' : 'Show Markup', icon: 'eye', action: () => this.toggleAnn() } : null,
      '-',
    ];
    if (this.isPdf) items.push(
      { label: 'Previous Page', icon: 'chevron-left', disabled: this.page <= 1, action: () => this.goPage(this.page - 1) },
      { label: 'Next Page', icon: 'chevron-right', disabled: !!this.pages && this.page >= this.pages, action: () => this.goPage(this.page + 1) },
      '-', { label: 'Open in Browser Tab', icon: 'external', action: () => this.openInTab() });
    else items.push(
      { label: 'Rotate Left', icon: 'rotate-ccw', action: () => this.rotate(-90) },
      { label: 'Rotate Right', icon: 'rotate-cw', action: () => this.rotate(90) },
      this.shapes.length ? { label: 'Export Marked-Up Copy', icon: 'download', action: () => this.exportMarked() } : null,
      '-', { label: 'Open in Draw', icon: 'pen-tool', action: () => this.ctx.open('draw', { id: n.id }) });
    items.push({ label: 'Mail as Attachment', icon: 'mail', action: () => this.mailIt() }, { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) });
    return items.filter(Boolean);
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
    this.drawMarkup();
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
    Object.assign(this.frame2.style, { width: w * s + 'px', height: hh * s + 'px', transform: `rotate(${a.rotate}deg) scaleX(${a.flip ? -1 : 1})` });
    this.drawMarkup();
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
    const edit = { title: 'Edit', items: [
      { label: 'Undo Last Annotation', icon: 'rotate-ccw', shortcut: this.markup ? 'Mod+Z' : null, disabled: !this.shapes.length, action: () => this.undoMark() },
      '-',
      { label: 'Markup', icon: 'pencil', checked: this.markup, shortcut: 'Alt+A', disabled: !has, action: () => this.setMarkup(!this.markup) },
      ...TOOLS.map(t => ({ label: t.label, icon: t.icon, checked: this.markup && this.tool === t.id, disabled: !has, action: () => this.setTool(t.id) })),
      '-',
      { label: this.showAnn ? 'Hide Markup' : 'Show Markup', icon: 'eye', disabled: !has, action: () => this.toggleAnn() },
      { label: this.isPdf ? 'Clear Markup on This Page' : 'Clear Markup', icon: 'trash', disabled: !this.shapes.length, action: () => this.clearMarks() },
      this.isPdf ? null : { label: 'Export Marked-Up Copy', icon: 'download', disabled: !this.shapes.length, action: () => this.exportMarked() },
      { label: 'Draw Signature…', icon: 'pen-tool', action: () => this.signatureSheet() },
    ].filter(Boolean) };
    if (this.isPdf) {
      const max = this.pages;
      return [file, edit,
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
    return [file, edit,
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
      // 2 · open: mark it up, and what you do with the document
      this.markupSection(),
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
      // 2 · open: mark it up
      this.markupSection(),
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
