// Atelier service worker: makes the app shell work offline after the first load.
//
// - On install it precaches the whole shell. There is no build step and so no file list: it crawls
//   from index.html (href/src), CSS (url(), @import) and JS modules (static and literal dynamic
//   imports, plus literal "assets/…" paths), staying on this origin and inside its scope.
// - Local files are served stale-while-revalidate: instantly from the cache, refreshed in the
//   background, so a deploy shows up on the next reload.
// - Cross-origin requests are left alone, except Google Fonts (CSS + font files), which are cached.
// - Bump VERSION to force a fresh precache and drop the old caches (e.g. after a big deploy, so
//   the module graph is never a mix of two versions for long).
//
// Registration lives in js/core/pwa.js, which skips localhost unless `?sw=1` (see there).
const VERSION = '1';
const SHELL = `atelier-shell-v${VERSION}`;
const FONTS = `atelier-fonts-v${VERSION}`;
const SCOPE = new URL(self.registration.scope);
const MAX_FILES = 800;
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

const inScope = u => u.origin === SCOPE.origin && u.pathname.startsWith(SCOPE.pathname);
const clean = u => { const c = new URL(u); c.hash = ''; c.search = ''; return c; };

self.addEventListener('install', e => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = new Set([SHELL, FONTS]);
    for (const k of await caches.keys()) if (k.startsWith('atelier-') && !keep.has(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

// The page sends the resources it actually loaded (js/core/pwa.js): cache whatever the crawl missed.
self.addEventListener('message', e => {
  if (e.data?.type !== 'atelier:cache' || !Array.isArray(e.data.urls)) return;
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    for (const s of e.data.urls.slice(0, MAX_FILES)) {
      const u = new URL(s, SCOPE);
      if (FONT_HOSTS.has(u.hostname)) { // loaded before the worker controlled the page
        const fonts = await caches.open(FONTS);
        if (await fonts.match(u.href)) continue;
        try { const r = await fetch(u.href, { mode: 'no-cors' }); if (r.ok || r.type === 'opaque') await fonts.put(u.href, r); } catch { /* offline */ }
        continue;
      }
      const c = clean(u);
      if (!inScope(c) || await cache.match(c)) continue;
      try { const r = await fetch(c, { cache: 'reload' }); if (r.ok) await cache.put(c, r); } catch { /* offline */ }
    }
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || req.headers.has('range')) return; // media seeking: let the network do it
  const url = new URL(req.url);
  if (FONT_HOSTS.has(url.hostname)) { e.respondWith(staleWhileRevalidate(req, FONTS, req)); return; }
  if (!inScope(url)) return; // other cross-origin requests (websites, maps tiles…) are never cached
  if (url.pathname.endsWith('/sw.js')) return;
  // The page itself, with any query (e.g. ?sw=1), is index.html. Other navigations (the PDF
  // shown in an iframe…) are ordinary files.
  const isPage = req.mode === 'navigate' && (url.pathname === SCOPE.pathname || url.pathname === SCOPE.pathname + 'index.html');
  const key = isPage ? new URL('index.html', SCOPE) : clean(url);
  e.respondWith(staleWhileRevalidate(req, SHELL, key));
});

async function staleWhileRevalidate(req, cacheName, key) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(key);
  if (cached && !self.navigator.onLine) return cached; // offline: don't even try to revalidate
  const fresh = fetch(req).then(r => {
    if (r.ok || r.type === 'opaque') cache.put(key, r.clone()).catch(() => {});
    return r;
  });
  if (cached) { fresh.catch(() => {}); return cached; }
  try { return await fresh; }
  catch {
    if (req.mode === 'navigate') return new Response('<h1>Atelier is offline</h1><p>Open it once while online so it can work offline.</p>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    return Response.error();
  }
}

// ---------------------------------------------------------------------------------------------
// Precache by crawling the shell's references.
const ASSET_RX = /['"(]((?:\.\.?\/|\/)?assets\/[^'"()\s]+)['")]/g;

function refs(text, type, base) {
  const out = [];
  const add = (spec, b = base) => { if (spec && !/^(data|blob|mailto|javascript):/.test(spec)) out.push(new URL(spec, b)); };
  if (type === 'html') {
    for (const m of text.matchAll(/\s(?:href|src)=["']([^"']+)["']/g)) add(m[1]);
  } else if (type === 'css') {
    for (const m of text.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) add(m[1]);
    for (const m of text.matchAll(/@import\s+['"]([^'"]+)['"]/g)) add(m[1]);
  } else if (type === 'js') {
    for (const m of text.matchAll(/\b(?:import|export)\s[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g)) add(m[1]);
    for (const m of text.matchAll(/\bimport\s*['"]([^'"]+)['"]/g)) add(m[1]);
    for (const m of text.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1]);
    // Asset paths in JS strings are resolved against the page (the scope), not the module.
    for (const m of text.matchAll(ASSET_RX)) add(m[1], SCOPE);
  }
  return out;
}

const typeOf = u => {
  const ext = u.pathname.split('.').pop().toLowerCase();
  if (u.pathname.endsWith('/') || ext === 'html') return 'html';
  return ext === 'css' ? 'css' : (ext === 'js' || ext === 'mjs') ? 'js' : 'other';
};

async function precache() {
  const cache = await caches.open(SHELL);
  const seen = new Set();
  const queue = [new URL('./', SCOPE), new URL('index.html', SCOPE), new URL('manifest.webmanifest', SCOPE)];
  while (queue.length && seen.size < MAX_FILES) {
    const batch = queue.splice(0, 16).map(clean).filter(u => inScope(u) && !seen.has(u.href));
    batch.forEach(u => seen.add(u.href));
    await Promise.all(batch.map(async u => {
      try {
        const r = await fetch(u, { cache: 'reload' });
        if (!r.ok) return;
        const type = typeOf(u);
        if (type !== 'other') queue.push(...refs(await r.clone().text(), type, u));
        await cache.put(u, r);
      } catch { /* one missing file must not break the install */ }
    }));
  }
}
