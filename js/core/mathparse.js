// Safe arithmetic expression evaluator (recursive descent, no eval).
const FN = {
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, exp: Math.exp,
  ln: Math.log, log: Math.log10, log2: Math.log2, min: Math.min, max: Math.max, pow: Math.pow,
  sin: x => Math.sin(toRad(x)), cos: x => Math.cos(toRad(x)), tan: x => Math.tan(toRad(x)),
  asin: x => fromRad(Math.asin(x)), acos: x => fromRad(Math.acos(x)), atan: x => fromRad(Math.atan(x)),
};
const CONST = { pi: Math.PI, e: Math.E, tau: Math.PI * 2, phi: (1 + Math.sqrt(5)) / 2 };
let deg = false;
const toRad = x => (deg ? x * Math.PI / 180 : x);
const fromRad = x => (deg ? x * 180 / Math.PI : x);

function tokenize(src) {
  const s = src.replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i));
    if (num) { out.push({ t: 'n', v: parseFloat(num[0]) }); i += num[0].length; continue; }
    const id = /^[a-z_][a-z0-9_]*/i.exec(s.slice(i));
    if (id) { out.push({ t: 'id', v: id[0].toLowerCase() }); i += id[0].length; continue; }
    if (s.startsWith('**', i)) { out.push({ t: 'op', v: '^' }); i += 2; continue; }
    if ('+-*/^%()!,'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    throw new Error('Unexpected “' + c + '”');
  }
  return out;
}

export function evaluate(src, { degrees = false } = {}) {
  deg = degrees;
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p], next = () => toks[p++];
  const isOp = v => peek()?.t === 'op' && peek().v === v;
  function expr() {
    let v = term();
    while (isOp('+') || isOp('-')) { const o = next().v; const r = term(); v = o === '+' ? v + r : v - r; }
    return v;
  }
  function term() {
    let v = unary();
    for (;;) {
      if (isOp('*') || isOp('/') || isOp('%')) {
        const o = next().v; const r = unary();
        v = o === '*' ? v * r : o === '/' ? v / r : v % r;
      } else if (peek() && (peek().t === 'n' || peek().t === 'id' || isOp('('))) {
        v *= unary(); // implicit multiplication: 2pi, 3(4+1)
      } else break;
    }
    return v;
  }
  function unary() {
    if (isOp('-')) { next(); return -unary(); }
    if (isOp('+')) { next(); return unary(); }
    return power();
  }
  function power() {
    let b = postfix();
    if (isOp('^')) { next(); b = Math.pow(b, unary()); }
    return b;
  }
  function postfix() {
    let v = primary();
    while (isOp('!')) { next(); if (v < 0 || v > 170 || !Number.isInteger(v)) throw new Error('Bad factorial'); let f = 1; for (let i = 2; i <= v; i++) f *= i; v = f; }
    return v;
  }
  function primary() {
    const t = next();
    if (!t) throw new Error('Unexpected end');
    if (t.t === 'n') return t.v;
    if (t.t === 'op' && t.v === '(') { const v = expr(); if (!isOp(')')) throw new Error('Missing )'); next(); return v; }
    if (t.t === 'id') {
      if (t.v in CONST) return CONST[t.v];
      if (t.v in FN) {
        if (!isOp('(')) throw new Error('Expected ( after ' + t.v);
        next();
        const args = [expr()];
        while (peek()?.t === 'op' && peek().v === ',') { next(); args.push(expr()); }
        if (!isOp(')')) throw new Error('Missing )');
        next();
        return FN[t.v](...args);
      }
      throw new Error('Unknown “' + t.v + '”');
    }
    throw new Error('Unexpected “' + t.v + '”');
  }
  const v = expr();
  if (p < toks.length) throw new Error('Unexpected “' + toks[p].v + '”');
  return v;
}

/** Returns a formatted result or null when the string doesn't look like math. */
export function tryCalc(q) {
  const s = q.trim();
  if (!s || !/\d|pi|tau/i.test(s)) return null;
  if (!/[-+*/^%()!×÷]|sqrt|sin|cos|tan|log|ln|pi|abs/i.test(s)) return null;
  if (/^[a-z ]+$/i.test(s)) return null;
  try {
    const v = evaluate(s);
    if (typeof v !== 'number' || Number.isNaN(v)) return null;
    return formatNumber(v);
  } catch { return null; }
}

export function formatNumber(v, digits = 12) {
  if (!Number.isFinite(v)) return v > 0 ? '∞' : v < 0 ? '−∞' : 'NaN';
  if (Math.abs(v) >= 1e15 || (Math.abs(v) < 1e-9 && v !== 0)) return v.toExponential(6).replace(/\.?0+e/, 'e');
  return String(parseFloat(v.toPrecision(digits)));
}
