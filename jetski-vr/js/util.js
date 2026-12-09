// Utilidades: aleatorio con semilla, ruido, interpolaciones y fusion de geometrias.
import * as THREE from 'three';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const damp = (a, b, rate, dt) => b + (a - b) * Math.exp(-rate * dt);
export const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

export function fbm(x, y, oct = 5) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * noise2(x * f + i * 17.3, y * f - i * 9.1);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}

export function ridged(x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * (1 - Math.abs(noise2(x * f + 3.7 * i, y * f + 1.3 * i)));
    n += a;
    a *= 0.5;
    f *= 2.1;
  }
  return s / n;
}

// Fusiona geometrias (cada una con color por vertice opcional) en una sola.
// items: [{ geo, color?, matrix? }]
export function mergeGeometries(items) {
  const pos = [], nor = [], col = [];
  const m3 = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  for (const it of items) {
    let g = it.geo.index ? it.geo.toNonIndexed() : it.geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color;
    const M = it.matrix || null;
    if (M) m3.getNormalMatrix(M);
    if (it.color !== undefined) c.set(it.color);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i);
      if (M) v.applyMatrix4(M);
      pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i);
      if (M) v.applyMatrix3(m3).normalize();
      nor.push(v.x, v.y, v.z);
      if (C && it.color === undefined) col.push(C.getX(i), C.getY(i), C.getZ(i));
      else col.push(c.r, c.g, c.b);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

export function mat(pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1]) {
  const m = new THREE.Matrix4();
  m.compose(
    new THREE.Vector3(...pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'YXZ')),
    new THREE.Vector3(...scl)
  );
  return m;
}

// Color hex -> vec3 en espacio sRGB (para mezclar niebla tras la conversion de color, como three.js)
export function srgbVec(hex) {
  return new THREE.Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
}

// Normales suaves para geometrias no indexadas (promedia vertices en la misma posicion)
export function smoothNormals(geo) {
  const P = geo.attributes.position;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const N = geo.attributes.normal;
  const acc = new Map();
  const key = (i) => `${Math.round(P.getX(i) * 1e4)},${Math.round(P.getY(i) * 1e4)},${Math.round(P.getZ(i) * 1e4)}`;
  for (let i = 0; i < P.count; i++) {
    const k = key(i);
    const a = acc.get(k) || [0, 0, 0];
    a[0] += N.getX(i); a[1] += N.getY(i); a[2] += N.getZ(i);
    acc.set(k, a);
  }
  for (let i = 0; i < P.count; i++) {
    const a = acc.get(key(i));
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    N.setXYZ(i, a[0] / l, a[1] / l, a[2] / l);
  }
  N.needsUpdate = true;
  return geo;
}
