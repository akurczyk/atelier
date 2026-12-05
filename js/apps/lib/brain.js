// The Companion's "brain": a local, rule-based intent parser (no network, no model) that
// understands many phrasings (English, plus a few Polish ones) and performs real actions
// through the system and app APIs. This file is the core: text helpers, entity finders
// (apps, windows, files, people, the selection), dates, the intent registry and `handle`.
// The intents themselves live per area in ./intents/*.js and register here with
// `const def = area(priority); def(id, test(s, raw) → match, run(m, agent))` — lower
// priorities are tried first, ties in registration order.
// `s` is the normalized text (lower case, no diacritics) and `raw` the original — they have
// the same length, so regex indices (`d` flag) on `s` slice the original casing out of `raw`.
// The agent (provided by the chat window) shows steps as chips, streams the reply and
// keeps undo functions: agent.step(label, fn, { done, undo, target }), agent.say(text),
// agent.chips([...]), agent.confirm({...}), agent.ctxWin(), agent.attachments().
import { vfs } from '../../core/vfs.js';
import { wm, WINDOW_COLORS } from '../../core/wm.js';
import { apps } from '../../core/apps.js';
import { settings } from '../../core/settings.js';
import { stripHtml } from '../../core/util.js';
import { people, me } from './people.js';
import { mail } from './mailstore.js';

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
  // any other app: the shared hooks — the selected file, else the document the window shows
  const n = nodesOfWindow(w).find(x => x.type !== 'dir');
  if (n) return nodeDoc(n);
  return null;
}
const nodeDoc = n => ({ title: n.name, text: nodeText(n), node: n, image: n.kind === 'image', url: n.kind === 'link' ? n.url : null });

const tryCall = f => { try { return f() ?? null; } catch { return null; } };
/** The vfs nodes selected in a window (shared hook `selectedNodes()`), else its document (`document()`). */
export function nodesOfWindow(w) {
  const i = w?.inst;
  if (!i) return [];
  let ids = tryCall(() => i.selectedNodes?.()) || [];
  if (!ids.length && w.appId === 'files' && i.sel?.size) ids = [...i.sel];
  let nodes = ids.map(id => vfs.get(id)).filter(Boolean);
  if (!nodes.length) { const d = vfs.get(tryCall(() => i.document?.())); if (d) nodes = [d]; }
  if (!nodes.length && w.appId !== 'files') { const n = (w.appId === 'notes' || w.appId === 'viewer') ? i.node : w.appId === 'editor' ? i.node : null; if (n && vfs.get(n.id)) nodes = [vfs.get(n.id)]; }
  return nodes;
}
/** What "this" / "these" means: files attached to the message, else the selection (or document)
 *  of the window Companion acts on or looks at. */
export function targetNodes(agent) {
  const att = (agent.attachments?.() || []).filter(a => a.type === 'file').map(a => vfs.get(a.id)).filter(Boolean);
  if (att.length) return att;
  const wins = [agent.ctxWin?.(), agent.lastWin?.()].filter(Boolean);
  // a real selection wins over "the document the window shows"; the window looked at wins over the one acted on
  for (const w of wins) { const ids = tryCall(() => w.inst.selectedNodes?.()) || (w.appId === 'files' && w.inst.sel?.size ? [...w.inst.sel] : []); const ns = ids.map(id => vfs.get(id)).filter(Boolean); if (ns.length) return ns; }
  for (const w of wins) { const ns = nodesOfWindow(w); if (ns.length) return ns; }
  return [];
}
/** Words that point at the selection rather than at a named file. */
export const SEL_RE = /^(?:this|that|it|these|those|them|the selection|selection|(?:the |my )?selected(?: (?:files?|items?|photos?|pictures?|documents?|notes?))?|(?:this|that|these|those) (?:files?|items?|photos?|pictures?|images?|documents?|docs?|notes?|ones?|tasks?|songs?))$/;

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
export const nextTimerId = () => 'tm' + (++timerSeq);

// ---------------------------------------------------------------------------- helpers used by intents
async function openApp(agent, appId, params = {}, { reuse = true } = {}) {
  const ex = reuse && others(agent).filter(w => w.appId === appId).sort((a, b) => b.z - a.z)[0];
  if (ex) {
    return agent.step(`Switching to ${appName(appId)}…`, () => { wm.focus(ex.id); return ex; }, { done: `Showed ${appName(appId)}`, target: w => ({ win: w.id }), icon: appId });
  }
  return agent.step(`Opening ${appName(appId)}…`, () => wm.open(appId, params), { done: `Opened ${appName(appId)}`, undo: w => wm.close(w.id), target: w => ({ win: w.id }), icon: appId });
}
const ZONE = { left: 'left', right: 'right', 'top left': 'tl', 'top right': 'tr', 'bottom left': 'bl', 'bottom right': 'br', 'upper left': 'tl', 'upper right': 'tr', 'lower left': 'bl', 'lower right': 'br', lewo: 'left', prawo: 'right' };

function resolveDoc(phrase, agent) {
  const p = stripArt(norm(phrase || '')).replace(/[?.!]+$/, '').trim();
  // several selected files: "summarise the selected files", "count words in these"
  const q0 = norm(phrase || '').replace(/[?.!]+$/, '').trim();
  if (/^(?:the |my )?selected\b|^(?:these|those|them|the selection|selection)\b/.test(q0) && SEL_RE.test(q0)) {
    const ns = targetNodes(agent).filter(n => n.type !== 'dir');
    if (ns.length > 1) return { title: `the ${ns.length} selected files`, text: ns.map(n => `${n.name}. ${nodeText(n)}`).join('\n\n'), nodes: ns };
    if (ns.length === 1) return nodeDoc(ns[0]);
  }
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

// ---------------------------------------------------------------------------- intent registry
const I = [];
let seq = 0, sortedI = null;
/** A registrar for one priority band: `const def = area(50); def(id, test, run)`. */
export function area(prio) {
  return (id, test, run) => { I.push({ id, test, run, prio, seq: seq++ }); sortedI = null; };
}
const WHOLE = [];
/** Messages matching `re` are one intent even with "and then" inside (e.g. a routine's steps). */
export const keepWhole = re => { WHOLE.push(re); };
const intents = () => sortedI || (sortedI = [...I].sort((a, b) => a.prio - b.prio || a.seq - b.seq));
// Loaded after this module has finished evaluating, so the intent modules can import from it.
const ready = import('./intents/index.js').catch(e => console.warn('[assistant] intents failed to load', e));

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

const cleanClause = part => part.trim().replace(/^(and|then|also|oh and|ok(ay)?|so|hey|companion|assistant)[,\s]+/i, '').replace(/^(please|pls|plz|could you|can you|would you|will you|kindly)\s+/i, '').replace(/\s+(please|pls|for me|thanks|thank you)[.!]*$/i, '').replace(/[.!]+$/, '').trim();
/** The clauses of a message as separate prompts ("open notes and then play jazz" → 2). */
export const planOf = raw => clauses(String(raw || '').trim().replace(/[.!]+$/, '')).map(cleanClause).filter(Boolean);

/** Understand and carry out one message. With several clauses and an `agent.plan` hook (and the
 *  "show plan" preference on), the plan is shown as a checklist first instead of being run. */
export async function handle(raw, agent, { plan = true } = {}) {
  await ready;
  const whole = WHOLE.some(re => re.test(norm(raw.trim())));
  const parts = whole ? [raw.trim().replace(/[.!]+$/, '')] : clauses(raw.trim().replace(/[.!]+$/, ''));
  if (plan && parts.length > 1 && agent.plan && agent.prefs?.plan !== false) { agent.plan(parts.map(cleanClause).filter(Boolean)); return; }
  for (const part of parts) {
    const text = cleanClause(part);
    const s = norm(text);
    agent.text = s;
    let hit = null;
    for (const it of intents()) {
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
  const base = ['Open Mail and Calendar side by side', 'Write a note: buy oat milk, lemons and coffee', 'Add lunch with Maya tomorrow at 1pm', 'Play something ambient', `Switch to ${settings.resolvedTheme() === 'dark' ? 'light' : 'dark'} mode`, 'Every Monday tidy Downloads'];
  if (!win) return base;
  const by = {
    editor: ['Summarise this document', 'How many words are in this?', 'Colour this window purple', 'Email this to Maya'],
    notes: ['Summarise this note', 'Count the words in this', 'Write a note called Ideas'],
    files: ['Summarise the selected files', 'Tag this red', 'What’s in this folder?', 'Find red-tagged files', 'Make a smart folder of five-star photos'],
    photos: ['What’s this photo’s album?', 'Rate this photo 5 stars', 'Add this to the Lisbon album', 'Five-star photos'],
    viewer: ['What’s this photo’s album?', 'Rate this photo 5 stars', 'Tag this red'],
    tasks: ['Add a task: call Mum tomorrow', 'Show tasks due today'],
    clock: ['Start a 10 minute timer', 'Cancel timers'],
    weather: ['Show the weather in Lisbon'],
    mail: ['Summarise this email', 'Do I have new mail?', 'Email Tomás saying see you Thursday'],
    calendar: ['What’s on my calendar tomorrow?', 'Add focus time on Friday at 9am for 2 hours', 'What’s coming up?'],
    music: ['What’s playing?', 'Next song', 'Play some synthwave', 'Pause'],
    messages: ['Text Maya: running 5 minutes late', 'Ask Tomás if he is free Thursday'],
    browser: ['Search the web for Xerox Star', 'Put this on the left'],
    contacts: ['What’s Maya’s phone number?', 'Email Priya about the essay'],
  }[win.appId];
  return [...(by || []), ...base].slice(0, 6);
}

// shared with the intent modules (./intents/*.js)
export { cut, trimQ, cap, pick, plural, esc, stripArt, lead, appName, others, winLabel, FOLDER_WORDS, noteTitleOf, nodeIcon, nodeText,
  NUM_RE, UNIT_RE, num, unitMs, cutSpans, fmtDay, fmtMin, iso, COLOR_WORDS, COLOR_RE, colorOf, colorName, reword, openApp, resolveDoc, ZONE, nodeDoc };
