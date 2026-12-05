// Home/Videos — Watch's library as a file drawer. Every video is an object of kind 'video' with
// properties (title, channel, duration, views, published, topic, watched, liked, later,
// downloaded) that opens in Watch: `kind:video later:yes topic:Science`. Folders:
//   Subscriptions/<channel> · Watch Later · Liked · History · Downloads
// Downloads lists the offline copies: real `.reel` documents (kind 'video') that "Download" saves
// into Home/Downloads. Setting liked / later on a video (or dropping videos on Watch Later or
// Liked) updates the library. A video has the same virtual id everywhere: mnt:videos:<videoId>.
import { vfs } from '../../core/vfs.js';
import { bus } from '../../core/bus.js';
import { library, channelById, videoById, videosOf, VIDEOS, thumbnail, publishedOf, parseReel, reelText } from './reels.js';

vfs.registerKind({ ext: ['reel'], kind: 'video', label: 'Video', app: 'video', icon: 'video' });
vfs.registerExtractor('video', n => {
  if (n.virtual || !/\.reel$/i.test(n.name)) return {};
  const v = parseReel(n.content);
  return v ? { title: v.title, channel: channelById(v.ch).name, duration: v.dur, topic: v.topic, published: publishedOf(v), offline: true } : {};
});
const P = (key, label, type) => vfs.describeProp(key, { label, type });
P('channel', 'Channel', 'text'); P('views', 'Views', 'number'); P('published', 'Published', 'date'); P('topic', 'Topic', 'text');
P('watched', 'Watched', 'bool'); P('later', 'Watch Later', 'bool'); P('offline', 'Offline', 'bool'); P('downloaded', 'Downloaded', 'bool');

const L = () => library.data;
const DIRS = [['subs', 'Subscriptions', 'users'], ['later', 'Watch Later', 'clock'], ['liked', 'Liked', 'thumbs-up'], ['history', 'History', 'history'], ['downloads', 'Downloads', 'download']];
const dir = (id, name, extra = {}) => ({ id, name, type: 'dir', ...extra });

/** The offline copies: real .reel files anywhere in Home. */
export function reelFiles() { return vfs.all().filter(n => n.type === 'file' && /\.reel$/i.test(n.name) && parseReel(n.content)); }
export const reelFor = vid => reelFiles().find(n => parseReel(n.content)?.id === vid) || null;

export function videoSpec(v) {
  const ch = channelById(v.ch), d = L();
  const watched = d.history.some(x => x.v === v.id);
  return {
    id: v.id, name: v.title, kind: 'video', icon: 'video', thumb: thumbnail(v),
    props: { title: v.title, channel: ch.name, duration: v.dur, views: v.views, published: publishedOf(v), topic: v.topic,
      watched, liked: d.liked.includes(v.id), later: d.later.includes(v.id), downloaded: !!reelFor(v.id) },
    text: v.desc || '', created: Date.now() - v.days * 864e5,
    open: { app: 'video', params: { v: v.id, t: d.progress[v.id] || 0 } },
  };
}
const vids = ids => ids.map(videoById).filter(Boolean).map(videoSpec);

function list(path) {
  const d = L();
  if (!path) return DIRS.map(([id, name, icon]) => dir(id, name, { icon }));
  if (path === 'subs') return d.subs.map(channelById).filter(Boolean).map(ch => dir('ch:' + ch.id, ch.name, { icon: 'user', props: { topic: ch.topic } }));
  if (path.startsWith('ch:')) return vids(videosOf(path.slice(3)).sort((a, b) => a.days - b.days).map(v => v.id));
  if (path === 'later') return vids(d.later);
  if (path === 'liked') return vids(d.liked);
  if (path === 'history') return vids(d.history.map(x => x.v));
  if (path === 'downloads') return reelFiles().map(n => {
    const v = parseReel(n.content);
    return { ...videoSpec(v), id: 'dl:' + n.id, name: n.name, props: { ...videoSpec(v).props, offline: true }, open: { app: 'video', params: { id: n.id } } };
  });
  return [];
}
function get(local) {
  const top = DIRS.find(x => x[0] === local);
  if (top) return dir(top[0], top[1], { icon: top[2] });
  if (local.startsWith('ch:')) { const ch = channelById(local.slice(3)); return ch ? dir(local, ch.name, { parent: 'subs', icon: 'user' }) : null; }
  if (local.startsWith('dl:')) { const n = vfs.get(local.slice(3)); const v = n && parseReel(n.content); return v ? { ...videoSpec(v), name: n.name, parent: 'downloads', open: { app: 'video', params: { id: n.id } } } : null; }
  const v = videoById(local);
  return v ? { ...videoSpec(v), parent: 'ch:' + v.ch } : null;
}

/** Video ids carried by a payload (mounted videos, .reel files, Watch links). */
export function payloadVideos(p) {
  if (!p) return [];
  if (p.type === 'link') { const m = /watch\.example\/v\/([\w-]+)/.exec(p.url || ''); return m && videoById(m[1]) ? [m[1]] : []; }
  if (p.type !== 'file') return [];
  const out = [];
  for (const id of p.ids?.length ? p.ids : [p.id]) {
    const m = /^mnt:videos:(?:dl:)?(.+)$/.exec(id || '');
    if (m) { const v = videoById(m[1]) || parseReel(vfs.get(m[1])?.content); if (v) out.push(v.id); continue; }
    const v = parseReel(vfs.get(id)?.content);
    if (v) out.push(v.id);
  }
  return [...new Set(out)];
}

const setIn = (listKey, ids, on) => {
  const a = L()[listKey];
  let n = 0;
  for (const id of ids) { const i = a.indexOf(id); if (on && i < 0) { a.unshift(id); n++; } else if (!on && i >= 0) { a.splice(i, 1); n++; } }
  if (n) library.commit(listKey);
  return n;
};
export const setLater = (ids, on) => setIn('later', ids, on);
export const setLiked = (ids, on) => setIn('liked', ids, on);

/** Save an offline copy of `v` as a .reel document in Home/Downloads (or return the existing one). */
export function downloadVideo(v) {
  const have = reelFor(v.id);
  if (have) return { node: have, created: false };
  const parent = vfs.get('downloads')?.type === 'dir' ? 'downloads' : 'root';
  const name = vfs.uniqueName(parent, v.title.replace(/[/\\:]/g, '-').slice(0, 80) + '.reel');
  return { node: vfs.create(parent, name, { content: reelText(v), kind: 'video', props: {} }), created: true };
}

let handle = null;
export function mountVideos() {
  if (handle) return handle;
  handle = vfs.mount({
    id: 'videos', name: 'Videos', parent: 'root', icon: 'video', searchable: true, writable: true,
    description: 'Your Watch library: subscriptions, Watch Later, liked videos, history and downloads',
    list, get,
    setProp(local, key, v) {
      const vid = local.startsWith('dl:') ? parseReel(vfs.get(local.slice(3))?.content)?.id : local;
      if (!videoById(vid)) return;
      const on = v === true || /^(yes|true|1|on)$/i.test(String(v ?? ''));
      if (key === 'liked') setLiked([vid], on);
      else if (key === 'later') setLater([vid], on);
    },
    accepts(local, p) { return (local === 'later' || local === 'liked' || local === 'downloads') && payloadVideos(p).length > 0; },
    drop(local, p) {
      const ids = payloadVideos(p);
      if (local === 'later') return setLater(ids, true) > 0;
      if (local === 'liked') return setLiked(ids, true) > 0;
      if (local === 'downloads') { ids.forEach(id => downloadVideo(videoById(id))); return true; }
      return false;
    },
    remove(local) {
      if (local.startsWith('dl:')) { vfs.remove(local.slice(3)); return; }
      if (!videoById(local)) return;
      setLater([local], false); setLiked([local], false);
      const d = L(); d.history = d.history.filter(x => x.v !== local); delete d.progress[local]; library.commit('history');
    },
  });
  library.on(kind => { if (kind !== 'progress' && kind !== 'prefs' && kind !== 'comments') handle.refresh(); });
  // Downloads follows the real .reel files
  let t = 0, count = -1;
  bus.on('vfs', e => {
    if (!e || ['mount', 'unmount', 'blob'].includes(e.type)) return;
    clearTimeout(t);
    t = setTimeout(() => { const c = reelFiles().map(n => n.id + n.name).join(); if (c !== count) { count = c; handle.refresh(); } }, 200);
  });
  return handle;
}
export const videoNodeId = id => `mnt:videos:${id}`;
export { VIDEOS };
