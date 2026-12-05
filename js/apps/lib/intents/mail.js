// Companion intents: checking, drafting and sending mail.
import { wm } from '../../../core/wm.js';
import { people, me } from '../people.js';
import { mail } from '../mailstore.js';
import { norm, cut, trimQ, cap, plural, esc, lead, docOfWindow, findContact, reword, resolveDoc, targetNodes, area } from '../brain.js';

const def = area(70);
function emailBody(topic, contactName) {
  const first = (contactName || '').split(' ')[0] || 'there';
  return `Hi ${first},\n\n${topic ? `I wanted to follow up about ${topic}. ` : ''}Let me know what you think when you have a moment.\n\nBest,\n${me().name.split(' ')[0]}`;
}

// --- mail & messages -------------------------------------------------------------
def('checkmail', s => /\b(check|read|any|unread|new|got|have)\b.*\b(mail|e-?mails?|inbox|messages in mail)\b|^(inbox|unread)$|sprawdz poczte|nowe maile/.test(s) && !/\b(to|send|write|draft|compose)\b/.test(s), (m, agent) => {
  const unread = mail.data.messages.filter(x => x.box === 'inbox' && !x.read).sort((a, b) => b.date - a.date);
  if (!unread.length) { agent.say('No unread mail. Inbox zero, nicely done. 📭'); agent.chips([{ label: 'Open Mail', ask: 'open mail' }]); return; }
  agent.say(`You have **${plural(unread.length, 'unread message')}**:\n\n` + unread.slice(0, 5).map(x => `• **${esc(x.from.name)}** — ${esc(x.subject)}`).join('\n'));
  agent.chips([{ label: 'Open Mail', ask: 'open mail' }, ...unread.slice(0, 2).map(x => ({ label: `Reply to ${x.from.name.split(' ')[0]}`, ask: `email ${x.from.name.split(' ')[0]} about Re: ${x.subject}` }))]);
});
function parseMail(s, raw) {
  if (!/\b(e-?mail|mail|maila|mejla?|mailem)\b/.test(s) || /\b(check|read|unread|inbox|open mail|any mail|new mail)\b/.test(s) || /^(open|show|go to|switch to|close|minimi|maximi)/.test(s)) return null;
  const send = /^(?:please\s+)?(send|wyslij)\b/.test(s) && !/^(?:please\s+)?send\s+(?:me\s+)?(?:an?\s+)?draft\b/.test(s);
  let m = /^(?:please\s+)?(?:can you\s+)?(?:send|write|draft|compose|start|prepare|new|napisz|wyslij)?\s*(?:an?\s+|me\s+an?\s+)?(?:new\s+)?(?:e-?mail|mail|maila|mejla?|mailem)\s*(?:message\s+)?(?:to|do|for)?\s+(.+)$/d.exec(s)
    || /^(?:please\s+)?(?:e-?mail|mail)\s+(.+)$/d.exec(s);
  if (!m) return null;
  let rest = cut(m, raw, 1);
  const th = /^(this|it|that|these|those|them|the selected|selected|the selection)(?:\s+(?:documents?|docs?|notes?|files?|pages?|photos?|pictures?|images?|items?|summary))?\s+to\s+/i.exec(rest);
  if (th) rest = rest.slice(th[0].length);
  const rs = norm(rest);
  // recipient = the first 1–2 words, or an address
  const addr = /([\w.+-]+@[\w-]+\.[\w.]+)/.exec(rest);
  let who = null, after = rest;
  if (addr) { who = { name: '', email: addr[1] }; after = rest.replace(addr[1], ''); }
  else {
    const toks = rs.split(/\s+/);
    for (const n of [2, 1]) {
      const c = findContact(toks.slice(0, n).join(' '));
      if (c) { who = c; after = rest.split(/\s+/).slice(n).join(' '); break; }
    }
    if (!who) {
      const t = /^(\w+)/.exec(rs)?.[1];
      if (t && !/^(about|saying|that|re|subject|regarding)$/.test(t)) return { send, unknown: rest.split(/\s+/)[0], after: '' };
    }
  }
  const a = norm(after);
  let subject = '', body = '';
  let x = /\b(?:about|regarding|re|subject|on the subject of|w sprawie|o)\s*:?\s+(.+?)(?:\s+(?:saying|that says|and say|telling (?:him|her|them)|with the message|body|tresc)\s*:?\s+(.+))?$/d.exec(a);
  if (x) { subject = trimQ(cut(x, after, 1)); body = x[2] ? cut(x, after, 2) : ''; }
  else if ((x = /^\s*(?:saying|that says|that|telling (?:him|her|them)|:|,|-|ze|z trescia)\s*(.+)$/d.exec(a))) body = cut(x, after, 1);
  body = trimQ(body);
  return { who, subject: cap(subject), body: body ? reword(body) : '', send, attach: !!th };
}
def('email', (s, raw) => parseMail(s, raw), async (m, agent) => {
  if (m.unknown) {
    agent.say(`I couldn’t find **${esc(m.unknown)}** in your contacts. Who should it go to?`);
    agent.chips(people.data.list.slice(0, 4).map(c => ({ label: c.name, ask: `email ${c.name}` })));
    return;
  }
  const to = m.who ? (m.who.name ? `${m.who.name} <${m.who.email}>` : m.who.email) : '';
  let attachments = [];
  if (m.attach) {
    // several selected files (the shared selectedNodes() hook) are all attached
    const sel = targetNodes(agent).filter(n => n.type !== 'dir');
    const d = sel.length > 1 ? null : docOfWindow(agent.lastWin() || agent.ctxWin()) || resolveDoc('this', agent);
    if (sel.length > 1) {
      attachments = sel.map(n => ({ name: n.name, kind: n.kind, vfsId: n.id, content: n.kind === 'link' ? n.url : n.content }));
      m.subject = m.subject || (sel.length === 2 ? `${sel[0].name.replace(/\.[a-z0-9]{1,5}$/i, '')} and ${sel[1].name.replace(/\.[a-z0-9]{1,5}$/i, '')}` : `${sel.length} files`);
      m.body = m.body || `Here are the ${sel.length === 2 ? 'two' : sel.length} files: ${sel.map(n => n.name).join(', ')}`;
    } else if (d) {
      m.subject = m.subject || d.title.replace(/\.[a-z0-9]{1,5}$/i, '');
      if (d.node) attachments = [{ name: d.node.name, kind: d.node.kind, vfsId: d.node.id, content: d.node.kind === 'link' ? d.node.url : d.node.content }];
      else if (d.text) m.body = m.body || d.text.slice(0, 1200);
    }
  }
  const subject = m.subject || (m.body ? cap(m.body.split(/[.!?\n]/)[0]).slice(0, 48) : '');
  const body = m.body ? `Hi ${(m.who?.name || '').split(' ')[0] || 'there'},\n\n${m.body.replace(/[^.!?]$/, '$&.')}\n\nBest,\n${me().name.split(' ')[0]}` : m.subject ? emailBody(m.subject.toLowerCase(), m.who?.name) : '';
  const w = await agent.step(`Drafting an email${m.who ? ` to ${m.who.name || m.who.email}` : ''}…`, () => wm.open('mail', { compose: { to, subject, body, attachments, keepBody: !!body } }), {
    done: `Draft${m.who ? ` to ${(m.who.name || m.who.email).split(' ')[0]}` : ''}${subject ? `: “${subject}”` : ''}`, icon: 'mail', target: x => ({ win: x.id }),
    undo: x => { if (wm.get(x.id)) x.inst.discard({ ask: false }); },
  });
  agent.setLast(w);
  if (m.send && m.who && subject) {
    if (!(await agent.confirm({ title: `Send this email to ${m.who.name || m.who.email}?`, message: `“${subject}”`, ok: 'Send' }))) { agent.say('Okay — the draft is open in Mail for you to finish.'); return; }
    await agent.step('Sending…', () => w.inst.send(), { done: `Sent to ${(m.who.name || m.who.email).split(' ')[0]}`, icon: 'send' });
    agent.say(lead(agent, `Email sent to ${m.who.name || m.who.email}.`));
    return;
  }
  agent.say(lead(agent, `Here’s a draft${m.who ? ` to **${esc(m.who.name || m.who.email)}**` : ''}${subject ? ` — “${esc(subject)}”` : ''}. Review it in Mail and press Send when ready.`));
  if (m.who && subject) agent.chips([{ label: 'Send it now', ask: '__send_last_mail' }]);
});
def('sendlast', s => s === '__send_last_mail' || /^(send it|send that|send the (email|mail|draft)( now)?|wyslij (to|go))$/.test(s), async (m, agent) => {
  const w = agent.lastWin()?.appId === 'mail' && agent.lastWin().inst.compose ? agent.lastWin() : wm.list().filter(x => x.appId === 'mail' && x.inst.compose).sort((a, b) => b.z - a.z)[0];
  if (!w) { agent.say('There’s no draft open to send.'); return; }
  if (!(await agent.confirm({ title: 'Send this email?', message: `To ${w.inst.compose.to || '—'}: “${w.inst.compose.subject}”`, ok: 'Send' }))) { agent.say('Not sent.'); return; }
  await agent.step('Sending…', () => w.inst.send(), { done: 'Email sent', icon: 'send' });
});
