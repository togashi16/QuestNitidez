// Moto de agua de carreras supercargada: casco en V profunda negro brillante con pantoques,
// defensa gris gruesa en la borda, capó facetado de pintura metalica, consola y espejos
// grises angulosos, reposapiés con alfombrilla clara, asiento escalonado bicolor, asa
// trasera, patines laterales con respiraderos, tobera, placa de planeo y pantalla TFT.
// Materiales PBR por zonas (barniz, rugosidad y metal pintados en un mapa) que reflejan
// el entorno real capturado en un cubo dinamico.
import * as THREE from 'three';
import { mergeGeometries, mat, smoothstep, lerp } from './util.js';
import { makeDashScreen } from './textures.js';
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

// ---------- consola de carreras (como en la imagen de referencia) ----------
// Carenado del manillar de fibra de carbono: loft a lo largo del manillar con una seccion
// superelíptica que crece hacia el centro, donde sobresale hacia el piloto con una barbilla.
const POD_X = 0.222;
function podSection(x) {
  const c = Math.min(1, Math.abs(x) / POD_X), k = 1 - c * c;
  return {
    yc: 0.004 + 0.012 * k, zc: -0.004 + 0.026 * k,
    a: 0.034 + 0.032 * Math.pow(k, 0.8), b: 0.024 + 0.022 * (1 - Math.pow(c, 1.6)),
    chin: 0.03 * Math.pow(Math.max(0, 1 - c * 2.2), 2),
  };
}
// phi = 0 hacia el piloto (+z), pi/2 arriba, pi adelante, 3pi/2 abajo
function podPoint(x, phi, out = new THREE.Vector3()) {
  const s = podSection(x);
  const e = (v) => Math.sign(v) * Math.pow(Math.abs(v), 2 / 2.6);
  const cs = Math.cos(phi), sn = Math.sin(phi);
  let y = s.yc + s.b * e(sn);
  const z = s.zc + s.a * e(cs);
  if (sn < 0) y -= s.chin * Math.pow(-sn, 1.5);
  // cresta central sobre el lomo
  y += 0.007 * Math.max(0, sn) * Math.exp(-Math.pow(x / 0.035, 2));
  return out.set(x, y, z);
}
function podGeometry() {
  const NX = 44, NA = 36, T = 0.035;
  const pos = [], uv = [], idx = [];
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  for (let i = 0; i <= NX; i++) {
    const x = -POD_X + (2 * POD_X * i) / NX;
    let arc = 0;
    for (let j = 0; j <= NA; j++) {
      const phi = -Math.PI / 2 + (j / NA) * Math.PI * 2;
      podPoint(x, phi, p);
      if (j) arc += p.distanceTo(q);
      q.copy(p);
      pos.push(p.x, p.y, p.z);
      uv.push((x + POD_X) / T, arc / T);
    }
  }
  for (let i = 0; i < NX; i++) for (let j = 0; j < NA; j++) {
    const a = i * (NA + 1) + j, b = a + NA + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // soldar la normal de la costura inferior
  const n = g.attributes.normal;
  for (let i = 0; i <= NX; i++) {
    const a = i * (NA + 1), b = a + NA;
    const x = (n.getX(a) + n.getX(b)) / 2, y = (n.getY(a) + n.getY(b)) / 2, z = (n.getZ(a) + n.getZ(b)) / 2;
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}
// carcasa del espejo: caja angulosa que se estrecha hacia fuera
function mirrorHousing(s) {
  const g = rbox(0.17, 0.074, 0.062, 0.009);
  const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), u = (x * s) / 0.079;
    const k = 1 - 0.3 * smoothstep(-0.2, 1, u);
    P.setY(i, P.getY(i) * k + 0.01 * u);
    P.setZ(i, P.getZ(i) - 0.018 * Math.max(0, u));
  }
  g.computeVertexNormals();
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
    // plastico gris de la consola, el carenado del manillar y los espejos
    plastic: new THREE.MeshStandardMaterial({ color: 0x5f646b, map: makeGrainTexture(), roughness: 0.5, metalness: 0, envMap, envMapIntensity: 0.85 }),
  };
  return shared;
}

// Geometrias de una moto (compartidas por todas las motos del mismo tipo), agrupadas por material.
const geoCache = {};
function jetskiGeometries(player) {
  const key = player ? 'p' : 'r';
  if (geoCache[key]) return geoCache[key];
  const hull = hullGeometries(player ? 96 : 64);
  const G = { paint: [], trim: [], metal: [], mirror: [], carbon: [], hw: [], grip: [], pad: [] };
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
  // columna de direccion gris angulosa
  const colM = mat([0, 0.86, -0.45], [0.55, 0, 0]);
  G.carbon.push({ geo: rbox(0.2, 0.22, 0.17, 0.035), matrix: colM, uvs: [4, 2] });
  // tablero: carcasa, visera superior y marco de la pantalla
  G.carbon.push({ geo: rbox(0.3, 0.1, 0.17, 0.02), matrix: mat([0, 0.86, -0.69], [0.2, 0, 0]), uvs: [4, 2] });
  G.carbon.push({ geo: rbox(0.35, 0.095, 0.21, 0.022), matrix: mat([0, 0.927, -0.668], [0.32, 0, 0]), uvs: [4, 2] });
  G.carbon.push({ geo: rbox(0.36, 0.018, 0.12, 0.006), matrix: mat([0, 1.006, -0.692], [0.2, 0, 0]), uvs: [4, 2] });
  G.trim.push({ geo: rbox(0.262, 0.012, 0.108, 0.006), matrix: mat([0, 0.968, -0.628], [0.32, 0, 0]), color: BLACK });
  // espejos compactos a los lados del tablero, sobre un pie corto
  for (const s of [1, -1]) {
    const gm = mat([0.31 * s, 0.99, -0.74], [0.06, -0.2 * s, 0.07 * s]);
    G.carbon.push({ geo: mirrorHousing(s), matrix: gm, uvs: [2, 1] });
    G.trim.push({ geo: rbox(0.158, 0.064, 0.012, 0.005), matrix: compose(gm.clone(), mat([0, 0, 0.026])), color: 0x1d2025 });
    G.trim.push({ geo: tube([[0.258 * s, 0.872, -0.752], [0.276 * s, 0.92, -0.75], [0.298 * s, 0.972, -0.744]], 0.011, 10, 8), color: BLACK });
    // vidrio: cada espejo muestra su mitad de la vista trasera (invertida como un espejo)
    const glass = new THREE.PlaneGeometry(0.136, 0.052);
    const U = glass.attributes.uv;
    for (let i = 0; i < U.count; i++) U.setX(i, s < 0 ? 1 - 0.5 * U.getX(i) : 0.5 - 0.5 * U.getX(i));
    G.mirror.push({ geo: glass, matrix: compose(gm.clone(), mat([0, 0, 0.0325])) });
  }
  // manillar (en el espacio del grupo que gira)
  const B = { hw: [], grip: [], pad: [] };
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
  const HX = GRIP_X - GL / 2 - 0.04;
  for (const s of [1, -1]) {
    B.grip.push({ geo: gripGeo, matrix: mat([(GRIP_X - GL / 2 + 0.005) * s, 0, 0], [0, 0, -Math.PI / 2 * s]) });
    B.hw.push({ geo: new THREE.CylinderGeometry(0.019, 0.019, 0.014, 16), matrix: mat([(XE - 0.004) * s, 0, 0], [0, 0, Math.PI / 2]), color: 0x2b2f36 });
    // piña de mandos
    B.hw.push({ geo: rbox(0.056, 0.062, 0.084, 0.02), matrix: mat([HX * s, 0.008, -0.004], [0.12, 0, 0]), color: BLACK });
    // gatillo del acelerador (derecha) y de freno/marcha atras (izquierda)
    B.hw.push({ geo: tube([[(GRIP_X - 0.06) * s, -0.004, -0.012], [(GRIP_X - 0.02) * s, -0.022, -0.04], [(GRIP_X + 0.03) * s, -0.03, -0.046]], 0.0055, 16, 6), color: 0x2b2f36 });
  }
  const btn = (x, y, z, color, r = 0.0085, tilt = 0.7) => B.hw.push({ geo: new THREE.CylinderGeometry(r, r * 1.05, 0.01, 16), matrix: mat([x, y, z], [tilt, 0, 0]), color });
  // derecha: arranque/paro rojo grande, modo y turbo
  btn(HX - 0.004, 0.04, 0.008, 0xd8262a, 0.0115);
  btn(HX + 0.014, 0.03, 0.026, 0x8b939f, 0.0068);
  btn(HX - 0.016, 0.028, 0.03, 0x8b939f, 0.0058);
  // izquierda: tres pulsadores y un balancín
  btn(-HX - 0.012, 0.04, 0.006, 0x8b939f, 0.0072);
  btn(-HX + 0.01, 0.04, 0.006, 0x8b939f, 0.0072);
  btn(-HX, 0.029, 0.028, 0x5d636d, 0.0066);
  B.hw.push({ geo: rbox(0.03, 0.009, 0.014, 0.004), matrix: mat([-HX, 0.018, 0.04], [0.9, 0, 0]), color: 0x3a3f48 });
  B.pad.push({ geo: podGeometry() });
  const out = { body: {}, bars: {} };
  out.body.paint = mergeUV(G.paint);
  out.body.trim = mergeUV(G.trim);
  out.body.metal = mergeUV(G.metal);
  out.body.mirror = mergeUV(G.mirror);
  out.body.carbon = mergeUV(G.carbon);
  out.body.mat = hull.mat;
  out.body.bottom = hull.bottom;
  out.body.seat = seatGeometry();
  out.bars.hw = mergeUV(B.hw);
  out.bars.grip = mergeUV(B.grip);
  out.bars.pad = mergeUV(B.pad);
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
  const add = (geo, m, parent = body) => { const o = new THREE.Mesh(geo, m); parent.add(o); return o; };
  const carbon = opts.hq
    ? new THREE.MeshPhysicalMaterial({ color: M.plastic.color, map: M.plastic.map, roughness: 0.48, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.2, envMap, envMapIntensity: 0.9 })
    : M.plastic;
  const hull = add(Gs.body.paint, paint);
  add(Gs.body.trim, M.trim);
  add(Gs.body.metal, M.darkMetal);
  add(Gs.body.carbon, carbon);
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
  add(Gs.bars.pad, carbon, bars);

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
    const colM = mat([0, 0.86, -0.45], [0.55, 0, 0]);
    // pantalla TFT viva y tira de estado al pie de la columna
    const screen = makeDashScreen();
    const scrMat = new THREE.MeshBasicMaterial({ map: screen.texture, toneMapped: false });
    const tft = new THREE.PlaneGeometry(0.246, 0.092);
    const strip = new THREE.PlaneGeometry(0.11, 0.03);
    for (const [g, v0, v1] of [[tft, 0.25, 1], [strip, 0, 0.25]]) {
      const U = g.attributes.uv;
      for (let i = 0; i < U.count; i++) U.setY(i, v0 + (v1 - v0) * U.getY(i));
    }
    add(mergeUV([
      { geo: tft, matrix: mat([0, 0.9744, -0.6258], [-1.25, 0, 0]) },
      { geo: strip, matrix: compose(colM.clone(), mat([0, -0.055, 0.0875])) },
    ]), scrMat);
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
