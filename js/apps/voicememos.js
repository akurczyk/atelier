// Voice Memos — Recordings kept as files. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Voice Memos');
    el.append(h('div', { class: 'app-placeholder' }, 'Voice Memos'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('voicememos', {}) }] }]; }
  getInspector() { return { scope: 'voicememos', sections: [] }; }
}

export default {
  id: 'voicememos', name: 'Voice Memos', icon: 'mic', description: 'Recordings kept as files', keywords: 'record audio microphone memo',
  create: () => new App(),
};
