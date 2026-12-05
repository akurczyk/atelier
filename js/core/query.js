// The query language of the property file system (pure: no DOM, no vfs import).
//
//   lisbon trip              free words: all must occur in the name, text or property values
//   "two words"              a phrase
//   album:Lisbon             contains (text), equals (number/bool), member (list)
//   album:"New York"         quoted value      ·  album=Lisbon  exact text
//   rating>3  size<10k       comparisons (numbers, sizes with k/m/g, dates, text)
//   modified<2026-01-01      dates: YYYY, YYYY-MM, YYYY-MM-DD
//   modified:today|week|month|year   (also yesterday, tomorrow; week = within 7 days)
//   read:no  favorite:yes    booleans (yes/no, true/false, 1/0)
//   is:flagged  is:unread    shorthand for a true property (un… = the property is false)
//   tag:red  kind:image  in:Pictures   colour tag, kind (or extension), folder by name or id
//   -tag:red  -draft         negation
//   tag:red OR tag:blue      OR binds neighbouring terms; everything else is AND
//   album:Lisbon|Porto       alternatives for one key
//
// parseQuery(str) → { clauses: [[term…]…], source, empty }. A term is
//   { neg, word } or { neg, key, op: ':'|'='|'>'|'>='|'<'|'<=', values: [string] }.
// matches(node, parsed, env) needs env = { props(n), text(n) (normalized), inFolder(n, v), type?(key) }.

/** Lower case without diacritics: the form all text is compared in. */
export const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const QUOTES = /["“”„]/;

function tokenize(str) {
  const out = [];
  let i = 0;
  const s = String(str || '');
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    let tok = '';
    while (i < s.length && !/\s/.test(s[i])) {
      if (QUOTES.test(s[i])) {
        tok += '"';
        i++;
        while (i < s.length && !QUOTES.test(s[i])) tok += s[i++];
        tok += '"';
        i++;
      } else tok += s[i++];
    }
    out.push(tok);
  }
  return out;
}

const unquote = v => v.replace(/"/g, '');

function parseToken(raw) {
  const neg = raw.length > 1 && raw[0] === '-';
  const body = neg ? raw.slice(1) : raw;
  const m = /^([A-Za-z_][\w.-]*)(>=|<=|:|=|>|<)(.*)$/s.exec(body);
  if (m && !m[3].startsWith('//')) {
    const quoted = m[3].includes('"');
    const v = unquote(m[3]);
    const values = (quoted ? [v] : v.split('|')).map(x => x.trim()).filter((x, i, a) => x || a.length === 1);
    return { neg, key: m[1].toLowerCase(), op: m[2], values };
  }
  const w = unquote(body).trim();
  return w ? { neg, word: w } : null;
}

export function parseQuery(str) {
  const clauses = [];
  let joinNext = false;
  for (const raw of tokenize(str)) {
    if (raw === 'OR' || raw === '||') { if (clauses.length) joinNext = true; continue; }
    const t = parseToken(raw);
    if (!t) continue;
    if (joinNext && clauses.length) clauses[clauses.length - 1].push(t); else clauses.push([t]);
    joinNext = false;
  }
  return { clauses, source: String(str || ''), empty: !clauses.length };
}

/** Does the query string use any key:value syntax (vs plain words)? */
export const isStructured = q => parseQuery(q).clauses.some(g => g.length > 1 || g.some(t => t.key || t.neg));

// ------------------------------------------------------------------------------- values
const YES = /^(yes|true|1|on|y)$/i, NO = /^(no|false|0|off|n)$/i;
const DAY = 864e5;
const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** A date value: ms timestamp or "YYYY-MM-DD[THH:MM]" (local) → ms; NaN if unreadable. */
export function toMs(v) {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  const m = /^(\d{4})(?:-(\d\d)(?:-(\d\d)(?:[T ](\d\d):(\d\d))?)?)?/.exec(String(v || ''));
  if (m) return new Date(+m[1], (+m[2] || 1) - 1, +m[3] || 1, +m[4] || 0, +m[5] || 0).getTime();
  const p = Date.parse(v);
  return isNaN(p) ? NaN : p;
}

/** A date term value → [start, end) in ms, or null. */
function dateRange(val, now = Date.now()) {
  const w = norm(val);
  const today = startOfDay(now);
  switch (w) {
    case 'today': return [today, today + DAY];
    case 'yesterday': return [today - DAY, today];
    case 'tomorrow': return [today + DAY, today + 2 * DAY];
    case 'week': return [now - 7 * DAY, now + 7 * DAY];
    case 'month': return [now - 31 * DAY, now + 31 * DAY];
    case 'year': return [now - 365 * DAY, now + 365 * DAY];
  }
  const m = /^(\d{4})(?:-(\d\d)(?:-(\d\d))?)?$/.exec(w);
  if (!m) return null;
  const y = +m[1], mo = m[2] ? +m[2] - 1 : null, d = m[3] ? +m[3] : null;
  if (d != null) { const s = new Date(y, mo, d).getTime(); return [s, new Date(y, mo, d + 1).getTime()]; }
  if (mo != null) return [new Date(y, mo, 1).getTime(), new Date(y, mo + 1, 1).getTime()];
  return [new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime()];
}

function parseNum(val) {
  const m = /^(-?[\d.]+)\s*([kmg]i?b?|b)?$/i.exec(String(val).trim());
  if (!m) return NaN;
  const mult = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[(m[2] || '').charAt(0).toLowerCase()] || 1;
  return parseFloat(m[1]) * mult;
}

const looksDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v);

function cmp(v, op, val, type) {
  if (v == null || v === '') return false;
  if (Array.isArray(v)) return v.some(x => cmp(x, op, val, type));
  if (typeof v === 'boolean' || type === 'bool') {
    const want = YES.test(val) ? true : NO.test(val) ? false : null;
    return want == null ? norm(String(v)) === norm(val) : !!v === want;
  }
  const range = (type === 'date' || looksDate(v)) ? dateRange(val) : null;
  if (range) {
    const t = toMs(v);
    if (isNaN(t)) return false;
    if (op === ':' || op === '=') return t >= range[0] && t < range[1];
    if (op === '>' || op === '>=') return t >= (op === '>' ? range[1] : range[0]);
    if (op === '<') return t < range[0];
    return t < range[1]; // <=
  }
  if (typeof v === 'number' || type === 'number' || type === 'rating') {
    const a = +v, b = parseNum(val);
    if (isNaN(b)) return op === ':' && norm(String(v)).includes(norm(val));
    switch (op) { case '>': return a > b; case '>=': return a >= b; case '<': return a < b; case '<=': return a <= b; default: return a === b; }
  }
  const a = norm(typeof v === 'object' ? (v.name || v.label || JSON.stringify(v)) : v), b = norm(val);
  switch (op) {
    case ':': return a.includes(b);
    case '=': return a === b;
    case '>': return a.localeCompare(b) > 0;
    case '>=': return a.localeCompare(b) >= 0;
    case '<': return a.localeCompare(b) < 0;
    default: return a.localeCompare(b) <= 0;
  }
}

/** Case-insensitive property lookup. */
function lookup(p, key) {
  if (key in p) return p[key];
  const k = Object.keys(p).find(x => x.toLowerCase() === key);
  return k ? p[k] : undefined;
}

function isTrue(p, name) {
  const key = norm(name);
  if (key === 'dir' || key === 'folder') return p.type === 'dir';
  if (key === 'file') return p.type === 'file';
  if (p.kind === key) return true;
  let v = lookup(p, key);
  if (v === undefined && key.startsWith('un')) { const o = lookup(p, key.slice(2)); return o === false || o === 0; }
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'string') return YES.test(v) || (!NO.test(v) && v !== '');
  return !!v;
}

function termMatch(n, t, env) {
  if (t.word != null) return env.text(n).includes(norm(t.word));
  const p = env.props(n);
  switch (t.key) {
    case 'in': return t.values.some(v => env.inFolder(n, v));
    case 'is': case 'has': return t.values.some(v => isTrue(p, v));
    case 'tag': case 'tags': return t.values.some(v => (p.tags || []).some(x => norm(x) === norm(v)));
    case 'kind': return t.values.some(v => { const w = norm(v); return p.kind === w || p.ext === w || (w === 'folder' && p.type === 'dir') || (!!p.kindLabel && norm(p.kindLabel).includes(w)); });
    case 'name': case 'ext': case 'path': default: {
      const v = lookup(p, t.key);
      const type = env.type?.(t.key);
      return t.values.some(val => cmp(v, t.op, val, type));
    }
  }
}

/** Does node `n` satisfy the parsed query? An empty query matches everything. */
export function matches(n, parsed, env) {
  if (!parsed || parsed.empty) return true;
  return parsed.clauses.every(group => group.some(t => termMatch(n, t, env) !== t.neg));
}

/** The properties a query implies: positive, un-ORed `key:value` and `is:key` terms.
 *  → { set: { key: value }, tags: [id] } (used when something is dropped on a smart folder). */
export function impliedProps(parsed) {
  const set = {}, tags = [];
  for (const g of parsed?.clauses || []) {
    if (g.length !== 1) continue;
    const t = g[0];
    if (t.neg || t.word != null || (t.op !== ':' && t.op !== '=') || t.values.length !== 1) continue;
    const v = t.values[0];
    if (t.key === 'tag' || t.key === 'tags') tags.push(norm(v));
    else if (t.key === 'is') set[norm(v).startsWith('un') ? norm(v).slice(2) : norm(v)] = !norm(v).startsWith('un');
    else if (!['in', 'kind', 'has', 'name', 'ext', 'path', 'type', 'size', 'created', 'modified', 'folder'].includes(t.key) && !/^(today|yesterday|tomorrow|week|month|year)$/i.test(v)) {
      set[t.key] = YES.test(v) ? true : NO.test(v) ? false : (/^-?\d+(\.\d+)?$/.test(v) ? +v : v);
    }
  }
  return { set, tags };
}
