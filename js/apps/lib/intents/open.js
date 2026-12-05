// Companion intents: the generic "open …" (apps, files, contacts, URLs) and settings panes.
import { wm } from '../../../core/wm.js';
import { norm, cut, cap, esc, stripArt, lead, findApp, appName, FOLDER_WORDS, findNode, findContact, openApp, area } from '../brain.js';

const def = area(190);
// --- settings & open (generic, late) -----------------------------------------------------
def('settings', s => { const m = /^(?:open|show)\s+(?:the\s+)?(appearance|wallpaper|desktop picture|layout|hot corners|corners|storage)\s+settings$|^(?:open|show)\s+settings\s+(?:for\s+)?(appearance|wallpaper|layout|hot corners|corners|storage)$/.exec(s); return m ? (m[1] || m[2]) : null; }, async (sec, agent) => {
  const id = /wall|picture/.test(sec) ? 'wallpaper' : /layout/.test(sec) ? 'layout' : /corner/.test(sec) ? 'corners' : /storage/.test(sec) ? 'data' : 'appearance';
  const w = await agent.step('Opening Settings…', () => wm.open('settings', { section: id }), { done: `Opened Settings › ${cap(sec)}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'settings' });
  agent.setLast(w);
});
def('open', (s, raw) => {
  const m = /^(?:please\s+)?(?:can you\s+|could you\s+)?(?:open|launch|start|run|show(?: me)?|bring up|fire up|pull up|go to|switch to|otworz|uruchom|pokaz|wlacz)\s+(?:up\s+)?(.+?)(?:\s+(?:for me|please))?$/d.exec(s);
  if (!m) return null;
  const all = cut(m, raw, 1);
  const parts = all.split(/\s*(?:,|\band\b|&|\+|\boraz\b|\si\s)\s*/i).map(x => x.trim()).filter(Boolean);
  return { parts, fresh: /\bnew\b/.test(s) };
}, async ({ parts, fresh }, agent) => {
  const opened = [];
  for (let p of parts) {
    const np = norm(p).replace(/^(a\s+)?new\s+/, '').replace(/\s+(window|app)$/, '').trim();
    p = p.replace(/^(a\s+)?new\s+/i, '');
    const appId = findApp(np);
    if (appId === 'assistant') { if (fresh) { agent.newChat(); opened.push('a new chat'); } else agent.say('I’m right here! 👋'); continue; }
    if (appId && !(FOLDER_WORDS[stripArt(np)] && appId !== 'notes')) {
      const params = appId === 'files' ? { id: 'root' } : appId === 'notes' && fresh ? { new: true } : appId === 'mail' && fresh ? { compose: {} } : {};
      const w = await openApp(agent, appId, params, { reuse: !fresh });
      agent.setLast(w); opened.push(appName(appId));
      continue;
    }
    const c = /^(?:contact|card)\s+(.+)$/.exec(np) ? findContact(/^(?:contact|card)\s+(.+)$/.exec(np)[1]) : null;
    if (c) { const w = await agent.step(`Opening ${c.name}…`, () => wm.open('contacts', { id: c.id }), { done: `Opened ${c.name}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'contacts' }); agent.setLast(w); opened.push(c.name); continue; }
    const n = findNode(p);
    if (n) {
      const ex = wm.list().find(w => (w.appId === 'files' && w.inst.folder === n.id) || w.inst?.fileId === n.id || ((w.appId === 'notes' || w.appId === 'viewer') && w.inst.id === n.id));
      if (ex && !fresh) { wm.focus(ex.id); agent.setLast(ex); opened.push(n.name); continue; }
      const w = await agent.step(`Opening ${n.id === 'root' ? 'Home' : n.name}…`, () => (n.type === 'dir' ? wm.open('files', { id: n.id }) : wm.openNode(n)), { done: `Opened ${n.id === 'root' ? 'Home' : n.name}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: n.type === 'dir' ? 'folder' : 'file' });
      agent.setLast(w); opened.push(n.name);
      continue;
    }
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(p)) {
      const w = await agent.step(`Opening ${p}…`, () => wm.open('browser', { url: 'https://' + p }), { done: `Opened ${p}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'browser' });
      agent.setLast(w); opened.push(p); continue;
    }
    agent.say(`I couldn’t find an app or file called “${esc(p)}”.`);
    agent.chips([{ label: `Search files for ${p}`, ask: `find ${p}` }, { label: `Search the web for ${p}`, ask: `search the web for ${p}` }]);
  }
  if (opened.length > 1) agent.say(lead(agent, `Opened ${opened.join(' and ')}.`));
  else if (opened.length === 1) agent.say(lead(agent, `${opened[0]} is open.`));
});
