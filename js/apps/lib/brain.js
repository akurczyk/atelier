// The Assistant's "brain": a local, rule-based intent parser (no network, no model) that
// understands many phrasings (English, plus a few Polish ones) and performs real actions
// through the system and app APIs. Each intent is { id, test(s, raw) → match, run(m, agent) }.
// `s` is the normalized text (lower case, no diacritics) and `raw` the original — they have
// the same length, so regex indices (`d` flag) on `s` slice the original casing out of `raw`.
// The agent (provided by the chat window) shows steps as chips, streams the reply and
// keeps undo functions: agent.step(label, fn, { done, undo, target }), agent.say(text),
// agent.chips([...]), agent.confirm({...}), agent.ctxWin(), agent.attachments().
import { vfs } from '../../core/vfs.js';
import { wm, WINDOW_COLORS } from '../../core/wm.js';
import { apps } from '../../core/apps.js';
import { settings } from '../../core/settings.js';
import { wallpapers } from '../../core/wallpapers.js';
import { tryCalc } from '../../core/mathparse.js';
import { flush, load } from '../../core/storage.js';
import { toast, stripHtml } from '../../core/util.js';
import { people, me } from './people.js';
import { mail } from './mailstore.js';
import { player, ALBUMS, TRACKS, PLAYLISTS, albumById } from './synth.js';

// ---------------------------------------------------------------------------- text helpers
export const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
const cut = (m, raw, i) => (m.indices?.[i] ? raw.slice(m.indices[i][0], m.indices[i][1]) : (m[i] || ''));
const trimQ = t => String(t || '').trim().replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, '').replace(/[.!?]+$/, '').trim();
const cap = t => (t ? t[0].toUpperCase() + t.slice(1) : t);
const pick = a => a[Math.floor(Math.random() * a.length)];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : /(s|x|ch|sh)$/.test(w) ? 'es' : 's'}`;
const esc = t => String(t).replace(/\*/g, '');
const ARTICLES = /^(?:the|my|a|an|our|this|that|these|those|moj|moja|moje)\s+/;
const stripArt = t => { let x = t.trim(); while (ARTICLES.test(x)) x = x.replace(ARTICLES, ''); return x; };

// tone: friendly · concise · playful
const TONES = {
  ok: { friendly: ['Sure!', 'On it.', 'Happy to help.', 'Done!'], concise: [''], playful: ['Ta-da! ✨', 'Poof — done.', 'Consider it handled 🪄', 'Easy peasy.'] },
  hmm: { friendly: ['Hmm, I’m not sure what you mean.', 'I didn’t quite catch that.'], concise: ['Not understood.'], playful: ['My crystal ball went cloudy 🔮', 'Ooh, that one’s beyond my tricks (for now).'] },
};
export const tone = (agent, k) => { const t = TONES[k][agent.prefs.tone] || TONES[k].friendly; return pick(t); };
const lead = (agent, text) => { const a = tone(agent, 'ok'); return (a ? a + ' ' : '') + text; };

// ---------------------------------------------------------------------------- entities: apps
const APP_ALIASES = {
  files: ['files', 'file manager', 'finder', 'folders', 'explorer', 'pliki', 'menedzer plikow'],
  editor: ['editor', 'text editor', 'textedit', 'word processor', 'writer', 'edytor', 'edytor tekstu'],
  browser: ['browser', 'web browser', 'web', 'internet', 'safari', 'chrome', 'firefox', 'przegladarka', 'przegladarke', 'przegladarki'],
  viewer: ['viewer', 'image viewer', 'photos', 'photo viewer', 'preview', 'gallery', 'przegladarka zdjec', 'zdjecia'],
  draw: ['draw', 'drawing', 'sketch', 'paint', 'canvas', 'rysowanie'],
  mail: ['mail', 'email', 'e-mail', 'inbox', 'mailbox', 'poczta', 'poczte', 'maile'],
  messages: ['messages', 'messenger', 'chat app', 'texts', 'sms', 'imessage', 'wiadomosci'],
  calendar: ['calendar', 'agenda', 'schedule', 'kalendarz'],
  notes: ['notes', 'note', 'notepad', 'notatki', 'notatnik'],
  contacts: ['contacts', 'address book', 'people', 'kontakty'],
  music: ['music', 'music player', 'player', 'songs', 'muzyka', 'muzyke'],
  terminal: ['terminal', 'shell', 'console', 'command line', 'konsola'],
  settings: ['settings', 'preferences', 'system settings', 'control panel', 'ustawienia'],
  calculator: ['calculator', 'calc', 'kalkulator'],
  assistant: ['assistant', 'companion', 'you', 'yourself', 'asystent', 'chat'],
};
export function findApp(phrase) {
  const p = stripArt(norm(phrase).replace(/\b(app|application|aplikacja|aplikacje|program)\b/g, '').replace(/\s+windows?$/, '').trim());
  if (!p) return null;
  for (const [id, names] of Object.entries(APP_ALIASES)) if (apps[id] && (names.includes(p) || norm(apps[id].name) === p)) return id;
  for (const [id, a] of Object.entries(apps)) if (norm(a.name) === p) return id;
  return null;
}
const appName = id => apps[id]?.name || id;

// ---------------------------------------------------------------------------- entities: windows
const others = agent => wm.list().filter(w => w.id !== agent.selfId);
export function findWindows(phrase, agent) {
  const p = stripArt(norm(phrase).trim());
  const list = others(agent).sort((a, b) => b.z - a.z);
  if (!p || /^(it|this|that|this one|current|current window|window|this window|that window|the window|active window|to okno|je|go)$/.test(p)) {
    const w = agent.lastWin() || agent.ctxWin();
    return w ? [w] : [];
  }
  if (/^(all|everything|all windows|every window|all of them|them|all the windows|other windows|the others|wszystko|wszystkie|wszystkie okna)$/.test(p)) return list;
  if (/^(yourself|you|assistant|this chat|the assistant)$/.test(p)) return wm.list().filter(w => w.id === agent.selfId);
  const many = /\bwindows\b|\ball\b/.test(p);
  const appId = findApp(p.replace(/\b(all|windows?)\b/g, '').trim());
  if (appId) { const ws = list.filter(w => w.appId === appId); return many ? ws : ws.slice(0, 1); }
  const byTitle = list.filter(w => norm(w.title).includes(p));
  return many ? byTitle : byTitle.slice(0, 1);
}
const winLabel = w => (w.title && w.title !== w.app.name ? `“${w.title}”` : w.app.name);

// ---------------------------------------------------------------------------- entities: files
const FOLDER_WORDS = { documents: 'documents', docs: 'documents', dokumenty: 'documents', dokumentach: 'documents', downloads: 'downloads', pobrane: 'downloads', 'download folder': 'downloads', pictures: 'pictures', photos: 'pictures', images: 'pictures', obrazy: 'pictures', zdjecia: 'pictures', notes: 'notes', notatki: 'notes', home: 'root', '~': 'root', 'home folder': 'root', 'katalog domowy': 'root' };
const noteTitleOf = n => (n.content || '').split('\n').find(l => l.trim())?.trim() || n.name;
export function findNode(phrase, { dir = null } = {}) {
  let p = stripArt(norm(trimQ(phrase)));
  p = p.replace(/\s+(folder|directory|file|document|doc|note|katalog|folderze|plik)$/, '').replace(/^(folder|directory|file|document|note|katalog|plik)\s+/, '').trim();
  if (!p) return null;
  if (FOLDER_WORDS[p] && vfs.get(FOLDER_WORDS[p]) && dir !== false) return vfs.get(FOLDER_WORDS[p]);
  const all = vfs.all().filter(n => (dir == null ? true : dir ? n.type === 'dir' : n.type !== 'dir'));
  const base = n => norm(n.name).replace(/\.[a-z0-9]+$/, '');
  return all.find(n => norm(n.name) === p) || all.find(n => base(n) === p)
    || all.find(n => n.meta?.note && norm(noteTitleOf(n)) === p)
    || all.find(n => base(n).startsWith(p)) || all.find(n => n.meta?.note && norm(noteTitleOf(n)).startsWith(p))
    || all.find(n => base(n).includes(p))
    || (() => { const toks = p.split(/\s+/).filter(t => t.length > 2); return toks.length ? all.find(n => toks.every(t => norm(n.name).includes(t))) : null; })()
    || null;
}
const nodeIcon = n => (n.type === 'dir' ? '📁' : n.kind === 'image' ? '🖼️' : n.kind === 'link' ? '🔗' : n.meta?.note ? '🗒️' : '📄');
const nodeText = n => (!n ? '' : n.kind === 'doc' ? stripHtml(n.content || '') : n.kind === 'link' ? n.url : n.kind === 'image' ? '' : (n.content || ''));

/** The document behind a window (live text for editors/notes), or null. */
export function docOfWindow(w) {
  if (!w) return null;
  const i = w.inst;
  try {
    if (w.appId === 'editor') {
      const sel = i.range && !i.range.collapsed ? i.range.toString() : '';
      return { title: w.title, text: i.page?.innerText || '', selection: sel.trim().length > 40 ? sel : '', node: i.node };
    }
    if (w.appId === 'notes' && i.node) return { title: noteTitleOf({ content: i.area.value }), text: i.area.value, node: i.node };
    if (w.appId === 'mail') {
      const id = i.msgId || i.selId;
      const m = mail.data.messages.find(x => x.id === id);
      if (i.compose) return { title: i.compose.subject || 'New message', text: i.compose.body };
      if (m) return { title: m.subject, text: m.body, from: m.from?.name, mail: m };
    }
    if (w.appId === 'files' && i.sel?.size) { const n = vfs.get([...i.sel][0]); if (n && n.type !== 'dir') return { title: n.name, text: nodeText(n), node: n }; }
    if (w.appId === 'viewer' && i.node) return { title: i.node.name, text: '', node: i.node, image: true };
    if (w.appId === 'browser') { const u = i.serialize?.().hist?.[i.idx] || i.url; if (u) return { title: w.title, text: '', url: u }; }
  } catch { /* an app changed shape: no document */ }
  return null;
}

// ---------------------------------------------------------------------------- entities: people
export function findContact(phrase) {
  const p = stripArt(norm(trimQ(phrase))).replace(/'s$/, '');
  if (!p) return null;
  const list = people.data.list;
  if (/^(mum|mom|mother|mama|mame|mamy|mamie)$/.test(p)) return list.find(c => /\bmum\b|\bmom\b/i.test(c.note)) || null;
  const exact = list.find(c => norm(c.name) === p) || list.find(c => norm(c.name.split(' ')[0]) === p) || list.find(c => norm(c.name).split(' ').includes(p));
  if (exact) return exact;
  // Polish declension and small typos: "Mai", "Tomasowi", "Jonasa"…
  return list.find(c => {
    const f = norm(c.name.split(' ')[0]);
    const stem = f.replace(/[aeiouy]+$/, '');
    return p[0] === f[0] && p.length >= 3 && p.startsWith(stem.slice(0, Math.max(2, stem.length - 1))) && Math.abs(p.length - f.length) <= 3;
  }) || null;
}

// ---------------------------------------------------------------------------- dates & times
const WD = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const WD_RE = '(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday|sday)?';
const WD_PL = { niedziel: 0, poniedzial: 1, wtor: 2, srod: 3, czwart: 4, piat: 5, sobot: 6 };
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, 'forty five': 45, sixty: 60, jedna: 1, jeden: 1, dwie: 2, dwa: 2, trzy: 3, piec: 5, dziesiec: 10 };
const num = t => (t == null ? NaN : /^\d+(\.\d+)?$/.test(t) ? parseFloat(t) : NUMW[t] ?? NaN);
const NUM_RE = '(\\d+(?:\\.\\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|sixty|jedna|jeden|dwie|dwa|trzy|piec|dziesiec)';
const UNIT_RE = '(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|sekund\\w*|minut\\w*|godzin\\w*|dni|dzien)';
const unitMs = u => (/^(s|sec|secs|second|seconds|sekund)/.test(u) ? 1e3 : /^(h|hr|hrs|hour|hours|godzin)/.test(u) ? 36e5 : /^(day|days|dni|dzien)/.test(u) ? 864e5 : 6e4);

/** Find a date and/or time in `s`. Returns { date, min, dur, spans } (spans: ranges to cut). */
export function parseWhen(s, now = new Date()) {
  const spans = [];
  let date = null, min = null, dur = null, m;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const add = n => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  const take = (re, fn) => { re.lastIndex = 0; const x = re.exec(s); if (x) { spans.push([x.index, x.index + x[0].length]); fn(x); return true; } return false; };
  take(/\b(?:the\s+)?day after tomorrow\b|\bpojutrze\b/, () => { date = add(2); })
    || take(/\b(?:tomorrow|tmrw|jutro)\b(?:\s+(morning|afternoon|evening|night|rano|wieczorem))?/, x => { date = add(1); if (x[1]) min = /morning|rano/.test(x[1]) ? 540 : /afternoon/.test(x[1]) ? 840 : 1140; })
    || take(/\b(?:today|dzis|dzisiaj)\b/, () => { date = add(0); })
    || take(/\b(?:tonight|this evening|wieczorem)\b/, () => { date = add(0); min = 1140; })
    || take(/\bnext week\b|\bw przyszlym tygodniu\b/, () => { date = add(7); })
    || take(new RegExp(`\\bin\\s+${NUM_RE}\\s+(days?|weeks?)\\b|\\bza\\s+${NUM_RE}\\s+(dni|tygodni\\w*)\\b`), x => { const n = num(x[1] || x[3]); date = add(n * (/week|tygod/.test(x[2] || x[4]) ? 7 : 1)); })
    || take(new RegExp(`\\b(?:on\\s+|this\\s+|next\\s+|w\\s+)?${WD_RE}\\b`), x => {
      const k = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(x[1].slice(0, 3));
      let d = (k - today.getDay() + 7) % 7;
      if (d === 0) d = 7; // "on Friday" said on a Friday means next week
      date = add(d);
    })
    || take(/\b(?:w\s+)?(niedziel|poniedzial|wtor|srod|czwart|piat|sobot)\w*\b/, x => { const k = WD_PL[x[1]]; let d = (k - today.getDay() + 7) % 7; if (!d) d = 7; date = add(d); })
    || take(new RegExp(`\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MON.join('|')})[a-z]*\\b|\\b(?:on\\s+)?(${MON.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`), x => {
      const mo = MON.indexOf(x[2] || x[3]), d = +(x[1] || x[4]);
      date = new Date(today.getFullYear(), mo, d);
      if (date < today) date = new Date(today.getFullYear() + 1, mo, d);
    })
    || take(/\b(\d{4})-(\d\d)-(\d\d)\b/, x => { date = new Date(+x[1], +x[2] - 1, +x[3]); })
    || take(/\b(?:on\s+)?(\d{1,2})[./](\d{1,2})\b(?![./]\d)/, x => { date = new Date(today.getFullYear(), +x[2] - 1, +x[1]); if (date < today) date.setFullYear(date.getFullYear() + 1); });

  // time ranges first: "from 2 to 3pm", "2-3pm", "10:00–11:30"
  const T = '(\\d{1,2})(?:[:.](\\d\\d))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?';
  const toMin = (h, mm, ap, hint) => {
    let hh = +h; const mi = +(mm || 0);
    if (hh > 24 || mi > 59) return null;
    ap = ap || hint;
    if (ap && /p/.test(ap) && hh < 12) hh += 12;
    if (ap && /a/.test(ap) && hh === 12) hh = 0;
    if (!ap && hh >= 1 && hh <= 7) hh += 12; // "at 3" means the afternoon
    return hh * 60 + mi;
  };
  take(new RegExp(`\\b(?:from\\s+|od\\s+)?${T}\\s*(?:-|–|to|until|till|do)\\s*${T}(?=\\s|$|[,.!?])`), x => {
    const ap2 = x[6];
    const a = toMin(x[1], x[2], x[3], x[3] ? null : ap2), b = toMin(x[4], x[5], x[6]);
    if (a != null && b != null && (x[2] || x[3] || x[5] || x[6] || /from|od/.test(x[0]))) { min = a; dur = Math.max(15, b - a); } else spans.pop();
  })
  || take(/\b(?:at\s+)?(noon|midday|poludnie)\b/, () => { min = 720; })
  || take(/\b(?:at\s+)?midnight\b/, () => { min = 0; })
  || take(new RegExp(`\\b(?:at|@|o|around|about|by)\\s+(?:godz(?:inie)?\\.?\\s+)?${T}\\b`), x => { const v = toMin(x[1], x[2], x[3]); if (v != null) min = v; else spans.pop(); })
  || take(new RegExp(`\\b(\\d{1,2})(?:[:.](\\d\\d))\\s*(am|pm)?\\b|\\b(\\d{1,2})\\s*(am|pm)\\b`), x => { const v = x[4] ? toMin(x[4], 0, x[5]) : toMin(x[1], x[2], x[3]); if (v != null) min = v; else spans.pop(); });
  if (min == null) take(/\b(?:in the\s+)?(morning|afternoon|evening|rano|po poludniu)\b/, x => { min = /morning|rano/.test(x[1]) ? 540 : /afternoon|poludniu/.test(x[1]) ? 840 : 1140; });
  take(new RegExp(`\\bfor\\s+(?:an?\\s+)?(?:${NUM_RE}\\s+)?(hours?|hrs?|h|minutes?|mins?|half an hour)\\b|\\bfor half an hour\\b|\\bprzez\\s+${NUM_RE}\\s+(minut\\w*|godzin\\w*)`), x => {
    if (/half/.test(x[0])) { dur = 30; return; }
    const n = num(x[1] || x[3]) || 1; dur = Math.round(n * (/^h|godz/.test(x[2] || x[4]) ? 60 : 1));
  });
  // relative: "in 2 hours", "in 30 minutes" (for events: from now)
  if (date == null && min == null) take(new RegExp(`\\b(?:in|za)\\s+${NUM_RE}\\s+(minutes?|mins?|hours?|hrs?|minut\\w*|godzin\\w*)\\b`), x => {
    const t = new Date(now.getTime() + num(x[1]) * (/^h|godz/.test(x[2]) ? 36e5 : 6e4));
    date = new Date(t.getFullYear(), t.getMonth(), t.getDate()); min = t.getHours() * 60 + Math.round(t.getMinutes() / 5) * 5;
  });
  return { date, min, dur, spans };
}
const cutSpans = (raw, spans) => { let out = raw; [...spans].sort((a, b) => b[0] - a[0]).forEach(([a, b]) => { out = out.slice(0, a) + ' ' + out.slice(b); }); return out.replace(/\s{2,}/g, ' ').trim(); };
const fmtDay = d => { const t = new Date(); const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5); return diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff === -1 ? 'yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }); };
const fmtMin = m => new Date(2000, 0, 1, 0, m).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// ---------------------------------------------------------------------------- colours
const COLOR_WORDS = {
  red: '#ef4444', czerwony: '#ef4444', czerwien: '#ef4444', orange: '#f97316', pomaranczowy: '#f97316', yellow: '#eab308', zolty: '#eab308', gold: '#eab308',
  green: '#10b981', zielony: '#10b981', mint: '#10b981', teal: '#06b6d4', cyan: '#06b6d4', turquoise: '#06b6d4', blue: '#3b82f6', niebieski: '#3b82f6', navy: '#3b82f6',
  indigo: '#6366f1', purple: '#8b5cf6', violet: '#8b5cf6', fioletowy: '#8b5cf6', lilac: '#a78bfa', pink: '#ec4899', rozowy: '#ec4899', magenta: '#ec4899', rose: '#ec4899',
  graphite: '#64748b', gray: '#64748b', grey: '#64748b', szary: '#64748b', slate: '#64748b', brown: '#a16207', brazowy: '#a16207', black: '#1c1c1e', czarny: '#1c1c1e',
};
const COLOR_RE = new RegExp(`(#[0-9a-f]{6}\\b|#[0-9a-f]{3}\\b|\\b(?:${Object.keys(COLOR_WORDS).join('|')})\\b)`);
const colorOf = s => { const m = COLOR_RE.exec(s); if (!m) return null; return m[1].startsWith('#') ? m[1] : COLOR_WORDS[m[1]]; };
const colorName = c => WINDOW_COLORS.find(x => x.color === c)?.name || Object.entries(COLOR_WORDS).find(([, v]) => v === c)?.[0] || c;

// ---------------------------------------------------------------------------- generators
const STOP = new Set('a an the and or but of to in on at for with from by is are was were be been it its this that these those as if then than so not no yes you your we our i me my he she they them his her their there here what which who when where why how all any can could should would will just also into about over more most some such only own same very do does did done have has had having up out new one two use using every each other while because'.split(' '));
export function summarize(text, title = '') {
  const clean = String(text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
  const words = clean.match(/[\p{L}\p{N}’']+/gu) || [];
  const freq = new Map();
  words.forEach(w => { const k = w.toLowerCase(); if (k.length > 2 && !STOP.has(k)) freq.set(k, (freq.get(k) || 0) + 1); });
  const lines = clean.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const head = title || lines[0] || 'Untitled';
  const sents = clean.split(/(?<=[.!?])\s+|\n+/).map(x => x.replace(/^[-•*\d.\s]+/, '').trim()).filter(x => x.length > 18 && x !== head);
  const scored = sents.map((t, i) => {
    const ws = (t.match(/[\p{L}\p{N}’']+/gu) || []).map(w => w.toLowerCase());
    const sc = ws.reduce((a, w) => a + (freq.get(w) || 0), 0) / Math.sqrt(ws.length || 1) + (i === 0 ? 1.5 : 0);
    return { t, i, sc };
  });
  const top = [...scored].sort((a, b) => b.sc - a.sc).slice(0, Math.min(3, scored.length)).sort((a, b) => a.i - b.i).map(x => x.t);
  const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const keys = ranked.filter(k => !(k.endsWith('s') && ranked.includes(k.slice(0, -1)))).slice(0, 5);
  const bullets = top.length ? top : lines.slice(0, 3);
  return { head, words: words.length, minutes: Math.max(1, Math.round(words.length / 220)), bullets, keys, lines: lines.length };
}

function docHTML(kind, topic, body) {
  const T = cap(topic || 'Untitled');
  const p = x => `<p>${x}</p>`;
  if (body) return `<h1>${T}</h1>` + body.split(/\n{2,}|\n/).map(x => p(x)).join('');
  switch (kind) {
    case 'letter': return `<p>${new Date().toLocaleDateString(undefined, { dateStyle: 'long' })}</p>${p('Dear friend,')}${p(`I am writing to you about ${topic || 'something that has been on my mind'}. It has taken a while to put my thoughts in order, but I think I finally can.`)}${p('I would love to hear what you think, and whether we could find a moment to talk about it in person.')}${p(`Warm regards,<br>${me().name}`)}`;
    case 'poem': return `<h1>${T}</h1>${p(`<i>A small poem</i>`)}${p(`There is a quiet in ${topic || 'the morning'},<br>a window left ajar,<br>the kettle hums its one long note,<br>and here is where we are.`)}${p(`So let the day unfold its maps,<br>let pages turn to sky —<br>of all the things I meant to say,<br>${topic || 'the morning'} says them, by and by.`)}`;
    case 'agenda': case 'plan': case 'list': case 'outline':
      return `<h1>${T}</h1>${p(`<i>${cap(kind)} · ${new Date().toLocaleDateString(undefined, { dateStyle: 'medium' })}</i>`)}<ol><li>Where we are with ${topic || 'this'}</li><li>Goals and open questions</li><li>Options, with pros and cons</li><li>Decisions</li><li>Next steps and owners</li></ol>`;
    default:
      return `<h1>${T}</h1>${p(`This ${kind === 'doc' ? 'document' : kind} collects thoughts on ${topic || 'the subject'}: what it is, why it matters, and what to do next.`)}<h2>Overview</h2>${p(`${cap(topic || 'The subject')} touches many small decisions. The aim here is to keep them in one calm place, so they can be read in a few minutes and revisited later.`)}<h2>Key points</h2><ul><li>What we already know about ${topic || 'it'}</li><li>What is still unclear, and who could help</li><li>The simplest version that would already be useful</li></ul><h2>Next steps</h2><ul><li>Gather feedback from two or three people</li><li>Write a short follow-up by the end of the week</li></ul>`;
  }
}
function emailBody(topic, contactName) {
  const first = (contactName || '').split(' ')[0] || 'there';
  return `Hi ${first},\n\n${topic ? `I wanted to follow up about ${topic}. ` : ''}Let me know what you think when you have a moment.\n\nBest,\n${me().name.split(' ')[0]}`;
}
/** "tell Maya that I'm late" → "I'm late"; "ask Tomás if he is free" → "Are you free?" */
function reword(t, ask = false) {
  let x = trimQ(t).replace(/^(that|saying|:)\s+/i, '');
  if (ask) {
    x = x.replace(/^(if|whether)\s+/i, '');
    x = x.replace(/^(he|she|they)\s+(is|are|'s|'re)\s+/i, 'are you ').replace(/^(he|she|they)\s+(wants?|likes?|has|have|can|will|would)\s+/i, (_, __, v) => ({ want: 'do you want ', wants: 'do you want ', like: 'do you like ', likes: 'do you like ', has: 'do you have ', have: 'do you have ', can: 'can you ', will: 'will you ', would: 'would you ' })[v.toLowerCase()]);
    x = cap(x).replace(/[.!]?$/, '?');
  }
  x = x.replace(/\b(his|her|their)\b/gi, 'your').replace(/\bhim\b|\bher\b(?=\s*$)/gi, 'you');
  return cap(x);
}

// ---------------------------------------------------------------------------- module state
export const timers = []; // { id, label, due, t, chatId }
let timerSeq = 0;

// ---------------------------------------------------------------------------- helpers used by intents
async function openApp(agent, appId, params = {}, { reuse = true } = {}) {
  const ex = reuse && others(agent).filter(w => w.appId === appId).sort((a, b) => b.z - a.z)[0];
  if (ex) {
    return agent.step(`Switching to ${appName(appId)}…`, () => { wm.focus(ex.id); return ex; }, { done: `Showed ${appName(appId)}`, target: w => ({ win: w.id }), icon: appId });
  }
  return agent.step(`Opening ${appName(appId)}…`, () => wm.open(appId, params), { done: `Opened ${appName(appId)}`, undo: w => wm.close(w.id), target: w => ({ win: w.id }), icon: appId });
}
function windowState(w) { return { mode: w.mode, snapped: w.snapped, rect: { ...w.rect }, minimized: w.minimized }; }
function restoreWindow(w, st) {
  if (!wm.get(w.id)) return;
  if (st.minimized && !w.minimized) wm.minimize(w.id);
  if (!st.minimized && w.minimized) wm.unminimize(w.id);
  if (st.mode === 'max') { if (w.mode !== 'max') wm.toggleMax(w.id); return; }
  if (w.mode === 'max') wm.toggleMax(w.id);
  if (st.snapped) wm.snapTo(w.id, st.snapped);
  else { w.snapped = null; w.rect = st.rect; wm.layout(w, true); }
}
function reopenSpec(w) { let params = {}; try { params = w.inst.serialize?.() || {}; } catch { /* ignore */ } return { appId: w.appId, params, color: w.color, rect: { ...w.rect }, mode: w.mode, snapped: w.snapped }; }
const reopen = sp => wm.open(sp.appId, sp.params, { color: sp.color, rect: sp.rect, mode: sp.mode, snapped: sp.snapped });
function snapshotNode(n) { return { name: n.name, type: n.type, kind: n.kind, content: n.content, url: n.url, tags: n.tags, meta: n.meta, parent: n.parent, kids: (n.children || []).map(id => vfs.get(id)).filter(Boolean).map(snapshotNode) }; }
function restoreNode(sn, parentId = sn.parent) {
  if (!vfs.get(parentId)) parentId = 'root';
  const n = vfs.create(parentId, sn.name, sn.type === 'dir' ? { type: 'dir', tags: sn.tags, meta: sn.meta } : { kind: sn.kind, content: sn.content, url: sn.url, tags: sn.tags, meta: sn.meta });
  sn.kids.forEach(k => restoreNode(k, n.id));
  return n;
}
function calendarData() { flush(); return load('calendar', null); }
async function calendarWin(agent, date) {
  let w = others(agent).find(x => x.appId === 'calendar');
  if (w) { wm.focus(w.id); return w; }
  w = await agent.step('Opening Calendar…', () => wm.open('calendar', { date: iso(date), view: 'week' }), { done: 'Opened Calendar', target: x => ({ win: x.id }), icon: 'calendar' });
  return w;
}
const appList = () => Object.keys(apps).filter(id => id !== 'assistant').map(appName).join(', ');

// ---------------------------------------------------------------------------- intents
const I = [];
const def = (id, test, run) => I.push({ id, test, run });

// --- conversation ---------------------------------------------------------------
def('help', s => /^(help|\?|pomoc|pomocy)$|what can you do|what do you do|what are you able|how can you help|what are your (skills|abilities)|co (potrafisz|umiesz)|w czym (mozesz )?pomoc|who are you|what are you\b|kim jestes/.test(s), (m, agent) => {
  agent.say(`I’m your Atelier Companion — I can drive the whole desktop for you. A few things I can do:\n\n• **Windows** — open, close, minimise, maximise, tile, or put two apps side by side, colour windows\n• **Files** — create folders and files, rename, move, delete, find, list what’s in a folder\n• **Writing** — take a note, draft a document, letter or poem, summarise or count words\n• **Calendar** — add events (“lunch with Maya tomorrow at 1pm”), tell you what’s coming up\n• **Mail & Messages** — draft or send an email, text a contact, check unread mail\n• **Music** — play an album, a genre or a playlist; pause, skip, what’s playing\n• **System** — wallpaper, dark/light mode, accent colour, text size\n• **Handy** — maths, timers and reminders, the time and date, web search\n\nDrop a file or link on this chat and ask me to summarise it. Most of my actions can be undone.`);
  agent.chips(['Open Mail and Calendar side by side', 'Write a note: buy oat milk', 'Add lunch with Maya tomorrow at 1pm', 'Play something ambient', 'Switch to dark mode', 'What’s in my Documents?']);
});
def('greet', s => /^(hi|hello|hey|heya|yo|hiya|howdy|hej|czesc|siema|witaj|dzien dobry|good (morning|afternoon|evening))( there| friend| again| companion| assistant| you| everyone)?[\s!.,]*$/.test(s), (m, agent) => {
  const h = new Date().getHours();
  const part = h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
  agent.say(agent.prefs.tone === 'concise' ? 'Hello. What do you need?' : agent.prefs.tone === 'playful' ? `Hey hey! 👋 Lovely ${part}. What shall we conjure up?` : `Hi ${me().name.split(' ')[0]}! Good ${part}. What can I do for you?`);
  agent.chips(['What can you do?', 'What’s on my calendar today?', 'Do I have new mail?']);
});
def('thanks', s => /^(thanks|thank you|thx|ty|cheers|great|perfect|awesome|nice|cool|dzieki|dziekuje|super)( a lot| so much| very much| you| thanks)?[\s!.,]*$/.test(s), (m, agent) => {
  agent.say(pick(agent.prefs.tone === 'playful' ? ['Any time! ✨', 'My pleasure — I live for this.', '🙌'] : agent.prefs.tone === 'concise' ? ['You’re welcome.'] : ['You’re welcome!', 'Happy to help.', 'Any time.']));
});
def('undo', s => /^(undo|undo (that|it|this|the last (thing|action|step))|revert( that)?|take (that|it) back|cofnij( to)?)$/.test(s), async (m, agent) => {
  const r = await agent.undoLast();
  agent.say(r ? `Undid: ${r}.` : 'There’s nothing I can undo in this chat.');
});
def('newchat', s => /^(new chat|start a new chat|new conversation|nowy czat|nowa rozmowa)$/.test(s), (m, agent) => { agent.say('Opening a fresh chat window.'); agent.newChat(); });
def('clearchat', s => /^(clear (this |the )?(chat|conversation|history)|start over|wyczysc( czat)?)$/.test(s), async (m, agent) => {
  if (!(await agent.confirm({ title: 'Clear this chat?', message: 'All messages in this chat will be removed.', ok: 'Clear', danger: true }))) { agent.say('Okay, I left the chat as it is.'); return; }
  agent.clearChat();
});

// --- time, date, maths ----------------------------------------------------------
def('time', s => /\b(what time|the time\b|current time|time is it|ktora (jest )?godzina|ktora godzina)\b/.test(s) && !/timer/.test(s), (m, agent) => {
  agent.say(`It’s **${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}**.`);
});
def('date', s => /\b(what(?:'s| is) (the |today'?s )?date|what day is (it|today)|today'?s date|which day is it|what'?s today|jaki (jest )?dzis dzien|ktory (jest )?dzis|jaka (jest )?data)\b/.test(s), (m, agent) => {
  const d = new Date();
  const start = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil(((d - start) / 864e5 + start.getDay() + 1) / 7);
  agent.say(`Today is **${d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}** (week ${week}).`);
});
function mathExpr(s) {
  let x = s.replace(/^(please\s+)?(calculate|compute|evaluate|eval|solve|what(?:'s| is)|whats|how much is|ile (to )?jest|ile to|policz|oblicz)\s+/, '').replace(/[?=]+\s*$/, '').trim();
  x = x.replace(/(\d+(?:\.\d+)?)\s*(?:%|percent|procent)\s*of\s*(\d+(?:\.\d+)?)/g, '($1/100*$2)')
    .replace(/square root of\s*(\d+(?:\.\d+)?)/g, 'sqrt($1)').replace(/pierwiastek z\s*(\d+(?:\.\d+)?)/g, 'sqrt($1)')
    .replace(/\b(plus|and|i)\b/g, '+').replace(/\b(minus|less)\b/g, '-').replace(/\b(times|multiplied by|razy)\b/g, '*').replace(/(\d)\s*x\s*(\d)/g, '$1*$2')
    .replace(/\b(divided by|over|podzielone przez)\b/g, '/').replace(/\bsquared\b/g, '^2').replace(/\bcubed\b/g, '^3').replace(/\bto the power of\b/g, '^').replace(/,(?=\d{3}\b)/g, '');
  return /\d/.test(x) && /^[\d\s+\-*/^%().!a-z]+$/.test(x) ? x : null;
}
def('math', s => { const e = mathExpr(s); return e && tryCalc(e) != null ? [e, tryCalc(e)] : null; }, (m, agent) => {
  agent.say(`${m[0].replace(/\*/g, '×').replace(/\//g, '÷')} = **${m[1]}**`);
  agent.chips([{ label: 'Open Calculator', ask: 'open calculator' }]);
});

// --- timers & reminders ----------------------------------------------------------
function parseReminder(s, raw) {
  let m = new RegExp(`^(?:please\\s+)?(?:set\\s+(?:a\\s+|an\\s+)?)?(?:timer|alarm|minutnik)\\s+(?:for\\s+|na\\s+)?${NUM_RE}\\s*${UNIT_RE}\\b(?:\\s+(?:for|to|called|named)\\s+(.+))?`, 'd').exec(s)
    || new RegExp(`^(?:please\\s+)?(?:set\\s+)?(?:a\\s+)?${NUM_RE}[\\s-]*${UNIT_RE}\\s+(?:timer|alarm)(?:\\s+(?:for|to)\\s+(.+))?$`, 'd').exec(s);
  if (m) return { ms: num(m[1]) * unitMs(m[2]), label: m[3] ? trimQ(cut(m, raw, 3)) : `Timer · ${fmtDur(num(m[1]) * unitMs(m[2]))}`, timer: true };
  m = new RegExp(`^(?:please\\s+)?(?:remind me|przypomnij mi)\\s+(?:in|after|za)\\s+${NUM_RE}\\s*${UNIT_RE}\\b\\s*(?:to|that|about|o|zeby|aby|ze)?\\s*(.*)$`, 'd').exec(s);
  if (m) return { ms: num(m[1]) * unitMs(m[2]), label: trimQ(cut(m, raw, 3)) || 'Reminder' };
  m = new RegExp(`^(?:please\\s+)?(?:remind me|przypomnij mi)\\s+(?:to|that|about|o|zeby|aby|ze)?\\s*(.+?)\\s+(?:in|after|za)\\s+${NUM_RE}\\s*${UNIT_RE}$`, 'd').exec(s);
  if (m) return { ms: num(m[2]) * unitMs(m[3]), label: trimQ(cut(m, raw, 1)) };
  m = /^(?:please\s+)?(?:remind me|przypomnij mi)\s+(?:to\s+)?(.+)$/d.exec(s);
  if (m) {
    const w = parseWhen(s);
    if (w.min != null) {
      const d = w.date || new Date(); const due = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, w.min);
      if (due > Date.now()) return { ms: due - Date.now(), label: trimQ(cutSpans(raw, w.spans).replace(/^(please\s+)?(remind me|przypomnij mi)\s+(to\s+|about\s+|that\s+)?/i, '')) || 'Reminder', at: due };
    }
  }
  return null;
}
def('cancel-timer', s => /^(cancel|stop|clear|kill|anuluj)\s+(the\s+|my\s+|all\s+)?(timers?|reminders?|alarms?)$/.test(s), (m, agent) => {
  const n = timers.length;
  timers.splice(0).forEach(t => clearTimeout(t.t));
  agent.say(n ? `Cancelled ${plural(n, 'timer')}.` : 'No timers are running.');
  agent.refresh();
});
def('reminder', (s, raw) => parseReminder(s, raw), async (m, agent) => {
  if (!(m.ms > 0) || m.ms > 7 * 864e5) { agent.say('That’s a bit out of range — I can do timers from a second up to a week.'); return; }
  const t = { id: 'tm' + (++timerSeq), label: cap(m.label), due: Date.now() + m.ms, chatId: agent.chatId, timer: !!m.timer };
  await agent.step(`Setting ${m.timer ? 'a timer' : 'a reminder'}…`, () => {
    t.t = setTimeout(() => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); agent.fire(t); }, m.ms);
    timers.push(t);
    return t;
  }, { done: `${m.timer ? 'Timer' : 'Reminder'} set for ${fmtDur(m.ms)}`, undo: () => { clearTimeout(t.t); const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); agent.refresh(); }, icon: 'timer' });
  agent.say(lead(agent, m.at ? `I’ll remind you to **${esc(t.label)}** at ${m.at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.` : m.timer ? `Timer running: **${fmtDur(m.ms)}**. I’ll ping you when it’s done.` : `I’ll remind you to **${esc(t.label)}** in ${fmtDur(m.ms)}.`));
  agent.refresh();
});
function fmtDur(ms) { const s = Math.round(ms / 1000); if (s < 60) return plural(s, 'second'); const mi = Math.round(s / 60); if (mi < 60) return plural(mi, 'minute'); const h = Math.floor(mi / 60), r = mi % 60; return plural(h, 'hour') + (r ? ' ' + plural(r, 'minute') : ''); }

// --- appearance -----------------------------------------------------------------
def('theme', s => {
  if (/\b(dark|night)\s*(mode|theme)|\b(mode|theme)\s+(to\s+)?dark\b|\bswitch to dark\b|\bgo dark\b|\btryb ciemny|\bciemny (tryb|motyw)|turn off the lights|too bright/.test(s) && !/\b(turn off|disable|wylacz) dark/.test(s)) return 'dark';
  if (/\b(light|day)\s*(mode|theme)|\b(mode|theme)\s+(to\s+)?light\b|\bswitch to light\b|\b(turn off|disable|wylacz) dark|\btryb jasny|\bjasny (tryb|motyw)|too dark/.test(s)) return 'light';
  if (/\b(auto|automatic|system)\s*(mode|theme)|\b(mode|theme)\s+(to\s+)?auto/.test(s)) return 'auto';
  if (/^(toggle|switch|flip|change)\s+(the\s+)?(theme|mode|appearance)$/.test(s)) return settings.resolvedTheme() === 'dark' ? 'light' : 'dark';
  return null;
}, async (m, agent) => {
  const prev = settings.get('theme');
  if (prev === m) { agent.say(`You’re already in ${m} mode.`); return; }
  await agent.step(`Switching to ${m} mode…`, () => settings.set('theme', m), { done: `${cap(m)} mode on`, undo: () => settings.set('theme', prev), icon: m === 'dark' ? 'moon' : 'sun' });
  agent.say(lead(agent, m === 'dark' ? 'Dark mode is on — easier on the eyes.' : m === 'light' ? 'Back to light mode.' : 'The theme now follows your system.'));
});
def('accent', s => (/\b(accent|highlight|akcent)\w*\b/.test(s) && colorOf(s.replace(/.*\b(accent|highlight|akcent)\w*/, ''))) || null, async (c, agent) => {
  const prev = settings.get('accent');
  await agent.step(`Changing the accent colour…`, () => settings.set('accent', c), { done: `Accent: ${colorName(c)}`, undo: () => settings.set('accent', prev), icon: 'palette' });
  agent.say(lead(agent, `The accent colour is now ${colorName(c)}.`));
});
def('textsize', s => {
  if (!/\b(text|font|type|letters|tekst\w*|czcionk\w*)\b/.test(s) || /\bfile\b/.test(s)) return null;
  const n = /\b(1[3-9])\s*(px|pixels?)?\b/.exec(s);
  if (n) return { to: +n[1] };
  if (/\b(bigger|larger|increase|grow|wieksz\w*|powieksz)\b/.test(s)) return { by: 1 };
  if (/\b(smaller|decrease|shrink|tiny|mniejsz\w*|zmniejsz)\b/.test(s)) return { by: -1 };
  if (/\b(reset|default|normal)\b/.test(s)) return { to: 15 };
  return null;
}, async (m, agent) => {
  const prev = settings.get('fontSize');
  const to = Math.max(13, Math.min(19, m.to ?? prev + m.by));
  if (to === prev) { agent.say(`Text size is already ${prev} px${m.by ? ` — that’s the ${m.by > 0 ? 'largest' : 'smallest'} I can go` : ''}.`); return; }
  await agent.step('Changing the text size…', () => settings.set('fontSize', to), { done: `Text size ${to} px`, undo: () => settings.set('fontSize', prev), icon: 'type' });
  agent.say(lead(agent, `Text is now ${to} px.`));
});
def('wallpaper', s => (/\b(wallpaper|background|desktop (picture|image|background)|tapet\w*|tlo pulpitu)\b/.test(s) ? s : null), async (s, agent) => {
  const prev = { wallpaper: settings.get('wallpaper'), wallpaperColor: settings.get('wallpaperColor') };
  const ids = Object.keys(wallpapers).filter(id => id !== 'solid');
  let id = ids.find(k => new RegExp(`\\b${k}\\b`).test(s) || new RegExp(`\\b${norm(wallpapers[k].name)}\\b`).test(s));
  let color = null;
  if (!id) {
    color = colorOf(s);
    if (color) id = 'solid';
    else if (/\b(random|another|different|next|surprise|new|change|inna|inną|zmien)\b/.test(s) || /^(change|switch)/.test(s)) id = pick(ids.filter(k => k !== prev.wallpaper));
    else if (/\b(sea|water|blue)\b/.test(s)) id = 'ocean';
    else if (/\b(sunset|evening|warm)\b/.test(s)) id = 'dusk';
    else if (/\b(dark|black)\b/.test(s)) id = 'graphite';
    else if (/\b(green|grass|nature|spring)\b/.test(s)) id = 'meadow';
    else if (/\b(mountains?|night)\b/.test(s)) id = 'ridges';
    else if (/\b(desert|sand)\b/.test(s)) id = 'dunes';
  }
  if (!id) {
    agent.say(`Which one? I have ${ids.map(k => wallpapers[k].name).join(', ')} — or any solid colour.`);
    agent.chips(ids.slice(0, 5).map(k => ({ label: wallpapers[k].name, ask: `set the wallpaper to ${wallpapers[k].name}` })));
    return;
  }
  await agent.step('Changing the desktop picture…', () => { if (color) settings.set('wallpaperColor', color); settings.set('wallpaper', id); }, {
    done: `Wallpaper: ${id === 'solid' ? colorName(color) : wallpapers[id].name}`, icon: 'image',
    undo: () => { settings.set('wallpaperColor', prev.wallpaperColor); settings.set('wallpaper', prev.wallpaper); },
  });
  agent.say(lead(agent, id === 'solid' ? `The desktop is now a calm ${colorName(color)}.` : `Your desktop picture is now **${wallpapers[id].name}**.`));
});

// --- windows ----------------------------------------------------------------------
def('wincolor', s => {
  if (!/\b(colou?r|paint|tint|tag|mark|make|turn|pokoloruj|oznacz)\b/.test(s) || !/\bwindows?\b|\b(it|this|that)\b(?! file)|\bokn\w*/.test(s)) return null;
  if (/\baccent\b|wallpaper|background/.test(s)) return null;
  const none = /\b(no colou?r|remove (the )?colou?rs?|uncolou?r|clear (the )?colou?rs?|without colou?r|plain)\b/.test(s);
  const c = none ? null : colorOf(s);
  if (!none && !c) return null;
  let target = s.replace(COLOR_RE, ' ').replace(/\b(please|can you|could you|colou?r|paint|tint|tag|mark|make|turn|set|give|in|to|as|the|no|remove|uncolou?r|clear|plain|without|colou?rs?|pokoloruj|oznacz|na)\b/g, ' ').replace(/\s+/g, ' ').trim();
  return { c, target: target || 'this window' };
}, async (m, agent) => {
  const ws = findWindows(m.target, agent);
  if (!ws.length) { agent.say(`I couldn’t find a window matching “${m.target}”.`); agent.chips(['What’s open?']); return; }
  const prev = ws.map(w => [w, w.color]);
  await agent.step(m.c ? `Colouring ${ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0])} ${colorName(m.c)}…` : 'Removing window colours…', () => { ws.forEach(w => wm.setColor(w.id, m.c)); return ws[0]; }, {
    done: m.c ? `${ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0])} → ${colorName(m.c)}` : 'Colours removed', icon: 'palette',
    undo: () => prev.forEach(([w, c]) => wm.setColor(w.id, c)), target: w => ({ win: w.id }),
  });
  agent.setLast(ws[0]);
  agent.say(lead(agent, m.c ? `${ws.length > 1 ? 'They’re' : 'It’s'} ${colorName(m.c)} now — handy for telling related windows apart.` : 'Window colours removed.'));
});
const ZONE = { left: 'left', right: 'right', 'top left': 'tl', 'top right': 'tr', 'bottom left': 'bl', 'bottom right': 'br', 'upper left': 'tl', 'upper right': 'tr', 'lower left': 'bl', 'lower right': 'br', lewo: 'left', prawo: 'right' };
async function targetWindow(agent, phrase) {
  const ws = findWindows(phrase, agent);
  if (ws.length) return ws[0];
  const appId = findApp(phrase);
  if (appId) return openApp(agent, appId);
  const n = findNode(phrase);
  if (n) return agent.step(`Opening ${n.name}…`, () => wm.openNode(n), { done: `Opened ${n.name}`, undo: w => wm.close(w.id), target: w => ({ win: w.id }), icon: 'file' });
  return null;
}
def('sidebyside', (s, raw) => {
  let m = /^(?:please\s+)?(?:open|show|put|place|arrange|snap|tile|split|otworz|pokaz)?\s*(.+?)\s+(?:and|&|with|i|oraz|\+)\s+(.+?)\s+(?:side[\s-]by[\s-]side|next to each other|in split screen|split[\s-]screen|together|obok siebie|kolo siebie)$/d.exec(s)
    || /^(?:please\s+)?(?:split[\s-]screen|side[\s-]by[\s-]side)\s+(?:with\s+)?(.+?)\s+(?:and|&|with|i)\s+(.+)$/d.exec(s);
  if (m) return [cut(m, raw, 1), cut(m, raw, 2)];
  m = /^(?:please\s+)?(?:put|place|move|snap)\s+(.+?)\s+(?:on|to)\s+(?:the\s+)?left\s+and\s+(.+?)\s+(?:on|to)\s+(?:the\s+)?right$/d.exec(s);
  return m ? [cut(m, raw, 1), cut(m, raw, 2)] : null;
}, async ([a, b], agent) => {
  const wa = await targetWindow(agent, a), wb = await targetWindow(agent, b);
  if (!wa || !wb) { agent.say(`I couldn’t find ${!wa ? `“${a}”` : `“${b}”`} — try an app name like Mail or Calendar.`); return; }
  const sa = windowState(wa), sb = windowState(wb);
  await agent.step('Arranging side by side…', () => { wm.unminimize(wa.id); wm.unminimize(wb.id); wm.snapTo(wa.id, 'left'); wm.snapTo(wb.id, 'right'); wm.focus(wb.id); wm.focus(wa.id); return wa; }, {
    done: `${winLabel(wa)} left · ${winLabel(wb)} right`, icon: 'panel-left', undo: () => { restoreWindow(wa, sa); restoreWindow(wb, sb); },
  });
  agent.setLast(wa);
  agent.say(lead(agent, `${winLabel(wa)} is on the left and ${winLabel(wb)} on the right.`));
});
def('snap', (s, raw) => {
  const m = /^(?:please\s+)?(?:move|put|snap|place|drag|send|przesun)\s+(.+?)\s+(?:to|on|onto|into|na)\s+(?:the\s+)?(left|right|top left|top right|bottom left|bottom right|upper left|upper right|lower left|lower right|lewo|prawo)(?:\s+(?:side|half|corner|strone))?$/d.exec(s);
  return m ? [cut(m, raw, 1), ZONE[m[2]]] : null;
}, async ([phrase, zone], agent) => {
  const w = await targetWindow(agent, phrase);
  if (!w) { agent.say(`I couldn’t find “${phrase}”.`); return; }
  const st = windowState(w);
  const where = Object.keys(ZONE).find(k => ZONE[k] === zone);
  await agent.step(`Snapping ${winLabel(w)}…`, () => { wm.unminimize(w.id); wm.snapTo(w.id, zone); return w; }, { done: `${winLabel(w)} → ${where}`, undo: () => restoreWindow(w, st), icon: zone === 'right' || zone.endsWith('r') ? 'panel-right' : 'panel-left', target: x => ({ win: x.id }) });
  agent.setLast(w);
  agent.say(lead(agent, `${winLabel(w)} now fills the ${where}${zone.length === 2 ? ' corner' : ' half'}.`));
});
def('tile', s => /^(?:please\s+)?(tile|arrange|organi[sz]e|tidy( up)?|sort out|clean up|uporzadkuj|rozmiesc|ulóz)\s*(all\s+|the\s+|my\s+)*(windows|everything|them|okna|desktop)?$/.test(s) && /tile|arrange|organi|tidy|sort|clean|uporz|rozmie|windows/.test(s), async (m, agent) => {
  const ws = wm.visible().filter(w => w.id !== agent.selfId).sort((a, b) => b.z - a.z).slice(0, 4);
  if (!ws.length) { agent.say('There are no windows to arrange yet.'); return; }
  const states = ws.map(w => [w, windowState(w)]);
  const zones = { 1: ['max'], 2: ['left', 'right'], 3: ['left', 'tr', 'br'], 4: ['tl', 'tr', 'bl', 'br'] }[ws.length];
  await agent.step(`Tiling ${plural(ws.length, 'window')}…`, () => ws.forEach((w, i) => wm.snapTo(w.id, zones[i])), { done: `Tiled ${plural(ws.length, 'window')}`, undo: () => states.forEach(([w, st]) => restoreWindow(w, st)), icon: 'grid' });
  agent.say(lead(agent, ws.length === 1 ? 'Only one window — I gave it the whole screen.' : `Arranged ${ws.map(winLabel).join(', ')} in a grid.`));
});
def('showdesktop', s => /^(?:please\s+)?(show( me)?( the)? desktop|minimi[sz]e (all|everything|all windows|all the windows|the others|other windows)|hide (all|everything|all windows)|clear the (desktop|screen)|pokaz pulpit|zminimalizuj wszystko)$/.test(s), async (m, agent) => {
  const ws = wm.visible().filter(w => w.id !== agent.selfId);
  if (!ws.length) { agent.say('The desktop is already clear.'); return; }
  await agent.step(`Minimising ${plural(ws.length, 'window')}…`, () => ws.forEach(w => wm.minimize(w.id)), { done: `Minimised ${plural(ws.length, 'window')}`, undo: () => ws.forEach(w => wm.unminimize(w.id)), icon: 'minus' });
  agent.say(lead(agent, 'Everything’s tucked into the Dock. Say “bring everything back” to restore it.'));
});
def('restoreall', s => /^(?:please\s+)?(bring (everything|all|them|all windows) back|restore (all|everything|all windows)|unminimi[sz]e (all|everything)|przywroc wszystko)$/.test(s), async (m, agent) => {
  const ws = wm.list().filter(w => w.minimized);
  if (!ws.length) { agent.say('Nothing is minimised.'); return; }
  await agent.step(`Restoring ${plural(ws.length, 'window')}…`, () => ws.forEach(w => wm.unminimize(w.id)), { done: `Restored ${plural(ws.length, 'window')}`, undo: () => ws.forEach(w => wm.minimize(w.id)), icon: 'restore' });
  agent.say(lead(agent, 'Everything is back where it was.'));
});
def('winop', (s, raw) => {
  const m = /^(?:please\s+)?(?:can you\s+)?(close|quit|exit|kill|minimi[sz]e|hide|maximi[sz]e|zoom|full ?screen|enlarge|restore|unminimi[sz]e|bring back|focus|switch to|go to|bring up|zamknij|zminimalizuj|zmaksymalizuj|przywroc|przejdz do)\s+(.+?)(?:\s+(?:window|windows|app))?$/d.exec(s);
  if (!m || /^(close|quit|zamknij)\s+(all|everything|wszystko)/.test(s)) return null;
  const op = /close|quit|exit|kill|zamknij/.test(m[1]) ? 'close' : /minim|hide|zminim/.test(m[1]) && !/unmin/.test(m[1]) ? 'min' : /maxim|zoom|full|enlarge|zmaks/.test(m[1]) ? 'max' : /restore|unmin|bring back|przywroc/.test(m[1]) ? 'restore' : 'focus';
  const t = cut(m, raw, 2);
  if (op === 'focus' && !findWindows(t, { selfId: null, lastWin: () => null, ctxWin: () => null }).length && !findApp(t)) return null;
  return { op, t };
}, async ({ op, t }, agent) => {
  let ws = findWindows(t, agent);
  if (op === 'restore') ws = ws.length ? ws : wm.list().filter(w => w.minimized && (w.appId === findApp(t) || norm(w.title).includes(norm(t))));
  if (!ws.length) {
    if (op === 'focus' && findApp(t)) { const w = await openApp(agent, findApp(t)); agent.setLast(w); return; }
    agent.say(`I couldn’t find an open window for “${t}”.`);
    const appId = findApp(t);
    agent.chips(appId ? [{ label: `Open ${appName(appId)}`, ask: `open ${appName(appId)}` }, 'What’s open?'] : ['What’s open?']);
    return;
  }
  if (op === 'close') {
    if (ws.length > 1 && !(await agent.confirm({ title: `Close ${plural(ws.length, 'window')}?`, message: ws.map(w => w.title).join(', '), ok: 'Close', danger: true }))) { agent.say('Okay, I left them open.'); return; }
    const specs = ws.map(reopenSpec);
    await agent.step(`Closing ${ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0])}…`, () => ws.forEach(w => wm.close(w.id)), { done: `Closed ${ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0])}`, undo: () => specs.forEach(reopen), icon: 'x' });
    return;
  }
  const states = ws.map(w => [w, windowState(w)]);
  const label = ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0]);
  const run = {
    min: () => ws.forEach(w => wm.minimize(w.id)),
    max: () => ws.forEach(w => { wm.unminimize(w.id); if (w.mode !== 'max') wm.toggleMax(w.id); }),
    restore: () => ws.forEach(w => { if (w.minimized) wm.unminimize(w.id); else wm.snapTo(w.id, 'restore'); }),
    focus: () => wm.focus(ws[0].id),
  }[op];
  const verb = { min: ['Minimising', 'Minimised'], max: ['Maximising', 'Maximised'], restore: ['Restoring', 'Restored'], focus: ['Switching to', 'Showed'] }[op];
  await agent.step(`${verb[0]} ${label}…`, () => { run(); return ws[0]; }, { done: `${verb[1]} ${label}`, undo: op === 'focus' ? null : () => states.forEach(([w, st]) => restoreWindow(w, st)), icon: { min: 'minus', max: 'maximize', restore: 'restore', focus: 'external' }[op], target: w => ({ win: w.id }) });
  agent.setLast(ws[0]);
});
def('closeall', s => /^(?:please\s+)?(close|quit) (all|everything|all windows|all the windows|every window|the others|other windows)$|^zamknij wszystko$/.test(s), async (m, agent) => {
  const ws = others(agent);
  if (!ws.length) { agent.say('No other windows are open.'); return; }
  if (!(await agent.confirm({ title: `Close ${plural(ws.length, 'window')}?`, message: 'Every window except this chat will close. You can undo it from the chat.', ok: 'Close All', danger: true }))) { agent.say('Okay, nothing closed.'); return; }
  const specs = ws.map(reopenSpec);
  await agent.step(`Closing ${plural(ws.length, 'window')}…`, () => ws.forEach(w => wm.close(w.id)), { done: `Closed ${plural(ws.length, 'window')}`, undo: () => specs.forEach(reopen), icon: 'x' });
  agent.say(lead(agent, 'A clean desk. Undo brings them all back.'));
});
def('whatsopen', s => /\b(what'?s open|what is open|what windows|which windows|list (the |all |my )?windows|open windows|show (me )?(the )?windows|co (jest )?otwarte)\b/.test(s), (m, agent) => {
  const ws = others(agent).sort((a, b) => b.z - a.z);
  if (!ws.length) { agent.say('Only this chat is open.'); agent.chips(['Open Files', 'Open Mail']); return; }
  agent.say(`${plural(ws.length, 'window')} besides this chat:\n\n` + ws.map(w => `• **${esc(w.title)}** — ${w.app.name}${w.minimized ? ' (minimised)' : w.mode === 'max' ? ' (maximised)' : w.snapped ? ` (snapped ${w.snapped})` : ''}${w.color ? ` · ${colorName(w.color)}` : ''}`).join('\n'));
  agent.chips(['Tile all windows', 'Show desktop', 'Close all windows']);
});

// --- calendar (before "open", since "add … tomorrow" mentions dates) ---------------------
def('agenda', s => /\b(what'?s|what is|what do i have|anything|show( me)?|list)\b.*\b(calendar|schedule|agenda|planned|on|coming up|up next|today|tomorrow|this week|meetings?|events?)\b/.test(s) && /\b(calendar|schedule|agenda|today|tomorrow|this week|week|meetings?|events?|planned|coming up|next)\b/.test(s) && !/\b(open|in my|folder|files?|weather)\b/.test(s) || /^(am i free|do i have (any )?(meetings|plans|anything)|co mam (dzis|jutro|w kalendarzu)|plan dnia)/.test(s), (m, agent) => {
  const s = agent.text;
  const data = calendarData();
  if (!data) { agent.say('I couldn’t read the calendar right now.'); return; }
  const w = parseWhen(s);
  const now = new Date();
  let from = w.date || new Date(now.getFullYear(), now.getMonth(), now.getDate()), days = 1;
  if (/\b(this week|week|tydzien)\b/.test(s)) days = 7;
  if (/\b(next|upcoming|coming up|nastepne)\b/.test(s) && !w.date) days = 14;
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  const evs = data.events.map(e => ({ ...e, d: new Date(e.start) })).filter(e => {
    const st = new Date(e.start.replace('T', ' ').replace(/-/g, '/'));
    e.d = st; return st >= from && st < to && (days < 14 || st >= now);
  }).sort((a, b) => a.d - b.d);
  const when = days === 7 ? 'this week' : days === 14 ? 'coming up' : fmtDay(from);
  if (!evs.length) { agent.say(`Nothing on your calendar ${when}. 🌿`); agent.chips([`Add focus time ${days === 1 ? fmtDay(from) : 'tomorrow'} at 9am`]); return; }
  const list = (days === 14 ? evs.slice(0, 3) : evs);
  agent.say(`${days === 14 ? 'Coming up' : cap(when)}:\n\n` + list.map(e => `• ${days > 1 ? e.d.toLocaleDateString(undefined, { weekday: 'short' }) + ' ' : ''}${e.allDay ? 'all day' : e.d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} — **${esc(e.title)}**${e.location ? ` · ${esc(e.location)}` : ''}`).join('\n'));
  agent.chips([{ label: 'Open Calendar', ask: 'open calendar' }]);
});
function parseEvent(s, raw) {
  if (/^(?:write|take|jot|note|e-?mail|mail|message|text|tell|ask|send|draft|compose|search|google|look up|napisz|wyslij|zanotuj|open|play|what|show)\b/.test(s)) return null;
  const verb = /^(?:please\s+)?(?:can you\s+)?(add|schedule|book|create|put|plan|set up|make|new|dodaj|zaplanuj|wpisz|remind me)\b/.test(s);
  const kw = /\b(event|meeting|appointment|calendar|wydarzenie|spotkanie|kalendarz\w*)\b/.test(s);
  const w = parseWhen(s);
  if (!(verb && (kw || w.date || w.min != null)) && !(kw && (w.date || w.min != null)) && !(w.date && w.min != null && s.split(' ').length <= 12)) return null;
  if (/^remind me/.test(s) && w.min == null) return null;
  let title = cutSpans(raw, w.spans);
  title = title.replace(/^(please\s+)?(can you\s+)?(add|schedule|book|create|put|plan|set up|make|new|dodaj|zaplanuj|wpisz|remind me)\s+(to\s+)?/i, '');
  const noun = /^(?:an?\s+)?(?:new\s+)?(event|meeting|appointment|call|wydarzenie|spotkanie)\b/i.exec(title)?.[1];
  title = title.replace(/^(an?\s+)?(new\s+)?(event|meeting|appointment|wydarzenie|spotkanie)\b\s*(called|named|titled|for|about|:)?\s*/i, '')
    .replace(/\s*\b(to|in|on|into|onto|do|w)\s+(my|the)?\s*(calendar|kalendarz\w*)\b/i, '').replace(/\s*\b(an?\s+)?(event|meeting)\s*$/i, '').replace(/[,.;]+\s*$/, '').trim();
  let location = '';
  const lm = /\s+(?:at|in|@)\s+((?:the\s+)?[A-ZÀ-Ž][\w’'À-ž]*(?:\s+[A-ZÀ-Ž0-9][\w’'À-ž]*)*)\s*$/.exec(title);
  if (lm && !/^(the\s+)?(morning|afternoon|evening)$/i.test(lm[1])) { location = lm[1]; title = title.slice(0, lm.index).trim(); }
  title = title.replace(/\s+(on|at|for|from)$/i, '').trim();
  if (noun && /^(with|z|ze)\s/i.test(title)) title = noun + ' ' + title;
  if (!title) title = 'New Event';
  return { title: cap(title), location, ...w };
}
def('event', (s, raw) => parseEvent(s, raw), async (e, agent) => {
  const now = new Date();
  let date = e.date || new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const t = norm(e.title);
  let min = e.min, allDay = false;
  if (min == null) {
    if (/breakfast|sniadan/.test(t)) min = 510; else if (/lunch|obiad/.test(t)) min = 750; else if (/coffee|kaw/.test(t)) min = 900; else if (/dinner|kolacj/.test(t)) min = 1140;
    else if (/birthday|holiday|trip|vacation|deadline|urodzin|wakacj|day off/.test(t)) allDay = true;
    else min = e.date ? 540 : Math.min(23 * 60, (now.getHours() + 1) * 60);
  }
  const dur = e.dur || (/lunch|dinner/.test(t) ? 60 : /coffee|call|standup|1:1/.test(t) ? 30 : 60);
  const w = await calendarWin(agent, date);
  if (!w?.inst?.create) { agent.say('Calendar didn’t respond — please try again.'); return; }
  const ev = await agent.step(`Adding “${e.title}” to Calendar…`, () => {
    w.inst.go?.(date, w.inst.view === 'month' ? 'month' : 'week');
    const x = w.inst.create(date, allDay ? 0 : min, allDay ? 0 : Math.min(24 * 60, min + dur), allDay);
    w.inst.update(x, { title: e.title, location: e.location });
    wm.focus(w.id);
    return x;
  }, {
    done: `Added “${e.title}” · ${fmtDay(date)}${allDay ? '' : ' ' + fmtMin(min)}`, icon: 'calendar', target: () => ({ win: w.id }),
    undo: x => { const cw = wm.list().find(y => y.appId === 'calendar'); if (cw) { cw.inst.selId = x.id; const live = cw.inst.sel; if (live) cw.inst.remove(live); } },
  });
  agent.setLast(w);
  agent.say(lead(agent, `**${esc(e.title)}** is on your calendar ${fmtDay(date)}${allDay ? ' (all day)' : ` at ${fmtMin(min)}–${fmtMin(Math.min(24 * 60 - 1, min + dur))}`}${e.location ? ` at ${esc(e.location)}` : ''}.`));
  if (/\bwith\s+(\w+)/i.test(e.title)) { const c = findContact(/\bwith\s+(\w+)/i.exec(e.title)[1]); if (c) agent.chips([{ label: `Email ${c.name.split(' ')[0]} about it`, ask: `email ${c.name.split(' ')[0]} about ${e.title} ${fmtDay(date)}${allDay ? '' : ' at ' + fmtMin(min)}` }, { label: `Text ${c.name.split(' ')[0]}`, ask: `text ${c.name.split(' ')[0]}: ${e.title} ${fmtDay(date)}${allDay ? '' : ' at ' + fmtMin(min)}?` }]); }
  void ev;
});
def('delevent', (s, raw) => { const m = /^(?:please\s+)?(?:delete|remove|cancel|usun|odwolaj)\s+(?:the\s+|my\s+)?(?:event\s+|meeting\s+|appointment\s+)?["“]?(.+?)["”]?(?:\s+(?:event|meeting))?(?:\s+(?:from|in|z)\s+(?:my\s+|the\s+)?(?:calendar|kalendarza))?$/d.exec(s); return m && /\b(calendar|event|meeting|appointment|kalendarz)/.test(s) ? trimQ(cut(m, raw, 1)) : null; }, async (q, agent) => {
  const data = calendarData();
  const ev = data?.events.find(e => norm(e.title) === norm(q)) || data?.events.find(e => norm(e.title).includes(norm(q)));
  if (!ev) { agent.say(`I couldn’t find an event called “${q}”.`); return; }
  if (!(await agent.confirm({ title: `Delete “${ev.title}”?`, message: new Date(ev.start).toLocaleString(), ok: 'Delete', danger: true }))) { agent.say('Okay, kept it.'); return; }
  const d = new Date(ev.start);
  const w = await calendarWin(agent, d);
  const snap = { ...ev };
  await agent.step(`Deleting “${ev.title}”…`, () => { w.inst.selId = ev.id; const live = w.inst.sel; if (live) w.inst.remove(live); }, {
    done: `Deleted “${ev.title}”`, icon: 'trash',
    undo: () => { const cw = wm.list().find(y => y.appId === 'calendar'); if (!cw) return; const x = cw.inst.create(new Date(snap.start), 0, 60, snap.allDay); cw.inst.update(x, { ...snap, id: x.id }); },
  });
});

// --- mail & messages -------------------------------------------------------------
def('checkmail', s => /\b(check|read|any|unread|new|got|have)\b.*\b(mail|e-?mails?|inbox|messages in mail)\b|^(inbox|unread)$|sprawdz poczte|nowe maile/.test(s) && !/\b(to|send|write|draft|compose)\b/.test(s), (m, agent) => {
  const unread = mail.data.messages.filter(x => x.box === 'inbox' && !x.read).sort((a, b) => b.date - a.date);
  if (!unread.length) { agent.say('No unread mail. Inbox zero, nicely done. 📭'); agent.chips([{ label: 'Open Mail', ask: 'open mail' }]); return; }
  agent.say(`You have **${plural(unread.length, 'unread message')}**:\n\n` + unread.slice(0, 5).map(x => `• **${esc(x.from.name)}** — ${esc(x.subject)}`).join('\n'));
  agent.chips([{ label: 'Open Mail', ask: 'open mail' }, ...unread.slice(0, 2).map(x => ({ label: `Reply to ${x.from.name.split(' ')[0]}`, ask: `email ${x.from.name.split(' ')[0]} about Re: ${x.subject}` }))]);
});
function parseMail(s, raw) {
  if (!/\b(e-?mail|mail|maila|mejla?|mailem)\b/.test(s) || /\b(check|read|unread|inbox|open mail|any mail|new mail)\b/.test(s) || /^(open|show|go to|switch to|close|minimi|maximi)/.test(s)) return null;
  const send = /^(?:please\s+)?(send|wyslij)\b/.test(s) && !/^(?:please\s+)?send\s+(?:me\s+)?(?:an?\s+)?draft\b/.test(s);
  let m = /^(?:please\s+)?(?:can you\s+)?(?:send|write|draft|compose|start|prepare|new|napisz|wyslij)?\s*(?:an?\s+|me\s+an?\s+)?(?:new\s+)?(?:e-?mail|mail|maila|mejla?|mailem)\s*(?:message\s+)?(?:to|do|for)?\s+(.+)$/d.exec(s)
    || /^(?:please\s+)?(?:e-?mail|mail)\s+(.+)$/d.exec(s);
  if (!m) return null;
  let rest = cut(m, raw, 1);
  const th = /^(this|it|that)(?:\s+(?:document|doc|note|file|page|summary))?\s+to\s+/i.exec(rest);
  if (th) rest = rest.slice(th[0].length);
  const rs = norm(rest);
  // recipient = the first 1–2 words, or an address
  const addr = /([\w.+-]+@[\w-]+\.[\w.]+)/.exec(rest);
  let who = null, after = rest;
  if (addr) { who = { name: '', email: addr[1] }; after = rest.replace(addr[1], ''); }
  else {
    const toks = rs.split(/\s+/);
    for (const n of [2, 1]) {
      const c = findContact(toks.slice(0, n).join(' '));
      if (c) { who = c; after = rest.split(/\s+/).slice(n).join(' '); break; }
    }
    if (!who) {
      const t = /^(\w+)/.exec(rs)?.[1];
      if (t && !/^(about|saying|that|re|subject|regarding)$/.test(t)) return { send, unknown: rest.split(/\s+/)[0], after: '' };
    }
  }
  const a = norm(after);
  let subject = '', body = '';
  let x = /\b(?:about|regarding|re|subject|on the subject of|w sprawie|o)\s*:?\s+(.+?)(?:\s+(?:saying|that says|and say|telling (?:him|her|them)|with the message|body|tresc)\s*:?\s+(.+))?$/d.exec(a);
  if (x) { subject = trimQ(cut(x, after, 1)); body = x[2] ? cut(x, after, 2) : ''; }
  else if ((x = /^\s*(?:saying|that says|that|telling (?:him|her|them)|:|,|-|ze|z trescia)\s*(.+)$/d.exec(a))) body = cut(x, after, 1);
  body = trimQ(body);
  return { who, subject: cap(subject), body: body ? reword(body) : '', send, attach: !!th };
}
def('email', (s, raw) => parseMail(s, raw), async (m, agent) => {
  if (m.unknown) {
    agent.say(`I couldn’t find **${esc(m.unknown)}** in your contacts. Who should it go to?`);
    agent.chips(people.data.list.slice(0, 4).map(c => ({ label: c.name, ask: `email ${c.name}` })));
    return;
  }
  const to = m.who ? (m.who.name ? `${m.who.name} <${m.who.email}>` : m.who.email) : '';
  let attachments = [];
  if (m.attach) {
    const d = docOfWindow(agent.lastWin() || agent.ctxWin()) || resolveDoc('this', agent);
    if (d) {
      m.subject = m.subject || d.title.replace(/\.[a-z0-9]{1,5}$/i, '');
      if (d.node) attachments = [{ name: d.node.name, kind: d.node.kind, vfsId: d.node.id, content: d.node.kind === 'link' ? d.node.url : d.node.content }];
      else if (d.text) m.body = m.body || d.text.slice(0, 1200);
    }
  }
  const subject = m.subject || (m.body ? cap(m.body.split(/[.!?\n]/)[0]).slice(0, 48) : '');
  const body = m.body ? `Hi ${(m.who?.name || '').split(' ')[0] || 'there'},\n\n${m.body.replace(/[^.!?]$/, '$&.')}\n\nBest,\n${me().name.split(' ')[0]}` : m.subject ? emailBody(m.subject.toLowerCase(), m.who?.name) : '';
  const w = await agent.step(`Drafting an email${m.who ? ` to ${m.who.name || m.who.email}` : ''}…`, () => wm.open('mail', { compose: { to, subject, body, attachments, keepBody: !!body } }), {
    done: `Draft${m.who ? ` to ${(m.who.name || m.who.email).split(' ')[0]}` : ''}${subject ? `: “${subject}”` : ''}`, icon: 'mail', target: x => ({ win: x.id }),
    undo: x => { if (wm.get(x.id)) { x.inst.dirty = false; x.inst.saveDraft = () => {}; wm.close(x.id); } },
  });
  agent.setLast(w);
  if (m.send && m.who && subject) {
    if (!(await agent.confirm({ title: `Send this email to ${m.who.name || m.who.email}?`, message: `“${subject}”`, ok: 'Send' }))) { agent.say('Okay — the draft is open in Mail for you to finish.'); return; }
    await agent.step('Sending…', () => w.inst.send(), { done: `Sent to ${(m.who.name || m.who.email).split(' ')[0]}`, icon: 'send' });
    agent.say(lead(agent, `Email sent to ${m.who.name || m.who.email}.`));
    return;
  }
  agent.say(lead(agent, `Here’s a draft${m.who ? ` to **${esc(m.who.name || m.who.email)}**` : ''}${subject ? ` — “${esc(subject)}”` : ''}. Review it in Mail and press Send when ready.`));
  if (m.who && subject) agent.chips([{ label: 'Send it now', ask: '__send_last_mail' }]);
});
def('sendlast', s => s === '__send_last_mail' || /^(send it|send that|send the (email|mail|draft)( now)?|wyslij (to|go))$/.test(s), async (m, agent) => {
  const w = agent.lastWin()?.appId === 'mail' && agent.lastWin().inst.compose ? agent.lastWin() : wm.list().filter(x => x.appId === 'mail' && x.inst.compose).sort((a, b) => b.z - a.z)[0];
  if (!w) { agent.say('There’s no draft open to send.'); return; }
  if (!(await agent.confirm({ title: 'Send this email?', message: `To ${w.inst.compose.to || '—'}: “${w.inst.compose.subject}”`, ok: 'Send' }))) { agent.say('Not sent.'); return; }
  await agent.step('Sending…', () => w.inst.send(), { done: 'Email sent', icon: 'send' });
});
function parseText(s, raw) {
  const m = /^(?:please\s+)?(?:can you\s+)?(?:send\s+(?:a\s+)?(?:message|text|msg|dm|sms|wiadomosc)\s+to|send\s+(?:a\s+)?(?:message|text)\s+|message|text|msg|dm|ping|tell|ask|let|napisz do|wyslij wiadomosc do|powiedz|zapytaj)\s+(.+)$/d.exec(s);
  if (!m || /\b(e-?mail|mail)\b/.test(s) || /^tell me\b|^ask (you|yourself)\b/.test(s)) return null;
  const rest = cut(m, raw, 1), toks = rest.split(/\s+/);
  for (const n of [2, 1]) {
    const c = findContact(toks.slice(0, n).join(' ').replace(/[:,]$/, ''));
    if (c) {
      let body = toks.slice(n).join(' ').replace(/^(know\s+)?(that|saying|:|,|-|ze)\s*/i, '').replace(/^:\s*/, '');
      const ask = /^(ask|zapytaj)/.test(s);
      return { c, body: body ? reword(body, ask) : '' };
    }
  }
  return /^(message|text|tell|ask|napisz do)\s/.test(s) ? { unknown: toks[0] } : null;
}
def('text', (s, raw) => parseText(s, raw), async (m, agent) => {
  if (m.unknown) { agent.say(`I don’t know anyone called **${esc(m.unknown)}** yet.`); agent.chips(people.data.list.slice(0, 4).map(c => ({ label: `Message ${c.name.split(' ')[0]}`, ask: `message ${c.name.split(' ')[0]}` }))); return; }
  const first = m.c.name.split(' ')[0];
  let w = wm.list().find(x => x.appId === 'messages' && x.inst.c?.people?.length === 1 && x.inst.c.people[0] === m.c.id);
  if (w) wm.focus(w.id);
  else w = await agent.step(`Opening your conversation with ${first}…`, () => wm.open('messages', { with: m.c.id }), { done: `Opened chat with ${first}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'messages' });
  agent.setLast(w);
  if (!m.body) { agent.say(`Your conversation with ${first} is open — what would you like to say?`); return; }
  const sent = await agent.step(`Sending “${m.body}”…`, () => {
    const i = w.inst; i.input.value = m.body; i.send();
    return i.c?.msgs?.[i.c.msgs.length - 1];
  }, { done: `Sent to ${first}`, icon: 'send', target: () => ({ win: w.id }),
    undo: msg => { const i = wm.get(w.id)?.inst; if (i?.c && msg) i.set('msgs', i.c.msgs.filter(x => x !== msg)); } });
  void sent;
  agent.say(lead(agent, `Sent to ${first}. They usually answer quickly.`));
});
def('contactinfo', (s, raw) => {
  const m = /\b(?:what(?:'s| is)|whats|give me|tell me|show me|find|get)\s+(?:the\s+)?(\w+)(?:'s|s)?\s+(e-?mail(?: address)?|phone(?: number)?|number|mobile|address|birthday|company|job|title|work)\b/d.exec(s)
    || /\b(e-?mail|phone(?: number)?|number|address|birthday)\s+(?:of|for)\s+(\w+)/d.exec(s);
  if (!m) return null;
  const [who, what] = /of|for/.test(m[0]) && !/'s/.test(m[0]) && m[2] && /email|phone|number|address|birthday/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
  const c = findContact(who);
  return c ? { c, what } : null;
}, (m, agent) => {
  const c = m.c, f = c.name.split(' ')[0];
  const k = /mail/.test(m.what) ? ['email', c.email] : /phone|number|mobile/.test(m.what) ? ['phone number', c.phone] : /address/.test(m.what) ? ['address', c.address] : /birthday/.test(m.what) ? ['birthday', c.birthday && new Date(c.birthday).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })] : ['work', [c.title, c.company].filter(Boolean).join(' at ')];
  agent.say(k[1] ? `${f}’s ${k[0]}: **${esc(k[1])}**` : `I don’t have ${f}’s ${k[0]} yet.`);
  agent.chips([{ label: `Open ${f}’s card`, ask: `open contact ${c.name}` }, { label: `Email ${f}`, ask: `email ${f}` }]);
});
def('opencontact', (s, raw) => { const m = /^(?:open|show)\s+(?:the\s+)?(?:contact|card|contact card)\s+(?:for\s+|of\s+)?(.+)$|^(?:open|show)\s+(.+?)'s\s+(?:contact|card)$/d.exec(s); if (!m) return null; return findContact(cut(m, raw, m[1] ? 1 : 2)); }, async (c, agent) => {
  await agent.step(`Opening ${c.name}…`, () => wm.open('contacts', { id: c.id }), { done: `Opened ${c.name}`, undo: w => wm.close(w.id), target: w => ({ win: w.id }), icon: 'contacts' });
});

// --- music -----------------------------------------------------------------------
const GENRE = [[/lo-?fi|chill|study|relax(ing)?|cozy|cosy|jazz/, 'paper-lanterns'], [/synth|electro|electronic|retro|80s|cyber|dance|techno|night drive/, 'glass-circuit'], [/ambient|calm|sleep|quiet|meditat|ocean|sea|spokoj/, 'low-tide-hours'], [/beats?|funk|groove|upbeat|energ|happy|party|hip ?hop/, 'backyard-machines'], [/focus|work|concentrat|skupien/, 'deep-focus'], [/evening|wind[- ]?down|night/, 'evening-wind-down']];
def('music-ctl', s => {
  if (/^(pause|stop|mute|silence|quiet|shh+|pauza|zatrzymaj|stop it)( (the )?(music|song|playback|it|muzyke|muzyka|playing))?( please)?$/.test(s) || /\b(stop|pause|turn off) (the )?(music|song|playback)\b/.test(s)) return 'pause';
  if (/^(resume|continue|unpause|keep playing|play again|wznow)( (the )?(music|song|playback))?$/.test(s)) return 'resume';
  if (/^(next|skip|next song|next track|skip (this|it|song|track)|play (the )?next( song| track)?|nastepn\w*( piosenk\w*)?)$/.test(s)) return 'next';
  if (/^(previous|prev|back|go back|previous song|previous track|last song|poprzedni\w*( piosenk\w*)?)$/.test(s)) return 'prev';
  if (/\b(what'?s playing|what is playing|what song is this|which song|now playing|what am i listening to|co (teraz )?gra)\b/.test(s)) return 'what';
  if (/\b(volume|louder|quieter|turn it (up|down)|glosniej|ciszej)\b/.test(s)) return /up|louder|glosniej|increase|raise/.test(s) ? 'up' : /\d+/.test(s) ? 'set' : 'down';
  return null;
}, async (op, agent) => {
  const t = player.track;
  if (op === 'what') { agent.say(t && player.playing ? `Now playing **${t.title}** by ${albumById(t.album).artist} — from *${albumById(t.album).title}* (${albumById(t.album).genre}, ${t.bpm} bpm).` : t ? `Paused on **${t.title}**.` : 'Nothing is playing.'); agent.chips(t ? ['Next song', player.playing ? 'Pause' : 'Resume'] : ['Play something ambient']); return; }
  if (op === 'up' || op === 'down' || op === 'set') {
    const prev = player.prefs.volume;
    const v = op === 'set' ? Math.max(0, Math.min(100, +/\d+/.exec(agent.text)[0])) : Math.max(0, Math.min(100, prev + (op === 'up' ? 15 : -15)));
    await agent.step('Setting the volume…', () => player.setPref('volume', v), { done: `Volume ${v}%`, undo: () => player.setPref('volume', prev), icon: 'volume' });
    return;
  }
  if (!t && op !== 'resume') { agent.say('Nothing is playing right now.'); agent.chips(['Play some lo-fi', 'Play something ambient']); return; }
  if (op === 'pause') { if (!player.playing) { agent.say('The music is already paused.'); return; } await agent.step('Pausing the music…', () => player.pause(), { done: 'Paused', undo: () => player.play(), icon: 'pause' }); agent.say(lead(agent, `Paused **${t.title}**.`)); return; }
  if (op === 'resume') { await agent.step('Resuming…', () => player.play(), { done: () => `Playing ${player.track?.title || 'music'}`, undo: () => player.pause(), icon: 'play' }); return; }
  if (op === 'next') { await agent.step('Skipping…', () => { if (!player.playing) player.play(); player.next(true); }, { done: () => `Now: ${player.track?.title}`, icon: 'skip-forward' }); agent.say(`Now playing **${player.track?.title}**.`); return; }
  await agent.step('Going back…', () => player.prev(), { done: () => `Now: ${player.track?.title}`, icon: 'skip-back' });
});
def('play', s => {
  const m = /^(?:please\s+)?(?:can you\s+)?(?:play|put on|start playing|queue|zagraj|wlacz|pusc|odtworz)\b\s*(.*)$/.exec(s) || /\b(?:i want to hear|i'?d like to hear|listen to|posluchac)\s+(.*)$/.exec(s);
  if (!m) return null;
  return { q: m[1].replace(/^(me\s+)?(some|something|a little|a bit of|the|my|a|an|troche|cos)\s+/, '').replace(/\s+(music|songs?|album|playlist|please|muzyk\w*)$/, '').replace(/\s+(music|songs?|album|playlist)$/, '').trim() };
}, async ({ q }, agent) => {
  const n = norm(q);
  let col = null, track = null;
  if (n) {
    track = TRACKS.find(t => norm(t.title) === n) || TRACKS.find(t => n.length > 3 && norm(t.title).includes(n));
    if (track) col = track.album;
    if (!col) col = ALBUMS.find(a => norm(a.title) === n || (n.length > 3 && norm(a.title).includes(n)) || norm(a.artist) === n || (n.length > 3 && norm(a.artist).includes(n)) || norm(a.genre) === n)?.id;
    if (!col) col = PLAYLISTS.find(p => norm(p.title).includes(n) || (n.length > 3 && n.includes(norm(p.title))))?.id;
    if (!col) col = GENRE.find(([re]) => re.test(n))?.[1];
  }
  const generic = !n || /^(music|something|anything|songs?|muzyk\w*|cos)$/.test(n);
  if (!col && !generic) {
    agent.say(`I couldn’t find “${q}” in your library. You have ${ALBUMS.map(a => `*${a.title}* (${a.genre})`).join(', ')}.`);
    agent.chips(ALBUMS.slice(0, 4).map(a => ({ label: `Play ${a.genre}`, ask: `play ${a.genre}` })));
    return;
  }
  if (!col) { if (player.track && !player.playing) col = null; else col = pick([...ALBUMS.map(a => a.id), ...PLAYLISTS.map(p => p.id)]); }
  const prev = { playing: player.playing };
  await agent.step(col ? `Starting ${track ? `“${track.title}”` : (ALBUMS.find(a => a.id === col)?.title || PLAYLISTS.find(p => p.id === col)?.title)}…` : 'Resuming…', () => (col ? player.playCollection(col, track?.id) : player.play()), {
    done: () => `Playing ${player.track?.title || 'music'}`, icon: 'music', undo: () => { if (prev.playing) return; player.pause(); },
  });
  const t = player.track;
  const a = t && albumById(t.album);
  agent.say(lead(agent, t ? `Playing **${t.title}** by ${a.artist} — ${t.sound.toLowerCase()}.` : 'Playing.'));
  agent.chips(['Next song', 'Pause', { label: 'Open Music', ask: 'open music' }]);
});

// --- web --------------------------------------------------------------------------
def('websearch', (s, raw) => {
  let m = /^(?:please\s+)?(?:can you\s+)?(?:search|google|bing|look up|lookup|find|szukaj|wyszukaj|znajdz)\s+(?:the\s+)?(?:web|internet|online|wikipedia|w internecie|w sieci)\s+(?:for\s+)?(.+)$/d.exec(s)
    || /^(?:please\s+)?(?:search|look up|find|szukaj|wyszukaj)\s+(?:for\s+)?(.+?)\s+(?:on|in)\s+(?:the\s+)?(?:web|internet|wikipedia|google|online)$|^(?:szukaj|wyszukaj)\s+(.+?)\s+w (?:internecie|sieci)$/d.exec(s)
    || /^(?:please\s+)?(?:google|wikipedia|wiki|look up|lookup)\s+(.+)$/d.exec(s)
    || /^(?:who (?:is|was|were)|tell me about|what (?:is|are|was) (?:a|an|the)|kim (?:jest|byl))\s+(.+?)\??$/d.exec(s);
  if (!m) return null;
  const i = m[1] != null ? 1 : 2;
  const q = trimQ(cut(m, raw, i));
  if (/^who/.test(s) && findContact(q)) return null;
  return q || null;
}, async (q, agent) => {
  const url = 'https://en.wikipedia.org/w/index.php?search=' + encodeURIComponent(q);
  const w = await agent.step(`Searching the web for “${q}”…`, () => wm.open('browser', { url }), { done: `Searched “${q}”`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'browser' });
  agent.setLast(w);
  agent.say(lead(agent, `I opened a search for **${esc(q)}** in the browser.`));
});
def('openurl', s => { const m = /^(?:please\s+)?(?:open|go to|visit|browse to|navigate to|load|otworz|wejdz na)\s+((?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?)$/.exec(s); return m ? m[1] : null; }, async (u, agent) => {
  const url = /^https?:/.test(u) ? u : 'https://' + u;
  const w = await agent.step(`Opening ${u}…`, () => wm.open('browser', { url }), { done: `Opened ${u}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'browser' });
  agent.setLast(w);
});

// --- writing: notes & documents ------------------------------------------------------
function parseNote(s, raw) {
  let m = /^(?:please\s+)?(?:can you\s+)?(?:write|take|make|create|add|jot(?: down)?|start|new|leave)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:quick\s+|short\s+)?(?:note|memo|reminder note)\b\s*(.*)$/d.exec(s)
    || /^(?:note|note down|jot down|zanotuj|notatka|utworz notatke|napisz notatke|dodaj notatke|nowa notatka)\b\s*(.*)$/d.exec(s)
    || /^(?:remember|zapamietaj)\s+(?:that\s+|ze\s+)?(.+)$/d.exec(s);
  if (!m) return null;
  const rest = cut(m, raw, 1).trim(), r = norm(rest);
  let title = '', body = '';
  let x;
  if (!rest) return { title: '', body: '' };
  if ((x = /^(?:called|named|titled|title|o nazwie|pod tytulem)\s+["“]?(.+?)["”]?\s*(?::|\bwith\b|\bsaying\b|\bthat says\b|\bcontaining\b|\bz\b)\s*(.*)$/d.exec(r))) { title = cut(x, rest, 1); body = cut(x, rest, 2); }
  else if ((x = /^(?:called|named|titled|o nazwie)\s+["“]?(.+?)["”]?$/d.exec(r))) title = cut(x, rest, 1);
  else if ((x = /^(?:about|on|for|o)\s+(.+?)\s*(?::|\bwith\b|\bsaying\b)\s*(.+)$/d.exec(r))) { title = cut(x, rest, 1); body = cut(x, rest, 2); }
  else if ((x = /^(?:about|on|for|o)\s+(.+)$/d.exec(r))) title = cut(x, rest, 1);
  else if ((x = /^(?:that says|saying|that|with|with the text|:|-|,)\s*(.+)$/d.exec(r))) body = cut(x, rest, 1);
  else if ((x = /^([^:]{1,40}):\s*(.+)$/d.exec(r))) { title = cut(x, rest, 1); body = cut(x, rest, 2); }
  else body = rest;
  title = trimQ(title); body = body.trim().replace(/^["“]|["”]$/g, '');
  // lists: "milk, eggs and bread"
  const items = body.split(/\s*,\s*|\s+and\s+|\s+i\s+/).filter(Boolean);
  const listy = /grocer|shopping|to-?do|todo|list|packing|zakupy|lista/i.test(title) || (body.includes(',') && items.length >= 3 && items.every(t => t.length < 40));
  if (body && listy && /,|\band\b|\bi\b/.test(body)) body = body.split(/\s*,\s*|\s+and\s+|\s+i\s+/).map(t => t.trim()).filter(Boolean).map(t => (/to-?do|todo/i.test(title) ? '[ ] ' : '- ') + t).join('\n');
  if (!title) { const first = body.split('\n')[0]; title = first.length <= 48 ? first : first.split(/\s+/).slice(0, 6).join(' ') + '…'; if (first.length <= 48) body = body.split('\n').slice(1).join('\n'); }
  return { title: cap(title.replace(/^[-[\] ]+/, '')), body: body ? cap(body) : '' };
}
def('note', (s, raw) => parseNote(s, raw), async (n, agent) => {
  vfs.ensureNotes();
  const title = n.title || 'New Note';
  const content = n.title ? title + (n.body ? '\n' + n.body : '\n') : n.body;
  const fname = title.replace(/[/\\:]/g, '-').replace(/…$/, '').slice(0, 40).trim() + '.txt';
  const node = await agent.step(`Creating note “${title}”…`, () => vfs.create('notes', fname, { kind: 'text', content, meta: { note: true } }), {
    done: `Created note “${title}”`, icon: 'notes', target: x => ({ node: x.id }),
    undo: x => { wm.list().filter(w => w.appId === 'notes' && w.inst.id === x.id).forEach(w => wm.close(w.id)); vfs.remove(x.id); },
  });
  const w = await agent.step('Opening Notes…', () => wm.open('notes', { id: node.id }), { done: 'Opened in Notes', target: x => ({ win: x.id }), icon: 'notes' });
  agent.setLast(w);
  agent.say(lead(agent, `Your note **${esc(title)}** is saved in Notes${n.body ? ` with ${n.body.split('\n').length > 1 ? plural(n.body.split('\n').length, 'item') : 'your text'}` : ''}.`));
});
function parseDoc(s, raw) {
  const m = /^(?:please\s+)?(?:can you\s+)?(?:write|create|make|draft|start|compose|prepare|new|napisz|utworz|stworz)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:short\s+|quick\s+|simple\s+|little\s+)?(document|doc|letter|essay|report|memo|blog post|article|poem|story|outline|plan|agenda|text file|dokument|list)\b\s*(.*)$/d.exec(s);
  if (!m) return null;
  if (m[1] === 'list' && !/^(called|named|titled|about|for|of)\b/.test(m[2])) return null;
  const kind = { doc: 'doc', document: 'doc', dokument: 'doc', 'blog post': 'article', 'text file': 'text' }[m[1]] || m[1];
  const rest = cut(m, raw, 2), r = norm(rest);
  let title = '', topic = '', body = '', to = null, x;
  if ((x = /^(?:to|for|do)\s+(\w+)\b\s*(.*)$/d.exec(r)) && kind === 'letter' && findContact(x[1])) { to = findContact(x[1]); rest.slice(0); }
  const r2 = to ? norm(cut(x, rest, 2)) : r, rest2 = to ? cut(x, rest, 2) : rest;
  if ((x = /(?:^|\s)(?:called|named|titled|o nazwie|pod tytulem)\s+["“]?(.+?)["”]?(?=\s+(?:about|on|regarding|with|saying|containing|o)\s|$)/d.exec(r2))) title = trimQ(cut(x, rest2, 1));
  if ((x = /(?:^|\s)(?:about|on|regarding|o)\s+(.+?)(?=\s+(?:with|saying|containing|called|named)\s|$)/d.exec(r2))) topic = trimQ(cut(x, rest2, 1));
  if ((x = /(?:^|\s)(?:with the text|with|saying|that says|containing|z trescia)\s*:?\s+(.+)$/d.exec(r2))) body = trimQ(cut(x, rest2, 1));
  if (!title && !topic && !body && rest2.trim()) topic = trimQ(rest2.replace(/^:\s*/, ''));
  if (to && !title) title = `Letter to ${to.name.split(' ')[0]}${topic ? ' — ' + topic : ''}`;
  return { kind, title: cap(title || topic || ({ letter: to ? `Letter to ${to.name.split(' ')[0]}` : 'Letter', poem: 'Poem', agenda: 'Agenda', plan: 'Plan', doc: 'Untitled' })[kind] || cap(kind)), topic, body, to };
}
def('document', (s, raw) => parseDoc(s, raw), async (d, agent) => {
  const plain = d.kind === 'text';
  let html = plain ? (d.body || '') : docHTML(d.kind, d.topic || (d.title !== 'Untitled' ? d.title : ''), d.body);
  if (d.to && d.kind === 'letter') html = html.replace('Dear friend,', `Dear ${d.to.name.split(' ')[0]},`);
  const name = d.title.replace(/[/\\:]/g, '-').slice(0, 48) + (plain ? '.txt' : '.doc');
  const node = await agent.step(`Writing “${d.title}”…`, () => vfs.create('documents', name, { content: html }), {
    done: `Created Documents/${name}`, icon: 'file-text', target: x => ({ node: x.id }),
    undo: x => { wm.list().filter(w => w.appId === 'editor' && w.inst.fileId === x.id).forEach(w => { w.inst.edited = false; wm.close(w.id); }); vfs.remove(x.id); },
  });
  const w = await agent.step('Opening it in Text Editor…', () => wm.open('editor', { id: node.id }), { done: 'Opened in Text Editor', target: x => ({ win: x.id }), icon: 'editor' });
  agent.setLast(w);
  const words = (stripHtml(html).match(/\S+/g) || []).length;
  agent.say(lead(agent, `I wrote a ${words}-word ${d.kind === 'doc' ? 'document' : d.kind} — **${esc(d.title)}** — and saved it in Documents. It’s a starting point; edit away.`));
  agent.chips([{ label: 'Summarise it', ask: 'summarise this' }, { label: 'Email it to Maya', ask: `email Maya about ${d.title}` }]);
});

// --- summarise / count ---------------------------------------------------------------
function resolveDoc(phrase, agent) {
  const p = stripArt(norm(phrase || '')).replace(/[?.!]+$/, '').trim();
  if (!p || /^(this|it|that|the (document|doc|file|note|email|mail|message|page|text|attachment)|this (document|doc|file|note|email|mail|message|page|text|one)|attachment|attached|dropped file|to|tego|ten dokument)$/.test(p)) {
    const att = agent.attachments();
    if (att.length) {
      const a = att[att.length - 1];
      if (a.type === 'file') { const n = vfs.get(a.id); if (n) return { title: n.name, text: nodeText(n), node: n, image: n.kind === 'image', url: n.kind === 'link' ? n.url : null }; }
      if (a.type === 'link') return { title: a.title || a.url, text: '', url: a.url };
      if (a.type === 'text') return { title: 'the dropped text', text: a.text };
    }
    const w = agent.lastWin() || agent.ctxWin();
    const d = docOfWindow(w);
    if (d) return d;
    return null;
  }
  if (/^(my )?(inbox|mail|e-?mails?)$/.test(p)) {
    const ms = mail.data.messages.filter(x => x.box === 'inbox').sort((a, b) => b.date - a.date).slice(0, 8);
    return { title: 'your inbox', text: ms.map(x => `${x.from.name} wrote about ${x.subject}. ${x.body.split('\n').find(l => l.length > 30) || ''}`).join('\n'), inbox: ms };
  }
  const n = findNode(phrase, { dir: false });
  if (n) return { title: n.name, text: nodeText(n), node: n, image: n.kind === 'image', url: n.kind === 'link' ? n.url : null };
  const ms = mail.data.messages.find(x => norm(x.subject).includes(p));
  if (ms) return { title: ms.subject, text: ms.body, mail: ms };
  return null;
}
def('summarize', (s, raw) => { const m = /\b(?:summari[sz]e|summary of|give me (?:a |the )?summary of|tl;?dr|sum up|recap|digest|podsumuj|streszcz\w*|streść)\b\s*(?:of\s+)?(.*)$/d.exec(s) || /^(?:what(?:'s| is) (?:this|it|that|the (?:document|email|file)) about)(.*)$/d.exec(s); return m ? { q: trimQ(cut(m, raw, 1)) } : null; }, async ({ q }, agent) => {
  const d = resolveDoc(q, agent);
  if (!d) { agent.say(q ? `I couldn’t find “${q}”. Drop the file on this chat, or open it first.` : 'Summarise what? Drop a file or link on this chat, or open a document and ask again.'); agent.chips(['Summarise Welcome.doc', 'Summarise my inbox']); return; }
  if (d.image) { agent.say(`**${esc(d.title)}** is a picture — ${vfs.imageSize(d.node).w}×${vfs.imageSize(d.node).h}. I can’t see images, but I can open it for you.`); agent.chips([{ label: 'Open it', ask: `open ${d.title}` }]); return; }
  if (d.url && !d.text) {
    let host = d.url; try { const u = new URL(d.url); host = u.hostname.replace(/^www\./, ''); const t = decodeURIComponent(u.pathname.split('/').pop() || '').replace(/_/g, ' '); if (t) host += ` — “${t}”`; } catch { /* keep */ }
    agent.say(`That’s a web page (${esc(host)}). I work offline, so I can’t read it — but I can open it next to this chat.`);
    agent.chips([{ label: 'Open the link', ask: `open ${d.url.replace(/^https?:\/\//, '')}` }]);
    return;
  }
  await agent.step(`Reading ${d.title}…`, () => new Promise(r => setTimeout(r, 250)), { done: `Read ${d.title}`, icon: 'file-text' });
  if (d.inbox) {
    agent.say(`Your inbox at a glance:\n\n` + d.inbox.slice(0, 5).map(x => `• **${esc(x.from.name.split(' ')[0])}** — ${esc(x.subject)}${x.read ? '' : ' (unread)'}`).join('\n') + `\n\nThe most pressing: ${esc(d.inbox.find(x => !x.read)?.subject || d.inbox[0].subject)}.`);
    return;
  }
  const text = d.selection || d.text;
  const sm = summarize(text, d.title);
  if (sm.words < 12) { agent.say(`**${esc(d.title)}** is very short (${plural(sm.words, 'word')}): “${esc(text.trim().slice(0, 160))}”`); return; }
  agent.say(`**${esc(d.selection ? 'Your selection' : sm.head)}**${d.from ? ` — from ${esc(d.from)}` : ''} · ${plural(sm.words, 'word')}, about ${sm.minutes} min to read.\n\n` + sm.bullets.map(b => `• ${esc(b.length > 180 ? b.slice(0, 177) + '…' : b)}`).join('\n') + (sm.keys.length ? `\n\nKey topics: ${sm.keys.slice(0, 4).join(', ')}.` : ''));
  agent.chips([{ label: 'Save summary as a note', ask: `write a note called Summary of ${d.title.replace(/\.[a-z]+$/, '')}: ${sm.bullets.join(' ').slice(0, 300)}` }]);
});
def('wordcount', (s, raw) => { const m = /\b(?:how many (?:words|characters|chars)|word count|count (?:the )?words|ile (?:jest )?slow)\b\s*(?:are\s+|is\s+)?(?:there\s+)?(?:in|of|does|w)?\s*(.*?)(?:\s+(?:have|has|contain|ma))?$/d.exec(s); return m ? { q: trimQ(cut(m, raw, 1)) } : null; }, (m, agent) => {
  const d = resolveDoc(m.q, agent);
  if (!d || d.image) { agent.say('Which document? Open it or drop it on this chat.'); return; }
  const t = d.selection || d.text || '';
  const words = (t.match(/\S+/g) || []).length;
  const paras = t.split(/\n\s*\n|\n/).filter(x => x.trim()).length;
  agent.say(`**${esc(d.title)}**: ${plural(words, 'word')}, ${plural(t.length, 'character')}, ${plural(paras, 'paragraph')} — about ${Math.max(1, Math.round(words / 220))} min to read.`);
});

// --- files -------------------------------------------------------------------------
function parentFrom(phrase, agent) {
  if (phrase) { const n = findNode(phrase, { dir: true }); if (n) return n; return null; }
  const w = agent.ctxWin();
  if (w?.appId === 'files' && vfs.get(w.inst.folder)) return vfs.get(w.inst.folder);
  return vfs.get('documents') || vfs.root();
}
def('mkdir', (s, raw) => { const m = /^(?:please\s+)?(?:can you\s+)?(?:create|make|add|new|utworz|stworz|zrob)\s+(?:a\s+|me\s+a\s+)?(?:new\s+)?(?:folder|directory|katalog|folder)\b\s*(?:called|named|titled|o nazwie)?\s*["“]?(.*?)["”]?(?:\s+(?:in|inside|under|within|w)\s+(?:the\s+|my\s+)?(.+?))?(?:\s+folder)?$/d.exec(s); return m ? { name: trimQ(cut(m, raw, 1)) || 'New Folder', where: m[2] ? cut(m, raw, 2) : '' } : null; }, async (m, agent) => {
  const parent = parentFrom(m.where, agent);
  if (!parent) { agent.say(`I couldn’t find a folder called “${m.where}”.`); return; }
  const n = await agent.step(`Creating folder “${m.name}” in ${parent.name}…`, () => vfs.mkdir(parent.id, cap(m.name)), { done: `Created ${vfs.pathOf(parent.id).replace(/^\/$/, '/Home')}/${cap(m.name)}`.replace('//', '/'), undo: x => vfs.remove(x.id), target: x => ({ node: x.id }), icon: 'folder-plus' });
  agent.say(lead(agent, `Folder **${esc(n.name)}** is ready in ${esc(parent.name)}.`));
  agent.chips([{ label: 'Show it', ask: `open ${n.name}` }]);
});
def('mkfile', (s, raw) => { const m = /^(?:please\s+)?(?:create|make|add|new|utworz)\s+(?:a\s+)?(?:new\s+)?(?:empty\s+)?(?:text\s+)?(?:file|plik)\b\s*(?:called|named|o nazwie)?\s*["“]?(.*?)["”]?(?:\s+(?:in|inside|w)\s+(?:the\s+|my\s+)?(.+?))?(?:\s+(?:with|containing|saying|that says|z)\s+(?:the\s+)?(?:text\s+)?(.+))?$/d.exec(s); return m ? { name: trimQ(cut(m, raw, 1)) || 'Untitled.txt', where: m[2] ? cut(m, raw, 2) : '', text: m[3] ? trimQ(cut(m, raw, 3)) : '' } : null; }, async (m, agent) => {
  const parent = parentFrom(m.where, agent);
  if (!parent) { agent.say(`I couldn’t find a folder called “${m.where}”.`); return; }
  const name = /\.[a-z0-9]{1,5}$/i.test(m.name) ? m.name : m.name + '.txt';
  const n = await agent.step(`Creating ${name} in ${parent.name}…`, () => vfs.create(parent.id, name, { content: /\.doc$/i.test(name) ? `<p>${m.text}</p>` : m.text }), { done: `Created ${parent.name}/${name}`, undo: x => vfs.remove(x.id), target: x => ({ node: x.id }), icon: 'file-plus' });
  const w = await agent.step('Opening it…', () => wm.openNode(n), { done: `Opened ${n.name}`, target: x => ({ win: x.id }), icon: 'editor' });
  agent.setLast(w);
  agent.say(lead(agent, `Created **${esc(n.name)}** in ${esc(parent.name)}.`));
});
def('rename', (s, raw) => { const m = /^(?:please\s+)?(?:rename|zmien nazwe)\s+(?:the\s+)?(?:file\s+|folder\s+|note\s+|document\s+|pliku\s+)?["“]?(.+?)["”]?\s+(?:to|as|into|na)\s+["“]?(.+?)["”]?$/d.exec(s); return m ? { from: cut(m, raw, 1), to: trimQ(cut(m, raw, 2)) } : null; }, async (m, agent) => {
  let n = /^(this|it|that)( file| document| note)?$/i.test(m.from) ? (docOfWindow(agent.lastWin() || agent.ctxWin())?.node || null) : findNode(m.from);
  if (!n) { agent.say(`I couldn’t find “${m.from}”.`); return; }
  const ext = /\.[a-z0-9]{1,5}$/i.exec(n.name)?.[0] || '';
  const to = ext && !/\.[a-z0-9]{1,5}$/i.test(m.to) ? m.to + ext : m.to;
  const old = n.name;
  await agent.step(`Renaming “${old}”…`, () => vfs.rename(n.id, to), { done: () => `${old} → ${vfs.get(n.id)?.name}`, undo: () => vfs.rename(n.id, old), target: () => ({ node: n.id }), icon: 'pencil' });
  agent.say(lead(agent, `Renamed to **${esc(vfs.get(n.id)?.name || to)}**.`));
});
def('move', (s, raw) => { const m = /^(?:please\s+)?(?:move|put|file|przenies)\s+(?:the\s+)?(?:file\s+|folder\s+|note\s+)?["“]?(.+?)["”]?\s+(?:to|into|in|inside|under|do)\s+(?:the\s+|my\s+)?["“]?(.+?)["”]?(?:\s+folder)?$/d.exec(s); return m && !ZONE[m[2]] ? { what: cut(m, raw, 1), dest: cut(m, raw, 2) } : null; }, async (m, agent) => {
  const n = /^(this|it|that)( file)?$/i.test(m.what) ? docOfWindow(agent.lastWin() || agent.ctxWin())?.node : findNode(m.what);
  const d = findNode(m.dest, { dir: true });
  if (!n) { agent.say(`I couldn’t find “${m.what}”.`); return; }
  if (!d) { agent.say(`There’s no folder called “${m.dest}”. Shall I create it?`); agent.chips([{ label: `Create folder ${cap(trimQ(m.dest))}`, ask: `create a folder called ${cap(trimQ(m.dest))}` }]); return; }
  const from = n.parent;
  const ok = await agent.step(`Moving ${n.name} to ${d.name}…`, () => vfs.move(n.id, d.id), { done: `Moved ${n.name} → ${d.name}`, undo: () => vfs.move(n.id, from), target: () => ({ node: d.id }), icon: 'folder' });
  agent.say(ok ? lead(agent, `**${esc(n.name)}** is now in ${esc(d.name)}.`) : `${n.name} is already there (or can’t go inside itself).`);
});
def('delete', (s, raw) => { const m = /^(?:please\s+)?(?:delete|remove|trash|erase|bin|throw away|usun|skasuj)\s+(?:the\s+|my\s+)?(?:file\s+|folder\s+|note\s+|document\s+|plik\s+|notatke\s+)?["“]?(.+?)["”]?(?:\s+(?:file|folder|note))?$/d.exec(s); return m ? cut(m, raw, 1) : null; }, async (phrase, agent) => {
  const n = /^(this|it|that)( file| document| note)?$/i.test(phrase) ? docOfWindow(agent.lastWin() || agent.ctxWin())?.node : findNode(phrase);
  if (!n || ['root', 'documents', 'downloads', 'pictures', 'notes'].includes(n.id)) { agent.say(n ? `I’d rather not delete your ${n.name} folder.` : `I couldn’t find “${phrase}” in your files.`); return; }
  const kids = n.type === 'dir' ? vfs.all().filter(x => vfs.isAncestor(n.id, x.id) && x.id !== n.id).length : 0;
  if (!(await agent.confirm({ title: `Delete “${n.name}”?`, message: n.type === 'dir' ? `The folder and ${plural(kids, 'item')} inside will be deleted.` : vfs.pathOf(n.id), ok: 'Delete', danger: true }))) { agent.say('Okay, I kept it.'); return; }
  const snap = snapshotNode(n);
  const name = n.name;
  await agent.step(`Deleting ${name}…`, () => { wm.list().filter(w => w.inst?.fileId === n.id || (w.appId === 'notes' && w.inst.id === n.id) || (w.appId === 'viewer' && w.inst.id === n.id)).forEach(w => { if (w.inst.edited != null) w.inst.edited = false; wm.close(w.id); }); vfs.remove(n.id); }, { done: `Deleted ${name}`, undo: () => restoreNode(snap), icon: 'trash' });
  agent.say(lead(agent, `**${esc(name)}** is gone. Use Undo if that was a mistake.`));
});
def('listdir', (s, raw) => { const m = /\b(?:what(?:'s| is| do i have)?|whats|show me what'?s|list(?: the)?(?: files| contents)?|show(?: me)?(?: the)? (?:files|contents)|ls|co jest|co mam)\s+(?:in|inside|of|w)\s+(?:my\s+|the\s+)?(.+?)(?:\s+(?:folder|directory|katalogu|folderze))?\??$/d.exec(s) || /^ls\s+(.+)$/d.exec(s); return m ? findNode(cut(m, raw, 1), { dir: true }) || (findNode(cut(m, raw, 1)) ? null : { missing: cut(m, raw, 1) }) : null; }, (n, agent) => {
  if (n.missing) { agent.say(`I couldn’t find a folder called “${esc(trimQ(n.missing))}”.`); agent.chips(['What’s in my Documents?', 'What’s in Downloads?']); return; }
  const kids = vfs.sorted(n.id);
  if (!kids.length) { agent.say(`**${esc(n.name)}** is empty.`); return; }
  agent.say(`**${esc(n.id === 'root' ? 'Home' : n.name)}** has ${plural(kids.length, 'item')}:\n\n` + kids.slice(0, 12).map(k => `• ${nodeIcon(k)} ${esc(k.meta?.note ? noteTitleOf(k) : k.name)}${k.type === 'dir' ? ` — ${plural(vfs.children(k.id).length, 'item')}` : ''}`).join('\n') + (kids.length > 12 ? `\n• …and ${kids.length - 12} more` : ''));
  agent.chips([{ label: `Open ${n.id === 'root' ? 'Home' : n.name}`, ask: `open ${n.id === 'root' ? 'home folder' : n.name}` }, ...kids.filter(k => k.type !== 'dir').slice(0, 2).map(k => ({ label: `Summarise ${k.name}`, ask: `summarise ${k.name}` }))]);
});
def('find', (s, raw) => { const m = /^(?:please\s+)?(?:find|search(?: for)?|look for|locate|where(?:'s| is| are)|wheres|szukaj|znajdz|gdzie jest)\s+(?:my\s+|the\s+|all\s+)?(?:files?|documents?|docs|notes?|pliki?)?\s*(?:about|containing|with|named|called|for|mentioning|that mention|o|z)?\s*["“]?(.+?)["”]?(?:\s+(?:in|among) (?:my )?files)?\??$/d.exec(s); return m && m[1].trim() ? trimQ(cut(m, raw, 1)) : null; }, (q, agent) => {
  const p = norm(q);
  const hits = vfs.all().filter(n => norm(n.name).includes(p) || (n.type !== 'dir' && norm(nodeText(n)).includes(p))).slice(0, 8);
  if (!hits.length) { agent.say(`Nothing in your files mentions “${esc(q)}”.`); agent.chips([{ label: `Search the web for ${q}`, ask: `search the web for ${q}` }]); return; }
  agent.say(`Found ${plural(hits.length, 'match')}${hits.length === 8 ? ' (showing the first 8)' : ''} for “${esc(q)}”:\n\n` + hits.map(n => `• ${nodeIcon(n)} **${esc(n.meta?.note ? noteTitleOf(n) : n.name)}** — ${esc(vfs.pathOf(n.parent) === '/' ? 'Home' : vfs.pathOf(n.parent).slice(1))}${norm(n.name).includes(p) ? '' : ' (in the text)'}`).join('\n'));
  agent.chips(hits.slice(0, 3).map(n => ({ label: `Open ${n.meta?.note ? noteTitleOf(n) : n.name}`, ask: `open ${n.name}` })));
});

// --- settings & open (generic, late) -----------------------------------------------------
def('settings', s => { const m = /^(?:open|show)\s+(?:the\s+)?(appearance|wallpaper|desktop picture|layout|hot corners|corners|storage)\s+settings$|^(?:open|show)\s+settings\s+(?:for\s+)?(appearance|wallpaper|layout|hot corners|corners|storage)$/.exec(s); return m ? (m[1] || m[2]) : null; }, async (sec, agent) => {
  const id = /wall|picture/.test(sec) ? 'wallpaper' : /layout/.test(sec) ? 'layout' : /corner/.test(sec) ? 'corners' : /storage/.test(sec) ? 'data' : 'appearance';
  const w = await agent.step('Opening Settings…', () => wm.open('settings', { section: id }), { done: `Opened Settings › ${cap(sec)}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'settings' });
  agent.setLast(w);
});
def('open', (s, raw) => {
  const m = /^(?:please\s+)?(?:can you\s+|could you\s+)?(?:open|launch|start|run|show(?: me)?|bring up|fire up|pull up|go to|switch to|otworz|uruchom|pokaz|wlacz)\s+(?:up\s+)?(.+?)(?:\s+(?:for me|please))?$/d.exec(s);
  if (!m) return null;
  const all = cut(m, raw, 1);
  const parts = all.split(/\s*(?:,|\band\b|&|\+|\boraz\b|\si\s)\s*/i).map(x => x.trim()).filter(Boolean);
  return { parts, fresh: /\bnew\b/.test(s) };
}, async ({ parts, fresh }, agent) => {
  const opened = [];
  for (let p of parts) {
    const np = norm(p).replace(/^(a\s+)?new\s+/, '').replace(/\s+(window|app)$/, '').trim();
    p = p.replace(/^(a\s+)?new\s+/i, '');
    const appId = findApp(np);
    if (appId === 'assistant') { if (fresh) { agent.newChat(); opened.push('a new chat'); } else agent.say('I’m right here! 👋'); continue; }
    if (appId && !(FOLDER_WORDS[stripArt(np)] && appId !== 'notes')) {
      const params = appId === 'files' ? { id: 'root' } : appId === 'notes' && fresh ? { new: true } : appId === 'mail' && fresh ? { compose: {} } : {};
      const w = await openApp(agent, appId, params, { reuse: !fresh });
      agent.setLast(w); opened.push(appName(appId));
      continue;
    }
    const c = /^(?:contact|card)\s+(.+)$/.exec(np) ? findContact(/^(?:contact|card)\s+(.+)$/.exec(np)[1]) : null;
    if (c) { const w = await agent.step(`Opening ${c.name}…`, () => wm.open('contacts', { id: c.id }), { done: `Opened ${c.name}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'contacts' }); agent.setLast(w); opened.push(c.name); continue; }
    const n = findNode(p);
    if (n) {
      const ex = wm.list().find(w => (w.appId === 'files' && w.inst.folder === n.id) || w.inst?.fileId === n.id || ((w.appId === 'notes' || w.appId === 'viewer') && w.inst.id === n.id));
      if (ex && !fresh) { wm.focus(ex.id); agent.setLast(ex); opened.push(n.name); continue; }
      const w = await agent.step(`Opening ${n.id === 'root' ? 'Home' : n.name}…`, () => (n.type === 'dir' ? wm.open('files', { id: n.id }) : wm.openNode(n)), { done: `Opened ${n.id === 'root' ? 'Home' : n.name}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: n.type === 'dir' ? 'folder' : 'file' });
      agent.setLast(w); opened.push(n.name);
      continue;
    }
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(p)) {
      const w = await agent.step(`Opening ${p}…`, () => wm.open('browser', { url: 'https://' + p }), { done: `Opened ${p}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'browser' });
      agent.setLast(w); opened.push(p); continue;
    }
    agent.say(`I couldn’t find an app or file called “${esc(p)}”.`);
    agent.chips([{ label: `Search files for ${p}`, ask: `find ${p}` }, { label: `Search the web for ${p}`, ask: `search the web for ${p}` }]);
  }
  if (opened.length > 1) agent.say(lead(agent, `Opened ${opened.join(' and ')}.`));
  else if (opened.length === 1) agent.say(lead(agent, `${opened[0]} is open.`));
});

// ---------------------------------------------------------------------------- fallback
function fallback(s, raw, agent) {
  const words = s.split(/\s+/);
  const appHit = words.map(w => findApp(w)).find(Boolean);
  const nodeHit = s.length > 3 ? findNode(raw) : null;
  if (nodeHit && nodeHit.id !== 'root') {
    agent.say(`Did you mean **${esc(nodeHit.name)}**? I can open or summarise it.`);
    agent.chips([{ label: `Open ${nodeHit.name}`, ask: `open ${nodeHit.name}` }, { label: `Summarise ${nodeHit.name}`, ask: `summarise ${nodeHit.name}` }]);
    return;
  }
  if (/\?$/.test(raw.trim()) || /^(what|who|why|how|when|where|is|are|can|does|do)\b/.test(s)) {
    agent.say(`${tone(agent, 'hmm')} I work offline, so I can’t answer general questions — but I can look it up for you.`);
    agent.chips([{ label: 'Search the web', ask: `search the web for ${raw.replace(/\?+$/, '')}` }, 'What can you do?']);
    return;
  }
  agent.say(`${tone(agent, 'hmm')} Try asking me to open an app, write a note, add an event, play music or change the wallpaper.`);
  agent.chips([...(appHit && appHit !== 'assistant' ? [{ label: `Open ${appName(appHit)}`, ask: `open ${appName(appHit)}` }] : []), 'What can you do?', 'Write a note: call the bank', 'Play some lo-fi']);
}

// ---------------------------------------------------------------------------- entry point
const CONSUME = /^(?:please\s+)?(?:can you\s+)?(?:write|take|jot|note|remember|e-?mail|mail|message|text|tell|ask|send|draft|compose|remind|search|google|look up|find|napisz|wyslij|zanotuj|przypomnij|szukaj|summari[sz]e|add|schedule|book|create a (?:document|letter|note|file)|rename|move)\b/;
const VERB = '(?:open|launch|start|close|quit|minimi[sz]e|maximi[sz]e|hide|show|play|pause|stop|resume|skip|next|create|make|add|schedule|set|change|switch|turn|use|send|email|e-mail|message|text|tell|write|take|jot|draft|compose|search|google|look|find|rename|move|delete|remove|summari[sz]e|count|calculate|remind|colou?r|paint|tile|arrange|put|snap|go|undo|what|list|otworz|zamknij|zagraj|wlacz|napisz|wyslij|przypomnij|policz|zanotuj|szukaj|ustaw|zmien|usun|then)';
/** Split "open notes and then play some jazz" into clauses (keeping clause text whole for writing intents). */
export function clauses(raw) {
  const s = norm(raw);
  if (CONSUME.test(s)) {
    // only split off a trailing "… and then <verb> …" / "; …"
    const m = new RegExp(`\\s*(?:;|,?\\s+and then\\s+|,?\\s+then\\s+|,?\\s+a potem\\s+)(?=${VERB}\\b)`).exec(s);
    if (m) return [raw.slice(0, m.index), ...clauses(raw.slice(m.index + m[0].length))].filter(x => x.trim());
    return [raw];
  }
  const re = new RegExp(`\\s*(?:;|\\.\\s+|,?\\s+and then\\s+|,?\\s+then\\s+|,?\\s+a potem\\s+|,?\\s+potem\\s+|,\\s*(?=${VERB}\\b)|\\s+and\\s+(?=${VERB}\\b)|\\s+i\\s+(?=${VERB}\\b))`, 'g');
  const out = [];
  let last = 0, m;
  while ((m = re.exec(s))) { out.push(raw.slice(last, m.index)); last = m.index + m[0].length; }
  out.push(raw.slice(last));
  return out.map(x => x.trim()).filter(Boolean);
}

/** Understand and carry out one message. */
export async function handle(raw, agent) {
  const parts = clauses(raw.trim().replace(/[.!]+$/, ''));
  for (const part of parts) {
    const text = part.trim().replace(/^(and|then|also|oh and|ok(ay)?|so|hey|companion|assistant)[,\s]+/i, '').replace(/^(please|pls|plz|could you|can you|would you|will you|kindly)\s+/i, '').replace(/\s+(please|pls|for me|thanks|thank you)[.!]*$/i, '').replace(/[.!]+$/, '').trim();
    const s = norm(text);
    agent.text = s;
    let hit = null;
    for (const it of I) {
      let m = null;
      try { m = it.test(s, text); } catch (e) { console.warn('[assistant] intent test failed', it.id, e); }
      if (m) { hit = [it, m]; break; }
    }
    if (!hit) { fallback(s, text, agent); continue; }
    try { await hit[0].run(hit[1], agent, s, text); }
    catch (e) { console.warn('[assistant]', hit[0].id, e); agent.say(`Something went wrong while I tried that (${e.message}).`); }
  }
}

/** Context-aware ideas for the inspector's "Try Asking" section. */
export function suggestionsFor(win) {
  const base = ['Open Mail and Calendar side by side', 'Write a note: buy oat milk, lemons and coffee', 'Add lunch with Maya tomorrow at 1pm', 'Play something ambient', `Switch to ${settings.resolvedTheme() === 'dark' ? 'light' : 'dark'} mode`, 'Remind me in 1 minute to stretch'];
  if (!win) return base;
  const by = {
    editor: ['Summarise this document', 'How many words are in this?', 'Colour this window purple', 'Email this to Maya'],
    notes: ['Summarise this note', 'Count the words in this', 'Write a note called Ideas'],
    files: ['What’s in this folder?', 'Create a folder called Ideas', 'Find files about inspector'],
    mail: ['Summarise this email', 'Do I have new mail?', 'Email Tomás saying see you Thursday'],
    calendar: ['What’s on my calendar tomorrow?', 'Add focus time on Friday at 9am for 2 hours', 'What’s coming up?'],
    music: ['What’s playing?', 'Next song', 'Play some synthwave', 'Pause'],
    messages: ['Text Maya: running 5 minutes late', 'Ask Tomás if he is free Thursday'],
    browser: ['Search the web for Xerox Star', 'Put this on the left'],
    contacts: ['What’s Maya’s phone number?', 'Email Priya about the essay'],
  }[win.appId];
  return [...(by || []), ...base].slice(0, 6);
}
