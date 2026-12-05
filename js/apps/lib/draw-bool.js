// Boolean operations on polygon regions for Draw (Union, Subtract, Intersect, Exclude).
// A region is an array of rings (arrays of [x, y]) filled with the even-odd rule, so holes are
// just more rings. The clipping is Greiner–Hormann generalised to several rings per operand;
// degenerate cases (a vertex exactly on an edge, shared edges) are avoided by nudging the clip
// region by a few thousandths of a pixel, which is invisible.

const EPS = 1e-9;

/** Even-odd point-in-region test. */
export function inside([x, y], region) {
  let c = false;
  for (const ring of region) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

/** Drop repeated points and rings with fewer than three points. */
export function clean(region) {
  const out = [];
  for (const ring of region) {
    const r = [];
    for (const p of ring) {
      const q = r[r.length - 1];
      if (!q || Math.abs(q[0] - p[0]) > 1e-7 || Math.abs(q[1] - p[1]) > 1e-7) r.push([p[0], p[1]]);
    }
    while (r.length > 1 && Math.abs(r[0][0] - r[r.length - 1][0]) < 1e-7 && Math.abs(r[0][1] - r[r.length - 1][1]) < 1e-7) r.pop();
    if (r.length >= 3) out.push(r);
  }
  return out;
}

const perturb = region => region.map(ring => ring.map(([x, y], i) => [
  x + 0.0031 * Math.sin(i * 12.9898 + 1.7) + 0.0017,
  y + 0.0027 * Math.cos(i * 78.233 + 0.3) + 0.0011,
]));

function segInt(a1, a2, b1, b2) {
  const rx = a2[0] - a1[0], ry = a2[1] - a1[1], sx = b2[0] - b1[0], sy = b2[1] - b1[1];
  const d = rx * sy - ry * sx;
  if (Math.abs(d) < 1e-12) return null;
  const qx = b1[0] - a1[0], qy = b1[1] - a1[1];
  const ta = (qx * sy - qy * sx) / d, tb = (qx * ry - qy * rx) / d;
  if (ta <= EPS || ta >= 1 - EPS || tb <= EPS || tb >= 1 - EPS) return null;
  return [ta, tb];
}

/** Circular doubly linked lists of a region's rings; `edges[r][i]` collects intersections. */
function lists(region) {
  return region.map(ring => ({ ring, edges: ring.map(() => []), head: null, hits: 0 }));
}
function link(L) {
  let first = null, prev = null;
  const add = node => { if (!first) first = node; if (prev) { prev.next = node; node.prev = prev; } prev = node; };
  L.ring.forEach(([x, y], i) => {
    add({ x, y, inter: false });
    L.edges[i].sort((a, b) => a.alpha - b.alpha).forEach(add);
  });
  prev.next = first; first.prev = prev;
  L.head = first;
}

/** op: 'union' | 'intersect' | 'subtract' | 'exclude'. Returns a new region. */
export function booleanOp(A, B, op) {
  A = clean(A); B = clean(B);
  if (op === 'exclude') return [...A, ...B];
  if (!A.length) return op === 'union' ? B : [];
  if (!B.length) return op === 'intersect' ? [] : A;
  B = perturb(B);
  const SA = lists(A), SB = lists(B);
  // 1 · intersections
  for (const la of SA) {
    const ra = la.ring;
    for (let i = 0; i < ra.length; i++) {
      const a1 = ra[i], a2 = ra[(i + 1) % ra.length];
      for (const lb of SB) {
        const rb = lb.ring;
        for (let j = 0; j < rb.length; j++) {
          const b1 = rb[j], b2 = rb[(j + 1) % rb.length];
          const t = segInt(a1, a2, b1, b2);
          if (!t) continue;
          const x = a1[0] + t[0] * (a2[0] - a1[0]), y = a1[1] + t[0] * (a2[1] - a1[1]);
          const na = { x, y, inter: true, alpha: t[0] }, nb = { x, y, inter: true, alpha: t[1] };
          na.neighbor = nb; nb.neighbor = na;
          la.edges[i].push(na); lb.edges[j].push(nb);
          la.hits++; lb.hits++;
        }
      }
    }
  }
  SA.forEach(link); SB.forEach(link);
  // 2 · entry / exit flags (inverted for the parts we keep outside the other operand)
  const mark = (L, other, invert) => {
    let status = inside(L.ring[0], other); // first node is an original vertex
    let n = L.head;
    do {
      if (n.inter) { n.entry = invert ? status : !status; status = !status; }
      n = n.next;
    } while (n !== L.head);
  };
  SA.forEach(L => mark(L, B, op === 'union' || op === 'subtract'));
  SB.forEach(L => mark(L, A, op === 'union'));
  // 3 · walk the result rings
  const out = [];
  let guard = 0;
  for (const L of SA) {
    let n = L.head;
    do {
      if (n.inter && !n.visited) {
        const ring = [];
        let cur = n;
        do {
          cur.visited = true; cur.neighbor.visited = true;
          ring.push([cur.x, cur.y]);
          const fwd = cur.entry;
          do { cur = fwd ? cur.next : cur.prev; if (!cur.inter) ring.push([cur.x, cur.y]); } while (!cur.inter && ++guard < 2e5);
          cur = cur.neighbor;
        } while (!cur.visited && ++guard < 2e5);
        out.push(ring);
      }
      n = n.next;
    } while (n !== L.head && guard < 2e5);
  }
  // 4 · rings that cross nothing: kept or dropped whole
  for (const L of SA) if (!L.hits) {
    const inB = inside(L.ring[0], B);
    if (op === 'intersect' ? inB : !inB) out.push(L.ring);
  }
  for (const L of SB) if (!L.hits) {
    const inA = inside(L.ring[0], A);
    if (op === 'union' ? !inA : inA) out.push(L.ring);
  }
  return clean(out).filter(r => Math.abs(ringArea(r)) > 0.5); // slivers from shared edges
}

export function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

/** Fold an operation over several regions, back to front (Subtract: the back one minus the rest). */
export function combine(regions, op) {
  if (!regions.length) return [];
  return regions.slice(1).reduce((acc, r) => booleanOp(acc, r, op), regions[0]);
}
