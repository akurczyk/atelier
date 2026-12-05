// Fictional, deterministic weather: the same city on the same day always gets the same forecast.
// A city has a climate (yearly mean temperature, swing, wetness, latitude, time zone); a seeded
// random walk per (city, day) picks the condition, temperatures, wind and humidity.
//   forecast(city) → { now, hours: [24 from this hour], days: [7] }
export const CITIES = [
  { name: 'Lisbon', tz: 'Europe/Lisbon', lat: 38.7, mean: 17.5, swing: 6, wet: 0.32, country: 'Portugal' },
  { name: 'Porto', tz: 'Europe/Lisbon', lat: 41.2, mean: 15.5, swing: 5.5, wet: 0.42, country: 'Portugal' },
  { name: 'Stockholm', tz: 'Europe/Stockholm', lat: 59.3, mean: 7.5, swing: 10.5, wet: 0.4, country: 'Sweden' },
  { name: 'Berlin', tz: 'Europe/Berlin', lat: 52.5, mean: 10, swing: 9.5, wet: 0.4, country: 'Germany' },
  { name: 'Tokyo', tz: 'Asia/Tokyo', lat: 35.7, mean: 16, swing: 10.5, wet: 0.38, country: 'Japan' },
  { name: 'New York', tz: 'America/New_York', lat: 40.7, mean: 13, swing: 12, wet: 0.36, country: 'United States' },
  { name: 'London', tz: 'Europe/London', lat: 51.5, mean: 11.5, swing: 7, wet: 0.5, country: 'United Kingdom' },
  { name: 'Paris', tz: 'Europe/Paris', lat: 48.9, mean: 12.5, swing: 8, wet: 0.42, country: 'France' },
  { name: 'Madrid', tz: 'Europe/Madrid', lat: 40.4, mean: 15, swing: 10, wet: 0.22, country: 'Spain' },
  { name: 'Reykjavík', tz: 'Atlantic/Reykjavik', lat: 64.1, mean: 5, swing: 5.5, wet: 0.55, country: 'Iceland' },
  { name: 'Sydney', tz: 'Australia/Sydney', lat: -33.9, mean: 18.5, swing: 5, wet: 0.35, country: 'Australia' },
  { name: 'Singapore', tz: 'Asia/Singapore', lat: 1.3, mean: 27.5, swing: 1, wet: 0.6, country: 'Singapore' },
  { name: 'Dubai', tz: 'Asia/Dubai', lat: 25.2, mean: 28, swing: 7.5, wet: 0.05, country: 'UAE' },
];

export const CONDITIONS = {
  clear: { label: 'Clear', icon: 'sun' },
  partly: { label: 'Partly Cloudy', icon: 'sun' },
  cloudy: { label: 'Cloudy', icon: 'layers' },
  fog: { label: 'Fog', icon: 'layers' },
  rain: { label: 'Rain', icon: 'droplet' },
  showers: { label: 'Showers', icon: 'droplet' },
  thunder: { label: 'Thunderstorms', icon: 'droplet' },
  snow: { label: 'Snow', icon: 'sparkle' },
};

function hash(str) {
  let x = 2166136261;
  for (const ch of String(str)) x = Math.imul(x ^ ch.charCodeAt(0), 16777619);
  return x >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A climate for any name: a known city, or one invented from the name (and lat if known). */
export function climateFor(name, extra = {}) {
  const known = CITIES.find(c => c.name.toLowerCase() === String(name).toLowerCase());
  if (known) return { ...known, ...extra, name: extra.name || known.name };
  const r = rng(hash(name));
  const lat = Number.isFinite(extra.lat) ? extra.lat : 30 + r() * 30;
  return { name, tz: extra.tz || Intl.DateTimeFormat().resolvedOptions().timeZone, lat, mean: 26 - Math.abs(lat) * 0.33 + r() * 3, swing: 3 + Math.abs(lat) * 0.15, wet: 0.2 + r() * 0.35, country: extra.country || '', ...extra };
}

/** Local date parts of `t` in a time zone. */
const fmts = new Map();
export function localParts(tz, t = Date.now()) {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' }));
  const o = {};
  for (const p of fmts.get(tz).formatToParts(t)) o[p.type] = p.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, m: +o.minute, wd: o.weekday };
}
const dayKey = p => `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
const doy = p => Math.floor((Date.UTC(p.y, p.mo - 1, p.d) - Date.UTC(p.y, 0, 0)) / 864e5);

/** Sunrise / sunset (hours, local) from latitude and day of year (simple declination model). */
export function sunTimes(lat, day) {
  const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (day + 10)) * Math.PI / 180;
  const x = -Math.tan(lat * Math.PI / 180) * Math.tan(decl);
  const half = x >= 1 ? 0 : x <= -1 ? 12 : Math.acos(x) * 12 / Math.PI;
  return { rise: 12.3 - half, set: 12.3 + half };
}

function dayWeather(c, p) {
  const r = rng(hash(c.name + '|' + dayKey(p)));
  const season = Math.cos((2 * Math.PI / 365) * (doy(p) - 200)) * (c.lat < 0 ? -1 : 1);
  const mean = c.mean + season * c.swing + (r() - 0.5) * 5;
  const range = 5 + r() * 5;
  const wetRoll = r();
  const cold = mean < 2;
  let cond;
  if (wetRoll < c.wet * 0.55) cond = cold ? 'snow' : r() < 0.18 && mean > 14 ? 'thunder' : 'rain';
  else if (wetRoll < c.wet) cond = cold ? 'snow' : 'showers';
  else if (wetRoll < c.wet + 0.18) cond = r() < 0.2 ? 'fog' : 'cloudy';
  else cond = r() < 0.5 ? 'partly' : 'clear';
  const wet = ['rain', 'showers', 'thunder', 'snow'].includes(cond);
  return {
    key: dayKey(p), wd: p.wd, cond,
    hi: Math.round(mean + range / 2 - (wet ? 1.5 : 0)), lo: Math.round(mean - range / 2),
    rain: wet ? Math.round(55 + r() * 40) : Math.round(r() * 25),
    wind: Math.round(6 + r() * 22 + (cond === 'thunder' ? 15 : 0)),
    humidity: Math.round(45 + (wet ? 30 : 0) + r() * 20),
    uv: Math.max(0, Math.round((season + 1) * 3 + (wet ? 0 : 2) - Math.abs(c.lat) / 30)),
    pressure: Math.round(1013 + (r() - 0.5) * 24 - (wet ? 8 : 0)),
    ...sunTimes(c.lat, doy(p)),
  };
}

/** The forecast for a climate at time `t`: now, 24 hours, 7 days (all deterministic). */
export function forecast(c, t = Date.now()) {
  const p = localParts(c.tz, t);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(Date.UTC(p.y, p.mo - 1, p.d + i));
    days.push(dayWeather(c, { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate(), wd: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }) }));
  }
  const tempAt = (day, hr) => {
    // coldest just before sunrise, warmest mid-afternoon
    const k = Math.cos(((hr - 15) / 24) * 2 * Math.PI);
    return day.lo + (day.hi - day.lo) * (k + 1) / 2;
  };
  const hours = [];
  for (let i = 0; i < 25; i++) {
    const hr = (p.h + i) % 24, day = days[Math.floor((p.h + i) / 24)] || days[6];
    const r = rng(hash(c.name + day.key + hr));
    let cond = day.cond;
    if ((cond === 'showers' || cond === 'partly') && r() < 0.45) cond = cond === 'showers' ? 'cloudy' : 'clear';
    if (cond === 'fog' && hr > 11) cond = 'cloudy';
    hours.push({ h: hr, temp: Math.round(tempAt(day, hr) + (r() - 0.5) * 1.4), cond, rain: Math.max(0, Math.min(100, day.rain + Math.round((r() - 0.5) * 30))), night: hr < day.rise || hr >= day.set });
  }
  const today = days[0];
  const now = { ...hours[0], temp: Math.round(tempAt(today, p.h + p.m / 60)), feels: 0, hi: today.hi, lo: today.lo, wind: today.wind, humidity: today.humidity, uv: today.uv, pressure: today.pressure, rise: today.rise, set: today.set, hour: p.h + p.m / 60 };
  now.feels = Math.round(now.temp - (now.wind > 15 ? (now.wind - 15) / 5 : 0) + (now.humidity > 75 && now.temp > 22 ? 2 : 0));
  return { city: c, now, hours, days };
}

export const toF = c => Math.round(c * 9 / 5 + 32);
export const fmtHour = h => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
