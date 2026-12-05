// Draw's model helpers: the shape tree (groups), bounding boxes, moving and scaling, outlines
// of closed shapes as polygons (for boolean operations), gradients and artboards.
// Coordinates are world (desk) coordinates; artboards are rectangles in the same space.

export const isGroup = s => s?.type === 'group';
export const CLOSED = new Set(['rect', 'ellipse', 'star', 'pen', 'path', 'group']);

/** Normalised (positive width/height) rectangle of a shape. */
export function normRect(s) {
  const x = s.w < 0 ? s.x + s.w : s.x, y = s.h < 0 ? s.y + s.h : s.y;
  return { x, y, w: Math.abs(s.w), h: Math.abs(s.h) };
}

/** Depth-first: [shape, parentGroup|null, depth]. */
export function* walk(list, parent = null, depth = 0) {
  for (const s of list) {
    yield [s, parent, depth];
    if (s.children) yield* walk(s.children, s, depth + 1);
  }
}
/** { s, list, parent } for an id anywhere in the tree. */
export function find(shapes, id) {
  for (const [s, parent] of walk(shapes)) if (s.id === id) return { s, parent, list: parent ? parent.children : shapes };
  return null;
}
/** Ancestors of `id` from the top level down, the shape itself last. */
export function pathTo(shapes, id) {
  const go = (list, trail) => {
    for (const s of list) {
      if (s.id === id) return [...trail, s];
      if (s.children) { const r = go(s.children, [...trail, s]); if (r) return r; }
    }
    return null;
  };
  return go(shapes, []) || [];
}
export const leaves = s => (s.children ? s.children.flatMap(leaves) : [s]);
export const firstColor = f => (f && typeof f === 'object' ? f.stops?.[0]?.c : f) || null;

/** Recompute group boxes from their children (bottom up). */
export function fitGroups(list) {
  for (const s of list) if (s.children) {
    fitGroups(s.children);
    const b = unionBox(s.children.map(boxOf));
    Object.assign(s, b || { x: 0, y: 0, w: 0, h: 0 });
  }
}
export const boxOf = s => normRect(s);
export function unionBox(boxes) {
  if (!boxes.length) return null;
  const L = Math.min(...boxes.map(b => b.x)), T = Math.min(...boxes.map(b => b.y));
  const R = Math.max(...boxes.map(b => b.x + b.w)), B = Math.max(...boxes.map(b => b.y + b.h));
  return { x: L, y: T, w: R - L, h: B - T };
}

export function translate(s, dx, dy) {
  s.x += dx; s.y += dy;
  s.children?.forEach(c => translate(c, dx, dy));
}
/** Map a shape (and its children) from rectangle `a` to rectangle `b`. */
export function scaleShape(s, a, b) {
  const kx = a.w ? b.w / a.w : 1, ky = a.h ? b.h / a.h : 1;
  const X = x => b.x + (x - a.x) * kx, Y = y => b.y + (y - a.y) * ky;
  if (s.children) { s.children.forEach(c => scaleShape(c, a, b)); return; }
  const x2 = s.x + s.w, y2 = s.y + s.h;
  s.x = X(s.x); s.y = Y(s.y); s.w = X(x2) - s.x; s.h = Y(y2) - s.y;
  if (s.type === 'text') s.fontSize = Math.max(4, Math.round(s.fontSize * Math.sqrt(Math.abs(kx * ky)) * 10) / 10);
}
/** A deep copy with fresh ids. */
export function reid(s, uid) {
  const c = { ...structuredClone(s), id: uid('s') };
  if (c.children) c.children = c.children.map(x => reid(x, uid));
  return c;
}

// ---------------------------------------------------------------------- outlines
/** Points of a star (inner < 1) or regular polygon (inner = 1) inside a box. */
export function starPts(n, points, inner) {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2, rx = n.w / 2, ry = n.h / 2;
  const out = [];
  const steps = inner >= 1 ? points : points * 2;
  for (let i = 0; i < steps; i++) {
    const a = -Math.PI / 2 + i * 2 * Math.PI / steps;
    const k = inner >= 1 || i % 2 === 0 ? 1 : inner;
    out.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  return out;
}
function rectRing(n, r) {
  r = Math.min(r || 0, n.w / 2, n.h / 2);
  if (r <= 0.5) return [[n.x, n.y], [n.x + n.w, n.y], [n.x + n.w, n.y + n.h], [n.x, n.y + n.h]];
  const out = [], seg = 8;
  const corners = [[n.x + n.w - r, n.y + r, -Math.PI / 2], [n.x + n.w - r, n.y + n.h - r, 0], [n.x + r, n.y + n.h - r, Math.PI / 2], [n.x + r, n.y + r, Math.PI]];
  for (const [cx, cy, a0] of corners) for (let i = 0; i <= seg; i++) { const a = a0 + (i / seg) * Math.PI / 2; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return out;
}
const rotateRing = (ring, s) => {
  if (!s.rotation) return ring;
  const n = normRect(s), cx = n.x + n.w / 2, cy = n.y + n.h / 2, a = s.rotation * Math.PI / 180, c = Math.cos(a), si = Math.sin(a);
  return ring.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * si, cy + (x - cx) * si + (y - cy) * c]);
};
/** The outline of a closed shape as an even-odd region, in world coordinates ([] if not closed). */
export function outline(s, unionAll) {
  const n = normRect(s);
  let rings;
  switch (s.type) {
    case 'rect': rings = [rectRing(n, s.radius)]; break;
    case 'ellipse': rings = [Array.from({ length: 72 }, (_, i) => { const a = i / 72 * Math.PI * 2; return [n.x + n.w / 2 + Math.cos(a) * n.w / 2, n.y + n.h / 2 + Math.sin(a) * n.h / 2]; })]; break;
    case 'star': rings = [starPts(n, s.points || 5, s.inner ?? 0.5)]; break;
    case 'pen': rings = [(s.pts || []).map(([u, v]) => [s.x + u * s.w, s.y + v * s.h])]; break;
    case 'path': rings = (s.rings || []).map(r => r.map(([u, v]) => [s.x + u * s.w, s.y + v * s.h])); break;
    case 'group': return unionAll(s.children.map(c => outline(c, unionAll)).filter(r => r.length));
    default: return [];
  }
  return rings.map(r => rotateRing(r, s));
}
/** A 'path' shape's geometry (relative rings in its box) from a world-space region. */
export function pathFromRegion(region) {
  const pts = region.flat();
  if (!pts.length) return null;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(1, Math.max(...xs) - x), h = Math.max(1, Math.max(...ys) - y);
  return { x, y, w, h, rings: region.map(r => r.map(([px, py]) => [+((px - x) / w).toFixed(5), +((py - y) / h).toFixed(5)])) };
}
export const pathD = s => (s.rings || []).map(r => r.map(([u, v], i) => `${i ? 'L' : 'M'}${(s.x + u * s.w).toFixed(2)} ${(s.y + v * s.h).toFixed(2)}`).join(' ') + ' Z').join(' ');

// ---------------------------------------------------------------------- gradients
/** { type: 'linear'|'radial', angle, stops: [{ o: 0..1, c: '#hex' }] } → an SVG gradient element's spec. */
export function gradientSpec(g) {
  const stops = [...(g.stops || [])].sort((a, b) => a.o - b.o);
  if (g.type === 'radial') return { tag: 'radialGradient', attrs: { cx: 0.5, cy: 0.5, r: 0.5 }, stops };
  const a = (g.angle ?? 90) * Math.PI / 180, c = Math.cos(a) / 2, s = Math.sin(a) / 2;
  return { tag: 'linearGradient', attrs: { x1: (0.5 - c).toFixed(3), y1: (0.5 - s).toFixed(3), x2: (0.5 + c).toFixed(3), y2: (0.5 + s).toFixed(3) }, stops };
}
export function cssGradient(g) {
  const stops = [...g.stops].sort((a, b) => a.o - b.o).map(s => `${s.c} ${Math.round(s.o * 100)}%`).join(', ');
  return g.type === 'radial' ? `radial-gradient(${stops})` : `linear-gradient(${(g.angle ?? 90) + 90}deg, ${stops})`;
}

// ---------------------------------------------------------------------- artboards
export const AB_GAP = 80;
/** Older drawings have one canvas (w, h, bg); give them an artboard list. */
export function ensureArtboards(doc) {
  if (!Array.isArray(doc.artboards) || !doc.artboards.length) doc.artboards = [{ id: 'ab1', name: 'Artboard 1', x: 0, y: 0, w: doc.w || 960, h: doc.h || 640, bg: doc.bg || '#ffffff' }];
  syncFirst(doc);
  return doc;
}
/** The first artboard is the drawing's picture (w, h, bg kept for older readers). */
export function syncFirst(doc) { const a = doc.artboards[0]; Object.assign(doc, { w: a.w, h: a.h, bg: a.bg }); }
/** Artboards sit side by side in a row; shapes on an artboard travel with it when it shifts. */
export function layoutArtboards(doc) {
  let x = doc.artboards[0].x;
  const moves = new Map(); // shape → dx, decided against the old positions before anything moves
  for (const a of doc.artboards) {
    const dx = x - a.x;
    if (dx) {
      for (const s of doc.shapes) {
        const b = normRect(s), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        if (!moves.has(s) && cx >= a.x && cx <= a.x + a.w && cy >= a.y && cy <= a.y + a.h) moves.set(s, dx);
      }
      a.x = x;
    }
    x += a.w + AB_GAP;
  }
  for (const [s, dx] of moves) translate(s, dx, 0);
  for (const a of doc.artboards) a.y = doc.artboards[0].y;
  syncFirst(doc);
}
export function worldBox(doc) { return unionBox(doc.artboards); }
