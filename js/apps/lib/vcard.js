// vCard 3.0 reader/writer for contact files (Home/Contacts/<Name>.vcf). The text is the
// document: Contacts parses it on demand and writes it back. Properties Atelier doesn't
// know are kept verbatim (`extra`) so hand edits survive a round trip.

const esc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
const unesc = s => String(s ?? '').replace(/\\([nN,;\\])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
/** Split on separators that aren't backslash-escaped. */
const splitUnesc = (s, sep) => { const out = []; let cur = ''; for (let i = 0; i < s.length; i++) { if (s[i] === '\\' && i + 1 < s.length) { cur += s[i] + s[i + 1]; i++; } else if (s[i] === sep) { out.push(cur); cur = ''; } else cur += s[i]; } out.push(cur); return out; };

/** Unfolded content lines → [{ name, params, value }] (name upper case, group prefix dropped). */
export function contentLines(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const out = [];
  for (const raw of lines) {
    const i = raw.indexOf(':');
    if (i < 1) continue;
    const [head, ...params] = raw.slice(0, i).split(';');
    out.push({ name: head.replace(/^[^.]*\./, '').toUpperCase(), params: params.join(';').toUpperCase(), value: raw.slice(i + 1), raw });
  }
  return out;
}

const KNOWN = new Set(['BEGIN', 'END', 'VERSION', 'PRODID', 'FN', 'N', 'EMAIL', 'TEL', 'ORG', 'TITLE', 'BDAY', 'ADR', 'NOTE', 'CATEGORIES', 'X-ATELIER-FAVORITE', 'REV']);

/** vCard text → { name, email, phone, company, title, birthday, address, note, favorite, category, extra } */
export function parseVCard(text) {
  const c = { name: '', email: '', phone: '', company: '', title: '', birthday: '', address: '', note: '', favorite: false, category: '', extra: [] };
  let n = '';
  for (const l of contentLines(text)) {
    const v = l.value;
    switch (l.name) {
      case 'FN': c.name = unesc(v).trim(); break;
      case 'N': { const [fam = '', giv = ''] = splitUnesc(v, ';').map(unesc); n = [giv, fam].filter(Boolean).join(' '); break; }
      case 'EMAIL': if (!c.email) c.email = unesc(v).trim(); break;
      case 'TEL': if (!c.phone) c.phone = unesc(v).replace(/^tel:/i, '').trim(); break;
      case 'ORG': c.company = splitUnesc(v, ';').map(unesc).filter(Boolean).join(', '); break;
      case 'TITLE': c.title = unesc(v).trim(); break;
      case 'BDAY': { const d = v.trim().replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'); c.birthday = /^\d{4}-\d\d-\d\d/.test(d) ? d.slice(0, 10) : ''; break; }
      case 'ADR': if (!c.address) c.address = splitUnesc(v, ';').map(x => unesc(x).trim()).filter(Boolean).join(', '); break;
      case 'NOTE': c.note = unesc(v); break;
      case 'CATEGORIES': c.category = unesc(splitUnesc(v, ',')[0] || '').trim(); break;
      case 'X-ATELIER-FAVORITE': c.favorite = /^(true|yes|1)$/i.test(v.trim()); break;
      default: if (!KNOWN.has(l.name)) c.extra.push(l.raw);
    }
  }
  if (!c.name) c.name = n || c.email || 'Unnamed';
  return c;
}


/** Contact fields → vCard 3.0 text. */
export function toVCard(c) {
  const words = String(c.name || '').trim().split(/\s+/);
  const fam = words.length > 1 ? words[words.length - 1] : '', giv = words.length > 1 ? words.slice(0, -1).join(' ') : words[0] || '';
  const L = ['BEGIN:VCARD', 'VERSION:3.0', 'PRODID:-//Atelier//Contacts//EN', `FN:${esc(c.name)}`, `N:${esc(fam)};${esc(giv)};;;`];
  if (c.email) L.push(`EMAIL;TYPE=INTERNET:${esc(c.email)}`);
  if (c.phone) L.push(`TEL;TYPE=CELL:${esc(c.phone)}`);
  if (c.company) L.push(`ORG:${esc(c.company)}`);
  if (c.title) L.push(`TITLE:${esc(c.title)}`);
  if (c.birthday) L.push(`BDAY:${c.birthday}`);
  if (c.address) L.push(`ADR;TYPE=HOME:;;${esc(c.address)};;;;`);
  if (c.note) L.push(`NOTE:${esc(c.note)}`);
  if (c.category) L.push(`CATEGORIES:${esc(c.category)}`);
  if (c.favorite) L.push('X-ATELIER-FAVORITE:TRUE');
  L.push(...(c.extra || []));
  L.push('END:VCARD');
  return L.join('\n') + '\n';
}
