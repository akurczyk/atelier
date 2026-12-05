// Browser check for Atelier: opens the running app in Chrome, runs an optional
// scenario, saves a screenshot and prints console errors.
//
//   node tools/shot.mjs out.png [scenario.mjs] [--url=http://localhost:8000] [--dark]
//
// A scenario is an ES module: `export default async (page, logs) => { ... }`.
// Needs `npm install` once (playwright-core) and Google Chrome installed.
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const [out = 'shot.png', scenario] = args.filter(a => !a.startsWith('--'));
const url = flags.url || 'http://localhost:8000/';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const logs = [];
page.on('console', m => { if (['error', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
await page.goto(url, { waitUntil: 'load' });
await page.waitForTimeout(800);
if (flags.dark) await page.evaluate(async () => (await import('/js/core/settings.js')).settings.set('theme', 'dark'));
if (scenario) await (await import(pathToFileURL(path.resolve(scenario)).href)).default(page, logs);
await page.screenshot({ path: out });
console.log(logs.join('\n') || 'no console errors');
await browser.close();
