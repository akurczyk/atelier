// The Terminal's little shell grammar: pipelines, redirection, variables, quoting, comments.
// Pure functions (no vfs, no DOM) so they're easy to reason about.

/** Split a line on unquoted `|` (or `sep`). Quotes and backslashes are kept for the arg parser. */
export function splitPipes(line, sep = '|') {
  const out = [];
  let cur = '', q = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && !q && i + 1 < line.length) { cur += c + line[++i]; continue; }
    if (q) { if (c === q) q = ''; cur += c; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === sep) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** Find an unquoted `> file` or `>> file` at the end of a segment. → { cmd, file, append } */
export function splitRedirect(seg) {
  let q = '';
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === '\\' && !q) { i++; continue; }
    if (q) { if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '>') {
      const append = seg[i + 1] === '>';
      const file = seg.slice(i + (append ? 2 : 1)).trim();
      return { cmd: seg.slice(0, i).trim(), file: file ? parseArgs(file).join(' ') : '', append, redirected: true };
    }
  }
  return { cmd: seg, file: '', append: false, redirected: false };
}

/** Words of a command: "double", 'single' and back\ slashed spaces. */
export function parseArgs(s) {
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|((?:\\.|[^\s"'])+)/g;
  let m, last = -1, word = '';
  // Adjacent pieces (a"b c"d) join into one word.
  while ((m = re.exec(s))) {
    const piece = m[1] ?? m[2] ?? m[3].replace(/\\(.)/g, '$1');
    if (m.index === last) word += piece; else { if (last >= 0) out.push(word); word = piece; }
    last = re.lastIndex;
  }
  if (last >= 0) out.push(word);
  return out;
}

/** Strip a `# comment` that starts a line or follows whitespace (outside quotes). */
export function stripComment(line) {
  let q = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && !q) { i++; continue; }
    if (q) { if (c === q) q = ''; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
  }
  return line;
}

/** Expand $1 $@ $# $NAME ${NAME} ${1:-default} outside single quotes. `get(name)` → string|undefined. */
export function expandVars(line, get) {
  let out = '', q = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && q !== "'" && line[i + 1] === '$') { out += '$'; i++; continue; }
    if (c === "'" && q !== '"') { q = q ? '' : "'"; out += c; continue; }
    if (c === '"' && q !== "'") { q = q ? '' : '"'; out += c; continue; }
    if (c !== '$' || q === "'") { out += c; continue; }
    const rest = line.slice(i + 1);
    let m;
    if ((m = /^\{(\w+|[@#])(?::-([^}]*))?\}/.exec(rest))) {
      const v = get(m[1]);
      out += v === undefined || v === '' ? (m[2] ?? '') : v;
      i += m[0].length;
    } else if ((m = /^(\d|[@#?]|[A-Za-z_]\w*)/.exec(rest))) {
      out += get(m[1]) ?? '';
      i += m[0].length;
    } else out += c;
  }
  return out;
}

/** `NAME=value` (the whole line) → [name, value] or null. */
export function assignment(line) {
  const m = /^([A-Za-z_]\w*)=(.*)$/.exec(line.trim());
  if (!m) return null;
  return [m[1], parseArgs(m[2]).join(' ')];
}
