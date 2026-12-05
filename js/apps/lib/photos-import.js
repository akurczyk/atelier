// Photos: reading pictures from the computer. Size from the decoded image (the browser applies
// the EXIF orientation), the date taken from JPEG EXIF (DateTimeOriginal) or the file's date.

/** "2024:05:01 12:30:00" from a JPEG's EXIF → "2024-05-01T12:30", or null. */
export function exifDate(buf) {
  try {
    const v = new DataView(buf);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return null;
    let o = 2;
    while (o + 10 < v.byteLength) {
      const m = v.getUint16(o);
      if ((m & 0xFF00) !== 0xFF00 || m === 0xFFDA) return null;
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) return tiffDate(v, o + 10);
      o += 2 + v.getUint16(o + 2);
    }
  } catch { /* truncated or odd file */ }
  return null;
}

function tiffDate(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = p => v.getUint16(p, le), u32 = p => v.getUint32(p, le);
  const find = (off, tag) => { const p = t + off, n = u16(p); for (let i = 0; i < n; i++) { const e = p + 2 + i * 12; if (u16(e) === tag) return e; } return -1; };
  const ascii = e => { const cnt = u32(e + 4), at = cnt > 4 ? t + u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < cnt - 1; i++) s += String.fromCharCode(v.getUint8(at + i)); return s; };
  const ifd0 = u32(t + 4);
  let s = '';
  const ex = find(ifd0, 0x8769);
  if (ex >= 0) { const d = find(u32(ex + 8), 0x9003); if (d >= 0) s = ascii(d); }
  if (!s) { const d = find(ifd0, 0x0132); if (d >= 0) s = ascii(d); }
  const m = /^(\d{4}):(\d\d):(\d\d)[ T](\d\d):(\d\d)/.exec(s);
  return m && m[1] !== '0000' ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}` : null;
}

const pad = n => String(n).padStart(2, '0');
const isoOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function imageSize(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { resolve({ width: img.naturalWidth || 1600, height: img.naturalHeight || 1000 }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve(null); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

/** → { width, height, taken } or null if the browser can't show the picture. */
export async function readPhoto(file) {
  const size = await imageSize(file);
  if (!size) return null;
  let taken = null;
  if (/jpe?g/i.test(file.type)) taken = exifDate(await file.slice(0, 256 * 1024).arrayBuffer());
  return { ...size, taken: taken || isoOf(file.lastModified || Date.now()) };
}
