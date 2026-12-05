// Draw: a small vector graphics editor. The window is only the desk with its artboards; every
// tool — drawing tools, fill (solid or gradient) & stroke, text, arrangement, groups, boolean
// operations, artboards, layers — lives in the inspector (and the right-click menu). Drawings
// are saved as .svg pictures of their first artboard (viewable everywhere) and keep the whole
// drawing in the file's meta, so they stay editable. Model helpers: lib/draw-geom.js; boolean
// operations: lib/draw-bool.js.
import { h, uid, clamp, rafThrottle, toast, modDown } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { COLORS } from '../core/colors.js';
import * as G from './lib/draw-geom.js';
import { combine } from './lib/draw-bool.js';

const NS = 'http://www.w3.org/2000/svg';
const TOOLS = [
  { value: 'select', icon: 'pointer', title: 'Select & Move (V)', key: 'V' },
  { value: 'rect', icon: 'square', title: 'Rectangle (R)', key: 'R' },
  { value: 'ellipse', icon: 'circle', title: 'Ellipse (O)', key: 'O' },
  { value: 'line', icon: 'slash', title: 'Line (L)', key: 'L' },
  { value: 'star', icon: 'star', title: 'Star & Polygon (S)', key: 'S' },
  { value: 'pen', icon: 'pen-tool', title: 'Pen — Freehand (P)', key: 'P' },
  { value: 'text', icon: 'type', title: 'Text (T)', key: 'T' },
];
const TYPE_LABEL = { star: 'Star', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', pen: 'Drawing', text: 'Text', image: 'Picture', group: 'Group', path: 'Shape' };
const FONTS = [
  { value: '-apple-system, BlinkMacSystemFont, Inter, system-ui, sans-serif', label: 'System Sans' },
  { value: 'Georgia, "New York", serif', label: 'Serif' },
  { value: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif', label: 'Rounded' },
  { value: 'ui-monospace, Menlo, monospace', label: 'Monospace' },
];
const PALETTE = ['#1c1c1e', '#ffffff', ...COLORS.filter(c => c.id !== 'gray').map(c => c.color)];
const SIZES = [{ value: '960x640', label: '960 × 640' }, { value: '800x800', label: 'Square' }, { value: '1280x720', label: '16 : 9' }, { value: '640x960', label: 'Portrait' }, { value: '1080x1350', label: 'Social Post' }];
const BOOL = [
  { op: 'union', label: 'Union', title: 'Union: merge the shapes into one' },
  { op: 'subtract', label: 'Subtract', title: 'Subtract: cut the front shapes out of the back one' },
  { op: 'intersect', label: 'Intersect', title: 'Intersect: keep only where all shapes overlap' },
  { op: 'exclude', label: 'Exclude', title: 'Exclude: keep where an odd number of shapes overlap' },
];
const el = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); return e; };
const isClosed = s => (s.children ? s.children.length > 0 && s.children.every(isClosed) : G.CLOSED.has(s.type));
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let clipboard = null; // copied shapes (JSON), shared by every Draw window

class Draw {
  mount(root, params, ctx) {
    this.ctx = ctx;
    this.iid = uid('dw');
    this.fileId = null;
    this.doc = { w: 960, h: 640, bg: '#ffffff', shapes: [] };
    const n = params.id ? vfs.get(params.id) : null;
    if (n?.meta?.drawing) { this.fileId = n.id; this.doc = structuredClone(n.meta.drawing); }
    G.ensureArtboards(this.doc);
    G.fitGroups(this.doc.shapes);
    this.ab = 0;            // the active artboard (exports, the Artboard section)
    this.scope = null;      // the group you've entered (double-click), or null for the top level
    this.snap = params.snap !== false;
    this.guides = [];
    this.zoom = 1;
    this.tool = 'select';
    this.sel = new Set();
    this.style = { fill: '#3b82f6', stroke: null, strokeWidth: 3, opacity: 1 };
    this.undoStack = []; this.redoStack = []; this.lastPush = { key: null, t: 0 };

    this.svg = el('svg', { class: 'draw-svg' });
    const defs = el('defs');
    const filter = el('filter', { id: this.iid + '-sh', x: '-10%', y: '-10%', width: '120%', height: '125%' });
    filter.append(el('feDropShadow', { dx: 0, dy: 3, stdDeviation: 7, 'flood-color': '#000', 'flood-opacity': 0.13 }));
    defs.append(filter);
    this.boardsG = el('g', { class: 'boards' });
    this.shapesG = el('g', { class: 'shapes' });
    this.overlay = el('g', { class: 'overlay' });
    this.svg.append(defs, this.boardsG, this.shapesG, this.overlay);
    this.desk = h('div', { class: 'draw-desk', tabIndex: 0 }, this.svg);
    root.append(this.desk);
    this.svg.addEventListener('pointerdown', e => this.onDown(e));
    this.svg.addEventListener('dblclick', e => this.onDouble(e));
    this.desk.addEventListener('pointerdown', e => { if (e.target === this.desk && e.button === 0) { this.scope = null; this.select([]); } });
    this.desk.addEventListener('keydown', e => this.onKey(e));
    this.emitSel = rafThrottle(() => this.ctx.emit('selectionchange', { ids: [...this.sel], tool: this.tool, ab: this.ab }));
    this.render();
    this.updateTitle();
    this.emitSel();
  }
  focus() { this.desk.focus({ preventScroll: true }); }
  serialize() { return { ...(this.fileId ? { id: this.fileId } : {}), ...(this.snap ? {} : { snap: false }) }; }
  unmount() { if (this.dirty) this.save(); }
  // shared hooks
  document() { return this.fileId; }
  selectedNodes() { return []; }

  // ------------------------------------------------------------------ model
  get shapes() { return this.doc.shapes; }
  get board() { return this.doc.artboards[clamp(this.ab, 0, this.doc.artboards.length - 1)]; }
  /** Every selected shape, in z order (back to front). */
  get selected() { return [...G.walk(this.shapes)].map(x => x[0]).filter(s => this.sel.has(s.id)); }
  /** Selected shapes without those whose group is selected too. */
  roots() {
    const out = [];
    const go = (list, inSel) => { for (const s of list) { const on = this.sel.has(s.id); if (on && !inSel) out.push(s); if (s.children) go(s.children, inSel || on); } };
    go(this.shapes, false);
    return out;
  }
  find(id) { return G.find(this.shapes, id); }
  /** The selectable shape under a DOM target: the top-level item, or a child of the entered group. */
  pick(target) {
    const leafId = target?.closest?.('.shapes [data-id]')?.dataset.id;
    const path = leafId ? G.pathTo(this.shapes, leafId) : [];
    if (!path.length) return null;
    if (this.scope) { const i = path.findIndex(p => p.id === this.scope); if (i >= 0 && path[i + 1]) return path[i + 1]; }
    return path[0];
  }
  pushUndo(key = null) {
    const now = Date.now();
    if (key && key === this.lastPush.key && now - this.lastPush.t < 700) { this.lastPush.t = now; return; } // coalesce slider drags
    this.lastPush = { key, t: now };
    this.undoStack.push(JSON.stringify(this.doc));
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
  }
  undo() { if (!this.undoStack.length) return; this.redoStack.push(JSON.stringify(this.doc)); this.doc = JSON.parse(this.undoStack.pop()); this.afterHistory(); }
  redo() { if (!this.redoStack.length) return; this.undoStack.push(JSON.stringify(this.doc)); this.doc = JSON.parse(this.redoStack.pop()); this.afterHistory(); }
  afterHistory() {
    G.ensureArtboards(this.doc);
    [...this.sel].forEach(id => this.find(id) || this.sel.delete(id));
    if (this.scope && !this.find(this.scope)) this.scope = null;
    this.ab = Math.min(this.ab, this.doc.artboards.length - 1);
    this.changed();
  }
  changed() {
    G.fitGroups(this.shapes);
    this.render(); this.emitSel();
    this.dirty = true; clearTimeout(this.saveT); this.saveT = setTimeout(() => this.save(), 800);
    this.updateTitle();
  }
  select(ids) {
    this.sel = new Set(ids);
    if (this.scope && ![...this.sel].every(id => G.pathTo(this.shapes, id).some(p => p.id === this.scope && p.id !== id))) this.scope = null;
    this.renderOverlay(); this.emitSel();
  }
  setTool(t) { this.tool = t; this.svg.dataset.tool = t; this.emitSel(); }

  setProp(key, value) {
    const copy = () => (value && typeof value === 'object' ? structuredClone(value) : value);
    if (!this.sel.size) { this.style[key] = copy(); this.emitSel(); return; } // default style for new shapes
    this.pushUndo('prop:' + key);
    for (const s of this.roots()) {
      if (s.children && key !== 'opacity') G.leaves(s).forEach(l => { l[key] = copy(); });
      else s[key] = copy();
    }
    this.changed();
  }
  setGeom(key, value) {
    const [s] = this.roots();
    if (!s || Number.isNaN(value)) return;
    this.pushUndo('geom:' + key);
    if (s.children || key === 'x' || key === 'y') {
      const b = G.normRect(s);
      if (key === 'x') G.translate(s, value - b.x, 0);
      else if (key === 'y') G.translate(s, 0, value - b.y);
      else if (key === 'w' || key === 'h') G.scaleShape(s, b, { ...b, [key]: Math.max(1, value) });
    } else s[key] = value;
    this.changed();
  }

  newShape(type, x, y) {
    const st = this.style;
    const s = { id: uid('s'), type, x, y, w: 0, h: 0, fill: st.fill && typeof st.fill === 'object' ? structuredClone(st.fill) : st.fill, stroke: st.stroke, strokeWidth: st.strokeWidth, opacity: st.opacity, radius: 0, rotation: 0 };
    if (type === 'line' || type === 'pen') { s.fill = null; s.stroke = st.stroke || G.firstColor(st.fill) || '#1c1c1e'; }
    if (type === 'star') Object.assign(s, { points: st.points || 5, inner: st.inner ?? 0.5 });
    if (type === 'text') Object.assign(s, { text: 'Text', fontSize: 40, font: FONTS[0].value, bold: true, fill: s.fill || '#1c1c1e', stroke: null });
    return s;
  }

  // ------------------------------------------------------------------ rendering
  viewBox() {
    const wb = G.worldBox(this.doc), top = this.doc.artboards.length > 1 ? 26 / this.zoom : 0;
    return { x: wb.x, y: wb.y - top, w: wb.w, h: wb.h + top };
  }
  render() {
    const vb = this.viewBox();
    this.svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    this.svg.setAttribute('width', vb.w * this.zoom);
    this.svg.setAttribute('height', vb.h * this.zoom);
    this.svg.dataset.tool = this.tool;
    this.boardsG.replaceChildren(...this.doc.artboards.map((a, i) => el('rect', { class: 'ab', 'data-board': i, x: a.x, y: a.y, width: a.w, height: a.h, fill: a.bg, filter: `url(#${this.iid}-sh)` })));
    this.shapesG.replaceChildren(...this.shapes.map(s => this.shapeEl(s)));
    // measure text so selection boxes fit
    let measured = false;
    for (const [s] of G.walk(this.shapes)) if (s.type === 'text') {
      const t = this.shapesG.querySelector(`[data-id="${s.id}"] text`);
      if (t) { const b = t.getBBox(); s.w = Math.round(b.width); s.h = Math.round(b.height); measured = true; }
    }
    if (measured) G.fitGroups(this.shapes);
    this.renderOverlay();
  }

  paint(s, g, key = 'fill') {
    const f = s[key];
    if (!f) return 'none';
    if (typeof f !== 'object') return f;
    const spec = G.gradientSpec(f), id = `${this.iid}-${s.id}-${key}`;
    const grad = el(spec.tag, { id, ...spec.attrs });
    spec.stops.forEach(st => grad.append(el('stop', { offset: st.o, 'stop-color': st.c })));
    const defs = el('defs');
    defs.append(grad);
    g.append(defs);
    return `url(#${id})`;
  }

  shapeEl(s) {
    const g = el('g', { 'data-id': s.id, opacity: s.opacity ?? 1, transform: s.rotation && !s.children ? `rotate(${s.rotation} ${s.x + s.w / 2} ${s.y + s.h / 2})` : null });
    if (s.children) { g.append(...s.children.map(c => this.shapeEl(c))); return g; }
    const paint = { fill: this.paint(s, g), stroke: s.stroke || 'none', 'stroke-width': s.stroke ? s.strokeWidth : null, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    const n = G.normRect(s);
    switch (s.type) {
      case 'rect': g.append(el('rect', { x: n.x, y: n.y, width: n.w, height: n.h, rx: s.radius || 0, ...paint, 'pointer-events': 'all' })); break;
      case 'ellipse': g.append(el('ellipse', { cx: n.x + n.w / 2, cy: n.y + n.h / 2, rx: n.w / 2, ry: n.h / 2, ...paint, 'pointer-events': 'all' })); break;
      case 'line': {
        const pts = { x1: s.x, y1: s.y, x2: s.x + s.w, y2: s.y + s.h };
        g.append(el('line', { ...pts, ...paint }), el('line', { ...pts, class: 'hit', stroke: 'transparent', 'stroke-width': 14 }));
        break;
      }
      case 'pen': {
        const dAttr = (s.pts || []).map(([u, v], i) => `${i ? 'L' : 'M'}${(s.x + u * s.w).toFixed(1)} ${(s.y + v * s.h).toFixed(1)}`).join(' ');
        g.append(el('path', { d: dAttr, ...paint }), el('path', { d: dAttr, class: 'hit', fill: 'none', stroke: 'transparent', 'stroke-width': 14 }));
        break;
      }
      case 'path': g.append(el('path', { d: G.pathD(s), 'fill-rule': 'evenodd', ...paint, 'pointer-events': 'all' })); break;
      case 'text': {
        const t = el('text', { x: s.x, y: s.y + s.fontSize * 0.82, 'font-size': s.fontSize, 'font-family': s.font, 'font-weight': s.bold ? 700 : 400, fill: paint.fill, stroke: s.stroke || 'none', 'stroke-width': s.stroke ? s.strokeWidth : null });
        String(s.text || '').split('\n').forEach((line, i) => { const ts = el('tspan', { x: s.x, dy: i ? s.fontSize * 1.2 : 0 }); ts.textContent = line || ' '; t.append(ts); });
        g.append(t);
        break;
      }
      case 'star': g.append(el('polygon', { points: G.starPts(n, s.points || 5, s.inner ?? 0.5).map(p => p.map(v => v.toFixed(1)).join(',')).join(' '), ...paint, 'pointer-events': 'all' })); break;
      case 'image': g.append(el('image', { href: s.href, x: n.x, y: n.y, width: n.w, height: n.h, preserveAspectRatio: 'none' })); break;
    }
    return g;
  }

  renderOverlay() {
    const z = this.zoom, hs = 9 / z, sw = 1.5 / z;
    const kids = [];
    if (this.doc.artboards.length > 1) this.doc.artboards.forEach((a, i) => {
      const t = el('text', { class: 'ab-label' + (i === this.ab ? ' on' : ''), 'data-ab': i, x: a.x, y: a.y - 8 / z, 'font-size': 12 / z });
      t.textContent = a.name;
      kids.push(t);
    });
    if (this.scope) {
      const g = this.find(this.scope)?.s;
      if (g) { const n = G.normRect(g); kids.push(el('rect', { x: n.x - 4 / z, y: n.y - 4 / z, width: n.w + 8 / z, height: n.h + 8 / z, class: 'scope-box', 'stroke-width': 1 / z, 'stroke-dasharray': `${4 / z} ${3 / z}` })); }
    }
    const roots = this.roots();
    for (const s of roots) {
      const n = G.normRect(s);
      const g = el('g', { transform: s.rotation && !s.children ? `rotate(${s.rotation} ${s.x + s.w / 2} ${s.y + s.h / 2})` : null });
      g.append(el('rect', { x: n.x, y: n.y, width: Math.max(n.w, 1), height: Math.max(n.h, 1), class: 'sel-box' + (s.children ? ' group' : ''), 'stroke-width': sw }));
      if (roots.length === 1 && s.type !== 'text') {
        const pts = s.type === 'line'
          ? [['p1', s.x, s.y], ['p2', s.x + s.w, s.y + s.h]]
          : [['nw', n.x, n.y], ['n', n.x + n.w / 2, n.y], ['ne', n.x + n.w, n.y], ['e', n.x + n.w, n.y + n.h / 2], ['se', n.x + n.w, n.y + n.h], ['s', n.x + n.w / 2, n.y + n.h], ['sw', n.x, n.y + n.h], ['w', n.x, n.y + n.h / 2]];
        for (const [dir, x, y] of pts) g.append(el('rect', { x: x - hs / 2, y: y - hs / 2, width: hs, height: hs, class: 'handle', 'data-handle': dir, 'stroke-width': sw }));
      }
      kids.push(g);
    }
    for (const gd of this.guides) kids.push(el('line', { ...gd, class: 'guide', 'stroke-width': 1 / z }));
    this.overlay.replaceChildren(...kids);
  }

  // ------------------------------------------------------------------ pointer
  pt(e) {
    const p = this.svg.createSVGPoint();
    p.x = e.clientX; p.y = e.clientY;
    const r = p.matrixTransform(this.svg.getScreenCTM().inverse());
    return { x: Math.round(r.x), y: Math.round(r.y) };
  }
  boardAt(p) { return this.doc.artboards.findIndex(a => p.x >= a.x && p.x <= a.x + a.w && p.y >= a.y && p.y <= a.y + a.h); }

  onDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    this.desk.focus({ preventScroll: true });
    if (e.target.dataset?.ab != null) { this.setBoard(+e.target.dataset.ab, false); return; }
    const p0 = this.pt(e);
    const bi = this.boardAt(p0);
    if (bi >= 0 && bi !== this.ab) { this.ab = bi; this.renderOverlay(); this.emitSel(); }
    const handle = e.target.dataset?.handle;
    if (this.tool !== 'select') return this.createDrag(e, p0);
    if (handle) return this.resizeDrag(e, p0, handle);
    const hit = this.pick(e.target);
    if (!hit) { if (!e.shiftKey && !modDown(e)) this.scope = null; return this.marquee(e, p0); }
    if (e.shiftKey || modDown(e)) { this.sel.has(hit.id) ? this.sel.delete(hit.id) : this.sel.add(hit.id); this.select([...this.sel]); return; }
    if (!this.sel.has(hit.id)) this.select([hit.id]);
    this.moveDrag(e, p0);
  }
  onDouble(e) {
    const leafId = e.target?.closest?.('.shapes [data-id]')?.dataset.id;
    if (!leafId) return;
    const hit = this.pick(e.target);
    if (hit?.children) {
      // enter the group: select the child under the pointer
      this.scope = hit.id;
      const next = this.pick(e.target);
      if (next) this.select([next.id]);
      return;
    }
    if (hit?.type === 'text') setTimeout(() => document.querySelector('#panel .f-textarea textarea, #panel textarea')?.focus(), 30);
  }

  drag(onMove, onUp) {
    document.body.classList.add('wm-dragging');
    const mv = ev => onMove(this.pt(ev), ev);
    const up = ev => {
      window.removeEventListener('pointermove', mv, true);
      window.removeEventListener('pointerup', up, true);
      document.body.classList.remove('wm-dragging');
      onUp?.(this.pt(ev), ev);
    };
    window.addEventListener('pointermove', mv, true);
    window.addEventListener('pointerup', up, true);
  }

  createDrag(e, p0) {
    this.pushUndo();
    const s = this.newShape(this.tool, p0.x, p0.y);
    if (s.type === 'text') {
      this.shapes.push(s);
      this.setTool('select');
      this.select([s.id]);
      this.changed();
      setTimeout(() => { const t = document.querySelector('#panel textarea'); t?.focus(); t?.select(); }, 40);
      return;
    }
    const pts = [[p0.x, p0.y]];
    this.shapes.push(s);
    this.sel = new Set([s.id]);
    this.scope = null;
    this.drag((p, ev) => {
      if (s.type === 'pen') { pts.push([p.x, p.y]); fitPen(s, pts); }
      else if (s.type === 'line') { s.w = p.x - p0.x; s.h = p.y - p0.y; if (ev.shiftKey) snapLine(s); }
      else {
        s.w = p.x - p0.x; s.h = p.y - p0.y;
        if (ev.shiftKey) { const m = Math.max(Math.abs(s.w), Math.abs(s.h)); s.w = Math.sign(s.w || 1) * m; s.h = Math.sign(s.h || 1) * m; }
      }
      this.render();
    }, () => {
      if (s.type !== 'line' && s.type !== 'pen') {
        Object.assign(s, G.normRect(s));
        if (s.w < 4 && s.h < 4) Object.assign(s, { x: p0.x - 70, y: p0.y - 50, w: 140, h: 100 }); // a click makes a default shape
      }
      if (s.type === 'pen' && pts.length < 2) this.doc.shapes = this.shapes.filter(x => x !== s);
      this.setTool('select');
      this.select(this.shapes.includes(s) ? [s.id] : []);
      this.changed();
    });
  }

  // ---- smart guides: edges and centres of other shapes and of the artboards
  snapTargets(exclude) {
    const xs = [], ys = [];
    const skip = new Set(exclude.flatMap(s => [...G.walk([s])].map(x => x[0].id)));
    const list = this.scope ? this.find(this.scope)?.s.children || this.shapes : this.shapes;
    for (const s of list) {
      if (skip.has(s.id)) continue;
      const b = G.normRect(s);
      for (const v of [b.x, b.x + b.w / 2, b.x + b.w]) xs.push({ v, a: b.y, b: b.y + b.h });
      for (const v of [b.y, b.y + b.h / 2, b.y + b.h]) ys.push({ v, a: b.x, b: b.x + b.w });
    }
    for (const a of this.doc.artboards) {
      for (const v of [a.x, a.x + a.w / 2, a.x + a.w]) xs.push({ v, a: a.y, b: a.y + a.h });
      for (const v of [a.y, a.y + a.h / 2, a.y + a.h]) ys.push({ v, a: a.x, b: a.x + a.w });
    }
    return { xs, ys };
  }
  /** Best snap of any of `vals` to a target: { d, t } or null. */
  snapOne(vals, targets) {
    const th = 6 / this.zoom;
    let best = null;
    for (const t of targets) for (const v of vals) { const d = t.v - v; if (Math.abs(d) <= th && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, t }; }
    return best;
  }
  guideLines(box, bx, by) {
    const out = [], o = 14 / this.zoom; // overshoot, so a guide along shared edges still shows
    if (bx) out.push({ x1: bx.t.v, x2: bx.t.v, y1: Math.min(bx.t.a, box.y) - o, y2: Math.max(bx.t.b, box.y + box.h) + o });
    if (by) out.push({ y1: by.t.v, y2: by.t.v, x1: Math.min(by.t.a, box.x) - o, x2: Math.max(by.t.b, box.x + box.w) + o });
    return out;
  }

  moveDrag(e, p0) {
    const roots = this.roots();
    const box0 = G.unionBox(roots.map(G.normRect));
    const targets = this.snap ? this.snapTargets(roots) : null;
    let moved = false, applied = { x: 0, y: 0 };
    this.drag((p, ev) => {
      let dx = p.x - p0.x, dy = p.y - p0.y;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      if (!moved) { moved = true; this.pushUndo(); }
      this.guides = [];
      if (targets && !modDown(ev)) {
        const b = { ...box0, x: box0.x + dx, y: box0.y + dy };
        const bx = this.snapOne([b.x, b.x + b.w / 2, b.x + b.w], targets.xs);
        const by = this.snapOne([b.y, b.y + b.h / 2, b.y + b.h], targets.ys);
        if (bx) dx += bx.d;
        if (by) dy += by.d;
        this.guides = this.guideLines({ ...box0, x: box0.x + dx, y: box0.y + dy }, bx, by);
      }
      for (const s of roots) G.translate(s, dx - applied.x, dy - applied.y);
      applied = { x: dx, y: dy };
      G.fitGroups(this.shapes);
      this.render(); this.emitSel();
    }, () => { this.guides = []; if (moved) this.changed(); else this.renderOverlay(); });
  }

  resizeDrag(e, p0, dir) {
    const [s] = this.roots();
    if (!s) return;
    this.pushUndo();
    const o = structuredClone(s), n0 = G.normRect(o);
    const targets = this.snap && dir.length <= 2 && dir[0] !== 'p' ? this.snapTargets([s]) : null;
    this.drag((p, ev) => {
      this.guides = [];
      if (dir === 'p1') { s.x = p.x; s.y = p.y; s.w = o.x + o.w - p.x; s.h = o.y + o.h - p.y; }
      else if (dir === 'p2') { s.w = p.x - o.x; s.h = p.y - o.y; if (ev.shiftKey) snapLine(s); }
      else {
        let { x, y, w, h: hh } = n0;
        const dx = p.x - p0.x, dy = p.y - p0.y;
        if (dir.includes('e')) w = n0.w + dx;
        if (dir.includes('s')) hh = n0.h + dy;
        if (dir.includes('w')) { x = n0.x + dx; w = n0.w - dx; }
        if (dir.includes('n')) { y = n0.y + dy; hh = n0.h - dy; }
        if (ev.shiftKey && n0.w && n0.h) { const r = n0.w / n0.h; if (Math.abs(w / r) > Math.abs(hh)) hh = w / r; else w = hh * r; }
        else if (targets && !modDown(ev)) {
          const bx = dir.includes('e') ? this.snapOne([x + w], targets.xs) : dir.includes('w') ? this.snapOne([x], targets.xs) : null;
          const by = dir.includes('s') ? this.snapOne([y + hh], targets.ys) : dir.includes('n') ? this.snapOne([y], targets.ys) : null;
          if (bx) { if (dir.includes('e')) w += bx.d; else { x += bx.d; w -= bx.d; } }
          if (by) { if (dir.includes('s')) hh += by.d; else { y += by.d; hh -= by.d; } }
          this.guides = this.guideLines(G.normRect({ x, y, w, h: hh }), bx, by);
        }
        if (s.children) {
          const fresh = structuredClone(o);
          G.scaleShape(fresh, n0, G.normRect({ x, y, w, h: hh }));
          s.children = fresh.children;
          G.fitGroups([s]);
        } else {
          Object.assign(s, { x, y, w, h: hh });
          Object.assign(s, G.normRect(s));
        }
      }
      G.fitGroups(this.shapes);
      this.render(); this.emitSel();
    }, () => { this.guides = []; this.changed(); });
  }

  marquee(e, p0) {
    const box = el('rect', { class: 'marquee', 'stroke-width': 1 / this.zoom });
    this.overlay.append(box);
    const base = e.shiftKey || modDown(e) ? new Set(this.sel) : new Set();
    const list = this.scope ? this.find(this.scope)?.s.children || this.shapes : this.shapes;
    let moved = false;
    this.drag(p => {
      moved = true;
      const r = G.normRect({ x: p0.x, y: p0.y, w: p.x - p0.x, h: p.y - p0.y });
      Object.entries({ x: r.x, y: r.y, width: r.w, height: r.h }).forEach(([k, v]) => box.setAttribute(k, v));
      const hit = list.filter(s => { const n = G.normRect(s); return n.x < r.x + r.w && n.x + n.w > r.x && n.y < r.y + r.h && n.y + n.h > r.y; });
      this.sel = new Set([...base, ...hit.map(s => s.id)]);
      this.renderOverlay();
      this.overlay.append(box);
    }, () => { box.remove(); this.select(moved ? [...this.sel] : [...base]); });
  }

  onKey(e) {
    if (e.target !== this.desk) return;
    const step = e.shiftKey ? 10 : 1;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (nudge && this.sel.size) {
      e.preventDefault();
      this.pushUndo('nudge');
      for (const s of this.roots()) G.translate(s, nudge[0], nudge[1]);
      this.changed();
    } else if (e.key === 'Escape') {
      if (this.scope) { const g = this.scope; this.scope = null; this.select([g]); }
      else this.select([]);
    } else if (e.key === 'Enter' && this.roots().length === 1 && this.roots()[0].children) {
      e.preventDefault();
      const g = this.roots()[0];
      this.scope = g.id;
      this.select([g.children[g.children.length - 1].id]);
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1) {
      // single-key tools (V, R, O, L, S, P, T); they live in the inspector, not in a menu
      const t = TOOLS.find(x => x.key === e.key.toUpperCase());
      if (t) { e.preventDefault(); this.setTool(t.value); }
    }
  }

  // ------------------------------------------------------------------ commands
  /** Take shapes out of the tree (empty groups disappear). */
  detach(list) {
    for (const s of list) { const f = this.find(s.id); if (f) f.list.splice(f.list.indexOf(f.s), 1); }
    const prune = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i].children) { prune(arr[i].children); if (!arr[i].children.length) arr.splice(i, 1); } };
    prune(this.doc.shapes);
  }
  /** The list new shapes go into: the entered group's children, or the top level. */
  get scopeList() { return (this.scope && this.find(this.scope)?.s.children) || this.shapes; }
  deleteSel() {
    const roots = this.roots();
    if (!roots.length) return;
    this.pushUndo();
    this.detach(roots);
    this.sel.clear();
    if (this.scope && !this.find(this.scope)) this.scope = null;
    this.changed();
  }
  duplicate() {
    const roots = this.roots();
    if (!roots.length) return;
    this.pushUndo();
    const copies = roots.map(s => { const c = G.reid(s, uid); G.translate(c, 20, 20); const f = this.find(s.id); f.list.splice(f.list.indexOf(s) + 1, 0, c); return c; });
    this.sel = new Set(copies.map(c => c.id));
    this.changed();
  }
  copy() { const r = this.roots(); if (r.length) { clipboard = JSON.stringify(r); this.pasteN = 0; } }
  cut() { if (!this.sel.size) return; this.copy(); this.deleteSel(); }
  paste() {
    if (!clipboard) return;
    this.pushUndo();
    const src = JSON.parse(clipboard);
    this.pasteN = (this.pasteN || 0) + 1;
    const exists = src.some(s => this.find(s.id));
    const copies = src.map(s => { const c = G.reid(s, uid); if (exists) G.translate(c, 20 * this.pasteN, 20 * this.pasteN); return c; });
    this.scopeList.push(...copies);
    this.sel = new Set(copies.map(c => c.id));
    this.changed();
  }
  selectAll() { this.select(this.scopeList.map(s => s.id)); }

  group() {
    const roots = this.roots();
    if (roots.length < 2) return;
    this.pushUndo();
    const anchor = roots[roots.length - 1], f = this.find(anchor.id);
    const g = { id: uid('s'), type: 'group', children: roots, opacity: 1, x: 0, y: 0, w: 0, h: 0 };
    this.detach(roots.slice(0, -1));
    const f2 = this.find(anchor.id);
    f2.list[f2.list.indexOf(anchor)] = g;
    this.scope = f.parent ? f.parent.id : null;
    this.sel = new Set([g.id]);
    this.changed();
  }
  ungroup() {
    const groups = this.roots().filter(s => s.children);
    if (!groups.length) return;
    this.pushUndo();
    const ids = [];
    for (const g of groups) {
      const f = this.find(g.id);
      g.children.forEach(c => { if ((g.opacity ?? 1) !== 1) c.opacity = (c.opacity ?? 1) * g.opacity; ids.push(c.id); });
      f.list.splice(f.list.indexOf(g), 1, ...g.children);
    }
    this.sel = new Set(ids);
    this.changed();
  }
  arrange(how) {
    const roots = this.roots();
    if (!roots.length) return;
    this.pushUndo();
    const lists = new Set(roots.map(s => this.find(s.id).list));
    for (const list of lists) {
      const on = s => this.sel.has(s.id);
      const sel = list.filter(on), rest = list.filter(s => !on(s));
      let arr;
      if (how === 'front') arr = [...rest, ...sel];
      else if (how === 'back') arr = [...sel, ...rest];
      else {
        const d = how === 'forward' ? 1 : -1;
        arr = [...list];
        const idxs = arr.map((s, i) => (on(s) ? i : -1)).filter(i => i >= 0);
        for (const i of d > 0 ? idxs.reverse() : idxs) {
          const j = i + d;
          if (j < 0 || j >= arr.length || on(arr[j])) continue;
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
      }
      list.splice(0, list.length, ...arr);
    }
    this.changed();
  }
  align(how) {
    const sel = this.roots();
    if (sel.length < 2) return;
    this.pushUndo();
    const rs = sel.map(G.normRect);
    const L = Math.min(...rs.map(r => r.x)), R = Math.max(...rs.map(r => r.x + r.w));
    const T = Math.min(...rs.map(r => r.y)), B = Math.max(...rs.map(r => r.y + r.h));
    sel.forEach((s, i) => {
      const r = rs[i];
      let dx = 0, dy = 0;
      if (how === 'left') dx = L - r.x;
      if (how === 'hcenter') dx = (L + R) / 2 - (r.x + r.w / 2);
      if (how === 'right') dx = R - (r.x + r.w);
      if (how === 'top') dy = T - r.y;
      if (how === 'vcenter') dy = (T + B) / 2 - (r.y + r.h / 2);
      if (how === 'bottom') dy = B - (r.y + r.h);
      G.translate(s, dx, dy);
    });
    this.changed();
  }
  canBoolean() { const r = this.roots(); return r.length >= 2 && r.every(isClosed); }
  boolean(op) {
    const ordered = this.roots();
    if (ordered.length < 2) return;
    if (!ordered.every(isClosed)) { toast('Boolean operations work on closed shapes (not lines, text or pictures)'); return; }
    const unionAll = rs => combine(rs, 'union');
    const regions = ordered.map(s => G.outline(s, unionAll)).filter(r => r.length);
    const result = combine(regions, op);
    if (!result.length) { toast(op === 'intersect' ? 'The shapes don’t overlap' : 'Nothing would be left'); return; }
    const geo = G.pathFromRegion(result);
    const srcShape = op === 'subtract' ? ordered[0] : ordered[ordered.length - 1];
    const src = G.leaves(srcShape)[0];
    this.pushUndo();
    const path = { id: uid('s'), type: 'path', ...geo, fill: src.fill ?? (src.stroke ? null : '#3b82f6'), stroke: src.stroke || null, strokeWidth: src.strokeWidth || 3, opacity: srcShape.opacity ?? 1, rotation: 0 };
    if (path.fill && typeof path.fill === 'object') path.fill = structuredClone(path.fill);
    this.detach(ordered.filter(s => s !== srcShape));
    const f = this.find(srcShape.id);
    f.list[f.list.indexOf(srcShape)] = path;
    this.sel = new Set([path.id]);
    this.changed();
  }

  // ---- fills: solid or gradient
  fillOf(s) { return s ? G.leaves(s).find(l => l.type !== 'line' && l.type !== 'image')?.fill ?? null : this.style.fill; }
  setFillType(type) {
    const [s] = this.roots();
    const cur = this.fillOf(s);
    const base = G.firstColor(cur) || '#3b82f6';
    if (type === 'solid') return this.setProp('fill', base);
    if (cur && typeof cur === 'object') return this.setProp('fill', { ...cur, type });
    const other = base.toLowerCase() === '#8b5cf6' ? '#ec4899' : '#8b5cf6';
    this.setProp('fill', { type, angle: 90, stops: [{ o: 0, c: base }, { o: 1, c: other }] });
  }
  editGradient(fn) {
    const [s] = this.roots();
    const g = structuredClone(this.fillOf(s));
    if (!g || typeof g !== 'object') return;
    fn(g);
    this.setProp('fill', g);
  }
  addStop() {
    this.editGradient(g => {
      const st = [...g.stops].sort((a, b) => a.o - b.o);
      let best = 0;
      for (let i = 1; i < st.length - 1; i++) if (st[i + 1].o - st[i].o > st[best + 1].o - st[best].o) best = i;
      const a = st[best], b = st[best + 1] || a;
      g.stops = [...st.slice(0, best + 1), { o: +((a.o + b.o) / 2).toFixed(3), c: PALETTE[(st.length + 3) % PALETTE.length] }, ...st.slice(best + 1)];
    });
  }

  // ------------------------------------------------------------------ artboards
  setBoard(i, scroll = true) {
    this.ab = clamp(i, 0, this.doc.artboards.length - 1);
    this.renderOverlay(); this.emitSel();
    if (scroll) this.scrollToBoard();
  }
  scrollToBoard() {
    const a = this.board, vb = this.viewBox(), z = this.zoom;
    const left = this.svg.offsetLeft + (a.x - vb.x) * z - 32, top = this.svg.offsetTop + (a.y - vb.y) * z - 32;
    this.desk.scrollTo({ left: Math.max(0, left - Math.max(0, (this.desk.clientWidth - a.w * z) / 2 - 32)), top: Math.max(0, top), behavior: reduceMotion() ? 'auto' : 'smooth' });
  }
  uniqueBoardName() { let i = this.doc.artboards.length + 1; while (this.doc.artboards.some(a => a.name === `Artboard ${i}`)) i++; return `Artboard ${i}`; }
  /** Move the artboards from index i on (and the shapes on them) by dx. */
  shiftBoards(i, dx) {
    for (const a of this.doc.artboards.slice(i)) {
      for (const s of this.shapes) { const b = G.normRect(s), cx = b.x + b.w / 2, cy = b.y + b.h / 2; if (cx >= a.x && cx <= a.x + a.w && cy >= a.y && cy <= a.y + a.h) s._shift = dx; }
      a.x += dx;
    }
    for (const s of this.shapes) if (s._shift) { G.translate(s, s._shift, 0); delete s._shift; }
  }
  addArtboard() {
    this.pushUndo();
    const last = this.doc.artboards[this.doc.artboards.length - 1];
    this.doc.artboards.push({ id: uid('ab'), name: this.uniqueBoardName(), x: last.x + last.w + G.AB_GAP, y: last.y, w: last.w, h: last.h, bg: last.bg });
    this.changed();
    requestAnimationFrame(() => this.setBoard(this.doc.artboards.length - 1));
  }
  duplicateArtboard(i) {
    const a = this.doc.artboards[i];
    this.pushUndo();
    const inside = this.shapes.filter(s => { const b = G.normRect(s), cx = b.x + b.w / 2, cy = b.y + b.h / 2; return cx >= a.x && cx <= a.x + a.w && cy >= a.y && cy <= a.y + a.h; });
    const dx = a.w + G.AB_GAP;
    this.shiftBoards(i + 1, dx);
    this.doc.artboards.splice(i + 1, 0, { ...a, id: uid('ab'), name: a.name + ' Copy', x: a.x + dx });
    const copies = inside.map(s => { const c = G.reid(s, uid); G.translate(c, dx, 0); return c; });
    this.shapes.push(...copies);
    G.syncFirst(this.doc);
    this.changed();
    requestAnimationFrame(() => this.setBoard(i + 1));
  }
  deleteArtboard(i) {
    if (this.doc.artboards.length < 2) return;
    const a = this.doc.artboards[i];
    this.pushUndo();
    // its shapes go with it
    this.doc.shapes = this.shapes.filter(s => { const b = G.normRect(s); return !(b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h); });
    [...this.sel].forEach(id => this.find(id) || this.sel.delete(id));
    this.doc.artboards.splice(i, 1);
    if (i === 0) this.doc.artboards[0].x = a.x;
    G.layoutArtboards(this.doc);
    this.ab = Math.min(this.ab, this.doc.artboards.length - 1);
    this.changed();
    toast(`Deleted ${a.name}`, { undo: () => this.undo() });
  }
  resizeBoard(w, hh) {
    const a = this.board;
    if (!(w > 0 && hh > 0) || (a.w === w && a.h === hh)) return;
    this.pushUndo('absize');
    Object.assign(a, { w: Math.round(w), h: Math.round(hh) });
    G.layoutArtboards(this.doc);
    this.changed();
  }
  setZoom(z) { this.zoom = clamp(Math.round(z * 100) / 100, 0.1, 4); this.render(); this.emitSel(); }
  zoomToFit() {
    const vb = G.worldBox(this.doc);
    this.setZoom(Math.min(1, (this.desk.clientWidth - 72) / vb.w, (this.desk.clientHeight - 90) / vb.h));
  }

  // ------------------------------------------------------------------ files
  get node() { return this.fileId ? vfs.get(this.fileId) : null; }
  updateTitle() { this.ctx.setTitle((this.node?.name || 'Untitled Drawing') + (this.dirty ? ' — Edited' : '')); }
  /** An artboard as a standalone SVG (gradients included; shapes off the artboard are cropped). */
  exportSVG(i = 0) {
    const a = this.doc.artboards[i] || this.doc.artboards[0];
    const out = el('svg', { xmlns: NS, viewBox: `${a.x} ${a.y} ${a.w} ${a.h}`, width: a.w, height: a.h });
    out.append(el('rect', { x: a.x, y: a.y, width: a.w, height: a.h, fill: a.bg }));
    const g = this.shapesG.cloneNode(true);
    g.querySelectorAll('.hit').forEach(x => x.remove());
    g.querySelectorAll('[data-id]').forEach(x => x.removeAttribute('data-id'));
    g.removeAttribute('class');
    out.append(g);
    return new XMLSerializer().serializeToString(out);
  }
  fileBase(i) {
    const base = (this.node?.name || 'Drawing.svg').replace(/\.svg$/i, '');
    return this.doc.artboards.length > 1 ? `${base} — ${this.doc.artboards[i].name}` : base;
  }
  /** Real downloads, to the computer's own Downloads folder. */
  download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Exported ' + a.download);
  }
  exportFileSVG(i = this.ab) { this.download(new Blob([this.exportSVG(i)], { type: 'image/svg+xml' }), this.fileBase(i) + '.svg'); }
  exportPNG(i = this.ab, scale = 2) {
    const a = this.doc.artboards[i];
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = a.w * scale; c.height = a.h * scale;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => b && this.download(b, this.fileBase(i) + '.png'), 'image/png');
    };
    img.onerror = () => toast('Could not export this drawing');
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(this.exportSVG(i));
  }
  exportAll(kind) { this.doc.artboards.forEach((_, i) => setTimeout(() => (kind === 'png' ? this.exportPNG(i) : this.exportFileSVG(i)), i * 350)); }
  save() {
    clearTimeout(this.saveT);
    if (!this.shapes.length && !this.node) return;
    G.syncFirst(this.doc);
    const content = this.exportSVG(0), meta = { ...(this.node?.meta || {}), drawing: structuredClone(this.doc) };
    if (!this.node) {
      const n = vfs.create('pictures', 'Untitled Drawing.svg', { kind: 'image', content, meta });
      this.fileId = n.id;
    } else vfs.update(this.fileId, { content, meta });
    this.dirty = false;
    this.updateTitle();
  }

  acceptsDrop(p) { return (p.type === 'file' && vfs.get(p.id)?.kind === 'image') || p.type === 'text' || p.type === 'link'; }
  onDrop(p, { x, y } = {}) {
    const a = this.board;
    const at = x != null ? this.pt({ clientX: x, clientY: y }) : { x: a.x + a.w / 2, y: a.y + a.h / 2 };
    this.pushUndo();
    let s;
    if (p.type === 'file') {
      const n = vfs.get(p.id), sz = vfs.imageSize(n), k = Math.min(1, 320 / sz.w);
      s = { ...this.newShape('rect', 0, 0), type: 'image', href: vfs.imageURL(n), w: Math.round(sz.w * k), h: Math.round(sz.h * k), fill: null };
    } else {
      s = this.newShape('text', 0, 0);
      s.text = p.type === 'link' ? (p.title || p.url) : p.text;
      s.fontSize = 28;
    }
    s.x = at.x - (s.w || 0) / 2; s.y = at.y - (s.h || 0) / 2;
    this.scopeList.push(s);
    this.sel = new Set([s.id]);
    this.changed();
  }

  // ------------------------------------------------------------------ menus & inspector
  orderItems(has) {
    return [
      { label: 'Bring to Front', icon: 'arrow-up', shortcut: 'Mod+Shift+]', disabled: !has, action: () => this.arrange('front') },
      { label: 'Bring Forward', icon: 'chevron-up', shortcut: 'Mod+]', disabled: !has, action: () => this.arrange('forward') },
      { label: 'Send Backward', icon: 'chevron-down', shortcut: 'Mod+[', disabled: !has, action: () => this.arrange('backward') },
      { label: 'Send to Back', icon: 'arrow-down', shortcut: 'Mod+Shift+[', disabled: !has, action: () => this.arrange('back') },
    ];
  }
  boolItems() { const ok = this.canBoolean(); return BOOL.map(b => ({ label: b.label, disabled: !ok, action: () => this.boolean(b.op) })); }
  groupItems() {
    const r = this.roots();
    return [
      { label: 'Group', icon: 'layers', shortcut: 'Mod+G', disabled: r.length < 2, action: () => this.group() },
      { label: 'Ungroup', shortcut: 'Mod+Shift+G', disabled: !r.some(s => s.children), action: () => this.ungroup() },
    ];
  }
  canvasItems() {
    return [
      { label: 'Paste', icon: 'file-plus', shortcut: 'Mod+V', disabled: !clipboard, action: () => this.paste() },
      { label: 'Select All', shortcut: 'Mod+A', disabled: !this.shapes.length, action: () => this.selectAll() },
      '-',
      { label: 'Add Artboard', icon: 'plus', action: () => this.addArtboard() },
      { label: `Export ${this.board.name} as PNG…`, icon: 'download', action: () => this.exportPNG() },
      { label: 'Smart Guides', checked: this.snap, action: () => this.toggleSnap() },
    ];
  }
  shapeItems() {
    const has = this.sel.size > 0;
    return [
      { label: 'Cut', shortcut: 'Mod+X', action: () => this.cut() },
      { label: 'Copy', icon: 'copy', shortcut: 'Mod+C', action: () => this.copy() },
      { label: 'Paste', icon: 'file-plus', shortcut: 'Mod+V', disabled: !clipboard, action: () => this.paste() },
      { label: 'Duplicate', shortcut: 'Mod+D', action: () => this.duplicate() },
      '-',
      ...this.groupItems(),
      { header: 'Arrange' },
      ...this.orderItems(has),
      { header: 'Boolean' },
      ...this.boolItems(),
      '-',
      { label: 'Delete', icon: 'trash', danger: true, action: () => this.deleteSel() },
    ];
  }
  getContextMenu(e) {
    if (this.svg.contains(e.target)) {
      const hit = this.pick(e.target);
      if (hit && !this.sel.has(hit.id)) this.select([hit.id]);
      if (hit) return this.shapeItems();
      const bi = this.boardAt(this.pt(e));
      if (bi >= 0) this.setBoard(bi, false);
    }
    return this.canvasItems();
  }
  toggleSnap() { this.snap = !this.snap; this.ctx.persist?.(); this.emitSel(); }

  getMenu() {
    const has = this.sel.size > 0, multi = this.doc.artboards.length > 1;
    return [
      { title: 'File', items: [
        { label: 'New Drawing', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('draw', {}) },
        { label: 'Save', icon: 'save', shortcut: 'Mod+S', action: () => { this.save(); toast('Saved to Pictures'); } },
        { label: 'Show in Files', icon: 'folder', disabled: !this.node, action: () => this.ctx.reveal(this.node.id) },
        '-',
        { label: multi ? `Export ${this.board.name} as PNG…` : 'Export PNG…', icon: 'download', action: () => this.exportPNG() },
        { label: multi ? `Export ${this.board.name} as SVG…` : 'Export SVG…', icon: 'download', action: () => this.exportFileSVG() },
        multi ? { label: 'Export All Artboards as PNG…', action: () => this.exportAll('png') } : null,
      ].filter(Boolean) },
      { title: 'Edit', items: [
        { label: 'Undo', icon: 'rotate-ccw', shortcut: 'Mod+Z', disabled: !this.undoStack.length, action: () => this.undo(), pin: true },
        { label: 'Redo', icon: 'rotate-cw', shortcut: 'Mod+Shift+Z', disabled: !this.redoStack.length, action: () => this.redo(), pin: true },
        '-',
        { label: 'Cut', shortcut: 'Mod+X', disabled: !has, action: () => this.cut() },
        { label: 'Copy', icon: 'copy', shortcut: 'Mod+C', disabled: !has, action: () => this.copy() },
        { label: 'Paste', icon: 'file-plus', shortcut: 'Mod+V', disabled: !clipboard, action: () => this.paste() },
        { label: 'Duplicate', shortcut: 'Mod+D', disabled: !has, action: () => this.duplicate() },
        { label: 'Delete', icon: 'trash', shortcut: 'Backspace', disabled: !has, action: () => this.deleteSel() },
        { label: 'Select All', shortcut: 'Mod+A', action: () => this.selectAll() },
      ] },
      { title: 'View', items: [
        { label: 'Zoom In', icon: 'zoom-in', shortcut: 'Mod+=', action: () => this.setZoom(this.zoom * 1.25) },
        { label: 'Zoom Out', icon: 'zoom-out', shortcut: 'Mod+-', action: () => this.setZoom(this.zoom / 1.25) },
        { label: 'Actual Size', shortcut: 'Mod+0', action: () => this.setZoom(1) },
        { label: 'Zoom to Fit', action: () => this.zoomToFit() },
        '-',
        { label: 'Smart Guides', checked: this.snap, action: () => this.toggleSnap() },
        { label: 'Add Artboard', icon: 'plus', action: () => this.addArtboard() },
      ] },
      { title: 'Arrange', items: [
        ...this.groupItems(),
        '-',
        ...this.orderItems(has),
        '-',
        ...this.boolItems(),
      ] },
    ];
  }

  layerItems() {
    const out = [];
    const go = (list, depth, parent) => {
      for (let i = list.length - 1; i >= 0; i--) {
        const x = list[i];
        // labels stay stable while you type or drag, so the inspector doesn't rebuild
        out.push({
          id: x.id, label: `${TYPE_LABEL[x.type]} ${i + 1}`, color: x.children ? null : G.firstColor(x.fill) || x.stroke || '#999', icon: x.children ? 'layers' : null,
          labelStyle: depth ? `padding-left:${depth * 14}px` : null, active: this.sel.has(x.id),
          action: () => { this.scope = parent?.id || null; this.select([x.id]); },
          menu: () => { if (!this.sel.has(x.id)) { this.scope = parent?.id || null; this.select([x.id]); } return this.shapeItems(); },
        });
        if (x.children) go(x.children, depth + 1, x);
      }
    };
    go(this.shapes, 0, null);
    return out;
  }
  fillFields(s, prefix = '') {
    const f = this.fillOf(s), kind = f && typeof f === 'object' ? f.type : 'solid';
    const fields = [{ type: 'segmented', id: prefix + 'filltype', label: 'Fill', value: kind, options: [{ value: 'solid', label: 'Solid' }, { value: 'linear', label: 'Linear' }, { value: 'radial', label: 'Radial' }], onChange: v => this.setFillType(v) }];
    if (kind === 'solid') {
      fields.push({ type: 'color', id: prefix + 'fill', value: f, allowNone: true, swatches: PALETTE, onChange: c => this.setProp('fill', c) });
      return fields;
    }
    f.stops.forEach((st, i) => {
      fields.push({ type: 'color', id: `${prefix}stop${i}`, label: `Stop ${i + 1}`, value: st.c, swatches: PALETTE, onChange: c => this.editGradient(g => { g.stops[i].c = c; }) });
      fields.push({ type: 'slider', id: `${prefix}stoppos${i}`, label: 'Position', min: 0, max: 100, value: Math.round(st.o * 100), unit: '%', onInput: v => this.editGradient(g => { g.stops[i].o = v / 100; }) });
    });
    if (kind === 'linear') fields.push({ type: 'slider', id: prefix + 'gangle', label: 'Angle', min: 0, max: 360, value: f.angle ?? 90, default: 90, unit: '°', onInput: v => this.editGradient(g => { g.angle = v; }) });
    fields.push({ type: 'buttons', id: prefix + 'gstops', grow: true, buttons: [
      { label: 'Add Stop', icon: 'plus', disabled: f.stops.length >= 6, action: () => this.addStop() },
      { label: 'Remove', title: 'Remove the last stop', icon: 'minus', disabled: f.stops.length <= 2, action: () => this.editGradient(g => { g.stops.pop(); }) },
    ] });
    return fields;
  }

  getInspector() {
    const roots = this.roots(), s = roots[0];
    const sections = [
      // 1 · always open: the tools
      { title: 'Tools', action: { icon: 'plus', title: 'New Drawing (Alt+N)', action: () => this.ctx.open('draw', {}) }, fields: [
        { type: 'segmented', id: 'tool', value: this.tool, iconsOnly: true, options: TOOLS.map(t => ({ value: t.value, icon: t.icon, title: t.title })), onChange: v => this.setTool(v) },
      ] },
    ];
    const layers = { title: 'Layers', collapsed: true, fields: [{
      type: 'list', id: 'layers', empty: 'Nothing drawn yet', multi: true,
      onSelectMany: ids => { const p = this.find(ids[0])?.parent; this.scope = p?.id || null; this.select(ids); },
      items: this.layerItems(),
    }] };

    if (!s) {
      const a = this.board, multi = this.doc.artboards.length > 1;
      // nothing selected: style for the next shape, the artboards, then details
      sections.push({ title: 'New Shapes', fields: [
        ...this.fillFields(null, 'n'),
        { type: 'color', id: 'nstroke', label: 'Stroke', value: this.style.stroke, allowNone: true, swatches: PALETTE, onChange: c => this.setProp('stroke', c) },
        { type: 'slider', id: 'nsw', label: 'Stroke width', min: 1, max: 24, value: this.style.strokeWidth, unit: ' px', onInput: v => this.setProp('strokeWidth', v) },
        { type: 'note', id: 'hint', text: this.shapes.length ? 'Click a shape to select it; Shift-click or drag around shapes to select several. Double-click a group to work inside it.' : 'Pick a tool above and drag on the canvas. Drop a picture from Files onto the canvas to place it.' },
      ] });
      sections.push({ title: 'Artboards', action: { icon: 'plus', title: 'Add Artboard', action: () => this.addArtboard() }, fields: [{
        type: 'list', id: 'boards',
        items: this.doc.artboards.map((b, i) => ({
          id: b.id, label: b.name, sub: `${b.w} × ${b.h}`, icon: 'square', active: multi && i === this.ab,
          action: () => this.setBoard(i),
          menu: () => [
            { label: 'Export as PNG…', icon: 'download', action: () => this.exportPNG(i) },
            { label: 'Export as SVG…', icon: 'download', action: () => this.exportFileSVG(i) },
            '-',
            { label: 'Duplicate', icon: 'copy', action: () => this.duplicateArtboard(i) },
            { label: 'Delete', icon: 'trash', danger: true, disabled: !multi, action: () => this.deleteArtboard(i) },
          ],
        })),
      }, multi ? null : { type: 'note', id: 'abnote', text: 'Add artboards to keep several pictures side by side in one drawing. The file shows the first one.' }] });
      sections.push(layers);
      sections.push({ title: 'Artboard', collapsed: true, fields: [
        { type: 'text', id: 'abname', label: 'Name', value: a.name, onChange: v => { if (v.trim() && v !== a.name) { this.pushUndo(); a.name = v.trim(); this.changed(); } } },
        { type: 'select', id: 'size', label: 'Size', value: `${a.w}x${a.h}`, options: SIZES.some(z => z.value === `${a.w}x${a.h}`) ? SIZES : [{ value: `${a.w}x${a.h}`, label: `${a.w} × ${a.h}` }, ...SIZES], onChange: v => { const [w, hh] = v.split('x').map(Number); this.resizeBoard(w, hh); } },
        { type: 'number', id: 'abw', label: 'Width', value: a.w, min: 16, max: 8000, unit: 'px', onChange: v => this.resizeBoard(v, a.h) },
        { type: 'number', id: 'abh', label: 'Height', value: a.h, min: 16, max: 8000, unit: 'px', onChange: v => this.resizeBoard(a.w, v) },
        { type: 'color', id: 'bg', label: 'Background', value: a.bg, swatches: ['#ffffff', '#f4f1ea', '#1c1c1e', '#e8f1ff', '#fff4e5', '#eefbf3'], onChange: c => { this.pushUndo('bg'); a.bg = c || '#ffffff'; this.changed(); } },
        { type: 'slider', id: 'zoom', label: 'Zoom', min: 0.1, max: 3, step: 0.05, value: this.zoom, default: 1, format: v => Math.round(v * 100) + '%', onInput: v => this.setZoom(v) },
        { type: 'buttons', id: 'abexport', grow: true, buttons: [
          { label: 'Export PNG', icon: 'download', action: () => this.exportPNG() },
          { label: 'Export SVG', icon: 'download', action: () => this.exportFileSVG() },
        ] },
        this.node ? { type: 'buttons', id: 'canvasacts', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(this.node.id) }] } : null,
      ] });
      return { scope: 'draw', sections };
    }

    // 2 · open: what the selection looks like, and arranging it
    const multi = roots.length > 1;
    const leaf = G.leaves(s)[0] || s;
    const isLine = leaf.type === 'line' || leaf.type === 'pen';
    const noFill = roots.every(r => G.leaves(r).every(l => l.type === 'image' || l.type === 'line'));
    const allImages = roots.every(r => G.leaves(r).every(l => l.type === 'image'));
    const title = multi ? `${roots.length} Shapes` : s.children ? `Group of ${s.children.length}` : `${TYPE_LABEL[s.type]} Style`;
    const style = { title, fields: [
      noFill ? null : this.fillFields(s),
      allImages ? null : { type: 'color', id: 'stroke', label: 'Stroke', value: leaf.stroke, allowNone: true, swatches: PALETTE, onChange: c => this.setProp('stroke', c) },
      allImages || !leaf.stroke ? null : { type: 'slider', id: 'sw', label: 'Stroke width', min: 1, max: 40, value: leaf.strokeWidth, unit: ' px', onInput: v => this.setProp('strokeWidth', v) },
      { type: 'slider', id: 'op', label: 'Opacity', min: 0, max: 100, value: Math.round((s.opacity ?? 1) * 100), unit: '%', onInput: v => this.setProp('opacity', v / 100) },
      s.type === 'rect' && !multi ? { type: 'slider', id: 'rad', label: 'Corner radius', min: 0, max: Math.round(Math.min(Math.abs(s.w), Math.abs(s.h)) / 2) || 1, value: s.radius || 0, unit: ' px', onInput: v => this.setProp('radius', v) } : null,
      isLine && !multi && leaf.type === 'pen' ? { type: 'note', id: 'pennote', text: 'A fill closes the drawing’s outline.' } : null,
    ].flat() };
    sections.push(style);
    if (s.type === 'star' && !multi) {
      sections.push({ title: 'Star', fields: [
        { type: 'slider', id: 'pts', label: 'Points', min: 3, max: 16, value: s.points || 5, default: 5, onInput: v => { this.style.points = v; this.setProp('points', v); } },
        { type: 'slider', id: 'inner', label: 'Inner radius', min: 15, max: 100, value: Math.round((s.inner ?? 0.5) * 100), default: 50, format: v => (v >= 100 ? 'Polygon' : v + '%'), onInput: v => { this.style.inner = v / 100; this.setProp('inner', v / 100); } },
      ] });
    }
    if (s.type === 'text' && !multi) {
      sections.push({ title: 'Text', fields: [
        { type: 'textarea', id: 'text', value: s.text, rows: 3, onInput: v => { this.pushUndo('text'); s.text = v; this.changed(); } },
        { type: 'select', id: 'font', label: 'Font', value: s.font, options: FONTS, onChange: v => this.setProp('font', v) },
        { type: 'number', id: 'fs', label: 'Size', value: s.fontSize, min: 6, max: 400, unit: 'px', onChange: v => this.setProp('fontSize', v) },
        { type: 'buttons', id: 'bold', buttons: [{ icon: 'bold', title: 'Bold', active: !!s.bold, action: () => this.setProp('bold', !s.bold) }] },
      ] });
    }
    sections.push({ title: 'Arrange', fields: [
      { type: 'buttons', id: 'order', buttons: [
        { icon: 'arrow-up', title: 'Bring to Front', action: () => this.arrange('front') },
        { icon: 'chevron-up', title: 'Bring Forward', action: () => this.arrange('forward') },
        { icon: 'chevron-down', title: 'Send Backward', action: () => this.arrange('backward') },
        { icon: 'arrow-down', title: 'Send to Back', action: () => this.arrange('back') },
      ] },
      multi ? { type: 'buttons', id: 'align', buttons: [
        { icon: 'align-h-left', title: 'Align Left Edges', action: () => this.align('left') },
        { icon: 'align-h-center', title: 'Align Centres', action: () => this.align('hcenter') },
        { icon: 'align-h-right', title: 'Align Right Edges', action: () => this.align('right') },
        { icon: 'align-v-top', title: 'Align Top Edges', action: () => this.align('top') },
        { icon: 'align-v-middle', title: 'Align Middles', action: () => this.align('vcenter') },
        { icon: 'align-v-bottom', title: 'Align Bottom Edges', action: () => this.align('bottom') },
      ] } : null,
      { type: 'buttons', id: 'edit', grow: true, buttons: [
        multi ? { label: 'Group', icon: 'layers', title: 'Group (⌘G)', action: () => this.group() }
          : s.children ? { label: 'Ungroup', icon: 'layers', title: 'Ungroup (⇧⌘G)', action: () => this.ungroup() } : null,
        { label: 'Duplicate', icon: 'copy', action: () => this.duplicate() },
        { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteSel() },
      ].filter(Boolean) },
    ] });
    if (multi && this.canBoolean()) {
      sections.push({ title: 'Combine', fields: [
        { type: 'buttons', id: 'bool', grow: true, buttons: BOOL.map(b => ({ label: b.label, title: b.title, action: () => this.boolean(b.op) })) },
        { type: 'note', id: 'boolnote', text: 'The result is one editable shape. Subtract cuts the front shapes out of the backmost one.' },
      ] });
    }
    // 3 · collapsed: exact numbers, layers
    if (!multi) {
      sections.push({ title: 'Position & Size', collapsed: true, fields: [
        { type: 'number', id: 'x', label: 'X', value: Math.round(G.normRect(s).x), unit: 'px', onChange: v => this.setGeom('x', v) },
        { type: 'number', id: 'y', label: 'Y', value: Math.round(G.normRect(s).y), unit: 'px', onChange: v => this.setGeom('y', v) },
        s.type === 'text' ? null : { type: 'number', id: 'w', label: 'Width', value: Math.round(s.w), unit: 'px', onChange: v => this.setGeom('w', v) },
        s.type === 'text' ? null : { type: 'number', id: 'h', label: 'Height', value: Math.round(s.h), unit: 'px', onChange: v => this.setGeom('h', v) },
        s.children ? null : { type: 'slider', id: 'rot', label: 'Rotation', min: -180, max: 180, value: s.rotation || 0, default: 0, unit: '°', onInput: v => this.setGeom('rotation', v) },
      ] });
    }
    sections.push(layers);
    return { scope: 'draw', sections };
  }
}

/** Store freehand points relative to their bounding box, so pen strokes move and resize. */
function fitPen(s, pts) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(1, Math.max(...xs) - x), hh = Math.max(1, Math.max(...ys) - y);
  Object.assign(s, { x, y, w, h: hh, pts: pts.map(([px, py]) => [(px - x) / w, (py - y) / hh]) });
}
/** Shift while drawing a line: snap to 45° steps. */
function snapLine(s) {
  const len = Math.hypot(s.w, s.h), a = Math.round(Math.atan2(s.h, s.w) / (Math.PI / 4)) * (Math.PI / 4);
  s.w = Math.round(Math.cos(a) * len); s.h = Math.round(Math.sin(a) * len);
}

export default {
  id: 'draw', name: 'Draw', icon: 'shapes', description: 'Vector drawings and simple graphics', keywords: 'draw paint graphics vector sketch shapes illustrator gradient artboard boolean',
  defaultSize: { w: 1020, h: 720 },
  create: () => new Draw(),
};
