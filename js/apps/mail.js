// Mail: a mailbox is a window (the list of messages), a message is a document, and a new
// message is a document window too. Mailboxes, search, the selected messages' actions,
// sender details and account settings all live in the inspector.
// Double-click a message: read it in this window (Alt: in a new window). Messages that belong
// together (same subject, or an In-Reply-To chain) are grouped into one row (View ▸ Group by
// Conversation); reading one shows the whole conversation, newest last.
// Click / Mod-click / Shift-click / rubber band select several messages; drag them onto a
// mailbox in the inspector, another Mail window or a folder in Files.
import { h, toast, modDown } from '../core/util.js';
import { vfs, isStructured } from '../core/vfs.js';
import { icon } from '../core/icons.js';
import { avatar } from '../core/inspector.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload, nodesToPayload } from '../core/payload.js';
import { wm } from '../core/wm.js';
import { notify } from '../core/notify.js';
import { message, mailboxes, allMessages, account, saveAccount, createMessage, updateMessage, moveMessage, deleteMessage, newMailbox, onMail, nextPooled, ensureMail, boxOf, folderOf, MAIL_DIR, REPLIES,
  messagesIn, isSmartBox, newSmartMailbox, threadOf, groupThreads, rules, saveRules, applyRules, snoozeTimes, snoozeMessage, unsnoozeMessage, RULES_ID } from './lib/mailstore.js';
import { people, avatarOf, byEmail, me, nameFor, parseAddresses, formatAddresses, sortedContacts, addContact, contact, GROUPS } from './lib/people.js';
import { shortWhen, longWhen } from './lib/store.js';

// Every message is a file (Home/Mail/<Mailbox>/<Subject>.eml) and every mailbox a folder;
// see lib/mailstore.js. Message ids are vfs node ids.
const msg = id => message(id);
const allBoxes = () => mailboxes();
const boxName = id => allBoxes().find(b => b.id === id)?.name || 'Mailbox';
const inBox = box => messagesIn(box);
const unread = box => inBox(box).filter(m => !m.read).length;
const preview = (body, n = 160) => body.replace(/\s+/g, ' ').trim().slice(0, n);
const who = m => (m.box === 'sent' || m.box === 'drafts' ? 'To: ' + (m.to.map(nameFor).join(', ') || '—') : nameFor(m.from));
const avFor = m => { const a = m.box === 'sent' || m.box === 'drafts' ? m.to[0] || m.from : m.from; return avatarOf(nameFor(a), a.email); };
const quote = m => `\n\nOn ${longWhen(m.date)}, ${nameFor(m.from)} wrote:\n` + m.body.split('\n').map(l => '> ' + l).join('\n');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const threadsOn = () => account().threads !== false;
/** The body without the quoted reply history (for the conversation view). */
const ownText = body => { const i = body.search(/\n\s*On [^\n]*wrote:\s*\n/); return (i >= 0 ? body.slice(0, i) : body).split('\n').filter(l => !/^>/.test(l)).join('\n').trim(); };
const MERGE_FIELDS = ['first', 'name', 'company', 'email'];
const fillMerge = (t, c) => String(t || '').replace(/\{(first|name|company|email)\}/g, (_, k) => (k === 'first' ? (c.name || '').split(' ')[0] : c[k] || ''));
/** Contacts a mail-merge query finds (only those with an address). */
function mergeRecipients(q) {
  const query = /\bkind:/.test(q || '') ? q : `kind:contact ${q || ''}`.trim();
  let nodes = [];
  try { nodes = vfs.query(query, { limit: 200 }); } catch { nodes = []; }
  return nodes.map(n => contact(n.id)).filter(c => c?.email);
}
const SNOOZES = [['later', 'Later Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next Week']];
const snoozeLabel = k => { const t = snoozeTimes()[k]; return `${SNOOZES.find(x => x[0] === k)[1]} · ${new Date(t).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`; };

// ---- simulated network ------------------------------------------------------
function deliver(fromAddr, subject, body, extra = {}) {
  const m = createMessage('inbox', { date: Date.now(), from: fromAddr, to: [{ name: me().name, email: account().email }], cc: [], subject, body, read: false, flagged: false, attachments: [], ...extra });
  const did = applyRules([m.id])[0]; // Rules.txt files it (Junk, Receipts…), flags it or marks it read
  if (did?.box === 'junk' || did?.box === 'trash') { toast(`Junk from ${nameFor(fromAddr)} filed by a rule`); return msg(m.id); }
  notify({ title: `New mail from ${nameFor(fromAddr)}`, body: (subject || '(no subject)') + (did?.box ? ` — filed in ${boxName(did.box)}` : ''), app: 'mail', nodeId: m.id });
  return msg(m.id);
}
function getMail() {
  const p = nextPooled();
  if (!p) { toast('No new mail'); return; }
  deliver(p[0], p[1], p[2]);
}
function scheduleReplies(m) {
  if (!account().simulate) return;
  m.to.forEach((a, i) => {
    const c = byEmail(a.email);
    if (!c) return;
    setTimeout(() => {
      const first = c.name.split(' ')[0];
      deliver({ name: c.name, email: c.email }, m.subject.startsWith('Re:') ? m.subject : 'Re: ' + m.subject,
        `Hi ${me().name.split(' ')[0]},\n\n${REPLIES[Math.floor(Math.random() * REPLIES.length)]}\n\n${first}` + quote(m), { replyTo: m.id });
    }, 6000 + i * 2500 + Math.random() * 3000);
  });
}

class Mail {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.el = el;
    ensureMail();
    this.box = params.box && allBoxes().some(b => b.id === params.box) ? params.box : 'inbox';
    this.msgId = params.msg && msg(params.msg) ? params.msg : null; // the message (or conversation) being read in this window
    // a message file opened from Files, Launcher or Terminal: { id: vfs node id }
    const opened = params.id && msg(params.id);
    if (opened && opened.box === 'drafts' && !params.compose) params = { ...params, compose: this.draftFields(opened) };
    else if (opened) { this.msgId = opened.id; if (vfs.isAncestor(MAIL_DIR, opened.folder)) this.box = opened.box; this.markRead(opened); }
    else if (vfs.get(params.id)?.type === 'dir' && vfs.isAncestor(MAIL_DIR, params.id) && params.id !== MAIL_DIR) this.box = boxOf(params.id);
    this.sel = new Set(this.msgId ? [this.msgId] : []);
    this.anchor = null;      // row index of the last plain/Mod click (Shift extends from it)
    this.expanded = new Set(); // thread keys opened in the list
    this.q = '';
    this.filter = 'all';
    this.root = h('div', { class: 'mail', tabIndex: 0 });
    el.append(this.root);
    this.root.addEventListener('keydown', e => this.onKey(e));
    this.root.addEventListener('pointerdown', e => { if (!this.compose && !this.msgId) this.rubberBand(e); });
    if (params.compose) this.startCompose(params.compose);
    this.off = [onMail(() => this.onStore()), people.on(() => this.render())];
    this.render();
  }
  unmount() {
    this.off.forEach(f => f());
    if (this.compose && this.dirty) this.saveDraft(true);
  }
  focus() {
    if (this.compose) (this.compose.to || this.compose.merge ? this.bodyEl : this.toEl)?.focus({ preventScroll: true });
    else this.root.focus({ preventScroll: true });
  }
  serialize() { return this.compose ? { compose: this.compose } : { box: this.box, msg: this.msgId }; }
  /** Shared hook: the document this window shows (the message being read or written). */
  document() { return this.compose ? (this.compose.id && msg(this.compose.id) ? this.compose.id : null) : this.msgId && msg(this.msgId) ? this.msgId : null; }
  /** Shared hook: the selected message files. */
  selectedNodes() { return this.compose ? [] : this.msgId ? [this.msgId] : [...this.sel].filter(id => msg(id)); }

  onStore() {
    if (this.compose) { if (this.compose.merge) this.emit(); return; }
    if (this.msgId && !msg(this.msgId)) this.msgId = null;
    for (const id of [...this.sel]) if (!msg(id)) this.sel.delete(id);
    this.render();
  }
  emit() {
    this.ctx.emit('selectionchange', { box: this.box, sel: [...this.sel].join(), msg: this.msgId, compose: !!this.compose });
    if (!this.compose) requestAnimationFrame(() => this.registerBoxDrops());
  }
  /** The single message the Message section acts on: the one being read, or the only selected one. */
  primary() {
    if (this.msgId) return msg(this.msgId);
    if (this.sel.size === 1) return msg([...this.sel][0]);
    return null;
  }
  selMsgs() { return this.msgId ? [msg(this.msgId)].filter(Boolean) : [...this.sel].map(msg).filter(Boolean).sort((a, b) => b.date - a.date); }

  // ------------------------------------------------------------------ rendering
  render() {
    if (this.compose) this.renderCompose();
    else if (this.msgId) this.renderMessage(msg(this.msgId));
    else this.renderBox();
    this.emit();
  }
  visible() {
    const q = this.q.trim();
    const structured = q && isStructured(q);
    const lq = q.toLowerCase();
    return inBox(this.box).filter(m =>
      (this.filter === 'all' || (this.filter === 'unread' && !m.read) || (this.filter === 'flagged' && m.flagged) || (this.filter === 'attach' && m.attachments.length)) &&
      (!q || (structured ? vfs.matches(m.id, q) : [m.subject, m.body, nameFor(m.from), m.from.email, ...m.to.map(a => a.email + ' ' + nameFor(a))].join(' ').toLowerCase().includes(lq))));
  }
  /** The list's rows in order: { ids, m (the row's message), thread?: { key, msgs }, child? }. */
  rows() {
    const list = this.visible();
    if (!threadsOn() || this.box === 'drafts') return list.map(m => ({ ids: [m.id], m }));
    const out = [];
    for (const g of groupThreads(list)) {
      if (g.msgs.length < 2) { out.push({ ids: [g.msgs[0].id], m: g.msgs[0] }); continue; }
      out.push({ ids: g.msgs.map(x => x.id), m: g.msgs[0], thread: g });
      if (this.expanded.has(g.key)) g.msgs.forEach(x => out.push({ ids: [x.id], m: x, child: true }));
    }
    return out;
  }
  renderBox() {
    const rows = this.rowList = this.rows();
    const total = this.visible().length;
    const n = unread(this.box);
    this.ctx.setTitle(boxName(this.box));
    const lines = account().preview;
    const els = rows.map((r, i) => {
      const m = r.m, t = r.thread;
      const anyUnread = t ? t.msgs.some(x => !x.read) : !m.read;
      const names = t ? [...new Set(t.msgs.map(x => (x.box === 'sent' ? 'Me' : nameFor(x.from).split(' ')[0])))].join(', ') : who(m);
      const chev = t ? h('button', { class: 'mrow-chev' + (this.expanded.has(t.key) ? ' open' : ''), title: this.expanded.has(t.key) ? 'Collapse conversation' : 'Show the messages', 'aria-label': 'Toggle conversation' }, icon('chevron-right', 14, 2.2)) : null;
      chev?.addEventListener('click', e => { e.stopPropagation(); this.toggleThread(t.key); });
      chev?.addEventListener('pointerdown', e => e.stopPropagation());
      const row = h('div', { class: 'mrow' + (anyUnread ? ' unread' : '') + (r.child ? ' child' : '') + (t ? ' thread' : ''), dataset: { i: String(i), id: m.id } },
        h('span', { class: 'mrow-dot' }),
        r.child ? null : avatar(avFor(m), 34),
        h('div', { class: 'mrow-main' },
          h('div', { class: 'mrow-top' }, h('span', { class: 'mrow-from' }, r.child ? who(m) : names),
            t ? h('span', { class: 'mrow-count' }, String(t.msgs.length)) : null,
            (t ? t.msgs.some(x => x.flagged) : m.flagged) ? h('span', { class: 'mrow-flag' }, icon('flag', 13, 2)) : null,
            m.attachments.length ? h('span', { class: 'mrow-clip' }, icon('paperclip', 13, 2)) : null,
            m.snooze && m.box === 'snoozed' ? h('span', { class: 'mrow-snz', title: 'Snoozed until ' + longWhen(Date.parse(m.snooze)) }, icon('clock', 12, 2), shortWhen(Date.parse(m.snooze))) : null,
            h('span', { class: 'mrow-date' }, shortWhen(m.date)), chev),
          r.child ? null : h('div', { class: 'mrow-subj' }, m.subject || '(no subject)'),
          lines ? h('div', { class: 'mrow-prev', style: { WebkitLineClamp: r.child ? 1 : lines } }, preview(r.child ? ownText(m.body) : m.body, 220)) : null));
      row.addEventListener('click', e => this.clickRow(i, e));
      dnd.draggable(row, () => this.dragPayload(i));
      row.addEventListener('dblclick', e => { if (!modDown(e) && !e.shiftKey) this.open(m, e.altKey); });
      return row;
    });
    const sub = `${plural(total, 'message')}` + (n ? ` · ${n} unread` : '') + (this.q ? ` matching “${this.q}”` : '') + (isSmartBox(this.box) ? ' · smart mailbox' : '');
    this.root.className = 'mail mail-box';
    this.root.replaceChildren(
      h('header', { class: 'mail-head' }, h('h1', null, boxName(this.box)), h('p', null, sub)),
      els.length ? h('div', { class: 'mlist' }, els) : h('div', { class: 'mail-empty' }, icon('mailbox', 40, 1.3), this.q || this.filter !== 'all' ? 'No messages match.' : 'No messages.'));
    this.syncSel();
  }
  /** Reflect `this.sel` on the rows (a thread row is selected when all of its messages are). */
  syncSel() {
    if (!this.rowList) return;
    this.root.querySelectorAll('.mrow').forEach(el => { const r = this.rowList[+el.dataset.i]; el.classList.toggle('sel', !!r && r.ids.every(id => this.sel.has(id))); });
  }
  renderMessage(m) {
    if (!m) return this.renderBox();
    const thread = threadsOn() ? threadOf(m) : [m];
    if (thread.length > 1) return this.renderThread(thread);
    this.ctx.setTitle(m.subject || '(no subject)');
    this.root.className = 'mail mail-read';
    this.root.replaceChildren(h('article', { class: 'mail-doc' },
      h('h1', { class: 'mail-subj' }, m.subject || '(no subject)'),
      this.metaEl(m),
      this.bodyEl_(m.body),
      this.attsEl(m)));
  }
  metaEl(m) {
    return h('div', { class: 'mail-meta' }, avatar(avatarOf(nameFor(m.from), m.from.email), 40),
      h('div', { class: 'mail-meta-tx' },
        h('div', { class: 'mail-from' }, h('b', null, nameFor(m.from)), h('span', null, ` <${m.from.email}>`)),
        h('div', { class: 'mail-to' }, 'To ' + m.to.map(nameFor).join(', ') + (m.cc?.length ? ' · Cc ' + m.cc.map(nameFor).join(', ') : ''))),
      h('div', { class: 'mail-date' }, longWhen(m.date), m.flagged ? h('span', { class: 'mrow-flag' }, icon('flag', 14, 2)) : null));
  }
  bodyEl_(body) { return h('div', { class: 'mail-body' }, ...body.split(/\n{2,}/).map(p => (/^>/.test(p) ? h('blockquote', null, p.replace(/^> ?/gm, '')) : h('p', null, p)))); }
  attsEl(m) {
    const atts = m.attachments.map((a, i) => {
      const chip = h('button', { class: 'att-chip', title: 'Open — or drag onto a folder or window' }, icon(a.kind === 'image' ? 'image' : 'paperclip', 15), h('span', null, a.name));
      chip.addEventListener('click', () => this.openAttachment(m, i));
      dnd.draggable(chip, () => { const n = this.saveAttachment(m, i); return n ? fileToPayload(n) : null; });
      return chip;
    });
    return atts.length ? h('div', { class: 'mail-atts' }, atts) : null;
  }
  /** A conversation as one document: every message, oldest first, the newest last and open. */
  renderThread(thread) {
    const first = thread[0], last = thread[thread.length - 1];
    const subject = first.subject.replace(/^\s*((re|fwd?)\s*:\s*)+/i, '') || '(no subject)';
    this.ctx.setTitle(subject);
    this.root.className = 'mail mail-read';
    const people = [...new Set(thread.map(x => nameFor(x.from).split(' ')[0]))].join(', ');
    const cards = thread.map(x => {
      const card = h('section', { class: 'mail-tmsg' + (x.id === this.msgId ? ' cur' : '') + (x.box === 'sent' ? ' mine' : ''), dataset: { id: x.id } },
        h('div', { class: 'mail-tmeta' }, avatar(avatarOf(nameFor(x.from), x.from.email), 32),
          h('div', { class: 'mail-meta-tx' }, h('div', { class: 'mail-from' }, h('b', null, nameFor(x.from)), h('span', null, x.box === 'inbox' || x.box === this.box ? '' : ` · ${boxName(x.box)}`)),
            h('div', { class: 'mail-to' }, 'To ' + x.to.map(nameFor).join(', '))),
          h('div', { class: 'mail-date' }, shortWhen(x.date), x.flagged ? h('span', { class: 'mrow-flag' }, icon('flag', 13, 2)) : null)),
        this.bodyEl_(ownText(x.body) || x.body),
        this.attsEl(x));
      card.addEventListener('click', () => { if (this.msgId !== x.id) { this.msgId = x.id; this.root.querySelectorAll('.mail-tmsg').forEach(c => c.classList.toggle('cur', c.dataset.id === x.id)); this.emit(); } });
      return card;
    });
    this.root.replaceChildren(h('article', { class: 'mail-doc mail-thread' },
      h('h1', { class: 'mail-subj' }, subject),
      h('p', { class: 'mail-tsub' }, `${plural(thread.length, 'message')} · ${people} · ${shortWhen(first.date)} – ${shortWhen(last.date)}`),
      ...cards));
    requestAnimationFrame(() => { const cur = this.root.querySelector('.mail-tmsg.cur'); if (cur && cur !== this.root.querySelector('.mail-tmsg')) this.root.scrollTop = cur.offsetTop - 20; });
  }

  // ------------------------------------------------------------------ selection & navigation
  clickRow(i, e) {
    const r = this.rowList[i];
    if (!r) return;
    if (e.shiftKey && this.anchor != null && this.rowList[this.anchor]) {
      const [a, b] = [this.anchor, i].sort((x, y) => x - y);
      if (!modDown(e)) this.sel.clear();
      this.rowList.slice(a, b + 1).forEach(x => x.ids.forEach(id => this.sel.add(id)));
    } else if (modDown(e)) {
      const on = r.ids.every(id => this.sel.has(id));
      r.ids.forEach(id => (on ? this.sel.delete(id) : this.sel.add(id)));
      this.anchor = i;
    } else { this.sel = new Set(r.ids); this.anchor = i; }
    this.root.focus({ preventScroll: true });
    this.syncSel();
    this.emit();
  }
  select(id) { this.sel = new Set(id ? [id] : []); this.anchor = this.rowList?.findIndex(r => r.ids.length === 1 && r.ids[0] === id) ?? null; this.syncSel(); this.emit(); }
  selectAll() { if (this.msgId || this.compose) return; this.sel = new Set(this.visible().map(m => m.id)); this.syncSel(); this.emit(); }
  toggleThread(key) { this.expanded.has(key) ? this.expanded.delete(key) : this.expanded.add(key); this.render(); }
  dragPayload(i) {
    const r = this.rowList[i];
    if (!r) return null;
    const ids = r.ids.every(id => this.sel.has(id)) && this.sel.size > r.ids.length ? [...this.sel] : r.ids;
    const nodes = ids.map(id => vfs.get(id)).filter(Boolean);
    return nodes.length ? nodesToPayload(nodes) : null;
  }
  /** Drag on empty space: a selection rectangle (Mod/Shift add to the selection). */
  rubberBand(e) {
    if (e.button !== 0 || e.target.closest('.mrow, button, input, a')) return;
    const box = this.root;
    const add = modDown(e) || e.shiftKey;
    const base = add ? new Set(this.sel) : new Set();
    const rect = box.getBoundingClientRect();
    const ox = e.clientX - rect.left, oy = e.clientY - rect.top + box.scrollTop;
    let band = null;
    const items = [...box.querySelectorAll('.mrow')];
    const move = ev => {
      const x = ev.clientX - rect.left, y = ev.clientY - rect.top + box.scrollTop;
      if (!band) { if (Math.hypot(x - ox, y - oy) < 4) return; band = h('div', { class: 'f-band' }); box.append(band); }
      const l = Math.min(x, ox), t = Math.min(y, oy), w = Math.abs(x - ox), hh = Math.abs(y - oy);
      Object.assign(band.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: hh + 'px' });
      const top = t - box.scrollTop + rect.top, bottom = top + hh, left = l + rect.left, right = left + w;
      const next = new Set(base);
      for (const el of items) { const b = el.getBoundingClientRect(); if (b.bottom > top && b.top < bottom && b.right > left && b.left < right) this.rowList[+el.dataset.i]?.ids.forEach(id => next.add(id)); }
      this.sel = next;
      this.syncSel();
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      if (band) band.remove(); else if (!add) this.sel.clear();
      this.syncSel();
      this.emit();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    e.preventDefault();
    box.focus({ preventScroll: true });
  }
  open(m, newWindow = false) {
    if (m.box === 'drafts') { this.editDraft(m); return; }
    if (newWindow) { this.markRead(m); this.ctx.open('mail', { box: this.box, msg: m.id }); return; }
    this.msgId = m.id;
    this.sel = new Set([m.id]);
    this.markRead(m);
    this.render();
    this.root.scrollTop = 0;
  }
  /** Mark read (the whole conversation when it is shown as one). */
  markRead(m) {
    if (!account().markRead) return;
    const list = threadsOn() ? threadOf(m) : [m];
    list.filter(x => !x.read).forEach(x => updateMessage(x.id, { read: true }));
  }
  back() {
    const id = this.msgId;
    this.msgId = null;
    this.render();
    const i = this.rowList?.findIndex(r => r.ids.includes(id));
    if (i >= 0) { this.sel = new Set(this.rowList[i].ids); this.anchor = i; this.syncSel(); this.emit(); this.root.querySelector(`.mrow[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' }); }
  }
  openBox(id, newWindow = false) {
    if (newWindow) { this.ctx.open('mail', { box: id }); return; }
    this.box = id; this.msgId = null; this.sel.clear(); this.anchor = null; this.render();
    this.root.scrollTop = 0;
  }
  step(d) {
    const rows = this.rowList || this.rows();
    const curId = this.msgId || [...this.sel][0];
    const i = rows.findIndex(r => r.ids.includes(curId));
    const next = rows[Math.max(0, Math.min(rows.length - 1, i + d))];
    if (!next) return;
    if (this.msgId) this.open(next.m);
    else { this.sel = new Set(next.ids); this.anchor = rows.indexOf(next); this.syncSel(); this.emit(); this.root.querySelector(`.mrow[data-i="${this.anchor}"]`)?.scrollIntoView({ block: 'nearest' }); }
  }
  onKey(e) {
    if (this.compose || e.target !== this.root) return;
    const list = this.selMsgs(), m = this.primary();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); this.step(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter' && list.length && !this.msgId) { e.preventDefault(); this.open(m || list[0], e.altKey); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && list.length) { e.preventDefault(); this.trashAll(list); }
    else if (e.key === 'Escape' && this.msgId) this.back();
    else if (e.key === 'Escape' && this.sel.size) { this.sel.clear(); this.syncSel(); this.emit(); }
    else if (e.key.toLowerCase() === 'a' && modDown(e) && !this.msgId) { e.preventDefault(); this.selectAll(); }
  }

  // ------------------------------------------------------------------ message actions (one or many)
  afterRemoval(ids) {
    // messages left this mailbox: keep the reader moving
    const gone = new Set(ids);
    const vis = new Set(this.visible().map(m => m.id));
    if (this.msgId && gone.has(this.msgId) && !vis.has(this.msgId)) {
      const date = msg(this.msgId)?.date || Infinity;
      const rows = this.rows();
      const next = rows.find(r => r.m.date < date) || rows[0];
      if (next) this.open(next.m); else this.back();
    }
    ids.forEach(id => { if (!vis.has(id)) this.sel.delete(id); });
  }
  /** Move messages to another mailbox; it can be undone, so it happens at once with an Undo toast. */
  moveAll(list, box) {
    list = list.filter(m => m && m.box !== box);
    if (!list.length) return;
    if (box === 'flagged') { list.forEach(m => updateMessage(m.id, { flagged: true })); toast(`Flagged ${plural(list.length, 'message')}`); return; }
    if (isSmartBox(box)) return;
    const undo = list.map(m => ({ id: m.id, from: m.box, unflag: (box === 'junk' || box === 'trash') && m.flagged, snooze: m.snooze }));
    undo.forEach(u => { if (u.unflag) updateMessage(u.id, { flagged: false }); if (u.snooze && box !== 'snoozed') vfs.setProp(u.id, 'snooze', null); moveMessage(u.id, box); });
    this.afterRemoval(list.map(m => m.id));
    const n = list.length > 1 ? `${list.length} messages` : '';
    const said = box === 'archive' ? `Archived${n ? ' ' + n : ''}` : `Moved ${n ? n + ' ' : ''}to ${boxName(box)}`;
    toast(said, { undo: () => undo.forEach(u => { if (!msg(u.id)) return; moveMessage(u.id, u.from); if (u.unflag) updateMessage(u.id, { flagged: true }); if (u.snooze) vfs.setProp(u.id, 'snooze', u.snooze); }) });
  }
  move(m, box) { this.moveAll([m], box); }
  archive(m) { this.moveAll([m], 'archive'); }
  /** Move to Trash; what is already in Trash is deleted for good (asks first). */
  async trashAll(list) {
    list = list.filter(Boolean);
    const gone = list.filter(m => m.box === 'trash'), rest = list.filter(m => m.box !== 'trash');
    if (gone.length) {
      const one = gone.length === 1;
      if (!(await this.ctx.confirm({ title: one ? 'Delete this message for good?' : `Delete ${gone.length} messages for good?`, message: `${one ? `“${gone[0].subject || '(no subject)'}” will be removed.` : 'They will be removed.'} This can’t be undone.`, ok: 'Delete', danger: true }))) return;
      gone.forEach(m => deleteMessage(m.id));
      this.afterRemoval(gone.map(m => m.id));
    }
    if (rest.length) this.moveAll(rest, 'trash');
  }
  trash(m) { return this.trashAll([m]); }
  flagAll(list) { const on = !list.every(m => m.flagged); list.forEach(m => updateMessage(m.id, { flagged: on })); }
  flag(m) { this.flagAll([m]); }
  readAll(list, read) { list.filter(m => m.read !== read).forEach(m => updateMessage(m.id, { read })); }
  toggleRead(m) { updateMessage(m.id, { read: !m.read }); }
  junk(m) { this.move(m, m.box === 'junk' ? 'inbox' : 'junk'); }
  snoozeAll(list, key) {
    const t = snoozeTimes()[key];
    if (!t || !list.length) return;
    const undo = list.map(m => ({ id: m.id, from: m.box, snooze: m.snooze }));
    list.forEach(m => snoozeMessage(m.id, t));
    this.afterRemoval(list.map(m => m.id));
    toast(`Snoozed ${list.length > 1 ? list.length + ' messages ' : ''}until ${new Date(t).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`,
      { undo: () => undo.forEach(u => { if (!msg(u.id)) return; vfs.setProp(u.id, 'snooze', u.snooze || null); moveMessage(u.id, u.from); }) });
  }
  unsnoozeAll(list) { list.forEach(m => unsnoozeMessage(m.id)); this.afterRemoval(list.map(m => m.id)); toast(list.length > 1 ? `${list.length} messages are back in the Inbox` : 'Back in the Inbox'); }
  async emptyTrash() {
    const n = inBox('trash').length;
    if (!n || !(await this.ctx.confirm({ title: `Erase ${plural(n, 'message')} in Trash?`, message: 'This can’t be undone.', ok: 'Empty Trash', danger: true }))) return;
    inBox('trash').forEach(m => deleteMessage(m.id));
  }
  async newMailbox() {
    const name = await this.ctx.prompt({ title: 'New Mailbox', message: 'Mailboxes keep messages you move into them.', value: 'Untitled', ok: 'Create' });
    if (!name) return;
    this.openBox(newMailbox(name));
  }
  /** Save the current search (or a typed one) as a smart mailbox: a smart folder in Home/Mail. */
  async saveSmart() {
    const q = this.q.trim();
    const content = h('div', { class: 'mail-smartsheet' });
    const nameIn = h('input', { class: 'field field-full', value: q && !isStructured(q) ? q[0].toUpperCase() + q.slice(1) : 'Smart Mailbox', 'aria-label': 'Name' });
    const qIn = h('input', { class: 'field field-full', value: q, placeholder: 'from:maya is:unread', spellcheck: false, 'aria-label': 'Search' });
    content.append(h('label', null, 'Name'), nameIn, h('label', null, 'Messages that match'), qIn,
      h('p', null, 'Same search language as Files: from:, to:, subject:, is:unread, is:flagged, has:attachments, mailbox:Inbox, date:week…'));
    const r = await this.ctx.sheet({ title: 'Save as Smart Mailbox', message: 'A smart mailbox is a saved search: it always shows the messages that match.', content, width: 420,
      buttons: [{ label: 'Cancel', cancel: true, value: null }, { label: 'Save', primary: true, value: () => ({ name: nameIn.value.trim(), q: qIn.value.trim() }) }] });
    if (!r?.name || !r.q) return;
    const id = newSmartMailbox(r.name, r.q);
    this.q = '';
    this.openBox(id);
    toast(`Smart mailbox “${r.name}” saved in Home/Mail`);
  }
  async editSmart(b) {
    const v = await this.ctx.prompt({ title: `Edit “${b.name}”`, message: 'Messages that match this search are shown.', value: vfs.get(b.folder)?.meta.query || '', ok: 'Save' });
    if (v == null || !v.trim()) return;
    vfs.update(b.folder, { meta: { ...vfs.get(b.folder).meta, query: /\bkind:/.test(v) ? v.trim() : `kind:mail ${v.trim()}` } });
  }
  async renameBox(b) {
    const v = await this.ctx.prompt({ title: 'Rename Mailbox', value: b.name, ok: 'Rename' });
    if (v && v.trim()) vfs.rename(b.folder, v.trim());
  }
  async deleteBox(b) {
    const n = b.smart ? 0 : inBox(b.id).length;
    if (!(await this.ctx.confirm({ title: `Delete the mailbox “${b.name}”?`, message: b.smart ? 'The saved search is removed; the messages stay where they are.' : n ? `Its ${plural(n, 'message')} will be deleted too. This can’t be undone.` : 'This can’t be undone.', ok: 'Delete', danger: true }))) return;
    if (this.box === b.id) this.openBox('inbox');
    vfs.remove(b.folder);
  }
  markBoxRead(b) { this.readAll(inBox(b.id), true); }
  saveAttachment(m, i) {
    const a = m.attachments[i];
    if (!a) return null;
    if (a.vfsId && vfs.get(a.vfsId)) return vfs.get(a.vfsId);
    const n = vfs.create('downloads', a.name, { kind: a.kind, content: a.content || '' });
    updateMessage(m.id, { attachments: m.attachments.map((x, j) => (j === i ? { ...x, vfsId: n.id } : x)) });
    return n;
  }
  openAttachment(m, i) { const n = this.saveAttachment(m, i); if (n) this.ctx.openNode(n); }

  reply(m, all = false) {
    const mine = account().email;
    const to = m.box === 'sent' ? m.to : [m.from];
    const cc = all ? [...m.to, ...(m.cc || [])].filter(a => a.email !== mine && !to.some(t => t.email === a.email)) : [];
    this.ctx.open('mail', { compose: { to: formatAddresses(to), cc: formatAddresses(cc), subject: /^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject, body: quote(m), replyTo: m.id } });
  }
  forward(m) {
    this.ctx.open('mail', { compose: { to: '', subject: 'Fwd: ' + m.subject, body: `\n\n---------- Forwarded message ----------\nFrom: ${nameFor(m.from)} <${m.from.email}>\nDate: ${longWhen(m.date)}\nSubject: ${m.subject}\n\n${m.body}`, attachments: m.attachments.map(a => ({ ...a })) } });
  }
  /** A new message is a new document: it always gets its own window. */
  newMessage(fields = {}) { this.ctx.open('mail', { compose: fields }); }
  /** Mail merge: a new compose document whose To is a Contacts search. */
  mailMerge(query = 'kind:contact group:Friends') { this.ctx.open('mail', { compose: { merge: query, subject: '', body: 'Hi {first},\n\n' } }); }
  messageContact(addr) {
    let c = byEmail(addr.email);
    if (!c) c = addContact({ name: addr.name || addr.email, email: addr.email });
    this.ctx.open('messages', { with: c.id });
  }

  // ------------------------------------------------------------------ rules
  async rulesSheet() {
    const list = rules().map(r => ({ ...r }));
    const targets = () => [...allBoxes().filter(b => !b.smart && b.id !== 'drafts' && b.id !== 'sent').map(b => b.name), 'Flag', 'Mark as Read'];
    const wrap = h('div', { class: 'mail-rules' });
    const draw = () => {
      wrap.replaceChildren(...[
        ...list.map((r, i) => {
          const q = h('input', { class: 'field', value: r.query, placeholder: 'from:someone@example.com', spellcheck: false, 'aria-label': 'Messages that match' });
          q.addEventListener('input', () => { r.query = q.value; });
          const sel = h('select', { class: 'field', 'aria-label': 'Then' }, [...new Set([...targets(), r.action])].map(t => h('option', { value: t, selected: t === r.action }, (t === 'Flag' || t === 'Mark as Read' ? '' : 'Move to ') + t)));
          sel.addEventListener('change', () => { r.action = sel.value; });
          const x = h('button', { class: 'mail-rule-x', title: 'Remove rule', 'aria-label': 'Remove rule' }, icon('x', 13, 2.4));
          x.addEventListener('click', () => { list.splice(i, 1); draw(); });
          return h('div', { class: 'mail-rule' }, q, h('span', { class: 'mail-rule-arrow' }, '→'), sel, x);
        }),
        list.length ? null : h('p', { class: 'mail-rules-empty' }, 'No rules yet.'),
        h('div', { class: 'mail-rules-foot' },
          h('button', { class: 'btn', onclick: () => { list.push({ query: this.q.trim() || '', action: 'Junk' }); draw(); wrap.querySelector('.mail-rule:last-of-type input')?.focus(); } }, icon('plus', 14, 2.2), 'Add Rule'),
          h('button', { class: 'btn', onclick: () => { saveRules(list); const n = vfs.get(RULES_ID); if (n) this.ctx.openNode(n); wrap.closest('.sheet')?.querySelector('[data-cancel], .btn:not(.primary)')?.click(); } }, icon('file-text', 14), 'Edit as Text'))].filter(Boolean));
    };
    draw();
    const ok = await this.ctx.sheet({ title: 'Rules', message: 'Rules sort incoming mail. They are kept as text in Home/Mail/Rules.txt.', content: wrap, width: 540,
      buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: 'Save', primary: true, value: true }] });
    if (!ok) return;
    saveRules(list);
    toast(`Saved ${plural(list.filter(r => r.query.trim()).length, 'rule')}`);
  }
  applyRulesToInbox() {
    const done = applyRules(inBox('inbox').map(m => m.id));
    const moved = done.filter(d => d.box).length;
    toast(done.length ? `Rules changed ${plural(done.length, 'message')}${moved ? ` (${moved} moved)` : ''}` : 'No message matched a rule');
  }

  // ------------------------------------------------------------------ drops onto the mailbox list
  boxAccepts(b, p) {
    if (p?.type !== 'file') return false;
    const ids = p.ids?.length ? p.ids : [p.id];
    if (!ids.every(id => vfs.get(id)?.kind === 'mail')) return false;
    if (b.smart) return b.id === 'flagged';
    return ids.some(id => msg(id)?.box !== b.id);
  }
  dropOnBox(b, p) {
    const list = (p.ids?.length ? p.ids : [p.id]).map(msg).filter(Boolean);
    this.moveAll(list, b.id);
  }
  /** The mailboxes in the inspector take dragged messages (the panel shows this window's inspector). */
  registerBoxDrops() {
    if (!this.ctx.isActive?.() || this.compose) return;
    const sec = document.querySelector('#panel .insp-section[data-title="Mailboxes"]');
    if (!sec) return;
    const boxes = allBoxes();
    sec.querySelectorAll('.ilist .li').forEach((el, i) => {
      const b = boxes[i];
      if (!b) return;
      dnd.register(el, { accepts: p => { const cur = allBoxes().find(x => x.id === b.id); return !!cur && this.boxAccepts(cur, p); }, onDrop: p => this.dropOnBox(b, p) });
    });
  }

  // ------------------------------------------------------------------ compose (a document window)
  startCompose(c) {
    const acc = account();
    this.compose = { id: c.id || null, to: c.to || '', cc: c.cc || '', subject: c.subject || '', body: c.body ?? '', attachments: c.attachments || [], replyTo: c.replyTo || null, priority: c.priority || 'normal', receipt: !!c.receipt, signature: c.signature ?? true, merge: c.merge ?? null };
    if (!c.id && this.compose.signature && acc.signature && !c.keepBody) this.compose.body = c.merge != null ? this.compose.body + '\n\n' + acc.signature : '\n\n' + acc.signature + this.compose.body;
    this.dirty = false;
  }
  draftFields(m) { return { id: m.id, to: formatAddresses(m.to), cc: formatAddresses(m.cc), subject: m.subject, body: m.body, attachments: m.attachments.map(a => ({ ...a })), priority: m.priority, receipt: m.receipt, replyTo: m.replyTo, keepBody: true }; }
  editDraft(m) {
    const open = wm.list().find(w => w.appId === 'mail' && w.inst.compose?.id === m.id); // already being written
    if (open) { wm.focus(open.id); return; }
    this.ctx.open('mail', { compose: this.draftFields(m) });
  }
  renderCompose() {
    const c = this.compose;
    this.ctx.setTitle(c.merge != null ? `Mail Merge${c.subject ? ': ' + c.subject : ''}` : c.subject || 'New Message');
    if (this.composeEl) { this.renderAttachments(); return; }
    const line = (lbl, key, ph) => {
      const inp = h('input', { class: 'mc-in', value: c[key], placeholder: ph, spellcheck: key === 'subject', 'aria-label': lbl });
      inp.addEventListener('input', () => { c[key] = inp.value; this.touch(key === 'subject'); });
      return [h('div', { class: 'mc-line' }, h('label', null, lbl), inp), inp];
    };
    const merging = c.merge != null;
    const [toL, to] = merging ? line('To', 'merge', 'Contacts search, e.g. kind:contact group:Friends') : line('To', 'to', 'Name or address — or pick people in the inspector');
    const [ccL, cc] = merging ? [null, null] : line('Cc', 'cc', '');
    if (merging) { to.spellcheck = false; toL.classList.add('mc-merge'); }
    const [suL, su] = line('Subject', 'subject', '');
    this.toEl = to; this.ccEl = cc;
    this.bodyEl = h('textarea', { class: 'mc-body', placeholder: 'Write your message…', 'aria-label': 'Message' });
    this.bodyEl.value = c.body;
    this.bodyEl.addEventListener('input', () => { c.body = this.bodyEl.value; this.touch(); });
    // until you type, a click below the signature/quote puts the caret at the top, where the reply goes
    const pristine = c.body;
    const toTop = () => { if (this.bodyEl.value === pristine && pristine.startsWith('\n') && this.bodyEl.selectionStart === pristine.length && this.bodyEl.selectionEnd === pristine.length) this.bodyEl.setSelectionRange(0, 0); };
    this.bodyEl.addEventListener('mouseup', toTop);
    this.bodyEl.addEventListener('focus', () => setTimeout(toTop));
    this.bodyEl.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this.send(); } });
    this.attEl = h('div', { class: 'mail-atts mc-atts' });
    this.composeEl = h('div', { class: 'mail-compose' }, h('div', { class: 'mc-head' }, toL, ccL, suL), this.bodyEl, this.attEl);
    this.root.className = 'mail mail-composing';
    this.root.replaceChildren(this.composeEl);
    this.renderAttachments();
    setTimeout(() => (c.to || merging ? this.bodyEl : to).focus({ preventScroll: true }), 60);
    if (c.to) this.bodyEl.setSelectionRange(0, 0);
    if (merging) this.bodyEl.setSelectionRange(this.bodyEl.value.length, this.bodyEl.value.length);
  }
  renderAttachments() {
    const c = this.compose;
    this.attEl.replaceChildren(...c.attachments.map((a, i) => h('span', { class: 'att-chip' }, icon(a.kind === 'image' ? 'image' : 'paperclip', 15), h('span', null, a.name),
      h('button', { class: 'att-x', title: 'Remove', onclick: () => { c.attachments.splice(i, 1); this.touch(); this.renderAttachments(); this.emit(); } }, icon('x', 12, 2.4)))));
  }
  touch(retitle = false) {
    this.dirty = true;
    if (retitle) this.ctx.setTitle(this.compose.merge != null ? `Mail Merge${this.compose.subject ? ': ' + this.compose.subject : ''}` : this.compose.subject || 'New Message');
    clearTimeout(this.draftT);
    if (this.compose.merge == null) this.draftT = setTimeout(() => this.saveDraft(true), 1500);
    this.emitT ||= requestAnimationFrame(() => { this.emitT = 0; this.emit(); });
  }
  composedMessage() {
    const c = this.compose, acc = account();
    return { date: Date.now(), from: { name: acc.name, email: acc.email }, to: parseAddresses(c.to), cc: parseAddresses(c.cc), subject: c.subject.trim(), body: c.body, read: true, flagged: false, attachments: c.attachments.map(a => ({ ...a })), priority: c.priority, receipt: c.receipt, replyTo: c.replyTo };
  }
  saveDraft(quiet = false) {
    clearTimeout(this.draftT);
    const c = this.compose;
    if (c.merge != null) { if (!quiet) this.mergeOut('drafts'); return; }
    if (!c.to.trim() && !c.subject.trim() && !c.body.replace(account().signature, '').trim() && !c.id) return;
    const existing = c.id && msg(c.id);
    const m = this.composedMessage();
    if (existing) { updateMessage(c.id, m); if (existing.box !== 'drafts') moveMessage(c.id, 'drafts'); }
    else c.id = createMessage('drafts', m).id;
    this.dirty = false;
    this.savedAt = Date.now();
    this.emit();
    if (!quiet) toast('Saved to Drafts');
  }
  /** Mail merge: one message per contact the To search finds, placeholders filled in. */
  async mergeOut(box) {
    const c = this.compose, list = mergeRecipients(c.merge);
    if (!list.length) { await this.ctx.confirm({ title: 'Nobody to write to', message: 'The search in To finds no contacts with an email address. Try kind:contact group:Friends.', ok: 'OK' }); return; }
    if (!c.subject.trim() && !(await this.ctx.confirm({ title: 'No subject?', message: `${plural(list.length, 'message')} will have no subject.`, ok: box === 'sent' ? 'Send' : 'Create' }))) return;
    if (box === 'sent' && !(await this.ctx.confirm({ title: `Send ${plural(list.length, 'message')}?`, message: `To ${list.map(p => p.name.split(' ')[0]).join(', ')} — each gets their own copy with the placeholders filled in.`, ok: `Send ${list.length}` }))) return;
    const base = this.composedMessage();
    const made = list.map(p => createMessage(box, { ...base, to: [{ name: p.name, email: p.email }], cc: [], subject: fillMerge(c.subject, p), body: fillMerge(c.body, p) }));
    this.dirty = false;
    if (box === 'sent') { toast(`Sent ${plural(made.length, 'message')}`); made.slice(0, 2).forEach(scheduleReplies); this.ctx.close(); }
    else toast(`Created ${plural(made.length, 'draft')} in Drafts`, { undo: () => made.forEach(m => msg(m.id) && deleteMessage(m.id)) });
  }
  async send() {
    const c = this.compose;
    if (c.merge != null) return this.mergeOut('sent');
    const to = parseAddresses(c.to);
    const bad = [...to, ...parseAddresses(c.cc)].filter(a => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email));
    if (!to.length) { await this.ctx.confirm({ title: 'Add a recipient', message: 'Type an address in To, or pick someone under Add Recipients in the inspector.', ok: 'OK' }); this.toEl.focus(); return; }
    if (bad.length) { await this.ctx.confirm({ title: 'Check the addresses', message: `“${bad[0].email}” doesn’t look like an email address.`, ok: 'OK' }); return; }
    if (!c.subject.trim() && !(await this.ctx.confirm({ title: 'Send without a subject?', ok: 'Send' }))) return;
    clearTimeout(this.draftT);
    let m;
    if (c.id && msg(c.id)) { updateMessage(c.id, this.composedMessage()); moveMessage(c.id, 'sent'); m = msg(c.id); } // the draft file becomes the sent message
    else m = createMessage('sent', this.composedMessage());
    if (c.replyTo && msg(c.replyTo)) updateMessage(c.replyTo, { replied: true });
    this.dirty = false;
    this.sent = true;
    toast('Message sent');
    scheduleReplies(m);
    this.ctx.close();
  }
  async discard({ ask = true } = {}) {
    const c = this.compose;
    if (ask && (c.body.trim() || c.subject.trim()) && !(await this.ctx.confirm({ title: 'Discard this message?', message: 'The draft will be deleted.', ok: 'Discard', danger: true }))) return;
    clearTimeout(this.draftT);
    if (c.id && msg(c.id)) deleteMessage(c.id);
    this.dirty = false;
    this.ctx.close();
  }
  addRecipient(person, field = 'to') {
    const c = this.compose;
    const list = parseAddresses(c[field]);
    if (list.some(a => a.email === person.email)) { c[field] = formatAddresses(list.filter(a => a.email !== person.email)); }
    else c[field] = formatAddresses([...list, { name: person.name, email: person.email }]);
    const el = field === 'to' ? this.toEl : this.ccEl;
    if (el) el.value = c[field];
    this.touch();
  }
  attach(n) {
    if (!n || n.type === 'dir') return;
    this.compose.attachments.push({ name: n.name, kind: n.kind, vfsId: n.id, content: n.kind === 'link' ? n.url : n.content });
    this.touch(); this.renderAttachments(); this.emit();
  }
  async attachSheet() {
    const files = vfs.all().filter(n => n.type !== 'dir').sort((a, b) => b.modified - a.modified);
    let chosen = null;
    const list = h('div', { class: 'sheet-list' }, files.map(n => {
      const b = h('button', null, icon(n.kind === 'image' ? 'image' : n.kind === 'link' ? 'link' : 'file-text', 16), h('span', null, n.name), h('small', null, vfs.pathOf(n.parent)));
      b.addEventListener('click', () => { chosen = n; list.querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); });
      b.addEventListener('dblclick', () => list.closest('.sheet').querySelector('.btn.primary').click());
      return b;
    }));
    const ok = await this.ctx.sheet({ title: 'Attach File', message: 'Choose a file — or drop files from Files onto the message.', content: list, width: 440, buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: 'Attach', primary: true, value: true }] });
    if (ok && chosen) this.attach(chosen);
  }

  // ------------------------------------------------------------------ drops
  acceptsDrop(p) {
    if (p.type === 'file') {
      const ids = p.ids?.length ? p.ids : [p.id];
      const nodes = ids.map(id => vfs.get(id)).filter(Boolean);
      if (!nodes.length || nodes.some(n => n.type === 'dir')) return false;
      if (this.compose) return this.compose.merge == null;
      if (nodes.every(n => n.kind === 'mail')) return isSmartBox(this.box) ? this.box === 'flagged' : nodes.some(n => msg(n.id)?.box !== this.box);
      return nodes.length === 1;
    }
    return p.type === 'link' || p.type === 'text';
  }
  onDrop(p) {
    const ids = p.type === 'file' ? (p.ids?.length ? p.ids : [p.id]) : [];
    if (this.compose) {
      if (p.type === 'file') ids.forEach(id => this.attach(vfs.get(id)));
      else { const t = p.type === 'link' ? `${p.title ? p.title + '\n' : ''}${p.url}` : p.text; this.insertText(t); }
      return;
    }
    if (p.type === 'file' && ids.every(id => vfs.get(id)?.kind === 'mail')) { this.moveAll(ids.map(msg).filter(Boolean), this.box); return; } // message files: file them in this mailbox
    if (p.type === 'file') { const n = vfs.get(p.id); this.ctx.open('mail', { compose: { subject: n.name.replace(/\.[^.]+$/, ''), attachments: [{ name: n.name, kind: n.kind, vfsId: n.id, content: n.kind === 'link' ? n.url : n.content }] } }); }
    else this.ctx.open('mail', { compose: { subject: p.type === 'link' ? p.title || p.url : '', body: '\n\n' + (p.type === 'link' ? p.url : p.text) } });
  }
  insertText(t) {
    const b = this.bodyEl, s = b.selectionStart ?? b.value.length;
    b.value = b.value.slice(0, s) + t + b.value.slice(b.selectionEnd ?? s);
    this.compose.body = b.value;
    this.touch();
  }

  // ------------------------------------------------------------------ menus
  moveItems(list, { header = true } = {}) {
    const here = list.length && list.every(m => m.box === list[0].box) ? list[0].box : null;
    return [header ? { header: 'Move to' } : null, ...allBoxes().filter(b => !b.smart && !['drafts', 'sent', 'snoozed'].includes(b.id) && b.id !== here).map(b => ({ label: b.name, icon: b.icon, action: () => this.moveAll(list, b.id) }))].filter(Boolean);
  }
  snoozeItems(list) {
    if (list.length && list.every(m => m.box === 'snoozed')) return [{ header: 'Snooze' }, { label: 'Back to Inbox Now', icon: 'mailbox', action: () => this.unsnoozeAll(list) }];
    return [{ header: 'Snooze' }, ...SNOOZES.map(([k]) => ({ label: snoozeLabel(k), icon: 'clock', disabled: !list.length, action: () => this.snoozeAll(list, k) }))];
  }
  getMenu() {
    const newMsg = { label: 'New Message', icon: 'mail', shortcut: 'Alt+N', action: () => this.newMessage() };
    if (this.compose) {
      const c = this.compose;
      const draft = c.id && msg(c.id);
      return [
        { title: 'File', items: [
          newMsg,
          '-',
          c.merge != null ? { label: 'Create Drafts', icon: 'save', shortcut: 'Mod+S', action: () => this.mergeOut('drafts') } : { label: 'Save Draft', icon: 'save', shortcut: 'Mod+S', action: () => this.saveDraft() },
          c.merge != null ? null : { label: 'Attach File…', icon: 'paperclip', action: () => this.attachSheet() },
          { label: 'Show in Files', icon: 'folder', disabled: !draft, action: () => this.ctx.reveal(c.id) },
          '-',
          { label: 'Discard', icon: 'trash', action: () => this.discard() },
        ].filter(Boolean) },
        { title: 'Message', items: [
          { label: c.merge != null ? 'Send All' : 'Send', icon: 'send', shortcut: 'Mod+Enter', inEditable: true, action: () => this.send() },
        ] },
      ];
    }
    const list = this.selMsgs(), m = this.primary(), n = list.length;
    const inTrash = n && list.every(x => x.box === 'trash');
    return [
      { title: 'File', items: [
        newMsg,
        { label: 'Open in New Window', icon: 'external', disabled: !n, action: () => list.forEach(x => this.open(x, true)) },
        '-',
        { label: 'Show in Files', icon: 'folder', disabled: n !== 1, action: () => this.ctx.reveal(list[0].id) },
        '-',
        { label: inTrash ? 'Delete…' : 'Move to Trash', icon: 'trash', shortcut: 'Mod+Backspace', disabled: !n, action: () => this.trashAll(list) },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', disabled: !!this.msgId, action: () => this.selectAll() },
        { label: 'Select None', disabled: !this.sel.size || !!this.msgId, action: () => { this.sel.clear(); this.syncSel(); this.emit(); } },
      ] },
      { title: 'View', items: [
        { label: 'Group by Conversation', checked: threadsOn(), action: () => { account().threads = !threadsOn(); saveAccount(); } },
        { label: 'Expand All Conversations', disabled: !threadsOn() || !!this.msgId, action: () => { groupThreads(this.visible()).forEach(g => g.msgs.length > 1 && this.expanded.add(g.key)); this.render(); } },
        { label: 'Collapse All Conversations', disabled: !this.expanded.size || !!this.msgId, action: () => { this.expanded.clear(); this.render(); } },
      ] },
      { title: 'Message', items: [
        { label: 'Reply', shortcut: 'Alt+R', disabled: !m, action: () => this.reply(m) },
        { label: 'Reply All', shortcut: 'Alt+Shift+R', disabled: !m, action: () => this.reply(m, true) },
        { label: 'Forward', shortcut: 'Alt+Shift+F', disabled: !m, action: () => this.forward(m) },
        '-',
        { label: n && list.every(x => x.flagged) ? 'Unflag' : 'Flag', disabled: !n, action: () => this.flagAll(list) },
        { label: n && list.some(x => !x.read) ? 'Mark as Read' : 'Mark as Unread', disabled: !n, action: () => this.readAll(list, list.some(x => !x.read)) },
        { label: 'Archive', disabled: !n || list.every(x => x.box === 'archive'), action: () => this.moveAll(list, 'archive') },
        { label: m?.box === 'junk' ? 'Not Junk' : 'Move to Junk', disabled: !n, action: () => this.moveAll(list, m?.box === 'junk' ? 'inbox' : 'junk') },
        ...this.snoozeItems(list),
        '-',
        { label: 'Mail Merge…', icon: 'users', action: () => this.mailMerge() },
      ] },
      { title: 'Mailbox', items: [
        { label: 'Get Mail', icon: 'download', action: getMail, pin: true },
        '-',
        ...allBoxes().map(b => ({ label: b.name, icon: b.icon, checked: this.box === b.id, action: () => this.openBox(b.id) })),
        '-',
        { label: 'New Mailbox…', icon: 'folder-plus', action: () => this.newMailbox() },
        { label: 'Save as Smart Mailbox…', icon: 'search', action: () => this.saveSmart() },
        '-',
        { label: 'Rules…', icon: 'sliders', action: () => this.rulesSheet() },
        { label: 'Apply Rules to Inbox', action: () => this.applyRulesToInbox() },
        { label: 'Empty Trash…', icon: 'trash', disabled: !inBox('trash').length, action: () => this.emptyTrash() },
      ] },
    ];
  }

  /** Right-click: a message row (or the selection), the message being read, or the mailbox. */
  getContextMenu(e) {
    if (this.compose) return null; // text fields keep the browser's menu
    if (String(window.getSelection?.() || '').trim() && e.target.closest('.mail-body')) return null; // copy selected text
    const rowEl = e.target.closest('.mrow');
    let list;
    if (rowEl) {
      const r = this.rowList[+rowEl.dataset.i];
      if (!r) return null;
      if (!r.ids.every(id => this.sel.has(id))) { this.sel = new Set(r.ids); this.anchor = +rowEl.dataset.i; this.syncSel(); this.emit(); }
      list = this.selMsgs();
    } else if (this.msgId) {
      const card = e.target.closest('.mail-tmsg');
      list = [msg(card?.dataset.id || this.msgId)].filter(Boolean);
    }
    if (list?.length > 1) {
      return [
        { header: `${list.length} Messages` },
        { label: 'Open All', icon: 'external', action: () => list.forEach(x => this.open(x, true)) },
        '-',
        { label: list.some(x => !x.read) ? 'Mark as Read' : 'Mark as Unread', icon: 'mail', action: () => this.readAll(list, list.some(x => !x.read)) },
        { label: list.every(x => x.flagged) ? 'Unflag' : 'Flag', icon: 'flag', action: () => this.flagAll(list) },
        { label: 'Archive', icon: 'archive', action: () => this.moveAll(list, 'archive') },
        ...this.snoozeItems(list),
        ...this.moveItems(list),
        '-',
        { label: list.every(x => x.box === 'trash') ? 'Delete…' : 'Move to Trash', icon: 'trash', danger: true, action: () => this.trashAll(list) },
      ];
    }
    if (list?.length === 1) {
      const m = list[0];
      if (m.box === 'drafts') return [
        { label: 'Continue Writing', icon: 'pencil', action: () => this.editDraft(m) },
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(m.id) },
        '-',
        { label: 'Move to Trash', icon: 'trash', danger: true, action: () => this.trash(m) },
      ];
      return [
        this.msgId ? null : { label: 'Open', icon: 'eye', action: () => this.open(m) },
        { label: 'Open in New Window', icon: 'external', action: () => this.open(m, true) },
        '-',
        { label: 'Reply', icon: 'reply', action: () => this.reply(m) },
        { label: 'Reply All', icon: 'reply-all', action: () => this.reply(m, true) },
        { label: 'Forward', icon: 'forward', action: () => this.forward(m) },
        '-',
        { label: m.read ? 'Mark as Unread' : 'Mark as Read', icon: 'mail', action: () => this.toggleRead(m) },
        { label: m.flagged ? 'Unflag' : 'Flag', icon: 'flag', action: () => this.flag(m) },
        { label: 'Archive', icon: 'archive', disabled: m.box === 'archive', action: () => this.archive(m) },
        { label: m.box === 'junk' ? 'Not Junk' : 'Move to Junk', icon: 'junk', action: () => this.junk(m) },
        ...this.snoozeItems([m]),
        ...this.moveItems([m]),
        '-',
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(m.id) },
        { label: m.box === 'trash' ? 'Delete…' : 'Move to Trash', icon: 'trash', danger: true, action: () => this.trash(m) },
      ].filter(Boolean);
    }
    // empty space: the mailbox
    return [
      { label: 'New Message', icon: 'mail', action: () => this.newMessage() },
      { label: 'Get Mail', icon: 'download', action: getMail },
      '-',
      { label: 'Select All', disabled: !!this.msgId, action: () => this.selectAll() },
      { label: 'Group by Conversation', checked: threadsOn(), action: () => { account().threads = !threadsOn(); saveAccount(); } },
      '-',
      { label: 'Save as Smart Mailbox…', icon: 'search', action: () => this.saveSmart() },
      this.box === 'inbox' ? { label: 'Apply Rules to Inbox', action: () => this.applyRulesToInbox() } : null,
      this.box === 'trash' ? { label: 'Empty Trash…', icon: 'trash', danger: true, disabled: !inBox('trash').length, action: () => this.emptyTrash() } : null,
    ].filter(Boolean);
  }
  /** Right-click on a mailbox in the inspector. */
  boxMenu(b) {
    return [
      { label: 'Open', icon: 'mailbox', action: () => this.openBox(b.id) },
      { label: 'Open in New Window', icon: 'external', action: () => this.openBox(b.id, true) },
      '-',
      { label: 'Mark All as Read', icon: 'mail', disabled: !unread(b.id), action: () => this.markBoxRead(b) },
      b.smart && b.custom ? { label: 'Edit Search…', icon: 'search', action: () => this.editSmart(b) } : null,
      b.custom ? { label: 'Rename…', icon: 'pencil', action: () => this.renameBox(b) } : null,
      b.id === 'trash' ? { label: 'Empty Trash…', icon: 'trash', disabled: !inBox('trash').length, action: () => this.emptyTrash() } : null,
      b.id === 'inbox' ? { label: 'Apply Rules to Inbox', action: () => this.applyRulesToInbox() } : null,
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(b.folder) },
      b.custom ? '-' : null,
      b.custom ? { label: 'Delete Mailbox…', icon: 'trash', danger: true, action: () => this.deleteBox(b) } : null,
    ].filter(Boolean);
  }

  // ------------------------------------------------------------------ inspector
  getInspector() {
    return { scope: 'mail', sections: this.compose ? (this.compose.merge != null ? this.mergeInspector() : this.composeInspector()) : this.boxInspector() };
  }
  boxInspector() {
    const acc = account();
    const list = this.selMsgs(), m = this.primary();
    const reading = !!this.msgId;
    const rows = this.rowList || this.rows();
    const idx = rows.findIndex(r => r.ids.includes(this.msgId));
    const snoozeSel = (msgs) => msgs.every(x => x.box === 'snoozed')
      ? { type: 'buttons', id: 'unsnooze', grow: true, buttons: [{ label: 'Back to Inbox Now', icon: 'mailbox', action: () => this.unsnoozeAll(msgs) }] }
      : { type: 'select', id: 'snooze', label: 'Snooze', value: '', options: [{ value: '', label: 'Not snoozed' }, ...SNOOZES.map(([k]) => ({ value: k, label: snoozeLabel(k) }))], onChange: v => v && this.snoozeAll(msgs, v) };
    const sections = [
      // 1 · always open: where am I, how do I move
      { title: 'Mailboxes', action: { icon: 'plus', title: 'New Message (Alt+N)', action: () => this.newMessage() }, fields: [
        reading ? { type: 'buttons', id: 'nav', buttons: [
          { icon: 'arrow-left', title: `Back to ${boxName(this.box)} (Esc)`, action: () => this.back() },
          { icon: 'chevron-up', title: 'Newer (↑)', disabled: idx <= 0, action: () => this.step(-1) },
          { icon: 'chevron-down', title: 'Older (↓)', disabled: idx < 0 || idx >= rows.length - 1, action: () => this.step(1) },
        ] } : null,
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search mail', onInput: v => { this.q = v; if (this.msgId) this.msgId = null; this.render(); } },
        this.q.trim() ? { type: 'buttons', id: 'savesmart', grow: true, buttons: [{ label: 'Save as Smart Mailbox…', icon: 'search', action: () => this.saveSmart() }] } : null,
        { type: 'segmented', id: 'filter', value: this.filter, options: [{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }, { value: 'flagged', label: 'Flagged' }, { value: 'attach', icon: 'paperclip', title: 'With attachments' }], onChange: v => { this.filter = v; this.msgId = null; this.render(); } },
        { type: 'list', id: 'boxes', items: allBoxes().map(b => {
          const n = b.id === 'drafts' || b.id === 'snoozed' ? inBox(b.id).length : b.id === 'sent' || b.id === 'archive' || b.id === 'trash' ? 0 : unread(b.id);
          return { id: b.id, label: b.name, icon: b.icon, active: b.id === this.box, badge: n || null, action: e => this.openBox(b.id, e?.altKey), menu: () => this.boxMenu(b) };
        }) },
        { type: 'note', id: 'althint', text: 'Alt + double-click opens in a new window. Drag messages onto a mailbox to move them.' },
      ] },
    ];
    // 2 · open: the selection and what you do with it
    if (!reading && list.length > 1) {
      const allFlag = list.every(x => x.flagged), anyUnread = list.some(x => !x.read);
      const oneThread = rows.find(r => r.thread && r.ids.length === list.length && r.ids.every(id => this.sel.has(id)));
      sections.push({ title: `${list.length} Selected`, fields: [
        oneThread ? { type: 'buttons', id: 'thr', grow: true, buttons: [
          { label: 'Open', title: 'Open Conversation', icon: 'eye', primary: true, action: () => this.open(oneThread.m) },
          { icon: 'reply', title: 'Reply to the latest', action: () => this.reply(oneThread.m) },
        ] } : null,
        { type: 'buttons', id: 'bulk', buttons: [
          { icon: 'mail', title: anyUnread ? 'Mark as Read' : 'Mark as Unread', active: anyUnread, action: () => this.readAll(list, anyUnread) },
          { icon: 'flag', title: allFlag ? 'Unflag' : 'Flag', active: allFlag, action: () => this.flagAll(list) },
          { icon: 'archive', title: 'Archive', disabled: list.every(x => x.box === 'archive'), action: () => this.moveAll(list, 'archive') },
          { icon: 'junk', title: 'Move to Junk', action: () => this.moveAll(list, 'junk') },
          list.every(x => x.box === 'trash') ? { icon: 'trash', title: 'Delete…', danger: true, action: () => this.trashAll(list) } : { icon: 'trash', title: 'Move to Trash', action: () => this.trashAll(list) },
        ] },
        { type: 'select', id: 'bmove', label: 'Move to', value: '', options: [{ value: '', label: 'Choose…' }, ...allBoxes().filter(b => !b.smart && b.id !== 'drafts').map(b => ({ value: b.id, label: b.name }))], onChange: v => v && this.moveAll(list, v) },
        snoozeSel(list),
        { type: 'note', id: 'bnote', text: `${list.filter(x => !x.read).length} unread · ${list.filter(x => x.flagged).length} flagged. Drag them onto a mailbox or into Files.` },
      ] });
    } else if (m && m.box === 'drafts') {
      sections.push({ title: 'Message', fields: [
        { type: 'note', id: 'dnote', text: `Draft to ${m.to.map(nameFor).join(', ') || 'nobody yet'} · ${shortWhen(m.date)}` },
        { type: 'buttons', id: 'dacts', grow: true, buttons: [
          { label: 'Continue Writing', icon: 'pencil', primary: true, action: () => this.editDraft(m) },
          { icon: 'trash', title: 'Move to Trash', danger: true, action: () => this.trash(m) },
        ] },
      ] });
    } else if (m) {
      const thread = threadsOn() ? threadOf(m) : [m];
      sections.push({ title: 'Message', fields: [
        { type: 'buttons', id: 'resp', grow: true, buttons: [
          { label: 'Reply', icon: 'reply', primary: true, action: () => this.reply(m) },
          { icon: 'reply-all', title: 'Reply all', action: () => this.reply(m, true) },
          { icon: 'forward', title: 'Forward', action: () => this.forward(m) },
        ] },
        { type: 'buttons', id: 'acts', buttons: [
          { icon: 'archive', title: 'Archive', disabled: m.box === 'archive', action: () => this.archive(m) },
          { icon: 'flag', title: m.flagged ? 'Unflag' : 'Flag', active: m.flagged, action: () => this.flag(m) },
          { icon: 'mail', title: m.read ? 'Mark as unread' : 'Mark as read', active: !m.read, action: () => this.toggleRead(m) },
          { icon: 'junk', title: m.box === 'junk' ? 'Not Junk' : 'Move to Junk', active: m.box === 'junk', action: () => this.junk(m) },
          m.box === 'trash' ? { icon: 'trash', title: 'Delete…', danger: true, action: () => this.trash(m) } : { icon: 'trash', title: 'Move to Trash', action: () => this.trash(m) },
        ] },
        { type: 'select', id: 'move', label: 'Move to', value: m.box, options: allBoxes().filter(b => !b.smart).map(b => ({ value: b.id, label: b.name })), onChange: v => this.move(m, v) },
        snoozeSel([m]),
        m.box === 'snoozed' && m.snooze ? { type: 'note', id: 'snzn', text: `Snoozed until ${longWhen(Date.parse(m.snooze))}; it comes back to the Inbox then.` } : null,
        reading ? (thread.length > 1 ? { type: 'note', id: 'thn', text: `Conversation of ${plural(thread.length, 'message')}. Click a message to act on it.` } : null)
          : { type: 'buttons', id: 'openit', grow: true, buttons: [{ label: 'Open', icon: 'eye', action: () => this.open(m) }, { label: 'New Window', icon: 'external', title: 'Open in New Window', action: () => this.open(m, true) }] },
        m.attachments.length ? { type: 'list', id: 'atts', label: 'Attachments', items: m.attachments.map((a, i) => ({ id: a.name + i, label: a.name, icon: 'paperclip', action: () => this.openAttachment(m, i) })) } : null,
      ] });
    } else {
      sections.push({ title: 'Message', fields: [{ type: 'note', id: 'none', text: rows.length ? 'Select a message to reply, flag, archive or move it — Mod- or Shift-click, or drag a rectangle, to select several. Double-click opens it here.' : 'Nothing to select here.' }] });
    }
    // 3 · collapsed: details and settings
    if (m && !(list.length > 1 && !reading)) {
      const c = byEmail(m.from.email);
      sections.push({ title: 'Sender & Recipients', collapsed: true, fields: [
        { type: 'info', id: 'people', rows: [['From', nameFor(m.from)], ['Address', m.from.email], ['To', m.to.map(nameFor).join(', ') || '—'], ['Cc', m.cc?.map(nameFor).join(', ') || '—']] },
        { type: 'buttons', id: 'pacts', grow: true, buttons: [
          c ? { label: 'Contact', icon: 'user', action: () => this.ctx.open('contacts', { id: c.id }) } : { label: 'Add Contact', icon: 'user-plus', disabled: m.from.email === acc.email, action: () => { const n = addContact({ name: m.from.name || m.from.email, email: m.from.email }); toast(`Added ${n.name} to Contacts`); } },
          { label: 'Message', icon: 'message-circle', disabled: m.from.email === acc.email, action: () => this.messageContact(m.from) },
        ] },
      ] });
      sections.push({ title: 'Info', collapsed: true, fields: [
        { type: 'info', id: 'finfo', rows: [['Date', longWhen(m.date)], ['Mailbox', boxName(m.box)], ['File', vfs.pathOf(m.id)]] },
        { type: 'buttons', id: 'fileacts', grow: true, buttons: [{ label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(m.id) }] },
      ] });
    }
    const nRules = rules().length;
    sections.push({ title: 'Account', collapsed: true, fields: [
      { type: 'text', id: 'aname', label: 'Your name', value: acc.name, onChange: v => { acc.name = v.trim() || acc.name; saveAccount(); } },
      { type: 'text', id: 'aemail', label: 'Address', value: acc.email, onChange: v => { acc.email = v.trim() || acc.email; saveAccount(); } },
      { type: 'textarea', id: 'sig', label: 'Signature', rows: 3, value: acc.signature, onChange: v => { acc.signature = v; saveAccount(); } },
      { type: 'segmented', id: 'pl', label: 'Preview lines', value: acc.preview, options: [0, 1, 2, 3].map(n => ({ value: n, label: n ? String(n) : 'None' })), onChange: v => { acc.preview = v; saveAccount(); } },
      { type: 'toggle', id: 'mr', label: 'Mark read when opened', value: acc.markRead, onChange: v => { acc.markRead = v; saveAccount(); } },
      { type: 'toggle', id: 'sim', label: 'Simulate replies', value: acc.simulate, onChange: v => { acc.simulate = v; saveAccount(); } },
      { type: 'buttons', id: 'rules', grow: true, buttons: [
        { label: 'Rules…', icon: 'sliders', action: () => this.rulesSheet() },
        { label: 'Apply to Inbox', title: 'Apply Rules to Inbox', disabled: !nRules, action: () => this.applyRulesToInbox() },
      ] },
      { type: 'note', id: 'rulesn', text: nRules ? `${plural(nRules, 'rule')} sort incoming mail.` : 'No rules yet.' },
      { type: 'buttons', id: 'boxacts', grow: true, buttons: [
        { label: 'New Mailbox…', icon: 'folder-plus', action: () => this.newMailbox() },
        { label: 'Empty Trash…', icon: 'trash', disabled: !inBox('trash').length, action: () => this.emptyTrash() },
      ] },
    ] });
    return sections;
  }
  composeInspector() {
    const c = this.compose, acc = account();
    const toList = parseAddresses(c.to), ccList = parseAddresses(c.cc);
    const contacts = sortedContacts().filter(p => p.email).sort((a, b) => (b.favorite - a.favorite) || a.name.localeCompare(b.name));
    return [
      { title: 'Message', fields: [
        { type: 'buttons', id: 'send', grow: true, buttons: [
          { label: 'Send', icon: 'send', primary: true, action: () => this.send() },
          { icon: 'save', title: 'Save draft (⌘/Ctrl+S)', action: () => this.saveDraft() },
          { icon: 'trash', title: 'Discard', danger: true, action: () => this.discard() },
        ] },
        { type: 'note', id: 'status', text: `${toList.length + ccList.length ? `To ${toList.length + ccList.length} recipient${toList.length + ccList.length === 1 ? '' : 's'}` : 'No recipients yet'} · ${this.dirty ? 'Editing…' : this.savedAt ? 'Draft saved ' + shortWhen(this.savedAt) : 'Not saved'}` },
      ] },
      { title: 'Add Recipients', fields: [{
        type: 'list', id: 'people', maxRows: 6,
        items: contacts.map(p => ({ id: p.id, label: p.name, sub: p.email, avatar: avatarOf(p.name, p.email), active: toList.some(a => a.email === p.email) || ccList.some(a => a.email === p.email),
          action: e => this.addRecipient(p, e?.altKey ? 'cc' : 'to') })),
      }, { type: 'note', id: 'ccnote', text: 'Click adds to To, Alt-click to Cc. Click again to remove.' }] },
      { title: 'Attachments', fields: [
        { type: 'list', id: 'atts', empty: 'Drop files onto the message to attach them', items: c.attachments.map((a, i) => ({ id: a.name + i, label: a.name, icon: 'paperclip', actions: [{ icon: 'x', title: 'Remove', action: () => { c.attachments.splice(i, 1); this.touch(); this.renderAttachments(); this.emit(); } }] })) },
        { type: 'buttons', id: 'attach', grow: true, buttons: [{ label: 'Attach File…', icon: 'paperclip', action: () => this.attachSheet() }] },
      ] },
      { title: 'Options', collapsed: true, fields: [
        { type: 'info', id: 'from', rows: [['From', `${acc.name} <${acc.email}>`]] },
        { type: 'segmented', id: 'prio', label: 'Priority', value: c.priority, options: [{ value: 'low', label: 'Low' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }], onChange: v => { c.priority = v; this.touch(); } },
        { type: 'toggle', id: 'rr', label: 'Request read receipt', value: c.receipt, onChange: v => { c.receipt = v; this.touch(); } },
        { type: 'buttons', id: 'sig', grow: true, buttons: [{ label: 'Insert Signature', icon: 'pencil', disabled: !acc.signature, action: () => this.insertText('\n' + acc.signature) }] },
      ] },
    ];
  }
  mergeInspector() {
    const c = this.compose;
    const list = mergeRecipients(c.merge);
    const first = list[0];
    const setQ = q => { c.merge = q; if (this.toEl) this.toEl.value = q; this.touch(); };
    return [
      { title: 'Mail Merge', fields: [
        { type: 'buttons', id: 'msend', grow: true, buttons: [
          { label: `Send ${list.length}`, icon: 'send', primary: true, disabled: !list.length, action: () => this.mergeOut('sent') },
          { icon: 'trash', title: 'Discard', danger: true, action: () => this.discard() },
        ] },
        { type: 'buttons', id: 'mdrafts', grow: true, buttons: [{ label: `Create ${list.length} Drafts`, icon: 'save', disabled: !list.length, action: () => this.mergeOut('drafts') }] },
        { type: 'note', id: 'mnote', text: 'To is a Contacts search: everyone it finds gets their own copy. Use {first}, {name}, {company} and {email} in the subject and text.' },
        { type: 'buttons', id: 'mfields', label: 'Insert', buttons: MERGE_FIELDS.map(k => ({ label: `{${k}}`, action: () => { this.insertText(`{${k}}`); this.bodyEl.focus(); } })) },
      ] },
      { title: 'Recipients', fields: [
        { type: 'segmented', id: 'mgroup', value: (/group:(\w+)/.exec(c.merge || '') || [])[1]?.toLowerCase() || '', options: GROUPS.map(g => ({ value: g.name.toLowerCase(), label: g.name })), onChange: v => setQ(`kind:contact group:${GROUPS.find(g => g.name.toLowerCase() === v)?.name || v}`) },
        { type: 'list', id: 'mlist', maxRows: 6, empty: 'Nobody matches — try kind:contact group:Friends', items: list.map(p => ({ id: p.id, label: p.name, sub: p.email, avatar: avatarOf(p.name, p.email), action: () => this.ctx.open('contacts', { id: p.id }) })) },
      ] },
      { title: 'Preview', collapsed: true, fields: [
        first ? { type: 'info', id: 'mprev', rows: [['To', `${first.name} <${first.email}>`], ['Subject', fillMerge(c.subject, first) || '—']] } : { type: 'note', id: 'mprev0', text: 'Nobody to preview.' },
        first ? { type: 'preview', id: 'mprevb', text: fillMerge(c.body, first).slice(0, 400) } : null,
      ] },
    ];
  }
}

export default {
  id: 'mail', name: 'Mail', icon: 'mail', description: 'Mailboxes, messages and letters', keywords: 'email inbox letter message compose',
  defaultSize: { w: 720, h: 640 },
  create: () => new Mail(),
};
