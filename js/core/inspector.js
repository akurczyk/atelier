// Declarative form renderer used by the system inspector, Settings and sheets.
// Apps never build inspector DOM: they return a description
//   { scope?, sections: [{ title, action?, collapsed?, fields: [{ type, id, label, value, ... }] }], empty? }
// Sections marked `collapsed: true` are disclosure sections: closed until opened;
// the open/closed state is remembered per scope (app) and section title.
// Field types: text, textarea, number, slider, color, toggle, select, segmented,
//              buttons, list, info, preview, tags, gallery, note,
//              date, time, calendar (month navigator), progress.
// List items may carry { avatar: {text, color}, badge, strong, menu, drop: { accepts, onDrop } } besides icon/color/sub; a list with
// `multi: true, onSelectMany(ids, e)` supports Mod-click (toggle) and Shift-click (range) selection.
// If a structural change rebuilds the form while a text field has focus, the focus
// (and caret) moves to the rebuilt field with the same id, so search-as-you-type works.
// Re-rendering with the same structure only updates values (keeps focus & drag state).
import { h, modDown } from './util.js';
import { showMenu } from './popover.js';
import { icon } from './icons.js';
import { dnd } from './dnd.js';
import { load, save } from './storage.js';

const openState = load('inspector-open', {});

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
  (desc.sections || []).forEach((s, si) => {
    if (!s) return;
    // each titled section is a labelled region (a landmark for screen readers) with a heading
    const hid = s.title ? `insp-${key || 'k'}-${si}`.replace(/[^\w-]/g, '') : null;
    const sec = h('section', { class: 'insp-section', dataset: { title: s.title || '' }, 'aria-labelledby': hid });
    if (s.title && s.collapsed) {
      const k = (desc.scope || key) + '/' + s.title;
      const isOpen = !!openState[k];
      sec.classList.add('collapsible');
      sec.classList.toggle('open', isOpen);
      const head = h('button', { class: 'insp-sh insp-disclosure', 'aria-expanded': String(isOpen), 'aria-controls': hid + '-f' }, icon('chevron-right', 13, 2.2), h('span', { id: hid }, s.title));
      head.addEventListener('mousedown', e => e.preventDefault());
      head.addEventListener('click', () => {
        const now = !sec.classList.contains('open');
        sec.classList.toggle('open', now);
        head.setAttribute('aria-expanded', String(now));
        openState[k] = now;
        save('inspector-open', openState);
      });
      sec.append(h('div', { role: 'heading', 'aria-level': '2', class: 'insp-hwrap' }, head));
    } else if (s.title) {
      sec.append(h('header', { class: 'insp-sh' }, h('h2', { id: hid, class: 'insp-h' }, s.title),
        s.action ? h('button', { title: s.action.title || '', 'aria-label': s.action.title || 'Add', onclick: () => s.action.action() }, icon(s.action.icon || 'plus', 15)) : null));
    }
    const box = h('div', { class: 'insp-fields', id: hid ? hid + '-f' : null });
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
/** The visible label also names the control for assistive tech. */
function named(f, control) {
  if (!f.label || !control) return control;
  const c = control.matches?.('input, select, textarea, [role=switch]') ? control : control.querySelector?.('input, select, textarea');
  if (c && !c.hasAttribute('aria-label')) c.setAttribute('aria-label', f.label);
  else if (!c && control.matches?.('.seg, .btnrow, .tags, .color-row, .gallery') && !control.hasAttribute('aria-label')) { control.setAttribute('role', 'group'); control.setAttribute('aria-label', f.label); }
  return control;
}
const row = (f, control) => h('div', { class: 'insp-row' }, label(f.label), named(f, control));
const stack = (f, control) => h('div', { class: 'insp-stack' }, f.label ? label(f.label) : null, named(f, control));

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
      const custom = h('input', { type: 'color', value: toHex(f.value), 'aria-label': 'Custom color' });
      // custom: false — only the swatches (colour tags use the one palette, js/core/colors.js)
      const customWrap = f.custom === false ? null : h('span', { class: 'color-custom', title: 'Custom color' }, custom);
      const sw = swatches.map(c => {
        const s = h('button', { class: 'swatch', style: { '--c': c }, title: c, 'aria-label': 'Color ' + c, onclick: () => { call('onChange', c); mark(c); } });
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
        if (!v) { sw.forEach(s => s.classList.remove('active')); customWrap?.classList.remove('active'); return; }
        const hx = toHex(v).toLowerCase();
        let found = false;
        sw.forEach((s, i) => { const on = swatches[i].toLowerCase() === hx; s.classList.toggle('active', on); found ||= on; });
        customWrap?.classList.toggle('active', !found);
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
        const bt = h('button', { title: o.title || o.label || '', 'aria-label': o.title || o.label || null, 'aria-pressed': 'false' }, o.icon ? icon(o.icon, 16) : null, o.icon && !f.iconsOnly ? o.label : (!o.icon ? o.label : null));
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
        const bt = h('button', { class: 'ib' + (x.primary ? ' primary' : '') + (x.danger ? ' danger' : ''), title: x.title || x.label || '', 'aria-label': !x.label ? (x.title || null) : null, disabled: !!x.disabled },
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
          const s = h('span', { title: a.title || '', role: 'button', tabindex: '-1', 'aria-label': a.title || a.icon }, icon(a.icon, 14));
          s.addEventListener('click', e => { e.stopPropagation(); b.def.items[i]?.actions?.[ai]?.action?.(); });
          s.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); s.click(); } });
          return s;
        });
        const el = h('button', { class: 'li' + (it.avatar ? ' has-av' : ''), role: 'option', 'aria-selected': 'false', tabindex: i === 0 ? '0' : '-1', 'aria-label': [it.label, it.sub].filter(Boolean).join(', ') },
          lead ? h('span', { class: 'li-ic' }, lead) : null,
          h('span', { class: 'li-tx' },
            h('span', { class: 'li-lb', style: it.labelStyle || null }, it.label),
            it.sub ? h('span', { class: 'li-sb' }, it.sub) : null),
          badge,
          acts.length ? h('span', { class: 'li-acts' }, acts) : null);
        if (!f.focusable) keepFocusOnClick(el);
        el.addEventListener('click', e => {
          const d = b.def, cur = d.items[i];
          // multi: Mod-click toggles an item, Shift-click selects a range → onSelectMany(ids, e)
          if (d.multi && d.onSelectMany && cur && (modDown(e) || e.shiftKey)) {
            const ids = d.items.map(x => x.id ?? x.label);
            const on = new Set(d.items.filter(x => x.active).map(x => x.id ?? x.label));
            const id = ids[i];
            if (e.shiftKey && b.anchor != null && ids.includes(b.anchor)) {
              const a = ids.indexOf(b.anchor);
              ids.slice(Math.min(a, i), Math.max(a, i) + 1).forEach(x => on.add(x));
            } else { on.has(id) ? on.delete(id) : on.add(id); b.anchor = id; }
            d.onSelectMany([...on], e);
            return;
          }
          b.anchor = cur ? (cur.id ?? cur.label) : null;
          cur?.action ? cur.action(e) : d.onSelect?.(cur, e);
        });
        // drop target: item.drop = { accepts(payload) → bool, onDrop(payload, info) } (e.g. a mailbox, an album)
        if (it.drop) dnd.register(el, {
          accepts: p => !!b.def.items[i]?.drop?.accepts?.(p),
          onDrop: (p, info) => b.def.items[i]?.drop?.onDrop?.(p, info),
        });
        // per-item right-click menu: item.menu = [menu items] or () => [menu items]
        el.addEventListener('contextmenu', e => {
          const it = b.def.items[i];
          const m = typeof it?.menu === 'function' ? it.menu(e) : it?.menu;
          if (!m?.length) return;
          e.preventDefault();
          showMenu({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY, width: 0, height: 0 }, m);
        });
        return el;
      });
      const mark = d => els.forEach((el, i) => {
        if (i === 0 && !els.some(x => x === document.activeElement)) {
          // the Tab stop follows the (first) active item
          const a = Math.max(0, d.items.findIndex(x => x?.active));
          els.forEach((x, k) => { x.tabIndex = k === a ? 0 : -1; });
        }
        const it = d.items[i] || {};
        el.classList.toggle('on', !!it.active);
        el.setAttribute('aria-selected', String(!!it.active));

        el.classList.toggle('strong', !!it.strong);
        const bd = el.querySelector('.li-badge');
        bd.textContent = it.badge ?? '';
        bd.hidden = it.badge == null || it.badge === '' || it.badge === 0;
      });
      mark(f);
      // one Tab stop per list; arrows move between items (roving tabindex), Home/End, Shift+F10 = menu
      const box = h('div', { class: 'ilist', role: 'listbox', 'aria-label': f.label || f.ariaLabel || 'List', 'aria-multiselectable': f.multi ? 'true' : null, style: f.maxRows ? { maxHeight: f.maxRows * 34 + 'px', overflowY: 'auto', overscrollBehavior: 'contain' } : null }, els.length ? els : h('div', { class: 'ilist-empty' }, f.empty || 'Nothing here'));
      box.addEventListener('keydown', e => {
        const i = els.indexOf(e.target.closest?.('.li'));
        if (i < 0) return;
        const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: els.length - 1 }[e.key];
        if (to != null) {
          e.preventDefault();
          const n = Math.max(0, Math.min(els.length - 1, to));
          els.forEach(x => { x.tabIndex = -1; });
          els[n].tabIndex = 0;
          els[n].focus();
          els[n].scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'ArrowRight' && els[i].querySelector('.li-acts [role=button]')) {
          e.preventDefault(); els[i].querySelector('.li-acts [role=button]').focus();
        }
      });
      box.addEventListener('keydown', e => {
        if (e.key === 'ArrowLeft' && e.target.closest?.('.li-acts')) { e.preventDefault(); e.target.closest('.li').focus(); }
      }, true);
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
        const d = h('button', { class: 'tag-dot', style: { '--c': o.color }, title: o.name, 'aria-label': o.name, 'aria-pressed': 'false' }, icon('check', 13, 3));
        keepFocusOnClick(d);
        d.addEventListener('click', () => {
          const cur = new Set(b.def.value || []);
          cur.has(o.id) ? cur.delete(o.id) : cur.add(o.id);
          call('onChange', [...cur]);
        });
        return d;
      });
      const mark = d => dots.forEach((el, i) => { const on = (d.value || []).includes(opts[i].id); el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on)); });
      mark(f);
      b.el = stack(f, h('div', { class: 'tags' }, dots));
      b.update = mark;
      break;
    }
    case 'gallery': {
      const items = (f.options || []).map(o => {
        const el = h('button', { class: 'gal-item', title: o.label, 'aria-pressed': 'false' }, h('div', { class: 'gal-sw', style: { background: o.css } }), o.label);
        keepFocusOnClick(el);
        el.addEventListener('click', () => { mark(o.value); call('onChange', o.value); });
        return el;
      });
      const mark = v => items.forEach((el, i) => { const on = f.options[i].value === v; el.classList.toggle('on', on); el.setAttribute('aria-pressed', String(on)); });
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
