// Messages: opening the app shows the overview document — pinned conversations as avatar
// tiles, then every conversation with its last line, time and unread count. Clicking one
// reads it in the same window (Alt: its own window); the inspector's "All Conversations"
// goes back. A conversation is only bubbles and the line you type into; search, filters,
// participants, shared files and settings live in the inspector. A new conversation is a
// new document, so it always opens in a new window (pick people in its inspector, or the
// avatars in the window). The other side answers (gently, canned) after a delay.
// Bubbles: right-click to react (❤️ 👍 😂 😮 😢 ‼️), reply to that bubble, copy or delete;
// Mod/Shift-click selects several. Voice notes are audio files in Home/Messages/Attachments;
// a conversation can share a photo album (a smart folder in Home/Pictures/Albums).
import { h, toast, modDown } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { icon } from '../core/icons.js';
import { avatar } from '../core/inspector.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload, nodesToPayload } from '../core/payload.js';
import { notify } from '../core/notify.js';
import { ALBUMS, albumQuery } from './lib/photos-seed.js';
import { wm } from '../core/wm.js';
import { bus } from '../core/bus.js';
import { makeStore, shortWhen, sameDay } from './lib/store.js';
import { people, contact, avatarOf, sortedContacts } from './lib/people.js';
import { formatChat, parseChat, chatName, quoteOf } from './lib/chatfile.js';

// Every conversation is a file, Home/Messages/<Title>.chat (see lib/chatfile.js); its id is
// the vfs node id. Unread count, draft and read receipts live in the node's meta.
const DIR = 'messages';
const MIN = 6e4;
const ago = m => Date.now() - m * MIN;
const SEED_NAMES = { 'c-maya': 'Maya Lindqvist', 'c-tomas': 'Tomás Ferreira', 'c-ines': 'Inês Costa', 'c-jonas': 'Jonas Weber', 'c-sam': 'Sam Okafor' };
const nameOf = id => contact(id)?.name || SEED_NAMES[id] || '';

vfs.registerFolder({
  id: DIR, name: 'Messages',
  fill(dir, add) {
    const say = (from, text, minsAgo, att) => ({ from, text, t: ago(minsAgo), ...(att ? { att } : {}) });
    const lake = vfs.children('pictures').find(n => n.name === 'Alpine Lake.svg');
    const seed = [
      { id: 'cv-maya', people: ['c-maya'], pinned: true, unread: 1, msgs: [
        say('me', 'Did you see the new inspector mockups?', 190),
        say('c-maya', 'Working on round two right now', 186),
        say('c-maya', 'The month navigator is tricky. Week numbers or not?', 185),
        { ...say('me', 'No week numbers. Calm first 🙂', 120), id: 's-calm', reactions: [{ e: '😂', by: 'c-maya' }] },
        { ...say('c-maya', 'Ha, fair. Sent you an email with the notes', 22), replyTo: 's-calm' },
      ] },
      { id: 'cv-tomas', people: ['c-tomas'], unread: 2, msgs: [
        say('c-tomas', 'Climbing Thursday?', 70),
        say('c-tomas', 'New wall opened 🧗', 69),
      ] },
      { id: 'cv-fam', title: 'Family', people: ['c-ines', 'c-jonas'], pinned: true, bubble: '#ec4899', msgs: [
        say('c-ines', 'Lunch on Sunday at 1, everyone!', 60 * 26),
        say('c-jonas', 'I will bring dessert', 60 * 25.5),
        { ...say('me', 'And I will bring Jonas’ book back to him 😄', 60 * 25), reactions: [{ e: '😂', by: 'c-jonas' }, { e: '❤️', by: 'c-ines' }] },
        say('c-ines', 'Perfect ❤️', 60 * 24.8),
      ] },
      { id: 'cv-sam', people: ['c-sam'], msgs: [
        say('c-sam', 'Put the lake photos in your Pictures folder', 60 * 30),
        say('c-sam', '', 60 * 30, { type: 'file', id: lake?.id || null, name: 'Alpine Lake.svg' }),
        { ...say('me', 'Wow. That light!', 60 * 29), reactions: [{ e: '‼️', by: 'c-sam' }] },
      ] },
    ];
    for (const c of seed) {
      const t = c.msgs[c.msgs.length - 1].t;
      add(dir, chatName(c.title || nameOf(c.people[0])), { id: c.id, content: formatChat({ textSize: 14, ...c }, nameOf), meta: { unread: c.unread || 0, seen: c.msgs.length }, created: c.msgs[0].t, modified: t });
    }
  },
});

const prefs = makeStore('messages', () => ({ settings: { receipts: true, typing: true, enter: true } }), 2);
const S = () => prefs.data.settings;

// ---- reading & writing conversation files ---------------------------------------
const cache = new Map(); // node id → { content, meta, c }
function parse(n) {
  const k = cache.get(n.id);
  if (k && k.content === n.content && k.meta === n.meta) return k.c;
  const c = { ...parseChat(n.content), id: n.id, raw: n.content, unread: n.meta?.unread || 0, draft: n.meta?.draft || '', created: n.created, fileName: n.name };
  c.seen = n.meta?.seen ?? c.msgs.length;
  c.msgs.forEach((m, i) => { m.read = i < c.seen; });
  cache.set(n.id, { content: n.content, meta: n.meta, c });
  return c;
}
const conv = id => { const n = id && vfs.get(id); return n && n.type === 'file' && n.kind === 'chat' ? parse(n) : null; };
const allConvs = () => (vfs.get(DIR) ? vfs.children(DIR).filter(n => n.type === 'file' && n.kind === 'chat').map(parse) : []);
const titleOf = c => c.title || c.people.map(p => nameOf(p) || 'Someone').join(', ') || (c.fileName || '').replace(/\.chat$/i, '') || 'Conversation';
/** Write conversation `id` with `patch` applied (transcript in the file, the rest in meta). */
function save(id, patch) {
  const n = vfs.get(id), c = conv(id);
  if (!c) return null;
  const next = { ...c, ...patch };
  vfs.update(id, { content: formatChat(next, nameOf), meta: { ...n.meta, unread: next.unread || 0, draft: next.draft || '', seen: next.seen } });
  if (chatName(titleOf(next)) !== chatName(titleOf(c))) vfs.rename(id, chatName(titleOf(next)));
  return conv(id);
}
function createConv(ids) {
  if (!vfs.get(DIR)) vfs.ensureFolder(DIR);
  const c = { people: ids, title: ids.length > 1 ? ids.map(p => nameOf(p).split(' ')[0]).join(', ') : null, pinned: false, muted: false, bubble: null, textSize: 14, msgs: [] };
  const n = vfs.create(DIR, chatName(titleOf(c)), { content: formatChat(c, nameOf), meta: { unread: 0, seen: 0 } });
  return conv(n.id);
}
const touchesChats = e => !e || e.type === 'reset' || e.type === 'remove' || cache.has(e.id) || vfs.get(e.id)?.kind === 'chat' || e.id === DIR;
const onChats = fn => { const a = bus.on('vfs', e => { if (touchesChats(e)) fn(e || {}); }), b = prefs.on(() => fn({})), c = bus.on('messages:typing', id => fn({ id, typing: true })); return () => { a(); b(); c(); }; };

const lastOf = c => c.msgs[c.msgs.length - 1];
const avatarOfConv = c => (c.people.length > 1 ? { text: (c.title || 'G')[0].toUpperCase(), color: c.bubble || '#64748b' } : avatarOf(contact(c.people[0])?.name || '?', contact(c.people[0])?.email));
/** Overview face: a person's avatar, or two overlapping avatars for a group. */
function convFace(c, size) {
  if (c.people.length < 2) return avatar(avatarOfConv(c), size);
  const s = Math.round(size * 0.68);
  return h('span', { class: 'mh-duo', style: { width: size + 'px', height: size + 'px' } },
    ...c.people.slice(0, 2).map(id => avatar(avatarOf(contact(id)?.name || '?', contact(id)?.email), s)));
}
const sorted = () => allConvs().sort((a, b) => (lastOf(b)?.t || b.created || 0) - (lastOf(a)?.t || a.created || 0));
const directWith = id => allConvs().find(c => c.people.length === 1 && c.people[0] === id) || null;
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
/** People you talk to most (messages they sent or received in 1:1 and groups), then favourites. */
function frequent(n = 8) {
  const score = new Map();
  allConvs().forEach(c => c.people.forEach(p => score.set(p, (score.get(p) || 0) + c.msgs.length + (lastOf(c) ? 1e-13 * lastOf(c).t : 0))));
  return sortedContacts().map(p => ({ p, s: (score.get(p.id) || 0) + (p.favorite ? 0.5 : 0) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, n).map(x => x.p);
}
const snippet = m => (!m ? 'No messages yet' : (m.from === 'me' ? 'You: ' : '') + (m.att ? (m.att.type === 'voice' ? '🎙 Voice note' : '📎 ' + (m.att.name || m.att.title || 'Attachment')) : m.text));
const REACTIONS = [['❤️', 'Love'], ['👍', 'Like'], ['😂', 'Ha Ha'], ['😮', 'Wow'], ['😢', 'Sad'], ['‼️', 'Emphasize']];
const firstName = id => (id === 'me' ? 'You' : (contact(id)?.name || nameOf(id) || 'Someone').split(' ')[0]);
const fmtSecs = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const listOf = v => (Array.isArray(v) ? v : v ? [v] : []);

// ---- attachments: voice notes and shared albums ------------------------------------
/** Home/Messages/Attachments (voice notes live here). */
function attachmentsDir() {
  if (!vfs.get(DIR)) vfs.ensureFolder(DIR);
  return vfs.children(DIR).find(n => n.type === 'dir' && n.name === 'Attachments') || vfs.mkdir(DIR, 'Attachments');
}
vfs.describeProp('conversation', { label: 'Conversation' });
/** The smart folder of a shared album (Home/Pictures/Albums/<name>), created if missing. */
function albumFolder(name, create = false) {
  const dir = vfs.get(ALBUMS) || (create ? vfs.ensureFolder(ALBUMS) : null);
  if (!dir) return null;
  const q = albumQuery(name);
  return vfs.children(dir.id).find(n => vfs.isSmart(n) && n.meta.query === q) || (create ? vfs.createSmartFolder(dir.id, name, q) : null);
}
const albumPhotos = name => { try { return vfs.query(`kind:image ${albumQuery(name)}`, { limit: 60 }); } catch { return []; } };
/** Put a picture in a shared album (album is a list: a photo can be in several). */
function addToAlbum(n, name) {
  if (!n || n.kind !== 'image' || n.virtual) return;
  const cur = listOf(n.props?.album);
  if (!cur.some(x => String(x).toLowerCase() === name.toLowerCase())) vfs.setProp(n.id, 'album', [...cur, name]);
}
/** ~40 bar heights (0..1) and the duration of an audio blob. */
async function analyse(blob) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    const buf = await ac.decodeAudioData(await blob.arrayBuffer());
    const data = buf.getChannelData(0), n = 40, step = Math.floor(data.length / n) || 1, peaks = [];
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < (i + 1) * step && j < data.length; j += 16) m = Math.max(m, Math.abs(data[j])); peaks.push(m); }
    const max = Math.max(...peaks, 0.01);
    ac.close?.();
    return { duration: buf.duration, peaks: peaks.map(p => Math.round((0.15 + 0.85 * p / max) * 100) / 100) };
  } catch { return { duration: 0, peaks: [] }; }
}
/** A short synthetic "voice" (for machines without a microphone): a murmur of syllables, as WAV. */
function sampleVoice(secs = 3.2) {
  const rate = 16000, len = Math.floor(rate * secs), buf = new ArrayBuffer(44 + len * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + len * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) {
    const t = i / rate, syl = Math.sin(Math.PI * ((t * 3.1) % 1)) ** 2 * (0.4 + 0.6 * Math.abs(Math.sin(t * 1.3)));
    const f = 140 + 30 * Math.sin(t * 2.2);
    const s = (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(4 * Math.PI * f * t) + 0.25 * Math.sin(6 * Math.PI * f * t)) * syl * 0.35;
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ---- the other side ---------------------------------------------------------
const CANNED = {
  greet: ['Hey! 👋', 'Hi there!', 'Hello hello'],
  thanks: ['Any time!', 'You’re welcome 🙂', 'No problem at all'],
  question: ['Good question — let me think about it.', 'Hmm, I’d say yes?', 'Not sure yet, I’ll check and get back to you.', 'Probably! Let’s talk later.'],
  time: ['Works for me 👍', 'Can we make it 30 minutes later?', 'Perfect, see you then'],
  file: ['Got it, thanks for sending!', 'Ooh, opening it now', 'Nice, saved it'],
  any: ['Haha 😄', 'Totally', 'Makes sense', 'Oh nice!', 'Sounds good', 'Agreed', 'Tell me more', '🙌'],
};
const pick = a => a[Math.floor(Math.random() * a.length)];
function replyFor(text, att) {
  const t = (text || '').toLowerCase();
  if (att) return pick(CANNED.file);
  if (/thank|thx|cheers/.test(t)) return pick(CANNED.thanks);
  if (/\b(\d{1,2}(:\d\d)?\s?(am|pm)?|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|lunch|dinner|coffee)\b/.test(t)) return pick(CANNED.time);
  if (t.includes('?')) return pick(CANNED.question);
  if (/^(hi|hey|hello|hej|ola|olá)\b/.test(t)) return pick(CANNED.greet);
  return pick(CANNED.any);
}
const typing = new Map(); // conv id → person id currently "typing"
function simulateReply(id) {
  const who = pick(conv(id)?.people || []);
  if (!contact(who)) return;
  const sent = lastOf(conv(id));
  setTimeout(() => {
    if (!conv(id)) return;
    if (S().receipts) save(id, { seen: conv(id).msgs.length });
    typing.set(id, who);
    bus.emit('messages:typing', id);
    setTimeout(() => {
      typing.delete(id);
      const c = conv(id);
      if (!c || !c.msgs.some(m => m.from === 'me' && m.text === sent?.text && m.t >= (sent?.t || 0))) { bus.emit('messages:typing', id); return; } // deleted or unsent meanwhile
      const text = replyFor(sent?.text, sent?.att);
      const visible = wm.list().some(w => w.appId === 'messages' && w.inst.convId === id && wm.active() === w);
      // now and then they react to what you said, too
      const mine = [...c.msgs].reverse().find(m => m.from === 'me' && m.t >= (sent?.t || 0) - 1000);
      const react = mine && Math.random() < 0.35 && !(mine.reactions || []).some(r => r.by === who) ? pick(['❤️', '👍', '😂', '‼️']) : null;
      const msgs = [...c.msgs.map(m => (react && m === mine ? { ...m, reactions: [...(m.reactions || []), { e: react, by: who }] } : m)), { from: who, text, t: Date.now() }];
      save(id, { msgs, seen: msgs.length, unread: visible ? c.unread : (c.unread || 0) + 1 });
      if (!visible && !c.muted) notify({ title: contact(who)?.name || 'Messages', body: text, app: 'messages', nodeId: id });
    }, 1400 + Math.random() * 1800);
  }, 700 + Math.random() * 900);
}

class Messages {
  mount(el, params, ctx) {
    this.ctx = ctx;
    if (!vfs.get(DIR)) vfs.ensureFolder(DIR);
    this.q = '';          // overview search
    this.filter = 'all';  // overview filter: all · unread · groups
    this.pq = '';         // people search while starting a conversation
    this.mode = 'list';   // list (overview) · conv (one conversation) · new (a new conversation document)
    this.convId = null;
    this.draft = [];
    this.bsel = new Set();   // selected bubbles (message ids) in the conversation
    this.banchor = null;
    this.osel = new Set();   // selected conversations in the overview
    this.replyTo = null;     // the bubble the next message answers
    this.rec = null;         // a voice note being recorded
    if (params.with) {
      const existing = directWith(params.with);
      if (existing) { this.mode = 'conv'; this.convId = existing.id; } else { this.mode = 'new'; this.draft = contact(params.with) ? [params.with] : []; }
    } else if (params.draft) {
      this.mode = 'new'; this.draft = (Array.isArray(params.draft) ? params.draft : []).filter(id => contact(id));
    } else if (conv(params.id)) { this.mode = 'conv'; this.convId = params.id; }
    this.home = h('div', { class: 'msg-home' });
    this.toBar = h('div', { class: 'msg-to' });
    this.log = h('div', { class: 'msg-log', role: 'log', 'aria-live': 'polite' });
    this.input = h('textarea', { class: 'msg-input', rows: 1, placeholder: 'Message', 'aria-label': 'Message' });
    this.input.addEventListener('input', () => { this.grow(); this.saveDraft(); });
    this.input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && S().enter) { e.preventDefault(); this.send(); }
      else if (e.key === 'Escape' && this.replyTo) { e.preventDefault(); this.setReply(null); this.emit(); }
      else if (e.key === 'Escape' && this.bsel.size) { e.preventDefault(); this.bsel.clear(); this.syncBubbles(); }
      else if (e.key === 'Escape' && this.mode === 'conv' && !this.input.value) { e.preventDefault(); this.back(); }
    });
    this.sendBtn = h('button', { class: 'msg-send', title: 'Send', 'aria-label': 'Send' }, icon('arrow-up', 16, 2.4));
    this.sendBtn.addEventListener('click', () => this.send());
    this.replyBar = h('div', { class: 'msg-replybar', hidden: true });
    this.composer = h('div', { class: 'msg-composer' }, this.replyBar, h('div', { class: 'msg-field' }, this.input, this.sendBtn));
    // bubbles: Mod/Shift-click selects (and doesn't open attachments); a plain click clears the selection
    this.log.addEventListener('click', e => this.clickBubble(e), true);
    this.home.addEventListener('click', e => this.clickHome(e), true);
    this.root = h('div', { class: 'msgs' }, this.home, this.toBar, this.log, this.composer);
    el.append(this.root);
    this.off = [onChats(e => this.onStore(e)), people.on(() => { this.draft = this.draft.filter(id => contact(id)); this.render(); })];
    if (this.mode === 'conv') this.show(this.convId); else this.render(true);
    if (this.mode === 'new') setTimeout(() => (this.draft.length ? this.input : document.querySelector('#panel .f-mto input'))?.focus({ preventScroll: true }), 80);
  }
  unmount() { this.saveDraft(true); clearTimeout(this.dT); this.off.forEach(f => f()); this.stopRecording(false); this.player?.audio.pause(); }
  focus() {
    if (this.mode === 'list') this.home.focus({ preventScroll: true });
    else { this.input.focus({ preventScroll: true }); this.markRead(); }
  }
  serialize() { return this.mode === 'conv' ? { id: this.convId } : this.mode === 'new' ? { draft: [...this.draft] } : {}; }
  get c() { return this.mode === 'conv' ? conv(this.convId) : null; }
  /** Shared hook: the conversation file this window shows. */
  document() { return this.mode === 'conv' && this.c ? this.convId : null; }
  /** Shared hook: selected conversations (overview), or the files in the selected bubbles. */
  selectedNodes() {
    if (this.mode === 'list') return [...this.osel].filter(id => conv(id));
    const c = this.c;
    if (!c) return [];
    return c.msgs.filter(m => this.bsel.has(m.id) && m.att?.id && vfs.get(m.att.id)).map(m => m.att.id);
  }

  create(ids) {
    return createConv(ids);
  }
  onStore(e) {
    if (this.mode === 'conv' && !this.c) { this.mode = 'list'; this.convId = null; this.render(); return; }
    if (this.mode === 'new') { this.emit(); return; }
    if (this.mode === 'conv' && e.id && e.id !== this.convId && e.type !== 'reset' && e.type !== 'remove') { this.emit(); return; }
    if (this.mode === 'conv' && this.ctx.isActive() && this.c.unread) { this.markRead(); return; } // re-renders through the write
    if (this.mode === 'conv' && this.convKey() === this.renderedKey) { this.emit(); return; } // only the draft or unread count changed
    this.render();
  }
  convKey() { const c = this.c; return c ? `${c.raw}|${c.seen}|${typing.get(c.id) || ''}|${S().receipts}|${S().typing}|${[...this.bsel].join()}` : ''; }
  /** Open a conversation: in this window, or (Alt) in its own. */
  show(id, newWindow = false) {
    if (newWindow) { this.ctx.open('messages', { id }); return; }
    this.saveDraft(true);
    this.mode = 'conv';
    if (this.convId !== id) { this.bsel.clear(); this.setReply(null); }
    this.convId = id;
    this.input.value = this.c?.draft || '';
    this.markRead(false);
    this.render(true);
    this.grow();
    this.input.focus({ preventScroll: true });
  }
  /** Back to the overview of people and conversations. */
  back() {
    this.saveDraft(true);
    const from = this.convId;
    this.mode = 'list';
    this.convId = null;
    this.bsel.clear();
    this.setReply(null);
    this.render(true);
    this.home.querySelector(`[data-id="${from}"]`)?.focus({ preventScroll: true });
    if (!this.home.contains(document.activeElement)) this.home.focus({ preventScroll: true });
  }
  /** A new conversation is a new document: always a new window. */
  newConversation(ids = []) { this.ctx.open('messages', { draft: ids }); }
  /** Talk to someone: their conversation here (Alt: own window), or a new one in a new window. */
  talkTo(id, newWindow = false) {
    const c = directWith(id);
    if (c) this.show(c.id, newWindow); else this.newConversation([id]);
  }
  markRead() { const c = this.c; if (c && c.unread) save(c.id, { unread: 0 }); }
  saveDraft(now = false) {
    const c = this.c;
    clearTimeout(this.dT);
    if (!c || c.draft === this.input.value || (!c.draft && !this.input.value)) return;
    const id = c.id, write = () => { const x = conv(id); if (x && x.draft !== this.input.value && this.convId === id) save(id, { draft: this.input.value }); };
    if (now) write(); else this.dT = setTimeout(write, 600);
  }
  grow() { this.input.style.height = 'auto'; if (!this.input.scrollHeight) return; this.input.style.height = Math.min(140, this.input.scrollHeight) + 'px'; }
  emit() { this.ctx.emit('selectionchange', { mode: this.mode, conv: this.convId, n: this.c?.msgs.length, draft: this.draft.join(), q: this.q, f: this.filter, b: [...this.bsel].join(), o: [...this.osel].join(), r: this.replyTo, rec: !!this.rec }); }

  // ------------------------------------------------------------------ rendering
  render(jump = false) {
    this.root.dataset.mode = this.mode;
    this.home.hidden = this.mode !== 'list';
    this.toBar.hidden = this.mode !== 'new';
    this.log.hidden = this.mode === 'list';
    this.composer.hidden = this.mode === 'list';
    if (this.mode === 'list') this.renderHome();
    else if (this.mode === 'new') this.renderNew();
    else this.renderConv(jump);
    this.emit();
  }
  matches(c) {
    const q = this.q.trim().toLowerCase();
    if (this.filter === 'unread' && !c.unread) return false;
    if (this.filter === 'groups' && c.people.length < 2) return false;
    return !q || [titleOf(c), ...c.people.map(id => contact(id)?.name || ''), ...c.msgs.map(m => m.text || m.att?.name || '')].join(' ').toLowerCase().includes(q);
  }
  renderHome() {
    this.ctx.setTitle('Messages');
    this.home.tabIndex = -1;
    const all = sorted(), list = all.filter(c => this.matches(c));
    const pinned = list.filter(c => c.pinned), rest = list.filter(c => !c.pinned);
    const unreadN = all.reduce((n, c) => n + (c.unread ? 1 : 0), 0);
    const open = (c, e) => this.show(c.id, e.altKey);
    const tile = c => {
      const last = lastOf(c);
      const b = h('button', { class: 'mh-pin' + (c.unread ? ' unread' : '') + (this.osel.has(c.id) ? ' sel' : ''), dataset: { id: c.id }, title: `${titleOf(c)} — ${snippet(last)}` },
        h('span', { class: 'mh-pin-av' }, convFace(c, 60), c.unread ? h('span', { class: 'mh-badge' }, String(c.unread)) : null),
        h('span', { class: 'mh-pin-name' }, c.people.length > 1 ? titleOf(c) : (contact(c.people[0])?.name.split(' ')[0] || titleOf(c))),
        h('span', { class: 'mh-pin-when' }, last ? shortWhen(last.t) : ''));
      b.addEventListener('click', e => open(c, e));
      return b;
    };
    const row = c => {
      const last = lastOf(c);
      const b = h('button', { class: 'mh-row' + (c.unread ? ' unread' : '') + (this.osel.has(c.id) ? ' sel' : ''), dataset: { id: c.id } },
        h('span', { class: 'mh-dot' }),
        convFace(c, 44),
        h('span', { class: 'mh-main' },
          h('span', { class: 'mh-top' },
            h('span', { class: 'mh-name' }, titleOf(c)),
            c.people.length > 1 ? h('span', { class: 'mh-ic', title: `${c.people.length + 1} people` }, icon('users', 13, 2)) : null,
            c.muted ? h('span', { class: 'mh-ic', title: 'Muted' }, icon('bell-off', 13, 2)) : null,
            h('span', { class: 'mh-when' }, last ? shortWhen(last.t) : '')),
          h('span', { class: 'mh-snip' }, c.draft ? h('em', null, 'Draft: ') : null, c.draft || snippet(last))),
        c.unread ? h('span', { class: 'mh-badge' }, String(c.unread)) : null);
      b.addEventListener('click', e => open(c, e));
      return b;
    };
    // people who match a search but have no conversation of their own yet
    const q = this.q.trim().toLowerCase();
    const newPeople = q && this.filter === 'all' ? sortedContacts().filter(p => !directWith(p.id) && [p.name, (p.email || '').split('@')[0], p.company].join(' ').toLowerCase().includes(q)) : [];
    const personRow = p => {
      const b = h('button', { class: 'mh-row mh-person' }, h('span', { class: 'mh-dot' }), avatar(avatarOf(p.name, p.email), 44),
        h('span', { class: 'mh-main' }, h('span', { class: 'mh-top' }, h('span', { class: 'mh-name' }, p.name)), h('span', { class: 'mh-snip' }, 'New conversation — opens in a new window')),
        h('span', { class: 'mh-go' }, icon('plus', 16, 2)));
      b.addEventListener('click', () => this.newConversation([p.id]));
      return b;
    };
    const sub = `${all.length} conversation${all.length === 1 ? '' : 's'}` + (unreadN ? ` · ${unreadN} unread` : '') + (q ? ` · ${list.length} matching “${this.q.trim()}”` : '');
    const kids = [h('header', { class: 'mh-head' }, h('h1', null, 'Messages'), h('p', null, sub))];
    if (pinned.length) kids.push(h('section', { class: 'mh-pins', 'aria-label': 'Pinned' }, pinned.map(tile)));
    if (rest.length) kids.push(h('section', { class: 'mh-list', 'aria-label': 'Conversations' }, pinned.length ? h('h2', null, 'Conversations') : null, rest.map(row)));
    if (newPeople.length) kids.push(h('section', { class: 'mh-list', 'aria-label': 'People' }, h('h2', null, 'People'), newPeople.map(personRow)));
    if (!list.length && !newPeople.length) kids.push(h('div', { class: 'msg-empty mh-empty' }, icon('message-circle', 40, 1.3),
      all.length ? 'Nothing matches.' : 'No conversations.', h('small', null, all.length ? 'Try another search or filter in the inspector.' : 'Start one with + in the inspector.')));
    this.home.replaceChildren(...kids);
  }
  renderNew() {
    const names = this.draft.map(id => contact(id)?.name.split(' ')[0]).filter(Boolean);
    this.ctx.setTitle(names.length ? 'New: ' + names.join(', ') : 'New Conversation');
    this.root.style.setProperty('--bubble', 'var(--accent)');
    this.root.style.setProperty('--msg-fs', '14px');
    const chips = this.draft.map(id => {
      const p = contact(id);
      const x = h('button', { class: 'mt-x', title: `Remove ${p.name}`, 'aria-label': `Remove ${p.name}` }, icon('x', 11, 2.6));
      x.addEventListener('click', () => this.toggleDraft(id));
      return h('span', { class: 'mt-chip' }, avatar(avatarOf(p.name, p.email), 20), h('span', null, p.name), x);
    });
    this.toBar.replaceChildren(h('span', { class: 'mt-lb' }, 'To:'), ...(chips.length ? chips : [h('span', { class: 'mt-ph' }, 'Pick people below or in the inspector')]));
    const existing = this.draft.length ? allConvs().find(c => sameSet(c.people, this.draft)) : null;
    const kids = [];
    if (!this.draft.length) {
      const fr = frequent(8);
      const pool = (fr.length ? fr : sortedContacts().slice(0, 8));
      kids.push(h('div', { class: 'mt-suggest' }, h('h2', null, fr.length ? 'Frequent' : 'People'),
        h('div', { class: 'mt-people' }, pool.map(p => {
          const b = h('button', { class: 'mt-person', title: p.name }, avatar(avatarOf(p.name, p.email), 52), h('span', null, p.name.split(' ')[0]));
          b.addEventListener('click', () => this.toggleDraft(p.id));
          return b;
        })),
        h('small', null, 'Pick several people for a group — all of your contacts are in the inspector.')));
    } else {
      const av = this.draft.length > 1 ? h('span', { class: 'mt-stack' }, this.draft.slice(0, 3).map(id => avatar(avatarOf(contact(id).name, contact(id).email), 44))) : avatar(avatarOf(contact(this.draft[0]).name, contact(this.draft[0]).email), 64);
      kids.push(h('div', { class: 'msg-empty' }, av, h('b', null, this.draft.map(id => contact(id).name).join(', ')),
        h('small', null, existing ? `You already talk here — sending continues “${titleOf(existing)}”` : 'Say hello to start the conversation.')));
    }
    this.log.replaceChildren(...kids);
    this.sendBtn.disabled = !this.draft.length;
    this.input.placeholder = this.draft.length ? 'Message' : 'Pick someone first';
  }
  renderConv(jump) {
    const c = this.c;
    this.renderedKey = this.convKey();
    this.ctx.setTitle(titleOf(c));
    this.sendBtn.disabled = false;
    this.input.placeholder = 'Message';
    const nearBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 80;
    this.root.style.setProperty('--bubble', c.bubble || 'var(--accent)');
    this.root.style.setProperty('--msg-fs', (c.textSize || 14) + 'px');
    const kids = [];
    const group = c.people.length > 1;
    let prev = null;
    c.msgs.forEach((m, i) => {
      const d = new Date(m.t);
      if (!prev || !sameDay(new Date(prev.t), d) || m.t - prev.t > 60 * MIN) kids.push(h('div', { class: 'msg-day' }, sameDay(d, new Date()) ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })));
      const mine = m.from === 'me';
      const next = c.msgs[i + 1];
      const tail = !next || next.from !== m.from || next.t - m.t > 5 * MIN;
      const first = !prev || prev.from !== m.from || m.t - prev.t > 5 * MIN || !sameDay(new Date(prev.t), d);
      const p = contact(m.from);
      const voice = m.att?.type === 'voice';
      const bubble = h('div', { class: 'bubble' + (m.att && !voice ? ' att' : '') + (voice ? ' voice' : ''), title: new Date(m.t).toLocaleString(), dataset: { mid: m.id } }, voice ? this.voiceEl(m) : m.att ? this.attEl(m.att) : m.text);
      // a reply shows what it answers above the bubble
      const target = m.replyTo ? c.msgs.find(x => x.id === m.replyTo) : null;
      const quoteEl = m.replyTo ? h('button', { class: 'msg-quote', title: target ? 'Show the message this replies to' : '' },
        h('b', null, target ? firstName(target.from) : ''), h('span', null, target ? quoteOf(target) : m.replyQuote || 'A deleted message')) : null;
      quoteEl?.addEventListener('click', () => target && this.flash(target.id));
      // reactions sit on the bubble's corner
      const counts = new Map();
      (m.reactions || []).forEach(r => counts.set(r.e, [...(counts.get(r.e) || []), r.by]));
      const reacts = counts.size ? h('div', { class: 'msg-reacts', title: (m.reactions || []).map(r => `${r.e} ${firstName(r.by)}`).join(' · ') },
        [...counts].map(([e, by]) => h('span', { class: by.includes('me') ? 'mine' : '' }, e, by.length > 1 ? h('small', null, String(by.length)) : null))) : null;
      reacts?.addEventListener('click', () => this.react(m.id, [...counts.keys()][0]));
      kids.push(h('div', { class: 'msg ' + (mine ? 'me' : 'them') + (tail ? ' tail' : '') + (first || m.replyTo ? ' first' : '') + (reacts ? ' reacted' : '') + (this.bsel.has(m.id) ? ' sel' : ''), dataset: { mid: m.id } },
        !mine && group ? (tail ? avatar(avatarOf(p?.name || '?', p?.email), 26) : h('span', { class: 'av-gap' })) : null,
        h('div', { class: 'msg-col' }, !mine && group && first ? h('div', { class: 'msg-name' }, p?.name.split(' ')[0] || '') : null, quoteEl, h('div', { class: 'msg-bwrap' }, bubble, reacts))));
      prev = m;
    });
    const last = lastOf(c);
    if (last?.from === 'me' && S().receipts && !typing.has(c.id)) kids.push(h('div', { class: 'msg-receipt' }, last.read ? 'Read' : 'Delivered'));
    if (typing.has(c.id) && S().typing) kids.push(h('div', { class: 'msg them tail typing' }, group ? avatar(avatarOf(contact(typing.get(c.id))?.name || '?', contact(typing.get(c.id))?.email), 26) : null, h('div', { class: 'msg-col' }, h('div', { class: 'bubble' }, h('i'), h('i'), h('i')))));
    if (!c.msgs.length) kids.push(h('div', { class: 'msg-empty' }, avatar(avatarOfConv(c), 56), h('b', null, titleOf(c)), h('small', null, 'Say hello, or drop a file or a link here.')));
    this.log.replaceChildren(...kids);
    if (jump || nearBottom) this.log.scrollTop = this.log.scrollHeight;
  }
  attEl(a) {
    let n = a.id ? vfs.get(a.id) : null;
    if (!n && a.type === 'file') n = vfs.all().find(x => x.name === a.name) || null;
    if (a.type === 'link') {
      const el = h('a', { class: 'msg-link', href: a.url }, icon('globe', 18), h('span', null, h('b', null, a.title || a.url), h('small', null, (() => { try { return new URL(a.url).hostname; } catch { return a.url; } })())));
      el.addEventListener('click', e => { e.preventDefault(); this.ctx.openURL(a.url); });
      dnd.draggable(el, () => ({ type: 'link', url: a.url, title: a.title }));
      return el;
    }
    const el = h('button', { class: 'msg-file' }, n?.kind === 'image' ? h('img', { src: vfs.imageURL(n), alt: '' }) : h('span', { class: 'mf-ic' }, icon('file-text', 22)), h('span', { class: 'mf-name' }, a.name || n?.name || 'File'));
    el.addEventListener('click', () => (n ? this.ctx.openNode(n) : toast('That file is no longer in your files')));
    if (n) dnd.draggable(el, () => fileToPayload(n));
    return el;
  }

  // ------------------------------------------------------------------ bubbles: selection, reactions, replies
  clickBubble(e) {
    const el = e.target.closest('.msg[data-mid]');
    if (!el || this.mode !== 'conv') return;
    const id = el.dataset.mid;
    if (modDown(e) || e.shiftKey) {
      e.preventDefault(); e.stopPropagation();
      const ids = [...this.log.querySelectorAll('.msg[data-mid]')].map(x => x.dataset.mid);
      if (e.shiftKey && this.banchor && ids.includes(this.banchor)) {
        const [a, b] = [ids.indexOf(this.banchor), ids.indexOf(id)].sort((x, y) => x - y);
        ids.slice(a, b + 1).forEach(x => this.bsel.add(x));
      } else { this.bsel.has(id) ? this.bsel.delete(id) : this.bsel.add(id); this.banchor = id; }
      this.syncBubbles();
    } else if (this.bsel.size) { this.bsel.clear(); this.syncBubbles(); }
  }
  syncBubbles() {
    this.log.querySelectorAll('.msg[data-mid]').forEach(el => el.classList.toggle('sel', this.bsel.has(el.dataset.mid)));
    this.renderedKey = this.convKey();
    this.emit();
  }
  clickHome(e) {
    const el = e.target.closest('[data-id]');
    if (!el || !conv(el.dataset.id)) return;
    const id = el.dataset.id;
    if (modDown(e) || e.shiftKey) {
      e.preventDefault(); e.stopPropagation();
      const ids = [...this.home.querySelectorAll('[data-id]')].map(x => x.dataset.id).filter(x => conv(x));
      if (e.shiftKey && this.oanchor && ids.includes(this.oanchor)) {
        const [a, b] = [ids.indexOf(this.oanchor), ids.indexOf(id)].sort((x, y) => x - y);
        ids.slice(a, b + 1).forEach(x => this.osel.add(x));
      } else { this.osel.has(id) ? this.osel.delete(id) : this.osel.add(id); this.oanchor = id; }
      this.home.querySelectorAll('[data-id]').forEach(x => x.classList.toggle('sel', this.osel.has(x.dataset.id)));
      this.emit();
    } else if (this.osel.size) this.osel.clear();
  }
  selMsgs() { const c = this.c; return c ? c.msgs.filter(m => this.bsel.has(m.id)) : []; }
  flash(id) {
    const el = this.log.querySelector(`.msg[data-mid="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  }
  /** Toggle your reaction `e` on message `id` (one reaction per person, like iMessage). */
  react(id, e) {
    const c = this.c;
    if (!c) return;
    const msgs = c.msgs.map(m => {
      if (m.id !== id) return m;
      const had = (m.reactions || []).find(r => r.by === 'me');
      const rest = (m.reactions || []).filter(r => r.by !== 'me');
      return { ...m, reactions: had?.e === e ? rest : [...rest, { e, by: 'me' }] };
    });
    save(c.id, { msgs });
  }
  setReply(id) {
    this.replyTo = id;
    const m = id && this.c?.msgs.find(x => x.id === id);
    this.replyBar.hidden = !m;
    if (!m) { this.replyBar.replaceChildren(); return; }
    const x = h('button', { class: 'mt-x', title: 'Cancel reply', 'aria-label': 'Cancel reply' }, icon('x', 11, 2.6));
    x.addEventListener('click', () => { this.setReply(null); this.emit(); });
    this.replyBar.replaceChildren(icon('reply', 13, 2), h('span', null, h('b', null, `Reply to ${firstName(m.from)}`), ' ', quoteOf(m)), x);
    this.input.focus({ preventScroll: true });
  }
  copySel(list = this.selMsgs()) {
    const text = list.map(m => (m.att ? (m.att.url || m.att.name || '') : m.text)).filter(Boolean).join('\n');
    navigator.clipboard?.writeText(text).catch(() => {});
    toast(list.length > 1 ? `Copied ${list.length} messages` : 'Copied');
  }
  deleteMsgs(list = this.selMsgs()) {
    const c = this.c;
    if (!c || !list.length) return;
    const before = c.msgs, gone = new Set(list.map(m => m.id));
    save(c.id, { msgs: c.msgs.filter(m => !gone.has(m.id)), seen: Math.min(c.seen, c.msgs.length - gone.size) });
    this.bsel.clear();
    if (gone.has(this.replyTo)) this.setReply(null);
    toast(list.length > 1 ? `Deleted ${list.length} messages` : 'Deleted message', { undo: () => { if (conv(c.id)) save(c.id, { msgs: before }); } });
  }

  // ------------------------------------------------------------------ voice notes
  voiceEl(m) {
    const n = m.att.id ? vfs.get(m.att.id) : null;
    const peaks = n?.meta?.peaks?.length ? n.meta.peaks : Array.from({ length: 32 }, (_, i) => 0.3 + 0.5 * Math.abs(Math.sin(i * 1.7)));
    const secs = n?.meta?.duration || m.att.secs || 0;
    const playing = this.player?.mid === m.id && this.player?.cid === this.convId;
    const btn = h('button', { class: 'mv-play', title: playing ? 'Pause' : 'Play', 'aria-label': playing ? 'Pause' : 'Play' }, icon(playing ? 'pause' : 'play', 14));
    const bars = h('span', { class: 'mv-wave' }, peaks.map(p => h('i', { style: { height: Math.round(p * 100) + '%' } })));
    const time = h('span', { class: 'mv-time' }, fmtSecs(secs));
    const el = h('div', { class: 'msg-voice' + (n ? '' : ' gone') }, btn, bars, time);
    btn.addEventListener('click', e => { e.stopPropagation(); this.togglePlay(m, el); });
    if (n) dnd.draggable(bars, () => fileToPayload(n));
    if (playing) this.player.el = el;
    return el;
  }
  async togglePlay(m, el) {
    const p = this.player;
    if (p && p.mid === m.id && p.cid === this.convId) { p.audio.paused ? p.audio.play() : p.audio.pause(); return; }
    p?.audio.pause();
    const n = m.att.id && vfs.get(m.att.id);
    if (!n) { toast('That voice note is no longer in your files'); return; }
    const url = await vfs.blobURL(n.id);
    if (!url) { toast('Can’t play that voice note'); return; }
    const audio = new Audio(url);
    const me = this.player = { audio, mid: m.id, cid: this.convId, el };
    const paint = () => {
      const e = me.el?.isConnected ? me.el : this.log.querySelector(`.bubble[data-mid="${m.id}"] .msg-voice`);
      if (!e) return;
      me.el = e;
      const f = audio.duration ? audio.currentTime / audio.duration : 0;
      const bars = e.querySelectorAll('.mv-wave i');
      bars.forEach((b, i) => b.classList.toggle('on', i / bars.length < f));
      e.querySelector('.mv-play').replaceChildren(icon(audio.paused ? 'play' : 'pause', 14));
      e.querySelector('.mv-time').textContent = fmtSecs(audio.paused && !audio.currentTime ? (audio.duration || m.att.secs || 0) : audio.currentTime);
    };
    audio.addEventListener('timeupdate', paint);
    audio.addEventListener('play', paint);
    audio.addEventListener('pause', paint);
    audio.addEventListener('ended', () => { audio.currentTime = 0; paint(); if (this.player === me) this.player = null; });
    audio.play().catch(() => toast('Can’t play that voice note'));
  }
  /** Record from the microphone; without one, offer a sample voice note instead. */
  async startRecording() {
    if (this.rec || this.mode === 'list') return;
    if (this.mode === 'new' && !this.draft.length) { toast('Pick someone to talk to first'); return; }
    let stream = null;
    try { stream = await navigator.mediaDevices?.getUserMedia({ audio: true }); } catch { stream = null; }
    if (!stream || !window.MediaRecorder) {
      const ok = await this.ctx.confirm({ title: 'No microphone available', message: 'Atelier couldn’t use a microphone (none found, or access was refused). Send a short sample voice note instead?', ok: 'Send Sample' });
      if (ok) this.sendVoice(sampleVoice());
      return;
    }
    const chunks = [];
    const mr = new MediaRecorder(stream);
    mr.addEventListener('dataavailable', e => e.data.size && chunks.push(e.data));
    this.rec = { mr, stream, start: Date.now(), send: true };
    mr.addEventListener('stop', () => {
      stream.getTracks().forEach(t => t.stop());
      const send = this.rec?.send;
      this.rec = null;
      clearInterval(this.recT);
      this.emit();
      if (send && chunks.length) this.sendVoice(new Blob(chunks, { type: mr.mimeType || 'audio/webm' }));
    });
    mr.start();
    this.recT = setInterval(() => this.emit(), 500);
    this.emit();
  }
  stopRecording(send = true) {
    if (!this.rec) return;
    this.rec.send = send;
    try { this.rec.mr.stop(); } catch { this.rec = null; }
  }
  async sendVoice(blob) {
    if (this.mode === 'new') this.start();
    const c = this.c;
    if (!c) return;
    const { duration, peaks } = await analyse(blob);
    const ext = /mp4|aac|m4a/.test(blob.type) ? 'm4a' : /wav/.test(blob.type) ? 'wav' : 'ogg';
    const d = new Date(), p2 = x => String(x).padStart(2, '0');
    const name = `Voice Note ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}.${p2(d.getMinutes())}.${ext}`;
    const n = vfs.create(attachmentsDir().id, name, { blob, kind: 'audio', meta: { duration, peaks }, props: { duration: Math.round(duration), conversation: titleOf(c) } });
    this.send({ type: 'voice', id: n.id, name: n.name, secs: Math.round(duration) });
  }

  // ------------------------------------------------------------------ shared albums
  shareAlbum() {
    const c = this.c;
    if (!c) return;
    const name = c.album || titleOf(c);
    const f = albumFolder(name, true);
    // the photos already shared here join the album
    c.msgs.forEach(m => m.att?.type === 'file' && m.att.id && addToAlbum(vfs.get(m.att.id), name));
    if (!c.album) save(c.id, { album: name });
    toast(`Shared album “${name}” — photos dropped here are added to it`);
    return f;
  }
  stopSharingAlbum() { const c = this.c; if (c?.album) { save(c.id, { album: null }); toast('The album stays in Photos; new photos are no longer added'); } }
  openAlbum(newWindow = false) {
    const c = this.c;
    if (!c?.album) return;
    const f = albumFolder(c.album, true);
    if (f) this.ctx.open('photos', { id: f.id, ...(newWindow ? {} : {}) });
  }

  // ------------------------------------------------------------------ new conversation
  toggleDraft(id) {
    this.draft = this.draft.includes(id) ? this.draft.filter(x => x !== id) : [...this.draft, id];
    this.render();
    if (this.draft.length) this.input.focus({ preventScroll: true });
  }
  /** Turn the new-conversation document into the conversation (an existing one if it's the same people). */
  start() {
    if (!this.draft.length) return null;
    const c = allConvs().find(x => sameSet(x.people, this.draft)) || this.create([...this.draft]);
    const text = this.input.value;
    this.draft = [];
    this.show(c.id);
    this.input.value = text;
    this.grow();
    return c;
  }

  // ------------------------------------------------------------------ sending
  send(extra = null) {
    if (this.mode === 'new') {
      if (!this.draft.length) { toast('Pick someone to talk to first'); document.querySelector('#panel .f-mto input')?.focus(); return; }
      if (!extra && !this.input.value.trim()) return;
      this.start();
    }
    const c = this.c;
    const text = extra ? '' : this.input.value.trim();
    if (!c || (!text && !extra)) return;
    const m = { from: 'me', text, t: Date.now(), ...(extra ? { att: extra } : {}), ...(this.replyTo && c.msgs.some(x => x.id === this.replyTo) ? { replyTo: this.replyTo } : {}) };
    if (this.replyTo) this.setReply(null);
    if (!extra) { this.input.value = ''; this.grow(); clearTimeout(this.dT); }
    save(c.id, { msgs: [...c.msgs, m], draft: extra ? c.draft : '' });
    this.log.scrollTop = this.log.scrollHeight;
    simulateReply(c.id);
  }
  /** Public hook (Companion): send `text` as if typed; returns the sent message. */
  sendText(text) {
    this.input.value = text;
    this.send();
    return this.c?.msgs?.[this.c.msgs.length - 1];
  }
  /** Public hook (Companion): take a sent message back. */
  unsend(m) {
    const c = this.c;
    if (!c || !m) return;
    const same = x => x.from === m.from && x.text === m.text && Math.floor(x.t / MIN) === Math.floor(m.t / MIN) && (x.att?.url || x.att?.id || '') === (m.att?.url || m.att?.id || '');
    const i = c.msgs.map(same).lastIndexOf(true);
    if (i >= 0) this.set('msgs', c.msgs.filter((_, j) => j !== i));
  }
  acceptsDrop(p) { return this.mode !== 'list' && ((p.type === 'file' && vfs.get(p.id)?.type === 'file') || p.type === 'link' || p.type === 'text'); }
  onDrop(p) {
    if (this.mode === 'list' || (this.mode === 'new' && !this.draft.length)) return;
    if (p.type === 'file') {
      for (const id of (p.ids?.length ? p.ids : [p.id])) {
        const n = vfs.get(id);
        if (!n || n.type !== 'file') continue;
        this.send({ type: 'file', id: n.id, name: n.name });
        if (this.c?.album) addToAlbum(n, this.c.album); // a shared album collects the photos
      }
    }
    else if (p.type === 'link') this.send({ type: 'link', url: p.url, title: p.title });
    else { this.input.value += p.text; this.grow(); this.input.focus(); }
  }

  // ------------------------------------------------------------------ commands
  async addPerson() {
    const c = this.c;
    const others = sortedContacts().filter(p => !c.people.includes(p.id));
    let chosen = null;
    const list = h('div', { class: 'sheet-list' }, others.map(p => {
      const b = h('button', null, avatar(avatarOf(p.name, p.email), 24), h('span', null, p.name), h('small', null, p.company || p.email));
      b.addEventListener('click', () => { chosen = p.id; list.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); });
      return b;
    }));
    const ok = await this.ctx.sheet({ title: 'Add Person', content: list, width: 420, buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: 'Add', primary: true, value: true }] });
    if (!ok || !chosen) return;
    const ids = [...c.people, chosen];
    save(c.id, { people: ids, title: c.people.length === 1 && !c.title ? ids.map(p => nameOf(p).split(' ')[0]).join(', ') : c.title });
  }
  async deleteConversation() {
    const c = this.c;
    if (!c || !(await this.ctx.confirm({ title: `Delete the conversation with ${titleOf(c)}?`, message: 'All its messages will be removed.', ok: 'Delete', danger: true }))) return;
    this.mode = 'list';
    this.convId = null;
    vfs.remove(c.id);
    this.render();
  }
  set(key, v) { const c = this.c; if (c) save(c.id, { [key]: v }); }
  setPref(key, v) { S()[key] = v; prefs.commit({}); }

  /** Right-click: a bubble (or the selected bubbles), the conversation, or a conversation in the overview. */
  getContextMenu(e) {
    if (e.target.closest('textarea, input')) return null;
    if (this.mode === 'list') {
      const el = e.target.closest('[data-id]');
      const x = el && conv(el.dataset.id);
      if (!x) return null;
      if (!this.osel.has(x.id)) { this.osel = new Set([x.id]); this.home.querySelectorAll('[data-id]').forEach(t => t.classList.toggle('sel', this.osel.has(t.dataset.id))); this.emit(); }
      const list = [...this.osel].map(conv).filter(Boolean);
      if (list.length > 1) return [{ header: `${list.length} Conversations` }, ...this.convItems(list)];
      return [
        { label: 'Open', icon: 'message-circle', action: () => this.show(x.id) },
        { label: 'Open in New Window', icon: 'external', action: () => this.show(x.id, true) },
        '-',
        ...this.convItems([x]),
      ];
    }
    const c = this.c;
    if (!c) return null;
    const bel = e.target.closest('.msg[data-mid]');
    if (!bel) return [
      { label: 'Record Voice Note', icon: 'mic', action: () => this.startRecording() },
      { label: c.album ? 'Open Shared Album' : 'Share an Album', icon: 'image', action: () => (c.album ? this.openAlbum() : this.shareAlbum()) },
      '-',
      { label: 'Select All', action: () => { this.bsel = new Set(c.msgs.map(m => m.id)); this.syncBubbles(); } },
      { label: c.pinned ? 'Unpin' : 'Pin', icon: 'pin', action: () => this.set('pinned', !c.pinned) },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(c.id) },
    ];
    const id = bel.dataset.mid;
    if (!this.bsel.has(id)) { this.bsel = new Set([id]); this.banchor = id; this.syncBubbles(); }
    const list = this.selMsgs();
    if (list.length > 1) return [
      { header: `${list.length} Messages` },
      { label: 'Copy', icon: 'copy', action: () => this.copySel(list) },
      '-',
      { label: 'Delete', icon: 'trash', danger: true, action: () => this.deleteMsgs(list) },
    ];
    const m = list[0];
    const mine = (m.reactions || []).find(r => r.by === 'me')?.e;
    const n = m.att?.id ? vfs.get(m.att.id) : null;
    return [
      { header: 'React' },
      ...REACTIONS.map(([emo, label]) => ({ label: `${emo}  ${label}`, checked: mine === emo, action: () => this.react(m.id, emo) })),
      '-',
      { label: 'Reply', icon: 'reply', action: () => { this.bsel.clear(); this.syncBubbles(); this.setReply(m.id); this.emit(); } },
      { label: 'Copy', icon: 'copy', action: () => this.copySel([m]) },
      n ? { label: 'Open', icon: 'external', action: () => this.ctx.openNode(n) } : null,
      n ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) } : null,
      m.att?.type === 'link' ? { label: 'Open in Browser Tab', icon: 'globe', action: () => this.ctx.openURL(m.att.url) } : null,
      '-',
      { label: 'Delete', icon: 'trash', danger: true, action: () => this.deleteMsgs([m]) },
    ].filter(Boolean);
  }
  /** Commands for conversations (overview selection, right-click). */
  convItems(list) {
    const allPinned = list.every(x => x.pinned), allMuted = list.every(x => x.muted);
    return [
      { label: list.some(x => x.unread) ? 'Mark as Read' : 'Mark as Unread', icon: 'check', action: () => { const any = list.some(x => x.unread); list.forEach(x => save(x.id, { unread: any ? 0 : 1 })); } },
      { label: allPinned ? 'Unpin' : 'Pin', icon: 'pin', action: () => list.forEach(x => save(x.id, { pinned: !allPinned })) },
      { label: allMuted ? 'Unmute' : 'Mute', icon: 'bell-off', action: () => list.forEach(x => save(x.id, { muted: !allMuted })) },
      list.length === 1 ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(list[0].id) } : null,
      '-',
      { label: 'Delete…', icon: 'trash', danger: true, action: () => this.deleteConvs(list) },
    ].filter(Boolean);
  }
  async deleteConvs(list) {
    if (!list.length || !(await this.ctx.confirm({ title: list.length > 1 ? `Delete ${list.length} conversations?` : `Delete the conversation with ${titleOf(list[0])}?`, message: 'All their messages will be removed.', ok: 'Delete', danger: true }))) return;
    list.forEach(x => vfs.remove(x.id));
    this.osel.clear();
    this.render();
  }

  getMenu() {
    const c = this.c;
    return [
      { title: 'File', items: [
        { label: 'New Conversation', icon: 'message-circle', shortcut: 'Alt+N', action: () => this.newConversation() },
        { label: 'Open in New Window', icon: 'external', disabled: !c, action: () => this.ctx.open('messages', { id: this.convId }) },
        '-',
        { label: 'Show in Files', icon: 'folder', disabled: !c, action: () => this.ctx.reveal(c.id) },
        '-',
        { label: 'Delete…', icon: 'trash', disabled: !c, action: () => this.deleteConversation() },
      ] },
      { title: 'Edit', items: [
        { label: 'Copy', icon: 'copy', disabled: !this.bsel.size, action: () => this.copySel() },
        { label: 'Reply to Message', icon: 'reply', disabled: this.bsel.size !== 1, action: () => this.setReply([...this.bsel][0]) },
        { label: 'Delete Messages', icon: 'trash', disabled: !this.bsel.size, action: () => this.deleteMsgs() },
        '-',
        { label: 'Select All', shortcut: 'Mod+A', disabled: !c, action: () => { this.bsel = new Set(c.msgs.map(m => m.id)); this.syncBubbles(); } },
      ] },
      { title: 'Go', items: [
        { label: 'All Conversations', icon: 'arrow-left', checked: this.mode === 'list', action: () => this.back() },
        '-',
        ...sorted().map(x => ({ label: titleOf(x), checked: x.id === this.convId, action: () => this.show(x.id) })),
      ] },
      { title: 'Conversation', items: [
        { label: c?.pinned ? 'Unpin' : 'Pin', icon: 'pin', disabled: !c, action: () => this.set('pinned', !c.pinned) },
        { label: c?.muted ? 'Unmute' : 'Mute', icon: 'bell-off', disabled: !c, action: () => this.set('muted', !c.muted) },
        { label: 'Add Person…', icon: 'user-plus', disabled: !c, action: () => this.addPerson() },
        '-',
        { label: this.rec ? 'Stop & Send Voice Note' : 'Record Voice Note', icon: 'mic', disabled: !c, action: () => (this.rec ? this.stopRecording() : this.startRecording()) },
        { label: c?.album ? 'Open Shared Album' : 'Share an Album', icon: 'image', disabled: !c, action: () => (c.album ? this.openAlbum() : this.shareAlbum()) },
      ] },
    ];
  }

  getInspector() {
    const sections = this.mode === 'list' ? this.homeInspector() : this.mode === 'new' ? this.newInspector() : this.convInspector();
    const st = S();
    sections.push({ title: 'Preferences', collapsed: true, fields: [
      { type: 'toggle', id: 'rr', label: 'Send read receipts', value: st.receipts, onChange: v => this.setPref('receipts', v) },
      { type: 'toggle', id: 'ti', label: 'Show typing', value: st.typing, onChange: v => this.setPref('typing', v) },
      { type: 'toggle', id: 'en', label: 'Enter sends', value: st.enter, onChange: v => this.setPref('enter', v) },
    ] });
    return { scope: 'messages', sections };
  }
  homeInspector() {
    const all = allConvs();
    // people you have no conversation with yet (the window already lists the rest)
    const fresh = sortedContacts().filter(p => !directWith(p.id)).sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name));
    return [
      // 1 · always open: find and filter, start something new
      { title: 'Messages', action: { icon: 'plus', title: 'New Conversation (Alt+N)', action: () => this.newConversation() }, fields: [
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search people & conversations', onInput: v => { this.q = v; this.render(); } },
        { type: 'segmented', id: 'filter', value: this.filter, options: [
          { value: 'all', label: 'All' },
          { value: 'unread', label: 'Unread' + (all.some(c => c.unread) ? ` (${all.filter(c => c.unread).length})` : '') },
          { value: 'groups', label: 'Groups' },
        ], onChange: v => { this.filter = v; this.render(); } },
        { type: 'note', id: 'hint', text: 'Alt-click opens in a new window. Mod- or Shift-click selects several.' },
      ] },
      ...(this.osel.size ? [(() => {
        const list = [...this.osel].map(conv).filter(Boolean), anyUnread = list.some(x => x.unread), allPinned = list.every(x => x.pinned), allMuted = list.every(x => x.muted);
        return { title: `${list.length} Selected`, fields: [
          { type: 'buttons', id: 'obulk', buttons: [
            { icon: 'check', title: anyUnread ? 'Mark as Read' : 'Mark as Unread', action: () => list.forEach(x => save(x.id, { unread: anyUnread ? 0 : 1 })) },
            { icon: 'pin', title: allPinned ? 'Unpin' : 'Pin', active: allPinned, action: () => list.forEach(x => save(x.id, { pinned: !allPinned })) },
            { icon: 'bell-off', title: allMuted ? 'Unmute' : 'Mute', active: allMuted, action: () => list.forEach(x => save(x.id, { muted: !allMuted })) },
            { icon: 'trash', title: 'Delete…', danger: true, action: () => this.deleteConvs(list) },
          ] },
          { type: 'buttons', id: 'oopen', grow: true, buttons: [{ label: 'Open All', icon: 'external', action: () => list.forEach(x => this.show(x.id, true)) }, { label: 'Deselect', action: () => { this.osel.clear(); this.render(); } }] },
        ] };
      })()] : []),
      // 2 · collapsed: people you have not talked to yet
      { title: 'Start a Conversation', collapsed: true, fields: [
        { type: 'list', id: 'ppl', maxRows: 6, avatarSize: 28, empty: 'You talk with all your contacts.',
          items: fresh.map(p => ({ id: p.id, label: p.name, sub: p.company || p.email || '', avatar: avatarOf(p.name, p.email),
            action: () => this.newConversation([p.id]),
            actions: [{ icon: 'user', title: 'Open Contact Card', action: () => this.ctx.open('contacts', { id: p.id }) }] })) },
      ] },
    ];
  }
  newInspector() {
    const q = this.pq.trim().toLowerCase();
    const list = sortedContacts().filter(p => !q || [p.name, (p.email || '').split('@')[0], p.company].join(' ').toLowerCase().includes(q))
      .sort((a, b) => (this.draft.includes(b.id) - this.draft.includes(a.id)) || (b.favorite - a.favorite) || a.name.localeCompare(b.name));
    const existing = this.draft.length ? allConvs().find(c => sameSet(c.people, this.draft)) : null;
    return [
      { title: 'New Conversation', fields: [
        { type: 'text', id: 'pq', className: 'f-mto', icon: 'search', value: this.pq, placeholder: 'Find people', onInput: v => { this.pq = v; this.emit(); } },
        { type: 'list', id: 'pick', maxRows: 8, avatarSize: 28, empty: 'Nobody matches.',
          items: list.map(p => ({ id: p.id, label: p.name, sub: p.company || p.email, avatar: avatarOf(p.name, p.email), active: this.draft.includes(p.id), actions: this.draft.includes(p.id) ? [{ icon: 'check', title: 'Picked', action: () => this.toggleDraft(p.id) }] : [], action: () => this.toggleDraft(p.id) })) },
        { type: 'note', id: 'pn', text: this.draft.length ? `${this.draft.length} picked${this.draft.length > 1 ? ' — a group' : ''}. Type below and send to start${existing ? ' (continues your existing conversation)' : ''}.` : 'Pick one person, or several for a group.' },
        { type: 'buttons', id: 'go', grow: true, buttons: [
          { label: existing ? 'Open Conversation' : 'Start', icon: 'message-circle', primary: true, disabled: !this.draft.length, action: () => this.start() },
          { label: 'Cancel', action: () => this.ctx.close() },
        ] },
      ] },
    ];
  }
  convInspector() {
    const c = this.c;
    const sections = [
      // 1 · always open: where you are, how to get elsewhere
      { title: 'Conversations', action: { icon: 'plus', title: 'New Conversation (Alt+N)', action: () => this.newConversation() }, fields: [
        { type: 'buttons', id: 'nav', grow: true, buttons: [
          { label: 'All Conversations', icon: 'arrow-left', title: 'Back to all conversations (Esc)', action: () => this.back() },
        ] },
        { type: 'list', id: 'convs', maxRows: 5, avatarSize: 28,
          items: sorted().map(x => ({ id: x.id, label: titleOf(x), sub: snippet(lastOf(x)), avatar: avatarOfConv(x), active: x.id === this.convId, strong: x.unread > 0, badge: x.id === this.convId ? null : x.unread || null,
            action: e => this.show(x.id, e?.altKey) })) },
        { type: 'note', id: 'hint', text: 'Alt-click opens in a new window.' },
      ] },
    ];
    // 2 · open: the selected bubbles, then who is here and what was shared
    if (this.bsel.size) {
      const list = this.selMsgs();
      sections.push({ title: `${list.length} Selected`, fields: [
        { type: 'buttons', id: 'bsel', grow: true, buttons: [
          { label: 'Copy', icon: 'copy', action: () => this.copySel(list) },
          list.length === 1 ? { label: 'Reply', icon: 'reply', action: () => { const id = list[0].id; this.bsel.clear(); this.syncBubbles(); this.setReply(id); this.emit(); } } : null,
          { icon: 'trash', title: 'Delete', danger: true, action: () => this.deleteMsgs(list) },
        ].filter(Boolean) },
        list.length === 1 ? { type: 'buttons', id: 'breact', buttons: REACTIONS.map(([emo, label]) => ({ label: emo, title: label, active: (list[0].reactions || []).some(r => r.by === 'me' && r.e === emo), action: () => this.react(list[0].id, emo) })) } : null,
        { type: 'note', id: 'bnote', text: 'Mod- or Shift-click bubbles to select more; right-click for reactions.' },
      ] });
    }
    sections.push({ title: 'Participants', action: { icon: 'user-plus', title: 'Add person', action: () => this.addPerson() }, fields: [{
      type: 'list', id: 'ppl',
      items: c.people.map(id => { const p = contact(id); return { id, label: p?.name || 'Unknown', sub: p ? (p.phone || p.email) : '', avatar: avatarOf(p?.name || '?', p?.email),
        action: () => this.ctx.open('contacts', { id }),
        actions: [
          { icon: 'mail', title: 'Send an email (new window)', action: () => p?.email && this.ctx.open('mail', { compose: { to: `${p.name} <${p.email}>` } }) },
          ...(c.people.length > 1 ? [{ icon: 'x', title: 'Remove from conversation', action: () => this.set('people', c.people.filter(x => x !== id)) }] : []),
        ] }; }),
    }] });
    const shared = c.msgs.filter(m => m.att).reverse();
    const recSecs = this.rec ? Math.floor((Date.now() - this.rec.start) / 1000) : 0;
    sections.push({ title: 'Shared', fields: [
      { type: 'buttons', id: 'voice', grow: true, buttons: this.rec
        ? [{ label: 'Stop & Send', icon: 'send', primary: true, action: () => this.stopRecording(true) }, { label: 'Cancel', action: () => this.stopRecording(false) }]
        : [{ label: 'Record Voice Note', icon: 'mic', action: () => this.startRecording() }] },
      this.rec ? { type: 'note', id: 'recn', text: `● Recording… ${fmtSecs(recSecs)}` } : null,
      {
      type: 'list', id: 'shared', empty: 'Drop files or links into the conversation to share them.',
      items: shared.map(m => ({ id: m.id, label: m.att.type === 'voice' ? `Voice note · ${fmtSecs(m.att.secs || 0)}` : m.att.name || m.att.title || m.att.url, sub: `${m.from === 'me' ? 'You' : contact(m.from)?.name.split(' ')[0]} · ${shortWhen(m.t)}`, icon: m.att.type === 'link' ? 'link' : m.att.type === 'voice' ? 'mic' : 'paperclip',
        action: () => { if (m.att.type === 'link') this.ctx.openURL(m.att.url); else if (m.att.type === 'voice') this.flash(m.id); else { const n = (m.att.id && vfs.get(m.att.id)) || vfs.all().find(x => x.name === m.att.name); n ? this.ctx.openNode(n) : toast('That file is no longer in your files'); } },
        menu: () => { const n = m.att.id && vfs.get(m.att.id); return [{ label: 'Show in Conversation', action: () => this.flash(m.id) }, n ? { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(n.id) } : null].filter(Boolean); } })),
    }] });
    // the conversation's shared photo album (a smart folder in Home/Pictures/Albums)
    const photos = c.album ? albumPhotos(c.album) : [];
    sections.push({ title: 'Shared Album', fields: c.album ? [
      photos.length ? { type: 'gallery', id: 'album', value: null, options: photos.slice(0, 9).map(n => ({ value: n.id, label: n.name.replace(/\.\w+$/, ''), css: `center / cover no-repeat url("${vfs.imageURL(n)}")` })), onChange: id => { const n = vfs.get(id); if (n) this.ctx.openNode(n); } }
        : { type: 'note', id: 'alnone', text: 'No photos yet — drop pictures into the conversation.' },
      { type: 'buttons', id: 'alopen', grow: true, buttons: [
        { label: 'Open in Photos', icon: 'image', action: () => this.openAlbum() },
        { icon: 'folder', title: 'Show in Files', action: () => { const f = albumFolder(c.album, true); if (f) this.ctx.open('files', { id: f.id }); } },
      ] },
      { type: 'note', id: 'alnote', text: `“${c.album}” · ${photos.length} photo${photos.length === 1 ? '' : 's'}. Pictures dropped here are added to it.` },
    ] : [
      { type: 'buttons', id: 'alshare', grow: true, buttons: [{ label: 'Share an Album', icon: 'image', action: () => this.shareAlbum() }] },
      { type: 'note', id: 'alhint', text: 'Collect the photos you send each other in an album of their own.' },
    ] });
    // 3 · collapsed: settings
    sections.push({ title: 'Conversation Settings', collapsed: true, fields: [
      c.people.length > 1 ? { type: 'text', id: 'name', label: 'Group name', value: c.title || '', onChange: v => this.set('title', v.trim() || null) } : null,
      { type: 'toggle', id: 'pin', label: 'Pinned', value: !!c.pinned, onChange: v => this.set('pinned', v) },
      { type: 'toggle', id: 'mute', label: 'Mute notifications', value: !!c.muted, onChange: v => this.set('muted', v) },
      { type: 'color', id: 'bubble', label: 'Bubble color', value: c.bubble, allowNone: true, noneLabel: 'Accent color', swatches: ['#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#10b981', '#06b6d4', '#64748b'], onChange: v => this.set('bubble', v) },
      c.album ? { type: 'buttons', id: 'alstop', grow: true, buttons: [{ label: 'Stop Sharing Album', icon: 'x', action: () => this.stopSharingAlbum() }] } : null,
      { type: 'slider', id: 'fs', label: 'Text size', min: 12, max: 20, value: c.textSize || 14, default: 14, unit: ' px', onInput: v => this.root.style.setProperty('--msg-fs', v + 'px'), onChange: v => this.set('textSize', v) },
      { type: 'buttons', id: 'del', grow: true, buttons: [
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(c.id) },
        { label: 'Delete…', icon: 'trash', danger: true, action: () => this.deleteConversation() },
      ] },
    ] });
    return sections;
  }
}

export default {
  id: 'messages', name: 'Messages', icon: 'message-circle', description: 'People and conversations', keywords: 'chat im instant messaging sms text',
  defaultSize: { w: 460, h: 620 },
  create: () => new Messages(),
};
