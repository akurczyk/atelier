// Companion: a (faked, fully local) assistant that can drive the whole system. Every chat is a
// document window — the window is only the transcript and the line you type into. The chat
// list, suggestions, what the assistant sees, its settings and history live in the inspector.
// Understanding and actions live in lib/brain.js (+ lib/intents/*); this file streams replies,
// shows the steps the assistant takes as chips (with Undo where possible), shows multi-step
// requests as a plan checklist first, and runs scheduled routines (lib/intents/routines.js)
// headlessly, posting what they did into the "Routines" chat.
import { h, toast } from '../core/util.js';
import { wm } from '../core/wm.js';
import { bus } from '../core/bus.js';
import { vfs } from '../core/vfs.js';
import { apps } from '../core/apps.js';
import { icon } from '../core/icons.js';
import { appIcon } from '../core/appicons.js';
import { KIND_ICON } from '../core/payload.js';
import { makeStore, newId, shortWhen } from './lib/store.js';
import { handle, timers, suggestionsFor, docOfWindow, norm, nodesOfWindow } from './lib/brain.js';
import { registerRoutinesFolder, setRoutineRunner, routineNodes, readRoutine, updateRoutine, isRoutine, isDue, nextText } from './lib/intents/routines.js';
import { formatCompanion, parseCompanion, companionName, isCompanionNode, companionTitle } from './lib/companionfile.js';

// Preferences live in a small store; every chat is a file, Home/Companion/<Title>.companion
// (lib/companionfile.js). A new chat is a draft in memory until you first ask something.
const store = makeStore('assistant', () => ({ prefs: { tone: 'friendly', speed: 'normal', confirm: true, steps: true, plan: true }, chats: [] }));
const P = () => store.data.prefs;
const DIR = 'companion';
const userMsgs = c => c.msgs.filter(m => m.role === 'user');

vfs.registerFolder({
  id: DIR, name: 'Companion',
  fill(dir, add) {
    const t = Date.now() - 864e5;
    const chat = { created: t, msgs: [
      { role: 'ai', text: 'Hi! I’m your Companion. What shall we do?', t, steps: [], chips: [] },
      { role: 'user', text: 'Open Mail and Calendar side by side', att: [], t: t + 6e4 },
      { role: 'ai', text: 'Done — Mail is on the left, Calendar on the right.', t: t + 6e4, steps: [
        { state: 'ok', icon: 'mail', label: 'Opened Mail' }, { state: 'ok', icon: 'calendar', label: 'Opened Calendar' }, { state: 'ok', icon: 'grid', label: 'Placed them side by side' },
      ], chips: [{ label: 'Do I have new mail?' }] },
    ] };
    add(dir, companionName('Open Mail and Calendar side by side'), { content: formatCompanion(chat), meta: { companion: true }, created: t, modified: t + 6e4 });
  },
});
registerRoutinesFolder(); // Home/Companion/Routines (after Home/Companion: seeding follows registration order)

const cache = new Map();  // node id → { chat, text }: parsed once, re-parsed when the file changes
const drafts = new Map(); // draft id → chat that has no file yet
let migrated = false;
function ensure() {
  if (migrated) return;
  migrated = true;
  vfs.ensureFolder(DIR);
  const old = store.data.chats || [];
  if (!old.length) return;
  // chats from before they were files: write each one out once
  for (const c of old.filter(x => x.msgs?.some(m => m.role === 'user'))) {
    vfs.create(DIR, companionName(c.title), { content: formatCompanion(c), meta: { companion: true } });
  }
  store.data.chats = [];
  store.commit({ prefs: true });
}
function chatById(id) {
  if (!id) return null;
  if (drafts.has(id)) return drafts.get(id);
  const n = vfs.get(id);
  if (!isCompanionNode(n)) { cache.delete(id); return null; }
  const hit = cache.get(id);
  if (hit && hit.text === n.content) { hit.chat.title = companionTitle(n); hit.chat.updated = n.modified; return hit.chat; }
  const p = parseCompanion(n.content);
  const chat = { id, title: companionTitle(n), created: p.created || n.created, updated: n.modified, msgs: p.msgs };
  if (!chat.msgs.length) chat.msgs.push(greeting());
  cache.set(id, { chat, text: n.content });
  return chat;
}
const isDraft = id => drafts.has(id);
const allChats = () => { ensure(); return vfs.all().filter(isCompanionNode).map(n => chatById(n.id)).filter(Boolean); };
const sorted = () => allChats().sort((a, b) => (b.updated || 0) - (a.updated || 0));
/** Write a chat to its file (a draft gets its file on the first question). */
function save(c, detail = {}) {
  if (isDraft(c.id)) {
    if (!userMsgs(c).length) { bus.emit('companion', { chat: c.id, ...detail }); return; }
    ensure();
    vfs.ensureFolder(DIR);
    const text = formatCompanion(c);
    const draftId = c.id;
    const n = vfs.create(DIR, companionName(c.title), { content: text, meta: { companion: true } });
    drafts.delete(draftId);
    c.id = n.id;
    c.title = companionTitle(n);
    cache.set(n.id, { chat: c, text });
    bus.emit('companion', { chat: n.id, from: draftId, ...detail });
    return;
  }
  const n = vfs.get(c.id);
  if (!n) return;
  const text = formatCompanion(c);
  const hit = cache.get(c.id) || { chat: c };
  hit.text = text;
  cache.set(c.id, hit);
  if (text !== n.content) vfs.write(c.id, text);
  bus.emit('companion', { chat: c.id, ...detail });
}
const SPEED = { slow: [60, 650], normal: [26, 380], fast: [10, 160], instant: [0, 0] }; // [ms per token, ms per step]
const sleep = ms => new Promise(r => setTimeout(r, ms));
const undos = new Map(); // step id → undo function (in memory: undo doesn't survive a reload)

// The window the assistant is "looking at": the most recently focused non-assistant window.
let lastOther = null;
bus.on('wm:focus', w => { if (w && w.appId !== 'assistant') lastOther = w.id; });
function contextWindow() {
  const w = wm.get(lastOther);
  if (w && !w.minimized) return w;
  return wm.visible().filter(x => x.appId !== 'assistant').sort((a, b) => b.z - a.z)[0] || null;
}

const GREETING = {
  friendly: 'Hi! I’m your Companion. I can open and arrange windows, write notes and documents, manage files, add calendar events, send mail and messages, play music, change the look of your desktop — and undo most of it. What shall we do?',
  concise: 'Companion ready. Ask me to open, arrange, write, file, schedule, send, play or change things.',
  playful: 'Hello hello! ✨ I’m your Companion — a little desk spirit with a lot of buttons. Windows, notes, music, mail, wallpapers… point me at it and poof.',
};
const greeting = () => ({ id: newId('a'), role: 'ai', text: GREETING[P().tone] || GREETING.friendly, steps: [], chips: [{ label: 'What can you do?' }, { label: 'Open Mail and Calendar side by side' }, { label: 'Write a note: buy oat milk' }, { label: 'Play something ambient' }], t: Date.now() });
function makeChat() {
  const c = { id: newId('draft'), title: '', created: Date.now(), updated: Date.now(), msgs: [{ ...greeting(), fresh: true }] };
  drafts.set(c.id, c);
  return c;
}

const cap = t => (t ? t[0].toUpperCase() + t.slice(1) : t);
/** The agent the brain talks to. `self` is the chat window (absent when a routine runs headlessly). */
function makeAgent({ chat, msg, att = [], out, chips, self = null, stepMs = 0 }) {
  const paint = () => self?.paint(msg);
  return {
    msg,
    prefs: P(),
    text: '',
    get selfId() { return self ? self.ctx.id : null; },
    chatId: chat.id,
    ctxWin: () => contextWindow(),
    lastWin: () => (self?.lastWinId && wm.get(self.lastWinId)) || null,
    setLast: w => { if (self && w?.id) self.lastWinId = w.id; },
    attachments: () => (att.length ? att : [...chat.msgs].reverse().find(m => m.role === 'user' && m.att?.length)?.att || []),
    say: t => { if (t) out.push(t); },
    chips: list => list.forEach(x => chips.push(typeof x === 'string' ? { label: x } : x)),
    refresh: () => self?.ctx.refresh(),
    fire: fireTimer,
    newChat: () => (self ? self.newChat() : wm.open('assistant', { new: true })),
    clearChat: () => { if (self) self.clearAfter = true; },
    confirm: async o => { if (!P().confirm) return true; if (!self) return !o.danger; wm.focus(self.ctx.id); return self.ctx.confirm(o); },
    undoLast: () => (self ? self.undoLast(msg) : null),
    // several clauses: show them as a checklist first (Run / Edit / Cancel)
    plan: self ? items => {
      msg.plan = { items: items.map(t => ({ text: cap(t), state: 'todo' })) };
      out.push(`Here’s the plan — ${items.length} steps. Shall I go ahead?`);
      chips.push({ label: 'Run', ask: '__plan_run' }, { label: 'Edit', ask: '__plan_edit' }, { label: 'Cancel', ask: '__plan_cancel' });
    } : null,
    step: async (label, fn, o = {}) => {
      const st = { id: newId('s'), label, state: 'run', icon: o.icon || null };
      msg.steps.push(st);
      paint();
      if (stepMs && !self?.stopReq) await sleep(stepMs);
      let res;
      try { res = await fn(); }
      catch (e) { st.state = 'fail'; st.label = label.replace(/…$/, '') + ' — failed'; paint(); throw e; }
      st.state = 'ok';
      try { st.label = typeof o.done === 'function' ? o.done(res) : (o.done || label.replace(/…$/, '')); } catch { st.label = label.replace(/…$/, ''); }
      if (o.undo) undos.set(st.id, () => o.undo(res));
      if (o.target) { try { st.target = o.target(res); } catch { /* no target */ } }
      paint();
      return res;
    },
  };
}

/** Put a message into a chat without landing between a question and its pending answer. */
function postInto(c, m) {
  const busy = c.msgs.findIndex(x => x.pending);
  if (busy > 0) c.msgs.splice(busy - 1, 0, m); else c.msgs.push(m);
  c.updated = Date.now();
  save(c, { alert: true });
}

// ---- routines: run headlessly, report into Home/Companion/Routines.companion -------------
function routinesChat() {
  ensure();
  let n = vfs.all().find(x => isCompanionNode(x) && x.meta?.routines);
  if (!n) {
    const t = Date.now();
    n = vfs.create(DIR, companionName('Routines'), { content: formatCompanion({ created: t, msgs: [{ role: 'ai', text: 'Your routines report here: what ran, when, and what it did. Routines are documents in Companion/Routines — say “every Monday tidy Downloads” to make one.', t, steps: [], chips: [] }] }), meta: { companion: true, routines: true } });
  }
  return chatById(n.id);
}
const runningRoutines = new Set();
async function runRoutineNow(id, why = 'ran on request') {
  const n = vfs.get(id);
  if (!isRoutine(n) || runningRoutines.has(id)) return null;
  runningRoutines.add(id);
  try {
    const r = readRoutine(n);
    const c = routinesChat();
    const msg = { id: newId('a'), role: 'ai', text: '', steps: [], chips: [], t: Date.now() };
    const out = [], chips = [];
    const agent = makeAgent({ chat: c, msg, out, chips });
    for (const step of r.steps) {
      try { await handle(step, agent, { plan: false }); } catch (e) { console.warn('[routine]', e); out.push(`“${step}” didn’t work.`); }
    }
    msg.text = `**${r.name}** · ${why}\n\n` + (out.join('\n\n') || (msg.steps.length ? 'Done.' : 'Nothing to do.'));
    msg.chips = [{ label: 'Run again', ask: `__routine_run ${id}` }, ...chips.slice(0, 2)];
    postInto(chatById(c.id) || c, msg);
    updateRoutine(id, { lastRun: Date.now() });
    toast(`Routine “${r.name}” ran`);
    return msg;
  } finally { runningRoutines.delete(id); }
}
setRoutineRunner(id => runRoutineNow(id));
// The scheduler: every 30 s, plus once after boot (catching up missed runs and "at login" ones).
function tickRoutines(boot = false) {
  for (const n of routineNodes()) {
    const r = readRoutine(n);
    if (boot && r.enabled && r.schedule?.login) runRoutineNow(n.id, 'at login');
    else if (isDue(r, n)) runRoutineNow(n.id, r.scheduleText);
  }
}
(function whenBooted() {
  if (!window.__atelierBooted) { setTimeout(whenBooted, 300); return; }
  setTimeout(() => { tickRoutines(true); setInterval(() => tickRoutines(), 30e3); }, 2500);
})();

// Timers fire even when their chat window is closed: a toast plus a line in the chat.
function fireTimer(t) {
  toast(`⏰ ${t.timer ? 'Timer done' : 'Reminder'}: ${t.label}`);
  const c = chatById(t.chatId);
  if (c) {
    const m = { id: newId('a'), role: 'ai', alert: true, text: t.timer ? `⏰ **Time’s up** — ${t.label}.` : `⏰ **Reminder:** ${t.label}`, steps: [], chips: [], t: Date.now() };
    postInto(c, m);
  }
}

// ---- tiny markdown: **bold**, *italic*, `code`, "• " lists -------------------------------
const escHTML = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const inline = s => escHTML(s).replace(/\[([^\]]+)\]\(node:([^)\s]+)\)/g, (_, t, id) => `<a class="ai-link" href="#" data-node="${id}" title="Open · Alt-click shows it in Files">${t}</a>`).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*\*[^*]*$/, '').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
function md(text) {
  let html = '', list = false;
  for (const l of String(text || '').split('\n')) {
    const li = /^\s*[•]\s+(.*)$/.exec(l);
    if (li) { if (!list) { html += '<ul>'; list = true; } html += `<li>${inline(li[1])}</li>`; continue; }
    if (list) { html += '</ul>'; list = false; }
    if (l.trim()) html += `<p>${inline(l)}</p>`;
  }
  return html + (list ? '</ul>' : '');
}

class Assistant {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.pending = [];   // attachments waiting for the next message
    this.queue = [];
    this.q = '';
    ensure();
    // a .routine document opens the Routines chat, with that routine highlighted in the inspector
    if (isRoutine(vfs.get(params.id))) { this.routineSel = params.id; params = { ...params, id: routinesChat()?.id }; }
    let c = chatById(params.id);
    if (!c && !params.new) {
      // reuse the most recent empty chat that isn't open in another window
      const open = new Set(wm.list().filter(w => w.appId === 'assistant' && w.inst !== this).map(w => w.inst.chatId));
      c = sorted().find(x => !userMsgs(x).length && !open.has(x.id)) || null;
    }
    this.chatId = (c || makeChat()).id;
    this.log = h('div', { class: 'ai-log', role: 'log', 'aria-live': 'polite' });
    this.input = h('textarea', { class: 'ai-input', rows: 1, placeholder: 'Ask Companion to do something…', 'aria-label': 'Message to Companion' });
    this.input.addEventListener('input', () => this.grow());
    this.input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.submit(); }
      else if (e.key === 'ArrowUp' && !this.input.value) { const last = userMsgs(this.chat).pop(); if (last) { e.preventDefault(); this.input.value = last.text; this.grow(); } }
      else if (e.key === 'Escape' && this.busy) { this.stopReq = true; }
    });
    this.sendBtn = h('button', { class: 'ai-send', title: 'Send (Enter)', 'aria-label': 'Send' }, icon('arrow-up', 16, 2.4));
    this.sendBtn.addEventListener('click', () => (this.busy ? (this.stopReq = true) : this.submit()));
    this.pills = h('div', { class: 'ai-pills' });
    this.composer = h('div', { class: 'ai-composer' }, this.pills, h('div', { class: 'ai-field' }, this.input, this.sendBtn));
    this.root = h('div', { class: 'ai-root' }, this.log, this.composer);
    el.append(this.root);
    this.log.addEventListener('click', e => this.onLogClick(e));
    this.off = [
      bus.on('companion', d => { if (!this.busy && (!d.chat || d.chat === this.chatId || d.reset)) this.render(); this.ctx.refresh(); }),
      bus.on('vfs', e => this.onVfs(e)),
      store.on(() => { if (!this.busy) this.render(false); this.ctx.refresh(); }),
      bus.on('wm:change', () => { this.ctx.refresh(); if (!this.busy) this.render(false); }),
    ];
    this.tick = setInterval(() => { if (timers.length && this.ctx.isActive()) this.ctx.refresh(); }, 1000);
    this.render();
    const greet = this.chat.msgs[0];
    if (greet?.fresh) { delete greet.fresh; this.replay(greet); }
  }
  unmount() {
    this.dead = true;
    this.off.forEach(f => f());
    clearInterval(this.tick);
    if (isDraft(this.chatId)) drafts.delete(this.chatId);
  }
  /** The file changed outside Companion (edited, renamed, moved to Trash, deleted). */
  onVfs(e) {
    if (e.type === 'reset') { cache.clear(); migrated = false; }
    const n = e.id && vfs.get(e.id);
    if (isRoutine(n)) { this.ctx.refresh(); return; }
    if (e.type !== 'reset' && e.type !== 'remove' && !isCompanionNode(n)) return;
    if (!this.busy && !isDraft(this.chatId)) {
      if (!chatById(this.chatId)) { this.chatId = makeChat().id; this.render(); }
      else if (e.id === this.chatId && cache.get(e.id)?.text !== n?.content) this.render(false);
      else if (e.type === 'rename' && e.id === this.chatId) this.ctx.setTitle(this.chat.title);
    }
    this.ctx.refresh();
  }
  focus() { this.input.focus({ preventScroll: true }); }
  serialize() { return { id: this.chatId }; }
  /** Shared hooks: the chat file, and no item selection (the transcript has none). */
  document() { return isDraft(this.chatId) ? null : this.chatId; }
  selectedNodes() { return []; }
  getContextMenu(e) {
    const ln = e.target.closest?.('[data-node]');
    const n = ln && vfs.get(ln.dataset.node);
    if (n) return [
      { label: 'Open', icon: 'external', action: () => (n.type === 'dir' ? wm.open('files', { id: n.id }) : wm.openNode(n)) },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) },
    ];
    const draft = isDraft(this.chatId);
    return [
      { label: 'New Chat', icon: 'plus', action: () => this.newChat() },
      { label: 'Undo Last Action', icon: 'rotate-ccw', disabled: this.busy, action: () => { const r = this.undoLast(); toast(r ? 'Undid: ' + r : 'Nothing to undo'); this.render(); } },
      '-',
      { label: 'Show in Files', icon: 'folder', disabled: draft, action: () => this.ctx.reveal(this.chatId) },
      { label: 'Clear Chat', icon: 'rotate-ccw', disabled: this.busy, action: () => this.clearChat() },
    ];
  }
  get chat() { return chatById(this.chatId) || chatById((this.chatId = makeChat().id)); }
  emit() { this.ctx.emit('selectionchange', { chat: this.chatId, q: this.q }); }
  grow() { this.input.style.height = 'auto'; this.input.style.height = Math.min(140, this.input.scrollHeight) + 'px'; }

  // ------------------------------------------------------------------ chats
  show(id, newWindow = false) {
    const there = wm.list().find(w => w.appId === 'assistant' && w.inst.chatId === id);
    if (there) { wm.focus(there.id); return; }
    if (newWindow) { wm.open('assistant', { id }); return; }
    const old = this.chat;
    this.chatId = id;
    if (old && old.id !== id && isDraft(old.id)) drafts.delete(old.id);
    this.pending = [];
    this.render();
    this.emit();
    this.focus();
  }
  newChat() { wm.open('assistant', { new: true }); }
  /** Clears the transcript (keeps the greeting); undoable from the toast. */
  clearChat(quiet = false) {
    const c = this.chat;
    const before = c.msgs;
    c.msgs = c.msgs.slice(0, 1);
    c.updated = Date.now();
    save(c);
    this.render();
    if (!quiet) toast('Chat cleared', { undo: () => { c.msgs = before; save(c); this.render(); } });
  }
  async deleteChat(id = this.chatId) {
    const c = chatById(id);
    if (!c) return;
    if (!isDraft(id) && !(await this.ctx.confirm({ title: `Delete “${c.title || 'New Chat'}”?`, message: 'The chat file will be deleted. This can’t be undone.', ok: 'Delete', danger: true }))) return;
    if (isDraft(id)) drafts.delete(id); else { cache.delete(id); vfs.remove(id); }
    wm.list().filter(w => w.appId === 'assistant' && w.inst.chatId === id && w.inst !== this).forEach(w => wm.close(w.id));
    if (id === this.chatId) { const next = sorted().find(x => !wm.list().some(w => w.appId === 'assistant' && w.inst.chatId === x.id)); this.chatId = (next || makeChat()).id; }
    this.render();
    this.ctx.refresh();
  }
  async deleteAll() {
    const files = vfs.all().filter(isCompanionNode);
    if (!(await this.ctx.confirm({ title: 'Delete all chats?', message: `${files.length} chat files will be deleted. This can’t be undone.`, ok: 'Delete All', danger: true }))) return;
    files.forEach(n => { cache.delete(n.id); vfs.remove(n.id); });
    wm.list().filter(w => w.appId === 'assistant' && w.inst !== this).forEach(w => wm.close(w.id));
    this.chatId = makeChat().id;
    bus.emit('companion', { reset: true });
    this.render();
  }

  // ------------------------------------------------------------------ asking
  submit() {
    const text = this.input.value.trim();
    if (!text && !this.pending.length) return;
    this.input.value = '';
    this.grow();
    const att = this.pending;
    this.pending = [];
    this.ask(text, att);
  }
  /** Ask Companion something (also used by suggestion chips and scripts). */
  async ask(text, att = [], opts = {}) {
    if (this.busy) { this.queue.push([text, att, opts]); return; }
    text = String(text || '').trim();
    if (!text && !att.length) return;
    const c = this.chat;
    c.msgs.push({ id: newId('u'), role: 'user', text, att, t: Date.now() });
    if (!c.title) c.title = (text || 'Summarise ' + (att[0]?.name || att[0]?.title || 'this')).replace(/\s+/g, ' ').slice(0, 44) + (text.length > 44 ? '…' : '');
    const msg = { id: newId('a'), role: 'ai', text: '', steps: [], chips: [], t: Date.now(), pending: true };
    c.msgs.push(msg);
    c.updated = Date.now();
    save(c);              // a draft becomes a file here
    this.chatId = c.id;
    this.ctx.setTitle(c.title);
    this.busy = true;
    this.stopReq = false;
    this.sendBtn.classList.add('stop');
    this.sendBtn.replaceChildren(icon('square', 12, 2.6));
    this.sendBtn.title = 'Stop (Esc)';
    this.render();
    const [tok, stepMs] = SPEED[P().speed] || SPEED.normal;
    await sleep(stepMs ? 280 + stepMs * 0.6 : 0);
    const out = [], chips = [];
    const agent = makeAgent({ chat: c, msg, att, out, chips, self: this, stepMs });
    const plan = !this.skipPlan;
    this.skipPlan = false;
    try { await (opts.run ? opts.run(agent) : handle(text || 'summarise this', agent, { plan })); }
    catch (e) { console.warn('[assistant]', e); out.push('Sorry — something went wrong there.'); }
    delete msg.pending;
    await this.stream(msg, out.join('\n\n') || (msg.steps.length ? (msg.steps.every(s => s.state === 'ok') ? 'Done.' : 'That didn’t fully work.') : 'Done.'), tok);
    msg.chips = chips.slice(0, 4);
    c.updated = Date.now();
    this.busy = false;
    this.sendBtn.classList.remove('stop');
    this.sendBtn.replaceChildren(icon('arrow-up', 16, 2.4));
    this.sendBtn.title = 'Send (Enter)';
    if (this.clearAfter) { this.clearAfter = false; this.clearChat(true); }
    save(c);
    if (!this.dead) { this.render(); if (this.ctx.isActive()) this.focus(); }
    const next = this.queue.shift();
    if (next) this.ask(...next);
  }
  async stream(msg, text, tok) {
    if (!tok || this.dead) { msg.text = text; this.paint(msg); return; }
    const parts = text.match(/\S+\s*|\s+/g) || [];
    let shown = '';
    for (let i = 0; i < parts.length; i++) {
      if (this.stopReq || this.dead) { shown = text; break; }
      shown += parts[i];
      if (i % 2 === 1 || i === parts.length - 1) { msg.text = shown; this.paint(msg, true); await sleep(tok * (0.6 + Math.random() * 0.9)); }
    }
    msg.text = text;
    this.paint(msg);
  }
  /** Replays an existing message with the typing effect (the greeting of a new chat). */
  async replay(msg) {
    const text = msg.text, chips = msg.chips;
    msg.text = ''; msg.chips = [];
    this.busy = true;
    await this.stream(msg, text, (SPEED[P().speed] || SPEED.normal)[0]);
    msg.chips = chips;
    this.busy = false;
    save(this.chat);
    if (!this.dead) this.render();
  }
  undoStep(st) {
    const fn = undos.get(st.id);
    if (!fn || st.state !== 'ok') return false;
    try { fn(); } catch (e) { console.warn('[assistant] undo failed', e); toast('Couldn’t undo that'); return false; }
    undos.delete(st.id);
    st.state = 'undone';
    save(this.chat);
    return true;
  }
  undoLast(except) {
    const msgs = this.chat.msgs;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i] === except) continue;
      const steps = msgs[i].steps || [];
      const live = steps.filter(s => s.state === 'ok' && undos.has(s.id));
      if (live.length) { [...live].reverse().forEach(s => this.undoStep(s)); return live.map(s => s.label).join(', '); }
    }
    return null;
  }

  // ------------------------------------------------------------------ rendering
  render(toBottom = true) {
    if (this.dead) return;
    const c = this.chat;
    const top = this.log.scrollTop, atBottom = this.log.scrollHeight - top - this.log.clientHeight < 40;
    this.log.replaceChildren(...c.msgs.map(m => this.msgEl(m)));
    this.log.scrollTop = toBottom || atBottom ? this.log.scrollHeight : top;
    this.ctx.setTitle(c.title || 'New Chat');
    this.pills.replaceChildren(...this.pending.map((p, i) => {
      const x = h('button', { class: 'ai-x', title: 'Remove', 'aria-label': 'Remove attachment' }, icon('x', 11, 2.4));
      x.addEventListener('click', () => { this.pending.splice(i, 1); this.render(); this.ctx.refresh(); });
      return h('span', { class: 'ai-pill' }, this.attIcon(p), h('span', null, this.attName(p)), x);
    }));
    this.pills.hidden = !this.pending.length;
    this.input.placeholder = this.pending.length ? 'Ask about it — e.g. “summarise this”' : 'Ask Companion to do something…';
  }
  paint(msg, streaming = false) {
    if (this.dead) return;
    const old = this.log.querySelector(`[data-id="${msg.id}"]`);
    const el = this.msgEl(msg, streaming);
    if (old) old.replaceWith(el); else this.log.append(el);
    this.log.scrollTop = this.log.scrollHeight;
  }
  attName(a) { return a.type === 'file' ? (vfs.get(a.id)?.name || a.name || 'File') : a.type === 'link' ? (a.title || a.url) : '“' + (a.text || '').slice(0, 30) + '…”'; }
  attIcon(a) { return icon(a.type === 'file' ? (KIND_ICON[vfs.get(a.id)?.kind] || 'file') : a.type === 'link' ? 'link' : 'type', 13); }
  msgEl(m, streaming = false) {
    if (m.role === 'user') {
      return h('div', { class: 'ai-msg user', dataset: { id: m.id } },
        m.att?.length ? h('div', { class: 'ai-atts' }, m.att.map(a => h('button', { class: 'ai-pill', dataset: { att: JSON.stringify(a) } }, this.attIcon(a), h('span', null, this.attName(a))))) : null,
        m.text ? h('div', { class: 'ai-bubble' }, m.text) : null);
    }
    const steps = P().steps && m.steps?.length ? h('div', { class: 'ai-steps' }, m.steps.map(st => this.stepEl(st))) : null;
    const text = m.text ? h('div', { class: 'ai-text' + (streaming ? ' streaming' : ''), html: md(m.text) }) : (m.pending && !m.steps?.length ? h('div', { class: 'ai-typing', 'aria-label': 'Thinking' }, h('i'), h('i'), h('i')) : null);
    const plan = m.plan?.items?.length ? h('div', { class: 'ai-plan', role: 'list' }, m.plan.items.map(it => h('div', { class: `ai-plan-it s-${it.state}`, role: 'listitem' },
      h('span', { class: 'ai-plan-box', 'aria-label': it.state === 'ok' ? 'Done' : it.state === 'run' ? 'Running' : it.state === 'fail' ? 'Failed' : it.state === 'skip' ? 'Skipped' : 'To do' },
        it.state === 'run' ? h('span', { class: 'ai-spin' }) : it.state === 'ok' ? icon('check', 11, 3) : it.state === 'fail' ? icon('x', 10, 3) : null),
      h('span', { class: 'ai-plan-tx' }, it.text)))) : null;
    const chips = m.chips?.length && !m.pending ? h('div', { class: 'ai-chips' }, m.chips.map(ch => h('button', { class: 'ai-chip', dataset: { ask: ch.ask || ch.label } }, ch.label))) : null;
    return h('div', { class: 'ai-msg bot' + (m.alert ? ' alert' : ''), dataset: { id: m.id } },
      h('div', { class: 'ai-avatar' }, icon(m.alert ? 'timer' : 'sparkle', 15, 2)),
      h('div', { class: 'ai-body' }, steps, text, plan, chips));
  }
  stepEl(st) {
    const app = apps[st.icon];
    const ic = app ? appIcon(app, 16) : icon(st.icon || 'sparkle', 14);
    const state = st.state === 'run' ? h('span', { class: 'ai-spin' }) : st.state === 'ok' ? icon('check', 13, 2.6) : st.state === 'undone' ? icon('rotate-ccw', 12, 2.4) : icon('x', 12, 2.6);
    const live = st.target && ((st.target.win && wm.get(st.target.win)) || (st.target.node && vfs.get(st.target.node)));
    // nothing left to undo once the window it acted on is gone (e.g. a sent draft)
    const canUndo = st.state === 'ok' && undos.has(st.id) && !(st.target?.win && !wm.get(st.target.win));
    return h('div', { class: `ai-step s-${st.state}` + (live ? ' linkable' : ''), dataset: { step: st.id }, title: live ? 'Show' : '' },
      h('span', { class: 'ai-step-ic' }, ic),
      h('span', { class: 'ai-step-lb' }, st.state === 'undone' ? st.label + ' (undone)' : st.label),
      h('span', { class: 'ai-step-st' }, state),
      canUndo ? h('button', { class: 'ai-undo', dataset: { undo: st.id }, title: 'Undo this step' }, 'Undo') : null);
  }
  findStep(id) { for (const m of this.chat.msgs) for (const s of m.steps || []) if (s.id === id) return s; return null; }
  onLogClick(e) {
    const u = e.target.closest('[data-undo]');
    if (u) { const st = this.findStep(u.dataset.undo); if (st && this.undoStep(st)) this.render(); return; }
    const ln = e.target.closest('[data-node]');
    if (ln) {
      e.preventDefault();
      const n = vfs.get(ln.dataset.node);
      if (!n) { toast('That item is gone'); return; }
      if (e.altKey) this.ctx.reveal(n.id); else if (n.type === 'dir') wm.open('files', { id: n.id }); else wm.openNode(n);
      return;
    }
    const chip = e.target.closest('[data-ask]');
    if (chip) {
      const ask = chip.dataset.ask;
      if (/^__plan_/.test(ask)) { const m = this.chat.msgs.find(x => x.id === chip.closest('[data-id]')?.dataset.id); if (m) this.planAction(m, ask.slice(7)); return; }
      if (!this.busy) this.ask(ask);
      return;
    }
    const a = e.target.closest('[data-att]');
    if (a) { const p = JSON.parse(a.dataset.att); wm.openPayload(p.type === 'file' && !vfs.get(p.id) ? null : p); return; }
    const s = e.target.closest('[data-step]');
    if (s) {
      const st = this.findStep(s.dataset.step);
      if (st?.target?.win && wm.get(st.target.win)) wm.focus(st.target.win);
      else if (st?.target?.node && vfs.get(st.target.node)) { const n = vfs.get(st.target.node); n.type === 'dir' ? wm.open('files', { id: n.id }) : wm.openNode(n); }
    }
  }

  async newRoutine() {
    const v = await this.ctx.prompt({ title: 'New Routine', message: 'When, and what Companion should do — e.g. “every Monday 09:00 tidy Downloads”, “every day at 18:00 play something calm”, “at login, what’s on my calendar today”.', placeholder: 'every Monday 09:00 tidy Downloads', ok: 'Create' });
    if (!v) return;
    this.ask(/^(every|each|at|on|when)\b/i.test(v.trim()) ? v : 'every day 09:00 ' + v);
  }

  // ------------------------------------------------------------------ plans
  /** Run / Edit / Cancel a plan shown as a checklist. */
  planAction(pm, what) {
    if (!pm.plan || !pm.chips?.some(c => c.ask === '__plan_run')) return;
    if (what === 'run' && this.busy) return;
    pm.chips = [];
    const items = pm.plan.items;
    if (what === 'cancel') { items.forEach(it => { it.state = 'skip'; }); pm.text += '\n\n*Cancelled — nothing was done.*'; save(this.chat); this.render(false); return; }
    if (what === 'edit') {
      save(this.chat);
      this.render(false);
      this.input.value = items.map(it => it.text).join('; ');
      this.skipPlan = true; // the edited version runs straight away
      this.grow();
      this.focus();
      return;
    }
    save(this.chat);
    this.ask('Run the plan', [], { run: async agent => {
      for (const it of items) {
        if (this.stopReq || this.dead) { it.state = 'skip'; continue; }
        it.state = 'run';
        this.paint(pm);
        const n0 = agent.msg.steps.length;
        try { await handle(it.text, agent, { plan: false }); it.state = agent.msg.steps.slice(n0).some(st => st.state === 'fail') ? 'fail' : 'ok'; }
        catch (e) { console.warn('[assistant] plan step', e); it.state = 'fail'; }
        this.paint(pm);
      }
    } });
  }

  // ------------------------------------------------------------------ drops: attach as context
  acceptsDrop(p) { return p.type === 'file' || p.type === 'link' || p.type === 'text'; }
  onDrop(p) {
    if (this.pending.some(x => x.type === p.type && (x.id || x.url || x.text) === (p.id || p.url || p.text))) return;
    this.pending.push(p.type === 'file' ? { type: 'file', id: p.id, name: p.name || vfs.get(p.id)?.name } : p.type === 'link' ? { type: 'link', url: p.url, title: p.title } : { type: 'text', text: p.text });
    this.render();
    this.ctx.refresh();
    this.focus();
  }

  // ------------------------------------------------------------------ menus & inspector
  getMenu() {
    const draft = isDraft(this.chatId);
    return [{ title: 'File', items: [
      { label: 'New Chat', icon: 'plus', shortcut: 'Alt+N', action: () => this.newChat() },
      { label: 'Open in New Window', icon: 'external', disabled: draft, action: () => wm.open('assistant', { id: this.chatId }) },
      '-',
      { label: 'Show in Files', icon: 'folder', disabled: draft, action: () => this.ctx.reveal(this.chatId) },
      '-',
      { label: 'Delete Chat…', icon: 'trash', disabled: this.busy, action: () => this.deleteChat() },
    ] }, { title: 'Edit', items: [
      { label: 'Undo Last Action', icon: 'rotate-ccw', disabled: this.busy, action: () => { const r = this.undoLast(); toast(r ? 'Undid: ' + r : 'Nothing to undo'); this.render(); } },
      { label: 'Stop Answering', icon: 'square', disabled: !this.busy, action: () => { this.stopReq = true; } },
      '-',
      { label: 'Clear Chat', icon: 'rotate-ccw', disabled: this.busy, action: () => this.clearChat() },
    ] }];
  }
  getInspector() {
    const q = norm(this.q.trim());
    const all = sorted();
    const cur = this.chat;
    if (isDraft(cur.id)) all.unshift(cur);
    const list = all.filter(c => !q || norm(c.title).includes(q) || c.msgs.some(m => norm(m.text).includes(q)));
    const last = c => [...c.msgs].reverse().find(m => m.text && !m.pending);
    const win = contextWindow();
    const doc = docOfWindow(win);
    const att = this.pending;
    const selNodes = win ? nodesOfWindow(win) : [];
    const sel = doc?.selection ? `“${doc.selection.slice(0, 40).trim()}…”` : selNodes.length > 2 ? `${selNodes.length} items` : selNodes.length ? selNodes.map(n => n.name).join(', ') : null;
    const routines = routineNodes().map(readRoutine);
    const now = Date.now();
    const fmtLeft = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`; };
    const sections = [
      // 1 · always open: chats
      { title: 'Chats', action: { icon: 'plus', title: 'New Chat (Alt+N)', action: () => this.newChat() }, fields: [
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search chats', onInput: v => { this.q = v; this.emit(); } },
        { type: 'list', id: 'chats', maxRows: 7, empty: q ? 'No chats match' : 'No chats yet',
          items: list.map(c => ({ id: c.id, label: c.title || 'New Chat', sub: shortWhen(c.updated) + (last(c) ? ' · ' + last(c).text.replace(/\*\*|[•\n]/g, ' ').replace(/\s+/g, ' ').slice(0, 60) : ''),
            icon: c.id === this.chatId ? 'sparkle' : 'message-circle', active: c.id === this.chatId, action: e => this.show(c.id, e?.altKey),
            actions: [{ icon: 'trash', title: 'Delete…', danger: true, action: () => this.deleteChat(c.id) }] })) },
        { type: 'note', id: 'alt', text: 'Alt-click opens in a new window.' },
      ] },
      // 2 · open: what to ask, and what Companion sees
      { title: 'Try Asking', fields: [
        { type: 'list', id: 'try', items: suggestionsFor(win).map(t => ({ id: t, label: t, icon: 'sparkle', action: () => { if (!this.busy) this.ask(t); } })) },
      ] },
      { title: 'Context', fields: [
        { type: 'info', id: 'ctx', rows: [
          ['Looking at', win ? `${win.title}` : 'The desktop'],
          ['App', win ? win.app.name : '—'],
          ['Selection', sel || '—'],
          ['Attached', att.length ? att.map(a => this.attName(a)).join(', ') : '—'],
        ] },
        att.length ? { type: 'buttons', id: 'attb', grow: true, buttons: [{ label: 'Summarise Attached', icon: 'sparkle', action: () => this.ask('summarise this', this.pending.splice(0)) }, { icon: 'x', title: 'Remove attachments', action: () => { this.pending = []; this.render(); this.ctx.refresh(); } }] } : null,
        timers.length ? { type: 'list', id: 'timers', label: 'Timers & reminders', items: timers.map(t => ({ id: t.id, label: t.label, sub: 'in ' + fmtLeft(t.due - now), icon: 'timer', actions: [{ icon: 'x', title: 'Cancel', action: () => { clearTimeout(t.t); timers.splice(timers.indexOf(t), 1); this.ctx.refresh(); } }] })) } : null,
        { type: 'note', id: 'drop', text: 'Drop files or links on the chat to give Companion something to read.' },
      ] },
      { title: 'Routines', action: { icon: 'plus', title: 'New Routine…', action: () => this.newRoutine() }, fields: [
        { type: 'list', id: 'routines', maxRows: 5, empty: 'No routines yet',
          items: routines.map(r => ({ id: r.id, label: r.name, sub: `${r.scheduleText}${r.enabled ? ' · next ' + nextText(r) : ' · off'}`, icon: r.enabled ? 'repeat' : 'pause', active: r.id === this.routineSel,
            labelStyle: r.enabled ? null : { opacity: 0.6 },
            action: () => { this.routineSel = r.id; this.ctx.refresh(); },
            actions: [{ icon: 'play', title: 'Run Now', action: () => runRoutineNow(r.id) }, { icon: r.enabled ? 'pause' : 'check', title: r.enabled ? 'Turn Off' : 'Turn On', action: () => updateRoutine(r.id, { enabled: !r.enabled }) }],
            menu: () => [
              { label: 'Run Now', icon: 'play', action: () => runRoutineNow(r.id) },
              { label: r.enabled ? 'Turn Off' : 'Turn On', icon: r.enabled ? 'pause' : 'check', action: () => updateRoutine(r.id, { enabled: !r.enabled }) },
              '-',
              { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(r.id) },
              { label: 'Open Routines Chat', icon: 'message-circle', action: () => { const c = routinesChat(); if (c) this.show(c.id); } },
              '-',
              { label: 'Delete…', icon: 'trash', danger: true, action: async () => { if (await this.ctx.confirm({ title: `Delete “${r.name}”?`, message: 'The routine file will be deleted.', ok: 'Delete', danger: true })) vfs.remove(r.id); } },
            ] })) },
        { type: 'buttons', id: 'routb', grow: true, buttons: [
          { label: 'New Routine…', icon: 'plus', action: () => this.newRoutine() },
          { icon: 'message-circle', title: 'Open the Routines chat (results)', action: () => { const c = routinesChat(); if (c) this.show(c.id); } },
        ] },
      ] },
      // 3 · collapsed: settings and history
      { title: 'Companion Settings', collapsed: true, fields: [
        { type: 'segmented', id: 'tone', label: 'Personality', value: P().tone, options: [{ value: 'friendly', label: 'Friendly' }, { value: 'concise', label: 'Concise' }, { value: 'playful', label: 'Playful' }], onChange: v => { P().tone = v; store.commit({ prefs: true }); } },
        { type: 'segmented', id: 'speed', label: 'Typing speed', value: P().speed, options: [{ value: 'slow', label: 'Slow' }, { value: 'normal', label: 'Normal' }, { value: 'fast', label: 'Fast' }, { value: 'instant', label: 'Instant' }], onChange: v => { P().speed = v; store.commit({ prefs: true }); } },
        { type: 'toggle', id: 'confirm', label: 'Ask before deleting, closing many or sending', value: P().confirm, onChange: v => { P().confirm = v; store.commit({ prefs: true }); } },
        { type: 'toggle', id: 'steps', label: 'Show the steps it takes', value: P().steps, onChange: v => { P().steps = v; store.commit({ prefs: true }); } },
        { type: 'toggle', id: 'plan', label: 'Show plan before multi-step actions', value: P().plan !== false, onChange: v => { P().plan = v; store.commit({ prefs: true }); } },
      ] },
      { title: 'History', collapsed: true, fields: [
        { type: 'info', id: 'hist', rows: [
          ['File', isDraft(cur.id) ? 'Saved when you first ask' : vfs.pathOf(cur.id).replace(/^\//, '')],
          ['Chats', all.filter(c => !isDraft(c.id)).length], ['Your messages', all.reduce((a, c) => a + userMsgs(c).length, 0)],
          ['This chat started', new Date(cur.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })]] },
        { type: 'buttons', id: 'histf', grow: true, buttons: [
          { label: 'Show in Files', icon: 'folder', disabled: isDraft(cur.id), action: () => this.ctx.reveal(this.chatId) },
          { label: 'Clear Chat', icon: 'rotate-ccw', disabled: this.busy, action: () => this.clearChat() },
        ] },
        { type: 'buttons', id: 'histb', grow: true, buttons: [
          { label: 'Delete…', icon: 'trash', danger: true, disabled: this.busy, action: () => this.deleteChat() },
          { label: 'Delete All…', icon: 'trash', danger: true, action: () => this.deleteAll() },
        ] },
      ] },
    ];
    return { scope: 'assistant', sections };
  }
}

export default {
  id: 'assistant', name: 'Companion', icon: 'sparkle', description: 'An assistant that can do things for you', keywords: 'ai agent assistant chat help companion ask',
  defaultSize: { w: 460, h: 620 },
  create: () => new Assistant(),
};
