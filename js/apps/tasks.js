// Tasks — To-dos as small documents. (Placeholder: being built.)
import { h } from '../core/util.js';

class App {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('Tasks');
    el.append(h('div', { class: 'app-placeholder' }, 'Tasks'));
  }
  serialize() { return {}; }
  getMenu() { return [{ title: 'File', items: [{ label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('tasks', {}) }] }]; }
  getInspector() { return { scope: 'tasks', sections: [] }; }
}

export default {
  id: 'tasks', name: 'Tasks', icon: 'check', description: 'To-dos as small documents', keywords: 'todo reminders checklist due',
  create: () => new App(),
};
