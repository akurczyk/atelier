// Automatic smoke check of every registered app: boots Atelier in a fresh browser context per app,
// opens the app and exercises the states every app shares, and collects console errors and page
// errors per app. Exit code 1 if anything failed.
//
//   node tools/check.mjs [--app=mail,files] [--dark] [--shots=dir] [--json]
//                        [--url=http://localhost:8000/] [--browser=chrome|chromium]
//                        [--jobs=4] [--timeout=20000] [--verbose]
//
// Per app: open it (wm.open), wait, check that it rendered (no "failed to start" body), call
// getMenu() and getInspector() and the shared hooks document() / selectedNodes() if present,
// right-click the centre of the window body (getContextMenu via the real contextmenu handler),
// minimize + restore, All Windows overview open + close, switch theme light → dark (or the
// reverse with --dark), optionally screenshot, close the window. Nothing in the menus is run.
//
// Needs the dev server (`python3 tools/serve.py 8000`) and `npm install` once. --browser=chromium
// uses Playwright's bundled Chromium (`npx playwright-core install chromium`) instead of Google
// Chrome; without the flag Chrome is tried first and Chromium is the fallback.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const flags = Object.fromEntries(argv.filter(a => a.startsWith('--')).map(a => { const [k, ...v] = a.slice(2).split('='); return [k, v.length ? v.join('=') : true]; }));
const URL_ = flags.url || 'http://localhost:8000/';
const ONLY = typeof flags.app === 'string' ? flags.app.split(',').map(s => s.trim()).filter(Boolean) : null;
const DARK = !!flags.dark;
const SHOTS = typeof flags.shots === 'string' ? path.resolve(flags.shots) : null;
const JSON_OUT = !!flags.json;
const JOBS = Math.max(1, +flags.jobs || 4);
const STEP_TIMEOUT = +flags.timeout || 20000; // per step; an app gets at most ~3× this in total
const VERBOSE = !!flags.verbose;
const log = (...a) => { if (!JSON_OUT) console.log(...a); };

// ---------------------------------------------------------------------------------------------
async function launch() {
  const want = flags.browser || 'chrome';
  if (want === 'chrome') {
    try { return await chromium.launch({ channel: 'chrome', headless: true }); }
    catch (e) { if (!JSON_OUT) console.warn('Google Chrome not available, falling back to bundled Chromium:', e.message.split('\n')[0]); }
  }
  return chromium.launch({ headless: true });
}

const withTimeout = (p, ms, what) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout after ${ms} ms: ${what}`)), ms)),
]);

/** A fresh context + page that records console errors / page errors into `sink` (tagged by phase). */
async function freshPage(browser, sink) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  // Record the moment the shell finishes booting (main.js sets window.__atelierBooted = true).
  await page.addInitScript(() => {
    let v;
    Object.defineProperty(window, '__atelierBooted', {
      configurable: true,
      get: () => v,
      set: x => { v = x; if (x && window.__atelierBootMs == null) window.__atelierBootMs = performance.now(); },
    });
  });
  page.on('console', m => { if (m.type() === 'error') sink.push({ phase: sink.phase, type: 'console', text: m.text() }); });
  page.on('pageerror', e => sink.push({ phase: sink.phase, type: 'pageerror', text: e.message, stack: e.stack }));
  page.on('crash', () => sink.push({ phase: sink.phase, type: 'crash', text: 'page crashed' }));
  return { ctx, page };
}

async function boot(page) {
  await withTimeout(page.goto(URL_, { waitUntil: 'load' }), STEP_TIMEOUT, 'page load');
  await page.waitForFunction(() => window.__atelierBooted === true, null, { timeout: STEP_TIMEOUT });
  const ms = await page.evaluate(() => window.__atelierBootMs);
  await page.evaluate(async dark => {
    const { wm } = await import('./js/core/wm.js');
    wm.list().forEach(w => wm.close(w.id)); // the welcome document
    if (dark) (await import('./js/core/settings.js')).settings.set('theme', 'dark');
  }, DARK);
  await page.waitForTimeout(300);
  return ms;
}

// ---------------------------------------------------------------------------------------------
/** Run every step for one app; returns { id, name, errors, warnings, steps, ms }. */
async function checkApp(browser, app) {
  const sink = []; sink.phase = 'boot';
  const res = { id: app.id, name: app.name, errors: [], warnings: [], steps: [], ms: 0 };
  const t0 = Date.now();
  let ctx, page;
  const step = async (name, fn, ms = STEP_TIMEOUT) => {
    sink.phase = name;
    const s0 = Date.now();
    try { await withTimeout(fn(), ms, name); res.steps.push({ name, ok: true, ms: Date.now() - s0 }); return true; }
    catch (e) {
      res.steps.push({ name, ok: false, ms: Date.now() - s0 });
      sink.push({ phase: name, type: 'step', text: e.message.split('\n')[0] });
      return false;
    }
  };
  try {
    ({ ctx, page } = await freshPage(browser, sink));
    if (!await step('boot', async () => { res.bootMs = await boot(page); })) throw new Error('boot failed');

    if (!await step('open', async () => {
      const r = await page.evaluate(async id => {
        const { wm } = await import('./js/core/wm.js');
        const win = wm.open(id, {});
        if (!win) return { err: 'wm.open returned null' };
        window.__chk = win.id;
        return { ok: true };
      }, app.id);
      if (r.err) throw new Error(r.err);
      await page.waitForTimeout(800);
    })) throw new Error('open failed');

    await step('render', async () => {
      const r = await page.evaluate(async () => {
        const { wm } = await import('./js/core/wm.js');
        const win = wm.get(window.__chk);
        if (!win) return { err: 'window disappeared after opening' };
        const failed = win.body.querySelector('.app-error');
        const b = win.body.getBoundingClientRect();
        return {
          failed: failed?.textContent || null,
          empty: !win.body.children.length && !win.body.textContent.trim(),
          size: [Math.round(b.width), Math.round(b.height)],
          hooks: ['document', 'selectedNodes', 'getContextMenu'].filter(k => typeof win.inst[k] !== 'function'),
        };
      });
      if (r.err) throw new Error(r.err);
      if (r.failed) throw new Error(r.failed);
      if (r.empty) res.warnings.push('window body is empty');
      if (r.size[0] < 50 || r.size[1] < 50) res.warnings.push(`window body is tiny (${r.size.join('×')})`);
      if (r.hooks.length) res.warnings.push('missing shared hooks: ' + r.hooks.join(', '));
    });

    await step('api', async () => {
      const r = await page.evaluate(async () => {
        const { wm } = await import('./js/core/wm.js');
        const win = wm.get(window.__chk); const inst = win.inst; const out = [];
        const call = (name, fn, check) => {
          try { const v = fn(); const bad = check?.(v); if (bad) out.push(`${name}: ${bad}`); }
          catch (e) { out.push(`${name} threw: ${e.message}`); console.error(`[check] ${name} threw`, e); }
        };
        call('getMenu()', () => inst.getMenu?.(), v => v != null && !Array.isArray(v) ? 'did not return an array' : null);
        call('getInspector()', () => inst.getInspector?.(win.selection), null);
        call('serialize()', () => inst.serialize?.(), null);
        if (typeof inst.document === 'function') call('document()', () => inst.document(), v => v != null && typeof v !== 'string' ? 'did not return an id or null' : null);
        if (typeof inst.selectedNodes === 'function') call('selectedNodes()', () => inst.selectedNodes(), v => !Array.isArray(v) ? 'did not return an array' : null);
        return out;
      });
      if (r.length) throw new Error(r.join('; '));
    });

    await step('contextmenu', async () => {
      const box = await page.evaluate(async () => {
        const { wm } = await import('./js/core/wm.js');
        const b = wm.get(window.__chk).body.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      });
      await page.mouse.click(box.x, box.y, { button: 'right' });
      await page.waitForTimeout(300);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    });

    await step('minimize', async () => {
      await page.evaluate(async () => { const { wm } = await import('./js/core/wm.js'); wm.minimize(window.__chk); });
      await page.waitForTimeout(600);
      await page.evaluate(async () => { const { wm } = await import('./js/core/wm.js'); wm.unminimize(window.__chk); });
      await page.waitForTimeout(600);
    });

    await step('overview', async () => {
      await page.evaluate(async () => (await import('./js/core/overview.js')).overview.open());
      await page.waitForTimeout(600);
      await page.evaluate(async () => (await import('./js/core/overview.js')).overview.close());
      await page.waitForTimeout(500);
    });

    await step('theme', async () => {
      await page.evaluate(async t => (await import('./js/core/settings.js')).settings.set('theme', t), DARK ? 'light' : 'dark');
      await page.waitForTimeout(400);
      await page.evaluate(async t => (await import('./js/core/settings.js')).settings.set('theme', t), DARK ? 'dark' : 'light');
      await page.waitForTimeout(300);
    });

    if (SHOTS) await step('screenshot', async () => {
      fs.mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: path.join(SHOTS, `${app.id}${DARK ? '-dark' : ''}.png`) });
    });

    await step('close', async () => {
      await page.evaluate(async () => { const { wm } = await import('./js/core/wm.js'); wm.close(window.__chk); });
      await page.waitForTimeout(400);
      const left = await page.evaluate(async () => (await import('./js/core/wm.js')).wm.get(window.__chk) ? 1 : 0);
      if (left) throw new Error('window still open after close');
    });
  } catch (e) {
    if (!res.steps.some(s => !s.ok)) sink.push({ phase: sink.phase, type: 'step', text: e.message.split('\n')[0] });
  } finally {
    await ctx?.close().catch(() => {});
  }
  res.errors = sink;
  res.ms = Date.now() - t0;
  return res;
}

// ---------------------------------------------------------------------------------------------
const browser = await launch();
const results = [];
let appList;
let bootErrors = [];
try {
  // Discover the registered apps (and measure a clean boot) in a throwaway page.
  const sink = []; sink.phase = 'boot';
  const { ctx, page } = await freshPage(browser, sink);
  let bootMs = null;
  try { bootMs = await boot(page); }
  catch (e) { sink.push({ phase: 'boot', type: 'step', text: e.message.split('\n')[0] }); }
  appList = bootMs == null ? [] : await page.evaluate(async () => {
    const { apps } = await import('./js/core/apps.js');
    return Object.entries(apps).map(([key, a]) => ({ id: a?.id || key, key, name: a?.name || key }));
  });
  await ctx.close();
  bootErrors = sink;
  results.bootMs = bootMs;

  if (ONLY) {
    const unknown = ONLY.filter(id => !appList.some(a => a.id === id || a.key === id));
    for (const id of unknown) bootErrors.push({ phase: 'args', type: 'step', text: `unknown app "${id}"` });
    appList = appList.filter(a => ONLY.includes(a.id) || ONLY.includes(a.key));
  }
  log(`Atelier check — ${URL_} — boot ${bootMs == null ? 'FAILED' : bootMs.toFixed(0) + ' ms'} — ${appList.length} apps${DARK ? ' (dark)' : ''}`);
  if (bootErrors.length) log(bootErrors.map(e => `  (${e.phase}) [${e.type}] ${e.text}`).join('\n'));

  // Check apps in parallel, each in its own context.
  const queue = appList.slice();
  await Promise.all(Array.from({ length: Math.min(JOBS, queue.length) }, async () => {
    while (queue.length) {
      const app = queue.shift();
      const r = await withTimeout(checkApp(browser, app), STEP_TIMEOUT * 4, `app ${app.id}`)
        .catch(e => ({ id: app.id, name: app.name, errors: [{ phase: 'app', type: 'step', text: e.message }], warnings: [], steps: [], ms: STEP_TIMEOUT * 4 }));
      // Errors that also happen during a plain boot belong to the shell, not to the app.
      const shell = new Set(bootErrors.map(e => e.text));
      r.errors = r.errors.filter(e => !(e.phase === 'boot' && shell.has(e.text)));
      results.push(r);
      if (!JSON_OUT) {
        const status = r.errors.length ? 'FAIL' : 'ok  ';
        console.log(`${status} ${r.id.padEnd(12)} ${String(r.ms).padStart(6)} ms${r.warnings.length ? '  (' + r.warnings.join('; ') + ')' : ''}`);
        for (const e of r.errors) console.log(`       [${e.phase}/${e.type}] ${e.text.split('\n')[0].slice(0, 300)}${VERBOSE && e.stack ? '\n' + e.stack : ''}`);
      }
    }
  }));
} finally {
  await browser.close();
}

results.sort((a, b) => a.id.localeCompare(b.id));
const failed = results.filter(r => r.errors.length);
const ok = !failed.length && !bootErrors.length;
if (JSON_OUT) {
  console.log(JSON.stringify({ url: URL_, dark: DARK, bootMs: results.bootMs, ok, bootErrors, apps: results }, null, 2));
} else {
  log(`\n${results.length - failed.length}/${results.length} apps passed${failed.length ? '; failing: ' + failed.map(r => r.id).join(', ') : ''}${bootErrors.length ? '; boot errors: ' + bootErrors.length : ''}`);
}
process.exit(ok ? 0 : 1);
