// Real ZIP archives in the browser: a small writer and reader (PKZIP, UTF-8 names). Entries are
// deflated with the browser's CompressionStream('deflate-raw') when that makes them smaller, and
// stored otherwise; the reader inflates with DecompressionStream. No dependencies.
//
//   await writeZip([{ name: 'a/b.txt', data: Uint8Array | string, date?: ms }, { name: 'a/', dir: true }]) → Blob
//   await readZip(blob) → [{ name, dir, size, csize, method, date, crc, data: () => Promise<Uint8Array> }]
//   await zipNodes(ids, { vfs }) → Blob     files and folders (recursively) of the virtual file system
//   await unzipInto(zipNodeId, destFolderId, { vfs }) → the new folder node
//
// Atelier facts that plain files can't carry (kind, properties, tags, meta, link URLs) travel in a
// small `.atelier-manifest.json` entry, so an archive made here unpacks losslessly here and is
// still an ordinary ZIP everywhere else.
import { kindFromName } from '../../core/vfs.js';

export const MANIFEST = '.atelier-manifest.json';
const enc = new TextEncoder(), dec = new TextDecoder();

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

async function pipe(bytes, stream) {
  const s = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(s).arrayBuffer());
}
const canDeflate = () => typeof CompressionStream === 'function';
const canInflate = () => typeof DecompressionStream === 'function';

function dosTime(ms) {
  const d = new Date(ms || Date.now());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}
function fromDos(date, time) {
  return new Date(((date >> 9) & 0x7f) + 1980, ((date >> 5) & 0xf) - 1, date & 0x1f, (time >> 11) & 0x1f, (time >> 5) & 0x3f, (time & 0x1f) * 2).getTime();
}

/** Build a ZIP Blob from entries. */
export async function writeZip(entries, { compress = true } = {}) {
  const parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.dir && !e.name.endsWith('/') ? e.name + '/' : e.name);
    const raw = e.dir ? new Uint8Array(0) : typeof e.data === 'string' ? enc.encode(e.data) : new Uint8Array(e.data || []);
    const crc = crc32(raw);
    let body = raw, method = 0;
    if (compress && !e.dir && raw.length > 64 && canDeflate()) {
      try { const z = await pipe(raw, new CompressionStream('deflate-raw')); if (z.length < raw.length - 8) { body = z; method = 8; } } catch { /* store */ }
    }
    const { time, date } = dosTime(e.date);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, method, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, body.length, true); lh.setUint32(22, raw.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, body);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 0x0314, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, body.length, true); ch.setUint32(24, raw.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(38, e.dir ? (0o40755 << 16) | 0x10 : (0o100644 << 16) >>> 0, true); ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

/** Read the table of contents of a ZIP; each entry's bytes load on demand via `data()`. */
export async function readZip(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer()), v = new DataView(buf.buffer);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a ZIP archive');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged ZIP directory');
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true), time = v.getUint16(p + 12, true), date = v.getUint16(p + 14, true);
    const crc = v.getUint32(p + 16, true), csize = v.getUint32(p + 20, true), size = v.getUint32(p + 24, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lho = v.getUint32(p + 42, true);
    const nameBytes = buf.subarray(p + 46, p + 46 + nl);
    const name = flags & 0x0800 ? dec.decode(nameBytes) : String.fromCharCode(...nameBytes);
    p += 46 + nl + xl + cl;
    const start = lho + 30 + v.getUint16(lho + 26, true) + v.getUint16(lho + 28, true);
    out.push({
      name, dir: name.endsWith('/'), size, csize, method, crc, date: fromDos(date, time),
      async data() {
        const body = buf.subarray(start, start + csize);
        if (method === 0) return body.slice();
        if (method === 8 && canInflate()) return pipe(body, new DecompressionStream('deflate-raw'));
        throw new Error(`Unsupported compression (${method}) for ${name}`);
      },
    });
  }
  return out;
}

// ------------------------------------------------------------------ the virtual file system
const TEXT_KINDS = new Set(['sheet', 'slides', 'text', 'doc', 'contact', 'event', 'mail', 'chat', 'link', 'alarm', 'timer', 'task', 'place', 'notice']);

async function nodeBytes(vfs, n) {
  if (n.blob) { const b = await vfs.readBlob(n.id); return { data: b ? new Uint8Array(await b.arrayBuffer()) : new Uint8Array(0), type: b?.type || n.blob.type, binary: true }; }
  if (n.src) {
    try { const r = await fetch(n.src); const b = await r.blob(); return { data: new Uint8Array(await b.arrayBuffer()), type: b.type, binary: true }; } catch { /* fall through */ }
  }
  if (n.content != null && typeof n.content === 'object') return { data: enc.encode(JSON.stringify(n.content, null, 2)), binary: false, json: true };
  let text = String(n.content ?? '');
  if (n.kind === 'link' && !text && n.url) return { data: enc.encode(`[InternetShortcut]\nURL=${n.url}\n`), binary: false, synth: true };
  if (/^data:[^;]+;base64,/.test(text)) { const bin = atob(text.split(',')[1]); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return { data: u, type: text.slice(5, text.indexOf(';')), binary: true, dataURL: true }; }
  return { data: enc.encode(text), binary: false };
}

/** Collect [{ name, data, date, dir }] + manifest for nodes (folders recursively). */
export async function collect(ids, { vfs }) {
  const entries = [], manifest = {};
  const walk = async (n, prefix) => {
    if (!n || n.virtual || vfs.isSmart?.(n)) return;
    const path = prefix + n.name;
    if (n.type === 'dir') {
      entries.push({ name: path + '/', dir: true, date: n.modified });
      for (const c of vfs.children(n.id)) await walk(c, path + '/');
      return;
    }
    const b = await nodeBytes(vfs, n);
    entries.push({ name: path, data: b.data, date: n.modified });
    const info = { kind: n.kind };
    if (n.meta && Object.keys(n.meta).length) info.meta = n.meta;
    if (n.props && Object.keys(n.props).length) info.props = n.props;
    if (n.tags?.length) info.tags = n.tags;
    if (n.url) info.url = n.url;
    info.binary = !!b.binary;
    if (b.binary) info.type = b.type || '';
    if (b.dataURL) info.dataURL = true;
    if (b.json) info.json = true;
    if (b.synth) info.synth = true;
    manifest[path] = info;
  };
  for (const id of ids) await walk(vfs.get(id), '');
  return { entries, manifest };
}

/** The ZIP Blob of these files / folders (what Files' "Compress" uses). */
export async function zipNodes(ids, { vfs, compress = true } = {}) {
  const { entries, manifest } = await collect([].concat(ids), { vfs });
  if (Object.keys(manifest).length) entries.push({ name: MANIFEST, data: JSON.stringify(manifest), date: Date.now() });
  return writeZip(entries, { compress });
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', webm: 'audio/webm', mp4: 'video/mp4', zip: 'application/zip' };
const toB64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

/** Unpack `entries` (from readZip; optionally only `only` names and what's inside them) into a new folder. */
export async function unzipInto(zipId, destId, { vfs, only = null, entries = null, folderName = null } = {}) {
  const z = vfs.get(zipId);
  if (!entries) entries = await readZip(await vfs.readBlob(zipId));
  const manEntry = entries.find(e => e.name === MANIFEST);
  let manifest = {};
  if (manEntry) try { manifest = JSON.parse(dec.decode(await manEntry.data())); } catch { /* ignore */ }
  const want = e => !only || only.some(o => e.name === o || (o.endsWith('/') && e.name.startsWith(o)));
  const top = vfs.create(destId, folderName || (z?.name || 'Archive').replace(/\.zip$/i, ''), { type: 'dir' });
  const dirs = new Map([['', top.id]]);
  const dirFor = path => {
    const parts = path.split('/').filter(Boolean);
    let cur = '', id = top.id;
    for (const p of parts) {
      cur += p + '/';
      if (!dirs.has(cur)) dirs.set(cur, vfs.create(id, p, { type: 'dir' }).id);
      id = dirs.get(cur);
    }
    return id;
  };
  let made = 0;
  for (const e of entries) {
    if (e.name === MANIFEST || !want(e) || /(^|\/)__MACOSX\//.test(e.name)) continue;
    if (e.dir) { dirFor(e.name); continue; }
    const slash = e.name.lastIndexOf('/');
    const parent = dirFor(slash >= 0 ? e.name.slice(0, slash) : '');
    const name = e.name.slice(slash + 1);
    const info = manifest[e.name] || {};
    const bytes = await e.data();
    const ext = (name.split('.').pop() || '').toLowerCase();
    const props = { meta: info.meta, props: info.props, tags: info.tags, url: info.url, ...(info.kind ? { kind: info.kind } : {}), modified: e.date };
    const kind = info.kind || kindFromName(name);
    const binary = info.binary ?? !(TEXT_KINDS.has(kind) || ['txt', 'md', 'json', 'csv', 'html', 'svg', 'css', 'js', 'xml'].includes(ext));
    if (info.dataURL) vfs.create(parent, name, { ...props, content: `data:${info.type || MIME[ext] || 'application/octet-stream'};base64,${toB64(bytes)}` });
    else if (binary) vfs.create(parent, name, { ...props, blob: new Blob([bytes], { type: info.type || MIME[ext] || 'application/octet-stream' }) });
    else {
      let content = info.synth ? '' : dec.decode(bytes);
      if (info.json) try { content = JSON.parse(content); } catch { /* keep the text */ }
      vfs.create(parent, name, { ...props, content });
    }
    made++;
  }
  return { folder: top, count: made };
}
