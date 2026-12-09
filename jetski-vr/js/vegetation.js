// Vegetacion y rocas con texturas fotograficas (escaneos CC0 de ambientCG, ver textures/CREDITOS.md):
// cocoteros con tronco anillado y frondas pinnadas, arboles de selva hechos de racimos de hojas,
// matas bajas y rocas de granito con proyeccion triplanar.
import * as THREE from 'three';
import { rng, smoothstep, fbm } from './util.js';

const AW = 2048;
// region del atlas en pixeles, metida unos texeles para que el mipmap no mezcle regiones vecinas
const reg = (x, y, w, h, m = 4) => ({ u0: (x + m) / AW, u1: (x + w - m) / AW, v0: 1 - (y + h - m) / AW, v1: 1 - (y + m) / AW });
export const ATLAS = {
  fronds: [reg(0, 0, 1024, 400), reg(1024, 0, 1024, 400), reg(0, 400, 1024, 400)],
  dry: reg(1024, 400, 1024, 400),
  bushes: [0, 1, 2, 3].map((i) => reg(i * 512, 800, 512, 224)),
  clumps: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => reg((i % 4) * 512, 1024 + Math.floor(i / 4) * 512, 512, 512)),
  solid: [2030 / AW, 1 - 18 / AW],
};

export async function loadNatureTextures(renderer, base = './textures/') {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const get = async (name, srgb, repeat = true) => {
    const t = await loader.loadAsync(base + name);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    return t;
  };
  const [veg, canopy, sand, rock, rockN, bark] = await Promise.all([
    get('vegetacion.webp', true, false), get('dosel.jpg', true), get('arena.jpg', false),
    get('roca.jpg', false), get('roca_n.jpg', false), get('tronco_palmera.jpg', true),
  ]);
  return { veg, canopy, sand, rock, rockN, bark };
}

// constructor sencillo de geometria indexada
class GB {
  constructor() { this.p = []; this.n = []; this.uv = []; this.c = []; this.i = []; }
  v(p, n, u, v, c) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.uv.push(u, v);
    if (typeof c === 'number') this.c.push(c, c, c); else this.c.push(c[0], c[1], c[2]);
    return this.p.length / 3 - 1;
  }
  quad(a, b, c, d) { this.i.push(a, b, c, c, b, d); }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------- cocotero ----------------
// tronco curvado hacia +X (cada instancia lo orienta hacia el mar), copa de frondas y cocos
export function palmGeometries(seed, lite = false) {
  const R = rng(seed);
  const trunk = new GB(), crown = new GB();
  const H = 8.2 + R() * 2.6, lean = 0.9 + R() * 1.7, ph = R() * 6;
  const center = (t) => V3(lean * Math.pow(t, 1.8) + 0.12 * Math.sin(t * 4 + ph), t * H, 0.12 * Math.sin(t * 3.3 + ph));
  const radius = (t) => 0.15 + 0.07 * (1 - t) + 0.17 * Math.exp(-t * 16);
  const SEG = lite ? 7 : 10, RAD = lite ? 6 : 8;
  let arc = 0, prev = center(0);
  const ring0 = [];
  for (let j = 0; j <= SEG; j++) {
    const t = j / SEG, c = center(t);
    arc += c.distanceTo(prev); prev = c;
    const tan = center(Math.min(1, t + 0.02)).sub(center(Math.max(0, t - 0.02))).normalize();
    const bx = V3(0, 0, 1).cross(tan).normalize();
    const bz = tan.clone().cross(bx).normalize();
    const ao = (0.62 + 0.38 * smoothstep(0, 0.12, t)) * (1 - 0.3 * smoothstep(0.88, 1, t));
    for (let i = 0; i <= RAD; i++) {
      const a = (i / RAD) * Math.PI * 2;
      const n = bx.clone().multiplyScalar(Math.cos(a)).addScaledVector(bz, Math.sin(a));
      const p = c.clone().addScaledVector(n, radius(t) * (1 + 0.05 * Math.sin(a * 3 + j * 1.3)));
      ring0.push(trunk.v(p, n, (i / RAD) * 2, arc / 1.6, ao));
    }
  }
  for (let j = 0; j < SEG; j++) for (let i = 0; i < RAD; i++) {
    const a = j * (RAD + 1) + i;
    trunk.quad(a, a + 1, a + RAD + 1, a + RAD + 2);
  }
  const top = center(1);
  const up = center(1).sub(center(0.96)).normalize();
  // cuello de la copa (bases de las hojas) y cocos, oscuros, con la misma corteza
  {
    const base = trunk.p.length / 3;
    const bx = V3(0, 0, 1).cross(up).normalize(), bz = up.clone().cross(bx).normalize();
    for (let j = 0; j <= 2; j++) {
      const r = [0.2, 0.33, 0.12][j], y = [-0.25, 0.25, 0.55][j];
      for (let i = 0; i <= RAD; i++) {
        const a = (i / RAD) * Math.PI * 2;
        const n = bx.clone().multiplyScalar(Math.cos(a)).addScaledVector(bz, Math.sin(a));
        trunk.v(top.clone().addScaledVector(up, y).addScaledVector(n, r), n, (i / RAD) * 2, j * 0.35, [0.42, 0.4, 0.26]);
      }
    }
    for (let j = 0; j < 2; j++) for (let i = 0; i < RAD; i++) {
      const a = base + j * (RAD + 1) + i;
      trunk.quad(a, a + 1, a + RAD + 1, a + RAD + 2);
    }
    const ico = new THREE.IcosahedronGeometry(0.14, 0);
    const ip = ico.attributes.position;
    const nc = lite ? 3 : 4 + Math.floor(R() * 4);
    for (let k = 0; k < nc; k++) {
      const a = (k / nc) * Math.PI * 2 + R() * 0.5;
      const cc = top.clone().add(V3(Math.cos(a) * 0.26, -0.2 - R() * 0.2, Math.sin(a) * 0.26));
      const col = R() < 0.5 ? [0.5, 0.52, 0.2] : [0.45, 0.33, 0.16];
      const o = trunk.p.length / 3;
      for (let i = 0; i < ip.count; i++) {
        const n = V3(ip.getX(i), ip.getY(i), ip.getZ(i)).normalize();
        trunk.v(cc.clone().add(V3(ip.getX(i), ip.getY(i) * 1.15, ip.getZ(i))), n, 0.3 + n.x * 0.05, 0.3 + n.y * 0.05, col);
      }
      for (let i = 0; i < ip.count; i += 3) trunk.i.push(o + i, o + i + 1, o + i + 2);
    }
  }
  // frondas: de las jovenes (erguidas) a las viejas (colgando, alguna seca)
  const NF = lite ? 13 + Math.floor(R() * 2) : 17 + Math.floor(R() * 4);
  const hub = top.clone().add(V3(0, 0.3, 0));
  for (let f = 0; f < NF; f++) {
    const age = f / (NF - 1);
    const az = f * 2.39996 + R() * 0.35;
    const el = lerp(1.15, -0.5, age) + (R() - 0.5) * 0.22;
    const droop = lerp(0.75, 1.35, age) + R() * 0.3;
    const L = (3.6 + R() * 1.2) * (age < 0.15 ? 0.72 : 1);
    const reg = age > 0.85 && R() < 0.75 ? ATLAS.dry : ATLAS.fronds[Math.floor(R() * 3)];
    const ca = Math.cos(az), sa = Math.sin(az);
    const lat = V3(-sa, 0, ca);
    const S = lite ? 5 : 7, w = L * 0.195;
    const p = top.clone().add(V3(ca * 0.12, 0.25 - age * 0.35, sa * 0.12));
    const rows = [];
    for (let k = 0; k <= S; k++) {
      const s = k / S;
      const pitch = el - droop * Math.pow(s, 1.35);
      const dir = V3(Math.cos(pitch) * ca, Math.sin(pitch), Math.cos(pitch) * sa);
      const sideV = lat.clone().applyAxisAngle(dir, (R() - 0.5) * 0.25 * s);
      const upS = sideV.clone().cross(dir).normalize();
      if (upS.y < 0) upS.negate();
      const fold = 0.42 + 0.3 * s;
      const rad = p.clone().sub(hub).normalize();
      const nrm = upS.clone().multiplyScalar(0.7).addScaledVector(rad, 0.6).add(V3(0, 0.45, 0)).normalize();
      const ao = (0.62 + 0.38 * smoothstep(0, 0.4, s)) * (reg === ATLAS.dry ? 0.9 : 1);
      const u = lerp(reg.u0, reg.u1, s);
      const vm = (reg.v0 + reg.v1) / 2;
      const ew = w * Math.cos(fold), ed = w * Math.sin(fold);
      rows.push([
        crown.v(p.clone().addScaledVector(sideV, ew).addScaledVector(upS, -ed), nrm, u, reg.v1, ao * 0.92),
        crown.v(p.clone().addScaledVector(upS, 0.02), nrm, u, vm, ao),
        crown.v(p.clone().addScaledVector(sideV, -ew).addScaledVector(upS, -ed), nrm, u, reg.v0, ao * 0.92),
      ]);
      p.addScaledVector(dir, L / S);
    }
    for (let k = 0; k < S; k++) {
      crown.quad(rows[k][0], rows[k][1], rows[k + 1][0], rows[k + 1][1]);
      crown.quad(rows[k][1], rows[k][2], rows[k + 1][1], rows[k + 1][2]);
    }
  }
  return { trunk: trunk.geo(), crown: crown.geo(), height: H };
}

// ---------------- arbol de selva: racimos de hojas alrededor de un nucleo opaco ----------------
function fibDirs(n, minY) {
  const out = [];
  for (let i = 0; out.length < n && i < n * 4; i++) {
    const y = 1 - (i + 0.5) / (n * 1.6) * 2;
    if (y < minY) break;
    const r = Math.sqrt(1 - y * y), a = i * 2.39996;
    out.push(V3(Math.cos(a) * r, y, Math.sin(a) * r));
  }
  return out;
}

export function jungleTreeGeometry(seed, lite = false) {
  const R = rng(seed);
  const g = new GB();
  const [su, sv] = ATLAS.solid;
  // tronco (casi no se ve)
  const tr = new THREE.CylinderGeometry(0.3, 0.48, 6.2, 5, 1, true);
  {
    const P = tr.attributes.position, N = tr.attributes.normal, o = g.p.length / 3;
    for (let i = 0; i < P.count; i++) g.v(V3(P.getX(i), P.getY(i) + 3, P.getZ(i)), V3(N.getX(i), N.getY(i), N.getZ(i)), su, sv, [0.55, 0.42, 0.3]);
    for (let i = 0; i < tr.index.count; i++) g.i.push(o + tr.index.getX(i));
  }
  const blobs = lite
    ? [[0, 7.6, 0, 3.6, 6], [1.9, 6.5, 1.0, 2.6, 4], [-1.6, 6.8, -1.1, 2.8, 4]]
    : [[0, 7.6, 0, 3.6, 7], [1.9, 6.5, 1.0, 2.6, 5], [-1.6, 6.8, -1.1, 2.8, 5], [0.3, 9.4, -0.5, 2.1, 4]];
  const ico = new THREE.IcosahedronGeometry(1, 0);
  const IP = ico.attributes.position;
  const tmpN = V3();
  for (const [x, y, z, r, K] of blobs) {
    const c = V3(x, y, z);
    // nucleo aplastado con la parte central (opaca) de un racimo de hojas
    const o = g.p.length / 3;
    const cr = ATLAS.clumps[Math.floor(R() * 8)];
    const cu = (cr.u0 + cr.u1) / 2, cv = (cr.v0 + cr.v1) / 2, hw = (cr.u1 - cr.u0) * 0.2;
    for (let i = 0; i < IP.count; i++) {
      const d = V3(IP.getX(i), IP.getY(i), IP.getZ(i));
      const p = c.clone().add(V3(d.x * r * 0.7, d.y * r * 0.55, d.z * r * 0.7));
      const uu = cu + (d.x + d.y * 0.5) * hw, vv = cv + (d.z - d.y * 0.5) * hw;
      g.v(p, d.normalize().add(V3(0, 0.6, 0)).normalize(), uu, vv, 0.58 + 0.3 * smoothstep(-1, 1, d.y));
    }
    for (let i = 0; i < IP.count; i += 3) g.i.push(o + i, o + i + 1, o + i + 2);
    // tarjetas de hojas orientadas hacia fuera, mas dos cruzadas por el centro
    const dirs = fibDirs(K, -0.45);
    const cards = dirs.map((d) => ({ d, size: r * (1.2 + R() * 0.35), off: r * (0.5 + R() * 0.15) }));
    cards.push({ d: V3(1, 0.15, 0).normalize(), size: r * 2.1, off: 0 }, { d: V3(0, 0.15, 1).normalize(), size: r * 2.1, off: 0 });
    for (const { d, size, off } of cards) {
      const cc = c.clone().add(V3(d.x * off, d.y * off * 0.8, d.z * off));
      const t1 = (Math.abs(d.y) > 0.9 ? V3(1, 0, 0) : V3(0, 1, 0)).cross(d).normalize();
      t1.applyAxisAngle(d, (R() - 0.5) * 1.6);
      const t2 = d.clone().cross(t1).normalize();
      const rg = ATLAS.clumps[Math.floor(R() * 8)];
      const ids = [];
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const p = cc.clone().addScaledVector(t1, a * size / 2).addScaledVector(t2, b * size / 2);
        tmpN.copy(p).sub(c);
        tmpN.y /= 0.75;
        const n = tmpN.clone().normalize();
        const ao = 0.62 + 0.38 * smoothstep(-0.8, 0.9, n.y);
        n.y += 0.7;
        n.normalize();
        ids.push(g.v(p, n, a < 0 ? rg.u0 : rg.u1, b < 0 ? rg.v0 : rg.v1, ao));
      }
      g.quad(ids[0], ids[1], ids[2], ids[3]);
    }
  }
  return g.geo();
}

// ---------------- mata baja: tres planos cruzados y uno inclinado encima ----------------
export function bushGeometry(seed) {
  const R = rng(seed);
  const g = new GB();
  const W = 2.6, Hh = W * 224 / 512;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI + R() * 0.3;
    const ax = V3(Math.cos(a), 0, Math.sin(a));
    const rg = ATLAS.bushes[Math.floor(R() * 4)];
    const ids = [];
    for (const [s, h] of [[-1, 0], [1, 0], [-1, 1], [1, 1]]) {
      const p = ax.clone().multiplyScalar(s * W / 2).add(V3(0, h * Hh - 0.12, 0));
      const n = V3(p.x * 0.6, 0.9, p.z * 0.6).normalize();
      ids.push(g.v(p, n, s < 0 ? rg.u0 : rg.u1, h ? rg.v1 : rg.v0, h ? 1.05 : 0.62));
    }
    g.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  const rg = ATLAS.clumps[Math.floor(R() * 8)];
  const ids = [];
  for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const p = V3(a * 0.85, Hh * 0.78 + b * 0.12, b * 0.85);
    ids.push(g.v(p, V3(a * 0.3, 1, b * 0.3).normalize(), a < 0 ? rg.u0 : rg.u1, b < 0 ? rg.v0 : rg.v1, 0.95));
  }
  g.quad(ids[0], ids[1], ids[2], ids[3]);
  return g.geo();
}

// ---------------- roca: icosaedro deformado con ruido crestado ----------------
export function rockGeometry(seed) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const v = V3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm(v.x * 1.2 + seed, v.y * 1.2 + v.z * 0.8 - seed, 4);
    const facet = Math.abs(fbm(v.x * 2.6 - seed, v.z * 2.6 + v.y, 2));
    v.multiplyScalar(1 + n * 0.42 - facet * 0.12);
    v.y *= 0.7;
    if (v.y < -0.25) v.y = -0.25 + (v.y + 0.25) * 0.3;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute('uv');
  // normales suavizadas soldando vertices coincidentes
  const merged = mergeByPosition(ng);
  merged.computeVertexNormals();
  const P = merged.attributes.position;
  const col = [];
  for (let i = 0; i < P.count; i++) {
    const y = P.getY(i);
    const k = 0.62 + 0.38 * smoothstep(-0.25, 0.35, y);
    col.push(k, k * 0.98, k * 0.95);
  }
  merged.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  merged.computeBoundingSphere();
  return merged;
}

function mergeByPosition(geo) {
  const P = geo.attributes.position;
  const map = new Map(), pos = [], idx = [];
  for (let i = 0; i < P.count; i++) {
    const key = `${P.getX(i).toFixed(4)},${P.getY(i).toFixed(4)},${P.getZ(i).toFixed(4)}`;
    let k = map.get(key);
    if (k === undefined) { k = pos.length / 3; map.set(key, k); pos.push(P.getX(i), P.getY(i), P.getZ(i)); }
    idx.push(k);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  return out;
}

// ---------------- materiales ----------------
export function foliageMaterial(tex, alphaToCoverage) {
  const m = new THREE.MeshLambertMaterial({
    map: tex.veg, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.42, alphaToCoverage,
  });
  // las hojas usan la normal "volumetrica" de la copa por las dos caras (sin invertirla en la cara trasera)
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      #ifdef DOUBLE_SIDED
        normal *= faceDirection;
      #endif`);
  };
  return m;
}

export function barkMaterial(tex) {
  return new THREE.MeshLambertMaterial({ map: tex.bark, vertexColors: true });
}

// roca con color y relieve proyectados en los tres ejes del mundo (sin costuras)
export function rockMaterial(tex) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, color: 0x9a9284 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRock = { value: tex.rock };
    sh.uniforms.uRockN = { value: tex.rockN };
    sh.vertexShader = 'varying vec3 vTriW;\nvarying vec3 vTriN;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 triW = vec4(transformed, 1.0);
      mat3 triM = mat3(modelMatrix);
      #ifdef USE_INSTANCING
        triW = instanceMatrix * triW;
        triM = triM * mat3(instanceMatrix);
      #endif
      vTriW = (modelMatrix * triW).xyz;
      vTriN = normalize(triM * objectNormal);`);
    sh.fragmentShader = 'uniform sampler2D uRock, uRockN;\nvarying vec3 vTriW;\nvarying vec3 vTriN;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `
        vec3 triN = normalize(vTriN);
        vec3 triB = pow(abs(triN), vec3(4.0));
        triB /= triB.x + triB.y + triB.z;
        vec2 uvX = vTriW.zy * 0.22, uvY = vTriW.xz * 0.22, uvZ = vTriW.xy * 0.22;
        vec3 rockC = texture2D(uRock, uvX).rgb * triB.x + texture2D(uRock, uvY).rgb * triB.y + texture2D(uRock, uvZ).rgb * triB.z;
        diffuseColor.rgb *= rockC * 2.0;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 tX = texture2D(uRockN, uvX).xyz * 2.0 - 1.0;
          vec3 tY = texture2D(uRockN, uvY).xyz * 2.0 - 1.0;
          vec3 tZ = texture2D(uRockN, uvZ).xyz * 2.0 - 1.0;
          vec3 nX = vec3(tX.xy * 0.9 + triN.zy, abs(triN.x)).zyx;
          vec3 nY = vec3(tY.xy * 0.9 + triN.xz, abs(triN.y)).xzy;
          vec3 nZ = vec3(tZ.xy * 0.9 + triN.xy, abs(triN.z));
          nX.x *= sign(triN.x); nY.y *= sign(triN.y); nZ.z *= sign(triN.z);
          vec3 wN = normalize(nX * triB.x + nY * triB.y + nZ * triB.z);
          normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);
        }`);
  };
  return m;
}
