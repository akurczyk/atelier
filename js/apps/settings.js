// System Settings. The window body reuses the same declarative renderer as the
// inspector; the inspector shows section navigation.
import { h, toast } from '../core/util.js';
import { settings, defaults } from '../core/settings.js';
import { wallpapers, wallpaperThumb } from '../core/wallpapers.js';
import { bus } from '../core/bus.js';
import { renderForm } from '../core/inspector.js';
import { wipeAndReload } from '../core/storage.js';

const ACCENTS = ['#2f7cf6', '#7c5cff', '#e0457b', '#ef4444', '#f97316', '#d4a20b', '#16a34a', '#0891b2', '#6b7280'];
const SECTIONS = [
  ['appearance', 'Appearance', 'palette'], ['wallpaper', 'Wallpaper', 'image'], ['layout', 'Layout & Material', 'grid'],
  ['corners', 'Hot Corners', 'corner-dr'], ['startup', 'Startup', 'file-text'], ['data', 'Storage', 'save'],
];

class Settings {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.section = params.section || 'appearance';
    this.form = h('div', { class: 'settings-form form-large' });
    this.scroller = h('div', { class: 'settings-scroll' }, h('h1', { class: 'settings-h1' }, 'Settings'), this.form);
    el.append(this.scroller);
    this.scroller.addEventListener('scroll', () => this.trackSection());
    const re = () => { this.draw(); this.ctx.refresh(); };
    this.offs = [bus.on('settings', re)];
    this.draw();
    ctx.setTitle('Settings');
    if (params.section) requestAnimationFrame(() => this.scrollTo(params.section, false));
    ctx.emit('selectionchange', { section: this.section });
  }
  unmount() { this.offs.forEach(o => o()); }
  serialize() { return { section: this.section }; }

  scrollTo(id, smooth = true) {
    const idx = SECTIONS.findIndex(s => s[0] === id);
    const el = this.form.querySelectorAll('.insp-section')[idx];
    if (el) this.scroller.scrollTo({ top: el.offsetTop - 70, behavior: smooth ? 'smooth' : 'auto' });
    this.section = id;
    this.ctx.emit('selectionchange', { section: id });
  }
  trackSection() {
    const secs = [...this.form.querySelectorAll('.insp-section')];
    const top = this.scroller.scrollTop + 120;
    let cur = SECTIONS[0][0];
    secs.forEach((s, i) => { if (s.offsetTop <= top) cur = SECTIONS[i][0]; });
    if (cur !== this.section) { this.section = cur; this.ctx.emit('selectionchange', { section: cur }); }
  }

  async resetAll() {
    const ok = await this.ctx.confirm({ title: 'Reset Atelier?', message: 'This erases all files and settings stored in this browser, then reloads.', ok: 'Reset Everything', danger: true });
    if (!ok) return;
    wipeAndReload();
  }

  draw() {
    const s = settings.all();
    const set = k => v => settings.set(k, v);
    renderForm(this.form, { sections: [
      { title: 'Appearance', fields: [
        { type: 'segmented', id: 'theme', label: 'Theme', value: s.theme, options: [{ value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' }, { value: 'auto', label: 'Auto', icon: 'contrast' }], onChange: set('theme') },
        { type: 'color', id: 'accent', label: 'Accent color', value: s.accent, swatches: ACCENTS, onChange: set('accent') },
        { type: 'slider', id: 'fs', label: 'Text size', min: 13, max: 19, value: s.fontSize, default: defaults.fontSize, unit: ' px', onInput: set('fontSize') },
        { type: 'toggle', id: 'motion', label: 'Animations', value: s.motion, onChange: set('motion') },
        { type: 'toggle', id: 'rtrans', label: 'Reduce transparency', value: !!s.reduceTransparency, onChange: set('reduceTransparency') },
        { type: 'note', text: 'Animations also turn off automatically when the system asks for reduced motion.' },
      ] },
      { title: 'Wallpaper', fields: [
        { type: 'gallery', id: 'wp', value: s.wallpaper, options: Object.entries(wallpapers).map(([id, w]) => ({ value: id, label: w.name, css: wallpaperThumb(id, s.wallpaperColor, settings.resolvedTheme()) })), onChange: set('wallpaper') },
        { type: 'note', text: 'Most of the newer pictures have a light and a dark version that follow the Theme setting.' },
        { type: 'color', id: 'wpc', label: 'Color wallpaper', value: s.wallpaperColor, swatches: ['#6f8fd6', '#d67f6f', '#6fb59a', '#a78bd6', '#d6b46f', '#3d4452', '#e9e4da'], onChange: v => { settings.set('wallpaperColor', v); settings.set('wallpaper', 'solid'); }, onInput: v => { settings.set('wallpaperColor', v); settings.set('wallpaper', 'solid'); } },
      ] },
      { title: 'Layout & Material', fields: [
        { type: 'slider', id: 'gap', label: 'Gap around windows and panels', min: 0, max: 32, value: s.gap, default: defaults.gap, unit: ' px', onInput: set('gap') },
        { type: 'slider', id: 'tr', label: 'Panel opacity', min: 0.3, max: 1, step: 0.02, value: s.translucency, default: defaults.translucency, format: v => Math.round(v * 100) + '%', onInput: set('translucency') },
        { type: 'slider', id: 'sr', label: 'Screen corner radius', min: 0, max: 44, value: s.screenRadius, default: defaults.screenRadius, unit: ' px', onInput: set('screenRadius') },
      ] },
      { title: 'Hot Corners', fields: [
        { type: 'slider', id: 'dwell', label: 'Dwell time before a corner triggers', min: 0, max: 800, step: 10, value: s.dwell, default: defaults.dwell, unit: ' ms', onInput: set('dwell') },
        { type: 'note', text: 'Bottom-left opens the Launcher. Bottom-right opens All Windows (both are also the first two buttons in the Dock). While dragging an object, the corners spring-load: All Windows switches to a window on hover, the Launcher delivers the object to the window you type.' },
      ] },
      { title: 'Startup', fields: [
        { type: 'toggle', id: 'welcome', label: 'Show the welcome document at startup', value: s.welcomeAtStartup, onChange: set('welcomeAtStartup') },
        { type: 'note', text: 'Opens Atelier.pdf (in Home/Documents) in Preview when Atelier loads. Otherwise the desktop starts empty.' },
      ] },
      { title: 'Storage', fields: [
        { type: 'note', text: 'Files and settings are saved in this browser’s localStorage. Windows are not: the desktop starts empty on every load.' },
        { type: 'buttons', id: 'rs', buttons: [{ label: 'Restore Default Settings', action: () => this.restoreDefaults() }, { label: 'Reset Everything…', danger: true, action: () => this.resetAll() }] },
      ] },
    ] }, 'settings');
  }

  getMenu() {
    return [{ title: 'File', items: [
      { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('settings', { section: this.section }) },
      '-',
      { label: 'Restore Default Settings', icon: 'rotate-ccw', action: () => this.restoreDefaults() },
    ] }, { title: 'Go', items: SECTIONS.map(([id, label, ic]) => ({ label, icon: ic, checked: this.section === id, action: () => this.scrollTo(id) })) }];
  }
  /** Back to the defaults at once; the toast's Undo puts the previous values back. */
  restoreDefaults() {
    const before = settings.all();
    settings.reset();
    toast('Default settings restored', { undo: () => Object.entries(before).forEach(([k, v]) => settings.set(k, v)) });
  }

  getInspector() {
    return { scope: 'settings', sections: [
      { title: 'Sections', fields: [{
        type: 'list', id: 'nav',
        items: SECTIONS.map(([id, label, ic]) => ({ id, label, icon: ic, active: this.section === id, action: () => this.scrollTo(id) })),
      }] },
      { title: 'About', collapsed: true, fields: [
        { type: 'note', text: 'Changes apply instantly and are remembered across reloads.' },
      ] },
    ] };
  }
}

export default {
  id: 'settings', name: 'Settings', icon: 'settings', description: 'Appearance, wallpaper, layout, hot corners, startup', keywords: 'preferences system control panel',
  create: () => new Settings(),
};
