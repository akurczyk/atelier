// Places as documents: a readable `.place` text file per place, in Home/Places.
//
//   Name: Café Lumen
//   Category: Café
//   Address: Hornsgatan 40
//   City: Stockholm
//   Country: Sweden
//   Lat: 59.3175
//   Lon: 18.0565
//   Aliases: Lumen                 (other names events and photos use, comma-separated)
//   People: Maya Lindqvist         (contacts you meet there, comma-separated)
//
//   Notes, as free text after the blank line.
//
// The extractor derives name, title, category, address, city, country, lat, lon (numbers),
// aliases and people, so Weather, Photos and Companion can query `kind:place city:Lisbon`.
// `placeFor(text)` matches an event location or a photo's `place` to a place file.
import { vfs, norm } from '../../core/vfs.js';

export const FOLDER = 'places';
export const CATEGORIES = ['Café', 'Food', 'Work', 'Home', 'Climbing', 'Viewpoint', 'Nature', 'Shop', 'Other'];
export const CAT_STYLE = {
  'Café': { color: '#c2410c', icon: 'heart' }, Food: { color: '#e8590c', icon: 'heart' }, Work: { color: '#3b5bdb', icon: 'layers' },
  Home: { color: '#2b8a3e', icon: 'home' }, Climbing: { color: '#ae3ec9', icon: 'flag' }, Viewpoint: { color: '#1098ad', icon: 'eye' },
  Nature: { color: '#2f9e44', icon: 'sun' }, Shop: { color: '#d6336c', icon: 'tag' }, Other: { color: '#495057', icon: 'map-pin' },
};
export const catStyle = c => CAT_STYLE[c] || CAT_STYLE.Other;

vfs.registerKind({ ext: ['place'], kind: 'place', label: 'Place', app: 'maps', icon: 'map-pin' });

const list = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
export function parsePlace(text) {
  const t = String(text || '').replace(/\r/g, '');
  const cut = t.indexOf('\n\n');
  const head = cut < 0 ? t : t.slice(0, cut), notes = cut < 0 ? '' : t.slice(cut + 2);
  const f = {};
  for (const line of head.split('\n')) { const m = /^([A-Za-z]+):[ \t]*(.*)$/.exec(line); if (m) f[m[1].toLowerCase()] = m[2].trim(); }
  const num = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
  return { name: f.name || '', category: f.category || '', address: f.address || '', city: f.city || '', country: f.country || '',
    lat: num(f.lat), lon: num(f.lon), aliases: list(f.aliases), people: list(f.people), notes: notes.replace(/\s+$/, '') };
}
export function formatPlace(p) {
  const L = [`Name: ${p.name || 'New Place'}`];
  if (p.category) L.push(`Category: ${p.category}`);
  if (p.address) L.push(`Address: ${p.address}`);
  if (p.city) L.push(`City: ${p.city}`);
  if (p.country) L.push(`Country: ${p.country}`);
  if (p.lat != null) L.push(`Lat: ${(+p.lat).toFixed(5)}`);
  if (p.lon != null) L.push(`Lon: ${(+p.lon).toFixed(5)}`);
  if (p.aliases?.length) L.push(`Aliases: ${p.aliases.join(', ')}`);
  if (p.people?.length) L.push(`People: ${p.people.join(', ')}`);
  return L.join('\n') + '\n' + (p.notes ? '\n' + p.notes + '\n' : '');
}
export const placeFileName = name => (String(name || 'New Place').replace(/[/\\:\n]/g, '-').trim().slice(0, 60) || 'New Place') + '.place';

vfs.registerExtractor('place', n => {
  const p = parsePlace(n.content);
  const name = p.name || n.name.replace(/\.place$/i, '');
  return { title: name, // not `name`: that built-in stays the file name
    category: p.category || undefined, address: p.address || undefined, city: p.city || undefined, country: p.country || undefined,
    lat: p.lat ?? undefined, lon: p.lon ?? undefined, aliases: p.aliases.length ? p.aliases : undefined, people: p.people.length ? p.people : undefined };
});
vfs.describeProp('lat', { label: 'Latitude', type: 'number' });
vfs.describeProp('lon', { label: 'Longitude', type: 'number' });
vfs.describeProp('address', { label: 'Address' });
vfs.describeProp('city', { label: 'City' });
vfs.describeProp('country', { label: 'Country' });
vfs.describeProp('aliases', { label: 'Also called', type: 'list' });

// ---------------------------------------------------------------------------- seed
const SEED = [
  { name: 'Café Lumen', category: 'Café', address: 'Hornsgatan 40', city: 'Stockholm', country: 'Sweden', lat: 59.3175, lon: 18.0565, aliases: ['Lumen'], notes: 'Flat whites, a long window bench. Lunch spot with Priya when she’s in town.' },
  { name: 'Boulder gym', category: 'Climbing', address: 'Ringvägen 98', city: 'Stockholm', country: 'Sweden', lat: 59.3083, lon: 18.0762, aliases: ['the gym', 'climbing gym'], people: ['Tomás Ferreira'], notes: 'Thursdays with Tomás when he visits. The orange overhang on the new wall.' },
  { name: 'Studio', category: 'Work', address: 'Götgatan 22', city: 'Stockholm', country: 'Sweden', lat: 59.3157, lon: 18.0718, aliases: ['Atelier studio', 'Room 3', 'the studio'], people: ['Theo Martin'], notes: 'Atelier. Wi-Fi password on the whiteboard by the door. Room 3 for the syncs.' },
  { name: 'Northlight Studio', category: 'Work', address: 'Hornsgatan 12', city: 'Stockholm', country: 'Sweden', lat: 59.3197, lon: 18.0612, aliases: ['Northlight'], people: ['Maya Lindqvist'], notes: 'Maya’s studio. Coffee: flat white.' },
  { name: 'Mum’s place', category: 'Home', address: 'Rua da Saudade 14', city: 'Lisbon', country: 'Portugal', lat: 38.7108, lon: -9.1322, aliases: ['Mum’s', 'Mãe'], people: ['Inês Costa'], notes: 'Sunday lunch. Bring vinho verde. The caldeirada recipe is in Downloads.' },
  { name: 'Alfama viewpoint', category: 'Viewpoint', address: 'Miradouro de Santa Luzia', city: 'Lisbon', country: 'Portugal', lat: 38.7118, lon: -9.1302, aliases: ['Alfama', 'Santa Luzia'], notes: 'Tram 28 rattles past. Best in the late afternoon.' },
  { name: 'Senhora do Monte', category: 'Viewpoint', address: 'Miradouro da Senhora do Monte', city: 'Lisbon', country: 'Portugal', lat: 38.7193, lon: -9.1327, aliases: ['Miradouro da Senhora do Monte'], notes: 'The highest viewpoint. Sunset with Mum in October.' },
  { name: 'Oeschinen Lake', category: 'Nature', address: 'Kandersteg', city: 'Kandersteg', country: 'Switzerland', lat: 46.4986, lon: 7.7290, aliases: ['Oeschinensee'], people: ['Sam Okafor'], notes: 'Where Sam took the Alpine Lake pictures. Gondola from Kandersteg, then a short walk.' },
];
vfs.registerFolder({
  id: FOLDER, name: 'Places',
  fill(dir, add) { SEED.forEach((p, i) => add(dir, placeFileName(p.name), { kind: 'place', content: formatPlace(p), id: i === 0 ? 'place-lumen' : undefined })); },
});

export const ensurePlaces = () => vfs.ensureFolder(FOLDER);
export const isPlace = n => n?.kind === 'place' && n.type === 'file';
export const allPlaces = () => (vfs.root() ? vfs.query('kind:place') : []).filter(isPlace);
export const readPlace = n => ({ ...parsePlace(n?.content), id: n?.id, name: parsePlace(n?.content).name || n?.name.replace(/\.place$/i, '') });

const clean = s => ` ${norm(String(s || '').replace(/[’'`]/g, '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
/** The place file a free-text location ("Alfama, Lisbon", "Room 3") refers to, or null. */
export function placeFor(text, places = allPlaces()) {
  const t = clean(text);
  if (t.trim() === '') return null;
  let best = null, len = 0;
  for (const n of places) {
    const p = readPlace(n);
    for (const nm of [p.name, ...p.aliases]) {
      const k = clean(nm);
      if (k.trim().length > 2 && t.includes(k) && k.length > len) { best = n; len = k.length; }
    }
  }
  return best;
}
/** Events, photos and contacts at a place (via queries on their properties). */
export function refsAt(n, places = allPlaces()) {
  const p = readPlace(n);
  const at = x => placeFor(x, places)?.id === n.id;
  const events = vfs.query('kind:event').filter(e => at(vfs.props(e).location));
  const photos = vfs.query('kind:image').filter(i => vfs.props(i).place && at(vfs.props(i).place));
  const who = new Set(p.people.map(x => clean(x)));
  const contacts = vfs.query('kind:contact').filter(c => who.has(clean(c.name.replace(/\.vcf$/i, ''))) || who.has(clean(vfs.props(c).title || ''))
    || (p.address && clean(c.content).includes(clean(p.address))));
  return { events, photos, contacts };
}
