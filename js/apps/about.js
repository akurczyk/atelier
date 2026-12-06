// About Atelier: what this is, who made it, and the credits. One window at a time (openAbout).
import { h, toast } from '../core/util.js';
import { appIcon } from '../core/appicons.js';
import { vfs } from '../core/vfs.js';

export const LINKS = {
  repo: 'https://github.com/akurczyk/atelier',
  site: 'https://akurczyk.github.io/atelier/',
  github: 'https://github.com/akurczyk',
  linkedin: 'https://www.linkedin.com/in/akurczyk',
  wallpaper: 'https://www.basicappleguy.com',
};

// External sites refuse to be framed, so links open in a real browser tab.
const ext = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

class About {
  mount(el, params, ctx) {
    this.ctx = ctx;
    ctx.setTitle('About Atelier');
    el.append(h('div', { class: 'about' },
      h('div', { class: 'about-icon' }, appIcon({ id: 'about' }, 88)),
      h('h1', {}, 'Atelier'),
      h('p', { class: 'about-tag' }, 'A document-oriented desktop, in the browser'),
      h('p', {}, 'A design experiment: what it feels like to work with documents instead of applications — every thing is its own window, every tool lives in one inspector, and everything is a file with properties, as on the Xerox Star. The apps are simplified and all their data is made up.'),
      h('dl', { class: 'about-rows' },
        h('dt', {}, 'Made by'), h('dd', {}, ext(LINKS.github, 'akurczyk'), ' · ', ext(LINKS.linkedin, 'LinkedIn')),
        h('dt', {}, 'Source'), h('dd', {}, ext(LINKS.repo, 'github.com/akurczyk/atelier')),
        h('dt', {}, 'Desktop picture'), h('dd', {}, '“Tiger” by ', ext(LINKS.wallpaper, 'Basic Apple Guy'), ', used with permission'),
        h('dt', {}, 'Licence'), h('dd', {}, 'GNU GPL 3.0 or later'),
        h('dt', {}, 'Also'), h('dd', {}, ext('https://lucide.dev', 'Lucide'), ' icons (ISC) · ', ext('https://rsms.me/inter/', 'Inter'), ' (OFL) · ', ext('https://www.naturalearthdata.com', 'Natural Earth'), ' maps'),
      ),
    ));
  }
  serialize() { return {}; }
  welcome() { const n = vfs.get('atelier-pdf'); if (n) this.ctx.openNode(n); else toast('The welcome document was deleted'); }
  copy(url) { navigator.clipboard?.writeText(url).then(() => toast('Link copied'), () => {}); }
  getMenu() {
    return [{ title: 'File', items: [
      { label: 'Open Welcome Document', icon: 'file', action: () => this.welcome() },
      '-',
      { label: 'Copy Link to Source Code', icon: 'link', action: () => this.copy(LINKS.repo) },
    ] }];
  }
  getInspector() {
    return { sections: [
      { title: 'Atelier', fields: [
        { type: 'buttons', id: 'acts', grow: true, buttons: [{ label: 'Welcome Document', icon: 'file', action: () => this.welcome() }] },
        { type: 'note', id: 'n', text: 'Atelier.pdf explains the idea, its history from the Xerox Star to NeXT, and how to find your way around.' },
      ] },
    ] };
  }
}

/** Show the About window, reusing an open one. */
export async function openAbout() {
  const { wm } = await import('../core/wm.js');
  const w = wm.list().find(x => x.appId === 'about');
  if (w) { if (w.minimized) wm.unminimize(w.id); wm.focus(w.id); } else wm.open('about', {});
}

export default {
  id: 'about', name: 'About Atelier', icon: 'info', description: 'What Atelier is, who made it, credits',
  keywords: 'about atelier version credits licence license author github source',
  defaultMode: 'float', defaultSize: { w: 520, h: 560 },
  create: () => new About(),
};
