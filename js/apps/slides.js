// Slides — Presentations: a folder of pages. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Slides');
    el.append(h('div', { class: 'app-placeholder' }, 'Slides'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('slides', {}) }] }]; }
  getInspector() { return { scope: 'slides', sections: [] }; }
}

export default {
  id: 'slides', name: 'Slides', icon: 'layers', description: 'Presentations: a folder of pages', keywords: 'presentation deck keynote powerpoint slideshow',
  create: () => new App(),
};
