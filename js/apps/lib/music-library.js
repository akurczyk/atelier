// The personal music library — what you keep from the catalog: liked songs, saved albums and
// playlists, followed artists, your own playlists ("collections"), what you played recently —
// plus the "made for you" mixes derived from it. Persisted in localStorage ('music-library').
// Every change notifies subscribers (all Music windows re-render what depends on it).
import { load, save } from '../../core/storage.js';
import { player } from './synth.js';
import {
  addResolver, collection, trackById, albumById, artistById, genreById, playlistById, GENRES, TRACKS, NEW_RELEASES,
  artwork, textCover, likedCover, mosaicCover, rng, genreOfTrack,
} from './music-catalog.js';

const KEY = 'music-library';
const SEED = {
  liked: ['tea-at-dusk', 'night-transit', 'lighthouse', 'sprinkler', 'signal-bloom'],
  saved: ['paper-lanterns', 'glass-circuit', 'low-tide-hours', 'backyard-machines', 'deep-focus', 'evening-wind-down'],
  following: ['ar-mori-kite', 'ar-neon-atlas'],
  playlists: [],
  recent: [],
  played: [],
  added: null,      // track id → ms when it entered your library (liked, added, downloaded, saved)
  downloads: null,  // track id → ms when it was downloaded for offline listening
  ratings: {},      // track id → 1..5
};
const state = { ...SEED, ...load(KEY, {}) };
// first run (or a library from before properties): date what's already there, download one album
if (!state.added) {
  const now = Date.now(), day = 864e5;
  state.added = {};
  state.liked.forEach((id, i) => { state.added[id] = now - (2 + i * 6) * day; });
  state.saved.forEach((id, i) => albumById(id)?.tracks.forEach(t => { state.added[t.id] ||= now - (9 + i * 11) * day; }));
}
if (!state.downloads) {
  state.downloads = {};
  const al = albumById('paper-lanterns') || albumById(state.saved.find(id => albumById(id)));
  al?.tracks.forEach(t => { state.downloads[t.id] = state.added[t.id] || Date.now() - 5 * 864e5; });
  if (state.liked[0]) state.downloads[state.liked[0]] = Date.now() - 2 * 864e5;
  save(KEY, state);
}
// drop ids the catalog no longer knows
state.liked = state.liked.filter(id => trackById(id));
for (const p of state.playlists) p.tracks = p.tracks.filter(id => trackById(id));

const listeners = new Set();
let saveT = 0;
function changed(kind = 'library') {
  clearTimeout(saveT);
  saveT = setTimeout(() => save(KEY, state), 150);
  for (const fn of listeners) try { fn(kind); } catch (e) { console.error(e); }
}
const PLAYLIST_COLORS = [['#ff7a59', '#8f2d56', '#ffd6c2'], ['#2bb3a3', '#1d3557', '#c9f2ec'], ['#f4b942', '#6b2d5c', '#fff0c7'], ['#6c8cff', '#2a1b5c', '#dde4ff'], ['#e05d9a', '#3b1f4a', '#ffd3e8'], ['#5fb85f', '#1f3d2b', '#d8f5d0']];
const userPlaylist = id => state.playlists.find(p => p.id === id);
const MIXES = ['mix-1', 'mix-2', 'mix-3', 'mix-4', 'mix-discover', 'mix-new', 'mix-repeat'];

export const lib = {
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  // ---- liked songs
  get liked() { return state.liked; },
  isLiked: id => state.liked.includes(id),
  setLiked(ids, on) {
    ids = [].concat(ids);
    let n = 0;
    for (const id of ids) {
      const i = state.liked.indexOf(id);
      if (on && i < 0) { state.liked.unshift(id); state.added[id] ||= Date.now(); n++; } else if (!on && i >= 0) { state.liked.splice(i, 1); n++; }
    }
    if (n) changed();
    return n;
  },
  toggleLike(id) { const on = !lib.isLiked(id); lib.setLiked(id, on); return on; },

  // ---- saved albums & playlists, followed artists
  get saved() { return state.saved; },
  isSaved: id => state.saved.includes(id),
  toggleSave(id) {
    const i = state.saved.indexOf(id);
    if (i >= 0) state.saved.splice(i, 1);
    else { state.saved.unshift(id); albumById(id)?.tracks.forEach(t => { state.added[t.id] ||= Date.now(); }); }
    changed(); return i < 0;
  },

  // ---- library facts per song (the Music mount turns them into properties)
  addedAt: id => state.added[id] || 0,
  isDownloaded: id => !!state.downloads[id],
  downloadedAt: id => state.downloads[id] || 0,
  get downloads() { return Object.keys(state.downloads).filter(id => trackById(id)).sort((a, b) => state.downloads[b] - state.downloads[a]); },
  /** Mark songs as available offline (or remove the downloads); returns how many changed. */
  setDownloaded(ids, on) {
    let n = 0;
    for (const id of [].concat(ids)) {
      if (!trackById(id)) continue;
      if (on && !state.downloads[id]) { state.downloads[id] = Date.now(); state.added[id] ||= Date.now(); n++; }
      else if (!on && state.downloads[id]) { delete state.downloads[id]; n++; }
    }
    if (n) changed('downloads');
    return n;
  },
  rating: id => state.ratings[id] || 0,
  setRating(id, n) {
    n = Math.max(0, Math.min(5, Math.round(+n || 0)));
    if ((state.ratings[id] || 0) === n) return;
    if (n) state.ratings[id] = n; else delete state.ratings[id];
    changed('rating');
  },
  /** Every song that is "yours": liked, downloaded, rated, in your playlists or saved albums. */
  libraryTrackIds() {
    const s = new Set([...state.liked, ...Object.keys(state.downloads), ...Object.keys(state.ratings)]);
    state.playlists.forEach(p => p.tracks.forEach(t => s.add(t)));
    state.saved.forEach(id => albumById(id)?.tracks.forEach(t => s.add(t.id)));
    return [...s].filter(id => trackById(id));
  },
  /** Songs added in the last `days` days, newest first. */
  recentlyAdded(days = 45, n = 60) {
    const since = Date.now() - days * 864e5;
    return Object.entries(state.added).filter(([id, t]) => t >= since && trackById(id)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => id);
  },
  get following() { return state.following; },
  isFollowing: id => state.following.includes(id),
  toggleFollow(id) { const i = state.following.indexOf(id); if (i >= 0) state.following.splice(i, 1); else state.following.unshift(id); changed(); return i < 0; },

  // ---- your playlists
  get playlists() { return state.playlists; },
  isUser: id => !!userPlaylist(id),
  isEditable: id => !!userPlaylist(id),
  createPlaylist(title, tracks = []) {
    const n = state.playlists.length;
    const used = new Set(state.playlists.map(p => p.title));
    let t = title || 'New Playlist', k = 2;
    if (!title) while (used.has(t)) t = 'New Playlist ' + k++;
    const p = { id: 'up-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), title: t, desc: '', tracks: [...new Set(tracks)].filter(id => trackById(id)), colors: PLAYLIST_COLORS[n % PLAYLIST_COLORS.length], created: Date.now() };
    state.playlists.unshift(p);
    changed();
    return p.id;
  },
  rename(id, title) { const p = userPlaylist(id); if (!p || p.title === title) return; p.title = title; changed('rename'); },
  setDescription(id, desc) { const p = userPlaylist(id); if (!p) return; p.desc = desc; changed('rename'); },
  deletePlaylist(id) { const i = state.playlists.findIndex(p => p.id === id); if (i < 0) return; state.playlists.splice(i, 1); state.recent = state.recent.filter(x => x !== id); changed(); },
  /** Add songs (skipping ones already there); returns how many were added. */
  addTracks(id, ids, at = -1) {
    const p = userPlaylist(id);
    if (!p) return 0;
    const add = [...new Set(ids)].filter(t => trackById(t) && !p.tracks.includes(t));
    if (!add.length) return 0;
    if (at < 0 || at > p.tracks.length) at = p.tracks.length;
    p.tracks.splice(at, 0, ...add);
    add.forEach(t => { state.added[t] ||= Date.now(); });
    changed();
    return add.length;
  },
  removeTrack(id, trackId) { const p = userPlaylist(id); const i = p?.tracks.indexOf(trackId) ?? -1; if (i < 0) return; p.tracks.splice(i, 1); changed(); },
  moveTrack(id, trackId, to) {
    const p = userPlaylist(id);
    const from = p?.tracks.indexOf(trackId) ?? -1;
    if (from < 0) return;
    p.tracks.splice(from, 1);
    to = Math.max(0, Math.min(p.tracks.length, to > from ? to - 1 : to));
    p.tracks.splice(to, 0, trackId);
    if (to !== from) changed();
  },

  // ---- history
  get recent() { return state.recent.filter(id => collection(id)); },
  get played() { return state.played; },

  // ---- mixes (computed once per session so they don't shift while you listen)
  mixIds: () => MIXES.filter(id => collection(id)?.tracks.length),

  /** Cover art for any id the app shows (catalog or library). */
  art(id) {
    if (id === 'liked') return likedCover();
    const p = userPlaylist(id);
    if (p) return mosaicCover(p.tracks.map(t => trackById(t)?.album).filter(Boolean), id);
    if (id?.startsWith('mix-')) { const m = mixes()[id]; return m ? (m.art ||= textCover(m.title, m.colors, id, 'mix')) : null; }
    return artwork(id);
  },
};

// ---------------------------------------------------------------------------- mixes
let mixCache = null;
function topGenres() {
  const score = new Map(GENRES.map((g, i) => [g.id, (GENRES.length - i) * 0.01]));
  const bump = (gid, w) => gid && score.set(gid, (score.get(gid) || 0) + w);
  state.liked.forEach(id => bump(genreOfTrack(trackById(id))?.id, 3));
  state.saved.forEach(id => { const a = albumById(id); if (a) bump(a.genreId, 4); const p = playlistById(id); p?.genres?.forEach(g => bump(g, 2)); });
  state.following.forEach(id => bump(artistById(id)?.genre, 4));
  state.played.forEach(id => bump(genreOfTrack(trackById(id) || {})?.id, 1));
  return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
}
function mixes() {
  if (mixCache) return mixCache;
  const week = Math.floor(Date.now() / (7 * 864e5));
  const gs = topGenres();
  const out = {};
  const likedArtists = new Set(state.liked.map(id => trackById(id)?.artistId));
  const build = (id, title, gids, n, filter = () => true) => {
    const r = rng(id + week);
    const pool = TRACKS.filter(t => gids.includes(albumById(t.album).genreId) && filter(t));
    const w = pool.map(t => [t, (likedArtists.has(t.artistId) ? 1.6 : 1) * Math.log10(t.plays + 10) * (0.3 + r())]).sort((a, b) => b[1] - a[1]);
    const ids = [], per = {};
    for (const [t] of w) { if ((per[t.artistId] = (per[t.artistId] || 0) + 1) > 3) continue; ids.push(t.id); if (ids.length >= n) break; }
    const names = [...new Set(ids.slice(0, 8).map(t => artistById(trackById(t).artistId).name))].slice(0, 3);
    const g = genreById(gids[0]);
    return { id, title, gids, tracks: ids, colors: g.colors, desc: names.join(', ') + ' and more' };
  };
  for (let i = 0; i < 4; i++) out['mix-' + (i + 1)] = build('mix-' + (i + 1), 'Daily Mix ' + (i + 1), [gs[i], gs[(i + 4) % gs.length]].filter(Boolean), 24);
  out['mix-discover'] = { ...build('mix-discover', 'Weekly Discoveries', gs.slice(0, 4), 20, t => !state.liked.includes(t.id) && !state.saved.includes(t.album) && t.plays < 1500000), desc: 'Deep cuts picked for you, new every Monday.' };
  const fresh = NEW_RELEASES.flatMap(a => a.tracks.slice(0, 2).map(t => t.id)).slice(0, 24);
  out['mix-new'] = { id: 'mix-new', title: 'New This Week', tracks: fresh, colors: ['#ff4d6d', '#5a189a', '#ffd6e0'], desc: 'The newest albums, two songs each.' };
  const rep = [...new Set(state.played)].slice(0, 25);
  if (rep.length >= 4) out['mix-repeat'] = { id: 'mix-repeat', title: 'On Repeat', tracks: rep, colors: ['#ff9e00', '#9d0208', '#ffe8c2'], desc: 'The songs you keep coming back to.' };
  mixCache = out;
  return out;
}

addResolver(id => {
  if (id === 'liked') return { id, kind: 'playlist', liked: true, title: 'Liked Songs', artist: 'You', owner: 'You', desc: 'The songs you liked, newest first.', colors: ['#5b3cf5', '#8e7cf0', '#e9e4ff'], tracks: state.liked.map(trackById).filter(Boolean) };
  const p = userPlaylist(id);
  if (p) return { id, kind: 'playlist', user: true, title: p.title, artist: 'You', owner: 'You', desc: p.desc, colors: p.colors, tracks: p.tracks.map(trackById).filter(Boolean) };
  if (id.startsWith('mix-')) {
    const m = mixes()[id];
    if (m) return { id, kind: 'playlist', mix: true, title: m.title, artist: 'Made for You', owner: 'Made for You', desc: m.desc, colors: m.colors, tracks: m.tracks.map(trackById).filter(Boolean) };
  }
  return null;
});

// recently played sources and songs
player.on(kind => {
  if (kind !== 'track' || !player.track) return;
  const src = player.source;
  let dirty = false;
  if (src && collection(src) && !src.startsWith('search')) {
    const i = state.recent.indexOf(src);
    if (i !== 0) { if (i > 0) state.recent.splice(i, 1); state.recent.unshift(src); state.recent.length = Math.min(state.recent.length, 16); dirty = true; }
  }
  const t = player.track.id;
  if (state.played[0] !== t) { state.played.unshift(t); state.played.length = Math.min(state.played.length, 60); dirty = true; }
  if (dirty) changed('recent');
});

