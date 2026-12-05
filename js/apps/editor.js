// Text Editor: a contenteditable document whose tools all live in the inspector.
import { h, rafThrottle, escapeHtml, formatDate, stripHtml, modDown, toast } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { renderForm, SWATCHES, toHex } from '../core/inspector.js';

const STYLES = [
  { id: 'title', tag: 'H1', label: 'Title', css: 'font-size:21px;font-weight:700;letter-spacing:-.01em' },
  { id: 'heading', tag: 'H2', label: 'Heading', css: 'font-size:17px;font-weight:650' },
  { id: 'subheading', tag: 'H3', label: 'Subheading', css: 'font-size:14px;font-weight:650;text-transform:uppercase;letter-spacing:.04em' },
  { id: 'body', tag: 'P', label: 'Body', css: 'font-size:14px' },
  { id: 'quote', tag: 'BLOCKQUOTE', label: 'Quote', css: 'font-size:14px;font-style:italic;border-left:3px solid var(--accent);padding-left:8px' },
  { id: 'code', tag: 'PRE', label: 'Code', css: 'font-family:var(--font-mono);font-size:12.5px' },
];
const FONTS = [
  { id: 'default', label: 'Document default', css: '' },
  { id: 'system', label: 'System Sans', css: '-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif' },
  { id: 'inter', label: 'Inter', css: 'Inter, system-ui, sans-serif' },
  { id: 'serif', label: 'Serif', css: '"New York", "Iowan Old Style", Charter, Georgia, serif' },
  { id: 'rounded', label: 'Rounded', css: 'ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif' },
  { id: 'mono', label: 'Monospace', css: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
];
const BLOCK_SEL = 'p,h1,h2,h3,h4,blockquote,pre,li,div,td,th';
const ME = 'Alex Morgan';
const initials = s => (s || '?').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
const textToHtml = t => (t || '').split('\n').map(l => `<p>${escapeHtml(l) || '<br>'}</p>`).join('');
const norm = s => (s || '').replace(/["']/g, '').replace(/\s+/g, '').toLowerCase();

class Editor {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.fileId = null;
    this.plain = false;
    this.pageWidth = params.pageWidth || 'normal';
    this.edited = false;
    let html = '';
    const n = params.id ? vfs.get(params.id) : null;
    if (n) {
      this.fileId = n.id;
      this.plain = n.kind !== 'doc';
      html = this.plain ? textToHtml(n.content) : n.content;
    } else if (params.text) html = textToHtml(params.text);
    this.page = h('div', { class: 'editor-page' + (this.plain ? ' plain' : ''), contentEditable: 'true', spellcheck: true, html: html || '<p><br></p>', 'aria-label': 'Document' });
    // the sheet of paper: the editable page, its running header/footer and the comments margin
    this.headerEl = h('div', { class: 'editor-hf editor-header', 'aria-hidden': 'true' });
    this.footerEl = h('div', { class: 'editor-hf editor-footer', 'aria-hidden': 'true' });
    this.margin = h('div', { class: 'editor-margin' });
    this.sheetEl = h('div', { class: 'editor-sheet' }, this.page, this.headerEl, this.footerEl, this.margin);
    this.scroll = h('div', { class: 'editor-scroll' + (this.plain ? ' plain' : '') }, this.sheetEl);
    el.append(this.scroll);
    this.undoStack = []; this.redoStack = []; this.lastNative = 0; this.lastUndo = null;
    this.layoutComments = rafThrottle(() => this.drawComments());
    new ResizeObserver(() => this.layoutComments()).observe(this.page);
    this.applyPageWidth();
    this.emitState = rafThrottle(() => this.ctx.emit('selectionchange', this.state()));
    this.onSel = () => {
      const s = getSelection();
      if (!s.rangeCount) return;
      const r = s.getRangeAt(0);
      if (!this.page.contains(r.commonAncestorContainer)) return;
      this.range = r.cloneRange();
      this.emitState();
    };
    document.addEventListener('selectionchange', this.onSel);
    this.page.addEventListener('input', e => {
      if (e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') { this.lastNative = performance.now(); this.redoStack = []; }
      this.dirty(); this.emitState(); this.layoutComments();
      if (this.find) { clearTimeout(this.hlT); this.hlT = setTimeout(() => this.highlight(), 250); }
    });
    this.page.addEventListener('click', e => {
      const a = e.target.closest('a');
      if (a && modDown(e)) { e.preventDefault(); this.followLink(a.getAttribute('href'), e.altKey); }
    });
    this.page.addEventListener('keydown', e => {
      if (e.key === 'Tab' && this.cell()) { e.preventDefault(); this.nextCell(e.shiftKey ? -1 : 1); return; }
      if (e.key === 'Tab' && this.currentBlock()?.closest('li')) { e.preventDefault(); this.exec(e.shiftKey ? 'outdent' : 'indent'); }
    });
    this.page.addEventListener('paste', e => {
      // keep pasted content plain so documents stay tidy
      const t = e.clipboardData?.getData('text/plain');
      if (t != null) { e.preventDefault(); document.execCommand('insertText', false, t); }
    });
    this.offVfs = bus.on('vfs', ev => {
      if (!this.fileId || ev.id !== this.fileId || this.saving) return;
      if (!vfs.get(this.fileId)) { this.fileId = null; this.edited = true; }
      this.updateTitle();
      this.drawHF();
    });
    this.updateTitle();
    this.drawHF();
    this.drawComments();
    this.ctx.emit('selectionchange', null);
  }
  // shared hooks
  document() { return this.fileId || null; }
  selectedNodes() { return []; }
  unmount() {
    this.clearHighlights();
    document.removeEventListener('selectionchange', this.onSel);
    this.offVfs?.();
    if (this.edited) this.save();
  }
  focus() { this.page.focus({ preventScroll: true }); if (this.range) this.restore(); }
  serialize() { return this.fileId ? { id: this.fileId, pageWidth: this.pageWidth } : { text: this.page.innerText, pageWidth: this.pageWidth }; }

  // ------------------------------------------------------------------ file
  get node() { return this.fileId ? vfs.get(this.fileId) : null; }
  updateTitle() {
    const name = this.node?.name || 'Untitled';
    this.ctx.setTitle(name + (this.edited ? ' — Edited' : ''));
  }
  dirty() {
    this.edited = true;
    this.updateTitle();
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => this.save(), 800);
  }
  save() {
    clearTimeout(this.saveT);
    const content = this.plain ? this.page.innerText : this.page.innerHTML;
    this.saving = true;
    try {
      if (!this.node) {
        const text = this.page.innerText.trim();
        if (!text) return;
        const first = text.split('\n')[0].slice(0, 40).replace(/[/\\:]/g, '-').trim() || 'Untitled';
        const n = vfs.create('documents', first + (this.plain ? '.txt' : '.doc'), { kind: this.plain ? 'text' : 'doc', content });
        this.fileId = n.id;
        this.ctx.persist();
      } else vfs.write(this.fileId, content);
      this.edited = false;
      this.updateTitle();
      this.ctx.refresh();
    } finally { this.saving = false; }
  }
  /** Links to other documents open in this window (Alt: a new one); everything else opens its own app. */
  followLink(href, newWindow = false) {
    if (!href) return;
    if (href.startsWith('vfs:')) {
      const n = vfs.get(href.slice(4));
      if (!n) return;
      if (!newWindow && (n.kind === 'doc' || n.kind === 'text')) this.loadFile(n);
      else this.ctx.openNode(n);
      return;
    }
    this.ctx.openURL(href);
  }

  loadFile(n) {
    if (this.edited) this.save();
    this.fileId = n.id;
    this.plain = n.kind !== 'doc';
    this.page.classList.toggle('plain', this.plain);
    this.scroll.classList.toggle('plain', this.plain);
    this.page.innerHTML = (this.plain ? textToHtml(n.content) : n.content) || '<p><br></p>';
    this.range = null;
    this.edited = false;
    this.undoStack = []; this.redoStack = [];
    this.scroll.scrollTop = 0;
    this.updateTitle();
    this.drawHF();
    this.drawComments();
    this.ctx.emit('selectionchange', null);
  }

  // ------------------------------------------------------------------ selection helpers
  restore() {
    this.page.focus({ preventScroll: true });
    const s = getSelection();
    if (!this.range || !this.page.contains(this.range.commonAncestorContainer)) {
      const r = document.createRange();
      r.selectNodeContents(this.page.lastElementChild || this.page);
      r.collapse(false);
      this.range = r;
    }
    s.removeAllRanges();
    s.addRange(this.range);
  }
  blocks() {
    const r = this.range;
    if (!r) { const last = this.page.lastElementChild; return last ? [last] : []; }
    const all = [...this.page.querySelectorAll(BLOCK_SEL)].filter(b => !b.querySelector(BLOCK_SEL) || b.tagName === 'LI');
    const hit = all.filter(b => r.intersectsNode(b));
    if (hit.length) return hit;
    const b = this.blockOf(r.startContainer);
    return b ? [b] : [];
  }
  blockOf(node) {
    let n = node.nodeType === 1 ? node : node.parentElement;
    while (n && n !== this.page) {
      if (n.matches(BLOCK_SEL) && n.parentElement && (n.parentElement === this.page || n.tagName === 'LI' || n.tagName === 'TD' || n.tagName === 'TH' || n.parentElement.matches('blockquote,ul,ol,td,th'))) return n;
      n = n.parentElement;
    }
    return null;
  }
  currentBlock() { return this.range ? this.blockOf(this.range.startContainer) : null; }
  afterChange() { this.dirty(); this.emitState(); }
  exec(cmd, val = null) {
    this.restore();
    document.execCommand('styleWithCSS', false, true);
    document.execCommand(cmd, false, val);
    const s = getSelection();
    if (s.rangeCount) this.range = s.getRangeAt(0).cloneRange();
    this.afterChange();
  }
  /** Paragraph-level style from the inspector: recorded in our own undo stack (execCommand has
   *  no command for it). Slider drags on the same paragraphs merge into one step. */
  setBlock(prop, value) {
    const blocks = this.blocks();
    if (!blocks.length) return;
    const before = blocks.map(b => b.getAttribute('style'));
    for (const b of blocks) b.style[prop] = value;
    this.recordStyles(blocks, before, 'block:' + prop);
    this.afterChange();
  }

  // ------------------------------------------------------------------ undo for inspector changes
  /** Push a step that restores the style attributes of `blocks` (merging rapid repeats of `key`). */
  recordStyles(blocks, before, key = null) {
    const after = blocks.map(b => b.getAttribute('style'));
    const set = vals => blocks.forEach((b, i) => (vals[i] == null ? b.removeAttribute('style') : b.setAttribute('style', vals[i])));
    const top = this.undoStack[this.undoStack.length - 1];
    const now = performance.now();
    if (key && top?.key === key && now - top.t < 1200 && top.blocks.length === blocks.length && top.blocks.every((b, i) => b === blocks[i]) && top.t > this.lastNative) {
      top.t = now; top.redo = () => set(after);
      return;
    }
    this.pushUndo({ key, blocks, undo: () => set(before), redo: () => set(after) });
  }
  /** Push a step that swaps a whole element (a table) between two states. */
  recordReplace(live, beforeClone) {
    const afterClone = live.cloneNode(true);
    let cur = live;
    const swap = tpl => { const n = tpl.cloneNode(true); if (cur.isConnected) cur.replaceWith(n); cur = n; return n; };
    this.pushUndo({ undo: () => swap(beforeClone), redo: () => swap(afterClone) });
  }
  pushUndo(step) {
    step.t = performance.now();
    this.undoStack.push(step);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
  }
  /** Mod+Z: our step if it is newer than the last typing, otherwise the browser's own undo. */
  undo() {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && top.t > this.lastNative) {
      this.undoStack.pop();
      top.undo();
      this.redoStack.push(top);
      this.lastUndo = 'custom';
      this.range = null;
      this.afterChange(); this.layoutComments();
      return;
    }
    this.lastUndo = 'native';
    this.exec('undo');
    this.layoutComments();
  }
  redo() {
    const top = this.redoStack[this.redoStack.length - 1];
    if (top && this.lastUndo === 'custom') {
      this.redoStack.pop();
      top.redo();
      top.t = performance.now();
      this.undoStack.push(top);
      this.range = null;
      this.afterChange(); this.layoutComments();
      return;
    }
    this.exec('redo');
    this.layoutComments();
  }

  // ------------------------------------------------------------------ formatting
  setStyle(id) {
    const st = STYLES.find(s => s.id === id);
    if (!st) return;
    if (this.currentBlock()?.closest('li')) this.exec(this.currentBlock().closest('ol') ? 'insertOrderedList' : 'insertUnorderedList');
    this.exec('formatBlock', '<' + st.tag.toLowerCase() + '>');
  }
  setFont(id) {
    const f = FONTS.find(x => x.id === id);
    if (this.range && !this.range.collapsed && f.css) this.exec('fontName', f.css);
    else this.setBlock('fontFamily', f.css);
  }
  setSize(px) {
    if (this.range && !this.range.collapsed) {
      this.exec('fontSize', 7);
      this.page.querySelectorAll('[style*="xxx-large"]').forEach(el => { el.style.fontSize = px + 'px'; });
      this.page.querySelectorAll('font[size="7"]').forEach(el => { el.removeAttribute('size'); el.style.fontSize = px + 'px'; });
      this.afterChange();
    } else this.setBlock('fontSize', px + 'px');
  }
  setColor(c) {
    if (this.range && !this.range.collapsed) this.exec('foreColor', c);
    else this.setBlock('color', c);
  }
  list(kind) { this.exec(kind === 'UL' ? 'insertUnorderedList' : 'insertOrderedList'); }

  state() {
    const b = this.currentBlock() || this.page.firstElementChild;
    if (!b || !this.range) return null;
    const cs = getComputedStyle(b);
    const tag = b.closest('li') ? 'LI' : b.tagName;
    const style = STYLES.find(s => s.tag === tag)?.id || (tag === 'LI' ? 'list' : 'body');
    const fs = parseFloat(cs.fontSize);
    const lh = cs.lineHeight === 'normal' ? 1.2 : parseFloat(cs.lineHeight) / fs;
    const inline = b.style.fontFamily;
    const fontId = inline ? (FONTS.find(f => f.css && norm(f.css) === norm(inline))?.id || 'default') : 'default';
    let q = k => { try { return document.queryCommandState(k); } catch { return false; } };
    const text = this.page.innerText;
    return {
      style, tag, fontId, size: Math.round(fs), lineHeight: Math.round(lh * 20) / 20,
      before: Math.round(parseFloat(cs.marginTop)), after: Math.round(parseFloat(cs.marginBottom)),
      indent: Math.round(parseFloat(cs.textIndent)), left: Math.round(parseFloat(b.style.marginLeft) || 0),
      align: ({ start: 'left', end: 'right', '-webkit-left': 'left' }[cs.textAlign] || cs.textAlign),
      color: toHex(cs.color),
      bold: q('bold'), italic: q('italic'), underline: q('underline'), strike: q('strikeThrough'),
      list: b.closest('ul') ? 'UL' : b.closest('ol') ? 'OL' : null,
      collapsed: this.range.collapsed,
      selChars: this.range.collapsed ? 0 : this.range.toString().length,
      words: (text.match(/\S+/g) || []).length, chars: text.replace(/\n/g, '').length,
      paras: this.page.querySelectorAll(BLOCK_SEL).length,
    };
  }

  // ------------------------------------------------------------------ sheets
  async paragraphSheet() {
    if (!this.range) this.restore();
    const blocks = this.blocks();
    if (!blocks.length) return;
    const orig = blocks.map(b => b.getAttribute('style'));
    const s = this.state() || {};
    const v = { lineHeight: s.lineHeight || 1.5, before: s.before || 0, after: s.after || 0, indent: s.indent || 0, left: s.left || 0, align: s.align || 'left' };
    const host = h('div', { class: 'sheet-form' });
    const apply = () => blocks.forEach(b => Object.assign(b.style, {
      lineHeight: v.lineHeight, marginTop: v.before + 'px', marginBottom: v.after + 'px',
      textIndent: v.indent + 'px', marginLeft: v.left + 'px', textAlign: v.align,
    }));
    const set = k => x => { v[k] = x; apply(); draw(); };
    const draw = () => renderForm(host, { sections: [
      { title: 'Spacing', collapsed: true, fields: [
        { type: 'slider', id: 'lh', label: 'Line height', min: 1, max: 2.5, step: 0.05, value: v.lineHeight, format: x => x.toFixed(2) + '×', onInput: set('lineHeight') },
        { type: 'slider', id: 'before', label: 'Space before', min: 0, max: 48, value: v.before, unit: ' px', onInput: set('before') },
        { type: 'slider', id: 'after', label: 'Space after', min: 0, max: 48, value: v.after, unit: ' px', onInput: set('after') },
      ] },
      { title: 'Indentation', fields: [
        { type: 'slider', id: 'indent', label: 'First line', min: -40, max: 80, value: v.indent, unit: ' px', onInput: set('indent') },
        { type: 'slider', id: 'left', label: 'Left', min: 0, max: 160, step: 4, value: v.left, unit: ' px', onInput: set('left') },
      ] },
      { title: 'Alignment', fields: [
        { type: 'segmented', id: 'al', value: v.align, iconsOnly: true, options: ['left', 'center', 'right', 'justify'].map(a => ({ value: a, icon: 'align-' + a, title: a })), onChange: set('align') },
      ] },
    ] });
    draw();
    const ok = await this.ctx.sheet({
      title: 'Paragraph Settings',
      message: `Applies to ${blocks.length} paragraph${blocks.length === 1 ? '' : 's'}. Changes preview live behind this sheet.`,
      content: host,
      buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: 'Apply', primary: true, value: true }],
    });
    if (!ok) blocks.forEach((b, i) => (orig[i] == null ? b.removeAttribute('style') : b.setAttribute('style', orig[i])));
    else this.recordStyles(blocks, orig);
    this.afterChange();
  }

  async insertImageSheet() {
    const pics = vfs.all().filter(n => n.kind === 'image');
    let chosen = pics[0]?.id;
    const grid = h('div', { class: 'sheet-pick' }, pics.map(n => {
      const b = h('button', { class: n.id === chosen ? 'sel' : '' }, h('img', { src: vfs.imageURL(n), alt: '' }), n.name);
      b.addEventListener('click', () => { chosen = n.id; grid.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); });
      b.addEventListener('dblclick', () => grid.closest('.sheet').querySelector('.btn.primary').click());
      return b;
    }));
    const ok = await this.ctx.sheet({ title: 'Insert Image', message: 'Choose a picture from your files.', content: grid, width: 520, buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: 'Insert', primary: true, value: true }] });
    if (ok && chosen) this.insertPayload({ type: 'file', id: chosen });
  }

  async insertLinkSheet() {
    const url = await this.ctx.prompt({ title: 'Insert Link', message: 'Links open in a new browser window (⌘/Ctrl-click).', value: 'https://', ok: 'Insert' });
    if (!url) return;
    if (this.range && !this.range.collapsed) this.exec('createLink', url);
    else this.exec('insertHTML', `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>&nbsp;`);
  }

  insertPayload(p) {
    if (p.type === 'file') {
      const n = vfs.get(p.id);
      if (!n) return;
      if (n.kind === 'image') this.exec('insertHTML', `<img src="${vfs.imageURL(n)}" alt="${escapeHtml(n.name)}">`);
      else if (n.kind === 'link') this.exec('insertHTML', `<a href="${escapeHtml(n.url)}">${escapeHtml(n.name.replace(/\.url$/, ''))}</a>&nbsp;`);
      else this.exec('insertHTML', `<a href="vfs:${n.id}">${escapeHtml(n.name)}</a>&nbsp;`);
    } else if (p.type === 'link') this.exec('insertHTML', `<a href="${escapeHtml(p.url)}">${escapeHtml(p.title || p.url)}</a>&nbsp;`);
    else if (p.type === 'text') this.exec('insertText', p.text);
  }

  acceptsDrop(p) { return ['file', 'link', 'text'].includes(p.type) && !(p.type === 'file' && p.id === this.fileId) && vfs.get(p.id)?.type !== 'dir'; }
  onDrop(p, { x, y } = {}) {
    if (x != null) {
      const r = document.caretRangeFromPoint?.(x, y) || (() => { const c = document.caretPositionFromPoint?.(x, y); if (!c) return null; const rr = document.createRange(); rr.setStart(c.offsetNode, c.offset); return rr; })();
      if (r && this.page.contains(r.startContainer)) this.range = r;
    }
    this.insertPayload(p);
  }

  applyPageWidth() {
    this.page.style.setProperty('--page-w', { narrow: '560px', normal: '720px', wide: '880px' }[this.pageWidth] || '720px');
  }

  // ------------------------------------------------------------------ find & replace, outline
  matches() {
    const q = (this.find || '').toLowerCase();
    const out = [];
    if (!q) return out;
    const tw = document.createTreeWalker(this.page, NodeFilter.SHOW_TEXT);
    for (let n; (n = tw.nextNode());) {
      const t = n.data.toLowerCase();
      for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) {
        const r = document.createRange();
        r.setStart(n, i); r.setEnd(n, i + q.length);
        out.push(r);
      }
    }
    return out;
  }
  highlight() {
    if (!window.CSS?.highlights || !window.Highlight) return;
    const m = this.matches();
    this.hl ||= new Highlight();
    this.hl.clear();
    m.forEach(r => this.hl.add(r));
    CSS.highlights.set('atelier-find', this.hl);
  }
  clearHighlights() { this.hl?.clear(); window.CSS?.highlights?.delete('atelier-find-cur'); }
  setFind(v) { this.find = v; this.findIdx = -1; window.CSS?.highlights?.delete('atelier-find-cur'); this.highlight(); this.ctx.refresh(); }
  findNext(dir = 1) {
    const m = this.matches();
    if (!m.length) return;
    const after = this.range;
    let i;
    if (after) {
      i = dir > 0 ? m.findIndex(r => r.compareBoundaryPoints(Range.START_TO_END, after) > 0 && !(r.startContainer === after.startContainer && r.startOffset === after.startOffset))
        : m.map((r, k) => [r, k]).filter(([r]) => r.compareBoundaryPoints(Range.END_TO_START, after) < 0).pop()?.[1] ?? -1;
    }
    if (i == null || i < 0) i = dir > 0 ? 0 : m.length - 1;
    this.findIdx = i;
    this.range = m[i];
    const sel = getSelection();
    sel.removeAllRanges(); sel.addRange(m[i]);
    if (window.Highlight) CSS.highlights.set('atelier-find-cur', new Highlight(m[i]));
    (m[i].startContainer.parentElement)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    this.ctx.refresh();
  }
  replaceOne() {
    const q = (this.find || '').toLowerCase();
    if (!q) return;
    if (this.range && this.range.toString().toLowerCase() === q) {
      this.exec('insertText', this.replaceWith || '');
      this.highlight();
    }
    this.findNext(1);
  }
  replaceAll() {
    const q = this.find || '';
    if (!q) return;
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    let n = 0;
    const tw = document.createTreeWalker(this.page, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let t; (t = tw.nextNode());) nodes.push(t);
    nodes.forEach(t => { const v = t.data.replace(re, () => { n++; return this.replaceWith || ''; }); if (v !== t.data) t.data = v; });
    this.range = null;
    this.afterChange();
    this.highlight();
    toast(n ? `Replaced ${n} occurrence${n === 1 ? '' : 's'}` : 'Nothing to replace');
    this.ctx.refresh();
  }
  headings() { return [...this.page.querySelectorAll('h1,h2,h3')].filter(x => x.innerText.trim()); }
  goTo(el) {
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    const r = document.createRange();
    r.selectNodeContents(el); r.collapse(false);
    this.range = r;
    this.restore();
    this.emitState();
  }
  openFind() {
    const sel = this.range && !this.range.collapsed ? this.range.toString() : '';
    if (sel && sel.length < 60) this.setFind(sel);
    // open the disclosure section, then focus its field
    const sec = document.querySelector('#panel .insp-section[data-title="Find & Replace"]');
    if (sec && !sec.classList.contains('open')) sec.querySelector('.insp-disclosure')?.click();
    setTimeout(() => { const f = document.querySelector('#panel .insp-section[data-title="Find & Replace"] input'); f?.focus(); f?.select(); }, 30);
  }
  extraSections() {
    const m = this.find ? this.matches().length : 0;
    const hs = this.plain ? [] : this.headings();
    const words = (this.page.innerText.match(/\S+/g) || []).length;
    const goal = this.node?.meta?.goal || 0;
    return [
      hs.length ? { title: 'Outline', collapsed: true, fields: [{
        type: 'list', id: 'outline', maxRows: 10,
        items: hs.map((x, i) => ({ id: 'h' + i, label: x.innerText.trim().slice(0, 60), labelStyle: `padding-left:${(+x.tagName[1] - 1) * 12}px;${x.tagName === 'H1' ? 'font-weight:650' : ''}`, action: () => this.goTo(x) })),
      }] } : null,
      { title: 'Find & Replace', collapsed: true, fields: [
        { type: 'text', id: 'find', icon: 'search', value: this.find || '', placeholder: 'Find', onInput: v => this.setFind(v), onChange: () => this.findNext(1) },
        { type: 'text', id: 'repl', icon: 'pencil', value: this.replaceWith || '', placeholder: 'Replace with', onInput: v => { this.replaceWith = v; } },
        { type: 'note', id: 'fcount', text: !this.find ? 'Matches are highlighted in the document.' : m ? `${this.findIdx >= 0 ? this.findIdx + 1 + ' of ' : ''}${m} match${m === 1 ? '' : 'es'}` : 'No matches' },
        { type: 'buttons', id: 'fnav', grow: true, buttons: [
          { icon: 'chevron-up', title: 'Previous match', disabled: !m, action: () => this.findNext(-1) },
          { icon: 'chevron-down', title: 'Next match', disabled: !m, action: () => this.findNext(1) },
          { label: 'Replace', disabled: !m, action: () => this.replaceOne() },
          { label: 'All', title: 'Replace all', disabled: !m, action: () => this.replaceAll() },
        ] },
      ] },
      { title: 'Word Goal', collapsed: true, fields: [
        { type: 'number', id: 'goal', label: 'Goal', value: goal, min: 0, max: 100000, step: 50, unit: 'w', onChange: v => { if (this.node) vfs.update(this.fileId, { meta: { ...this.node.meta, goal: v } }); else toast('Type something first — the goal is saved with the document'); this.ctx.refresh(); } },
        goal ? { type: 'progress', id: 'goalp', label: `${words} of ${goal} words`, value: words / goal, text: words >= goal ? 'Done!' : Math.round(words / goal * 100) + '%' } : { type: 'note', id: 'goalnote', text: 'Set a word count to aim for; progress shows here as you write.' },
      ] },
    ];
  }

  // ------------------------------------------------------------------ tables
  cell() { const r = this.range; const n = r && (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement); const c = n?.closest?.('td,th'); return c && this.page.contains(c) ? c : null; }
  async insertTableSheet() {
    const num = (v, label) => h('input', { class: 'field', type: 'number', min: '1', max: '20', value: String(v), 'aria-label': label });
    const rows = num(3, 'Rows'), cols = num(3, 'Columns');
    const content = h('div', { class: 'ed-table-form' }, h('label', null, h('span', null, 'Rows'), rows), h('span', { class: 'ed-times' }, '×'), h('label', null, h('span', null, 'Columns'), cols));
    const ok = await this.ctx.sheet({ title: 'Insert Table', message: 'Tab moves to the next cell; Tab in the last cell adds a row.', content, buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: 'Insert', primary: true, value: true }] });
    if (!ok) return;
    const r = Math.max(1, Math.min(50, +rows.value || 3)), c = Math.max(1, Math.min(12, +cols.value || 3));
    const row = `<tr>${'<td><br></td>'.repeat(c)}</tr>`;
    this.exec('insertHTML', `<table class="doc-table"><tbody>${row.repeat(r)}</tbody></table><p><br></p>`);
    // the caret goes into the first cell of the new table
    const t = [...this.page.querySelectorAll('table.doc-table')].find(x => x.contains(getSelection().anchorNode)) || this.range && this.blockOf(this.range.startContainer)?.previousElementSibling;
    const first = (t?.tagName === 'TABLE' ? t : null)?.querySelector('td');
    if (first) this.caretIn(first);
  }
  caretIn(cell, select = false) {
    const r = document.createRange();
    r.selectNodeContents(cell);
    if (!select) r.collapse(true);
    this.range = r;
    this.restore();
    this.emitState();
  }
  nextCell(d) {
    const c = this.cell();
    if (!c) return;
    const table = c.closest('table');
    const cells = [...table.querySelectorAll('td,th')];
    const i = cells.indexOf(c) + d;
    if (i >= cells.length) { this.tableOp('row-below'); const all = table.querySelectorAll('tr'); const last = [...all].pop(); if (last?.cells[0]) this.caretIn(last.cells[0]); return; }
    if (i < 0) return;
    this.caretIn(cells[i], true);
  }
  /** Add or remove rows and columns of the table the caret is in (undoable with Mod+Z). */
  tableOp(op) {
    const c = this.cell();
    if (!c) return;
    const table = c.closest('table'), tr = c.closest('tr');
    const before = table.cloneNode(true);
    const ci = c.cellIndex;
    const rows = [...table.rows];
    const blank = tag => { const x = document.createElement(tag); x.innerHTML = '<br>'; return x; };
    let focus = c;
    if (op === 'row-above' || op === 'row-below') {
      const nr = document.createElement('tr');
      [...tr.cells].forEach(x => nr.append(blank(x.tagName.toLowerCase())));
      op === 'row-above' ? tr.before(nr) : tr.after(nr);
      focus = nr.cells[ci] || nr.cells[0];
    } else if (op === 'col-left' || op === 'col-right') {
      rows.forEach(r => { const ref = r.cells[Math.min(ci, r.cells.length - 1)]; const n = blank(ref?.tagName.toLowerCase() || 'td'); if (!ref) r.append(n); else op === 'col-left' ? ref.before(n) : ref.after(n); if (r === tr) focus = n; });
    } else if (op === 'row-delete') {
      if (rows.length === 1) return this.tableOp('table-delete');
      const next = tr.nextElementSibling || tr.previousElementSibling;
      tr.remove();
      focus = next.cells[Math.min(ci, next.cells.length - 1)];
    } else if (op === 'col-delete') {
      if (tr.cells.length === 1) return this.tableOp('table-delete');
      rows.forEach(r => r.cells[ci]?.remove());
      focus = tr.cells[Math.min(ci, tr.cells.length - 1)];
    } else if (op === 'table-delete') {
      // as an editing command, so it undoes like typing
      const r = document.createRange(); r.selectNode(table); this.range = r;
      this.exec('delete');
      return;
    } else if (op === 'header') {
      const first = rows[0];
      [...first.cells].forEach(x => { const n = document.createElement(x.tagName === 'TH' ? 'td' : 'th'); n.innerHTML = x.innerHTML; x.replaceWith(n); });
      focus = rows[0].cells[ci] || c;
    }
    this.recordReplace(table, before);
    if (focus?.isConnected) this.caretIn(focus);
    this.afterChange();
  }
  tableSection() {
    const c = this.cell();
    if (!c) return null;
    const t = c.closest('table');
    return { title: 'Table', fields: [
      { type: 'note', id: 'tpos', text: `Row ${c.closest('tr').rowIndex + 1} of ${t.rows.length} · column ${c.cellIndex + 1} of ${c.closest('tr').cells.length}` },
      { type: 'buttons', id: 'trows', label: 'Rows', grow: true, buttons: [
        { label: 'Above', icon: 'plus', title: 'Add a row above', action: () => this.tableOp('row-above') },
        { label: 'Below', icon: 'plus', title: 'Add a row below', action: () => this.tableOp('row-below') },
        { icon: 'minus', title: 'Delete this row', action: () => this.tableOp('row-delete') },
      ] },
      { type: 'buttons', id: 'tcols', label: 'Columns', grow: true, buttons: [
        { label: 'Left', icon: 'plus', title: 'Add a column to the left', action: () => this.tableOp('col-left') },
        { label: 'Right', icon: 'plus', title: 'Add a column to the right', action: () => this.tableOp('col-right') },
        { icon: 'minus', title: 'Delete this column', action: () => this.tableOp('col-delete') },
      ] },
      { type: 'toggle', id: 'thead', label: 'Header row', value: t.rows[0]?.cells[0]?.tagName === 'TH', onChange: () => this.tableOp('header') },
      { type: 'buttons', id: 'tdel', grow: true, buttons: [{ label: 'Delete Table', icon: 'trash', danger: true, action: () => this.tableOp('table-delete') }] },
    ] };
  }

  // ------------------------------------------------------------------ comments in the margin
  // A comment is a <span class="doc-comment" data-comment="id" data-note data-author data-time
  // [data-resolved]> around the text it is about: it lives in the document itself.
  comments() { return [...this.page.querySelectorAll('span.doc-comment[data-comment]')]; }
  async addComment() {
    if (this.plain) return;
    if (!this.range || this.range.collapsed) { toast('Select the text the comment is about first'); return; }
    const r = this.range.cloneRange();
    // keep it within one paragraph
    const b1 = this.blockOf(r.startContainer), b2 = this.blockOf(r.endContainer);
    if (b1 && b2 && b1 !== b2) r.setEnd(b1, b1.childNodes.length);
    const quote = r.toString().trim();
    if (!quote) return;
    const note = await this.ctx.prompt({ title: 'Add Comment', message: `On “${quote.length > 60 ? quote.slice(0, 60) + '…' : quote}”`, placeholder: 'Comment', ok: 'Add' });
    if (!note?.trim()) return;
    const holder = document.createElement('div');
    holder.append(r.cloneContents());
    holder.querySelectorAll('span.doc-comment').forEach(x => x.replaceWith(...x.childNodes)); // no nesting
    const id = 'c' + Date.now().toString(36);
    this.range = r;
    this.exec('insertHTML', `<span class="doc-comment" data-comment="${id}" data-note="${escapeHtml(note.trim())}" data-author="${escapeHtml(ME)}" data-time="${Date.now()}">${holder.innerHTML}</span>`);
    this.drawComments();
    this.ctx.refresh();
  }
  /** Remove a comment (its text stays), as an editing command so Mod+Z brings it back. */
  deleteComment(id) {
    const sp = this.page.querySelector(`span.doc-comment[data-comment="${CSS.escape(id)}"]`);
    if (!sp) return;
    const r = document.createRange(); r.selectNode(sp); this.range = r;
    this.exec('insertHTML', sp.innerHTML || '&#8203;');
    this.drawComments();
    this.ctx.refresh();
  }
  resolveComment(id, on = true) {
    const sp = this.page.querySelector(`span.doc-comment[data-comment="${CSS.escape(id)}"]`);
    if (!sp) return;
    const set = v => { v ? sp.setAttribute('data-resolved', '1') : sp.removeAttribute('data-resolved'); this.drawComments(); };
    set(on);
    this.pushUndo({ undo: () => set(!on), redo: () => set(on) });
    this.afterChange();
    this.ctx.refresh();
  }
  goToComment(id) {
    const sp = this.page.querySelector(`span.doc-comment[data-comment="${CSS.escape(id)}"]`);
    if (!sp) return;
    sp.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const r = document.createRange(); r.selectNodeContents(sp); this.range = r; this.restore();
    this.margin.querySelectorAll('.ed-note').forEach(n => n.classList.toggle('on', n.dataset.id === id));
  }
  /** Notes beside the lines they belong to, pushed down so they never overlap. */
  drawComments() {
    const list = this.plain ? [] : this.comments().filter(c => this.showResolved || !c.dataset.resolved);
    this.page.classList.toggle('has-comments', list.length > 0);
    this.page.classList.toggle('show-resolved', !!this.showResolved);
    if (!list.length) { this.margin.replaceChildren(); return; }
    const top0 = this.page.getBoundingClientRect().top;
    let y = 0;
    const cur = this.range && this.page.contains(this.range.startContainer) ? (this.range.startContainer.nodeType === 1 ? this.range.startContainer : this.range.startContainer.parentElement)?.closest('span.doc-comment')?.dataset.comment : null;
    this.margin.replaceChildren();
    for (const sp of list) {
      const id = sp.dataset.comment;
      const want = sp.getBoundingClientRect().top - top0 - 4;
      const note = h('div', { class: 'ed-note' + (sp.dataset.resolved ? ' resolved' : '') + (id === cur ? ' on' : ''), dataset: { id } },
        h('div', { class: 'ed-note-head' }, h('span', { class: 'ed-note-av' }, initials(sp.dataset.author)), h('b', null, sp.dataset.author || ME),
          h('time', null, sp.dataset.time ? formatDate(+sp.dataset.time) : '')),
        h('div', { class: 'ed-note-text' }, sp.dataset.note || ''));
      note.addEventListener('mousedown', e => e.preventDefault());
      note.addEventListener('click', () => this.goToComment(id));
      this.margin.append(note);
      const top = Math.max(want, y);
      note.style.top = top + 'px';
      y = top + note.offsetHeight + 8;
    }
  }
  commentsSection() {
    if (this.plain) return null;
    const all = this.comments();
    const open = all.filter(c => !c.dataset.resolved).length;
    return { title: all.length ? `Comments · ${open}` : 'Comments', collapsed: true, fields: [
      { type: 'list', id: 'comments', maxRows: 8, empty: 'No comments. Select text and choose Add Comment.', items: all.map(sp => {
        const id = sp.dataset.comment, resolved = !!sp.dataset.resolved;
        return { id, label: sp.dataset.note || '(empty)', sub: `${resolved ? 'Resolved · ' : ''}“${sp.textContent.trim().slice(0, 40)}”`, icon: resolved ? 'check' : 'message-square',
          action: () => { if (resolved && !this.showResolved) { this.showResolved = true; this.drawComments(); } this.goToComment(id); },
          actions: [{ icon: resolved ? 'rotate-ccw' : 'check', title: resolved ? 'Reopen' : 'Resolve', action: () => this.resolveComment(id, !resolved) }, { icon: 'trash', title: 'Delete Comment', action: () => this.deleteComment(id) }],
          menu: [
            { label: 'Go to Comment', icon: 'message-square', action: () => this.goToComment(id) },
            { label: resolved ? 'Reopen' : 'Resolve', icon: resolved ? 'rotate-ccw' : 'check', action: () => this.resolveComment(id, !resolved) },
            '-', { label: 'Delete Comment', icon: 'trash', danger: true, action: () => this.deleteComment(id) },
          ] };
      }) },
      { type: 'buttons', id: 'cacts', grow: true, buttons: [{ label: 'Add Comment', icon: 'plus', disabled: !this.range || this.range.collapsed, title: 'Comment on the selected text (Mod+Alt+M)', action: () => this.addComment() }] },
      { type: 'toggle', id: 'cres', label: 'Show resolved', value: !!this.showResolved, onChange: v => { this.showResolved = v; this.drawComments(); this.ctx.refresh(); } },
    ] };
  }

  // ------------------------------------------------------------------ header, footer, print
  get hf() { const m = this.node?.meta || {}; return { header: m.header || '', footer: m.footer || '', numbers: !!m.pageNumbers }; }
  setHF(patch) {
    if (!this.node) this.save();
    if (!this.node) { toast('Type something first — the header and footer are saved with the document'); return; }
    vfs.update(this.fileId, { meta: { ...this.node.meta, ...patch } });
    this.drawHF();
    this.ctx.refresh();
  }
  drawHF() {
    const { header, footer, numbers } = this.plain ? {} : this.hf;
    this.headerEl.textContent = header || '';
    this.footerEl.textContent = [footer, numbers ? 'Page 1' : ''].filter(Boolean).join(' · ');
    this.headerEl.hidden = !header; this.footerEl.hidden = !(footer || numbers);
  }
  /** Print just the page (no shell). The print dialog's "Save as PDF" makes the PDF file. */
  exportPDF() {
    if (this.edited) this.save();
    const esc = t => JSON.stringify(String(t || ''));
    const { header, footer, numbers } = this.plain ? {} : this.hf;
    const foot = footer && numbers ? `${esc(footer + ' · ')} counter(page)` : numbers ? 'counter(page)' : footer ? esc(footer) : '';
    const style = h('style', { id: 'print-doc-style' }, `@page { margin: 20mm 18mm; ${header ? `@top-center { content: ${esc(header)}; font: 9pt -apple-system, system-ui, sans-serif; color: #888; }` : ''} ${foot ? `@bottom-center { content: ${foot}; font: 9pt -apple-system, system-ui, sans-serif; color: #888; }` : ''} }`);
    const root = h('div', { id: 'print-root' }, h('div', { class: 'editor-page print' + (this.plain ? ' plain' : ''), html: this.page.innerHTML }));
    root.firstChild.style.cssText = this.page.style.cssText;
    document.getElementById('print-root')?.remove();
    document.getElementById('print-doc-style')?.remove();
    document.head.append(style);
    document.body.append(root);
    document.documentElement.classList.add('printing-doc');
    const prevTitle = document.title;
    document.title = (this.node?.name || 'Untitled').replace(/\.\w+$/, ''); // the PDF's suggested file name
    const done = () => { root.remove(); style.remove(); document.documentElement.classList.remove('printing-doc'); document.title = prevTitle; };
    window.addEventListener('afterprint', done, { once: true });
    setTimeout(() => window.print(), 30);
  }
  insertPageBreak() { this.exec('insertHTML', '<hr class="page-break"><p><br></p>'); }

  // ------------------------------------------------------------------ right-click
  getContextMenu(e) {
    if (!this.page.contains(e.target)) return null;
    const s = this.state();
    const sel = this.range && !this.range.collapsed;
    const inTable = !!this.cell();
    const commentEl = e.target.closest('span.doc-comment');
    const items = [
      { label: 'Cut', shortcut: 'Mod+X', disabled: !sel, action: () => { this.restore(); document.execCommand('cut'); } },
      { label: 'Copy', icon: 'copy', shortcut: 'Mod+C', disabled: !sel, action: () => { this.restore(); document.execCommand('copy'); } },
      { label: 'Paste', shortcut: 'Mod+V', action: async () => { try { const t = await navigator.clipboard.readText(); if (t) this.exec('insertText', t); } catch { toast('Use ⌘/Ctrl+V to paste'); } } },
    ];
    if (this.plain) return items;
    items.push('-',
      { label: 'Add Comment', icon: 'message-square', disabled: !sel, action: () => this.addComment() },
      commentEl ? { label: commentEl.dataset.resolved ? 'Reopen Comment' : 'Resolve Comment', icon: 'check', action: () => this.resolveComment(commentEl.dataset.comment, !commentEl.dataset.resolved) } : null,
      commentEl ? { label: 'Delete Comment', icon: 'trash', action: () => this.deleteComment(commentEl.dataset.comment) } : null,
      { label: 'Insert Link…', icon: 'link', action: () => this.insertLinkSheet() },
      { header: 'Paragraph Style' },
      ...STYLES.map(st => ({ label: st.label, checked: s?.style === st.id, action: () => this.setStyle(st.id) })));
    if (inTable) items.push({ header: 'Table' },
      { label: 'Add Row Below', icon: 'plus', action: () => this.tableOp('row-below') },
      { label: 'Add Column Right', icon: 'plus', action: () => this.tableOp('col-right') },
      { label: 'Delete Row', icon: 'minus', action: () => this.tableOp('row-delete') },
      { label: 'Delete Column', icon: 'minus', action: () => this.tableOp('col-delete') });
    return items.filter(Boolean);
  }

  // ------------------------------------------------------------------ menus & inspector
  getMenu() {
    const s = this.state();
    return [
      { title: 'File', items: [
        { label: 'New Document', icon: 'file-plus', shortcut: 'Alt+N', action: () => this.ctx.open('editor', {}) },
        { label: 'Save', icon: 'save', shortcut: 'Mod+S', action: () => this.save() },
        '-',
        { label: 'Rename…', icon: 'pencil', disabled: !this.node, action: async () => { const v = await this.ctx.prompt({ title: 'Rename Document', value: this.node.name, ok: 'Rename' }); if (v) vfs.rename(this.fileId, v); } },
        { label: 'Duplicate', icon: 'copy', disabled: !this.node, action: () => this.duplicate() },
        { label: 'Show in Files', icon: 'folder', disabled: !this.node, action: () => this.ctx.reveal(this.fileId) },
        '-',
        { label: 'Export as PDF…', icon: 'printer', shortcut: 'Mod+P', inEditable: true, action: () => this.exportPDF() },
      ] },
      { title: 'Edit', items: [
        // our own undo first (paragraph settings from the inspector), then the browser's
        { label: 'Undo', shortcut: 'Mod+Z', inEditable: true, action: () => this.undo() },
        { label: 'Redo', shortcut: 'Mod+Shift+Z', inEditable: true, action: () => this.redo() },
        '-',
        { label: 'Select All', shortcut: 'Mod+A', native: true, action: () => { this.page.focus(); document.execCommand('selectAll'); } },
        '-',
        { label: 'Find…', icon: 'search', shortcut: 'Alt+F', action: () => this.openFind() },
        { label: 'Find Next', shortcut: 'Alt+G', disabled: !this.find, action: () => this.findNext(1) },
        '-',
        { label: 'Add Comment', icon: 'message-square', shortcut: 'Mod+Alt+M', inEditable: true, disabled: this.plain || !this.range || this.range.collapsed, action: () => this.addComment() },
      ] },
      { title: 'Format', items: [
        { label: 'Bold', icon: 'bold', shortcut: 'Mod+B', checked: s?.bold, inEditable: true, action: () => this.exec('bold') },
        { label: 'Italic', icon: 'italic', shortcut: 'Mod+I', checked: s?.italic, inEditable: true, action: () => this.exec('italic') },
        { label: 'Underline', icon: 'underline', shortcut: 'Mod+U', checked: s?.underline, inEditable: true, action: () => this.exec('underline') },
        '-',
        ...STYLES.map((st, i) => ({ label: st.label, checked: s?.style === st.id, shortcut: 'Mod+Alt+' + (i + 1), inEditable: true, action: () => this.setStyle(st.id) })),
        '-',
        { label: 'Paragraph Settings…', icon: 'pilcrow', shortcut: 'Mod+Alt+P', inEditable: true, action: () => this.paragraphSheet() },
      ] },
      { title: 'Insert', items: [
        { label: 'Image…', icon: 'image', action: () => this.insertImageSheet() },
        { label: 'Link…', icon: 'link', shortcut: 'Mod+K', inEditable: true, action: () => this.insertLinkSheet() },
        { label: 'Table…', icon: 'table', disabled: this.plain, action: () => this.insertTableSheet() },
        { label: 'Divider', icon: 'minus', action: () => this.exec('insertHorizontalRule') },
        { label: 'Page Break', icon: 'file', shortcut: 'Mod+Enter', inEditable: true, disabled: this.plain, action: () => this.insertPageBreak() },
      ] },
    ];
  }

  /** A copy of this document next to it, opened in a new window. */
  duplicate() {
    if (this.edited) this.save();
    const n = this.node;
    if (!n) return;
    const c = vfs.create(n.parent, n.name, { kind: n.kind, content: n.content, tags: n.tags ? [...n.tags] : undefined });
    this.ctx.openNode(c);
  }

  getInspector(s) {
    const n = this.node;
    const doc = { title: 'Document', collapsed: true, fields: [
      this.plain ? { type: 'note', id: 'plainnote', text: 'Plain text: no page, the text fills the window.' } : { type: 'segmented', id: 'pw', label: 'Page width', value: this.pageWidth, options: [{ value: 'narrow', label: 'Narrow' }, { value: 'normal', label: 'Normal' }, { value: 'wide', label: 'Wide' }], onChange: v => { this.pageWidth = v; this.applyPageWidth(); this.ctx.persist(); } },
      { type: 'info', id: 'stats', rows: [
        ['Words', s?.words ?? (this.page.innerText.match(/\S+/g) || []).length],
        ['Characters', s?.chars ?? this.page.innerText.length],
        ['File', n ? n.name : 'Not saved yet'],
        ['Saved', this.edited ? 'Editing…' : n ? formatDate(n.modified) : '—'],
      ] },
      this.plain ? null : { type: 'text', id: 'hdr', label: 'Header', value: this.hf.header, placeholder: 'Text at the top of every page', onChange: v => this.setHF({ header: v.trim() }) },
      this.plain ? null : { type: 'text', id: 'ftr', label: 'Footer', value: this.hf.footer, placeholder: 'Text at the bottom of every page', onChange: v => this.setHF({ footer: v.trim() }) },
      this.plain ? null : { type: 'toggle', id: 'pnum', label: 'Page numbers', value: this.hf.numbers, onChange: v => this.setHF({ pageNumbers: v }) },
      { type: 'buttons', id: 'pdf', grow: true, buttons: [{ label: 'Export as PDF…', icon: 'printer', action: () => this.exportPDF() }] },
      { type: 'note', id: 'pdfnote', text: 'Opens the print dialog with just the page; choose “Save as PDF” there to create the file. Header, footer, page numbers and page breaks apply in print.' },
      n ? { type: 'buttons', id: 'docacts', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(this.fileId) }] } : null,
    ].filter(Boolean) };
    const add = { icon: 'plus', title: 'New Document (Alt+N)', action: () => this.ctx.open('editor', {}) };
    if (!s) return { scope: 'editor', sections: [{ title: 'Text', action: add, fields: [{ type: 'note', text: 'Click into the document. Paragraph style, font, alignment and spacing for the text under the caret appear here.' }] }, ...this.extraSections(), this.commentsSection(), doc].filter(Boolean) };
    return { scope: 'editor', sections: [
      { title: 'Paragraph Style', action: add, fields: [{
        type: 'list', id: 'pstyle',
        items: STYLES.map(st => ({ id: st.id, label: st.label, labelStyle: st.css, active: s.style === st.id, action: () => this.setStyle(st.id) })),
      }] },
      { title: s.collapsed ? 'Font' : `Font · ${s.selChars} selected`, fields: [
        { type: 'select', id: 'font', label: 'Family', value: s.fontId, options: FONTS.map(f => ({ value: f.id, label: f.label })), onChange: v => this.setFont(v) },
        { type: 'number', id: 'size', label: 'Size', value: s.size, min: 8, max: 120, unit: 'px', onChange: v => this.setSize(v) },
        { type: 'buttons', id: 'bius', buttons: [
          { icon: 'bold', title: 'Bold', active: s.bold, action: () => this.exec('bold') },
          { icon: 'italic', title: 'Italic', active: s.italic, action: () => this.exec('italic') },
          { icon: 'underline', title: 'Underline', active: s.underline, action: () => this.exec('underline') },
          { icon: 'strike', title: 'Strikethrough', active: s.strike, action: () => this.exec('strikeThrough') },
        ] },
        { type: 'color', id: 'color', label: 'Color', value: s.color, swatches: SWATCHES, onChange: c => this.setColor(c) },
      ] },
      this.tableSection(),
      { title: 'Alignment & Lists', fields: [
        { type: 'segmented', id: 'align', value: s.align, iconsOnly: true, options: ['left', 'center', 'right', 'justify'].map(a => ({ value: a, icon: 'align-' + a, title: 'Align ' + a })), onChange: v => this.setBlock('textAlign', v) },
        { type: 'buttons', id: 'lists', buttons: [
          { icon: 'list', title: 'Bulleted list', active: s.list === 'UL', action: () => this.list('UL') },
          { icon: 'list-ordered', title: 'Numbered list', active: s.list === 'OL', action: () => this.list('OL') },
          { icon: 'outdent', title: 'Decrease indent', disabled: !s.list, action: () => this.exec('outdent') },
          { icon: 'indent', title: 'Increase indent', disabled: !s.list, action: () => this.exec('indent') },
        ] },
      ] },
      { title: 'Spacing', collapsed: true, fields: [
        { type: 'slider', id: 'lh', label: 'Line height', min: 1, max: 2.5, step: 0.05, value: s.lineHeight, default: 1.6, format: v => v.toFixed(2) + '×', onInput: v => this.setBlock('lineHeight', v) },
        { type: 'slider', id: 'before', label: 'Space before', min: 0, max: 48, value: s.before, unit: ' px', onInput: v => this.setBlock('marginTop', v + 'px') },
        { type: 'slider', id: 'after', label: 'Space after', min: 0, max: 48, value: s.after, unit: ' px', onInput: v => this.setBlock('marginBottom', v + 'px') },
        { type: 'buttons', id: 'ps', grow: true, buttons: [{ label: 'Paragraph Settings…', icon: 'pilcrow', action: () => this.paragraphSheet() }] },
      ] },
      ...this.extraSections(),
      this.commentsSection(),
      doc,
    ].filter(Boolean) };
  }
}

export default {
  id: 'editor', name: 'Text Editor', icon: 'file-text', description: 'Write documents', keywords: 'write text document word notes',
  defaultSize: { w: 830 }, // wide enough for the 720 px sheet of paper plus the desk around it
  create: () => new Editor(),
};
