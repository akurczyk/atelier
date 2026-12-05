// Reader — A reading list with highlights that become notes. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Reader');
    el.append(h('div', { class: 'app-placeholder' }, 'Reader'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('reader', {}) }] }]; }
  getInspector() { return { scope: 'reader', sections: [] }; }
}

export default {
  id: 'reader', name: 'Reader', icon: 'bookmark', description: 'A reading list with highlights that become notes', keywords: 'read later articles highlights pdf',
  create: () => new App(),
};
