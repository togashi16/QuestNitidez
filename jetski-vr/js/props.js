// Decorado: palmeras, selva, rocas, hotel, gradas con publico, boyas, arco de salida e islas lejanas.
import * as THREE from 'three';
import { rng, fbm, mergeGeometries, mat, smoothstep, clamp, smoothNormals } from './util.js';
import { makeWindowsTexture, makeBannerTexture } from './textures.js';
import { waveHeight } from './waves.js';
import { GATE_HALF } from './track.js';
import { palmGeometries, jungleTreeGeometry as photoTreeGeometry, bushGeometry, rockGeometry as photoRockGeometry, foliageMaterial, barkMaterial, rockMaterial } from './vegetation.js';

const UP = new THREE.Vector3(0, 1, 0);

// ---------- geometrias base ----------
function palmGeometry() {
  const items = [];
  const segs = 5, H = 9;
  let prev = new THREE.Vector3(0, 0, 0);
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const p = new THREE.Vector3(Math.sin(t * 1.4) * 1.6, t * H, 0);
    const d = p.clone().sub(prev);
    const len = d.length();
    const g = new THREE.CylinderGeometry(0.17 - t * 0.05, 0.22 - t * 0.05, len * 1.04, 6, 1, true);
    const q = new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize());
    const m = new THREE.Matrix4().compose(prev.clone().add(p).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
    items.push({ geo: g, color: i % 2 ? 0x8a6a45 : 0x7a5c3a, matrix: m });
    prev = p;
  }
  const top = prev.clone();
  // cocos
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    items.push({ geo: new THREE.IcosahedronGeometry(0.22, 0), color: 0x5b4a22, matrix: mat([top.x + Math.cos(a) * 0.25, top.y - 0.35, Math.sin(a) * 0.25]) });
  }
  // hojas
  const fronds = 8;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + (f % 2) * 0.2;
    const len = 4.2 + (f % 3) * 0.5;
    const pos = [];
    const steps = 6;
    const ca = Math.cos(a), sa = Math.sin(a);
    const pt = (s, side) => {
      const r = s * len;
      const droop = Math.pow(s, 1.7) * 2.6 - s * 0.6;
      const w = Math.sin(Math.min(1, s * 1.15) * Math.PI) * 0.75 * side;
      const fold = Math.abs(side) * 0.18;
      return [top.x + ca * r - sa * w, top.y - droop + fold, sa * r + ca * w];
    };
    for (let s = 0; s < steps; s++) {
      const s0 = s / steps, s1 = (s + 1) / steps;
      const c0 = pt(s0, 0), c1 = pt(s1, 0);
      for (const side of [-1, 1]) {
        const e0 = pt(s0, side), e1 = pt(s1, side);
        pos.push(...c0, ...e0, ...c1, ...c1, ...e0, ...e1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    items.push({ geo: g, color: f % 2 ? 0x3f8a2e : 0x4f9a34 });
  }
  return mergeGeometries(items);
}

function jungleTreeGeometry(detail) {
  const items = [];
  items.push({ geo: new THREE.CylinderGeometry(0.35, 0.5, 6, 5), color: 0x4a3a28, matrix: mat([0, 3, 0]) });
  const blobs = [[0, 7.5, 0, 3.6, detail], [1.8, 6.6, 0.9, 2.6, 0], [-1.5, 6.9, -1.0, 2.8, 0]];
  for (const [x, y, z, r, det] of blobs) {
    const g = new THREE.IcosahedronGeometry(r, det);
    const p = g.attributes.position;
    const colors = [];
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const vy = p.getY(i) / r;
      p.setXYZ(i, p.getX(i) * 1.05, p.getY(i) * 0.82, p.getZ(i) * 1.05);
      c.setHex(0x2d6a24).lerp(new THREE.Color(0x5e9a3a), smoothstep(-0.6, 0.9, vy));
      colors.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    smoothNormals(g);
    items.push({ geo: g, matrix: mat([x, y, z]) });
  }
  return mergeGeometries(items);
}

function rockGeometry(seed) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm(v.x * 1.3 + seed, v.y * 1.3 + v.z * 0.7, 3);
    v.multiplyScalar(1 + n * 0.45);
    v.y *= 0.72;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  smoothNormals(g);
  const colors = [];
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    c.setHex(0xa39a8a).lerp(new THREE.Color(0x6b6355), smoothstep(0.3, -0.6, p.getY(i)));
    colors.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return mergeGeometries([{ geo: g }]);
}

function buoyGeometry(top, band) {
  const items = [];
  items.push({ geo: new THREE.CylinderGeometry(0.62, 0.66, 0.5, 14), color: 0xe9e9e9, matrix: mat([0, 0.05, 0]) });
  items.push({ geo: new THREE.CylinderGeometry(0.55, 0.6, 0.9, 14, 1, true), color: band, matrix: mat([0, 0.75, 0]) });
  items.push({ geo: new THREE.CylinderGeometry(0.55, 0.55, 0.5, 14, 1, true), color: top, matrix: mat([0, 1.45, 0]) });
  items.push({ geo: new THREE.SphereGeometry(0.55, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2), color: top, matrix: mat([0, 1.7, 0]) });
  return mergeGeometries(items);
}

// ---------- colocacion ----------
export function createProps({ scene, terrain, track, quality, renderer, nature = null }) {
  const R = rng(1234);
  const colliders = [];
  const { x0, z0, S } = terrain.bounds;
  const cx = track.center.x, cz = track.center.y;
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  // --- palmeras ---
  const palmPts = [];
  for (let tries = 0; tries < 60000 && palmPts.length < 520 * quality; tries++) {
    const x = cx + (R() - 0.5) * 1700, z = cz + (R() - 0.5) * 1700;
    const h = terrain.heightAt(x, z), c = terrain.coastAt(x, z);
    if (h < 0.7 || h > 14 || c < 4 || c > 95) continue;
    if (terrain.normalAt(x, z).y < 0.88) continue;
    palmPts.push([x, h, z]);
  }
  const isl = terrain.islet;
  for (let i = 0; i < 7; i++) {
    const a = R() * Math.PI * 2, r = R() * isl.r * 0.55;
    const x = isl.x + Math.cos(a) * r, z = isl.z + Math.sin(a) * r;
    palmPts.push([x, terrain.heightAt(x, z), z]);
  }
  const aToC = !!renderer?.getContext().getContextAttributes()?.antialias;
  const leafMat = nature ? foliageMaterial(nature, aToC) : null;
  if (nature) {
    // cocoteros fotograficos: tres variantes, cada una con tronco y copa instanciados, inclinados hacia el mar
    const barkMat = barkMaterial(nature);
    const lite = quality < 1;
    const variants = [palmGeometries(11, lite), palmGeometries(23, lite), palmGeometries(37, lite)];
    const buckets = variants.map(() => []);
    palmPts.forEach((p, i) => buckets[i % variants.length].push(p));
    variants.forEach((v, k) => {
      const list = buckets[k];
      const tm = new THREE.InstancedMesh(v.trunk, barkMat, list.length);
      const cm = new THREE.InstancedMesh(v.crown, leafMat, list.length);
      list.forEach(([x, h, z], i) => {
        const n = terrain.normalAt(x, z);
        const hl = Math.hypot(n.x, n.z);
        const yaw = hl > 0.015 ? Math.atan2(-n.z, n.x) + (R() - 0.5) * 1.3 : R() * Math.PI * 2;
        dummy.position.set(x, h - 0.15, z);
        dummy.rotation.set(0, yaw, 0);
        const s = 0.82 + R() * 0.42;
        dummy.scale.set(s, s * (0.88 + R() * 0.26), s);
        dummy.updateMatrix();
        tm.setMatrixAt(i, dummy.matrix);
        cm.setMatrixAt(i, dummy.matrix);
        { const g = 0.85 + R() * 0.3; tm.setColorAt(i, tint.setRGB(g, g * (0.96 + R() * 0.06), g * (0.9 + R() * 0.1))); }
        cm.setColorAt(i, tint.setRGB(0.86 + R() * 0.22, 0.9 + R() * 0.16, 0.8 + R() * 0.25));
      });
      tm.computeBoundingSphere();
      cm.computeBoundingSphere();
      tm.name = cm.name = 'palmeras';
      scene.add(tm, cm);
    });
  } else {
    const palms = new THREE.InstancedMesh(palmGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), palmPts.length);
    palmPts.forEach(([x, h, z], i) => {
      dummy.position.set(x, h - 0.2, z);
      dummy.rotation.set((R() - 0.5) * 0.12, R() * Math.PI * 2, (R() - 0.5) * 0.12);
      const s = 0.8 + R() * 0.55;
      dummy.scale.set(s, s * (0.9 + R() * 0.3), s);
      dummy.updateMatrix();
      palms.setMatrixAt(i, dummy.matrix);
      palms.setColorAt(i, tint.setRGB(0.85 + R() * 0.3, 0.88 + R() * 0.25, 0.8 + R() * 0.2));
    });
    palms.name = 'palmeras';
    scene.add(palms);
  }

  // --- selva ---
  const treePts = [];
  const want = Math.round(2600 * quality);
  for (let tries = 0; tries < 120000 && treePts.length < want; tries++) {
    const r = Math.sqrt(R()) * 1250;
    const a = R() * Math.PI * 2;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    const h = terrain.heightAt(x, z);
    if (h < 2.6) continue;
    const ny = terrain.normalAt(x, z).y;
    if (ny < 0.5) continue;
    if (fbm(x * 0.01, z * 0.01, 2) < -0.35 && R() < 0.6) continue;
    treePts.push([x, h, z]);
  }
  // en bloques de 3x3 para que la camara descarte los que no ve
  const treeGeo = nature ? photoTreeGeometry(5, quality < 1) : jungleTreeGeometry(1);
  const treeMat = nature ? leafMat : new THREE.MeshLambertMaterial({ vertexColors: true });
  const cells = new Map();
  for (const p of treePts) {
    const key = Math.min(2, Math.max(0, Math.floor((p[0] - cx + 1250) / 834))) * 3 + Math.min(2, Math.max(0, Math.floor((p[2] - cz + 1250) / 834)));
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(p);
  }
  for (const list of cells.values()) {
    const trees = new THREE.InstancedMesh(treeGeo, treeMat, list.length);
    list.forEach(([x, h, z], i) => {
      const s = 1.0 + R() * 1.4;
      dummy.position.set(x, h - 2.2 * s, z);
      dummy.rotation.set(0, R() * Math.PI * 2, 0);
      dummy.scale.set(s, s * (0.8 + R() * 0.5), s);
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
      if (nature) { const k = 0.82 + R() * 0.36, y = R() * 0.22; trees.setColorAt(i, tint.setRGB(k * (0.88 + y), k * (0.96 + y * 0.3), k * (0.82 - y * 0.3))); }
      else trees.setColorAt(i, tint.setRGB(0.75 + R() * 0.45, 0.85 + R() * 0.3, 0.65 + R() * 0.35));
    });
    trees.computeBoundingSphere();
    trees.name = 'selva';
    scene.add(trees);
  }

  // --- matas bajas entre la playa y la selva ---
  if (nature) {
    const bushPts = [];
    for (let tries = 0; tries < 60000 && bushPts.length < 460 * quality; tries++) {
      const x = cx + (R() - 0.5) * 1600, z = cz + (R() - 0.5) * 1600;
      const h = terrain.heightAt(x, z), c = terrain.coastAt(x, z);
      if (h < 1.1 || h > 10 || c < 3 || c > 90) continue;
      if (terrain.normalAt(x, z).y < 0.8) continue;
      bushPts.push([x, h, z]);
    }
    const bushes = new THREE.InstancedMesh(bushGeometry(3), leafMat, bushPts.length);
    bushPts.forEach(([x, h, z], i) => {
      dummy.position.set(x, h, z);
      dummy.rotation.set(0, R() * Math.PI * 2, 0);
      const s = 0.7 + R() * 0.9;
      dummy.scale.set(s, s * (0.8 + R() * 0.5), s);
      dummy.updateMatrix();
      bushes.setMatrixAt(i, dummy.matrix);
      const k = 0.85 + R() * 0.3;
      bushes.setColorAt(i, tint.setRGB(k * 0.95, k, k * 0.85));
    });
    bushes.computeBoundingSphere();
    bushes.name = 'matas';
    scene.add(bushes);
  }

  // --- rocas ---
  const rockGeo = nature ? photoRockGeometry(3.3) : rockGeometry(3.3);
  const rockPts = [];
  for (let tries = 0; tries < 60000 && rockPts.length < 230; tries++) {
    const x = cx + (R() - 0.5) * 1600, z = cz + (R() - 0.5) * 1600;
    const c = terrain.coastAt(x, z), h = terrain.heightAt(x, z);
    if (c < -14 || c > 10 || h < -4) continue;
    if (track.distanceTo(x, z) < GATE_HALF + 25) continue;
    const big = R() < 0.25;
    const s = big ? 2.5 + R() * 3.5 : 0.6 + R() * 1.6;
    rockPts.push([x, h, z, s]);
  }
  // rocas grandes en la orilla oeste, cerca de la salida (como en la imagen)
  for (let i = 0; i < 14; i++) {
    const z = -60 - R() * 260;
    for (let x = -60; x > -400; x -= 3) {
      if (terrain.heightAt(x, z) > -1.2) {
        const xx = x + (R() - 0.3) * 10;
        rockPts.push([xx, terrain.heightAt(xx, z), z, 2.5 + R() * 4]);
        break;
      }
    }
  }
  const rocks = new THREE.InstancedMesh(rockGeo, nature ? rockMaterial(nature) : new THREE.MeshLambertMaterial({ vertexColors: true }), rockPts.length);
  rockPts.forEach(([x, h, z, s], i) => {
    dummy.position.set(x, Math.min(h, 0.5) - s * 0.25, z);
    dummy.rotation.set(R() * 0.5, R() * Math.PI * 2, R() * 0.5);
    dummy.scale.set(s * (0.8 + R() * 0.5), s * (0.7 + R() * 0.6), s * (0.8 + R() * 0.5));
    dummy.updateMatrix();
    rocks.setMatrixAt(i, dummy.matrix);
    { const v = 0.8 + R() * 0.4; rocks.setColorAt(i, tint.setRGB(v, v * (0.95 + R() * 0.08), v * (0.9 + R() * 0.1))); }
    if (h < 0.5) colliders.push({ x, z, r: s * 1.05 });
  });
  rocks.computeBoundingSphere();
  rocks.name = 'rocas';
  scene.add(rocks);

  // --- buscar orilla desde un punto del circuito hacia fuera ---
  function shoreFrom(i, side, minH = 1.2) {
    const nx = track.leftX(i) * side, nz = track.leftZ(i) * side;
    for (let d = 20; d < 500; d += 2) {
      const x = track.px[i] + nx * d, z = track.pz[i] + nz * d;
      if (terrain.heightAt(x, z) > minH) return { x, z, nx, nz, d };
    }
    return null;
  }

  // --- gradas con publico ---
  const standMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const crowdList = [];
  const stands = [];
  function addStand(i, side, len) {
    const s = shoreFrom(i, side, 1.0);
    if (!s) return;
    const g = new THREE.Group();
    const items = [];
    const tiers = 9, depth = 1.6, rise = 0.75;
    for (let t = 0; t < tiers; t++) {
      items.push({ geo: new THREE.BoxGeometry(len, rise, depth), color: t % 2 ? 0x2a63b8 : 0x3473c9, matrix: mat([0, 2.2 + t * rise, t * depth]) });
      items.push({ geo: new THREE.BoxGeometry(len, 0.08, 0.2), color: 0xf4f4f4, matrix: mat([0, 2.2 + t * rise + rise / 2, t * depth - depth / 2 + 0.1]) });
    }
    items.push({ geo: new THREE.BoxGeometry(len + 2, 2.6, tiers * depth + 2), color: 0xdedbd2, matrix: mat([0, 0.6, (tiers * depth) / 2 - 1]) });
    items.push({ geo: new THREE.BoxGeometry(len + 2, 8, 1), color: 0xcfcac0, matrix: mat([0, 4 + (tiers * rise) / 2, tiers * depth]) });
    const roofY = 2.2 + tiers * rise + 4.2;
    items.push({ geo: new THREE.BoxGeometry(len + 6, 0.35, tiers * depth + 6), color: 0xf7f7f5, matrix: mat([0, roofY, (tiers * depth) / 2 - 1.5], [-0.08, 0, 0]) });
    for (let k = -2; k <= 2; k++) items.push({ geo: new THREE.CylinderGeometry(0.25, 0.25, roofY, 8), color: 0xbfbfbf, matrix: mat([k * (len / 4.4), roofY / 2, tiers * depth - 0.5]) });
    items.push({ geo: new THREE.BoxGeometry(len, 1.1, 0.15), color: 0xd7262e, matrix: mat([0, 2.6, -0.95]) });
    g.add(new THREE.Mesh(mergeGeometries(items), standMat));
    // pancarta
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(len * 0.8, len * 0.1), new THREE.MeshBasicMaterial({ map: makeBannerTexture('OLA TURBO · GRAN PREMIO TROPICAL'), fog: true }));
    ban.position.set(0, roofY + 1.8, tiers * depth / 2 - 1);
    ban.rotation.y = Math.PI;
    g.add(ban);
    const ang = Math.atan2(s.nx, s.nz);
    const gy = Math.max(terrain.heightAt(s.x, s.z), 0.6);
    g.position.set(s.x + s.nx * 4, gy - 0.4, s.z + s.nz * 4);
    g.rotation.y = ang;
    scene.add(g);
    g.updateMatrixWorld(true);
    stands.push(g);
    const pr = rng(i * 7 + 3);
    for (let t = 0; t < tiers; t++) for (let x = -len / 2 + 0.6; x < len / 2 - 0.4; x += 0.75) {
      if (pr() < 0.18) continue;
      const lp = new THREE.Vector3(x + (pr() - 0.5) * 0.2, 2.2 + t * rise + rise / 2 + 0.45, t * depth + 0.15);
      crowdList.push({ p: lp.applyMatrix4(g.matrixWorld), rot: ang, ph: pr() * 6.28 });
    }
  }
  addStand(Math.round(track.N * 0.09), 1, 64);
  addStand(track.gates[4], -1, 52);
  addStand(track.gates[9], -1, 40);

  const crowdGeo = mergeGeometries([
    { geo: new THREE.BoxGeometry(0.42, 0.55, 0.28), color: 0xffffff, matrix: mat([0, 0, 0]) },
    { geo: new THREE.IcosahedronGeometry(0.15, 0), color: 0xe8b890, matrix: mat([0, 0.42, 0]) },
  ]);
  const crowd = new THREE.InstancedMesh(crowdGeo, new THREE.MeshLambertMaterial({ vertexColors: true }), crowdList.length);
  const shirt = [0xff4040, 0xffd23f, 0xffffff, 0x38b6ff, 0xff7ab8, 0x55e07a, 0xff8a2a, 0x2a2a2a];
  crowdList.forEach((c, i) => {
    dummy.position.copy(c.p);
    dummy.rotation.set(0, c.rot, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    crowd.setMatrixAt(i, dummy.matrix);
    crowd.setColorAt(i, tint.setHex(shirt[(i * 7919) % shirt.length]));
  });
  crowd.name = 'publico';
  scene.add(crowd);

  // --- hotel y cabañas ---
  const winTex = makeWindowsTexture();
  const hotelMat = new THREE.MeshLambertMaterial({ map: winTex });
  const roofMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const hotelSpots = [[-0.03, 1], [0.13, 1], [0.32, -1], [0.55, -1], [0.72, -1], [0.95, 1]];
  const roofItems = [];
  for (const [f, side] of hotelSpots) {
    const i = Math.round(((f + 1) % 1) * track.N) % track.N;
    const s = shoreFrom(i, side, 4);
    if (!s) continue;
    const x = s.x + s.nx * 30, z = s.z + s.nz * 30;
    const h = terrain.heightAt(x, z);
    const w = 22 + R() * 14, hh = 9 + R() * 14, d = 12;
    const g = new THREE.BoxGeometry(w, hh + 8, d);
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * w / 8, uv.getY(k) * (hh + 8) / 8);
    const m = new THREE.Mesh(g, hotelMat);
    m.position.set(x, h + (hh + 8) / 2 - 4, z);
    m.rotation.y = Math.atan2(s.nx, s.nz);
    scene.add(m);
    roofItems.push({ geo: new THREE.BoxGeometry(w + 1.5, 0.6, d + 1.5), color: 0xb9b2a4, matrix: mat([x, h + hh + 4.3, z], [0, m.rotation.y, 0]) });
  }
  // cabañas de playa con techo de paja
  for (let k = 0; k < 16; k++) {
    const i = Math.floor(R() * track.N);
    const s = shoreFrom(i, R() < 0.5 ? 1 : -1, 0.9);
    if (!s) continue;
    const x = s.x + s.nx * (8 + R() * 10), z = s.z + s.nz * (8 + R() * 10);
    const h = terrain.heightAt(x, z);
    if (h > 5) continue;
    roofItems.push({ geo: new THREE.CylinderGeometry(1.7, 1.7, 2.4, 8), color: 0xe9dcc0, matrix: mat([x, h + 1.2, z]) });
    roofItems.push({ geo: new THREE.ConeGeometry(3.2, 2.2, 8), color: 0xb08a4e, matrix: mat([x, h + 3.4, z]) });
  }
  const roofs = new THREE.Mesh(mergeGeometries(roofItems), roofMat);
  scene.add(roofs);

  // --- islas lejanas ---
  function farIsland(x, z, rad, hgt, seed) {
    const g = new THREE.CircleGeometry(rad, 64, 0, Math.PI * 2);
    g.rotateX(-Math.PI / 2);
    const sub = new THREE.BufferGeometry();
    const rings = 16, segs = 64;
    const pos = [], col = [];
    const c = new THREE.Color();
    for (let r = 0; r <= rings; r++) for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2, t = r / rings;
      const n = fbm(Math.cos(a) * 2 + seed, Math.sin(a) * 2 + t * 3, 4);
      const rr = rad * t * (1 + n * 0.35);
      const hh = Math.pow(1 - t, 1.6) * hgt * (0.8 + n * 0.5) - 6 * t * t;
      pos.push(x + Math.cos(a) * rr, hh, z + Math.sin(a) * rr);
      c.setHex(0x2f5f2a).lerp(new THREE.Color(0xd9c99a), smoothstep(0.85, 1, t));
      col.push(c.r, c.g, c.b);
    }
    const idx = [];
    for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
      const a = r * (segs + 1) + s, b = a + 1, cc = a + segs + 1, d = cc + 1;
      idx.push(a, b, cc, b, d, cc);
    }
    sub.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    sub.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    sub.setIndex(idx);
    sub.computeVertexNormals();
    g.dispose();
    return sub;
  }
  const isles = new THREE.Mesh(
    mergeGeometries([{ geo: farIsland(900, -2350, 650, 280, 1.7) }, { geo: farIsland(-1400, -2000, 520, 210, 4.2) }, { geo: farIsland(2300, -900, 480, 170, 8.1) }]),
    new THREE.MeshLambertMaterial({ vertexColors: true })
  );
  scene.add(isles);

  // --- boyas ---
  const yellowGeo = buoyGeometry(0x3fae3a, 0xffd400);
  const redGeo = buoyGeometry(0xffd23f, 0xf04a24);
  const buoyMat = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: 0x333333 });
  const buoyList = [];
  track.gates.forEach((gi, k) => {
    if (k === 0) return;
    for (const side of [1, -1]) {
      buoyList.push({
        type: side > 0 ? 0 : 1,
        bx: track.px[gi] + track.leftX(gi) * GATE_HALF * side,
        bz: track.pz[gi] + track.leftZ(gi) * GATE_HALF * side,
      });
    }
  });
  // boyas de borde entre puertas
  for (let i = 18; i < track.N; i += 26) {
    const near = track.gates.some((g) => Math.abs(g - i) < 10);
    if (near) continue;
    const side = (i / 26) % 2 < 1 ? 1 : -1;
    const off = GATE_HALF + 8 + R() * 6;
    buoyList.push({ type: side > 0 ? 0 : 1, bx: track.px[i] + track.leftX(i) * off * side, bz: track.pz[i] + track.leftZ(i) * off * side });
  }
  for (const b of buoyList) {
    b.ox = 0; b.oz = 0; b.vx = 0; b.vz = 0; b.ph = R() * 6.28;
    colliders.push(b.col = { x: b.bx, z: b.bz, r: 0.75, buoy: b });
  }
  const yb = buoyList.filter((b) => b.type === 0), rb = buoyList.filter((b) => b.type === 1);
  const yMesh = new THREE.InstancedMesh(yellowGeo, buoyMat, yb.length);
  const rMesh = new THREE.InstancedMesh(redGeo, buoyMat, rb.length);
  yMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  yMesh.frustumCulled = rMesh.frustumCulled = false;
  scene.add(yMesh, rMesh);

  function updateBuoys(dt, t) {
    const upd = (list, mesh) => {
      list.forEach((b, i) => {
        b.vx += (-b.ox * 6 - b.vx * 2.5) * dt;
        b.vz += (-b.oz * 6 - b.vz * 2.5) * dt;
        b.ox += b.vx * dt;
        b.oz += b.vz * dt;
        const x = b.bx + b.ox, z = b.bz + b.oz;
        b.col.x = x; b.col.z = z;
        const y = waveHeight(x, z, t);
        dummy.position.set(x, y - 0.35, z);
        dummy.rotation.set(Math.sin(t * 1.3 + b.ph) * 0.12 + b.vz * 0.05, 0, Math.cos(t * 1.1 + b.ph) * 0.12 - b.vx * 0.05);
        dummy.scale.setScalar(1.25);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    };
    upd(yb, yMesh);
    upd(rb, rMesh);
  }

  // --- arco de salida/meta ---
  const arch = new THREE.Group();
  const span = GATE_HALF + 3;
  const archItems = [];
  for (const side of [-1, 1]) {
    for (let k = 0; k < 6; k++) archItems.push({ geo: new THREE.CylinderGeometry(1.0, 1.05, 1.5, 16), color: k % 2 ? 0xffffff : 0xd7262e, matrix: mat([side * span, 0.75 + k * 1.5, 0]) });
  }
  const torus = new THREE.TorusGeometry(span, 1.0, 12, 40, Math.PI);
  archItems.push({ geo: torus, color: 0xd7262e, matrix: mat([0, 9, 0], [0, 0, 0], [1, 0.36, 1]) });
  archItems.push({ geo: new THREE.CylinderGeometry(1.4, 1.4, 0.6, 16), color: 0xffd23f, matrix: mat([-span, 0.1, 0]) });
  archItems.push({ geo: new THREE.CylinderGeometry(1.4, 1.4, 0.6, 16), color: 0xffd23f, matrix: mat([span, 0.1, 0]) });
  arch.add(new THREE.Mesh(mergeGeometries(archItems), new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 30 })));
  const banTex = makeBannerTexture('SALIDA · META');
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(span * 1.5, 2.6), new THREE.MeshBasicMaterial({ map: banTex, side: THREE.DoubleSide }));
  banner.position.set(0, 12.3, 0);
  banner.rotation.y = Math.PI;
  arch.add(banner);
  // semaforo de salida
  const lights = [];
  for (let k = 0; k < 3; k++) {
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshBasicMaterial({ color: 0x330000 }));
    l.position.set((k - 1) * 1.4, 10.0, -0.6);
    arch.add(l);
    lights.push(l);
  }
  const gi0 = 0;
  arch.position.set(track.px[gi0], 0, track.pz[gi0]);
  arch.rotation.y = Math.atan2(track.tx[gi0], track.tz[gi0]);
  scene.add(arch);
  for (const side of [-1, 1]) colliders.push({ x: track.px[0] + track.leftX(0) * span * side, z: track.pz[0] + track.leftZ(0) * span * side, r: 1.4 });

  function setLights(n, go) {
    lights.forEach((l, k) => l.material.color.setHex(go ? 0x22ff55 : k < n ? 0xff2020 : 0x330000));
  }

  // copas de las palmeras para el campo de alturas del trazado de rayos
  const canopy = palmPts.map(([x, h, z]) => ({ x, z, top: h + 9, r: 3.8 }));
  return { colliders, updateBuoys, setLights, buoyList, canopy };
}
