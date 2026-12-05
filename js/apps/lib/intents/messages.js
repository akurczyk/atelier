// Companion intents: texting contacts and contact details.
import { wm } from '../../../core/wm.js';
import { people } from '../people.js';
import { cut, esc, lead, findContact, reword, area } from '../brain.js';

const def = area(80);
function parseText(s, raw) {
  const m = /^(?:please\s+)?(?:can you\s+)?(?:send\s+(?:a\s+)?(?:message|text|msg|dm|sms|wiadomosc)\s+to|send\s+(?:a\s+)?(?:message|text)\s+|message|text|msg|dm|ping|tell|ask|let|napisz do|wyslij wiadomosc do|powiedz|zapytaj)\s+(.+)$/d.exec(s);
  if (!m || /\b(e-?mail|mail)\b/.test(s) || /^tell me\b|^ask (you|yourself)\b/.test(s)) return null;
  const rest = cut(m, raw, 1), toks = rest.split(/\s+/);
  for (const n of [2, 1]) {
    const c = findContact(toks.slice(0, n).join(' ').replace(/[:,]$/, ''));
    if (c) {
      let body = toks.slice(n).join(' ').replace(/^(know\s+)?(that|saying|:|,|-|ze)\s*/i, '').replace(/^:\s*/, '');
      const ask = /^(ask|zapytaj)/.test(s);
      return { c, body: body ? reword(body, ask) : '' };
    }
  }
  return /^(message|text|tell|ask|napisz do)\s/.test(s) ? { unknown: toks[0] } : null;
}
def('text', (s, raw) => parseText(s, raw), async (m, agent) => {
  if (m.unknown) { agent.say(`I don’t know anyone called **${esc(m.unknown)}** yet.`); agent.chips(people.data.list.slice(0, 4).map(c => ({ label: `Message ${c.name.split(' ')[0]}`, ask: `message ${c.name.split(' ')[0]}` }))); return; }
  const first = m.c.name.split(' ')[0];
  let w = wm.list().find(x => x.appId === 'messages' && x.inst.c?.people?.length === 1 && x.inst.c.people[0] === m.c.id);
  if (w) wm.focus(w.id);
  else w = await agent.step(`Opening your conversation with ${first}…`, () => wm.open('messages', { with: m.c.id }), { done: `Opened chat with ${first}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'messages' });
  agent.setLast(w);
  if (!m.body) { agent.say(`Your conversation with ${first} is open — what would you like to say?`); return; }
  await agent.step(`Sending “${m.body}”…`, () => w.inst.sendText(m.body), { done: `Sent to ${first}`, icon: 'send', target: () => ({ win: w.id }),
    undo: msg => wm.get(w.id)?.inst.unsend(msg) });
  agent.say(lead(agent, `Sent to ${first}. They usually answer quickly.`));
});
def('contactinfo', (s, raw) => {
  const m = /\b(?:what(?:'s| is)|whats|give me|tell me|show me|find|get)\s+(?:the\s+)?(\w+)(?:'s|s)?\s+(e-?mail(?: address)?|phone(?: number)?|number|mobile|address|birthday|company|job|title|work)\b/d.exec(s)
    || /\b(e-?mail|phone(?: number)?|number|address|birthday)\s+(?:of|for)\s+(\w+)/d.exec(s);
  if (!m) return null;
  const [who, what] = /of|for/.test(m[0]) && !/'s/.test(m[0]) && m[2] && /email|phone|number|address|birthday/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
  const c = findContact(who);
  return c ? { c, what } : null;
}, (m, agent) => {
  const c = m.c, f = c.name.split(' ')[0];
  const k = /mail/.test(m.what) ? ['email', c.email] : /phone|number|mobile/.test(m.what) ? ['phone number', c.phone] : /address/.test(m.what) ? ['address', c.address] : /birthday/.test(m.what) ? ['birthday', c.birthday && new Date(c.birthday).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })] : ['work', [c.title, c.company].filter(Boolean).join(' at ')];
  agent.say(k[1] ? `${f}’s ${k[0]}: **${esc(k[1])}**` : `I don’t have ${f}’s ${k[0]} yet.`);
  agent.chips([{ label: `Open ${f}’s card`, ask: `open contact ${c.name}` }, { label: `Email ${f}`, ask: `email ${f}` }]);
});
def('opencontact', (s, raw) => { const m = /^(?:open|show)\s+(?:the\s+)?(?:contact|card|contact card)\s+(?:for\s+|of\s+)?(.+)$|^(?:open|show)\s+(.+?)'s\s+(?:contact|card)$/d.exec(s); if (!m) return null; return findContact(cut(m, raw, m[1] ? 1 : 2)); }, async (c, agent) => {
  await agent.step(`Opening ${c.name}…`, () => wm.open('contacts', { id: c.id }), { done: `Opened ${c.name}`, undo: w => wm.close(w.id), target: w => ({ win: w.id }), icon: 'contacts' });
});
