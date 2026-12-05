// Companion intents: playing and controlling music.
import { player } from '../synth.js';
import { ALBUMS, TRACKS, PLAYLISTS, albumById } from '../music-catalog.js';
import { norm, pick, lead, area } from '../brain.js';

const def = area(90);
// --- music -----------------------------------------------------------------------
const GENRE = [[/lo-?fi|chill|study|relax(ing)?|cozy|cosy|jazz/, 'paper-lanterns'], [/synth|electro|electronic|retro|80s|cyber|dance|techno|night drive/, 'glass-circuit'], [/ambient|calm|sleep|quiet|meditat|ocean|sea|spokoj/, 'low-tide-hours'], [/beats?|funk|groove|upbeat|energ|happy|party|hip ?hop/, 'backyard-machines'], [/focus|work|concentrat|skupien/, 'deep-focus'], [/evening|wind[- ]?down|night/, 'evening-wind-down']];
def('music-ctl', s => {
  if (/^(pause|stop|mute|silence|quiet|shh+|pauza|zatrzymaj|stop it)( (the )?(music|song|playback|it|muzyke|muzyka|playing))?( please)?$/.test(s) || /\b(stop|pause|turn off) (the )?(music|song|playback)\b/.test(s)) return 'pause';
  if (/^(resume|continue|unpause|keep playing|play again|wznow)( (the )?(music|song|playback))?$/.test(s)) return 'resume';
  if (/^(next|skip|next song|next track|skip (this|it|song|track)|play (the )?next( song| track)?|nastepn\w*( piosenk\w*)?)$/.test(s)) return 'next';
  if (/^(previous|prev|back|go back|previous song|previous track|last song|poprzedni\w*( piosenk\w*)?)$/.test(s)) return 'prev';
  if (/\b(what'?s playing|what is playing|what song is this|which song|now playing|what am i listening to|co (teraz )?gra)\b/.test(s)) return 'what';
  if (/\b(volume|louder|quieter|turn it (up|down)|glosniej|ciszej)\b/.test(s)) return /up|louder|glosniej|increase|raise/.test(s) ? 'up' : /\d+/.test(s) ? 'set' : 'down';
  return null;
}, async (op, agent) => {
  const t = player.track;
  if (op === 'what') { agent.say(t && player.playing ? `Now playing **${t.title}** by ${albumById(t.album).artist} — from *${albumById(t.album).title}* (${albumById(t.album).genre}, ${t.bpm} bpm).` : t ? `Paused on **${t.title}**.` : 'Nothing is playing.'); agent.chips(t ? ['Next song', player.playing ? 'Pause' : 'Resume'] : ['Play something ambient']); return; }
  if (op === 'up' || op === 'down' || op === 'set') {
    const prev = player.prefs.volume;
    const v = op === 'set' ? Math.max(0, Math.min(100, +/\d+/.exec(agent.text)[0])) : Math.max(0, Math.min(100, prev + (op === 'up' ? 15 : -15)));
    await agent.step('Setting the volume…', () => player.setPref('volume', v), { done: `Volume ${v}%`, undo: () => player.setPref('volume', prev), icon: 'volume' });
    return;
  }
  if (!t && op !== 'resume') { agent.say('Nothing is playing right now.'); agent.chips(['Play some lo-fi', 'Play something ambient']); return; }
  if (op === 'pause') { if (!player.playing) { agent.say('The music is already paused.'); return; } await agent.step('Pausing the music…', () => player.pause(), { done: 'Paused', undo: () => player.play(), icon: 'pause' }); agent.say(lead(agent, `Paused **${t.title}**.`)); return; }
  if (op === 'resume') { await agent.step('Resuming…', () => player.play(), { done: () => `Playing ${player.track?.title || 'music'}`, undo: () => player.pause(), icon: 'play' }); return; }
  if (op === 'next') { await agent.step('Skipping…', () => { if (!player.playing) player.play(); player.next(true); }, { done: () => `Now: ${player.track?.title}`, icon: 'skip-forward' }); agent.say(`Now playing **${player.track?.title}**.`); return; }
  await agent.step('Going back…', () => player.prev(), { done: () => `Now: ${player.track?.title}`, icon: 'skip-back' });
});
def('play', s => {
  const m = /^(?:please\s+)?(?:can you\s+)?(?:play|put on|start playing|queue|zagraj|wlacz|pusc|odtworz)\b\s*(.*)$/.exec(s) || /\b(?:i want to hear|i'?d like to hear|listen to|posluchac)\s+(.*)$/.exec(s);
  if (!m) return null;
  return { q: m[1].replace(/^(me\s+)?(some|something|a little|a bit of|the|my|a|an|troche|cos)\s+/, '').replace(/\s+(music|songs?|album|playlist|please|muzyk\w*)$/, '').replace(/\s+(music|songs?|album|playlist)$/, '').trim() };
}, async ({ q }, agent) => {
  const n = norm(q);
  let col = null, track = null;
  if (n) {
    track = TRACKS.find(t => norm(t.title) === n) || TRACKS.find(t => n.length > 3 && norm(t.title).includes(n));
    if (track) col = track.album;
    if (!col) col = ALBUMS.find(a => norm(a.title) === n || (n.length > 3 && norm(a.title).includes(n)) || norm(a.artist) === n || (n.length > 3 && norm(a.artist).includes(n)) || norm(a.genre) === n)?.id;
    if (!col) col = PLAYLISTS.find(p => norm(p.title).includes(n) || (n.length > 3 && n.includes(norm(p.title))))?.id;
    if (!col) col = GENRE.find(([re]) => re.test(n))?.[1];
  }
  const generic = !n || /^(music|something|anything|songs?|muzyk\w*|cos)$/.test(n);
  if (!col && !generic) {
    agent.say(`I couldn’t find “${q}” in your library. You have ${ALBUMS.map(a => `*${a.title}* (${a.genre})`).join(', ')}.`);
    agent.chips(ALBUMS.slice(0, 4).map(a => ({ label: `Play ${a.genre}`, ask: `play ${a.genre}` })));
    return;
  }
  if (!col) { if (player.track && !player.playing) col = null; else col = pick([...ALBUMS.map(a => a.id), ...PLAYLISTS.map(p => p.id)]); }
  const prev = { playing: player.playing };
  await agent.step(col ? `Starting ${track ? `“${track.title}”` : (ALBUMS.find(a => a.id === col)?.title || PLAYLISTS.find(p => p.id === col)?.title)}…` : 'Resuming…', () => (col ? player.playCollection(col, track?.id) : player.play()), {
    done: () => `Playing ${player.track?.title || 'music'}`, icon: 'music', undo: () => { if (prev.playing) return; player.pause(); },
  });
  const t = player.track;
  const a = t && albumById(t.album);
  agent.say(lead(agent, t ? `Playing **${t.title}** by ${a.artist} — ${t.sound.toLowerCase()}.` : 'Playing.'));
  agent.chips(['Next song', 'Pause', { label: 'Open Music', ask: 'open music' }]);
});
