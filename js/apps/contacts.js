// Contacts: a contact is a card, and the card is the window. The list of people, search,
// groups, the card's fields (edited in place in the inspector), recent interactions and actions
// live in the inspector. Mail, Messages and Calendar (birthdays) all read from the same address
// book. Each card is a vCard file in Home/Contacts (lib/people.js); a .vcf opened from Files
// shows here too. Groups are the cards' CATEGORIES plus smart groups: smart folders over contact
// properties in Home/Contacts/Groups (`kind:contact company:Atelier`). Searching with property
// terms (`company:Atelier`, `is:favorite`) filters with the same query language, and "Save as
// Smart Group…" keeps the search.
import { h, toast } from '../core/util.js';
import { bus } from '../core/bus.js';
import { icon } from '../core/icons.js';
import { avatar } from '../core/inspector.js';
import { vfs, isStructured, parseQuery } from '../core/vfs.js';
import {
  people, contact, sortedContacts, avatarOf, addContact, updateContact, removeContact, trashContact, GROUPS, GROUPS_DIR,
  smartGroups, inSmartGroup, createSmartGroup, ensureGroups, findDuplicates, mergedCard,
} from './lib/people.js';
import { toVCard } from './lib/vcard.js';

const groupOf = id => GROUPS.find(g => g.id === id) || null;
const age = b => { if (!/^\d{4}-\d\d-\d\d$/.test(b || '')) return null; const d = new Date(b), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a; };
const groupLabel = g => groupOf(g)?.name || (g ? g[0].toUpperCase() + g.slice(1) : '');
const shortDate = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const toMs = v => (typeof v === 'number' ? v : /^\d{4}-\d\d-\d\d/.test(v || '') ? new Date(String(v).length > 10 ? v : v + 'T00:00').getTime() : 0);

// Recent interactions are vfs queries; cache them until the file system changes.
let vfsGen = 0;
bus.on('vfs', () => { vfsGen++; });

class Contacts {
  mount(el, params, ctx) {
    this.ctx = ctx;
    this.q = '';
    this.group = 'all';
    ensureGroups();
    this.root = h('div', { class: 'card-desk' });
    el.append(this.root);
    this.id = contact(params.id) ? params.id : sortedContacts()[0]?.id || null;
    this.picked = new Set(this.id ? [this.id] : []);
    this.off = [
      people.on(() => this.refresh()),
      bus.on('vfs', e => {
        if (e?.id === this.id && !people.data.list.some(p => p.id === this.id)) this.refresh();
        else if (this.group !== 'all' && (e?.id === this.group || vfs.get(e?.id)?.parent === GROUPS_DIR)) this.emit();
      }),
    ];
    this.render();
  }
  unmount() { this.off.forEach(f => f()); }
  refresh() {
    if (!contact(this.id)) this.id = this.visibleList()[0]?.id || sortedContacts()[0]?.id || null;
    this.picked = new Set([...this.picked].filter(id => contact(id)));
    if (!this.picked.size && this.id) this.picked.add(this.id);
    this.render();
  }
  serialize() { return { id: this.id }; }
  get c() { return contact(this.id); }
  get many() { return this.picked.size > 1 ? [...this.picked].map(contact).filter(Boolean) : []; }
  emit() { this.ctx.emit('selectionchange', { id: this.id, n: this.picked.size, group: this.group }); }
  show(id, newWindow = false) { if (newWindow) this.ctx.open('contacts', { id }); else { this.id = id; this.picked = new Set([id]); this.render(); } }
  selectMany(ids) {
    if (!ids.length) return;
    this.picked = new Set(ids);
    if (!this.picked.has(this.id)) this.id = ids[ids.length - 1];
    this.render();
  }

  // ------------------------------------------------------------------ shared hooks
  document() { return this.c && vfs.get(this.id) ? this.id : null; }
  selectedNodes() { return [...this.picked].filter(id => vfs.get(id)); }

  // ------------------------------------------------------------------ groups & search
  /** Category groups in use (the standard three first) and smart groups. */
  groups() {
    const used = new Set(sortedContacts().map(c => c.group).filter(Boolean));
    const cats = [...GROUPS.map(g => g.id), ...[...used].filter(g => !groupOf(g)).sort()];
    return { cats, smart: smartGroups() };
  }
  inGroup(p, g = this.group) {
    if (g === 'all') return true;
    if (g === 'fav') return !!p.favorite;
    const sg = vfs.get(g);
    if (sg && vfs.isSmart(sg)) return inSmartGroup({ query: sg.meta.query }, p.id);
    return p.group === g;
  }
  matchesQ(p) {
    const q = this.q.trim();
    if (!q) return true;
    if (isStructured(q)) { try { return vfs.matches(p.id, 'kind:contact ' + q); } catch { return false; } }
    const w = q.toLowerCase();
    return [p.name, p.email, p.company, p.phone, p.title].join(' ').toLowerCase().includes(w);
  }
  visibleList() { return sortedContacts().filter(p => this.inGroup(p) && this.matchesQ(p)); }
  groupName(g = this.group) { if (g === 'all') return 'All Contacts'; const sg = vfs.get(g); return sg && vfs.isSmart(sg) ? sg.name : groupLabel(g); }

  async saveSmartGroup() {
    const q = this.q.trim();
    const query = /\bkind:/.test(q) ? q : `kind:contact ${q}`;
    const name = await this.ctx.prompt({ title: 'Save as Smart Group', message: `A smart group is a saved search in Home/Contacts/Groups. It shows everyone who matches “${q}”, now and later.`, value: q.replace(/^[a-z]+:/i, '').replace(/[|"]/g, ' ').trim() || 'Smart Group', ok: 'Save' });
    if (!name) return;
    const n = createSmartGroup(name, query);
    this.q = ''; this.group = n.id;
    this.emit();
  }
  async newSmartGroup() {
    const query = await this.ctx.prompt({ title: 'New Smart Group', message: 'Who belongs in it? Use contact properties, e.g. company:Atelier, is:favorite, group:Friends, nextbirthday:month or plain words.', value: 'company:', ok: 'Next' });
    if (!query) return;
    this.q = query; this.saveSmartGroup();
  }
  async editSmartGroup(g) {
    const query = await this.ctx.prompt({ title: `Edit “${g.name}”`, message: 'The query that decides who is in this smart group.', value: g.query, ok: 'Save' });
    if (query) vfs.update(g.id, { meta: { ...vfs.get(g.id).meta, query: /\bkind:/.test(query) ? query : 'kind:contact ' + query } });
  }
  async renameGroup(g) {
    const name = await this.ctx.prompt({ title: 'Rename Smart Group', value: g.name, ok: 'Rename' });
    if (name) vfs.rename(g.id, name);
  }
  async deleteSmartGroup(g) {
    if (!(await this.ctx.confirm({ title: `Delete “${g.name}”?`, message: 'Only the smart group goes; the cards stay in Contacts.', ok: 'Delete', danger: true }))) return;
    vfs.remove(g.id);
    if (this.group === g.id) this.group = 'all';
    this.emit();
  }
  /** Add contacts to a group: a category (CATEGORIES) or a smart group (sets the properties its query implies). */
  addToGroup(list, g) {
    const sg = vfs.get(g);
    let n = 0;
    if (sg && vfs.isSmart(sg)) {
      // the card fields a smart group's simple terms imply (company:Atelier, is:favorite, group:Friends…)
      const FIELD = { company: 'company', jobtitle: 'title', title: 'title', group: 'group', category: 'group', email: 'email', phone: 'phone', address: 'address' };
      const patch = {};
      for (const g of parseQuery(sg.meta.query).clauses) {
        const t = g.length === 1 && !g[0].neg && (g[0].op === ':' || g[0].op === '=') && g[0].values.length === 1 ? g[0] : null;
        if (!t) continue;
        if (t.key === 'is' && /^favou?rite$/i.test(t.values[0])) patch.favorite = true;
        else if (t.key === 'favorite') patch.favorite = /^(yes|true)$/i.test(t.values[0]);
        else if (FIELD[t.key]) patch[FIELD[t.key]] = FIELD[t.key] === 'group' ? (GROUPS.find(x => x.name.toLowerCase() === t.values[0].toLowerCase())?.id || t.values[0].toLowerCase()) : t.values[0];
      }
      for (const c of list) {
        if (!inSmartGroup({ query: sg.meta.query }, c.id) && Object.keys(patch).length) updateContact(c.id, patch);
        if (inSmartGroup({ query: sg.meta.query }, c.id)) n++;
      }
    }
    else for (const c of list) { updateContact(c.id, { group: g }); n++; }
    toast(n ? `Added ${list.length === 1 ? list[0].name : n + ' people'} to ${this.groupName(g)}` : `“${this.groupName(g)}” is decided by its query — edit the cards instead`);
  }

  // ------------------------------------------------------------------ rendering
  render() {
    const c = this.c, many = this.many;
    this.ctx.setTitle(many.length ? `${many.length} Contacts` : c ? c.name : 'Contacts');
    if (many.length) {
      this.root.replaceChildren(h('div', { class: 'card-stack' }, many.slice(0, 12).map(p => h('button', { class: 'card-mini' + (p.id === this.id ? ' on' : ''), onclick: () => this.show(p.id) },
        avatar(avatarOf(p.name, p.email), 40), h('b', null, p.name), h('small', null, p.company || p.email || '—'))),
      many.length > 12 ? h('p', { class: 'card-more' }, `and ${many.length - 12} more`) : null));
      this.emit();
      return;
    }
    if (!c) { this.root.replaceChildren(h('div', { class: 'note-empty' }, 'No contacts.', h('small', null, 'Add one with + in the inspector.'))); this.emit(); return; }
    const row = (ic, label, value, href) => (value ? h('div', { class: 'card-row' }, h('span', { class: 'card-ic' }, icon(ic, 16)), h('div', null, h('small', null, label), href ? h('a', { href: '#', onclick: e => { e.preventDefault(); href(); } }, value) : h('span', null, value))) : null);
    const a = age(c.birthday), g = c.group ? groupOf(c.group) || { name: groupLabel(c.group), color: '#64748b' } : null;
    this.root.replaceChildren(h('article', { class: 'card' },
      h('div', { class: 'card-top' }, avatar(avatarOf(c.name, c.email), 84),
        h('h1', null, c.name, c.favorite ? h('span', { class: 'card-star', title: 'Favorite' }, icon('star', 16, 2)) : null),
        c.title || c.company ? h('p', null, [c.title, c.company].filter(Boolean).join(' · ')) : null,
        g ? h('span', { class: 'card-group', style: { '--gc': g.color } }, g.name) : null),
      h('div', { class: 'card-rows' },
        row('mail', 'email', c.email, () => this.mail([c])),
        row('phone', 'phone', c.phone),
        row('map-pin', 'address', c.address),
        row('calendar', 'birthday', c.birthday ? new Date(c.birthday).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) + (a != null ? ` · ${a} years` : '') : '', () => this.ctx.open('calendar', { date: new Date().getFullYear() + c.birthday.slice(4), view: 'month' })),
        c.note ? h('div', { class: 'card-note' }, c.note) : null)));
    this.emit();
  }
  mail(list) {
    const to = list.filter(c => c?.email).map(c => `${c.name} <${c.email}>`);
    if (to.length) this.ctx.open('mail', { compose: { to: to.join(', ') } });
    else toast('No email address');
  }
  message(c) { if (c) this.ctx.open('messages', { with: c.id }); }
  call(c) { if (c?.phone) toast(`Calling ${c.name}… (just pretend)`); }
  /** A new contact is a new card: its own window (unless this window shows no card). */
  newContact() {
    const own = !!this.c;
    const g = this.group, sg = vfs.get(g);
    const c = addContact({ group: g !== 'all' && g !== 'fav' && !(sg && vfs.isSmart(sg)) ? g : '' });
    this.show(c.id, own);
    if (sg && vfs.isSmart(sg)) this.addToGroup([contact(c.id)], g);
    setTimeout(() => { const f = document.querySelector('#panel .f-cname input'); f?.focus(); f?.select(); }, 60);
  }
  async remove(list = this.many.length ? this.many : [this.c].filter(Boolean)) {
    if (!list.length) return;
    const one = list.length === 1;
    if (!(await this.ctx.confirm({ title: one ? `Delete ${list[0].name}?` : `Delete ${list.length} contacts?`, message: one ? 'The card’s file is deleted from Home/Contacts.' : 'Their card files are deleted from Home/Contacts.', ok: 'Delete', danger: true }))) return;
    list.forEach(c => removeContact(c.id));
  }
  set(k, v) { updateContact(this.id, { [k]: v }); }
  /** All selected cards as one .vcf file in Downloads. */
  exportCards(list) {
    const dir = vfs.get('downloads') ? 'downloads' : 'root';
    const n = vfs.create(dir, list.length === 1 ? `${list[0].name}.vcf` : `${list.length} Contacts.vcf`, { kind: 'contact', content: list.map(c => toVCard({ ...c, category: groupLabel(c.group) })).join('') });
    toast(`Exported ${list.length === 1 ? 'the card' : list.length + ' cards'} to ${vfs.get(dir).name}`);
    this.ctx.reveal(n.id);
  }

  // ------------------------------------------------------------------ duplicates
  /** A sheet listing likely duplicates with a preview of each merged card. */
  async mergeDuplicates() {
    const pairs = findDuplicates();
    if (!pairs.length) { toast('No duplicates found'); return; }
    const on = pairs.map(() => true);
    const field = (k, v) => (v ? h('div', { class: 'mg-f' }, h('small', null, k), h('span', null, v)) : null);
    const content = h('div', { class: 'mg-list' }, pairs.map((p, i) => {
      const m = mergedCard(p.a, p.b);
      const cb = h('input', { type: 'checkbox', checked: true, onchange: () => { on[i] = cb.checked; row.classList.toggle('off', !cb.checked); } });
      const row = h('label', { class: 'mg-row' }, cb,
        h('div', { class: 'mg-pair' },
          h('div', { class: 'mg-who' }, avatar(avatarOf(p.a.name, p.a.email), 26), h('b', null, p.a.name), h('span', { class: 'mg-plus' }, '+'), avatar(avatarOf(p.b.name, p.b.email), 26), h('b', null, p.b.name), h('em', null, p.why)),
          h('div', { class: 'mg-prev' }, field('Name', m.name), field('Email', m.email), field('Phone', m.phone), field('Company', m.company), field('Birthday', m.birthday), field('Note', m.note))));
      return row;
    }));
    const ok = await this.ctx.sheet({
      title: 'Merge Duplicates', width: 520,
      message: `${pairs.length} card${pairs.length > 1 ? 's look' : ' looks'} like ${pairs.length > 1 ? 'they belong' : 'it belongs'} to someone already in Contacts. Merging keeps the first card’s file and moves the other one to the Trash.`,
      content, buttons: [{ label: 'Cancel', cancel: true, value: false }, { label: 'Merge', primary: true, value: true }],
    });
    if (!ok) return;
    const done = [];
    pairs.forEach((p, i) => {
      if (!on[i] || !vfs.get(p.a.id) || !vfs.get(p.b.id)) return;
      const before = vfs.get(p.a.id).content;
      updateContact(p.a.id, mergedCard(p.a, p.b));
      if (trashContact(p.b.id)) done.push({ keep: p.a.id, before, gone: p.b.id, parent: vfs.get(p.b.id)?.meta?.trashedFrom, name: vfs.get(p.b.id)?.meta?.trashedName });
    });
    if (!done.length) return;
    if (done.some(d => d.gone === this.id || this.picked.has(d.gone))) this.show(done[0].keep);
    toast(done.length === 1 ? `Merged into ${contact(done[0].keep)?.name}` : `Merged ${done.length} duplicates`, { undo: () => done.forEach(d => {
      if (vfs.get(d.keep)) vfs.update(d.keep, { content: d.before });
      const n = vfs.get(d.gone);
      if (n && d.parent && vfs.get(d.parent)) { const { trashedFrom, trashedName, trashedAt, ...rest } = n.meta || {}; n.meta = rest; vfs.move(d.gone, d.parent); if (d.name && n.name !== d.name) vfs.rename(d.gone, d.name); }
    }) });
  }

  // ------------------------------------------------------------------ recent interactions
  /** Mails from/to them, events with them, conversations and notes mentioning them (newest first). */
  interactions(c) {
    const key = `${c.id}|${c.name}|${c.email}|${vfsGen}`;
    if (this._ix?.key === key) return this._ix.items;
    const first = c.name.split(/\s+/)[0], seen = new Set(), out = [];
    const q = o => { try { return vfs.query(o, { limit: 40 }); } catch { return []; } };
    const add = (n, kind, label, sub, t) => { if (!seen.has(n.id)) { seen.add(n.id); out.push({ n, kind, label, sub, t }); } };
    if (c.email) {
      for (const n of q({ kind: 'mail', from: c.email })) { const p = vfs.props(n); add(n, 'mail', p.subject || n.name, 'Mail from ' + first, toMs(p.date)); }
      for (const n of q({ kind: 'mail', to: c.email })) { const p = vfs.props(n); add(n, 'mail', p.subject || n.name, 'Mail to ' + first, toMs(p.date)); }
      for (const n of q({ kind: 'event', attendees: c.email })) { const p = vfs.props(n); add(n, 'event', p.title || n.name, 'Event', toMs(p.start)); }
    }
    if (first.length > 2) for (const n of q({ kind: 'event', title: first })) { const p = vfs.props(n); add(n, 'event', p.title || n.name, 'Event', toMs(p.start)); }
    for (const n of q({ kind: 'chat', with: c.name })) { const p = vfs.props(n); add(n, 'chat', p.title || n.name.replace(/\.[^.]+$/, ''), `Conversation · ${p.messages || 0} messages`, n.modified); }
    if (first.length > 2) for (const n of q({ kind: 'text', note: true, text: first })) { const p = vfs.props(n); add(n, 'note', p.title || n.name, 'Note', n.modified); }
    out.sort((a, b) => b.t - a.t);
    this._ix = { key, items: out.slice(0, 8) };
    return this._ix.items;
  }

  // ------------------------------------------------------------------ menus & inspector
  acceptsDrop(p) { return p.type === 'text' && /@/.test(p.text); }
  onDrop(p) {
    const email = /[^\s<>]+@[^\s<>]+/.exec(p.text)?.[0];
    if (email) this.show(addContact({ name: email.split('@')[0], email }).id);
  }
  /** Commands for one or several contacts (right-click menus and list items). */
  contactItems(list) {
    const c = list[0];
    if (!c) return [];
    const { cats, smart } = this.groups();
    if (list.length > 1) return [
      { header: `${list.length} Contacts` },
      { label: 'Send Email to All', icon: 'mail', disabled: !list.some(x => x.email), action: () => this.mail(list) },
      { label: 'Export vCards', icon: 'download', action: () => this.exportCards(list) },
      '-',
      { header: 'Add to Group' },
      ...cats.map(g => ({ label: groupLabel(g), color: groupOf(g)?.color, checked: list.every(x => x.group === g), action: () => this.addToGroup(list, g) })),
      ...smart.map(g => ({ label: g.name, icon: 'search', checked: list.every(x => inSmartGroup(g, x.id)), action: () => this.addToGroup(list, g.id) })),
      '-',
      { label: 'Delete…', icon: 'trash', danger: true, action: () => this.remove(list) },
    ];
    return [
      { label: 'Open in New Window', icon: 'external', action: () => this.ctx.open('contacts', { id: c.id }) },
      '-',
      { label: 'Send Email', icon: 'mail', disabled: !c.email, action: () => this.mail([c]) },
      { label: 'Send Message', icon: 'message-circle', action: () => this.message(c) },
      { label: 'Call', icon: 'phone', disabled: !c.phone, action: () => this.call(c) },
      '-',
      { label: 'Favorite', icon: 'star', checked: !!c.favorite, action: () => updateContact(c.id, { favorite: !c.favorite }) },
      { label: 'Export vCard', icon: 'download', action: () => this.exportCards([c]) },
      { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(c.id) },
      '-',
      { label: 'Delete…', icon: 'trash', danger: true, action: () => this.remove([c]) },
    ];
  }
  getContextMenu(e) {
    const mini = e.target.closest?.('.card-mini');
    if (mini || this.many.length) return this.contactItems(this.many);
    return this.c ? this.contactItems([this.c]) : [{ label: 'New Contact', icon: 'user-plus', action: () => this.newContact() }];
  }
  getMenu() {
    const c = this.c, sel = this.many.length ? this.many : c ? [c] : [];
    return [
      { title: 'File', items: [
        { label: 'New Contact', icon: 'user-plus', shortcut: 'Alt+N', action: () => this.newContact() },
        { label: 'New Smart Group…', icon: 'folder-plus', action: () => this.newSmartGroup() },
        { label: 'Open in New Window', icon: 'external', disabled: !c, action: () => this.ctx.open('contacts', { id: this.id }) },
        '-',
        { label: sel.length > 1 ? 'Export vCards' : 'Export vCard', icon: 'download', disabled: !sel.length, action: () => this.exportCards(sel) },
        { label: 'Show in Files', icon: 'folder', disabled: !c, action: () => this.ctx.reveal(c.id) },
        '-',
        { label: 'Delete…', icon: 'trash', disabled: !sel.length, action: () => this.remove(sel) },
      ] },
      { title: 'Edit', items: [
        { label: 'Select All', shortcut: 'Mod+A', action: () => this.selectMany(this.visibleList().map(p => p.id)) },
        '-',
        { label: 'Merge Duplicates…', icon: 'users', action: () => this.mergeDuplicates() },
      ] },
      { title: 'Contact', items: [
        { label: sel.length > 1 ? 'Send Email to All' : 'Send Email', icon: 'mail', disabled: !sel.some(x => x.email), action: () => this.mail(sel) },
        { label: 'Send Message', icon: 'message-circle', disabled: !c || sel.length > 1, action: () => this.message(c) },
        { label: 'Call', icon: 'phone', disabled: !c?.phone || sel.length > 1, action: () => this.call(c) },
        '-',
        { label: 'Favorite', icon: 'star', checked: !!c?.favorite, disabled: !c || sel.length > 1, action: () => this.set('favorite', !c.favorite) },
      ] },
    ];
  }
  getInspector() {
    const c = this.c, many = this.many;
    const list = this.visibleList();
    const q = this.q.trim();
    const sections = [
      { title: 'Contacts', action: { icon: 'plus', title: 'New Contact (Alt+N)', action: () => this.newContact() }, fields: [
        { type: 'text', id: 'q', icon: 'search', value: this.q, placeholder: 'Search people', onInput: v => { this.q = v; this.emit(); } },
        q ? { type: 'buttons', id: 'savesg', grow: true, buttons: [{ label: 'Save as Smart Group…', icon: 'folder-plus', title: 'Keep this search as a smart group', action: () => this.saveSmartGroup() }] } : null,
        { type: 'list', id: 'people', maxRows: 7, multi: true, empty: q ? 'Nobody matches.' : 'Nobody in this group.',
          onSelectMany: ids => this.selectMany(ids),
          items: list.map(p => ({ id: p.id, label: p.name, sub: p.company || p.email, avatar: avatarOf(p.name, p.email), active: this.picked.has(p.id), action: e => this.show(p.id, e?.altKey),
            menu: () => this.contactItems(this.picked.has(p.id) && this.picked.size > 1 ? this.many : [contact(p.id)]) })) },
        { type: 'note', id: 'althint', text: 'Alt-click opens in a new window. Search also takes properties: company:Atelier, is:favorite.' },
      ] },
    ];
    // groups: All, the CATEGORIES in use, then the smart groups (saved searches)
    const { cats, smart } = this.groups();
    const all = sortedContacts();
    sections.push({ title: 'Groups', action: { icon: 'folder-plus', title: 'New Smart Group…', action: () => this.newSmartGroup() }, fields: [
      { type: 'list', id: 'groups', maxRows: 8, items: [
        { id: 'all', label: 'All Contacts', icon: 'users', badge: all.length, active: this.group === 'all', action: () => { this.group = 'all'; this.emit(); } },
        ...cats.map(g => ({ id: g, label: groupLabel(g), color: groupOf(g)?.color || '#64748b', badge: all.filter(p => p.group === g).length || undefined, active: this.group === g, action: () => { this.group = g; this.emit(); },
          menu: [
            { label: 'Send Email to Group', icon: 'mail', action: () => this.mail(all.filter(p => p.group === g)) },
            { label: 'Select Everyone', icon: 'users', action: () => { this.group = g; this.selectMany(all.filter(p => p.group === g).map(p => p.id)); } },
          ] })),
        ...smart.map(g => ({ id: g.id, label: g.name, icon: 'search', badge: all.filter(p => inSmartGroup(g, p.id)).length || undefined, active: this.group === g.id, action: e => (e?.altKey ? this.ctx.open('files', { id: g.id }) : (this.group = g.id, this.emit())),
          menu: [
            { label: 'Send Email to Group', icon: 'mail', action: () => this.mail(all.filter(p => inSmartGroup(g, p.id))) },
            { label: 'Edit Query…', icon: 'search', action: () => this.editSmartGroup(g) },
            { label: 'Rename…', icon: 'pencil', action: () => this.renameGroup(g) },
            { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(g.id) },
            '-',
            { label: 'Delete…', icon: 'trash', danger: true, action: () => this.deleteSmartGroup(g) },
          ] })),
      ] },
    ] });
    if (many.length) {
      sections.push({ title: `${many.length} Selected`, fields: [
        { type: 'buttons', id: 'manyacts', grow: true, buttons: [
          { label: 'Email', icon: 'mail', title: 'Send Email to All', disabled: !many.some(x => x.email), action: () => this.mail(many) },
          { label: 'Export', icon: 'download', title: 'Export vCards as one .vcf', action: () => this.exportCards(many) },
          { icon: 'trash', title: 'Delete…', danger: true, action: () => this.remove(many) },
        ] },
        { type: 'select', id: 'addgrp', label: 'Add to group', value: '', options: [{ value: '', label: 'Choose…' }, ...cats.map(g => ({ value: g, label: groupLabel(g) })), ...smart.map(g => ({ value: g.id, label: g.name + ' (smart)' }))], onChange: v => { if (v) this.addToGroup(many, v); } },
        { type: 'note', id: 'manynote', text: 'Mod-click adds or removes people, Shift-click selects a range.' },
      ] });
      return { scope: 'contacts', sections };
    }
    if (!c) return { scope: 'contacts', sections };
    sections.push({ title: 'Card', fields: [
      { type: 'text', id: 'name', className: 'f-cname', label: 'Name', value: c.name, onChange: v => v.trim() && this.set('name', v.trim()) },
      { type: 'text', id: 'email', label: 'Email', value: c.email, placeholder: 'name@example.com', onChange: v => this.set('email', v.trim()) },
      { type: 'text', id: 'phone', label: 'Phone', value: c.phone, onChange: v => this.set('phone', v.trim()) },
      { type: 'toggle', id: 'fav', label: 'Favorite', value: !!c.favorite, onChange: v => this.set('favorite', v) },
      { type: 'buttons', id: 'acts', grow: true, buttons: [
        { label: 'Mail', icon: 'mail', disabled: !c.email, action: () => this.mail([c]) },
        { label: 'Message', icon: 'message-circle', action: () => this.message(c) },
        { label: 'Call', icon: 'phone', disabled: !c.phone, action: () => this.call(c) },
      ] },
    ] });
    const ix = this.interactions(c);
    const IC = { mail: 'mail', event: 'calendar', chat: 'message-circle', note: 'sticky-note' };
    sections.push({ title: 'Recent Interactions', fields: [
      { type: 'list', id: 'ix', maxRows: 6, empty: `Nothing with ${c.name.split(' ')[0]} yet.`, items: ix.map(x => ({
        id: x.n.id, label: x.label, icon: IC[x.kind], sub: x.sub + (x.t ? ' · ' + shortDate(x.t) : ''),
        action: e => this.ctx.openNode(vfs.get(x.n.id), e?.altKey ? { newWindow: true } : {}),
        menu: [{ label: 'Open', icon: 'external', action: () => this.ctx.openNode(vfs.get(x.n.id)) }, { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(x.n.id) }],
      })) },
    ] });
    sections.push({ title: 'More Details', collapsed: true, fields: [
      { type: 'text', id: 'title', label: 'Job title', value: c.title, onChange: v => this.set('title', v.trim()) },
      { type: 'text', id: 'company', label: 'Company', value: c.company, onChange: v => this.set('company', v.trim()) },
      { type: 'text', id: 'address', label: 'Address', value: c.address, onChange: v => this.set('address', v.trim()) },
      { type: 'date', id: 'birthday', label: 'Birthday', value: c.birthday, onChange: v => this.set('birthday', v) },
      { type: 'select', id: 'grp', label: 'Group', value: c.group || '', options: [{ value: '', label: 'None' }, ...cats.map(g => ({ value: g, label: groupLabel(g) }))], onChange: v => this.set('group', v) },
      { type: 'textarea', id: 'note', label: 'Note', rows: 3, value: c.note, onChange: v => this.set('note', v) },
    ] });
    sections.push({ title: 'Manage', collapsed: true, fields: [
      { type: 'info', id: 'file', rows: [['File', vfs.pathOf(c.id)]] },
      { type: 'buttons', id: 'tools', grow: true, buttons: [{ label: 'Merge Duplicates…', icon: 'users', action: () => this.mergeDuplicates() }] },
      { type: 'buttons', id: 'del', grow: true, buttons: [
        { label: 'Show in Files', icon: 'folder', action: () => this.ctx.reveal(c.id) },
        { label: 'Delete…', icon: 'trash', danger: true, action: () => this.remove([c]) },
      ] },
    ] });
    return { scope: 'contacts', sections };
  }
}

export default {
  id: 'contacts', name: 'Contacts', icon: 'contact', description: 'People, their cards and groups', keywords: 'address book people phone email group duplicates vcard',
  defaultSize: { w: 480, h: 600 },
  create: () => new Contacts(),
};
