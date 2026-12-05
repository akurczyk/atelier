// Music: a streaming-style catalog (lib/music-catalog.js — made-up artists, albums and songs,
// all synthesized live by lib/synth.js) plus your own library (lib/music-library.js).
// The window is the document: one view at a time — Home, Search results, an Artist, Album,
// Playlist or Genre page, or Your Library — navigated in place with back/forward history
// (Alt opens in a new window). Every control lives in the inspector: Now Playing and Browse
// (search, back/forward, Home, Library) on top, then the selected song and the current page's
// actions, Your Collections and Up Next, and collapsed Playback, Equalizer and Song Info.
// One global player is shared by all Music windows; closing the window that started playback
// stops it. Drag songs, albums or playlists onto one of your playlist windows to add them.
import { h, rafThrottle, toast, fmtShortcut, modDown } from '../core/util.js';
import { icon } from '../core/icons.js';
import { dnd } from '../core/dnd.js';
import { player, EQ_PRESETS } from './lib/synth.js';
import {
  collection, trackById, albumById, artistById, genreById, artistOf, fmtTime, fmtCount, search as searchCatalog,
  ARTISTS, ALBUMS, PLAYLISTS, GENRES, NEW_RELEASES, topTracksOfArtist, topTracksOfGenre,
  trackURL, parseMusicURL, collectionURL, similarTracks, lyricsFor,
} from './lib/music-catalog.js';
import { lib } from './lib/music-library.js';
import { mountMusic, trackNodeId, payloadTracks } from './lib/music-mount.js';
import { MultiSel, rubberBand } from './lib/media-mount.js';
import { sortedContacts, contact } from './lib/people.js';

mountMusic(); // Home/Music: the library as a file drawer

const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + ' dB';
const art = id => lib.art(id);
const songs = n => n === 1 ? '1 song' : n + ' songs';
const HEART = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 20.3s-7.6-4.6-9.4-9.3C1.3 7.7 3.4 4.4 6.9 4.4c2.1 0 3.7 1.2 5.1 3 1.4-1.8 3-3 5.1-3 3.5 0 5.6 3.3 4.3 6.6-1.8 4.7-9.4 9.3-9.4 9.3Z"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2Z"/></svg>';

/** Which page shows an id: album, artist, genre or playlist (curated, mix, liked, yours). */
function kindOf(id) {
  if (albumById(id)) return 'album';
  if (artistById(id)) return 'artist';
  if (genreById(id)) return 'genre';
  return 'playlist';
}
const viewFor = id => ({ v: kindOf(id), id });
function cardInfo(id) {
  const c = collection(id);
  if (!c) return null;
  if (c.kind === 'album') return { title: c.title, sub: `${c.year} · ${c.artist}` };
  if (c.kind === 'artist') return { title: c.name, sub: 'Artist', round: true };
  if (c.kind === 'genre') return { title: c.name, sub: 'Genre' };
  if (c.liked) return { title: 'Liked Songs', sub: 'Playlist · ' + songs(c.tracks.length) };
  if (c.user) return { title: c.title, sub: 'Playlist · You' };
  return { title: c.title, sub: c.desc || 'Playlist' };
}
function validView(v) {
  if (!v || !v.v) return false;
  if (['home', 'search', 'library', 'lyrics'].includes(v.v)) return true;
  return !!collection(v.id);
}

class Music {
  mount(root, params, ctx) {
    this.ctx = ctx;
    this.ms = new MultiSel();
    this.libFilter = 'all';
    this.shareTo = '';
    this.root = h('div', { class: 'mu-root', tabIndex: 0, 'aria-label': 'Music' });
    root.append(this.root);
    this.emit = rafThrottle(() => this.ctx.emit('selectionchange', { sel: this.sel, view: this.view }));
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.off = player.on(kind => this.onPlayer(kind));
    this.offLib = lib.on(kind => this.onLib(kind));
    dnd.register(this.root, {
      accepts: p => !!this.dropMode(p),
      onOver: (p, e) => this.showDropLine(e.clientY),
      onLeave: () => this.showDropLine(null),
      onDrop: (p, info) => { this.showDropLine(null); this.onDrop(p, info); },
    });
    this.root.addEventListener('pointerdown', e => this.maybeBand(e));
    const link = params.url ? parseMusicURL(params.url) : null;
    if (link?.track) params = { ...params, track: link.track };
    else if (link?.col) params = { ...params, col: link.col };
    const tr = params.track && trackById(params.track);
    let start = tr ? viewFor(tr.album) : params.view || (params.col ? viewFor(params.col) : { v: 'home' });
    if (!validView(start)) start = { v: 'home' };
    this.hist = [start];
    this.hi = 0;
    this.render();
    if (tr) { this.select(tr.id); if (params.play !== false) this.playTrack(tr.id); }
  }
  get sel() { const a = this.ms.anchor; return a != null && this.ms.has(a) ? a : this.ms.ids()[0] ?? null; }
  set sel(id) { this.ms.only(id); }
  /** Shared hooks: Music has no file document; the selection is mounted songs (mnt:music:<id>). */
  document() { return null; }
  selectedNodes() { return this.selIds().map(trackNodeId); }
  selIds() { return this.listIds.filter(id => this.ms.has(id)); }
  /** Open what a shared link points at (a song plays; an album / playlist opens). */
  openLink(url) {
    const x = parseMusicURL(url);
    if (!x) return false;
    if (x.track) { const t = trackById(x.track); this.go(viewFor(t.album)); this.select(t.id); this.playTrack(t.id); }
    else this.openId(x.col);
    return true;
  }
  unmount() {
    this.off?.(); this.offLib?.();
    clearTimeout(this.searchT);
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    dnd.unregister(this.root);
    if (player.owner === this) player.stop();
  }
  focus() { this.root.focus({ preventScroll: true }); }
  serialize() { return { view: this.view }; }
  get view() { return this.hist[this.hi]; }

  // ------------------------------------------------------------------ navigation
  /** Open a view in place (Alt: in a new window). */
  go(view, e) {
    if (e?.altKey) { this.ctx.open('music', { view }); return; }
    const cur = this.view;
    if (cur && JSON.stringify(cur) === JSON.stringify(view)) { this.root.scrollTop = 0; return; }
    this.hist = this.hist.slice(0, this.hi + 1);
    this.hist.push(view);
    if (this.hist.length > 60) this.hist.shift();
    this.hi = this.hist.length - 1;
    this.sel = null;
    this.render();
  }
  replace(view) { this.hist[this.hi] = view; this.sel = null; this.render(true); }
  openId(id, e) { this.go(viewFor(id), e); }
  back() { if (this.hi > 0) { this.hi--; this.sel = null; this.render(); } }
  forward() { if (this.hi < this.hist.length - 1) { this.hi++; this.sel = null; this.render(); } }
  search(q) {
    const view = { v: 'search', q };
    if (this.view.v === 'search') { if ((this.view.q || '').trim() !== q.trim()) this.replace(view); } else this.go(view);
  }

  // ------------------------------------------------------------------ rendering
  render(keepScroll = false) {
    if (!validView(this.view)) this.hist[this.hi] = this.view?.v === 'playlist' ? { v: 'library' } : { v: 'home' };
    const v = this.view;
    const top = keepScroll ? this.root.scrollTop : 0;
    this.rows = new Map();
    this.listIds = [];
    this.listSrc = null;
    this.viz = null;
    this.lyr = null;
    const page = { lyrics: () => this.pageLyrics(), home: () => this.pageHome(), search: () => this.pageSearch(v.q || ''), library: () => this.pageLibrary(), album: () => this.pageAlbum(v.id),
      artist: () => this.pageArtist(v.id), genre: () => this.pageGenre(v.id), playlist: () => this.pagePlaylist(v.id) }[v.v]();
    this.colors = page.colors || ['#7c8cff', '#c06c84', '#dfe3ff'];
    this.srcId = page.src || null;
    this.root.dataset.view = v.v;
    ['--mu-c1', '--mu-c2', '--mu-c3'].forEach((k, i) => this.root.style.setProperty(k, this.colors[i]));
    this.root.replaceChildren(...page.nodes.filter(Boolean));
    for (const id of this.ms.ids()) if (!this.rows.has(id)) this.ms.set.delete(id);
    for (const id of this.ms.ids()) this.rows.get(id).classList.add('sel');
    this.root.scrollTop = top;
    this.ro?.disconnect();
    if (this.viz) { this.ro = new ResizeObserver(() => this.sizeViz()); this.ro.observe(this.viz); }
    cancelAnimationFrame(this.raf); this.raf = 0;
    this.markRows();
    this.ctx.setTitle(page.title);
    this.ctx.persist?.();
    this.emit();
  }

  // ---- building blocks
  link(text, id, cls = 'mu-link') {
    const a = h('span', { class: cls, role: 'link' }, text);
    a.addEventListener('click', e => { e.stopPropagation(); this.openId(id, e); });
    return a;
  }
  heart(t) {
    const b = h('span', { class: 'mu-heart', role: 'button', title: 'Like', html: HEART });
    b.addEventListener('pointerdown', e => e.stopPropagation());
    b.addEventListener('click', e => { e.stopPropagation(); const on = lib.toggleLike(t.id); toast(on ? `Added “${t.title}” to Liked Songs` : `Removed “${t.title}” from Liked Songs`); });
    return b;
  }
  /** A song list; double-click plays it as a queue named `src`. */
  trackList(tracks, { src, numbers = 'index', thumbs = false, album = false, editable = null } = {}) {
    this.listSrc = src;
    this.listIds = tracks.map(t => t.id);
    const list = h('div', { class: 'mu-tracks' + (thumbs ? ' thumbs' : '') + (album ? ' with-album' : ''), role: 'listbox', 'aria-label': 'Songs' });
    tracks.forEach((t, i) => {
      const al = albumById(t.album), ar = artistOf(t);
      const row = h('div', { class: 'mu-row', role: 'option', dataset: { id: t.id } },
        h('span', { class: 'mu-num' }, h('span', { class: 'mu-n' }, String(numbers === 'no' ? t.no : i + 1)), h('span', { class: 'mu-eq' }, h('i'), h('i'), h('i'))),
        thumbs ? h('img', { class: 'mu-thumb', src: art(t.album), alt: '', draggable: false, loading: 'lazy' }) : null,
        h('span', { class: 'mu-tt' }, h('span', { class: 'mu-title' }, t.title),
          h('span', { class: 'mu-sub' }, numbers === 'no' && !thumbs ? t.sound : this.link(ar.name, ar.id))),
        album ? h('span', { class: 'mu-alb' }, this.link(al.title, al.id)) : null,
        this.heart(t),
        h('span', { class: 'mu-dur' }, h('span', { class: 'mu-dl', title: 'Downloaded — available offline' }, icon('download', 12, 2.2)), fmtTime(t.duration)));
      row.classList.toggle('liked', lib.isLiked(t.id));
      row.classList.toggle('downloaded', lib.isDownloaded(t.id));
      row.addEventListener('pointerdown', e => { if (e.button === 0 && !e.target.closest('.mu-link, .mu-heart')) this.select(t.id, e); });
      row.addEventListener('click', e => { if (!modDown(e) && !e.shiftKey && this.ms.size > 1 && !e.target.closest('.mu-link, .mu-heart')) this.select(t.id); });
      row.addEventListener('contextmenu', () => { if (!this.ms.has(t.id)) this.select(t.id); });
      row.addEventListener('dblclick', e => { if (!e.target.closest('.mu-link, .mu-heart')) this.playTrack(t.id); });
      dnd.draggable(row, () => this.trackPayload(this.ms.has(t.id) ? this.selIds() : [t.id], editable), { filter: e => !e.target.closest('.mu-heart') });
      this.rows.set(t.id, row);
      list.append(row);
    });
    return list;
  }
  /** Songs travel as mounted files (mnt:music:<id>) — Files drops them into Home/Music folders,
   *  Messages sends them as playable attachments — and carry `music` for Music's own windows. */
  trackPayload(ids, from = null) {
    const t = trackById(ids[0]);
    return { type: 'file', id: trackNodeId(ids[0]), ids: ids.length > 1 ? ids.map(trackNodeId) : null, name: ids.length > 1 ? songs(ids.length) : t.title, kind: 'track',
      url: trackURL(t), title: t.title, music: { kind: 'track', ids, from } };
  }
  card(id, opts = {}) {
    const info = cardInfo(id);
    if (!info) return null;
    const play = h('button', { class: 'mu-cplay', title: 'Play', 'aria-label': 'Play ' + info.title, html: PLAY });
    play.addEventListener('pointerdown', e => e.stopPropagation());
    play.addEventListener('click', e => { e.stopPropagation(); this.playId(id); });
    const el = h('div', { class: 'mu-card' + (info.round ? ' round' : ''), role: 'link', dataset: { id }, title: info.title },
      h('div', { class: 'mu-cover' }, h('img', { src: art(id), alt: '', draggable: false, loading: 'lazy' }), play),
      h('div', { class: 'mu-ct' }, info.title),
      h('div', { class: 'mu-cs' }, opts.sub || info.sub));
    el.addEventListener('click', e => this.openId(id, e));
    if (kindOf(id) !== 'genre') dnd.draggable(el, () => this.colPayload(id, info.title), { filter: e => !e.target.closest('.mu-cplay') });
    return el;
  }
  colPayload(id, title) {
    const k = kindOf(id);
    return { type: 'link', url: collectionURL(id, k), title, music: { kind: k, id } };
  }
  shelf(title, ids, { wrap = false, sub, more } = {}) {
    const cards = ids.map(id => this.card(id, { sub: sub?.(id) })).filter(Boolean);
    if (!cards.length) return null;
    const head = h('h2', null, title);
    if (more) { const m = h('span', { class: 'mu-more', role: 'link' }, 'Show all'); m.addEventListener('click', e => this.go(more, e)); head.append(m); }
    return h('section', { class: 'mu-shelf' }, head, h('div', { class: 'mu-grid' + (wrap ? '' : ' one-row') }, cards));
  }
  genreTiles(gs) {
    return h('div', { class: 'mu-genres' }, gs.map(g => {
      const cover = ALBUMS.find(a => a.genreId === g.id && a.type === 'Album') || ALBUMS.find(a => a.genreId === g.id);
      const el = h('div', { class: 'mu-gtile', role: 'link', style: { '--gt': g.colors[0], '--gt2': g.colors[1] } },
        h('span', null, g.name), cover ? h('img', { src: art(cover.id), alt: '', draggable: false, loading: 'lazy' }) : null);
      el.addEventListener('click', e => this.openId(g.id, e));
      return el;
    }));
  }
  docHead({ id, kind, title, by, facts, desc, viz = true }) {
    if (viz) this.viz = h('canvas', { class: 'mu-viz', 'aria-hidden': 'true' });
    const cover = h('div', { class: 'mu-art' }, h('img', { src: art(id), alt: title + ' artwork', draggable: false }));
    if (kindOf(id) === 'album' || (kindOf(id) === 'playlist' && !lib.isEditable(id)))
      dnd.draggable(cover, () => this.colPayload(id, title));
    return h('header', { class: 'mu-head' }, cover,
      h('div', { class: 'mu-meta' },
        h('div', { class: 'mu-kind' }, kind),
        h('h1', null, title),
        desc ? h('div', { class: 'mu-desc' }, desc) : null,
        by ? h('div', { class: 'mu-by' }, by) : null,
        facts ? h('div', { class: 'mu-facts' }, facts) : null,
        this.viz));
  }
  totalMin(tracks) { const s = tracks.reduce((a, t) => a + t.duration, 0); return s >= 3600 ? `${Math.floor(s / 3600)} hr ${Math.round((s % 3600) / 60)} min` : `${Math.round(s / 60)} min`; }

  // ---- pages
  pageHome() {
    const hr = new Date().getHours();
    const greet = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
    const quickIds = [...new Set(['liked', ...lib.recent, ...lib.playlists.map(p => p.id), ...lib.saved])].slice(0, 8);
    const quick = h('div', { class: 'mu-quick' }, quickIds.map(id => {
      const info = cardInfo(id);
      if (!info) return null;
      const el = h('div', { class: 'mu-qt', role: 'link' }, h('img', { src: art(id), alt: '', draggable: false, class: info.round ? 'round' : null }), h('span', null, info.title));
      el.addEventListener('click', e => this.openId(id, e));
      el.addEventListener('dblclick', () => this.playId(id));
      return el;
    }));
    const popular = [...ARTISTS].sort((a, b) => b.pop - a.pop).slice(0, 12).map(a => a.id);
    const editorial = PLAYLISTS.filter(p => p.cover === 'text' && !p.id.endsWith('-essentials')).map(p => p.id);
    return {
      title: 'Home', colors: ['#6c8cff', '#c06c84', '#dfe3ff'],
      nodes: [
        h('header', { class: 'mu-hello' }, h('h1', null, greet)),
        quick,
        this.shelf('Made for You', lib.mixIds()),
        this.shelf('Recently Played', lib.recent.slice(0, 12)),
        this.shelf('New Releases', NEW_RELEASES.slice(0, 12).map(a => a.id), { more: { v: 'search', q: '2026' } }),
        this.shelf('Popular Playlists', editorial),
        this.shelf('Popular Artists', popular),
        h('section', { class: 'mu-shelf' }, h('h2', null, 'Browse Genres'), this.genreTiles(GENRES)),
        h('div', { class: 'mu-foot' }, `${ARTISTS.length} artists · ${ALBUMS.length} albums · ${ALBUMS.reduce((n, a) => n + a.tracks.length, 0)} songs — all made up, all synthesized live in your browser.`),
      ],
    };
  }
  pageSearch(q) {
    const qq = q.trim();
    const title = qq ? `Search “${qq}”` : 'Search';
    const head = h('header', { class: 'mu-hello' }, h('div', { class: 'mu-kind' }, 'Search'), h('h1', null, qq ? `“${qq}”` : 'Browse All'));
    let res = searchCatalog(q);
    if (qq === '2026') res = { ...res, albums: NEW_RELEASES };
    if (!res) return { title, nodes: [head, h('section', { class: 'mu-shelf' }, this.genreTiles(GENRES))] };
    const any = res.artists.length + res.albums.length + res.tracks.length + res.playlists.length + res.genres.length;
    if (!any) return { title, nodes: [head, h('div', { class: 'mu-empty' }, h('strong', null, `No results for “${qq}”`), h('span', null, 'Check the spelling, or try an artist, album, song, playlist or genre.')), h('section', { class: 'mu-shelf' }, h('h2', null, 'Browse All'), this.genreTiles(GENRES))] };
    // top result: a matching artist name, else the best album / playlist / song's album / genre
    const low = qq.toLowerCase();
    const topId = res.artists[0]?.name.toLowerCase().includes(low) ? res.artists[0].id
      : res.albums[0]?.title.toLowerCase().includes(low) ? res.albums[0].id
        : res.playlists[0]?.title.toLowerCase().includes(low) ? res.playlists[0].id
          : res.genres[0]?.id || res.tracks[0]?.album || res.albums[0]?.id || res.artists[0]?.id;
    const top = topId ? this.card(topId) : null;
    top?.classList.add('mu-top');
    const tracks = res.tracks.slice(0, 6);
    return {
      title, src: 'search:' + qq,
      nodes: [head,
        h('div', { class: 'mu-sres' },
          top ? h('section', { class: 'mu-shelf' }, h('h2', null, 'Top Result'), top) : null,
          tracks.length ? h('section', { class: 'mu-shelf mu-songs' }, h('h2', null, 'Songs'), this.trackList(tracks, { src: 'search:' + qq, thumbs: true })) : null),
        this.shelf('Artists', res.artists.slice(0, 12).map(a => a.id)),
        this.shelf('Albums', res.albums.slice(0, 18).map(a => a.id), { wrap: res.albums.length > 6 }),
        this.shelf('Playlists', res.playlists.slice(0, 12).map(p => p.id)),
        res.genres.length ? h('section', { class: 'mu-shelf' }, h('h2', null, 'Genres'), this.genreTiles(res.genres)) : null,
      ],
    };
  }
  pageAlbum(id) {
    const al = albumById(id), ar = artistById(al.artistId);
    const more = ar.albums.filter(x => x !== id);
    return {
      title: al.title, colors: al.colors, src: id,
      nodes: [
        this.docHead({ id, kind: al.type, title: al.title, by: h('span', { class: 'mu-byline' }, h('img', { src: art(ar.id), alt: '' }), this.link(ar.name, ar.id)),
          facts: h('span', null, this.link(al.genre, al.genreId, 'mu-link soft'), ` · ${al.year} · ${songs(al.tracks.length)}, ${this.totalMin(al.tracks)}`) }),
        this.trackList(al.tracks, { src: id, numbers: 'no' }),
        h('div', { class: 'mu-foot' }, `Released ${new Date(al.released + 'T12:00').toLocaleDateString(undefined, { dateStyle: 'long' })}. ℗ ${al.year} ${al.artist}. Synthesized live — no two plays are recorded.`),
        more.length ? this.shelf('More by ' + ar.name, more) : null,
      ],
    };
  }
  pagePlaylist(id) {
    const c = collection(id);
    const editable = lib.isEditable(id);
    const kind = c.liked || c.user ? 'Your Playlist' : c.mix ? 'Made for You' : 'Playlist';
    const nodes = [this.docHead({ id, kind, title: c.title, desc: c.desc, facts: `${c.owner} · ${songs(c.tracks.length)}${c.tracks.length ? ', ' + this.totalMin(c.tracks) : ''}` })];
    if (c.tracks.length) nodes.push(this.trackList(c.tracks, { src: id, thumbs: true, album: true, editable: editable ? id : null }));
    else nodes.push(h('div', { class: 'mu-empty mu-dropzone' }, icon('list-music', 30, 1.5),
      h('strong', null, c.liked ? 'Songs you like appear here' : 'Let’s find something for your playlist'),
      h('span', null, c.liked ? 'Select a song and choose Like in the inspector — or drag songs here.' : 'Search in the inspector, then drag songs, albums or playlists onto this window — or select a song anywhere and use Add to.')));
    if (editable && c.tracks.length) nodes.push(h('div', { class: 'mu-foot' }, 'Drag songs to reorder them. Drop songs, albums or playlists here to add them.'));
    else if (!c.liked && !editable && c.tracks.length) {
      const artists = [...new Set(c.tracks.map(t => t.artistId))].slice(0, 12);
      nodes.push(this.shelf('Artists in This Playlist', artists));
    }
    return { title: c.title, colors: c.colors, src: id, nodes };
  }
  pageArtist(id) {
    const a = artistById(id), g = genreById(a.genre);
    const top = topTracksOfArtist(id, 10);
    const fans = ARTISTS.filter(x => x.genre === a.genre && x.id !== id).sort((x, y) => y.pop - x.pop).map(x => x.id);
    const featured = PLAYLISTS.filter(p => p.tracks.some(t => trackById(t)?.artistId === id)).map(p => p.id);
    return {
      title: a.name, colors: a.colors, src: id,
      nodes: [
        h('header', { class: 'mu-hero' }, h('img', { class: 'mu-hero-pic', src: art(id), alt: '', draggable: false }),
          h('div', { class: 'mu-meta' }, h('div', { class: 'mu-kind' }, 'Artist'), h('h1', null, a.name),
            h('div', { class: 'mu-facts' }, `${a.listeners.toLocaleString()} monthly listeners · `, this.link(g.name, g.id, 'mu-link soft'), ` · since ${a.since}`))),
        h('section', { class: 'mu-shelf' }, h('h2', null, 'Popular'), this.trackList(top, { src: id, thumbs: true })),
        this.shelf('Discography', a.albums, { wrap: true, sub: x => `${albumById(x).year} · ${albumById(x).type}` }),
        this.shelf('Fans Also Like', fans),
        this.shelf('Featured On', featured),
      ],
    };
  }
  pageGenre(id) {
    const g = genreById(id);
    const albums = ALBUMS.filter(a => a.genreId === id).sort((x, y) => y.released.localeCompare(x.released)).map(a => a.id);
    const artists = ARTISTS.filter(a => a.genre === id).sort((x, y) => y.pop - x.pop).map(a => a.id);
    const pls = PLAYLISTS.filter(p => p.genres?.includes(id)).map(p => p.id);
    return {
      title: g.name, colors: g.colors, src: id,
      nodes: [
        h('header', { class: 'mu-band' }, h('div', { class: 'mu-kind' }, 'Genre'), h('h1', null, g.name), h('div', { class: 'mu-desc' }, g.blurb)),
        h('section', { class: 'mu-shelf' }, h('h2', null, 'Popular'), this.trackList(topTracksOfGenre(id, 10), { src: id, thumbs: true, album: true })),
        this.shelf('Playlists', pls),
        this.shelf('Artists', artists),
        this.shelf('Albums', albums, { wrap: true }),
      ],
    };
  }
  pageLibrary() {
    const f = this.libFilter;
    const pls = ['liked', ...lib.playlists.map(p => p.id), ...lib.saved.filter(id => kindOf(id) === 'playlist')].filter(id => collection(id));
    const albums = lib.saved.filter(id => albumById(id));
    const artists = lib.following.filter(id => artistById(id));
    const empty = txt => h('div', { class: 'mu-empty small' }, h('span', null, txt));
    const sec = (title, ids, none) => h('section', { class: 'mu-shelf' }, h('h2', null, title), ids.length ? h('div', { class: 'mu-grid' }, ids.map(id => this.card(id))) : empty(none));
    return {
      title: 'Your Library', colors: ['#8e7cf0', '#3d5afe', '#e9e4ff'],
      nodes: [
        h('header', { class: 'mu-hello' }, h('div', { class: 'mu-kind' }, 'Collection'), h('h1', null, 'Your Library'),
          h('div', { class: 'mu-facts' }, `${songs(lib.liked.length)} liked · ${lib.playlists.length} playlists · ${albums.length} albums · ${artists.length} artists`)),
        f === 'all' || f === 'playlists' ? sec('Playlists', pls, 'No playlists yet.') : null,
        f === 'all' || f === 'albums' ? sec('Albums', albums, 'Save albums with Save in the inspector.') : null,
        f === 'all' || f === 'artists' ? sec('Artists', artists, 'Follow artists from their page.') : null,
      ],
    };
  }

  // ------------------------------------------------------------------ selection & playback
  /** Click / Mod-click / Shift-click selection (no event: select just `id`; null clears). */
  select(id, e) {
    if (id == null) this.ms.clear();
    else if (!e) this.ms.only(id);
    else if (!this.ms.click(id, e, this.listIds)) return;
    this.syncSel(e?.shiftKey || modDown(e || {}) ? null : id);
  }
  selectAll() { this.ms.set = new Set(this.listIds); this.ms.anchor = this.listIds[0] ?? null; this.syncSel(); }
  syncSel(scrollTo) {
    for (const [tid, r] of this.rows) { const on = this.ms.has(tid); r.classList.toggle('sel', on); r.setAttribute('aria-selected', String(on)); }
    if (scrollTo) this.rows.get(scrollTo)?.scrollIntoView({ block: 'nearest' });
    this.emit();
  }
  /** Drag on empty space around song lists: a selection rectangle over the rows. */
  maybeBand(e) {
    if (!this.rows.size || e.target.closest('.mu-row, .mu-card, button, [role="link"], .mu-qt, .mu-gtile, img, canvas, input, .mu-lyr-line, .mu-heart')) return;
    if (rubberBand(e, this.root, {
      items: () => [...this.rows.values()], base: new Set(this.ms.set),
      onSelect: (set, done) => { if (set) this.ms.set = set; if (done) this.ms.anchor = this.selIds().pop() ?? null; this.syncSel(); },
    })) this.root.focus({ preventScroll: true });
  }

  // ---- lyrics: the playing song's (made-up) words, the current line lit and centred
  pageLyrics() {
    const t = player.track;
    const head = h('header', { class: 'mu-hello' }, h('div', { class: 'mu-kind' }, 'Lyrics'), h('h1', null, t ? t.title : 'Nothing Playing'));
    if (!t) return { title: 'Lyrics', nodes: [head, h('div', { class: 'mu-empty' }, icon('quote', 30, 1.5), h('strong', null, 'Play a song to see its lyrics'), h('span', null, 'The words follow along as it plays. Click a line to jump there.'))] };
    const al = albumById(t.album), ar = artistOf(t);
    head.append(h('div', { class: 'mu-by' }, h('span', { class: 'mu-byline' }, h('img', { src: art(t.album), alt: '' }), this.link(ar.name, ar.id), ' · ', this.link(al.title, al.id, 'mu-link soft'))));
    const lines = lyricsFor(t);
    const els = lines.map(l => {
      const el = h('p', { class: 'mu-lyr-line' + (l.text === '♪' ? ' gap' : ''), title: 'Play from ' + fmtTime(l.t) }, l.text);
      el.addEventListener('click', () => { player.seek(l.t); if (!player.playing) this.toggle(); });
      return el;
    });
    this.lyr = { id: t.id, lines, els, cur: -2 };
    requestAnimationFrame(() => this.updateLyrics(true));
    return { title: `Lyrics — ${t.title}`, colors: al.colors, nodes: [head, h('div', { class: 'mu-lyr' }, els), h('div', { class: 'mu-foot' }, 'Lyrics are generated for every song — like the music, they’re made up.')] };
  }
  updateLyrics(instant = false) {
    const L = this.lyr;
    if (this.view.v !== 'lyrics') return;
    if ((player.track?.id || null) !== (L?.id || null)) { this.render(); return; }
    if (!L) return;
    const pos = player.position;
    let i = -1;
    for (let k = 0; k < L.lines.length; k++) if (L.lines[k].t <= pos + 0.05) i = k;
    if (i === L.cur) return;
    L.cur = i;
    L.els.forEach((el, k) => { el.classList.toggle('on', k === i); el.classList.toggle('past', k < i); });
    const el = L.els[Math.max(0, i)];
    if (!el) return;
    const rr = this.root.getBoundingClientRect(), er = el.getBoundingClientRect();
    const top = this.root.scrollTop + (er.top - rr.top) - rr.height * 0.42 + er.height / 2;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.root.scrollTo({ top: Math.max(0, top), behavior: instant || reduce ? 'auto' : 'smooth' });
  }
  showLyrics(e) { this.go({ v: 'lyrics' }, e); }

  // ---- radio, downloads, likes and sharing (one song or many)
  startRadio(seedId) {
    let t = trackById(seedId), label;
    if (!t) {
      const c = collection(seedId);
      t = c?.kind === 'artist' ? topTracksOfArtist(seedId, 1)[0] : c?.tracks?.[0];
      if (c) label = `${c.title || c.name} Radio`;
    }
    if (!t) return;
    label ||= `${t.title} Radio`;
    let salt = 0;
    player.playRadio('radio:' + seedId, label, t.id, (ex, n) => similarTracks(t, n, ex, salt++), this);
    toast(`${label}: an endless mix of songs like it`);
  }
  likeMany(ids, on) {
    const n = lib.setLiked(ids, on);
    if (!n) { toast(on ? 'Already in Liked Songs' : 'Not in Liked Songs'); return; }
    toast(on ? `Added ${songs(n)} to Liked Songs` : `Removed ${songs(n)} from Liked Songs`, { undo: () => lib.setLiked(ids, !on) });
  }
  download(ids, on = true) {
    const n = lib.setDownloaded(ids, on);
    if (!n) { toast(on ? 'Already downloaded' : 'Nothing to remove'); return; }
    if (on) this.flashDownload(ids);
    toast(on ? `Downloaded ${songs(n)} — available offline` : `Removed ${songs(n)} from Downloaded`, { undo: () => lib.setDownloaded(ids, !on) });
  }
  /** A short progress sweep on the rows being downloaded (the "download" itself is instant). */
  flashDownload(ids) {
    ids.forEach((id, i) => { const r = this.rows.get(id); if (!r) return; r.style.setProperty('--dl-delay', Math.min(i, 12) * 60 + 'ms'); r.classList.remove('dl-anim'); void r.offsetWidth; r.classList.add('dl-anim'); });
  }
  playMany(ids) { if (ids.length === 1) this.playTrack(ids[0]); else player.playTracks(this.listSrc || 'selection', ids, ids[0], this); }
  playNextMany(ids) {
    if (!player.track) { player.playTracks(this.srcId || 'selection', ids, ids[0], this); return; }
    [...ids].reverse().forEach(id => player.playNext(id));
    toast(ids.length === 1 ? `“${trackById(ids[0]).title}” plays next` : `${songs(ids.length)} play next`);
  }
  share(how, url, title, sub = '') {
    if (how === 'copy') { navigator.clipboard?.writeText(url).catch(() => {}); toast('Link copied'); return; }
    const c = contact(this.shareTo);
    if (how === 'mail') {
      this.ctx.open('mail', { compose: { to: c?.email ? `${c.name} <${c.email}>` : '', subject: title, body: `Have a listen:\n\n${title}${sub ? ' — ' + sub : ''}\n${url}\n` } });
      return;
    }
    const win = this.ctx.open('messages', c ? { with: c.id } : {});
    win?.inst?.onDrop?.({ type: 'link', url, title: sub ? `${title} — ${sub}` : title });
    toast(c ? `Sent to ${c.name.split(' ')[0]}` : 'Sent in Messages');
  }
  shareTrack(how, t) { if (t) this.share(how, trackURL(t), t.title, artistOf(t).name); }
  shareCol(how, id) { const c = collection(id); if (c) this.share(how, collectionURL(id, kindOf(id)), c.title || c.name, c.kind === 'album' ? c.artist : ''); }

  // ---- right-click menus
  getContextMenu(e) {
    const row = e.target.closest('.mu-row');
    if (row) { if (!this.ms.has(row.dataset.id)) this.select(row.dataset.id); return this.tracksMenu(this.ms.has(row.dataset.id) ? this.selIds() : [row.dataset.id]); }
    const card = e.target.closest('.mu-card[data-id], .mu-qt[data-id]');
    if (card) return this.colMenu(card.dataset.id);
    if (e.target.closest('input, textarea')) return null;
    const v = this.view, items = [];
    if (v.v === 'lyrics') return [
      { label: player.playing ? 'Pause' : 'Play', icon: player.playing ? 'pause' : 'play', action: () => this.toggle() },
      { label: 'Go to Album', icon: 'disc', disabled: !player.track, action: () => this.openId(player.track.album) },
      { label: 'Copy Lyrics', icon: 'copy', disabled: !player.track, action: () => { navigator.clipboard?.writeText(lyricsFor(player.track).map(l => l.text).join('\n')).catch(() => {}); toast('Lyrics copied'); } },
    ];
    if (this.srcId && collection(this.srcId)?.tracks?.length) items.push(...this.colMenu(this.srcId, true), '-');
    if (this.listIds.length) items.push({ label: 'Select All', shortcut: 'Mod+A', action: () => this.selectAll() });
    items.push({ label: 'Back', icon: 'arrow-left', disabled: this.hi === 0, action: () => this.back() },
      { label: 'Forward', icon: 'arrow-right', disabled: this.hi >= this.hist.length - 1, action: () => this.forward() });
    return items;
  }
  tracksMenu(ids) {
    const one = ids.length === 1 ? trackById(ids[0]) : null, v = this.view;
    const liked = ids.every(id => lib.isLiked(id)), dl = ids.every(id => lib.isDownloaded(id));
    const editable = v.v === 'playlist' && lib.isEditable(v.id);
    return [
      { header: one ? one.title : `${songs(ids.length)} Selected` },
      { label: 'Play', icon: 'play', action: () => this.playMany(ids) },
      { label: 'Play Next', icon: 'list-music', action: () => this.playNextMany(ids) },
      { label: 'Start Radio', icon: 'sparkle', disabled: !one, action: () => this.startRadio(one.id) },
      '-',
      { label: liked ? 'Remove from Liked Songs' : 'Like', icon: 'heart', action: () => this.likeMany(ids, !liked) },
      { label: dl ? 'Remove Download' : 'Download', icon: 'download', action: () => this.download(ids, !dl) },
      '-',
      { header: 'Add to Playlist' },
      ...lib.playlists.slice(0, 6).map(p => ({ label: p.title, icon: 'list-music', disabled: editable && v.id === p.id, action: () => this.addTo(p.id, ids, one?.title) })),
      { label: 'New Playlist', icon: 'plus', action: () => this.addTo('new', ids) },
      '-',
      ...(one ? [
        { label: 'Go to Album', icon: 'disc', disabled: v.v === 'album' && v.id === one.album, action: () => this.openId(one.album) },
        { label: 'Go to Artist', icon: 'user', disabled: v.v === 'artist' && v.id === one.artistId, action: () => this.openId(one.artistId) },
        { label: 'Copy Link', icon: 'link', action: () => this.shareTrack('copy', one) },
        { label: 'Send in Messages', icon: 'message-circle', action: () => this.shareTrack('messages', one) },
      ] : []),
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(trackNodeId(ids[0])) },
      ...(editable ? ['-', { label: ids.length > 1 ? `Remove ${songs(ids.length)} from Playlist` : 'Remove from Playlist', icon: 'trash', danger: true, action: () => this.removeSelected() }] : []),
    ];
  }
  colMenu(id, here = false) {
    const c = collection(id);
    if (!c) return null;
    const k = kindOf(id), ids = (c.tracks || []).map(t => t.id), title = c.title || c.name;
    const dl = ids.length && ids.every(x => lib.isDownloaded(x));
    return [
      ...(here ? [] : [{ header: title }, { label: 'Open', icon: 'external', action: () => this.openId(id) }, { label: 'Open in New Window', action: () => this.ctx.open('music', { view: viewFor(id) }) }, '-']),
      { label: 'Play', icon: 'play', disabled: !ids.length, action: () => this.playId(id) },
      { label: 'Shuffle', icon: 'shuffle', disabled: !ids.length, action: () => this.playId(id, true) },
      { label: 'Start Radio', icon: 'sparkle', disabled: !ids.length || k === 'genre', action: () => this.startRadio(id) },
      '-',
      k === 'artist' ? { label: lib.isFollowing(id) ? 'Unfollow' : 'Follow', icon: 'user-plus', action: () => lib.toggleFollow(id) }
        : (k === 'album' || (k === 'playlist' && !c.user && !c.liked)) ? { label: lib.isSaved(id) ? 'Remove from Your Library' : 'Save to Your Library', icon: 'heart', action: () => lib.toggleSave(id) } : null,
      k !== 'genre' && k !== 'artist' ? { label: dl ? 'Remove Download' : 'Download', icon: 'download', disabled: !ids.length, action: () => this.download(ids, !dl) } : null,
      k !== 'genre' ? { label: 'Copy Link', icon: 'link', action: () => this.shareCol('copy', id) } : null,
      k !== 'genre' ? { label: 'Send in Messages', icon: 'message-circle', action: () => this.shareCol('messages', id) } : null,
      ...(c.user ? ['-', { label: 'Delete Playlist…', icon: 'trash', danger: true, action: () => this.deletePlaylist(id) }] : []),
    ].filter(Boolean);
  }
  playTrack(id) {
    if (this.listSrc && this.listIds.includes(id)) { player.playTracks(this.listSrc, this.listIds, id, this); return; }
    const al = albumById(trackById(id).album);
    player.playTracks(al.id, al.tracks.map(t => t.id), id, this);
  }
  playId(id, shuffle = false) {
    if (shuffle && !player.prefs.shuffle) player.setPref('shuffle', true);
    const c = collection(id);
    if (!c?.tracks.length) { toast('Nothing to play yet'); return; }
    player.playCollection(id, undefined, this);
  }
  playNext(id) {
    if (!player.track) { player.playTracks(this.srcId || 'single', [id], id, this); return; }
    player.playNext(id);
    toast(`“${trackById(id).title}” plays next`);
  }
  toggle() {
    if (!player.track) {
      if (this.sel) this.playTrack(this.sel);
      else if (this.listIds.length) player.playTracks(this.listSrc, this.listIds, undefined, this);
      else if (this.srcId && collection(this.srcId)?.tracks.length) this.playId(this.srcId);
      else player.play();
    } else { if (!player.owner) player.owner = this; player.toggle(); }
  }
  markRows() {
    const cur = player.track?.id;
    for (const [id, r] of this.rows) {
      const on = id === cur;
      r.classList.toggle('current', on);
      r.classList.toggle('playing', on && player.playing);
    }
    this.root.classList.toggle('is-playing', !!this.srcId && player.source === this.srcId && player.playing);
    for (const c of this.root.querySelectorAll('.mu-card')) c.classList.toggle('playing', player.playing && player.source === c.dataset.id);
    this.loopViz();
  }
  markLikes() { for (const [id, r] of this.rows) { r.classList.toggle('liked', lib.isLiked(id)); r.classList.toggle('downloaded', lib.isDownloaded(id)); } }
  onKey(e) {
    if (e.target !== this.root) return;
    const ids = this.listIds;
    if (modDown(e) && e.key.toLowerCase() === 'a' && ids.length) { e.preventDefault(); this.selectAll(); return; }
    const i = ids.indexOf(this.sel);
    if (e.key === ' ' && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      this.toggle();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && ids.length) {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      const n = e.key === 'ArrowDown' ? (i < 0 ? 0 : Math.min(ids.length - 1, i + 1)) : (i < 0 ? ids.length - 1 : Math.max(0, i - 1));
      this.select(ids[n]);
    } else if (e.key === 'Enter' && this.sel && !e.altKey) {
      e.preventDefault();
      this.playTrack(this.sel);
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && this.sel && lib.isEditable(this.view.id)) {
      e.preventDefault();
      this.removeSelected();
    } else if (e.key === 'Escape' && this.ms.size) {
      this.select(null);
    }
  }
  onPlayer(kind) {
    if (kind !== 'tick') this.markRows();
    if (this.view.v === 'lyrics') this.updateLyrics();
    if (this.ctx.isActive()) this.emit();
  }
  onLib(kind) {
    const v = this.view;
    if (kind === 'recent' && v.v !== 'home') { if (this.ctx.isActive()) this.emit(); return; }
    const dependent = v.v === 'library' || v.v === 'home' || (v.v === 'playlist' && (v.id === 'liked' || lib.isUser(v.id) || !collection(v.id)));
    if (dependent) this.render(true);
    else { this.markLikes(); this.emit(); }
  }
  removeSelected() {
    const id = this.view.id, list = this.listIds, gone = this.selIds();
    if (!gone.length) return;
    const before = collection(id).tracks.map(t => t.id);
    const next = list.slice(list.indexOf(gone[gone.length - 1]) + 1).find(x => !gone.includes(x)) || list.filter(x => !gone.includes(x)).pop() || null;
    gone.forEach(t => lib.removeTrack(id, t));
    toast(gone.length === 1 ? `Removed “${trackById(gone[0]).title}”` : `Removed ${songs(gone.length)}`, { undo: () => { const p = lib.playlists.find(x => x.id === id); if (p) { p.tracks.length = 0; lib.addTracks(id, before); } } });
    if (next) this.select(next);
  }
  moveSelected(d) {
    const i = this.listIds.indexOf(this.sel);
    if (i < 0) return;
    lib.moveTrack(this.view.id, this.sel, d < 0 ? i - 1 : i + 2);
  }

  // ------------------------------------------------------------------ adding & drops
  addTo(pid, ids, label) {
    if (!pid || !ids.length) { this.emit(); return; }
    if (pid === 'new') {
      const id = lib.createPlaylist(null, ids);
      this.ctx.open('music', { view: { v: 'playlist', id } });
      return;
    }
    const c = collection(pid);
    const n = lib.addTracks(pid, ids);
    toast(n ? `Added ${label && ids.length === 1 ? '“' + label + '”' : songs(n)} to “${c.title}”` : `Already in “${c.title}”`, n ? { undo: () => ids.forEach(t => lib.removeTrack(pid, t)) } : undefined);
    this.emit();
  }
  addToField(id, getIds, label) {
    return { type: 'select', id, label: 'Add to', value: '',
      options: [{ value: '', label: 'Choose a playlist…' }, ...lib.playlists.map(p => ({ value: p.id, label: p.title })), { value: 'new', label: 'New Playlist…' }],
      onChange: v => this.addTo(v, getIds(), label) };
  }
  newPlaylist() {
    const id = lib.createPlaylist();
    this.ctx.open('music', { view: { v: 'playlist', id } });
  }
  dropMode(p) {
    if (!p) return null;
    if (p.type === 'link' && !p.music && parseMusicURL(p.url)) return 'open';
    const ext = !p.music && p.type === 'file' ? payloadTracks(p) : null; // songs from Files (Home/Music)
    const m = p.music || (ext?.length ? { kind: 'track', ids: ext } : null), v = this.view;
    if (!m) return null;
    if (ext && v.v !== 'playlist') return 'play';
    if (v.v !== 'playlist' || !['track', 'album', 'playlist'].includes(m.kind)) return null;
    if (lib.isEditable(v.id)) return 'add';
    if (v.id === 'liked' && m.kind === 'track') return 'like';
    return null;
  }
  acceptsDrop(p) { return !!this.dropMode(p); }
  dropIndex(y) {
    if (y == null) return -1;
    const rows = [...this.rows.values()];
    for (let i = 0; i < rows.length; i++) { const r = rows[i].getBoundingClientRect(); if (y < r.top + r.height / 2) return i; }
    return rows.length;
  }
  showDropLine(y) {
    for (const r of this.rows.values()) r.classList.remove('drop-before', 'drop-after');
    if (y == null || this.dropMode(dnd.active?.payload) !== 'add') return;
    const rows = [...this.rows.values()], i = this.dropIndex(y);
    if (!rows.length) return;
    if (i < rows.length) rows[i].classList.add('drop-before'); else rows[rows.length - 1].classList.add('drop-after');
  }
  onDrop(p, info = {}) {
    const mode = this.dropMode(p);
    if (!mode) return;
    if (mode === 'open') { this.openLink(p.url); return; }
    const m = p.music || { kind: 'track', ids: payloadTracks(p) }, pid = this.view.id;
    if (mode === 'play') { player.playTracks('selection', m.ids, m.ids[0], this); return; }
    if (mode === 'like') { const n = lib.setLiked(m.ids, true); toast(n ? 'Added to Liked Songs' : 'Already in Liked Songs'); return; }
    const at = this.dropIndex(info.y);
    if (m.kind === 'track' && m.from === pid) { lib.moveTrack(pid, m.ids[0], at < 0 ? this.listIds.length : at); return; }
    const ids = m.kind === 'track' ? m.ids : (collection(m.id)?.tracks || []).map(t => t.id);
    const n = lib.addTracks(pid, ids, at);
    toast(n ? `Added ${songs(n)} to “${collection(pid).title}”` : `Already in “${collection(pid).title}”`);
  }

  // ------------------------------------------------------------------ visualizer
  sizeViz() {
    const c = this.viz;
    if (!c) return;
    const r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    c.width = Math.max(1, Math.round(r.width * dpr)); c.height = Math.max(1, Math.round(r.height * dpr));
    this.drawViz(true);
  }
  loopViz() {
    const want = !!this.viz && player.playing && player.source === this.srcId && player.prefs.visualizer;
    if (want && !this.raf) {
      const step = () => { this.drawViz(); this.raf = requestAnimationFrame(step); };
      this.raf = requestAnimationFrame(step);
    } else if (!want && this.raf) {
      cancelAnimationFrame(this.raf); this.raf = 0;
      this.drawViz(true);
    } else if (!want) this.drawViz(true);
  }
  drawViz(idle = false) {
    const c = this.viz;
    if (!c) return;
    const g = c.getContext('2d'), W = c.width, H = c.height;
    if (!W || !H) return;
    g.clearRect(0, 0, W, H);
    if (!player.prefs.visualizer) return;
    const N = Math.max(12, Math.min(56, Math.floor(W / (9 * (devicePixelRatio || 1)))));
    const bw = W / N, gap = Math.max(1.5, bw * 0.32), r = (bw - gap) / 2;
    let data = null;
    if (!idle && player.analyser) { data = this.fft ||= new Uint8Array(player.analyser.frequencyBinCount); player.analyser.getByteFrequencyData(data); }
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, this.colors[0]); grad.addColorStop(1, this.colors[1]);
    g.fillStyle = grad;
    for (let i = 0; i < N; i++) {
      let v = 0;
      if (data) {
        // log-spaced bands from 50 Hz to 9 kHz; highs get a gentle tilt so the whole row moves
        const hz = player.ac.sampleRate / player.analyser.fftSize, f = k => 50 * (180 ** (k / N));
        const a = Math.max(1, Math.floor(f(i) / hz)), b = Math.max(a + 1, Math.ceil(f(i + 1) / hz));
        let s = 0; for (let k = a; k < b; k++) s = Math.max(s, data[k]); v = s / 255;
        v = Math.min(1, Math.max(0, v * (0.85 + (i / N) * 0.5) - 0.12) * 1.15);
      }
      const bh = Math.max(r * 2, v * H);
      const x = i * bw + gap / 2, y = (H - bh) / 2;
      g.globalAlpha = data ? 0.55 + v * 0.45 : 0.28;
      g.beginPath(); g.roundRect ? g.roundRect(x, y, bw - gap, bh, r) : g.rect(x, y, bw - gap, bh); g.fill();
    }
    g.globalAlpha = 1;
  }

  // ------------------------------------------------------------------ menus
  likeSong(t) {
    if (!t) return;
    const on = lib.toggleLike(t.id);
    toast(on ? `Added “${t.title}” to Liked Songs` : `Removed “${t.title}” from Liked Songs`);
  }
  getMenu() {
    const p = player.prefs, st = this.sel && trackById(this.sel);
    return [
      { title: 'File', items: [
        { label: 'New Playlist', icon: 'plus', shortcut: 'Alt+N', action: () => this.newPlaylist() },
        { label: 'Open in New Window', icon: 'external', action: () => this.ctx.open('music', { view: this.view }) },
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => (st ? this.ctx.reveal(trackNodeId(st.id)) : this.ctx.open('files', { id: 'mnt:music' })) },
        ...(this.view.v === 'playlist' && collection(this.view.id)?.user ? ['-', { label: 'Delete Playlist…', icon: 'trash', action: () => this.deletePlaylist(this.view.id) }] : []),
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', disabled: !this.listIds.length, action: () => this.selectAll() },
        { label: 'Deselect All', disabled: !this.ms.size, action: () => this.select(null) },
        '-',
        { label: 'Copy Link', icon: 'link', disabled: !st && !player.track, action: () => this.shareTrack('copy', st || player.track) },
      ] },
      { title: 'Go', items: [
        { label: 'Back', icon: 'arrow-left', shortcut: 'Mod+[', disabled: this.hi === 0, action: () => this.back() },
        { label: 'Forward', icon: 'arrow-right', shortcut: 'Mod+]', disabled: this.hi >= this.hist.length - 1, action: () => this.forward() },
        '-',
        { label: 'Home', icon: 'home', checked: this.view.v === 'home', action: () => this.go({ v: 'home' }) },
        { label: 'Search', icon: 'search', checked: this.view.v === 'search', action: () => this.go({ v: 'search', q: '' }) },
        { label: 'Your Library', icon: 'layers', checked: this.view.v === 'library', action: () => this.go({ v: 'library' }) },
        { label: 'Liked Songs', action: () => this.go({ v: 'playlist', id: 'liked' }) },
        { label: 'Lyrics', icon: 'quote', checked: this.view.v === 'lyrics', action: () => this.showLyrics() },
        '-',
        { label: 'Show Now Playing', icon: 'disc', disabled: !player.track, action: () => this.openId(player.source && collection(player.source) ? player.source : player.track.album) },
      ] },
      { title: 'Controls', items: [
        { label: player.playing ? 'Pause' : 'Play', icon: player.playing ? 'pause' : 'play', shortcut: 'Alt+P', action: () => this.toggle() },
        { label: 'Next Song', icon: 'skip-forward', shortcut: 'Alt+.', disabled: !player.track, action: () => player.next() },
        { label: 'Previous Song', icon: 'skip-back', shortcut: 'Alt+,', disabled: !player.track, action: () => player.prev() },
        '-',
        { label: st ? 'Like Selected Song' : 'Like Playing Song', shortcut: 'Alt+L', disabled: !st && !player.track, action: () => this.likeSong(st || player.track) },
        { label: 'Start Radio', icon: 'sparkle', disabled: !st && !player.track, action: () => this.startRadio((st || player.track).id) },
        '-',
        { label: 'Volume Up', icon: 'volume', shortcut: 'Alt+ArrowUp', action: () => player.setPref('volume', Math.min(100, p.volume + 10)) },
        { label: 'Volume Down', icon: p.volume <= 10 ? 'volume-x' : 'volume', shortcut: 'Alt+ArrowDown', action: () => player.setPref('volume', Math.max(0, p.volume - 10)) },
        '-',
        { label: 'Shuffle', icon: 'shuffle', checked: p.shuffle, action: () => player.setPref('shuffle', !p.shuffle) },
        { label: 'Repeat Off', checked: p.repeat === 'off', action: () => player.setPref('repeat', 'off') },
        { label: 'Repeat All', icon: 'repeat', checked: p.repeat === 'all', action: () => player.setPref('repeat', 'all') },
        { label: 'Repeat One', icon: 'repeat-1', checked: p.repeat === 'one', action: () => player.setPref('repeat', 'one') },
      ] },
    ];
  }

  // ------------------------------------------------------------------ inspector
  getInspector() {
    const P = player, p = P.prefs, t = P.track, dur = t?.duration || 0, pos = t ? P.position : 0, v = this.view;
    const sections = [];
    sections.push({ title: 'Now Playing', fields: [
      { type: 'preview', id: 'art', className: 'mu-np-art', src: t ? art(t.album) : art(this.srcId && collection(this.srcId) ? this.srcId : 'liked') },
      { type: 'note', id: 'np-title', className: 'mu-np-title', text: t ? t.title : 'Not Playing' },
      { type: 'note', id: 'np-sub', className: 'mu-np-sub', text: t ? `${artistOf(t).name} — ${albumById(t.album).title}${P.radio ? ' · ' + P.radio.label : ''}` : 'Press play, or double-click a song' },
      { type: 'buttons', id: 'transport', className: 'mu-transport', buttons: [
        { icon: 'skip-back', title: 'Previous (Alt+,)', disabled: !t, action: () => P.prev() },
        { icon: 'play-pause', title: 'Play / Pause (Alt+P · Space)', primary: true, active: P.playing, action: () => this.toggle() },
        { icon: 'skip-forward', title: 'Next (Alt+.)', disabled: !t, action: () => P.next() },
      ] },
      { type: 'slider', id: 'pos', className: 'mu-pos', label: 'Position', min: 0, max: Math.max(1, Math.ceil(dur)), step: 0.5, value: pos,
        format: x => t ? `${fmtTime(x)}  ·  −${fmtTime(dur - x)}` : '0:00', onChange: x => P.seek(x) },
      { type: 'slider', id: 'vol', label: 'Volume', min: 0, max: 100, value: p.volume, default: 45, unit: '%', onInput: x => P.setPref('volume', x) },
      { type: 'buttons', id: 'np-act', grow: true, className: 'mu-np-act', buttons: [
        { label: 'Like', icon: 'heart', title: 'Like the playing song (Alt+L)', disabled: !t, active: !!t && lib.isLiked(t.id), action: () => this.likeSong(t) },
        { label: 'Lyrics', icon: 'quote', title: 'Show the lyrics, following along', disabled: !t, active: v.v === 'lyrics', action: e => (v.v === 'lyrics' ? this.back() : this.showLyrics(e)) },
        { label: 'Album', icon: 'disc', title: 'Go to Album', disabled: !t, action: () => t && this.openId(t.album) },
      ] },
    ] });

    sections.push({ title: 'Browse', fields: [
      { type: 'text', id: 'q', icon: 'search', placeholder: 'Artists, songs, albums…', value: v.v === 'search' ? v.q || '' : '',
        onInput: q => { clearTimeout(this.searchT); this.searchT = setTimeout(() => this.search(q), 140); },
        onChange: q => { clearTimeout(this.searchT); if (q.trim() && !(this.view.v === 'search' && this.view.q.trim() === q.trim())) this.search(q); } },
      { type: 'buttons', id: 'nav', className: 'mu-nav', buttons: [
        { icon: 'arrow-left', title: `Back (${fmtShortcut('Mod+[')})`, disabled: this.hi === 0, action: () => this.back() },
        { icon: 'arrow-right', title: `Forward (${fmtShortcut('Mod+]')})`, disabled: this.hi >= this.hist.length - 1, action: () => this.forward() },
        { label: 'Home', icon: 'home', active: v.v === 'home', action: () => this.go({ v: 'home' }) },
        { label: 'Library', icon: 'layers', active: v.v === 'library', action: () => this.go({ v: 'library' }) },
      ] },
    ] });

    // the selected song
    const many = this.selIds();
    const st = many.length <= 1 && this.sel ? trackById(this.sel) : null;
    const editable = v.v === 'playlist' && lib.isEditable(v.id);
    if (many.length > 1) {
      const liked = many.every(id => lib.isLiked(id)), dl = many.every(id => lib.isDownloaded(id));
      sections.push({ title: `${many.length} Selected`, fields: [
        { type: 'buttons', id: 'ms-play', grow: true, buttons: [
          { label: 'Play', icon: 'play', action: () => this.playMany(this.selIds()) },
          { label: 'Play Next', icon: 'list-music', action: () => this.playNextMany(this.selIds()) },
        ] },
        { type: 'buttons', id: 'ms-keep', grow: true, buttons: [
          { label: 'Like', icon: 'heart', active: liked, title: liked ? 'Remove from Liked Songs' : 'Add to Liked Songs', action: () => this.likeMany(this.selIds(), !liked) },
          { label: 'Download', icon: 'download', active: dl, title: dl ? 'Remove the downloads' : 'Make available offline', action: () => this.download(this.selIds(), !dl) },
          editable ? { icon: 'trash', danger: true, title: 'Remove from this playlist (Delete)', action: () => this.removeSelected() } : null,
        ].filter(Boolean) },
        this.addToField('ms-add', () => this.selIds()),
      ] });
    }
    if (st) {
      const i = this.listIds.indexOf(st.id);
      sections.push({ title: 'Song', fields: [
        { type: 'note', id: 'sel-name', className: 'mu-sel-name', text: `${st.title} — ${artistOf(st).name}` },
        { type: 'buttons', id: 'sel-btn', grow: true, buttons: [
          { label: 'Play', icon: 'play', action: () => this.playTrack(st.id) },
          { label: 'Next', icon: 'list-music', title: 'Play Next', disabled: t?.id === st.id, action: () => this.playNext(st.id) },
          { label: 'Radio', icon: 'sparkle', title: 'Start Radio: endless songs like this one', action: () => this.startRadio(st.id) },
        ] },
        { type: 'buttons', id: 'sel-go', grow: true, buttons: [
          { label: 'Like', icon: 'heart', title: 'Like (Alt+L)', active: lib.isLiked(st.id), action: () => this.likeSong(st) },
          { label: 'Download', icon: 'download', active: lib.isDownloaded(st.id), title: lib.isDownloaded(st.id) ? 'Remove Download' : 'Make available offline', action: () => this.download([st.id], !lib.isDownloaded(st.id)) },
        ] },
        { type: 'buttons', id: 'sel-rate', label: 'Rating', className: 'mu-rating', buttons: [1, 2, 3, 4, 5].map(i => ({ icon: 'star', title: `${i} star${i > 1 ? 's' : ''}`, active: i <= lib.rating(st.id), action: () => lib.setRating(st.id, i === lib.rating(st.id) ? 0 : i) })) },
        { type: 'buttons', id: 'sel-go2', grow: true, buttons: [
          { label: 'Artist', icon: 'user', title: 'Go to Artist', disabled: v.v === 'artist' && v.id === st.artistId, action: () => this.openId(st.artistId) },
          { label: 'Album', icon: 'disc', title: 'Go to Album', disabled: v.v === 'album' && v.id === st.album, action: () => this.openId(st.album) },
        ] },
        this.addToField('sel-add', () => [st.id], st.title),
        editable ? { type: 'buttons', id: 'sel-edit', grow: true, buttons: [
          { icon: 'arrow-up', title: 'Move Up', disabled: i <= 0, action: () => this.moveSelected(-1) },
          { icon: 'arrow-down', title: 'Move Down', disabled: i < 0 || i >= this.listIds.length - 1, action: () => this.moveSelected(1) },
          { label: 'Remove', icon: 'trash', danger: true, title: 'Remove from this playlist (Delete)', action: () => this.removeSelected() },
        ] } : null,
      ] });
    }

    // the page you're on
    const c = v.id ? collection(v.id) : null;
    const playRow = id => ({ type: 'buttons', id: 'doc-play', grow: true, buttons: [
      { label: 'Play', icon: 'play', primary: true, disabled: !collection(id)?.tracks.length, action: () => this.playId(id) },
      { label: 'Shuffle', icon: 'shuffle', disabled: !collection(id)?.tracks.length, action: () => this.playId(id, true) },
    ] });
    const saveBtn = id => ({ label: 'Save', icon: 'heart', title: 'Save to Your Library', active: lib.isSaved(id),
      action: () => { const on = lib.toggleSave(id); toast(on ? `Saved “${c.title}” to Your Library` : `Removed “${c.title}” from Your Library`); } });
    const dlBtn = id => {
      const ids = (collection(id)?.tracks || []).map(x => x.id), on = ids.length > 0 && ids.every(x => lib.isDownloaded(x));
      return { label: 'Download', icon: 'download', active: on, disabled: !ids.length, title: on ? 'Remove the downloads' : 'Make available offline', action: () => this.download(ids, !on) };
    };
    if (v.v === 'album' && c) {
      sections.push({ title: 'Album', fields: [
        playRow(v.id),
        { type: 'buttons', id: 'doc-keep', grow: true, buttons: [saveBtn(v.id), dlBtn(v.id)] },
        { type: 'buttons', id: 'doc-more', grow: true, buttons: [{ label: 'Radio', icon: 'sparkle', title: 'Start Radio from this album', action: () => this.startRadio(v.id) }, { label: 'Artist', icon: 'user', title: 'Go to Artist', action: () => this.openId(c.artistId) }] },
        this.addToField('doc-add', () => c.tracks.map(x => x.id)),
      ] });
    } else if (v.v === 'playlist' && c) {
      const fields = [];
      if (c.user) {
        fields.push({ type: 'text', id: 'pl-name', label: 'Name', value: c.title, selectOnFocus: true, onInput: x => x.trim() && lib.rename(v.id, x.trim()), onChange: x => { if (!x.trim()) this.emit(); } });
        fields.push({ type: 'textarea', id: 'pl-desc', label: 'Description', rows: 2, placeholder: 'Add an optional description', value: c.desc || '', onChange: x => lib.setDescription(v.id, x.trim()) });
      }
      fields.push(playRow(v.id));
      fields.push({ type: 'buttons', id: 'doc-keep', grow: true, buttons: [!c.user && !c.liked ? saveBtn(v.id) : null, dlBtn(v.id)].filter(Boolean) });
      if (!c.user) fields.push(this.addToField('doc-add', () => collection(v.id).tracks.map(x => x.id)));
      if (c.user) fields.push({ type: 'buttons', id: 'doc-del', grow: true, buttons: [{ label: 'Delete Playlist…', icon: 'trash', danger: true, action: () => this.deletePlaylist(v.id) }] });
      sections.push({ title: 'Playlist', fields });
    } else if (v.v === 'artist' && c) {
      sections.push({ title: 'Artist', fields: [
        playRow(v.id),
        { type: 'buttons', id: 'doc-keep', grow: true, buttons: [
          { label: 'Follow', icon: 'user-plus', active: lib.isFollowing(v.id), action: () => { const on = lib.toggleFollow(v.id); toast(on ? `Following ${c.name}` : `Unfollowed ${c.name}`); } },
          { label: 'Radio', icon: 'sparkle', title: `Start ${c.name} Radio`, action: () => this.startRadio(v.id) },
          { label: 'Genre', icon: 'hash', title: 'Go to Genre', action: () => this.openId(c.genre) },
        ] },
        this.addToField('doc-add', () => collection(v.id).tracks.map(x => x.id)),
      ] });
    } else if (v.v === 'genre' && c) {
      sections.push({ title: 'Genre', fields: [playRow(v.id)] });
    } else if (v.v === 'library') {
      sections.push({ title: 'Your Library', fields: [
        { type: 'segmented', id: 'lib-filter', value: this.libFilter, options: [{ value: 'all', label: 'All' }, { value: 'playlists', label: 'Playlists' }, { value: 'albums', label: 'Albums' }, { value: 'artists', label: 'Artists' }],
          onChange: x => { this.libFilter = x; this.render(true); } },
      ] });
    }

    // your collections
    const cols = ['liked', ...lib.playlists.map(x => x.id), ...lib.saved].filter(id => collection(id));
    sections.push({ title: 'Your Collections', action: { icon: 'plus', title: 'New Playlist (Alt+N)', action: () => this.newPlaylist() }, fields: [
      { type: 'list', id: 'cols', maxRows: 9, items: cols.map(id => {
        const cc = collection(id), info = cardInfo(id);
        return { id, label: info.title, sub: cc.kind === 'album' ? 'Album · ' + cc.artist : cc.liked ? songs(cc.tracks.length) : cc.user ? 'Playlist · ' + songs(cc.tracks.length) : 'Playlist',
          color: cc.colors?.[cc.kind === 'album' ? 1 : 0], active: v.id === id, badge: P.source === id && P.playing ? '♪' : '',
          action: e => this.openId(id, e), menu: () => this.colMenu(id) };
      }) },
      { type: 'note', id: 'cols-hint', text: 'Alt-click opens in a new window. Drag songs and albums onto a playlist window to add them. Your library is also in Files, under Home/Music.' },
    ] });

    const next = P.upNext(6);
    sections.push({ title: 'Up Next', fields: [{
      type: 'list', id: 'queue', empty: t ? (p.repeat === 'off' ? 'Last song in the queue' : 'Nothing queued') : 'Nothing playing',
      items: next.map(({ qi, track }) => ({ id: qi + ':' + track.id, label: track.title, sub: `${artistOf(track).name} · ${fmtTime(track.duration)}`, color: albumById(track.album).colors[1], action: () => P.jumpTo(qi) })),
    }] });

    const shareT = st || (many.length ? null : t);
    const shareId = !shareT && c && v.v !== 'genre' && !c.liked && !String(v.id).startsWith('mix-') ? v.id : null;
    if (shareT || shareId) {
      const go = how => (shareT ? this.shareTrack(how, shareT) : this.shareCol(how, shareId));
      sections.push({ title: 'Share', collapsed: true, fields: [
        { type: 'buttons', id: 'share', grow: true, buttons: [
          { label: 'Copy', icon: 'link', title: 'Copy a playable link', action: () => go('copy') },
          { label: 'Mail', icon: 'mail', title: 'Email a playable link', action: () => go('mail') },
          { label: 'Message', icon: 'message-circle', title: 'Send a playable link in Messages', action: () => go('messages') },
        ] },
        { type: 'select', id: 'share-to', label: 'To', value: this.shareTo, options: [{ value: '', label: 'Choose later' }, ...sortedContacts().map(x => ({ value: x.id, label: x.name }))], onChange: id => { this.shareTo = id; } },
        { type: 'note', id: 'share-note', text: shareT ? `Shares “${shareT.title}”. Opening the link plays it in Music.` : 'Opening the link shows it in Music.' },
      ] });
    }
    sections.push({ title: 'Playback', collapsed: true, fields: [
      { type: 'toggle', id: 'shuffle', label: 'Shuffle', value: p.shuffle, onChange: x => P.setPref('shuffle', x) },
      { type: 'segmented', id: 'repeat', label: 'Repeat', value: p.repeat, options: [{ value: 'off', label: 'Off' }, { value: 'all', label: 'All' }, { value: 'one', label: 'One' }], onChange: x => P.setPref('repeat', x) },
      { type: 'slider', id: 'xfade', label: 'Crossfade', min: 0, max: 8, value: p.crossfade, default: 0, format: x => (x ? x + ' s' : 'Off'), onInput: x => P.setPref('crossfade', x) },
      { type: 'toggle', id: 'viz', label: 'Visualizer', value: p.visualizer, onChange: x => P.setPref('visualizer', x) },
    ] });
    sections.push({ title: 'Equalizer', collapsed: true, fields: [
      { type: 'select', id: 'preset', label: 'Preset', value: p.preset, options: [...Object.entries(EQ_PRESETS).map(([value, x]) => ({ value, label: x.label })), { value: 'custom', label: 'Custom' }], onChange: x => x !== 'custom' && P.setPref('preset', x) },
      { type: 'slider', id: 'bass', label: 'Bass', min: -12, max: 12, value: p.bass, default: 0, format: signed, onInput: x => P.setPref('bass', x) },
      { type: 'slider', id: 'mid', label: 'Mid', min: -12, max: 12, value: p.mid, default: 0, format: signed, onInput: x => P.setPref('mid', x) },
      { type: 'slider', id: 'treble', label: 'Treble', min: -12, max: 12, value: p.treble, default: 0, format: signed, onInput: x => P.setPref('treble', x) },
      { type: 'slider', id: 'room', label: 'Room', min: 0, max: 100, value: p.room, default: 50, unit: '%', onInput: x => P.setPref('room', x) },
    ] });
    const it = st || t;
    sections.push({ title: 'Song Info', collapsed: true, fields: [
      { type: 'info', id: 'info', rows: [
        ['Title', it?.title], ['Artist', it && artistOf(it).name], ['Album', it && albumById(it.album).title], ['Genre', it && albumById(it.album).genre],
        ['Year', it && String(albumById(it.album).year)], ['Length', it && fmtTime(it.duration)], ['Plays', it && fmtCount(it.plays)],
        ['Tempo', it && it.bpm + ' BPM'], ['Key', it?.key], ['Sound', it?.sound],
        ['Added', it && lib.addedAt(it.id) ? new Date(lib.addedAt(it.id)).toLocaleDateString(undefined, { dateStyle: 'medium' }) : ''],
        ['Downloaded', it ? (lib.isDownloaded(it.id) ? 'Yes' : 'No') : ''],
      ] },
      { type: 'buttons', id: 'info-files', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', disabled: !it, action: () => this.ctx.reveal(trackNodeId(it.id)) }] },
      { type: 'note', id: 'info-note', text: 'Every song is synthesized live in your browser with the Web Audio API — the catalog is made up.' },
    ] });
    return { scope: 'music', sections };
  }
  async deletePlaylist(id) {
    const c = collection(id);
    const ok = await this.ctx.confirm({ title: `Delete “${c.title}”?`, message: 'The playlist is removed from Your Library. The songs stay in the catalog.', ok: 'Delete', danger: true });
    if (!ok) return;
    lib.deletePlaylist(id);
    toast(`Deleted “${c.title}”`);
  }
}

export default {
  id: 'music', name: 'Music', icon: 'music', description: 'Search a whole (made-up) world of music and keep your own collections', keywords: 'music audio songs album playlist player listen sound artist genre library stream',
  defaultSize: { w: 820, h: 660 },
  create: () => new Music(),
  /** Links this app opens (https://music.atelier.example/track/<id> …) → window params, or null. */
  openURL: url => (parseMusicURL(url) ? { url } : null),
};
