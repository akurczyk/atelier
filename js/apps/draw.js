// Draw: a small vector graphics editor. The window is only the artboard; every tool —
// drawing tools, fill & stroke, text, arrangement, position, layers, canvas — lives in
// the inspector. Drawings are saved as .svg pictures (viewable everywhere) and keep
// their shape data in the file's meta, so they stay editable.
import { h, uid, clamp, rafThrottle, toast } from '../core/util.js';
import { vfs } from '../core/vfs.js';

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
const TYPE_LABEL = { star: 'Star', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', pen: 'Drawing', text: 'Text', image: 'Picture' };
const FONTS = [
  { value: '-apple-system, BlinkMacSystemFont, Inter, system-ui, sans-serif', label: 'System Sans' },
  { value: 'Georgia, "New York", serif', label: 'Serif' },
  { value: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif', label: 'Rounded' },
  { value: 'ui-monospace, Menlo, monospace', label: 'Monospace' },
];
const PALETTE = ['#1c1c1e', '#ffffff', '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];
const SIZES = [{ value: '960x640', label: '960 × 640' }, { value: '800x800', label: 'Square' }, { value: '1280x720', label: '16 : 9' }, { value: '640x960', label: 'Portrait' }];
const el = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); return e; };

class Draw {
  mount(root, params, ctx) {
    this.ctx = ctx;
    this.fileId = null;
    this.doc = { w: 960, h: 640, bg: '#ffffff', shapes: [] };
    const n = params.id ? vfs.get(params.id) : null;
    if (n?.meta?.drawing) { this.fileId = n.id; this.doc = structuredClone(n.meta.drawing); }
    this.zoom = 1;
    this.tool = 'select';
    this.sel = new Set();
    this.style = { fill: '#3b82f6', stroke: null, strokeWidth: 3, opacity: 1 };
    this.undoStack = []; this.redoStack = []; this.lastPush = { key: null, t: 0 };

    this.svg = el('svg', { class: 'draw-svg' });
    this.bgRect = el('rect', { x: 0, y: 0 });
    this.shapesG = el('g', { class: 'shapes' });
    this.overlay = el('g', { class: 'overlay' });
    this.svg.append(this.bgRect, this.shapesG, this.overlay);
    this.desk = h('div', { class: 'draw-desk', tabIndex: 0 }, this.svg);
    root.append(this.desk);
    this.svg.addEventListener('pointerdown', e => this.onDown(e));
    this.svg.addEventListener('dblclick', e => {
      const s = this.shapeAt(e.target);
      if (s?.type === 'text') setTimeout(() => document.querySelector('#panel .f-textarea textarea')?.focus(), 30);
    });
    this.desk.addEventListener('pointerdown', e => { if (e.target === this.desk) this.select([]); });
    this.desk.addEventListener('keydown', e => this.onKey(e));
    this.emitSel = rafThrottle(() => this.ctx.emit('selectionchange', { ids: [...this.sel], tool: this.tool }));
    this.render();
    this.updateTitle();
    this.emitSel();
  }
  focus() { this.desk.focus({ preventScroll: true }); }
  serialize() { return this.fileId ? { id: this.fileId } : {}; }
  unmount() { if (this.dirty) this.save(); }

  // ------------------------------------------------------------------ model
  get selected() { return this.doc.shapes.filter(s => this.sel.has(s.id)); }
  shapeAt(target) { const id = target?.closest?.('[data-id]')?.dataset.id; return this.doc.shapes.find(s => s.id === id) || null; }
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
  afterHistory() { [...this.sel].forEach(id => this.doc.shapes.some(s => s.id === id) || this.sel.delete(id)); this.changed(); }
  changed() { this.render(); this.emitSel(); this.dirty = true; clearTimeout(this.saveT); this.saveT = setTimeout(() => this.save(), 800); this.updateTitle(); }
  select(ids) { this.sel = new Set(ids); this.renderOverlay(); this.emitSel(); }
  setTool(t) { this.tool = t; this.svg.dataset.tool = t; this.emitSel(); }

  setProp(key, value) {
    if (!this.sel.size) { this.style[key] = value; this.emitSel(); return; } // default style for new shapes
    this.pushUndo('prop:' + key);
    for (const s of this.selected) s[key] = value;
    this.changed();
  }
  setGeom(key, value) {
    const [s] = this.selected;
    if (!s || Number.isNaN(value)) return;
    this.pushUndo('geom:' + key);
    s[key] = value;
    this.changed();
  }

  newShape(type, x, y) {
    const st = this.style;
    const s = { id: uid('s'), type, x, y, w: 0, h: 0, fill: st.fill, stroke: st.stroke, strokeWidth: st.strokeWidth, opacity: st.opacity, radius: 0, rotation: 0 };
    if (type === 'line' || type === 'pen') { s.fill = null; s.stroke = st.stroke || st.fill || '#1c1c1e'; }
    if (type === 'star') Object.assign(s, { points: st.points || 5, inner: st.inner ?? 0.5 });
    if (type === 'text') Object.assign(s, { text: 'Text', fontSize: 40, font: FONTS[0].value, bold: true, fill: st.fill || '#1c1c1e', stroke: null });
    return s;
  }

  // ------------------------------------------------------------------ rendering
  render() {
    const d = this.doc;
    this.svg.setAttribute('viewBox', `0 0 ${d.w} ${d.h}`);
    this.svg.setAttribute('width', d.w * this.zoom);
    this.svg.setAttribute('height', d.h * this.zoom);
    this.svg.dataset.tool = this.tool;
    Object.entries({ width: d.w, height: d.h, fill: d.bg }).forEach(([k, v]) => this.bgRect.setAttribute(k, v));
    this.shapesG.replaceChildren(...d.shapes.map(s => this.shapeEl(s)));
    // measure text so selection boxes fit
    for (const s of d.shapes) if (s.type === 'text') {
      const t = this.shapesG.querySelector(`[data-id="${s.id}"] text`);
      if (t) { const b = t.getBBox(); s.w = Math.round(b.width); s.h = Math.round(b.height); }
    }
    this.renderOverlay();
  }

  shapeEl(s) {
    const g = el('g', { 'data-id': s.id, opacity: s.opacity ?? 1, transform: s.rotation ? `rotate(${s.rotation} ${s.x + s.w / 2} ${s.y + s.h / 2})` : null });
    const paint = { fill: s.fill || 'none', stroke: s.stroke || 'none', 'stroke-width': s.stroke ? s.strokeWidth : null, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    const n = normRect(s);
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
        g.append(el('path', { d: dAttr, ...paint, fill: s.fill || 'none' }), el('path', { d: dAttr, class: 'hit', fill: 'none', stroke: 'transparent', 'stroke-width': 14 }));
        break;
      }
      case 'text': {
        const t = el('text', { x: s.x, y: s.y + s.fontSize * 0.82, 'font-size': s.fontSize, 'font-family': s.font, 'font-weight': s.bold ? 700 : 400, fill: s.fill || 'none', stroke: s.stroke || 'none', 'stroke-width': s.stroke ? s.strokeWidth : null });
        String(s.text || '').split('\n').forEach((line, i) => { const ts = el('tspan', { x: s.x, dy: i ? s.fontSize * 1.2 : 0 }); ts.textContent = line || ' '; t.append(ts); });
        g.append(t);
        break;
      }
      case 'star': g.append(el('polygon', { points: starPoints(n, s.points || 5, s.inner ?? 0.5), ...paint, 'pointer-events': 'all' })); break;
      case 'image': g.append(el('image', { href: s.href, x: n.x, y: n.y, width: n.w, height: n.h, preserveAspectRatio: 'none' })); break;
    }
    return g;
  }

  renderOverlay() {
    const z = this.zoom, hs = 9 / z, sw = 1.5 / z;
    const kids = [];
    for (const s of this.selected) {
      const n = normRect(s);
      const g = el('g', { transform: s.rotation ? `rotate(${s.rotation} ${s.x + s.w / 2} ${s.y + s.h / 2})` : null });
      g.append(el('rect', { x: n.x, y: n.y, width: Math.max(n.w, 1), height: Math.max(n.h, 1), class: 'sel-box', 'stroke-width': sw }));
      if (this.sel.size === 1 && s.type !== 'text') {
        const pts = s.type === 'line'
          ? [['p1', s.x, s.y], ['p2', s.x + s.w, s.y + s.h]]
          : [['nw', n.x, n.y], ['n', n.x + n.w / 2, n.y], ['ne', n.x + n.w, n.y], ['e', n.x + n.w, n.y + n.h / 2], ['se', n.x + n.w, n.y + n.h], ['s', n.x + n.w / 2, n.y + n.h], ['sw', n.x, n.y + n.h], ['w', n.x, n.y + n.h / 2]];
        for (const [dir, x, y] of pts) g.append(el('rect', { x: x - hs / 2, y: y - hs / 2, width: hs, height: hs, class: 'handle', 'data-handle': dir, 'stroke-width': sw }));
      }
      kids.push(g);
    }
    this.overlay.replaceChildren(...kids);
  }

  // ------------------------------------------------------------------ pointer
  pt(e) {
    const p = this.svg.createSVGPoint();
    p.x = e.clientX; p.y = e.clientY;
    const r = p.matrixTransform(this.svg.getScreenCTM().inverse());
    return { x: Math.round(r.x), y: Math.round(r.y) };
  }

  onDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    this.desk.focus({ preventScroll: true });
    const p0 = this.pt(e);
    const handle = e.target.dataset?.handle;
    if (this.tool !== 'select') return this.createDrag(e, p0);
    if (handle) return this.resizeDrag(e, p0, handle);
    const hit = this.shapeAt(e.target);
    if (!hit) return this.marquee(e, p0);
    if (e.shiftKey) { this.sel.has(hit.id) ? this.sel.delete(hit.id) : this.sel.add(hit.id); this.select([...this.sel]); return; }
    if (!this.sel.has(hit.id)) this.select([hit.id]);
    this.moveDrag(e, p0);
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
      this.doc.shapes.push(s);
      this.setTool('select');
      this.select([s.id]);
      this.changed();
      setTimeout(() => { const t = document.querySelector('#panel .f-textarea textarea'); t?.focus(); t?.select(); }, 40);
      return;
    }
    const pts = [[p0.x, p0.y]];
    this.doc.shapes.push(s);
    this.sel = new Set([s.id]);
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
        Object.assign(s, normRect(s));
        if (s.w < 4 && s.h < 4) Object.assign(s, { x: p0.x - 70, y: p0.y - 50, w: 140, h: 100 }); // a click makes a default shape
      }
      if (s.type === 'pen' && pts.length < 2) this.doc.shapes = this.doc.shapes.filter(x => x !== s);
      this.setTool('select');
      this.select(this.doc.shapes.includes(s) ? [s.id] : []);
      this.changed();
    });
  }

  moveDrag(e, p0) {
    const start = this.selected.map(s => ({ s, x: s.x, y: s.y }));
    let moved = false;
    this.drag(p => {
      const dx = p.x - p0.x, dy = p.y - p0.y;
      if (!moved && Math.hypot(dx, dy) < 2) return;
      if (!moved) { moved = true; this.pushUndo(); }
      for (const o of start) { o.s.x = o.x + dx; o.s.y = o.y + dy; }
      this.render(); this.emitSel();
    }, () => { if (moved) this.changed(); });
  }

  resizeDrag(e, p0, dir) {
    const [s] = this.selected;
    if (!s) return;
    this.pushUndo();
    const o = { ...s }, n0 = normRect(o);
    this.drag((p, ev) => {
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
        Object.assign(s, { x, y, w, h: hh });
        Object.assign(s, normRect(s));
      }
      this.render(); this.emitSel();
    }, () => this.changed());
  }

  marquee(e, p0) {
    const box = el('rect', { class: 'marquee', 'stroke-width': 1 / this.zoom });
    this.overlay.append(box);
    const base = e.shiftKey ? new Set(this.sel) : new Set();
    this.drag(p => {
      const r = normRect({ x: p0.x, y: p0.y, w: p.x - p0.x, h: p.y - p0.y });
      Object.entries({ x: r.x, y: r.y, width: r.w, height: r.h }).forEach(([k, v]) => box.setAttribute(k, v));
      const hit = this.doc.shapes.filter(s => { const n = normRect(s); return n.x < r.x + r.w && n.x + n.w > r.x && n.y < r.y + r.h && n.y + n.h > r.y; });
      this.sel = new Set([...base, ...hit.map(s => s.id)]);
      this.renderOverlay();
      this.overlay.append(box);
    }, () => { box.remove(); this.select([...this.sel]); });
  }

  onKey(e) {
    if (e.target !== this.desk) return;
    const step = e.shiftKey ? 10 : 1;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (nudge && this.sel.size) {
      e.preventDefault();
      this.pushUndo('nudge');
      for (const s of this.selected) { s.x += nudge[0]; s.y += nudge[1]; }
      this.changed();
    } else if (e.key === 'Escape') this.select([]);
    else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1) {
      // single-key tools (V, R, O, L, S, P, T); they live in the inspector, not in a menu
      const t = TOOLS.find(x => x.key === e.key.toUpperCase());
      if (t) { e.preventDefault(); this.setTool(t.value); }
    }
  }

  // ------------------------------------------------------------------ commands
  deleteSel() { if (!this.sel.size) return; this.pushUndo(); this.doc.shapes = this.doc.shapes.filter(s => !this.sel.has(s.id)); this.sel.clear(); this.changed(); }
  duplicate() {
    if (!this.sel.size) return;
    this.pushUndo();
    const copies = this.selected.map(s => ({ ...structuredClone(s), id: uid('s'), x: s.x + 20, y: s.y + 20 }));
    this.doc.shapes.push(...copies);
    this.sel = new Set(copies.map(c => c.id));
    this.changed();
  }
  arrange(how) {
    if (!this.sel.size) return;
    this.pushUndo();
    const list = this.doc.shapes, sel = list.filter(s => this.sel.has(s.id)), rest = list.filter(s => !this.sel.has(s.id));
    if (how === 'front') this.doc.shapes = [...rest, ...sel];
    else if (how === 'back') this.doc.shapes = [...sel, ...rest];
    else {
      const d = how === 'forward' ? 1 : -1;
      const arr = [...list];
      const idxs = arr.map((s, i) => (this.sel.has(s.id) ? i : -1)).filter(i => i >= 0);
      for (const i of d > 0 ? idxs.reverse() : idxs) {
        const j = i + d;
        if (j < 0 || j >= arr.length || this.sel.has(arr[j].id)) continue;
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      this.doc.shapes = arr;
    }
    this.changed();
  }
  align(how) {
    const sel = this.selected;
    if (sel.length < 2) return;
    this.pushUndo();
    const rs = sel.map(normRect);
    const L = Math.min(...rs.map(r => r.x)), R = Math.max(...rs.map(r => r.x + r.w));
    const T = Math.min(...rs.map(r => r.y)), B = Math.max(...rs.map(r => r.y + r.h));
    sel.forEach((s, i) => {
      const r = rs[i];
      if (how === 'left') s.x += L - r.x;
      if (how === 'hcenter') s.x += (L + R) / 2 - (r.x + r.w / 2);
      if (how === 'right') s.x += R - (r.x + r.w);
      if (how === 'top') s.y += T - r.y;
      if (how === 'vcenter') s.y += (T + B) / 2 - (r.y + r.h / 2);
      if (how === 'bottom') s.y += B - (r.y + r.h);
    });
    this.changed();
  }
  setCanvas(size) {
    const [w, hh] = size.split('x').map(Number);
    this.pushUndo();
    Object.assign(this.doc, { w, h: hh });
    this.changed();
  }
  setZoom(z) { this.zoom = clamp(Math.round(z * 100) / 100, 0.25, 4); this.render(); this.emitSel(); }

  // ------------------------------------------------------------------ files
  get node() { return this.fileId ? vfs.get(this.fileId) : null; }
  updateTitle() { this.ctx.setTitle((this.node?.name || 'Untitled Drawing') + (this.dirty ? ' — Edited' : '')); }
  exportSVG() {
    const d = this.doc;
    const out = el('svg', { xmlns: NS, viewBox: `0 0 ${d.w} ${d.h}`, width: d.w, height: d.h });
    out.append(el('rect', { width: d.w, height: d.h, fill: d.bg }));
    const g = this.shapesG.cloneNode(true);
    g.querySelectorAll('.hit').forEach(x => x.remove());
    g.querySelectorAll('[data-id]').forEach(x => x.removeAttribute('data-id'));
    g.removeAttribute('class');
    out.append(g);
    return new XMLSerializer().serializeToString(out);
  }
  /** Real downloads, to the computer's own Downloads folder. */
  download(blob, ext) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (this.node?.name || 'Drawing.svg').replace(/\.svg$/i, '') + '.' + ext;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Exported ' + a.download);
  }
  exportPNG(scale = 2) {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = this.doc.w * scale; c.height = this.doc.h * scale;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => b && this.download(b, 'png'), 'image/png');
    };
    img.onerror = () => toast('Could not export this drawing');
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(this.exportSVG());
  }
  save() {
    clearTimeout(this.saveT);
    if (!this.doc.shapes.length && !this.node) return;
    const content = this.exportSVG(), meta = { ...(this.node?.meta || {}), drawing: structuredClone(this.doc) };
    if (!this.node) {
      const n = vfs.create('pictures', 'Untitled Drawing.svg', { kind: 'image', content, meta });
      this.fileId = n.id;
    } else vfs.update(this.fileId, { content, meta });
    this.dirty = false;
    this.updateTitle();
  }

  acceptsDrop(p) { return (p.type === 'file' && vfs.get(p.id)?.kind === 'image') || p.type === 'text' || p.type === 'link'; }
  onDrop(p, { x, y } = {}) {
    const at = x != null ? this.pt({ clientX: x, clientY: y }) : { x: this.doc.w / 2, y: this.doc.h / 2 };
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
    this.doc.shapes.push(s);
    this.sel = new Set([s.id]);
    this.changed();
  }

  // ------------------------------------------------------------------ menus & inspector
  getMenu() {
    const has = this.sel.size > 0;
    return [
      { title: 'File', items: [
        { label: 'New Drawing', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('draw', {}) },
        { label: 'Save', icon: 'save', shortcut: 'Mod+S', action: () => { this.save(); toast('Saved to Pictures'); } },
        { label: 'Show in Files', icon: 'folder', disabled: !this.node, action: () => this.ctx.reveal(this.node.id) },
        '-',
        { label: 'Export PNG…', icon: 'download', action: () => this.exportPNG() },
        { label: 'Export SVG…', icon: 'download', action: () => this.download(new Blob([this.exportSVG()], { type: 'image/svg+xml' }), 'svg') },
      ] },
      { title: 'Edit', items: [
        { label: 'Undo', icon: 'rotate-ccw', shortcut: 'Mod+Z', disabled: !this.undoStack.length, action: () => this.undo(), pin: true },
        { label: 'Redo', icon: 'rotate-cw', shortcut: 'Mod+Shift+Z', disabled: !this.redoStack.length, action: () => this.redo(), pin: true },
        '-',
        { label: 'Duplicate', icon: 'copy', shortcut: 'Mod+D', disabled: !has, action: () => this.duplicate() },
        { label: 'Delete', icon: 'trash', shortcut: 'Backspace', disabled: !has, action: () => this.deleteSel() },
        { label: 'Select All', shortcut: 'Mod+A', action: () => this.select(this.doc.shapes.map(s => s.id)) },
      ] },
      { title: 'View', items: [
        { label: 'Zoom In', icon: 'zoom-in', shortcut: 'Mod+=', action: () => this.setZoom(this.zoom * 1.25) },
        { label: 'Zoom Out', icon: 'zoom-out', shortcut: 'Mod+-', action: () => this.setZoom(this.zoom / 1.25) },
        { label: 'Actual Size', shortcut: 'Mod+0', action: () => this.setZoom(1) },
      ] },
      { title: 'Arrange', items: [
        { label: 'Bring to Front', icon: 'arrow-up', shortcut: 'Mod+Shift+]', disabled: !has, action: () => this.arrange('front') },
        { label: 'Bring Forward', icon: 'chevron-up', shortcut: 'Mod+]', disabled: !has, action: () => this.arrange('forward') },
        { label: 'Send Backward', icon: 'chevron-down', shortcut: 'Mod+[', disabled: !has, action: () => this.arrange('backward') },
        { label: 'Send to Back', icon: 'arrow-down', shortcut: 'Mod+Shift+[', disabled: !has, action: () => this.arrange('back') },
      ] },
    ];
  }

  getInspector() {
    const sel = this.selected, s = sel[0];
    const sections = [
      // 1 · always open: the tools
      { title: 'Tools', action: { icon: 'plus', title: 'New Drawing (Alt+N)', action: () => this.ctx.open('draw', {}) }, fields: [
        { type: 'segmented', id: 'tool', value: this.tool, iconsOnly: true, options: TOOLS.map(t => ({ value: t.value, icon: t.icon, title: t.title })), onChange: v => this.setTool(v) },
      ] },
    ];
    const layers = { title: 'Layers', collapsed: true, fields: [{
      type: 'list', id: 'layers', empty: 'Nothing drawn yet',
      items: [...this.doc.shapes].reverse().map(x => ({
        // labels stay stable while you type or drag, so the inspector doesn't rebuild
        id: x.id, label: `${TYPE_LABEL[x.type]} ${this.doc.shapes.indexOf(x) + 1}`, color: x.fill || x.stroke || '#999', active: this.sel.has(x.id),
        action: () => this.select([x.id]),
      })),
    }] };

    if (!s) {
      // nothing selected: style for the next shape, then the canvas
      sections.push({ title: 'New Shapes', fields: [
        { type: 'color', id: 'nfill', label: 'Fill', value: this.style.fill, allowNone: true, swatches: PALETTE, onChange: c => this.setProp('fill', c) },
        { type: 'color', id: 'nstroke', label: 'Stroke', value: this.style.stroke, allowNone: true, swatches: PALETTE, onChange: c => this.setProp('stroke', c) },
        { type: 'slider', id: 'nsw', label: 'Stroke width', min: 1, max: 24, value: this.style.strokeWidth, unit: ' px', onInput: v => this.setProp('strokeWidth', v) },
        { type: 'note', id: 'hint', text: this.doc.shapes.length ? 'Click a shape to select it; Shift-click or drag around shapes to select several.' : 'Pick a tool above and drag on the canvas. Drop a picture from Files onto the canvas to place it.' },
      ] });
      sections.push(layers);
      sections.push({ title: 'Canvas', collapsed: true, fields: [
        { type: 'color', id: 'bg', label: 'Background', value: this.doc.bg, swatches: ['#ffffff', '#f4f1ea', '#1c1c1e', '#e8f1ff', '#fff4e5', '#eefbf3'], onChange: c => { this.pushUndo('bg'); this.doc.bg = c || '#ffffff'; this.changed(); } },
        { type: 'select', id: 'size', label: 'Size', value: `${this.doc.w}x${this.doc.h}`, options: SIZES.some(z => z.value === `${this.doc.w}x${this.doc.h}`) ? SIZES : [{ value: `${this.doc.w}x${this.doc.h}`, label: `${this.doc.w} × ${this.doc.h}` }, ...SIZES], onChange: v => this.setCanvas(v) },
        { type: 'slider', id: 'zoom', label: 'Zoom', min: 0.25, max: 3, step: 0.05, value: this.zoom, default: 1, format: v => Math.round(v * 100) + '%', onInput: v => this.setZoom(v) },
        this.node ? { type: 'buttons', id: 'canvasacts', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(this.node.id) }] } : null,
      ] });
      return { scope: 'draw', sections };
    }

    // 2 · open: what the selection looks like, and arranging it
    const multi = sel.length > 1;
    const isLine = s.type === 'line' || s.type === 'pen';
    const style = { title: multi ? `${sel.length} Shapes` : `${TYPE_LABEL[s.type]} Style`, fields: [
      s.type === 'image' ? null : { type: 'color', id: 'fill', label: isLine ? 'Fill (closed paths)' : 'Fill', value: s.fill, allowNone: true, swatches: PALETTE, onChange: c => this.setProp('fill', c) },
      s.type === 'image' ? null : { type: 'color', id: 'stroke', label: 'Stroke', value: s.stroke, allowNone: true, swatches: PALETTE, onChange: c => this.setProp('stroke', c) },
      s.type === 'image' || !s.stroke ? null : { type: 'slider', id: 'sw', label: 'Stroke width', min: 1, max: 40, value: s.strokeWidth, unit: ' px', onInput: v => this.setProp('strokeWidth', v) },
      { type: 'slider', id: 'op', label: 'Opacity', min: 0, max: 100, value: Math.round((s.opacity ?? 1) * 100), unit: '%', onInput: v => this.setProp('opacity', v / 100) },
      s.type === 'rect' && !multi ? { type: 'slider', id: 'rad', label: 'Corner radius', min: 0, max: Math.round(Math.min(Math.abs(s.w), Math.abs(s.h)) / 2) || 1, value: s.radius || 0, unit: ' px', onInput: v => this.setProp('radius', v) } : null,
    ] };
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
        { label: 'Duplicate', icon: 'copy', action: () => this.duplicate() },
        { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteSel() },
      ] },
    ] });
    // 3 · collapsed: exact numbers, layers, canvas
    if (!multi) {
      sections.push({ title: 'Position & Size', collapsed: true, fields: [
        { type: 'number', id: 'x', label: 'X', value: Math.round(s.x), unit: 'px', onChange: v => this.setGeom('x', v) },
        { type: 'number', id: 'y', label: 'Y', value: Math.round(s.y), unit: 'px', onChange: v => this.setGeom('y', v) },
        s.type === 'text' ? null : { type: 'number', id: 'w', label: 'Width', value: Math.round(s.w), unit: 'px', onChange: v => this.setGeom('w', v) },
        s.type === 'text' ? null : { type: 'number', id: 'h', label: 'Height', value: Math.round(s.h), unit: 'px', onChange: v => this.setGeom('h', v) },
        { type: 'slider', id: 'rot', label: 'Rotation', min: -180, max: 180, value: s.rotation || 0, default: 0, unit: '°', onInput: v => this.setGeom('rotation', v) },
      ] });
    }
    sections.push(layers);
    return { scope: 'draw', sections };
  }
}

/** Points of a star (inner < 1) or regular polygon (inner = 1) inside a box. */
function starPoints(n, points, inner) {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2, rx = n.w / 2, ry = n.h / 2;
  const out = [];
  const steps = inner >= 1 ? points : points * 2;
  for (let i = 0; i < steps; i++) {
    const a = -Math.PI / 2 + i * 2 * Math.PI / steps;
    const k = inner >= 1 || i % 2 === 0 ? 1 : inner;
    out.push(`${(cx + Math.cos(a) * rx * k).toFixed(1)},${(cy + Math.sin(a) * ry * k).toFixed(1)}`);
  }
  return out.join(' ');
}
/** Normalised (positive width/height) rectangle of a shape. */
function normRect(s) {
  const x = s.w < 0 ? s.x + s.w : s.x, y = s.h < 0 ? s.y + s.h : s.y;
  return { x, y, w: Math.abs(s.w), h: Math.abs(s.h) };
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
  id: 'draw', name: 'Draw', icon: 'shapes', description: 'Vector drawings and simple graphics', keywords: 'draw paint graphics vector sketch shapes illustrator',
  defaultSize: { w: 1020, h: 720 },
  create: () => new Draw(),
};
