// Companion intents that work on file PROPERTIES (docs/vfs-api.md): finding things by their
// properties ("red-tagged files", "unread mail from Maya", "five-star photos", "files I changed
// this week"), saving such a search as a smart folder, setting properties on the selection
// ("tag this red", "rate this photo 5 stars", "add this to the Lisbon album"), questions about
// the selection ("what's this photo's album"), plus the new apps' intents (Tasks, Weather).
// Results list files as links: `[name](node:id)` — click opens, Alt-click shows in Files.
import { vfs, TAG_COLORS, isStructured } from '../../../core/vfs.js';
import { wm } from '../../../core/wm.js';
import { apps } from '../../../core/apps.js';
import { norm, cut, trimQ, cap, plural, esc, lead, findNode, findContact, parseWhen, cutSpans, fmtDay, fmtMin, iso, targetNodes, SEL_RE, area } from '../brain.js';

const def = area(45);

const TAGS = TAG_COLORS.map(t => t.id);
const TAG_RE = '(red|orange|yellow|green|blue|purple|gr[ae]y)';
const tagId = t => (t === 'grey' ? 'gray' : t);
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, zero: 0, no: 0 };
const n5 = t => (/^\d$/.test(t) ? +t : NUMW[t] ?? NaN);
const link = n => `[${String(n.meta?.note ? (n.content || '').split('\n').find(l => l.trim()) || n.name : n.name).replace(/[[\]]/g, '')}](node:${n.id})`;
const where = n => { const p = vfs.pathOf(n.parent || 'root'); return p === '/' ? 'Home' : p.slice(1); };
const isSel = p => SEL_RE.test(norm(p).trim());

/** "this", "these photos" → the selection; a name → that file. */
function nodesFor(phrase, agent) {
  const p = norm(trimQ(phrase || '')).replace(/\s+(photo|picture|image|file|document)s?$/, m => (/^(this|that|these|those)\s/.test(norm(phrase)) ? m : '')).trim();
  if (!p || isSel(p)) return targetNodes(agent).filter(n => !n.virtual || vfs.isWritable?.(n));
  const n = findNode(phrase);
  return n ? [n] : [];
}
const label = ns => (ns.length === 1 ? `“${ns[0].name}”` : plural(ns.length, 'item'));

// ---------------------------------------------------------------------------- query building
const KINDS = [
  [/\b(photos?|pictures?|images?|pics)\b/, 'kind:image', 'photo'], [/\b(e-?mails?|mail|messages? in mail)\b/, 'kind:mail', 'email'],
  [/\b(documents?|docs)\b/, 'kind:doc', 'document'], [/\b(tasks?|to-?dos?)\b/, 'kind:task', 'task'], [/\b(contacts?|people)\b/, 'kind:contact', 'contact'],
  [/\b(events?|meetings?)\b/, 'kind:event', 'event'], [/\b(pdfs?)\b/, 'kind:pdf', 'PDF'], [/\b(notes)\b/, 'kind:text', 'note'],
];
/** A phrase → a vfs query string, or null when it names no property at all. */
export function queryFor(s) {
  const t = [], had = { prop: false };
  const k = KINDS.find(([re]) => re.test(s));
  if (k) t.push(k[1]);
  let m;
  if ((m = new RegExp(`\\b${TAG_RE}[- ]?(?:tagged|tags?|labell?ed)\\b|\\btagged\\s+(?:as\\s+|with\\s+)?${TAG_RE}\\b|\\bwith\\s+(?:a|the)\\s+${TAG_RE}\\s+tag\\b|^(?:my\\s+|all\\s+)?${TAG_RE}\\s+(?:files|items|things|documents|photos)\\b`).exec(s))) {
    t.push('tag:' + tagId(m[1] || m[2] || m[3] || m[4])); had.prop = true;
  }
  if ((m = /\b(\d|one|two|three|four|five)[- ]?stars?\b|\brated\s+(\d|one|two|three|four|five)\b/.exec(s))) { const v = n5(m[1] || m[2]); if (v >= 0) { t.push(`rating>=${v}`); had.prop = true; if (!k) t.unshift('kind:image'); } }
  if (/\b(unread|new)\b/.test(s) && /mail|messages?|e-?mails?|inbox/.test(s)) { t.push('is:unread'); had.prop = true; }
  if (/\b(flagged|starred|important)\b/.test(s)) { t.push('is:flagged'); had.prop = true; }
  if (/\b(liked|favou?rites?|loved)\b/.test(s) && k?.[1] === 'kind:image') { t.push('is:liked'); had.prop = true; }
  if (/\b(done|completed|finished)\b/.test(s) && k?.[1] === 'kind:task') { t.push('done:yes'); had.prop = true; }
  else if (/\b(open|unfinished|left|remaining|to do)\b/.test(s) && k?.[1] === 'kind:task') { t.push('-done:yes'); had.prop = true; }
  // time
  const tw = /\b(today|yesterday|this week|last week|this month|this year)\b/.exec(s);
  if (tw) {
    const word = { today: 'today', yesterday: 'yesterday', 'this week': 'week', 'last week': 'week', 'this month': 'month', 'this year': 'year' }[tw[1]];
    const key = k?.[1] === 'kind:task' ? 'due' : k?.[1] === 'kind:mail' ? 'date' : 'modified';
    t.push(`${key}:${word}`); had.prop = true;
  }
  // people: mail "from Maya", photos "with Maya"
  if ((m = /\b(?:from|by|sent by)\s+([a-z]+)\b/.exec(s)) && k?.[1] === 'kind:mail') { const c = findContact(m[1]); if (c) { t.push('from:' + norm(c.name.split(' ')[0])); had.prop = true; } }
  if ((m = /\b(?:with|of|featuring)\s+([a-z]+)\b/.exec(s)) && k?.[1] === 'kind:image') { const c = findContact(m[1]); if (c) { t.push('people:' + norm(c.name.split(' ')[0])); had.prop = true; m = null; } }
  // places / albums: "photos from Lisbon", "pictures in Porto"
  if (k?.[1] === 'kind:image' && (m = [...s.matchAll(/\b(?:from|in|of|at|taken in)\s+([a-z][a-z' -]+?)(?=\s+(?:this|last|today|yesterday|rated|with|from|in|of|at)\b|$)/g)].filter(x => !/\b(stars?|photos?|pictures?|images?)\b/.test(x[1])).pop()) && !findContact(m[1].split(' ')[0])) {
    const place = m[1].replace(/\b(album|trip|holiday)\b/g, '').trim();
    if (place && !/^(my|the|all)$/.test(place)) { t.push(place.split(/\s+/).join(' ')); had.prop = true; }
  }
  // folder scope: "in Documents"
  if ((m = /\bin\s+(?:my\s+|the\s+)?(documents|downloads|pictures|notes|desktop)\b/.exec(s))) { t.push('in:' + m[1]); had.prop = true; }
  if (!had.prop) return null;
  if (!k) t.push('-kind:dir');
  return t.join(' ');
}
const describe = q => q.replace(/-kind:dir/, '').trim();

/** Run a query and post the results with links + chips. */
function postResults(q, agent, phrase) {
  const hits = vfs.query(q, { limit: 200 }).filter(n => n.type !== 'dir' || n.meta?.query);
  const shown = hits.slice(0, 10);
  if (!hits.length) {
    agent.say(`Nothing matches **${esc(phrase)}** right now (\`${describe(q)}\`).`);
    agent.chips([{ label: 'Make a smart folder anyway', ask: `make a smart folder of ${phrase}` }]);
    return;
  }
  agent.say(`${plural(hits.length, 'match')} for **${esc(phrase)}**${hits.length > shown.length ? ` — the first ${shown.length}` : ''}:\n\n` + shown.map(n => `• ${link(n)} — ${esc(where(n))}`).join('\n'));
  const sf = smartFolderFor(q);
  agent.chips([
    sf ? { label: `Open “${sf.name}” in Files`, ask: `__query ${q}` } : { label: 'Show in Files', ask: `__query ${q}` },
    ...(sf ? [] : [{ label: 'Make a smart folder', ask: `make a smart folder of ${phrase}` }]),
  ]);
}
const smartFolderFor = q => vfs.all().find(n => n.type === 'dir' && n.meta?.query && norm(n.meta.query).replace(/\s+/g, ' ') === norm(q).replace(/\s+/g, ' ')) || null;

const FIND_VERB = /^(?:please\s+)?(?:find|show(?: me)?|list|search(?: for)?|look for|get|give me|which|where are|pull up|display)\s+(?:me\s+)?(?:all\s+)?(?:of\s+)?(?:my\s+|the\s+)?(.+?)\??$/d;
const BARE = /^(?:my\s+|all\s+(?:my\s+)?)?((?:(?:red|orange|yellow|green|blue|purple|gr[ae]y)[- ]tagged|unread|flagged|starred|liked|(?:\d|one|two|three|four|five)[- ]stars?|photos?|pictures?|images?|files?|documents?|docs|e-?mails?|mail|tasks?)\b.*?)\??$/d;
def('findprops', (s, raw) => {
  if (/^(open|show) (the )?(desktop|windows?)\b|smart folder|^show desktop/.test(s)) return null;
  const m = FIND_VERB.exec(s) || BARE.exec(s);
  if (!m) return null;
  const phrase = trimQ(cut(m, raw, 1));
  const q = queryFor(norm(phrase));
  return q ? { q, phrase } : null;
}, ({ q, phrase }, agent) => postResults(q, agent, phrase));

// "__query <q>": open the matching smart folder in Files, or Files searching everywhere
def('openquery', (s, raw) => (/^__query\s+/.test(s) ? raw.replace(/^__query\s+/i, '') : null), async (q, agent) => {
  const sf = smartFolderFor(q);
  const w = await agent.step(sf ? `Opening ${sf.name}…` : 'Searching in Files…', () => (sf ? wm.open('files', { id: sf.id }) : wm.open('files', { id: 'root', q, scope: 'all' })), {
    done: sf ? `Opened ${sf.name}` : `Files: ${describe(q)}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'files',
  });
  agent.setLast(w);
});

// --- smart folders ------------------------------------------------------------------
def('smartfolder', (s, raw) => {
  const m = /^(?:please\s+)?(?:make|create|save|add|new)\s+(?:me\s+)?(?:a\s+)?(?:new\s+)?smart folder\s*(?:(?:called|named)\s+(.+)|(?:of|for|with|from|showing|that shows|containing|:)?\s*(.*))$/d.exec(s);
  if (!m) return null;
  if (m[2] != null || !m[1]) return { name: '', rest: trimQ(cut(m, raw, 2)) };
  // "called Best of Lisbon of five-star photos": the first split whose rest is a property query
  const named = cut(m, raw, 1), n = norm(named);
  const q = /^["“](.+?)["”]\s*(?:of|for|with|showing|containing|:)?\s*(.*)$/.exec(named);
  if (q) return { name: q[1], rest: trimQ(q[2]) };
  const splits = [...n.matchAll(/\s+(?:of|for|with|showing|that shows|containing|:)\s+/g)];
  const hit = splits.findLast(x => queryFor(n.slice(x.index + x[0].length))) || splits[0];
  return hit ? { name: trimQ(named.slice(0, hit.index)), rest: trimQ(named.slice(hit.index + hit[0].length)) } : { name: trimQ(named), rest: '' };
}, async ({ name, rest }, agent) => {
  if (!rest) { agent.say('A smart folder of what? For example “make a smart folder of five-star photos” or “… of unread mail from Maya”.'); agent.chips(['Make a smart folder of red-tagged files', 'Make a smart folder of five-star photos']); return; }
  const q = isStructured(rest) ? rest : queryFor(norm(rest)) || rest;
  const parent = vfs.get('smart') ? 'smart' : 'root';
  const title = cap(name || rest.replace(/^(my|all|the)\s+/i, '')).slice(0, 48);
  const n = await agent.step(`Creating smart folder “${title}”…`, () => vfs.createSmartFolder(parent, title, q), {
    done: x => `Smart folder ${x.name} · ${describe(q)}`, undo: x => vfs.remove(x.id), target: x => ({ node: x.id }), icon: 'folder-plus',
  });
  const count = vfs.list(n.id).length;
  const w = await agent.step('Opening it in Files…', () => wm.open('files', { id: n.id }), { done: `Opened ${n.name}`, target: x => ({ win: x.id }), icon: 'files' });
  agent.setLast(w);
  agent.say(lead(agent, `**${esc(n.name)}** lives in Smart Folders and stays up to date — it shows ${plural(count, 'item')} now (\`${describe(q)}\`).`));
});

// --- setting properties ---------------------------------------------------------------
def('tag', (s, raw) => {
  let m = new RegExp(`^(?:please\\s+)?(?:tag|mark|label|colou?r[- ]tag)\\s+(.+?)\\s+(?:as\\s+|with\\s+(?:a\\s+|the\\s+)?)?${TAG_RE}(?:\\s+tag)?$`, 'd').exec(s);
  if (m && !/\bwindows?\b/.test(m[1])) return { what: cut(m, raw, 1), tag: tagId(m[2]) };
  m = new RegExp(`^(?:please\\s+)?(?:add|put|give)\\s+(?:a\\s+|the\\s+)?${TAG_RE}\\s+tag\\s+(?:to|on)\\s+(.+)$`, 'd').exec(s)
    || new RegExp(`^(?:please\\s+)?give\\s+(.+?)\\s+(?:a\\s+|the\\s+)${TAG_RE}\\s+tag$`, 'd').exec(s);
  if (m) return /^(red|orange|yellow|green|blue|purple|gr[ae]y)$/.test(m[1]) ? { what: cut(m, raw, 2), tag: tagId(m[1]) } : { what: cut(m, raw, 1), tag: tagId(m[2]) };
  m = /^(?:please\s+)?(?:untag|remove (?:the |all )?(?:colou?r )?tags? from|clear (?:the )?tags? (?:on|from|of))\s+(.+)$/d.exec(s);
  return m ? { what: cut(m, raw, 1), tag: null } : null;
}, async ({ what, tag }, agent) => {
  const ns = nodesFor(what, agent);
  if (!ns.length) { agent.say(isSel(what) ? 'Select something first (in Files, Photos…), or drop it on this chat.' : `I couldn’t find “${esc(trimQ(what))}”.`); return; }
  const before = ns.map(n => [n.id, [...(n.tags || [])]]);
  await agent.step(tag ? `Tagging ${label(ns)} ${tag}…` : `Removing tags from ${label(ns)}…`, () => ns.forEach(n => vfs.setProp(n.id, 'tags', tag ? [...new Set([...(n.tags || []), tag])] : [])), {
    done: tag ? `${label(ns)} → ${cap(tag)} tag` : `Tags removed from ${label(ns)}`, icon: 'tag', target: () => ({ node: ns[0].id }),
    undo: () => before.forEach(([id, t]) => vfs.get(id) && vfs.setProp(id, 'tags', t)),
  });
  agent.say(lead(agent, tag ? `${ns.length === 1 ? 'It’s' : 'They’re'} tagged ${tag} — the **Red Tagged**-style smart folders pick ${ns.length === 1 ? 'it' : 'them'} up.`.replace('Red Tagged', `${cap(tag)} Tagged`) : 'Tags removed.'));
  if (tag) agent.chips([{ label: `Show ${tag}-tagged files`, ask: `find ${tag}-tagged files` }]);
});
def('rate', (s, raw) => {
  const m = /^(?:please\s+)?(?:rate|give|mark)\s+(.+?)\s+(?:as\s+|with\s+)?(?:a\s+)?(\d|one|two|three|four|five|zero|no)[\s-]*stars?$/d.exec(s)
    || /^(?:please\s+)?(?:rate)\s+(.+?)\s+(\d)(?:\s*\/\s*5|\s+out of\s+5)?$/d.exec(s);
  return m ? { what: cut(m, raw, 1), v: n5(m[2]) } : null;
}, async ({ what, v }, agent) => {
  if (!(v >= 0 && v <= 5)) { agent.say('Ratings go from 0 to 5 stars.'); return; }
  const ns = nodesFor(what, agent);
  if (!ns.length) { agent.say(isSel(what) ? 'Select a photo or file first, or drop it on this chat.' : `I couldn’t find “${esc(trimQ(what))}”.`); return; }
  const before = ns.map(n => [n.id, vfs.storedProps(n).rating ?? null]);
  await agent.step(`Rating ${label(ns)}…`, () => ns.forEach(n => vfs.setProp(n.id, 'rating', v || null)), {
    done: `${label(ns)} → ${v ? '★'.repeat(v) : 'no rating'}`, icon: 'star', target: () => ({ node: ns[0].id }),
    undo: () => before.forEach(([id, r]) => vfs.get(id) && vfs.setProp(id, 'rating', r)),
  });
  agent.say(lead(agent, v ? `${label(ns)} now ${ns.length === 1 ? 'has' : 'have'} ${plural(v, 'star')}.` : 'Rating cleared.'));
  if (v >= 4) agent.chips([{ label: `Show ${v}-star photos`, ask: `show ${v}-star photos` }]);
});
def('album', (s, raw) => {
  let m = /^(?:please\s+)?(?:add|put)\s+(.+?)\s+(?:to|into|in)\s+(?:the\s+|my\s+|an?\s+)?(?:album\s+(?:called\s+)?["“]?(.+?)["”]?|["“]?(.+?)["”]?\s+album)$/d.exec(s);
  if (m) return { what: cut(m, raw, 1), album: trimQ(cut(m, raw, m[2] ? 2 : 3)), add: true };
  m = /^(?:please\s+)?(?:remove|take)\s+(.+?)\s+(?:from|out of)\s+(?:the\s+|my\s+)?(?:album\s+["“]?(.+?)["”]?|["“]?(.+?)["”]?\s+album)$/d.exec(s);
  return m ? { what: cut(m, raw, 1), album: trimQ(cut(m, raw, m[2] ? 2 : 3)), add: false } : null;
}, async ({ what, album, add }, agent) => {
  const ns = nodesFor(what, agent);
  if (!ns.length) { agent.say(isSel(what) ? 'Select the photos first (in Photos or Files), or drop them on this chat.' : `I couldn’t find “${esc(trimQ(what))}”.`); return; }
  // reuse the spelling of an existing album
  const known = new Set(vfs.query('kind:image', { limit: 2000 }).flatMap(n => [].concat(vfs.props(n).album || [])));
  const name = [...known].find(a => norm(a) === norm(album)) || cap(album);
  const before = ns.map(n => [n.id, vfs.storedProps(n).album ?? null]);
  const list = n => [].concat(vfs.props(n).album || []).filter(Boolean);
  await agent.step(add ? `Adding ${label(ns)} to ${name}…` : `Removing ${label(ns)} from ${name}…`, () => ns.forEach(n => {
    const cur = list(n);
    const next = add ? [...new Set([...cur, name])] : cur.filter(a => norm(a) !== norm(name));
    vfs.setProp(n.id, 'album', next.length ? next : null);
  }), {
    done: add ? `${label(ns)} → album ${name}` : `${label(ns)} out of ${name}`, icon: 'image', target: () => ({ node: ns[0].id }),
    undo: () => before.forEach(([id, a]) => vfs.get(id) && vfs.setProp(id, 'album', a)),
  });
  agent.say(lead(agent, add ? `${label(ns)} ${ns.length === 1 ? 'is' : 'are'} in the **${esc(name)}** album now.` : `${label(ns)} left the ${esc(name)} album.`));
  agent.chips([{ label: `Photos in ${name}`, ask: `show photos from ${name}` }]);
});

// --- questions about the selection ------------------------------------------------------
const PROP_WORDS = 'album|albums|rating|stars|place|location|people|who|size|kind|type|tags?|created|modified|changed|date|taken|dimensions|width|height|pages|words|title|artist|duration|due|priority|from|sender|subject|caption|camera|list|path|folder';
const KEYMAP = { albums: 'album', stars: 'rating', location: 'place', who: 'people', type: 'kindLabel', kind: 'kindLabel', tag: 'tags', changed: 'modified', date: 'modified', sender: 'from', dimensions: 'dimensions', folder: 'path' };
def('propquestion', (s, raw) => {
  const m = new RegExp(`^(?:what(?:'s| is| are)|whats|tell me|show me|which)\\s+(?:the\\s+)?(this|that|these|those)(?:\\s+(?:photo|picture|image|file|document|doc|note|task|item|one|song|track|email|mail))?(?:'s|s'|s)?\\s+(${PROP_WORDS})\\??$`).exec(s)
    || new RegExp(`^(?:what(?:'s| is| are)|whats|which)\\s+(?:the\\s+)?(${PROP_WORDS})\\s+(?:of|for|on|in)\\s+(this|that|these|those|it)(?:\\s+\\w+)?\\??$`).exec(s)
    || new RegExp(`^(?:which|what)\\s+(album|albums)\\s+(?:is|are)\\s+(this|these|it|they)(?:\\s+\\w+)?\\s+in\\??$`).exec(s);
  if (!m) return null;
  const key = new RegExp(`^(${PROP_WORDS})$`).test(m[1]) ? m[1] : m[2];
  return { key: KEYMAP[key] || key };
}, (m, agent) => {
  const ns = targetNodes(agent);
  if (!ns.length) { agent.say('Select a file or photo first (or open it), then ask again.'); return; }
  const fmt = (k, v) => {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return null;
    if (k === 'rating') return v ? '★'.repeat(v) + ` (${v}/5)` : 'no rating';
    if (k === 'size') return v > 1048576 ? (v / 1048576).toFixed(1) + ' MB' : v > 1024 ? Math.round(v / 1024) + ' KB' : v + ' bytes';
    if (/modified|created|taken|due|date/.test(k)) { const d = typeof v === 'number' ? new Date(v) : new Date(String(v).replace(' ', 'T')); return isNaN(d) ? String(v) : d.toLocaleString(undefined, { dateStyle: 'medium', ...(String(v).length > 10 || typeof v === 'number' ? { timeStyle: 'short' } : {}) }); }
    if (Array.isArray(v)) return v.join(', ');
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    return String(v);
  };
  const lines = ns.slice(0, 8).map(n => {
    const p = vfs.props(n);
    let v = m.key === 'dimensions' ? (p.width ? `${p.width}×${p.height}` : null) : p[m.key];
    return [n, fmt(m.key, v)];
  });
  const lb = vfs.propInfo?.(m.key)?.label || m.key;
  if (ns.length === 1) {
    const [n, v] = lines[0];
    agent.say(v ? `The ${lb.toLowerCase()} of ${link(n)}: **${esc(v)}**` : `${link(n)} has no ${lb.toLowerCase()} yet.`);
    if (!v && m.key === 'album') agent.chips([{ label: 'Add it to the Lisbon album', ask: 'add this to the Lisbon album' }]);
    if (!v && m.key === 'rating') agent.chips([{ label: 'Rate it 5 stars', ask: 'rate this 5 stars' }]);
    return;
  }
  agent.say(`${cap(lb)} of the ${plural(ns.length, 'selected item')}:\n\n` + lines.map(([n, v]) => `• ${link(n)} — ${v ? esc(v) : '—'}`).join('\n'));
});

// --- Tasks (Home/Tasks, .task files; the Tasks app reads them) ------------------------
const loadTasks = () => import('../taskfile.js').catch(() => null);
def('task', (s, raw) => {
  const m = /^(?:please\s+)?(?:add|create|make|new|put)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:task|to-?do(?: item)?)\s*(?::|called|named|to|-)?\s*(.+)$/d.exec(s)
    || /^(?:task|to-?do)\s*:\s*(.+)$/d.exec(s)
    || /^(?:please\s+)?(?:add|put)\s+(.+?)\s+(?:to|on)\s+(?:my\s+|the\s+)?(?:tasks|to-?do list|to-?dos|task list)$/d.exec(s);
  return m ? { rest: cut(m, raw, 1) } : null;
}, async ({ rest }, agent) => {
  const tf = await loadTasks();
  if (!tf?.formatTask) { agent.say('The Tasks app isn’t available yet — I wrote it down as a note instead.'); agent.chips([{ label: 'Write a note', ask: `write a note: ${rest}` }]); return; }
  let title = rest, list = null, x;
  if ((x = /\s+(?:to|on|in)\s+(?:my\s+|the\s+)?([\w ]+?)\s+list$/i.exec(title))) { list = tf.taskLists().find(l => norm(l.name) === norm(x[1])) || null; if (list) title = title.slice(0, x.index); }
  const flagged = /\b(important|urgent|flag(ged)?)\b/i.test(title);
  const priority = /\b(urgent|high priority|asap)\b/i.test(title) ? 'high' : /\blow priority\b/i.test(title) ? 'low' : '';
  const w = parseWhen(norm(title));
  title = cutSpans(title, w.spans).replace(/\s*\b(urgent|important|high priority|low priority|asap|flagged)\b/ig, '').replace(/\s+(by|on|at|due)$/i, '').replace(/^(to|that)\s+/i, '').replace(/[,;]+\s*$/, '').trim();
  title = cap(trimQ(title)) || 'New Task';
  const due = w.date ? iso(w.date) + (w.min != null ? `T${String(Math.floor(w.min / 60)).padStart(2, '0')}:${String(w.min % 60).padStart(2, '0')}` : '') : w.min != null ? iso(new Date()) + `T${String(Math.floor(w.min / 60)).padStart(2, '0')}:${String(w.min % 60).padStart(2, '0')}` : '';
  tf.ensureTasks();
  const dir = list || vfs.get(tf.INBOX) || vfs.get(tf.ROOT);
  const n = await agent.step(`Adding the task “${title}”…`, () => vfs.create(dir.id, vfs.uniqueName ? vfs.uniqueName(dir.id, tf.taskFileName(title)) : tf.taskFileName(title), { kind: 'task', content: tf.formatTask({ title, done: false, due, priority, flagged, list: dir.name }) }), {
    done: `Task “${title}”${due ? ' · due ' + fmtDay(new Date(due.slice(0, 10) + 'T00:00')) + (due.length > 10 ? ' ' + due.slice(11) : '') : ''}`, icon: 'tasks', target: x2 => ({ node: x2.id }),
    undo: x2 => vfs.remove(x2.id),
  });
  agent.say(lead(agent, `Added **${esc(title)}** to ${esc(dir.name)}${due ? `, due ${fmtDay(new Date(due.slice(0, 10) + 'T00:00'))}${due.length > 10 ? ' at ' + fmtMin(+due.slice(11, 13) * 60 + +due.slice(14, 16)) : ''}` : ''}.`));
  agent.chips([{ label: 'Open Tasks', ask: '__open_node ' + n.id }, { label: 'What’s due today?', ask: 'show tasks due today' }]);
});
def('opennode', (s, raw) => (/^__open_node\s+/.test(s) ? vfs.get(raw.replace(/^__open_node\s+/i, '').trim()) : null), async (n, agent) => {
  const w = await agent.step(`Opening ${n.name}…`, () => wm.openNode(n), { done: `Opened ${n.name}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: n.kind === 'task' ? 'tasks' : 'file' });
  agent.setLast(w);
});

// --- Weather -----------------------------------------------------------------------------
def('weather', (s, raw) => {
  const m = /^(?:please\s+)?(?:show(?: me)?|open|check|get|what(?:'s| is)|whats|how(?:'s| is)|hows|tell me)?\s*(?:the\s+)?(?:weather|forecast|temperature)(?:\s+(?:like|forecast))?(?:\s+(?:in|for|at)\s+(.+?))?(?:\s+(?:today|tomorrow|now|this week))?\??$/d.exec(s)
    || /^(?:is it|will it)\s+(?:raining|rain|sunny|cold|warm|snow\w*)(?:\s+(?:in)\s+(.+?))?(?:\s+(?:today|tomorrow))?\??$/d.exec(s);
  return m ? { place: m[1] ? cap(trimQ(cut(m, raw, 1))) : '' } : null;
}, async ({ place }, agent) => {
  if (!apps.weather) { agent.say('There’s no Weather app on this desktop yet.'); return; }
  const params = place ? { place, city: place, q: place } : {};
  const ex = wm.list().find(w => w.appId === 'weather');
  const w = ex && !place ? (wm.focus(ex.id), ex) : await agent.step(`Opening Weather${place ? ' for ' + place : ''}…`, () => wm.open('weather', params), {
    done: `Weather${place ? ' · ' + place : ''}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'weather',
  });
  agent.setLast(w);
  agent.say(lead(agent, place ? `Here’s the weather for **${esc(place)}**.` : 'Here’s the weather.'));
});
