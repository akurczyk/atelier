// Launcher (bottom-left hot corner): search apps, windows, files, settings, calculator.
// Empty query → a grid of all apps (A–Z by name); typing → sectioned result list.
// In "drop mode" (opened while dragging) it delivers the object to a window instead (list only).
import { h, toast } from './util.js';
import { icon } from './icons.js';
import { wm } from './wm.js';
import { apps } from './apps.js';
import { appIcon } from './appicons.js';
import { vfs, KIND_LABEL, isStructured } from './vfs.js';
import { settings } from './settings.js';
import { dnd } from './dnd.js';
import { tryCalc } from './mathparse.js';
import { payloadIcon, payloadLabel, fileToPayload, KIND_ICON } from './payload.js';
import { closePopover } from './popover.js';

let el, input, results, grid, body, chip, isOpen = false, items = [], sel = 0, payload = null, lastFocus = null;
let mode = null; // 'grid' | 'list'
let dragEndedAt = 0;

const SETTINGS = [
  { label: 'Dark Mode', keys: 'theme appearance night', icon: 'moon', run: () => settings.set('theme', 'dark') },
  { label: 'Light Mode', keys: 'theme appearance day', icon: 'sun', run: () => settings.set('theme', 'light') },
  { label: 'Wallpaper', keys: 'background desktop picture', icon: 'image', section: 'wallpaper' },
  { label: 'Accent Color', keys: 'color highlight theme', icon: 'palette', section: 'appearance' },
  { label: 'Text Size', keys: 'font size scale typography', icon: 'type', section: 'appearance' },
  { label: 'Gap Around Windows', keys: 'gap margin spacing layout', icon: 'grid', section: 'layout' },
  { label: 'Panel Translucency', keys: 'blur transparency glass panel', icon: 'layers', section: 'layout' },
  { label: 'Screen Corner Radius', keys: 'rounded corners display', icon: 'monitor', section: 'layout' },
  { label: 'Hot Corner Delay', keys: 'dwell hot corners launcher overview', icon: 'clock', section: 'corners' },
  { label: 'Reduce Motion', keys: 'animation accessibility', icon: 'sparkle', section: 'appearance' },
  { label: 'Welcome Document at Startup', keys: 'startup welcome pdf intro guide login launch', icon: 'file-text', section: 'startup' },
];

export const launcher = {
  init(root) {
    el = root;
    input = h('input', { type: 'text', placeholder: 'Search apps, windows, files, settings — or calculate', spellcheck: false, 'aria-label': 'Launcher search', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-autocomplete': 'list' });
    results = h('div', { class: 'l-results', role: 'listbox', id: 'l-results', 'aria-label': 'Results' });
    grid = h('div', { class: 'l-grid', role: 'listbox', id: 'l-grid', 'aria-label': 'Applications' });
    body = h('div', { class: 'l-body' }, grid, results);
    chip = h('div', { class: 'l-chip' });
    const card = h('div', { class: 'l-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Launcher' },
      h('div', { class: 'l-search' }, icon('search', 22), input),
      chip, body);
    // Keep the caret in the search field no matter where the card is clicked.
    card.addEventListener('pointerdown', e => { if (e.target !== input) e.preventDefault(); });
    const scrim = h('div', { class: 'l-scrim' });
    // Only a deliberate press closes; never a drag that happens to end over the scrim.
    scrim.addEventListener('pointerdown', () => { if (!dnd.active) this.close(); });
    el.append(scrim, card);
    input.addEventListener('input', () => { sel = 0; render(); });
    input.addEventListener('keydown', onKey);
  },
  open({ payload: p = null } = {}) {
    closePopover();
    if (document.body.classList.contains('overview-open')) import('./overview.js').then(m => m.overview.close());
    payload = p || null;
    lastFocus = document.activeElement;
    if (!isOpen) {
      isOpen = true;
      el.hidden = false;
      input.value = '';
      mode = null; // no grid⇄list morph on the opening frame
      requestAnimationFrame(() => el.classList.add('open'));
    }
    el.classList.toggle('drop-mode', !!payload);
    input.placeholder = payload ? 'Type a window name…' : 'Search apps, windows, files, settings — or calculate';
    if (payload) chip.replaceChildren(h('span', { class: 'gi' }, payloadIcon(payload)), h('span', null, 'Deliver ', h('b', null, payloadLabel(payload)), ' to…'));
    sel = 0;
    render();
    setTimeout(() => input.focus(), 20);
  },
  close() {
    if (!isOpen) return;
    isOpen = false;
    el.classList.remove('open');
    setTimeout(() => { if (!isOpen) el.hidden = true; }, 200);
    payload = null;
    if (lastFocus?.isConnected && lastFocus !== document.body) lastFocus.focus?.({ preventScroll: true });
  },
  toggle(o) { isOpen ? this.close() : this.open(o); },
  isOpen: () => isOpen,
};

function gridCols() {
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length;
  return Math.max(1, cols || 1);
}

function gridMove(key) {
  const n = items.length, cols = gridCols();
  const rows = Math.ceil(n / cols), row = Math.floor(sel / cols), col = sel % cols;
  if (key === 'ArrowRight') return (sel + 1) % n;
  if (key === 'ArrowLeft') return (sel - 1 + n) % n;
  if (key === 'ArrowDown') {
    if (row < rows - 1) return Math.min(sel + cols, n - 1); // partial last row → its last item
    return col;                                             // wrap to the top of the column
  }
  // ArrowUp
  if (row > 0) return sel - cols;
  const last = (rows - 1) * cols + col;                     // wrap to the bottom of the column
  return last < n ? last : Math.max(0, last - cols);
}

function onKey(e) {
  if (mode === 'grid' && /^Arrow(Up|Down|Left|Right)$/.test(e.key)) {
    e.preventDefault();
    if (!items.length) return;
    sel = gridMove(e.key);
    markSel(true);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!items.length) return;
    sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    markSel(true);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const it = items[sel];
    if (it) run(it);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    launcher.close();
  }
}

function score(text, q) {
  if (!q) return 1;
  const t = text.toLowerCase();
  if (t.startsWith(q)) return 100 - t.length * 0.05;
  if (t.includes(' ' + q) || t.includes('/' + q)) return 70;
  if (t.includes(q)) return 50;
  let i = 0;
  for (const c of t) if (c === q[i]) i++;
  return i === q.length ? 15 : 0;
}

function search(raw) {
  const q = raw.trim().toLowerCase();
  const out = [];
  const push = (section, list, limit = 6) => {
    const ranked = list.map(x => ({ ...x, section, s: Math.max(score(x.label, q) + 5, score(x.match || x.label, q)) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, limit);
    out.push(...ranked);
  };
  const winItems = () => wm.list().sort((a, b) => b.z - a.z).map(w => (
    { kind: 'window', label: w.title, match: w.title + ' ' + w.app.name, sub: `Window · ${w.app.name}`, icon: w.app.icon, app: w.app, color: w.color || undefined, win: w }));

  if (payload) {
    push('Windows', winItems(), 12);
    out.push({ kind: 'newwin', section: 'Open', label: `Open ${payloadLabel(payload)} in a new window`, sub: 'Opens with the matching app', icon: 'plus' });
    return out;
  }
  const fileItem = n => ({ kind: 'file', label: n.name, sub: `${KIND_LABEL[n.kind] || 'File'} · ${vfs.pathOf(n.parent) || '/'}`, icon: n.icon || KIND_ICON[n.kind], node: n, app: n.appIcon ? apps[n.appIcon] : undefined });
  if (q && isStructured(raw)) {
    // a property query (tag:red, kind:pdf, album:Lisbon…): files only, in the vfs's order
    out.push(...vfs.query(raw, { limit: 12 }).filter(n => !n.mountRoot).map(n => ({ ...fileItem(n), section: 'Files', s: 200 })));
    return out;
  }
  const calc = tryCalc(raw);
  if (calc != null) out.push({ kind: 'calc', section: 'Calculator', label: calc, sub: raw.trim() + ' =', icon: 'calculator', hint: 'Copy' });
  push('Apps', Object.values(apps).map(a => ({ kind: 'app', label: a.name, match: a.name + ' ' + (a.keywords || ''), sub: a.description || 'Application', icon: a.icon, app: a })), q ? 4 : 8);
  push('Windows', winItems(), q ? 6 : 5);
  if (q) {
    push('Files', vfs.all().map(fileItem), 8);
    push('Settings', SETTINGS.map(s => ({ kind: 'setting', label: s.label, match: s.label + ' ' + s.keys, sub: 'System Settings', icon: s.icon, setting: s })), 4);
    const looksUrl = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(raw.trim());
    out.push({ kind: 'web', section: 'Web', label: looksUrl ? `Open ${raw.trim()}` : `Search Wikipedia for “${raw.trim()}”`, sub: 'Browser', icon: 'globe', url: looksUrl ? raw.trim() : `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(raw.trim())}` });
  }
  return out;
}

function orderSections(list) {
  const best = new Map();
  list.forEach((it, i) => { if (!best.has(it.section)) best.set(it.section, { s: it.s ?? 0, i }); });
  const rank = sec => (sec === 'Calculator' ? -1e9 : sec === 'Web' ? 1e9 : -(best.get(sec).s) * 1000 + best.get(sec).i);
  return [...list].sort((a, b) => rank(a.section) - rank(b.section) || 0);
}

function gridApps() {
  return Object.values(apps).sort((a, b) => a.name.localeCompare(b.name));
}

function render() {
  const next = !payload && !input.value.trim() ? 'grid' : 'list';
  const prev = mode;
  const from = prev && prev !== next && isOpen ? body.getBoundingClientRect().height : null;
  mode = next;
  el.classList.toggle('grid-mode', next === 'grid');
  if (next === 'grid') renderGrid(); else renderList();
  if (from != null) animateSwitch(from);
}

// Smoothly morph the body height and fade in the new content when switching grid ⇄ list.
function animateSwitch(from) {
  const dur = parseFloat(getComputedStyle(el).getPropertyValue('--dur-slow')) || 0;
  if (!dur || !body.animate) return;
  body.getAnimations().forEach(a => a.cancel());
  const to = body.getBoundingClientRect().height;
  const ease = getComputedStyle(el).getPropertyValue('--ease-out').trim() || 'ease-out';
  if (Math.abs(to - from) > 1) body.animate([{ height: from + 'px' }, { height: to + 'px' }], { duration: dur, easing: ease });
  const content = mode === 'grid' ? grid : results;
  content.animate([{ opacity: 0, transform: mode === 'grid' ? 'scale(.985)' : 'translateY(-4px)' }, { opacity: 1, transform: 'none' }],
    { duration: dur, easing: ease });
}

function renderGrid() {
  results.replaceChildren();
  items = gridApps().map(a => ({ kind: 'app', label: a.name, app: a }));
  sel = Math.min(sel, Math.max(0, items.length - 1));
  grid.replaceChildren(...items.map((it, i) => {
    const tile = h('div', { class: 'l-tile', role: 'option', title: it.app.description || it.label, dataset: { i } },
      h('span', { class: 'lt-icon' }, appIcon(it.app, 60)),
      h('span', { class: 'lt-label' }, it.label));
    tile.addEventListener('pointermove', () => { if (sel !== i) { sel = i; markSel(false); } });
    tile.addEventListener('click', () => { if (performance.now() - dragEndedAt > 250) run(it); });
    // Tiles are drag sources (e.g. drop onto the Dock to pin). Clicks still open: dnd only
    // starts after a small move threshold; a click right after a drag is ignored.
    dnd.draggable(tile, () => ({ type: 'app', id: it.app.id }), { onEnd: () => { dragEndedAt = performance.now(); } });
    return tile;
  }));
  markSel(false);
}

function renderList() {
  grid.replaceChildren();
  items = input.value.trim() ? orderSections(search(input.value)) : search(input.value);
  sel = Math.min(sel, Math.max(0, items.length - 1));
  const frag = document.createDocumentFragment();
  let lastSection = null;
  items.forEach((it, i) => {
    if (it.section !== lastSection) { frag.append(h('div', { class: 'l-sec' }, it.section)); lastSection = it.section; }
    // apps and their windows show the app's designed icon (a coloured window gets a ring in its colour)
    const lead = it.app ? appIcon(it.app, 32) : it.node?.kind === 'image' ? h('img', { src: vfs.imageURL(it.node), alt: '' }) : icon(it.icon || 'file', 18);
    const row = h('div', { class: 'l-item' + (it.kind === 'calc' ? ' is-calc' : ''), role: 'option', dataset: { i } },
      h('span', { class: 'li-icon' + (it.app ? ' is-app' : ''), style: it.app ? (it.color ? { '--gc': it.color } : null) : it.color ? { background: `color-mix(in srgb, ${it.color} 22%, transparent)`, color: it.color } : null }, lead),
      h('span', { class: 'li-text' }, h('div', { class: 'li-label' }, it.label), it.sub ? h('div', { class: 'li-sub' }, it.sub) : null),
      h('span', { class: 'li-hint' }, it.hint || (payload ? 'Deliver ↩' : 'Open ↩')));
    row.addEventListener('pointermove', () => { if (sel !== i) { sel = i; markSel(false); } });
    row.addEventListener('click', () => run(it));
    if (payload && it.kind !== 'calc') dnd.register(row, { accepts: () => true, onDrop: p => { payload = p; run(it); } });
    if (!payload && it.kind === 'file') dnd.draggable(row, () => fileToPayload(it.node));
    frag.append(row);
  });
  results.replaceChildren(frag);
  markSel(false);
}

function markSel(scroll) {
  (mode === 'grid' ? grid : results).querySelectorAll('.l-item, .l-tile').forEach(r => {
    const on = +r.dataset.i === sel;
    r.classList.toggle('sel', on);
    r.setAttribute('aria-selected', String(on));
    r.id ||= 'l-opt-' + r.dataset.i;
    if (on) { input.setAttribute('aria-activedescendant', r.id); input.setAttribute('aria-controls', (mode === 'grid' ? grid : results).id); }
    if (on && scroll) r.scrollIntoView({ block: 'nearest' });
  });
}

function run(it) {
  const p = payload;
  launcher.close();
  if (p) {
    if (it.kind === 'window') wm.deliver(it.win.id, p);
    else if (it.kind === 'newwin') wm.openPayload(p);
    toast(`Delivered ${payloadLabel(p)}`);
    return;
  }
  switch (it.kind) {
    case 'calc':
      navigator.clipboard?.writeText(it.label).catch(() => {});
      toast(`Copied ${it.label}`);
      break;
    case 'app':
      wm.open(it.app.id, it.app.id === 'files' ? { id: 'root' } : {});
      break;
    case 'window':
      wm.focus(it.win.id);
      break;
    case 'file':
      wm.openNode(it.node);
      break;
    case 'setting':
      if (it.setting.run) { it.setting.run(); toast(it.setting.label); }
      else wm.open('settings', { section: it.setting.section });
      break;
    case 'web':
      wm.open('browser', { url: it.url });
      break;
  }
}
