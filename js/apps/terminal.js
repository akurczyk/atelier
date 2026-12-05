// Terminal: a small mock shell over the virtual FS. `open` opens files, URLs and apps in new windows.
import { h, escapeHtml, formatBytes } from '../core/util.js';
import { vfs, KIND_LABEL } from '../core/vfs.js';
import { evaluate, formatNumber } from '../core/mathparse.js';
import { apps, appForNode } from '../core/apps.js';
import { normalizeURL } from './browser.js';
import { docText } from './files.js';
import { settings } from '../core/settings.js';

const SCHEMES = {
  paper: { label: 'Paper', bg: '#fbfaf7', fg: '#2b2b2b', dim: '#8a877f', acc: '#2f7cf6' },
  night: { label: 'Night', bg: '#15161a', fg: '#e6e6e6', dim: '#7c7f8a', acc: '#7dd3fc' },
  ocean: { label: 'Ocean', bg: '#0f2233', fg: '#d6eaf8', dim: '#6d8aa3', acc: '#5eead4' },
};

const HELP = [
  ['help', 'show this help'], ['ls [-l] [path]', 'list a folder'], ['cd <path>', 'change folder (~ is home)'],
  ['pwd', 'print current folder'], ['cat <file>', 'print a file'], ['open <file|url|app>', 'open it in a new window'],
  ['mkdir <name>', 'create a folder'], ['touch <name>', 'create an empty text file'], ['rm <path>', 'delete'],
  ['mv <from> <to>', 'move or rename'], ['cp <file> <to>', 'copy a file'],
  ['find <text>', 'find files by name below here'], ['grep <text> [path]', 'search inside files'],
  ['wc <file>', 'count lines, words, characters'], ['tree [path]', 'show a folder tree'],
  ['note <text>', 'save a quick note to Notes'], ['cal', 'this month’s calendar'],
  ['theme light|dark', 'switch the system theme'],
  ['echo <text>', 'print text'], ['calc <expr>', 'evaluate math'],
  ['history', 'command history'], ['clear', 'clear the screen'],
];

// Files whose bytes are not text (a PDF, an asset) print a hint instead of their contents.
const isBinary = n => n.kind === 'pdf' || (!!n.src && !n.content);
/** Searchable text of a file ('' for folders, pictures and binary files). */
function textOf(n) {
  if (n.type === 'dir' || n.kind === 'image' || isBinary(n)) return '';
  if (n.kind === 'doc') return docText(n.content);
  if (n.kind === 'link') return n.url || '';
  return n.content || '';
}
const quote = s => (/\s/.test(s) ? s.replace(/ /g, '\\ ') : s);
const opener = n => apps[n.kind === 'link' ? 'browser' : appForNode(n)]?.name || 'its app';

class Terminal {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.cwd = vfs.get(params.cwd)?.type === 'dir' ? params.cwd : 'root';
    this.scheme = params.scheme || 'night';
    this.fontSize = params.fontSize || 14;
    this.history = params.history || [];
    this.hIdx = this.history.length;
    this.out = h('div', { class: 'term-out', role: 'log', 'aria-live': 'polite' });
    this.prompt = h('span', { class: 'term-prompt' });
    this.input = h('input', { class: 'term-input', spellcheck: false, autocomplete: 'off', 'aria-label': 'Command' });
    this.line = h('div', { class: 'term-line' }, this.prompt, this.input);
    this.root = h('div', { class: 'term' }, this.out, this.line);
    el.append(this.root);
    this.root.addEventListener('mouseup', () => { if (!getSelection().toString()) this.input.focus({ preventScroll: true }); });
    this.input.addEventListener('keydown', e => this.onKey(e));
    this.applyLook();
    this.print(`<span class="t-acc">Atelier shell</span> — type <b>help</b>. Try <b>ls</b>, <b>tree Documents</b> or <b>open Pictures/Bauhaus.svg</b>.`);
    this.updatePrompt();
    this.ctx.setTitle('Terminal — ' + this.pwd());
  }
  focus() { this.input.focus({ preventScroll: true }); }
  serialize() { return { cwd: this.cwd, scheme: this.scheme, fontSize: this.fontSize, history: this.history.slice(-50) }; }

  pwd() { const p = vfs.pathOf(this.cwd); return p === '/' ? '~' : '~' + p; }
  updatePrompt() { this.prompt.innerHTML = `<span class="t-acc">${escapeHtml(this.pwd())}</span> <span class="t-dim">›</span>`; }
  applyLook() {
    const s = SCHEMES[this.scheme];
    Object.assign(this.root.style, { '--t-bg': s.bg, '--t-fg': s.fg, '--t-dim': s.dim, '--t-acc': s.acc, fontSize: this.fontSize + 'px' });
    for (const [k, v] of Object.entries({ '--t-bg': s.bg, '--t-fg': s.fg, '--t-dim': s.dim, '--t-acc': s.acc })) this.root.style.setProperty(k, v);
  }
  print(html, cls = '') { this.out.append(h('div', { class: 't-row ' + cls, html })); this.root.scrollTop = this.root.scrollHeight; }
  text(s, cls = '') { this.print(escapeHtml(s), cls); }

  onKey(e) {
    if (e.key === 'Enter') {
      const cmd = this.input.value;
      this.input.value = '';
      this.print(`${this.prompt.innerHTML} ${escapeHtml(cmd)}`, 't-echo');
      if (cmd.trim()) { this.history.push(cmd); this.hIdx = this.history.length; }
      try { this.run(cmd.trim()); } catch (err) { this.text(err.message, 't-err'); }
      this.root.scrollTop = this.root.scrollHeight;
      this.ctx.persist();
      this.ctx.refresh();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (this.hIdx > 0) { this.hIdx--; this.input.value = this.history[this.hIdx]; }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      this.hIdx = Math.min(this.history.length, this.hIdx + 1);
      this.input.value = this.history[this.hIdx] || '';
    } else if (e.key === 'Tab') {
      e.preventDefault();
      this.complete();
    } else if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      this.out.replaceChildren();
    }
  }

  complete() {
    const v = this.input.value;
    const m = /(\S*)$/.exec(v);
    const word = m[1];
    const slash = word.lastIndexOf('/');
    const dirPath = slash >= 0 ? word.slice(0, slash + 1) : '';
    const partial = word.slice(slash + 1).toLowerCase();
    const dir = dirPath ? vfs.resolve(dirPath, this.cwd) : vfs.get(this.cwd);
    if (!v.includes(' ')) {
      const cmds = HELP.map(x => x[0].split(' ')[0]).filter(c => c.startsWith(partial));
      if (cmds.length === 1) this.input.value = cmds[0] + ' ';
      return;
    }
    if (!dir || dir.type !== 'dir') return;
    const hits = vfs.children(dir.id).filter(c => c.name.toLowerCase().startsWith(partial));
    if (hits.length === 1) {
      const n = hits[0];
      const name = n.name.includes(' ') ? n.name.replace(/ /g, '\\ ') : n.name;
      this.input.value = v.slice(0, v.length - word.length) + dirPath + name + (n.type === 'dir' ? '/' : ' ');
    } else if (hits.length > 1) {
      this.text(hits.map(n => n.name + (n.type === 'dir' ? '/' : '')).join('    '), 't-dim');
    }
  }

  args(s) {
    const out = [];
    const re = /"([^"]*)"|'([^']*)'|((?:\\ |\S)+)/g;
    let m;
    while ((m = re.exec(s))) out.push((m[1] ?? m[2] ?? m[3]).replace(/\\ /g, ' '));
    return out;
  }
  need(path) {
    const n = vfs.resolve(path, this.cwd);
    if (!n) throw new Error(`no such file or folder: ${path}`);
    return n;
  }

  run(line) {
    if (!line) return;
    const [cmd, ...a] = this.args(line);
    switch (cmd) {
      case 'help':
        this.print(HELP.map(([c, d]) => `<span class="t-acc">${escapeHtml(c.padEnd(22))}</span><span class="t-dim">${escapeHtml(d)}</span>`).join('\n'), 't-pre');
        break;
      case 'ls': {
        const long = a[0] === '-l';
        const target = long ? a[1] : a[0];
        const dir = target ? this.need(target) : vfs.get(this.cwd);
        if (dir.type !== 'dir') { this.text(dir.name); break; }
        const list = vfs.sorted(dir.id);
        if (!list.length) { this.text('(empty)', 't-dim'); break; }
        if (long) {
          const kw = Math.max(...list.map(n => (KIND_LABEL[n.kind] || 'File').length)) + 2;
          const size = n => (n.type === 'dir' ? `${n.children.length} item${n.children.length === 1 ? '' : 's'}` : isBinary(n) && !vfs.size(n.id) ? '—' : formatBytes(vfs.size(n.id)));
          const when = n => new Date(n.modified).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) + ' ' + new Date(n.modified).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
          this.print(list.map(n => `<span class="t-dim">${escapeHtml((KIND_LABEL[n.kind] || 'File').padEnd(kw))}${escapeHtml(size(n).padStart(9))}  ${escapeHtml(when(n).padEnd(13))}</span>${n.type === 'dir' ? `<span class="t-acc">${escapeHtml(n.name)}/</span>` : escapeHtml(n.name)}`).join('\n'), 't-pre');
        }
        else this.print(list.map(n => n.type === 'dir' ? `<span class="t-acc">${escapeHtml(n.name)}/</span>` : escapeHtml(n.name)).join('    '));
        break;
      }
      case 'cd': {
        const n = a[0] ? this.need(a[0]) : vfs.root();
        if (n.type !== 'dir') throw new Error(`not a folder: ${a[0]}`);
        this.cwd = n.id;
        this.updatePrompt();
        this.ctx.setTitle('Terminal — ' + this.pwd());
        break;
      }
      case 'pwd': this.text(vfs.pathOf(this.cwd)); break;
      case 'cat': {
        if (!a[0]) throw new Error('usage: cat <file>');
        const n = this.need(a[0]);
        if (n.type === 'dir') throw new Error(`${a[0]} is a folder`);
        if (n.kind === 'image') this.text(`[image ${vfs.imageSize(n).w}×${vfs.imageSize(n).h} — try: open ${quote(a[0])}]`, 't-dim');
        else if (isBinary(n)) this.text(`[${(KIND_LABEL[n.kind] || 'binary file').toLowerCase()}, not text — try: open ${quote(a[0])} (opens in ${opener(n)})]`, 't-dim');
        else if (n.kind === 'link') this.text(n.url);
        else if (n.kind === 'chat' && /^\s*[[{]/.test(n.content || '')) {
          let out = n.content;
          try { out = JSON.stringify(JSON.parse(n.content), null, 2); } catch { /* print as is */ }
          this.text(out, 't-pre');
        } else this.text(textOf(n) || '(empty)', textOf(n) ? 't-pre' : 't-dim');
        break;
      }
      case 'open': {
        if (!a[0]) throw new Error('usage: open <file|folder|url|app>');
        const target = a.join(' ');
        const n = vfs.resolve(a[0], this.cwd) || vfs.resolve(target, this.cwd);
        const app = Object.values(apps).find(x => x.id === target.toLowerCase() || x.name.toLowerCase() === target.toLowerCase());
        if (n) { this.ctx.openNode(n); this.text(n.type === 'dir' ? `opened ${n.name} in Files` : `opened ${n.name} in ${opener(n)}`, 't-dim'); }
        else if (app) { this.ctx.open(app.id, app.id === 'files' ? { id: this.cwd } : app.id === 'terminal' ? { cwd: this.cwd } : {}); this.text(`launched ${app.name}`, 't-dim'); }
        else if (/^https?:|^[\w-]+\.[\w.-]+/.test(target)) { this.ctx.openURL(normalizeURL(target)); this.text(`opening ${target}`, 't-dim'); }
        else throw new Error(`no such file, folder or app: ${target}`);
        break;
      }
      case 'mkdir': if (!a[0]) throw new Error('usage: mkdir <name>'); vfs.mkdir(this.cwd, a.join(' ')); break;
      case 'touch': if (!a[0]) throw new Error('usage: touch <name>'); vfs.create(this.cwd, a.join(' '), { content: '' }); break;
      case 'rm': {
        if (!a[0]) throw new Error('usage: rm <path>');
        const n = this.need(a.join(' '));
        if (n.id === 'root') throw new Error('refusing to remove home');
        if (vfs.isAncestor(n.id, this.cwd)) { this.cwd = n.parent; this.updatePrompt(); }
        vfs.remove(n.id);
        this.text(`removed ${n.name}`, 't-dim');
        break;
      }
      case 'mv': case 'cp': {
        if (a.length < 2) throw new Error(`usage: ${cmd} <from> <to>`);
        const src = this.need(a[0]);
        const destArg = a.slice(1).join(' ');
        const dest = vfs.resolve(destArg, this.cwd);
        if (cmd === 'cp' && src.type === 'dir') throw new Error('cp: folders are not supported');
        if (dest?.type === 'dir') {
          if (cmd === 'mv') { if (!vfs.move(src.id, dest.id)) throw new Error('cannot move there'); }
          else vfs.create(dest.id, src.name, { kind: src.kind, content: src.content, url: src.url, src: src.src, meta: { ...src.meta } });
        } else {
          const slash = destArg.lastIndexOf('/');
          const parent = slash >= 0 ? vfs.resolve(destArg.slice(0, slash) || '/', this.cwd) : vfs.get(cmd === 'mv' ? src.parent : this.cwd);
          if (!parent || parent.type !== 'dir') throw new Error(`no such folder: ${destArg.slice(0, slash)}`);
          const name = destArg.slice(slash + 1);
          if (cmd === 'mv') { if (parent.id !== src.parent) vfs.move(src.id, parent.id); vfs.rename(src.id, name); }
          else vfs.create(parent.id, name, { kind: src.kind, content: src.content, url: src.url, src: src.src, meta: { ...src.meta } });
        }
        break;
      }
      case 'find': {
        const q = a.join(' ').toLowerCase();
        const out = [];
        const walk = id => vfs.sorted(id).forEach(n => { if (!q || n.name.toLowerCase().includes(q)) out.push(vfs.pathOf(n.id)); if (n.type === 'dir') walk(n.id); });
        walk(this.cwd);
        this.text(out.join('\n') || '(nothing found)', out.length ? 't-pre' : 't-dim');
        break;
      }
      case 'grep': {
        if (!a[0]) throw new Error('usage: grep <text> [path]');
        const q = a[0].toLowerCase();
        const root = a[1] ? this.need(a.slice(1).join(' ')) : vfs.get(this.cwd);
        const hits = [];
        const scan = n => {
          if (n.type === 'dir') return vfs.children(n.id).forEach(scan);
          const text = textOf(n);
          if (!text) return;
          text.split('\n').forEach((l, i) => { if (l.toLowerCase().includes(q)) hits.push(`<span class="t-acc">${escapeHtml(vfs.pathOf(n.id))}</span><span class="t-dim">:${i + 1}:</span> ${escapeHtml(l.trim()).replace(new RegExp(escapeHtml(a[0]).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<b>${m}</b>`)}`); });
        };
        scan(root);
        hits.length ? this.print(hits.slice(0, 60).join('\n'), 't-pre') : this.text('(no matches)', 't-dim');
        break;
      }
      case 'wc': {
        if (!a[0]) throw new Error('usage: wc <file>');
        const n = this.need(a.join(' '));
        if (n.type === 'dir') throw new Error(`${a[0]} is a folder`);
        if (n.kind === 'image' || isBinary(n)) throw new Error(`${n.name} is not a text file`);
        const t = textOf(n);
        this.text(`${String(t.split('\n').length).padStart(6)} lines ${String((t.match(/\S+/g) || []).length).padStart(6)} words ${String(t.length).padStart(7)} chars  ${n.name}`, 't-pre');
        break;
      }
      case 'tree': {
        const root = a[0] ? this.need(a.join(' ')) : vfs.get(this.cwd);
        const lines = [root.id === 'root' ? '~' : root.name];
        const walk = (id, pre) => { const kids = vfs.sorted(id); kids.forEach((n, i) => { const last = i === kids.length - 1; lines.push(`<span class="t-dim">${pre}${last ? '└── ' : '├── '}</span>${n.type === 'dir' ? `<span class="t-acc">${escapeHtml(n.name)}</span>` : escapeHtml(n.name)}`); if (n.type === 'dir') walk(n.id, pre + (last ? '    ' : '│   ')); }); };
        walk(root.id, '');
        this.print(lines.join('\n'), 't-pre');
        break;
      }
      case 'note': {
        const text = a.join(' ');
        if (!text) throw new Error('usage: note <text>');
        const f = vfs.ensureNotes();
        vfs.create(f.id, text.slice(0, 40).replace(/[/\\:]/g, '-') + '.txt', { kind: 'text', content: text, meta: { note: true } });
        this.text('saved to Notes', 't-dim');
        break;
      }
      case 'cal': {
        const d = new Date(), y = d.getFullYear(), m = d.getMonth();
        const first = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate();
        const title = d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
        let out = `<span class="t-acc">${escapeHtml(title.padStart(10 + Math.floor(title.length / 2)))}</span>\n<span class="t-dim">Mo Tu We Th Fr Sa Su</span>\n` + '   '.repeat(first);
        for (let i = 1; i <= days; i++) {
          const s = String(i).padStart(2);
          out += (i === d.getDate() ? `<b class="t-acc">${s}</b>` : s) + ((first + i) % 7 === 0 ? '\n' : ' ');
        }
        this.print(out, 't-pre');
        break;
      }
      case 'theme': {
        if (!['light', 'dark', 'auto'].includes(a[0])) throw new Error('usage: theme light|dark|auto');
        settings.set('theme', a[0]);
        this.text(`theme: ${a[0]}`, 't-dim');
        break;
      }
      case 'echo': this.text(a.join(' ')); break;
      case 'calc': this.text(formatNumber(evaluate(a.join(' ')))); break;
      case 'history': this.print(this.history.map((c, i) => `<span class="t-dim">${String(i + 1).padStart(3)}</span>  ${escapeHtml(c)}`).join('\n'), 't-pre'); break;
      case 'clear': this.out.replaceChildren(); break;
      case 'whoami': this.text('alex'); break;
      case 'date': this.text(new Date().toString()); break;
      default: throw new Error(`command not found: ${cmd} — try help`);
    }
  }

  acceptsDrop(p) { return p.type === 'file' || p.type === 'link' || p.type === 'text'; }
  onDrop(p) {
    const t = p.type === 'file' ? vfs.pathOf(p.id).replace(/ /g, '\\ ') : p.type === 'link' ? p.url : p.text;
    const v = this.input.value;
    this.input.value = v + (v && !v.endsWith(' ') ? ' ' : '') + t;
    this.input.focus();
  }

  getMenu() {
    return [
      { title: 'File', items: [
        { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('terminal', { cwd: this.cwd, scheme: this.scheme }) },
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.open('files', { id: this.cwd }) },
      ] },
      { title: 'Edit', items: [
        { label: 'Clear', icon: 'x', shortcut: 'Mod+K', action: () => this.out.replaceChildren() },
      ] },
      { title: 'View', items: [
        { label: 'Bigger Text', icon: 'zoom-in', shortcut: 'Mod+=', action: () => this.setFont(this.fontSize + 1) },
        { label: 'Smaller Text', icon: 'zoom-out', shortcut: 'Mod+-', action: () => this.setFont(this.fontSize - 1) },
        '-',
        ...Object.entries(SCHEMES).map(([k, s]) => ({ label: s.label, checked: this.scheme === k, action: () => this.setScheme(k) })),
      ] },
    ];
  }
  setFont(v) { this.fontSize = Math.max(10, Math.min(24, v)); this.applyLook(); this.ctx.refresh(); this.ctx.persist(); }
  setScheme(k) { this.scheme = k; this.applyLook(); this.ctx.refresh(); this.ctx.persist(); }

  getInspector() {
    return { scope: 'terminal', sections: [
      { title: 'Session', fields: [
        { type: 'info', id: 'sess', rows: [['Folder', this.pwd()], ['Commands run', this.history.length]] },
        { type: 'buttons', id: 'sessbtns', grow: true, buttons: [
          { label: 'Show in Files', icon: 'folder', action: () => this.ctx.open('files', { id: this.cwd }) },
          { label: 'Clear', icon: 'x', action: () => this.out.replaceChildren() },
        ] },
      ] },
      { title: 'Commands', fields: [{
        type: 'list', id: 'cmds',
        items: HELP.slice(0, 7).map(([c, d]) => ({ id: c, label: c, sub: d, labelStyle: 'font-family:var(--font-mono);font-size:12px', action: () => { this.input.value = c.split(' ')[0] + ' '; this.input.focus(); } })),
      }] },
      { title: 'More Commands', collapsed: true, fields: [{
        type: 'list', id: 'cmds-more',
        items: HELP.slice(7).map(([c, d]) => ({ id: c, label: c, sub: d, labelStyle: 'font-family:var(--font-mono);font-size:12px', action: () => { this.input.value = c.split(' ')[0] + ' '; this.input.focus(); } })),
      }] },
      { title: 'Appearance', collapsed: true, fields: [
        { type: 'segmented', id: 'scheme', value: this.scheme, options: Object.entries(SCHEMES).map(([k, s]) => ({ value: k, label: s.label })), onChange: v => this.setScheme(v) },
        { type: 'slider', id: 'fs', label: 'Text size', min: 10, max: 24, value: this.fontSize, default: 14, unit: ' px', onInput: v => this.setFont(v) },
      ] },
    ] };
  }
}

export default {
  id: 'terminal', name: 'Terminal', icon: 'terminal', description: 'A tiny shell over your files', keywords: 'shell console command line bash',
  create: () => new Terminal(),
};
