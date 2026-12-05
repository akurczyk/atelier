// Snap zones (edges/corners of the window area) and magnetic edges.
const EDGE = 14;      // px from the window-area edge that counts as "at the edge"
const MAGNET = 10;    // magnet distance for window-to-window snapping

export function zoneFor(p, a) {
  const corner = Math.min(140, a.h * 0.2);
  const left = p.x <= EDGE, right = p.x >= a.w - EDGE, top = p.y <= 4;
  if (left) return p.y < corner ? 'tl' : p.y > a.h - corner ? 'bl' : 'left';
  if (right) return p.y < corner ? 'tr' : p.y > a.h - corner ? 'br' : 'right';
  if (top) return p.x < corner ? 'tl' : p.x > a.w - corner ? 'tr' : 'max';
  return null;
}

export function zoneRect(z, a, g) {
  const hw = Math.round((a.w - g) / 2), hh = Math.round((a.h - g) / 2);
  const rx = a.w - hw, by = a.h - hh;
  return {
    max: { x: 0, y: 0, w: a.w, h: a.h },
    left: { x: 0, y: 0, w: hw, h: a.h }, right: { x: rx, y: 0, w: hw, h: a.h },
    tl: { x: 0, y: 0, w: hw, h: hh }, tr: { x: rx, y: 0, w: hw, h: hh },
    bl: { x: 0, y: by, w: hw, h: hh }, br: { x: rx, y: by, w: hw, h: hh },
  }[z];
}

function nearest(v, cands) {
  let best = null, bd = MAGNET + 1;
  for (const c of cands) { const d = Math.abs(c - v); if (d < bd) { bd = d; best = c; } }
  return best;
}

const overlapV = (r, o) => r.y < o.y + o.h + MAGNET && r.y + r.h > o.y - MAGNET;
const overlapH = (r, o) => r.x < o.x + o.w + MAGNET && r.x + r.w > o.x - MAGNET;

/** Move: snap whole rect to area edges and other windows (respecting the gap). */
export function magnetMove(r, others, a, g) {
  const xs = [0, a.w - r.w], ys = [0, a.h - r.h];
  for (const o of others) {
    if (overlapV(r, o)) xs.push(o.x + o.w + g, o.x - g - r.w, o.x, o.x + o.w - r.w);
    if (overlapH(r, o)) ys.push(o.y + o.h + g, o.y - g - r.h, o.y, o.y + o.h - r.h);
  }
  const nx = nearest(r.x, xs), ny = nearest(r.y, ys);
  return { ...r, x: nx ?? r.x, y: ny ?? r.y, sx: nx != null, sy: ny != null };
}

/** Resize: snap only the edges being dragged. */
export function magnetEdges(r, dir, others, a, g) {
  let { x, y, w, h } = r;
  const L = [0], R = [a.w], T = [0], B = [a.h];
  for (const o of others) {
    if (overlapV(r, o)) { L.push(o.x + o.w + g, o.x); R.push(o.x - g, o.x + o.w); }
    if (overlapH(r, o)) { T.push(o.y + o.h + g, o.y); B.push(o.y - g, o.y + o.h); }
  }
  if (dir.includes('w')) { const v = nearest(x, L); if (v != null) { w += x - v; x = v; } }
  if (dir.includes('e')) { const v = nearest(x + w, R); if (v != null) w = v - x; }
  if (dir.includes('n')) { const v = nearest(y, T); if (v != null) { h += y - v; y = v; } }
  if (dir.includes('s')) { const v = nearest(y + h, B); if (v != null) h = v - y; }
  return { x, y, w, h };
}
