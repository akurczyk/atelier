// Image Viewer: shows pictures from the virtual FS. Adjustments are CSS filters,
// stored with the file so they survive reopening.
import { h, formatBytes, formatDate } from '../core/util.js';
import { icon } from '../core/icons.js';
import { vfs, TAG_COLORS } from '../core/vfs.js';
import { bus } from '../core/bus.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload } from '../core/payload.js';

const DEFAULT = { brightness: 100, contrast: 100, saturate: 100, hue: 0, rotate: 0, flip: false };

class Viewer {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.id = params.id || vfs.all().find(n => n.kind === 'image')?.id;
    this.zoom = 1;
    this.img = h('img', { class: 'viewer-img', alt: '', draggable: false });
    this.stage = h('div', { class: 'viewer-stage' }, this.img);
    // previous / next, the position counter and zoom live in the inspector
    el.append(this.stage);
    el.tabIndex = 0;
    el.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') this.step(-1);
      if (e.key === 'ArrowRight') this.step(1);
      if (e.key === ' ') { e.preventDefault(); this.toggleShow(); }
    });
    this.stage.addEventListener('dblclick', () => this.setZoom(this.zoom === 1 ? 2 : 1));
    dnd.draggable(this.img, () => (this.node ? fileToPayload(this.node) : null));
    new ResizeObserver(() => this.fit()).observe(this.stage);
    this.off = bus.on('vfs', ev => { if (!this.node) this.id = null; if (!ev.id || ev.id === this.id || ev.type !== 'update') this.show(false); });
    this.show();
  }
  unmount() { this.off?.(); this.stopShow(); }
  focus() { this.ctx.el.querySelector('.win-body').focus({ preventScroll: true }); }
  serialize() { return { id: this.id }; }
  get node() { return vfs.get(this.id); }
  get adj() { return { ...DEFAULT, ...(this.node?.meta?.adjust || {}) }; }

  show(emit = true) {
    const n = this.node;
    if (!n) { this.img.removeAttribute('src'); this.ctx.setTitle('No image'); return; }
    const src = vfs.imageURL(n);
    if (this.img.getAttribute('src') !== src) {
      this.img.src = src;
      this.img.classList.remove('fade'); void this.img.offsetWidth; this.img.classList.add('fade');
    }
    this.ctx.setTitle(n.name);
    this.apply();
    if (emit) this.ctx.emit('selectionchange', { id: n.id });
  }
  siblings() { const n = this.node; return n ? vfs.sorted(n.parent).filter(x => x.kind === 'image') : []; }
  step(d) {
    const s = this.siblings();
    if (s.length < 2) return;
    const i = s.findIndex(x => x.id === this.id);
    this.id = s[(i + d + s.length) % s.length].id;
    this.zoom = 1;
    this.show();
    this.ctx.persist();
  }
  // slideshow: steps through the folder's pictures
  get interval() { return this._iv || 4; }
  playShow() {
    this.stopShow();
    this.playing = true;
    this.timer = setInterval(() => this.step(1), this.interval * 1000);
    this.ctx.refresh();
  }
  stopShow() { clearInterval(this.timer); this.timer = null; if (this.playing) { this.playing = false; this.ctx.refresh(); } }
  toggleShow() { this.playing ? this.stopShow() : this.playShow(); }
  apply() {
    const a = this.adj;
    this.img.style.filter = `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturate}%) hue-rotate(${a.hue}deg)`;
    this.fit();
  }
  fit() {
    const n = this.node;
    if (!n) return;
    const a = this.adj, { w, h: hh } = vfs.imageSize(n);
    const sw = this.stage.clientWidth - 48, sh = this.stage.clientHeight - 48;
    const rotated = a.rotate % 180 !== 0;
    const s = Math.min(sw / (rotated ? hh : w), sh / (rotated ? w : hh)) * this.zoom;
    Object.assign(this.img.style, { width: w * s + 'px', height: hh * s + 'px', transform: `rotate(${a.rotate}deg) scaleX(${a.flip ? -1 : 1})` });
  }
  setAdj(patch, commit = true) {
    const n = this.node;
    if (!n) return;
    n.meta = { ...(n.meta || {}), adjust: { ...this.adj, ...patch } };
    this.apply();
    if (commit) { clearTimeout(this.t); this.t = setTimeout(() => vfs.update(n.id, { meta: n.meta }), 300); }
    this.ctx.refresh();
  }
  setZoom(z) { this.zoom = Math.round(Math.max(0.25, Math.min(4, z)) * 100) / 100; this.fit(); this.stage.classList.toggle('zoomed', this.zoom > 1); this.ctx.refresh(); }
  rotate(d) { this.setAdj({ rotate: (this.adj.rotate + d + 360) % 360 }); }

  acceptsDrop(p) { return p.type === 'file' && vfs.get(p.id)?.kind === 'image' && p.id !== this.id; }
  onDrop(p) { this.id = p.id; this.zoom = 1; this.show(); this.ctx.persist(); }

  getMenu() {
    const has = !!this.node;
    return [
      { title: 'File', items: [
        { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', disabled: !has, action: () => this.ctx.open('viewer', { id: this.id }) },
        '-',
        { label: 'Show in Files', icon: 'folder', disabled: !has, action: () => this.ctx.open('files', { id: this.node.parent }) },
        { label: 'Insert into New Document', icon: 'file-plus', disabled: !has, action: () => { const w = this.ctx.open('editor', {}); w?.inst.insertPayload(fileToPayload(this.node)); } },
      ] },
      { title: 'Image', items: [
        { label: 'Rotate Left', icon: 'rotate-ccw', shortcut: 'Mod+[', action: () => this.rotate(-90) },
        { label: 'Rotate Right', icon: 'rotate-cw', shortcut: 'Mod+]', action: () => this.rotate(90) },
        { label: 'Flip Horizontal', icon: 'flip-h', action: () => this.setAdj({ flip: !this.adj.flip }) },
        '-',
        { label: 'Reset Adjustments', action: () => this.setAdj({ ...DEFAULT }) },
      ] },
      { title: 'View', items: [
        { label: this.playing ? 'Stop Slideshow' : 'Start Slideshow', shortcut: 'Alt+P', action: () => this.toggleShow() },
        '-',
        { label: 'Previous Image', icon: 'chevron-left', action: () => this.step(-1) },
        { label: 'Next Image', icon: 'chevron-right', action: () => this.step(1) },
        '-',
        { label: 'Zoom In', icon: 'zoom-in', shortcut: 'Mod+=', action: () => this.setZoom(this.zoom * 1.25) },
        { label: 'Zoom Out', icon: 'zoom-out', shortcut: 'Mod+-', action: () => this.setZoom(this.zoom / 1.25) },
        { label: 'Fit to Window', shortcut: 'Mod+0', action: () => this.setZoom(1) },
      ] },
    ];
  }

  getInspector() {
    const n = this.node;
    if (!n) return { empty: 'No image. Drop a picture onto this window.' };
    const a = this.adj, { w, h: hh } = vfs.imageSize(n);
    const sib = this.siblings(), pos = sib.findIndex(x => x.id === n.id) + 1;
    return { scope: 'viewer', sections: [
      // 1 · always open: move through the pictures, look closer
      { title: 'Browse', fields: [
        { type: 'buttons', id: 'nav', buttons: [
          { icon: 'chevron-left', title: 'Previous image (←)', disabled: sib.length < 2, action: () => this.step(-1) },
          { icon: 'chevron-right', title: 'Next image (→)', disabled: sib.length < 2, action: () => this.step(1) },
          { icon: this.playing ? 'pause' : 'play', title: this.playing ? 'Stop slideshow (Space)' : 'Slideshow (Space)', active: this.playing, disabled: sib.length < 2, action: () => this.toggleShow() },
          { icon: 'zoom-out', title: 'Zoom out', action: () => this.setZoom(this.zoom / 1.25) },
          { icon: 'zoom-in', title: 'Zoom in', action: () => this.setZoom(this.zoom * 1.25) },
          { icon: 'minimize', title: 'Fit to window', active: this.zoom === 1, action: () => this.setZoom(1) },
        ] },
        { type: 'note', id: 'pos', text: `${pos} of ${sib.length} in ${vfs.get(n.parent)?.name || 'folder'} · ${Math.round(this.zoom * 100)}%` },
      ] },
      { title: 'Rotate', fields: [
        { type: 'buttons', id: 'rot', grow: true, buttons: [
          { icon: 'rotate-ccw', label: 'Left', action: () => this.rotate(-90) },
          { icon: 'rotate-cw', label: 'Right', action: () => this.rotate(90) },
          { icon: 'flip-h', label: 'Flip', active: a.flip, action: () => this.setAdj({ flip: !a.flip }) },
        ] },
      ] },
      // 3 · collapsed: editing and details
      { title: 'Slideshow', collapsed: true, fields: [
        { type: 'slider', id: 'iv', label: 'Show each picture for', min: 2, max: 12, value: this.interval, default: 4, unit: ' s', onChange: v => { this._iv = v; if (this.playing) this.playShow(); } },
        { type: 'buttons', id: 'ss', grow: true, buttons: [
          { label: this.playing ? 'Stop' : 'Start', icon: this.playing ? 'pause' : 'play', active: this.playing, disabled: sib.length < 2, action: () => this.toggleShow() },
          { label: 'Full Screen', icon: 'maximize', action: () => { this.stage.requestFullscreen?.().catch(() => {}); } },
        ] },
      ] },
      { title: 'Adjust', collapsed: true, fields: [
        { type: 'slider', id: 'b', label: 'Brightness', min: 0, max: 200, value: a.brightness, default: 100, unit: '%', onInput: v => this.setAdj({ brightness: v }, false), onChange: v => this.setAdj({ brightness: v }) },
        { type: 'slider', id: 'c', label: 'Contrast', min: 0, max: 200, value: a.contrast, default: 100, unit: '%', onInput: v => this.setAdj({ contrast: v }, false), onChange: v => this.setAdj({ contrast: v }) },
        { type: 'slider', id: 's', label: 'Saturation', min: 0, max: 200, value: a.saturate, default: 100, unit: '%', onInput: v => this.setAdj({ saturate: v }, false), onChange: v => this.setAdj({ saturate: v }) },
        { type: 'slider', id: 'h', label: 'Hue', min: -180, max: 180, value: a.hue, default: 0, unit: '°', onInput: v => this.setAdj({ hue: v }, false), onChange: v => this.setAdj({ hue: v }) },
        { type: 'buttons', id: 'reset', buttons: [{ label: 'Reset Adjustments', icon: 'rotate-ccw', action: () => this.setAdj({ brightness: 100, contrast: 100, saturate: 100, hue: 0, rotate: 0, flip: false }) }] },
      ] },
      { title: 'Info', collapsed: true, fields: [
        { type: 'text', id: 'name', label: 'Name', value: n.name, onChange: v => vfs.rename(n.id, v) },
        { type: 'info', id: 'meta', rows: [['Dimensions', `${w} × ${hh}`], ['Format', 'SVG (vector)'], ['Size', formatBytes(vfs.size(n.id))], ['Created', formatDate(n.created)], ['Where', vfs.pathOf(n.parent)], ['Rotation', a.rotate + '°']] },
        { type: 'tags', id: 'tags', label: 'Tags', value: n.tags || [], options: TAG_COLORS, onChange: tags => vfs.update(n.id, { tags }) },
      ] },
    ] };
  }
}

export default {
  id: 'viewer', name: 'Image Viewer', icon: 'image', description: 'View and adjust pictures', keywords: 'photo picture preview',
  create: () => new Viewer(),
};
