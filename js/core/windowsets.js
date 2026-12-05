// Window sets ("projects"): the windows that belong together, saved as one readable document,
// Home/Window Sets/<Name>.atelier (JSON). Opening it (wm.openNode on kind 'windowset')
// restores the layout instead of opening a window for the file itself.
import { toast } from './util.js';
import { vfs } from './vfs.js';
import { apps } from './apps.js';
import { wm } from './wm.js';
import { bus } from './bus.js';
import { deskPrompt } from './desksheet.js';

export const SETS = 'windowsets';
const FORMAT = 'atelier-windowset';

vfs.registerKind({ ext: ['atelier'], kind: 'windowset', label: 'Window Set', icon: 'layers' });

/** The contents of a set file (null if unreadable). */
export function readSet(n) {
  n = typeof n === 'string' ? vfs.get(n) : n;
  try {
    const d = JSON.parse(n?.content || '');
    return d && Array.isArray(d.windows) ? d : null;
  } catch { return null; }
}

vfs.registerExtractor('windowset', n => {
  const d = readSet(n);
  if (!d) return {};
  return { windows: d.windows.length, apps: [...new Set(d.windows.map(w => apps[w.app]?.name || w.app))] };
});
vfs.describeProp('windows', { label: 'Windows', type: 'number' });
vfs.describeProp('apps', { label: 'Apps', type: 'list' });

// A small sample set: the morning routine (mail, the week, the notes).
const sample = {
  format: FORMAT, version: 1, saved: Date.now() - 864e5, area: { w: 1040, h: 876 },
  windows: [
    { app: 'mail', params: {}, title: 'Mail', rect: { x: 0, y: 0, w: 514, h: 876 }, mode: 'float', snapped: 'left', color: '#3b82f6', z: 1 },
    { app: 'calendar', params: {}, title: 'Calendar', rect: { x: 526, y: 0, w: 514, h: 432 }, mode: 'float', snapped: 'tr', color: null, z: 2 },
    { app: 'notes', params: {}, title: 'Notes', rect: { x: 526, y: 444, w: 514, h: 432 }, mode: 'float', snapped: 'br', color: '#eab308', z: 3 },
  ],
};
vfs.registerFolder({
  id: SETS, name: 'Window Sets',
  fill: (dir, add) => add(dir, 'Morning.atelier', { content: JSON.stringify(sample, null, 2), kind: 'windowset' }),
});

/** Every saved set, newest first. */
export function windowSets() {
  return vfs.all().filter(n => n.kind === 'windowset' && n.type === 'file').sort((a, b) => b.modified - a.modified);
}

/** The current windows as a set description. */
export function captureSet() {
  const a = wm.area();
  const list = wm.list().slice().sort((x, y) => x.z - y.z);
  return {
    format: FORMAT, version: 1, saved: Date.now(), area: { w: a.w, h: a.h },
    windows: list.map((w, i) => {
      let params = w.params || {};
      try { params = w.inst.serialize?.() ?? params; } catch (e) { console.error(e); }
      let doc = null;
      try { doc = w.inst.document?.() || null; } catch { /* optional hook */ }
      return {
        app: w.appId, params: JSON.parse(JSON.stringify(params || {})), title: w.title,
        rect: { ...w.rect }, mode: w.mode, snapped: w.snapped || null, color: w.color || null,
        z: i + 1, minimized: !!w.minimized, ...(doc ? { doc } : {}),
      };
    }),
  };
}

/** Save the current windows (asks for a name). → the new file node. */
export async function saveWindowSet({ name, win } = {}) {
  if (!wm.list().length) { toast('Open some windows first'); return null; }
  name = name || await deskPrompt({ win, title: 'Save Window Set', message: 'The open windows, their places and colours, saved as one document in Home/Window Sets. Opening it brings them back.', label: 'Name', value: suggestName(), ok: 'Save' });
  if (!name) return null;
  const dir = vfs.ensureFolder(SETS);
  const n = vfs.create(dir.id, name.replace(/\.atelier$/i, '') + '.atelier', { kind: 'windowset', content: JSON.stringify(captureSet(), null, 2) });
  toast(`Saved window set “${n.name.replace(/\.atelier$/, '')}”`, { undo: () => vfs.remove(n.id) });
  return n;
}

function suggestName() {
  const top = wm.list().slice().sort((a, b) => b.z - a.z)[0];
  return top ? top.title.replace(/\.\w+$/, '') : 'Window Set';
}

/** Restore a set: its windows open where they were (scaled to today's screen). Windows already
 *  showing the same thing are reused. opts.replace closes the other windows first. */
export function restoreWindowSet(nodeOrId, { replace = false } = {}) {
  const n = typeof nodeOrId === 'string' ? vfs.get(nodeOrId) : nodeOrId;
  const d = readSet(n);
  if (!d) { toast('This window set can’t be read'); return null; }
  const a = wm.area();
  const sx = d.area?.w ? a.w / d.area.w : 1, sy = d.area?.h ? a.h / d.area.h : 1;
  const sameAs = (w, s) => w.appId === s.app && JSON.stringify(safeSerialize(w)) === JSON.stringify(s.params || {});
  const reused = new Set();
  if (replace) wm.list().forEach(w => { if (!d.windows.some(s => sameAs(w, s))) wm.close(w.id); });
  let last = null;
  for (const s of d.windows.slice().sort((x, y) => (x.z || 0) - (y.z || 0))) {
    if (!apps[s.app]) continue;
    const r = s.rect || {};
    const rect = { x: Math.round(r.x * sx), y: Math.round(r.y * sy), w: Math.max(320, Math.round(r.w * sx)), h: Math.max(200, Math.round(r.h * sy)) };
    const existing = wm.list().find(w => !reused.has(w.id) && sameAs(w, s));
    let w = existing;
    if (w) {
      reused.add(w.id);
      if (w.minimized) wm.unminimize(w.id);
      w.rect = rect; w.snapped = s.snapped || null;
      if (s.mode === 'max' && w.mode !== 'max') wm.toggleMax(w.id);
      else if (s.mode !== 'max' && w.mode === 'max') wm.toggleMax(w.id);
      wm.layout(w, true);
      wm.focus(w.id);
    } else {
      const params = s.doc && !vfs.get(s.doc) ? {} : (s.params || {});
      w = wm.open(s.app, params, { rect, mode: s.mode === 'max' ? 'max' : 'float', snapped: s.snapped || null, color: s.color || null });
      if (!w) continue;
      reused.add(w.id);
    }
    wm.setColor(w.id, s.color || null);
    if (s.minimized) setTimeout(() => wm.minimize(w.id), 60);
    else last = w;
  }
  if (last) wm.focus(last.id);
  bus.emit('wm:layout');
  return last;
}

function safeSerialize(w) {
  try { return JSON.parse(JSON.stringify(w.inst.serialize?.() ?? w.params ?? {})); } catch { return w.params || {}; }
}
