// Photos — Albums, people and places — all made of file properties. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Photos');
    el.append(h('div', { class: 'app-placeholder' }, 'Photos'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('photos', {}) }] }]; }
  getInspector() { return { scope: 'photos', sections: [] }; }
}

export default {
  id: 'photos', name: 'Photos', icon: 'image', description: 'Albums, people and places — all made of file properties', keywords: 'photo picture album gallery images',
  create: () => new App(),
};
