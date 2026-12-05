// Sheets — a small spreadsheet. Each sheet is its own document: a `.sheet` file (CSV with a short
// `#` header for widths, freeze and styles; see lib/sheet-engine.js), and plain `.csv` files open
// too and save back as CSV. The window is only the grid; the formula bar, formatting and sheet
// settings live in the inspector.
import { h, toast, modDown, clamp, formatDate } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { load, save } from '../core/storage.js';
import {
  parseSheet, serializeSheet, display, isErr, literal, addr, colName, rangeName,
  shiftFormula, adjustFormula, toTSV, parseTSV, FORMATS,
} from './lib/sheet-engine.js';

vfs.registerKind({ ext: ['sheet', 'csv'], kind: 'sheet', label: 'Spreadsheet', app: 'sheets', icon: 'grid' });
vfs.registerExtractor('sheet', n => {
  const sh = parseSheet(n.content || '');
  const { rows, cols } = sh.dataExtent();
  let formulas = 0;
  for (const v of sh.raw.values()) if (v[0] === '=') formulas++;
  return { title: sh.title || n.name.replace(/\.\w+$/, ''), rows, columns: cols, formulas };
});
vfs.describeProp('rows', { label: 'Rows', type: 'number' });
vfs.describeProp('columns', { label: 'Columns', type: 'number' });
vfs.describeProp('formulas', { label: 'Formulas', type: 'number' });

const ROW_H = 24, HEAD_W = 46, COL_W = 96, MIN_COL = 36;
const FILLS = ['#fff3bf', '#d3f9d8', '#d0ebff', '#ffe3e3', '#f3d9fa', '#e9ecef', '#ffd8a8', '#c5f6fa'];
const isCSV = n => /\.csv$/i.test(n?.name || '');
const baseName = n => (n?.name || 'Untitled').replace(/\.(sheet|csv)$/i, '');

// ---------------------------------------------------------------- sample sheets (once per profile)
const BUDGET = `#sheet 1
#title Project X budget
#widths A=170 B=92 C=92 D=92 E=104 F=150
#freeze 1
#style A1:F1 bold fill=#d3f9d8 border=b
#style B2:E8 fmt=currency
#style A9:F9 bold border=t
#style B9:E9 fmt=currency
#style F2:F9 fmt=percent
#style A11 bold
#style B11 fmt=currency
#style B12 fmt=percent
Item,Q1,Q2,Q3,Total,Share of budget
Design (Maya),4200,3800,2600,=SUM(B2:D2),=E2/$E$9
Engineering (Tomás),6800,7200,7500,=SUM(B3:D3),=E3/$E$9
Research (Priya),1800,1200,600,=SUM(B4:D4),=E4/$E$9
Prototype hardware,950,400,250,=SUM(B5:D5),=E5/$E$9
Travel (Lisbon workshop),0,1650,0,=SUM(B6:D6),=E6/$E$9
Software licences,320,320,320,=SUM(B7:D7),=E7/$E$9
Contingency,"=ROUND(SUM(B2:B7)*0.05,0)","=ROUND(SUM(C2:C7)*0.05,0)","=ROUND(SUM(D2:D7)*0.05,0)",=SUM(B8:D8),=E8/$E$9
Total,=SUM(B2:B8),=SUM(C2:C8),=SUM(D2:D8),=SUM(E2:E8),=SUM(F2:F8)

Budget approved,42000
Used so far,=E9/B11
Status,"=IF(E9>B11,""Over budget"",""Within budget"")"
`;
const CLIMBING = `Date,Crag,Route,Grade,Attempts,Sent,Partner
2026-09-06,Sintra,Fenda do Pico,6a,1,yes,Inês
2026-09-06,Sintra,Pilar Central,6b,3,yes,Inês
2026-09-20,Arrábida,Vento Norte,6b+,4,no,Sam
2026-10-04,Arrábida,Vento Norte,6b+,2,yes,Sam
2026-10-18,Sintra,O Diedro,6a+,1,yes,Jonas
2026-11-01,Cascais gym,Blue 14,6c,5,no,Aiko
2026-11-15,Sintra,Telhado,6c,3,yes,Inês
2026-11-29,Cascais gym,Blue 14,6c,2,yes,Aiko
`;
(function seedWhenReady() {
  if (!vfs.root()) { setTimeout(seedWhenReady, 40); return; }
  if (load('sheets-seeded', false)) return;
  save('sheets-seeded', true);
  const docs = vfs.get('documents')?.type === 'dir' ? 'documents' : 'root';
  if (!vfs.children(docs).some(n => n.name === 'Project X budget.sheet')) vfs.create(docs, 'Project X budget.sheet', { content: BUDGET, tags: ['purple'], props: { project: 'Project X' } });
  if (!vfs.children(docs).some(n => n.name === 'Climbing log.csv')) vfs.create(docs, 'Climbing log.csv', { content: CLIMBING });
})();

class Sheets {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.el = el;
    this.sel = { r1: 0, c1: 0, r2: 0, c2: 0 };
    this.cur = { r: 0, c: 0 };
    this.undoStack = []; this.redoStack = [];
    this.editing = null;   // { r, c, input, quick, orig }
    this.clip = null;      // { rows: raw[][], styles, origin, tsv, cut }

    this.table = h('table', { class: 'sh-grid' });
    this.selBox = h('div', { class: 'sh-sel' }, h('div', { class: 'sh-fill', title: 'Drag to fill' }));
    this.curBox = h('div', { class: 'sh-cur' });
    this.inner = h('div', { class: 'sh-inner' }, this.table, this.selBox, this.curBox);
    this.scroll = h('div', { class: 'sh-scroll' }, this.inner);
    this.sink = h('textarea', { class: 'sh-sink', 'aria-label': 'Spreadsheet', spellcheck: false, tabIndex: 0 });
    this.root = h('div', { class: 'sh' }, this.scroll, this.sink);
    el.append(this.root);

    this.sink.addEventListener('keydown', e => this.onKey(e));
    this.sink.addEventListener('copy', e => this.onCopy(e, false));
    this.sink.addEventListener('cut', e => this.onCopy(e, true));
    this.sink.addEventListener('paste', e => { e.preventDefault(); this.pasteText(e.clipboardData?.getData('text/plain') || ''); });
    this.scroll.addEventListener('pointerdown', e => this.onDown(e));
    this.scroll.addEventListener('dblclick', e => { const td = e.target.closest('td'); if (td) this.startEdit(null); });
    this.selBox.querySelector('.sh-fill').addEventListener('pointerdown', e => this.fillDrag(e));
    this.off = [bus.on('vfs', ev => this.onVfs(ev))];

    let n = vfs.get(params.id);
    if (!n || n.kind !== 'sheet') n = this.createFile(true);
    this.open(n.id);
  }
  unmount() { this.off.forEach(f => f()); this.commitEdit(); this.flush(); this.dropIfEmpty(); }
  focus() { if (!this.editing) this.sink.focus({ preventScroll: true }); }
  serialize() { return { id: this.id }; }
  document() { return this.id || null; }
  selectedNodes() { return []; }
  get node() { return vfs.get(this.id); }
  emit() { this.ctx.emit('selectionchange', { id: this.id, sel: rangeName(this.sel) }); }

  // ---------------------------------------------------------------- documents
  createFile(fresh) {
    const docs = vfs.get('documents')?.type === 'dir' ? 'documents' : 'root';
    return vfs.create(docs, 'Untitled.sheet', { content: '#sheet 1\n', meta: fresh ? { fresh: true } : {} });
  }
  newSheet() {
    if (this.node?.meta?.fresh && !this.sh.raw.size) { this.sink.focus(); return; }
    const n = this.createFile(true);
    this.ctx.open('sheets', { id: n.id });
  }
  open(id) {
    this.id = id;
    const n = this.node;
    this.sh = parseSheet(n.content);
    this.lastSaved = n.content;
    this.undoStack = []; this.redoStack = [];
    this.render();
    this.select(0, 0);
    this.ctx.setTitle(baseName(n));
    requestAnimationFrame(() => this.sink.focus({ preventScroll: true }));
  }
  onVfs(ev) {
    if (this.saving) return;
    const n = this.node;
    if (!n) { if (ev.type === 'remove' || ev.type === 'reset') this.ctx.close(); return; }
    if (ev.id !== this.id) return;
    if (ev.type === 'rename' || ev.type === 'move') { this.ctx.setTitle(baseName(n)); this.emit(); return; }
    if (ev.type === 'update' && n.content !== this.lastSaved && !this.editing) {
      this.sh = parseSheet(n.content); this.lastSaved = n.content; this.render(); this.place(); this.emit();
    }
  }
  dirty() { clearTimeout(this.t); this.t = setTimeout(() => this.flush(), 400); }
  flush() {
    clearTimeout(this.t);
    const n = this.node;
    if (!n || !this.sh) return;
    const text = serializeSheet(this.sh, { csv: isCSV(n) });
    if (text === n.content) return;
    this.saving = true;
    try {
      const meta = { ...n.meta }; delete meta.fresh;
      vfs.update(n.id, { content: text, meta });
      this.lastSaved = text;
    } finally { this.saving = false; }
  }
  dropIfEmpty() {
    const n = this.node;
    if (n?.meta?.fresh && !this.sh.raw.size) { this.saving = true; vfs.remove(n.id); this.saving = false; }
  }
  /** Run a change with undo: snapshot the text before it. */
  mutate(fn, { relink = false } = {}) {
    const before = serializeSheet(this.sh);
    const changed = fn();
    if (relink) this.sh.relinkAll();
    const after = serializeSheet(this.sh);
    if (after === before) return;
    this.undoStack.push({ text: before, sel: { ...this.sel } });
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    if (changed instanceof Set && !relink) this.updateCells(changed); else this.render();
    this.place();
    this.dirty();
    this.emit();
  }
  undo(redo = false) {
    const from = redo ? this.redoStack : this.undoStack, to = redo ? this.undoStack : this.redoStack;
    const s = from.pop();
    if (!s) return;
    to.push({ text: serializeSheet(this.sh), sel: { ...this.sel } });
    this.sh = parseSheet(s.text);
    this.render();
    this.sel = s.sel; this.cur = { r: s.sel.r1, c: s.sel.c1 };
    this.place(); this.dirty(); this.emit();
  }

  // ---------------------------------------------------------------- rendering
  dims() {
    const e = this.sh.extent();
    this.rows = Math.max(this.rows || 0, e.rows + 30, 60, this.cur.r + 20);
    this.cols = Math.max(this.cols || 0, e.cols + 6, 16, this.cur.c + 6);
  }
  colW(c) { return this.sh.widths[c] || COL_W; }
  render() {
    this.dims();
    const colgroup = h('colgroup', null, h('col', { style: { width: HEAD_W + 'px' } }),
      Array.from({ length: this.cols }, (_, c) => h('col', { style: { width: this.colW(c) + 'px' } })));
    const head = h('tr', null, h('th', { class: 'sh-corner', title: 'Select All' }),
      Array.from({ length: this.cols }, (_, c) => h('th', { class: 'sh-ch', dataset: { c } }, colName(c), h('span', { class: 'sh-rz', dataset: { c } }))));
    this.cells = [];
    const body = h('tbody');
    for (let r = 0; r < this.rows; r++) {
      const tds = [];
      const tr = h('tr', { class: r < this.sh.freeze ? 'sh-frozen' : null }, h('th', { class: 'sh-rh', dataset: { r } }, r + 1));
      for (let c = 0; c < this.cols; c++) { const td = h('td', { dataset: { r, c } }); this.paint(td, r, c); tds.push(td); tr.append(td); }
      this.cells.push(tds);
      body.append(tr);
    }
    this.table.replaceChildren(colgroup, h('thead', null, head), body);
    this.table.style.width = (HEAD_W + Array.from({ length: this.cols }, (_, c) => this.colW(c)).reduce((a, b) => a + b, 0)) + 'px';
    this.root.classList.toggle('frozen', !!this.sh.freeze);
  }
  paint(td, r, c) {
    const v = this.sh.value(r, c), s = this.sh.styleOf(r, c) || {};
    td.textContent = display(v, s.fmt);
    const num = typeof v === 'number';
    td.className = [num ? 'num' : '', isErr(v) ? 'err' : '', typeof v === 'boolean' ? 'bool' : '', s.bold ? 'b' : '',
      s.align ? 'al-' + s.align : '', ...(s.border ? [...s.border].map(x => 'bd-' + x) : [])].filter(Boolean).join(' ');
    td.style.background = s.fill || '';
    td.title = isErr(v) ? errHelp(v.code) : '';
  }
  updateCells(keys) {
    let grow = false;
    for (const k of keys) {
      const [r, c] = k.split(',').map(Number);
      const td = this.cells[r]?.[c];
      if (td) this.paint(td, r, c); else grow = true;
    }
    if (grow) this.render();
  }
  cell(r, c) { return this.cells[r]?.[c]; }
  rectOf(g) {
    const a = this.cell(g.r1, g.c1), b = this.cell(g.r2, g.c2);
    if (!a || !b) return null;
    return { x: a.offsetLeft, y: a.offsetTop, w: b.offsetLeft + b.offsetWidth - a.offsetLeft, h: b.offsetTop + b.offsetHeight - a.offsetTop };
  }
  /** Position the selection rectangle and the active-cell ring. */
  place() {
    const g = this.sel;
    if (g.r2 >= this.rows || g.c2 >= this.cols) { this.rows = Math.max(this.rows, g.r2 + 20); this.cols = Math.max(this.cols, g.c2 + 4); this.render(); }
    const R = this.rectOf(g), C = this.rectOf({ r1: this.cur.r, c1: this.cur.c, r2: this.cur.r, c2: this.cur.c });
    if (!R || !C) return;
    Object.assign(this.selBox.style, { left: R.x + 'px', top: R.y + 'px', width: R.w + 'px', height: R.h + 'px' });
    Object.assign(this.curBox.style, { left: C.x + 'px', top: C.y + 'px', width: C.w + 'px', height: C.h + 'px' });
    this.selBox.classList.toggle('multi', g.r1 !== g.r2 || g.c1 !== g.c2);
    this.table.querySelectorAll('.sh-ch.on, .sh-rh.on').forEach(x => x.classList.remove('on'));
    for (let c = g.c1; c <= g.c2; c++) this.table.querySelector(`.sh-ch[data-c="${c}"]`)?.classList.add('on');
    for (let r = g.r1; r <= g.r2; r++) this.table.querySelector(`.sh-rh[data-r="${r}"]`)?.classList.add('on');
  }
  reveal(r, c) {
    const td = this.cell(r, c);
    if (!td) return;
    const s = this.scroll, top = ROW_H * (1 + (r >= this.sh.freeze ? this.sh.freeze : 0)), left = HEAD_W;
    if (td.offsetTop - top < s.scrollTop) s.scrollTop = td.offsetTop - top;
    else if (td.offsetTop + td.offsetHeight > s.scrollTop + s.clientHeight) s.scrollTop = td.offsetTop + td.offsetHeight - s.clientHeight;
    if (td.offsetLeft - left < s.scrollLeft) s.scrollLeft = td.offsetLeft - left;
    else if (td.offsetLeft + td.offsetWidth > s.scrollLeft + s.clientWidth) s.scrollLeft = td.offsetLeft + td.offsetWidth - s.clientWidth;
  }

  // ---------------------------------------------------------------- selection
  select(r, c, extend = false) {
    r = Math.max(0, r); c = Math.max(0, c);
    if (extend) {
      const a = this.anchor || this.cur;
      this.sel = { r1: Math.min(a.r, r), c1: Math.min(a.c, c), r2: Math.max(a.r, r), c2: Math.max(a.c, c) };
      this.cur = { ...a };
      this.focusEnd = { r, c };
    } else {
      this.cur = { r, c }; this.anchor = { r, c }; this.focusEnd = { r, c };
      this.sel = { r1: r, c1: c, r2: r, c2: c };
    }
    if (r >= this.rows - 5 || c >= this.cols - 2) { this.rows = Math.max(this.rows, r + 30); this.cols = Math.max(this.cols, c + 6); this.render(); }
    this.place();
    this.reveal(r, c);
    this.emit();
  }
  selectRange(g) {
    this.sel = { ...g }; this.cur = { r: g.r1, c: g.c1 }; this.anchor = { ...this.cur }; this.focusEnd = { r: g.r2, c: g.c2 };
    this.place(); this.emit();
  }
  selectAll() { const e = this.sh.dataExtent(); this.selectRange({ r1: 0, c1: 0, r2: Math.max(0, e.rows - 1), c2: Math.max(0, e.cols - 1) }); }
  each(fn, g = this.sel) { for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) fn(r, c); }

  // ---------------------------------------------------------------- pointer
  onDown(e) {
    if (e.button !== 0 && e.button !== 2) return;
    const rz = e.target.closest('.sh-rz');
    if (rz) { this.resizeCol(e, +rz.dataset.c); return; }
    const td = e.target.closest('td'), ch = e.target.closest('.sh-ch'), rh = e.target.closest('.sh-rh');
    if (e.target.closest('.sh-edit')) return;
    if (e.target.closest('.sh-corner')) { e.preventDefault(); this.commitEdit(); this.selectAll(); this.sink.focus(); return; }
    if (!td && !ch && !rh) return;
    // while typing a formula, clicking a cell inserts its address
    if (td && this.editing && this.canPoint()) { e.preventDefault(); this.pointRef(e, td); return; }
    e.preventDefault();
    this.commitEdit();
    const extend = e.shiftKey;
    if (e.button === 2) {
      // right-click inside the selection keeps it; elsewhere it selects the cell first
      const r = td ? +td.dataset.r : rh ? +rh.dataset.r : 0, c = td ? +td.dataset.c : ch ? +ch.dataset.c : 0;
      const g = this.sel;
      const inside = td ? (r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2) : ch ? (c >= g.c1 && c <= g.c2 && g.r1 === 0) : (r >= g.r1 && r <= g.r2 && g.c1 === 0);
      if (!inside) { if (ch) this.selectCols(c, c); else if (rh) this.selectRows(r, r); else this.select(r, c); }
      this.sink.focus({ preventScroll: true });
      return;
    }
    this.sink.focus({ preventScroll: true });
    let hit;
    if (td) { hit = el => el?.closest?.('td'); this.select(+td.dataset.r, +td.dataset.c, extend); }
    else if (ch) { const c = +ch.dataset.c; const a = extend ? this.anchor.c : c; this.selectCols(a, c); hit = el => el?.closest?.('.sh-ch'); }
    else { const r = +rh.dataset.r; const a = extend ? this.anchor.r : r; this.selectRows(a, r); hit = el => el?.closest?.('.sh-rh'); }
    const startCol = ch ? (extend ? this.anchor.c : +ch.dataset.c) : null, startRow = rh ? (extend ? this.anchor.r : +rh.dataset.r) : null;
    // drag = a selection rectangle over cells (or a run of columns/rows)
    const move = ev => {
      const t = hit(document.elementFromPoint(ev.clientX, ev.clientY));
      if (!t) return;
      if (td) { const r = +t.dataset.r, c = +t.dataset.c; if (r !== this.focusEnd.r || c !== this.focusEnd.c) this.select(r, c, true); }
      else if (ch) this.selectCols(startCol, +t.dataset.c);
      else this.selectRows(startRow, +t.dataset.r);
    };
    const up = () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }
  selectCols(a, b) {
    const rows = Math.max(this.sh.dataExtent().rows, 1) - 1;
    this.sel = { r1: 0, r2: Math.max(rows, this.rows - 1), c1: Math.min(a, b), c2: Math.max(a, b) };
    this.cur = { r: 0, c: a }; this.anchor = { r: 0, c: a }; this.focusEnd = { r: 0, c: b };
    this.place(); this.emit();
  }
  selectRows(a, b) {
    this.sel = { c1: 0, c2: this.cols - 1, r1: Math.min(a, b), r2: Math.max(a, b) };
    this.cur = { r: a, c: 0 }; this.anchor = { r: a, c: 0 }; this.focusEnd = { r: b, c: 0 };
    this.place(); this.emit();
  }
  resizeCol(e, c) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = this.colW(c);
    const col = this.table.querySelectorAll('col')[c + 1];
    const tw0 = parseFloat(this.table.style.width);
    let w = w0;
    this.root.classList.add('resizing');
    const move = ev => {
      w = Math.max(MIN_COL, Math.round(w0 + ev.clientX - x0));
      col.style.width = w + 'px';
      this.table.style.width = (tw0 + w - w0) + 'px';
      this.place();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      this.root.classList.remove('resizing');
      if (w !== w0) this.setWidth(c, w);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }
  setWidth(c, w, cols = [c]) {
    this.mutate(() => { for (const x of cols) this.sh.widths[x] = w === COL_W ? 0 : w; });
  }
  /** Drag the fill handle: extend the selection down or right, then fill. */
  fillDrag(e) {
    e.preventDefault(); e.stopPropagation();
    const g = { ...this.sel };
    let target = g;
    const ghost = h('div', { class: 'sh-fillghost' });
    this.inner.append(ghost);
    const move = ev => {
      const td = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('td');
      if (!td) return;
      const r = +td.dataset.r, c = +td.dataset.c;
      target = (r - g.r2) >= (c - g.c2) ? { ...g, r2: Math.max(g.r2, r) } : { ...g, c2: Math.max(g.c2, c) };
      const R = this.rectOf(target);
      if (R) Object.assign(ghost.style, { left: R.x + 'px', top: R.y + 'px', width: R.w + 'px', height: R.h + 'px' });
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      ghost.remove();
      if (target.r2 > g.r2) { this.sel = target; this.fill('down', g); }
      else if (target.c2 > g.c2) { this.sel = target; this.fill('right', g); }
      this.sink.focus({ preventScroll: true });
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  // ---------------------------------------------------------------- keyboard
  onKey(e) {
    if (e.isComposing) return;
    const mod = modDown(e);
    const { r, c } = this.cur;
    const fe = this.focusEnd || this.cur;
    const moveTo = (nr, nc) => { e.preventDefault(); this.select(clamp(nr, 0, 9999), clamp(nc, 0, 701), e.shiftKey && !e.key.startsWith('Tab')); };
    const edge = (dr, dc) => {
      // Mod+arrow: jump to the edge of the data block
      let rr = fe.r, cc = fe.c;
      const filled = (a, b) => this.sh.get(a, b) !== '';
      const startFilled = filled(rr, cc) && filled(rr + dr, cc + dc);
      for (;;) {
        const nr = rr + dr, nc = cc + dc;
        if (nr < 0 || nc < 0 || nr > this.rows + 50 || nc > this.cols + 20) break;
        if (startFilled ? !filled(nr, nc) : filled(nr, nc)) { if (!startFilled) { rr = nr; cc = nc; } break; }
        rr = nr; cc = nc;
        if (!startFilled && (rr > this.sh.extent().rows + 1 || cc > this.sh.extent().cols + 1)) break;
      }
      return [rr, cc];
    };
    if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); this.undo(e.shiftKey); return; }
    if (mod && e.key === 'a') { e.preventDefault(); this.selectAll(); return; }
    if (mod && e.key.startsWith('Arrow')) { const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key]; const [nr, nc] = edge(...d); moveTo(nr, nc); return; }
    if (mod || e.altKey) return; // menu shortcuts (Mod+B, Mod+D, Alt+N…) go to the panel
    const from = e.shiftKey ? fe : this.cur;
    switch (e.key) {
      case 'ArrowUp': moveTo(from.r - 1, from.c); return;
      case 'ArrowDown': moveTo(from.r + 1, from.c); return;
      case 'ArrowLeft': moveTo(from.r, from.c - 1); return;
      case 'ArrowRight': moveTo(from.r, from.c + 1); return;
      case 'Tab': e.preventDefault(); this.select(r, c + (e.shiftKey ? -1 : 1)); return;
      case 'Home': moveTo(from.r, 0); return;
      case 'End': moveTo(from.r, Math.max(0, this.sh.dataExtent().cols - 1)); return;
      case 'PageDown': moveTo(from.r + 20, from.c); return;
      case 'PageUp': moveTo(from.r - 20, from.c); return;
      case 'Enter': case 'F2': e.preventDefault(); this.startEdit(null); return;
      case 'Delete': case 'Backspace': e.preventDefault(); this.clear(); return;
      case 'Escape': if (this.clip?.cut) { this.clip = null; this.root.classList.remove('cutting'); } this.select(r, c); return;
    }
    if (e.key.length === 1) { e.preventDefault(); this.startEdit(e.key); }
  }

  // ---------------------------------------------------------------- editing
  startEdit(initial) {
    if (this.editing) return;
    const { r, c } = this.cur;
    const R = this.rectOf({ r1: r, c1: c, r2: r, c2: c });
    if (!R) return;
    const orig = this.sh.get(r, c);
    const s = this.sh.styleOf(r, c) || {};
    const input = h('input', { class: 'sh-edit' + (s.bold ? ' b' : ''), spellcheck: false, value: initial ?? orig, 'aria-label': 'Cell ' + addr(r, c) });
    Object.assign(input.style, { left: R.x + 'px', top: R.y + 'px', minWidth: R.w + 'px', height: R.h + 'px' });
    this.inner.append(input);
    this.editing = { r, c, input, quick: initial != null, orig };
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    const fit = () => { input.style.width = Math.max(R.w, Math.min(520, input.value.length * 8 + 16)) + 'px'; };
    fit();
    input.addEventListener('input', () => { fit(); this.emitSoon(); });
    input.addEventListener('keydown', e => {
      const ed = this.editing;
      if (!ed) return;
      if (e.key === 'Enter') { e.preventDefault(); this.commitEdit(); this.select(ed.r + (e.shiftKey ? -1 : 1), ed.c); this.sink.focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); this.commitEdit(); this.select(ed.r, ed.c + (e.shiftKey ? -1 : 1)); this.sink.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.cancelEdit(); }
      else if (ed.quick && e.key.startsWith('Arrow') && !input.value.startsWith('=') && !e.shiftKey) {
        e.preventDefault();
        const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
        this.commitEdit(); this.select(ed.r + d[0], ed.c + d[1]); this.sink.focus();
      }
    });
    input.addEventListener('blur', () => setTimeout(() => {
      if (this.editing?.input === input && document.activeElement !== input && !this.pointing && !this.root.closest('.window')?.contains(document.activeElement)) {
        // focus went to the inspector's formula field: keep the editor open there
        if (document.activeElement?.closest?.('#panel')) return;
        this.commitEdit();
      }
    }, 0));
    this.emit();
  }
  emitSoon() { clearTimeout(this.et); this.et = setTimeout(() => this.emit(), 60); }
  canPoint() {
    const inp = this.editing?.input;
    if (!inp || !inp.value.startsWith('=')) return false;
    const before = inp.value.slice(0, inp.selectionStart ?? inp.value.length).trimEnd();
    return /[=(+\-*/^&<>,;:]$/.test(before) || this.pointRange != null;
  }
  pointRef(e, td) {
    const inp = this.editing.input;
    let start = this.pointRange?.start ?? (inp.selectionStart ?? inp.value.length);
    if (this.pointRange) start = this.pointRange.start;
    const a = { r: +td.dataset.r, c: +td.dataset.c };
    const put = b => {
      const ref = rangeName({ r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) });
      const end = this.pointRange ? this.pointRange.start + this.pointRange.len : inp.selectionEnd ?? start;
      inp.value = inp.value.slice(0, start) + ref + inp.value.slice(end);
      this.pointRange = { start, len: ref.length };
      inp.setSelectionRange(start + ref.length, start + ref.length);
      inp.dispatchEvent(new Event('input'));
    };
    this.pointing = true;
    put(a);
    const move = ev => { const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('td'); if (t) put({ r: +t.dataset.r, c: +t.dataset.c }); };
    const up = () => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      this.pointing = false; inp.focus();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    const clear = () => { this.pointRange = null; inp.removeEventListener('keydown', clear); };
    inp.addEventListener('keydown', clear);
  }
  commitEdit(value) {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null; this.pointRange = null;
    const v = value ?? ed.input.value;
    ed.input.remove();
    if (v !== ed.orig) this.setCell(ed.r, ed.c, normalize(v));
    else this.emit();
  }
  cancelEdit() {
    const ed = this.editing;
    if (!ed) return;
    this.editing = null; this.pointRange = null;
    ed.input.remove();
    this.sink.focus({ preventScroll: true });
    this.emit();
  }
  setCell(r, c, v) { this.mutate(() => this.sh.set(r, c, v)); }

  // ---------------------------------------------------------------- range operations
  clear(g = this.sel) {
    this.mutate(() => { const keys = new Set(); this.each((r, c) => this.sh.set(r, c, '').forEach(k => keys.add(k)), g); return keys; });
  }
  clearAll(g = this.sel) {
    this.mutate(() => { this.each((r, c) => { this.sh.set(r, c, ''); this.sh.style.delete(r + ',' + c); }, g); });
  }
  styleSel(patch) {
    this.mutate(() => { this.each((r, c) => this.sh.setStyle(r, c, typeof patch === 'function' ? patch(r, c) : patch)); return new Set(this.keysOf(this.sel)); });
  }
  keysOf(g) { const out = []; this.each((r, c) => out.push(r + ',' + c), g); return out; }
  setBorder(kind) {
    const g = this.sel;
    this.styleSel((r, c) => {
      let s = '';
      if (kind === 'all') s = 'tblr';
      else if (kind === 'outline') s = (r === g.r1 ? 't' : '') + (r === g.r2 ? 'b' : '') + (c === g.c1 ? 'l' : '') + (c === g.c2 ? 'r' : '');
      else if (kind === 'bottom') s = r === g.r2 ? 'b' : '';
      return { border: s || null };
    });
  }
  /** Copy the first row (down) or column (right) of the selection across it, adjusting formulas. */
  fill(dir, src) {
    const g = this.sel;
    src = src || (dir === 'down' ? { ...g, r2: g.r1 } : { ...g, c2: g.c1 });
    const h_ = src.r2 - src.r1 + 1, w = src.c2 - src.c1 + 1;
    this.mutate(() => {
      const keys = new Set();
      this.each((r, c) => {
        if (r <= src.r2 && c <= src.c2) return;
        const sr = src.r1 + ((r - src.r1) % h_), sc = src.c1 + ((c - src.c1) % w);
        // a single number filled from two or more numbers continues the series
        let v = this.sh.get(sr, sc);
        const series = dir === 'down' ? h_ >= 2 && seriesStep(this.sh, src, 'down', c) : w >= 2 && seriesStep(this.sh, src, 'right', r);
        if (series != null) v = String(+this.sh.get(dir === 'down' ? src.r2 : r, dir === 'down' ? c : src.c2) + series * (dir === 'down' ? r - src.r2 : c - src.c2));
        else v = shiftFormula(v, r - sr, c - sc);
        this.sh.set(r, c, v).forEach(k => keys.add(k));
        const st = this.sh.styleOf(sr, sc);
        if (st) this.sh.style.set(r + ',' + c, { ...st }); else this.sh.style.delete(r + ',' + c);
        keys.add(r + ',' + c);
      }, g);
      return keys;
    });
  }
  sortSel(desc) {
    let g = { ...this.sel };
    if (g.r1 === g.r2) {
      // one row/cell selected: sort the data block below the header row
      const e = this.sh.dataExtent();
      g = { r1: e.rows > 1 ? 1 : 0, r2: e.rows - 1, c1: 0, c2: e.cols - 1 };
    }
    if (g.r2 <= g.r1) return;
    const key = clamp(this.cur.c, g.c1, g.c2);
    const rows = [];
    for (let r = g.r1; r <= g.r2; r++) {
      const cells = [], styles = [];
      for (let c = g.c1; c <= g.c2; c++) { cells.push(this.sh.get(r, c)); styles.push(this.sh.styleOf(r, c)); }
      rows.push({ r, cells, styles, v: this.sh.value(r, key) });
    }
    const cmp = (a, b) => {
      const x = a.v, y = b.v;
      if (x === '' && y !== '') return 1; if (y === '' && x !== '') return -1;
      const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return desc ? -d : d;
    };
    rows.sort(cmp);
    this.mutate(() => {
      rows.forEach((row, i) => {
        const r = g.r1 + i;
        row.cells.forEach((v, j) => {
          const c = g.c1 + j;
          this.sh.raw.set(r + ',' + c, shiftFormula(v, r - row.r, 0));
          if (!v) this.sh.raw.delete(r + ',' + c);
          if (row.styles[j]) this.sh.style.set(r + ',' + c, { ...row.styles[j] }); else this.sh.style.delete(r + ',' + c);
        });
      });
    }, { relink: true });
    toast(`Sorted ${g.r2 - g.r1 + 1} rows by column ${colName(key)}`, { undo: () => this.undo() });
  }
  /** Insert (n > 0) or delete (n < 0) rows or columns at `at`. */
  structural(axis, at, n) {
    this.mutate(() => {
      const shift = map => {
        const out = new Map();
        for (const [k, v] of map) {
          let [r, c] = k.split(',').map(Number);
          let i = axis === 'r' ? r : c;
          if (n < 0 && i >= at && i < at - n) continue;
          if (i >= at) i += n;
          if (axis === 'r') r = i; else c = i;
          out.set(r + ',' + c, v);
        }
        return out;
      };
      this.sh.raw = shift(this.sh.raw);
      for (const [k, v] of this.sh.raw) if (v[0] === '=') this.sh.raw.set(k, adjustFormula(v, axis, at, n));
      this.sh.style = shift(this.sh.style);
      if (axis === 'c') {
        const w = {};
        for (const [c, px] of Object.entries(this.sh.widths)) { let i = +c; if (n < 0 && i >= at && i < at - n) continue; if (i >= at) i += n; w[i] = px; }
        this.sh.widths = w;
      }
    }, { relink: true });
  }
  insertRows(after) { const g = this.sel; const cnt = g.r2 - g.r1 + 1; this.structural('r', after ? g.r2 + 1 : g.r1, cnt); }
  insertCols(after) { const g = this.sel; const cnt = g.c2 - g.c1 + 1; this.structural('c', after ? g.c2 + 1 : g.c1, cnt); }
  deleteRows() { const g = this.sel; this.structural('r', g.r1, -(g.r2 - g.r1 + 1)); this.select(g.r1, this.cur.c); }
  deleteCols() { const g = this.sel; this.structural('c', g.c1, -(g.c2 - g.c1 + 1)); this.select(this.cur.r, g.c1); }

  // ---------------------------------------------------------------- clipboard
  selRows(g = this.sel, fn = (r, c) => this.sh.get(r, c)) {
    const e = this.sh.dataExtent();
    const r2 = Math.min(g.r2, Math.max(g.r1, e.rows - 1)), c2 = Math.min(g.c2, Math.max(g.c1, e.cols - 1));
    return Array.from({ length: r2 - g.r1 + 1 }, (_, i) => Array.from({ length: c2 - g.c1 + 1 }, (_, j) => fn(g.r1 + i, g.c1 + j)));
  }
  takeClip(cut) {
    const g = this.sel;
    const rows = this.selRows(g);
    const styles = this.selRows(g, (r, c) => this.sh.styleOf(r, c));
    const tsv = toTSV(this.selRows(g, (r, c) => display(this.sh.value(r, c), this.sh.styleOf(r, c)?.fmt)));
    this.clip = { rows, styles, origin: { r: g.r1, c: g.c1 }, g: { ...g }, tsv, cut };
    this.root.classList.toggle('cutting', !!cut);
    return tsv;
  }
  onCopy(e, cut) {
    e.preventDefault();
    e.clipboardData?.setData('text/plain', this.takeClip(cut));
    toast(cut ? 'Cut ' + rangeName(this.sel) : 'Copied ' + rangeName(this.sel));
  }
  copyCmd(cut) {
    const t = this.takeClip(cut);
    navigator.clipboard?.writeText(t).catch(() => {});
    toast(cut ? 'Cut ' + rangeName(this.sel) : 'Copied ' + rangeName(this.sel));
  }
  async pasteCmd() {
    let t = null;
    try { t = await navigator.clipboard.readText(); } catch { /* no permission: use our own clipboard */ }
    this.pasteText(t ?? this.clip?.tsv ?? '');
  }
  pasteText(text) {
    const at = { r: this.sel.r1, c: this.sel.c1 };
    const own = this.clip && (text === this.clip.tsv || text === '');
    if (!own && !text) return;
    const rows = own ? this.clip.rows : parseTSV(text);
    const clip = own ? this.clip : null;
    this.mutate(() => {
      if (clip?.cut) this.each((r, c) => { this.sh.raw.delete(r + ',' + c); this.sh.style.delete(r + ',' + c); }, clip.g);
      rows.forEach((row, i) => row.forEach((v, j) => {
        const r = at.r + i, c = at.c + j;
        const val = clip ? (clip.cut ? v : shiftFormula(v, r - (clip.origin.r + i), c - (clip.origin.c + j))) : normalize(v);
        if (val) this.sh.raw.set(r + ',' + c, val); else this.sh.raw.delete(r + ',' + c);
        if (clip) { const st = clip.styles[i]?.[j]; if (st) this.sh.style.set(r + ',' + c, { ...st }); else this.sh.style.delete(r + ',' + c); }
      }));
    }, { relink: true });
    if (clip?.cut) { this.clip = null; this.root.classList.remove('cutting'); }
    const h_ = rows.length, w = Math.max(...rows.map(r => r.length));
    this.selectRange({ r1: at.r, c1: at.c, r2: at.r + h_ - 1, c2: at.c + w - 1 });
  }

  // ---------------------------------------------------------------- drops
  acceptsDrop(p) { return p.type === 'text' || p.type === 'link' || (p.type === 'file' && vfs.get(p.id)?.kind === 'sheet'); }
  onDrop(p, { x, y } = {}) {
    if (p.type === 'file') { this.commitEdit(); this.flush(); this.dropIfEmpty(); this.open(p.id); return; }
    const td = x != null ? document.elementFromPoint(x, y)?.closest?.('td') : null;
    if (td) this.select(+td.dataset.r, +td.dataset.c);
    this.pasteText(p.type === 'link' ? p.url : p.text);
  }

  // ---------------------------------------------------------------- file commands
  async rename() {
    const n = this.node;
    const v = await this.ctx.prompt({ title: 'Rename Sheet', value: baseName(n), ok: 'Rename' });
    if (v && v.trim()) vfs.rename(n.id, v.trim() + (isCSV(n) ? '.csv' : '.sheet'));
  }
  duplicate() { this.flush(); const c = vfs.copy(this.id); if (c) this.ctx.open('sheets', { id: c.id }); }
  convert() {
    const n = this.node;
    this.flush();
    const c = vfs.create(n.parent, baseName(n) + '.sheet', { content: serializeSheet(this.sh), tags: n.tags });
    this.ctx.open('sheets', { id: c.id });
  }
  async remove() {
    const n = this.node;
    if (!(await this.ctx.confirm({ title: `Delete “${baseName(n)}”?`, message: 'This can’t be undone.', ok: 'Delete', danger: true }))) return;
    this.saving = true; vfs.remove(n.id); this.saving = false;
    this.ctx.close();
  }

  // ---------------------------------------------------------------- menus
  cellMenu() {
    const g = this.sel, rows = g.r2 - g.r1 + 1, cols = g.c2 - g.c1 + 1;
    return [
      { label: 'Cut', shortcut: 'Mod+X', action: () => this.copyCmd(true) },
      { label: 'Copy', icon: 'copy', shortcut: 'Mod+C', action: () => this.copyCmd(false) },
      { label: 'Paste', shortcut: 'Mod+V', disabled: !this.clip && !navigator.clipboard, action: () => this.pasteCmd() },
      '-',
      { label: rows > 1 ? `Insert ${rows} Rows Above` : 'Insert Row Above', icon: 'rows', action: () => this.insertRows(false) },
      { label: rows > 1 ? `Insert ${rows} Rows Below` : 'Insert Row Below', action: () => this.insertRows(true) },
      { label: cols > 1 ? `Insert ${cols} Columns Left` : 'Insert Column Left', action: () => this.insertCols(false) },
      { label: cols > 1 ? `Insert ${cols} Columns Right` : 'Insert Column Right', action: () => this.insertCols(true) },
      { label: rows > 1 ? `Delete ${rows} Rows` : 'Delete Row', icon: 'minus', action: () => this.deleteRows() },
      { label: cols > 1 ? `Delete ${cols} Columns` : 'Delete Column', action: () => this.deleteCols() },
      '-',
      { label: 'Sort Ascending', icon: 'arrow-up', action: () => this.sortSel(false) },
      { label: 'Sort Descending', icon: 'arrow-down', action: () => this.sortSel(true) },
      { label: 'Fill Down', shortcut: 'Mod+D', disabled: rows < 2, action: () => this.fill('down') },
      '-',
      { label: 'Clear Contents', icon: 'x', shortcut: 'Delete', action: () => this.clear() },
      { label: 'Clear All', icon: 'trash', action: () => this.clearAll() },
    ];
  }
  getContextMenu(e) {
    if (e.target.closest('.sh-edit')) return null;
    if (!e.target.closest('td, .sh-ch, .sh-rh')) return null;
    return this.cellMenu();
  }
  getMenu() {
    const n = this.node, s = this.sh.styleOf(this.cur.r, this.cur.c) || {};
    const g = this.sel;
    return [
      { title: 'File', items: [
        { label: 'New Sheet', icon: 'plus', shortcut: 'Alt+N', action: () => this.newSheet() },
        '-',
        { label: 'Rename…', icon: 'pencil', action: () => this.rename() },
        { label: 'Duplicate', icon: 'copy', action: () => this.duplicate() },
        isCSV(n) ? { label: 'Convert to Sheet', icon: 'grid', action: () => this.convert() } : null,
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(this.id) },
        '-',
        { label: 'Delete…', icon: 'trash', action: () => this.remove() },
      ].filter(Boolean) },
      { title: 'Edit', items: [
        { label: 'Undo', icon: 'rotate-ccw', shortcut: 'Mod+Z', pin: true, inEditable: !this.editing, disabled: !this.undoStack.length, action: () => this.undo() },
        { label: 'Redo', icon: 'rotate-cw', shortcut: 'Mod+Shift+Z', pin: true, inEditable: !this.editing, disabled: !this.redoStack.length, action: () => this.undo(true) },
        '-',
        { label: 'Cut', shortcut: 'Mod+X', action: () => this.copyCmd(true) },
        { label: 'Copy', icon: 'copy', shortcut: 'Mod+C', action: () => this.copyCmd(false) },
        { label: 'Paste', shortcut: 'Mod+V', action: () => this.pasteCmd() },
        { label: 'Fill Down', shortcut: 'Mod+D', disabled: g.r2 === g.r1, action: () => this.fill('down') },
        { label: 'Fill Right', shortcut: 'Mod+R', disabled: g.c2 === g.c1, action: () => this.fill('right') },
        { label: 'Clear Contents', icon: 'x', action: () => this.clear() },
        '-',
        { label: 'Select All', shortcut: 'Mod+A', action: () => this.selectAll() },
      ] },
      { title: 'Format', items: [
        { label: 'Bold', icon: 'bold', shortcut: 'Mod+B', checked: !!s.bold, action: () => this.styleSel({ bold: !s.bold }) },
        '-',
        ...FORMATS.map(f => ({ label: f.label.replace(/ \(.*/, ''), checked: (s.fmt || 'general') === f.value, action: () => this.styleSel({ fmt: f.value }) })),
        '-',
        { label: 'Freeze First Row', checked: !!this.sh.freeze, action: () => this.setFreeze(!this.sh.freeze) },
      ] },
      { title: 'Insert', items: [
        { label: 'Row Above', icon: 'rows', action: () => this.insertRows(false) },
        { label: 'Row Below', action: () => this.insertRows(true) },
        { label: 'Column Left', action: () => this.insertCols(false) },
        { label: 'Column Right', action: () => this.insertCols(true) },
        '-',
        { label: 'Delete Rows', icon: 'minus', action: () => this.deleteRows() },
        { label: 'Delete Columns', action: () => this.deleteCols() },
        '-',
        { label: 'Sum Below Selection', icon: 'hash', action: () => this.autoSum() },
      ] },
      { title: 'Data', items: [
        { label: 'Sort Ascending', icon: 'arrow-up', action: () => this.sortSel(false) },
        { label: 'Sort Descending', icon: 'arrow-down', action: () => this.sortSel(true) },
      ] },
    ];
  }
  setFreeze(on) { this.mutate(() => { this.sh.freeze = on ? 1 : 0; }); }
  /** Put =SUM(…) under each selected column. */
  autoSum() {
    const g = this.sel;
    const r = g.r2 + 1;
    this.mutate(() => { const keys = new Set(); for (let c = g.c1; c <= g.c2; c++) this.sh.set(r, c, `=SUM(${rangeName({ r1: g.r1, c1: c, r2: g.r2, c2: c })})`).forEach(k => keys.add(k)); return keys; });
    this.select(r, g.c1);
  }

  // ---------------------------------------------------------------- inspector
  stats() {
    const nums = [];
    let count = 0;
    const g = this.sel, e = this.sh.dataExtent();
    const r2 = Math.min(g.r2, e.rows - 1), c2 = Math.min(g.c2, e.cols - 1);
    for (let r = g.r1; r <= r2; r++) for (let c = g.c1; c <= c2; c++) {
      const v = this.sh.value(r, c);
      if (v !== '') count++;
      if (typeof v === 'number') nums.push(v);
    }
    const sum = nums.reduce((a, b) => a + b, 0);
    const fmt = this.sh.styleOf(this.cur.r, this.cur.c)?.fmt;
    return { count, nums: nums.length, sum: nums.length ? display(sum, fmt) : '—', avg: nums.length ? display(sum / nums.length, fmt) : '—' };
  }
  getInspector() {
    const n = this.node;
    if (!n || !this.sh) return { scope: 'sheets', sections: [] };
    const { r, c } = this.cur, g = this.sel;
    const s = this.sh.styleOf(r, c) || {};
    const raw = this.editing ? this.editing.input.value : this.sh.get(r, c);
    const v = this.sh.value(r, c);
    const multi = g.r1 !== g.r2 || g.c1 !== g.c2;
    const st = this.stats();
    const sections = [
      // 1 · the formula bar
      { title: 'Cell', action: { icon: 'plus', title: 'New Sheet (Alt+N)', action: () => this.newSheet() }, fields: [
        { type: 'info', id: 'addr', rows: [['Cell', addr(r, c)], ['Value', isErr(v) ? v.code + ' — ' + errHelp(v.code) : this.sh.isFormula(r, c) ? display(v, s.fmt) || '(empty)' : typeof v === 'number' ? 'Number' : v === '' ? 'Empty' : typeof v === 'boolean' ? 'Logical' : 'Text']] },
        { type: 'text', id: 'formula', icon: 'hash', value: raw, placeholder: 'Value or =formula', onInput: t => this.barInput(t), onChange: t => this.barCommit(t) },
        { type: 'note', id: 'fhint', text: 'Formulas: =A1+B2, =SUM(A1:A9), AVERAGE, MIN, MAX, COUNT, ROUND, IF, & joins text.' },
      ] },
      // 2 · the selection
      { title: 'Selection', fields: [
        { type: 'info', id: 'stats', rows: [['Range', rangeName(g)], ['Sum', st.sum], ['Average', st.avg], ['Count', `${st.count} filled · ${st.nums} numbers`]] },
        { type: 'select', id: 'fmt', label: 'Format', value: s.fmt || 'general', options: FORMATS, onChange: f => this.styleSel({ fmt: f }) },
        { type: 'segmented', id: 'align', label: 'Align', iconsOnly: true, value: s.align || 'auto', options: [
          { value: 'auto', label: 'Auto', title: 'Automatic: numbers right, text left' }, { value: 'left', icon: 'align-left', title: 'Left' },
          { value: 'center', icon: 'align-center', title: 'Centre' }, { value: 'right', icon: 'align-right', title: 'Right' }],
          onChange: a => this.styleSel({ align: a === 'auto' ? null : a }) },
        { type: 'buttons', id: 'style', label: 'Style', buttons: [
          { icon: 'bold', title: 'Bold (Mod+B)', active: !!s.bold, action: () => this.styleSel({ bold: !s.bold }) },
          { icon: 'square', title: 'Border: outline', action: () => this.setBorder('outline') },
          { icon: 'grid', title: 'Border: all cells', action: () => this.setBorder('all') },
          { icon: 'minus', title: 'Border: bottom', action: () => this.setBorder('bottom') },
          { icon: 'x', title: 'No borders', action: () => this.setBorder('none') },
        ] },
        { type: 'color', id: 'fill', label: 'Fill', value: s.fill || null, allowNone: true, noneLabel: 'No fill', swatches: FILLS, onChange: col => this.styleSel({ fill: col }) },
        { type: 'buttons', id: 'acts', grow: true, buttons: [
          { label: 'Sort', icon: 'arrow-up', title: multi ? 'Sort the selected rows by the active column' : 'Sort the data below the header row by this column', action: () => this.sortSel(false) },
          { icon: 'arrow-down', title: 'Sort descending', action: () => this.sortSel(true) },
          { icon: 'hash', title: 'Sum below the selection', action: () => this.autoSum() },
          { icon: 'trash', title: 'Clear contents', danger: true, action: () => this.clear() },
        ] },
      ] },
      // 3 · the sheet
      { title: 'Sheet', collapsed: true, fields: [
        { type: 'text', id: 'name', label: 'Name', value: baseName(n), onChange: t => { if (t.trim()) vfs.rename(n.id, t.trim() + (isCSV(n) ? '.csv' : '.sheet')); } },
        { type: 'slider', id: 'colw', label: `Column ${colName(c)} width`, min: MIN_COL, max: 400, value: this.colW(c), default: COL_W, unit: ' px',
          onChange: w => { const cols = []; for (let x = g.c1; x <= g.c2; x++) cols.push(x); this.setWidth(c, w, cols); } },
        { type: 'toggle', id: 'freeze', label: 'Freeze the first row', value: !!this.sh.freeze, onChange: f => this.setFreeze(f) },
        { type: 'info', id: 'info', rows: [['Rows', this.sh.dataExtent().rows], ['Columns', this.sh.dataExtent().cols], ['Modified', formatDate(n.modified)], ['File', vfs.pathOf(n.id)]] },
        isCSV(n) ? { type: 'note', id: 'csvnote', text: 'A CSV file keeps values and formulas only; convert it to a sheet to keep formatting.' } : null,
        { type: 'buttons', id: 'fileacts', grow: true, buttons: [
          { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) },
          isCSV(n) ? { label: 'Convert to Sheet', icon: 'grid', action: () => this.convert() } : { label: 'Duplicate', icon: 'copy', action: () => this.duplicate() },
        ] },
      ].filter(Boolean) },
    ];
    return { scope: 'sheets', sections };
  }
  barInput(t) {
    if (!this.editing) this.startEdit(t);
    const inp = this.editing?.input;
    if (inp && inp.value !== t) { inp.value = t; inp.dispatchEvent(new Event('input')); }
    // keep typing in the inspector field
    if (document.activeElement === inp) { /* opened from the cell */ }
  }
  barCommit(t) {
    if (this.editing) this.commitEdit(t);
    else if (t !== this.sh.get(this.cur.r, this.cur.c)) this.setCell(this.cur.r, this.cur.c, normalize(t));
  }
}

/** Typed text as stored: trim formulas, keep the rest. */
const normalize = v => { const s = String(v ?? ''); return s.startsWith('=') ? s.trim() : s; };
function errHelp(code) {
  return { '#REF!': 'a reference points to a deleted cell', '#DIV/0!': 'division by zero', '#VALUE!': 'text where a number is needed',
    '#NAME?': 'unknown function', '#CIRC!': 'the formula refers to itself', '#NUM!': 'the result is not a finite number', '#ERROR!': 'the formula can’t be read' }[code] || 'error';
}
/** The step of an arithmetic series in the source block (for fill), or null. */
function seriesStep(sh, src, dir, fixed) {
  const vals = [];
  if (dir === 'down') for (let r = src.r1; r <= src.r2; r++) vals.push(sh.get(r, fixed));
  else for (let c = src.c1; c <= src.c2; c++) vals.push(sh.get(fixed, c));
  if (vals.some(v => v === '' || v[0] === '=' || typeof literal(v) !== 'number')) return null;
  const n = vals.map(Number);
  if (n.some(Number.isNaN)) return null;
  const d = n[1] - n[0];
  return n.every((x, i) => !i || Math.abs(x - n[i - 1] - d) < 1e-9) ? d : null;
}

export default {
  id: 'sheets', name: 'Sheets', icon: 'grid', description: 'Spreadsheets, one document per sheet', keywords: 'spreadsheet table numbers excel calc formula csv',
  defaultSize: { w: 860, h: 560 },
  iconSpec: {
    color: '#2b8a3e',
    // a sheet: a white table with a header row and a highlighted cell, knocked out in the tile colour
    glyph: c => `<rect x="7" y="8" width="18" height="16" rx="2.4" fill="#fff"/>`
      + `<path d="M7 12.6h18M7 16.7h18M7 20.6h18M12.6 8v16M18.8 8v16" stroke="${c}" stroke-width="1.2"/>`
      + `<rect x="19.4" y="17.3" width="5.6" height="3.3" fill="${c}" opacity=".55"/>`,
  },
  create: () => new Sheets(),
};
