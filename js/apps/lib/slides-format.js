// Slides file format (.slides): one readable text file per presentation.
//
//   title: Windows, not apps — talk        ← deck settings (key: value), before the first ---
//   theme: light                            light | dark | paper | bold
//   transitions: on
//
//   ---
//   layout: title                           ← slide settings: layout, color, size, image
//   color: #f59f00
//   # Windows, not apps                     ← the slide title
//   A talk about document-centric computing ← the body (lines starting "- " are bullets)
//   notes:                                  ← speaker notes, to the end of the slide
//   Welcome everyone…
//   ---
//
// A line that is exactly "---" separates slides; one inside a body is written as "—".
// Images are links to files: `image: vfs:<node id>`.

export const LAYOUTS = [
  { value: 'title', label: 'Title', icon: 'type' },
  { value: 'text', label: 'Title + Text', icon: 'list' },
  { value: 'image', label: 'Image', icon: 'image' },
  { value: 'quote', label: 'Quote', icon: 'quote' },
  { value: 'section', label: 'Section', icon: 'hash' },
];
export const THEMES = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'paper', label: 'Paper' },
  { value: 'bold', label: 'Bold' },
];
export const layoutLabel = v => LAYOUTS.find(l => l.value === v)?.label || 'Title + Text';

let seq = 0;
const sid = () => 's' + (++seq).toString(36) + Math.random().toString(36).slice(2, 5);
export function blankSlide(over = {}) {
  return { id: sid(), layout: 'text', color: '', size: 'm', image: '', title: '', body: '', notes: '', ...over };
}

const SLIDE_KEYS = ['layout', 'color', 'size', 'image'];
export function parseDeck(text) {
  const chunks = String(text || '').replace(/\r\n?/g, '\n').split(/^---[ \t]*$/m);
  const deck = { title: '', theme: 'light', transitions: true, slides: [] };
  for (const line of chunks.shift().split('\n')) {
    const m = /^(\w+):\s*(.*)$/.exec(line.trim());
    if (!m) continue;
    const [, k, v] = m;
    if (k === 'title') deck.title = v;
    else if (k === 'theme' && THEMES.some(t => t.value === v)) deck.theme = v;
    else if (k === 'transitions') deck.transitions = !/^(off|no|false)$/i.test(v);
  }
  for (const chunk of chunks) {
    const lines = chunk.split('\n');
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (!lines.length) continue;
    const s = blankSlide();
    let i = 0;
    for (; i < lines.length; i++) {
      const m = /^(\w+):\s*(.*)$/.exec(lines[i]);
      if (!m || !SLIDE_KEYS.includes(m[1])) break;
      s[m[1]] = m[2].trim();
    }
    if (/^#\s/.test(lines[i] || '')) { s.title = lines[i].replace(/^#\s+/, '').trim(); i++; }
    const rest = lines.slice(i);
    const ni = rest.findIndex(l => /^notes:\s*$/i.test(l));
    s.body = (ni < 0 ? rest : rest.slice(0, ni)).join('\n').trim();
    s.notes = ni < 0 ? '' : rest.slice(ni + 1).join('\n').trim();
    if (!LAYOUTS.some(l => l.value === s.layout)) s.layout = 'text';
    if (!['s', 'm', 'l'].includes(s.size)) s.size = 'm';
    deck.slides.push(s);
  }
  return deck;
}

const safe = t => String(t || '').split('\n').map(l => (/^---\s*$/.test(l) ? '—' : /^notes:\s*$/i.test(l) ? l.replace(':', ' :') : l)).join('\n').trim();
export function serializeDeck(deck) {
  const out = [];
  if (deck.title) out.push('title: ' + deck.title);
  out.push('theme: ' + (deck.theme || 'light'));
  out.push('transitions: ' + (deck.transitions === false ? 'off' : 'on'));
  out.push('');
  for (const s of deck.slides) {
    out.push('---');
    out.push('layout: ' + s.layout);
    if (s.color) out.push('color: ' + s.color);
    if (s.size && s.size !== 'm') out.push('size: ' + s.size);
    if (s.image) out.push('image: ' + s.image);
    if (s.title) out.push('# ' + s.title.replace(/\n/g, ' ').trim());
    if (s.body) out.push(safe(s.body));
    if (s.notes) { out.push('notes:'); out.push(safe(s.notes)); }
  }
  out.push('---');
  return out.join('\n') + '\n';
}
