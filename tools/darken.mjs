// node tools/darken.mjs in.jpg out.jpg [quality] — made assets/tiger-dark.jpg from assets/tiger.jpg.
// Make a dark version of a picture in headless Chrome: deepen the blues, keep the light streaks as soft glows.
import { chromium } from 'playwright-core';
import fs from 'fs';
const [src, out, q = '0.9'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage();
const data = 'data:image/jpeg;base64,' + fs.readFileSync(src).toString('base64');
const url = await p.evaluate(async ({ data, q }) => {
  const img = new Image(); img.src = data; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
  for (let i = 0; i < a.length; i += 4) {
    const r = a[i] / 255, gg = a[i + 1] / 255, bb = a[i + 2] / 255;
    const L = 0.2126 * r + 0.7152 * gg + 0.0722 * bb;
    const t = Math.pow(L, 2.2) * 0.55 + 0.02;                 // darker luminance, highlights kept relatively
    const k = t / Math.max(L, 1e-3);
    // tint towards midnight blue, with the original colour coming back in the bright ribbons
    const mix = Math.min(1, Math.pow(L, 3) * 1.2);
    const nr = r * k * (0.75 + 0.25 * mix), ng = gg * k * (0.85 + 0.15 * mix), nb = bb * k * 1.08 + 0.025;
    a[i] = Math.min(255, nr * 255); a[i + 1] = Math.min(255, ng * 255); a[i + 2] = Math.min(255, nb * 255);
  }
  g.putImageData(d, 0, 0);
  return c.toDataURL('image/jpeg', +q);
}, { data, q });
fs.writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
await b.close();
