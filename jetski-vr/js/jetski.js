// Moto de agua de carreras supercargada: casco en V profunda negro brillante con pantoques,
// defensa gris gruesa en la borda, capó facetado de pintura metalica, consola y espejos
// grises angulosos, reposapiés con alfombrilla clara, asiento escalonado bicolor, asa
// trasera, patines laterales con respiraderos, tobera, placa de planeo y pantalla TFT.
// Materiales PBR por zonas (barniz, rugosidad y metal pintados en un mapa) que reflejan
// el entorno real capturado en un cubo dinamico.
import * as THREE from 'three';
import { mergeGeometries, mat, smoothstep, lerp } from './util.js';
import { makeDashScreen, makeCarbonSet } from './textures.js';
import { makeLivery, makeMatTexture, makeSeatTexture, makeGripTexture, makeGrainTexture } from './livery.js';

const DECK = 0.5;
export const GRIP_Y = 1.03, GRIP_Z = -0.36, GRIP_X = 0.345;
export const EYE = new THREE.Vector3(0, 1.66, 0.2);

const Z0 = 1.55, LEN = 3.35;
const zAt = (t) => Z0 - t * LEN;
const halfW = (t) => 0.6 * (t < 0.6 ? 0.935 + 0.065 * Math.sin((t / 0.6) * Math.PI * 0.5) : Math.pow(Math.cos(((t - 0.6) / 0.4) * Math.PI * 0.5), 0.6)) + 0.014;
const keelY = (t) => -0.22 + 0.47 * Math.pow(smoothstep(0.52, 1, t), 1.6);
const gunY = (t) => 0.44 + 0.06 * smoothstep(0.12, 0.85, t) + 0.05 * smoothstep(0.88, 1, t);
const chineY = (t) => lerp(keelY(t) + 0.16, gunY(t) - 0.13, smoothstep(0.68, 1.0, t));
const footwell = (t) => smoothstep(0.015, 0.06, t) * (1 - smoothstep(0.54, 0.62, t));
function deckTop(t) {
  let y = lerp(gunY(t) - 0.03, 0.62, smoothstep(0.03, 0.1, t));
  y = lerp(y, 0.84, smoothstep(0.48, 0.61, t));
  // capó alto delante del manillar que baja en cuña hasta el morro
  y += 0.06 * smoothstep(0.58, 0.68, t);
  y -= (0.84 + 0.06 - 0.6) * Math.pow(smoothstep(0.7, 1.0, t), 1.35);
  return y;
}
const consoleW = (t, w) => lerp(0.25, w - 0.075, smoothstep(0.5, 0.66, t));

// perfil de media seccion (x >= 0) desde el eje de cubierta hasta la quilla: 16 puntos
// 0-5 cubierta/capó, 6-9 defensa de la borda, 9-12 costado, 12-15 fondo en V
const NP = 16;
// capó facetado: fraccion de altura entre la borda y el lomo en cada punto
const HOOD = [1, 0.985, 0.9, 0.66, 0.3, 0];
function profile(t) {
  const w = halfW(t), top = deckTop(t), gun = gunY(t), keel = keelY(t), chine = chineY(t);
  const fw = footwell(t), xc = consoleW(t, w), floor = gun - 0.13;
  const lipX = Math.max(0.02, w - 0.055), lipY = gun + 0.012;
  const F = [[0, top], [xc * 0.6, top - 0.006], [xc * 0.93, top - 0.03], [xc + 0.014, floor], [w - 0.1, floor], [lipX, lipY]];
  const S = [0, 0.3, 0.55, 0.75, 0.9, 1];
  const Hd = S.map((s, i) => [s * lipX, lipY + (top - lipY) * HOOD[i]]);
  const pts = F.map((f, i) => [lerp(Hd[i][0], f[0], fw), lerp(Hd[i][1], f[1], fw)]);
  const sideTop = gun - 0.1;
  // defensa: sobresale 4 cm con la cara exterior redondeada (menos en la punta de la proa)
  const rw = 0.04 * Math.min(1, w / 0.18);
  pts.push(
    [Math.max(0.01, w - 0.01), gun + 0.006], [w + rw, gun - 0.016], [w + rw * 0.94, gun - 0.074], [w, sideTop],
    [w * 0.985, lerp(sideTop, chine, 0.5)], [w * 0.955, chine + 0.012], [w * 0.92, chine],
    [w * 0.52, keel + (chine - keel) * 0.42], [Math.min(0.045, w * 0.1), keel + 0.01], [0, keel],
  );
  return { pts, w, fw, gun, chine, sideTop };
}
function crease(j, fw) {
  if (j === 3) return true;
  if (j === 1) return fw <= 0.35;
  if (j === 4 || j === 5) return fw > 0.35;
  return j === 6 || j === 9 || j === 12 || j === 15;
}
// material de cada segmento j..j+1
function zoneOf(s, fw) {
  if (s <= 2) return 'top';
  if (s === 3) return fw > 0.5 ? 'mat' : 'top';
  if (s <= 5) return 'top';
  if (s <= 8) return 'trim';
  if (s <= 11) return 'side';
  return 'bottom';
}
const atlasV = (row, v) => 1 - (row + Math.min(0.995, Math.max(0.005, v))) / 3;

function hullGeometries(RN) {
  const rings = [];
  for (let k = 0; k <= RN; k++) {
    // mas anillos hacia la proa, donde la forma cambia rapido
    const u = k / RN;
    const t = u < 0.5 ? u * 1.1 : 0.55 + (u - 0.5) * 0.9;
    const pr = profile(t);
    rings.push({ t, z: zAt(t), ...pr });
  }
  // normales de la rejilla (lado derecho): n = Tperfil x Tlongitudinal
  const P = (k, j) => new THREE.Vector3(rings[k].pts[j][0], rings[k].pts[j][1], rings[k].z);
  const nMinus = [], nPlus = [];
  for (let k = 0; k <= RN; k++) {
    nMinus.push([]); nPlus.push([]);
    const k0 = Math.max(0, k - 1), k1 = Math.min(RN, k + 1);
    for (let j = 0; j < NP; j++) {
      const Tl = P(k1, j).sub(P(k0, j));
      if (Tl.lengthSq() < 1e-10) Tl.set(0, 0, -1);
      let a = null, b = null;
      if (j > 0) a = P(k, j).sub(P(k, j - 1)).cross(Tl).normalize();
      if (j < NP - 1) b = P(k, j + 1).sub(P(k, j)).cross(Tl).normalize();
      if (!a) a = b.clone().setX(-b.x);
      if (!b) b = a.clone().setX(-a.x);
      nMinus[k].push(a); nPlus[k].push(b);
    }
  }
  const normalAt = (k, j, fromSeg) => {
    const fw = rings[k].fw;
    if (j === 0 && !crease(0, fw)) return new THREE.Vector3(0, nPlus[k][0].y, nPlus[k][0].z).normalize();
    if (crease(j, fw)) return (fromSeg === j ? nPlus[k][j] : nMinus[k][j]).clone();
    return nMinus[k][j].clone().add(nPlus[k][j]).normalize();
  };
  const buf = {};
  const B = (z) => (buf[z] || (buf[z] = { p: [], n: [], uv: [] }));
  const uvOf = (zone, k, j, side) => {
    const r = rings[k];
    const [x, y] = r.pts[j];
    if (zone === 'side') {
      const v = (r.sideTop - y) / Math.max(0.01, r.sideTop - r.chine);
      return side > 0 ? [r.t, atlasV(0, v)] : [1 - r.t, atlasV(1, v)];
    }
    if (zone === 'top') return [r.t, atlasV(2, x / r.w)];
    if (zone === 'mat') return [r.z * 2.6, x * side * 2.6];
    return [r.t * 8, j / NP];
  };
  for (const side of [1, -1]) {
    for (let k = 0; k < RN; k++) {
      for (let s = 0; s < NP - 1; s++) {
        const fwMid = (rings[k].fw + rings[k + 1].fw) / 2;
        const zone = zoneOf(s, fwMid);
        const b = B(zone);
        const corner = (kk, jj) => {
          const [x, y] = rings[kk].pts[jj];
          const n = normalAt(kk, jj, s);
          return { p: [x * side, y, rings[kk].z], n: [n.x * side, n.y, n.z], uv: uvOf(zone, kk, jj, side) };
        };
        const A = corner(k, s), Bv = corner(k, s + 1), C = corner(k + 1, s), D = corner(k + 1, s + 1);
        const tris = side > 0 ? [A, Bv, C, Bv, D, C] : [A, C, Bv, Bv, C, D];
        for (const v of tris) { b.p.push(...v.p); b.n.push(...v.n); b.uv.push(...v.uv); }
      }
    }
  }
  // espejo de popa (cierra el anillo 0)
  const r0 = rings[0];
  const outline = [...r0.pts, ...r0.pts.slice(1, -1).reverse().map(([x, y]) => [-x, y])];
  const cy = (r0.pts[0][1] + r0.pts[NP - 1][1]) / 2;
  const tb = B('transom');
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    for (const [x, y] of [[0, cy], [b[0], b[1]], [a[0], a[1]]]) {
      tb.p.push(x, y, r0.z); tb.n.push(0, 0, 1); tb.uv.push(0.01, atlasV(2, 0.5));
    }
  }
  const out = {};
  for (const z in buf) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(buf[z].p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(buf[z].n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(buf[z].uv, 2));
    g.computeBoundingSphere();
    out[z] = g;
  }
  return out;
}

// Asiento tapizado (loft de seccion redondeada)
function seatGeometry() {
  const QN = 40, SN = 9;
  const z0 = 1.2, z1 = -0.1;
  const rows = [];
  for (let k = 0; k <= QN; k++) {
    const q = k / QN;
    const z = lerp(z0, z1, q);
    let ws = 0.245 + 0.03 * Math.sin(Math.PI * Math.min(1, q * 1.3));
    ws *= Math.pow(Math.min(1, q / 0.05), 0.4);
    ws *= 1 - 0.3 * Math.pow(smoothstep(0.78, 1, q), 1.5);
    const top = 0.855 + 0.07 * Math.exp(-Math.pow((q - 0.1) / 0.075, 2)) + 0.018 * smoothstep(0.55, 0.9, q) - 0.14 * Math.pow(1 - Math.min(1, q / 0.05), 2);
    const base = 0.6;
    const pts = [
      [0, top], [ws * 0.45, top - 0.005], [ws * 0.75, top - 0.018], [ws * 0.92, top - 0.045], [ws * 0.99, top - 0.085],
      [ws, top - 0.13], [ws * 0.995, lerp(top - 0.13, base, 0.55)], [ws * 0.98, base + 0.012], [ws * 0.96, base],
    ];
    rows.push({ z, pts, q });
  }
  const pos = [], nor = [], uv = [], idx = [];
  const vid = (side, k, j) => ((side > 0 ? 0 : 1) * (QN + 1) + k) * SN + j;
  for (const side of [1, -1]) {
    for (let k = 0; k <= QN; k++) {
      for (let j = 0; j < SN; j++) {
        const [x, y] = rows[k].pts[j];
        pos.push(x * side, y, rows[k].z);
        // mitad derecha arriba del atlas, izquierda abajo (con u invertida para que el texto se lea)
        const v = j / (SN - 1);
        uv.push(side > 0 ? rows[k].q : 1 - rows[k].q, side > 0 ? 1 - v * 0.5 : 0.5 - v * 0.5);
      }
    }
    for (let k = 0; k < QN; k++) for (let j = 0; j < SN - 1; j++) {
      const A = vid(side, k, j), Bq = vid(side, k, j + 1), C = vid(side, k + 1, j), D = vid(side, k + 1, j + 1);
      if (side > 0) idx.push(A, Bq, C, Bq, D, C); else idx.push(A, C, Bq, Bq, C, D);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // continuidad de normales en la costura central
  const n = g.attributes.normal;
  for (let k = 0; k <= QN; k++) {
    const a = vid(1, k, 0), b = vid(-1, k, 0);
    const ny = (n.getY(a) + n.getY(b)) / 2, nz = (n.getZ(a) + n.getZ(b)) / 2;
    const l = Math.hypot(ny, nz) || 1;
    n.setXYZ(a, 0, ny / l, nz / l); n.setXYZ(b, 0, ny / l, nz / l);
  }
  return g;
}

// Une piezas en una sola geometria (posicion, normal, uv y color opcional).
function mergeUV(items) {
  const pos = [], nor = [], uvs = [], col = [];
  const m3 = new THREE.Matrix3(), v = new THREE.Vector3(), c = new THREE.Color();
  const withColor = items.some((it) => it.color !== undefined);
  for (const it of items) {
    const g = it.geo.index ? it.geo.toNonIndexed() : it.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const Pp = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    const M = it.matrix || null;
    if (M) m3.getNormalMatrix(M);
    c.set(it.color ?? 0xffffff);
    for (let i = 0; i < Pp.count; i++) {
      v.fromBufferAttribute(Pp, i); if (M) v.applyMatrix4(M); pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i); if (M) v.applyMatrix3(m3).normalize(); nor.push(v.x, v.y, v.z);
      if (it.uv) uvs.push(it.uv[0], it.uv[1]);
      else if (U) uvs.push(U.getX(i) * (it.uvs ? it.uvs[0] : 1), U.getY(i) * (it.uvs ? it.uvs[1] : 1));
      else uvs.push(0, 0);
      if (withColor) col.push(c.r, c.g, c.b);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (withColor) out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

// zona lisa del color de la carroceria en el atlas
const BODY_UV = [0.3, atlasV(2, 0.5)];
const tube = (pts, r, seg = 40, rs = 10, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed), seg, r, rs, closed);
const rbox = (w, h, d, r) => {
  // caja redondeada a partir de una esfera deformada
  const g = new THREE.SphereGeometry(1, 16, 12);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const sx = Math.sign(x) * Math.pow(Math.abs(x), 0.35), sy = Math.sign(y) * Math.pow(Math.abs(y), 0.35), sz = Math.sign(z) * Math.pow(Math.abs(z), 0.35);
    p.setXYZ(i, sx * (w / 2 - r) + x * r, sy * (h / 2 - r) + y * r, sz * (d / 2 - r) + z * r);
  }
  g.computeVertexNormals();
  return g;
};
const compose = (...ms) => ms.reduce((a, b) => a.multiply(b), new THREE.Matrix4());

// ---------- manillar de carreras (como la imagen de referencia) ----------
// Carenado de fibra de carbono a lo largo del manillar: seccion superelíptica casi
// cuadrada e inclinada hacia el piloto, mas gruesa en el centro, con una barbilla que baja
// hacia la columna. En el centro sobresale un escudo facetado que envuelve el lomo y la
// cara trasera; a cada lado del escudo corre una ranura con una tira LED que baja recta y
// se cierra hacia el centro abajo.
const PAD_X = 0.2;
const PAD_TILT = 0.32;
const PHI_T = Math.PI * 0.66, PHI_B = -Math.PI * 0.1;
function padSection(x) {
  const c = Math.min(1, Math.abs(x) / PAD_X);
  const k = 1 - smoothstep(0.12, 0.55, c);
  const end = 1 - 0.16 * smoothstep(0.86, 1, c);
  return {
    yc: 0.006 + 0.006 * k - 0.01 * smoothstep(0.55, 1, c), zc: 0.006 + 0.014 * k,
    a: (0.05 + 0.016 * k) * end, b: (0.037 + 0.009 * k) * end,
    chin: 0.03 * Math.pow(1 - smoothstep(0, 0.34, c), 1.5),
  };
}
// semiancho del escudo segun p (0 = arriba delante .. 1 = abajo hacia el piloto)
const shieldW = (p) => (p < 0.42 ? lerp(0.05, 0.062, smoothstep(0, 0.42, p)) : lerp(0.062, 0.024, smoothstep(0.42, 1, p)));
const LED_GAP = 0.0065;
// relieve del escudo y de las ranuras de los LED
function padRelief(x, phi) {
  const p = (PHI_T - phi) / (PHI_T - PHI_B);
  const ep = smoothstep(-0.07, 0, p) * smoothstep(1.07, 1, p);
  if (ep <= 0) return 0;
  const ax = Math.abs(x), w = shieldW(Math.min(1, Math.max(0, p)));
  const inside = smoothstep(w + 0.0028, w - 0.0012, ax) * ep;
  // dos facetas con arista en el eje y un frente que cae hacia la punta inferior
  const h = 0.0095 + 0.0035 * (1 - ax / w) - 0.0045 * smoothstep(0.55, 1, p);
  const groove = Math.exp(-Math.pow((ax - (w + LED_GAP)) / 0.0032, 2)) * ep;
  return inside * h - 0.0028 * groove * (1 - inside);
}
// phi = 0 hacia el piloto (+z), pi/2 arriba, pi adelante, 3pi/2 abajo (antes de inclinar)
const _c = new THREE.Vector3();
function padPoint(x, phi, relief = true, out = new THREE.Vector3()) {
  const s = padSection(x);
  const e = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / 4.4);
  const cs = Math.cos(phi), sn = Math.sin(phi);
  let y = s.b * e(sn);
  let z = s.a * e(cs);
  if (sn < 0) y -= s.chin * Math.pow(-sn, 1.4) * smoothstep(-0.2, 0.6, -cs + 0.4);
  if (relief) {
    const d = padRelief(x, phi);
    if (d) { const l = Math.hypot(y, z) || 1; y += (y / l) * d; z += (z / l) * d; }
  }
  // inclinacion de la seccion: el lomo mira hacia el piloto
  const ct = Math.cos(PAD_TILT), st = Math.sin(PAD_TILT);
  return out.set(x, s.yc + y * ct + z * st, s.zc - y * st + z * ct);
}
function padGeometry(NX, NA) {
  const T = 0.05;
  const pos = [], uv = [], idx = [];
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  for (let i = 0; i <= NX; i++) {
    // mas columnas cerca del escudo para que sus aristas salgan nitidas
    const u = -1 + (2 * i) / NX;
    const x = Math.sign(u) * PAD_X * (0.55 * Math.abs(u) + 0.45 * Math.pow(Math.abs(u), 2.2));
    let arc = 0;
    for (let j = 0; j <= NA; j++) {
      const phi = -Math.PI / 2 + (j / NA) * Math.PI * 2;
      padPoint(x, phi, true, p);
      if (j) arc += p.distanceTo(q);
      q.copy(p);
      pos.push(p.x, p.y, p.z);
      uv.push((x + PAD_X) / T, arc / T);
    }
  }
  for (let i = 0; i < NX; i++) for (let j = 0; j < NA; j++) {
    const a = i * (NA + 1) + j, b = a + NA + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  // tapas de los extremos (quedan dentro de las piñas, pero cierran la pieza)
  for (const end of [0, NX]) {
    const base = pos.length / 3;
    const x = pos[end * (NA + 1) * 3];
    padPoint(x, 0, false, _c);
    const s = padSection(x);
    pos.push(x, s.yc, s.zc); uv.push(0, 0);
    for (let j = 0; j < NA; j++) {
      const a = end * (NA + 1) + j;
      if (end === 0) idx.push(base, a, a + 1); else idx.push(base, a + 1, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let i = 0; i <= NX; i++) {
    const a = i * (NA + 1), b = a + NA;
    const x = (n.getX(a) + n.getX(b)) / 2, y = (n.getY(a) + n.getY(b)) / 2, z = (n.getZ(a) + n.getZ(b)) / 2;
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}
// recorrido de la tira LED de cada lado, metida en su ranura
function padLedPoints(s, lift = 0.0016) {
  const pts = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let k = 0; k <= 28; k++) {
    const p = -0.02 + (k / 28) * 1.02;
    const phi = lerp(PHI_T, PHI_B, p);
    const x = s * (shieldW(Math.min(1, Math.max(0, p))) + LED_GAP);
    padPoint(x, phi, true, a);
    // normal aproximada de la superficie para levantar la tira
    padPoint(x, phi + 0.02, true, b);
    padPoint(x + 0.002, phi, true, c);
    const nrm = b.sub(a).cross(c.sub(a)).normalize();
    if (nrm.dot(new THREE.Vector3(0, Math.sin(phi), Math.cos(phi))) < 0) nrm.negate();
    pts.push(a.clone().addScaledVector(nrm, lift));
  }
  return pts;
}
// Iconos de los botones de las piñas (atlas de 4 x 2 celdas).
let switchTex = null;
function switchAtlas() {
  if (switchTex) return switchTex;
  const C = 64, cv = document.createElement('canvas');
  cv.width = C * 4; cv.height = C * 2;
  const g = cv.getContext('2d');
  const cells = [['#c81d24', 'power'], ['#2b2f36', 'up'], ['#2b2f36', 'down'], ['#2b2f36', 'mode'], ['#1c6fd1', 'cruise'], ['#2b2f36', 'turbo'], ['#2b2f36', 'horn'], ['#3a3f48', 'dot']];
  cells.forEach(([bg, icon], i) => {
    const x0 = (i % 4) * C, y0 = Math.floor(i / 4) * C;
    const grd = g.createLinearGradient(0, y0, 0, y0 + C);
    grd.addColorStop(0, bg); grd.addColorStop(1, '#0b0c0f');
    g.fillStyle = bg; g.fillRect(x0, y0, C, C);
    g.fillStyle = grd; g.globalAlpha = 0.45; g.fillRect(x0, y0, C, C); g.globalAlpha = 1;
    g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 3; g.strokeRect(x0 + 3, y0 + 3, C - 6, C - 6);
    g.strokeStyle = '#f2f5f8'; g.fillStyle = '#f2f5f8'; g.lineWidth = 5; g.lineCap = 'round';
    const cx = x0 + C / 2, cy = y0 + C / 2;
    g.beginPath();
    if (icon === 'power') { g.arc(cx, cy + 2, 14, -Math.PI * 0.3, Math.PI * 1.3); g.moveTo(cx, cy - 16); g.lineTo(cx, cy); g.stroke(); }
    if (icon === 'up' || icon === 'down') { const d = icon === 'up' ? -1 : 1; g.moveTo(cx - 13, cy - 6 * d); g.lineTo(cx, cy + 8 * d); g.lineTo(cx + 13, cy - 6 * d); g.closePath(); g.fill(); }
    if (icon === 'mode') { g.font = '900 30px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('M', cx, cy + 1); }
    if (icon === 'cruise') { g.arc(cx, cy + 4, 14, Math.PI, Math.PI * 2); g.moveTo(cx, cy + 4); g.lineTo(cx + 9, cy - 5); g.stroke(); }
    if (icon === 'turbo') { g.moveTo(cx + 4, cy - 18); g.lineTo(cx - 9, cy + 3); g.lineTo(cx + 1, cy + 3); g.lineTo(cx - 4, cy + 18); g.lineTo(cx + 10, cy - 4); g.lineTo(cx, cy - 4); g.closePath(); g.fill(); }
    if (icon === 'horn') { g.moveTo(cx - 14, cy - 6); g.lineTo(cx - 6, cy - 6); g.lineTo(cx + 8, cy - 14); g.lineTo(cx + 8, cy + 14); g.lineTo(cx - 6, cy + 6); g.lineTo(cx - 14, cy + 6); g.closePath(); g.fill(); }
    if (icon === 'dot') { g.arc(cx, cy, 8, 0, Math.PI * 2); g.fill(); }
  });
  switchTex = new THREE.CanvasTexture(cv);
  switchTex.colorSpace = THREE.SRGBColorSpace;
  switchTex.anisotropy = 4;
  return switchTex;
}
// cara de un boton con su icono del atlas
function switchFace(w, h, cell) {
  const g = new THREE.PlaneGeometry(w, h);
  const U = g.attributes.uv, cu = (cell % 4) / 4, cv = 1 - (Math.floor(cell / 4) + 1) / 2;
  for (let i = 0; i < U.count; i++) U.setXY(i, cu + U.getX(i) * 0.25, cv + U.getY(i) * 0.5);
  return g;
}
// ---------- tablero (como la imagen de referencia) ----------
// Marco local del tablero: x lateral, y "arriba" en el plano de la pantalla (hacia la proa),
// z normal de la pantalla (mira al piloto). La pantalla es un octogono alargado dentro de un
// bisel negro brillante, sobre una carcasa de carbono facetada con una visera en arista que
// le da sombra; a los lados, mejillas con la pintura del capó donde se apoyan los espejos.
const DASH = mat([0, 0.965, -0.655], [-0.95, 0, 0]);
const octagon = (w, h, cw, chT, chB) => [
  [-w + cw, h], [w - cw, h], [w, h - chT], [w, -h + chB * 0.6], [w - cw * 0.8, -h], [-w + cw * 0.8, -h], [-w, -h + chB * 0.6], [-w, h - chT],
];
const DASH_OUT = octagon(0.158, 0.064, 0.05, 0.034, 0.06);
const DASH_SCR = octagon(0.138, 0.048, 0.042, 0.027, 0.048);
const shapeOf = (pts, k = 1) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x * k, y * k)));
// extrusion con chaflan (caras facetadas)
const extrude = (shape, depth, bevel, z0 = 0) => {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 4 });
  g.translate(0, 0, z0);
  return g;
};
// visera: cubierta de carbono en tejado sobre la pantalla (vista desde el piloto es un
// pentagono con el pico arriba), con el labio inferior adelantado para dar sombra y una
// arista central; por detras baja macizo hasta el capó
const VISOR = [[-0.168, 0.05], [0.168, 0.05], [0.172, 0.088], [0.055, 0.128], [0, 0.136], [-0.055, 0.128], [-0.172, 0.088]];
const VZ0 = -0.17, VZ1 = 0.008;
function visorLift(x, y, f) {
  // f: 0 cara trasera .. 1 cara que mira al piloto
  return 0.026 * (1 - smoothstep(0.05, 0.13, y)) + f * 0.013 * (1 - Math.min(1, Math.abs(x) / 0.172)) * smoothstep(0.05, 0.08, y);
}
function dashVisor() {
  const g = extrude(shapeOf(VISOR), VZ1 - VZ0 - 0.008, 0.004, VZ0 + 0.004);
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    P.setZ(i, z + visorLift(x, y, smoothstep(VZ0, VZ1, z)));
  }
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}
// mejilla lateral del tablero (s = lado)
function dashCheek(s) {
  const pts = [[0.15, 0.04], [0.205, 0.062], [0.222, -0.02], [0.2, -0.085], [0.13, -0.07]].map(([x, y]) => [x * s, y]);
  return extrude(shapeOf(pts), 0.1, 0.004, -0.106);
}
// espejo anguloso: contorno en (u hacia fuera, v arriba), carcasa de carbono y vidrio interior
const MIRROR_OUT = [[0, 0.036], [0.175, 0.026], [0.2, 0.008], [0.19, -0.03], [0.02, -0.044], [-0.006, -0.02]];
function mirrorShape(s, k = 1) {
  const cx = 0.095, cy = -0.003;
  return shapeOf(MIRROR_OUT.map(([u, v]) => [(cx + (u - cx) * k) * s, cy + (v - cy) * k]));
}
function mirrorGlass(s) {
  const g = new THREE.ShapeGeometry(mirrorShape(s, 0.76), 4);
  const P = g.attributes.position, U = g.attributes.uv;
  // cada espejo muestra su mitad de la vista trasera (invertida como un espejo)
  for (let i = 0; i < U.count; i++) {
    const u = (P.getX(i) * s + 0.0) / 0.2, v = (P.getY(i) + 0.044) / 0.08;
    const uu = Math.min(1, Math.max(0, s > 0 ? u : 1 - u));
    U.setXY(i, s < 0 ? 1 - 0.5 * uu : 0.5 - 0.5 * uu, Math.min(1, Math.max(0, v)));
  }
  return g;
}
const tAtZ = (z) => (Z0 - z) / LEN;

// patin lateral anguloso junto a la popa (se extruye hacia fuera desde el costado)
function sponsonGeometry(s) {
  const sh = new THREE.Shape();
  // perfil en el plano (z, y): largo, con la punta delantera en cuña
  sh.moveTo(1.4, 0.17); sh.lineTo(1.4, 0.29); sh.lineTo(0.92, 0.31); sh.lineTo(0.66, 0.25); sh.lineTo(0.84, 0.17); sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1 });
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const a = P.getX(i), b = P.getY(i), c = P.getZ(i);
    // la cara interior se apoya en el casco (que se cierra hacia la popa y hacia abajo)
    const x0 = halfW(tAtZ(a)) * (0.97 + 0.025 * smoothstep(0.1, 0.32, b)) - 0.012;
    P.setXYZ(i, s * (x0 + c), b, a);
  }
  if (s > 0) for (let i = 0; i < P.count; i += 3) {
    const t = [P.getX(i + 1), P.getY(i + 1), P.getZ(i + 1)];
    P.setXYZ(i + 1, P.getX(i + 2), P.getY(i + 2), P.getZ(i + 2));
    P.setXYZ(i + 2, ...t);
  }
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  return g;
}

// Materiales compartidos entre motos
let shared = null;
function sharedMats(envMap) {
  if (shared) return shared;
  shared = {
    trim: new THREE.MeshStandardMaterial({ vertexColors: true, map: makeGrainTexture(), roughness: 0.55, metalness: 0, envMap, envMapIntensity: 0.8 }),
    mat: new THREE.MeshStandardMaterial({ map: makeMatTexture(), roughness: 0.88, metalness: 0, envMap, envMapIntensity: 0.4 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.35, metalness: 0.8, envMap, envMapIntensity: 0.9 }),
    hw: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.33, metalness: 0.55, envMap, envMapIntensity: 0.9 }),
    grip: new THREE.MeshStandardMaterial({ map: makeGripTexture(), roughness: 0.85, metalness: 0, envMap, envMapIntensity: 0.3 }),
    mirror: new THREE.MeshStandardMaterial({ color: 0x8e99a6, metalness: 1, roughness: 0.02, envMap, envMapIntensity: 1 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.08, metalness: 0.3, envMap, envMapIntensity: 1.2 }),
    // carcasas negras satinadas de las piñas de mandos y caras de los botones con iconos
    sw: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.05, envMap, envMapIntensity: 0.9 }),
    face: new THREE.MeshStandardMaterial({ map: switchAtlas(), roughness: 0.35, metalness: 0, envMap, envMapIntensity: 0.8 }),
    fiber: makeCarbonSet(),
  };
  return shared;
}

// Geometrias de una moto (compartidas por todas las motos del mismo tipo), agrupadas por material.
const geoCache = {};
function jetskiGeometries(player) {
  const key = player ? 'p' : 'r';
  if (geoCache[key]) return geoCache[key];
  const hull = hullGeometries(player ? 96 : 64);
  const G = { paint: [], trim: [], metal: [], mirror: [], fiber: [], gloss: [], cheek: [], hw: [], grip: [], pad: [] };
  const BLACK = 0x121317, GREY = 0x5a5f66, RAIL = 0x2a2d33;
  G.paint.push({ geo: hull.top }, { geo: hull.side }, { geo: hull.transom });
  G.trim.push({ geo: hull.trim, color: GREY, uvs: [1, 4] });
  // asa trasera en lazo alrededor del respaldo, deflector de la tobera y escalon de popa
  G.trim.push(
    { geo: tube([[-0.25, 0.63, 0.86], [-0.275, 0.79, 0.98], [-0.25, 0.875, 1.15], [-0.12, 0.895, 1.255], [0, 0.9, 1.275], [0.12, 0.895, 1.255], [0.25, 0.875, 1.15], [0.275, 0.79, 0.98], [0.25, 0.63, 0.86]], 0.019, 60, 10), color: RAIL },
    { geo: new THREE.CylinderGeometry(0.105, 0.115, 0.06, 18, 1, true, -Math.PI * 0.75, Math.PI * 1.5), matrix: mat([0, -0.06, 1.62], [Math.PI / 2, 0, 0]), color: BLACK },
    { geo: rbox(0.36, 0.035, 0.12, 0.012), matrix: mat([0, 0.2, 1.6]), color: GREY },
  );
  // patines laterales grises con respiraderos redondos
  for (const s of [1, -1]) {
    G.trim.push({ geo: sponsonGeometry(s), color: GREY, uvs: [3, 3] });
    for (let i = 0; i < 5; i++) {
      const z = 1.3 - i * 0.095, x = halfW(tAtZ(z)) * 0.995 + 0.06;
      G.trim.push({ geo: new THREE.CylinderGeometry(0.016, 0.016, 0.012, 14), matrix: mat([x * s, 0.235 + 0.006 * i, z], [0, 0, Math.PI / 2]), color: 0x08090b });
    }
    // rejilla negra bajo la defensa en el morro
    const tn = 0.9, zn = zAt(tn), xn = halfW(tn) + 0.004, yn = gunY(tn) - 0.13;
    const yaw = Math.atan2(halfW(tn + 0.02) - halfW(tn - 0.02), 0.04 * LEN);
    G.trim.push({ geo: rbox(0.2, 0.05, 0.016, 0.006), matrix: mat([xn * s, yn, zn], [0, (Math.PI / 2 - yaw) * s, 0]), color: 0x0a0b0d });
  }
  // tobera, placa de planeo y cancamo de proa
  G.metal.push(
    { geo: new THREE.CylinderGeometry(0.075, 0.088, 0.24, 20), matrix: mat([0, -0.06, 1.55], [Math.PI / 2, 0, 0]) },
    { geo: new THREE.BoxGeometry(0.36, 0.012, 0.42), matrix: mat([0, keelY(0.04) + 0.006, 1.38]) },
    { geo: new THREE.TorusGeometry(0.03, 0.007, 8, 16), matrix: mat([0, 0.33, -1.78]) },
  );
  // columna de direccion de fibra de carbono bajo el manillar
  const colM = mat([0, 0.86, -0.45], [0.55, 0, 0]);
  G.fiber.push({ geo: rbox(0.2, 0.22, 0.17, 0.035), matrix: colM, uvs: [20, 8] });
  // tablero: carcasa de carbono facetada, bisel negro brillante, visera y mejillas pintadas
  const DU = [14, 14];
  G.fiber.push({ geo: extrude(shapeOf(DASH_OUT, 1.03), 0.1, 0.005, -0.108), matrix: DASH, uvs: DU });
  G.fiber.push({ geo: dashVisor(), matrix: DASH, uvs: DU });
  const bez = shapeOf(DASH_OUT);
  bez.holes.push(new THREE.Path(DASH_SCR.map(([x, y]) => new THREE.Vector2(x, y))));
  G.gloss.push({ geo: extrude(bez, 0.01, 0.0025, -0.0025), matrix: DASH });
  for (const s of [1, -1]) {
    G.cheek.push({ geo: dashCheek(s), matrix: DASH });
    // espejo: carcasa de carbono con chaflanes, sobre un brazo corto que sale de la mejilla
    const gm = compose(DASH.clone(), mat([0.196 * s, 0.058, 0.012], [0.62, 0.22 * s, -0.1 * s]));
    G.fiber.push({ geo: extrude(mirrorShape(s), 0.042, 0.007, -0.042), matrix: gm, uvs: [12, 12] });
    G.gloss.push({ geo: extrude(mirrorShape(s, 0.9), 0.005, 0.0025, 0.004), matrix: gm });
    G.gloss.push({ geo: tube([[0.17 * s, 0.02, -0.05], [0.19 * s, 0.045, -0.025], [0.205 * s, 0.055, -0.005]], 0.011, 8, 8), matrix: DASH });
    G.mirror.push({ geo: mirrorGlass(s), matrix: compose(gm.clone(), mat([0, 0, 0.0118])) });
  }
  // manillar (en el espacio del grupo que gira)
  const B = { hw: [], grip: [], pad: [], sw: [], face: [] };
  const XE = GRIP_X + 0.075, GL = 0.135;
  const BAR = 0x1a1c21;
  B.hw.push({ geo: tube([[-XE, 0, 0], [-GRIP_X, 0, 0], [-0.25, 0, 0], [-0.15, -0.028, 0.018], [0, -0.035, 0.022], [0.15, -0.028, 0.018], [0.25, 0, 0], [GRIP_X, 0, 0], [XE, 0, 0]], 0.0125, 60, 12), color: BAR });
  const prof = [new THREE.Vector2(0.012, 0)];
  for (let i = 0; i <= 40; i++) {
    let r = 0.0165 + 0.0011 * Math.max(0, Math.sin((i / 40) * Math.PI * 18));
    if (i < 3) r = 0.024 - i * 0.002; // pestaña interior
    if (i > 37) r = 0.0175;
    prof.push(new THREE.Vector2(r, (i / 40) * GL));
  }
  prof.push(new THREE.Vector2(0.012, GL));
  const gripGeo = new THREE.LatheGeometry(prof, 20);
  // piñas de mandos grandes entre el carenado y los puños, con la cara de botones
  // inclinada hacia el piloto
  const HX = GRIP_X - GL / 2 - 0.042, HW = 0.07, HD = 0.1;
  for (const s of [1, -1]) {
    B.grip.push({ geo: gripGeo, matrix: mat([(GRIP_X - GL / 2 + 0.005) * s, 0, 0], [0, 0, -Math.PI / 2 * s]) });
    B.hw.push({ geo: new THREE.CylinderGeometry(0.019, 0.019, 0.014, 16), matrix: mat([(XE - 0.004) * s, 0, 0], [0, 0, Math.PI / 2]), color: 0x2b2f36 });
    const Hm = mat([HX * s, 0.006, 0.006], [-0.3, 0, 0]);
    B.sw.push({ geo: rbox(HW, 0.07, HD, 0.013), matrix: Hm, color: 0x141519 });
    // junta de las dos mitades de la carcasa y abrazadera al manillar
    B.sw.push({ geo: rbox(HW + 0.002, 0.004, HD + 0.002, 0.002), matrix: compose(Hm.clone(), mat([0, -0.008, 0])), color: 0x050607 });
    B.sw.push({ geo: new THREE.CylinderGeometry(0.017, 0.017, 0.012, 16), matrix: mat([(HX + HW / 2 + 0.004) * s, 0, 0], [0, 0, Math.PI / 2]), color: 0x1d2025 });
    // botones: cuerpo en relieve y cara con icono [x hacia fuera, y, ancho, alto, celda]
    const layout = s > 0
      ? [[0.014, 0.012, 0.024, 0.02, 0], [-0.016, 0.017, 0.016, 0.014, 5], [-0.016, -0.001, 0.016, 0.014, 3], [0, -0.023, 0.03, 0.012, 4]]
      : [[0.014, 0.017, 0.018, 0.013, 1], [0.014, 0.001, 0.018, 0.013, 2], [-0.014, 0.01, 0.016, 0.016, 6], [-0.014, -0.01, 0.012, 0.012, 7], [0.006, -0.024, 0.03, 0.01, 0]];
    for (const [bx, by, bw, bh, cell] of layout) {
      const x = -bx * s;
      B.sw.push({ geo: rbox(bw, bh, 0.008, 0.0024), matrix: compose(Hm.clone(), mat([x, by, HD / 2 + 0.0015])), color: 0x0c0d10 });
      B.face.push({ geo: switchFace(bw - 0.0028, bh - 0.0028, cell), matrix: compose(Hm.clone(), mat([x, by, HD / 2 + 0.0058])) });
    }
    // gatillo del acelerador (derecha) y de freno/marcha atras (izquierda)
    B.hw.push({ geo: tube([[(GRIP_X - 0.06) * s, -0.004, -0.012], [(GRIP_X - 0.02) * s, -0.022, -0.04], [(GRIP_X + 0.03) * s, -0.03, -0.046]], 0.0055, 16, 6), color: 0x2b2f36 });
  }
  B.pad.push({ geo: player ? padGeometry(220, 84) : padGeometry(70, 32) });
  const out = { body: {}, bars: {} };
  out.body.paint = mergeUV(G.paint);
  out.body.metal = mergeUV(G.metal);
  out.body.mirror = mergeUV(G.mirror);
  out.body.fiber = mergeUV(G.fiber);
  if (!player) {
    // en los rivales el negro piano va con las demas piezas negras y las piñas sin iconos
    G.trim.push(...G.gloss.map((it) => ({ ...it, color: 0x07080a })));
    G.gloss.length = 0;
    B.hw.push(...B.sw);
    B.sw.length = 0; B.face.length = 0;
  }
  out.body.trim = mergeUV(G.trim);
  out.body.gloss = mergeUV(G.gloss);
  out.body.cheek = mergeUV(G.cheek);
  out.body.mat = hull.mat;
  out.body.bottom = hull.bottom;
  out.body.seat = seatGeometry();
  out.bars.hw = mergeUV(B.hw);
  out.bars.grip = mergeUV(B.grip);
  out.bars.pad = mergeUV(B.pad);
  out.bars.sw = mergeUV(B.sw);
  out.bars.face = mergeUV(B.face);
  geoCache[key] = out;
  return out;
}

// Moto de agua completa. opts: { cowl, accent, decal, stripe, suit, vest, helmet, player, number, hq, lowTex }
// cowl: pintura metalica del capó; accent: detalles (lima en la del jugador); decal: grafica lateral
export function buildJetski(opts, envMap) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const M = sharedMats(envMap);
  const cowl = opts.cowl ?? opts.stripe;
  const liv = makeLivery({ cowl, accent: opts.accent ?? cowl, decal: opts.decal ?? cowl, number: opts.number }, (opts.player ? 2048 : 1024) / (opts.lowTex ? 2 : 1));
  // barniz, rugosidad y metal por zonas desde el mapa de material de la decoracion
  const paintOpts = { map: liv.map, roughnessMap: liv.pbr, metalnessMap: liv.pbr, roughness: 1, metalness: 1, envMap, envMapIntensity: 1.0 };
  const paint = opts.hq
    ? new THREE.MeshPhysicalMaterial({ ...paintOpts, clearcoat: 1, clearcoatMap: liv.pbr, clearcoatRoughness: 0.035 })
    : new THREE.MeshStandardMaterial({ ...paintOpts, roughness: 0.8 });
  const bottom = opts.hq
    ? new THREE.MeshPhysicalMaterial({ color: 0x0d0f12, roughness: 0.32, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.08, envMap, envMapIntensity: 1 })
    : new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 0.25, metalness: 0, envMap, envMapIntensity: 1 });
  const seatMat = new THREE.MeshStandardMaterial({ map: makeSeatTexture(opts.accent ?? cowl, opts.lowTex ? 256 : 512), roughness: 0.55, metalness: 0, envMap, envMapIntensity: 0.6 });

  const Gs = jetskiGeometries(!!opts.player);
  const add = (geo, m, parent = body) => {
    const o = new THREE.Mesh(geo, m);
    if (geo.attributes.position.count) parent.add(o);
    return o;
  };
  // negro piano del bisel de la pantalla, los marcos de los espejos y sus brazos
  const gloss = opts.hq
    ? new THREE.MeshPhysicalMaterial({ color: 0x07080a, roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMap, envMapIntensity: 1 })
    : new THREE.MeshStandardMaterial({ color: 0x07080a, roughness: 0.12, metalness: 0, envMap, envMapIntensity: 1 });
  // mejillas del tablero con la misma pintura metalica del capó
  const cheekOpts = { color: cowl, roughness: 0.24, metalness: 0.6, envMap, envMapIntensity: 1 };
  const cheek = opts.hq ? new THREE.MeshPhysicalMaterial({ ...cheekOpts, clearcoat: 1, clearcoatRoughness: 0.035 }) : new THREE.MeshStandardMaterial(cheekOpts);
  // fibra de carbono barnizada del carenado del manillar y la columna
  const CF = M.fiber;
  const fiberOpts = { map: CF.map, roughnessMap: CF.rough, roughness: 1, metalness: 0.3, envMap, envMapIntensity: 0.85 };
  const fiber = opts.hq
    ? new THREE.MeshPhysicalMaterial({ ...fiberOpts, normalMap: CF.normal, normalScale: new THREE.Vector2(0.45, 0.45), clearcoat: 1, clearcoatRoughness: 0.03 })
    : new THREE.MeshStandardMaterial({ ...fiberOpts, roughness: 0.75, normalMap: CF.normal, normalScale: new THREE.Vector2(0.3, 0.3) });
  const hull = add(Gs.body.paint, paint);
  add(Gs.body.trim, M.trim);
  add(Gs.body.metal, M.darkMetal);
  add(Gs.body.fiber, fiber);
  add(Gs.body.gloss, gloss);
  add(Gs.body.cheek, cheek);
  const mirror = add(Gs.body.mirror, M.mirror);
  add(Gs.body.mat, M.mat);
  add(Gs.body.bottom, bottom);
  add(Gs.body.seat, seatMat);

  // manillar (gira con la direccion)
  const bars = new THREE.Group();
  bars.position.set(0, GRIP_Y, GRIP_Z);
  body.add(bars);
  add(Gs.bars.hw, M.hw, bars);
  add(Gs.bars.grip, M.grip, bars);
  add(Gs.bars.pad, fiber, bars);
  add(Gs.bars.sw, M.sw, bars);
  add(Gs.bars.face, M.face, bars);

  const parts = { root, body, bars, hull, paint, mirror };

  // ancla de cada mano en el puño, en el "grip space" de WebXR:
  // -Z a lo largo del puño hacia el pulgar (hacia el centro), +Y hacia el codo
  const arm = new THREE.Vector3(0, 0.42, 0.91).normalize();
  parts.gripAnchors = {};
  for (const [name, s] of [['right', 1], ['left', -1]]) {
    const a = new THREE.Object3D();
    const zg = new THREE.Vector3(s, 0, 0);
    const xg = new THREE.Vector3().crossVectors(arm, zg).normalize();
    a.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xg, arm, zg));
    a.position.set((GRIP_X - 0.005) * s, 0, 0);
    bars.add(a);
    parts.gripAnchors[name] = a;
  }

  if (opts.player) {
    // tiras LED cian: marco del escudo del manillar y cantos de la columna. Cada tira es un
    // nucleo brillante con un halo aditivo que imita el resplandor del difusor
    const glow = new THREE.MeshBasicMaterial({ color: 0x7fecff, toneMapped: false });
    const halo = new THREE.MeshBasicMaterial({ color: 0x1fb6ff, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const led = (pts, r) => ({ geo: new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 3), r, 6, false) });
    const barLeds = [padLedPoints(1), padLedPoints(-1)];
    add(mergeUV(barLeds.map((p) => led(p, 0.0022))), glow, bars);
    add(mergeUV(barLeds.map((p) => led(p, 0.0055))), halo, bars).renderOrder = 2;
    const colM = mat([0, 0.86, -0.45], [0.55, 0, 0]);
    const colLeds = [1, -1].map((s) => [[0.078 * s, 0.088, 0.0825], [0.079 * s, 0, 0.0852], [0.078 * s, -0.088, 0.0825]].map((p) => new THREE.Vector3(...p).applyMatrix4(colM)));
    // pantalla TFT viva y tira de estado al pie de la columna
    const screen = makeDashScreen();
    const scrMat = new THREE.MeshBasicMaterial({ map: screen.texture, toneMapped: false });
    // la pantalla principal tiene la forma octogonal del bisel; ocupa la parte alta del lienzo
    const tft = new THREE.ShapeGeometry(shapeOf(DASH_SCR, 1.01));
    {
      const P = tft.attributes.position, U = tft.attributes.uv;
      for (let i = 0; i < U.count; i++) U.setXY(i, (P.getX(i) + 0.14) / 0.28, 0.25 + 0.75 * ((P.getY(i) + 0.049) / 0.099));
    }
    const strip = new THREE.PlaneGeometry(0.11, 0.03);
    {
      const U = strip.attributes.uv;
      for (let i = 0; i < U.count; i++) U.setY(i, 0.25 * U.getY(i));
    }
    add(mergeUV([
      { geo: tft, matrix: compose(DASH.clone(), mat([0, 0, 0.0005])) },
      { geo: strip, matrix: compose(colM.clone(), mat([0, -0.055, 0.0875])) },
    ]), scrMat);
    // tira LED en el lomo de la visera, como un filo de luz sobre el tablero
    const brow = [];
    for (let i = 0; i <= 16; i++) {
      const x = -0.07 + (0.14 * i) / 16;
      // por debajo del borde superior del tejado (pico en el centro)
      const y = (Math.abs(x) < 0.055 ? lerp(0.136, 0.128, Math.abs(x) / 0.055) : lerp(0.128, 0.088, (Math.abs(x) - 0.055) / 0.117)) - 0.009;
      brow.push(new THREE.Vector3(x, y, VZ1 + 0.004 + visorLift(x, y, 1) + 0.0012).applyMatrix4(DASH));
    }
    add(mergeUV([...colLeds.map((p) => led(p, 0.0026)), led(brow, 0.0022)]), glow);
    add(mergeUV([...colLeds.map((p) => led(p, 0.006)), led(brow, 0.0055)]), halo).renderOrder = 2;
    parts.dash = screen;
  } else {
    const rider = new THREE.Mesh(riderGeometry(opts.suit, opts.vest, opts.helmet), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, envMap, envMapIntensity: 0.5 }));
    body.add(rider);
    parts.rider = rider;
  }
  return parts;
}

function limb(a, b, r, color) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const d = B.clone().sub(A);
  const len = d.length();
  const g = new THREE.CapsuleGeometry(r, Math.max(0.01, len - r * 2), 4, 10);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return { geo: g, color, matrix: new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)) };
}

export function riderGeometry(suit, vest, helmet) {
  const items = [];
  const dark = 0x1a1c22, boot = 0x111215, visor = 0x0b0d12;
  // torso con chaleco salvavidas (bloques acolchados) inclinado hacia el manillar
  const torso = mat([0, 1.2, 0.36], [-0.42, 0, 0]);
  items.push({ geo: rbox(0.4, 0.5, 0.28, 0.11), color: vest, matrix: torso });
  for (const y of [-0.13, 0, 0.13]) items.push({ geo: rbox(0.405, 0.026, 0.285, 0.012), color: dark, matrix: compose(torso.clone(), mat([0, y, 0])) });
  items.push({ geo: rbox(0.3, 0.1, 0.22, 0.05), color: dark, matrix: compose(torso.clone(), mat([0, 0.25, -0.01])) });
  items.push({ geo: rbox(0.34, 0.2, 0.25, 0.08), color: suit, matrix: mat([0, 0.93, 0.5]) });
  // piernas: muslos sobre el asiento, rodillas al costado de la consola, pies en los reposapiés
  for (const s of [1, -1]) {
    items.push(limb([0.13 * s, 0.93, 0.5], [0.3 * s, 0.98, 0.08], 0.1, suit));
    items.push(limb([0.3 * s, 0.98, 0.08], [0.39 * s, 0.48, 0.3], 0.078, suit));
    items.push({ geo: rbox(0.11, 0.1, 0.27, 0.04), color: boot, matrix: mat([0.4 * s, 0.4, 0.24]) });
    // brazos y guantes
    items.push(limb([0.21 * s, 1.42, 0.25], [0.32 * s, 1.17, -0.04], 0.07, suit));
    items.push(limb([0.32 * s, 1.17, -0.04], [GRIP_X * s, GRIP_Y + 0.025, GRIP_Z + 0.06], 0.06, suit));
    items.push({ geo: new THREE.SphereGeometry(0.068, 12, 10), color: vest, matrix: mat([0.22 * s, 1.43, 0.25], [0, 0, 0], [1, 0.85, 1]) });
    items.push({ geo: rbox(0.075, 0.07, 0.1, 0.03), color: dark, matrix: mat([GRIP_X * s, GRIP_Y + 0.012, GRIP_Z + 0.012], [-0.4, 0, 0]) });
  }
  // casco integral: calota, mentonera, visera oscura y franja de color
  items.push({ geo: new THREE.CylinderGeometry(0.06, 0.07, 0.09, 10), color: dark, matrix: mat([0, 1.53, 0.2]) });
  items.push({ geo: new THREE.SphereGeometry(0.15, 20, 14), color: helmet, matrix: mat([0, 1.67, 0.18], [0, 0, 0], [0.93, 1.0, 1.12]) });
  items.push({ geo: new THREE.SphereGeometry(0.15, 18, 10, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.3), color: helmet, matrix: mat([0, 1.63, 0.15], [0.25, 0, 0], [0.95, 1, 1.18]) });
  items.push({ geo: new THREE.SphereGeometry(0.152, 18, 8, -Math.PI * 0.32 + Math.PI, Math.PI * 0.64, Math.PI * 0.36, Math.PI * 0.2), color: visor, matrix: mat([0, 1.665, 0.18], [0, 0, 0], [0.94, 1.01, 1.13]) });
  items.push({ geo: new THREE.SphereGeometry(0.153, 18, 6, 0, Math.PI * 2, Math.PI * 0.12, Math.PI * 0.08), color: vest, matrix: mat([0, 1.67, 0.18], [Math.PI / 2 - 0.1, 0, 0], [0.94, 1.01, 1.13]) });
  return mergeGeometries(items);
}

// Guante sencillo de respaldo (si no se puede cargar la malla de mano).
// Ejes: X = manillar (side=+1 derecha), -Z adelante, origen en el centro del puño.
export function gloveGeometry(side, withForearm = true) {
  const s = side;
  const blue = 0x2850b4, white = 0xeef1f6, black = 0x15171c, carbon = 0x3a3f49;
  const E = (r, pos, scl, color, rot = [0, 0, 0]) => ({ geo: new THREE.SphereGeometry(r, 16, 12), color, matrix: mat(pos, rot, scl) });
  const items = [];
  items.push(E(0.05, [0, 0.008, 0.006], [1.0, 0.92, 1.12], black));
  items.push(E(0.05, [0.004 * s, 0.036, 0.012], [0.88, 0.36, 0.86], white, [0.35, 0, 0]));
  items.push(E(0.05, [0.004 * s, 0.047, 0.028], [0.55, 0.2, 0.42], blue, [0.4, 0, 0]));
  items.push(E(0.05, [0, 0.036, -0.03], [0.92, 0.24, 0.34], carbon, [-0.5, 0, 0]));
  for (let f = 0; f < 4; f++) {
    const x = (f - 1.5) * 0.021 * s;
    items.push({ geo: new THREE.CapsuleGeometry(0.0125, 0.026, 3, 8), color: black, matrix: mat([x, 0.016, -0.043], [-0.75, 0, 0]) });
    items.push({ geo: new THREE.CapsuleGeometry(0.0118, 0.018, 3, 8), color: black, matrix: mat([x, -0.02, -0.04], [0.75, 0, 0]) });
  }
  items.push({ geo: new THREE.CapsuleGeometry(0.014, 0.036, 3, 8), color: black, matrix: mat([-0.045 * s, -0.006, -0.012], [0.3, 0, 1.25 * s]) });
  if (withForearm) {
    items.push({ geo: new THREE.CylinderGeometry(0.047, 0.044, 0.085, 16), color: white, matrix: mat([0.004 * s, 0.012, 0.075], [Math.PI / 2 - 0.3, 0, 0]) });
    items.push(limb([0.01 * s, 0.03, 0.12], [0.1 * s, 0.14, 0.5], 0.05, blue));
  } else {
    items.push({ geo: new THREE.CylinderGeometry(0.046, 0.043, 0.06, 16), color: white, matrix: mat([0, 0.012, 0.07], [Math.PI / 2 - 0.3, 0, 0]) });
  }
  return mergeGeometries(items);
}

export function buildPlayerRider(envMap) {
  return new THREE.Mesh(riderGeometry(0x2a54b8, 0x1a2a55, 0xf2f2f2), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, envMap, envMapIntensity: 0.5 }));
}
