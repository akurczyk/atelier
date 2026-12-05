// Dock pins: the persisted, ordered list of apps kept in the Dock.
// Default = a small curated set (DEFAULT_PINS, only those registered). Every other app lives in
// the Launcher grid; apps registered later are NOT added to the Dock — users drag them in.
// Running apps that aren't pinned still show after the Dock's separator (dock.js).
// Emits bus 'pins' with the new list on every change.
// Storage: `dock.pins.v2` = { order }.
import { apps } from './apps.js';
import { load, save } from './storage.js';
import { bus } from './bus.js';

const KEY = 'dock.pins.v2';
const DEFAULT_PINS = ['files', 'browser', 'mail', 'messages', 'notes', 'music', 'assistant'];
let order = [];          // stored order; may hold ids of apps that are (temporarily) not registered

const defaults = () => DEFAULT_PINS.filter(id => apps[id]);

const clean = list => list.filter((id, i, a) => typeof id === 'string' && a.indexOf(id) === i);

function persist() { save(KEY, { order }); }

function init() {
  const s = load(KEY, null);
  order = s && Array.isArray(s.order) ? clean(s.order) : defaults();
}

function changed() { persist(); bus.emit('pins', pins.list()); }

export const pins = {
  /** Pinned app ids, in Dock order (only apps that exist in the registry). */
  list: () => order.filter(id => apps[id]),
  has: id => order.includes(id) && !!apps[id],
  /** Pin `id` at `index` (index into list()); moves it there if already pinned. */
  add(id, index) {
    if (!apps[id]) return;
    const vis = pins.list().filter(x => x !== id);
    const at = index == null ? vis.length : Math.max(0, Math.min(vis.length, index));
    const before = vis[at];                       // insert before this visible id in the stored order
    order = order.filter(x => x !== id);
    order.splice(before ? order.indexOf(before) : order.length, 0, id);
    changed();
  },
  remove(id) {
    if (!order.includes(id)) return;
    order = order.filter(x => x !== id);
    changed();
  },
  move(id, index) { if (pins.has(id)) pins.add(id, index); },
  /** Back to the curated default. */
  reset() { order = defaults(); changed(); },
};

init();
