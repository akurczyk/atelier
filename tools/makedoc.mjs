// Builds the welcome document assets/docs/Atelier.pdf from tools/doc/atelier.html.
//
//   node tools/makedoc.mjs [--no-shots] [--only=name,name] [--url=http://localhost:8000]
//
// (a) captures screenshots of the running Atelier (python3 tools/serve.py 8000) into
//     tools/doc/img/*.jpg — skipped with --no-shots;
// (b) prints tools/doc/atelier.html to assets/docs/Atelier.pdf (A4).
// Needs `npm install` once (playwright-core) and Google Chrome installed.
import { chromium } from 'playwright-core';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flags = Object.fromEntries(args.filter(a => a.startsWith('--')).map(a => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const url = flags.url || 'http://localhost:8000/';
const imgDir = path.join(root, 'tools/doc/img');
const only = flags.only ? new Set(String(flags.only).split(',')) : null;

// ---------------------------------------------------------------------------
// Screenshot scenarios. Each runs in a fresh context (fresh seed data, no windows).
const open = (page, app, params = {}, opts = {}) => page.evaluate(async ([app, params, opts]) => {
  const { wm } = await import('/js/core/wm.js');
  const w = wm.open(app, params, opts);
  return w?.id;
}, [app, params, opts]);
const color = (page, id, c) => page.evaluate(async ([id, c]) => (await import('/js/core/wm.js')).wm.setColor(id, c), [id, c]);
const theme = (page, t) => page.evaluate(async t => (await import('/js/core/settings.js')).settings.set('theme', t), t);
const wait = (page, ms = 700) => page.waitForTimeout(ms);
const R = (x, y, w, h) => ({ rect: { x, y, w, h } });

const click = async (page, sel, opts = {}) => { const l = page.locator(sel).first(); if (await l.count()) await l.click(opts).catch(() => {}); };
const nodeId = (page, folder, name) => page.evaluate(async ([folder, name]) =>
  (await import('/js/core/vfs.js')).vfs.list(folder).find(n => n.name === name)?.id, [folder, name]);

const shots = {
  // A working desktop: icons on the wallpaper, a folder, a document and a mailbox, coloured by project.
  async desktop(page) {
    const f = await open(page, 'files', { id: 'projectx' }, R(10, 140, 450, 330));
    await color(page, f, '#8b5cf6');
    const m = await open(page, 'mail', {}, R(640, 20, 420, 560));
    await color(page, m, '#10b981');
    const e = await open(page, 'editor', { id: 'doc-essay' }, R(330, 250, 560, 620));
    await color(page, e, '#3b82f6');
  },
  // The desktop as a document: Home/Desktop on the wallpaper, one icon selected, the colour filter.
  async deskicons(page) {
    const w = await open(page, 'notes', {}, R(560, 120, 440, 420));
    await color(page, w, '#eab308');
    await page.evaluate(async () => (await import('/js/core/wm.js')).wm.deactivate());
    await click(page, '#workspace .desk-item >> nth=0');
  },
  // Files on a smart folder (a saved query), a photo selected: the inspector is its property sheet.
  async files(page) {
    await open(page, 'files', { id: 'smart-lisbon' }, R(40, 20, 900, 620));
    await wait(page, 500);
    await click(page, '.win-body.app-files .fitem >> nth=1');
  },
  // The three inspector tiers, on a note.
  async tiers(page) {
    await open(page, 'notes', {}, R(60, 40, 620, 520));
  },
  // Show Properties (Mod+I): the Star's property sheet, floating over the selection.
  async props(page) {
    await open(page, 'files', { id: 'photos-lisbon' }, R(20, 20, 760, 560));
    await wait(page, 500);
    await click(page, '.win-body.app-files .fitem >> nth=0');
    await wait(page, 200);
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+I' : 'Control+I');
    await wait(page, 600);
  },
  // A file drawer: Music's library mounted as Home/Music, browsed in Files.
  async musicmount(page) {
    await open(page, 'files', { id: 'mnt:music:albums' }, R(40, 20, 900, 620));
    await wait(page, 600);
    await click(page, '.win-body.app-files .fitem >> nth=0');
  },
  async photos(page) { await open(page, 'photos', {}, R(20, 10, 1030, 720)); await wait(page, 900); },
  async calendar(page) { await open(page, 'calendar', {}, R(30, 20, 1000, 700)); },
  async tasks(page) { await open(page, 'tasks', {}, R(60, 40, 820, 600)); },
  async sheets(page) {
    const id = await nodeId(page, 'documents', 'Project X budget.sheet');
    await open(page, 'sheets', { id }, R(30, 20, 980, 640));
  },
  async maps(page) { await open(page, 'maps', {}, R(30, 20, 1000, 700)); await wait(page, 900); },
  async music(page) {
    await theme(page, 'dark');
    await open(page, 'music', {}, R(30, 20, 1000, 700));
  },
  async companion(page) {
    await open(page, 'notes', {}, R(20, 40, 520, 520));
    await open(page, 'assistant', {}, R(420, 90, 620, 600));
  },
  async overview(page) {
    const a = await open(page, 'files', { id: 'root' }); await color(page, a, '#8b5cf6');
    const b = await open(page, 'editor', { id: 'doc-essay' }); await color(page, b, '#3b82f6');
    const m = await open(page, 'mail', {}); await color(page, m, '#8b5cf6');
    const c = await open(page, 'calendar', {}); await color(page, c, '#f97316');
    await open(page, 'photos', {});
    await open(page, 'calculator', {});
    await wait(page, 500);
    await page.click('#dock .dock-sys[aria-label="All Windows"]');
    await wait(page, 1100);
  },
  async launcher(page) {
    await open(page, 'editor', { id: 'doc-essay' }, R(200, 60, 700, 600));
    await wait(page, 300);
    await page.click('#dock .dock-sys[aria-label="Launcher"]');
    await wait(page, 900);
  },
};

async function capture() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let failed = 0;
  for (const [name, fn] of Object.entries(shots)) {
    if (only && !only.has(name)) continue;
    let ok = false;
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'en-GB', timezoneId: 'Europe/Lisbon' });
      // Screenshots start from an empty desktop: no welcome document.
      await ctx.addInitScript(() => localStorage.setItem('atelier.v1.settings', JSON.stringify({ welcomeAtStartup: false })));
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      try {
        await page.goto(url, { waitUntil: 'load' });
        await page.waitForFunction(() => window.__atelierBooted, null, { timeout: 30000 });   // boot is async (vfs.init)
        // A generated desktop picture: the default Tiger photo is not ours to redistribute (see NOTICE.md).
        await page.evaluate(async () => (await import('/js/core/settings.js')).settings.set('wallpaper', 'tide'));
        await wait(page, 900);
        await fn(page);
        await wait(page, 900);
        // Move the pointer out of the way (no hover states, no hot corners).
        await page.mouse.move(1100, 450);
        await page.screenshot({ path: path.join(imgDir, name + '.jpg'), type: 'jpeg', quality: 66 });
        ok = errors.length === 0;
        console.log(`${ok ? 'ok  ' : 'warn'} ${name}${errors.length ? ' — ' + errors.join(' | ') : ''}`);
      } catch (e) {
        console.log(`fail ${name} (attempt ${attempt}): ${e.message}`);
      }
      await ctx.close();
      if (!ok && attempt < 3) await new Promise(r => setTimeout(r, 1500));
    }
    if (!ok) failed++;
  }
  await browser.close();
  if (failed) console.log(`${failed} screenshot(s) had errors; re-run later with --only=…`);
}

async function print() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext()).newPage();
  page.on('pageerror', e => console.log('[doc pageerror]', e.message));
  await page.goto(pathToFileURL(path.join(root, 'tools/doc/atelier.html')).href, { waitUntil: 'load' });
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => document.fonts.ready);
  // The document is laid out as fixed A4 sheets (.page); report any sheet whose content overflows.
  const over = await page.evaluate(() => [...document.querySelectorAll('.page')].map((p, i) => {
    const c = p.querySelector('.body') || p;
    return c.scrollHeight > c.clientHeight + 1 ? `page ${i + 1}: +${c.scrollHeight - c.clientHeight}px` : null;
  }).filter(Boolean));
  if (over.length) console.log('OVERFLOW ' + over.join(', '));
  const out = path.join(root, 'assets/docs/Atelier.pdf');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.pdf({ path: out, printBackground: true, preferCSSPageSize: true, tagged: true, outline: true });
  const pages = await page.evaluate(() => document.querySelectorAll('.page').length);
  await browser.close();
  console.log(`wrote ${path.relative(root, out)}: ${pages} pages, ${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
}

// App icons as SVG files (vector, tiny), straight from js/core/appicons.js.
async function icons() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await (await browser.newContext()).newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__atelierBooted, null, { timeout: 30000 });
  const list = await page.evaluate(async () => {
    const { appIconMarkup } = await import('/js/core/appicons.js');
    const { apps } = await import('/js/core/apps.js');
    return Object.keys(apps).map(id => [id, appIconMarkup(apps[id], 64)
      .replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')]);
  });
  const dir = path.join(imgDir, 'icons');
  fs.mkdirSync(dir, { recursive: true });
  for (const [id, svg] of list) fs.writeFileSync(path.join(dir, id + '.svg'), svg);
  await browser.close();
  console.log(`icons: ${list.map(l => l[0]).join(' ')}`);
}

if (!flags['no-shots']) { fs.mkdirSync(imgDir, { recursive: true }); await icons(); await capture(); }
await print();
