// Companion intents: arranging, colouring, closing and listing windows.
import { wm } from '../../../core/wm.js';
import { norm, cut, plural, esc, lead, findApp, appName, others, findWindows, winLabel, findNode, COLOR_RE, colorOf, colorName, openApp, ZONE, area } from '../brain.js';

const def = area(50);
function windowState(w) { return { mode: w.mode, snapped: w.snapped, rect: { ...w.rect }, minimized: w.minimized }; }
function restoreWindow(w, st) {
  if (!wm.get(w.id)) return;
  if (st.minimized && !w.minimized) wm.minimize(w.id);
  if (!st.minimized && w.minimized) wm.unminimize(w.id);
  if (st.mode === 'max') { if (w.mode !== 'max') wm.toggleMax(w.id); return; }
  if (w.mode === 'max') wm.toggleMax(w.id);
  if (st.snapped) wm.snapTo(w.id, st.snapped);
  else { w.snapped = null; w.rect = st.rect; wm.layout(w, true); }
}
function reopenSpec(w) { let params = {}; try { params = w.inst.serialize?.() || {}; } catch { /* ignore */ } return { appId: w.appId, params, color: w.color, rect: { ...w.rect }, mode: w.mode, snapped: w.snapped }; }
const reopen = sp => wm.open(sp.appId, sp.params, { color: sp.color, rect: sp.rect, mode: sp.mode, snapped: sp.snapped });

def('wincolor', s => {
  if (!/\b(colou?r|paint|tint|tag|mark|make|turn|pokoloruj|oznacz)\b/.test(s) || !/\bwindows?\b|\b(it|this|that)\b(?! file)|\bokn\w*/.test(s)) return null;
  if (/\baccent\b|wallpaper|background/.test(s)) return null;
  const none = /\b(no colou?r|remove (the )?colou?rs?|uncolou?r|clear (the )?colou?rs?|without colou?r|plain)\b/.test(s);
  const c = none ? null : colorOf(s);
  if (!none && !c) return null;
  let target = s.replace(COLOR_RE, ' ').replace(/\b(please|can you|could you|colou?r|paint|tint|tag|mark|make|turn|set|give|in|to|as|the|no|remove|uncolou?r|clear|plain|without|colou?rs?|pokoloruj|oznacz|na)\b/g, ' ').replace(/\s+/g, ' ').trim();
  return { c, target: target || 'this window' };
}, async (m, agent) => {
  const ws = findWindows(m.target, agent);
  if (!ws.length) { agent.say(`I couldn’t find a window matching “${m.target}”.`); agent.chips(['What’s open?']); return; }
  const prev = ws.map(w => [w, w.color]);
  await agent.step(m.c ? `Colouring ${ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0])} ${colorName(m.c)}…` : 'Removing window colours…', () => { ws.forEach(w => wm.setColor(w.id, m.c)); return ws[0]; }, {
    done: m.c ? `${ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0])} → ${colorName(m.c)}` : 'Colours removed', icon: 'palette',
    undo: () => prev.forEach(([w, c]) => wm.setColor(w.id, c)), target: w => ({ win: w.id }),
  });
  agent.setLast(ws[0]);
  agent.say(lead(agent, m.c ? `${ws.length > 1 ? 'They’re' : 'It’s'} ${colorName(m.c)} now — handy for telling related windows apart.` : 'Window colours removed.'));
});

async function targetWindow(agent, phrase) {
  const ws = findWindows(phrase, agent);
  if (ws.length) return ws[0];
  const appId = findApp(phrase);
  if (appId) return openApp(agent, appId);
  const n = findNode(phrase);
  if (n) return agent.step(`Opening ${n.name}…`, () => wm.openNode(n), { done: `Opened ${n.name}`, undo: w => wm.close(w.id), target: w => ({ win: w.id }), icon: 'file' });
  return null;
}
def('sidebyside', (s, raw) => {
  let m = /^(?:please\s+)?(?:open|show|put|place|arrange|snap|tile|split|otworz|pokaz)?\s*(.+?)\s+(?:and|&|with|i|oraz|\+)\s+(.+?)\s+(?:side[\s-]by[\s-]side|next to each other|in split screen|split[\s-]screen|together|obok siebie|kolo siebie)$/d.exec(s)
    || /^(?:please\s+)?(?:split[\s-]screen|side[\s-]by[\s-]side)\s+(?:with\s+)?(.+?)\s+(?:and|&|with|i)\s+(.+)$/d.exec(s);
  if (m) return [cut(m, raw, 1), cut(m, raw, 2)];
  m = /^(?:please\s+)?(?:put|place|move|snap)\s+(.+?)\s+(?:on|to)\s+(?:the\s+)?left\s+and\s+(.+?)\s+(?:on|to)\s+(?:the\s+)?right$/d.exec(s);
  return m ? [cut(m, raw, 1), cut(m, raw, 2)] : null;
}, async ([a, b], agent) => {
  const wa = await targetWindow(agent, a), wb = await targetWindow(agent, b);
  if (!wa || !wb) { agent.say(`I couldn’t find ${!wa ? `“${a}”` : `“${b}”`} — try an app name like Mail or Calendar.`); return; }
  const sa = windowState(wa), sb = windowState(wb);
  await agent.step('Arranging side by side…', () => { wm.unminimize(wa.id); wm.unminimize(wb.id); wm.snapTo(wa.id, 'left'); wm.snapTo(wb.id, 'right'); wm.focus(wb.id); wm.focus(wa.id); return wa; }, {
    done: `${winLabel(wa)} left · ${winLabel(wb)} right`, icon: 'panel-left', undo: () => { restoreWindow(wa, sa); restoreWindow(wb, sb); },
  });
  agent.setLast(wa);
  agent.say(lead(agent, `${winLabel(wa)} is on the left and ${winLabel(wb)} on the right.`));
});
def('snap', (s, raw) => {
  const m = /^(?:please\s+)?(?:move|put|snap|place|drag|send|przesun)\s+(.+?)\s+(?:to|on|onto|into|na)\s+(?:the\s+)?(left|right|top left|top right|bottom left|bottom right|upper left|upper right|lower left|lower right|lewo|prawo)(?:\s+(?:side|half|corner|strone))?$/d.exec(s);
  return m ? [cut(m, raw, 1), ZONE[m[2]]] : null;
}, async ([phrase, zone], agent) => {
  const w = await targetWindow(agent, phrase);
  if (!w) { agent.say(`I couldn’t find “${phrase}”.`); return; }
  const st = windowState(w);
  const where = Object.keys(ZONE).find(k => ZONE[k] === zone);
  await agent.step(`Snapping ${winLabel(w)}…`, () => { wm.unminimize(w.id); wm.snapTo(w.id, zone); return w; }, { done: `${winLabel(w)} → ${where}`, undo: () => restoreWindow(w, st), icon: zone === 'right' || zone.endsWith('r') ? 'panel-right' : 'panel-left', target: x => ({ win: x.id }) });
  agent.setLast(w);
  agent.say(lead(agent, `${winLabel(w)} now fills the ${where}${zone.length === 2 ? ' corner' : ' half'}.`));
});
def('tile', s => /^(?:please\s+)?(tile|arrange|organi[sz]e|tidy( up)?|sort out|clean up|uporzadkuj|rozmiesc|ulóz)\s*(all\s+|the\s+|my\s+)*(windows|everything|them|okna|desktop)?$/.test(s) && /tile|arrange|organi|tidy|sort|clean|uporz|rozmie|windows/.test(s), async (m, agent) => {
  const ws = wm.visible().filter(w => w.id !== agent.selfId).sort((a, b) => b.z - a.z).slice(0, 4);
  if (!ws.length) { agent.say('There are no windows to arrange yet.'); return; }
  const states = ws.map(w => [w, windowState(w)]);
  const zones = { 1: ['max'], 2: ['left', 'right'], 3: ['left', 'tr', 'br'], 4: ['tl', 'tr', 'bl', 'br'] }[ws.length];
  await agent.step(`Tiling ${plural(ws.length, 'window')}…`, () => ws.forEach((w, i) => wm.snapTo(w.id, zones[i])), { done: `Tiled ${plural(ws.length, 'window')}`, undo: () => states.forEach(([w, st]) => restoreWindow(w, st)), icon: 'grid' });
  agent.say(lead(agent, ws.length === 1 ? 'Only one window — I gave it the whole screen.' : `Arranged ${ws.map(winLabel).join(', ')} in a grid.`));
});
def('showdesktop', s => /^(?:please\s+)?(show( me)?( the)? desktop|minimi[sz]e (all|everything|all windows|all the windows|the others|other windows)|hide (all|everything|all windows)|clear the (desktop|screen)|pokaz pulpit|zminimalizuj wszystko)$/.test(s), async (m, agent) => {
  const ws = wm.visible().filter(w => w.id !== agent.selfId);
  if (!ws.length) { agent.say('The desktop is already clear.'); return; }
  await agent.step(`Minimising ${plural(ws.length, 'window')}…`, () => ws.forEach(w => wm.minimize(w.id)), { done: `Minimised ${plural(ws.length, 'window')}`, undo: () => ws.forEach(w => wm.unminimize(w.id)), icon: 'minus' });
  agent.say(lead(agent, 'Everything’s tucked into the Dock. Say “bring everything back” to restore it.'));
});
def('restoreall', s => /^(?:please\s+)?(bring (everything|all|them|all windows) back|restore (all|everything|all windows)|unminimi[sz]e (all|everything)|przywroc wszystko)$/.test(s), async (m, agent) => {
  const ws = wm.list().filter(w => w.minimized);
  if (!ws.length) { agent.say('Nothing is minimised.'); return; }
  await agent.step(`Restoring ${plural(ws.length, 'window')}…`, () => ws.forEach(w => wm.unminimize(w.id)), { done: `Restored ${plural(ws.length, 'window')}`, undo: () => ws.forEach(w => wm.minimize(w.id)), icon: 'restore' });
  agent.say(lead(agent, 'Everything is back where it was.'));
});
def('winop', (s, raw) => {
  const m = /^(?:please\s+)?(?:can you\s+)?(close|quit|exit|kill|minimi[sz]e|hide|maximi[sz]e|zoom|full ?screen|enlarge|restore|unminimi[sz]e|bring back|focus|switch to|go to|bring up|zamknij|zminimalizuj|zmaksymalizuj|przywroc|przejdz do)\s+(.+?)(?:\s+(?:window|windows|app))?$/d.exec(s);
  if (!m || /^(close|quit|zamknij)\s+(all|everything|wszystko)/.test(s)) return null;
  const op = /close|quit|exit|kill|zamknij/.test(m[1]) ? 'close' : /minim|hide|zminim/.test(m[1]) && !/unmin/.test(m[1]) ? 'min' : /maxim|zoom|full|enlarge|zmaks/.test(m[1]) ? 'max' : /restore|unmin|bring back|przywroc/.test(m[1]) ? 'restore' : 'focus';
  const t = cut(m, raw, 2);
  if (op === 'focus' && !findWindows(t, { selfId: null, lastWin: () => null, ctxWin: () => null }).length && !findApp(t)) return null;
  return { op, t };
}, async ({ op, t }, agent) => {
  let ws = findWindows(t, agent);
  if (op === 'restore') ws = ws.length ? ws : wm.list().filter(w => w.minimized && (w.appId === findApp(t) || norm(w.title).includes(norm(t))));
  if (!ws.length) {
    if (op === 'focus' && findApp(t)) { const w = await openApp(agent, findApp(t)); agent.setLast(w); return; }
    agent.say(`I couldn’t find an open window for “${t}”.`);
    const appId = findApp(t);
    agent.chips(appId ? [{ label: `Open ${appName(appId)}`, ask: `open ${appName(appId)}` }, 'What’s open?'] : ['What’s open?']);
    return;
  }
  if (op === 'close') {
    if (ws.length > 1 && !(await agent.confirm({ title: `Close ${plural(ws.length, 'window')}?`, message: ws.map(w => w.title).join(', '), ok: 'Close', danger: true }))) { agent.say('Okay, I left them open.'); return; }
    const specs = ws.map(reopenSpec);
    await agent.step(`Closing ${ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0])}…`, () => ws.forEach(w => wm.close(w.id)), { done: `Closed ${ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0])}`, undo: () => specs.forEach(reopen), icon: 'x' });
    return;
  }
  const states = ws.map(w => [w, windowState(w)]);
  const label = ws.length > 1 ? plural(ws.length, 'window') : winLabel(ws[0]);
  const run = {
    min: () => ws.forEach(w => wm.minimize(w.id)),
    max: () => ws.forEach(w => { wm.unminimize(w.id); if (w.mode !== 'max') wm.toggleMax(w.id); }),
    restore: () => ws.forEach(w => { if (w.minimized) wm.unminimize(w.id); else wm.snapTo(w.id, 'restore'); }),
    focus: () => wm.focus(ws[0].id),
  }[op];
  const verb = { min: ['Minimising', 'Minimised'], max: ['Maximising', 'Maximised'], restore: ['Restoring', 'Restored'], focus: ['Switching to', 'Showed'] }[op];
  await agent.step(`${verb[0]} ${label}…`, () => { run(); return ws[0]; }, { done: `${verb[1]} ${label}`, undo: op === 'focus' ? null : () => states.forEach(([w, st]) => restoreWindow(w, st)), icon: { min: 'minus', max: 'maximize', restore: 'restore', focus: 'external' }[op], target: w => ({ win: w.id }) });
  agent.setLast(ws[0]);
});
def('closeall', s => /^(?:please\s+)?(close|quit) (all|everything|all windows|all the windows|every window|the others|other windows)$|^zamknij wszystko$/.test(s), async (m, agent) => {
  const ws = others(agent);
  if (!ws.length) { agent.say('No other windows are open.'); return; }
  if (!(await agent.confirm({ title: `Close ${plural(ws.length, 'window')}?`, message: 'Every window except this chat will close. You can undo it from the chat.', ok: 'Close All', danger: true }))) { agent.say('Okay, nothing closed.'); return; }
  const specs = ws.map(reopenSpec);
  await agent.step(`Closing ${plural(ws.length, 'window')}…`, () => ws.forEach(w => wm.close(w.id)), { done: `Closed ${plural(ws.length, 'window')}`, undo: () => specs.forEach(reopen), icon: 'x' });
  agent.say(lead(agent, 'A clean desk. Undo brings them all back.'));
});
def('whatsopen', s => /\b(what'?s open|what is open|what windows|which windows|list (the |all |my )?windows|open windows|show (me )?(the )?windows|co (jest )?otwarte)\b/.test(s), (m, agent) => {
  const ws = others(agent).sort((a, b) => b.z - a.z);
  if (!ws.length) { agent.say('Only this chat is open.'); agent.chips(['Open Files', 'Open Mail']); return; }
  agent.say(`${plural(ws.length, 'window')} besides this chat:\n\n` + ws.map(w => `• **${esc(w.title)}** — ${w.app.name}${w.minimized ? ' (minimised)' : w.mode === 'max' ? ' (maximised)' : w.snapped ? ` (snapped ${w.snapped})` : ''}${w.color ? ` · ${colorName(w.color)}` : ''}`).join('\n'));
  agent.chips(['Tile all windows', 'Show desktop', 'Close all windows']);
});
