// Home/App Store — the catalog as a file drawer. Every (fictional) app is an object of kind
// 'storeapp' with properties (category, developer, price, rating, editorsChoice, wished, notify,
// age, size) that opens its page in the App Store: `kind:storeapp category:Games price=0`.
// Folders: Categories/<category>/<app> · Wish List. Setting `wished` on an app (or dropping
// apps on Wish List) updates the Wish List; deleting from Wish List removes it there.
// An app has the same virtual id everywhere: mnt:store:<appId>.
import { vfs } from '../../core/vfs.js';
import { APPS, CATEGORIES, catById, byId, appsIn, iconURL, appURL, shop, isWished, toggleWish } from './store-catalog.js';

vfs.registerKind({ kind: 'storeapp', label: 'App Store App', app: 'store', icon: 'download' });
const P = (key, label, type) => vfs.describeProp(key, { label, type });
P('developer', 'Developer', 'text'); P('price', 'Price', 'number'); P('editorschoice', 'Editors’ Choice', 'bool');
P('wished', 'On Wish List', 'bool'); P('notify', 'Notify Me', 'bool'); P('age', 'Age Rating', 'text');

export const isNotify = id => !!shop.data.notify?.[id];
export function setNotify(id, on) {
  const d = shop.data;
  d.notify ||= {};
  if (on) d.notify[id] = Date.now(); else delete d.notify[id];
  shop.commit({ notify: id });
}

export function appSpec(a) {
  return {
    id: a.id, name: a.name, kind: 'storeapp', thumb: iconURL(a),
    props: { category: catById(a.cat).name, developer: a.dev, price: a.price || 0, rating: a.rating, editorsChoice: !!a.choice,
      wished: isWished(a.id), notify: isNotify(a.id), age: a.age, description: a.sub },
    text: a.desc || '', size: Math.round(a.size * 1e6), url: appURL(a),
    created: a.released, modified: a.history?.[0]?.t || a.released,
    open: { app: 'store', params: { app: a.id } },
  };
}
const dir = (id, name, extra = {}) => ({ id, name, type: 'dir', ...extra });

function list(path) {
  if (!path) return [dir('categories', 'Categories', { icon: 'grid' }), dir('wish', 'Wish List', { icon: 'bookmark' })];
  if (path === 'categories') return CATEGORIES.map(c => dir('cat:' + c.id, c.name, { icon: c.icon, props: { description: c.blurb } }));
  if (path.startsWith('cat:')) return appsIn(path.slice(4)).map(appSpec);
  if (path === 'wish') return shop.data.wish.map(w => byId(w.id)).filter(Boolean).map(appSpec);
  return [];
}
function get(local) {
  if (local === 'categories') return dir('categories', 'Categories', { icon: 'grid' });
  if (local === 'wish') return dir('wish', 'Wish List', { icon: 'bookmark' });
  if (local.startsWith('cat:')) { const c = catById(local.slice(4)); return c ? dir(local, c.name, { parent: 'categories', icon: c.icon }) : null; }
  const a = byId(local);
  return a ? { ...appSpec(a), parent: 'cat:' + a.cat } : null;
}
export function payloadApps(p) {
  if (!p) return [];
  if (p.type === 'link') { const m = /store\.atelier\.example\/app\/([a-z0-9-]+)/i.exec(p.url || ''); return m && byId(m[1]) ? [m[1]] : []; }
  if (p.type !== 'file') return [];
  return [...new Set((p.ids?.length ? p.ids : [p.id]).map(id => /^mnt:store:(.+)$/.exec(id || '')?.[1]).filter(id => id && byId(id)))];
}

let handle = null;
export function mountStore() {
  if (handle) return handle;
  handle = vfs.mount({
    id: 'store', name: 'App Store', parent: 'root', icon: 'download', searchable: true, writable: true,
    description: 'Every app in the App Store catalog, by category, and your Wish List',
    list, get,
    setProp(local, key, v) {
      if (!byId(local)) return;
      const on = v === true || /^(yes|true|1|on)$/i.test(String(v ?? ''));
      if (key === 'wished') toggleWish(local, on);
      else if (key === 'notify') setNotify(local, on);
    },
    accepts(local, p) { return local === 'wish' && payloadApps(p).length > 0; },
    drop(local, p) { if (local !== 'wish') return false; payloadApps(p).forEach(id => toggleWish(id, true)); return true; },
    remove(local) { if (byId(local) && isWished(local)) toggleWish(local, false); },
  });
  shop.on(() => handle.refresh());
  return handle;
}
export const storeNodeId = id => `mnt:store:${id}`;
export { APPS };
