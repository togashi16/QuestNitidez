// Decoracion (livery) de cada moto pintada en canvas. El atlas tiene tres franjas:
// costado derecho, costado izquierdo y cubierta/capó (proyeccion desde arriba).
// Costados: u = t (popa->proa) a la derecha y 1-t a la izquierda, v = 0 borda .. 1 pantoque.
// Cubierta: u = t, v = |x| / semimanga (0 eje .. 1 borda).
import * as THREE from 'three';

const hex = (c) => '#' + c.toString(16).padStart(6, '0');
function shade(c, k) {
  const r = Math.min(255, Math.max(0, ((c >> 16) & 255) * k)), g = Math.min(255, Math.max(0, ((c >> 8) & 255) * k)), b = Math.min(255, Math.max(0, (c & 255) * k));
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

export function makeLiveryTexture(o, W = 1024) {
  const H = W / 2, RH = H / 3;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const body = hex(o.body), stripe = hex(o.stripe), side = hex(o.side);
  g.fillStyle = body;
  g.fillRect(0, 0, W, H);

  // ---------- costados ----------
  for (const right of [true, false]) {
    const y0 = right ? 0 : RH;
    g.save();
    g.beginPath(); g.rect(0, y0, W, RH); g.clip();
    // X(t): posicion horizontal de un punto a lo largo de la eslora
    const X = (t) => (right ? t : 1 - t) * W;
    const Y = (v) => y0 + v * RH;
    const poly = (pts, fill) => {
      g.beginPath();
      pts.forEach(([t, v], i) => (i ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v))));
      g.closePath(); g.fillStyle = fill; g.fill();
    };
    // degradado sutil de luz en la pintura
    const grd = g.createLinearGradient(0, Y(0), 0, Y(1));
    grd.addColorStop(0, 'rgba(255,255,255,0.0)');
    grd.addColorStop(1, 'rgba(0,0,0,0.10)');
    g.fillStyle = grd; g.fillRect(0, y0, W, RH);
    // banda oscura inferior que sube en cuña hacia la proa
    poly([[-0.02, 0.48], [0.34, 0.5], [0.62, 0.28], [0.8, 0.12], [0.93, 0.1], [1.02, 0.32], [1.02, 1.1], [-0.02, 1.1]], side);
    // franja de color en diagonal y filete fino
    poly([[-0.02, 0.36], [0.3, 0.38], [0.58, 0.16], [0.74, 0.02], [0.84, -0.05], [0.9, -0.05], [0.66, 0.2], [0.38, 0.46], [-0.02, 0.46]], stripe);
    poly([[-0.02, 0.29], [0.28, 0.31], [0.52, 0.12], [0.62, 0.03], [0.65, 0.03], [0.55, 0.14], [0.3, 0.335], [-0.02, 0.33]], stripe);
    // lineas de velocidad en la banda oscura
    g.globalAlpha = 0.9;
    for (let i = 0; i < 3; i++) poly([[0.66 + i * 0.05, 0.42], [0.74 + i * 0.05, 0.3], [0.755 + i * 0.05, 0.3], [0.675 + i * 0.05, 0.42]], stripe);
    g.globalAlpha = 1;
    // filete de linea de flotacion
    g.fillStyle = shade(o.stripe, 0.9);
    g.fillRect(0, Y(0.9), W, RH * 0.025);
    // numero de carrera en placa
    const tn = 0.2, pw = W * 0.105, ph = RH * 0.34;
    const px = X(tn) - pw / 2, py = Y(0.06);
    g.fillStyle = '#ffffff';
    roundRect(g, px, py, pw, ph, ph * 0.18); g.fill();
    g.lineWidth = RH * 0.018; g.strokeStyle = side; roundRect(g, px, py, pw, ph, ph * 0.18); g.stroke();
    g.fillStyle = '#111317';
    g.font = `italic 900 ${Math.round(ph * 0.86)}px "Saira", Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(o.number || '07', px + pw / 2, py + ph * 0.54);
    // marca ficticia
    g.font = `italic 900 ${Math.round(RH * 0.2)}px "Saira", Arial, sans-serif`;
    g.textAlign = 'center';
    const bx = X(0.46);
    g.fillStyle = '#ffffff';
    g.lineWidth = RH * 0.03; g.strokeStyle = side;
    g.strokeText('OLA TURBO', bx, Y(0.69));
    g.fillText('OLA TURBO', bx, Y(0.69));
    g.font = `800 ${Math.round(RH * 0.085)}px "Saira", Arial, sans-serif`;
    g.fillStyle = stripe;
    g.fillText('SUPERCHARGED  ·  310', bx, Y(0.82));
    // pegatinas pequeñas cerca de la popa
    g.font = `italic 800 ${Math.round(RH * 0.075)}px "Saira", Arial, sans-serif`;
    g.fillStyle = '#ffffff';
    g.fillText('AQUA·RACE', X(0.09), Y(0.72));
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillText('MAREA', X(0.09), Y(0.84));
    g.restore();
  }

  // ---------- cubierta y capó ----------
  {
    const y0 = 2 * RH;
    const X = (t) => t * W, Y = (v) => y0 + v * RH;
    const poly = (pts, fill) => {
      g.beginPath();
      pts.forEach(([t, v], i) => (i ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v))));
      g.closePath(); g.fillStyle = fill; g.fill();
    };
    // borda superior en el color oscuro
    poly([[0, 0.9], [1, 0.9], [1, 1.02], [0, 1.02]], side);
    if (o.deck !== undefined) {
      // moto del jugador (como la imagen): capó y consola azul marino con el centro de carbono,
      // filetes cian y bordes blancos
      const navy = hex(o.deck);
      poly([[0.46, 0], [1.01, 0], [1.01, 0.7], [0.93, 0.8], [0.7, 0.84], [0.52, 0.8], [0.46, 0.62]], navy);
      const pat = g.createPattern(carbonTile(Math.max(3, Math.round(W / 512))), 'repeat');
      poly([[0.49, 0], [1.01, 0], [1.01, 0.22], [0.9, 0.27], [0.68, 0.3], [0.54, 0.28], [0.49, 0.2]], pat);
      g.strokeStyle = '#3fd6ff'; g.lineWidth = RH * 0.012;
      const line = (pts) => { g.beginPath(); pts.forEach(([u, v], i) => (i ? g.lineTo(X(u), Y(v)) : g.moveTo(X(u), Y(v)))); g.stroke(); };
      line([[0.49, 0.2], [0.54, 0.28], [0.68, 0.3], [0.9, 0.27], [1.01, 0.22]]);
      line([[0.46, 0.62], [0.52, 0.8], [0.7, 0.84], [0.93, 0.8], [1.01, 0.7]]);
      g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = RH * 0.008;
      line([[0.5, 0.86], [0.7, 0.9], [0.93, 0.86]]);
    } else {
      // franjas centrales del capó
      poly([[0.6, 0], [0.995, 0], [0.995, 0.1], [0.64, 0.1]], stripe);
      poly([[0.62, 0.15], [0.98, 0.15], [0.98, 0.185], [0.65, 0.185]], stripe);
    }
    // junta del capó (portón de la guantera)
    g.strokeStyle = 'rgba(10,12,16,0.75)'; g.lineWidth = RH * 0.012;
    g.beginPath();
    g.moveTo(X(0.66), Y(0.3)); g.lineTo(X(0.66), Y(0.52));
    g.quadraticCurveTo(X(0.67), Y(0.72), X(0.72), Y(0.74));
    g.lineTo(X(0.9), Y(0.7)); g.quadraticCurveTo(X(0.95), Y(0.62), X(0.955), Y(0.3));
    g.stroke();
    // tomas de aire laterales
    g.fillStyle = '#0b0c0f';
    for (let i = 0; i < 4; i++) {
      const t0 = 0.69 + i * 0.022;
      poly([[t0, 0.56], [t0 + 0.012, 0.56], [t0 + 0.02, 0.68], [t0 + 0.008, 0.68]], '#0b0c0f');
    }
    // faros ahumados en la proa con tira LED
    poly([[0.86, 0.36], [0.95, 0.26], [0.975, 0.4], [0.95, 0.62], [0.88, 0.66]], '#16181d');
    poly([[0.87, 0.6], [0.94, 0.56], [0.95, 0.6], [0.88, 0.64]], o.deck !== undefined ? '#3fd6ff' : stripe);
    // la consola bajo el asiento y la popa
    poly([[0, 0], [0.05, 0], [0.05, 0.92], [0, 0.92]], shade(o.body, 0.92));
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

// baldosa de fibra de carbono en sarga para pintar zonas del canvas
function carbonTile(tow = 4) {
  const n = 8, S = n * tow;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#0c0d10';
  g.fillRect(0, 0, S, S);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const warp = ((i + j) & 3) < 2;
    const x = i * tow, y = j * tow;
    const grd = warp ? g.createLinearGradient(x, 0, x + tow, 0) : g.createLinearGradient(0, y, 0, y + tow);
    grd.addColorStop(0, '#111317'); grd.addColorStop(0.55, '#3a3f48'); grd.addColorStop(1, '#101215');
    g.fillStyle = grd;
    g.fillRect(x, y, tow, tow);
  }
  return c;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

// Alfombrilla antideslizante de los reposapiés (surcos en diamante).
let matTex = null;
export function makeMatTexture() {
  if (matTex) return matTex;
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.fillStyle = '#1b1d22'; g.fillRect(0, 0, S, S);
  g.strokeStyle = '#0c0d10'; g.lineWidth = 5;
  for (let i = -S; i < 2 * S; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + S, S); g.stroke();
    g.beginPath(); g.moveTo(i, S); g.lineTo(i + S, 0); g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,0.05)'; g.lineWidth = 1.5;
  for (let i = -S; i < 2 * S; i += 32) {
    g.beginPath(); g.moveTo(i + 3, 0); g.lineTo(i + S + 3, S); g.stroke();
  }
  matTex = new THREE.CanvasTexture(cv);
  matTex.wrapS = matTex.wrapT = THREE.RepeatWrapping;
  matTex.colorSpace = THREE.SRGBColorSpace;
  matTex.anisotropy = 4;
  return matTex;
}

// Tapiceria del asiento: vinilo negro con paneles laterales de color y costuras.
export function makeSeatTexture(stripeHex, W = 512) {
  const H = W / 2;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  // dos franjas (mitad derecha arriba, izquierda abajo); en cada una
  // v: 0 = centro superior .. 1 = base, u: 0 = popa .. 1 = frente (izq. invertida)
  for (const right of [true, false]) {
    const y0 = right ? 0 : H / 2, RH = H / 2;
    const Y = (v) => y0 + v * RH;
    g.fillStyle = '#17181c'; g.fillRect(0, y0, W, RH);
    for (let x = W * 0.12; x < W * 0.86; x += W * 0.045) {
      const grd = g.createLinearGradient(x - 6, 0, x + 6, 0);
      grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.5, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(x - 6, Y(0), 12, RH * 0.42);
    }
    g.fillStyle = hex(stripeHex); g.fillRect(0, Y(0.56), W, RH * 0.3);
    g.fillStyle = '#e8ebf0'; g.fillRect(0, Y(0.535), W, RH * 0.025);
    g.fillStyle = '#0d0e11'; g.fillRect(0, Y(0.86), W, RH * 0.14);
    g.strokeStyle = 'rgba(200,205,215,0.55)'; g.lineWidth = 1; g.setLineDash([5, 4]);
    for (const v of [0.44, 0.6, 0.83]) { g.beginPath(); g.moveTo(0, Y(v)); g.lineTo(W, Y(v)); g.stroke(); }
    g.setLineDash([]);
    g.font = `italic 900 ${Math.round(RH * 0.17)}px "Saira", Arial, sans-serif`;
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('OLA TURBO', W * (right ? 0.25 : 0.75), Y(0.715));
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
