// Font Book: fonts as documents. The fonts Atelier knows are a read-only file drawer (Home/Fonts,
// lib/fonts-catalog.js) of kind 'font' with properties; collections are queries over it. The window
// shows a collection as a grid of specimens (select, drag, open) or one font's specimen page:
// pangram, size ramp, your sample text, character map. Opening navigates in place; Alt opens a new
// window; Esc goes back to the collection.
import { h, toast } from '../core/util.js';
import { icon } from '../core/icons.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { load, save } from '../core/storage.js';
import { nodesToPayload } from '../core/payload.js';
import { selectable } from './lib/selection.js';
import { FONTS, fontById, isAvailable, COLLECTIONS, mountFonts, MOUNT_ID, vid } from './lib/fonts-catalog.js';

const prefs = Object.assign({ sample: 'Sphinx of black quartz, judge my vow.', size: 40, weight: 400, italic: false }, load('fontbook-prefs', {}));
const savePrefs = () => { save('fontbook-prefs', prefs); bus.emit('fontbook:prefs'); };
const PANGRAM = 'The quick brown fox jumps over the lazy dog';
const RAMP = [12, 16, 24, 36, 48, 72];
const CHARSETS = [
  ['Uppercase', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  ['Lowercase', 'abcdefghijklmnopqrstuvwxyz'],
  ['Figures', '0123456789'],
  ['Punctuation', '.,:;!?¡¿\'"‘’“”«»‹›-–—()[]{}/\\|&@#*%‰§¶†‡•…'],
  ['Symbols', '+−×÷=≠<>≤≥±~^°$€£¥¢©®™'],
  ['Accented', 'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØŒÙÚÛÜÝàáâãäåæçèéêëìíîïñòóôõöøœùúûüýÿßðþ'],
];
const fontOfNode = n => (n?.mount === 'fonts' ? fontById(n.local) : null);

class FontBook {
  mount(el, params, ctx) {
    this.ctx = ctx;
    mountFonts();
    this.coll = COLLECTIONS.some(c => c.id === params.collection) ? params.collection : 'all';
    this.q = '';
    this.glyph = null;
    this.content = h('div', { class: 'fb-content', tabindex: -1 });
    el.append(h('div', { class: 'fb' }, this.content));
    this.sel = selectable(this.content, {
      item: '.fb-card',
      onChange: () => this.emit(),
      onOpen: (id, e) => this.openFont(id, e.altKey),
      payload: ids => nodesToPayload(ids.map(id => vfs.get(vid(id))).filter(Boolean)),
    });
    this.content.addEventListener('keydown', e => { if (e.key === 'Escape' && this.font) { e.preventDefault(); this.back(); } });
    this.content.addEventListener('click', e => {
      const g = e.target.closest('.fb-glyph');
      if (g) { this.glyph = g.dataset.ch; this.content.querySelectorAll('.fb-glyph.on').forEach(x => x.classList.remove('on')); g.classList.add('on'); this.emit(); }
    });
    this.off = [bus.on('fontbook:prefs', () => this.applyLook())];
    const n = vfs.get(params.id);
    const f = fontById(params.font) || fontOfNode(n);
    this.history = [];
    if (f) this.openFont(f.id); else this.render();
  }
  unmount() { this.off.forEach(fn => fn()); }
  focus() { this.content.focus({ preventScroll: true }); }
  serialize() { return this.font ? { font: this.font.id } : { collection: this.coll }; }
  emit() {
    this.ctx.emit('selectionchange', { font: this.font?.id, coll: this.coll, sel: this.sel.ids(), glyph: this.glyph, q: this.q });
    // the inspector's glyph preview shows the character in this font
    requestAnimationFrame(() => { const t = document.querySelector('#panel .fb-gprev .pv-text'); if (t && this.font && this.ctx.isActive()) t.style.fontFamily = this.font.css; });
  }
  document() { return this.font ? vid(this.font.id) : (this.sel.ids().length === 1 ? vid(this.sel.ids()[0]) : null); }
  selectedNodes() { return this.font ? [vid(this.font.id)] : this.sel.ids().map(vid); }

  list() {
    const c = COLLECTIONS.find(x => x.id === this.coll);
    let ids;
    try { ids = new Set(vfs.query(c.query, { root: MOUNT_ID }).map(n => n.local)); } catch { ids = new Set(FONTS.map(f => f.id)); }
    const q = this.q.trim().toLowerCase();
    return FONTS.filter(f => ids.has(f.id) && (!q || `${f.family} ${f.classification} ${f.designer}`.toLowerCase().includes(q)));
  }
  setCollection(id, newWindow = false) {
    if (newWindow) { this.ctx.open('fontbook', { collection: id }); return; }
    this.coll = id;
    this.font = null;
    this.sel.clear(false);
    this.render();
    this.ctx.persist();
  }
  openFont(id, newWindow = false) {
    if (newWindow) { this.ctx.open('fontbook', { font: id }); return; }
    this.font = fontById(id);
    this.glyph = null;
    this.render();
    this.content.scrollTop = 0;
    this.ctx.persist();
  }
  back() { if (!this.font) return; const id = this.font.id; this.font = null; this.render(); this.sel.set([id]); this.content.querySelector('.fb-card.sel')?.scrollIntoView({ block: 'nearest' }); }

  render() {
    this.content.replaceChildren(this.font ? this.specimen(this.font) : this.grid());
    this.sel.sync();
    this.applyLook();
    this.emit();
  }
  grid() {
    const c = COLLECTIONS.find(x => x.id === this.coll);
    this.ctx.setTitle(`${c.label} — Font Book`);
    const list = this.list();
    if (!list.length) return h('div', { class: 'fb-empty' }, icon('type', 40, 1.4), h('div', null, 'No fonts match'), h('small', null, 'Try another collection or search.'));
    return h('div', { class: 'fb-grid' }, list.map(f => h('div', { class: 'fb-card ck-item' + (isAvailable(f) ? '' : ' missing'), dataset: { id: f.id }, title: isAvailable(f) ? f.family : `${f.family} isn’t installed: shown in a fallback font` },
      h('div', { class: 'fb-aa', style: { fontFamily: f.css } }, 'Aa'),
      h('div', { class: 'fb-line fb-sample', style: { fontFamily: f.css } }, 'Handgloves'),
      h('div', { class: 'fb-cn' }, f.family),
      h('div', { class: 'fb-cs' }, `${f.classification} · ${f.styles.length} style${f.styles.length === 1 ? '' : 's'}`))));
  }
  specimen(f) {
    this.ctx.setTitle(`${f.family} — Font Book`);
    const st = { fontFamily: f.css };
    return h('div', { class: 'fb-spec', style: st },
      h('header', { class: 'fb-spec-head' },
        h('div', { class: 'fb-spec-name' }, f.family),
        h('div', { class: 'fb-spec-meta', style: { fontFamily: 'var(--font)' } }, [f.classification, f.designer, f.year, `${f.glyphs.toLocaleString()} glyphs`].join(' · '),
          isAvailable(f) ? null : h('span', { class: 'fb-warn' }, ' · not installed here, shown in a fallback'))),
      h('section', { class: 'fb-block' }, h('div', { class: 'fb-sample-text', contenteditable: 'plaintext-only', spellcheck: false, 'data-nosel': '' }, prefs.sample)),
      h('section', { class: 'fb-block' }, h('div', { class: 'fb-h' }, 'Sizes'),
        RAMP.map(s => h('div', { class: 'fb-ramp' }, h('span', { class: 'fb-ramp-s' }, s), h('span', { style: { fontSize: s + 'px' } }, PANGRAM)))),
      h('section', { class: 'fb-block' }, h('div', { class: 'fb-h' }, 'Styles'),
        h('div', { class: 'fb-styles' }, f.styles.map(s => h('div', { class: 'fb-style', style: styleCss(s) }, h('span', null, 'Ag'), h('small', null, s))))),
      h('section', { class: 'fb-block' }, h('div', { class: 'fb-h' }, 'Character map'),
        CHARSETS.map(([name, chars]) => [h('div', { class: 'fb-sub' }, name), h('div', { class: 'fb-chars' }, [...chars].map(ch => h('button', { class: 'fb-glyph', dataset: { ch }, title: `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}` }, ch)))])));
  }
  applyLook() {
    const t = this.content.querySelector('.fb-sample-text');
    if (t) {
      Object.assign(t.style, { fontSize: prefs.size + 'px', fontWeight: prefs.weight, fontStyle: prefs.italic ? 'italic' : 'normal' });
      if (document.activeElement !== t && t.textContent !== prefs.sample) t.textContent = prefs.sample;
      if (!t._wired) { t._wired = true; t.addEventListener('input', () => { prefs.sample = t.textContent; save('fontbook-prefs', prefs); }); }
    }
    this.content.querySelectorAll('.fb-sample').forEach(el => { el.textContent = prefs.sample.slice(0, 24) || 'Handgloves'; });
  }
  copyCss(f) { navigator.clipboard?.writeText(`font-family: ${f.css};`).catch(() => {}); toast(`Copied the CSS for ${f.family}`); }
  copyGlyph(ch) { navigator.clipboard?.writeText(ch).catch(() => {}); toast(`Copied “${ch}”`); }

  getMenu() {
    const f = this.font || fontById(this.sel.ids()[0]);
    return [
      { title: 'File', items: [
        { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('fontbook', this.serialize()) },
        { label: 'Open in New Window', icon: 'external', disabled: !f, action: () => this.openFont(f.id, true) },
        '-',
        { label: 'Show in Files', icon: 'folder', disabled: !f, action: () => this.ctx.reveal(vid(f.id)) },
      ] },
      { title: 'Edit', items: [
        { label: 'Copy CSS Font Family', icon: 'copy', disabled: !f, action: () => this.copyCss(f) },
        { label: 'Copy Character', icon: 'type', disabled: !this.glyph, action: () => this.copyGlyph(this.glyph) },
        { label: 'Select All', shortcut: 'Mod+A', disabled: !!this.font, action: () => this.sel.set(this.list().map(x => x.id)) },
      ] },
      { title: 'Go', items: [
        { label: 'Back to Collection', icon: 'arrow-left', shortcut: 'Mod+[', disabled: !this.font, action: () => this.back() },
        '-',
        ...COLLECTIONS.map((c, i) => ({ label: c.label, checked: !this.font && c.id === this.coll, shortcut: `Mod+${i + 1}`, action: () => this.setCollection(c.id) })),
      ] },
    ];
  }
  getContextMenu(e) {
    if (e.target.closest('[contenteditable]')) return null;
    const g = e.target.closest('.fb-glyph');
    if (g) return [{ label: `Copy “${g.dataset.ch}”`, icon: 'copy', action: () => this.copyGlyph(g.dataset.ch) }];
    const card = e.target.closest('.fb-card');
    if (card) {
      this.sel.ensure(card.dataset.id);
      const ids = this.sel.ids();
      if (ids.length > 1) return [{ header: `${ids.length} Fonts` }, { label: 'Open in New Windows', icon: 'external', action: () => ids.forEach(id => this.openFont(id, true)) }];
      const f = fontById(ids[0]);
      return [
        { label: 'Open', icon: 'external', action: () => this.openFont(f.id) },
        { label: 'Open in New Window', icon: 'plus', action: () => this.openFont(f.id, true) },
        '-',
        { label: 'Copy CSS Font Family', icon: 'copy', action: () => this.copyCss(f) },
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(vid(f.id)) },
      ];
    }
    if (this.font) return [
      { label: 'Back to Collection', icon: 'arrow-left', action: () => this.back() },
      { label: 'Copy CSS Font Family', icon: 'copy', action: () => this.copyCss(this.font) },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(vid(this.font.id)) },
    ];
    return COLLECTIONS.map(c => ({ label: c.label, checked: c.id === this.coll, action: () => this.setCollection(c.id) }));
  }
  getInspector() {
    const counts = c => { try { return vfs.query(c.query, { root: MOUNT_ID }).length; } catch { return ''; } };
    const sections = [{ title: 'Fonts', fields: [
      { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search fonts', onInput: v => { this.q = v; if (this.font) this.font = null; this.render(); } },
      { type: 'list', id: 'colls', items: COLLECTIONS.map(c => ({ id: c.id, label: c.label, icon: c.icon, badge: counts(c), active: !this.font && c.id === this.coll, action: e => this.setCollection(c.id, e?.altKey) })) },
      { type: 'note', id: 'althint', text: this.font ? 'Esc goes back to the collection. Alt-click opens in a new window.' : 'Double-click a font for its specimen. Alt-click opens in a new window.' },
    ] }];
    const ids = this.sel.ids();
    const f = this.font || (ids.length === 1 ? fontById(ids[0]) : null);
    if (!this.font && ids.length > 1) {
      sections.push({ title: `${ids.length} Selected`, fields: [{ type: 'buttons', id: 'bulk', grow: true, buttons: [{ label: 'Open All', icon: 'external', action: () => ids.forEach(id => this.openFont(id, true)) }] }] });
    }
    sections.push({ title: 'Sample', fields: [
      { type: 'textarea', id: 'sample', value: prefs.sample, rows: 2, placeholder: 'Your sample text', onInput: v => { prefs.sample = v; savePrefs(); } },
      { type: 'slider', id: 'size', label: 'Size', min: 12, max: 120, value: prefs.size, default: 40, unit: ' px', onInput: v => { prefs.size = v; this.applyLook(); }, onChange: v => { prefs.size = v; savePrefs(); } },
      { type: 'segmented', id: 'weight', label: 'Weight', value: prefs.weight, options: [{ value: 300, label: 'Light' }, { value: 400, label: 'Regular' }, { value: 600, label: 'Semibold' }, { value: 700, label: 'Bold' }], onChange: v => { prefs.weight = v; savePrefs(); } },
      { type: 'toggle', id: 'italic', label: 'Italic', value: prefs.italic, onChange: v => { prefs.italic = v; savePrefs(); } },
    ] });
    if (this.font && this.glyph) {
      const cp = this.glyph.codePointAt(0);
      sections.push({ title: 'Character', fields: [
        { type: 'preview', id: 'gprev', text: this.glyph, className: 'fb-gprev' },
        { type: 'info', id: 'ginfo', rows: [['Code point', 'U+' + cp.toString(16).toUpperCase().padStart(4, '0')], ['Decimal', cp], ['HTML', `&#${cp};`]] },
        { type: 'buttons', id: 'gcopy', grow: true, buttons: [{ label: 'Copy Character', icon: 'copy', action: () => this.copyGlyph(this.glyph) }] },
      ] });
    }
    if (f) {
      const p = vfs.props(vid(f.id));
      sections.push({ title: 'Info', collapsed: true, fields: [
        { type: 'info', id: 'finfo', rows: [['Family', f.family], ['Classification', f.classification], ['Styles', f.styles.join(', ')], ['Glyphs', f.glyphs.toLocaleString()], ['Designer', f.designer], ['Year', f.year], ['Installed', p.available ?? isAvailable(f) ? 'Yes' : 'No (fallback shown)']] },
        f.note ? { type: 'note', id: 'fnote', text: f.note } : null,
        { type: 'text', id: 'css', label: 'CSS', value: f.css, readonly: true, selectOnFocus: true },
        { type: 'buttons', id: 'facts', grow: true, buttons: [{ label: 'Copy CSS', icon: 'copy', action: () => this.copyCss(f) }, { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(vid(f.id)) }] },
      ] });
    }
    return { scope: 'fontbook', sections };
  }
}

function styleCss(s) {
  const t = s.toLowerCase();
  const w = /thin|ultralight|hairline/.test(t) ? 200 : /light/.test(t) ? 300 : /medium/.test(t) ? 500 : /semi|demi/.test(t) ? 600 : /black|heavy/.test(t) ? 900 : /bold/.test(t) ? 700 : 400;
  return { fontWeight: w, fontStyle: /italic/.test(t) ? 'italic' : 'normal', fontStretch: /condensed/.test(t) ? 'condensed' : /wide/.test(t) ? 'expanded' : 'normal' };
}

export default {
  id: 'fontbook', name: 'Font Book', icon: 'type', description: 'Fonts as documents, with specimen pages', keywords: 'font typeface type specimen glyph character map',
  defaultSize: { w: 820, h: 600 },
  iconSpec: {
    color: '#d6336c',
    glyph: c => `<rect x="7.5" y="6.5" width="17" height="19" rx="2.6" fill="#fff"/>`
      + `<path d="M11.2 21.6l4.2-11.2h1.2l4.2 11.2" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<path d="M12.9 17.6h6.2" stroke="${c}" stroke-width="1.7" stroke-linecap="round"/>`,
  },
  create: () => new FontBook(),
};
