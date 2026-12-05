// Terminal: a small mock shell over the virtual FS. `open` opens files, URLs and apps in new windows.
// Pipes (`ls | grep doc | wc -l`), redirection (`> file`, `>> file`), variables, `.sh` scripts,
// and the vfs property/query API (`query`, `props`, `setprop`). Grammar: js/apps/lib/shell-parse.js.
import { h, escapeHtml, formatBytes, toast } from '../core/util.js';
import { vfs, KIND_LABEL } from '../core/vfs.js';
import { evaluate, formatNumber } from '../core/mathparse.js';
import { apps, appForNode } from '../core/apps.js';
import { normalizeURL } from './browser.js';
import { docText } from './files.js';
import { settings } from '../core/settings.js';
import { splitPipes, splitRedirect, parseArgs, stripComment, expandVars, assignment } from './lib/shell-parse.js';

const SCHEMES = {
  paper: { label: 'Paper', bg: '#fbfaf7', fg: '#2b2b2b', dim: '#8a877f', acc: '#2f7cf6' },
  night: { label: 'Night', bg: '#15161a', fg: '#e6e6e6', dim: '#7c7f8a', acc: '#7dd3fc' },
  ocean: { label: 'Ocean', bg: '#0f2233', fg: '#d6eaf8', dim: '#6d8aa3', acc: '#5eead4' },
};

const HELP = [
  ['help', 'show this help'], ['ls [-l] [path]', 'list a folder'], ['cd <path>', 'change folder (~ is home)'],
  ['cat [file…]', 'print files (or the piped text)'], ['open <file|url|app>', 'open it in a new window'],
  ['grep [-vcl] <text> [path]', 'search inside files, mail and contacts'], ['query <query>', 'find files by properties'],
  ['props <file>', 'show a file’s properties'], ['setprop <file> <key> [value]', 'set (or clear) a property'],
  ['sh <script.sh> [args]', 'run a shell script (also ./script.sh)'],
  ['pwd', 'print current folder'],
  ['mkdir <name>', 'create a folder'], ['touch <name>', 'create an empty text file'], ['rm <path>', 'delete'],
  ['mv <from> <to>', 'move or rename'], ['cp <file> <to>', 'copy a file'],
  ['find <text>', 'find files by name below here'],
  ['wc [-lwc] [file]', 'count lines, words, characters'], ['head / tail [-n N] [file]', 'first / last lines'],
  ['sort [-rnu] [file]', 'sort lines'], ['uniq [-c]', 'drop repeated lines'], ['tree [path]', 'show a folder tree'],
  ['note <text>', 'save a quick note to Notes'], ['cal', 'this month’s calendar'],
  ['theme light|dark', 'switch the system theme'],
  ['echo <text>', 'print text'], ['calc <expr>', 'evaluate math'],
  ['history', 'command history'], ['clear', 'clear the screen'],
];
const COMMANDS = [...new Set([...HELP.flatMap(x => x[0].split(' / ').map(c => c.split(' ')[0])), 'whoami', 'date', 'bash'])];
const SYNTAX = [
  ['a | b', 'pipe the output of a into b'], ['a > file', 'write the output to a file'], ['a >> file', 'append to a file'],
  ['NAME=value', 'set a variable; use it as $NAME'], ['a ; b', 'run a, then b'], ['# …', 'a comment (in scripts: $1 $2 $@ $# are the arguments)'],
];

// Files whose bytes are not text (a PDF, an asset) print a hint instead of their contents.
const isBinary = n => n.kind === 'pdf' || n.kind === 'audio' || n.kind === 'video' || !!n.blob || (!!n.src && !n.content);
/** Searchable text of a file ('' for folders, pictures and binary files). Mail and contacts are text. */
function textOf(n) {
  if (!n || n.type === 'dir' || n.kind === 'image' || isBinary(n)) return '';
  if (n.kind === 'doc') return docText(n.content);
  if (n.kind === 'link') return n.url || '';
  return n.text || n.content || '';
}
const quote = s => (/\s/.test(s) ? s.replace(/ /g, '\\ ') : s);
const opener = n => apps[n.kind === 'link' ? 'browser' : appForNode(n)]?.name || 'its app';
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const scratch = document.createElement('div');
const plainOf = html => { scratch.innerHTML = html; return scratch.textContent; };
const linesOf = t => (t ? t.replace(/\n$/, '').split('\n') : []);
const isScript = n => n?.type === 'file' && /\.(sh|bash)$/i.test(n.name);
/** Split leading `-abc` / `-n 5` style flags off an argument list. */
function flags(a, withValue = []) {
  const f = {}, rest = [];
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    if (rest.length || !/^-\w/.test(x)) { rest.push(x); continue; }
    if (/^-\d+$/.test(x)) { f.n = +x.slice(1); continue; }
    for (const ch of x.slice(1)) {
      if (withValue.includes(ch)) { f[ch] = a[++i]; break; }
      f[ch] = true;
    }
  }
  return [f, rest];
}
function fmtValue(v) {
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'number' && v > 1e12) return new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  if (v && typeof v === 'object') return JSON.stringify(v);
  return String(v ?? '');
}

// Home/Documents/Scripts with one example script (seeded with a fresh file system).
const TIDY = `# tidy-downloads.sh — list downloads you haven't touched this week.
# Run it:   sh tidy-downloads.sh            (looks in ~/Downloads)
#           ./tidy-downloads.sh Documents   ($1 picks another folder)
# One command per line; lines starting with # are comments.

DIR=\${1:-Downloads}
echo "Files in ~/$DIR not changed this week:"
query "in:$DIR -kind:dir -modified:week"
echo
echo "How many:"
query "in:$DIR -kind:dir -modified:week" | wc -l
# Keep the list:  ./tidy-downloads.sh > old-downloads.txt
`;
const HELLO = `# hello.sh — greets someone and shows a few pipes.
# Usage: sh hello.sh [name]
NAME=\${1:-Alex}
echo "Hello, $NAME!"
echo "Unread mail:"
query 'kind:mail is:unread' | wc -l
echo "Contacts at Atelier:"
grep -l Atelier ~/Contacts | wc -l
`;
vfs.registerFolder({
  id: 'scripts', name: 'Scripts', parent: 'documents',
  fill: (dir, add) => { add(dir, 'tidy-downloads.sh', { content: TIDY }); add(dir, 'hello.sh', { content: HELLO }); },
});

class Terminal {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.cwd = vfs.get(params.cwd)?.type === 'dir' ? params.cwd : 'root';
    this.scheme = params.scheme || 'night';
    this.fontSize = params.fontSize || 14;
    this.history = params.history || [];
    this.hIdx = this.history.length;
    this.env = { vars: {} };
    this.sinks = [];   // output buffers of the pipeline stages being run (empty: the screen)
    this.tty = true;   // is the running command writing to the screen?
    this.depth = 0;    // script nesting
    this.out = h('div', { class: 'term-out', role: 'log', 'aria-live': 'polite' });
    this.prompt = h('span', { class: 'term-prompt' });
    this.input = h('input', { class: 'term-input', spellcheck: false, autocomplete: 'off', 'aria-label': 'Command' });
    this.line = h('div', { class: 'term-line' }, this.prompt, this.input);
    this.root = h('div', { class: 'term' }, this.out, this.line);
    el.append(this.root);
    this.root.addEventListener('mouseup', e => { if (e.button === 0 && !getSelection().toString()) this.input.focus({ preventScroll: true }); });
    this.input.addEventListener('keydown', e => this.onKey(e));
    this.applyLook();
    this.print(`<span class="t-acc">Atelier shell</span> — type <b>help</b>. Try <b>ls | grep doc</b>, <b>query 'kind:mail is:unread'</b> or <b>sh Documents/Scripts/hello.sh</b>.`);
    this.updatePrompt();
    this.ctx.setTitle('Terminal — ' + this.pwd());
    if (params.run) setTimeout(() => this.submit(params.run));
  }
  focus() { this.input.focus({ preventScroll: true }); }
  serialize() { return { cwd: this.cwd, scheme: this.scheme, fontSize: this.fontSize, history: this.history.slice(-50) }; }
  document() { return null; }
  selectedNodes() { return []; }

  pwd() { const p = vfs.pathOf(this.cwd); return p === '/' ? '~' : '~' + p; }
  updatePrompt() { this.prompt.innerHTML = `<span class="t-acc">${escapeHtml(this.pwd())}</span> <span class="t-dim">›</span>`; }
  applyLook() {
    const s = SCHEMES[this.scheme];
    this.root.style.fontSize = this.fontSize + 'px';
    for (const [k, v] of Object.entries({ '--t-bg': s.bg, '--t-fg': s.fg, '--t-dim': s.dim, '--t-acc': s.acc })) this.root.style.setProperty(k, v);
  }

  // ---- output: commands print into the current stage's buffer, or onto the screen
  render(html, cls = '') { this.out.append(h('div', { class: 't-row ' + cls, html })); this.root.scrollTop = this.root.scrollHeight; }
  print(html, cls = '') {
    const sink = this.sinks[this.sinks.length - 1];
    if (sink) sink.push({ html, cls }); else this.render(html, cls);
  }
  text(s, cls = '') { this.print(escapeHtml(s), cls); }
  /** Friendly remarks ("(no matches)", "removed x") only on the screen, never into a pipe. */
  note(s) { if (this.tty) this.text(s, 't-dim'); }
  /** Errors always go to the screen (like stderr). */
  err(s) { this.render(escapeHtml(s), 't-err'); }
  clear() { this.out.replaceChildren(); }

  submit(cmd) {
    this.print(`${this.prompt.innerHTML} ${escapeHtml(cmd)}`, 't-echo');
    if (cmd.trim()) { this.history.push(cmd); this.hIdx = this.history.length; }
    try { this.run(cmd.trim()); } catch (e) { this.err(e.message); }
    this.root.scrollTop = this.root.scrollHeight;
    this.ctx.persist();
    this.ctx.refresh();
  }

  onKey(e) {
    if (e.key === 'Enter') {
      const cmd = this.input.value;
      this.input.value = '';
      this.submit(cmd);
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
      this.clear();
    }
  }

  complete() {
    const v = this.input.value;
    const seg = v.slice(Math.max(v.lastIndexOf('|'), v.lastIndexOf('>')) + 1).trimStart();
    const m = /((?:\\ |\S)*)$/.exec(v);
    const word = m[1];
    if (!/\s/.test(seg.replace(/\\ /g, '')) && !word.includes('/')) {
      const cmds = COMMANDS.filter(c => c.startsWith(word));
      if (cmds.length === 1) this.input.value = v.slice(0, v.length - word.length) + cmds[0] + ' ';
      else if (cmds.length > 1 && word) this.text(cmds.join('    '), 't-dim');
      return;
    }
    const raw = word.replace(/\\ /g, ' ');
    const slash = raw.lastIndexOf('/');
    const dirPath = slash >= 0 ? raw.slice(0, slash + 1) : '';
    const partial = raw.slice(slash + 1).toLowerCase();
    const dir = dirPath ? vfs.resolve(dirPath, this.cwd) : vfs.get(this.cwd);
    if (!dir || dir.type !== 'dir') return;
    const hits = vfs.list(dir.id).filter(c => c.name.toLowerCase().startsWith(partial));
    if (hits.length === 1) {
      const n = hits[0];
      this.input.value = v.slice(0, v.length - word.length) + quote(dirPath + n.name) + (n.type === 'dir' ? '/' : ' ');
    } else if (hits.length > 1) {
      let common = hits[0].name;
      for (const x of hits) while (!x.name.toLowerCase().startsWith(common.toLowerCase())) common = common.slice(0, -1);
      if (common.length > partial.length) this.input.value = v.slice(0, v.length - word.length) + quote(dirPath + common);
      else this.text(hits.map(n => n.name + (n.type === 'dir' ? '/' : '')).join('    '), 't-dim');
    }
  }

  need(path) {
    const n = vfs.resolve(path, this.cwd);
    if (!n) throw new Error(`no such file or folder: ${path}`);
    return n;
  }
  needText(path) {
    const n = this.need(path);
    if (n.type === 'dir') throw new Error(`${path} is a folder`);
    if (n.kind === 'image' || isBinary(n)) throw new Error(`${n.name} is not a text file`);
    return textOf(n);
  }
  /** Text from a file argument, or the piped input. */
  input_(a, stdin, cmd) {
    if (a.length) return a.map(p => this.needText(p)).join('\n');
    if (stdin != null) return stdin;
    throw new Error(`usage: ${cmd} <file>   (or pipe text into it)`);
  }

  // ---- the shell: lines, pipelines, scripts
  run(line) { this.runLine(line, this.env); }
  lookup(frame) {
    return name => {
      if (name === 'PWD') return this.pwd();
      if (name === 'HOME') return '~';
      if (name === 'USER') return 'alex';
      return frame.vars[name] ?? this.env.vars[name];
    };
  }
  runLine(line, frame) {
    line = stripComment(String(line || '')).trim();
    if (!line) return;
    const seq = splitPipes(line, ';').filter(Boolean);
    if (seq.length > 1) { seq.forEach(l => this.runLine(l, frame)); return; }
    line = expandVars(line, this.lookup(frame));
    const asg = assignment(line);
    if (asg) { frame.vars[asg[0]] = asg[1]; return; }
    const stages = splitPipes(line);
    const last = splitRedirect(stages[stages.length - 1]);
    stages[stages.length - 1] = last.cmd;
    if (last.redirected && !last.file) throw new Error('syntax error: missing file name after >');
    const parentTty = this.tty;
    let stdin = null;
    stages.forEach((seg, i) => {
      const argv = parseArgs(seg);
      if (!argv.length) throw new Error('syntax error near |');
      const isLast = i === stages.length - 1;
      const sink = [];
      this.sinks.push(sink);
      this.tty = isLast && !last.redirected && parentTty;
      try { this.exec(argv, stdin, frame); }
      finally { this.sinks.pop(); this.tty = parentTty; }
      const out = sink.map(e => plainOf(e.html)).join('\n');
      if (!isLast) stdin = out;
      else if (last.redirected) this.writeOut(last.file, out, last.append);
      else sink.forEach(e => this.print(e.html, e.cls));
    });
  }
  runScript(node, args) {
    if (this.depth >= 8) throw new Error('scripts nested too deeply');
    const vars = { ...this.env.vars, 0: node.name, '#': String(args.length), '@': args.map(quote).join(' ') };
    args.forEach((v, i) => { vars[i + 1] = v; });
    const frame = { vars };
    const savedCwd = this.cwd;
    this.depth++;
    try {
      textOf(node).split('\n').forEach((l, i) => {
        try { this.runLine(l, frame); } catch (e) { this.err(`${node.name}:${i + 1}: ${e.message}`); }
      });
    } finally {
      this.depth--;
      if (vfs.get(savedCwd)) this.cwd = savedCwd;
    }
  }
  writeOut(path, text, append) {
    const n = vfs.resolve(path, this.cwd);
    if (n?.type === 'dir') throw new Error(`${path} is a folder`);
    if (n) {
      if (n.virtual || n.kind === 'image' || isBinary(n)) throw new Error(`cannot write into ${n.name}`);
      if (n.kind === 'doc') {
        const add = linesOf(text).map(l => `<p>${escapeHtml(l) || '<br>'}</p>`).join('');
        vfs.update(n.id, { content: append ? (n.content || '') + add : add });
      } else {
        const cur = n.content || '';
        vfs.update(n.id, { content: append && cur ? cur.replace(/\n?$/, '\n') + text : text });
      }
      return;
    }
    const slash = path.lastIndexOf('/');
    const parent = slash >= 0 ? vfs.resolve(path.slice(0, slash) || '/', this.cwd) : vfs.get(this.cwd);
    if (!parent || parent.type !== 'dir' || parent.virtual) throw new Error(`no such folder: ${path.slice(0, slash)}`);
    const name = path.slice(slash + 1);
    const doc = /\.(doc|html)$/i.test(name);
    vfs.create(parent.id, name, { content: doc ? linesOf(text).map(l => `<p>${escapeHtml(l) || '<br>'}</p>`).join('') : text });
  }

  exec(argv, stdin, frame) {
    const [cmd, ...a] = argv;
    if (cmd === 'sh' || cmd === 'bash' || cmd === 'source' || cmd === '.') {
      if (!a[0]) throw new Error(`usage: ${cmd} <script.sh> [args]`);
      const n = this.need(a[0]);
      if (n.type === 'dir' || n.kind === 'image' || isBinary(n)) throw new Error(`${a[0]} is not a script`);
      return this.runScript(n, a.slice(1));
    }
    if (cmd.includes('/') || /\.(sh|bash)$/i.test(cmd)) {
      const n = vfs.resolve(cmd, this.cwd);
      if (isScript(n)) return this.runScript(n, a);
      if (n) throw new Error(`${cmd}: not a script (scripts end in .sh)`);
      throw new Error(`no such script: ${cmd}`);
    }
    switch (cmd) {
      case 'help':
        if (!this.tty) { this.text(HELP.map(([c, d]) => `${c.padEnd(30)}${d}`).join('\n')); break; }
        this.print(HELP.map(([c, d]) => `<span class="t-acc">${escapeHtml(c.padEnd(30))}</span><span class="t-dim">${escapeHtml(d)}</span>`).join('\n')
          + '\n\n' + SYNTAX.map(([c, d]) => `<span class="t-acc">${escapeHtml(c.padEnd(30))}</span><span class="t-dim">${escapeHtml(d)}</span>`).join('\n'), 't-pre');
        break;
      case 'ls': {
        const [f, rest] = flags(a);
        const dir = rest[0] ? this.need(rest.join(' ')) : vfs.get(this.cwd);
        if (dir.type !== 'dir') { this.text(dir.name); break; }
        const list = vfs.sorted(dir.id);
        if (!list.length) { this.note('(empty)'); break; }
        if (f.l) {
          const kw = Math.max(...list.map(n => (KIND_LABEL[n.kind] || 'File').length)) + 2;
          const size = n => (n.type === 'dir' ? `${vfs.list(n.id).length} items` : isBinary(n) && !vfs.size(n.id) ? '—' : formatBytes(vfs.size(n.id)));
          const when = n => new Date(n.modified).toLocaleDateString(undefined, { day: '2-digit', month: 'short' }) + ' ' + new Date(n.modified).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
          this.print(list.map(n => `<span class="t-dim">${escapeHtml((KIND_LABEL[n.kind] || 'File').padEnd(kw))}${escapeHtml(size(n).padStart(9))}  ${escapeHtml(when(n).padEnd(13))}</span>${n.type === 'dir' ? `<span class="t-acc">${escapeHtml(n.name)}/</span>` : escapeHtml(n.name)}`).join('\n'), 't-pre');
        } else if (!this.tty) this.text(list.map(n => n.name).join('\n'));
        else this.print(list.map(n => n.type === 'dir' ? `<span class="t-acc">${escapeHtml(n.name)}/</span>` : escapeHtml(n.name)).join('    '));
        break;
      }
      case 'cd': {
        const n = a[0] ? this.need(a.join(' ')) : vfs.root();
        if (n.type !== 'dir') throw new Error(`not a folder: ${a[0]}`);
        this.cwd = n.id;
        if (!this.depth) { this.updatePrompt(); this.ctx.setTitle('Terminal — ' + this.pwd()); }
        break;
      }
      case 'pwd': this.text(vfs.pathOf(this.cwd)); break;
      case 'cat': {
        if (!a.length) {
          if (stdin == null) throw new Error('usage: cat <file>');
          this.text(stdin, 't-pre');
          break;
        }
        for (const p of a) {
          const n = this.need(p);
          if (n.type === 'dir') throw new Error(`${p} is a folder`);
          if (n.kind === 'image') this.note(`[image ${vfs.imageSize(n).w}×${vfs.imageSize(n).h} — try: open ${quote(p)}]`);
          else if (isBinary(n)) this.note(`[${(KIND_LABEL[n.kind] || 'binary file').toLowerCase()}, not text — try: open ${quote(p)} (opens in ${opener(n)})]`);
          else if (n.kind === 'chat' && /^\s*[[{]/.test(n.content || '')) {
            let out = n.content;
            try { out = JSON.stringify(JSON.parse(n.content), null, 2); } catch { /* print as is */ }
            this.text(out, 't-pre');
          } else if (textOf(n)) this.text(textOf(n), 't-pre');
          else this.note('(empty)');
        }
        break;
      }
      case 'open': {
        if (!a[0]) throw new Error('usage: open <file|folder|url|app>');
        const target = a.join(' ');
        const n = vfs.resolve(a[0], this.cwd) || vfs.resolve(target, this.cwd);
        const app = Object.values(apps).find(x => x.id === target.toLowerCase() || x.name.toLowerCase() === target.toLowerCase());
        if (n) { this.ctx.openNode(n); this.note(n.type === 'dir' ? `opened ${n.name} in Files` : `opened ${n.name} in ${opener(n)}`); }
        else if (app) { this.ctx.open(app.id, app.id === 'files' ? { id: this.cwd } : app.id === 'terminal' ? { cwd: this.cwd } : {}); this.note(`launched ${app.name}`); }
        else if (/^https?:|^[\w-]+\.[\w.-]+/.test(target)) { this.ctx.openURL(normalizeURL(target)); this.note(`opening ${target}`); }
        else throw new Error(`no such file, folder or app: ${target}`);
        break;
      }
      case 'mkdir': if (!a[0]) throw new Error('usage: mkdir <name>'); vfs.mkdir(this.cwd, a.join(' ')); break;
      case 'touch': if (!a[0]) throw new Error('usage: touch <name>'); if (!vfs.resolve(a.join(' '), this.cwd)) vfs.create(this.cwd, a.join(' '), { content: '' }); break;
      case 'rm': {
        if (!a[0]) throw new Error('usage: rm <path>');
        const n = this.need(a.join(' '));
        if (n.id === 'root') throw new Error('refusing to remove home');
        if (n.virtual) throw new Error(`${n.name} can’t be removed`);
        if (vfs.isAncestor(n.id, this.cwd)) { this.cwd = n.parent; this.updatePrompt(); }
        vfs.remove(n.id);
        this.note(`removed ${n.name}`);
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
        const walk = id => vfs.sorted(id).forEach(n => { if (!q || n.name.toLowerCase().includes(q)) out.push(vfs.pathOf(n.id)); if (n.type === 'dir' && !n.virtual) walk(n.id); });
        walk(this.cwd);
        out.length ? this.text(out.join('\n'), 't-pre') : this.note('(nothing found)');
        break;
      }
      case 'query': {
        const q = a.join(' ').trim();
        if (!q) throw new Error("usage: query <query>   e.g. query 'kind:mail is:unread'");
        const hits = vfs.query(q, { root: this.cwd, limit: 500 });
        if (!hits.length) { this.note('(nothing found)'); break; }
        if (!this.tty) { this.text(hits.map(n => vfs.pathOf(n.id)).join('\n')); break; }
        this.print(hits.map(n => n.type === 'dir' ? `<span class="t-acc">${escapeHtml(vfs.pathOf(n.id))}/</span>` : escapeHtml(vfs.pathOf(n.id))).join('\n'), 't-pre');
        break;
      }
      case 'props': {
        if (!a[0]) throw new Error('usage: props <file>');
        const n = this.need(a.join(' '));
        const p = vfs.props(n), stored = vfs.storedProps(n);
        const keys = Object.keys(p).filter(k => p[k] !== undefined && p[k] !== null && p[k] !== '' && !(Array.isArray(p[k]) && !p[k].length));
        const w = Math.max(...keys.map(k => k.length)) + 2;
        if (!this.tty) { this.text(keys.map(k => `${k}: ${fmtValue(p[k])}`).join('\n')); break; }
        this.print(keys.map(k => `${k in stored ? `<span class="t-acc">${escapeHtml(k.padEnd(w))}</span>` : `<span class="t-dim">${escapeHtml(k.padEnd(w))}</span>`}${escapeHtml(fmtValue(p[k]))}`).join('\n')
          + (Object.keys(stored).length ? '\n<span class="t-dim">(highlighted: your own properties — change them with setprop)</span>' : ''), 't-pre');
        break;
      }
      case 'setprop': {
        if (a.length < 2) throw new Error('usage: setprop <file> <key> [value]   (no value clears it)');
        const n = this.need(a[0]);
        const key = a[1].toLowerCase(), raw = a.slice(2).join(' ');
        if (['id', 'type', 'kind', 'kindlabel', 'ext', 'size', 'created', 'modified', 'path', 'folder'].includes(key)) throw new Error(`${key} is a built-in property`);
        const info = vfs.propInfo(key, vfs.props(n)[key]);
        let v = raw;
        if (raw && (info.type === 'number' || info.type === 'rating')) { v = Number(raw); if (Number.isNaN(v)) throw new Error(`${key} wants a number`); }
        else if (raw && info.type === 'bool') v = /^(yes|true|1|on|y)$/i.test(raw);
        else if (raw && (info.type === 'list' || key === 'tags')) v = raw.split(/\s*,\s*/).filter(Boolean);
        if (!vfs.setProp(n.id, key, raw ? v : null)) throw new Error(`can’t set properties of ${n.name}`);
        this.note(raw ? `${n.name}: ${key} = ${fmtValue(v)}` : `${n.name}: cleared ${key}`);
        break;
      }
      case 'grep': {
        const [f, rest] = flags(a);
        if (!rest[0]) throw new Error('usage: grep [-v] [-c] [-l] <text> [path]');
        const pat = rest[0], q = pat.toLowerCase();
        const hit = l => l.toLowerCase().includes(q) !== !!f.v;
        const mark = s => f.v ? escapeHtml(s) : escapeHtml(s).replace(new RegExp(reEsc(escapeHtml(pat)), 'gi'), m => `<b>${m}</b>`);
        if (rest.length < 2 && stdin != null) {
          const lines = linesOf(stdin).filter(hit);
          if (f.c) this.text(String(lines.length));
          else if (lines.length) this.tty ? this.print(lines.map(mark).join('\n'), 't-pre') : this.text(lines.join('\n'));
          else this.note('(no matches)');
          break;
        }
        const root = rest[1] ? this.need(rest.slice(1).join(' ')) : vfs.get(this.cwd);
        const hits = [], files = [];
        const scan = n => {
          if (n.type === 'dir') { if (!n.virtual && !n.meta?.query) vfs.children(n.id).forEach(scan); return; }
          const text = textOf(n);
          if (!text) return;
          const path = vfs.pathOf(n.id);
          let found = 0;
          text.split('\n').forEach((l, i) => {
            if (!hit(l)) return;
            found++;
            if (!f.l && !f.c) hits.push(this.tty ? `<span class="t-acc">${escapeHtml(path)}</span><span class="t-dim">:${i + 1}:</span> ${mark(l.trim())}` : `${path}:${i + 1}: ${l.trim()}`);
          });
          if (found) files.push([path, found]);
        };
        scan(root);
        if (f.c) { this.text(files.map(([p, c]) => `${p}:${c}`).join('\n') || '0'); break; }
        if (f.l) { files.length ? this.text(files.map(x => x[0]).join('\n'), 't-pre') : this.note('(no matches)'); break; }
        if (!hits.length) this.note('(no matches)');
        else if (this.tty) this.print(hits.slice(0, 80).join('\n') + (hits.length > 80 ? `\n<span class="t-dim">… ${hits.length - 80} more — narrow it down or pipe it: grep ${escapeHtml(pat)} | wc -l</span>` : ''), 't-pre');
        else this.text(hits.join('\n'));
        break;
      }
      case 'wc': {
        const [f, rest] = flags(a);
        const t = this.input_(rest, stdin, 'wc');
        const L = linesOf(t).length, W = (t.match(/\S+/g) || []).length, C = t.length;
        const pick = [f.l && L, f.w && W, f.c && C].filter(x => x !== false && x !== undefined);
        if (pick.length) this.text(pick.join(' '));
        else this.text(`${String(L).padStart(6)} lines ${String(W).padStart(6)} words ${String(C).padStart(7)} chars${rest[0] ? '  ' + rest.join(' ') : ''}`, 't-pre');
        break;
      }
      case 'head': case 'tail': {
        const [f, rest] = flags(a, ['n']);
        const n = Math.max(0, +(f.n ?? 10) || 0);
        const lines = linesOf(this.input_(rest, stdin, cmd));
        const out = cmd === 'head' ? lines.slice(0, n) : lines.slice(Math.max(0, lines.length - n));
        if (out.length) this.text(out.join('\n'), 't-pre');
        break;
      }
      case 'sort': {
        const [f, rest] = flags(a);
        let lines = linesOf(this.input_(rest, stdin, 'sort'));
        lines.sort(f.n ? (x, y) => parseFloat(x) - parseFloat(y) : (x, y) => x.localeCompare(y, undefined, { numeric: true }));
        if (f.r) lines.reverse();
        if (f.u) lines = [...new Set(lines)];
        if (lines.length) this.text(lines.join('\n'), 't-pre');
        break;
      }
      case 'uniq': {
        const [f, rest] = flags(a);
        const out = [];
        for (const l of linesOf(this.input_(rest, stdin, 'uniq'))) {
          if (out.length && out[out.length - 1][0] === l) out[out.length - 1][1]++;
          else out.push([l, 1]);
        }
        if (out.length) this.text(out.map(([l, c]) => f.c ? `${String(c).padStart(4)} ${l}` : l).join('\n'), 't-pre');
        break;
      }
      case 'tree': {
        const root = a[0] ? this.need(a.join(' ')) : vfs.get(this.cwd);
        const lines = [root.id === 'root' ? '~' : root.name];
        const walk = (id, pre) => { const kids = vfs.sorted(id); kids.forEach((n, i) => { const last = i === kids.length - 1; lines.push(`<span class="t-dim">${pre}${last ? '└── ' : '├── '}</span>${n.type === 'dir' ? `<span class="t-acc">${escapeHtml(n.name)}</span>` : escapeHtml(n.name)}`); if (n.type === 'dir' && !n.virtual && !n.meta?.query) walk(n.id, pre + (last ? '    ' : '│   ')); }); };
        walk(root.id, '');
        this.print(lines.join('\n'), 't-pre');
        break;
      }
      case 'note': {
        const text = a.join(' ') || (stdin ?? '');
        if (!text) throw new Error('usage: note <text>');
        const f = vfs.ensureNotes();
        vfs.create(f.id, text.split('\n')[0].slice(0, 40).replace(/[/\\:]/g, '-') + '.txt', { kind: 'text', content: text, meta: { note: true } });
        this.note('saved to Notes');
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
        this.note(`theme: ${a[0]}`);
        break;
      }
      case 'echo': this.text(a.join(' ')); break;
      case 'calc': this.text(formatNumber(evaluate(a.join(' ') || stdin || ''))); break;
      case 'history': this.print(this.history.map((c, i) => `<span class="t-dim">${String(i + 1).padStart(3)}</span>  ${escapeHtml(c)}`).join('\n'), 't-pre'); break;
      case 'clear': this.clear(); break;
      case 'whoami': this.text('alex'); break;
      case 'date': this.text(new Date().toString()); break;
      case 'true': case ':': break;
      default: throw new Error(`command not found: ${cmd} — try help`);
    }
  }

  acceptsDrop(p) { return p.type === 'file' || p.type === 'link' || p.type === 'text'; }
  onDrop(p) {
    const t = p.type === 'file' ? quote(vfs.pathOf(p.id)) : p.type === 'link' ? p.url : p.text;
    const v = this.input.value;
    this.input.value = v + (v && !v.endsWith(' ') ? ' ' : '') + t;
    this.input.focus();
  }

  async paste() {
    try {
      const t = await navigator.clipboard.readText();
      const i = this.input, s = i.selectionStart ?? i.value.length, e = i.selectionEnd ?? s;
      i.value = i.value.slice(0, s) + t.replace(/\n+/g, ' ') + i.value.slice(e);
      i.focus();
      i.setSelectionRange(s + t.length, s + t.length);
    } catch { toast('Paste with the keyboard (⌘V / Ctrl+V)'); }
  }
  copy() {
    const s = getSelection().toString();
    if (s) navigator.clipboard?.writeText(s).catch(() => {});
  }
  showInFiles() { this.ctx.open('files', { id: this.cwd }); }
  scripts() { return vfs.query('kind:sh', { limit: 40 }).filter(isScript).sort((x, y) => x.name.localeCompare(y.name)); }
  runScriptCmd(n) { this.submit(`sh ${quote(vfs.pathOf(n.id).replace(/^\//, '~/'))}`); this.focus(); }

  getContextMenu() {
    const sel = getSelection().toString();
    return [
      { label: 'Copy', icon: 'copy', shortcut: 'Mod+C', disabled: !sel, action: () => this.copy() },
      { label: 'Paste', icon: 'file-plus', shortcut: 'Mod+V', action: () => this.paste() },
      '-',
      { label: 'Clear', icon: 'x', shortcut: 'Mod+K', action: () => this.clear() },
      { label: 'Show in Files', icon: 'folder', action: () => this.showInFiles() },
    ];
  }

  getMenu() {
    return [
      { title: 'File', items: [
        { label: 'New Window', icon: 'plus', shortcut: 'Alt+N', action: () => this.ctx.open('terminal', { cwd: this.cwd, scheme: this.scheme }) },
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => this.showInFiles() },
      ] },
      { title: 'Edit', items: [
        { label: 'Copy', icon: 'copy', action: () => this.copy() },
        { label: 'Paste', icon: 'file-plus', action: () => this.paste() },
        '-',
        { label: 'Clear', icon: 'x', shortcut: 'Mod+K', action: () => this.clear() },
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
    const cmdItem = ([c, d]) => ({ id: c, label: c, sub: d, labelStyle: 'font-family:var(--font-mono);font-size:12px', action: () => { this.input.value = c.split(' ')[0] + ' '; this.input.focus(); } });
    const scripts = this.scripts();
    return { scope: 'terminal', sections: [
      { title: 'Session', fields: [
        { type: 'info', id: 'sess', rows: [['Folder', this.pwd()], ['Commands run', this.history.length]] },
        { type: 'buttons', id: 'sessbtns', grow: true, buttons: [
          { label: 'Show in Files', icon: 'folder', action: () => this.showInFiles() },
          { label: 'Clear', icon: 'x', action: () => this.clear() },
        ] },
      ] },
      { title: 'Commands', fields: [{ type: 'list', id: 'cmds', items: HELP.slice(0, 6).map(cmdItem) }] },
      { title: 'Scripts', fields: [
        scripts.length ? {
          type: 'list', id: 'scripts',
          items: scripts.map(n => ({
            id: n.id, label: n.name, sub: vfs.pathOf(n.parent).replace(/^\//, '~/') || '~', icon: 'terminal', action: () => this.runScriptCmd(n),
            menu: () => [
              { label: 'Run', icon: 'play', action: () => this.runScriptCmd(n) },
              { label: 'Edit', icon: 'pencil', action: () => this.ctx.openNode(n) },
              { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) },
            ],
          })),
        } : { type: 'note', id: 'noscripts', text: 'No scripts yet. Save a .sh file anywhere in Home.' },
        { type: 'note', id: 'scriptnote', text: 'Click a script to run it. Scripts are plain text: one command per line, $1 $2 for arguments.' },
      ] },
      { title: 'More Commands', collapsed: true, fields: [{ type: 'list', id: 'cmds-more', items: [...HELP.slice(6).map(cmdItem), ...SYNTAX.map(x => ({ ...cmdItem(x), action: undefined }))] }] },
      { title: 'Appearance', collapsed: true, fields: [
        { type: 'segmented', id: 'scheme', value: this.scheme, options: Object.entries(SCHEMES).map(([k, s]) => ({ value: k, label: s.label })), onChange: v => this.setScheme(v) },
        { type: 'slider', id: 'fs', label: 'Text size', min: 10, max: 24, value: this.fontSize, default: 14, unit: ' px', onInput: v => this.setFont(v) },
      ] },
    ] };
  }
}

export default {
  id: 'terminal', name: 'Terminal', icon: 'terminal', description: 'A tiny shell over your files', keywords: 'shell console command line bash script pipe grep',
  create: () => new Terminal(),
};
