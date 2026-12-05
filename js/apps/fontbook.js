// Font Book — Fonts as documents with specimen pages. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Font Book');
    el.append(h('div', { class: 'app-placeholder' }, 'Font Book'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('fontbook', {}) }] }]; }
  getInspector() { return { scope: 'fontbook', sections: [] }; }
}

export default {
  id: 'fontbook', name: 'Font Book', icon: 'type', description: 'Fonts as documents with specimen pages', keywords: 'fonts typeface specimen typography',
  create: () => new App(),
};
