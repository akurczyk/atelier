// Archive Utility — Pack and unpack folders. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Archive Utility');
    el.append(h('div', { class: 'app-placeholder' }, 'Archive Utility'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('archive', {}) }] }]; }
  getInspector() { return { scope: 'archive', sections: [] }; }
}

export default {
  id: 'archive', name: 'Archive Utility', icon: 'archive', description: 'Pack and unpack folders', keywords: 'zip compress archive unpack',
  create: () => new App(),
};
