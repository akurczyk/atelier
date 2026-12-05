// Calculator: a floating window by default; history lives in the inspector.
import { h, toast } from '../core/util.js';
import { evaluate, formatNumber } from '../core/mathparse.js';

const KEYS = [
  ['C', 'clear'], ['(', '('], [')', ')'], ['÷', '/'],
  ['7'], ['8'], ['9'], ['×', '*'],
  ['4'], ['5'], ['6'], ['−', '-'],
  ['1'], ['2'], ['3'], ['+'],
  ['0'], ['.'], ['⌫', 'back'], ['=', 'eq'],
];

// Unit conversion: factors to a base unit (temperature is special-cased).
const UNITS = {
  length: { label: 'Length', units: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 } },
  weight: { label: 'Weight', units: { g: 1, kg: 1000, t: 1e6, oz: 28.349523125, lb: 453.59237 } },
  volume: { label: 'Volume', units: { ml: 0.001, l: 1, 'cup (US)': 0.2365882365, 'pint (US)': 0.473176473, 'gal (US)': 3.785411784 } },
  temp: { label: 'Temperature', units: { '°C': 'c', '°F': 'f', K: 'k' } },
  data: { label: 'Data', units: { B: 1, KB: 1024, MB: 1048576, GB: 1073741824, TB: 1099511627776 } },
  time: { label: 'Time', units: { s: 1, min: 60, h: 3600, day: 86400, week: 604800 } },
};
function convert(cat, v, from, to) {
  if (cat === 'temp') {
    const c = from === '°C' ? v : from === '°F' ? (v - 32) * 5 / 9 : v - 273.15;
    return to === '°C' ? c : to === '°F' ? c * 9 / 5 + 32 : c + 273.15;
  }
  const u = UNITS[cat].units;
  return v * u[from] / u[to];
}

class Calculator {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.expr = params.expr || '';
    this.history = params.history || [];
    this.degrees = !!params.degrees;
    this.memory = params.memory || 0;
    this.conv = params.conv || { cat: 'length', from: 'km', to: 'mi' };
    this.exprEl = h('input', { class: 'calc-expr', value: this.expr, spellcheck: false, 'aria-label': 'Expression' });
    this.resEl = h('div', { class: 'calc-res' });
    const pad = h('div', { class: 'calc-pad' }, KEYS.map(([label, v]) => {
      const b = h('button', { class: 'calc-key' + (v === 'eq' ? ' eq' : /[÷×−+()]/.test(label) ? ' op' : label === 'C' || label === '⌫' ? ' fn' : '') }, label);
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => this.press(v || label));
      return b;
    }));
    el.append(h('div', { class: 'calc' }, h('div', { class: 'calc-display' }, this.exprEl, this.resEl), pad));
    this.exprEl.addEventListener('input', () => { this.expr = this.exprEl.value; this.preview(); });
    this.exprEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === '=') { e.preventDefault(); this.press('eq'); } if (e.key === 'Escape') this.press('clear'); });
    ctx.setTitle('Calculator');
    this.preview();
  }
  focus() { this.exprEl.focus({ preventScroll: true }); }
  serialize() { return { expr: this.expr, history: this.history.slice(-30), degrees: this.degrees, memory: this.memory, conv: this.conv }; }
  /** The current value: the expression's result, or 0. */
  value() { try { return this.expr.trim() ? evaluate(this.expr, { degrees: this.degrees }) : 0; } catch { return NaN; } }
  mem(op) {
    const v = this.value();
    if (op === 'clear') this.memory = 0;
    else if (op === 'recall') { this.expr += formatNumber(this.memory); this.exprEl.value = this.expr; this.preview(); }
    else if (!Number.isNaN(v)) this.memory += op === 'add' ? v : -v;
    this.ctx.refresh(); this.ctx.persist();
  }
  setConv(patch) {
    Object.assign(this.conv, patch);
    const units = Object.keys(UNITS[this.conv.cat].units);
    if (!units.includes(this.conv.from)) this.conv.from = units[0];
    if (!units.includes(this.conv.to)) this.conv.to = units[1];
    this.ctx.refresh(); this.ctx.persist();
  }
  preview() {
    this.ctx.refresh();
    try { this.resEl.textContent = this.expr.trim() ? '= ' + formatNumber(evaluate(this.expr, { degrees: this.degrees })) : '0'; this.resEl.classList.remove('err'); }
    catch { this.resEl.classList.add('err'); }
  }
  press(v) {
    if (v === 'clear') this.expr = '';
    else if (v === 'back') this.expr = this.expr.slice(0, -1);
    else if (v === 'eq') {
      try {
        const r = formatNumber(evaluate(this.expr, { degrees: this.degrees }));
        this.history.unshift({ expr: this.expr, r });
        this.history = this.history.slice(0, 30);
        this.expr = r;
        this.ctx.refresh();
        this.ctx.persist();
      } catch (e) { this.resEl.textContent = e.message; this.resEl.classList.add('err'); this.exprEl.value = this.expr; return; }
    } else this.expr += v;
    this.exprEl.value = this.expr;
    this.preview();
    this.exprEl.focus();
  }
  acceptsDrop(p) { return p.type === 'text'; }
  onDrop(p) { this.expr += p.text; this.exprEl.value = this.expr; this.preview(); }
  getMenu() {
    return [{ title: 'File', items: [
      { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('calculator', {}) },
    ] }, { title: 'Edit', items: [
      { label: 'Copy Result', icon: 'copy', action: () => { const t = this.resEl.textContent.replace(/^= /, ''); navigator.clipboard?.writeText(t).catch(() => {}); toast('Copied ' + t); }, pin: true },
      { label: 'Clear', icon: 'x', action: () => this.press('clear') },
      { label: 'Clear History', icon: 'trash', disabled: !this.history.length, action: () => this.clearHistory() },
    ] }];
  }
  clearHistory() {
    const before = this.history;
    this.history = []; this.ctx.refresh(); this.ctx.persist();
    toast('History cleared', { undo: () => { this.history = before; this.ctx.refresh(); this.ctx.persist(); } });
  }
  getInspector() {
    return { scope: 'calculator', sections: [
      { title: 'History', fields: [{
        type: 'list', id: 'hist', empty: 'Results appear here',
        items: this.history.map((x, i) => ({ id: i + x.expr, label: x.r, sub: x.expr, labelStyle: 'font-variant-numeric:tabular-nums;font-weight:600', action: () => { this.expr = x.expr; this.exprEl.value = x.expr; this.preview(); } })),
      }] },
      { title: 'Memory', collapsed: true, fields: [
        { type: 'info', id: 'm', rows: [['Memory', formatNumber(this.memory)]] },
        { type: 'buttons', id: 'mb', grow: true, buttons: [
          { label: 'M+', title: 'Add the current value to memory', action: () => this.mem('add') },
          { label: 'M−', title: 'Subtract the current value from memory', action: () => this.mem('sub') },
          { label: 'MR', title: 'Insert the memory into the expression', action: () => this.mem('recall') },
          { label: 'MC', title: 'Clear memory', disabled: !this.memory, action: () => this.mem('clear') },
        ] },
      ] },
      (() => {
        const c = this.conv, units = Object.keys(UNITS[c.cat].units), v = this.value();
        const out = Number.isNaN(v) ? '—' : formatNumber(Math.round(convert(c.cat, v, c.from, c.to) * 1e6) / 1e6);
        return { title: 'Convert', collapsed: true, fields: [
          { type: 'select', id: 'ccat', label: 'Quantity', value: c.cat, options: Object.entries(UNITS).map(([k, u]) => ({ value: k, label: u.label })), onChange: k => this.setConv({ cat: k }) },
          { type: 'select', id: 'cfrom-' + c.cat, label: 'From', value: c.from, options: units.map(u => ({ value: u, label: u })), onChange: u => this.setConv({ from: u }) },
          { type: 'select', id: 'cto-' + c.cat, label: 'To', value: c.to, options: units.map(u => ({ value: u, label: u })), onChange: u => this.setConv({ to: u }) },
          { type: 'info', id: 'cres', rows: [[`${Number.isNaN(v) ? '—' : formatNumber(v)} ${c.from}`, `${out} ${c.to}`]] },
          { type: 'buttons', id: 'cuse', grow: true, buttons: [
            { label: 'Use Result', disabled: out === '—', action: () => { this.expr = out.replace(/\s/g, ''); this.exprEl.value = this.expr; this.preview(); } },
            { label: 'Swap', action: () => this.setConv({ from: c.to, to: c.from }) },
          ] },
        ] };
      })(),
      { title: 'Angles', collapsed: true, fields: [{ type: 'segmented', id: 'ang', value: this.degrees ? 'deg' : 'rad', options: [{ value: 'rad', label: 'Radians' }, { value: 'deg', label: 'Degrees' }], onChange: v => { this.degrees = v === 'deg'; this.preview(); this.ctx.persist(); } }] },
      { title: 'Functions', collapsed: true, fields: [{ type: 'note', text: 'sqrt, sin, cos, tan, log, ln, abs, round, pi, e, ^ and ! work too — also in the Launcher.' }] },
    ] };
  }
}

export default {
  id: 'calculator', name: 'Calculator', icon: 'calculator', description: 'Quick arithmetic', keywords: 'math sum numbers',
  defaultMode: 'float', defaultSize: { w: 340, h: 500 },
  create: () => new Calculator(),
};
