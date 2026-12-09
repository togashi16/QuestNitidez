// Manos con guantes de carreras sobre una malla de mano articulada real
// (modelo "generic-hand" de WebXR Input Profiles, licencia W3C; ver models/LICENSE-hands.md).
// La mano se cierra sobre un cilindro (puño del manillar o mango del mando) con un
// pequeño solucionador de contacto y se expresa en el "grip space" de WebXR:
// -Z a lo largo del mango hacia el pulgar, +X hacia el dorso (mano derecha), +Y hacia el brazo.
import * as THREE from 'three';
import { GLTFLoader } from './GLTFLoader.js';
import { makeGloveTextures } from './glovetex.js';

const F4 = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const CHAINS = {
  thumb: ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
};
for (const f of F4) CHAINS[f] = [`${f}-metacarpal`, `${f}-phalanx-proximal`, `${f}-phalanx-intermediate`, `${f}-phalanx-distal`, `${f}-tip`];
// radio de la piel + guante en cada falange (m)
const SEG_R = { proximal: 0.0105, intermediate: 0.0095, distal: 0.0085 };

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);

function gltfJsonToGlb(json) {
  const buf = json.buffers[0];
  const uri = buf.uri || '';
  const comma = uri.indexOf(',');
  if (!uri.startsWith('data:') || comma < 0) throw new Error('glTF sin buffer embebido');
  const raw = atob(uri.slice(comma + 1));
  const bin = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bin[i] = raw.charCodeAt(i);
  delete buf.uri;
  const enc = new TextEncoder().encode(JSON.stringify(json));
  const jl = (enc.length + 3) & ~3, bl = (bin.length + 3) & ~3;
  const out = new ArrayBuffer(12 + 8 + jl + 8 + bl);
  const dv = new DataView(out), u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.byteLength, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
  u8.fill(0x20, 20, 20 + jl); u8.set(enc, 20);
  const o = 20 + jl;
  dv.setUint32(o, bl, true); dv.setUint32(o + 4, 0x004e4942, true);
  u8.set(bin, o + 8);
  return out;
}

let assets = null;
export async function loadHandAssets(base = './models/') {
  if (assets) return assets;
  // Los modelos van como glTF JSON con el buffer embebido (data URI). Se decodifica aquí y se
  // rearma un GLB en memoria, así no hace falta pedir el data URI por red (CSP).
  const get = async (n) => {
    const r = await fetch(base + n);
    if (!r.ok) throw new Error('No se pudo cargar ' + n);
    return gltfJsonToGlb(await r.json());
  };
  const [left, right] = await Promise.all([get('hand-left.gltf.json'), get('hand-right.gltf.json')]);
  assets = { left, right, tex: null };
  return assets;
}

function wp(o) { return o.getWorldPosition(new THREE.Vector3()); }
function distToLine(p, c, a) {
  _v.subVectors(p, c);
  _w.copy(a).multiplyScalar(_v.dot(a));
  return _v.sub(_w).length();
}
function segDist(A, Bp, c, a) {
  let m = Infinity;
  for (let i = 1; i <= 6; i++) m = Math.min(m, distToLine(_w.lerpVectors(A, Bp, i / 6).clone(), c, a));
  return m;
}

async function rigHand(buffer) {
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buffer.slice(0), './');
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  let mesh = null;
  root.traverse((o) => { if (o.isSkinnedMesh) mesh = o; });
  const B = {};
  mesh.skeleton.bones.forEach((b) => (B[b.name] = b));
  // la malla trae todas las articulaciones sueltas: se encadenan conservando la pose
  for (const f in CHAINS) {
    let parent = B.wrist;
    for (const n of CHAINS[f]) { parent.attach(B[n]); parent = B[n]; }
  }
  for (const b of mesh.skeleton.bones) b.userData.rest = b.quaternion.clone();
  mesh.frustumCulled = false;
  return { root, mesh, B };
}

function setFlex(b, ang, abd = 0) {
  b.quaternion.copy(b.userData.rest);
  if (abd) b.quaternion.multiply(_q.setFromAxisAngle(AY, abd));
  b.quaternion.multiply(_q.setFromAxisAngle(AX, -ang));
}

// Cierra los dedos sobre un cilindro (centro c, eje a, radio R) en el espacio de la armadura.
function solveWrap(h, c, a, R, spread) {
  const { B, root } = h;
  const res = {};
  for (const f of F4) {
    const ch = CHAINS[f];
    const segs = [[ch[1], ch[2], 'proximal'], [ch[2], ch[3], 'intermediate'], [ch[3], ch[4], 'distal']];
    const angs = [];
    setFlex(B[ch[1]], 0, spread[f] || 0);
    for (const n of ch.slice(2)) setFlex(B[n], 0);
    for (const [j, nxt, kind] of segs) {
      const bone = B[j];
      let ang = 0;
      const abd = j === ch[1] ? spread[f] || 0 : 0;
      for (; ang < 1.75; ang += 0.02) {
        setFlex(bone, ang, abd);
        root.updateMatrixWorld(true);
        const d = segDist(wp(bone), wp(B[nxt]), c, a);
        if (d < R + SEG_R[kind]) break;
      }
      angs.push(ang);
    }
    res[f] = angs;
  }
  return res;
}

function solveThumb(h, c, a, R, target) {
  const { B, root } = h;
  const [m, p, d, t] = CHAINS.thumb.map((n) => B[n]);
  let best = null;
  for (let fx = -0.2; fx <= 0.9; fx += 0.1) {
    for (let ab = -0.8; ab <= 0.8; ab += 0.1) {
      setFlex(m, fx, ab);
      setFlex(p, 0); setFlex(d, 0);
      root.updateMatrixWorld(true);
      // el metacarpiano no debe atravesar el cilindro
      if (segDist(wp(m), wp(p), c, a) < R + 0.016) continue;
      const angs = [];
      for (const [bone, nxt] of [[p, d], [d, t]]) {
        let ang = 0;
        for (; ang < 1.4; ang += 0.03) {
          setFlex(bone, ang);
          root.updateMatrixWorld(true);
          if (segDist(wp(bone), wp(nxt), c, a) < R + 0.0105) break;
        }
        angs.push(ang);
      }
      const err = wp(t).distanceTo(target) + Math.max(0, angs[0] - 0.9) * 0.02;
      if (!best || err < best.err) best = { err, fx, ab, angs };
    }
  }
  return best;
}

function applyPose(h, pose, k = 1, kIndex = k) {
  const { B } = h;
  for (const f of F4) {
    const ch = CHAINS[f];
    const kk = f === 'index-finger' ? kIndex : k;
    const base = pose.relax[f], full = pose.fingers[f];
    for (let i = 0; i < 3; i++) setFlex(B[ch[i + 1]], base[i] + (full[i] - base[i]) * kk, i === 0 ? pose.spread[f] || 0 : 0);
  }
  const th = pose.thumb;
  setFlex(B['thumb-metacarpal'], th.fx, th.ab);
  setFlex(B['thumb-phalanx-proximal'], th.angs[0] * (0.55 + 0.45 * k));
  setFlex(B['thumb-phalanx-distal'], th.angs[1] * (0.55 + 0.45 * k));
}

// Construye una mano enguantada en el grip space.
// kind: 'bar' (puño del manillar, cierre completo) o 'controller' (mango del mando de Quest).
export async function createGloveHand(side, kind, envMap) {
  const A = await loadHandAssets();
  const h = await rigHand(side === 'right' ? A.right : A.left);
  const { B, root, mesh } = h;
  const s = side === 'right' ? 1 : -1;
  root.updateMatrixWorld(true);
  if (!A.tex) A.tex = makeGloveTextures(mesh, B);

  // ejes de la mano en reposo (convencion de articulaciones WebXR: -Z hacia la punta, +Y dorso)
  const qW = B.wrist.getWorldQuaternion(new THREE.Quaternion());
  const dorsal = AY.clone().applyQuaternion(qW);
  const fwd = AZ.clone().negate().applyQuaternion(qW);
  const mcp = F4.map((f) => wp(B[CHAINS[f][1]]));
  const palmC = mcp.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(0.25);
  // eje del cilindro: del meñique hacia el indice, inclinado en diagonal por la palma
  const axis = mcp[0].clone().sub(mcp[3]).normalize();
  // el extremo del indice avanza hacia los dedos y el del meñique baja hacia la muñeca
  const tilt = kind === 'bar' ? 0.08 : 0.2;
  const sg = Math.sign(new THREE.Vector3().crossVectors(dorsal, axis).dot(fwd)) || 1;
  axis.applyAxisAngle(dorsal, tilt * sg).normalize();
  const R = kind === 'bar' ? 0.0175 : 0.0185;
  const c = palmC.clone().addScaledVector(dorsal, -(R + 0.0175)).addScaledVector(fwd, kind === 'bar' ? -0.004 : -0.008);
  const spread = { 'index-finger': 0.04 * s, 'middle-finger': 0.0, 'ring-finger': -0.05 * s, 'pinky-finger': -0.12 * s };
  const fingers = solveWrap(h, c, axis, R, spread);
  const relax = {};
  for (const f of F4) relax[f] = fingers[f].map((x, i) => x * (kind === 'bar' ? 0.75 : [0.35, 0.5, 0.45][i]));
  if (kind === 'controller') relax['index-finger'] = fingers['index-finger'].map((x, i) => x * [0.35, 0.35, 0.3][i]);
  // el pulgar se apoya sobre la falange media del indice / mango
  const ip = wp(B[CHAINS['index-finger'][2]]);
  const thumbTarget = kind === 'bar'
    ? ip.clone().addScaledVector(dorsal, 0.004).addScaledVector(axis, 0.006)
    : c.clone().addScaledVector(axis, 0.055).addScaledVector(dorsal, 0.03);
  const thumb = solveThumb(h, c, axis, R, thumbTarget);
  const pose = { fingers, relax, thumb, spread };
  applyPose(h, pose, 1, 1);
  root.updateMatrixWorld(true);

  // marco grip: origen en el eje junto al dedo medio, -Z hacia el pulgar, +X dorso (derecha)
  const ax = axis.clone();
  const toThumb = wp(B['thumb-tip']).sub(c).dot(ax) > 0 ? 1 : -1;
  const zg = ax.clone().multiplyScalar(-toThumb);
  const mid = wp(B[CHAINS['middle-finger'][2]]);
  const o = c.clone().addScaledVector(ax, mid.clone().sub(c).dot(ax));
  let xg = dorsal.clone().multiplyScalar(s);
  xg.addScaledVector(zg, -xg.dot(zg)).normalize();
  const yg = new THREE.Vector3().crossVectors(zg, xg).normalize();
  const M = new THREE.Matrix4().makeBasis(xg, yg, zg).setPosition(o).invert();
  root.applyMatrix4(M);

  const group = new THREE.Group();
  group.add(root);
  const T = A.tex;
  mesh.material = new THREE.MeshStandardMaterial({
    map: T.map, normalMap: T.normal, roughnessMap: T.rough, roughness: 1, metalness: 0,
    envMap, envMapIntensity: 0.45,
  });

  // piezas duras del guante: se construyen colgadas de los huesos y luego se hornean
  // en una sola malla con piel rigida (un hueso por pieza) que comparte el esqueleto
  const C = (color) => ({ color: new THREE.Color(color) });
  const parts = {
    shellMat: C(0x17191d), tpuMat: C(0x15171b), whiteMat: C(0x1a1c20), blueMat: C(0xc3c9d2), sleeveMat: C(0x2a4fb8),
    cuffMat: C(0x2453c9), watchMat: C(0x101114),
  };
  addArmor(h, parts, s);
  const cuff = addCuff(h, parts, s, kind === 'bar');
  // reloj en la muñeca izquierda (la caja se hornea, la pantalla se añade luego con su propio material)
  const watchAt = new THREE.Vector3(cuff.cx, cuff.cy + cuff.ry * 1.2 + 0.0045, cuff.z0 + 0.04);
  if (s < 0) {
    const wb = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 10), parts.watchMat);
    wb.scale.set(0.0165, 0.0056, 0.0195);
    wb.position.copy(watchAt);
    cuff.group.add(wb);
  }
  const armor = bakeRigidParts(h, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.06, envMap, envMapIntensity: 0.6 }));

  // direccion del antebrazo (eje +Z de la muñeca) en el grip space
  group.updateMatrixWorld(true);
  const forearm = AZ.clone().applyQuaternion(B.wrist.getWorldQuaternion(new THREE.Quaternion())).normalize();
  const api = {
    group, side, kind, mesh, forearm,
    setGrip(k, kIndex = k) { applyPose(h, pose, k, kIndex); },
    armor,
  };
  api.setGrip(1, 1);
  if (s < 0) {
    const w = makeWatchFace();
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.023, 0.027), new THREE.MeshBasicMaterial({ map: w.texture, toneMapped: false }));
    scr.rotation.x = -Math.PI / 2;
    scr.position.copy(watchAt).add(new THREE.Vector3(0, 0.0058, 0));
    B.wrist.add(scr);
    api.setWatch = w.draw;
  }
  return api;
}

// esfera del reloj: posicion en carrera y tiempo
function makeWatchFace() {
  const c = document.createElement('canvas');
  c.width = 96; c.height = 112;
  const g = c.getContext('2d');
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  let last = '';
  function draw(pos = 1, of = 6, time = 0) {
    const s = Math.floor(time);
    const key = `${pos}|${of}|${s}`;
    if (key === last) return;
    last = key;
    g.fillStyle = '#04121c'; g.fillRect(0, 0, 96, 112);
    g.strokeStyle = '#2fd2ff'; g.lineWidth = 5;
    g.beginPath(); g.arc(48, 56, 40, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - (pos - 1) / Math.max(1, of - 1)) * 0.999); g.stroke();
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'italic 900 40px system-ui, Arial';
    g.fillText(`P${pos}`, 48, 50);
    g.fillStyle = '#8fefff'; g.font = '700 17px system-ui, Arial';
    g.fillText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, 48, 82);
    texture.needsUpdate = true;
  }
  draw();
  return { texture, draw };
}

// Protector de nudillos (carcasa de carbono) y almohadillas TPU en las falanges.
function addArmor(h, P, s) {
  const { B } = h;
  // carcasa rigida: una cupula por nudillo unidas por un puente, colgada del metacarpiano medio
  const host = B['middle-finger-metacarpal'];
  const hostQ = host.getWorldQuaternion(new THREE.Quaternion()).invert();
  const domes = [];
  for (const f of F4) {
    const mc = B[CHAINS[f][0]], kb = B[CHAINS[f][1]];
    const up = AY.clone().applyQuaternion(mc.getWorldQuaternion(new THREE.Quaternion()));
    const along = AZ.clone().applyQuaternion(mc.getWorldQuaternion(new THREE.Quaternion()));
    const p = wp(kb).addScaledVector(up, 0.0093).addScaledVector(along, 0.003);
    domes.push({ p: host.worldToLocal(p), up: up.applyQuaternion(hostQ), along: along.applyQuaternion(hostQ) });
  }
  const items = [];
  const ball = new THREE.SphereGeometry(1, 16, 10);
  for (const dm of domes) {
    const m = new THREE.Mesh(ball, P.shellMat);
    m.position.copy(dm.p);
    m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
      new THREE.Vector3().crossVectors(dm.up, dm.along).normalize(), dm.up, dm.along));
    m.scale.set(0.0086, 0.0034, 0.0098);
    host.add(m);
    items.push(m);
  }
  for (let i = 0; i < 3; i++) {
    const A0 = domes[i].p, B0 = domes[i + 1].p;
    const mid = A0.clone().add(B0).multiplyScalar(0.5);
    const dir = B0.clone().sub(A0);
    const len = dir.length();
    const up = domes[i].up.clone().add(domes[i + 1].up).normalize();
    const br = new THREE.Mesh(new THREE.CapsuleGeometry(1, 1, 4, 10), P.shellMat);
    const yx = dir.clone().normalize();
    br.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(up.clone().cross(yx).normalize(), yx, up));
    br.position.copy(mid).addScaledVector(up, -0.0012);
    br.scale.set(0.0085, len * 0.42, 0.0034);
    host.add(br);
  }
  // almohadillas TPU bajas sobre las falanges proximales
  for (const f of F4) {
    const b = B[CHAINS[f][1]], n = B[CHAINS[f][2]];
    const len = n.position.length();
    const pad = new THREE.Mesh(new THREE.CapsuleGeometry(1, 1.6, 4, 12), P.tpuMat);
    pad.rotation.x = Math.PI / 2;
    pad.scale.set(0.0062, len * 0.17, 0.0026);
    pad.position.set(0, 0.0082, -len * 0.5);
    b.add(pad);
    if (f === 'index-finger' || f === 'middle-finger') {
      const strip = new THREE.Mesh(new THREE.CapsuleGeometry(1, 2.2, 3, 8), P.blueMat);
      strip.rotation.x = Math.PI / 2;
      strip.scale.set(0.0014, len * 0.11, 0.0012);
      strip.position.set(0, 0.0104, -len * 0.5);
      b.add(strip);
    }
  }
  // protector del pulgar
  const tb = B['thumb-phalanx-proximal'], tn = B['thumb-phalanx-distal'];
  const tl = tn.position.length();
  const tp = new THREE.Mesh(new THREE.CapsuleGeometry(1, 1.6, 4, 12), P.tpuMat);
  tp.rotation.x = Math.PI / 2;
  tp.scale.set(0.0068, tl * 0.17, 0.0028);
  tp.position.set(0, 0.0088, -tl * 0.5);
  tb.add(tp);
}

// Puño del guante (neopreno con cierre de velcro) y, opcional, la manga del antebrazo.
function addCuff(h, P, s, withSleeve) {
  const { B, mesh } = h;
  const wrist = B.wrist;
  // medir la seccion de la muñeca en el espacio del hueso
  const pos = mesh.geometry.attributes.position;
  const inv = new THREE.Matrix4().copy(wrist.matrixWorld).invert();
  const toW = new THREE.Matrix4().copy(mesh.matrixWorld);
  let xmin = 1, xmax = -1, ymin = 1, ymax = -1, zmax = -1;
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, p);
    p.applyMatrix4(toW).applyMatrix4(inv);
    if (p.z > zmax) zmax = p.z;
  }
  for (let i = 0; i < pos.count; i++) {
    mesh.getVertexPosition(i, p);
    p.applyMatrix4(toW).applyMatrix4(inv);
    if (p.z > zmax - 0.012) {
      xmin = Math.min(xmin, p.x); xmax = Math.max(xmax, p.x);
      ymin = Math.min(ymin, p.y); ymax = Math.max(ymax, p.y);
    }
  }
  const cx = (xmin + xmax) / 2, cy = (ymin + ymax) / 2;
  const rx = (xmax - xmin) / 2, ry = (ymax - ymin) / 2;
  const group = new THREE.Group();
  wrist.add(group);
  const tube = (z0, z1, k0, k1, mat, seg = 28) => {
    const g = new THREE.CylinderGeometry(1, 1, 1, seg, 1, false);
    const ps = g.attributes.position;
    for (let i = 0; i < ps.count; i++) {
      const yy = ps.getY(i) + 0.5; // 0..1
      const k = k0 + (k1 - k0) * yy;
      const z = z0 + (z1 - z0) * yy;
      ps.setXYZ(i, cx + ps.getX(i) * rx * k, cy + ps.getZ(i) * ry * k, z);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    group.add(m);
    return m;
  };
  const z0 = zmax - 0.022;
  tube(z0, z0 + 0.075, 1.09, 1.16, P.cuffMat);
  // ribete del borde
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 28), P.tpuMat);
  rim.scale.set(rx * 1.09, ry * 1.09, rx * 1.09);
  rim.position.set(cx, cy, z0);
  group.add(rim);
  // banda de velcro blanca con franja azul sobre el dorso
  const strap = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 28, 1, true, Math.PI - 1.1, 2.2), P.whiteMat);
  strap.rotation.x = Math.PI / 2;
  strap.scale.set(rx * 1.18, 0.03, ry * 1.19);
  strap.position.set(cx, cy, z0 + 0.04);
  group.add(strap);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 28, 1, true, Math.PI - 0.9, 1.8), P.blueMat);
  band.rotation.x = Math.PI / 2;
  band.scale.set(rx * 1.2, 0.008, ry * 1.21);
  band.position.set(cx, cy, z0 + 0.04);
  group.add(band);
  if (withSleeve) {
    // manga del traje de neopreno hacia el codo
    tube(z0 + 0.07, z0 + 0.5, 1.14, 1.9, P.sleeveMat, 24);
  }
  return { group, cx, cy, rx, ry, z0 };
}

// Hornea los hijos (no huesos) de cada hueso en una SkinnedMesh rigida que comparte el esqueleto.
function bakeRigidParts(h, material) {
  const { mesh } = h;
  const sk = mesh.skeleton;
  const pos = [], nor = [], col = [], si = [], sw = [];
  const v = new THREE.Vector3(), n3 = new THREE.Matrix3();
  sk.bones.forEach((bone, bi) => {
    const rest = new THREE.Matrix4().copy(sk.boneInverses[bi]).invert();
    const kids = bone.children.filter((o) => !o.isBone);
    for (const k of kids) {
      k.traverse((o) => {
        if (!o.isMesh) return;
        const stack = [];
        for (let cur = o; cur && cur !== bone; cur = cur.parent) { cur.updateMatrix(); stack.push(cur.matrix); }
        const M = rest.clone();
        for (let i = stack.length - 1; i >= 0; i--) M.multiply(stack[i]);
        n3.getNormalMatrix(M);
        const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
        const P = g.attributes.position, N = g.attributes.normal;
        const c = o.material.color;
        for (let i = 0; i < P.count; i++) {
          v.fromBufferAttribute(P, i).applyMatrix4(M); pos.push(v.x, v.y, v.z);
          v.fromBufferAttribute(N, i).applyMatrix3(n3).normalize(); nor.push(v.x, v.y, v.z);
          col.push(c.r, c.g, c.b);
          si.push(bi, 0, 0, 0); sw.push(1, 0, 0, 0);
        }
      });
      bone.remove(k);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  const armor = new THREE.SkinnedMesh(g, material);
  armor.bind(sk, new THREE.Matrix4());
  armor.frustumCulled = false;
  mesh.parent.add(armor);
  return armor;
}

// Monta una mano en el ancla del puño girandola sobre el eje del manillar para que el
// antebrazo apunte hacia el codo (dirBars, en el espacio del manillar).
export function mountOnBar(hand, anchor, dirBars) {
  const d = dirBars.clone().normalize().applyQuaternion(anchor.quaternion.clone().invert());
  hand.group.rotation.set(0, 0, Math.atan2(d.y, d.x) - Math.atan2(hand.forearm.y, hand.forearm.x));
  anchor.add(hand.group);
}
