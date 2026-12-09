// Moto de agua de carreras: casco en V profunda con pantoques, reposapiés hundidos con
// alfombrilla, borda con defensa de goma, capó con tomas de aire, asiento tapizado,
// manillar con puños estriados y mandos, tobera, placa de planeo y espejos.
// Materiales PBR (pintura con barniz en la moto del jugador) y decoracion en canvas.
import * as THREE from 'three';
import { mergeGeometries, mat, smoothstep, lerp } from './util.js';
import { makeCarbonTexture, makeDashTexture } from './textures.js';
import { makeLiveryTexture, makeMatTexture, makeSeatTexture, makeGripTexture } from './livery.js';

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
  y += 0.035 * smoothstep(0.58, 0.68, t);
  y -= (0.84 + 0.035 - 0.565) * Math.pow(smoothstep(0.69, 1.0, t), 1.25);
  return y;
}
const consoleW = (t, w) => lerp(0.25, w - 0.075, smoothstep(0.5, 0.66, t));

// perfil de media seccion (x >= 0) desde el eje de cubierta hasta la quilla: 15 puntos
const NP = 15;
function profile(t) {
  const w = halfW(t), top = deckTop(t), gun = gunY(t), keel = keelY(t), chine = chineY(t);
  const fw = footwell(t), xc = consoleW(t, w), floor = gun - 0.13;
  const lipX = Math.max(0.02, w - 0.055), lipY = gun + 0.012;
  const F = [[0, top], [xc * 0.6, top - 0.006], [xc * 0.93, top - 0.03], [xc + 0.014, floor], [w - 0.1, floor], [lipX, lipY]];
  const S = [0, 0.3, 0.55, 0.75, 0.9, 1];
  const Hd = S.map((s) => [s * lipX, lipY + (top - lipY) * Math.pow(Math.max(0, 1 - Math.pow(s, 2.2)), 0.6)]);
  const pts = F.map((f, i) => [lerp(Hd[i][0], f[0], fw), lerp(Hd[i][1], f[1], fw)]);
  const sideTop = gun - 0.075;
  pts.push(
    [Math.max(0.01, w - 0.012), gun], [w + 0.014, gun - 0.035], [w, sideTop],
    [w * 0.985, lerp(sideTop, chine, 0.5)], [w * 0.955, chine + 0.012], [w * 0.92, chine],
    [w * 0.52, keel + (chine - keel) * 0.42], [Math.min(0.045, w * 0.1), keel + 0.01], [0, keel],
  );
  return { pts, w, fw, gun, chine, sideTop };
}
function crease(j, fw) {
  if (j === 3 || j === 4 || j === 5) return fw > 0.35;
  return j === 6 || j === 8 || j === 11 || j === 14;
}
// material de cada segmento j..j+1
function zoneOf(s, fw) {
  if (s <= 2) return 'top';
  if (s === 3) return fw > 0.5 ? 'mat' : 'top';
  if (s <= 5) return 'top';
  if (s <= 7) return 'trim';
  if (s <= 10) return 'side';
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
      else if (U) uvs.push(U.getX(i), U.getY(i));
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

// Materiales compartidos entre motos
let shared = null;
function sharedMats(envMap) {
  if (shared) return shared;
  shared = {
    trim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, envMap, envMapIntensity: 0.55 }),
    mat: new THREE.MeshStandardMaterial({ map: makeMatTexture(), roughness: 0.92, metalness: 0, envMap, envMapIntensity: 0.3 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.35, metalness: 0.8, envMap, envMapIntensity: 0.9 }),
    hw: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.33, metalness: 0.55, envMap, envMapIntensity: 0.9 }),
    grip: new THREE.MeshStandardMaterial({ map: makeGripTexture(), roughness: 0.85, metalness: 0, envMap, envMapIntensity: 0.3 }),
    mirror: new THREE.MeshStandardMaterial({ color: 0x8e99a6, metalness: 1, roughness: 0.02, envMap, envMapIntensity: 1 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.08, metalness: 0.3, envMap, envMapIntensity: 1.2 }),
    carbon: new THREE.MeshStandardMaterial({ map: makeCarbonTexture(), roughness: 0.3, metalness: 0.2, envMap, envMapIntensity: 0.9 }),
  };
  return shared;
}

// Geometrias de una moto (compartidas por todas las motos del mismo tipo), agrupadas por material.
const geoCache = {};
function jetskiGeometries(player) {
  const key = player ? 'p' : 'r';
  if (geoCache[key]) return geoCache[key];
  const hull = hullGeometries(player ? 96 : 64);
  const G = { paint: [], trim: [], metal: [], mirror: [], hw: [], grip: [], pad: [] };
  const BLACK = 0x121317, RUBBER = 0x0d0e10;
  G.paint.push({ geo: hull.top }, { geo: hull.side }, { geo: hull.transom });
  G.trim.push({ geo: hull.trim, color: RUBBER });
  // asa trasera, deflector de la tobera, escalon y patines laterales
  G.trim.push(
    { geo: tube([[-0.16, 0.62, 1.2], [-0.15, 0.72, 1.27], [0, 0.745, 1.3], [0.15, 0.72, 1.27], [0.16, 0.62, 1.2]], 0.017, 30, 8), color: BLACK },
    { geo: new THREE.CylinderGeometry(0.105, 0.115, 0.06, 18, 1, true, -Math.PI * 0.75, Math.PI * 1.5), matrix: mat([0, -0.06, 1.62], [Math.PI / 2, 0, 0]), color: BLACK },
    { geo: new THREE.BoxGeometry(0.2, 0.02, 0.09), matrix: mat([0, 0.2, 1.59]), color: BLACK },
  );
  for (const s of [1, -1]) {
    const sp = new THREE.BufferGeometry();
    const w0 = halfW(0.12), c0 = chineY(0.12);
    sp.setAttribute('position', new THREE.Float32BufferAttribute([
      [w0 * s, c0 + 0.03, 1.38], [(w0 + 0.05) * s, c0 + 0.01, 1.36], [w0 * s, c0, 0.85],
      [w0 * s, c0 + 0.03, 1.38], [w0 * s, c0, 0.85], [(w0 + 0.05) * s, c0 + 0.01, 1.36],
    ].flat(), 3));
    sp.computeVertexNormals();
    G.trim.push({ geo: sp, color: BLACK });
  }
  // tobera, placa de planeo y cancamo de proa
  G.metal.push(
    { geo: new THREE.CylinderGeometry(0.075, 0.088, 0.24, 20), matrix: mat([0, -0.06, 1.55], [Math.PI / 2, 0, 0]) },
    { geo: new THREE.BoxGeometry(0.36, 0.012, 0.42), matrix: mat([0, keelY(0.04) + 0.006, 1.38]) },
    { geo: new THREE.TorusGeometry(0.03, 0.007, 8, 16), matrix: mat([0, 0.33, -1.78]) },
  );
  // cubierta de la columna de direccion y carcasa del tablero
  G.paint.push({ geo: rbox(0.2, 0.22, 0.17, 0.07), matrix: mat([0, 0.86, -0.45], [0.55, 0, 0]), uv: BODY_UV });
  G.trim.push({ geo: rbox(0.36, 0.1, 0.2, 0.045), matrix: mat([0, 0.875, -0.66], [0.32, 0, 0]), color: BLACK });
  // espejos retrovisores en el carenado
  for (const s of [1, -1]) {
    G.trim.push({ geo: tube([[0.16 * s, 0.9, -0.8], [0.28 * s, 0.95, -0.85], [0.37 * s, 0.98, -0.88]], 0.008, 12, 6), color: BLACK });
    const gm = mat([0.43 * s, 0.995, -0.895], [0.08, 0.16 * s, 0.1 * s]);
    G.paint.push({ geo: rbox(0.17, 0.085, 0.07, 0.034), matrix: gm, uv: BODY_UV });
    G.trim.push({ geo: rbox(0.158, 0.074, 0.02, 0.012), matrix: compose(gm.clone(), mat([0, 0, 0.03])), color: BLACK });
    G.mirror.push({ geo: new THREE.PlaneGeometry(0.146, 0.062), matrix: compose(gm.clone(), mat([0, 0, 0.0405])) });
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
  for (const s of [1, -1]) {
    B.grip.push({ geo: gripGeo, matrix: mat([(GRIP_X - GL / 2 + 0.005) * s, 0, 0], [0, 0, -Math.PI / 2 * s]) });
    B.hw.push({ geo: new THREE.CylinderGeometry(0.019, 0.019, 0.014, 16), matrix: mat([(XE - 0.004) * s, 0, 0], [0, 0, Math.PI / 2]), color: 0x2b2f36 });
    B.hw.push({ geo: rbox(0.05, 0.05, 0.062, 0.016), matrix: mat([(GRIP_X - GL / 2 - 0.035) * s, 0.006, -0.004]), color: BLACK });
    // gatillo del acelerador (derecha) y de freno/marcha atras (izquierda)
    B.hw.push({ geo: tube([[(GRIP_X - 0.06) * s, -0.004, -0.012], [(GRIP_X - 0.02) * s, -0.022, -0.04], [(GRIP_X + 0.03) * s, -0.03, -0.046]], 0.0055, 16, 6), color: 0x2b2f36 });
  }
  const lx = -(GRIP_X - GL / 2 - 0.035);
  const btn = (x, y, z, color, r = 0.0085) => B.hw.push({ geo: new THREE.CylinderGeometry(r, r, 0.012, 14), matrix: mat([x, y, z], [0.35, 0, 0]), color });
  btn(lx, 0.032, -0.012, 0xd8262a);
  btn(lx + 0.018, 0.026, 0.012, 0x8b939f, 0.006);
  btn(-lx, 0.032, -0.006, 0x8b939f, 0.007);
  B.pad.push({ geo: rbox(0.2, 0.045, 0.075, 0.02), matrix: mat([0, -0.012, 0.024]) });

  const out = { body: {}, bars: {} };
  out.body.paint = mergeUV(G.paint);
  out.body.trim = mergeUV(G.trim);
  out.body.metal = mergeUV(G.metal);
  out.body.mirror = mergeUV(G.mirror);
  out.body.mat = hull.mat;
  out.body.bottom = hull.bottom;
  out.body.seat = seatGeometry();
  out.bars.hw = mergeUV(B.hw);
  out.bars.grip = mergeUV(B.grip);
  out.bars.pad = mergeUV(B.pad);
  geoCache[key] = out;
  return out;
}

// Moto de agua completa. opts: { body, stripe, side, bottom, suit, vest, helmet, player, number, hq, lowTex }
export function buildJetski(opts, envMap) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const M = sharedMats(envMap);
  const livery = makeLiveryTexture(opts, (opts.player ? 2048 : 1024) / (opts.lowTex ? 2 : 1));
  const paintOpts = { map: livery, roughness: 0.3, metalness: 0, envMap, envMapIntensity: 1.0 };
  const paint = opts.hq
    ? new THREE.MeshPhysicalMaterial({ ...paintOpts, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.06 })
    : new THREE.MeshStandardMaterial(paintOpts);
  const bottom = new THREE.MeshStandardMaterial({ color: opts.bottom ?? 0x24272d, roughness: 0.4, metalness: 0, envMap, envMapIntensity: 0.8 });
  const seatMat = new THREE.MeshStandardMaterial({ map: makeSeatTexture(opts.stripe, opts.lowTex ? 256 : 512), roughness: 0.5, metalness: 0, envMap, envMapIntensity: 0.55 });

  const Gs = jetskiGeometries(!!opts.player);
  const add = (geo, m, parent = body) => { const o = new THREE.Mesh(geo, m); parent.add(o); return o; };
  const hull = add(Gs.body.paint, paint);
  add(Gs.body.trim, M.trim);
  add(Gs.body.metal, M.darkMetal);
  add(Gs.body.mirror, M.mirror);
  add(Gs.body.mat, M.mat);
  add(Gs.body.bottom, bottom);
  add(Gs.body.seat, seatMat);

  // manillar (gira con la direccion)
  const bars = new THREE.Group();
  bars.position.set(0, GRIP_Y, GRIP_Z);
  body.add(bars);
  add(Gs.bars.hw, M.hw, bars);
  add(Gs.bars.grip, M.grip, bars);
  add(Gs.bars.pad, M.carbon, bars);

  const parts = { root, body, bars, hull, paint };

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
    const glow = new THREE.MeshBasicMaterial({ color: 0x45d9ff, toneMapped: false });
    add(mergeUV([
      { geo: new THREE.CapsuleGeometry(0.003, 0.3, 2, 6), matrix: mat([0, 0.905, -0.578], [0, 0, Math.PI / 2]) },
      { geo: new THREE.CapsuleGeometry(0.0025, 0.14, 2, 6), matrix: mat([0, GRIP_Y + 0.011, GRIP_Z + 0.062], [0, 0, Math.PI / 2]) },
    ]), glow);
    // pantalla TFT del tablero y visera tintada
    const dash = add(new THREE.PlaneGeometry(0.25, 0.1), new THREE.MeshBasicMaterial({ map: makeDashTexture(), toneMapped: false }));
    dash.position.set(0, 0.917, -0.625);
    dash.rotation.x = -1.25;
    const visor = add(rbox(0.3, 0.012, 0.07, 0.005), M.glass);
    visor.position.set(0, 0.932, -0.705);
    visor.rotation.x = 0.18;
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
