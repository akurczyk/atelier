// A stylised vector map drawn locally — no tiles from the network. The continents are the real
// ones (Natural Earth outlines in earth-land.js, rasterised once into a soft land mask); noise adds
// coastline detail as you zoom in, plus lakes, a river, parks, a warped grid
// of main roads, straight side streets and blocks of buildings as you zoom in, district names,
// and a few real city names as anchors. Known places pull the land towards them, so pins never
// end up in the sea. Tiles are rendered into a small cache of canvases and composited per frame.
//
//   const map = new PlaceMap(canvas, { onChange })
//   map.setAnchors([{ lat, lon }]); map.setStyle('day'|'night'|'mono')
//   map.view = { x, y, z }  (world 0…1, zoom)  · map.project(lat, lon) → { x, y } (screen px)
//   map.unproject(px, py) → { lat, lon } · map.zoomAt(px, py, dz) · map.panBy(dx, dy) · map.flyTo(lat, lon, z)
import { LAND } from './earth-land.js';

const TILE = 256;

// ---- the land mask: an equirectangular raster of the outlines, blurred so it reads as a smooth field
const MW = 2048, MH = 1024;
let MASK = null;
function landMask() {
  if (MASK) return MASK;
  const cv = document.createElement('canvas'); cv.width = MW; cv.height = MH;
  const g = cv.getContext('2d');
  const path = new Path2D();
  for (const ring of LAND.split(';')) {
    const v = ring.split(',').map(Number);
    let x = 0, y = 0;
    for (let i = 0; i < v.length; i += 2) {
      x += v[i]; y += v[i + 1];
      const px = (x / 10 + 180) / 360 * MW, py = (90 - y / 10) / 180 * MH;
      i ? path.lineTo(px, py) : path.moveTo(px, py);
    }
    path.closePath();
  }
  g.fillStyle = '#000'; g.fill(path, 'evenodd');
  const out = document.createElement('canvas'); out.width = MW; out.height = MH;
  const o = out.getContext('2d');
  o.filter = 'blur(1.5px)'; o.drawImage(cv, 0, 0);
  const px = o.getImageData(0, 0, MW, MH).data;
  MASK = new Float32Array(MW * MH);
  for (let i = 0; i < MASK.length; i++) MASK[i] = px[i * 4 + 3] / 255;
  return MASK;
}
/** 0 (sea) … 1 (land) at a lon/lat, bilinear. */
function landAt(lon, lat) {
  const m = landMask();
  const fx = ((lon + 180) / 360) * MW - 0.5, fy = Math.max(0, Math.min(MH - 1.001, ((90 - lat) / 180) * MH - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const X = i => ((i % MW) + MW) % MW;
  const a = m[y0 * MW + X(x0)], b = m[y0 * MW + X(x0 + 1)], c = m[(y0 + 1) * MW + X(x0)], d = m[(y0 + 1) * MW + X(x0 + 1)];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}
const STYLES = {
  day: { land: '#f1eee8', water: '#a8cfee', waterLine: '#8fbde3', park: '#cfe6c1', block: '#e3ded4', street: '#ffffff', road: '#fde3a2', roadCase: '#ebc26b', label: '#5f5d66', city: '#2b2a30', halo: 'rgba(255,255,255,.85)' },
  night: { land: '#1f2329', water: '#11283a', waterLine: '#1b3a52', park: '#1f3527', block: '#272c33', street: '#323843', road: '#6b5630', roadCase: '#4a3c22', label: '#9aa0aa', city: '#d8dbe0', halo: 'rgba(15,17,20,.85)' },
  mono: { land: '#f4f4f4', water: '#d9dde2', waterLine: '#c8cdd3', park: '#e6ebe5', block: '#e8e8e8', street: '#ffffff', road: '#ffffff', roadCase: '#cfcfcf', label: '#77777c', city: '#333336', halo: 'rgba(255,255,255,.9)' },
};
export const CITIES = [
  ['Stockholm', 59.3293, 18.0686], ['Lisbon', 38.7223, -9.1393], ['Porto', 41.1579, -8.6291], ['Berlin', 52.52, 13.405], ['Prague', 50.0755, 14.4378],
  ['Göteborg', 57.7089, 11.9746], ['Kandersteg', 46.4952, 7.6744], ['London', 51.5072, -0.1276], ['Paris', 48.8566, 2.3522], ['Tokyo', 35.6762, 139.6503], ['Lagos', 6.5244, 3.3792],
];
const DISTRICT = ['Söder', 'Norrmalm', 'Hill End', 'Old Port', 'Lindhagen', 'Marsh', 'Eastgate', 'Riverside', 'Quarry', 'Larkfield', 'Brickworks', 'Harbourside', 'Saltmarsh', 'Kingsmead', 'Orchard', 'Fenwick', 'Westbank', 'Millrace', 'Bellhaven', 'Copperfield'];

// ---- noise
function hash2(x, y, s = 0) { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
function fbm(x, y, f0, fmax, s) {
  let sum = 0, amp = 1, f = f0, i = 0;
  while (f <= fmax && i < 16) { sum += amp * vnoise(x * f, y * f, s + i); amp *= 0.5; f *= 2; i++; }
  return sum;
}
export const toWorld = (lat, lon) => {
  const s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
  return { x: (lon + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
};
export const fromWorld = (x, y) => ({ lon: x * 360 - 180, lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI });

export class PlaceMap {
  constructor(canvas, { onChange } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onChange = onChange;
    this.view = { ...toWorld(59.316, 18.066), z: 13.5 };
    this.anchors = [];
    this.cache = new Map();
    this.styleName = 'day';
    this.labels = true;
    this.w = 1; this.h = 1;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
  }
  setStyle(s) { if (STYLES[s] && s !== this.styleName) { this.styleName = s; this.cache.clear(); this.draw(); } }
  get style() { return STYLES[this.styleName]; }
  setAnchors(list) {
    const a = list.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)).map(p => toWorld(p.lat, p.lon));
    const key = a.map(p => p.x.toFixed(6) + p.y.toFixed(6)).join();
    if (key === this.anchorKey) return;
    this.anchorKey = key;
    this.anchors = a.concat(CITIES.map(c => toWorld(c[1], c[2])));
    this.cache.clear();
    this.draw();
  }
  resize(w, h) {
    this.w = Math.max(1, w); this.h = Math.max(1, h);
    this.canvas.width = Math.round(this.w * this.dpr); this.canvas.height = Math.round(this.h * this.dpr);
    this.canvas.style.width = this.w + 'px'; this.canvas.style.height = this.h + 'px';
    this.draw();
  }
  get scale() { return TILE * 2 ** this.view.z; }
  project(lat, lon) { const p = toWorld(lat, lon); return this.worldToScreen(p.x, p.y); }
  worldToScreen(x, y) {
    let dx = x - this.view.x;
    dx -= Math.round(dx); // the shortest way round the world
    return { x: dx * this.scale + this.w / 2, y: (y - this.view.y) * this.scale + this.h / 2 };
  }
  unproject(px, py) {
    const x = this.view.x + (px - this.w / 2) / this.scale, y = this.view.y + (py - this.h / 2) / this.scale;
    return fromWorld(((x % 1) + 1) % 1, y);
  }
  clampView() {
    this.view.z = Math.max(2, Math.min(18, this.view.z));
    this.view.x = ((this.view.x % 1) + 1) % 1;
    const half = this.h / 2 / this.scale;
    this.view.y = Math.max(Math.min(half, 0.5), Math.min(1 - Math.min(half, 0.5), this.view.y));
  }
  panBy(dx, dy) { this.stopFly(); this.view.x -= dx / this.scale; this.view.y -= dy / this.scale; this.clampView(); this.draw(); }
  zoomAt(px, py, dz) {
    this.stopFly();
    const wx = this.view.x + (px - this.w / 2) / this.scale, wy = this.view.y + (py - this.h / 2) / this.scale;
    this.view.z = Math.max(2, Math.min(18, this.view.z + dz));
    this.view.x = wx - (px - this.w / 2) / this.scale; this.view.y = wy - (py - this.h / 2) / this.scale;
    this.clampView(); this.draw();
  }
  stopFly() { if (this.fly) { cancelAnimationFrame(this.fly); this.fly = 0; } }
  /** Animate to a point (zooming out on the way when it is far). */
  flyTo(lat, lon, z = this.view.z, instant = matchMedia('(prefers-reduced-motion: reduce)').matches) {
    this.stopFly();
    const to = toWorld(lat, lon), from = { ...this.view };
    let dx = to.x - from.x; dx -= Math.round(dx);
    if (instant) { this.view = { x: from.x + dx, y: to.y, z }; this.clampView(); this.draw(); return; }
    const dist = Math.hypot(dx, to.y - from.y) * TILE * 2 ** Math.min(from.z, z);
    const bump = Math.max(0, Math.log2(dist / Math.max(200, Math.min(this.w, this.h))) + 0.5);
    const dur = 420 + Math.min(900, bump * 160);
    const t0 = performance.now();
    const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
    const step = now => {
      const t = Math.min(1, (now - t0) / dur), e = ease(t);
      this.view.z = from.z + (z - from.z) * e - bump * Math.sin(Math.PI * t);
      // keep the motion even on screen: interpolate in a zoom-weighted way
      this.view.x = from.x + dx * e; this.view.y = from.y + (to.y - from.y) * e;
      this.clampView(); this.draw();
      this.fly = t < 1 ? requestAnimationFrame(step) : 0;
    };
    this.fly = requestAnimationFrame(step);
  }
  /** Fit a set of { lat, lon } in view. */
  fit(points, pad = 80) {
    if (!points.length) return;
    const w = points.map(p => toWorld(p.lat, p.lon));
    const minX = Math.min(...w.map(p => p.x)), maxX = Math.max(...w.map(p => p.x)), minY = Math.min(...w.map(p => p.y)), maxY = Math.max(...w.map(p => p.y));
    const span = Math.max((maxX - minX) / Math.max(1, this.w - pad * 2), (maxY - minY) / Math.max(1, this.h - pad * 2), 1e-7);
    const z = Math.max(2, Math.min(16, Math.log2(1 / (span * TILE))));
    const c = fromWorld((minX + maxX) / 2, (minY + maxY) / 2);
    this.flyTo(c.lat, c.lon, z);
  }

  // ---- the generated world
  near(x, y, r) {
    let s = 0;
    for (const a of this.anchors) { let dx = x - a.x; dx -= Math.round(dx); const d2 = (dx * dx + (y - a.y) ** 2) / (r * r); if (d2 < 9) s += Math.exp(-d2); }
    return Math.min(1, s);
  }
  /** > 0 is water. fmax limits detail to what the zoom can show. */
  water(x, y, fmax) {
    const { lon, lat } = fromWorld(((x % 1) + 1) % 1, y);
    const m = landAt(lon, lat);
    const edge = Math.sqrt(Math.max(0, 1 - Math.abs(2 * m - 1))); // detail only along the coasts
    const land = (m - 0.5) * 1.6 + (edge > 0 ? 0.75 * edge * fbm(x, y, 512, fmax, 11) : 0) + 0.6 * this.near(x, y, 0.0009);
    let w = -land;
    if (fmax > 1500) {
      const keep = this.near(x, y, 0.00008);
      const lake = vnoise(x * 1800, y * 1800, 31) * 0.7 + vnoise(x * 3600, y * 3600, 32) * 0.3 - 0.55 - keep;
      const river = 0.016 - Math.abs(fbm(x, y, 900, Math.min(fmax, 16000), 41)) - keep * 0.05;
      w = Math.max(w, lake, river);
    }
    return w;
  }
  park(x, y) { return vnoise(x * 16000, y * 16000, 51) * 0.7 + vnoise(x * 32000, y * 32000, 52) * 0.3 - 0.5 - this.near(x, y, 0.00002) * 0.6; }

  tile(z, tx, ty) {
    const key = `${z}/${tx}/${ty}`;
    let c = this.cache.get(key);
    if (c) { this.cache.delete(key); this.cache.set(key, c); return c; }
    return null;
  }
  makeTile(z, tx, ty) {
    const key = `${z}/${tx}/${ty}`;
    const S = this.style, dpr = this.dpr, n = 2 ** z, size = TILE * dpr;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d');
    g.scale(dpr, dpr);
    g.fillStyle = S.land; g.fillRect(0, 0, TILE, TILE);
    const G = z < 7 ? 64 : 32, step = TILE / G, fmax = 16 * n;
    const wx = px => (tx + px / TILE) / n, wy = py => (ty + py / TILE) / n;
    const field = fn => { const v = new Float32Array((G + 1) * (G + 1)); for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) v[j * (G + 1) + i] = fn(wx(i * step), wy(j * step)); return v; };
    const W = field((x, y) => this.water(x, y, fmax));
    if (z >= 13) this.streets(g, z, tx, ty, W, G, step);
    if (z >= 12) {
      const P = field((x, y) => Math.min(this.park(x, y), -this.water(x, y, fmax)));
      this.fillIso(g, P, G, step, S.park);
    }
    this.fillIso(g, W, G, step, S.water);
    if (z >= 9) this.roads(g, z, tx, ty, W, G, step);
    this.cache.set(key, cv);
    while (this.cache.size > 160) this.cache.delete(this.cache.keys().next().value);
    return cv;
  }
  /** Marching squares: fill where the field is > 0. */
  fillIso(g, v, G, step, color, line) {
    const path = new Path2D();
    let any = false;
    const lerp = (a, b) => a / (a - b);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const a = v[j * (G + 1) + i], b = v[j * (G + 1) + i + 1], c = v[(j + 1) * (G + 1) + i + 1], d = v[(j + 1) * (G + 1) + i];
      if (a <= 0 && b <= 0 && c <= 0 && d <= 0) continue;
      const x = i * step, y = j * step;
      if (a > 0 && b > 0 && c > 0 && d > 0) { path.rect(x - 0.01, y - 0.01, step + 0.02, step + 0.02); any = true; continue; }
      const pts = [];
      const corners = [[x, y, a], [x + step, y, b], [x + step, y + step, c], [x, y + step, d]];
      for (let k = 0; k < 4; k++) {
        const [px, py, pv] = corners[k], [qx, qy, qv] = corners[(k + 1) % 4];
        if (pv > 0) pts.push([px, py]);
        if ((pv > 0) !== (qv > 0)) { const t = lerp(pv, qv); pts.push([px + (qx - px) * t, py + (qy - py) * t]); }
      }
      if (pts.length < 3) continue;
      path.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < pts.length; k++) path.lineTo(pts[k][0], pts[k][1]);
      path.closePath();
      any = true;
    }
    if (!any) return;
    g.fillStyle = color;
    g.fill(path);
    if (line) { g.save(); g.clip(path); g.strokeStyle = line; g.lineWidth = 2; g.stroke(path); g.restore(); }
  }
  isWaterAt(W, G, step, px, py) {
    const i = Math.max(0, Math.min(G, Math.round(px / step))), j = Math.max(0, Math.min(G, Math.round(py / step)));
    return W[j * (G + 1) + i] > 0;
  }
  /** Side streets (a straight grid) and the blocks between them. */
  streets(g, z, tx, ty, W, G, step) {
    const S = this.style, n = 2 ** z;
    const cell = 1 / 2 ** (z >= 16 ? 18 : 17); // world units between side streets
    const px = cell * n * TILE;           // … in tile pixels
    if (px < 5) return;
    const x0 = tx / n, y0 = ty / n;
    const i0 = Math.floor(x0 / cell), j0 = Math.floor(y0 / cell), cnt = Math.ceil(TILE / px) + 1;
    if (z >= 15) {
      const gap = Math.max(1.5, px * 0.14);
      for (let j = 0; j < cnt; j++) for (let i = 0; i < cnt; i++) {
        const bx = (i0 + i) * cell, by = (j0 + j) * cell;
        const sx = (bx - x0) * n * TILE, sy = (by - y0) * n * TILE;
        if (this.isWaterAt(W, G, step, sx + px / 2, sy + px / 2)) continue;
        if (this.park(bx + cell / 2, by + cell / 2) > 0) continue;
        const r = hash2(i0 + i, j0 + j, 7);
        g.fillStyle = S.block;
        g.globalAlpha = 0.75 + r * 0.25;
        if (z >= 17 && r > 0.35) { // split blocks into a few buildings
          const h2 = (px - gap * 2) / 2;
          g.fillRect(sx + gap, sy + gap, px - gap * 2, h2 - 1); g.fillRect(sx + gap, sy + gap + h2 + 1, (px - gap * 2) * (0.4 + r * 0.5), h2 - 1);
        } else g.fillRect(sx + gap, sy + gap, px - gap * 2, px - gap * 2);
      }
      g.globalAlpha = 1;
    }
    g.strokeStyle = S.street;
    g.lineWidth = Math.max(0.6, Math.min(4, px * 0.07));
    g.beginPath();
    for (let k = 0; k < cnt; k++) {
      const sx = ((i0 + k) * cell - x0) * n * TILE, sy = ((j0 + k) * cell - y0) * n * TILE;
      g.moveTo(sx, 0); g.lineTo(sx, TILE); g.moveTo(0, sy); g.lineTo(TILE, sy);
    }
    g.globalAlpha = z >= 15 ? 1 : (z - 13) / 2;
    g.stroke();
    g.globalAlpha = 1;
  }
  /** Main roads: a gently warped grid with diagonal avenues, broken over water. */
  roads(g, z, tx, ty, W, G, step) {
    const S = this.style, n = 2 ** z;
    const sp = 1 / 2 ** 12, amp = sp * 0.2;
    const x0 = tx / n, y0 = ty / n, x1 = (tx + 1) / n, y1 = (ty + 1) / n;
    const toPx = (x, y) => [(x - x0) * n * TILE, (y - y0) * n * TILE];
    const width = Math.max(1.4, Math.min(9, 2 ** (z - 13) * 3.2));
    const lines = [];
    const N = 24;
    for (let k = Math.floor((y0 - amp) / sp); k <= Math.ceil((y1 + amp) / sp); k++) {
      const pts = []; for (let s = 0; s <= N; s++) { const x = x0 + (x1 - x0) * (s / N) - (x1 - x0) * 0.02 + (x1 - x0) * 0.04 * (s / N); pts.push([x, k * sp + amp * vnoise(x / sp * 0.7, k * 3.1, 61)]); } lines.push(pts);
    }
    for (let k = Math.floor((x0 - amp) / sp); k <= Math.ceil((x1 + amp) / sp); k++) {
      const pts = []; for (let s = 0; s <= N; s++) { const y = y0 + (y1 - y0) * (s / N); pts.push([k * sp + amp * vnoise(y / sp * 0.7, k * 2.7, 62), y]); } lines.push(pts);
    }
    const dsp = sp * 3;
    for (let k = Math.floor((x0 + y0 - dsp) / dsp); k <= Math.ceil((x1 + y1 + dsp) / dsp); k++) {
      if (hash2(k, 0, 63) < 0.5) continue;
      const pts = []; for (let s = 0; s <= N; s++) { const x = x0 - (x1 - x0) * 0.1 + (x1 - x0) * 1.2 * (s / N); pts.push([x, k * dsp - x]); } lines.push(pts);
    }
    const draw = (color, w) => {
      g.strokeStyle = color; g.lineWidth = w; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath();
      for (const pts of lines) {
        let pen = false;
        for (const [x, y] of pts) {
          const [px, py] = toPx(x, y);
          const wet = px > -4 && px < TILE + 4 && py > -4 && py < TILE + 4 && this.isWaterAt(W, G, step, px, py);
          if (wet) { pen = false; continue; }
          if (pen) g.lineTo(px, py); else { g.moveTo(px, py); pen = true; }
        }
      }
      g.stroke();
    };
    g.globalAlpha = z >= 11.5 ? 1 : Math.max(0, (z - 9.5) / 2);
    draw(S.roadCase, width + 1.6);
    draw(S.road, width);
    g.globalAlpha = 1;
  }

  font() { return this._font || (this._font = getComputedStyle(this.canvas).fontFamily || 'system-ui'); }
  // ---- per frame
  draw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); });
  }
  render() {
    const g = this.ctx, S = this.style, dpr = this.dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = S.water; g.fillRect(0, 0, this.w, this.h);
    const zi = Math.max(2, Math.min(18, Math.round(this.view.z))), n = 2 ** zi;
    const ts = TILE * 2 ** (this.view.z - zi);
    const cx = this.view.x * n, cy = this.view.y * n;
    const tx0 = Math.floor(cx - this.w / 2 / ts), tx1 = Math.floor(cx + this.w / 2 / ts);
    const ty0 = Math.max(0, Math.floor(cy - this.h / 2 / ts)), ty1 = Math.min(n - 1, Math.floor(cy + this.h / 2 / ts));
    const t0 = performance.now();
    let missing = false;
    const order = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) order.push([tx, ty, Math.hypot(tx + 0.5 - cx, ty + 0.5 - cy)]);
    order.sort((a, b) => a[2] - b[2]);
    for (const [tx, ty] of order) {
      const wx = ((tx % n) + n) % n;
      const sx = (tx - cx) * ts + this.w / 2, sy = (ty - cy) * ts + this.h / 2;
      let c = this.tile(zi, wx, ty);
      if (!c && performance.now() - t0 < 14) c = this.makeTile(zi, wx, ty);
      if (c) { g.drawImage(c, sx, sy, ts + 0.5, ts + 0.5); continue; }
      missing = true;
      // a coarser cached tile as a placeholder
      for (let up = 1; up <= 4; up++) {
        const pz = zi - up; if (pz < 2) break;
        const p = this.tile(pz, wx >> up, ty >> up);
        if (!p) continue;
        const f = 2 ** up, ox = (wx % f), oy = (ty % f), src = p.width / f;
        g.drawImage(p, ox * src, oy * src, src, src, sx, sy, ts + 0.5, ts + 0.5);
        break;
      }
    }
    if (this.labels) this.drawLabels(g);
    if (missing) this.draw();
    this.onChange?.();
  }
  drawLabels(g) {
    const S = this.style, z = this.view.z;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const text = (t, x, y, font, color, halo = 3) => { g.font = font; g.strokeStyle = S.halo; g.lineWidth = halo; g.strokeText(t, x, y); g.fillStyle = color; g.fillText(t, x, y); };
    if (z >= 12 && z < 16.5) { // district names
      const cell = 1 / 2 ** 14, sc = this.scale;
      const a = this.unproject(0, 0), b = this.unproject(this.w, this.h);
      const w0 = toWorld(a.lat, a.lon), w1 = toWorld(b.lat, b.lon);
      g.globalAlpha = Math.min(1, (z - 12) * 2, (16.5 - z) * 2);
      const used = new Set();
      for (let j = Math.floor(w0.y / cell); j <= Math.ceil(w1.y / cell); j++) for (let i = Math.floor(w0.x / cell); i <= Math.ceil(w1.x / cell); i++) {
        const r = hash2(i, j, 71);
        if (r < 0.45) continue;
        const x = (i + 0.3 + 0.4 * hash2(i, j, 72)) * cell, y = (j + 0.3 + 0.4 * hash2(i, j, 73)) * cell;
        if (this.water(x, y, 16 * 2 ** 14) > 0) continue;
        const p = this.worldToScreen(x, y);
        if (p.x < -60 || p.x > this.w + 60 || p.y < -20 || p.y > this.h + 20) continue;
        const nm = DISTRICT[Math.floor(hash2(i, j, 74) * DISTRICT.length)];
        if (used.has(nm)) continue;
        used.add(nm);
        text(nm.toUpperCase(), p.x, p.y, `600 ${10 + Math.min(3, (z - 12))}px ${this.font()}`, S.label, 3);
      }
      g.globalAlpha = 1;
    }
    if (z >= 3.5 && z < 11) {
      g.globalAlpha = Math.min(1, (z - 3.5) * 2, (11 - z) * 2);
      for (const [name, lat, lon] of CITIES) {
        const p = this.project(lat, lon);
        if (p.x < -80 || p.x > this.w + 80 || p.y < -20 || p.y > this.h + 20) continue;
        if (z < 9) { g.fillStyle = S.city; g.beginPath(); g.arc(p.x, p.y, 3, 0, Math.PI * 2); g.fill(); }
        text(name, p.x, p.y + (z < 9 ? 12 : 0), `700 ${z < 7 ? 12 : 14}px ${this.font()}`, S.city, 3.5);
      }
      g.globalAlpha = 1;
    }
  }
}
