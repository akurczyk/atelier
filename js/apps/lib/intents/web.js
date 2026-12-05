// Companion intents: web search and opening URLs.
import { wm } from '../../../core/wm.js';
import { cut, trimQ, esc, lead, findContact, area } from '../brain.js';

const def = area(100);
// --- web --------------------------------------------------------------------------
def('websearch', (s, raw) => {
  let m = /^(?:please\s+)?(?:can you\s+)?(?:search|google|bing|look up|lookup|find|szukaj|wyszukaj|znajdz)\s+(?:the\s+)?(?:web|internet|online|wikipedia|w internecie|w sieci)\s+(?:for\s+)?(.+)$/d.exec(s)
    || /^(?:please\s+)?(?:search|look up|find|szukaj|wyszukaj)\s+(?:for\s+)?(.+?)\s+(?:on|in)\s+(?:the\s+)?(?:web|internet|wikipedia|google|online)$|^(?:szukaj|wyszukaj)\s+(.+?)\s+w (?:internecie|sieci)$/d.exec(s)
    || /^(?:please\s+)?(?:google|wikipedia|wiki|look up|lookup)\s+(.+)$/d.exec(s)
    || /^(?:who (?:is|was|were)|tell me about|what (?:is|are|was) (?:a|an|the)|kim (?:jest|byl))\s+(.+?)\??$/d.exec(s);
  if (!m) return null;
  const i = m[1] != null ? 1 : 2;
  const q = trimQ(cut(m, raw, i));
  if (/^who/.test(s) && findContact(q)) return null;
  return q || null;
}, async (q, agent) => {
  const url = 'https://en.wikipedia.org/w/index.php?search=' + encodeURIComponent(q);
  const w = await agent.step(`Searching the web for “${q}”…`, () => wm.open('browser', { url }), { done: `Searched “${q}”`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'browser' });
  agent.setLast(w);
  agent.say(lead(agent, `I opened a search for **${esc(q)}** in the browser.`));
});
def('openurl', s => { const m = /^(?:please\s+)?(?:open|go to|visit|browse to|navigate to|load|otworz|wejdz na)\s+((?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?)$/.exec(s); return m ? m[1] : null; }, async (u, agent) => {
  const url = /^https?:/.test(u) ? u : 'https://' + u;
  const w = await agent.step(`Opening ${u}…`, () => wm.open('browser', { url }), { done: `Opened ${u}`, undo: x => wm.close(x.id), target: x => ({ win: x.id }), icon: 'browser' });
  agent.setLast(w);
});
