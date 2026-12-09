// Decoracion (livery) de cada moto pintada en canvas, al estilo de las motos supercargadas
// de carreras: casco negro brillante, capó y paneles laterales de pintura metalica "candy",
// defensas y cubierta gris, acentos lima y grafica lateral.
// El atlas tiene tres franjas: costado derecho, costado izquierdo y cubierta/capó (vista cenital).
// Costados: u = t (popa->proa) a la derecha y 1-t a la izquierda, v = 0 bajo la defensa .. 1 pantoque.
// Cubierta: u = t, v = |x| / semimanga (0 eje .. 1 borda).
// Se pintan dos lienzos con el mismo dibujo: color (albedo) y material (R = barniz,
// G = rugosidad, B = metal), para que cada zona refleje como su material real.
import * as THREE from 'three';
import { rng } from './util.js';

const hex = (c) => '#' + c.toString(16).padStart(6, '0');

export function makeLivery(o, W = 1024) {
  const H = W / 2;
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const alb = mk(), pbr = mk();
  drawLivery(alb.getContext('2d'), W, H, o, true);
  drawLivery(pbr.getContext('2d'), W, H, o, false);
  const map = new THREE.CanvasTexture(alb);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const orm = new THREE.CanvasTexture(pbr);
  orm.anisotropy = 8;
  return { map, pbr: orm };
}

function drawLivery(g, W, H, o, albedo) {
  const RH = H / 3;
  // materiales de la decoracion: color, barniz, rugosidad, metal
  const M = {
    hull: [o.hull ?? 0x0c0e11, 1, 0.24, 0],
    cowl: [o.cowl, 1, 0.2, 0.6],
    grey: [o.grey ?? 0x5a5f66, 0.15, 0.58, 0],
    dark: [0x191b1f, 0.3, 0.5, 0],
    accent: [o.accent, 1, 0.34, 0],
    decal: [o.decal ?? o.cowl, 1, 0.3, 0.2],
    white: [0xe9edf2, 1, 0.3, 0],
    grille: [0x07080a, 0, 0.9, 0.3],
    seam: [0x030405, 0.2, 0.7, 0],
  };
  const col = (k, a = 1) => {
    const [c, cc, r, m] = M[k];
    if (albedo) return a === 1 ? hex(c) : `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
    return `rgba(${Math.round(cc * 255)},${Math.round(r * 255)},${Math.round(m * 255)},${a})`;
  };
  const band = (row) => {
    const y0 = row * RH;
    return { y0, Y: (v) => y0 + v * RH };
  };
  const polyIn = (X, Y) => (pts, k, a = 1) => {
    g.beginPath();
    pts.forEach(([t, v], i) => (i ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v))));
    g.closePath(); g.fillStyle = col(k, a); g.fill();
  };
  const lineIn = (X, Y) => (pts, k, w, a = 1) => {
    g.beginPath();
    pts.forEach(([t, v], i) => (i ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v))));
    g.strokeStyle = col(k, a); g.lineWidth = w; g.lineJoin = 'miter'; g.stroke();
  };

  // ---------- costados: casco negro ----------
  for (const right of [true, false]) {
    const { y0, Y } = band(right ? 0 : 1);
    const X = (t) => (right ? t : 1 - t) * W;
    const poly = polyIn(X, Y), line = lineIn(X, Y);
    g.save();
    g.beginPath(); g.rect(0, y0, W, RH); g.clip();
    g.fillStyle = col('hull'); g.fillRect(0, y0, W, RH);
    // grafica lateral baja hacia la proa: flecha angulosa con contorno y relleno
    poly([[0.34, 0.9], [0.5, 0.8], [0.7, 0.62], [0.86, 0.5], [0.93, 0.5], [0.78, 0.66], [0.56, 0.84], [0.44, 0.92]], 'decal');
    line([[0.38, 0.72], [0.47, 0.72], [0.52, 0.6], [0.66, 0.6], [0.6, 0.76], [0.45, 0.76]], 'decal', RH * 0.03);
    poly([[0.25, 0.95], [0.36, 0.86], [0.39, 0.86], [0.29, 0.95]], 'decal');
    // nombre de la marca del juego en cursiva blanca sobre la grafica
    g.save();
    g.translate(X(0.74), Y(0.42));
    g.transform(1, 0, -0.25, 1, 0, 0);
    g.font = `900 ${Math.round(RH * 0.16)}px "Saira", Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = col('white');
    g.fillText('OLA TURBO', 0, 0);
    g.restore();
    // acento lima bajo la defensa, en la popa y junto a la proa
    poly([[0.3, 0.0], [0.5, 0.0], [0.47, 0.06], [0.33, 0.06]], 'accent');
    poly([[0.84, 0.0], [0.99, 0.0], [0.99, 0.05], [0.88, 0.07]], 'accent');
    // numero de carrera grande con contorno (estilo de calcomania de competicion)
    g.save();
    g.translate(X(0.37), Y(0.36));
    g.transform(1, 0, -0.22, 1, 0, 0);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `900 ${Math.round(RH * 0.5)}px "Saira", Arial, sans-serif`;
    g.lineWidth = RH * 0.035; g.strokeStyle = col('white');
    g.strokeText(o.number || '07', 0, 0);
    g.fillStyle = col('hull'); g.fillText(o.number || '07', 0, 0);
    g.font = `900 ${Math.round(RH * 0.09)}px "Saira", Arial, sans-serif`;
    g.fillStyle = col('accent');
    g.fillText('SUPERCHARGED', RH * 0.04, RH * 0.33);
    g.restore();
    // linea fina oscura sobre el pantoque
    poly([[0, 0.965], [1, 0.965], [1, 1], [0, 1]], 'dark');
    g.restore();
  }

  // ---------- cubierta, consola y capó ----------
  {
    const { y0, Y } = band(2);
    const X = (t) => t * W;
    const poly = polyIn(X, Y), line = lineIn(X, Y);
    g.save();
    g.beginPath(); g.rect(0, y0, W, RH); g.clip();
    // cubierta gris
    g.fillStyle = col('grey'); g.fillRect(0, y0, W, RH);
    // paredes de la consola bajo el asiento: negro brillante con acento lima
    poly([[0.045, 0], [0.56, 0], [0.56, 0.5], [0.045, 0.5]], 'hull');
    // (la pared vertical de la consola ocupa v ~0.39-0.45: un filete en su borde superior
    // y una cuña junto a la popa)
    poly([[0.17, 0.392], [0.47, 0.392], [0.43, 0.405], [0.21, 0.405]], 'accent');
    poly([[0.055, 0.39], [0.13, 0.39], [0.075, 0.46]], 'accent');
    // capó y paneles laterales en pintura metalica
    poly([[0.535, 0.55], [0.545, 0], [0.905, 0], [0.925, 0.2], [0.905, 0.48], [0.865, 0.74], [0.78, 0.95], [0.6, 0.95], [0.55, 0.85]], 'cowl');
    // juntas de los paneles facetados (capó / panel lateral / quilla del capó)
    const sw = Math.max(1.5, RH * 0.008);
    line([[0.6, 0.95], [0.66, 0.62], [0.905, 0.48]], 'seam', sw);
    line([[0.64, 0.3], [0.92, 0.26]], 'seam', sw * 0.8, 0.8);
    line([[0.545, 0.55], [0.61, 0.46], [0.66, 0.62]], 'seam', sw);
    // galones lima apuntando a la proa y rejillas negras en el morro gris
    for (const [t0, k] of [[0.902, 1], [0.928, 0.8]]) {
      poly([[t0, 0.9 * k], [t0 + 0.022, 0.06], [t0 + 0.034, 0.06], [t0 + 0.012, 0.9 * k]], 'accent');
    }
    for (let i = 0; i < 2; i++) {
      const t0 = 0.958 + i * 0.016;
      poly([[t0, 0.3], [t0 + 0.012, 0.3], [t0 + 0.012, 0.78], [t0, 0.78]], 'grille');
    }
    // junta de la guantera del capó
    line([[0.7, 0.04], [0.7, 0.24], [0.88, 0.22], [0.89, 0.04]], 'seam', sw * 0.7, 0.7);
    g.restore();
  }

  // ---------- uso: arañazos finos en el casco y polvo en la cubierta ----------
  const R = rng(97);
  for (let row = 0; row < 3; row++) {
    const { y0 } = band(row);
    for (let i = 0; i < 70; i++) {
      const x = R() * W, y = y0 + R() * RH, L = (4 + R() * 26) * (W / 1024), a = (R() - 0.5) * 0.5;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L);
      g.strokeStyle = albedo ? 'rgba(170,176,184,0.10)' : 'rgba(60,170,0,0.5)';
      g.lineWidth = Math.max(1, W / 2048); g.stroke();
    }
  }
}

// Alfombrilla antideslizante de los reposapiés (surcos en diamante).
let matTex = null;
export function makeMatTexture() {
  if (matTex) return matTex;
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  // espuma gris clara con surcos en diamante (como las alfombrillas de las motos de carreras)
  g.fillStyle = '#9ea4ab'; g.fillRect(0, 0, S, S);
  g.strokeStyle = '#6c727a'; g.lineWidth = 6;
  for (let i = -S; i < 2 * S; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + S, S); g.stroke();
    g.beginPath(); g.moveTo(i, S); g.lineTo(i + S, 0); g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,0.22)'; g.lineWidth = 2;
  for (let i = -S; i < 2 * S; i += 32) {
    g.beginPath(); g.moveTo(i + 4, 0); g.lineTo(i + S + 4, S); g.stroke();
  }
  // suciedad suave
  for (let i = 0; i < 160; i++) {
    const x = (i * 97) % S, y = (i * 61 + (i * i) % 37) % S;
    g.fillStyle = 'rgba(40,44,50,0.05)';
    g.beginPath(); g.arc(x, y, 6 + (i % 9), 0, Math.PI * 2); g.fill();
  }
  matTex = new THREE.CanvasTexture(cv);
  matTex.wrapS = matTex.wrapT = THREE.RepeatWrapping;
  matTex.colorSpace = THREE.SRGBColorSpace;
  matTex.anisotropy = 4;
  return matTex;
}

// Tapiceria del asiento: vinilo gris oscuro con paneles laterales gris claro, costuras y
// base negra. Dos franjas (mitad derecha arriba, izquierda abajo); en cada una
// v: 0 = centro superior .. 1 = base, u: 0 = popa .. 1 = frente (izq. invertida).
export function makeSeatTexture(accentHex, W = 512) {
  const H = W / 2;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  for (const right of [true, false]) {
    const y0 = right ? 0 : H / 2, RH = H / 2;
    const Y = (v) => y0 + v * RH;
    const X = (u) => (right ? u : 1 - u) * W;
    g.fillStyle = '#3b3e44'; g.fillRect(0, y0, W, RH);
    // pliegues del acolchado
    for (let u = 0.12; u < 0.86; u += 0.045) {
      const x = X(u);
      const grd = g.createLinearGradient(x - 6, 0, x + 6, 0);
      grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.5, 'rgba(0,0,0,0.4)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(x - 6, Y(0), 12, RH * 0.3);
    }
    // panel lateral gris claro que baja en diagonal hacia el frente y joroba trasera blanca
    g.fillStyle = '#aab0b7';
    g.beginPath();
    g.moveTo(X(0), Y(0.42)); g.lineTo(X(0.55), Y(0.4)); g.lineTo(X(0.75), Y(0.55)); g.lineTo(X(1), Y(0.58));
    g.lineTo(X(1), Y(0.86)); g.lineTo(X(0), Y(0.86)); g.closePath(); g.fill();
    g.fillStyle = '#c9cdd2';
    g.beginPath();
    g.moveTo(X(0.0), Y(0.0)); g.lineTo(X(0.2), Y(0.0)); g.lineTo(X(0.16), Y(0.42)); g.lineTo(X(0.0), Y(0.42)); g.closePath(); g.fill();
    // ribete del color de acento y base negra
    g.fillStyle = hex(accentHex); g.fillRect(0, Y(0.86), W, RH * 0.025);
    g.fillStyle = '#121316'; g.fillRect(0, Y(0.885), W, RH * 0.115);
    g.strokeStyle = 'rgba(235,238,242,0.55)'; g.lineWidth = 1; g.setLineDash([5, 4]);
    for (const v of [0.38, 0.83]) { g.beginPath(); g.moveTo(0, Y(v)); g.lineTo(W, Y(v)); g.stroke(); }
    g.setLineDash([]);
    g.font = `italic 900 ${Math.round(RH * 0.12)}px "Saira", Arial, sans-serif`;
    g.fillStyle = '#2b2e33'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('OLA TURBO', X(0.42), Y(0.66));
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Goma estriada de los puños.
let gripTex = null;
export function makeGripTexture() {
  if (gripTex) return gripTex;
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 64;
  const g = cv.getContext('2d');
  g.fillStyle = '#16171a'; g.fillRect(0, 0, 128, 64);
  for (let x = 0; x < 128; x += 8) {
    g.fillStyle = '#26282d'; g.fillRect(x, 0, 4, 64);
  }
  for (let y = 0; y < 64; y += 16) { g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, y, 128, 3); }
  gripTex = new THREE.CanvasTexture(cv);
  gripTex.wrapS = gripTex.wrapT = THREE.RepeatWrapping;
  gripTex.colorSpace = THREE.SRGBColorSpace;
  return gripTex;
}

// Grano fino de plastico inyectado (variacion suave de tono) para defensas y consola.
let grainTex = null;
export function makeGrainTexture() {
  if (grainTex) return grainTex;
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const img = g.createImageData(S, S);
  const R = rng(5);
  for (let i = 0; i < S * S; i++) {
    const v = 232 + Math.floor(R() * 23);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  grainTex = new THREE.CanvasTexture(cv);
  grainTex.wrapS = grainTex.wrapT = THREE.RepeatWrapping;
  grainTex.colorSpace = THREE.SRGBColorSpace;
  return grainTex;
}
