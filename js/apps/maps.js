// Maps — Places are documents. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Maps');
    el.append(h('div', { class: 'app-placeholder' }, 'Maps'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('maps', {}) }] }]; }
  getInspector() { return { scope: 'maps', sections: [] }; }
}

export default {
  id: 'maps', name: 'Maps', icon: 'map-pin', description: 'Places are documents', keywords: 'map place location pin directions',
  create: () => new App(),
};
