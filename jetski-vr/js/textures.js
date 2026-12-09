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

// Pantalla TFT del tablero, viva: velocidad, revoluciones, turbo y posicion.
// El lienzo tiene dos zonas: arriba la pantalla principal (512 x 192, octogonal como su bisel)
// con un LCD central claro y dos medidores angulares de segmentos cian a los lados, y abajo
// la tira de la consola (512 x 64).
export function makeDashScreen() {
  const W = 512, H = 256;
  const c = canvas(W, H), g = c.getContext('2d');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  let last = '';
  const poly = (pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); };
  // medidor angular: marco en cuña y barras inclinadas que se encienden segun f (0..1)
  function gauge(side, f, hot) {
    const X = (x) => (side < 0 ? x : W - x);
    g.lineWidth = 2.5; g.strokeStyle = 'rgba(80,210,255,0.85)';
    poly([[X(158), 22], [X(58), 22], [X(18), 96], [X(58), 170], [X(158), 170], [X(148), 96]].map(([x, y]) => [x, y]));
    g.stroke();
    g.lineWidth = 1.5; g.strokeStyle = 'rgba(80,210,255,0.35)';
    poly([[X(150), 32], [X(64), 32], [X(30), 96], [X(64), 160], [X(150), 160], [X(140), 96]]);
    g.stroke();
    const N = 9;
    for (let i = 0; i < N; i++) {
      const on = i / N < f - 1e-6;
      const y0 = 154 - i * 10.5, y1 = y0 - 7;
      const xa = 70 + Math.abs(i - 4) * 5.5, xb = 136 - Math.abs(i - 4) * 1.5;
      g.fillStyle = on ? (hot && i >= 7 ? '#ff5a48' : '#3fd8ff') : 'rgba(60,140,190,0.16)';
      poly([[X(xa), y0], [X(xb), y0], [X(xb - 4), y1], [X(xa - 4), y1]]);
      g.fill();
    }
  }
  function draw({ speed = 0, rpm = 0, turbo = 0, pos = 1, of = 6, lap = 1, laps = 3 } = {}) {
    const key = `${Math.round(speed)}|${Math.round(rpm * 22)}|${Math.round(turbo * 11)}|${pos}|${lap}`;
    if (key === last) return;
    last = key;
    const grd = g.createLinearGradient(0, 0, 0, 192);
    grd.addColorStop(0, '#06182a'); grd.addColorStop(1, '#010810');
    g.fillStyle = grd; g.fillRect(0, 0, W, 192);
    gauge(-1, rpm, true);
    gauge(1, turbo, false);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#8eeaff'; g.font = '800 15px system-ui, Arial';
    g.fillText('RPM', 98, 178); g.fillText('TURBO', W - 98, 178);
    g.fillStyle = '#eafcff'; g.font = '800 20px system-ui, Arial';
    g.fillText(String(Math.round(rpm * 8)), 104, 44);
    g.fillText(Math.round(turbo * 100) + '%', W - 104, 44);
    // LCD central claro con marco oscuro
    poly([[184, 24], [328, 24], [344, 40], [344, 154], [328, 170], [184, 170], [168, 154], [168, 40]]);
    const lcd = g.createLinearGradient(0, 24, 0, 170);
    lcd.addColorStop(0, '#c9eef2'); lcd.addColorStop(0.55, '#a7dbe2'); lcd.addColorStop(1, '#7fbfca');
    g.fillStyle = lcd; g.fill();
    g.lineWidth = 3; g.strokeStyle = '#0b2a3a'; g.stroke();
    g.fillStyle = 'rgba(10,40,55,0.06)';
    for (let y = 26; y < 170; y += 3) g.fillRect(170, y, 174, 1);
    g.fillStyle = '#082233'; g.font = 'italic 900 74px system-ui, Arial';
    g.fillText(String(Math.round(speed)), 256, 92);
    g.font = '800 17px system-ui, Arial';
    g.fillText('MPH', 256, 140);
    g.font = '800 15px system-ui, Arial';
    g.fillText(`P ${pos}/${of}   ·   ${lap}/${laps}`, 256, 40);
    // tira de la consola
    g.fillStyle = '#020a12'; g.fillRect(0, 192, W, 64);
    g.fillStyle = '#1a8fff'; g.fillRect(8, 200, W - 16, 4);
    g.fillStyle = '#9ff1ff'; g.font = '800 30px system-ui, Arial';
    g.fillText(`P ${pos}/${of}`, 120, 230);
    g.fillText(`VUELTA ${lap}/${laps}`, 360, 230);
    t.needsUpdate = true;
  }
  draw();
  return { texture: t, draw };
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

// Juego completo de fibra de carbono en sarga 2x2 para el manillar: color, rugosidad por mecha
// (las mechas en un sentido brillan mas que en el otro, por eso el tejido "cambia" con la luz)
// y relieve cilindrico de cada mecha bajo el barniz.
let carbonSet = null;
export function makeCarbonSet() {
  if (carbonSet) return carbonSet;
  const S = 256, n = 16, w = S / n;
  const col = canvas(S, S).getContext('2d');
  const rough = canvas(S, S).getContext('2d');
  const nrm = canvas(S, S).getContext('2d');
  const ci = col.createImageData(S, S), ri = rough.createImageData(S, S), ni = nrm.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = Math.floor(x / w), j = Math.floor(y / w);
    const warp = ((i + j) & 3) < 2;
    // posicion a traves de la mecha (0..1) y a lo largo de ella
    const across = warp ? (x % w) / w : (y % w) / w;
    const along = warp ? (y % w) / w : (x % w) / w;
    const bulge = Math.sin(Math.PI * across);
    const k = 0.85 + 0.3 * (((i * 7 + j * 13) % 5) / 4);
    const fib = 0.9 + 0.1 * Math.sin(across * Math.PI * 9 + along * 0.6);
    const v = (10 + 30 * bulge * bulge) * k * fib;
    const o = (y * S + x) * 4;
    ci.data[o] = v; ci.data[o + 1] = v * 1.05 + 1; ci.data[o + 2] = v * 1.15 + 3; ci.data[o + 3] = 255;
    // rugosidad (canal G): mechas verticales mas lisas, bordes de mecha mas asperos
    const r = (warp ? 0.3 : 0.5) + 0.18 * (1 - bulge);
    ri.data[o] = 255; ri.data[o + 1] = Math.round(r * 255); ri.data[o + 2] = 0; ri.data[o + 3] = 255;
    // normal: cada mecha es un cilindro; se hunde en los cruces (extremos a lo largo)
    const d = Math.cos(Math.PI * across) * 0.7;
    const e = Math.cos(Math.PI * along) * 0.25 * (along < 0.15 || along > 0.85 ? 1 : 0.3);
    const nx = warp ? -d : -e, ny = warp ? -e : -d;
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    ni.data[o] = Math.round((nx * 0.5 + 0.5) * 255); ni.data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    ni.data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255); ni.data[o + 3] = 255;
  }
  col.putImageData(ci, 0, 0); rough.putImageData(ri, 0, 0); nrm.putImageData(ni, 0, 0);
  const mk = (g, srgb) => {
    const t = new THREE.CanvasTexture(g.canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    return t;
  };
  carbonSet = { map: mk(col, true), rough: mk(rough, false), normal: mk(nrm, false) };
  return carbonSet;
}
