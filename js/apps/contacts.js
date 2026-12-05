// Contacts: a contact is a card, and the card is the window. The list of people, search,
// the card's fields (edited in place in the inspector) and actions live in the inspector.
// Mail, Messages and Calendar (birthdays) all read from the same address book. Each card is
// a vCard file in Home/Contacts (lib/people.js); a .vcf opened from Files shows here too.
import { h, toast } from '../core/util.js';
import { bus } from '../core/bus.js';
import { icon } from '../core/icons.js';
import { avatar } from '../core/inspector.js';
import { vfs } from '../core/vfs.js';
import { people, contact, sortedContacts, avatarOf, addContact, updateContact, removeContact, GROUPS } from './lib/people.js';

const groupOf = id => GROUPS.find(g => g.id === id) || null;
const age = b => { if (!/^\d{4}-\d\d-\d\d$/.test(b || '')) return null; const d = new Date(b), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a; };

class Contacts {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.q = '';
    this.group = 'all';
    this.root = h('div', { class: 'card-desk' });
    el.append(this.root);
    this.id = contact(params.id) ? params.id : sortedContacts()[0]?.id || null;
    this.off = [people.on(() => this.refresh()), bus.on('vfs', e => { if (e?.id === this.id && !people.data.list.some(p => p.id === this.id)) this.refresh(); })];
    this.render();
  }
  unmount() { this.off.forEach(f => f()); }
  refresh() { if (!contact(this.id)) this.id = sortedContacts()[0]?.id || null; this.render(); }
  serialize() { return { id: this.id }; }
  get c() { return contact(this.id); }
  emit() { this.ctx.emit('selectionchange', { id: this.id }); }
  show(id, newWindow = false) { if (newWindow) this.ctx.open('contacts', { id }); else { this.id = id; this.render(); } }

  render() {
    const c = this.c;
    this.ctx.setTitle(c ? c.name : 'Contacts');
    if (!c) { this.root.replaceChildren(h('div', { class: 'note-empty' }, 'No contacts.', h('small', null, 'Add one with + in the inspector.'))); this.emit(); return; }
    const row = (ic, label, value, href) => (value ? h('div', { class: 'card-row' }, h('span', { class: 'card-ic' }, icon(ic, 16)), h('div', null, h('small', null, label), href ? h('a', { href: '#', onclick: e => { e.preventDefault(); href(); } }, value) : h('span', null, value))) : null);
    const a = age(c.birthday), g = groupOf(c.group);
    this.root.replaceChildren(h('article', { class: 'card' },
      h('div', { class: 'card-top' }, avatar(avatarOf(c.name, c.email), 84),
        h('h1', null, c.name, c.favorite ? h('span', { class: 'card-star', title: 'Favorite' }, icon('star', 16, 2)) : null),
        c.title || c.company ? h('p', null, [c.title, c.company].filter(Boolean).join(' · ')) : null,
        g ? h('span', { class: 'card-group', style: { '--gc': g.color } }, g.name) : null),
      h('div', { class: 'card-rows' },
        row('mail', 'email', c.email, () => this.mail(c)),
        row('phone', 'phone', c.phone),
        row('map-pin', 'address', c.address),
        row('calendar', 'birthday', c.birthday ? new Date(c.birthday).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) + (a != null ? ` · ${a} years` : '') : '', () => this.ctx.open('calendar', { date: new Date().getFullYear() + c.birthday.slice(4), view: 'month' })),
        c.note ? h('div', { class: 'card-note' }, c.note) : null)));
    this.emit();
  }
  mail(c) { if (c?.email) this.ctx.open('mail', { compose: { to: `${c.name} <${c.email}>` } }); }
  message(c) { if (c) this.ctx.open('messages', { with: c.id }); }
  call(c) { if (c?.phone) toast(`Calling ${c.name}… (just pretend)`); }
  /** A new contact is a new card: its own window (unless this window shows no card). */
  newContact() {
    const own = !!this.c;
    const c = addContact({ group: this.group !== 'all' && this.group !== 'fav' ? this.group : '' });
    this.show(c.id, own);
    setTimeout(() => { const f = document.querySelector('#panel .f-cname input'); f?.focus(); f?.select(); }, 60);
  }
  async remove() {
    const c = this.c;
    if (!c || !(await this.ctx.confirm({ title: `Delete ${c.name}?`, message: 'The card’s file is deleted from Home/Contacts.', ok: 'Delete', danger: true }))) return;
    removeContact(c.id);
  }
  set(k, v) { updateContact(this.id, { [k]: v }); }

  acceptsDrop(p) { return p.type === 'text' && /@/.test(p.text); }
  onDrop(p) {
    const email = /[^\s<>]+@[^\s<>]+/.exec(p.text)?.[0];
    if (email) this.show(addContact({ name: email.split('@')[0], email }).id);
  }

  getMenu() {
    const c = this.c;
    return [
      { title: 'File', items: [
        { label: 'New Contact', icon: 'user-plus', shortcut: 'Alt+N', action: () => this.newContact() },
        { label: 'Open in New Window', icon: 'external', disabled: !c, action: () => this.ctx.open('contacts', { id: this.id }) },
        '-',
        { label: 'Show in Files', icon: 'folder', disabled: !c, action: () => this.ctx.reveal(c.id) },
        '-',
        { label: 'Delete…', icon: 'trash', disabled: !c, action: () => this.remove() },
      ] },
      { title: 'Contact', items: [
        { label: 'Send Email', icon: 'mail', disabled: !c?.email, action: () => this.mail(c) },
        { label: 'Send Message', icon: 'message-circle', disabled: !c, action: () => this.message(c) },
        { label: 'Call', icon: 'phone', disabled: !c?.phone, action: () => this.call(c) },
        '-',
        { label: 'Favorite', icon: 'star', checked: !!c?.favorite, disabled: !c, action: () => this.set('favorite', !c.favorite) },
      ] },
    ];
  }
  getInspector() {
    const c = this.c, q = this.q.trim().toLowerCase();
    const list = sortedContacts().filter(p => (this.group === 'all' || (this.group === 'fav' ? p.favorite : p.group === this.group)) && (!q || [p.name, p.email, p.company, p.phone].join(' ').toLowerCase().includes(q)));
    const sections = [
      { title: 'Contacts', action: { icon: 'plus', title: 'New Contact (Alt+N)', action: () => this.newContact() }, fields: [
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search people', onInput: v => { this.q = v; this.emit(); } },
        { type: 'select', id: 'group', label: 'Show', value: this.group, options: [{ value: 'all', label: 'All Contacts' }, { value: 'fav', label: 'Favorites' }, ...GROUPS.map(g => ({ value: g.id, label: g.name }))], onChange: v => { this.group = v; this.emit(); } },
        { type: 'list', id: 'people', maxRows: 7, empty: 'Nobody matches.',
          items: list.map(p => ({ id: p.id, label: p.name, sub: p.company || p.email, avatar: avatarOf(p.name, p.email), active: p.id === this.id, action: e => this.show(p.id, e?.altKey) })) },
        { type: 'note', id: 'althint', text: 'Alt-click opens in a new window.' },
      ] },
    ];
    if (!c) return { scope: 'contacts', sections };
    sections.push({ title: 'Card', fields: [
      { type: 'text', id: 'name', className: 'f-cname', label: 'Name', value: c.name, onChange: v => v.trim() && this.set('name', v.trim()) },
      { type: 'text', id: 'email', label: 'Email', value: c.email, placeholder: 'name@example.com', onChange: v => this.set('email', v.trim()) },
      { type: 'text', id: 'phone', label: 'Phone', value: c.phone, onChange: v => this.set('phone', v.trim()) },
      { type: 'toggle', id: 'fav', label: 'Favorite', value: !!c.favorite, onChange: v => this.set('favorite', v) },
      { type: 'buttons', id: 'acts', grow: true, buttons: [
        { label: 'Mail', icon: 'mail', disabled: !c.email, action: () => this.mail(c) },
        { label: 'Message', icon: 'message-circle', action: () => this.message(c) },
        { label: 'Call', icon: 'phone', disabled: !c.phone, action: () => this.call(c) },
      ] },
    ] });
    sections.push({ title: 'More Details', collapsed: true, fields: [
      { type: 'text', id: 'title', label: 'Job title', value: c.title, onChange: v => this.set('title', v.trim()) },
      { type: 'text', id: 'company', label: 'Company', value: c.company, onChange: v => this.set('company', v.trim()) },
      { type: 'text', id: 'address', label: 'Address', value: c.address, onChange: v => this.set('address', v.trim()) },
      { type: 'date', id: 'birthday', label: 'Birthday', value: c.birthday, onChange: v => this.set('birthday', v) },
      { type: 'select', id: 'grp', label: 'Group', value: c.group || '', options: [{ value: '', label: 'None' }, ...GROUPS.map(g => ({ value: g.id, label: g.name }))], onChange: v => this.set('group', v) },
      { type: 'textarea', id: 'note', label: 'Note', rows: 3, value: c.note, onChange: v => this.set('note', v) },
    ] });
    sections.push({ title: 'Manage', collapsed: true, fields: [
      { type: 'info', id: 'file', rows: [['File', vfs.pathOf(c.id)]] },
      { type: 'buttons', id: 'del', grow: true, buttons: [
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(c.id) },
        { label: 'Delete…', icon: 'trash', danger: true, action: () => this.remove() },
      ] },
    ] });
    return { scope: 'contacts', sections };
  }
}

export default {
  id: 'contacts', name: 'Contacts', icon: 'contact', description: 'People and their cards', keywords: 'address book people phone email',
  defaultSize: { w: 480, h: 600 },
  create: () => new Contacts(),
};
