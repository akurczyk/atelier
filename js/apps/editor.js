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
const BLOCK_SEL = 'p,h1,h2,h3,h4,blockquote,pre,li,div';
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
    this.scroll = h('div', { class: 'editor-scroll' + (this.plain ? ' plain' : '') }, this.page);
    el.append(this.scroll);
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
    this.page.addEventListener('input', () => { this.dirty(); this.emitState(); if (this.find) { clearTimeout(this.hlT); this.hlT = setTimeout(() => this.highlight(), 250); } });
    this.page.addEventListener('click', e => {
      const a = e.target.closest('a');
      if (a && modDown(e)) { e.preventDefault(); this.followLink(a.getAttribute('href'), e.altKey); }
    });
    this.page.addEventListener('keydown', e => {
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
    });
    this.updateTitle();
    this.ctx.emit('selectionchange', null);
  }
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
    this.scroll.scrollTop = 0;
    this.updateTitle();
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
      if (n.matches(BLOCK_SEL) && n.parentElement && (n.parentElement === this.page || n.tagName === 'LI' || n.parentElement.matches('blockquote,ul,ol'))) return n;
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
  setBlock(prop, value) {
    for (const b of this.blocks()) b.style[prop] = value;
    this.afterChange();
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
      ] },
      { title: 'Edit', items: [
        { label: 'Undo', shortcut: 'Mod+Z', native: true, action: () => this.exec('undo') },
        { label: 'Redo', shortcut: 'Mod+Shift+Z', native: true, action: () => this.exec('redo') },
        '-',
        { label: 'Select All', shortcut: 'Mod+A', native: true, action: () => { this.page.focus(); document.execCommand('selectAll'); } },
        '-',
        { label: 'Find…', icon: 'search', shortcut: 'Alt+F', action: () => this.openFind() },
        { label: 'Find Next', shortcut: 'Alt+G', disabled: !this.find, action: () => this.findNext(1) },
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
        { label: 'Divider', icon: 'minus', action: () => this.exec('insertHorizontalRule') },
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
      n ? { type: 'buttons', id: 'docacts', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(this.fileId) }] } : null,
    ] };
    const add = { icon: 'plus', title: 'New Document (Alt+N)', action: () => this.ctx.open('editor', {}) };
    if (!s) return { scope: 'editor', sections: [{ title: 'Text', action: add, fields: [{ type: 'note', text: 'Click into the document. Paragraph style, font, alignment and spacing for the text under the caret appear here.' }] }, ...this.extraSections(), doc] };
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
      doc,
    ] };
  }
}

export default {
  id: 'editor', name: 'Text Editor', icon: 'file-text', description: 'Write documents', keywords: 'write text document word notes',
  defaultSize: { w: 830 }, // wide enough for the 720 px sheet of paper plus the desk around it
  create: () => new Editor(),
};
