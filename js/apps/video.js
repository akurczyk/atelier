// Watch — a video app in the document-centric model. Every page is a document shown in the
// window: Home, Search results, a Channel, a Video, Subscriptions, the Library and its lists.
// The window shows only content; every control lives in the inspector: the player transport
// (or search + navigation) on top, the current video's actions and Up Next below, settings
// folded away. Opening a video navigates in place (Alt: new window); Pop Out opens a small
// floating player window. Footage and sound are generated live (lib/reels.js) — no network.
import { h, rafThrottle, toast, fmtShortcut, modDown } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { icon } from '../core/icons.js';
import { avatar } from '../core/inspector.js';
import { dnd } from '../core/dnd.js';
import { wm } from '../core/wm.js';
import { sortedContacts, contact } from './lib/people.js';
import {
  CHANNELS, VIDEOS, TOPICS, channelById, videoById, videosOf, videoURL, parseVideoURL, related, search, commentsFor,
  fmtTime, fmtCount, fmtAgo, initials, library, drawFrame, thumbnail, Soundtrack, chaptersOf, chapterAt, parseReel,
} from './lib/reels.js';
import { mountVideos, videoNodeId, payloadVideos, setLater, setLiked, downloadVideo, reelFor } from './lib/video-mount.js';
import { MultiSel, rubberBand } from './lib/media-mount.js';

mountVideos(); // Home/Videos: the Watch library as a file drawer
let miniId = null; // the one floating mini player window

const L = () => library.data;
const P = () => library.data.prefs;
const chAvatar = ch => ({ text: initials(ch.name), color: ch.color });
const QUALITY = { auto: 0, '1080p': 1080, '720p': 720, '480p': 480, '240p': 240 };
const SPEEDS = ['0.5', '1', '1.25', '1.5', '2'];
const LISTS = { later: 'Watch Later', liked: 'Liked Videos', history: 'History' };

function normalize(p = {}) {
  if (p.url && !p.v) { const x = parseVideoURL(p.url); if (x) p = { ...p, v: x.v, t: x.t }; }
  if (p.id && !p.v) { const n = vfs.get(p.id), v = n && parseReel(n.content); if (v) return { view: 'watch', v: v.id, t: +p.t || 0, doc: n.id, play: !!p.play }; }
  if (p.v && videoById(p.v)) return { view: 'watch', v: p.v, t: +p.t || 0, pip: !!p.pip, play: !!p.play, ...(p.doc && vfs.get(p.doc) ? { doc: p.doc } : {}) };
  if (p.view === 'search' && p.q) return { view: 'search', q: String(p.q) };
  if (p.view === 'channel' && channelById(p.ch)) return { view: 'channel', ch: p.ch };
  if (p.view === 'list' && (LISTS[p.list] || L().playlists.some(x => x.id === p.list))) return { view: 'list', list: p.list };
  if (p.view === 'library' || p.view === 'subs') return { view: p.view };
  return { view: 'home' };
}

class Watch {
  mount(root, params, ctx) {
    this.ctx = ctx;
    this.root = h('div', { class: 'vd-root', tabIndex: 0, 'aria-label': 'Watch' });
    root.append(this.root);
    this.hist = []; this.idx = -1;
    this.topic = 'All'; this.sort = 'relevance'; this.length = 'any'; this.chSort = 'latest'; this.cSort = 'top';
    this.shareTo = '';
    this.ms = new MultiSel();
    this.root.addEventListener('pointerdown', e => this.maybeBand(e));
    this.emit = rafThrottle(() => this.ctx.emit('selectionchange', { view: this.p?.view, v: this.v?.id }));
    this.offLib = library.on(kind => this.onLib(kind));
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.go(normalize(params));
  }
  unmount() {
    this.stopPlayer();
    this.offLib?.();
  }
  focus() { this.root.focus({ preventScroll: true }); }
  serialize() { return this.p.view === 'watch' ? { ...this.p, t: Math.floor(this.t || 0), play: false } : { ...this.p }; }
  acceptsDrop(p) { return (p.type === 'link' && !!parseVideoURL(p.url)) || (p.type === 'file' && payloadVideos(p).length > 0); }
  onDrop(p) {
    if (p.type === 'link') { const x = parseVideoURL(p.url); if (x) this.go({ view: 'watch', v: x.v, t: x.t, play: true }); return; }
    const ids = payloadVideos(p);
    const n = vfs.get(p.id);
    if (ids.length === 1 && n && !n.virtual) this.go({ id: n.id, play: true }); else if (ids.length) this.playList(ids);
  }
  /** Shared hooks: the .reel document shown (offline copy), and the selected videos. */
  document() { return this.p?.doc && vfs.get(this.p.doc) ? this.p.doc : null; }
  selectedNodes() { return this.selIds().map(videoNodeId); }
  selIds() { return [...this.root.querySelectorAll('.vd-card[data-id]')].map(el => el.dataset.id).filter((id, i, a) => this.ms.has(id) && a.indexOf(id) === i); }

  // ------------------------------------------------------------------ navigation
  go(p, { alt = false } = {}) {
    p = normalize(p);
    if (alt) { this.ctx.open('video', p); return; }
    const keep = this.leaving(p);
    if (this.p?.view === 'watch') this.hist[this.idx] = { ...this.p, t: Math.floor(this.t || 0), play: false };
    this.hist = this.hist.slice(0, this.idx + 1);
    this.hist.push(p); this.idx = this.hist.length - 1;
    this.show(p);
    if (keep) this.popMini(keep.v, keep.t);
  }
  /** Leaving a playing video for another page: it carries on in the mini player (Picture in Picture). */
  leaving(next) {
    if (this.p?.view !== 'watch' || this.p.pip || !this.playing || next.view === 'watch' || P().miniOnLeave === false) return null;
    return { v: this.v, t: this.t };
  }
  popMini(v, t) {
    const a = wm.area(), w = 400, hh = Math.round(w * 9 / 16) + 40, m = 24;
    if (miniId && wm.get(miniId)) wm.close(miniId);
    // the corner that the window you're in covers least
    const wr = wm.workspace().getBoundingClientRect(), er = this.ctx.el.getBoundingClientRect();
    const me = { l: er.left - wr.left, t: er.top - wr.top, r: er.right - wr.left, b: er.bottom - wr.top };
    const corners = [[a.w - w - m, a.h - hh - m], [m, a.h - hh - m], [a.w - w - m, m], [m, m]];
    const cover = ([x, y]) => Math.max(0, Math.min(x + w, me.r) - Math.max(x, me.l)) * Math.max(0, Math.min(y + hh, me.b) - Math.max(y, me.t));
    const [x, y] = corners.reduce((best, c) => (cover(c) < cover(best) - 1 ? c : best));
    const win = this.ctx.open('video', { v: v.id, t: Math.floor(t), pip: true, play: true }, { rect: { x, y, w, h: hh } });
    miniId = win?.id || null;
    wm.focus(this.ctx.id);
    if (win) toast(`“${v.title}” keeps playing in the mini player`);
  }
  back() { if (this.idx > 0) this.step(-1); }
  forward() { if (this.idx < this.hist.length - 1) this.step(1); }
  step(d) {
    const keep = this.leaving(this.hist[this.idx + d]);
    if (this.p?.view === 'watch') this.hist[this.idx] = { ...this.p, t: Math.floor(this.t || 0), play: false };
    this.idx += d;
    this.show(this.hist[this.idx]);
    if (keep) this.popMini(keep.v, keep.t);
  }
  show(p) {
    this.stopPlayer();
    this.p = p; this.v = null;
    this.ms.clear();
    this.root.classList.toggle('pip', !!p.pip);
    const view = {
      home: () => this.viewHome(), search: () => this.viewSearch(), channel: () => this.viewChannel(), watch: () => this.viewWatch(),
      library: () => this.viewLibrary(), subs: () => this.viewSubs(), list: () => this.viewList(),
    }[p.view]();
    this.root.replaceChildren(view);
    if (p.view === 'watch') { this.sizeCanvas(); if (p.play) this.play(); }
    this.root.scrollTop = 0;
    this.ctx.persist?.();
    this.emit();
  }
  rerender() {
    if (this.p.view === 'watch') return;
    const top = this.root.scrollTop, keep = new Set(this.ms.set);
    this.show(this.p);
    this.ms.set = new Set([...keep].filter(id => this.root.querySelector(`.vd-card[data-id="${CSS.escape(id)}"]`)));
    this.syncSel();
    this.root.scrollTop = top;
  }
  onLib(kind) {
    if (this.p.view === 'watch') { if (kind === 'comments') this.renderComments(); this.emit(); return; }
    if (['library', 'list', 'subs', 'home'].includes(this.p.view) || (this.p.view === 'channel' && kind === 'subs')) this.rerender();
    else this.emit();
  }

  // ------------------------------------------------------------------ building blocks
  card(v, { row = false, num = null } = {}) {
    const ch = channelById(v.ch), prog = L().progress[v.id];
    const el = h('button', { class: 'vd-card' + (row ? ' row' : '') + (this.ms.has(v.id) ? ' sel' : ''), title: v.title, dataset: { id: v.id } },
      num != null ? h('span', { class: 'vd-num' }, String(num)) : null,
      h('span', { class: 'vd-thumb' },
        h('img', { src: thumbnail(v), alt: '', draggable: false }),
        h('span', { class: 'vd-dur' }, fmtTime(v.dur)),
        prog ? h('span', { class: 'vd-prog' }, h('i', { style: { width: (prog / v.dur) * 100 + '%' } })) : null),
      h('span', { class: 'vd-ct' },
        row ? null : avatar(chAvatar(ch), 30),
        h('span', { class: 'vd-tt' },
          h('span', { class: 'vd-title' }, v.title),
          h('span', { class: 'vd-sub' }, ch.name),
          h('span', { class: 'vd-sub' }, `${fmtCount(v.views)} views · ${fmtAgo(v.days)}`),
          row && v.desc ? h('span', { class: 'vd-snip' }, v.desc.split('\n')[0]) : null)));
    el.addEventListener('click', e => {
      if (modDown(e) || e.shiftKey) { this.selectCard(v.id, e); return; }
      this.go({ view: 'watch', v: v.id, t: L().progress[v.id] || 0 }, { alt: e.altKey });
    });
    el.addEventListener('contextmenu', () => { if (!this.ms.has(v.id)) { this.ms.only(v.id); this.syncSel(); } });
    dnd.draggable(el, () => {
      const ids = this.ms.has(v.id) && this.ms.size > 1 ? this.selIds() : null;
      return ids ? { type: 'file', id: videoNodeId(ids[0]), ids: ids.map(videoNodeId), name: `${ids.length} Videos`, kind: 'video' } : { type: 'link', url: videoURL(v), title: v.title };
    });
    return el;
  }
  // ---- selection of cards: Mod-click toggles, Shift-click extends, rubber band on empty space
  selectCard(id, e) {
    const order = [...this.root.querySelectorAll('.vd-card[data-id]')].map(x => x.dataset.id);
    this.ms.click(id, e, order);
    this.syncSel();
  }
  syncSel() {
    for (const el of this.root.querySelectorAll('.vd-card[data-id]')) el.classList.toggle('sel', this.ms.has(el.dataset.id));
    this.emit();
  }
  maybeBand(e) {
    if (this.p?.view === 'watch' || e.target.closest('.vd-card, button, input, a, .vd-chlink')) return;
    if (!this.root.querySelector('.vd-card[data-id]')) return;
    rubberBand(e, this.root, {
      items: () => [...this.root.querySelectorAll('.vd-card[data-id]')], base: new Set(this.ms.set),
      onSelect: (set, done) => { if (set) this.ms.set = set; if (done) this.ms.anchor = this.selIds().pop() ?? null; this.syncSel(); },
    });
    this.root.focus({ preventScroll: true });
  }
  /** Lists the current page can remove from (Watch Later, Liked, History, a playlist). */
  removable() { return this.p.view === 'list' ? this.p.list : null; }
  removeFromList(ids, key = this.removable()) {
    if (!key || !ids.length) return;
    const d = L();
    if (key === 'history') {
      const before = d.history.slice();
      d.history = d.history.filter(x => !ids.includes(x.v)); library.commit('history');
      toast(`Removed ${ids.length === 1 ? '1 video' : ids.length + ' videos'} from History`, { undo: () => { d.history = before; library.commit('history'); } });
      return;
    }
    const arr = LISTS[key] ? d[key] : d.playlists.find(p => p.id === key)?.items;
    if (!arr) return;
    const before = arr.slice();
    const keep = arr.filter(x => !ids.includes(x));
    arr.length = 0; arr.push(...keep);
    library.commit(LISTS[key] ? key : 'list');
    toast(`Removed ${ids.length === 1 ? '1 video' : ids.length + ' videos'} from ${this.listName(key)}`, { undo: () => { arr.length = 0; arr.push(...before); library.commit(LISTS[key] ? key : 'list'); } });
  }
  bulk(kind, ids, on) {
    const n = kind === 'later' ? setLater(ids, on) : setLiked(ids, on);
    const name = kind === 'later' ? 'Watch Later' : 'Liked Videos';
    toast(n ? `${on ? 'Added' : 'Removed'} ${n === 1 ? '1 video' : n + ' videos'} ${on ? 'to' : 'from'} ${name}` : (on ? `Already in ${name}` : `Not in ${name}`), n ? { undo: () => (kind === 'later' ? setLater(ids, !on) : setLiked(ids, !on)) } : undefined);
  }
  download(v = this.v) {
    if (!v) return;
    const { node, created } = downloadVideo(v);
    if (!created) { this.ctx.reveal(node.id); return; }
    toast(`Downloaded “${v.title}” to Downloads`, { undo: () => vfs.remove(node.id) });
    this.emit();
  }
  downloadMany(ids) {
    const made = ids.map(id => downloadVideo(videoById(id))).filter(x => x.created).map(x => x.node.id);
    toast(made.length ? `Downloaded ${made.length === 1 ? '1 video' : made.length + ' videos'} to Downloads` : 'Already downloaded', made.length ? { undo: () => made.forEach(id => vfs.remove(id)) } : undefined);
  }
  getContextMenu(e) {
    const card = e.target.closest('.vd-card[data-id]');
    if (card) {
      const ids = this.ms.has(card.dataset.id) ? this.selIds() : [card.dataset.id];
      return this.videosMenu(ids);
    }
    if (e.target.closest('input, textarea')) return null;
    if (this.p.view === 'watch') {
      const v = this.v;
      return [
        { label: this.playing ? 'Pause' : 'Play', icon: this.playing ? 'pause' : 'play', action: () => this.toggle() },
        ...this.chapters.length ? [{ header: 'Chapters' }, ...this.chapters.map((c, i) => ({ label: c.title, shortcut: fmtTime(c.t), checked: i === chapterAt(this.chapters, this.t), action: () => { this.seek(c.t); if (!this.playing) this.play(); } }))] : [],
        '-',
        { label: 'Pop Out Player', icon: 'pip', disabled: this.p.pip, action: () => this.popOut() },
        { label: reelFor(v.id) ? 'Show Download in Files' : 'Download for Offline', icon: 'download', action: () => this.download() },
        { label: 'Copy Link at Current Time', icon: 'link', action: () => this.copyLink() },
      ];
    }
    const items = [];
    if (this.root.querySelector('.vd-card[data-id]')) items.push({ label: 'Select All', shortcut: 'Mod+A', action: () => this.selectAll() });
    items.push({ label: 'Back', icon: 'arrow-left', disabled: this.idx <= 0, action: () => this.back() }, { label: 'Forward', icon: 'arrow-right', disabled: this.idx >= this.hist.length - 1, action: () => this.forward() });
    return items;
  }
  selectAll() { const all = [...this.root.querySelectorAll('.vd-card[data-id]')].map(x => x.dataset.id); this.ms.set = new Set(all); this.ms.anchor = all[0] ?? null; this.syncSel(); }
  videosMenu(ids) {
    const one = ids.length === 1 ? videoById(ids[0]) : null, d = L();
    const later = ids.every(id => d.later.includes(id)), liked = ids.every(id => d.liked.includes(id)), rem = this.removable();
    return [
      { header: one ? one.title : `${ids.length} Videos Selected` },
      { label: one ? 'Play' : 'Play All', icon: 'play', action: () => (one ? this.go({ view: 'watch', v: one.id, play: true }) : this.playList(ids)) },
      one ? { label: 'Open in New Window', icon: 'external', action: () => this.ctx.open('video', { v: one.id }) } : null,
      one ? { label: 'Play in Mini Player', icon: 'pip', action: () => this.popMini(one, d.progress[one.id] || 0) } : null,
      '-',
      { label: later ? 'Remove from Watch Later' : 'Save to Watch Later', icon: 'clock', action: () => this.bulk('later', ids, !later) },
      { label: liked ? 'Remove from Liked Videos' : 'Like', icon: 'thumbs-up', action: () => this.bulk('liked', ids, !liked) },
      { label: 'Download for Offline', icon: 'download', action: () => this.downloadMany(ids) },
      '-',
      one ? { label: 'Go to Channel', icon: 'user', action: () => this.go({ view: 'channel', ch: one.ch }) } : null,
      one ? { label: 'Copy Link', icon: 'link', action: () => { navigator.clipboard?.writeText(videoURL(one)).catch(() => {}); toast('Link copied'); } } : null,
      one ? { label: 'Send in Messages', icon: 'message-circle', action: () => { const prev = this.v; this.v = one; this.shareMessage(); this.v = prev; } } : null,
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(videoNodeId(ids[0])) },
      ...(rem ? ['-', { label: `Remove from ${this.listName(rem)}`, icon: 'trash', danger: true, action: () => this.removeFromList(ids) }] : []),
    ].filter(Boolean);
  }
  grid(list, empty = 'Nothing here yet') {
    return list.length ? h('div', { class: 'vd-grid' }, list.map(v => this.card(v))) : h('div', { class: 'vd-empty' }, empty);
  }
  heading(text, sub, onClick) {
    const el = h(onClick ? 'button' : 'h2', { class: 'vd-h2' + (onClick ? ' link' : '') }, text, sub ? h('span', null, sub) : null, onClick ? icon('chevron-right', 16, 2) : null);
    if (onClick) el.addEventListener('click', onClick);
    return el;
  }
  chLink(ch, size = 36, extra = null) {
    const el = h('button', { class: 'vd-chlink', title: 'Open ' + ch.name }, avatar(chAvatar(ch), size), h('span', { class: 'vd-chname' }, h('b', null, ch.name), extra ? h('small', null, extra) : null));
    el.addEventListener('click', e => this.go({ view: 'channel', ch: ch.id }, { alt: e.altKey }));
    return el;
  }

  // ------------------------------------------------------------------ views (documents)
  viewHome() {
    this.ctx.setTitle('Home');
    const vids = VIDEOS.filter(v => this.topic === 'All' || v.topic === this.topic).sort((a, b) => (a.days - b.days) + (b.views - a.views) / 4e6);
    const cont = Object.keys(L().progress).map(videoById).filter(Boolean).slice(0, 4);
    return h('div', { class: 'vd-page' },
      cont.length && this.topic === 'All' ? [this.heading('Continue Watching'), h('div', { class: 'vd-grid' }, cont.map(v => this.card(v)))] : null,
      this.heading(this.topic === 'All' ? 'Recommended' : this.topic),
      this.grid(vids));
  }
  viewSubs() {
    this.ctx.setTitle('Subscriptions');
    const subs = L().subs.map(channelById).filter(Boolean);
    const vids = VIDEOS.filter(v => L().subs.includes(v.ch)).sort((a, b) => a.days - b.days);
    return h('div', { class: 'vd-page' },
      subs.length ? h('div', { class: 'vd-subsrow' }, subs.map(ch => this.chLink(ch, 44))) : null,
      this.heading('Latest from your subscriptions'),
      this.grid(vids, 'Subscribe to channels to see their new videos here.'));
  }
  viewSearch() {
    const q = this.p.q;
    this.ctx.setTitle(`Search: ${q}`);
    let res = search(q);
    if (this.length === 'short') res = res.filter(v => v.dur < 300); else if (this.length === 'long') res = res.filter(v => v.dur > 600);
    if (this.sort === 'date') res.sort((a, b) => a.days - b.days); else if (this.sort === 'views') res.sort((a, b) => b.views - a.views);
    const chans = CHANNELS.filter(c => c.name.toLowerCase().includes(q.toLowerCase()));
    return h('div', { class: 'vd-page' },
      h('div', { class: 'vd-searchhead' }, `${res.length} ${res.length === 1 ? 'result' : 'results'} for `, h('b', null, `“${q}”`)),
      chans.map(ch => h('div', { class: 'vd-chresult' }, this.chLink(ch, 56, `${fmtCount(ch.subs)} subscribers · ${videosOf(ch.id).length} videos`))),
      res.length ? h('div', { class: 'vd-rows' }, res.map(v => this.card(v, { row: true }))) : h('div', { class: 'vd-empty' }, 'No videos match. Try “rain”, “space” or “soup”.'));
  }
  viewChannel() {
    const ch = channelById(this.p.ch);
    this.ctx.setTitle(ch.name);
    let vids = videosOf(ch.id);
    vids = this.chSort === 'popular' ? vids.sort((a, b) => b.views - a.views) : vids.sort((a, b) => this.chSort === 'oldest' ? b.days - a.days : a.days - b.days);
    const subbed = L().subs.includes(ch.id);
    return h('div', { class: 'vd-page vd-channel', style: { '--vd-ch': ch.color } },
      h('div', { class: 'vd-banner' }, h('img', { src: thumbnail(videosOf(ch.id)[0], 960, 200), alt: '', draggable: false })),
      h('div', { class: 'vd-chhead' }, avatar(chAvatar(ch), 76),
        h('div', { class: 'vd-chmeta' }, h('h1', null, ch.name),
          h('div', { class: 'vd-sub' }, `@${ch.id} · ${fmtCount(ch.subs + (subbed ? 1 : 0))} subscribers · ${videosOf(ch.id).length} videos`),
          h('p', null, ch.about))),
      this.heading('Videos'),
      this.grid(vids));
  }
  viewLibrary() {
    this.ctx.setTitle('Library');
    const d = L(), sec = (key, title, ids, empty) => [
      this.heading(title, ids.length ? `${ids.length}` : '', () => this.go({ view: 'list', list: key })),
      ids.length ? h('div', { class: 'vd-shelf' }, ids.slice(0, 8).map(id => videoById(id)).filter(Boolean).map(v => this.card(v))) : h('div', { class: 'vd-empty small' }, empty),
    ];
    return h('div', { class: 'vd-page' },
      sec('history', 'History', d.history.map(x => x.v), d.prefs.historyOn ? 'Videos you watch show up here.' : 'Watch history is paused.'),
      sec('later', 'Watch Later', d.later, 'Save videos to watch them later.'),
      sec('liked', 'Liked Videos', d.liked, 'Videos you like show up here.'),
      d.playlists.map(pl => sec(pl.id, pl.name, pl.items, 'This playlist is empty.')));
  }
  listItems(key = this.p.list) {
    const d = L();
    if (key === 'history') return d.history.map(x => x.v);
    if (LISTS[key]) return d[key];
    return d.playlists.find(p => p.id === key)?.items || [];
  }
  listName(key = this.p.list) { return LISTS[key] || L().playlists.find(p => p.id === key)?.name || 'Playlist'; }
  viewList() {
    const name = this.listName(), vids = this.listItems().map(videoById).filter(Boolean);
    this.ctx.setTitle(name);
    const total = vids.reduce((a, v) => a + v.dur, 0);
    return h('div', { class: 'vd-page vd-listpage' },
      h('div', { class: 'vd-listhead' },
        vids[0] ? h('img', { src: thumbnail(vids[0]), alt: '', draggable: false }) : h('div', { class: 'vd-listph' }, icon('video', 34, 1.5)),
        h('div', null, h('div', { class: 'vd-kind' }, LISTS[this.p.list] ? 'Library' : 'Playlist'), h('h1', null, name),
          h('div', { class: 'vd-sub' }, `${vids.length} ${vids.length === 1 ? 'video' : 'videos'}${total ? ' · ' + fmtTime(total) : ''}`))),
      vids.length ? h('div', { class: 'vd-rows' }, vids.map((v, i) => this.card(v, { row: true, num: i + 1 }))) : h('div', { class: 'vd-empty' }, 'Nothing here yet.'));
  }

  // ------------------------------------------------------------------ the video document + player
  viewWatch() {
    const v = this.v = videoById(this.p.v), ch = channelById(v.ch);
    this.ctx.setTitle(v.title);
    this.t = Math.min(this.p.t || 0, v.dur - 1); this.playing = false; this.ended = false; this.chapIdx = -2;
    this.canvas = h('canvas', { class: 'vd-canvas', 'aria-label': 'Video: ' + v.title });
    this.cc = h('div', { class: 'vd-cc' });
    this.bar = h('i');
    this.endEl = h('div', { class: 'vd-end' });
    this.chapters = chaptersOf(v);
    this.chapEl = h('div', { class: 'vd-chap' });
    const marks = this.chapters.slice(1).map(c => h('b', { class: 'vd-chmark', style: { left: (c.t / v.dur) * 100 + '%' } }));
    this.stage = h('div', { class: 'vd-stage', title: 'Click to play or pause' }, this.canvas, h('div', { class: 'vd-big' }, icon('play', 34)), this.cc, this.chapEl, this.endEl, h('div', { class: 'vd-bar' }, this.bar, marks));
    this.stage.addEventListener('click', e => { if (!e.target.closest('.vd-end button')) this.toggle(); });
    this.ro = new ResizeObserver(() => this.sizeCanvas());
    this.ro.observe(this.stage);
    library.watched(v, this.t);
    const linkify = text => text.split(/(\b\d{1,2}:\d{2}(?::\d{2})?\b)/).map((part, i) => {
      if (i % 2 === 0) return part;
      const s = part.split(':').reduce((a, x) => a * 60 + +x, 0);
      if (s >= v.dur) return part;
      const b = h('button', { class: 'vd-ts', title: 'Jump to ' + part }, part);
      b.addEventListener('click', () => { this.seek(s); if (!this.playing) this.play(); this.stage.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); });
      return b;
    });
    this.linkify = linkify;
    this.commentsEl = h('section', { class: 'vd-comments' });
    const page = h('div', { class: 'vd-watch', style: { '--vd-ch': ch.color } },
      this.stage,
      this.p.pip ? null : h('div', { class: 'vd-info' },
        h('h1', null, v.title),
        h('div', { class: 'vd-sub' }, `${v.views.toLocaleString()} views · ${fmtAgo(v.days)} · ${fmtCount(v.likes + (library.has('liked', v.id) ? 1 : 0))} likes`, this.p.doc ? h('span', { class: 'vd-offline' }, icon('download', 12, 2.2), 'Offline copy') : null),
        h('div', { class: 'vd-chrow' }, this.chLink(ch, 40, `${fmtCount(ch.subs)} subscribers`)),
        h('div', { class: 'vd-desc' }, linkify(v.desc || '')),
        this.commentsEl));
    if (!this.p.pip) this.renderComments();
    this.sound = new Soundtrack(v);
    this.paint();
    return page;
  }
  renderComments() {
    if (!this.commentsEl || !this.v) return;
    const v = this.v, mine = (L().comments[v.id] || []).map(c => ({ ...c, mine: true }));
    let list = commentsFor(v);
    if (this.cSort === 'new') list = [...list].sort((a, b) => a.days - b.days);
    const item = c => h('div', { class: 'vd-cm' + (c.mine ? ' mine' : '') },
      avatar({ text: (c.who[0] || '?').toUpperCase(), color: c.mine ? 'var(--accent)' : `hsl(${[...c.who].reduce((a, x) => a + x.charCodeAt(0), 0) * 37 % 360} 45% 55%)` }, 32),
      h('div', null,
        h('div', { class: 'vd-cmh' }, h('b', null, '@' + c.who), h('span', null, c.mine ? 'just now' : fmtAgo(c.days))),
        h('p', null, this.linkify(c.text)),
        h('div', { class: 'vd-cml' }, icon('thumbs-up', 13), c.likes ? fmtCount(c.likes) : '')));
    this.commentsEl.replaceChildren(
      h('h2', { class: 'vd-h2' }, `${(v.commentCount + mine.length).toLocaleString()} comments`),
      ...mine.map(item), ...list.map(item));
  }
  sizeCanvas() {
    const c = this.canvas; if (!c?.isConnected) return;
    const r = c.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
    if (!r.width || !r.height) return;
    const q = QUALITY[P().quality] || 0;
    const scale = q ? Math.min(1080, q) / r.height : Math.min(dpr, 1.5);
    c.width = Math.max(16, Math.round(r.width * scale)); c.height = Math.max(9, Math.round(r.height * scale));
    c.classList.toggle('lowres', q > 0 && q <= 480);
    this.paint();
  }
  paint() {
    const c = this.canvas, v = this.v; if (!c || !v || !c.width) return;
    drawFrame(c.getContext('2d'), c.width, c.height, v, this.t);
    this.bar.style.width = (this.t / v.dur) * 100 + '%';
    const lines = v.captions, line = lines[Math.floor(this.t / 6) % lines.length];
    this.cc.textContent = P().captions ? line : '';
    this.cc.hidden = !P().captions;
    if (this.chapters?.length) {
      const i = chapterAt(this.chapters, this.t);
      if (i !== this.chapIdx) { this.chapIdx = i; this.chapEl.textContent = i >= 0 ? this.chapters[i].title : ''; this.chapEl.classList.remove('flash'); void this.chapEl.offsetWidth; this.chapEl.classList.add('flash'); if (this.ctx.isActive()) this.emit(); }
    }
    this.stage.classList.toggle('playing', this.playing);
    this.stage.classList.toggle('ended', this.ended);
  }
  play() {
    if (!this.v) return;
    if (this.ended || this.t >= this.v.dur - 0.05) { this.t = 0; this.ended = false; }
    this.clearEnd();
    if (this.playing) return;
    this.playing = true;
    this.sound.start(P().volume);
    this.last = performance.now(); this.lastEmit = 0;
    const step = now => {
      const dt = Math.max(0, Math.min(0.25, (now - this.last) / 1000)); this.last = Math.max(now, this.last);
      this.t += dt * P().speed;
      if (this.t >= this.v.dur) {
        if (P().loop) this.t = 0;
        else { this.t = this.v.dur; this.paint(); this.pause(); this.onEnded(); return; }
      }
      this.sound.tick(this.t, P().speed);
      this.paint();
      if (now - this.lastEmit > 250 && this.ctx.isActive()) { this.lastEmit = now; this.emit(); }
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
    this.paint(); this.emit();
  }
  pause() {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf); this.raf = 0;
    this.sound?.stop();
    if (this.v) library.setProgress(this.v, this.t);
    this.paint(); this.emit();
  }
  toggle() { this.playing ? this.pause() : this.play(); }
  seek(t) {
    if (!this.v) return;
    this.t = Math.max(0, Math.min(this.v.dur - 0.1, t));
    if (this.ended) { this.ended = false; this.clearEnd(); }
    if (this.sound) this.sound.lastBeat = -1;
    this.paint(); this.emit();
  }
  onEnded() {
    this.ended = true;
    library.setProgress(this.v, this.v.dur);
    const next = related(this.v, 1)[0];
    const replay = h('button', { class: 'vd-endbtn' }, icon('rotate-ccw', 16), 'Replay');
    replay.addEventListener('click', () => this.play());
    if (P().autoplay && next) {
      let n = 5;
      const label = h('span', null, `Up next in ${n}`);
      const cancel = h('button', { class: 'vd-endbtn' }, 'Cancel');
      const now = h('button', { class: 'vd-endbtn primary' }, icon('play', 14), 'Play now');
      cancel.addEventListener('click', () => { clearInterval(this.countdown); this.endEl.replaceChildren(replay); });
      now.addEventListener('click', () => this.go({ view: 'watch', v: next.id, pip: this.p.pip, play: true }));
      this.endEl.replaceChildren(h('div', { class: 'vd-next' }, h('img', { src: thumbnail(next), alt: '' }), h('div', null, label, h('b', null, next.title), h('small', null, channelById(next.ch).name))), h('div', { class: 'vd-endrow' }, cancel, now));
      this.countdown = setInterval(() => {
        n -= 1; label.textContent = `Up next in ${n}`;
        if (n <= 0) { clearInterval(this.countdown); this.go({ view: 'watch', v: next.id, pip: this.p.pip, play: true }); }
      }, 1000);
    } else this.endEl.replaceChildren(replay);
    this.paint(); this.emit();
  }
  clearEnd() { clearInterval(this.countdown); this.endEl?.replaceChildren(); }
  stopPlayer() {
    clearInterval(this.countdown);
    if (this.v && this.playing) { this.playing = false; cancelAnimationFrame(this.raf); library.setProgress(this.v, this.t); }
    this.sound?.stop(true); this.sound = null;
    this.ro?.disconnect(); this.ro = null;
    this.canvas = null; this.commentsEl = null;
  }
  setPref(k, val) {
    P()[k] = val;
    library.commit('prefs');
    if (k === 'volume') this.sound?.setVolume(val);
    if (k === 'quality') this.sizeCanvas();
    this.paint(); this.emit();
  }

  // ------------------------------------------------------------------ actions
  popOut() {
    const v = this.v, t = this.t;
    this.pause();
    this.popMini(v, t);
  }
  expand() {
    this.ctx.open('video', { v: this.v.id, t: Math.floor(this.t), play: this.playing });
    this.ctx.close();
  }
  copyLink() {
    const url = videoURL(this.v, this.t);
    navigator.clipboard?.writeText(url).catch(() => {});
    toast('Link copied');
  }
  shareMail() {
    const c = contact(this.shareTo), url = videoURL(this.v);
    this.ctx.open('mail', { compose: { to: c?.email ? `${c.name} <${c.email}>` : '', subject: this.v.title, body: `Thought you'd like this:\n\n${this.v.title} — ${channelById(this.v.ch).name}\n${url}\n` } });
  }
  shareMessage() {
    const c = contact(this.shareTo);
    const win = this.ctx.open('messages', c ? { with: c.id } : {});
    win?.inst?.onDrop?.({ type: 'link', url: videoURL(this.v), title: this.v.title });
    toast(c ? `Sent to ${c.name.split(' ')[0]}` : 'Sent in Messages');
  }
  async addToPlaylist(id) {
    const d = L();
    if (id === 'new') {
      const name = await this.ctx.prompt({ title: 'New Playlist', message: `“${this.v.title}” will be its first video.`, value: 'My Playlist', ok: 'Create' });
      if (!name) return this.emit();
      d.playlists.push({ id: 'pl-' + Date.now().toString(36), name, items: [this.v.id] });
      library.commit('playlists'); toast(`Saved to ${name}`); return;
    }
    const pl = d.playlists.find(p => p.id === id); if (!pl) return;
    if (pl.items.includes(this.v.id)) { pl.items = pl.items.filter(x => x !== this.v.id); toast(`Removed from ${pl.name}`); }
    else { pl.items.push(this.v.id); toast(`Saved to ${pl.name}`); }
    library.commit('playlists');
  }
  postComment() {
    const text = (this.draft || '').trim(); if (!text || !this.v) return;
    const d = L(); (d.comments[this.v.id] ||= []).unshift({ id: 'me-' + Date.now(), who: 'you', text, likes: 0, days: 0 });
    this.draft = '';
    document.activeElement?.blur?.();
    library.commit('comments');
    toast('Comment posted');
  }
  toggleSub(chId) {
    const on = library.toggle('subs', chId);
    toast(on ? `Subscribed to ${channelById(chId).name}` : `Unsubscribed from ${channelById(chId).name}`);
  }
  playList(ids, shuffle = false) {
    ids = ids.filter(videoById); if (!ids.length) return;
    const id = shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0];
    this.go({ view: 'watch', v: id, play: true });
  }
  async renamePlaylist(pl) {
    const name = await this.ctx.prompt({ title: 'Rename Playlist', value: pl.name, ok: 'Rename' });
    if (name) { pl.name = name; library.commit('list'); this.ctx.setTitle(name); }
  }
  async clearHistory() {
    if (!await this.ctx.confirm({ title: 'Clear watch history?', message: 'The list of videos you watched and where you stopped in each are forgotten. This can’t be undone.', ok: 'Clear History', danger: true })) return;
    L().history = []; L().progress = {};
    library.commit('history');
    toast('Watch history cleared');
  }
  async deletePlaylist(pl) {
    if (!await this.ctx.confirm({ title: `Delete “${pl.name}”?`, message: 'The videos stay in the catalog.', ok: 'Delete', danger: true })) return;
    L().playlists = L().playlists.filter(p => p !== pl);
    library.commit('library');
    this.go({ view: 'library' });
  }

  onKey(e) {
    if (e.target === this.root && modDown(e) && e.key.toLowerCase() === 'a' && this.p.view !== 'watch') { e.preventDefault(); this.selectAll(); return; }
    if (e.target === this.root && e.key === 'Escape' && this.ms.size) { this.ms.clear(); this.syncSel(); return; }
    if (e.target !== this.root || e.metaKey || e.ctrlKey || e.altKey) return;
    if (this.p.view !== 'watch') return;
    const k = e.key.toLowerCase();
    const act = { ' ': () => this.toggle(), k: () => this.toggle(), j: () => this.seek(this.t - 10), l: () => this.seek(this.t + 10), arrowleft: () => this.seek(this.t - 5), arrowright: () => this.seek(this.t + 5), m: () => this.setPref('volume', P().volume ? 0 : 60), c: () => this.setPref('captions', !P().captions) }[k];
    if (act) { e.preventDefault(); act(); }
  }

  // ------------------------------------------------------------------ menus
  getMenu() {
    const w = this.p.view === 'watch';
    return [
      { title: 'File', items: [
        { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('video', {}) },
        { label: 'Open in New Window', icon: 'external', action: () => this.ctx.open('video', w ? { ...this.p, t: Math.floor(this.t || 0), play: false } : { ...this.p }) },
        '-',
        { label: 'Pop Out Player', icon: 'pip', disabled: !w || this.p.pip, action: () => this.popOut() },
        { label: 'Download for Offline', icon: 'download', disabled: !w || !!(this.v && reelFor(this.v.id)), action: () => this.download() },
        { label: 'Copy Link', icon: 'link', disabled: !w, action: () => this.copyLink() },
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => (this.document() ? this.ctx.reveal(this.document()) : w && reelFor(this.v.id) ? this.ctx.reveal(reelFor(this.v.id).id) : w ? this.ctx.reveal(videoNodeId(this.v.id)) : this.ctx.open('files', { id: 'mnt:videos' })) },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', disabled: w, action: () => this.selectAll() },
        { label: 'Deselect All', disabled: !this.ms.size, action: () => { this.ms.clear(); this.syncSel(); } },
      ] },
      { title: 'Go', items: [
        { label: 'Back', icon: 'arrow-left', shortcut: 'Mod+[', disabled: this.idx <= 0, action: () => this.back() },
        { label: 'Forward', icon: 'arrow-right', shortcut: 'Mod+]', disabled: this.idx >= this.hist.length - 1, action: () => this.forward() },
        '-',
        { label: 'Home', icon: 'home', action: () => this.go({ view: 'home' }) },
        { label: 'Subscriptions', icon: 'users', action: () => this.go({ view: 'subs' }) },
        { label: 'Library', icon: 'layers', action: () => this.go({ view: 'library' }) },
      ] },
      { title: 'Playback', items: [
        { label: this.playing ? 'Pause' : 'Play', icon: this.playing ? 'pause' : 'play', disabled: !w, action: () => this.toggle() },
        { label: 'Captions', icon: 'captions', checked: P().captions, action: () => this.setPref('captions', !P().captions) },
        { label: 'Autoplay', checked: P().autoplay, action: () => this.setPref('autoplay', !P().autoplay) },
        { label: 'Loop', icon: 'repeat', checked: P().loop, action: () => this.setPref('loop', !P().loop) },
      ] },
    ];
  }

  // ------------------------------------------------------------------ inspector
  browseSection() {
    const view = this.p.view;
    return { title: 'Browse', fields: [
      { type: 'text', id: 'q', icon: 'search', placeholder: 'Search videos', value: view === 'search' ? this.p.q : '', onChange: q => { q = q.trim(); if (q && !(view === 'search' && q === this.p.q)) this.go({ view: 'search', q }); } },
      { type: 'buttons', id: 'nav', buttons: [
        { icon: 'arrow-left', title: `Back (${fmtShortcut('Mod+[')})`, disabled: this.idx <= 0, action: () => this.back() },
        { icon: 'arrow-right', title: `Forward (${fmtShortcut('Mod+]')})`, disabled: this.idx >= this.hist.length - 1, action: () => this.forward() },
      ] },
      { type: 'list', id: 'places', items: [
        { id: 'home', label: 'Home', icon: 'home', active: view === 'home', action: e => this.go({ view: 'home' }, { alt: e?.altKey }) },
        { id: 'subs', label: 'Subscriptions', icon: 'users', active: view === 'subs', action: e => this.go({ view: 'subs' }, { alt: e?.altKey }) },
        { id: 'library', label: 'Library', icon: 'layers', active: view === 'library' || view === 'list', action: e => this.go({ view: 'library' }, { alt: e?.altKey }) },
      ] },
      { type: 'note', id: 'nav-hint', text: 'Alt-click opens in a new window.' },
    ] };
  }
  subsSection() {
    const subs = L().subs.map(channelById).filter(Boolean);
    return { title: 'Subscriptions', fields: [
      { type: 'list', id: 'subs', avatarSize: 22, empty: 'No subscriptions yet', items: subs.map(ch => ({ id: ch.id, label: ch.name, avatar: chAvatar(ch), active: this.p.view === 'channel' && this.p.ch === ch.id, action: e => this.go({ view: 'channel', ch: ch.id }, { alt: e?.altKey }) })) },
    ] };
  }
  settingsSections() {
    const p = P();
    return [
      { title: 'Playback Settings', collapsed: true, fields: [
        { type: 'select', id: 'quality', label: 'Quality', value: p.quality, options: [{ value: 'auto', label: 'Auto' }, { value: '1080p', label: '1080p' }, { value: '720p', label: '720p' }, { value: '480p', label: '480p' }, { value: '240p', label: '240p' }], onChange: v => this.setPref('quality', v) },
        { type: 'toggle', id: 'autoplay', label: 'Autoplay next video', value: p.autoplay, onChange: v => this.setPref('autoplay', v) },
        { type: 'toggle', id: 'loop', label: 'Loop', value: p.loop, onChange: v => this.setPref('loop', v) },
        { type: 'toggle', id: 'mini-leave', label: 'Keep playing in a mini player when you leave a video', value: p.miniOnLeave !== false, onChange: v => this.setPref('miniOnLeave', v) },
        { type: 'toggle', id: 'cc-default', label: 'Captions', value: p.captions, onChange: v => this.setPref('captions', v) },
      ] },
      { title: 'Watch History', collapsed: true, fields: [
        { type: 'toggle', id: 'hist-on', label: 'Keep watch history', value: p.historyOn, onChange: v => this.setPref('historyOn', v) },
        { type: 'buttons', id: 'hist-clear', grow: true, buttons: [{ label: 'Clear History…', icon: 'trash', danger: true, disabled: !L().history.length, action: () => this.clearHistory() }] },
      ] },
    ];
  }
  getInspector() {
    if (this.p.view === 'watch') return this.watchInspector();
    const sections = [this.browseSection()];
    const view = this.p.view;
    const sel = this.selIds();
    if (sel.length) {
      const d = L(), later = sel.every(id => d.later.includes(id)), liked = sel.every(id => d.liked.includes(id)), rem = this.removable();
      sections.push({ title: sel.length === 1 ? '1 Selected' : `${sel.length} Selected`, fields: [
        { type: 'buttons', id: 'ms-play', grow: true, buttons: [{ label: 'Play All', icon: 'play', action: () => this.playList(this.selIds()) }, { label: 'Download', icon: 'download', action: () => this.downloadMany(this.selIds()) }] },
        { type: 'buttons', id: 'ms-keep', grow: true, buttons: [
          { label: 'Later', icon: 'clock', active: later, title: later ? 'Remove from Watch Later' : 'Add to Watch Later', action: () => this.bulk('later', this.selIds(), !later) },
          { label: 'Like', icon: 'thumbs-up', active: liked, title: liked ? 'Remove from Liked Videos' : 'Like', action: () => this.bulk('liked', this.selIds(), !liked) },
          rem ? { icon: 'trash', danger: true, title: `Remove from ${this.listName(rem)}`, action: () => this.removeFromList(this.selIds()) } : null,
        ].filter(Boolean) },
        { type: 'note', id: 'ms-note', text: 'Mod-click or drag a rectangle to select more. Drag them onto Home/Videos folders in Files.' },
      ] });
    }
    if (view === 'home') sections.push({ title: 'Topics', fields: [{ type: 'list', id: 'topics', items: TOPICS.map(t => ({ id: t, label: t, icon: t === 'All' ? 'grid' : null, color: t === 'All' ? null : (CHANNELS.find(c => c.topic === t)?.color), active: this.topic === t, action: () => { this.topic = t; this.rerender(); } })) }] });
    if (view === 'search') sections.push({ title: 'Search Options', fields: [
      { type: 'segmented', id: 'sort', label: 'Sort by', value: this.sort, options: [{ value: 'relevance', label: 'Relevance' }, { value: 'date', label: 'Newest' }, { value: 'views', label: 'Popular' }], onChange: v => { this.sort = v; this.rerender(); } },
      { type: 'segmented', id: 'length', label: 'Length', value: this.length, options: [{ value: 'any', label: 'Any' }, { value: 'short', label: '< 5 min' }, { value: 'long', label: '> 10 min' }], onChange: v => { this.length = v; this.rerender(); } },
    ] });
    if (view === 'channel') {
      const ch = channelById(this.p.ch), on = L().subs.includes(ch.id);
      sections.push({ title: 'Channel', fields: [
        { type: 'buttons', id: 'ch-sub', grow: true, buttons: [{ label: on ? 'Subscribed' : 'Subscribe', icon: on ? 'check' : 'user-plus', active: on, action: () => this.toggleSub(ch.id) }] },
        { type: 'buttons', id: 'ch-play', grow: true, buttons: [
          { label: 'Play All', icon: 'play', action: () => this.playList(videosOf(ch.id).sort((a, b) => a.days - b.days).map(v => v.id)) },
          { label: 'Shuffle', icon: 'shuffle', action: () => this.playList(videosOf(ch.id).map(v => v.id), true) },
        ] },
        { type: 'segmented', id: 'ch-sort', label: 'Sort videos', value: this.chSort, options: [{ value: 'latest', label: 'Latest' }, { value: 'popular', label: 'Popular' }, { value: 'oldest', label: 'Oldest' }], onChange: v => { this.chSort = v; this.rerender(); } },
      ] });
    }
    if (view === 'library' || view === 'list') {
      const d = L(), cur = view === 'list' ? this.p.list : null;
      sections.push({ title: 'Playlists', action: { icon: 'plus', title: 'New Playlist', action: async () => { const name = await this.ctx.prompt({ title: 'New Playlist', value: 'My Playlist', ok: 'Create' }); if (name) { const id = 'pl-' + Date.now().toString(36); d.playlists.push({ id, name, items: [] }); library.commit('library'); this.go({ view: 'list', list: id }); } } }, fields: [
        { type: 'list', id: 'lists', items: [
          ...Object.entries(LISTS).map(([id, label]) => ({ id, label, icon: { later: 'clock', liked: 'thumbs-up', history: 'history' }[id], badge: this.listItems(id).length || '', active: cur === id, action: e => this.go({ view: 'list', list: id }, { alt: e?.altKey }) })),
          ...d.playlists.map(pl => ({ id: pl.id, label: pl.name, icon: 'list', badge: pl.items.length || '', active: cur === pl.id, action: e => this.go({ view: 'list', list: pl.id }, { alt: e?.altKey }) })),
        ] },
      ] });
      if (view === 'list') {
        const pl = d.playlists.find(p => p.id === cur), ids = this.listItems();
        sections.push({ title: 'This List', fields: [
          { type: 'buttons', id: 'pl-play', grow: true, buttons: [
            { label: 'Play All', icon: 'play', disabled: !ids.length, action: () => this.playList(ids) },
            { label: 'Shuffle', icon: 'shuffle', disabled: !ids.length, action: () => this.playList(ids, true) },
          ] },
          pl ? { type: 'buttons', id: 'pl-edit', grow: true, buttons: [
            { label: 'Rename…', icon: 'pencil', action: () => this.renamePlaylist(pl) },
            { label: 'Delete…', icon: 'trash', danger: true, action: () => this.deletePlaylist(pl) },
          ] } : null,
          cur === 'history' ? { type: 'buttons', id: 'pl-clear', grow: true, buttons: [{ label: 'Clear History…', icon: 'trash', danger: true, disabled: !ids.length, action: () => this.clearHistory() }] } : null,
          cur === 'later' ? { type: 'buttons', id: 'pl-clear-later', grow: true, buttons: [{ label: 'Remove All', icon: 'trash', danger: true, disabled: !ids.length, action: () => { L().later = []; library.commit('list'); } }] } : null,
        ] });
      }
    }
    sections.push(this.subsSection(), ...this.settingsSections());
    return { scope: 'video', sections };
  }
  watchInspector() {
    const v = this.v, ch = channelById(v.ch), p = P(), pip = this.p.pip;
    const liked = library.has('liked', v.id), later = library.has('later', v.id), subbed = library.has('subs', ch.id);
    const player = { title: 'Player', fields: [
      { type: 'buttons', id: 'transport', className: 'vd-transport', buttons: [
        { icon: 'rotate-ccw', title: 'Back 10 seconds (J)', action: () => this.seek(this.t - 10) },
        { icon: 'play-pause', title: 'Play / Pause (Space)', primary: true, active: this.playing, action: () => this.toggle() },
        { icon: 'rotate-cw', title: 'Forward 10 seconds (L)', action: () => this.seek(this.t + 10) },
      ] },
      { type: 'slider', id: 'pos', label: 'Position', min: 0, max: v.dur, step: 1, value: Math.floor(this.t), format: x => `${fmtTime(x)} / ${fmtTime(v.dur)}`, onInput: x => this.seek(x) },
      ...(this.chapters.length ? [{ type: 'list', id: 'chapters', label: 'Chapters', items: this.chapters.map((c, i) => ({ id: 'ch' + i, label: c.title, sub: fmtTime(c.t), icon: 'bookmark', active: i === chapterAt(this.chapters, this.t), action: () => { this.seek(c.t); if (!this.playing) this.play(); } })) }] : []),
      { type: 'slider', id: 'vol', label: 'Volume', min: 0, max: 100, value: p.volume, default: 60, unit: '%', onInput: x => this.setPref('volume', x) },
      { type: 'segmented', id: 'speed', label: 'Speed', value: String(p.speed), options: SPEEDS.map(s => ({ value: s, label: s + '×' })), onChange: s => this.setPref('speed', +s) },
      { type: 'toggle', id: 'cc', label: 'Captions', value: p.captions, onChange: x => this.setPref('captions', x) },
    ] };
    const sections = [player];
    if (!pip) sections.push(this.browseSection()); // navigation stays in tier 1, right after the player
    if (pip) sections.push({ title: 'Mini Player', fields: [
      { type: 'buttons', id: 'mini', grow: true, buttons: [{ label: 'Open Full Page', icon: 'maximize', action: () => this.expand() }] },
    ] });
    const contacts = sortedContacts();
    sections.push({ title: 'This Video', fields: [
      { type: 'buttons', id: 'acts', grow: true, buttons: [
        { label: 'Like', icon: 'thumbs-up', title: liked ? 'Remove from Liked Videos' : 'Like this video', active: liked, action: () => { const on = library.toggle('liked', v.id); toast(on ? 'Added to Liked Videos' : 'Removed from Liked Videos'); } },
        { label: 'Later', icon: 'clock', title: later ? 'Remove from Watch Later' : 'Save to Watch Later', active: later, action: () => { const on = library.toggle('later', v.id); toast(on ? 'Saved to Watch Later' : 'Removed from Watch Later'); } },
      ] },
      { type: 'buttons', id: 'sub', grow: true, buttons: [{ label: subbed ? 'Subscribed' : 'Subscribe', icon: subbed ? 'check' : 'user-plus', title: (subbed ? 'Unsubscribe from ' : 'Subscribe to ') + ch.name, active: subbed, action: () => this.toggleSub(ch.id) }] },
      { type: 'select', id: 'playlist', label: 'Save to', value: '', options: [{ value: '', label: 'Playlist…' }, ...L().playlists.map(pl => ({ value: pl.id, label: (pl.items.includes(v.id) ? '✓ ' : '') + pl.name })), { value: 'new', label: 'New Playlist…' }], onChange: id => id && this.addToPlaylist(id) },
      { type: 'buttons', id: 'pop', grow: true, buttons: [
        pip ? null : { label: 'Pop Out', icon: 'pip', title: 'Keep watching in a small floating window', action: () => this.popOut() },
        { label: reelFor(v.id) ? 'Downloaded' : 'Download', icon: 'download', active: !!reelFor(v.id), title: reelFor(v.id) ? 'Show the offline copy in Files' : 'Save an offline copy (a .reel document in Downloads)', action: () => this.download() },
      ].filter(Boolean) },
    ] });
    sections.push({ title: 'Share', fields: [
      { type: 'buttons', id: 'share', grow: true, buttons: [
        { label: 'Copy', icon: 'link', title: 'Copy a link at the current time', action: () => this.copyLink() },
        { label: 'Mail', icon: 'mail', title: 'Email a link', action: () => this.shareMail() },
        { label: 'Message', icon: 'message-circle', title: 'Send a link in Messages', action: () => this.shareMessage() },
      ] },
      { type: 'select', id: 'share-to', label: 'To', value: this.shareTo, options: [{ value: '', label: 'Choose later' }, ...contacts.map(c => ({ value: c.id, label: c.name }))], onChange: id => { this.shareTo = id; } },
    ] });
    const next = related(v, 6);
    sections.push({ title: 'Up Next', fields: [
      { type: 'list', id: 'next', items: next.map(x => ({ id: x.id, label: x.title, sub: `${channelById(x.ch).name} · ${fmtTime(x.dur)}`, color: channelById(x.ch).color, action: e => this.go({ view: 'watch', v: x.id, pip, play: this.playing }, { alt: e?.altKey }) })) },
    ] });
    sections.push({ title: 'Details', collapsed: true, fields: [
      { type: 'info', id: 'details', rows: [
        ['Channel', ch.name], ['Published', new Date(Date.now() - v.days * 864e5).toLocaleDateString(undefined, { dateStyle: 'medium' })],
        ['Views', v.views.toLocaleString()], ['Likes', (v.likes + (liked ? 1 : 0)).toLocaleString()], ['Length', fmtTime(v.dur)], ['Topic', v.topic], ['Footage', 'Generated live'],
        ['Chapters', this.chapters.length ? String(this.chapters.length) : 'None'],
      ] },
      { type: 'buttons', id: 'det-files', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(this.document() || reelFor(v.id)?.id || videoNodeId(v.id)) }] },
    ] });
    if (!pip) sections.push({ title: 'Comments', collapsed: true, fields: [
      { type: 'segmented', id: 'csort', label: 'Sort', value: this.cSort, options: [{ value: 'top', label: 'Top' }, { value: 'new', label: 'Newest' }], onChange: x => { this.cSort = x; this.renderComments(); } },
      { type: 'textarea', id: 'cm', label: 'Add a comment', placeholder: 'Say something kind…', rows: 3, value: this.draft || '', onInput: x => { this.draft = x; } },
      { type: 'buttons', id: 'cm-post', grow: true, buttons: [{ label: 'Post Comment', icon: 'send', action: () => this.postComment() }] },
    ] });
    sections.push(...this.settingsSections());
    return { scope: 'video', sections };
  }
}

export default {
  id: 'video', name: 'Watch', icon: 'video', description: 'Watch videos from channels you follow', keywords: 'video watch player channel stream clips movies tv subscriptions playlist',
  defaultSize: { w: 1000, h: 720 },
  create: () => new Watch(),
  /** Links this app opens (https://watch.example/v/<id>?t=…) → window params, or null. */
  openURL: url => (parseVideoURL(url) ? { url } : null),
};
