// Built-in wallpapers: CSS gradients and generated SVGs.
const svg = s => `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}") center / cover no-repeat`;

const dunes = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fde6cf"/><stop offset="1" stop-color="#f7c6a3"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#a)"/><path d="M0 560C260 480 420 620 720 560S1250 430 1600 520V1000H0Z" fill="#f2b48e"/><path d="M0 700C300 620 560 760 860 690S1350 600 1600 660V1000H0Z" fill="#e79a77"/><path d="M0 840C340 760 640 880 980 820S1420 760 1600 800V1000H0Z" fill="#d27f64"/></svg>`);

const ridges = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0f1b33"/><stop offset="1" stop-color="#27406b"/></linearGradient></defs><rect width="1600" height="1000" fill="url(#a)"/><circle cx="1180" cy="300" r="90" fill="#f6e7c1" opacity=".85"/><path d="M0 640 220 480 380 580 600 400 820 560 1020 440 1240 600 1420 500 1600 580V1000H0Z" fill="#2f4b7c"/><path d="M0 760 260 620 470 720 700 600 940 740 1180 640 1400 730 1600 680V1000H0Z" fill="#22385f"/><path d="M0 880 300 780 560 860 840 770 1120 870 1380 800 1600 850V1000H0Z" fill="#172a49"/></svg>`);

const waves = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><rect width="1600" height="1000" fill="#dff1f4"/>${Array.from({ length: 14 }, (_, i) => `<path d="M0 ${120 + i * 70}C200 ${80 + i * 70} 400 ${160 + i * 70} 800 ${120 + i * 70}S1400 ${80 + i * 70} 1600 ${120 + i * 70}" fill="none" stroke="hsl(${185 + i * 3} 60% ${70 - i * 2.4}%)" stroke-width="22" stroke-linecap="round" opacity=".75"/>`).join('')}</svg>`);

// `light`: a hint for legibility of white text on it (the clock falls back to it if it can't sample the picture).
export const wallpapers = {
  tiger: { light: false, name: 'Tiger', css: 'url("assets/tiger.jpg") center / cover no-repeat, #3f7fdc', thumb: 'url("assets/tiger-thumb.jpg") center / cover' },
  aurora: { light: true, name: 'Aurora', css: 'radial-gradient(at 18% 22%, #a9c7ff 0, transparent 52%), radial-gradient(at 82% 12%, #ffc9e4 0, transparent 46%), radial-gradient(at 72% 82%, #b8f0e0 0, transparent 52%), radial-gradient(at 8% 92%, #ffe2b2 0, transparent 50%), #e3e8f6' },
  dusk: { light: false, name: 'Dusk', css: 'radial-gradient(at 80% 0%, #ff9f7a 0, transparent 55%), radial-gradient(at 10% 100%, #5b3fa8 0, transparent 60%), linear-gradient(160deg, #2a2156 0%, #7c3a77 55%, #f08a5d 100%)' },
  ocean: { light: false, name: 'Ocean', css: 'radial-gradient(at 30% 20%, #7fd6ff 0, transparent 50%), radial-gradient(at 80% 90%, #2944a8 0, transparent 60%), linear-gradient(135deg, #1b6fb0, #0e2a63)' },
  meadow: { light: true, name: 'Meadow', css: 'radial-gradient(at 20% 80%, #c6e6a3 0, transparent 55%), radial-gradient(at 85% 20%, #fff2b8 0, transparent 45%), linear-gradient(150deg, #e9f5d9, #b5d99c)' },
  graphite: { light: false, name: 'Graphite', css: 'radial-gradient(at 75% 15%, #4a4f5c 0, transparent 50%), radial-gradient(at 15% 85%, #2b2f3a 0, transparent 60%), linear-gradient(160deg, #23262e, #111216)' },
  dunes: { light: true, name: 'Dunes', css: dunes },
  ridges: { light: false, name: 'Ridges', css: ridges },
  waves: { light: true, name: 'Waves', css: waves },
  solid: { name: 'Color', css: null },
};

export function wallpaperCSS(id, color) {
  if (id === 'solid' || !wallpapers[id]) {
    const c = color || '#6f8fd6';
    return `radial-gradient(at 30% 20%, color-mix(in srgb, ${c} 70%, white) 0, transparent 60%), ${c}`;
  }
  return wallpapers[id].css;
}

/** Small preview for galleries, so the full-size photo isn't decoded for a thumbnail. */
export function wallpaperThumb(id, color) {
  return wallpapers[id]?.thumb || wallpaperCSS(id, color);
}
