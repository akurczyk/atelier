// Companion intents: notes, documents, summaries and word counts.
import { vfs } from '../../../core/vfs.js';
import { wm } from '../../../core/wm.js';
import { stripHtml } from '../../../core/util.js';
import { me } from '../people.js';
import { norm, cut, trimQ, cap, plural, esc, lead, findContact, summarize, resolveDoc, nodeText, area } from '../brain.js';

const def = area(110);
function docHTML(kind, topic, body) {
  const T = cap(topic || 'Untitled');
  const p = x => `<p>${x}</p>`;
  if (body) return `<h1>${T}</h1>` + body.split(/\n{2,}|\n/).map(x => p(x)).join('');
  switch (kind) {
    case 'letter': return `<p>${new Date().toLocaleDateString(undefined, { dateStyle: 'long' })}</p>${p('Dear friend,')}${p(`I am writing to you about ${topic || 'something that has been on my mind'}. It has taken a while to put my thoughts in order, but I think I finally can.`)}${p('I would love to hear what you think, and whether we could find a moment to talk about it in person.')}${p(`Warm regards,<br>${me().name}`)}`;
    case 'poem': return `<h1>${T}</h1>${p(`<i>A small poem</i>`)}${p(`There is a quiet in ${topic || 'the morning'},<br>a window left ajar,<br>the kettle hums its one long note,<br>and here is where we are.`)}${p(`So let the day unfold its maps,<br>let pages turn to sky —<br>of all the things I meant to say,<br>${topic || 'the morning'} says them, by and by.`)}`;
    case 'agenda': case 'plan': case 'list': case 'outline':
      return `<h1>${T}</h1>${p(`<i>${cap(kind)} · ${new Date().toLocaleDateString(undefined, { dateStyle: 'medium' })}</i>`)}<ol><li>Where we are with ${topic || 'this'}</li><li>Goals and open questions</li><li>Options, with pros and cons</li><li>Decisions</li><li>Next steps and owners</li></ol>`;
    default:
      return `<h1>${T}</h1>${p(`This ${kind === 'doc' ? 'document' : kind} collects thoughts on ${topic || 'the subject'}: what it is, why it matters, and what to do next.`)}<h2>Overview</h2>${p(`${cap(topic || 'The subject')} touches many small decisions. The aim here is to keep them in one calm place, so they can be read in a few minutes and revisited later.`)}<h2>Key points</h2><ul><li>What we already know about ${topic || 'it'}</li><li>What is still unclear, and who could help</li><li>The simplest version that would already be useful</li></ul><h2>Next steps</h2><ul><li>Gather feedback from two or three people</li><li>Write a short follow-up by the end of the week</li></ul>`;
  }
}

// --- writing: notes & documents ------------------------------------------------------
function parseNote(s, raw) {
  let m = /^(?:please\s+)?(?:can you\s+)?(?:write|take|make|create|add|jot(?: down)?|start|new|leave)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:quick\s+|short\s+)?(?:note|memo|reminder note)\b\s*(.*)$/d.exec(s)
    || /^(?:note|note down|jot down|zanotuj|notatka|utworz notatke|napisz notatke|dodaj notatke|nowa notatka)\b\s*(.*)$/d.exec(s)
    || /^(?:remember|zapamietaj)\s+(?:that\s+|ze\s+)?(.+)$/d.exec(s);
  if (!m) return null;
  const rest = cut(m, raw, 1).trim(), r = norm(rest);
  let title = '', body = '';
  let x;
  if (!rest) return { title: '', body: '' };
  if ((x = /^(?:called|named|titled|title|o nazwie|pod tytulem)\s+["“]?(.+?)["”]?\s*(?::|\bwith\b|\bsaying\b|\bthat says\b|\bcontaining\b|\bz\b)\s*(.*)$/d.exec(r))) { title = cut(x, rest, 1); body = cut(x, rest, 2); }
  else if ((x = /^(?:called|named|titled|o nazwie)\s+["“]?(.+?)["”]?$/d.exec(r))) title = cut(x, rest, 1);
  else if ((x = /^(?:about|on|for|o)\s+(.+?)\s*(?::|\bwith\b|\bsaying\b)\s*(.+)$/d.exec(r))) { title = cut(x, rest, 1); body = cut(x, rest, 2); }
  else if ((x = /^(?:about|on|for|o)\s+(.+)$/d.exec(r))) title = cut(x, rest, 1);
  else if ((x = /^(?:that says|saying|that|with|with the text|:|-|,)\s*(.+)$/d.exec(r))) body = cut(x, rest, 1);
  else if ((x = /^([^:]{1,40}):\s*(.+)$/d.exec(r))) { title = cut(x, rest, 1); body = cut(x, rest, 2); }
  else body = rest;
  title = trimQ(title); body = body.trim().replace(/^["“]|["”]$/g, '');
  // lists: "milk, eggs and bread"
  const items = body.split(/\s*,\s*|\s+and\s+|\s+i\s+/).filter(Boolean);
  const listy = /grocer|shopping|to-?do|todo|list|packing|zakupy|lista/i.test(title) || (body.includes(',') && items.length >= 3 && items.every(t => t.length < 40));
  if (body && listy && /,|\band\b|\bi\b/.test(body)) body = body.split(/\s*,\s*|\s+and\s+|\s+i\s+/).map(t => t.trim()).filter(Boolean).map(t => (/to-?do|todo/i.test(title) ? '[ ] ' : '- ') + t).join('\n');
  if (!title) { const first = body.split('\n')[0]; title = first.length <= 48 ? first : first.split(/\s+/).slice(0, 6).join(' ') + '…'; if (first.length <= 48) body = body.split('\n').slice(1).join('\n'); }
  return { title: cap(title.replace(/^[-[\] ]+/, '')), body: body ? cap(body) : '' };
}
def('note', (s, raw) => parseNote(s, raw), async (n, agent) => {
  vfs.ensureNotes();
  const title = n.title || 'New Note';
  const content = n.title ? title + (n.body ? '\n' + n.body : '\n') : n.body;
  const fname = title.replace(/[/\\:]/g, '-').replace(/…$/, '').slice(0, 40).trim() + '.txt';
  const node = await agent.step(`Creating note “${title}”…`, () => vfs.create('notes', fname, { kind: 'text', content, meta: { note: true } }), {
    done: `Created note “${title}”`, icon: 'notes', target: x => ({ node: x.id }),
    undo: x => { wm.list().filter(w => w.appId === 'notes' && w.inst.id === x.id).forEach(w => wm.close(w.id)); vfs.remove(x.id); },
  });
  const w = await agent.step('Opening Notes…', () => wm.open('notes', { id: node.id }), { done: 'Opened in Notes', target: x => ({ win: x.id }), icon: 'notes' });
  agent.setLast(w);
  agent.say(lead(agent, `Your note **${esc(title)}** is saved in Notes${n.body ? ` with ${n.body.split('\n').length > 1 ? plural(n.body.split('\n').length, 'item') : 'your text'}` : ''}.`));
});
function parseDoc(s, raw) {
  const m = /^(?:please\s+)?(?:can you\s+)?(?:write|create|make|draft|start|compose|prepare|new|napisz|utworz|stworz)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:short\s+|quick\s+|simple\s+|little\s+)?(document|doc|letter|essay|report|memo|blog post|article|poem|story|outline|plan|agenda|text file|dokument|list)\b\s*(.*)$/d.exec(s);
  if (!m) return null;
  if (m[1] === 'list' && !/^(called|named|titled|about|for|of)\b/.test(m[2])) return null;
  const kind = { doc: 'doc', document: 'doc', dokument: 'doc', 'blog post': 'article', 'text file': 'text' }[m[1]] || m[1];
  const rest = cut(m, raw, 2), r = norm(rest);
  let title = '', topic = '', body = '', to = null, x;
  if ((x = /^(?:to|for|do)\s+(\w+)\b\s*(.*)$/d.exec(r)) && kind === 'letter' && findContact(x[1])) { to = findContact(x[1]); rest.slice(0); }
  const r2 = to ? norm(cut(x, rest, 2)) : r, rest2 = to ? cut(x, rest, 2) : rest;
  if ((x = /(?:^|\s)(?:called|named|titled|o nazwie|pod tytulem)\s+["“]?(.+?)["”]?(?=\s+(?:about|on|regarding|with|saying|containing|o)\s|$)/d.exec(r2))) title = trimQ(cut(x, rest2, 1));
  if ((x = /(?:^|\s)(?:about|on|regarding|o)\s+(.+?)(?=\s+(?:with|saying|containing|called|named)\s|$)/d.exec(r2))) topic = trimQ(cut(x, rest2, 1));
  if ((x = /(?:^|\s)(?:with the text|with|saying|that says|containing|z trescia)\s*:?\s+(.+)$/d.exec(r2))) body = trimQ(cut(x, rest2, 1));
  if (!title && !topic && !body && rest2.trim()) topic = trimQ(rest2.replace(/^:\s*/, ''));
  if (to && !title) title = `Letter to ${to.name.split(' ')[0]}${topic ? ' — ' + topic : ''}`;
  return { kind, title: cap(title || topic || ({ letter: to ? `Letter to ${to.name.split(' ')[0]}` : 'Letter', poem: 'Poem', agenda: 'Agenda', plan: 'Plan', doc: 'Untitled' })[kind] || cap(kind)), topic, body, to };
}
def('document', (s, raw) => parseDoc(s, raw), async (d, agent) => {
  const plain = d.kind === 'text';
  let html = plain ? (d.body || '') : docHTML(d.kind, d.topic || (d.title !== 'Untitled' ? d.title : ''), d.body);
  if (d.to && d.kind === 'letter') html = html.replace('Dear friend,', `Dear ${d.to.name.split(' ')[0]},`);
  const name = d.title.replace(/[/\\:]/g, '-').slice(0, 48) + (plain ? '.txt' : '.doc');
  const node = await agent.step(`Writing “${d.title}”…`, () => vfs.create('documents', name, { content: html }), {
    done: `Created Documents/${name}`, icon: 'file-text', target: x => ({ node: x.id }),
    undo: x => { wm.list().filter(w => w.appId === 'editor' && w.inst.fileId === x.id).forEach(w => { w.inst.edited = false; wm.close(w.id); }); vfs.remove(x.id); },
  });
  const w = await agent.step('Opening it in Text Editor…', () => wm.open('editor', { id: node.id }), { done: 'Opened in Text Editor', target: x => ({ win: x.id }), icon: 'editor' });
  agent.setLast(w);
  const words = (stripHtml(html).match(/\S+/g) || []).length;
  agent.say(lead(agent, `I wrote a ${words}-word ${d.kind === 'doc' ? 'document' : d.kind} — **${esc(d.title)}** — and saved it in Documents. It’s a starting point; edit away.`));
  agent.chips([{ label: 'Summarise it', ask: 'summarise this' }, { label: 'Email it to Maya', ask: `email Maya about ${d.title}` }]);
});


def('summarize', (s, raw) => { const m = /\b(?:summari[sz]e|summary of|give me (?:a |the )?summary of|tl;?dr|sum up|recap|digest|podsumuj|streszcz\w*|streść)\b\s*(?:of\s+)?(.*)$/d.exec(s) || /^(?:what(?:'s| is) (?:this|it|that|the (?:document|email|file)) about)(.*)$/d.exec(s); return m ? { q: trimQ(cut(m, raw, 1)) } : null; }, async ({ q }, agent) => {
  const d = resolveDoc(q, agent);
  if (!d) { agent.say(q ? `I couldn’t find “${q}”. Drop the file on this chat, or open it first.` : 'Summarise what? Drop a file or link on this chat, or open a document and ask again.'); const sample = vfs.get('welcome'); agent.chips([...(sample ? [`Summarise ${sample.name}`] : []), 'Summarise my inbox']); return; }
  if (d.nodes?.length > 1) {
    await agent.step(`Reading ${plural(d.nodes.length, 'file')}…`, () => new Promise(r => setTimeout(r, 250)), { done: `Read ${plural(d.nodes.length, 'file')}`, icon: 'file-text' });
    agent.say(`**${esc(cap(d.title))}**:\n\n` + d.nodes.slice(0, 8).map(n => {
      if (n.kind === 'image') return `• **${esc(n.name)}** — a picture`;
      const t = nodeText(n), sm = summarize(t, n.name);
      const gist = sm.words < 12 ? t.trim().slice(0, 120) || 'empty' : (sm.bullets[0] || '').slice(0, 160);
      return `• **${esc(n.name)}** — ${esc(gist)} (${plural(sm.words, 'word')})`;
    }).join('\n') + (d.nodes.length > 8 ? `\n• …and ${d.nodes.length - 8} more` : ''));
    return;
  }
  if (d.image) { agent.say(`**${esc(d.title)}** is a picture — ${vfs.imageSize(d.node).w}×${vfs.imageSize(d.node).h}. I can’t see images, but I can open it for you.`); agent.chips([{ label: 'Open it', ask: `open ${d.title}` }]); return; }
  if (d.url && !d.text) {
    let host = d.url; try { const u = new URL(d.url); host = u.hostname.replace(/^www\./, ''); const t = decodeURIComponent(u.pathname.split('/').pop() || '').replace(/_/g, ' '); if (t) host += ` — “${t}”`; } catch { /* keep */ }
    agent.say(`That’s a web page (${esc(host)}). I work offline, so I can’t read it — but I can open it next to this chat.`);
    agent.chips([{ label: 'Open the link', ask: `open ${d.url.replace(/^https?:\/\//, '')}` }]);
    return;
  }
  await agent.step(`Reading ${d.title}…`, () => new Promise(r => setTimeout(r, 250)), { done: `Read ${d.title}`, icon: 'file-text' });
  if (d.inbox) {
    agent.say(`Your inbox at a glance:\n\n` + d.inbox.slice(0, 5).map(x => `• **${esc(x.from.name.split(' ')[0])}** — ${esc(x.subject)}${x.read ? '' : ' (unread)'}`).join('\n') + `\n\nThe most pressing: ${esc(d.inbox.find(x => !x.read)?.subject || d.inbox[0].subject)}.`);
    return;
  }
  const text = d.selection || d.text;
  const sm = summarize(text, d.title);
  if (sm.words < 12) { agent.say(`**${esc(d.title)}** is very short (${plural(sm.words, 'word')}): “${esc(text.trim().slice(0, 160))}”`); return; }
  agent.say(`**${esc(d.selection ? 'Your selection' : sm.head)}**${d.from ? ` — from ${esc(d.from)}` : ''} · ${plural(sm.words, 'word')}, about ${sm.minutes} min to read.\n\n` + sm.bullets.map(b => `• ${esc(b.length > 180 ? b.slice(0, 177) + '…' : b)}`).join('\n') + (sm.keys.length ? `\n\nKey topics: ${sm.keys.slice(0, 4).join(', ')}.` : ''));
  agent.chips([{ label: 'Save summary as a note', ask: `write a note called Summary of ${d.title.replace(/\.[a-z]+$/, '')}: ${sm.bullets.join(' ').slice(0, 300)}` }]);
});
def('wordcount', (s, raw) => { const m = /\b(?:how many (?:words|characters|chars)|word count|count (?:the )?words|ile (?:jest )?slow)\b\s*(?:are\s+|is\s+)?(?:there\s+)?(?:in|of|does|w)?\s*(.*?)(?:\s+(?:have|has|contain|ma))?$/d.exec(s); return m ? { q: trimQ(cut(m, raw, 1)) } : null; }, (m, agent) => {
  const d = resolveDoc(m.q, agent);
  if (!d || d.image) { agent.say('Which document? Open it or drop it on this chat.'); return; }
  const t = d.selection || d.text || '';
  const words = (t.match(/\S+/g) || []).length;
  const paras = t.split(/\n\s*\n|\n/).filter(x => x.trim()).length;
  agent.say(`**${esc(d.title)}**: ${plural(words, 'word')}, ${plural(t.length, 'character')}, ${plural(paras, 'paragraph')} — about ${Math.max(1, Math.round(words / 220))} min to read.`);
});
