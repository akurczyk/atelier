// Companion: a (faked, fully local) assistant that can drive the whole system. Every chat is a
// document window — the window is only the transcript and the line you type into. The chat
// list, suggestions, what the assistant sees, its settings and history live in the inspector.
// Understanding and actions live in lib/brain.js; this file streams replies and shows the
// steps the assistant takes as chips (with Undo where possible).
import { h, toast } from '../core/util.js';
import { wm } from '../core/wm.js';
import { bus } from '../core/bus.js';
import { vfs } from '../core/vfs.js';
import { apps } from '../core/apps.js';
import { glyph } from '../core/inspector.js';
import { appIcon } from '../core/appicons.js';
import { KIND_ICON } from '../core/payload.js';
import { makeStore, newId, shortWhen } from './lib/store.js';
import { handle, timers, suggestionsFor, docOfWindow, norm } from './lib/brain.js';

const store = makeStore('assistant', () => ({ prefs: { tone: 'friendly', speed: 'normal', confirm: true, steps: true }, chats: [] }));
const D = () => store.data;
const P = () => D().prefs;
const chatById = id => D().chats.find(c => c.id === id) || null;
const userMsgs = c => c.msgs.filter(m => m.role === 'user');
const sorted = () => [...D().chats].sort((a, b) => (b.updated || 0) - (a.updated || 0));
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
function makeChat() {
  const c = { id: newId('chat'), title: '', created: Date.now(), updated: Date.now(), msgs: [
    { id: newId('a'), role: 'ai', text: GREETING[P().tone] || GREETING.friendly, steps: [], chips: [{ label: 'What can you do?' }, { label: 'Open Mail and Calendar side by side' }, { label: 'Write a note: buy oat milk' }, { label: 'Play something ambient' }], t: Date.now(), fresh: true },
  ] };
  D().chats.push(c);
  store.commit({ chat: c.id });
  return c;
}

// Timers fire even when their chat window is closed: a toast plus a line in the chat.
function fireTimer(t) {
  toast(`⏰ ${t.timer ? 'Timer done' : 'Reminder'}: ${t.label}`);
  const c = chatById(t.chatId);
  if (c) {
    const m = { id: newId('a'), role: 'ai', alert: true, text: t.timer ? `⏰ **Time’s up** — ${t.label}.` : `⏰ **Reminder:** ${t.label}`, steps: [], chips: [], t: Date.now() };
    const busy = c.msgs.findIndex(x => x.pending);
    if (busy > 0) c.msgs.splice(busy - 1, 0, m); else c.msgs.push(m); // never between a question and its answer
    c.updated = Date.now();
    store.commit({ chat: c.id, alert: true });
  }
}

// ---- tiny markdown: **bold**, *italic*, `code`, "• " lists -------------------------------
const escHTML = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const inline = s => escHTML(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*\*[^*]*$/, '').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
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
    this.sendBtn = h('button', { class: 'ai-send', title: 'Send (Enter)', 'aria-label': 'Send' }, glyph('arrow-up', 16, 2.4));
    this.sendBtn.addEventListener('click', () => (this.busy ? (this.stopReq = true) : this.submit()));
    this.pills = h('div', { class: 'ai-pills' });
    this.composer = h('div', { class: 'ai-composer' }, this.pills, h('div', { class: 'ai-field' }, this.input, this.sendBtn));
    this.root = h('div', { class: 'ai-root' }, this.log, this.composer);
    el.append(this.root);
    this.log.addEventListener('click', e => this.onLogClick(e));
    this.off = [
      store.on(d => { if (!this.busy && (!d.chat || d.chat === this.chatId || d.reset)) this.render(); this.ctx.refresh(); }),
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
    const c = this.chat;
    if (c && !userMsgs(c).length) { D().chats = D().chats.filter(x => x !== c); store.commit({}); }
  }
  focus() { this.input.focus({ preventScroll: true }); }
  serialize() { return { id: this.chatId }; }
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
    if (old && old.id !== id && !userMsgs(old).length) D().chats = D().chats.filter(x => x !== old);
    this.pending = [];
    store.commit({ chat: id });
    this.render();
    this.emit();
    this.focus();
  }
  newChat() { wm.open('assistant', { new: true }); }
  clearChat() {
    const c = this.chat;
    c.msgs = c.msgs.slice(0, 1);
    c.title = '';
    c.updated = Date.now();
    store.commit({ chat: c.id });
    this.render();
  }
  async deleteChat(id = this.chatId) {
    const c = chatById(id);
    if (!c) return;
    if (userMsgs(c).length && P().confirm && !(await this.ctx.confirm({ title: `Delete “${c.title || 'New Chat'}”?`, message: 'The conversation will be removed.', ok: 'Delete', danger: true }))) return;
    D().chats = D().chats.filter(x => x !== c);
    wm.list().filter(w => w.appId === 'assistant' && w.inst.chatId === id && w.inst !== this).forEach(w => wm.close(w.id));
    if (id === this.chatId) { const next = sorted().find(x => !wm.list().some(w => w.appId === 'assistant' && w.inst.chatId === x.id)); this.chatId = (next || makeChat()).id; }
    store.commit({});
    this.render();
  }
  async deleteAll() {
    if (!(await this.ctx.confirm({ title: 'Delete all chats?', message: `${D().chats.length} conversations will be removed. This can’t be undone.`, ok: 'Delete All', danger: true }))) return;
    D().chats = [];
    wm.list().filter(w => w.appId === 'assistant' && w.inst !== this).forEach(w => wm.close(w.id));
    this.chatId = makeChat().id;
    store.commit({ reset: true });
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
  async ask(text, att = []) {
    if (this.busy) { this.queue.push([text, att]); return; }
    text = String(text || '').trim();
    if (!text && !att.length) return;
    const c = this.chat;
    c.msgs.push({ id: newId('u'), role: 'user', text, att, t: Date.now() });
    if (!c.title) { c.title = (text || 'Summarise ' + (att[0]?.name || att[0]?.title || 'this')).replace(/\s+/g, ' ').slice(0, 44) + (text.length > 44 ? '…' : ''); this.ctx.setTitle(c.title); }
    const msg = { id: newId('a'), role: 'ai', text: '', steps: [], chips: [], t: Date.now(), pending: true };
    c.msgs.push(msg);
    c.updated = Date.now();
    this.busy = true;
    this.stopReq = false;
    this.sendBtn.classList.add('stop');
    this.sendBtn.replaceChildren(glyph('square', 12, 2.6));
    this.sendBtn.title = 'Stop (Esc)';
    store.commit({ chat: c.id });
    this.render();
    const [tok, stepMs] = SPEED[P().speed] || SPEED.normal;
    await sleep(stepMs ? 280 + stepMs * 0.6 : 0);
    const out = [], chips = [];
    const self = this;
    const agent = {
      prefs: P(),
      text: '',
      get selfId() { return self.ctx.id; },
      chatId: c.id,
      ctxWin: () => contextWindow(),
      lastWin: () => (this.lastWinId && wm.get(this.lastWinId)) || null,
      setLast: w => { if (w?.id) this.lastWinId = w.id; },
      attachments: () => (att.length ? att : [...c.msgs].reverse().find(m => m.role === 'user' && m.att?.length)?.att || []),
      say: t => { if (t) out.push(t); },
      chips: list => list.forEach(x => chips.push(typeof x === 'string' ? { label: x } : x)),
      refresh: () => this.ctx.refresh(),
      fire: fireTimer,
      newChat: () => this.newChat(),
      clearChat: () => { this.clearAfter = true; },
      confirm: async o => { if (!P().confirm) return true; wm.focus(this.ctx.id); return this.ctx.confirm(o); },
      undoLast: () => this.undoLast(msg),
      step: async (label, fn, o = {}) => {
        const st = { id: newId('s'), label, state: 'run', icon: o.icon || null };
        msg.steps.push(st);
        this.paint(msg);
        if (stepMs && !this.stopReq) await sleep(stepMs);
        let res;
        try { res = await fn(); }
        catch (e) { st.state = 'fail'; st.label = label.replace(/…$/, '') + ' — failed'; this.paint(msg); throw e; }
        st.state = 'ok';
        try { st.label = typeof o.done === 'function' ? o.done(res) : (o.done || label.replace(/…$/, '')); } catch { st.label = label.replace(/…$/, ''); }
        if (o.undo) undos.set(st.id, () => o.undo(res));
        if (o.target) { try { st.target = o.target(res); } catch { /* no target */ } }
        this.paint(msg);
        return res;
      },
    };
    try { await handle(text || 'summarise this', agent); }
    catch (e) { console.warn('[assistant]', e); out.push('Sorry — something went wrong there.'); }
    delete msg.pending;
    await this.stream(msg, out.join('\n\n') || (msg.steps.length ? (msg.steps.every(s => s.state === 'ok') ? 'Done.' : 'That didn’t fully work.') : 'Done.'), tok);
    msg.chips = chips.slice(0, 4);
    c.updated = Date.now();
    this.busy = false;
    this.sendBtn.classList.remove('stop');
    this.sendBtn.replaceChildren(glyph('arrow-up', 16, 2.4));
    this.sendBtn.title = 'Send (Enter)';
    if (this.clearAfter) { this.clearAfter = false; this.clearChat(); }
    store.commit({ chat: c.id });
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
    store.commit({ chat: this.chatId });
    if (!this.dead) this.render();
  }
  undoStep(st) {
    const fn = undos.get(st.id);
    if (!fn || st.state !== 'ok') return false;
    try { fn(); } catch (e) { console.warn('[assistant] undo failed', e); toast('Couldn’t undo that'); return false; }
    undos.delete(st.id);
    st.state = 'undone';
    store.commit({ chat: this.chatId });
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
      const x = h('button', { class: 'ai-x', title: 'Remove', 'aria-label': 'Remove attachment' }, glyph('x', 11, 2.4));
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
  attIcon(a) { return glyph(a.type === 'file' ? (KIND_ICON[vfs.get(a.id)?.kind] || 'file') : a.type === 'link' ? 'link' : 'type', 13); }
  msgEl(m, streaming = false) {
    if (m.role === 'user') {
      return h('div', { class: 'ai-msg user', dataset: { id: m.id } },
        m.att?.length ? h('div', { class: 'ai-atts' }, m.att.map(a => h('button', { class: 'ai-pill', dataset: { att: JSON.stringify(a) } }, this.attIcon(a), h('span', null, this.attName(a))))) : null,
        m.text ? h('div', { class: 'ai-bubble' }, m.text) : null);
    }
    const steps = P().steps && m.steps?.length ? h('div', { class: 'ai-steps' }, m.steps.map(st => this.stepEl(st))) : null;
    const text = m.text ? h('div', { class: 'ai-text' + (streaming ? ' streaming' : ''), html: md(m.text) }) : (m.pending && !m.steps?.length ? h('div', { class: 'ai-typing', 'aria-label': 'Thinking' }, h('i'), h('i'), h('i')) : null);
    const chips = m.chips?.length && !m.pending ? h('div', { class: 'ai-chips' }, m.chips.map(ch => h('button', { class: 'ai-chip', dataset: { ask: ch.ask || ch.label } }, ch.label))) : null;
    return h('div', { class: 'ai-msg bot' + (m.alert ? ' alert' : ''), dataset: { id: m.id } },
      h('div', { class: 'ai-avatar' }, glyph(m.alert ? 'timer' : 'sparkle', 15, 2)),
      h('div', { class: 'ai-body' }, steps, text, chips));
  }
  stepEl(st) {
    const app = apps[st.icon];
    const ic = app ? appIcon(app, 16) : glyph(st.icon || 'sparkle', 14);
    const state = st.state === 'run' ? h('span', { class: 'ai-spin' }) : st.state === 'ok' ? glyph('check', 13, 2.6) : st.state === 'undone' ? glyph('rotate-ccw', 12, 2.4) : glyph('x', 12, 2.6);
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
    const chip = e.target.closest('[data-ask]');
    if (chip) { if (!this.busy) this.ask(chip.dataset.ask); return; }
    const a = e.target.closest('[data-att]');
    if (a) { const p = JSON.parse(a.dataset.att); wm.openPayload(p.type === 'file' && !vfs.get(p.id) ? null : p); return; }
    const s = e.target.closest('[data-step]');
    if (s) {
      const st = this.findStep(s.dataset.step);
      if (st?.target?.win && wm.get(st.target.win)) wm.focus(st.target.win);
      else if (st?.target?.node && vfs.get(st.target.node)) { const n = vfs.get(st.target.node); n.type === 'dir' ? wm.open('files', { id: n.id }) : wm.openNode(n); }
    }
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
    return [{ title: 'Chat', items: [
      { label: 'New Chat', icon: 'plus', shortcut: 'Alt+N', action: () => this.newChat(), pin: true },
      { label: 'Undo Last Action', icon: 'rotate-ccw', disabled: this.busy, action: () => { const r = this.undoLast(); toast(r ? 'Undid: ' + r : 'Nothing to undo'); this.render(); } },
      { label: 'Stop Answering', icon: 'square', disabled: !this.busy, action: () => { this.stopReq = true; } },
      '-',
      { label: 'Clear Chat', icon: 'rotate-ccw', disabled: this.busy, action: () => this.clearChat() },
      { label: 'Delete Chat…', icon: 'trash', disabled: this.busy, action: () => this.deleteChat() },
    ] }];
  }
  getInspector() {
    const q = norm(this.q.trim());
    const list = sorted().filter(c => userMsgs(c).length || c.id === this.chatId).filter(c => !q || norm(c.title).includes(q) || c.msgs.some(m => norm(m.text).includes(q)));
    const last = c => [...c.msgs].reverse().find(m => m.text && !m.pending);
    const win = contextWindow();
    const doc = docOfWindow(win);
    const att = this.pending;
    const sel = doc?.selection ? `“${doc.selection.slice(0, 40).trim()}…”` : win?.appId === 'files' && win.inst.sel?.size ? [...win.inst.sel].map(id => vfs.get(id)?.name).filter(Boolean).join(', ') : null;
    const now = Date.now();
    const fmtLeft = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`; };
    const sections = [
      // 1 · always open: chats
      { title: 'Chats', action: { icon: 'plus', title: 'New chat in a new window (Alt+N)', action: () => this.newChat() }, fields: [
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search chats', onInput: v => { this.q = v; this.emit(); } },
        { type: 'list', id: 'chats', maxRows: 7, empty: q ? 'No chats match' : 'No chats yet',
          items: list.map(c => ({ id: c.id, label: c.title || 'New Chat', sub: shortWhen(c.updated) + (last(c) ? ' · ' + last(c).text.replace(/\*\*|[•\n]/g, ' ').replace(/\s+/g, ' ').slice(0, 60) : ''),
            icon: c.id === this.chatId ? 'sparkle' : 'message-circle', active: c.id === this.chatId, action: e => this.show(c.id, e?.altKey),
            actions: [{ icon: 'trash', title: 'Delete chat', action: () => this.deleteChat(c.id) }] })) },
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
      // 3 · collapsed: settings and history
      { title: 'Companion Settings', collapsed: true, fields: [
        { type: 'segmented', id: 'tone', label: 'Personality', value: P().tone, options: [{ value: 'friendly', label: 'Friendly' }, { value: 'concise', label: 'Concise' }, { value: 'playful', label: 'Playful' }], onChange: v => { P().tone = v; store.commit({ prefs: true }); } },
        { type: 'segmented', id: 'speed', label: 'Typing speed', value: P().speed, options: [{ value: 'slow', label: 'Slow' }, { value: 'normal', label: 'Normal' }, { value: 'fast', label: 'Fast' }, { value: 'instant', label: 'Instant' }], onChange: v => { P().speed = v; store.commit({ prefs: true }); } },
        { type: 'toggle', id: 'confirm', label: 'Ask before deleting, closing many or sending', value: P().confirm, onChange: v => { P().confirm = v; store.commit({ prefs: true }); } },
        { type: 'toggle', id: 'steps', label: 'Show the steps it takes', value: P().steps, onChange: v => { P().steps = v; store.commit({ prefs: true }); } },
      ] },
      { title: 'History', collapsed: true, fields: [
        { type: 'info', id: 'hist', rows: [['Chats', D().chats.filter(c => userMsgs(c).length).length], ['Your messages', D().chats.reduce((a, c) => a + userMsgs(c).length, 0)], ['This chat started', new Date(this.chat.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })]] },
        { type: 'buttons', id: 'histb', grow: true, buttons: [
          { label: 'Clear Chat', icon: 'rotate-ccw', disabled: this.busy, action: () => this.clearChat() },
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
