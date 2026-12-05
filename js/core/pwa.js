// Installable PWA + offline support: registers the service worker (/sw.js, see there).
//
// Development safety: the dev server disables caching on purpose and files change constantly, so
// on localhost / 127.0.0.1 / [::1] the service worker is NOT registered (and any earlier
// registration is removed) unless you opt in with `?sw=1`. The choice is remembered; `?sw=0`
// turns it off again and unregisters. On any other host it is always on.
import { load, save, remove } from './storage.js';

const DEV_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export async function initPWA() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const q = new URLSearchParams(location.search).get('sw');
  if (q === '1') save('serviceWorker', true);
  if (q === '0') remove('serviceWorker');
  const enabled = !DEV_HOSTS.has(location.hostname) || load('serviceWorker', false);
  try {
    if (!enabled) {
      for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      return;
    }
    await navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url), { scope: new URL('../../', import.meta.url).pathname });
    const reg = await navigator.serviceWorker.ready;
    // Hand over what this page loaded, so files the install crawl missed are cached too.
    const urls = performance.getEntriesByType('resource').map(e => e.name).filter(u => u.startsWith(location.origin) || /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u));
    reg.active?.postMessage({ type: 'atelier:cache', urls: [location.href, ...urls] });
  } catch (e) {
    console.warn('[pwa] service worker unavailable:', e.message);
  }
}

// Not on the boot path: wait until the page has loaded and the shell is idle.
if (document.readyState === 'complete') setTimeout(initPWA, 1000);
else addEventListener('load', () => setTimeout(initPWA, 1000), { once: true });
