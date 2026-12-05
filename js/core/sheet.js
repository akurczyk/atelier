// Sheets: dialogs that slide down from a window's title bar and block only that window.
import { h } from './util.js';

export function openSheet(win, { title, message, content, buttons, width } = {}) {
  return new Promise(resolve => {
    const layer = win.sheetLayer;
    layer._close?.(undefined);
    const btnDefs = buttons || [{ label: 'OK', primary: true, value: true }];
    const cancelDef = btnDefs.find(b => b.cancel) || null;
    const body = h('div', { class: 'sheet-body' });
    if (content) body.append(typeof content === 'function' ? content() : content);
    let primary = null;
    const btns = btnDefs.map(b => {
      const el = h('button', { class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : '') }, b.label);
      el.addEventListener('click', () => done(typeof b.value === 'function' ? b.value() : b.value));
      if (b.primary) primary = el;
      return el;
    });
    const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', style: width ? { width: width + 'px' } : null },
      title ? h('h3', { class: 'sheet-title' }, title) : null,
      message ? h('p', { class: 'sheet-msg' }, message) : null,
      body,
      h('div', { class: 'sheet-actions' }, btns));
    layer.replaceChildren(sheet);
    win.el.classList.add('has-sheet');
    requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add('open')));
    sheet.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); done(cancelDef ? cancelDef.value : null); }
      else if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'BUTTON' && primary) { e.preventDefault(); primary.click(); }
    });
    function done(v) {
      if (layer._close !== done) return;
      layer._close = null;
      layer.classList.remove('open');
      win.el.classList.remove('has-sheet');
      setTimeout(() => { if (!layer._close) layer.replaceChildren(); }, 320);
      resolve(v);
    }
    layer._close = done;
    setTimeout(() => {
      const f = sheet.querySelector('input:not([type=range]), textarea') || primary;
      f?.focus();
      if (f?.select) f.select();
    }, 80);
  });
}

export function prompt(win, { title, message, label, value = '', ok = 'OK', placeholder = '' }) {
  const input = h('input', { class: 'field field-full', type: 'text', value, placeholder, spellcheck: false, 'aria-label': label || title });
  return openSheet(win, {
    title, message, content: input,
    buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: ok, primary: true, value: () => input.value.trim() || null }],
  });
}

export function confirm(win, { title, message, ok = 'OK', danger = false }) {
  return openSheet(win, {
    title, message,
    buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: ok, primary: true, danger, value: true }],
  }).then(Boolean);
}
