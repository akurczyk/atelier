// Slides — presentations. A presentation is one readable `.slides` text file (see
// lib/slides-format.js). The window shows the current slide, large, and you type straight onto it;
// the slide list, layouts, theme and Present live in the inspector.
import { h, toast, formatDate } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { load, save } from '../core/storage.js';
import { icon } from '../core/icons.js';
import { LAYOUTS, THEMES, layoutLabel, blankSlide, parseDeck, serializeDeck } from './lib/slides-format.js';

vfs.registerKind({ ext: ['slides'], kind: 'slides', label: 'Presentation', app: 'slides', icon: 'layers' });
vfs.registerExtractor('slides', n => {
  const d = parseDeck(n.content || '');
  return { title: d.title || d.slides[0]?.title || n.name.replace(/\.slides$/i, ''), slides: d.slides.length, theme: d.theme };
});
vfs.describeProp('slides', { label: 'Slides', type: 'number' });
vfs.describeProp('theme', { label: 'Theme' });

const W = 960, H = 540;
const ACCENTS = ['#f59f00', '#e8590c', '#e03131', '#c2255c', '#7048e8', '#1c7ed6', '#0c8599', '#2b8a3e', '#495057'];
const baseName = n => (n?.name || 'Untitled').replace(/\.slides$/i, '');
const NEW_DECK = () => ({ title: '', theme: 'light', transitions: true, slides: [blankSlide({ layout: 'title' })] });
const toEdit = t => String(t || '').replace(/^- /gm, '• ');
const fromEdit = t => String(t || '').replace(/ /g, ' ').replace(/^•\s?/gm, '- ').replace(/\n+$/, '');

// ---------------------------------------------------------------- the sample deck (once per profile)
function sampleDeck() {
  const pic = name => { const n = vfs.children('pictures').find(x => x.name === name); return n ? 'vfs:' + n.id : ''; };
  return `title: Windows, not apps
theme: light
transitions: on

---
layout: title
# Windows, not apps
Why a desktop of documents beats a desktop of applications
Alex Morgan · Atelier design review
notes:
Welcome. Ten minutes, one idea: the things on your screen should be your work, not the programs.
---
layout: text
# The problem
- We think in letters, budgets, trips and albums
- Our computers make us think in Mail, Excel and Photos
- Every app is a little world with its own sidebar, tabs and toolbar
- Finding something means remembering which app it lives in
notes:
Ask the room: where is the photo Maya sent you last week? Watch them pick an app first.
---
layout: quote
color: #7048e8
# Alan Kay, paraphrased
The best way to predict the future is to make documents first-class again.
notes:
Not a real quote; say so. The Star and the Lisa got this right in the early eighties.
---
layout: section
color: #f59f00
# Three rules
The whole idea fits on one slide
---
layout: text
# One thing, one window
- Every document, folder, conversation and album is its own window
- No tabs, no toolbars, no side panes inside windows
- Tools live in one inspector, ordered by how often you need them
- Opening navigates in place; Alt opens a new window
notes:
Demo: open Project X, then Alt-click the budget.
---
layout: image
image: ${pic('Bauhaus.svg')}
# Everything is a document
notes:
Contacts are .vcf files, events .ics, mail .eml. This deck is a .slides text file — open it in the Editor.
---
layout: text
color: #2b8a3e
# What we learned
- People stop asking "which app?" after a day
- Properties and smart folders replace most app sidebars
- Small, readable files make everything searchable
- Hard part: apps that are really catalogs (music, video)
notes:
Mention Priya's study: 6 of 8 testers preferred the inspector after one week.
---
layout: title
color: #f59f00
# Thank you
Questions? alex@atelier.example · Slides made in Slides
`;
}
(function seedWhenReady() {
  if (!vfs.root()) { setTimeout(seedWhenReady, 40); return; }
  if (load('slides-seeded', false)) return;
  save('slides-seeded', true);
  const docs = vfs.get('documents')?.type === 'dir' ? 'documents' : 'root';
  const name = 'Windows, not apps — talk.slides';
  if (!vfs.children(docs).some(n => n.name === name)) vfs.create(docs, name, { content: sampleDeck(), tags: ['orange'] });
})();

// ---------------------------------------------------------------- rendering one slide
/** Build a slide's DOM at 960×540. `edit` makes title and body editable. */
function renderSlide(s, deck, { edit = false, onInput } = {}) {
  const accent = s.color || '#f59f00';
  const img = s.image ? imageURL(s.image) : '';
  const el = h('div', { class: `sl-slide th-${deck.theme} ly-${s.layout} sz-${s.size || 'm'}${img ? ' has-img' : ''}`, style: { '--sl-accent': accent } });
  const field = (cls, text, ph, multi) => {
    const f = h('div', { class: cls, 'data-ph': ph, spellcheck: edit });
    f.textContent = multi ? toEdit(text) : text;
    if (edit) {
      f.contentEditable = 'plaintext-only';
      if (f.contentEditable !== 'plaintext-only') f.contentEditable = 'true';
      f.addEventListener('input', () => onInput?.(cls.includes('sl-title') ? 'title' : 'body', f));
      f.addEventListener('keydown', e => {
        if (!multi && e.key === 'Enter') { e.preventDefault(); el.querySelector('.sl-body')?.focus(); }
        if (multi && e.key === 'Enter' && !e.shiftKey) {
          // continue a bullet list
          const sel = getSelection(), r = sel.rangeCount && sel.getRangeAt(0);
          if (!r) return;
          const pre = r.cloneRange(); pre.selectNodeContents(f); pre.setEnd(r.startContainer, r.startOffset);
          const line = pre.toString().split('\n').pop();
          if (/^•\s/.test(line)) { e.preventDefault(); document.execCommand('insertText', false, line.trim() === '•' ? '' : '\n• '); }
        }
      });
      f.addEventListener('paste', e => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
    }
    return f;
  };
  const title = field('sl-title', s.title, s.layout === 'quote' ? 'Who said it' : 'Title', false);
  const body = field('sl-body', s.body, s.layout === 'quote' ? 'The quote' : s.layout === 'title' ? 'Subtitle' : s.layout === 'section' ? 'Subtitle' : '• A point to make', true);
  const pic = img ? h('div', { class: 'sl-img', style: { backgroundImage: `url("${img}")` } }) : (s.layout === 'image' ? h('div', { class: 'sl-img empty' }, icon('image', 40, 1.2), h('span', null, 'Drop a picture here')) : null);
  if (s.layout === 'quote') el.append(h('div', { class: 'sl-qmark' }, '“'), body, title);
  else if (s.layout === 'image') el.append(...[pic, h('div', { class: 'sl-caption' }, title, body)].filter(Boolean));
  else el.append(...[h('div', { class: 'sl-text' }, title, body), pic, h('div', { class: 'sl-bar' })].filter(Boolean));
  return el;
}
function imageURL(ref) {
  const id = String(ref).replace(/^vfs:/, '');
  const n = vfs.get(id) || vfs.resolve(ref);
  return n ? vfs.imageURL(n) : '';
}

class Slides {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.cur = 0;
    this.sel = new Set();
    this.stage = h('div', { class: 'sl-stage' });
    this.root = h('div', { class: 'sl', tabIndex: 0 }, this.stage);
    el.append(this.root);
    this.ro = new ResizeObserver(() => this.fit());
    this.ro.observe(this.root);
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.root.addEventListener('pointerdown', e => { if (!e.target.closest('[contenteditable]')) { document.activeElement?.blur?.(); this.root.focus({ preventScroll: true }); } });
    this.off = [bus.on('vfs', ev => this.onVfs(ev))];
    let n = vfs.get(params.id);
    if (!n || n.kind !== 'slides') n = this.createFile();
    this.open(n.id, params.slide || 0);
  }
  unmount() { this.ro.disconnect(); this.off.forEach(f => f()); this.exitPresent(); this.flush(); this.dropIfEmpty(); }
  focus() { if (!this.root.contains(document.activeElement)) this.root.focus({ preventScroll: true }); }
  serialize() { return { id: this.id, slide: this.cur }; }
  document() { return this.id || null; }
  /** The picture on the current slide, when it is a file (for Quick Look and generic commands). */
  selectedNodes() { const s = this.slide; const id = s?.image?.replace(/^vfs:/, ''); return id && vfs.get(id) ? [id] : []; }
  get node() { return vfs.get(this.id); }
  get slide() { return this.deck?.slides[this.cur]; }
  emit() { this.ctx.emit('selectionchange', { id: this.id, cur: this.cur, sel: [...this.sel] }); }

  // ---------------------------------------------------------------- documents
  createFile() {
    const docs = vfs.get('documents')?.type === 'dir' ? 'documents' : 'root';
    return vfs.create(docs, 'Untitled.slides', { content: serializeDeck(NEW_DECK()), meta: { fresh: true } });
  }
  newDeck() {
    if (this.node?.meta?.fresh && serializeDeck(this.deck) === serializeDeck({ ...NEW_DECK(), slides: [blankSlide({ layout: 'title' })] })) { this.focusTitle(); return; }
    const n = this.createFile();
    this.ctx.open('slides', { id: n.id });
  }
  open(id, slide = 0) {
    this.id = id;
    const n = this.node;
    this.deck = parseDeck(n.content);
    if (!this.deck.slides.length) this.deck.slides.push(blankSlide({ layout: 'title' }));
    this.lastSaved = n.content;
    this.go(Math.min(slide, this.deck.slides.length - 1));
    this.ctx.setTitle(baseName(n));
    if (n.meta?.fresh) requestAnimationFrame(() => this.focusTitle());
  }
  onVfs(ev) {
    if (this.saving) return;
    const n = this.node;
    if (!n) { if (ev.type === 'remove' || ev.type === 'reset') this.ctx.close(); return; }
    if (ev.type === 'blob') { this.render(); return; }
    if (ev.id !== this.id) return;
    if (ev.type === 'rename') { this.ctx.setTitle(baseName(n)); this.emit(); return; }
    if (ev.type === 'update' && n.content !== this.lastSaved && !this.stage.contains(document.activeElement)) {
      this.deck = parseDeck(n.content); this.lastSaved = n.content;
      if (!this.deck.slides.length) this.deck.slides.push(blankSlide({ layout: 'title' }));
      this.go(Math.min(this.cur, this.deck.slides.length - 1));
    }
  }
  dirty(emit = true) { clearTimeout(this.t); this.t = setTimeout(() => { this.flush(); if (emit) this.emit(); }, 400); }
  flush() {
    clearTimeout(this.t);
    const n = this.node;
    if (!n || !this.deck) return;
    const text = serializeDeck(this.deck);
    if (text === n.content) return;
    this.saving = true;
    try { const meta = { ...n.meta }; delete meta.fresh; vfs.update(n.id, { content: text, meta }); this.lastSaved = text; }
    finally { this.saving = false; }
  }
  dropIfEmpty() {
    const n = this.node;
    if (!n?.meta?.fresh) return;
    const empty = this.deck.slides.every(s => !s.title && !s.body && !s.image);
    if (empty) { this.saving = true; vfs.remove(n.id); this.saving = false; }
  }
  change(fn, { render = true } = {}) { fn(); if (render) this.render(); this.flush(); this.emit(); }

  // ---------------------------------------------------------------- the stage
  go(i, { keepSel = false } = {}) {
    this.cur = Math.max(0, Math.min(this.deck.slides.length - 1, i));
    if (!keepSel) this.sel = new Set([this.slide.id]);
    this.render();
    this.emit();
  }
  render() {
    const s = this.slide;
    if (!s) return;
    this.view = renderSlide(s, this.deck, { edit: true, onInput: (which, f) => this.onText(which, f) });
    this.stage.replaceChildren(this.view);
    this.root.className = 'sl th-' + this.deck.theme;
    this.fit();
  }
  fit() {
    const r = this.root.getBoundingClientRect();
    if (!r.width || !this.view) return;
    const pad = Math.min(40, r.width * 0.05);
    const k = Math.min((r.width - pad * 2) / W, (r.height - pad * 2) / H);
    this.view.style.transform = `scale(${Math.max(0.1, k)})`;
    this.stage.style.width = W * k + 'px'; this.stage.style.height = H * k + 'px';
  }
  onText(which, f) {
    const s = this.slide;
    if (which === 'title') s.title = f.textContent.replace(/\n/g, ' ');
    else s.body = fromEdit(f.innerText);
    this.dirty();
  }
  focusTitle() { const t = this.view?.querySelector('.sl-title'); if (!t) return; t.focus(); getSelection().selectAllChildren(t); getSelection().collapseToEnd(); }
  onKey(e) {
    if (e.target.closest?.('[contenteditable]')) { if (e.key === 'Escape') { e.target.blur(); this.root.focus(); } return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'PageDown') { e.preventDefault(); this.go(this.cur + 1); }
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp') { e.preventDefault(); this.go(this.cur - 1); }
    else if (k === 'Home') { e.preventDefault(); this.go(0); }
    else if (k === 'End') { e.preventDefault(); this.go(this.deck.slides.length - 1); }
    else if (k === 'Enter') { e.preventDefault(); this.focusTitle(); }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); this.deleteSlides(); }
  }

  // ---------------------------------------------------------------- slide operations
  selectedIdx() { const ids = this.sel.size ? this.sel : new Set([this.slide.id]); return this.deck.slides.map((s, i) => (ids.has(s.id) ? i : -1)).filter(i => i >= 0); }
  newSlide() {
    const s = this.slide;
    const layout = s?.layout === 'title' || s?.layout === 'section' ? 'text' : s?.layout || 'text';
    const n = blankSlide({ layout: layout === 'image' ? 'text' : layout, color: s?.layout === 'section' ? '' : s?.color || '' });
    this.deck.slides.splice(this.cur + 1, 0, n);
    this.flush();
    this.go(this.cur + 1);
    requestAnimationFrame(() => this.focusTitle());
  }
  duplicateSlides() {
    const idx = this.selectedIdx();
    const copies = idx.map(i => ({ ...this.deck.slides[i], id: blankSlide().id }));
    const at = idx[idx.length - 1] + 1;
    this.deck.slides.splice(at, 0, ...copies);
    this.sel = new Set(copies.map(c => c.id));
    this.cur = at;
    this.change(() => {});
  }
  deleteSlides() {
    const idx = this.selectedIdx();
    if (idx.length >= this.deck.slides.length) { toast('A presentation keeps at least one slide'); return; }
    const before = this.deck.slides.slice(), cur = this.cur;
    this.deck.slides = this.deck.slides.filter((_, i) => !idx.includes(i));
    this.flush();
    this.go(Math.min(idx[0], this.deck.slides.length - 1));
    toast(idx.length > 1 ? `Deleted ${idx.length} slides` : 'Deleted the slide', { undo: () => { this.deck.slides = before; this.flush(); this.go(cur); } });
  }
  move(d) {
    const idx = this.selectedIdx();
    const sl = this.deck.slides;
    if ((d < 0 && idx[0] === 0) || (d > 0 && idx[idx.length - 1] === sl.length - 1)) return;
    const curId = this.slide.id;
    const moving = idx.map(i => sl[i]);
    const rest = sl.filter((_, i) => !idx.includes(i));
    const at = Math.max(0, Math.min(rest.length, idx[0] + d));
    rest.splice(at, 0, ...moving);
    this.deck.slides = rest;
    this.cur = rest.findIndex(s => s.id === curId);
    this.change(() => {});
  }
  setOnSelected(patch) {
    const idx = this.selectedIdx();
    this.change(() => idx.forEach(i => Object.assign(this.deck.slides[i], patch)));
  }
  setLayout(v) { this.setOnSelected({ layout: v }); }

  // ---------------------------------------------------------------- drops: pictures
  acceptsDrop(p) {
    if (p.type !== 'file') return false;
    const k = vfs.get(p.id)?.kind;
    return k === 'image' || k === 'slides';
  }
  onDrop(p) {
    const n = vfs.get(p.id);
    if (n.kind === 'slides') { this.flush(); this.dropIfEmpty(); this.open(n.id); return; }
    const s = this.slide;
    const old = { image: s.image, layout: s.layout };
    this.change(() => { s.image = 'vfs:' + n.id; if (['title', 'quote', 'section'].includes(s.layout)) s.layout = 'image'; });
    toast(`Added “${n.name}” to the slide`, { undo: () => this.change(() => Object.assign(s, old)) });
  }

  // ---------------------------------------------------------------- presenting
  present(from = this.cur) {
    this.flush();
    let i = from;
    const deck = this.deck;
    const host = h('div', { class: 'sl-present th-' + deck.theme + (deck.transitions ? ' anim' : ''), tabIndex: 0 });
    const counter = h('div', { class: 'sl-pcount' });
    const notes = h('div', { class: 'sl-pnotes' });
    const hint = h('div', { class: 'sl-phint' }, '← → to move · N for notes · Esc to end');
    host.append(counter, notes, hint);
    document.getElementById('screen').append(host);
    let curEl = null;
    const fit = el => { const k = Math.min(innerWidth / W, innerHeight / H); el.style.transform = `translate(-50%, -50%) scale(${k})`; };
    const show = (n, dir = 1) => {
      i = Math.max(0, Math.min(deck.slides.length - 1, n));
      const el = renderSlide(deck.slides[i], deck);
      el.classList.add('sl-pslide');
      fit(el);
      host.prepend(el);
      if (curEl && deck.transitions) {
        const old = curEl;
        el.classList.add(dir > 0 ? 'in-next' : 'in-prev');
        old.classList.add(dir > 0 ? 'out-next' : 'out-prev');
        requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('in-next', 'in-prev')));
        setTimeout(() => old.remove(), 450);
      } else curEl?.remove();
      curEl = el;
      counter.textContent = `${i + 1} / ${deck.slides.length}`;
      notes.textContent = deck.slides[i].notes || 'No notes for this slide.';
    };
    const end = () => this.exitPresent();
    const onKey = e => {
      e.stopPropagation();
      const k = e.key;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(k)) { e.preventDefault(); if (i < deck.slides.length - 1) show(i + 1, 1); else end(); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) { e.preventDefault(); show(i - 1, -1); }
      else if (k === 'Home') show(0, -1);
      else if (k === 'End') show(deck.slides.length - 1, 1);
      else if (k === 'n' || k === 'N') host.classList.toggle('notes');
      else if (k === 'Escape') { e.preventDefault(); end(); }
    };
    const onResize = () => host.querySelectorAll('.sl-pslide').forEach(fit);
    const onFs = () => { if (!document.fullscreenElement && this.presenting?.wasFull) end(); };
    host.addEventListener('click', e => { if (e.clientX < innerWidth / 4) show(i - 1, -1); else if (i < deck.slides.length - 1) show(i + 1, 1); else end(); });
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFs);
    this.presenting = {
      host, wasFull: false,
      cleanup: () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onResize); document.removeEventListener('fullscreenchange', onFs); },
      index: () => i,
    };
    show(i);
    host.focus();
    requestAnimationFrame(() => host.classList.add('open'));
    host.requestFullscreen?.().then(() => { if (this.presenting) this.presenting.wasFull = true; }).catch(() => {});
  }
  exitPresent() {
    const p = this.presenting;
    if (!p) return;
    this.presenting = null;
    p.cleanup();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    p.host.classList.remove('open');
    setTimeout(() => p.host.remove(), 200);
    this.go(p.index());
    this.root.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- file commands
  async rename() {
    const n = this.node;
    const v = await this.ctx.prompt({ title: 'Rename Presentation', value: baseName(n), ok: 'Rename' });
    if (v && v.trim()) vfs.rename(n.id, v.trim() + '.slides');
  }
  duplicate() { this.flush(); const c = vfs.copy(this.id); if (c) this.ctx.open('slides', { id: c.id }); }
  async remove() {
    const n = this.node;
    if (!(await this.ctx.confirm({ title: `Delete “${baseName(n)}”?`, message: 'This can’t be undone.', ok: 'Delete', danger: true }))) return;
    this.saving = true; vfs.remove(n.id); this.saving = false;
    this.ctx.close();
  }

  // ---------------------------------------------------------------- menus
  slideMenu() {
    const s = this.slide, many = this.selectedIdx().length > 1;
    return [
      { label: 'New Slide', icon: 'plus', action: () => this.newSlide() },
      { label: many ? 'Duplicate Slides' : 'Duplicate Slide', icon: 'copy', action: () => this.duplicateSlides() },
      { label: 'Move Up', icon: 'arrow-up', action: () => this.move(-1) },
      { label: 'Move Down', icon: 'arrow-down', action: () => this.move(1) },
      '-',
      { header: 'Layout' },
      ...LAYOUTS.map(l => ({ label: l.label, icon: l.icon, checked: s.layout === l.value, action: () => this.setLayout(l.value) })),
      '-',
      { label: 'Remove Picture', icon: 'image', disabled: !s.image, action: () => this.change(() => { s.image = ''; }) },
      { label: 'Present from This Slide', icon: 'play', action: () => this.present(this.cur) },
      '-',
      { label: many ? 'Delete Slides' : 'Delete Slide', icon: 'trash', danger: true, action: () => this.deleteSlides() },
    ];
  }
  getContextMenu(e) {
    if (e.target.closest('[contenteditable]') && document.activeElement === e.target.closest('[contenteditable]')) return null;
    return this.slideMenu();
  }
  getMenu() {
    const n = this.node, s = this.slide;
    return [
      { title: 'File', items: [
        { label: 'New Presentation', icon: 'plus', shortcut: 'Alt+N', action: () => this.newDeck() },
        '-',
        { label: 'Rename…', icon: 'pencil', disabled: !n, action: () => this.rename() },
        { label: 'Duplicate', icon: 'copy', disabled: !n, action: () => this.duplicate() },
        { label: 'Show in Files', icon: 'folder', disabled: !n, action: () => this.ctx.reveal(n.id) },
        '-',
        { label: 'Delete…', icon: 'trash', disabled: !n, action: () => this.remove() },
      ] },
      { title: 'Slide', items: [
        { label: 'New Slide', icon: 'plus', shortcut: 'Alt+Shift+N', action: () => this.newSlide() },
        { label: 'Duplicate Slide', icon: 'copy', action: () => this.duplicateSlides() },
        { label: 'Move Up', icon: 'arrow-up', shortcut: 'Alt+ArrowUp', action: () => this.move(-1) },
        { label: 'Move Down', icon: 'arrow-down', shortcut: 'Alt+ArrowDown', action: () => this.move(1) },
        '-',
        ...LAYOUTS.map(l => ({ label: l.label, icon: l.icon, checked: s?.layout === l.value, action: () => this.setLayout(l.value) })),
        '-',
        { label: 'Delete Slide', icon: 'trash', action: () => this.deleteSlides() },
      ] },
      { title: 'Go', items: [
        { label: 'Previous Slide', icon: 'arrow-left', shortcut: 'Alt+ArrowLeft', disabled: this.cur === 0, action: () => this.go(this.cur - 1) },
        { label: 'Next Slide', icon: 'arrow-right', shortcut: 'Alt+ArrowRight', disabled: this.cur >= this.deck.slides.length - 1, action: () => this.go(this.cur + 1) },
        { label: 'First Slide', action: () => this.go(0) },
        { label: 'Last Slide', action: () => this.go(this.deck.slides.length - 1) },
      ] },
      { title: 'Present', items: [
        { label: 'Present from Start', icon: 'play', shortcut: 'Alt+P', action: () => this.present(0) },
        { label: 'Present from This Slide', action: () => this.present(this.cur) },
        '-',
        { label: 'Transitions', checked: this.deck.transitions, action: () => this.change(() => { this.deck.transitions = !this.deck.transitions; }, { render: false }) },
      ] },
    ];
  }

  // ---------------------------------------------------------------- inspector
  getInspector() {
    const n = this.node, s = this.slide;
    if (!n || !s) return { scope: 'slides', sections: [] };
    const idx = this.selectedIdx(), many = idx.length > 1;
    const sections = [
      // 1 · the presentation: present, and the slide list
      { title: 'Presentation', action: { icon: 'plus', title: 'New Presentation (Alt+N)', action: () => this.newDeck() }, fields: [
        { type: 'buttons', id: 'present', grow: true, buttons: [
          { label: 'Present', icon: 'play', primary: true, title: 'Present from the start (Alt+P)', action: () => this.present(0) },
          { label: 'From Here', title: 'Present from this slide', action: () => this.present(this.cur) },
        ] },
      ] },
      { title: 'Slides', action: { icon: 'plus', title: 'New Slide (Alt+Shift+N)', action: () => this.newSlide() }, fields: [
        { type: 'list', id: 'slides', maxRows: 9, multi: true,
          items: this.deck.slides.map((x, i) => ({
            id: x.id, label: x.title || (x.body ? x.body.split('\n')[0].replace(/^- /, '') : 'Untitled Slide'), sub: layoutLabel(x.layout) + (x.image ? ' · picture' : '') + (x.notes ? ' · notes' : ''),
            avatar: { text: String(i + 1), color: x.color || (this.deck.theme === 'dark' ? '#495057' : '#f59f00') },
            active: this.sel.has(x.id), strong: i === this.cur,
            action: () => this.go(i),
            menu: () => { if (!this.sel.has(x.id)) this.go(i); return this.slideMenu(); },
          })),
          onSelectMany: ids => { this.sel = new Set(ids); const last = this.deck.slides.findIndex(x => x.id === ids[ids.length - 1]); if (last >= 0) this.go(last, { keepSel: true }); else this.emit(); } },
        { type: 'buttons', id: 'order', grow: true, buttons: [
          { icon: 'arrow-up', title: 'Move up (Alt+↑)', disabled: idx[0] === 0, action: () => this.move(-1) },
          { icon: 'arrow-down', title: 'Move down (Alt+↓)', disabled: idx[idx.length - 1] === this.deck.slides.length - 1, action: () => this.move(1) },
          { icon: 'copy', title: many ? 'Duplicate slides' : 'Duplicate slide', action: () => this.duplicateSlides() },
          { icon: 'trash', title: many ? 'Delete slides' : 'Delete slide', danger: true, disabled: idx.length >= this.deck.slides.length, action: () => this.deleteSlides() },
        ] },
        { type: 'note', id: 'hint', text: 'Mod-click or Shift-click selects several slides.' },
      ] },
    ];
    // 2 · the selected slide(s)
    sections.push({ title: many ? `${idx.length} Slides Selected` : 'Slide', fields: [
      { type: 'segmented', id: 'layout', label: 'Layout', iconsOnly: true, value: many && !idx.every(i => this.deck.slides[i].layout === s.layout) ? null : s.layout,
        options: LAYOUTS.map(l => ({ value: l.value, icon: l.icon, title: l.label })), onChange: v => this.setLayout(v) },
      { type: 'note', id: 'layoutname', text: layoutLabel(s.layout) },
      { type: 'color', id: 'accent', label: 'Colour', value: s.color || null, allowNone: true, noneLabel: 'Theme colour', swatches: ACCENTS, onChange: v => this.setOnSelected({ color: v || '' }) },
      { type: 'segmented', id: 'size', label: 'Text size', value: s.size || 'm', options: [{ value: 's', label: 'Small' }, { value: 'm', label: 'Medium' }, { value: 'l', label: 'Large' }], onChange: v => this.setOnSelected({ size: v }) },
      s.image ? { type: 'buttons', id: 'img', grow: true, buttons: [
        { label: 'Show Picture', icon: 'image', action: () => { const id = s.image.replace(/^vfs:/, ''); if (vfs.get(id)) this.ctx.reveal(id); } },
        { icon: 'x', title: 'Remove picture', action: () => this.change(() => { s.image = ''; }) },
      ] } : { type: 'note', id: 'imgnote', text: 'Drop a picture from Pictures onto the slide to add it.' },
    ] });
    // 3 · details
    sections.push({ title: 'Speaker Notes', collapsed: true, fields: [
      { type: 'textarea', id: 'notes', rows: 5, value: s.notes, placeholder: 'What to say on this slide', onInput: v => { s.notes = v; this.dirty(false); } },
      { type: 'note', id: 'notehint', text: 'Press N while presenting to show them.' },
    ] });
    sections.push({ title: 'Info', collapsed: true, fields: [
      { type: 'segmented', id: 'theme', label: 'Theme', value: this.deck.theme, options: THEMES, onChange: v => this.change(() => { this.deck.theme = v; }) },
      { type: 'toggle', id: 'trans', label: 'Transitions when presenting', value: this.deck.transitions, onChange: v => this.change(() => { this.deck.transitions = v; }, { render: false }) },
      { type: 'text', id: 'name', label: 'Name', value: baseName(n), onChange: t => { if (t.trim()) vfs.rename(n.id, t.trim() + '.slides'); } },
      { type: 'info', id: 'info', rows: [['Slides', this.deck.slides.length], ['Modified', formatDate(n.modified)], ['File', vfs.pathOf(n.id)]] },
      { type: 'buttons', id: 'fileacts', grow: true, buttons: [
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) },
        { label: 'Duplicate', icon: 'copy', action: () => this.duplicate() },
      ] },
    ] });
    return { scope: 'slides', sections };
  }
}

export default {
  id: 'slides', name: 'Slides', icon: 'layers', description: 'Presentations, one text file per deck', keywords: 'presentation deck keynote powerpoint slideshow talk',
  defaultSize: { w: 880, h: 560 },
  iconSpec: {
    color: '#f59f00',
    // a presentation screen on a stand, with a rising bar chart knocked out
    glyph: c => `<rect x="6.5" y="8" width="19" height="13" rx="2" fill="#fff"/>`
      + `<path d="M16 21v4.2M12.6 25.2h6.8" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`
      + `<path d="M11 17.6v-2.4M14.7 17.6v-4.4M18.4 17.6v-3.2M22 17.6v-5.6" stroke="${c}" stroke-width="2" stroke-linecap="round"/>`,
  },
  create: () => new Slides(),
};
