// Clock — World time, alarms and timers as documents. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Clock');
    el.append(h('div', { class: 'app-placeholder' }, 'Clock'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('clock', {}) }] }]; }
  getInspector() { return { scope: 'clock', sections: [] }; }
}

export default {
  id: 'clock', name: 'Clock', icon: 'clock', description: 'World time, alarms and timers as documents', keywords: 'time timer alarm stopwatch world',
  create: () => new App(),
};
