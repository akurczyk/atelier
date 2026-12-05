// Mail: a mailbox is a window (the list of messages), a message is a document, and a new
// message is a document window too. Mailboxes, search, the selected message's actions,
// sender details and account settings all live in the inspector.
// Double-click a message: read it in this window (Alt: in a new window).
import { h, toast } from '../core/util.js';
import { vfs } from '../core/vfs.js';
import { icon } from '../core/icons.js';
import { avatar } from '../core/inspector.js';
import { dnd } from '../core/dnd.js';
import { fileToPayload } from '../core/payload.js';
import { wm } from '../core/wm.js';
import { message, mailboxes, allMessages, account, saveAccount, createMessage, updateMessage, moveMessage, deleteMessage, newMailbox, onMail, nextPooled, ensureMail, boxOf, MAIL_DIR, REPLIES } from './lib/mailstore.js';
import { people, avatarOf, byEmail, me, nameFor, parseAddresses, formatAddresses, sortedContacts, addContact } from './lib/people.js';
import { shortWhen, longWhen } from './lib/store.js';

// Every message is a file (Home/Mail/<Mailbox>/<Subject>.eml) and every mailbox a folder;
// see lib/mailstore.js. Message ids are vfs node ids.
const msg = id => message(id);
const allBoxes = () => mailboxes();
const boxName = id => allBoxes().find(b => b.id === id)?.name || 'Mailbox';
const inBox = box => allMessages().filter(m => (box === 'flagged' ? m.flagged && m.box !== 'trash' && m.box !== 'drafts' : m.box === box)).sort((a, b) => b.date - a.date);
const unread = box => inBox(box).filter(m => !m.read).length;
const preview = (body, n = 160) => body.replace(/\s+/g, ' ').trim().slice(0, n);
const who = m => (m.box === 'sent' || m.box === 'drafts' ? 'To: ' + (m.to.map(nameFor).join(', ') || '—') : nameFor(m.from));
const avFor = m => { const a = m.box === 'sent' || m.box === 'drafts' ? m.to[0] || m.from : m.from; return avatarOf(nameFor(a), a.email); };
const quote = m => `\n\nOn ${longWhen(m.date)}, ${nameFor(m.from)} wrote:\n` + m.body.split('\n').map(l => '> ' + l).join('\n');

// ---- simulated network ------------------------------------------------------
function deliver(fromAddr, subject, body, extra = {}) {
  const m = createMessage('inbox', { date: Date.now(), from: fromAddr, to: [{ name: me().name, email: account().email }], cc: [], subject, body, read: false, flagged: false, attachments: [], ...extra });
  toast(`New mail from ${nameFor(fromAddr)}`);
  return m;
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
    this.msgId = params.msg && msg(params.msg) ? params.msg : null; // the message being read in this window
    // a message file opened from Files, Launcher or Terminal: { id: vfs node id }
    const opened = params.id && msg(params.id);
    if (opened && opened.box === 'drafts' && !params.compose) params = { ...params, compose: this.draftFields(opened) };
    else if (opened) { this.msgId = opened.id; if (vfs.isAncestor(MAIL_DIR, opened.folder)) this.box = opened.box; this.markRead(opened); }
    else if (vfs.get(params.id)?.type === 'dir' && vfs.isAncestor(MAIL_DIR, params.id) && params.id !== MAIL_DIR) this.box = boxOf(params.id);
    this.selId = this.msgId;
    this.q = '';
    this.filter = 'all';
    this.root = h('div', { class: 'mail', tabIndex: 0 });
    el.append(this.root);
    this.root.addEventListener('keydown', e => this.onKey(e));
    if (params.compose) this.startCompose(params.compose);
    this.off = [onMail(() => this.onStore()), people.on(() => this.render())];
    this.render();
  }
  unmount() {
    this.off.forEach(f => f());
    if (this.compose && this.dirty) this.saveDraft(true);
  }
  focus() {
    if (this.compose) (this.compose.to ? this.bodyEl : this.toEl)?.focus({ preventScroll: true });
    else this.root.focus({ preventScroll: true });
  }
  serialize() { return this.compose ? { compose: this.compose } : { box: this.box, msg: this.msgId }; }

  onStore() {
    if (this.compose) return;
    if (this.msgId && !msg(this.msgId)) this.msgId = null;
    if (this.selId && !msg(this.selId)) this.selId = null;
    this.render();
  }
  emit() { this.ctx.emit('selectionchange', { box: this.box, sel: this.selId, msg: this.msgId, compose: !!this.compose }); }

  // ------------------------------------------------------------------ rendering
  render() {
    if (this.compose) this.renderCompose();
    else if (this.msgId) this.renderMessage(msg(this.msgId));
    else this.renderBox();
    this.emit();
  }
  visible() {
    const q = this.q.trim().toLowerCase();
    return inBox(this.box).filter(m =>
      (this.filter === 'all' || (this.filter === 'unread' && !m.read) || (this.filter === 'flagged' && m.flagged) || (this.filter === 'attach' && m.attachments.length)) &&
      (!q || [m.subject, m.body, nameFor(m.from), m.from.email, ...m.to.map(a => a.email + ' ' + nameFor(a))].join(' ').toLowerCase().includes(q)));
  }
  renderBox() {
    const list = this.visible();
    const n = unread(this.box);
    this.ctx.setTitle(boxName(this.box));
    const lines = account().preview;
    const rows = list.map(m => {
      const row = h('div', { class: 'mrow' + (m.read ? '' : ' unread') + (m.id === this.selId ? ' sel' : ''), dataset: { id: m.id } },
        h('span', { class: 'mrow-dot' }),
        avatar(avFor(m), 34),
        h('div', { class: 'mrow-main' },
          h('div', { class: 'mrow-top' }, h('span', { class: 'mrow-from' }, who(m)),
            m.flagged ? h('span', { class: 'mrow-flag' }, icon('flag', 13, 2)) : null,
            m.attachments.length ? h('span', { class: 'mrow-clip' }, icon('paperclip', 13, 2)) : null,
            h('span', { class: 'mrow-date' }, shortWhen(m.date))),
          h('div', { class: 'mrow-subj' }, m.subject || '(no subject)'),
          lines ? h('div', { class: 'mrow-prev', style: { WebkitLineClamp: lines } }, preview(m.body, 220)) : null));
      row.addEventListener('click', () => this.select(m.id));
      dnd.draggable(row, () => { const n = vfs.get(m.id); return n ? fileToPayload(n) : null; });
      row.addEventListener('dblclick', e => this.open(m, e.altKey));
      return row;
    });
    const sub = `${list.length} message${list.length === 1 ? '' : 's'}` + (n ? ` · ${n} unread` : '') + (this.q ? ` matching “${this.q}”` : '');
    this.root.className = 'mail mail-box';
    this.root.replaceChildren(
      h('header', { class: 'mail-head' }, h('h1', null, boxName(this.box)), h('p', null, sub)),
      rows.length ? h('div', { class: 'mlist' }, rows) : h('div', { class: 'mail-empty' }, icon('mailbox', 40, 1.3), this.q || this.filter !== 'all' ? 'No messages match.' : 'No messages.'));
  }
  renderMessage(m) {
    if (!m) return this.renderBox();
    this.ctx.setTitle(m.subject || '(no subject)');
    const fromC = byEmail(m.from.email);
    const atts = m.attachments.map((a, i) => {
      const chip = h('button', { class: 'att-chip', title: 'Open — or drag onto a folder or window' }, icon(a.kind === 'image' ? 'image' : 'paperclip', 15), h('span', null, a.name));
      chip.addEventListener('click', () => this.openAttachment(m, i));
      dnd.draggable(chip, () => { const n = this.saveAttachment(m, i); return n ? fileToPayload(n) : null; });
      return chip;
    });
    this.root.className = 'mail mail-read';
    this.root.replaceChildren(h('article', { class: 'mail-doc' },
      h('h1', { class: 'mail-subj' }, m.subject || '(no subject)'),
      h('div', { class: 'mail-meta' }, avatar(avatarOf(nameFor(m.from), m.from.email), 40),
        h('div', { class: 'mail-meta-tx' },
          h('div', { class: 'mail-from' }, h('b', null, nameFor(m.from)), h('span', null, ` <${m.from.email}>`), fromC ? null : null),
          h('div', { class: 'mail-to' }, 'To ' + m.to.map(nameFor).join(', ') + (m.cc?.length ? ' · Cc ' + m.cc.map(nameFor).join(', ') : ''))),
        h('div', { class: 'mail-date' }, longWhen(m.date), m.flagged ? h('span', { class: 'mrow-flag' }, icon('flag', 14, 2)) : null)),
      h('div', { class: 'mail-body' }, ...m.body.split(/\n{2,}/).map(p => (/^>/.test(p) ? h('blockquote', null, p.replace(/^> ?/gm, '')) : h('p', null, p)))),
      atts.length ? h('div', { class: 'mail-atts' }, atts) : null));
  }

  // ------------------------------------------------------------------ selection & navigation
  select(id) {
    this.selId = id;
    this.root.querySelectorAll('.mrow').forEach(r => r.classList.toggle('sel', r.dataset.id === id));
    this.emit();
  }
  open(m, newWindow = false) {
    if (m.box === 'drafts') { this.editDraft(m); return; }
    if (newWindow) { this.markRead(m); this.ctx.open('mail', { box: this.box, msg: m.id }); return; }
    this.msgId = m.id;
    this.selId = m.id;
    this.markRead(m);
    this.render();
    this.root.scrollTop = 0;
  }
  markRead(m) { if (account().markRead && !m.read) updateMessage(m.id, { read: true }); }
  back() { this.msgId = null; this.render(); this.root.querySelector('.mrow.sel')?.scrollIntoView({ block: 'nearest' }); }
  openBox(id, newWindow = false) {
    if (newWindow) { this.ctx.open('mail', { box: id }); return; }
    this.box = id; this.msgId = null; this.selId = null; this.q = this.q; this.render();
    this.root.scrollTop = 0;
  }
  step(d) {
    const list = this.visible();
    const i = list.findIndex(m => m.id === (this.msgId || this.selId));
    const next = list[Math.max(0, Math.min(list.length - 1, i + d))];
    if (!next) return;
    if (this.msgId) this.open(next); else { this.select(next.id); this.root.querySelector('.mrow.sel')?.scrollIntoView({ block: 'nearest' }); }
  }
  onKey(e) {
    if (this.compose || e.target !== this.root) return;
    const m = msg(this.selId);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); this.step(e.key === 'ArrowDown' ? 1 : -1); }
    else if (e.key === 'Enter' && m && !this.msgId) { e.preventDefault(); this.open(m, e.altKey); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && m) { e.preventDefault(); this.trash(m); }
    else if (e.key === 'Escape' && this.msgId) this.back();
  }

  // ------------------------------------------------------------------ message actions
  afterRemoval(m) {
    // the message left this mailbox: keep the reader moving
    const list = this.visible();
    if (this.msgId === m.id) { const next = list[0] && list.find(x => x.date < m.date) || list[0]; if (next) this.open(next); else this.back(); }
    else if (this.selId === m.id) { const next = list.find(x => x.date < m.date) || list[list.length - 1]; this.select(next?.id || null); }
  }
  /** Move a message to another mailbox; it can be undone, so it happens at once with an Undo toast. */
  move(m, box) {
    if (!m || m.box === box) return;
    const from = m.box, id = m.id;
    const unflag = (box === 'junk' || box === 'trash') && m.flagged;
    if (unflag) updateMessage(id, { flagged: false });
    moveMessage(id, box);
    if (this.box !== 'flagged' || !m.flagged || unflag) this.afterRemoval(m);
    const said = box === 'archive' ? 'Archived' : `Moved to ${boxName(box)}`;
    toast(said, { undo: () => { if (!msg(id)) return; moveMessage(id, from); if (unflag) updateMessage(id, { flagged: true }); } });
  }
  archive(m) { this.move(m, 'archive'); }
  /** Move to Trash; inside Trash, delete for good (asks first). */
  async trash(m) {
    if (!m) return;
    if (m.box === 'trash') {
      if (!(await this.ctx.confirm({ title: 'Delete this message for good?', message: `“${m.subject || '(no subject)'}” will be removed. This can’t be undone.`, ok: 'Delete', danger: true }))) return;
      deleteMessage(m.id);
      this.afterRemoval(m);
    } else this.move(m, 'trash');
  }
  flag(m) { updateMessage(m.id, { flagged: !m.flagged }); }
  toggleRead(m) { updateMessage(m.id, { read: !m.read }); }
  junk(m) { this.move(m, m.box === 'junk' ? 'inbox' : 'junk'); }
  async emptyTrash() {
    const n = inBox('trash').length;
    if (!n || !(await this.ctx.confirm({ title: `Erase ${n} message${n === 1 ? '' : 's'} in Trash?`, message: 'This can’t be undone.', ok: 'Empty Trash', danger: true }))) return;
    inBox('trash').forEach(m => deleteMessage(m.id));
  }
  async newMailbox() {
    const name = await this.ctx.prompt({ title: 'New Mailbox', message: 'Mailboxes keep messages you move into them.', value: 'Untitled', ok: 'Create' });
    if (!name) return;
    this.openBox(newMailbox(name));
  }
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
  messageContact(addr) {
    let c = byEmail(addr.email);
    if (!c) c = addContact({ name: addr.name || addr.email, email: addr.email });
    this.ctx.open('messages', { with: c.id });
  }

  // ------------------------------------------------------------------ compose (a document window)
  startCompose(c) {
    const acc = account();
    this.compose = { id: c.id || null, to: c.to || '', cc: c.cc || '', subject: c.subject || '', body: c.body ?? '', attachments: c.attachments || [], replyTo: c.replyTo || null, priority: c.priority || 'normal', receipt: !!c.receipt, signature: c.signature ?? true };
    if (!c.id && this.compose.signature && acc.signature && !c.keepBody) this.compose.body = '\n\n' + acc.signature + this.compose.body;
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
    this.ctx.setTitle(c.subject || 'New Message');
    if (this.composeEl) { this.renderAttachments(); return; }
    const line = (lbl, key, ph) => {
      const inp = h('input', { class: 'mc-in', value: c[key], placeholder: ph, spellcheck: key === 'subject', 'aria-label': lbl });
      inp.addEventListener('input', () => { c[key] = inp.value; this.touch(key === 'subject'); });
      return [h('div', { class: 'mc-line' }, h('label', null, lbl), inp), inp];
    };
    const [toL, to] = line('To', 'to', 'Name or address — or pick people in the inspector');
    const [ccL, cc] = line('Cc', 'cc', '');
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
    setTimeout(() => (c.to ? this.bodyEl : to).focus({ preventScroll: true }), 60);
    if (c.to) this.bodyEl.setSelectionRange(0, 0);
  }
  renderAttachments() {
    const c = this.compose;
    this.attEl.replaceChildren(...c.attachments.map((a, i) => h('span', { class: 'att-chip' }, icon(a.kind === 'image' ? 'image' : 'paperclip', 15), h('span', null, a.name),
      h('button', { class: 'att-x', title: 'Remove', onclick: () => { c.attachments.splice(i, 1); this.touch(); this.renderAttachments(); this.emit(); } }, icon('x', 12, 2.4)))));
  }
  touch(retitle = false) {
    this.dirty = true;
    if (retitle) this.ctx.setTitle(this.compose.subject || 'New Message');
    clearTimeout(this.draftT);
    this.draftT = setTimeout(() => this.saveDraft(true), 1500);
    this.emitT ||= requestAnimationFrame(() => { this.emitT = 0; this.emit(); });
  }
  composedMessage() {
    const c = this.compose, acc = account();
    return { date: Date.now(), from: { name: acc.name, email: acc.email }, to: parseAddresses(c.to), cc: parseAddresses(c.cc), subject: c.subject.trim(), body: c.body, read: true, flagged: false, attachments: c.attachments.map(a => ({ ...a })), priority: c.priority, receipt: c.receipt, replyTo: c.replyTo };
  }
  saveDraft(quiet = false) {
    clearTimeout(this.draftT);
    const c = this.compose;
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
  async send() {
    const c = this.compose;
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
    (field === 'to' ? this.toEl : this.ccEl).value = c[field];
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
    if (p.type === 'file') { const n = vfs.get(p.id); return !!n && n.type !== 'dir' && !(n.kind === 'mail' && !this.compose && (this.box === 'flagged' || msg(n.id)?.box === this.box)); }
    return p.type === 'link' || p.type === 'text';
  }
  onDrop(p) {
    if (this.compose) {
      if (p.type === 'file') this.attach(vfs.get(p.id));
      else { const t = p.type === 'link' ? `${p.title ? p.title + '\n' : ''}${p.url}` : p.text; this.insertText(t); }
      return;
    }
    if (p.type === 'file' && vfs.get(p.id)?.kind === 'mail') { moveMessage(p.id, this.box); toast(`Moved to ${boxName(this.box)}`); return; } // a message file: file it in this mailbox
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
  getMenu() {
    const newMsg = { label: 'New Message', icon: 'mail', shortcut: 'Alt+N', action: () => this.newMessage() };
    if (this.compose) {
      const draft = this.compose.id && msg(this.compose.id);
      return [
        { title: 'File', items: [
          newMsg,
          '-',
          { label: 'Save Draft', icon: 'save', shortcut: 'Mod+S', action: () => this.saveDraft() },
          { label: 'Attach File…', icon: 'paperclip', action: () => this.attachSheet() },
          { label: 'Show in Files', icon: 'folder', disabled: !draft, action: () => this.ctx.reveal(this.compose.id) },
          '-',
          { label: 'Discard', icon: 'trash', action: () => this.discard() },
        ] },
        { title: 'Message', items: [
          { label: 'Send', icon: 'send', shortcut: 'Mod+Enter', inEditable: true, action: () => this.send() },
        ] },
      ];
    }
    const m = msg(this.selId);
    const inTrash = m?.box === 'trash';
    return [
      { title: 'File', items: [
        newMsg,
        { label: 'Open in New Window', icon: 'external', disabled: !m, action: () => this.open(m, true) },
        '-',
        { label: 'Show in Files', icon: 'folder', disabled: !m, action: () => this.ctx.reveal(m.id) },
        '-',
        { label: inTrash ? 'Delete…' : 'Move to Trash', icon: 'trash', shortcut: 'Mod+Backspace', disabled: !m, action: () => this.trash(m) },
      ] },
      { title: 'Message', items: [
        { label: 'Reply', shortcut: 'Alt+R', disabled: !m, action: () => this.reply(m) },
        { label: 'Reply All', shortcut: 'Alt+Shift+R', disabled: !m, action: () => this.reply(m, true) },
        { label: 'Forward', shortcut: 'Alt+Shift+F', disabled: !m, action: () => this.forward(m) },
        '-',
        { label: m?.flagged ? 'Unflag' : 'Flag', disabled: !m, action: () => this.flag(m) },
        { label: m?.read === false ? 'Mark as Read' : 'Mark as Unread', disabled: !m, action: () => this.toggleRead(m) },
        { label: 'Archive', disabled: !m || m.box === 'archive', action: () => this.archive(m) },
        { label: m?.box === 'junk' ? 'Not Junk' : 'Move to Junk', disabled: !m, action: () => this.junk(m) },
      ] },
      { title: 'Mailbox', items: [
        { label: 'Get Mail', icon: 'download', action: getMail, pin: true },
        '-',
        ...allBoxes().map(b => ({ label: b.name, checked: this.box === b.id, action: () => this.openBox(b.id) })),
        '-',
        { label: 'New Mailbox…', icon: 'folder-plus', action: () => this.newMailbox() },
        { label: 'Empty Trash…', icon: 'trash', disabled: !inBox('trash').length, action: () => this.emptyTrash() },
      ] },
    ];
  }

  // ------------------------------------------------------------------ inspector
  getInspector() {
    return { scope: 'mail', sections: this.compose ? this.composeInspector() : this.boxInspector() };
  }
  boxInspector() {
    const m = msg(this.selId), acc = account();
    const reading = !!this.msgId;
    const list = this.visible();
    const idx = list.findIndex(x => x.id === (this.msgId || this.selId));
    const sections = [
      // 1 · always open: where am I, how do I move
      { title: 'Mailboxes', action: { icon: 'plus', title: 'New Message (Alt+N)', action: () => this.newMessage() }, fields: [
        reading ? { type: 'buttons', id: 'nav', buttons: [
          { icon: 'arrow-left', title: `Back to ${boxName(this.box)} (Esc)`, action: () => this.back() },
          { icon: 'chevron-up', title: 'Newer message (↑)', disabled: idx <= 0, action: () => this.step(-1) },
          { icon: 'chevron-down', title: 'Older message (↓)', disabled: idx < 0 || idx >= list.length - 1, action: () => this.step(1) },
        ] } : null,
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search mail', onInput: v => { this.q = v; if (this.msgId) this.msgId = null; this.render(); } },
        { type: 'segmented', id: 'filter', value: this.filter, options: [{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }, { value: 'flagged', label: 'Flagged' }, { value: 'attach', icon: 'paperclip', title: 'With attachments' }], onChange: v => { this.filter = v; this.msgId = null; this.render(); } },
        { type: 'list', id: 'boxes', items: allBoxes().map(b => {
          const n = b.id === 'drafts' ? inBox('drafts').length : b.id === 'sent' || b.id === 'archive' || b.id === 'trash' ? 0 : unread(b.id);
          return { id: b.id, label: b.name, icon: b.icon, active: b.id === this.box, badge: n || null, action: e => this.openBox(b.id, e?.altKey) };
        }) },
        { type: 'note', id: 'althint', text: 'Alt + double-click opens in a new window.' },
      ] },
    ];
    // 2 · open: the selected message and what you do with it
    if (m && m.box === 'drafts') {
      sections.push({ title: 'Message', fields: [
        { type: 'note', id: 'dnote', text: `Draft to ${m.to.map(nameFor).join(', ') || 'nobody yet'} · ${shortWhen(m.date)}` },
        { type: 'buttons', id: 'dacts', grow: true, buttons: [
          { label: 'Continue Writing', icon: 'pencil', primary: true, action: () => this.editDraft(m) },
          { icon: 'trash', title: 'Move to Trash', danger: true, action: () => this.trash(m) },
        ] },
      ] });
    } else if (m) {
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
        reading ? null : { type: 'buttons', id: 'openit', grow: true, buttons: [{ label: 'Open', icon: 'eye', action: () => this.open(m) }, { label: 'New Window', icon: 'external', title: 'Open in New Window', action: () => this.open(m, true) }] },
        m.attachments.length ? { type: 'list', id: 'atts', label: 'Attachments', items: m.attachments.map((a, i) => ({ id: a.name + i, label: a.name, icon: 'paperclip', action: () => this.openAttachment(m, i) })) } : null,
      ] });
    } else {
      sections.push({ title: 'Message', fields: [{ type: 'note', id: 'none', text: list.length ? 'Select a message to reply, flag, archive or move it. Double-click opens it here.' : 'Nothing to select here.' }] });
    }
    // 3 · collapsed: details and settings
    if (m) {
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
    sections.push({ title: 'Account', collapsed: true, fields: [
      { type: 'text', id: 'aname', label: 'Your name', value: acc.name, onChange: v => { acc.name = v.trim() || acc.name; saveAccount(); } },
      { type: 'text', id: 'aemail', label: 'Address', value: acc.email, onChange: v => { acc.email = v.trim() || acc.email; saveAccount(); } },
      { type: 'textarea', id: 'sig', label: 'Signature', rows: 3, value: acc.signature, onChange: v => { acc.signature = v; saveAccount(); } },
      { type: 'segmented', id: 'pl', label: 'Preview lines', value: acc.preview, options: [0, 1, 2, 3].map(n => ({ value: n, label: n ? String(n) : 'None' })), onChange: v => { acc.preview = v; saveAccount(); } },
      { type: 'toggle', id: 'mr', label: 'Mark read when opened', value: acc.markRead, onChange: v => { acc.markRead = v; saveAccount(); } },
      { type: 'toggle', id: 'sim', label: 'Simulate replies', value: acc.simulate, onChange: v => { acc.simulate = v; saveAccount(); } },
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
}

export default {
  id: 'mail', name: 'Mail', icon: 'mail', description: 'Mailboxes, messages and letters', keywords: 'email inbox letter message compose',
  defaultSize: { w: 720, h: 640 },
  create: () => new Mail(),
};
