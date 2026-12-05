// Sheets — Spreadsheets, one document per sheet. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Sheets');
    el.append(h('div', { class: 'app-placeholder' }, 'Sheets'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('sheets', {}) }] }]; }
  getInspector() { return { scope: 'sheets', sections: [] }; }
}

export default {
  id: 'sheets', name: 'Sheets', icon: 'grid', description: 'Spreadsheets, one document per sheet', keywords: 'spreadsheet table numbers excel calc formula',
  create: () => new App(),
};
