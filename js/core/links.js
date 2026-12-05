// Links to anything. Every object has an address:
//   atelier://file/<nodeId>             a file, folder or mounted object (vfs node id)
//   atelier://open/<app>?<params>       a window state: an app and its serialize() params
// Older `vfs:<nodeId>` links (Editor documents, Files' Copy Link) and `vfs:/Path/In/Home` resolve too.
// wm.openPayload / openNode route these through openLink; the Browser and the Editor should call
// `openLink(url)` (or `isInternalLink(url)`) when a link is clicked.
import { toast } from './util.js';
import { vfs } from './vfs.js';
import { apps } from './apps.js';
import { wm } from './wm.js';

export const isInternalLink = url => /^(atelier|vfs):/i.test(String(url || '').trim());

const enc = v => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));
function dec(v) {
  if (/^[[{]/.test(v)) { try { return JSON.parse(v); } catch { return v; } }
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^-?\d+(\.\d+)?$/.test(v) && v.length < 16 && !/^0\d/.test(v)) return Number(v);
  return v;
}

/** The address of a node (id or node), or of a window (its document, else its app + state). */
export function linkFor(target) {
  if (!target) return '';
  if (typeof target === 'string') return `atelier://file/${encodeURIComponent(target)}`;
  if (target.inst && target.appId) {
    let doc = null, params = {};
    try { doc = target.inst.document?.() || null; } catch (e) { console.error(e); }
    if (doc && vfs.get(doc)) return linkFor(doc);
    try { params = target.inst.serialize?.() || target.params || {}; } catch (e) { console.error(e); params = target.params || {}; }
    const qs = Object.entries(params || {}).filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(enc(v))}`).join('&');
    return `atelier://open/${target.appId}${qs ? '?' + qs : ''}`;
  }
  if (target.id) return linkFor(target.id);
  return '';
}

/** { type: 'file', id } | { type: 'open', app, params } | null */
export function parseLink(url) {
  const s = String(url || '').trim();
  let m = /^atelier:(?:\/\/)?file\/([^?#]+)/i.exec(s);
  if (m) return { type: 'file', id: decodeURIComponent(m[1]) };
  m = /^atelier:(?:\/\/)?open\/([\w-]+)\/?(?:\?([^#]*))?/i.exec(s);
  if (m) {
    const params = {};
    for (const [k, v] of new URLSearchParams(m[2] || '')) params[k] = dec(v);
    return { type: 'open', app: m[1], params };
  }
  m = /^vfs:(?:\/\/)?(.+)$/i.exec(s);
  if (m) {
    const ref = decodeURIComponent(m[1]);
    if (ref.startsWith('/') || ref.startsWith('~')) { const n = vfs.resolve(ref); return n ? { type: 'file', id: n.id } : { type: 'file', id: null, path: ref }; }
    return { type: 'file', id: ref };
  }
  return null;
}

/** A short human name for a link (for drag ghosts, link files, toasts). */
export function linkTitle(url) {
  const p = parseLink(url);
  if (!p) return url;
  if (p.type === 'file') return vfs.get(p.id)?.name || 'Missing Item';
  return apps[p.app]?.name || p.app;
}

/** Open an internal link; returns the window (or null). opts.params are merged for files. */
export function openLink(url, opts = {}) {
  const p = parseLink(url);
  if (!p) return null;
  if (p.type === 'file') {
    const n = p.id && vfs.get(p.id);
    if (!n) { toast('The linked item no longer exists'); return null; }
    return wm.openNode(n, opts);
  }
  if (!apps[p.app]) { toast(`No app called “${p.app}”`); return null; }
  return wm.open(p.app, p.params);
}

/** Copy the link of a node or window to the clipboard, with a toast. */
export function copyLink(target, label) {
  const url = linkFor(target);
  if (!url) return '';
  navigator.clipboard?.writeText(url).catch(() => {});
  const name = label || (typeof target === 'string' ? vfs.get(target)?.name : target.title || target.name);
  toast(name ? `Copied link to “${name}”` : 'Copied link');
  return url;
}
