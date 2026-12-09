// Texturas procedurales generadas en canvas (sin archivos externos).
import * as THREE from 'three';
import { rng } from './util.js';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

// Mapa de normales repetible para el detalle fino del agua.
export function makeWaterNormalMap(size = 256) {
  const r = rng(7);
  const waves = [];
  for (let i = 0; i < 28; i++) {
    let kx = Math.round((r() * 2 - 1) * 14), ky = Math.round((r() * 2 - 1) * 14);
    if (kx === 0 && ky === 0) kx = 3;
    const len = Math.hypot(kx, ky);
    waves.push({ kx, ky, a: 1 / Math.pow(len, 1.25), p: r() * Math.PI * 2 });
  }
  const c = canvas(size, size), g = c.getContext('2d');
  const img = g.createImageData(size, size);
  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      let gx = 0, gy = 0;
      for (const w of waves) {
        const cth = Math.cos(TAU * (w.kx * u + w.ky * v) + w.p) * w.a;
        gx += cth * w.kx;
        gy += cth * w.ky;
      }
      gx *= 0.09; gy *= 0.09;
      const inv = 1 / Math.hypot(gx, gy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = (-gx * inv * 0.5 + 0.5) * 255;
      img.data[i + 1] = (-gy * inv * 0.5 + 0.5) * 255;
      img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

// Espuma: manchas irregulares (ruido periodico) con burbujas finas, repetible.
export function makeFoamTexture(size = 256) {
  const r = rng(11);
  const lat = (P) => { const a = new Float32Array(P * P); for (let i = 0; i < a.length; i++) a[i] = r(); return a; };
  const L = [[8, lat(8), 0.45], [16, lat(16), 0.3], [32, lat(32), 0.17], [64, lat(64), 0.08]];
  const vn = (P, A, u, v) => {
    const x = u * P, y = v * P;
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
    const g = (i, j) => A[((j % P) + P) % P * P + (((i % P) + P) % P)];
    const a = g(xi, yi), b = g(xi + 1, yi), c = g(xi, yi + 1), d = g(xi + 1, yi + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const cells = 14, pts = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) pts.push([(i + r()) / cells, (j + r()) / cells]);
  const c = canvas(size, size), g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    let f = 0;
    for (const [P, A, w] of L) f += vn(P, A, u, v) * w;
    let f1 = 9;
    const ci = Math.floor(u * cells), cj = Math.floor(v * cells);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = (ci + di + cells) % cells, jj = (cj + dj + cells) % cells;
      const p = pts[jj * cells + ii];
      let dx = Math.abs(u - p[0]); dx = Math.min(dx, 1 - dx);
      let dy = Math.abs(v - p[1]); dy = Math.min(dy, 1 - dy);
      f1 = Math.min(f1, dx * dx + dy * dy);
    }
    const bub = 1 - Math.min(1, Math.sqrt(f1) * cells * 1.4);
    let val = (f - 0.32) * 2.1 + bub * 0.22;
    val = Math.max(0, Math.min(1, val));
    const i = (y * size + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = val * 255;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export function makeCarbonTexture() {
  const c = canvas(128, 128), g = c.getContext('2d');
  g.fillStyle = '#15171b';
  g.fillRect(0, 0, 128, 128);
  const s = 8;
  for (let y = 0; y < 128; y += s) {
    for (let x = 0; x < 128; x += s) {
      const odd = ((x + y) / s) % 2;
      const grd = odd ? g.createLinearGradient(x, y, x + s, y) : g.createLinearGradient(x, y, x, y + s);
      grd.addColorStop(0, '#1d2026');
      grd.addColorStop(0.5, '#3a3f48');
      grd.addColorStop(1, '#1a1c21');
      g.fillStyle = grd;
      g.fillRect(x + 0.5, y + 0.5, s - 1, s - 1);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeWindowsTexture() {
  const c = canvas(256, 256), g = c.getContext('2d');
  g.fillStyle = '#f3f1ea';
  g.fillRect(0, 0, 256, 256);
  const r = rng(5);
  for (let f = 0; f < 8; f++) {
    const y = f * 32;
    g.fillStyle = '#d9d4c7';
    g.fillRect(0, y + 26, 256, 6);
    for (let i = 0; i < 8; i++) {
      const x = i * 32 + 4;
      const k = 60 + r() * 50;
      g.fillStyle = `rgb(${k * 0.55},${k * 0.75},${k})`;
      g.fillRect(x, y + 6, 24, 18);
      g.fillStyle = 'rgba(255,255,255,0.25)';
      g.fillRect(x, y + 6, 24, 4);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeBannerTexture(text, bg = '#d7262e', fg = '#ffffff') {
  const c = canvas(1024, 128), g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1024, 128);
  g.fillStyle = '#ffd23f';
  g.fillRect(0, 0, 1024, 10);
  g.fillRect(0, 118, 1024, 10);
  let fs = 78;
  g.font = `900 ${fs}px system-ui, Arial, sans-serif`;
  while (g.measureText(text).width > 960 && fs > 30) { fs -= 2; g.font = `900 ${fs}px system-ui, Arial, sans-serif`; }
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = fg;
  g.fillText(text, 512, 68);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function makeDashTexture() {
  const c = canvas(256, 128), g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 128);
  grd.addColorStop(0, '#0b2533');
  grd.addColorStop(1, '#04121b');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 128);
  g.strokeStyle = '#38d6ff';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(64, 70, 40, Math.PI * 0.8, Math.PI * 2.2);
  g.stroke();
  g.beginPath();
  g.arc(192, 70, 40, Math.PI * 0.8, Math.PI * 2.2);
  g.stroke();
  g.fillStyle = '#7fe9ff';
  g.font = 'bold 22px system-ui, Arial';
  g.textAlign = 'center';
  g.fillText('RPM', 64, 78);
  g.fillText('FUEL', 192, 78);
  g.fillStyle = '#38d6ff';
  g.fillRect(100, 20, 56, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Copas de arboles vistas desde arriba (selva densa), repetible. Se usa como detalle del terreno.
export function makeCanopyTexture(size = 512) {
  const r = rng(21);
  const c = canvas(size, size), g = c.getContext('2d');
  g.fillStyle = '#24501f';
  g.fillRect(0, 0, size, size);
  const greens = [[38, 92, 34], [52, 110, 40], [70, 128, 48], [30, 78, 30], [88, 140, 58], [46, 100, 52]];
  for (let i = 0; i < 900; i++) {
    const x = r() * size, y = r() * size;
    const rad = 7 + r() * r() * 26;
    const col = greens[Math.floor(r() * greens.length)];
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      const cx = x + ox, cy = y + oy;
      if (cx + rad < 0 || cy + rad < 0 || cx - rad > size || cy - rad > size) continue;
      const grd = g.createRadialGradient(cx - rad * 0.35, cy - rad * 0.4, rad * 0.1, cx, cy, rad);
      grd.addColorStop(0, `rgb(${col[0] * 1.55},${col[1] * 1.4},${col[2] * 1.3})`);
      grd.addColorStop(0.6, `rgb(${col[0]},${col[1]},${col[2]})`);
      grd.addColorStop(1, `rgba(${col[0] * 0.35},${col[1] * 0.4},${col[2] * 0.35},0.9)`);
      g.fillStyle = grd;
      g.beginPath();
      g.arc(cx, cy, rad, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeSandTexture(size = 256) {
  const r = rng(31);
  const c = canvas(size, size), g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 200 + (r() - 0.5) * 50;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.globalAlpha = 0.25;
  for (let i = 0; i < 300; i++) {
    g.fillStyle = r() < 0.5 ? '#ffffff' : '#9a9a9a';
    g.beginPath();
    g.arc(r() * size, r() * size, 1 + r() * 3, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}
