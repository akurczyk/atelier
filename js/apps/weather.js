// Weather: fictional, deterministic forecasts (lib/weather-gen.js) for your cities and for the
// places in your files (`kind:place` documents, e.g. from Maps). One city per window: a drawn sky
// (canvas, by local time of day and condition), the next 24 hours, the week. Opening another city
// navigates in place; Alt opens a new window. Companion opens it with params.city / place / q.
import { h, toast } from '../core/util.js';
import { icon } from '../core/icons.js';
import { vfs } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { load, save } from '../core/storage.js';
import { selectable } from './lib/selection.js';
import { CITIES, CONDITIONS, climateFor, forecast, toF, fmtHour, localParts } from './lib/weather-gen.js';

const prefs = Object.assign({ unit: 'C', wind: 'kmh', motion: true }, load('weather-prefs', {}));
const savePrefs = () => { save('weather-prefs', prefs); bus.emit('weather:prefs'); };
let saved = load('weather-cities', null) || ['Lisbon', 'Porto', 'Stockholm', 'Berlin', 'Tokyo', 'New York'].map(n => ({ id: 'w-' + n.toLowerCase().replace(/\W+/g, ''), name: n }));
const saveCities = () => { save('weather-cities', saved); bus.emit('weather:cities'); };
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'off';

/** Places in the file system (documents of kind 'place'). */
function places() {
  try { return vfs.query('kind:place', { limit: 200 }).filter(n => n.type === 'file'); } catch { return []; }
}
function placeClimate(n) {
  const p = vfs.props(n);
  const name = p.city || p.title || n.name.replace(/\.place$/i, '');
  const num = v => (v === '' || v == null ? undefined : +v);
  return climateFor(p.city || name, { name, lat: num(p.lat ?? p.latitude), country: p.country || '' });
}
const deg = c => (prefs.unit === 'F' ? toF(c) : Math.round(c)) + '°';
const windTxt = k => prefs.wind === 'mph' ? `${Math.round(k * 0.621)} mph` : `${k} km/h`;

// ------------------------------------------------------------------ glyphs
const G = {
  sun: '<circle cx="12" cy="12" r="4.6" fill="#ffc53d"/><g stroke="#ffc53d" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></g>',
  moon: '<path d="M15.5 3.5a8.5 8.5 0 1 0 5 13.5A7 7 0 0 1 15.5 3.5z" fill="#c5cdf7"/>',
  cloud: '<path d="M7 18.5h10.2a4 4 0 0 0 .4-8A5.6 5.6 0 0 0 6.9 12 3.3 3.3 0 0 0 7 18.5z" fill="#ced4da" stroke="#adb5bd" stroke-width=".8"/>',
  rain: '<g stroke="#4dabf7" stroke-width="1.8" stroke-linecap="round"><path d="M8.5 20l-1 2M12.5 20l-1 2M16.5 20l-1 2"/></g>',
  snow: '<g fill="#a5d8ff"><circle cx="8" cy="21" r="1.2"/><circle cx="12" cy="22" r="1.2"/><circle cx="16" cy="21" r="1.2"/></g>',
  bolt: '<path d="M12.5 17l-2.5 4h2.2l-1 3 3.6-4.6h-2.3l1.2-2.4z" fill="#fcc419"/>',
  fog: '<g stroke="#adb5bd" stroke-width="1.6" stroke-linecap="round"><path d="M5 20h14M7 22.5h10"/></g>',
};
function glyph(cond, night, size = 26) {
  const sky = night ? G.moon : G.sun;
  let inner;
  switch (cond) {
    case 'clear': inner = sky; break;
    case 'partly': inner = `<g transform="translate(-3 -4) scale(.8)">${sky}</g><g transform="translate(2 1) scale(.92)">${G.cloud}</g>`; break;
    case 'cloudy': inner = `<g transform="translate(-3 -3) scale(.75)" opacity=".7">${G.cloud}</g><g transform="translate(1 -1)">${G.cloud}</g>`; break;
    case 'fog': inner = `<g transform="translate(0 -4)">${G.cloud}</g>${G.fog}`; break;
    case 'rain': case 'showers': inner = `<g transform="translate(0 -4)">${G.cloud}</g>${G.rain}`; break;
    case 'thunder': inner = `<g transform="translate(0 -5)">${G.cloud}</g>${G.bolt}`; break;
    case 'snow': inner = `<g transform="translate(0 -4)">${G.cloud}</g>${G.snow}`; break;
    default: inner = sky;
  }
  return h('span', { class: 'wx-glyph', html: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>` });
}

// ------------------------------------------------------------------ the sky
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = c => `rgb(${c[0]} ${c[1]} ${c[2]})`;
function skyColors(hour, rise, set, cond, dark) {
  const NIGHT = [[14, 22, 48], [36, 46, 86]], DAY = [[64, 140, 230], [150, 200, 245]], DUSK = [[70, 82, 150], [246, 160, 120]];
  let top, bot;
  const d = Math.min(Math.abs(hour - rise), Math.abs(hour - set));
  if (hour < rise - 1 || hour > set + 1) [top, bot] = NIGHT;
  else if (d < 1) { const t = d; const base = hour > rise - 1 && hour < set + 1 && hour > rise && hour < set ? DAY : NIGHT; top = mix(DUSK[0], base[0], t); bot = mix(DUSK[1], base[1], t); }
  else [top, bot] = DAY;
  const grey = { cloudy: 0.55, fog: 0.7, rain: 0.6, showers: 0.4, thunder: 0.75, snow: 0.5, partly: 0.15 }[cond] || 0;
  const G1 = [128, 134, 146], G2 = [168, 174, 184];
  top = mix(top, mix(G1, top, 0.4), grey); bot = mix(bot, mix(G2, bot, 0.4), grey);
  if (dark) { top = mix(top, [0, 0, 0], 0.22); bot = mix(bot, [0, 0, 0], 0.22); }
  return [rgb(top), rgb(bot)];
}

class Sky {
  constructor(canvas) { this.c = canvas; this.t0 = performance.now(); this.drops = []; }
  set(fc, dark) {
    this.fc = fc; this.dark = dark;
    const r = new (function (seed) { let a = seed; this.n = () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })(fc.city.name.length * 7919 + 13);
    this.clouds = Array.from({ length: { clear: 0, partly: 3, cloudy: 7, fog: 5, rain: 7, showers: 5, thunder: 8, snow: 6 }[fc.now.cond] || 0 }, () => ({ x: r.n(), y: 0.05 + r.n() * 0.35, s: 0.6 + r.n() * 0.8, v: 0.004 + r.n() * 0.008 }));
    this.stars = Array.from({ length: 60 }, () => ({ x: r.n(), y: r.n() * 0.7, a: 0.3 + r.n() * 0.7 }));
    const n = { rain: 140, showers: 70, thunder: 170, snow: 110 }[fc.now.cond] || 0;
    this.drops = Array.from({ length: n }, () => ({ x: Math.random(), y: Math.random(), v: 0.6 + Math.random() * 0.6 }));
    this.draw();
  }
  resize() {
    const r = this.c.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (!r.width) return false;
    if (this.c.width !== Math.round(r.width * dpr)) { this.c.width = Math.round(r.width * dpr); this.c.height = Math.round(r.height * dpr); }
    return true;
  }
  draw(now = performance.now()) {
    if (!this.fc || !this.resize()) return;
    const ctx = this.c.getContext('2d'), W = this.c.width, H = this.c.height, dpr = devicePixelRatio || 1;
    const { now: cur } = this.fc, t = (now - this.t0) / 1000;
    const night = cur.hour < cur.rise || cur.hour >= cur.set;
    const [top, bot] = skyColors(cur.hour, cur.rise, cur.set, cur.cond, this.dark);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, top); g.addColorStop(1, bot);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const overcast = ['cloudy', 'fog', 'rain', 'thunder', 'snow'].includes(cur.cond);
    if (night && !overcast) for (const s of this.stars) { ctx.globalAlpha = s.a * (0.7 + 0.3 * Math.sin(t * 1.3 + s.x * 40)); ctx.fillStyle = '#fff'; ctx.fillRect(s.x * W, s.y * H, 1.3 * dpr, 1.3 * dpr); }
    ctx.globalAlpha = 1;
    // sun or moon on an arc across the day
    const span = night ? null : (cur.hour - cur.rise) / (cur.set - cur.rise);
    const sx = night ? W * 0.78 : W * (0.12 + 0.76 * span), sy = night ? H * 0.22 : H * (0.72 - Math.sin(Math.PI * span) * 0.55);
    if (!overcast || cur.cond === 'snow') {
      const R = (night ? 22 : 30) * dpr;
      const halo = ctx.createRadialGradient(sx, sy, R * 0.5, sx, sy, R * 4);
      halo.addColorStop(0, night ? 'rgba(220,226,255,.28)' : 'rgba(255,236,170,.55)'); halo.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(sx, sy, R * 4, 0, 7); ctx.fill();
      ctx.fillStyle = night ? '#e9ecff' : '#ffe58a';
      ctx.beginPath(); ctx.arc(sx, sy, R, 0, 7); ctx.fill();
      if (night) { ctx.fillStyle = top; ctx.beginPath(); ctx.arc(sx + R * 0.45, sy - R * 0.25, R * 0.85, 0, 7); ctx.fill(); }
    }
    // clouds
    const cloudCol = night || this.dark ? [120, 128, 150] : cur.cond === 'thunder' ? [120, 126, 138] : [250, 251, 253];
    for (const c of this.clouds) {
      const x = ((c.x + t * c.v * (prefs.motion && !reduced() ? 1 : 0)) % 1.3 - 0.15) * W, y = c.y * H, s = c.s * 70 * dpr;
      ctx.fillStyle = `rgba(${cloudCol.join(',')},${overcast ? 0.82 : 0.92})`;
      ctx.beginPath();
      ctx.arc(x, y, s * 0.55, 0, 7); ctx.arc(x + s * 0.55, y - s * 0.25, s * 0.65, 0, 7); ctx.arc(x + s * 1.2, y, s * 0.5, 0, 7);
      ctx.rect(x, y - s * 0.1, s * 1.2, s * 0.6);
      ctx.fill();
    }
    // rain / snow
    if (this.drops.length) {
      const snow = cur.cond === 'snow';
      ctx.strokeStyle = 'rgba(220,235,255,.55)'; ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.2 * dpr;
      for (const d of this.drops) {
        const y = ((d.y + t * d.v * (snow ? 0.12 : 0.9)) % 1) * H, x = (d.x + (snow ? Math.sin(t + d.x * 20) * 0.01 : -0.02 * ((y / H)))) * W;
        if (snow) { ctx.beginPath(); ctx.arc(x, y, 2 * dpr * d.v, 0, 7); ctx.fill(); }
        else { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3 * dpr, y + 12 * dpr); ctx.stroke(); }
      }
    }
    if (cur.cond === 'thunder' && Math.sin(t * 0.9) > 0.995) { ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(0, 0, W, H); }
    if (cur.cond === 'fog') { const f = ctx.createLinearGradient(0, H * 0.4, 0, H); f.addColorStop(0, 'rgba(230,232,236,0)'); f.addColorStop(1, 'rgba(230,232,236,.7)'); ctx.fillStyle = f; ctx.fillRect(0, 0, W, H); }
  }
  get animated() { return prefs.motion && !reduced() && (this.clouds?.length || this.drops.length || (this.fc && (this.fc.now.hour < this.fc.now.rise || this.fc.now.hour >= this.fc.now.set))); }
}

// ------------------------------------------------------------------ the app
class Weather {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.canvas = h('canvas', { class: 'wx-sky', 'aria-hidden': 'true' });
    this.hero = h('div', { class: 'wx-hero-tx' });
    this.hourly = h('div', { class: 'wx-hours' });
    this.daily = h('div', { class: 'wx-days', tabindex: -1 });
    this.extra = h('div', { class: 'wx-tiles' });
    this.scroll = h('div', { class: 'wx-scroll' },
      h('div', { class: 'wx-hero' }, this.canvas, this.hero),
      h('div', { class: 'wx-body' }, h('div', { class: 'wx-card' }, h('div', { class: 'wx-h' }, 'Next 24 hours'), this.hourly),
        h('div', { class: 'wx-card' }, h('div', { class: 'wx-h' }, '7-day forecast'), this.daily), this.extra));
    el.append(h('div', { class: 'wx' }, this.scroll));
    this.sky = new Sky(this.canvas);
    this.daySel = selectable(this.daily, { item: '.wx-day', onChange: () => this.emit() });
    this.multi = [];
    this.off = [
      bus.on('weather:prefs', () => this.render()),
      bus.on('weather:cities', () => this.emit()),
      bus.on('settings', () => this.render()),
      bus.on('vfs', ev => { if (ev.type !== 'blob' && vfs.get(ev.id)?.kind === 'place') this.emit(); }),
    ];
    this.ro = new ResizeObserver(() => this.sky.draw());
    this.ro.observe(this.canvas);
    this.timer = setInterval(() => this.render(), 60000);
    this.hourly.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { this.hourly.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    this.show(this.resolve(params));
  }
  unmount() { this.off.forEach(f => f()); this.ro.disconnect(); clearInterval(this.timer); cancelAnimationFrame(this.raf); }
  serialize() { return this.cur?.place ? { place: this.cur.place } : { city: this.cur?.name }; }
  emit() { this.ctx.emit('selectionchange', { city: this.cur?.key, day: this.daySel.ids(), multi: this.multi }); }
  document() { return this.cur?.place && vfs.get(this.cur.place) ? this.cur.place : null; }
  selectedNodes() {
    const ids = this.multi.length ? this.multi : [this.cur?.key];
    return ids.map(k => this.entries().find(e => e.key === k)?.place).filter(id => id && vfs.get(id));
  }

  /** All cities the inspector lists: your saved cities, then places from your files. */
  entries() {
    return [
      ...saved.map(c => ({ key: c.id, name: c.name, climate: () => climateFor(c.name), saved: true })),
      ...places().map(n => ({ key: n.id, name: placeClimate(n).name, place: n.id, climate: () => placeClimate(n) })),
    ];
  }
  resolve(params = {}) {
    const all = this.entries();
    if (params.place) {
      const n = vfs.get(params.place) || places().find(p => p.name.toLowerCase().startsWith(String(params.place).toLowerCase()));
      if (n) return { key: n.id, name: placeClimate(n).name, place: n.id, climate: () => placeClimate(n) };
    }
    if (params.id && vfs.get(params.id)?.kind === 'place') return this.resolve({ place: params.id });
    const q = String(params.city || params.q || '').trim();
    if (q) {
      const hit = all.find(e => e.name.toLowerCase() === q.toLowerCase()) || all.find(e => e.name.toLowerCase().startsWith(q.toLowerCase()));
      if (hit) return hit;
      const nm = q.replace(/\b\w/g, m => m.toUpperCase());
      return { key: 'tmp-' + nm, name: nm, climate: () => climateFor(nm), temp: true };
    }
    return all[0] || { key: 'tmp-Lisbon', name: 'Lisbon', climate: () => climateFor('Lisbon'), temp: true };
  }
  show(entry, newWindow = false) {
    if (newWindow) { this.ctx.open('weather', entry.place ? { place: entry.place } : { city: entry.name }); return; }
    this.cur = entry;
    this.multi = [];
    this.daySel.clear(false);
    this.render();
    this.scroll.scrollTop = 0;
    this.ctx.persist();
  }

  render() {
    const c = this.cur.climate();
    const fc = this.fc = forecast(c);
    const n = fc.now;
    const night = n.hour < n.rise || n.hour >= n.set;
    const lp = localParts(c.tz);
    this.ctx.setTitle(`${c.name} — Weather`);
    this.hero.replaceChildren(
      h('div', { class: 'wx-city' }, c.name),
      h('div', { class: 'wx-local' }, `${String(lp.h).padStart(2, '0')}:${String(lp.m).padStart(2, '0')} local time${c.country ? ' · ' + c.country : ''}`),
      h('div', { class: 'wx-temp' }, deg(n.temp)),
      h('div', { class: 'wx-cond' }, CONDITIONS[n.cond].label),
      h('div', { class: 'wx-hl' }, `H ${deg(n.hi)}  ·  L ${deg(n.lo)}  ·  Feels like ${deg(n.feels)}`));
    this.hourly.replaceChildren(...fc.hours.map((x, i) => h('div', { class: 'wx-hour' + (i === 0 ? ' now' : '') },
      h('div', { class: 'wx-hh' }, i === 0 ? 'Now' : String(x.h).padStart(2, '0')),
      glyph(x.cond, x.night, 26),
      h('div', { class: 'wx-ht' }, deg(x.temp)),
      h('div', { class: 'wx-hr' + (x.rain >= 30 ? '' : ' dim') }, x.rain >= 30 ? x.rain + '%' : '·'))));
    const lo = Math.min(...fc.days.map(d => d.lo)), hi = Math.max(...fc.days.map(d => d.hi));
    this.daily.replaceChildren(...fc.days.map((d, i) => h('div', { class: 'wx-day ck-item', dataset: { id: d.key } },
      h('div', { class: 'wx-dn' }, i === 0 ? 'Today' : d.wd),
      glyph(d.cond, false, 24),
      h('div', { class: 'wx-dr' }, d.rain >= 30 ? d.rain + '%' : ''),
      h('div', { class: 'wx-dl' }, deg(d.lo)),
      h('div', { class: 'wx-bar' }, h('i', { style: { left: ((d.lo - lo) / (hi - lo || 1)) * 100 + '%', right: (100 - ((d.hi - lo) / (hi - lo || 1)) * 100) + '%' } }),
        i === 0 ? h('b', { style: { left: ((n.temp - lo) / (hi - lo || 1)) * 100 + '%' } }) : null),
      h('div', { class: 'wx-dh' }, deg(d.hi)))));
    this.daySel.sync();
    const tile = (ic, k, v, sub) => h('div', { class: 'wx-tile' }, h('div', { class: 'wx-h' }, icon(ic, 13), k), h('div', { class: 'wx-tv' }, v), sub ? h('div', { class: 'wx-ts' }, sub) : null);
    this.extra.replaceChildren(
      tile('sun', 'Sunrise', fmtHour(n.rise), `Sunset ${fmtHour(n.set)}`),
      tile('sliders', 'Wind', windTxt(n.wind), n.wind > 25 ? 'Gusty' : n.wind > 12 ? 'Breezy' : 'Calm'),
      tile('droplet', 'Humidity', n.humidity + '%', n.humidity > 75 ? 'Damp' : 'Comfortable'),
      tile('contrast', 'UV index', String(n.uv), n.uv >= 6 ? 'High' : n.uv >= 3 ? 'Moderate' : 'Low'),
      tile('rows', 'Pressure', n.pressure + ' hPa', n.pressure < 1005 ? 'Falling' : 'Steady'));
    this.root().dataset.night = String(night);
    this.sky.set(fc, document.documentElement.dataset.theme === 'dark');
    cancelAnimationFrame(this.raf);
    if (this.sky.animated) {
      let last = 0;
      const loop = ts => { if (ts - last > 33) { this.sky.draw(ts); last = ts; } this.raf = requestAnimationFrame(loop); };
      this.raf = requestAnimationFrame(loop);
    }
    this.emit();
  }
  root() { return this.scroll.parentElement; }

  // ------------------------------------------------------------------ actions
  async addCity() {
    const known = CITIES.map(c => c.name).filter(n => !saved.some(s => s.name === n));
    const inp = h('input', { class: 'field field-full', type: 'text', placeholder: 'City name, e.g. Madrid', list: 'wx-known', spellcheck: false, 'aria-label': 'City' });
    const r = await this.ctx.sheet({ title: 'Add City', message: 'Any name works: unknown places get an invented climate.', content: h('div', null, inp, h('datalist', { id: 'wx-known' }, known.map(n => h('option', { value: n })))),
      buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: 'Add', primary: true, value: () => inp.value.trim() || null }] });
    if (!r) return;
    const name = r.replace(/\b\w/g, m => m.toUpperCase());
    let c = saved.find(s => s.name.toLowerCase() === name.toLowerCase());
    if (!c) { c = { id: 'w-' + name.toLowerCase().replace(/\W+/g, '') + Date.now().toString(36).slice(-3), name }; saved.push(c); saveCities(); }
    this.show(this.entries().find(e => e.key === c.id));
  }
  keep() {
    if (!this.cur?.temp) return;
    const c = { id: 'w-' + this.cur.name.toLowerCase().replace(/\W+/g, '') + Date.now().toString(36).slice(-3), name: this.cur.name };
    saved.push(c); saveCities();
    this.cur = this.entries().find(e => e.key === c.id);
    this.emit();
  }
  remove(keys) {
    const before = saved.slice();
    saved = saved.filter(c => !keys.includes(c.id));
    if (saved.length === before.length) return;
    saveCities();
    toast(keys.length === 1 ? `Removed ${before.find(c => c.id === keys[0])?.name}` : `Removed ${keys.length} cities`, { undo: () => { saved = before; saveCities(); } });
    if (keys.includes(this.cur.key)) this.show(this.entries()[0] || this.resolve({ city: 'Lisbon' }));
    this.multi = [];
    this.emit();
  }
  move(key, dir) {
    const i = saved.findIndex(c => c.id === key), j = i + dir;
    if (i < 0 || j < 0 || j >= saved.length) return;
    [saved[i], saved[j]] = [saved[j], saved[i]];
    saveCities();
  }
  copyForecast() {
    const { city, now, days } = this.fc;
    const txt = `${city.name}: ${CONDITIONS[now.cond].label}, ${deg(now.temp)} (H ${deg(now.hi)} L ${deg(now.lo)})\n` + days.map(d => `${d.wd}: ${CONDITIONS[d.cond].label}, ${deg(d.lo)}–${deg(d.hi)}${d.rain >= 30 ? `, rain ${d.rain}%` : ''}`).join('\n');
    navigator.clipboard?.writeText(txt).catch(() => {});
    toast('Forecast copied');
  }
  itemMenu(e) {
    const keys = this.multi.includes(e.key) ? this.multi : [e.key];
    const rm = keys.filter(k => saved.some(s => s.id === k));
    return [
      keys.length === 1 ? { label: 'Open', icon: 'external', action: () => this.show(e) } : null,
      { label: keys.length > 1 ? `Open ${keys.length} in New Windows` : 'Open in New Window', icon: 'plus', action: () => keys.forEach(k => this.show(this.entries().find(x => x.key === k), true)) },
      e.place && keys.length === 1 ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(e.place) } : null,
      e.saved && keys.length === 1 ? '-' : null,
      e.saved && keys.length === 1 ? { label: 'Move Up', icon: 'arrow-up', action: () => this.move(e.key, -1) } : null,
      e.saved && keys.length === 1 ? { label: 'Move Down', icon: 'arrow-down', action: () => this.move(e.key, 1) } : null,
      rm.length ? '-' : null,
      rm.length ? { label: rm.length > 1 ? `Remove ${rm.length} Cities` : 'Remove City', icon: 'trash', danger: true, action: () => this.remove(rm) } : null,
    ].filter(Boolean);
  }

  getMenu() {
    const pl = this.document();
    return [
      { title: 'File', items: [
        { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('weather', this.serialize()) },
        { label: 'Add City…', icon: 'map-pin', action: () => this.addCity() },
        '-',
        { label: 'Show in Files', icon: 'folder', disabled: !pl, action: () => this.ctx.reveal(pl) },
      ] },
      { title: 'Edit', items: [{ label: 'Copy Forecast', icon: 'copy', action: () => this.copyForecast() }] },
      { title: 'View', items: [
        { label: 'Celsius', checked: prefs.unit === 'C', action: () => { prefs.unit = 'C'; savePrefs(); } },
        { label: 'Fahrenheit', checked: prefs.unit === 'F', action: () => { prefs.unit = 'F'; savePrefs(); } },
      ] },
      { title: 'Go', items: this.entries().slice(0, 9).map((e, i) => ({ label: e.name, icon: e.place ? 'map-pin' : 'sun', shortcut: `Mod+${i + 1}`, checked: e.key === this.cur.key, action: () => this.show(e) })) },
    ];
  }
  getContextMenu(e) {
    const day = e.target.closest('.wx-day');
    if (day) this.daySel.ensure(day.dataset.id);
    return [
      { label: 'Copy Forecast', icon: 'copy', action: () => this.copyForecast() },
      { label: 'Open in New Window', icon: 'plus', action: () => this.show(this.cur, true) },
      this.cur.temp ? { label: `Add ${this.cur.name} to Cities`, icon: 'plus', action: () => this.keep() } : null,
      this.document() ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(this.document()) } : null,
      '-',
      { label: 'Celsius', checked: prefs.unit === 'C', action: () => { prefs.unit = 'C'; savePrefs(); } },
      { label: 'Fahrenheit', checked: prefs.unit === 'F', action: () => { prefs.unit = 'F'; savePrefs(); } },
    ].filter(Boolean);
  }
  getInspector() {
    const all = this.entries();
    const fc = this.fc;
    const item = e => ({
      id: e.key, label: e.name, icon: e.place ? 'map-pin' : undefined,
      sub: (() => { const f = forecast(e.climate()); return `${CONDITIONS[f.now.cond].label} · ${deg(f.now.hi)} / ${deg(f.now.lo)}`; })(),
      badge: deg(forecast(e.climate()).now.temp),
      active: this.multi.length ? this.multi.includes(e.key) : e.key === this.cur.key,
      action: ev => this.show(e, ev?.altKey), menu: () => this.itemMenu(e),
    });
    const sections = [
      { title: 'Cities', action: { icon: 'plus', title: 'Add City…', action: () => this.addCity() }, fields: [
        { type: 'list', id: 'cities', maxRows: 8, multi: true, onSelectMany: ids => { this.multi = ids; this.emit(); }, items: all.filter(e => e.saved).map(item), empty: 'No cities yet.' },
        this.cur.temp ? { type: 'buttons', id: 'keep', grow: true, buttons: [{ label: `Add ${this.cur.name}`, icon: 'plus', action: () => this.keep() }] } : null,
        { type: 'note', id: 'althint', text: 'Alt-click opens in a new window.' },
      ] },
    ];
    const pl = all.filter(e => e.place);
    if (pl.length) sections[0].fields.splice(1, 0, { type: 'list', id: 'places', label: 'Places', maxRows: 5, multi: true, onSelectMany: ids => { this.multi = ids; this.emit(); }, items: pl.map(item) });
    if (this.multi.length > 1) {
      const rm = this.multi.filter(k => saved.some(s => s.id === k));
      sections.push({ title: `${this.multi.length} Selected`, fields: [{ type: 'buttons', id: 'bulk', grow: true, buttons: [
        { label: 'Open All', icon: 'external', action: () => this.multi.forEach(k => this.show(all.find(x => x.key === k), true)) },
        { icon: 'trash', title: 'Remove Cities', danger: true, disabled: !rm.length, action: () => this.remove(rm) },
      ] }] });
    }
    const dk = this.daySel.ids()[0];
    const d = fc?.days.find(x => x.key === dk);
    if (d) sections.push({ title: d === fc.days[0] ? 'Today' : new Date(d.key + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }), fields: [
      { type: 'info', id: 'day', rows: [['Conditions', CONDITIONS[d.cond].label], ['High / low', `${deg(d.hi)} / ${deg(d.lo)}`], ['Chance of rain', d.rain + '%'], ['Wind', windTxt(d.wind)], ['Humidity', d.humidity + '%'], ['Sunrise', fmtHour(d.rise)], ['Sunset', fmtHour(d.set)]] },
    ] });
    const doc = this.document();
    sections.push({ title: 'Info', collapsed: true, fields: [
      { type: 'info', id: 'cinfo', rows: [['Place', fc?.city.name], ['Time zone', fc?.city.tz.replace(/_/g, ' ')], ['Latitude', fc ? fc.city.lat.toFixed(1) + '°' : '']] },
      { type: 'note', id: 'fict', text: 'Forecasts are invented, but the same place on the same day always gets the same weather.' },
      doc ? { type: 'buttons', id: 'reveal', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(doc) }] } : null,
    ] });
    sections.push({ title: 'Units', collapsed: true, fields: [
      { type: 'segmented', id: 'unit', label: 'Temperature', value: prefs.unit, options: [{ value: 'C', label: '°C' }, { value: 'F', label: '°F' }], onChange: v => { prefs.unit = v; savePrefs(); } },
      { type: 'segmented', id: 'wind', label: 'Wind', value: prefs.wind, options: [{ value: 'kmh', label: 'km/h' }, { value: 'mph', label: 'mph' }], onChange: v => { prefs.wind = v; savePrefs(); } },
      { type: 'toggle', id: 'motion', label: 'Animate the sky', value: prefs.motion, onChange: v => { prefs.motion = v; savePrefs(); } },
    ] });
    return { scope: 'weather', sections };
  }
}

export default {
  id: 'weather', name: 'Weather', icon: 'sun', description: 'Forecasts for your cities and places', keywords: 'forecast temperature rain sun wind',
  defaultSize: { w: 620, h: 720 },
  iconSpec: {
    color: '#339af0',
    glyph: c => `<circle cx="12.6" cy="12.4" r="4.6" fill="#ffd43b"/>`
      + `<g stroke="#ffd43b" stroke-width="1.5" stroke-linecap="round"><path d="M12.6 5.2v1.3M6.7 12.4H5.4M8.4 8.2l-.9-.9M16.8 8.2l.9-.9"/></g>`
      + `<path d="M11.2 24.6h11.2a4.1 4.1 0 0 0 .3-8.2 5.6 5.6 0 0 0-10.7 1.8 3.2 3.2 0 0 0-.8 6.4z" fill="#fff"/>`
      + `<path d="M15.6 21.2h5.2" stroke="${c}" stroke-width="1.3" stroke-linecap="round" opacity=".35"/>`,
  },
  create: () => new Weather(),
};
