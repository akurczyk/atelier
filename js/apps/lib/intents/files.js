// Companion intents: creating, renaming, moving, deleting, tidying, listing and finding files.
import { vfs } from '../../../core/vfs.js';
import { wm } from '../../../core/wm.js';
import { norm, cut, trimQ, cap, plural, esc, lead, noteTitleOf, findNode, nodeIcon, nodeText, docOfWindow, ZONE, area } from '../brain.js';

const def = area(120);
function snapshotNode(n) { return { name: n.name, type: n.type, kind: n.kind, content: n.content, url: n.url, tags: n.tags, meta: n.meta, parent: n.parent, kids: (n.children || []).map(id => vfs.get(id)).filter(Boolean).map(snapshotNode) }; }
function restoreNode(sn, parentId = sn.parent) {
  if (!vfs.get(parentId)) parentId = 'root';
  const n = vfs.create(parentId, sn.name, sn.type === 'dir' ? { type: 'dir', tags: sn.tags, meta: sn.meta } : { kind: sn.kind, content: sn.content, url: sn.url, tags: sn.tags, meta: sn.meta });
  sn.kids.forEach(k => restoreNode(k, n.id));
  return n;
}

// --- files -------------------------------------------------------------------------
function parentFrom(phrase, agent) {
  if (phrase) { const n = findNode(phrase, { dir: true }); if (n) return n; return null; }
  const w = agent.ctxWin();
  if (w?.appId === 'files' && vfs.get(w.inst.folder)) return vfs.get(w.inst.folder);
  return vfs.get('documents') || vfs.root();
}
def('mkdir', (s, raw) => { const m = /^(?:please\s+)?(?:can you\s+)?(?:create|make|add|new|utworz|stworz|zrob)\s+(?:a\s+|me\s+a\s+)?(?:new\s+)?(?:folder|directory|katalog|folder)\b\s*(?:called|named|titled|o nazwie)?\s*["“]?(.*?)["”]?(?:\s+(?:in|inside|under|within|w)\s+(?:the\s+|my\s+)?(.+?))?(?:\s+folder)?$/d.exec(s); return m ? { name: trimQ(cut(m, raw, 1)) || 'New Folder', where: m[2] ? cut(m, raw, 2) : '' } : null; }, async (m, agent) => {
  const parent = parentFrom(m.where, agent);
  if (!parent) { agent.say(`I couldn’t find a folder called “${m.where}”.`); return; }
  const n = await agent.step(`Creating folder “${m.name}” in ${parent.name}…`, () => vfs.mkdir(parent.id, cap(m.name)), { done: `Created ${vfs.pathOf(parent.id).replace(/^\/$/, '/Home')}/${cap(m.name)}`.replace('//', '/'), undo: x => vfs.remove(x.id), target: x => ({ node: x.id }), icon: 'folder-plus' });
  agent.say(lead(agent, `Folder **${esc(n.name)}** is ready in ${esc(parent.name)}.`));
  agent.chips([{ label: 'Show it', ask: `open ${n.name}` }]);
});
def('mkfile', (s, raw) => { const m = /^(?:please\s+)?(?:create|make|add|new|utworz)\s+(?:a\s+)?(?:new\s+)?(?:empty\s+)?(?:text\s+)?(?:file|plik)\b\s*(?:called|named|o nazwie)?\s*["“]?(.*?)["”]?(?:\s+(?:in|inside|w)\s+(?:the\s+|my\s+)?(.+?))?(?:\s+(?:with|containing|saying|that says|z)\s+(?:the\s+)?(?:text\s+)?(.+))?$/d.exec(s); return m ? { name: trimQ(cut(m, raw, 1)) || 'Untitled.txt', where: m[2] ? cut(m, raw, 2) : '', text: m[3] ? trimQ(cut(m, raw, 3)) : '' } : null; }, async (m, agent) => {
  const parent = parentFrom(m.where, agent);
  if (!parent) { agent.say(`I couldn’t find a folder called “${m.where}”.`); return; }
  const name = /\.[a-z0-9]{1,5}$/i.test(m.name) ? m.name : m.name + '.txt';
  const n = await agent.step(`Creating ${name} in ${parent.name}…`, () => vfs.create(parent.id, name, { content: /\.doc$/i.test(name) ? `<p>${m.text}</p>` : m.text }), { done: `Created ${parent.name}/${name}`, undo: x => vfs.remove(x.id), target: x => ({ node: x.id }), icon: 'file-plus' });
  const w = await agent.step('Opening it…', () => wm.openNode(n), { done: `Opened ${n.name}`, target: x => ({ win: x.id }), icon: 'editor' });
  agent.setLast(w);
  agent.say(lead(agent, `Created **${esc(n.name)}** in ${esc(parent.name)}.`));
});
def('rename', (s, raw) => { const m = /^(?:please\s+)?(?:rename|zmien nazwe)\s+(?:the\s+)?(?:file\s+|folder\s+|note\s+|document\s+|pliku\s+)?["“]?(.+?)["”]?\s+(?:to|as|into|na)\s+["“]?(.+?)["”]?$/d.exec(s); return m ? { from: cut(m, raw, 1), to: trimQ(cut(m, raw, 2)) } : null; }, async (m, agent) => {
  let n = /^(this|it|that)( file| document| note)?$/i.test(m.from) ? (docOfWindow(agent.lastWin() || agent.ctxWin())?.node || null) : findNode(m.from);
  if (!n) { agent.say(`I couldn’t find “${m.from}”.`); return; }
  const ext = /\.[a-z0-9]{1,5}$/i.exec(n.name)?.[0] || '';
  const to = ext && !/\.[a-z0-9]{1,5}$/i.test(m.to) ? m.to + ext : m.to;
  const old = n.name;
  await agent.step(`Renaming “${old}”…`, () => vfs.rename(n.id, to), { done: () => `${old} → ${vfs.get(n.id)?.name}`, undo: () => vfs.rename(n.id, old), target: () => ({ node: n.id }), icon: 'pencil' });
  agent.say(lead(agent, `Renamed to **${esc(vfs.get(n.id)?.name || to)}**.`));
});
def('move', (s, raw) => { const m = /^(?:please\s+)?(?:move|put|file|przenies)\s+(?:the\s+)?(?:file\s+|folder\s+|note\s+)?["“]?(.+?)["”]?\s+(?:to|into|in|inside|under|do)\s+(?:the\s+|my\s+)?["“]?(.+?)["”]?(?:\s+folder)?$/d.exec(s); return m && !ZONE[m[2]] ? { what: cut(m, raw, 1), dest: cut(m, raw, 2) } : null; }, async (m, agent) => {
  const n = /^(this|it|that)( file)?$/i.test(m.what) ? docOfWindow(agent.lastWin() || agent.ctxWin())?.node : findNode(m.what);
  const d = findNode(m.dest, { dir: true });
  if (!n) { agent.say(`I couldn’t find “${m.what}”.`); return; }
  if (!d) { agent.say(`There’s no folder called “${m.dest}”. Shall I create it?`); agent.chips([{ label: `Create folder ${cap(trimQ(m.dest))}`, ask: `create a folder called ${cap(trimQ(m.dest))}` }]); return; }
  const from = n.parent;
  const ok = await agent.step(`Moving ${n.name} to ${d.name}…`, () => vfs.move(n.id, d.id), { done: `Moved ${n.name} → ${d.name}`, undo: () => vfs.move(n.id, from), target: () => ({ node: d.id }), icon: 'folder' });
  agent.say(ok ? lead(agent, `**${esc(n.name)}** is now in ${esc(d.name)}.`) : `${n.name} is already there (or can’t go inside itself).`);
});
def('delete', (s, raw) => { const m = /^(?:please\s+)?(?:delete|remove|trash|erase|bin|throw away|usun|skasuj)\s+(?:the\s+|my\s+)?(?:file\s+|folder\s+|note\s+|document\s+|plik\s+|notatke\s+)?["“]?(.+?)["”]?(?:\s+(?:file|folder|note))?$/d.exec(s); return m ? cut(m, raw, 1) : null; }, async (phrase, agent) => {
  const n = /^(this|it|that)( file| document| note)?$/i.test(phrase) ? docOfWindow(agent.lastWin() || agent.ctxWin())?.node : findNode(phrase);
  if (!n || ['root', 'documents', 'downloads', 'pictures', 'notes'].includes(n.id)) { agent.say(n ? `I’d rather not delete your ${n.name} folder.` : `I couldn’t find “${phrase}” in your files.`); return; }
  const kids = n.type === 'dir' ? vfs.all().filter(x => vfs.isAncestor(n.id, x.id) && x.id !== n.id).length : 0;
  if (!(await agent.confirm({ title: `Delete “${n.name}”?`, message: n.type === 'dir' ? `The folder and ${plural(kids, 'item')} inside will be deleted.` : vfs.pathOf(n.id), ok: 'Delete', danger: true }))) { agent.say('Okay, I kept it.'); return; }
  const snap = snapshotNode(n);
  const name = n.name;
  await agent.step(`Deleting ${name}…`, () => { wm.list().filter(w => w.inst?.fileId === n.id || (w.appId === 'notes' && w.inst.id === n.id) || (w.appId === 'viewer' && w.inst.id === n.id)).forEach(w => { if (w.inst.edited != null) w.inst.edited = false; wm.close(w.id); }); vfs.remove(n.id); }, { done: `Deleted ${name}`, undo: () => restoreNode(snap), icon: 'trash' });
  agent.say(lead(agent, `**${esc(name)}** is gone. Use Undo if that was a mistake.`));
});
def('listdir', (s, raw) => { const m = /\b(?:what(?:'s| is| do i have)?|whats|show me what'?s|list(?: the)?(?: files| contents)?|show(?: me)?(?: the)? (?:files|contents)|ls|co jest|co mam)\s+(?:in|inside|of|w)\s+(?:my\s+|the\s+)?(.+?)(?:\s+(?:folder|directory|katalogu|folderze))?\??$/d.exec(s) || /^ls\s+(.+)$/d.exec(s); return m ? findNode(cut(m, raw, 1), { dir: true }) || (findNode(cut(m, raw, 1)) ? null : { missing: cut(m, raw, 1) }) : null; }, (n, agent) => {
  if (n.missing) { agent.say(`I couldn’t find a folder called “${esc(trimQ(n.missing))}”.`); agent.chips(['What’s in my Documents?', 'What’s in Downloads?']); return; }
  const kids = vfs.sorted(n.id);
  if (!kids.length) { agent.say(`**${esc(n.name)}** is empty.`); return; }
  agent.say(`**${esc(n.id === 'root' ? 'Home' : n.name)}** has ${plural(kids.length, 'item')}:\n\n` + kids.slice(0, 12).map(k => `• ${nodeIcon(k)} ${esc(k.meta?.note ? noteTitleOf(k) : k.name)}${k.type === 'dir' ? ` — ${plural(vfs.children(k.id).length, 'item')}` : ''}`).join('\n') + (kids.length > 12 ? `\n• …and ${kids.length - 12} more` : ''));
  agent.chips([{ label: `Open ${n.id === 'root' ? 'Home' : n.name}`, ask: `open ${n.id === 'root' ? 'home folder' : n.name}` }, ...kids.filter(k => k.type !== 'dir').slice(0, 2).map(k => ({ label: `Summarise ${k.name}`, ask: `summarise ${k.name}` }))]);
});
def('find', (s, raw) => { const m = /^(?:please\s+)?(?:find|search(?: for)?|look for|locate|where(?:'s| is| are)|wheres|szukaj|znajdz|gdzie jest)\s+(?:my\s+|the\s+|all\s+)?(?:files?|documents?|docs|notes?|pliki?)?\s*(?:about|containing|with|named|called|for|mentioning|that mention|o|z)?\s*["“]?(.+?)["”]?(?:\s+(?:in|among) (?:my )?files)?\??$/d.exec(s); return m && m[1].trim() ? trimQ(cut(m, raw, 1)) : null; }, (q, agent) => {
  const p = norm(q);
  const hits = vfs.all().filter(n => norm(n.name).includes(p) || (n.type !== 'dir' && norm(nodeText(n)).includes(p))).slice(0, 8);
  if (!hits.length) { agent.say(`Nothing in your files mentions “${esc(q)}”.`); agent.chips([{ label: `Search the web for ${q}`, ask: `search the web for ${q}` }]); return; }
  agent.say(`Found ${plural(hits.length, 'match')}${hits.length === 8 ? ' (showing the first 8)' : ''} for “${esc(q)}”:\n\n` + hits.map(n => `• ${nodeIcon(n)} **${esc(n.meta?.note ? noteTitleOf(n) : n.name)}** — ${esc(vfs.pathOf(n.parent) === '/' ? 'Home' : vfs.pathOf(n.parent).slice(1))}${norm(n.name).includes(p) ? '' : ' (in the text)'}`).join('\n'));
  agent.chips(hits.slice(0, 3).map(n => ({ label: `Open ${n.meta?.note ? noteTitleOf(n) : n.name}`, ask: `open ${n.name}` })));
});

// "tidy Downloads": loose files go into subfolders by kind (Images, Documents, …); undoable.
const BUCKET = n => (/image/.test(n.kind) ? 'Images' : /^(doc|text|pdf|sheet|slides|md|rtf)$/.test(n.kind) ? 'Documents' : /^(audio|video|track)$/.test(n.kind) ? 'Media'
  : /^(zip|archive)$/.test(n.kind) || /\.(zip|tar|gz|rar|7z)$/i.test(n.name) ? 'Archives' : /^(mail|contact|event|chat|link)$/.test(n.kind) ? 'Saved Items' : 'Other');
def('tidyfolder', (s, raw) => {
  const m = /^(?:please\s+)?(?:tidy|clean|clean up|organi[sz]e|sort|sort out|declutter|uporzadkuj)\s+(?:up\s+)?(?:my\s+|the\s+)?(.+?)(?:\s+folder)?$/d.exec(s);
  if (!m || /\b(windows?|desktop|everything|screen|them|okna)\b/.test(m[1])) return null;
  const n = findNode(cut(m, raw, 1), { dir: true });
  return n && !n.virtual && !n.meta?.query ? n : null;
}, async (dir, agent) => {
  const loose = vfs.children(dir.id).filter(n => n.type !== 'dir');
  if (loose.length < 2) { agent.say(`**${esc(dir.name)}** is already tidy.`); return; }
  const groups = new Map();
  loose.forEach(n => { const b = BUCKET(n); groups.set(b, [...(groups.get(b) || []), n]); });
  if (groups.size === 1 && !vfs.children(dir.id).some(n => n.type === 'dir')) { agent.say(`Everything in **${esc(dir.name)}** is the same kind already (${[...groups.keys()][0].toLowerCase()}) — nothing to sort.`); return; }
  const made = [], moved = [];
  await agent.step(`Tidying ${dir.name}…`, () => {
    for (const [name, list] of groups) {
      let f = vfs.children(dir.id).find(x => x.type === 'dir' && norm(x.name) === norm(name));
      if (!f) { f = vfs.mkdir(dir.id, name); made.push(f.id); }
      list.forEach(n => { if (vfs.move(n.id, f.id)) moved.push([n.id, dir.id]); });
    }
  }, {
    done: () => `Sorted ${plural(moved.length, 'file')} in ${dir.name} into ${plural(groups.size, 'folder')}`, icon: 'folder', target: () => ({ node: dir.id }),
    undo: () => { moved.forEach(([id, from]) => vfs.get(id) && vfs.move(id, from)); made.forEach(id => { if (vfs.get(id) && !vfs.children(id).length) vfs.remove(id); }); },
  });
  agent.say(lead(agent, `**${esc(dir.name)}** is tidy: ` + [...groups].map(([k, v]) => `${k} (${v.length})`).join(', ') + '.'));
  agent.chips([{ label: `Open ${dir.name}`, ask: `open ${dir.name}` }]);
});
