/*
 * Genera las imágenes de prueba de una persona (maniquí con ropa) cuya forma se
 * conoce con exactitud: brazos pegados al cuerpo de hombro a mano, piernas
 * juntas arriba. Sirve para medir la separación de brazos y piernas.
 *
 * Uso:  node imagen3d/herramientas/generar_humano.js [carpeta_salida]
 * Escribe humano_{frente,atras,derecha,izquierda}.png y humano_esqueleto.json
 * (articulaciones en cm y en píxeles de cada vista).
 * Unidades: cm. Z arriba, la persona mira hacia -Y (igual que el pingüino).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

/* ---------------- piezas (funciones de distancia) ---------------- */

function elipsoide(c, r) {
  return (x, y, z) => {
    const qx = (x - c[0]) / r[0], qy = (y - c[1]) / r[1], qz = (z - c[2]) / r[2];
    const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
    const k1 = Math.sqrt((qx / r[0]) ** 2 + (qy / r[1]) ** 2 + (qz / r[2]) ** 2);
    return k0 * (k0 - 1) / Math.max(k1, 1e-9);
  };
}

/** Cono redondeado entre a (radio r1) y b (radio r2). */
function conoRedondo(a, b, r1, r2) {
  const ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2;
  const rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
  return (x, y, z) => {
    const pa0 = x - a[0], pa1 = y - a[1], pa2 = z - a[2];
    const yy = pa0 * ba[0] + pa1 * ba[1] + pa2 * ba[2];
    const zz = yy - l2;
    const q0 = pa0 * l2 - ba[0] * yy, q1 = pa1 * l2 - ba[1] * yy, q2 = pa2 * l2 - ba[2] * yy;
    const x2 = q0 * q0 + q1 * q1 + q2 * q2;
    const y2 = yy * yy * l2, z2 = zz * zz * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
  };
}

function uSuave(a, b, k) {
  const h = Math.max(0, Math.min(1, 0.5 + 0.5 * (b - a) / k));
  return b * (1 - h) + a * h - k * h * (1 - h);
}

/**
 * Figura con brazos «pegados» (de hombro a mano contra el cuerpo) o en pose
 * «A» (abiertos 35°), y piernas «separadas» o «juntas» (rodillas y pies tocándose).
 */
function figura({ brazos = 'pegados', piernas = 'separadas' } = {}) {
  // Articulaciones (cm). «Izq»/«Der» son los lados de la persona: su izquierda es +X.
  const ART = {};
  for (const [lado, s] of [['Izq', 1], ['Der', -1]]) {
    ART['hombro' + lado] = [18.0 * s, 0.8, 137.5];
    if (brazos === 'A') {
      const ang = 35 * Math.PI / 180, sn = Math.sin(ang), cs = Math.cos(ang);
      ART['codo' + lado] = [(18 + 26.5 * sn) * s, 1.8, 137.5 - 26.5 * cs];
      ART['muneca' + lado] = [(18 + 50.5 * sn) * s, -0.5, 137.5 - 50.5 * cs];
      ART['mano' + lado] = [(18 + 66.1 * sn) * s, -0.8, 137.5 - 66.1 * cs];
    } else {
      ART['codo' + lado] = [17.0 * s, 1.8, 111];
      ART['muneca' + lado] = [17.8 * s, -0.5, 87];
      ART['mano' + lado] = [17.9 * s, -0.8, 71.4];
    }
    const junt = piernas === 'juntas';
    ART['cadera' + lado] = [(junt ? 7.6 : 8.8) * s, 0.8, 93];
    ART['rodilla' + lado] = [(junt ? 5.3 : 8.4) * s, 0.8, 52];
    ART['tobillo' + lado] = [(junt ? 3.7 : 8.0) * s, 1.5, 9];
    ART['talon' + lado] = [(junt ? 3.7 : 8.0) * s, 3.0, 3.7];
    ART['pie' + lado] = [(junt ? 4.3 : 8.4) * s, -12.5, 2.7];
  }
  ART.nariz = [0, -10.4, 157.5];
  ART.ojoIzq = [3.1, -7.6, 160.5];
  ART.ojoDer = [-3.1, -7.6, 160.5];
  ART.orejaIzq = [7.8, 0, 158.5];
  ART.orejaDer = [-7.8, 0, 158.5];

  const cabeza = elipsoide([0, -0.5, 159], [7.8, 9.2, 11]);
  const nariz = elipsoide([0, -9.3, 157.5], [1.3, 1.7, 2.3]);
  const orejas = [1, -1].map(s => elipsoide([7.6 * s, 0, 158.5], [1.3, 2.3, 3.1]));
  const cuello = conoRedondo([0, 0.5, 142], [0, 0.5, 151], 5.6, 5.0);
  const pecho = elipsoide([0, 0.5, 127], [15.5, 10.5, 16]);
  const hombros = conoRedondo([-14.5, 0.8, 137.5], [14.5, 0.8, 137.5], 6.2, 6.2);
  const cintura = elipsoide([0, 0.5, 108], [13.5, 9.5, 11]);
  const pelvis = elipsoide([0, 0.8, 94], [16.5, 10.5, 11]);
  const brz = ['Izq', 'Der'].map(l => {
    const s = l === 'Izq' ? 1 : -1;
    return {
      sup: conoRedondo(ART['hombro' + l], ART['codo' + l], 5.2, 3.9),
      ant: conoRedondo(ART['codo' + l], ART['muneca' + l], 3.9, 2.8),
      mano: brazos === 'A' ? conoRedondo(ART['muneca' + l], ART['mano' + l], 2.6, 1.8) : elipsoide([17.9 * s, -0.8, 79], [2.0, 4.3, 7.8]),
    };
  });
  const pns = ['Izq', 'Der'].map(l => ({
    muslo: conoRedondo(ART['cadera' + l], ART['rodilla' + l], 8.4, 5.6),
    pierna: conoRedondo(ART['rodilla' + l], ART['tobillo' + l], 5.4, 3.6),
    pie: conoRedondo(ART['talon' + l], ART['pie' + l], 3.6, 2.7),
  }));

  /** Distancia de cada grupo de piezas (para el color). */
  function partes(x, y, z) {
    let tronco = uSuave(pecho(x, y, z), cintura(x, y, z), 5);
    tronco = uSuave(tronco, pelvis(x, y, z), 5);
    tronco = uSuave(tronco, hombros(x, y, z), 4);
    let cab = uSuave(cabeza(x, y, z), nariz(x, y, z), 0.8);
    cab = Math.min(cab, orejas[0](x, y, z), orejas[1](x, y, z));
    const cue = cuello(x, y, z);
    cab = uSuave(cab, cue, 2.5);
    tronco = uSuave(tronco, cue, 3);
    const br = brz.map(b => uSuave(uSuave(b.sup(x, y, z), b.ant(x, y, z), 1.2), b.mano(x, y, z), 1.2));
    const pi = pns.map(p => uSuave(uSuave(p.muslo(x, y, z), p.pierna(x, y, z), 1.5), p.pie(x, y, z), 1.5));
    // las piernas nacen de la pelvis (unión suave); los brazos solo se apoyan
    tronco = uSuave(tronco, Math.min(pi[0], pi[1]), 2.5);
    return { cabeza: cab, tronco, brazoIzq: br[0], brazoDer: br[1] };
  }

  function sdf(x, y, z) {
    const p = partes(x, y, z);
    return Math.min(p.cabeza, p.tronco, p.brazoIzq, p.brazoDer);
  }
  const ancho = brazos === 'A' ? 62 : 26;
  return { ART, partes, sdf, caja: { min: [-ancho, -17, -1], max: [ancho, 15, 172] } };
}

/* ---------------- color ---------------- */
const PIEL = [0.86, 0.66, 0.53], CAMISA = [0.20, 0.42, 0.68], PANTALON = [0.24, 0.24, 0.29];
const ZAPATO = [0.50, 0.28, 0.14], PELO = [0.18, 0.12, 0.08], NEGRO = [0.06, 0.06, 0.07];
const BLANCO = [0.95, 0.95, 0.93], LABIO = [0.66, 0.30, 0.28];

function color(F, x, y, z) {
  const p = F.partes(x, y, z);
  let cual = 'cabeza', m = p.cabeza;
  for (const k of ['tronco', 'brazoIzq', 'brazoDer']) if (p[k] < m) { m = p[k]; cual = k; }
  if (cual === 'cabeza') {
    if (z < 151.5) return PIEL; // cuello
    const ax = Math.abs(x);
    if (y > -1.5 || z > 166.5 || (z > 163.5 && y > -6)) return PELO;
    if (y < -5.5) {
      const dz = z - 160.5, dx = ax - 3.1;
      if (dx * dx + dz * dz < 0.55 * 0.55) return NEGRO;
      if ((dx / 1.35) ** 2 + (dz / 0.75) ** 2 < 1) return BLANCO;
      if (Math.abs(z - 163.4) < 0.38 && ax > 1.5 && ax < 4.7) return PELO;
      if (Math.abs(z - 153) < 0.45 && ax < 2.3) return LABIO;
    }
    return PIEL;
  }
  if (cual === 'tronco') {
    if (z < 8.5) return ZAPATO;
    if (z < 99.5) return PANTALON;
    if (z < 101.5) return NEGRO; // cinturón
    if (z > 143) return PIEL;
    return CAMISA;
  }
  // brazos: manga corta
  return z > 121 ? CAMISA : PIEL;
}

/* ---------------- render ortográfico ---------------- */
const VISTAS = {
  frente: { adelante: [0, 1, 0], der: [1, 0, 0], arr: [0, 0, 1] },
  atras: { adelante: [0, -1, 0], der: [-1, 0, 0], arr: [0, 0, 1] },
  derecha: { adelante: [1, 0, 0], der: [0, -1, 0], arr: [0, 0, 1] },
  izquierda: { adelante: [-1, 0, 0], der: [0, 1, 0], arr: [0, 0, 1] },
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function rayoCaja(CAJA, o, d) {
  let t0 = -1e9, t1 = 1e9;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-12) { if (o[k] < CAJA.min[k] || o[k] > CAJA.max[k]) return null; continue; }
    let a = (CAJA.min[k] - o[k]) / d[k], b = (CAJA.max[k] - o[k]) / d[k];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
  }
  return t1 > t0 ? [t0, t1] : null;
}

function render(F, vista, ancho, alto, pxcm, centro, ss = 2) {
  const sdf = F.sdf;
  const { adelante, der, arr } = VISTAS[vista];
  const out = new Uint8Array(ancho * alto * 3);
  const luz = [0, 1, 2].map(k => -adelante[k] * 0.75 + arr[k] * 0.5 - der[k] * 0.45);
  const nl = Math.hypot(...luz); for (let k = 0; k < 3; k++) luz[k] /= nl;
  const e = 0.02;
  for (let py = 0; py < alto; py++) {
    for (let px = 0; px < ancho; px++) {
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const a = (px + (sx + 0.5) / ss - ancho / 2) / pxcm;
        const bb = (alto / 2 - (py + (sy + 0.5) / ss)) / pxcm;
        const o = [0, 1, 2].map(k => centro[k] + a * der[k] + bb * arr[k] - 200 * adelante[k]);
        const seg = rayoCaja(F.caja, o, adelante);
        let golpe = false, t = 0;
        if (seg) {
          t = Math.max(0, seg[0]);
          for (let it = 0; it < 220 && t < seg[1]; it++) {
            const d = sdf(o[0] + t * adelante[0], o[1] + t * adelante[1], o[2] + t * adelante[2]);
            if (d < 1e-3) { golpe = true; break; }
            t += Math.max(d * 0.9, 1e-3);
          }
        }
        if (!golpe) { r += 1; g += 1; b += 1; continue; }
        const p = [o[0] + t * adelante[0], o[1] + t * adelante[1], o[2] + t * adelante[2]];
        const n = [
          sdf(p[0] + e, p[1], p[2]) - sdf(p[0] - e, p[1], p[2]),
          sdf(p[0], p[1] + e, p[2]) - sdf(p[0], p[1] - e, p[2]),
          sdf(p[0], p[1], p[2] + e) - sdf(p[0], p[1], p[2] - e),
        ];
        const nn = Math.hypot(...n) || 1; for (let k = 0; k < 3; k++) n[k] /= nn;
        const lam = Math.max(0, dot(n, luz));
        const borde = 1 - Math.max(0, Math.min(1, -dot(n, adelante)));
        // oclusión ambiental sencilla: oscurece los pliegues (axila, entre brazo y cuerpo)
        let ao = 0;
        for (const [d, w] of [[0.8, 0.5], [1.8, 0.3], [3.5, 0.2]]) {
          const s = sdf(p[0] + n[0] * d, p[1] + n[1] * d, p[2] + n[2] * d);
          ao += w * Math.max(0, (d - s) / d);
        }
        const sombra = (0.42 + 0.58 * lam - 0.12 * borde ** 3) * (1 - 0.55 * ao);
        const c = color(F, p[0], p[1], p[2]);
        r += c[0] * sombra; g += c[1] * sombra; b += c[2] * sombra;
      }
      const k = (py * ancho + px) * 3, q = ss * ss;
      out[k] = Math.round(Math.min(1, r / q) * 255);
      out[k + 1] = Math.round(Math.min(1, g / q) * 255);
      out[k + 2] = Math.round(Math.min(1, b / q) * 255);
    }
  }
  return { w: ancho, h: alto, rgb: out };
}

/** Proyección de un punto 3D a píxeles de la vista. */
function aPixel(vista, conf, p) {
  const [ancho, alto, pxcm, c] = conf;
  const { der, arr } = VISTAS[vista];
  const q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  return [ancho / 2 + dot(q, der) * pxcm, alto / 2 - dot(q, arr) * pxcm];
}

/* ---------------- PNG ---------------- */
const TABLA = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc(buf) { let c = 0xffffffff; for (const b of buf) c = TABLA[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function trozo(tipo, datos) {
  const len = Buffer.alloc(4); len.writeUInt32BE(datos.length);
  const td = Buffer.concat([Buffer.from(tipo, 'ascii'), datos]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
function png({ w, h, rgb }) {
  const filas = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (w * 3 + 1);
    filas[o] = 1; // filtro «sub»
    for (let i = 0; i < w * 3; i++) {
      const v = rgb[y * w * 3 + i], izq = i >= 3 ? rgb[y * w * 3 + i - 3] : 0;
      filas[o + 1 + i] = (v - izq) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), trozo('IHDR', ihdr),
    trozo('IDAT', zlib.deflateSync(filas, { level: 9 })), trozo('IEND', Buffer.alloc(0))]);
}

// Cada vista a escala y encuadre distintos a propósito.
const CENTRO = [0, 0, 85];
const CONF = {
  frente: [560, 900, 4.9, CENTRO],
  atras: [540, 880, 4.7, [0.8, 0, 86]],
  derecha: [420, 860, 4.6, [0, -0.5, 84]],
  izquierda: [440, 900, 4.85, CENTRO],
};

/** Renderiza las cuatro vistas de una figura; devuelve imágenes RGBA y el esqueleto exacto en píxeles. */
function vistasDe(F, escala = 1) {
  const imgs = {}, esqueleto = { cm: F.ART, vistas: {} };
  for (const [vista, c] of Object.entries(CONF)) {
    const conf = [Math.round(c[0] * escala), Math.round(c[1] * escala), c[2] * escala, c[3]];
    const im = render(F, vista, conf[0], conf[1], conf[2], conf[3]);
    imgs[vista] = im;
    esqueleto.vistas[vista] = Object.fromEntries(Object.entries(F.ART).map(([k, p]) => [k, aPixel(vista, conf, p).map(v => +v.toFixed(2))]));
  }
  return { imgs, esqueleto };
}

/** RGB → {w, h, data RGBA} como en el navegador. */
function aRGBA(im) {
  const data = new Uint8ClampedArray(im.w * im.h * 4);
  for (let i = 0; i < im.w * im.h; i++) { data[4 * i] = im.rgb[3 * i]; data[4 * i + 1] = im.rgb[3 * i + 1]; data[4 * i + 2] = im.rgb[3 * i + 2]; data[4 * i + 3] = 255; }
  return { w: im.w, h: im.h, data };
}

function main() {
  const salida = process.argv[2] || path.join(__dirname, '..', 'ejemplo');
  fs.mkdirSync(salida, { recursive: true });
  const t0 = Date.now();
  const { imgs, esqueleto } = vistasDe(figura());
  for (const [vista, im] of Object.entries(imgs)) fs.writeFileSync(path.join(salida, `humano_${vista}.png`), png(im));
  fs.writeFileSync(path.join(salida, 'humano_esqueleto.json'), JSON.stringify(esqueleto));
  console.log('ok', Object.keys(imgs).join(', '), Date.now() - t0, 'ms');
}

module.exports = { figura, vistasDe, aRGBA, CONF, VISTAS, aPixel, png };
if (require.main === module) main();
