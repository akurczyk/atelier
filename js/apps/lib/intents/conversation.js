// Companion intents: greetings, help, thanks, undo, new/clear chat.
import { me } from '../people.js';
import { pick, tone, timers, area } from '../brain.js';

const def = area(10);
// --- conversation ---------------------------------------------------------------
def('help', s => /^(help|\?|pomoc|pomocy)$|what can you do|what do you do|what are you able|how can you help|what are your (skills|abilities)|co (potrafisz|umiesz)|w czym (mozesz )?pomoc|who are you|what are you\b|kim jestes/.test(s), (m, agent) => {
  agent.say(`I’m your Atelier Companion — I can drive the whole desktop for you. A few things I can do:\n\n• **Windows** — open, close, minimise, maximise, tile, or put two apps side by side, colour windows\n• **Files** — create folders and files, rename, move, delete, find, list what’s in a folder\n• **Writing** — take a note, draft a document, letter or poem, summarise or count words\n• **Calendar** — add events (“lunch with Maya tomorrow at 1pm”), tell you what’s coming up\n• **Mail & Messages** — draft or send an email, text a contact, check unread mail\n• **Music** — play an album, a genre or a playlist; pause, skip, what’s playing\n• **System** — wallpaper, dark/light mode, accent colour, text size\n• **Find by properties** — “red-tagged files”, “five-star photos”, “unread mail from Maya”; tag, rate or add the selection to an album; save a search as a smart folder\n• **Routines & plans** — “every Monday tidy Downloads”; several steps in one request show as a checklist first\n• **Handy** — maths, timers and reminders, the time and date, web search, tasks, weather\n\nDrop a file or link on this chat and ask me to summarise it. Most of my actions can be undone.`);
  agent.chips(['Open Mail and Calendar side by side', 'Write a note: buy oat milk', 'Add lunch with Maya tomorrow at 1pm', 'Play something ambient', 'Switch to dark mode', 'What’s in my Documents?']);
});
def('greet', s => /^(hi|hello|hey|heya|yo|hiya|howdy|hej|czesc|siema|witaj|dzien dobry|good (morning|afternoon|evening))( there| friend| again| companion| assistant| you| everyone)?[\s!.,]*$/.test(s), (m, agent) => {
  const h = new Date().getHours();
  const part = h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';
  agent.say(agent.prefs.tone === 'concise' ? 'Hello. What do you need?' : agent.prefs.tone === 'playful' ? `Hey hey! 👋 Lovely ${part}. What shall we conjure up?` : `Hi ${me().name.split(' ')[0]}! Good ${part}. What can I do for you?`);
  agent.chips(['What can you do?', 'What’s on my calendar today?', 'Do I have new mail?']);
});
def('thanks', s => /^(thanks|thank you|thx|ty|cheers|great|perfect|awesome|nice|cool|dzieki|dziekuje|super)( a lot| so much| very much| you| thanks)?[\s!.,]*$/.test(s), (m, agent) => {
  agent.say(pick(agent.prefs.tone === 'playful' ? ['Any time! ✨', 'My pleasure — I live for this.', '🙌'] : agent.prefs.tone === 'concise' ? ['You’re welcome.'] : ['You’re welcome!', 'Happy to help.', 'Any time.']));
});
def('undo', s => /^(undo|undo (that|it|this|the last (thing|action|step))|revert( that)?|take (that|it) back|cofnij( to)?)$/.test(s), async (m, agent) => {
  const r = await agent.undoLast();
  agent.say(r ? `Undid: ${r}.` : 'There’s nothing I can undo in this chat.');
});
def('newchat', s => /^(new chat|start a new chat|new conversation|nowy czat|nowa rozmowa)$/.test(s), (m, agent) => { agent.say('Opening a fresh chat window.'); agent.newChat(); });
def('clearchat', s => /^(clear (this |the )?(chat|conversation|history)|start over|wyczysc( czat)?)$/.test(s), async (m, agent) => {
  if (!(await agent.confirm({ title: 'Clear this chat?', message: 'All messages in this chat will be removed.', ok: 'Clear', danger: true }))) { agent.say('Okay, I left the chat as it is.'); return; }
  agent.clearChat();
});
