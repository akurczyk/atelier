// Declarative form renderer used by the system inspector, Settings and sheets.
// Apps never build inspector DOM: they return a description
//   { scope?, sections: [{ title, action?, collapsed?, fields: [{ type, id, label, value, ... }] }], empty? }
// Sections marked `collapsed: true` are disclosure sections: closed until the user opens
// them; the open/closed state is remembered per scope (app) and section title.
// Field types: text, textarea, number, slider, color, toggle, select, segmented,
//              buttons, list, info, preview, tags, gallery, note,
//              date, time, calendar (month navigator), progress.
// List items may carry { avatar: {text, color}, badge, strong } besides icon/color/sub.
// If a structural change rebuilds the form while a text field has focus, the focus
// (and caret) moves to the rebuilt field with the same id, so search-as-you-type works.
// Re-rendering with the same structure only updates values (keeps focus & drag state).
import { h } from './util.js';
import { icon as baseIcon, iconMarkup } from './icons.js';
import { dnd } from './dnd.js';
import { load, save } from './storage.js';

const openState = load('inspector-open', {});

// Extra line glyphs for inspector controls (same 24-grid, stroke style as icons.js).
// icons.js glyphs win when they exist; these fill the gaps for the newer apps.
const EXTRA = {
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  reply: '<path d="m9 17-5-5 5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  'reply-all': '<path d="m7 17-5-5 5-5"/><path d="m12 17-5-5 5-5"/><path d="M22 18v-2a4 4 0 0 0-4-4H7"/>',
  forward: '<path d="m15 17 5-5-5-5"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/>',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/><path d="M22 21a7 7 0 0 0-4-6.3"/>',
  'user-plus': '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M19 8v6"/><path d="M22 11h-6"/>',
  paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  'bell-off': '<path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="m2 2 20 20"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  'map-pin': '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  mailbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  junk: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  replace: '<path d="M14 4a2 2 0 0 1 2-2"/><path d="M16 10a2 2 0 0 1-2-2"/><path d="M20 2a2 2 0 0 1 2 2"/><path d="M22 8a2 2 0 0 1-2 2"/><path d="m3 7 3 3 3-3"/><path d="M6 6v4a4 4 0 0 0 4 4h4"/><rect x="2" y="14" width="8" height="8" rx="2"/>',
  polygon: '<path d="M12 2.5 21 9l-3.4 10.5H6.4L3 9Z"/>',
  'star-shape': '<path d="m12 2.5 2.9 6.2 6.6.8-4.9 4.6 1.3 6.6L12 17.4l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8Z"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M10 2h4"/>',
  ruler: '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.4 2.4 0 0 1 0-3.4l2.6-2.6a2.4 2.4 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/><path d="m17.5 15.5 2-2"/>',
};
const MISSING = iconMarkup('\u0000none');
/** True when icons.js draws `name` itself. */
export const hasIcon = name => iconMarkup(name) !== MISSING;
/** Like icons.js icon(), plus the inspector's extra glyphs. Apps may use it in windows. */
export function glyph(name, size = 18, sw = 1.75) {
  if (!hasIcon(name) && EXTRA[name]) {
    const t = document.createElement('template');
    t.innerHTML = `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EXTRA[name]}</svg>`;
    return t.content.firstChild;
  }
  return baseIcon(name, size, sw);
}
const icon = glyph;
/** Initials avatar: avatar({ text: 'MB', color: '#8b5cf6' }, 28) */
export function avatar(a, size = 28) {
  return h('span', { class: 'avatar', style: { '--av': a?.color || '#8e8e93', width: size + 'px', height: size + 'px', minWidth: size + 'px', maxWidth: size + 'px', minHeight: size + 'px', maxHeight: size + 'px', fontSize: Math.round(size * 0.4) + 'px' } }, a?.text || '?');
}


export const SWATCHES = ['#1c1c1e', '#8e8e93', '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];
const keepFocusOnClick = el => el.addEventListener('mousedown', e => e.preventDefault());

function fieldKey(s, f, i) { return (s.title || '') + '/' + (f.id || f.label || f.type + i); }

function signature(desc) {
  return JSON.stringify((desc.sections || []).map(s => s && [s.title, !!s.action, !!s.collapsed, (s.fields || []).map((f, i) => f && [
    fieldKey(s, f, i), f.type,
    f.options?.map(o => [o.value, o.label, o.icon]),
    f.items?.map(it => [it.id ?? it.label, it.label, it.sub, it.icon, it.color, it.avatar?.text, it.avatar?.color, it.labelStyle, (it.actions || []).map(a => a.icon).join()]),
    f.buttons?.map(b => [b.label, b.icon]),
    Array.isArray(f.rows) ? f.rows.map(r => r[0]) : f.rows,
    f.swatches, f.min, f.max, f.step,
  ])]).concat([desc.empty || '']));
}

export function renderForm(host, desc, key = '') {
  desc = desc || { sections: [] };
  const sig = key + '|' + signature(desc);
  if (host._sig === sig && host._fields) { update(host, desc); return; }
  host._sig = sig;
  // remember a focused text field so a rebuild (e.g. a list filtered while typing) keeps it
  const ae = document.activeElement;
  let refocus = null;
  if (ae && host.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && host._fields) {
    for (const [k, b] of host._fields) if (b.el.contains(ae)) { refocus = { k, v: ae.value, s: ae.selectionStart, e: ae.selectionEnd }; break; }
  }
  const fields = new Map();
  host._fields = fields;
  const frag = document.createDocumentFragment();
  if (desc.empty) frag.append(h('div', { class: 'insp-empty' }, desc.empty));
  (desc.sections || []).forEach(s => {
    if (!s) return;
    const sec = h('section', { class: 'insp-section', dataset: { title: s.title || '' } });
    if (s.title && s.collapsed) {
      const k = (desc.scope || key) + '/' + s.title;
      const isOpen = !!openState[k];
      sec.classList.add('collapsible');
      sec.classList.toggle('open', isOpen);
      const head = h('button', { class: 'insp-sh insp-disclosure', 'aria-expanded': String(isOpen) }, icon('chevron-right', 13, 2.2), h('span', null, s.title));
      head.addEventListener('mousedown', e => e.preventDefault());
      head.addEventListener('click', () => {
        const now = !sec.classList.contains('open');
        sec.classList.toggle('open', now);
        head.setAttribute('aria-expanded', String(now));
        openState[k] = now;
        save('inspector-open', openState);
      });
      sec.append(head);
    } else if (s.title) {
      sec.append(h('header', { class: 'insp-sh' }, h('span', null, s.title),
        s.action ? h('button', { title: s.action.title || '', onclick: () => s.action.action() }, icon(s.action.icon || 'plus', 15)) : null));
    }
    const box = h('div', { class: 'insp-fields' });
    (s.fields || []).forEach((f, i) => {
      if (!f) return;
      const b = build(f);
      b.el.classList.add('f-' + f.type);
      if (f.className) b.el.classList.add(...f.className.split(' '));
      fields.set(fieldKey(s, f, i), b);
      box.append(b.el);
    });
    sec.append(box);
    frag.append(sec);
  });
  host.replaceChildren(frag);
  if (refocus) {
    const inp = fields.get(refocus.k)?.el.querySelector('input, textarea');
    if (inp) {
      if (inp.value !== refocus.v) inp.value = refocus.v;
      inp.focus({ preventScroll: true });
      try { inp.setSelectionRange(refocus.s, refocus.e); } catch { /* date inputs */ }
    }
  }
}

function update(host, desc) {
  (desc.sections || []).forEach(s => s && (s.fields || []).forEach((f, i) => {
    if (!f) return;
    const b = host._fields.get(fieldKey(s, f, i));
    if (!b) return;
    b.def = f;
    if (b.busy) return;
    if (b.keepFocus && b.el.contains(document.activeElement)) return;
    b.update?.(f);
  }));
}

const label = (txt, extra) => (txt ? h('label', { class: 'insp-label' }, txt, extra || null) : null);
const row = (f, control) => h('div', { class: 'insp-row' }, label(f.label), control);
const stack = (f, control) => h('div', { class: 'insp-stack' }, f.label ? label(f.label) : null, control);

function build(f) {
  const b = { def: f };
  const call = (name, ...a) => b.def[name]?.(...a);

  switch (f.type) {
    case 'text': case 'textarea': {
      const inp = f.type === 'text'
        ? h('input', { class: 'field', type: 'text', value: f.value ?? '', placeholder: f.placeholder || '', readOnly: !!f.readonly, spellcheck: false })
        : h('textarea', { class: 'field', rows: f.rows || 3, placeholder: f.placeholder || '', readOnly: !!f.readonly }, f.value ?? '');
      inp.addEventListener('input', () => call('onInput', inp.value));
      inp.addEventListener('change', () => call('onChange', inp.value));
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter' && f.type === 'text') inp.blur();
        if (e.key === 'Escape') { inp.value = b.def.value ?? ''; inp.blur(); }
      });
      b.keepFocus = true;
      if (f.selectOnFocus) {
        inp.addEventListener('pointerdown', e => { if (document.activeElement !== inp) { e.preventDefault(); inp.focus(); inp.select(); } });
        inp.addEventListener('focus', () => inp.select());
      }
      let control = inp;
      if (f.grip || f.icon) {
        const g = h('span', { class: 'field-icon' + (f.grip ? ' grip' : ''), title: f.gripTitle || '' }, icon(f.icon || 'link', 14));
        if (f.grip) dnd.draggable(g, () => b.def.grip?.());
        control = h('span', { class: 'field-with-icon' }, g, inp);
      }
      b.el = f.inline ? row(f, control) : stack(f, control);
      b.update = d => { inp.value = d.value ?? ''; };
      break;
    }
    case 'number': {
      const inp = h('input', { class: 'field', type: 'number', value: f.value ?? 0, min: f.min, max: f.max, step: f.step || 1 });
      const commit = () => { const v = parseFloat(inp.value); if (!Number.isNaN(v)) call('onChange', Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v))); };
      inp.addEventListener('change', commit);
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { commit(); inp.blur(); } });
      b.keepFocus = true;
      b.el = row(f, h('span', { class: 'num-wrap' }, inp, f.unit ? h('span', { class: 'unit' }, f.unit) : null));
      b.update = d => { inp.value = d.value ?? 0; };
      break;
    }
    case 'slider': {
      const min = f.min ?? 0, max = f.max ?? 100;
      const inp = h('input', { class: 'slider', type: 'range', min, max, step: f.step ?? 1, value: f.value ?? min, 'aria-label': f.label || '' });
      const out = h('span', { class: 'insp-value' });
      const show = v => {
        out.textContent = b.def.format ? b.def.format(+v) : (+v) + (b.def.unit || '');
        inp.style.setProperty('--p', ((v - min) / (max - min)) * 100 + '%');
      };
      show(inp.value);
      inp.addEventListener('input', () => { show(inp.value); call('onInput', +inp.value); });
      inp.addEventListener('change', () => call('onChange', +inp.value));
      inp.addEventListener('pointerdown', () => {
        b.busy = true;
        window.addEventListener('pointerup', () => { b.busy = false; }, { once: true });
      });
      inp.addEventListener('dblclick', () => { if (b.def.default != null) { inp.value = b.def.default; show(inp.value); call('onInput', +inp.value); call('onChange', +inp.value); } });
      b.el = h('div', { class: 'insp-stack' }, h('div', { class: 'insp-top' }, label(f.label), out), inp);
      b.update = d => { inp.value = d.value; show(d.value); };
      break;
    }
    case 'color': {
      const swatches = f.swatches || SWATCHES;
      const custom = h('input', { type: 'color', value: toHex(f.value) });
      const customWrap = h('span', { class: 'color-custom', title: 'Custom color' }, custom);
      const sw = swatches.map(c => {
        const s = h('button', { class: 'swatch', style: { '--c': c }, title: c, onclick: () => { call('onChange', c); mark(c); } });
        keepFocusOnClick(s);
        return s;
      });
      // allowNone: a "no color" circle at the start of the row
      const none = f.allowNone ? h('button', { class: 'swatch none', title: f.noneLabel || 'No color', 'aria-label': f.noneLabel || 'No color', onclick: () => { call('onChange', null); mark(null); } }) : null;
      if (none) keepFocusOnClick(none);
      custom.addEventListener('input', () => { b.def.onInput ? call('onInput', custom.value) : call('onChange', custom.value); mark(custom.value); });
      custom.addEventListener('change', () => { if (b.def.onInput) call('onChange', custom.value); });
      const mark = v => {
        none?.classList.toggle('active', !v);
        if (!v) { sw.forEach(s => s.classList.remove('active')); customWrap.classList.remove('active'); return; }
        const hx = toHex(v).toLowerCase();
        let found = false;
        sw.forEach((s, i) => { const on = swatches[i].toLowerCase() === hx; s.classList.toggle('active', on); found ||= on; });
        customWrap.classList.toggle('active', !found);
        if (!found) custom.value = hx;
      };
      mark(f.value);
      const box = h('div', { class: 'color-row' }, none, sw, customWrap);
      b.el = stack(f, box);
      b.update = d => mark(d.value);
      break;
    }
    case 'toggle': {
      const t = h('button', { class: 'toggle', role: 'switch', 'aria-checked': String(!!f.value), 'aria-label': f.label || '' });
      t.addEventListener('click', () => { const v = t.getAttribute('aria-checked') !== 'true'; t.setAttribute('aria-checked', String(v)); call('onChange', v); });
      b.el = row(f, t);
      b.update = d => t.setAttribute('aria-checked', String(!!d.value));
      break;
    }
    case 'select': {
      const sel = h('select', { class: 'field' }, (f.options || []).map(o => h('option', { value: o.value }, o.label)));
      sel.value = f.value;
      sel.addEventListener('change', () => call('onChange', sel.value));
      b.el = f.stack ? stack(f, sel) : row(f, sel);
      b.update = d => { sel.value = d.value; };
      break;
    }
    case 'segmented': {
      const btns = (f.options || []).map(o => {
        const bt = h('button', { title: o.title || o.label || '', 'aria-pressed': 'false' }, o.icon ? icon(o.icon, 16) : null, o.icon && !f.iconsOnly ? o.label : (!o.icon ? o.label : null));
        keepFocusOnClick(bt);
        bt.addEventListener('click', () => { mark(o.value); call('onChange', o.value); });
        return bt;
      });
      const mark = v => btns.forEach((bt, i) => { const on = f.options[i].value === v; bt.classList.toggle('on', on); bt.setAttribute('aria-pressed', String(on)); });
      mark(f.value);
      b.el = stack(f, h('div', { class: 'seg' }, btns));
      b.update = d => mark(d.value);
      break;
    }
    case 'buttons': {
      const iconsOnly = (f.buttons || []).every(x => x.icon && !x.label);
      const btns = (f.buttons || []).map((x, i) => {
        const bt = h('button', { class: 'ib' + (x.primary ? ' primary' : '') + (x.danger ? ' danger' : ''), title: x.title || x.label || '', disabled: !!x.disabled },
          x.icon ? icon(x.icon, 16) : null, x.label || null);
        keepFocusOnClick(bt);
        bt.addEventListener('click', () => b.def.buttons[i]?.action?.());
        return bt;
      });
      const mark = d => btns.forEach((bt, i) => {
        const x = d.buttons[i] || {};
        bt.classList.toggle('on', !!x.active);
        bt.disabled = !!x.disabled;
        bt.setAttribute('aria-pressed', String(!!x.active));
      });
      mark(f);
      b.el = stack(f, h('div', { class: 'btnrow' + (iconsOnly ? ' icons' : '') + (f.grow ? ' grow' : '') }, btns));
      b.update = mark;
      break;
    }
    case 'list': {
      const items = f.items || [];
      const els = items.map((it, i) => {
        const lead = it.avatar ? avatar(it.avatar, f.avatarSize || 26) : it.color ? h('span', { class: 'dot', style: { '--gc': it.color, width: '10px', height: '10px' } }) : it.icon ? icon(it.icon, 16) : null;
        const badge = h('span', { class: 'li-badge' });
        const acts = (it.actions || []).map((a, ai) => {
          const s = h('span', { title: a.title || '', role: 'button' }, icon(a.icon, 14));
          s.addEventListener('click', e => { e.stopPropagation(); b.def.items[i]?.actions?.[ai]?.action?.(); });
          return s;
        });
        const el = h('button', { class: 'li' + (it.avatar ? ' has-av' : '') },
          lead ? h('span', { class: 'li-ic' }, lead) : null,
          h('span', { class: 'li-tx' },
            h('span', { class: 'li-lb', style: it.labelStyle || null }, it.label),
            it.sub ? h('span', { class: 'li-sb' }, it.sub) : null),
          badge,
          acts.length ? h('span', { class: 'li-acts' }, acts) : null);
        if (!f.focusable) keepFocusOnClick(el);
        el.addEventListener('click', e => { const cur = b.def.items[i]; cur?.action ? cur.action(e) : b.def.onSelect?.(cur, e); });
        return el;
      });
      const mark = d => els.forEach((el, i) => {
        const it = d.items[i] || {};
        el.classList.toggle('on', !!it.active);
        el.classList.toggle('strong', !!it.strong);
        const bd = el.querySelector('.li-badge');
        bd.textContent = it.badge ?? '';
        bd.hidden = it.badge == null || it.badge === '' || it.badge === 0;
      });
      mark(f);
      const box = h('div', { class: 'ilist', style: f.maxRows ? { maxHeight: f.maxRows * 34 + 'px', overflowY: 'auto', overscrollBehavior: 'contain' } : null }, els.length ? els : h('div', { class: 'ilist-empty' }, f.empty || 'Nothing here'));
      b.el = stack(f, box);
      b.update = mark;
      break;
    }
    case 'info': {
      const dds = [];
      const dl = h('dl', { class: 'info' }, (f.rows || []).map(([k, v]) => { const dd = h('dd', { title: String(v ?? '') }, v ?? '—'); dds.push(dd); return [h('dt', null, k), dd]; }));
      b.el = stack(f, dl);
      b.update = d => d.rows.forEach(([, v], i) => { if (dds[i]) { dds[i].textContent = v ?? '—'; dds[i].title = String(v ?? ''); } });
      break;
    }
    case 'preview': {
      const box = h('div', { class: 'pv' });
      const fill = d => {
        box.replaceChildren();
        if (d.src) box.append(h('img', { src: d.src, alt: '', style: d.style || null }));
        else if (d.text != null) box.append(h('div', { class: 'pv-text' }, d.text));
        else box.append(h('div', { class: 'pv-icon' }, icon(d.icon || 'file', 44, 1.4)), d.caption ? h('div', { class: 'pv-cap' }, d.caption) : null);
        b.last = JSON.stringify([d.src?.length, d.src?.slice(-80), d.text, d.icon, d.caption, d.style]);
      };
      fill(f);
      b.el = stack(f, box);
      b.update = d => { if (JSON.stringify([d.src?.length, d.src?.slice(-80), d.text, d.icon, d.caption, d.style]) !== b.last) fill(d); };
      break;
    }
    case 'tags': {
      const opts = f.options || [];
      const dots = opts.map(o => {
        const d = h('button', { class: 'tag-dot', style: { '--c': o.color }, title: o.name }, icon('check', 13, 3));
        keepFocusOnClick(d);
        d.addEventListener('click', () => {
          const cur = new Set(b.def.value || []);
          cur.has(o.id) ? cur.delete(o.id) : cur.add(o.id);
          call('onChange', [...cur]);
        });
        return d;
      });
      const mark = d => dots.forEach((el, i) => el.classList.toggle('on', (d.value || []).includes(opts[i].id)));
      mark(f);
      b.el = stack(f, h('div', { class: 'tags' }, dots));
      b.update = mark;
      break;
    }
    case 'gallery': {
      const items = (f.options || []).map(o => {
        const el = h('button', { class: 'gal-item', title: o.label }, h('div', { class: 'gal-sw', style: { background: o.css } }), o.label);
        keepFocusOnClick(el);
        el.addEventListener('click', () => { mark(o.value); call('onChange', o.value); });
        return el;
      });
      const mark = v => items.forEach((el, i) => el.classList.toggle('on', f.options[i].value === v));
      mark(f.value);
      b.el = stack(f, h('div', { class: 'gallery' }, items));
      b.update = d => {
        mark(d.value);
        d.options.forEach((o, i) => { const sw = items[i]?.firstChild; if (sw && o.css && sw.dataset.css !== o.css) { sw.style.background = o.css; sw.dataset.css = o.css; } });
      };
      break;
    }
    case 'date': case 'time': {
      const inp = h('input', { class: 'field', type: f.type, value: f.value ?? '', min: f.min, max: f.max, step: f.step });
      inp.addEventListener('change', () => { if (inp.value) call('onChange', inp.value); });
      b.keepFocus = true;
      b.el = f.stack ? stack(f, inp) : row(f, inp);
      b.update = d => { inp.value = d.value ?? ''; inp.disabled = !!d.disabled; };
      b.update(f);
      break;
    }
    case 'calendar': {
      // compact month navigator: { value: 'YYYY-MM-DD', month?: 'YYYY-MM', marks?: [dates], weekStart?: 0|1, onChange(date) }
      const head = h('div', { class: 'mcal-head' });
      const grid = h('div', { class: 'mcal-grid' });
      let shown = null;
      const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const draw = () => {
        const d = b.def, ws = d.weekStart ?? 1;
        const [y, m] = shown.split('-').map(Number);
        const first = new Date(y, m - 1, 1);
        const lead = (first.getDay() - ws + 7) % 7;
        const start = new Date(y, m - 1, 1 - lead);
        const marks = new Set(d.marks || []), today = iso(new Date());
        const nav = (dir, ic) => { const x = h('button', { class: 'mcal-nav', title: dir < 0 ? 'Previous month' : 'Next month' }, icon(ic, 14, 2.2)); keepFocusOnClick(x); x.addEventListener('click', () => { const t = new Date(y, m - 1 + dir, 1); shown = iso(t).slice(0, 7); draw(); }); return x; };
        const title = h('button', { class: 'mcal-title', title: 'Go to today' }, first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }));
        keepFocusOnClick(title);
        title.addEventListener('click', () => call('onChange', today));
        head.replaceChildren(title, h('span', { class: 'mcal-navs' }, nav(-1, 'chevron-left'), nav(1, 'chevron-right')));
        const cells = [];
        for (let i = 0; i < 7; i++) cells.push(h('span', { class: 'mcal-dow' }, new Date(2024, 0, 7 + ws + i).toLocaleDateString(undefined, { weekday: 'narrow' })));
        for (let i = 0; i < 42; i++) {
          const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
          const k = iso(day);
          const c = h('button', { class: 'mcal-day' + (day.getMonth() !== m - 1 ? ' out' : '') + (k === today ? ' today' : '') + (k === d.value ? ' on' : '') + (d.range?.includes(k) ? ' rng' : '') + (marks.has(k) ? ' mark' : ''), title: day.toLocaleDateString(undefined, { dateStyle: 'full' }) }, String(day.getDate()));
          keepFocusOnClick(c);
          c.addEventListener('click', () => call('onChange', k));
          cells.push(c);
        }
        grid.replaceChildren(...cells);
        b.last = JSON.stringify([shown, d.value, d.marks, d.range, d.weekStart]);
      };
      shown = (f.month || f.value || iso(new Date())).slice(0, 7);
      draw();
      b.el = stack(f, h('div', { class: 'mcal' }, head, grid));
      b.update = d => {
        if (d.value && d.value.slice(0, 7) !== (b.prevValue || '').slice(0, 7)) shown = (d.month || d.value).slice(0, 7);
        b.prevValue = d.value;
        if (JSON.stringify([shown, d.value, d.marks, d.range, d.weekStart]) !== b.last) draw();
      };
      b.prevValue = f.value;
      break;
    }
    case 'progress': {
      const bar = h('span', { class: 'prog-bar' }, h('i'));
      const out = h('span', { class: 'insp-value' });
      const set = d => { bar.firstChild.style.width = Math.max(0, Math.min(1, d.value || 0)) * 100 + '%'; bar.classList.toggle('done', (d.value || 0) >= 1); out.textContent = d.text ?? Math.round((d.value || 0) * 100) + '%'; };
      set(f);
      b.el = h('div', { class: 'insp-stack' }, h('div', { class: 'insp-top' }, label(f.label), out), bar);
      b.update = set;
      break;
    }
    case 'note': {
      const p = h('p', { class: 'insp-note' }, f.text);
      b.el = p;
      b.update = d => { p.textContent = d.text; };
      break;
    }
    default:
      b.el = h('div', { class: 'insp-note' }, `Unknown field “${f.type}”`);
  }
  return b;
}

function toHex(c) {
  if (!c) return '#000000';
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + [...c.slice(1)].map(x => x + x).join('');
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
  if (m) return '#' + [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, '0')).join('');
  return '#000000';
}
export { toHex };
