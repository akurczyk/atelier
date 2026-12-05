// The one palette for window colours and colour tags, in rainbow order. Windows store the hex
// (`win.color`), files store the id (`node.tags`). There are no custom colours.
export const COLORS = [
  { id: 'red', name: 'Red', color: '#ef4444' },
  { id: 'orange', name: 'Orange', color: '#f97316' },
  { id: 'yellow', name: 'Yellow', color: '#eab308' },
  { id: 'green', name: 'Green', color: '#22c55e' },
  { id: 'teal', name: 'Teal', color: '#14b8a6' },
  { id: 'blue', name: 'Blue', color: '#3b82f6' },
  { id: 'purple', name: 'Purple', color: '#8b5cf6' },
  { id: 'pink', name: 'Pink', color: '#ec4899' },
  { id: 'gray', name: 'Graphite', color: '#64748b' },
];

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** A palette entry by id, name or hex (case-insensitive); any other hex snaps to the nearest entry. */
export function colorEntry(v) {
  if (!v) return null;
  let s = String(v).trim().toLowerCase();
  const hit = COLORS.find(c => c.id === s || c.name.toLowerCase() === s || c.color === s) || (s === 'grey' ? COLORS[8] : null);
  if (hit) return hit;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + [...s.slice(1)].map(x => x + x).join('');
  if (!/^#[0-9a-f]{6}$/.test(s)) return null;
  const [r, g, b] = rgb(s);
  let best = null, bd = Infinity;
  for (const c of COLORS) { const [r2, g2, b2] = rgb(c.color); const d = (r - r2) ** 2 * 0.3 + (g - g2) ** 2 * 0.59 + (b - b2) ** 2 * 0.11; if (d < bd) { bd = d; best = c; } }
  return best;
}
