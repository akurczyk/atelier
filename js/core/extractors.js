// Derived properties for the built-in kinds of file, read from their content with the same
// parsers the apps use. Registered by vfs.js at load time (registerBuiltins). Extractors are
// pure functions of the node; vfs caches their results per node id + modified time.
import { parseVCard } from '../apps/lib/vcard.js';
import { parseICS } from '../apps/lib/ical.js';
import { parseEml } from '../apps/lib/eml.js';
import { parseChat } from '../apps/lib/chatfile.js';

/** Plain text of a document's HTML (no DOM: fast, and safe in a worker). */
export function htmlText(html) {
  return String(html || '')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|h[1-6]|li|blockquote|pre|div)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}
const words = t => (String(t).match(/[\p{L}\p{N}’']+/gu) || []).length;
const addr = a => (a?.name ? `${a.name} <${a.email}>` : a?.email || '');

export function registerBuiltins(vfs) {
  const D = (key, label, type = 'text', extra) => vfs.describeProp(key, { label, type, ...extra });
  // built-ins
  D('name', 'Name'); D('kind', 'Kind'); D('ext', 'Extension'); D('size', 'Size', 'number'); D('created', 'Created', 'date');
  D('modified', 'Modified', 'date'); D('path', 'Path'); D('folder', 'Folder'); D('tags', 'Tags', 'tag'); D('type', 'Type');
  // user properties the seed and the apps use
  D('album', 'Album'); D('rating', 'Rating', 'rating'); D('people', 'People', 'list'); D('place', 'Place'); D('liked', 'Liked', 'bool');
  D('favorite', 'Favorite', 'bool'); D('artist', 'Artist'); D('genre', 'Genre'); D('year', 'Year', 'number'); D('duration', 'Duration', 'number');
  D('description', 'Description'); D('category', 'Category'); D('comment', 'Comment'); D('project', 'Project'); D('status', 'Status');
  // derived
  D('email', 'Email'); D('phone', 'Phone'); D('company', 'Company'); D('jobtitle', 'Job title'); D('group', 'Group'); D('birthday', 'Birthday', 'date');
  D('title', 'Title'); D('start', 'Starts', 'date'); D('end', 'Ends', 'date'); D('calendar', 'Calendar'); D('location', 'Location'); D('allday', 'All day', 'bool');
  D('from', 'From'); D('to', 'To', 'list'); D('subject', 'Subject'); D('date', 'Date', 'date'); D('read', 'Read', 'bool'); D('unread', 'Unread', 'bool');
  D('flagged', 'Flagged', 'bool'); D('replied', 'Replied', 'bool'); D('mailbox', 'Mailbox'); D('attachments', 'Attachments', 'number');
  D('with', 'With', 'list'); D('messages', 'Messages', 'number'); D('pinned', 'Pinned', 'bool'); D('muted', 'Muted', 'bool');
  D('width', 'Width', 'number'); D('height', 'Height', 'number'); D('orientation', 'Orientation', 'text', { values: ['landscape', 'portrait', 'square'] });
  D('drawing', 'Drawing', 'bool'); D('pages', 'Pages', 'number'); D('words', 'Words', 'number'); D('lines', 'Lines', 'number');
  D('url', 'Address'); D('host', 'Host'); D('note', 'Note', 'bool'); D('color', 'Colour');

  vfs.registerExtractor('contact', n => {
    const c = parseVCard(n.content);
    return { email: c.email, phone: c.phone, company: c.company, jobtitle: c.title, group: c.category, favorite: c.favorite, birthday: c.birthday };
  });
  vfs.registerExtractor('event', n => {
    const e = parseICS(n.content);
    return { title: e.title, start: e.start, end: e.end, allday: e.allDay, location: e.location, calendar: vfs.get(n.parent)?.name || '' };
  });
  vfs.registerExtractor('mail', n => {
    const m = parseEml(n.content);
    return {
      from: addr(m.from), to: m.to.map(addr), subject: m.subject, date: m.date || n.created,
      read: m.read, unread: !m.read, flagged: m.flagged, replied: m.replied,
      mailbox: vfs.get(n.parent)?.name || '', attachments: n.meta?.attachments?.length || 0,
    };
  });
  vfs.registerExtractor('chat', n => {
    const c = parseChat(n.content);
    const withLine = (/^With:[ \t]*(.*)$/mi.exec(String(n.content || '').split('\n\n')[0]) || [])[1] || '';
    const names = [...withLine.matchAll(/\(([^)]+)\)/g)].map(m => m[1]);
    return { title: c.title || '', with: names.length ? names : c.people, unread: n.meta?.unread || 0, pinned: c.pinned, muted: c.muted, messages: c.msgs.length };
  });
  vfs.registerExtractor('image', n => {
    const { w, h } = n.meta?.width ? { w: n.meta.width, h: n.meta.height } : vfs.imageSize(n);
    return { width: w, height: h, orientation: w > h * 1.05 ? 'landscape' : h > w * 1.05 ? 'portrait' : 'square', drawing: !!n.meta?.drawing };
  });
  vfs.registerExtractor('pdf', n => ({ title: n.meta?.title || n.name.replace(/\.\w+$/, ''), pages: n.meta?.pages }));
  vfs.registerExtractor('doc', n => {
    const m = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(n.content || '');
    const text = htmlText(n.content);
    return { title: m ? htmlText(m[1]) : text.split('\n')[0].slice(0, 80), words: words(text) };
  });
  vfs.registerExtractor('text', n => {
    const t = String(n.content || '');
    const out = { title: (t.split('\n').find(l => l.trim()) || '').trim().slice(0, 80), words: words(t), lines: t ? t.split('\n').length : 0 };
    if (n.meta?.note) Object.assign(out, { note: true, pinned: !!n.meta.pinned, color: n.meta.color || '' });
    return out;
  });
  vfs.registerExtractor('link', n => {
    let host = '';
    try { host = new URL(n.url).hostname.replace(/^www\./, ''); } catch { /* not a URL */ }
    return { url: n.url || '', host };
  });
}
