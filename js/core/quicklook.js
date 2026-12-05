// Quick Look: Space on a selection shows a floating preview card (not a window) over the
// workspace. Space or Esc closes it, ←/→ step through the selection, "Open with ‹App›" opens it.
// Triggered from js/main.js (the focused window's `selectedNodes()`, or the desktop selection).
import { h, formatBytes, formatDate } from './util.js';
import { icon } from './icons.js';
import { appIcon } from './appicons.js';
import { vfs, KIND_LABEL } from './vfs.js';
import { apps, appForNode } from './apps.js';
import { wm } from './wm.js';
import * as F from '../apps/files.js';
import { readSet } from './windowsets.js';
import { readNotice } from './notify.js';

let el = null, ids = [], idx = 0, prevFocus = null;

export const quickLook = {
  open(list, start = 0) {
    ids = [].concat(list).filter(id => vfs.get(id));
    if (!ids.length) return false;
    idx = Math.max(0, Math.min(start, ids.length - 1));
    prevFocus = document.activeElement;
    build();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return true;
  },
  close,
  isOpen: () => !!el,
  toggle(list, start) { if (el) close(); else quickLook.open(list, start); },
};

function close() {
  if (!el) return;
  const old = el;
  el = null;
  old.classList.remove('show');
  setTimeout(() => old.remove(), 200);
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('pointerdown', onDown, true);
  try { prevFocus?.focus?.({ preventScroll: true }); } catch { /* gone */ }
}

function onKey(e) {
  if (e.key === 'Escape' || (e.key === ' ' && !e.target.closest?.('input, textarea, [contenteditable]'))) { e.preventDefault(); e.stopPropagation(); close(); return; }
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); step(1); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); step(-1); }
  else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); openIt(); }
}
function onDown(e) { if (el && !el.querySelector('.ql-card').contains(e.target)) close(); }
function step(d) { if (ids.length < 2) return; idx = (idx + d + ids.length) % ids.length; build(); }
function openIt() { const n = vfs.get(ids[idx]); close(); if (n) wm.openNode(n); }

function build() {
  const n = vfs.get(ids[idx]);
  if (!n) return close();
  const appId = n.kind === 'link' ? 'browser' : appForNode(n);
  const app = apps[appId];
  const p = vfs.props(n);
  const nav = ids.length > 1 ? h('div', { class: 'ql-nav' },
    h('button', { class: 'ql-ib', title: 'Previous (←)', 'aria-label': 'Previous', onclick: () => step(-1) }, icon('chevron-left', 16)),
    h('span', null, `${idx + 1} of ${ids.length}`),
    h('button', { class: 'ql-ib', title: 'Next (→)', 'aria-label': 'Next', onclick: () => step(1) }, icon('chevron-right', 16))) : null;
  const card = h('div', { class: 'ql-card', role: 'dialog', 'aria-label': `Quick Look: ${n.name}` },
    h('header', { class: 'ql-head' },
      h('button', { class: 'ql-ib', title: 'Close (Space)', 'aria-label': 'Close', onclick: close }, icon('x', 15)),
      h('div', { class: 'ql-title' }, h('strong', null, n.name), h('small', null, [p.kindLabel || KIND_LABEL[n.kind] || n.kind, n.type === 'file' && !n.virtual ? formatBytes(vfs.size(n.id)) : null, n.modified ? formatDate(n.modified) : null].filter(Boolean).join(' · '))),
      nav),
    h('div', { class: 'ql-body' }, content(n, p)),
    h('footer', { class: 'ql-foot' },
      h('span', { class: 'ql-hint' }, 'Space or Esc closes'),
      app ? h('button', { class: 'btn primary', onclick: openIt }, h('span', { class: 'ql-appic' }, appIcon(app, 18)), `Open with ${app.name}`) : null));
  if (!el) {
    el = h('div', { class: 'ql-layer' });
    document.getElementById('screen').append(el);
    requestAnimationFrame(() => el?.classList.add('show'));
  }
  el.replaceChildren(card);
}

const safe = fn => { try { return fn(); } catch (e) { console.error(e); return null; } };

function rowsOf(n, p) {
  const skip = new Set(['id', 'name', 'type', 'kind', 'kindlabel', 'ext', 'size', 'created', 'modified', 'path', 'tags', 'x', 'y']);
  return Object.entries(p).filter(([k, v]) => !skip.has(k.toLowerCase()) && v != null && v !== '' && (Array.isArray(v) ? v.length : typeof v !== 'object'))
    .slice(0, 14).map(([k, v]) => [vfs.propInfo(k, v).label, (F.formatProp && safe(() => F.formatProp(k, v))) || (Array.isArray(v) ? v.join(', ') : String(v))]);
}
const table = rows => (rows.length ? h('dl', { class: 'ql-rows' }, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])) : null);

function sanitized(html) {
  const t = document.createElement('template');
  t.innerHTML = String(html || '');
  t.content.querySelectorAll('script, iframe, object, embed, style, link').forEach(x => x.remove());
  t.content.querySelectorAll('*').forEach(x => [...x.attributes].forEach(a => { if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) x.removeAttribute(a.name); }));
  return t.content;
}

function content(n, p) {
  const big = (ic, caption) => h('div', { class: 'ql-icon' }, icon(ic, 72, 1.2), caption ? h('p', null, caption) : null);
  if (n.type === 'dir') {
    const kids = vfs.list(n.id);
    return h('div', { class: 'ql-dir' }, big(vfs.isSmart(n) ? 'search' : 'folder', `${kids.length} item${kids.length === 1 ? '' : 's'}${vfs.isSmart(n) ? ' · ' + n.meta.query : ''}`),
      h('ul', null, kids.slice(0, 12).map(k => h('li', null, icon(k.type === 'dir' ? 'folder' : vfs.kindInfo(k.kind)?.icon || 'file', 14), k.name)), kids.length > 12 ? h('li', { class: 'more' }, `and ${kids.length - 12} more`) : null));
  }
  if (n.kind === 'image' || (n.thumb && n.kind !== 'video')) {
    const src = vfs.imageURL(n);
    if (src) return h('div', { class: 'ql-media' }, h('img', { src, alt: n.name }));
    vfs.blobURL(n.id).then(() => el && vfs.get(ids[idx])?.id === n.id && build());
    return big('image', 'Loading…');
  }
  if (n.kind === 'pdf') {
    const src = vfs.fileURL(n);
    if (src) return h('iframe', { class: 'ql-frame', src, title: n.name });
    vfs.blobURL(n.id).then(() => el && vfs.get(ids[idx])?.id === n.id && build());
    return big('file-text', 'Loading…');
  }
  if (n.kind === 'video' || n.kind === 'audio') {
    const src = !n.virtual && (n.src || n.blob) ? vfs.fileURL(n) : '';
    if (src) return h('div', { class: 'ql-media' }, h(n.kind, { src, controls: true, autoplay: false }));
    return h('div', null, big(n.kind === 'video' ? 'video' : 'mic'), table(rowsOf(n, p)));
  }
  if (n.kind === 'doc') return h('div', { class: 'ql-doc' }, sanitized(n.content));
  if (n.kind === 'link') return h('div', null, big('link', n.url), table(rowsOf(n, p)));
  if (n.kind === 'windowset') {
    const d = readSet(n);
    return h('div', { class: 'ql-dir' }, big('layers', d ? `${d.windows.length} windows` : 'Unreadable'),
      d ? h('ul', null, d.windows.map(w => h('li', null, apps[w.app] ? appIcon(apps[w.app], 16) : icon('grid', 14), w.title || apps[w.app]?.name || w.app, w.color ? h('i', { class: 'dot', style: { '--gc': w.color } }) : null))) : null);
  }
  if (n.kind === 'notice') {
    const d = readNotice(n) || {};
    return h('div', { class: 'ql-notice' }, h('div', { class: 'ql-notice-app' }, apps[d.app] ? appIcon(apps[d.app], 40) : icon('bell', 32)),
      h('h2', null, d.title || n.name), d.body ? h('p', null, d.body) : null, h('small', null, d.t ? formatDate(d.t) : ''));
  }
  const card = !n.virtual && F.cardFor ? safe(() => F.cardFor(n)) : null;
  if (card?.rows?.length) return h('div', null, h('div', { class: 'ql-icon' }, icon(card.preview?.icon || 'file', 56, 1.2), card.preview?.caption ? h('p', null, card.preview.caption) : null), table(card.rows.map(r => [r[0], String(r[1] ?? '')])));
  if (n.virtual) return h('div', null, n.thumb ? h('div', { class: 'ql-media small' }, h('img', { src: n.thumb, alt: '' })) : big(n.icon || vfs.kindInfo(n.kind)?.icon || 'file'), n.text ? h('p', { class: 'ql-cap' }, n.text.slice(0, 400)) : null, table(rowsOf(n, p)));
  if (typeof n.content === 'string' && n.content && !/^data:/.test(n.content)) return h('pre', { class: 'ql-text' }, n.content.slice(0, 20000));
  return h('div', null, big(vfs.kindInfo(n.kind)?.icon || 'file'), table(rowsOf(n, p)));
}
