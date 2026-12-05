// DOM + misc helpers
const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'contentEditable', 'tabIndex', 'spellcheck', 'readOnly', 'draggable', 'hidden', 'title']);

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') {
        if (typeof v === 'string') el.setAttribute('style', v);
        else for (const [sk, sv] of Object.entries(v)) {
          if (sv == null) continue;
          if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv;
        }
      }
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (PROPS.has(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const uid = (p = 'id') => p + '-' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function rafThrottle(fn) {
  let queued = false, args;
  return (...a) => {
    args = a;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(...args); });
  };
}

export function formatBytes(n) {
  if (n < 1024) return `${n} bytes`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

export function formatDate(t) {
  try { return new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); }
  catch { return new Date(t).toString(); }
}

export function stripHtml(html) {
  const d = document.createElement('div');
  d.innerHTML = html;
  return d.innerText || d.textContent || '';
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---- keyboard shortcuts ----------------------------------------------------
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modDown = e => (isMac ? e.metaKey : e.ctrlKey);

const KEY_GLYPHS = {
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Backspace: isMac ? '⌫' : 'Backspace',
  Delete: isMac ? '⌦' : 'Del', Enter: isMac ? '↩' : 'Enter', Escape: 'Esc',
};
export function fmtShortcut(s) {
  if (!s) return '';
  const parts = s.split('+');
  const key = parts.pop();
  const mods = parts.map(m => isMac
    ? ({ Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }[m] || m)
    : ({ Mod: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift' }[m] || m));
  const k = KEY_GLYPHS[key] || (key.length === 1 ? key.toUpperCase() : key);
  return isMac ? mods.join('') + k : [...new Set(mods), k].join('+');
}

const CODE_FOR = { '=': 'Equal', '-': 'Minus', '[': 'BracketLeft', ']': 'BracketRight', ',': 'Comma', '.': 'Period', '/': 'Slash', '0': 'Digit0' };
export function matchShortcut(e, s) {
  const parts = s.split('+');
  const key = parts.pop();
  const need = { Mod: false, Ctrl: false, Alt: false, Shift: false };
  for (const p of parts) need[p] = true;
  const wantCtrl = need.Ctrl || (!isMac && need.Mod);
  const wantMeta = isMac && need.Mod;
  if (e.ctrlKey !== wantCtrl || e.metaKey !== wantMeta || e.altKey !== need.Alt || e.shiftKey !== need.Shift) return false;
  if (key.length === 1) {
    if (/[a-z]/i.test(key)) return e.code === 'Key' + key.toUpperCase();
    if (/[0-9]/.test(key)) return e.code === 'Digit' + key;
    return e.code === CODE_FOR[key] || e.key === key;
  }
  return e.key === key;
}

export function isEditable(el) {
  if (!el) return false;
  const t = el.tagName;
  return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || el.isContentEditable;
}

let toastEl, toastT;
/** A short notice at the bottom of the screen. `undo`: a function → the toast offers Undo. */
export function toast(msg, { undo } = {}) {
  if (!toastEl) { toastEl = h('div', { class: 'toast' }); document.getElementById('screen').append(toastEl); }
  toastEl.replaceChildren(h('span', null, msg));
  if (undo) {
    const b = h('button', { class: 'toast-undo' }, 'Undo');
    b.addEventListener('click', () => { toastEl.classList.remove('show'); undo(); });
    toastEl.append(b);
  }
  toastEl.classList.toggle('has-action', !!undo);
  requestAnimationFrame(() => toastEl.classList.add('show'));
  clearTimeout(toastT);
  toastT = setTimeout(() => toastEl.classList.remove('show'), undo ? 5000 : 1800);
}
