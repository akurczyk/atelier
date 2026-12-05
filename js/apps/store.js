// App Store — a catalog of fictional apps that can't actually be installed. Every page is a
// document shown in the window: Today, Categories, a Category, Top Charts, an App, a Story,
// a Developer, Search results and the Wish List. Navigating happens in place with back/forward
// history (Alt: a new window). The window shows only content; every control lives in the
// inspector: Browse on top, then the current app's actions (Get, Wish List, Share, Rate), then
// Information, Version History and Store Settings folded away. Data: lib/store-catalog.js.
import { h, rafThrottle, toast, fmtShortcut } from '../core/util.js';
import { icon } from '../core/icons.js';
import { avatar } from '../core/inspector.js';
import { dnd } from '../core/dnd.js';
import { sortedContacts, contact, initials, colorFor } from './lib/people.js';
import {
  APPS, CATEGORIES, STORIES, APP_OF_DAY, GAME_OF_DAY, PRIVACY, catById, byId, appsIn, storyById, byDeveloper, related, search, topCharts,
  priceLabel, fmtCount, fmtSize, fmtDate, fmtAgo, appURL, parseAppURL, iconURL, screenshot, lighten,
  shop, isWished, toggleWish, visible,
} from './lib/store-catalog.js';
import { mountStore, storeNodeId, isNotify, setNotify, payloadApps } from './lib/store-mount.js';
import { notify } from '../core/notify.js';

mountStore(); // Home/App Store: the catalog as a file drawer

// "Notify Me When Available": a while after you ask (once per session), the store reports back.
let notifyTimer = 0, notified = false;
function scheduleNotice(delay = 45000) {
  if (notified || notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = 0;
    const ids = Object.keys(shop.data.notify || {}).filter(id => byId(id));
    if (!ids.length || notified) return;
    notified = true;
    const a = byId(ids[Math.floor(Math.random() * ids.length)]);
    notify({ title: `${a.name} is still not available on Atelier`, body: ids.length > 1 ? `Nor are the other ${ids.length - 1} you asked about. We’ll keep checking, hopefully forever.` : 'We checked twice. Its developer is fictional, but very sorry.', app: 'store', open: { app: 'store', params: { app: a.id } } });
  }, delay);
}
if (Object.keys(shop.data.notify || {}).length) scheduleNotice(90000);

const S = () => shop.data;
const P = () => shop.data.prefs;

function normalize(p = {}) {
  if (p.app && byId(p.app)) return { view: 'app', app: p.app };
  if (p.view === 'app' && byId(p.id)) return { view: 'app', app: p.id };
  if (p.view === 'category' && catById(p.cat)) return { view: 'category', cat: p.cat };
  if (p.view === 'search' && p.q) return { view: 'search', q: String(p.q) };
  if (p.view === 'story' && storyById(p.story)) return { view: 'story', story: p.story };
  if (p.view === 'developer' && p.dev && byDeveloper(p.dev).length) return { view: 'developer', dev: p.dev };
  if (p.view === 'charts') return { view: 'charts', kind: p.kind === 'paid' ? 'paid' : 'free', cat: catById(p.cat) ? p.cat : '' };
  if (['today', 'categories', 'wish'].includes(p.view)) return { view: p.view };
  return { view: 'today' };
}

const starRow = (v, size = 12) => h('span', { class: 'st-stars', style: { '--v': (v / 5) * 100 + '%', fontSize: size + 'px' }, 'aria-label': `${v.toFixed(1)} out of 5 stars` });
const ico = (a, size, cls = '') => h('img', { class: 'st-ico ' + cls, src: iconURL(a), alt: '', width: size, height: size, draggable: false, style: { width: size + 'px', height: size + 'px' } });

class Store {
  mount(root, params, ctx) {
    this.ctx = ctx;
    this.root = h('div', { class: 'st-root', tabIndex: 0, 'aria-label': 'App Store' });
    root.append(this.root);
    this.hist = []; this.idx = -1;
    this.sFilter = { cat: '', price: 'any', sort: 'relevance' };
    this.wishSort = 'recent';
    this.shareTo = '';
    this.draft = '';
    this.moreDesc = false;
    this.emit = rafThrottle(() => this.ctx.emit('selectionchange', { view: this.p?.view, app: this.p?.app }));
    this.offShop = shop.on(() => this.rerender());
    this.go(normalize(params));
  }
  unmount() { this.offShop?.(); }
  focus() { this.root.focus({ preventScroll: true }); }
  serialize() { return { ...this.p }; }
  acceptsDrop(p) { return (p.type === 'link' && !!parseAppURL(p.url)) || payloadApps(p).length > 0; }
  onDrop(p) {
    const ids = p.type === 'link' ? [parseAppURL(p.url)].filter(Boolean) : payloadApps(p);
    if (this.p.view === 'wish' && p.type === 'file') { ids.forEach(id => toggleWish(id, true)); toast(ids.length === 1 ? `${byId(ids[0]).name} added to your Wish List` : `${ids.length} apps added to your Wish List`); return; }
    if (ids[0]) this.go({ view: 'app', app: ids[0] });
  }
  /** Shared hooks: no file document; the app whose page is shown counts as the selection. */
  document() { return null; }
  selectedNodes() { return this.p?.view === 'app' ? [storeNodeId(this.p.app)] : []; }
  getContextMenu(e) {
    const el = e.target.closest('[data-app]');
    const a = el ? byId(el.dataset.app) : null;
    if (a) return this.appMenu(a);
    if (e.target.closest('input, textarea')) return null;
    const cur = this.cur();
    return [
      ...(cur ? [...this.appMenu(cur, true), '-'] : []),
      { label: 'Back', icon: 'arrow-left', disabled: this.idx <= 0, action: () => this.back() },
      { label: 'Forward', icon: 'arrow-right', disabled: this.idx >= this.hist.length - 1, action: () => this.forward() },
    ];
  }
  appMenu(a, here = false) {
    return [
      ...(here ? [] : [{ header: a.name }, { label: 'Open', icon: 'external', action: () => this.go({ view: 'app', app: a.id }) }, { label: 'Open in New Window', action: () => this.ctx.open('store', { app: a.id }) }, '-']),
      { label: a.price ? `Buy ${priceLabel(a)}…` : 'Get…', icon: 'download', action: () => this.get(a) },
      { label: isWished(a.id) ? 'Remove from Wish List' : 'Add to Wish List', icon: 'bookmark', action: () => this.wish(a) },
      { label: 'Notify Me When Available', icon: 'bell', checked: isNotify(a.id), action: () => this.notifyMe(a) },
      '-',
      { label: 'Copy Link', icon: 'link', action: () => this.copyLink(a) },
      { label: 'Send in Messages', icon: 'message-circle', action: () => this.shareMessage(a) },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(storeNodeId(a.id)) },
    ];
  }
  notifyMe(a = this.cur()) {
    if (!a) return;
    const on = !isNotify(a.id);
    setNotify(a.id, on);
    if (on) scheduleNotice();
    toast(on ? `We’ll tell you when ${a.name} arrives on Atelier` : `No more news about ${a.name}`, { undo: () => setNotify(a.id, !on) });
  }

  // ------------------------------------------------------------------ navigation
  go(p, { alt = false } = {}) {
    p = normalize(p);
    if (alt) { this.ctx.open('store', p); return; }
    if (this.p) this.hist[this.idx] = { ...this.p, scroll: this.root.scrollTop };
    this.hist = this.hist.slice(0, this.idx + 1);
    this.hist.push(p); this.idx = this.hist.length - 1;
    this.show(p, 0);
  }
  back() { if (this.idx > 0) this.step(-1); }
  forward() { if (this.idx < this.hist.length - 1) this.step(1); }
  step(d) {
    this.hist[this.idx] = { ...this.p, scroll: this.root.scrollTop };
    this.idx += d;
    const p = this.hist[this.idx];
    this.show(normalize(p), p.scroll || 0);
  }
  show(p, scroll = 0) {
    const same = this.p && this.p.view === p.view && this.p.app === p.app;
    if (!same) { this.moreDesc = false; this.draft = ''; }
    this.p = p;
    const page = {
      today: () => this.viewToday(), categories: () => this.viewCategories(), category: () => this.viewCategory(), charts: () => this.viewCharts(),
      app: () => this.viewApp(), search: () => this.viewSearch(), wish: () => this.viewWish(), story: () => this.viewStory(), developer: () => this.viewDeveloper(),
    }[p.view]();
    page.classList.add('st-enter');
    this.root.replaceChildren(page);
    this.root.scrollTop = scroll;
    this.ctx.persist?.();
    this.emit();
  }
  rerender() {
    const top = this.root.scrollTop;
    const page = this.buildCurrent();
    this.root.replaceChildren(page);
    this.root.scrollTop = top;
    this.emit();
  }
  buildCurrent() {
    return { today: () => this.viewToday(), categories: () => this.viewCategories(), category: () => this.viewCategory(), charts: () => this.viewCharts(),
      app: () => this.viewApp(), search: () => this.viewSearch(), wish: () => this.viewWish(), story: () => this.viewStory(), developer: () => this.viewDeveloper() }[this.p.view]();
  }
  link(el, p, payload) {
    el.addEventListener('click', e => { if (!e.target.closest('.st-noclick')) this.go(p, { alt: e.altKey }); });
    if (payload) dnd.draggable(el, () => payload);
    return el;
  }
  appLink(el, a) { el.dataset.app = a.id; return this.link(el, { view: 'app', app: a.id }, { type: 'link', url: appURL(a), title: a.name }); }

  // ------------------------------------------------------------------ building blocks
  priceTag(a) {
    const w = isWished(a.id);
    return h('span', { class: 'st-price' + (w ? ' wished' : ''), title: w ? 'On your Wish List' : '' }, w ? icon('bookmark', 11, 2.2) : null, priceLabel(a));
  }
  row(a, { rank = null, big = false } = {}) {
    return this.appLink(h('button', { class: 'st-row' + (big ? ' big' : ''), title: a.name },
      rank != null ? h('span', { class: 'st-rank' }, String(rank)) : null,
      ico(a, big ? 64 : 52),
      h('span', { class: 'st-rt' },
        h('span', { class: 'st-name' }, a.name),
        h('span', { class: 'st-sub' }, a.sub),
        h('span', { class: 'st-meta' }, starRow(a.rating, 10), h('span', null, fmtCount(a.count)), h('span', { class: 'st-dot' }, '·'), h('span', null, catById(a.cat).name))),
      this.priceTag(a)), a);
  }
  tile(a) {
    return this.appLink(h('button', { class: 'st-tile', title: a.name },
      h('span', { class: 'st-tile-ic' }, ico(a, 84)),
      h('span', { class: 'st-name' }, a.name),
      h('span', { class: 'st-sub' }, catById(a.cat).name),
      h('span', { class: 'st-meta' }, starRow(a.rating, 10), h('span', null, a.rating.toFixed(1)))), a);
  }
  shelf(title, list, { see = null, rows = false, sub = '' } = {}) {
    list = visible(list);
    if (!list.length) return null;
    const head = h('div', { class: 'st-shelf-h' }, h('h2', null, title, sub ? h('small', null, sub) : null));
    if (see) { const b = h('button', { class: 'st-see' }, 'See All', icon('chevron-right', 13, 2.2)); this.link(b, see); head.append(b); }
    const body = rows
      ? h('div', { class: 'st-rowgrid' }, list.map((a, i) => this.row(a, { rank: rows === 'ranked' ? i + 1 : null })))
      : h('div', { class: 'st-scroller' }, list.map(a => this.tile(a)));
    return h('section', { class: 'st-shelf' }, head, body);
  }
  hero(a, kicker) {
    const el = h('button', { class: 'st-hero', style: { '--c1': a.color, '--c2': a.color2 }, title: a.name },
      h('span', { class: 'st-hero-art' }, h('i'), h('i'), h('img', { src: iconURL(a), alt: '', draggable: false })),
      h('span', { class: 'st-hero-tx' }, h('span', { class: 'st-kicker' }, kicker), h('span', { class: 'st-hero-title' }, a.name), h('span', { class: 'st-hero-sub' }, a.sub)),
      h('span', { class: 'st-hero-foot' }, ico(a, 34), h('span', { class: 'st-rt' }, h('span', { class: 'st-name' }, a.name), h('span', { class: 'st-sub' }, catById(a.cat).name)), this.priceTag(a)));
    return this.appLink(el, a);
  }
  storyCard(s) {
    const apps = s.apps.map(byId);
    const el = h('button', { class: 'st-story', style: { '--c1': s.color, '--c2': s.color2 }, title: s.title },
      h('span', { class: 'st-collage' }, apps.slice(0, 4).map((a, i) => h('img', { src: iconURL(a), alt: '', draggable: false, style: { '--i': i, '--y': i % 2 } }))),
      h('span', { class: 'st-kicker' }, s.kicker), h('span', { class: 'st-story-title' }, s.title), h('span', { class: 'st-story-blurb' }, s.blurb));
    return this.link(el, { view: 'story', story: s.id }, { type: 'link', url: `https://store.atelier.example/story/${s.id}`, title: s.title });
  }
  pageHead(kicker, title, sub) {
    return h('header', { class: 'st-head' }, kicker ? h('div', { class: 'st-kicker dim' }, kicker) : null, h('h1', null, title), sub ? h('p', { class: 'st-lede' }, sub) : null);
  }
  empty(ic, title, text) { return h('div', { class: 'st-empty' }, h('span', { class: 'st-empty-ic' }, icon(ic, 30, 1.6)), h('b', null, title), h('p', null, text)); }

  // ------------------------------------------------------------------ pages
  viewToday() {
    this.ctx.setTitle('Today');
    const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    const newest = [...APPS].sort((x, y) => x.upd - y.upd).slice(0, 9);
    const choice = APPS.filter(a => a.choice);
    const aod = byId(APP_OF_DAY), god = byId(GAME_OF_DAY);
    return h('div', { class: 'st-page' },
      this.pageHead(date, 'Today'),
      h('div', { class: 'st-heroes' }, visible([aod]).length ? this.hero(aod, 'App of the Day') : null, visible([god]).length ? this.hero(god, 'Game of the Day') : null),
      h('div', { class: 'st-stories' }, STORIES.map(s => this.storyCard(s))),
      this.shelf('Editors’ Choice', choice, { sub: 'Apps we can’t stop recommending' }),
      this.shelf('Top Free', topCharts('free').slice(0, 9), { rows: 'ranked', see: { view: 'charts', kind: 'free' } }),
      this.shelf('New & Updated', newest, { rows: true }),
      this.shelf('Top Paid', topCharts('paid').slice(0, 9), { rows: 'ranked', see: { view: 'charts', kind: 'paid' } }),
      h('section', { class: 'st-shelf' }, h('div', { class: 'st-shelf-h' }, h('h2', null, 'Browse Categories')),
        h('div', { class: 'st-chips' }, CATEGORIES.map(c => this.link(h('button', { class: 'st-chip', style: { '--c1': c.color } }, icon(c.icon, 14, 2), c.name), { view: 'category', cat: c.id })))),
      h('p', { class: 'st-foot' }, 'Every app here is fictional. Nothing can be installed — but you can wish.'));
  }
  viewCategories() {
    this.ctx.setTitle('Categories');
    return h('div', { class: 'st-page' },
      this.pageHead('Browse', 'Categories'),
      h('div', { class: 'st-cats' }, CATEGORIES.map(c => {
        const apps = appsIn(c.id);
        return this.link(h('button', { class: 'st-cat', style: { '--c1': c.color, '--c2': lighten(c.color, 0.35) } },
          h('span', { class: 'st-cat-ic' }, icon(c.icon, 26, 1.9)),
          h('span', { class: 'st-cat-name' }, c.name),
          h('span', { class: 'st-cat-sub' }, `${apps.length} apps`),
          h('span', { class: 'st-cat-icons' }, apps.slice(0, 3).map(a => ico(a, 26)))), { view: 'category', cat: c.id });
      })));
  }
  viewCategory() {
    const c = catById(this.p.cat), apps = appsIn(c.id);
    this.ctx.setTitle(c.name);
    const top = [...apps].sort((x, y) => x.rank - y.rank);
    const shown = visible(top);
    return h('div', { class: 'st-page' },
      h('div', { class: 'st-band', style: { '--c1': c.color, '--c2': lighten(c.color, 0.4) } },
        h('span', { class: 'st-band-ic' }, icon(c.icon, 40, 1.6)),
        h('div', null, h('div', { class: 'st-kicker' }, 'Category'), h('h1', null, c.name), h('p', null, c.blurb))),
      shown[0] ? h('div', { class: 'st-heroes one' }, this.hero(shown[0], `#1 in ${c.name}`)) : null,
      this.shelf(`Top in ${c.name}`, top, { rows: 'ranked' }),
      this.shelf('You might also like', related(top[0], 8).filter(a => a.cat !== c.id)),
      shown.length ? null : this.empty('sliders', 'Hidden by your Store Settings', 'Paid apps or age ratings are filtered out. Change that in Store Settings.'));
  }
  viewCharts() {
    const { kind, cat } = this.p, c = catById(cat);
    this.ctx.setTitle('Top Charts');
    const list = visible(topCharts(kind, cat));
    return h('div', { class: 'st-page' },
      this.pageHead(c ? c.name : 'All Categories', kind === 'paid' ? 'Top Paid Apps' : 'Top Free Apps'),
      list.length ? h('div', { class: 'st-chart' }, list.map((a, i) => this.row(a, { rank: i + 1, big: true }))) : this.empty('list-ordered', 'Nothing in this chart', 'Try another category, or show paid apps in Store Settings.'));
  }
  viewSearch() {
    const q = this.p.q, f = this.sFilter;
    this.ctx.setTitle(`Search: ${q}`);
    let res = visible(search(q));
    if (f.cat) res = res.filter(a => a.cat === f.cat);
    if (f.price === 'free') res = res.filter(a => !a.price); else if (f.price === 'paid') res = res.filter(a => a.price);
    if (f.sort === 'rating') res = [...res].sort((x, y) => y.rating - x.rating); else if (f.sort === 'name') res = [...res].sort((x, y) => x.name.localeCompare(y.name));
    return h('div', { class: 'st-page' },
      h('div', { class: 'st-searchhead' }, `${res.length} ${res.length === 1 ? 'result' : 'results'} for `, h('b', null, `“${q}”`)),
      res.length ? h('div', { class: 'st-results' }, res.map(a => h('div', { class: 'st-result' }, this.row(a, { big: true }),
        this.appLink(h('div', { class: 'st-result-shots' }, [0, 1, 2].map(i => h('img', { src: screenshot(a, i), alt: '', draggable: false, loading: 'lazy' }))), a))))
        : this.empty('search', 'No apps found', 'Try “maps”, “synth”, “bread” or a developer’s name.'));
  }
  viewWish() {
    this.ctx.setTitle('Wish List');
    let items = S().wish.map(w => ({ ...w, a: byId(w.id) })).filter(x => x.a);
    if (this.wishSort === 'name') items.sort((x, y) => x.a.name.localeCompare(y.a.name));
    else if (this.wishSort === 'price') items.sort((x, y) => x.a.price - y.a.price);
    const total = items.reduce((s, x) => s + x.a.price, 0);
    return h('div', { class: 'st-page' },
      this.pageHead('Saved for someday', 'Wish List', items.length ? `${items.length} ${items.length === 1 ? 'app' : 'apps'} · ${total ? '$' + total.toFixed(2) + ' if they ever arrive' : 'all free'}` : ''),
      items.length ? h('div', { class: 'st-wish' }, items.map(x => h('div', { class: 'st-wish-item' }, this.row(x.a, { big: true }), h('span', { class: 'st-wish-when' }, 'Added ' + fmtAgo(Math.floor((Date.now() - x.t) / 864e5)).toLowerCase()))))
        : this.empty('bookmark', 'Your Wish List is empty', 'Apps you “Get” land here — none of them exist on Atelier yet, so this is where hopes live.'));
  }
  viewStory() {
    const s = storyById(this.p.story);
    this.ctx.setTitle(s.title);
    return h('div', { class: 'st-page' },
      h('div', { class: 'st-storyhero', style: { '--c1': s.color, '--c2': s.color2 } },
        h('span', { class: 'st-collage big' }, s.apps.slice(0, 5).map((id, i) => h('img', { src: iconURL(byId(id)), alt: '', draggable: false, style: { '--i': i, '--y': i % 2 } }))),
        h('div', { class: 'st-kicker' }, s.kicker), h('h1', null, s.title), h('p', null, s.blurb)),
      h('p', { class: 'st-intro' }, s.intro),
      s.apps.map(byId).map(a => h('section', { class: 'st-feature' },
        this.row(a, { big: true }),
        h('p', null, a.desc.split('\n')[0]),
        this.appLink(h('div', { class: 'st-feature-shot' }, h('img', { src: screenshot(a, 0), alt: '', draggable: false, loading: 'lazy' })), a))));
  }
  viewDeveloper() {
    const dev = this.p.dev, apps = byDeveloper(dev);
    this.ctx.setTitle(dev);
    return h('div', { class: 'st-page' },
      h('header', { class: 'st-devhead' }, avatar({ text: initials(dev), color: colorFor(dev) }, 72),
        h('div', null, h('div', { class: 'st-kicker dim' }, 'Developer'), h('h1', null, dev), h('p', { class: 'st-lede' }, `${apps.length} ${apps.length === 1 ? 'app' : 'apps'} · ${[...new Set(apps.map(a => catById(a.cat).name))].join(', ')}`))),
      h('div', { class: 'st-chart' }, visible(apps).map(a => this.row(a, { big: true }))));
  }

  // ------------------------------------------------------------------ the app page
  viewApp() {
    const a = byId(this.p.app), c = catById(a.cat), mine = S().reviews[a.id], myStars = S().ratings[a.id];
    this.ctx.setTitle(a.name);
    const fact = (top, mid, bottom, onClick) => {
      const el = h(onClick ? 'button' : 'div', { class: 'st-fact' + (onClick ? ' link' : '') }, h('span', { class: 'st-fact-top' }, top), h('span', { class: 'st-fact-mid' }, mid), h('span', { class: 'st-fact-bot' }, bottom));
      if (onClick) el.addEventListener('click', onClick);
      return el;
    };
    const devBtn = h('button', { class: 'st-devlink' }, a.dev);
    this.link(devBtn, { view: 'developer', dev: a.dev });
    const paras = a.desc.split('\n').filter(Boolean);
    const desc = h('div', { class: 'st-desc' + (this.moreDesc || paras.length < 2 ? ' open' : '') }, paras.map(t => h('p', null, t)));
    if (!this.moreDesc && paras.length > 1) {
      const moreBtn = h('button', { class: 'st-more' }, 'more');
      moreBtn.addEventListener('click', () => { this.moreDesc = true; desc.classList.add('open'); moreBtn.remove(); });
      desc.append(moreBtn);
    }
    const reviews = [...(mine ? [{ ...mine, who: 'You', mine: true, days: Math.floor((Date.now() - mine.t) / 864e5) }] : []), ...a.reviews];
    const hist = a.hist;
    const more = byDeveloper(a.dev).filter(x => x !== a);
    const v = a.history[0];
    const wished = isWished(a.id);
    const bigIcon = h('span', { class: 'st-appicon', title: 'Drag onto Mail, Messages or Notes to share' }, ico(a, 128));
    dnd.draggable(bigIcon, () => ({ type: 'link', url: appURL(a), title: a.name }));
    return h('div', { class: 'st-page st-apppage', style: { '--c1': a.color, '--c2': a.color2 } },
      h('header', { class: 'st-apphead' },
        bigIcon,
        h('div', { class: 'st-appmeta' },
          h('h1', null, a.name), h('div', { class: 'st-appsub' }, a.sub), devBtn,
          h('div', { class: 'st-applabels' }, h('span', { class: 'st-price big' + (wished ? ' wished' : '') }, wished ? icon('bookmark', 12, 2.2) : null, wished ? 'On Wish List' : priceLabel(a)),
            a.iap ? h('span', { class: 'st-iap' }, 'In-App Purchases') : null, a.choice ? h('span', { class: 'st-badge' }, icon('star', 11, 2.2), 'Editors’ Choice') : null))),
      h('div', { class: 'st-facts' },
        fact(`${fmtCount(a.count)} Ratings`, a.rating.toFixed(1), starRow(a.rating, 11)),
        fact('Age', a.age, 'Years Old'),
        fact('Category', '#' + a.rank, c.name, () => this.go({ view: 'category', cat: c.id })),
        fact('Developer', icon('user', 20, 1.8), a.dev.split(' ')[0], () => this.go({ view: 'developer', dev: a.dev })),
        fact('Language', a.langs[0].slice(0, 2).toUpperCase(), a.langs.length > 1 ? `+ ${a.langs.length - 1} More` : a.langs[0]),
        fact('Size', fmtSize(a.size).split(' ')[0], fmtSize(a.size).split(' ')[1])),
      h('div', { class: 'st-shots' }, [0, 1, 2].map(i => h('img', { src: screenshot(a, i), alt: a.shots[i][1], draggable: false }))),
      desc,
      h('section', { class: 'st-block' },
        h('div', { class: 'st-shelf-h' }, h('h2', null, 'What’s New')),
        h('div', { class: 'st-news-meta' }, h('span', null, 'Version ' + v.ver), h('span', null, fmtAgo(a.upd))),
        h('p', { class: 'st-news' }, v.notes)),
      h('section', { class: 'st-block' },
        h('div', { class: 'st-shelf-h' }, h('h2', null, 'Ratings & Reviews')),
        h('div', { class: 'st-ratings' },
          h('div', { class: 'st-avg' }, h('b', null, a.rating.toFixed(1)), h('span', null, 'out of 5')),
          h('div', { class: 'st-histo' }, hist.map((x, i) => h('div', { class: 'st-hrow' }, h('span', { class: 'st-hstars' }, '★'.repeat(5 - i)), h('span', { class: 'st-hbar' }, h('i', { style: { width: (x * 100).toFixed(1) + '%' } }))))),
          h('div', { class: 'st-count' }, `${a.count.toLocaleString()} Ratings`, myStars ? h('span', null, 'Your rating ', starRow(myStars, 11)) : null)),
        h('div', { class: 'st-reviews' }, reviews.map(r => h('article', { class: 'st-review' + (r.mine ? ' mine' : '') },
          h('div', { class: 'st-review-h' }, h('b', null, r.title || 'My review'), h('span', null, r.mine ? 'Just you' : fmtAgo(r.days))),
          h('div', { class: 'st-review-s' }, starRow(r.stars, 11), h('span', null, r.who)),
          h('p', null, r.text))))),
      h('section', { class: 'st-block' },
        h('div', { class: 'st-shelf-h' }, h('h2', null, 'App Privacy')),
        h('div', { class: 'st-privacy' }, h('span', { class: 'st-privacy-ic' }, icon(a.privacy === 'none' ? 'check' : 'eye', 20, 2)),
          h('div', null, h('b', null, PRIVACY[a.privacy][0]), h('p', null, PRIVACY[a.privacy][1])))),
      h('section', { class: 'st-block' },
        h('div', { class: 'st-shelf-h' }, h('h2', null, 'Information')),
        h('dl', { class: 'st-info' }, this.infoRows(a).map(([k, val]) => h('div', null, h('dt', null, k), h('dd', null, val))))),
      more.length ? this.shelf(`More by ${a.dev}`, more) : null,
      this.shelf('You Might Also Like', related(a, 10)));
  }
  infoRows(a) {
    return [
      ['Provider', a.dev], ['Size', fmtSize(a.size)], ['Category', catById(a.cat).name], ['Version', a.ver],
      ['Updated', fmtDate(a.history[0].t)], ['Released', fmtDate(a.released)],
      ['Languages', a.langs.join(', ')], ['Age Rating', a.age], ['Price', priceLabel(a) + (a.iap ? ' · In-App Purchases' : '')],
      ['Privacy', PRIVACY[a.privacy][0]], ['Compatibility', 'Requires Atelier 2.0 or later (eventually)'],
    ];
  }

  // ------------------------------------------------------------------ actions
  cur() { return this.p.view === 'app' ? byId(this.p.app) : null; }
  async get(a = this.cur()) {
    if (!a) return;
    const wasWished = isWished(a.id), add = P().autoWish && !wasWished;
    if (add) toggleWish(a.id, true);
    const content = h('div', { class: 'st-getsheet' }, ico(a, 72),
      h('div', null, h('b', null, a.name), h('span', null, a.dev), h('span', { class: 'st-getprice' }, priceLabel(a))));
    const msg = wasWished ? 'It’s already on your Wish List — we’ll keep hoping together.'
      : add ? 'We’ve added it to your Wish List, so it’s waiting for you if it ever arrives.'
      : 'Add it to your Wish List to remember it for later.';
    const r = await this.ctx.sheet({ title: 'Not available on Atelier yet', message: msg, content, width: 400,
      buttons: [{ label: 'View Wish List', value: 'wish' }, ...(!add && !wasWished ? [{ label: 'Add to Wish List', value: 'add' }] : []), { label: 'OK', primary: true, cancel: true, value: 'ok' }] });
    if (r === 'add') { toggleWish(a.id, true); toast(`${a.name} added to your Wish List`); }
    if (r === 'wish') this.go({ view: 'wish' });
  }
  wish(a = this.cur()) {
    if (!a) return;
    const on = toggleWish(a.id);
    toast(on ? `${a.name} added to your Wish List` : `${a.name} removed from your Wish List`);
  }
  copyLink(a = this.cur()) {
    if (!a) return;
    navigator.clipboard?.writeText(appURL(a)).catch(() => {});
    toast('Link copied');
  }
  shareMail(a = this.cur()) {
    if (!a) return;
    const c = contact(this.shareTo);
    this.ctx.open('mail', { compose: { to: c?.email ? `${c.name} <${c.email}>` : '', subject: a.name, body: `Have you seen ${a.name}? ${a.sub}.\n\n${a.name} — ${a.dev}\n${appURL(a)}\n` } });
  }
  shareMessage(a = this.cur()) {
    if (!a) return;
    const c = contact(this.shareTo);
    const win = this.ctx.open('messages', c ? { with: c.id } : {});
    win?.inst?.onDrop?.({ type: 'link', url: appURL(a), title: a.name });
    toast(c ? `Sent to ${c.name.split(' ')[0]}` : 'Sent in Messages');
  }
  shareWishList() {
    const items = S().wish.map(w => byId(w.id)).filter(Boolean);
    if (!items.length) return;
    this.ctx.open('mail', { compose: { subject: 'My App Wish List', body: `Apps I’m hoping for:\n\n${items.map(a => `• ${a.name} — ${a.sub} (${priceLabel(a)})\n  ${appURL(a)}`).join('\n')}\n` } });
  }
  rate(n) {
    const a = this.cur(); if (!a) return;
    S().ratings[a.id] = n;
    shop.commit({ rating: a.id });
    toast(`You rated ${a.name} ${'★'.repeat(n)}`);
  }
  postReview() {
    const a = this.cur(); if (!a) return;
    const text = this.draft.trim();
    const stars = S().ratings[a.id];
    if (!stars) { toast('Pick a star rating first'); return; }
    if (!text) { toast('Write a few words first'); return; }
    S().reviews[a.id] = { stars, title: text.split(/[.!?\n]/)[0].slice(0, 40), text, t: Date.now() };
    this.draft = '';
    document.activeElement?.blur?.();
    shop.commit({ review: a.id });
    toast('Thanks! Your review is posted');
  }
  async clearWish() {
    if (!S().wish.length) return;
    if (!await this.ctx.confirm({ title: 'Clear your Wish List?', message: `${S().wish.length} apps will be removed. They still won’t be installable.`, ok: 'Clear', danger: true })) return;
    S().wish = []; shop.commit({ wish: 'all' });
    toast('Wish List cleared');
  }
  setPref(k, v) { P()[k] = v; shop.commit({ prefs: k }); }

  // ------------------------------------------------------------------ menus
  getMenu() {
    const a = this.cur();
    return [
      { title: 'File', items: [
        { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('store', { view: 'today' }) },
        { label: 'Open in New Window', icon: 'external', action: () => this.ctx.open('store', { ...this.p }) },
        '-',
        { label: 'Copy Link', icon: 'link', disabled: !a, action: () => this.copyLink() },
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => (a ? this.ctx.reveal(storeNodeId(a.id)) : this.ctx.open('files', { id: this.p.view === 'wish' ? 'mnt:store:wish' : 'mnt:store' })) },
      ] },
      { title: 'Go', items: [
        { label: 'Back', icon: 'arrow-left', shortcut: 'Mod+[', disabled: this.idx <= 0, action: () => this.back() },
        { label: 'Forward', icon: 'arrow-right', shortcut: 'Mod+]', disabled: this.idx >= this.hist.length - 1, action: () => this.forward() },
        '-',
        { label: 'Today', icon: 'sun', action: () => this.go({ view: 'today' }) },
        { label: 'Categories', icon: 'grid', action: () => this.go({ view: 'categories' }) },
        { label: 'Top Charts', icon: 'list-ordered', action: () => this.go({ view: 'charts', kind: 'free' }) },
        { label: 'Wish List', icon: 'bookmark', action: () => this.go({ view: 'wish' }) },
      ] },
      { title: 'App', items: [
        { label: a ? `Get ${a.name}…` : 'Get…', icon: 'download', disabled: !a, action: () => this.get() },
        { label: 'On Wish List', icon: 'bookmark', disabled: !a, checked: !!a && isWished(a.id), action: () => this.wish() },
        { label: 'Notify Me When Available', icon: 'bell', disabled: !a, checked: !!a && isNotify(a.id), action: () => this.notifyMe() },
        '-',
        { label: 'Share by Mail', icon: 'mail', disabled: !a, action: () => this.shareMail() },
        { label: 'Share in Messages', icon: 'message-circle', disabled: !a, action: () => this.shareMessage() },
      ] },
    ];
  }

  // ------------------------------------------------------------------ inspector
  browseSection() {
    const view = this.p.view;
    return { title: 'Browse', fields: [
      { type: 'text', id: 'q', icon: 'search', placeholder: 'Search apps', value: view === 'search' ? this.p.q : '', onChange: q => { q = q.trim(); if (q && !(view === 'search' && q === this.p.q)) this.go({ view: 'search', q }); } },
      { type: 'buttons', id: 'nav', buttons: [
        { icon: 'arrow-left', title: `Back (${fmtShortcut('Mod+[')})`, disabled: this.idx <= 0, action: () => this.back() },
        { icon: 'arrow-right', title: `Forward (${fmtShortcut('Mod+]')})`, disabled: this.idx >= this.hist.length - 1, action: () => this.forward() },
      ] },
      { type: 'list', id: 'places', items: [
        { id: 'today', label: 'Today', icon: 'sun', active: view === 'today' || view === 'story', action: e => this.go({ view: 'today' }, { alt: e?.altKey }) },
        { id: 'categories', label: 'Categories', icon: 'grid', active: view === 'categories' || view === 'category', action: e => this.go({ view: 'categories' }, { alt: e?.altKey }) },
        { id: 'charts', label: 'Top Charts', icon: 'list-ordered', active: view === 'charts', action: e => this.go({ view: 'charts', kind: this.p.kind || 'free' }, { alt: e?.altKey }) },
        { id: 'wish', label: 'Wish List', icon: 'bookmark', badge: S().wish.length || '', active: view === 'wish', action: e => this.go({ view: 'wish' }, { alt: e?.altKey }) },
      ] },
      { type: 'note', id: 'nav-hint', text: 'Alt-click opens in a new window.' },
    ] };
  }
  settingsSection() {
    const p = P();
    return { title: 'Store Settings', collapsed: true, fields: [
      { type: 'toggle', id: 'hide-paid', label: 'Hide paid apps', value: !!p.hidePaid, onChange: v => this.setPref('hidePaid', v) },
      { type: 'select', id: 'age', label: 'Age ratings up to', value: p.ageLimit || '17+', options: ['4+', '9+', '12+', '17+'].map(x => ({ value: x, label: x })), onChange: v => this.setPref('ageLimit', v) },
      { type: 'toggle', id: 'auto-wish', label: 'Get adds to Wish List', value: !!p.autoWish, onChange: v => this.setPref('autoWish', v) },
      { type: 'buttons', id: 'clear', grow: true, buttons: [{ label: 'Clear Wish List…', icon: 'trash', danger: true, disabled: !S().wish.length, action: () => this.clearWish() }] },
      { type: 'note', id: 'set-note', text: 'Nothing here can be installed: every app is fictional.' },
    ] };
  }
  categoriesSection(active = '') {
    return { title: 'Categories', fields: [
      { type: 'list', id: 'cats', items: CATEGORIES.map(c => ({ id: c.id, label: c.name, icon: c.icon, active: c.id === active, action: e => this.go({ view: 'category', cat: c.id }, { alt: e?.altKey }) })) },
    ] };
  }
  getInspector() {
    const view = this.p.view, sections = [this.browseSection()];
    if (view === 'app') sections.push(...this.appSections());
    else if (view === 'today' || view === 'story') sections.push({ title: 'Stories', fields: [
      { type: 'list', id: 'stories', items: STORIES.map(s => ({ id: s.id, label: s.title, sub: s.kicker, color: s.color, active: view === 'story' && this.p.story === s.id, action: e => this.go({ view: 'story', story: s.id }, { alt: e?.altKey }) })) },
    ] });
    else if (view === 'categories' || view === 'category') sections.push(this.categoriesSection(this.p.cat));
    else if (view === 'charts') sections.push({ title: 'Chart', fields: [
      { type: 'segmented', id: 'kind', value: this.p.kind, options: [{ value: 'free', label: 'Free' }, { value: 'paid', label: 'Paid' }], onChange: k => this.go({ ...this.p, kind: k }) },
      { type: 'select', id: 'ccat', label: 'Category', stack: true, value: this.p.cat, options: [{ value: '', label: 'All Categories' }, ...CATEGORIES.map(c => ({ value: c.id, label: c.name }))], onChange: v => this.go({ ...this.p, cat: v }) },
    ] });
    else if (view === 'search') sections.push({ title: 'Filter Results', fields: [
      { type: 'select', id: 'scat', label: 'Category', stack: true, value: this.sFilter.cat, options: [{ value: '', label: 'All Categories' }, ...CATEGORIES.map(c => ({ value: c.id, label: c.name }))], onChange: v => { this.sFilter.cat = v; this.rerender(); } },
      { type: 'segmented', id: 'sprice', label: 'Price', value: this.sFilter.price, options: [{ value: 'any', label: 'Any' }, { value: 'free', label: 'Free' }, { value: 'paid', label: 'Paid' }], onChange: v => { this.sFilter.price = v; this.rerender(); } },
      { type: 'segmented', id: 'ssort', label: 'Sort by', value: this.sFilter.sort, options: [{ value: 'relevance', label: 'Relevance' }, { value: 'rating', label: 'Rating' }, { value: 'name', label: 'Name' }], onChange: v => { this.sFilter.sort = v; this.rerender(); } },
    ] });
    else if (view === 'wish') sections.push({ title: 'Your Wish List', fields: [
      { type: 'segmented', id: 'wsort', label: 'Sort by', value: this.wishSort, options: [{ value: 'recent', label: 'Recent' }, { value: 'name', label: 'Name' }, { value: 'price', label: 'Price' }], onChange: v => { this.wishSort = v; this.rerender(); } },
      { type: 'note', id: 'wnote', text: 'Your Wish List is also a folder: Home/App Store/Wish List. Drop apps on it there or here.' },
      { type: 'buttons', id: 'wacts', grow: true, buttons: [
        { label: 'Mail', icon: 'mail', title: 'Share your Wish List by Mail', disabled: !S().wish.length, action: () => this.shareWishList() },
        { label: 'Clear Wish List…', icon: 'trash', danger: true, disabled: !S().wish.length, action: () => this.clearWish() },
      ] },
    ] });
    else if (view === 'developer') sections.push({ title: 'Developer', fields: [
      { type: 'list', id: 'devapps', items: byDeveloper(this.p.dev).map(a => ({ id: a.id, label: a.name, sub: a.sub, color: a.color, action: e => this.go({ view: 'app', app: a.id }, { alt: e?.altKey }) })) },
    ] });
    sections.push(this.settingsSection());
    return { scope: 'store', sections };
  }
  appSections() {
    const a = this.cur(), wished = isWished(a.id), stars = S().ratings[a.id] || 0, mine = S().reviews[a.id];
    const contacts = sortedContacts();
    return [
      { title: 'This App', fields: [
        { type: 'buttons', id: 'get', grow: true, buttons: [
          { label: a.price ? `Buy ${priceLabel(a)}` : 'Get', icon: 'download', primary: true, title: 'Try to install (spoiler: it’s fictional)', action: () => this.get() },
          { label: 'Wish List', icon: 'bookmark', active: wished, title: wished ? 'Remove from your Wish List' : 'Add to your Wish List', action: () => this.wish() },
        ] },
        { type: 'toggle', id: 'notify', label: 'Notify me when available', value: isNotify(a.id), onChange: () => this.notifyMe(a) },
      ] },
      { title: 'Share', fields: [
        { type: 'buttons', id: 'share', grow: true, buttons: [
          { label: 'Copy', icon: 'link', title: 'Copy a link', action: () => this.copyLink() },
          { label: 'Mail', icon: 'mail', title: 'Email a link', action: () => this.shareMail() },
          { label: 'Message', icon: 'message-circle', title: 'Send a link in Messages', action: () => this.shareMessage() },
        ] },
        { type: 'select', id: 'share-to', label: 'To', value: this.shareTo, options: [{ value: '', label: 'Choose later' }, ...contacts.map(c => ({ value: c.id, label: c.name }))], onChange: id => { this.shareTo = id; } },
        { type: 'note', id: 'share-hint', text: 'Or drag the app onto Mail, Messages or Notes.' },
      ] },
      { title: 'Rate & Review', collapsed: true, fields: [
        { type: 'segmented', id: 'stars', label: stars ? 'Your rating' : 'Tap to rate', value: String(stars), className: 'st-insp-stars', options: [1, 2, 3, 4, 5].map(n => ({ value: String(n), label: '★', title: `${n} star${n > 1 ? 's' : ''}` })), onChange: v => this.rate(+v) },
        { type: 'textarea', id: 'review', label: mine ? 'Update your review' : 'Write a review', placeholder: 'What do you like about it?', rows: 3, value: this.draft, onInput: x => { this.draft = x; } },
        { type: 'buttons', id: 'post', grow: true, buttons: [{ label: 'Post Review', icon: 'send', action: () => this.postReview() }] },
      ] },
      { title: 'Information', collapsed: true, fields: [{ type: 'info', id: 'info', rows: this.infoRows(a).filter(r => r[0] !== 'Compatibility') },
        { type: 'buttons', id: 'info-files', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(storeNodeId(a.id)) }] }] },
      { title: 'Version History', collapsed: true, fields: [
        { type: 'list', id: 'versions', items: a.history.map((v, i) => ({ id: v.ver, label: `Version ${v.ver}`, sub: `${fmtDate(v.t)} · ${v.notes}`, icon: i === 0 ? 'sparkle' : 'history' })) },
      ] },
    ];
  }
}

export default {
  id: 'store', name: 'App Store', icon: 'download', description: 'Discover apps for Atelier (none can be installed yet)', keywords: 'app store apps shop download install catalog games wish list',
  defaultSize: { w: 1040, h: 740 },
  create: () => new Store(),
  /** Links this app opens (https://store.atelier.example/app/<id>) → window params, or null. */
  openURL: url => (parseAppURL(url) ? { app: parseAppURL(url) } : null),
};
