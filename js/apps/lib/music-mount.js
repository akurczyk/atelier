// Home/Music — the music library as a file drawer (Xerox Star style). Every song you keep is an
// object of kind 'track' with properties (title, artist, album, genre, year, duration, plays,
// bpm, key, liked, added, downloaded, rating), so `kind:track liked:yes genre:Ambient` works
// from Files, the Launcher and the Terminal. Folders:
//   Liked Songs · Recently Added · Downloaded · Playlists/<name> · Artists/<artist> · Albums/<album>
// Writable bits: setting liked / rating / downloaded on a song updates the library; dropping songs
// (or albums, or Music drags) on Playlists/<yours>, Liked Songs or Downloaded adds them; renaming a
// playlist folder renames the playlist; deleting a song removes it from your library.
// A song has the same virtual id everywhere it appears: mnt:music:<trackId>.
import { vfs } from '../../core/vfs.js';
import { lib } from './music-library.js';
import { trackById, albumById, artistById, artistOf, genreOfTrack, collection } from './music-catalog.js';
import { dayOf } from './media-mount.js';

const P = (key, label, type) => vfs.describeProp(key, { label, type });
P('plays', 'Plays', 'number'); P('bpm', 'Tempo (BPM)', 'number'); P('key', 'Key', 'text');
P('added', 'Added', 'date'); P('downloaded', 'Downloaded', 'bool'); P('liked', 'Liked', 'bool');
P('rating', 'Rating', 'rating'); P('duration', 'Duration', 'number'); P('year', 'Year', 'number');

const DIRS = [
  ['liked', 'Liked Songs', 'heart'], ['recent', 'Recently Added', 'clock'], ['downloaded', 'Downloaded', 'download'],
  ['playlists', 'Playlists', 'list-music'], ['artists', 'Artists', 'user'], ['albums', 'Albums', 'disc'],
];
const dir = (id, name, extra = {}) => ({ id, name, type: 'dir', ...extra });

export function trackSpec(t) {
  const al = albumById(t.album), ar = artistOf(t), added = lib.addedAt(t.id);
  const props = {
    title: t.title, artist: ar.name, album: al.title, genre: genreOfTrack(t)?.name || al.genre, year: al.year,
    duration: Math.round(t.duration), plays: t.plays, bpm: t.bpm, key: t.key,
    liked: lib.isLiked(t.id), downloaded: lib.isDownloaded(t.id),
  };
  if (added) props.added = dayOf(added);
  const r = lib.rating(t.id);
  if (r) props.rating = r;
  return {
    id: t.id, name: t.title, kind: 'track', icon: 'music', thumb: lib.art(t.album), props,
    text: `${t.sound || ''}`, size: Math.round(t.duration * 16000),
    created: added || Date.parse(al.released + 'T12:00') || undefined, modified: added || undefined,
    open: { app: 'music', params: { track: t.id } },
  };
}
const tracks = ids => ids.map(id => trackById(id)).filter(Boolean).map(trackSpec);

function libraryArtists() {
  const s = new Set(lib.following.filter(id => artistById(id)));
  lib.libraryTrackIds().forEach(id => s.add(trackById(id).artistId));
  return [...s].map(artistById).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}
function libraryAlbums() {
  const s = new Set(lib.saved.filter(id => albumById(id)));
  lib.libraryTrackIds().forEach(id => s.add(trackById(id).album));
  return [...s].map(albumById).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title));
}
const playlists = () => [...lib.playlists.map(p => p.id), ...lib.saved.filter(id => !albumById(id) && collection(id)?.kind === 'playlist')];

function list(path) {
  if (!path) return DIRS.map(([id, name, icon]) => dir(id, name, { icon }));
  if (path === 'liked') return tracks(lib.liked);
  if (path === 'recent') return tracks(lib.recentlyAdded());
  if (path === 'downloaded') return tracks(lib.downloads);
  if (path === 'playlists') return playlists().map(id => dir('pl:' + id, collection(id).title, { thumb: lib.art(id), icon: 'list-music' }));
  if (path === 'artists') return libraryArtists().map(a => dir('ar:' + a.id, a.name, { icon: 'user', thumb: lib.art(a.id) }));
  if (path === 'albums') return libraryAlbums().map(a => dir('al:' + a.id, a.title, { icon: 'disc', thumb: lib.art(a.id), props: { artist: a.artist, year: a.year, genre: a.genre } }));
  const [kind, id] = [path.slice(0, 3), path.slice(3)];
  if (kind === 'pl:') return tracks((collection(id)?.tracks || []).map(t => t.id));
  if (kind === 'al:') return tracks((albumById(id)?.tracks || []).map(t => t.id));
  if (kind === 'ar:') {
    const mine = new Set(lib.libraryTrackIds());
    const all = collection(id)?.tracks || [];
    const owned = [...mine].map(trackById).filter(t => t.artistId === id);
    return tracks((owned.length ? owned : all.slice(0, 5)).map(t => t.id));
  }
  return [];
}

function get(local) {
  const top = DIRS.find(d => d[0] === local);
  if (top) return dir(top[0], top[1], { icon: top[2] });
  const kind = local.slice(0, 3), id = local.slice(3);
  if (kind === 'pl:' && collection(id)) return dir(local, collection(id).title, { parent: 'playlists', icon: 'list-music', thumb: lib.art(id) });
  if (kind === 'al:' && albumById(id)) return dir(local, albumById(id).title, { parent: 'albums', icon: 'disc', thumb: lib.art(id) });
  if (kind === 'ar:' && artistById(id)) return dir(local, artistById(id).name, { parent: 'artists', icon: 'user', thumb: lib.art(id) });
  const t = trackById(local);
  return t ? { ...trackSpec(t), parent: 'al:' + t.album } : null;
}

/** Song ids carried by a payload: mounted songs / albums / playlists, or a Music drag. */
export function payloadTracks(p) {
  if (!p) return [];
  if (p.music) return p.music.kind === 'track' ? p.music.ids : (collection(p.music.id)?.tracks || []).map(t => t.id);
  if (p.type !== 'file') return [];
  const ids = p.ids?.length ? p.ids : [p.id];
  const out = [];
  for (const vid of ids) {
    const m = /^mnt:music:(.+)$/.exec(vid || '');
    if (!m) continue;
    const local = m[1];
    if (trackById(local)) out.push(local);
    else if (/^(al|pl|ar):/.test(local)) out.push(...(collection(local.slice(3))?.tracks || []).map(t => t.id));
  }
  return [...new Set(out)];
}

const userPl = local => local.startsWith('pl:') && lib.isEditable(local.slice(3)) ? local.slice(3) : null;

let handle = null;
export function mountMusic() {
  if (handle) return handle;
  handle = vfs.mount({
    id: 'music', name: 'Music', parent: 'root', icon: 'music', searchable: true, writable: true,
    description: 'Your music library: liked, added and downloaded songs, playlists, artists and albums',
    list, get,
    setProp(local, key, v) {
      if (!trackById(local)) return;
      const on = v === true || /^(yes|true|1|on)$/i.test(String(v ?? ''));
      if (key === 'liked') lib.setLiked(local, on);
      else if (key === 'downloaded') lib.setDownloaded(local, on);
      else if (key === 'rating') lib.setRating(local, v == null ? 0 : +v);
    },
    accepts(local, p) {
      if (!payloadTracks(p).length) return false;
      return !!userPl(local) || local === 'liked' || local === 'downloaded';
    },
    drop(local, p) {
      const ids = payloadTracks(p);
      if (local === 'liked') return lib.setLiked(ids, true) > 0;
      if (local === 'downloaded') return lib.setDownloaded(ids, true) > 0;
      const pid = userPl(local);
      return pid ? lib.addTracks(pid, ids) > 0 : false;
    },
    rename(local, name) { const pid = userPl(local); if (pid && name.trim()) lib.rename(pid, name.trim()); },
    remove(local) {
      const pid = userPl(local);
      if (pid) { lib.deletePlaylist(pid); return; }
      if (!trackById(local)) return;
      // "Delete" a song = remove it from your library (the catalog keeps it)
      lib.setLiked(local, false); lib.setDownloaded(local, false); lib.setRating(local, 0);
      lib.playlists.forEach(p => lib.removeTrack(p.id, local));
    },
  });
  lib.on(kind => { if (kind !== 'recent') handle.refresh(); });
  return handle;
}
export const trackNodeId = id => `mnt:music:${id}`;
