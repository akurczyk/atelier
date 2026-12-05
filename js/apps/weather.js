// Weather — Forecasts for (fictional) places. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Weather');
    el.append(h('div', { class: 'app-placeholder' }, 'Weather'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('weather', {}) }] }]; }
  getInspector() { return { scope: 'weather', sections: [] }; }
}

export default {
  id: 'weather', name: 'Weather', icon: 'sun', description: 'Forecasts for (fictional) places', keywords: 'forecast temperature rain',
  create: () => new App(),
};
