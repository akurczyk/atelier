// Sheets engine: cell addresses, the formula language, recalculation, number formats and the
// file format. No DOM — the extractor (vfs properties) uses it too.
//
// File format (.sheet) — CSV with a small header of `#` lines, readable in any text editor:
//
//   #sheet 1
//   #title Project X budget
//   #widths A=180 B=96 C=96
//   #freeze 1
//   #style A1:D1 bold fill=#e7f5ff align=center border=bottom
//   #style B2:D9 fmt=currency
//   Item,Q1,Q2,Total
//   Design,1200,1500,=B2+C2
//
// Cells hold what you typed: numbers, text, or formulas starting with "=". The header lines are
// only written when there is something to say; a field whose text starts with "#" is quoted so
// it can't be taken for a header. A .csv file is read the same way (it just has no header) and
// is saved back as plain CSV: values and formulas, no formatting.
import { evaluate as mathEval, formatNumber } from '../../core/mathparse.js';

// ------------------------------------------------------------------ addresses
export const colName = c => { let s = ''; c++; while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; };
export const colIndex = s => { let n = 0; for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
export const addr = (r, c) => colName(c) + (r + 1);
export function parseAddr(s) {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(String(s).trim());
  return m ? { r: +m[2] - 1, c: colIndex(m[1]) } : null;
}
export function parseRange(s) {
  const [a, b] = String(s).split(':');
  const p = parseAddr(a), q = b ? parseAddr(b) : p;
  if (!p || !q) return null;
  return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
}
export const rangeName = g => (g.r1 === g.r2 && g.c1 === g.c2) ? addr(g.r1, g.c1) : addr(g.r1, g.c1) + ':' + addr(g.r2, g.c2);

// ------------------------------------------------------------------ errors & values
export class CellError { constructor(code) { this.code = code; } toString() { return this.code; } }
const ERR = code => new CellError(code);
export const isErr = v => v instanceof CellError;

/** A typed cell's value: number, boolean, text ('' when empty). */
export function literal(raw) {
  const s = String(raw ?? '');
  const t = s.trim();
  if (t === '') return '';
  if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return parseFloat(t);
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return parseFloat(t.replace(/,/g, ''));
  if (/^[-+]?(\d+\.?\d*)%$/.test(t)) return parseFloat(t) / 100;
  if (/^[-+]?[$€£]\s?\d[\d,]*(\.\d+)?$/.test(t)) return parseFloat(t.replace(/[$€£,\s]/g, ''));
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  return s;
}

// ------------------------------------------------------------------ formula parser
function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') {
      let j = i + 1, s = '';
      for (;;) {
        if (j >= src.length) throw ERR('#ERROR!');
        if (src[j] === '"') { if (src[j + 1] === '"') { s += '"'; j += 2; continue; } break; }
        s += src[j++];
      }
      out.push({ t: 's', v: s }); i = j + 1; continue;
    }
    const rest = src.slice(i);
    let m = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?%?/i.exec(rest);
    if (m) { const pct = m[0].endsWith('%'); out.push({ t: 'n', v: parseFloat(m[0]) / (pct ? 100 : 1) }); i += m[0].length; continue; }
    m = /^\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?(?![A-Z0-9_(])/i.exec(rest);
    if (m) { out.push({ t: 'ref', v: m[0].toUpperCase().replace(/\$/g, '') }); i += m[0].length; continue; }
    m = /^#REF!/i.exec(rest);
    if (m) { out.push({ t: 'err', v: '#REF!' }); i += m[0].length; continue; }
    m = /^[A-Z_][A-Z0-9_.]*/i.exec(rest);
    if (m) { out.push({ t: 'id', v: m[0].toUpperCase() }); i += m[0].length; continue; }
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^&=<>(),;:'.includes(c)) { out.push({ t: 'op', v: c === ';' ? ',' : c }); i++; continue; }
    throw ERR('#ERROR!');
  }
  return out;
}

/** Parse a formula (without the leading "=") into an AST. Throws a CellError on bad syntax. */
export function parseFormula(src) {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p], isOp = v => peek()?.t === 'op' && peek().v === v;
  const bin = (next, ops) => () => {
    let l = next();
    while (peek()?.t === 'op' && ops.includes(peek().v)) { const op = toks[p++].v; l = { k: 'bin', op, l, r: next() }; }
    return l;
  };
  const unary = () => {
    if (isOp('-')) { p++; return { k: 'neg', e: unary() }; }
    if (isOp('+')) { p++; return unary(); }
    return power();
  };
  const power = () => { let b = primary(); while (isOp('^')) { p++; b = { k: 'bin', op: '^', l: b, r: unary() }; } return b; };
  const mul = bin(unary, ['*', '/']);
  const add = bin(mul, ['+', '-']);
  const cat = bin(add, ['&']);
  const cmp = bin(cat, ['=', '<>', '<', '>', '<=', '>=']);
  function primary() {
    const t = toks[p++];
    if (!t) throw ERR('#ERROR!');
    if (t.t === 'n') return { k: 'n', v: t.v };
    if (t.t === 's') return { k: 's', v: t.v };
    if (t.t === 'err') return { k: 'err', v: t.v };
    if (t.t === 'ref') return t.v.includes(':') ? { k: 'range', g: parseRange(t.v) } : { k: 'ref', ...parseAddr(t.v) };
    if (t.t === 'op' && t.v === '(') { const e = cmp(); if (!isOp(')')) throw ERR('#ERROR!'); p++; return e; }
    if (t.t === 'id') {
      if (t.v === 'TRUE' || t.v === 'FALSE') return { k: 'b', v: t.v === 'TRUE' };
      if (!isOp('(')) throw ERR('#NAME?');
      p++;
      const args = [];
      if (!isOp(')')) { args.push(cmp()); while (isOp(',')) { p++; args.push(cmp()); } }
      if (!isOp(')')) throw ERR('#ERROR!');
      p++;
      return { k: 'fn', name: t.v, args };
    }
    throw ERR('#ERROR!');
  }
  const ast = cmp();
  if (p < toks.length) throw ERR('#ERROR!');
  return ast;
}

/** The cells a formula reads (ranges expanded), as "r,c" keys. */
export function refsOf(ast, out = new Set()) {
  if (!ast) return out;
  if (ast.k === 'ref') out.add(ast.r + ',' + ast.c);
  else if (ast.k === 'range') { const g = ast.g; for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) out.add(r + ',' + c); }
  else if (ast.k === 'bin') { refsOf(ast.l, out); refsOf(ast.r, out); }
  else if (ast.k === 'neg') refsOf(ast.e, out);
  else if (ast.k === 'fn') ast.args.forEach(a => refsOf(a, out));
  return out;
}

// ------------------------------------------------------------------ evaluation
const num = v => {
  if (isErr(v)) throw v;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === '' || v == null) return 0;
  const n = literal(v);
  if (typeof n === 'number') return n;
  throw ERR('#VALUE!');
};
const text = v => { if (isErr(v)) throw v; if (typeof v === 'number') return formatNumber(v); if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'; return String(v ?? ''); };
const truthy = v => { if (isErr(v)) throw v; if (typeof v === 'string') { if (/^true$/i.test(v)) return true; if (/^false$/i.test(v) || v === '') return false; throw ERR('#VALUE!'); } return !!v; };
/** Numbers among the arguments (ranges contribute their numeric cells only, like spreadsheets do). */
function numbers(args) {
  const out = [];
  for (const a of args) {
    if (a && a.range) { for (const v of a.values) { if (isErr(v)) throw v; if (typeof v === 'number') out.push(v); } }
    else out.push(num(a));
  }
  return out;
}
const flat = args => args.flatMap(a => (a && a.range ? a.values : [a]));
const round = (x, d = 0) => { const f = 10 ** d; return Math.round((x + Math.sign(x) * Number.EPSILON) * f) / f; };

const FUNCS = {
  SUM: a => numbers(a).reduce((s, x) => s + x, 0),
  AVERAGE: a => { const n = numbers(a); if (!n.length) throw ERR('#DIV/0!'); return n.reduce((s, x) => s + x, 0) / n.length; },
  MIN: a => { const n = numbers(a); return n.length ? Math.min(...n) : 0; },
  MAX: a => { const n = numbers(a); return n.length ? Math.max(...n) : 0; },
  COUNT: a => flat(a).filter(v => typeof v === 'number').length,
  COUNTA: a => flat(a).filter(v => v !== '' && v != null).length,
  PRODUCT: a => numbers(a).reduce((s, x) => s * x, 1),
  ROUND: a => round(num(a[0]), a[1] == null ? 0 : num(a[1])),
  INT: a => Math.floor(num(a[0])),
  MOD: a => { const d = num(a[1]); if (d === 0) throw ERR('#DIV/0!'); const x = num(a[0]); return x - d * Math.floor(x / d); },
  POWER: a => num(a[0]) ** num(a[1]),
  IF: a => (truthy(a[0]) ? a[1] ?? true : a[2] ?? false),
  IFERROR: a => (isErr(a[0]) ? a[1] ?? '' : a[0]),
  AND: a => flat(a).every(truthy),
  OR: a => flat(a).some(truthy),
  NOT: a => !truthy(a[0]),
  CONCAT: a => flat(a).map(text).join(''),
  CONCATENATE: a => flat(a).map(text).join(''),
  LEN: a => text(a[0]).length,
  UPPER: a => text(a[0]).toUpperCase(),
  LOWER: a => text(a[0]).toLowerCase(),
  TRIM: a => text(a[0]).trim().replace(/\s+/g, ' '),
  LEFT: a => text(a[0]).slice(0, a[1] == null ? 1 : num(a[1])),
  RIGHT: a => { const s = text(a[0]), n = a[1] == null ? 1 : num(a[1]); return n ? s.slice(-n) : ''; },
  TODAY: () => dateSerial(new Date()),
  PI: () => Math.PI,
};
// IF and IFERROR must see errors in their arguments instead of failing at once.
const LAZY = new Set(['IF', 'IFERROR']);
export const FUNCTION_NAMES = Object.keys(FUNCS);

/** Days since 1899-12-30, the spreadsheet date serial. */
export const dateSerial = d => Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 864e5);
const serialDate = n => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5);

/** Evaluate an AST. `get(r, c)` returns a cell's value. Returns a value or a CellError. */
export function evalAst(ast, get) {
  try { return ev(ast, get); } catch (e) { if (isErr(e)) return e; return ERR('#ERROR!'); }
}
function ev(n, get) {
  switch (n.k) {
    case 'n': case 's': case 'b': return n.v;
    case 'err': throw ERR(n.v);
    case 'ref': { const v = get(n.r, n.c); if (isErr(v)) throw v; return v; }
    case 'range': {
      const vals = [];
      for (let r = n.g.r1; r <= n.g.r2; r++) for (let c = n.g.c1; c <= n.g.c2; c++) vals.push(get(r, c));
      if (n.g.r1 === n.g.r2 && n.g.c1 === n.g.c2) { if (isErr(vals[0])) throw vals[0]; return vals[0]; }
      return { range: true, values: vals };
    }
    case 'neg': return -num(ev(n.e, get));
    case 'bin': {
      const l = ev(n.l, get), r = ev(n.r, get);
      if (l?.range || r?.range) throw ERR('#VALUE!');
      switch (n.op) {
        case '+': return num(l) + num(r);
        case '-': return num(l) - num(r);
        case '*': return num(l) * num(r);
        case '/': { const d = num(r); if (d === 0) throw ERR('#DIV/0!'); return num(l) / d; }
        case '^': return num(l) ** num(r);
        case '&': return text(l) + text(r);
        default: {
          const a = typeof l === 'string' && typeof r === 'string' ? l.toLowerCase() : l === '' ? (typeof r === 'number' ? 0 : '') : l;
          const b = typeof l === 'string' && typeof r === 'string' ? r.toLowerCase() : r === '' ? (typeof l === 'number' ? 0 : '') : r;
          return { '=': a === b, '<>': a !== b, '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b }[n.op];
        }
      }
    }
    case 'fn': {
      const f = FUNCS[n.name];
      if (f) {
        if (LAZY.has(n.name)) {
          if (n.name === 'IFERROR') { let v; try { v = ev(n.args[0], get); } catch (e) { if (!isErr(e)) throw e; v = e; } return f([v, n.args[1] && ev(n.args[1], get)]); }
          const cond = ev(n.args[0], get);
          return truthy(cond) ? (n.args[1] ? ev(n.args[1], get) : true) : (n.args[2] ? ev(n.args[2], get) : false);
        }
        const v = f(n.args.map(a => ev(a, get)));
        if (typeof v === 'number' && !Number.isFinite(v)) throw ERR('#NUM!');
        return v;
      }
      // Anything else that the calculator knows (SQRT, ABS, LN, SIN…): hand the numbers to mathparse.
      const args = n.args.map(a => num(ev(a, get)));
      let v;
      try { v = mathEval(`${n.name.toLowerCase()}(${args.map(x => '(' + x + ')').join(',')})`); } catch { throw ERR('#NAME?'); }
      if (!Number.isFinite(v)) throw ERR('#NUM!');
      return v;
    }
  }
  throw ERR('#ERROR!');
}

// ------------------------------------------------------------------ the model
/** A sheet in memory: raw cell text, styles, and lazily computed values with dependency tracking. */
export class Sheet {
  constructor() {
    this.raw = new Map();     // "r,c" → typed text
    this.style = new Map();   // "r,c" → { fmt, align, bold, fill, border }
    this.widths = {};         // column index → px
    this.freeze = 0;
    this.title = '';
    this.parsed = new Map();  // "r,c" → { ast, refs } | { error }
    this.values = new Map();  // "r,c" → computed value
    this.deps = new Map();    // "r,c" → Set of formula cells that read it
  }
  get(r, c) { return this.raw.get(r + ',' + c) ?? ''; }
  styleOf(r, c) { return this.style.get(r + ',' + c) || null; }
  /** Used extent: { rows, cols } (1-based counts; at least 1×1). */
  extent() {
    let rows = 0, cols = 0;
    for (const k of [...this.raw.keys(), ...this.style.keys()]) { const [r, c] = k.split(',').map(Number); if (r + 1 > rows) rows = r + 1; if (c + 1 > cols) cols = c + 1; }
    return { rows, cols };
  }
  dataExtent() {
    let rows = 0, cols = 0;
    for (const [k, v] of this.raw) { if (v === '') continue; const [r, c] = k.split(',').map(Number); if (r + 1 > rows) rows = r + 1; if (c + 1 > cols) cols = c + 1; }
    return { rows, cols };
  }

  /** Set raw text; returns the set of keys whose value may have changed. */
  set(r, c, text) {
    const k = r + ',' + c;
    text = String(text ?? '');
    if (text === '') this.raw.delete(k); else this.raw.set(k, text);
    this.unlink(k);
    this.link(k);
    return this.invalidate([k]);
  }
  setStyle(r, c, patch) {
    const k = r + ',' + c;
    const s = { ...(this.style.get(k) || {}), ...patch };
    for (const key of Object.keys(s)) if (s[key] == null || s[key] === false || s[key] === '' || (key === 'fmt' && s[key] === 'general')) delete s[key];
    if (Object.keys(s).length) this.style.set(k, s); else this.style.delete(k);
  }
  unlink(k) {
    const p = this.parsed.get(k);
    if (p?.refs) for (const d of p.refs) this.deps.get(d)?.delete(k);
    this.parsed.delete(k);
  }
  link(k) {
    const t = this.raw.get(k);
    if (!t || t[0] !== '=' || t.length < 2) return;
    let p;
    try { const ast = parseFormula(t.slice(1)); p = { ast, refs: refsOf(ast) }; }
    catch (e) { p = { error: isErr(e) ? e : ERR('#ERROR!') }; }
    this.parsed.set(k, p);
    if (p.refs) for (const d of p.refs) { if (!this.deps.has(d)) this.deps.set(d, new Set()); this.deps.get(d).add(k); }
  }
  /** Forget computed values of `keys` and everything that depends on them. */
  invalidate(keys) {
    const seen = new Set(), stack = [...keys];
    while (stack.length) {
      const k = stack.pop();
      if (seen.has(k)) continue;
      seen.add(k);
      this.values.delete(k);
      for (const d of this.deps.get(k) || []) stack.push(d);
    }
    return seen;
  }
  /** Rebuild every parse and dependency (after loading or structural edits). */
  relinkAll() {
    this.parsed.clear(); this.values.clear(); this.deps.clear();
    for (const k of this.raw.keys()) this.link(k);
  }
  value(r, c) {
    const k = r + ',' + c;
    if (this.values.has(k)) { const v = this.values.get(k); if (v === VISITING) { return ERR('#CIRC!'); } return v; }
    const t = this.raw.get(k);
    if (t == null) return '';
    let v;
    if (t[0] === '=' && t.length > 1) {
      const p = this.parsed.get(k) || (this.link(k), this.parsed.get(k));
      if (p.error) v = p.error;
      else {
        this.values.set(k, VISITING);
        v = evalAst(p.ast, (rr, cc) => (rr < 0 || cc < 0 ? ERR('#REF!') : this.value(rr, cc)));
        if (v && v.range) v = ERR('#VALUE!');
        if (v === undefined || v === null) v = '';
      }
    } else v = literal(t);
    this.values.set(k, v);
    return v;
  }
  isFormula(r, c) { const t = this.raw.get(r + ',' + c); return !!t && t[0] === '=' && t.length > 1; }
}
const VISITING = Symbol('visiting');

// ------------------------------------------------------------------ formats
export const FORMATS = [
  { value: 'general', label: 'General' },
  { value: 'number', label: 'Number (1,234.50)' },
  { value: 'percent', label: 'Percent (12.5%)' },
  { value: 'currency', label: 'Currency (€1,234.50)' },
  { value: 'date', label: 'Date (5 Dec 2026)' },
];
const nf = (d, min = d) => new Intl.NumberFormat(undefined, { minimumFractionDigits: min, maximumFractionDigits: d });
const NF2 = nf(2), NFC = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }), NFP = nf(1, 0);
/** What a value looks like in its cell. */
export function display(v, fmt) {
  if (isErr(v)) return v.code;
  if (v === '' || v == null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v !== 'number') return String(v);
  switch (fmt) {
    case 'number': return NF2.format(v);
    case 'percent': return NFP.format(v * 100) + '%';
    case 'currency': return NFC.format(v);
    case 'date': return serialDate(v).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    default: return formatNumber(v, 10);
  }
}

// ------------------------------------------------------------------ CSV
export function parseCSV(text) {
  const rows = [];
  let row = [], f = '', q = false, i = 0, quoted = false;
  const s = String(text || '').replace(/\r\n?/g, '\n');
  const sep = guessSep(s);
  for (; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"' && f === '') { q = true; quoted = true; }
    else if (c === sep) { row.push(f); f = ''; quoted = false; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; quoted = false; }
    else f += c;
  }
  if (f !== '' || quoted || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function guessSep(s) {
  const first = s.split('\n').find(l => l && l[0] !== '#') || '';
  const count = ch => first.split(ch).length - 1;
  return count('\t') > count(',') && count('\t') >= count(';') ? '\t' : count(';') > count(',') ? ';' : ',';
}
const csvField = (v, first) => (/[",\n\r]/.test(v) || (first && v[0] === '#') ? '"' + v.replace(/"/g, '""') + '"' : v);
/** Rows → CSV; trailing empty fields are left off so the text stays readable. */
export function toCSV(rows) {
  return rows.map(r => { let n = r.length; while (n > 0 && (r[n - 1] ?? '') === '') n--; return r.slice(0, n).map((v, i) => csvField(v ?? '', i === 0)).join(','); }).join('\n');
}

/** TSV for the clipboard (tabs/newlines inside cells become spaces). */
export const toTSV = rows => rows.map(r => r.map(v => String(v ?? '').replace(/[\t\n\r]+/g, ' ')).join('\t')).join('\n');
export function parseTSV(t) {
  const s = String(t || '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (!s.includes('\t') && !s.includes('\n')) return [[s]];
  return s.includes('\t') ? s.split('\n').map(l => l.split('\t')) : parseCSV(s);
}

// ------------------------------------------------------------------ the file format
const STYLE_KEYS = ['fmt', 'align', 'bold', 'fill', 'border'];
const styleStr = s => STYLE_KEYS.filter(k => s[k] != null && s[k] !== false).map(k => (k === 'bold' ? 'bold' : `${k}=${s[k]}`)).join(' ');
function parseStyle(parts) {
  const s = {};
  for (const p of parts) {
    if (p === 'bold') s.bold = true;
    else { const [k, v] = p.split('='); if (STYLE_KEYS.includes(k) && v) s[k] = v; }
  }
  return s;
}

/** Text → Sheet. Works for .sheet and plain .csv files. */
export function parseSheet(text) {
  const sh = new Sheet();
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  if (/^#sheet\b/.test(lines[0] || '')) {
    for (; i < lines.length && lines[i][0] === '#'; i++) {
      const m = /^#(\w+)\s*(.*)$/.exec(lines[i]);
      if (!m) continue;
      const [, key, rest] = m;
      if (key === 'title') sh.title = rest.trim();
      else if (key === 'freeze') sh.freeze = Math.max(0, parseInt(rest, 10) || 0);
      else if (key === 'widths') for (const w of rest.split(/\s+/)) { const [c, px] = w.split('='); if (c && +px) sh.widths[colIndex(c)] = Math.round(+px); }
      else if (key === 'style') {
        const [ref, ...parts] = rest.trim().split(/\s+/);
        const g = parseRange(ref);
        if (!g) continue;
        const s = parseStyle(parts);
        for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) sh.style.set(r + ',' + c, { ...(sh.style.get(r + ',' + c) || {}), ...s });
      }
    }
  }
  parseCSV(lines.slice(i).join('\n')).forEach((row, r) => row.forEach((v, c) => { if (v !== '') sh.raw.set(r + ',' + c, v); }));
  sh.relinkAll();
  return sh;
}

/** The cell texts as rows (to the used extent). */
export function rowsOf(sh) {
  const { rows, cols } = sh.dataExtent();
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => sh.get(r, c)));
}

/** Sheet → text. `csv: true` writes plain CSV (no header). */
export function serializeSheet(sh, { csv = false } = {}) {
  const body = toCSV(rowsOf(sh));
  if (csv) return body + (body ? '\n' : '');
  const head = ['#sheet 1'];
  if (sh.title) head.push('#title ' + sh.title);
  const ws = Object.entries(sh.widths).filter(([, w]) => w).sort((a, b) => a[0] - b[0]).map(([c, w]) => `${colName(+c)}=${Math.round(w)}`);
  if (ws.length) head.push('#widths ' + ws.join(' '));
  if (sh.freeze) head.push('#freeze ' + sh.freeze);
  head.push(...styleLines(sh));
  return head.join('\n') + '\n' + body + (body ? '\n' : '');
}

/** Style map → "#style RANGE ..." lines: runs along rows, merged down when rows repeat. */
function styleLines(sh) {
  const byRow = new Map();
  for (const [k, s] of sh.style) {
    const [r, c] = k.split(',').map(Number);
    const str = styleStr(s);
    if (!str) continue;
    if (!byRow.has(r)) byRow.set(r, []);
    byRow.get(r).push({ c, str });
  }
  const runs = []; // { r1, r2, c1, c2, str }
  for (const r of [...byRow.keys()].sort((a, b) => a - b)) {
    const cells = byRow.get(r).sort((a, b) => a.c - b.c);
    let cur = null;
    for (const x of cells) {
      if (cur && x.c === cur.c2 + 1 && x.str === cur.str) cur.c2 = x.c;
      else { cur = { r1: r, r2: r, c1: x.c, c2: x.c, str: x.str }; runs.push(cur); }
    }
  }
  // merge vertically: same columns + style on the next row
  const out = [];
  for (const run of runs) {
    const prev = out.find(o => o.r2 === run.r1 - 1 && o.c1 === run.c1 && o.c2 === run.c2 && o.str === run.str);
    if (prev) prev.r2 = run.r1; else out.push({ ...run });
  }
  return out.map(o => `#style ${rangeName(o)} ${o.str}`);
}

// ------------------------------------------------------------------ moving formulas around
/** Shift the relative references in a formula by (dr, dc) — for copy/paste and fill. */
export function shiftFormula(text, dr, dc) {
  if (!text || text[0] !== '=') return text;
  return mapRefs(text, (r, c, absR, absC) => [absR ? r : r + dr, absC ? c : c + dc]);
}
/** Rewrite references when rows/columns are inserted or deleted. `axis` 'r'|'c'; at index; n > 0 insert, n < 0 delete. */
export function adjustFormula(text, axis, at, n) {
  if (!text || text[0] !== '=') return text;
  const del = n < 0 ? -n : 0;
  const move = (i, end) => {
    if (n > 0) return i >= at ? i + n : i;
    if (i < at) return i;
    if (i >= at + del) return i - del;
    return end === 'single' ? null : end === 'start' ? at : at - 1;
  };
  return mapRefs(text, (r, c) => {
    if (axis === 'r') { const v = move(r, 'single'); return v == null ? null : [v, c]; }
    const v = move(c, 'single'); return v == null ? null : [r, v];
  }, (g) => {
    const a = axis === 'r' ? [g.r1, g.r2] : [g.c1, g.c2];
    let s = move(a[0], 'start'), e = move(a[1], 'end');
    if (n < 0 && a[0] >= at && a[1] < at + del) return null;
    if (e < s) return null;
    return axis === 'r' ? { ...g, r1: s, r2: e } : { ...g, c1: s, c2: e };
  });
}
/** Walk references outside string literals. fn(r, c, absR, absC) → [r, c] | null (#REF!). */
function mapRefs(text, fn, rangeFn) {
  let out = '', i = 0;
  const s = text;
  const re = /(\$?)([A-Z]{1,3})(\$?)(\d+)(?::(\$?)([A-Z]{1,3})(\$?)(\d+))?(?![A-Z0-9_(])/iy;
  while (i < s.length) {
    if (s[i] === '"') { const j = s.indexOf('"', i + 1); const end = j < 0 ? s.length : j + 1; out += s.slice(i, end); i = end; continue; }
    // only match at a token boundary
    if (/[A-Z0-9_$.]/i.test(s[i - 1] || '') && i > 0) { out += s[i++]; continue; }
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) { out += s[i++]; continue; }
    const one = (dA, col, dB, row) => {
      const r = +row - 1, c = colIndex(col);
      const res = fn(r, c, !!dB, !!dA);
      if (!res || res[0] < 0 || res[1] < 0) return null;
      return dA + colName(res[1]) + dB + (res[0] + 1);
    };
    if (m[6]) {
      if (rangeFn) {
        const g = { r1: +m[4] - 1, c1: colIndex(m[2]), r2: +m[8] - 1, c2: colIndex(m[6]) };
        const ng = rangeFn(g);
        out += ng ? `${m[1]}${colName(ng.c1)}${m[3]}${ng.r1 + 1}:${m[5]}${colName(ng.c2)}${m[7]}${ng.r2 + 1}` : '#REF!';
      } else {
        const a = one(m[1], m[2], m[3], m[4]), b = one(m[5], m[6], m[7], m[8]);
        out += a && b ? a + ':' + b : '#REF!';
      }
    } else out += one(m[1], m[2], m[3], m[4]) ?? '#REF!';
    i += m[0].length;
  }
  return out;
}
