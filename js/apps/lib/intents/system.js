// Companion intents: time, date, maths, appearance (theme, accent, text size, wallpaper).
import { settings } from '../../../core/settings.js';
import { wallpapers } from '../../../core/wallpapers.js';
import { tryCalc } from '../../../core/mathparse.js';
import { norm, cap, pick, lead, colorOf, colorName, area } from '../brain.js';

let def = area(20);
// --- time, date, maths ----------------------------------------------------------
def('time', s => /\b(what time|the time\b|current time|time is it|ktora (jest )?godzina|ktora godzina)\b/.test(s) && !/timer/.test(s), (m, agent) => {
  agent.say(`It’s **${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}**.`);
});
def('date', s => /\b(what(?:'s| is) (the |today'?s )?date|what day is (it|today)|today'?s date|which day is it|what'?s today|jaki (jest )?dzis dzien|ktory (jest )?dzis|jaka (jest )?data)\b/.test(s), (m, agent) => {
  const d = new Date();
  const start = new Date(d.getFullYear(), 0, 1);
  const week = Math.ceil(((d - start) / 864e5 + start.getDay() + 1) / 7);
  agent.say(`Today is **${d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}** (week ${week}).`);
});
function mathExpr(s) {
  let x = s.replace(/^(please\s+)?(calculate|compute|evaluate|eval|solve|what(?:'s| is)|whats|how much is|ile (to )?jest|ile to|policz|oblicz)\s+/, '').replace(/[?=]+\s*$/, '').trim();
  x = x.replace(/(\d+(?:\.\d+)?)\s*(?:%|percent|procent)\s*of\s*(\d+(?:\.\d+)?)/g, '($1/100*$2)')
    .replace(/square root of\s*(\d+(?:\.\d+)?)/g, 'sqrt($1)').replace(/pierwiastek z\s*(\d+(?:\.\d+)?)/g, 'sqrt($1)')
    .replace(/\b(plus|and|i)\b/g, '+').replace(/\b(minus|less)\b/g, '-').replace(/\b(times|multiplied by|razy)\b/g, '*').replace(/(\d)\s*x\s*(\d)/g, '$1*$2')
    .replace(/\b(divided by|over|podzielone przez)\b/g, '/').replace(/\bsquared\b/g, '^2').replace(/\bcubed\b/g, '^3').replace(/\bto the power of\b/g, '^').replace(/,(?=\d{3}\b)/g, '');
  return /\d/.test(x) && /^[\d\s+\-*/^%().!a-z]+$/.test(x) ? x : null;
}
def('math', s => { const e = mathExpr(s); return e && tryCalc(e) != null ? [e, tryCalc(e)] : null; }, (m, agent) => {
  agent.say(`${m[0].replace(/\*/g, '×').replace(/\//g, '÷')} = **${m[1]}**`);
  agent.chips([{ label: 'Open Calculator', ask: 'open calculator' }]);
});

def = area(40);
// --- appearance -----------------------------------------------------------------
def('theme', s => {
  if (/\b(dark|night)\s*(mode|theme)|\b(mode|theme)\s+(to\s+)?dark\b|\bswitch to dark\b|\bgo dark\b|\btryb ciemny|\bciemny (tryb|motyw)|turn off the lights|too bright/.test(s) && !/\b(turn off|disable|wylacz) dark/.test(s)) return 'dark';
  if (/\b(light|day)\s*(mode|theme)|\b(mode|theme)\s+(to\s+)?light\b|\bswitch to light\b|\b(turn off|disable|wylacz) dark|\btryb jasny|\bjasny (tryb|motyw)|too dark/.test(s)) return 'light';
  if (/\b(auto|automatic|system)\s*(mode|theme)|\b(mode|theme)\s+(to\s+)?auto/.test(s)) return 'auto';
  if (/^(toggle|switch|flip|change)\s+(the\s+)?(theme|mode|appearance)$/.test(s)) return settings.resolvedTheme() === 'dark' ? 'light' : 'dark';
  return null;
}, async (m, agent) => {
  const prev = settings.get('theme');
  if (prev === m) { agent.say(`You’re already in ${m} mode.`); return; }
  await agent.step(`Switching to ${m} mode…`, () => settings.set('theme', m), { done: `${cap(m)} mode on`, undo: () => settings.set('theme', prev), icon: m === 'dark' ? 'moon' : 'sun' });
  agent.say(lead(agent, m === 'dark' ? 'Dark mode is on — easier on the eyes.' : m === 'light' ? 'Back to light mode.' : 'The theme now follows your system.'));
});
def('accent', s => (/\b(accent|highlight|akcent)\w*\b/.test(s) && colorOf(s.replace(/.*\b(accent|highlight|akcent)\w*/, ''))) || null, async (c, agent) => {
  const prev = settings.get('accent');
  await agent.step(`Changing the accent colour…`, () => settings.set('accent', c), { done: `Accent: ${colorName(c)}`, undo: () => settings.set('accent', prev), icon: 'palette' });
  agent.say(lead(agent, `The accent colour is now ${colorName(c)}.`));
});
def('textsize', s => {
  if (!/\b(text|font|type|letters|tekst\w*|czcionk\w*)\b/.test(s) || /\bfile\b/.test(s)) return null;
  const n = /\b(1[3-9])\s*(px|pixels?)?\b/.exec(s);
  if (n) return { to: +n[1] };
  if (/\b(bigger|larger|increase|grow|wieksz\w*|powieksz)\b/.test(s)) return { by: 1 };
  if (/\b(smaller|decrease|shrink|tiny|mniejsz\w*|zmniejsz)\b/.test(s)) return { by: -1 };
  if (/\b(reset|default|normal)\b/.test(s)) return { to: 15 };
  return null;
}, async (m, agent) => {
  const prev = settings.get('fontSize');
  const to = Math.max(13, Math.min(19, m.to ?? prev + m.by));
  if (to === prev) { agent.say(`Text size is already ${prev} px${m.by ? ` — that’s the ${m.by > 0 ? 'largest' : 'smallest'} I can go` : ''}.`); return; }
  await agent.step('Changing the text size…', () => settings.set('fontSize', to), { done: `Text size ${to} px`, undo: () => settings.set('fontSize', prev), icon: 'type' });
  agent.say(lead(agent, `Text is now ${to} px.`));
});
const MOODS = [
  [/\b(aqua|blue|ribbons?|niebiesk\w*)\b/, 'aqua-ribbons'], [/\b(sea|water|ocean|waves?|tide|morze|ocean)\b/, 'tide'],
  [/\b(sunset|evening|warm|dusk|zachod\w*)\b/, 'evening-sea'], [/\b(dark|black|space|stars?|galaxy|night|ciemn\w*)\b/, 'nebula'],
  [/\b(gr[ae]y|minimal|graphite|silver|szar\w*)\b/, 'graphite-folds'], [/\b(green|hills?|spring|grass|nature|meadow|zielon\w*)\b/, 'rolling-hills'],
  [/\b(mountains?|dawn|sunrise|morning|gory)\b/, 'first-light'], [/\b(flowers?|colou?rful|bloom|petals?|kwiat\w*)\b/, 'bloom'],
  [/\b(tiger|classic|retro)\b/, 'tiger'], [/\b(ember|fire|orange|red|lava)\b/, 'ember-waves'],
];
def('wallpaper', s => (/\b(wallpaper|background|desktop (picture|image|background)|tapet\w*|tlo pulpitu)\b/.test(s) ? s : null), async (s, agent) => {
  const prev = { wallpaper: settings.get('wallpaper'), wallpaperColor: settings.get('wallpaperColor') };
  const ids = Object.keys(wallpapers).filter(id => id !== 'solid');
  let id = ids.find(k => new RegExp(`\\b${k}\\b`).test(s) || new RegExp(`\\b${norm(wallpapers[k].name)}\\b`).test(s));
  let color = null;
  if (!id) {
    // moods and colours map onto the pictures; "solid …", "plain …" or a hex code gives a flat colour
    const solid = /\b(solid|plain|flat|single|jednolit\w*)\b|#[0-9a-f]{3}/.test(s);
    color = solid ? colorOf(s) : null;
    if (color) id = 'solid';
    else if (/\b(random|another|different|next|surprise|new|change|inna|inną|zmien)\b/.test(s) && !MOODS.some(([re]) => re.test(s))) id = pick(ids.filter(k => k !== prev.wallpaper));
    else id = MOODS.find(([re]) => re.test(s))?.[1] || null;
    if (!id && (color = colorOf(s))) id = 'solid';
    else if (!id && /^(change|switch)/.test(s)) id = pick(ids.filter(k => k !== prev.wallpaper));
  }
  if (!id) {
    agent.say(`Which one? I have ${ids.map(k => wallpapers[k].name).join(', ')} — or any solid colour.`);
    agent.chips(ids.slice(0, 5).map(k => ({ label: wallpapers[k].name, ask: `set the wallpaper to ${wallpapers[k].name}` })));
    return;
  }
  await agent.step('Changing the desktop picture…', () => { if (color) settings.set('wallpaperColor', color); settings.set('wallpaper', id); }, {
    done: `Wallpaper: ${id === 'solid' ? colorName(color) : wallpapers[id].name}`, icon: 'image',
    undo: () => { settings.set('wallpaperColor', prev.wallpaperColor); settings.set('wallpaper', prev.wallpaper); },
  });
  agent.say(lead(agent, id === 'solid' ? `The desktop is now a calm ${colorName(color)}.` : `Your desktop picture is now **${wallpapers[id].name}**.`));
});
