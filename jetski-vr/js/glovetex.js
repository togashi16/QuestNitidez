// Texturas del guante de carreras pintadas sobre el mapa UV de la malla de mano.
// Cada pixel del mapa UV se rasteriza desde los triangulos para conocer su posicion y
// normal en la mano en reposo; el diseño (paneles, costuras, silicona, fuelles) se
// define en coordenadas anatomicas, asi queda nitido y sin depender de la distribucion UV.
import * as THREE from 'three';

const CH = [
  ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  ['index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip'],
  ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip'],
  ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip'],
  ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'],
];
const HAND = 5;

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hexColor = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const C = {
  black: hexColor(0x16171b), lycra: hexColor(0x111215), suede: hexColor(0x232428), patch: hexColor(0x2c2d32),
  silicone: hexColor(0x0a0a0b), white: hexColor(0xe6eaf0), blue: hexColor(0x1d56e6), stitch: hexColor(0x80868f),
  stitchW: hexColor(0xb4bcc7), pipe: hexColor(0x0d0e10),
};

export function makeGloveTextures(mesh, B, S = 1024) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position, nrm = geo.attributes.normal, uv = geo.attributes.uv;
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  const index = geo.index.array;
  const bones = mesh.skeleton.bones;
  const vtx = new THREE.Vector3();

  // marcos de reposo
  const frame = (name) => {
    const b = B[name];
    const m = b.matrixWorld;
    const o = new THREE.Vector3().setFromMatrixPosition(m);
    const x = new THREE.Vector3().setFromMatrixColumn(m, 0).normalize();
    const y = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize();
    const z = new THREE.Vector3().setFromMatrixColumn(m, 2).normalize();
    return { o, x, y, z };
  };
  const W = frame('wrist');
  const Fw = W.z.clone().negate();
  const chains = CH.map((names) => names.map(frame));
  const segLen = chains.map((ch) => ch.slice(0, -1).map((f, k) => f.o.distanceTo(ch[k + 1].o)));
  const boneChain = new Int8Array(bones.length).fill(HAND);
  const boneSeg = new Int8Array(bones.length).fill(0);
  bones.forEach((b, i) => {
    CH.forEach((names, c) => {
      const k = names.indexOf(b.name);
      if (k >= 0) { boneChain[i] = c; boneSeg[i] = Math.min(k, names.length - 2); }
    });
  });
  const SEG = chains.map((ch, c) => ch.slice(0, -1).map((f, k) => {
    const ax = ch[k + 1].o.clone().sub(f.o);
    const len = ax.length();
    ax.divideScalar(len);
    let acc = 0;
    for (let q = 1; q < k; q++) acc += segLen[c][q];
    return { ox: f.o.x, oy: f.o.y, oz: f.o.z, ax: ax.x, ay: ax.y, az: ax.z, len, acc, xx: f.x.x, xy: f.x.y, xz: f.x.z, yx: f.y.x, yy: f.y.y, yz: f.y.z };
  }));
  const rel = (p) => { const d = p.clone().sub(W.o); return [d.dot(W.x), d.dot(W.y), d.dot(Fw)]; };
  const mcpF = [1, 2, 3, 4].map((c) => rel(chains[c][1].o));
  const fK = mcpF.reduce((s, v) => s + v[2], 0) / 4;
  const aI = mcpF[0][0], aP = mcpF[3][0];
  const aMid = (aI + aP) / 2, aHalf = Math.abs(aI - aP) / 2;

  // vertices: posicion, normal, cadena dominante
  const n = pos.count;
  const VP = new Float32Array(n * 3), VN = new Float32Array(n * 3), VC = new Int8Array(n);
  let zMaxW = -1;
  for (let i = 0; i < n; i++) {
    VP[i * 3] = pos.getX(i); VP[i * 3 + 1] = pos.getY(i); VP[i * 3 + 2] = pos.getZ(i);
    VN[i * 3] = nrm.getX(i); VN[i * 3 + 1] = nrm.getY(i); VN[i * 3 + 2] = nrm.getZ(i);
    let best = 0, bw = -1;
    for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
    VC[i] = boneChain[best];
    vtx.set(VP[i * 3], VP[i * 3 + 1], VP[i * 3 + 2]);
    zMaxW = Math.max(zMaxW, -rel(vtx)[2]);
  }
  const fCuff = -zMaxW + 0.02; // por debajo de esta linea lo tapa el puño

  // escala mundo/UV
  let aw = 0, au = 0;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
    const e1 = new THREE.Vector3(VP[b * 3] - VP[a * 3], VP[b * 3 + 1] - VP[a * 3 + 1], VP[b * 3 + 2] - VP[a * 3 + 2]);
    const e2 = new THREE.Vector3(VP[c * 3] - VP[a * 3], VP[c * 3 + 1] - VP[a * 3 + 1], VP[c * 3 + 2] - VP[a * 3 + 2]);
    aw += e1.cross(e2).length() / 2;
    au += Math.abs((uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a))) / 2;
  }
  const mPerPx = Math.sqrt(aw / au) / S;

  // rasterizado de atributos en el espacio UV
  const NP = S * S;
  const PP = new Float32Array(NP * 3), PN = new Float32Array(NP * 3), PC = new Int8Array(NP).fill(-1);
  for (let t = 0; t < index.length; t += 3) {
    const ids = [index[t], index[t + 1], index[t + 2]];
    const X = ids.map((i) => uv.getX(i) * S - 0.5), Y = ids.map((i) => uv.getY(i) * S - 0.5);
    const cc = VC[ids[0]] === VC[ids[1]] || VC[ids[0]] === VC[ids[2]] ? VC[ids[0]] : VC[ids[1]];
    const x0 = Math.max(0, Math.floor(Math.min(...X)) - 1), x1 = Math.min(S - 1, Math.ceil(Math.max(...X)) + 1);
    const y0 = Math.max(0, Math.floor(Math.min(...Y)) - 1), y1 = Math.min(S - 1, Math.ceil(Math.max(...Y)) + 1);
    const den = (Y[1] - Y[2]) * (X[0] - X[2]) + (X[2] - X[1]) * (Y[0] - Y[2]);
    if (Math.abs(den) < 1e-9) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const l0 = ((Y[1] - Y[2]) * (x - X[2]) + (X[2] - X[1]) * (y - Y[2])) / den;
      const l1 = ((Y[2] - Y[0]) * (x - X[2]) + (X[0] - X[2]) * (y - Y[2])) / den;
      const l2 = 1 - l0 - l1;
      if (l0 < -0.04 || l1 < -0.04 || l2 < -0.04) continue;
      const p = y * S + x;
      if (PC[p] >= 0 && (l0 < 0 || l1 < 0 || l2 < 0)) continue;
      PC[p] = cc;
      for (let k = 0; k < 3; k++) {
        PP[p * 3 + k] = VP[ids[0] * 3 + k] * l0 + VP[ids[1] * 3 + k] * l1 + VP[ids[2] * 3 + k] * l2;
        PN[p * 3 + k] = VN[ids[0] * 3 + k] * l0 + VN[ids[1] * 3 + k] * l1 + VN[ids[2] * 3 + k] * l2;
      }
    }
  }

  // grano del tejido: ruido blanco en bloques de 2 px (barato y estable)
  const GS = S >> 1, GR = new Float32Array(GS * GS);
  let seed = 1234567;
  for (let i = 0; i < GR.length; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; GR[i] = seed / 2147483648 - 1; }
  // diseño por pixel
  const col = new Float32Array(NP * 3), hgt = new Float32Array(NP), rough = new Float32Array(NP);
  const P = new THREE.Vector3(), N = new THREE.Vector3(), d = new THREE.Vector3();
  const dash = (len = 0.0034) => ((P.x + P.y * 1.3 + P.z * 0.7) / len) % 1 < 0.58 ? 1 : 0;
  for (let p = 0; p < NP; p++) {
    const c = PC[p];
    if (c < 0) continue;
    P.set(PP[p * 3], PP[p * 3 + 1], PP[p * 3 + 2]);
    N.set(PN[p * 3], PN[p * 3 + 1], PN[p * 3 + 2]).normalize();
    const qx = P.x - W.o.x, qy = P.y - W.o.y, qz = P.z - W.o.z;
    const a = qx * W.x.x + qy * W.x.y + qz * W.x.z, f = qx * Fw.x + qy * Fw.y + qz * Fw.z;
    let color = C.black, h = 0, r = 0.78;
    const px = p % S, py = (p / S) | 0;
    const grain = GR[(py >> 1) * GS + (px >> 1)] * 0.6 + GR[((py >> 2) + 7) % GS * GS + ((px >> 2) + 3) % GS] * 0.4;

    // coordenadas del dedo (segmentos precalculados, sin reservar memoria por pixel)
    let seg = 0, L = -1, lat = 0, dseg = N.dot(W.y);
    if (c !== HAND) {
      const sg = SEG[c];
      let bestD = Infinity;
      for (let k = 0; k < sg.length; k++) {
        const q = sg[k];
        const dx = P.x - q.ox, dy = P.y - q.oy, dz = P.z - q.oz;
        const t = Math.min(q.len, Math.max(0, dx * q.ax + dy * q.ay + dz * q.az));
        const ex = dx - q.ax * t, ey = dy - q.ay * t, ez = dz - q.az * t;
        const dist = ex * ex + ey * ey + ez * ez;
        if (dist < bestD) {
          bestD = dist; seg = k;
          L = k === 0 ? t - q.len : q.acc + t;
          lat = dx * q.xx + dy * q.xy + dz * q.xz;
          dseg = N.x * q.yx + N.y * q.yy + N.z * q.yz;
        }
      }
    }
    const dorsalHand = N.dot(W.y);
    const onFinger = c !== HAND && L > 0.002;
    const dors = onFinger ? dseg : dorsalHand;

    if (f < fCuff - 0.004) {
      color = C.black; r = 0.8;
    } else if (!onFinger && dors > 0.05) {
      // ---- dorso de la mano ----
      const u = (a - aMid) / (aHalf + 0.012); // -1..1 a lo ancho
      const edgeK = fK - 0.017 - 0.006 * u * u;
      const latEdge = Math.min(aI + 0.004 - a, a - (aP - 0.03)) * (aI > aP ? 1 : -1);
      const inPanel = f < edgeK && f > fCuff - 0.004 && (aI > aP ? a < aI + 0.004 : a > aI - 0.004);
      const distEdge = Math.min(edgeK - f, Math.abs(aI + 0.004 * Math.sign(aI - aP) - a));
      if (inPanel) {
        color = C.white; r = 0.5; h = 0.00045;
        // franja azul diagonal y linea fina
        const sl = (f - fCuff) - (u * (a > aMid ? 1 : 1)) * 0.012 - 0.022;
        const band = Math.abs(sl);
        if (band < 0.0065) { color = C.blue; r = 0.42; }
        else if (Math.abs(sl - 0.012) < 0.0018) { color = C.blue; r = 0.42; }
        // perforaciones de ventilacion
        if (sl > 0.016 && distEdge > 0.006) {
          const gx = a / 0.0034, gy = f / 0.0034;
          const ox = gx - Math.round(gx), oy = gy - Math.round(gy + (Math.round(gx) % 2) * 0.5) ;
          if (ox * ox + oy * oy < 0.05) { color = mix3(C.white, [0.25, 0.27, 0.3], 0.8); h -= 0.0004; }
        }
        // ribete negro y costura
        if (distEdge < 0.0022) { color = C.pipe; h = 0.0006; r = 0.6; }
        else if (Math.abs(distEdge - 0.0042) < 0.00045 && dash()) { color = C.stitchW; h -= 0.00025; }
      } else {
        // zona de nudillos: fuelle elastico
        color = C.lycra; r = 0.75;
        const ridge = Math.sin((f - fK) / 0.0024 * Math.PI);
        h = 0.00025 * ridge;
        color = mix3(color, [0.04, 0.04, 0.05], 0.3 + 0.3 * ridge);
      }
    } else if (onFinger && dors > 0.25) {
      // ---- dorso de los dedos ----
      const l1 = segLen[c][1] || 0.04;
      const l2 = segLen[c][2] || 0.025;
      color = C.black; r = 0.72;
      if (seg === 1 && L > 0.006 && L < l1 - 0.006) {
        // base acolchada (la pieza TPU va encima)
        color = mix3(C.black, C.white, 0.08); h = 0.0003;
        if (Math.abs(Math.abs(lat) - 0.0072) < 0.0005 && dash()) { color = C.stitch; h = 0; }
      }
      // fuelles en las articulaciones
      const jointPIP = Math.abs(L - l1), jointDIP = Math.abs(L - l1 - l2);
      if (jointPIP < 0.007 || (c !== 0 && jointDIP < 0.004)) {
        const ridge = Math.sin(L / 0.0021 * Math.PI);
        h = 0.0003 * ridge; color = mix3(C.lycra, [0.05, 0.05, 0.06], 0.3 + 0.3 * ridge); r = 0.8;
      }
      // franja azul en el indice y pulgar
      if ((c === 1 || c === 0) && seg >= 2 && Math.abs(lat) < 0.0022) { color = C.blue; r = 0.45; }
      if (c === 1 && seg >= 2 && Math.abs(Math.abs(lat) - 0.0036) < 0.0004 && dash()) color = C.stitch;
    } else if (dors < -0.2) {
      // ---- palma ----
      color = C.suede; r = 0.88;
      h = grain * 0.00006;
      const palmPatch = !onFinger && f > fCuff + 0.002 && f < fK - 0.004 && (aI > aP ? a < aI : a > aI);
      if (palmPatch) {
        color = C.patch; h += 0.0003;
        const de = Math.min(f - fCuff - 0.002, fK - 0.004 - f, Math.abs(a - aI));
        if (Math.abs(de - 0.003) < 0.00045 && dash()) { color = C.stitch; h -= 0.0002; }
      }
      // silicona antideslizante
      if ((onFinger && L > 0.004) || palmPatch || (c === 0 && seg >= 1)) {
        const sp = 0.0034;
        const gx = (P.x + P.z * 0.5) / sp, gy = (P.y - P.z * 0.4) / sp;
        const rx = gx - Math.round(gx), ry = gy - Math.round(gy);
        const rr = rx * rx + ry * ry;
        if (rr < 0.075) { color = C.silicone; h = 0.00045 * (1 - rr / 0.075); r = 0.35; }
      }
    } else {
      // laterales elasticos entre los dedos
      color = C.lycra; r = 0.7;
      h = GR[p % (GS * GS)] * 0.00003;
      if (Math.abs(Math.abs(dors) - 0.22) < 0.03 && dash(0.003)) { color = C.stitch; h -= 0.0001; }
    }
    // grano del material
    h += grain * 0.00003;
    const g = 1 + grain * 0.04;
    col[p * 3] = color[0] * g; col[p * 3 + 1] = color[1] * g; col[p * 3 + 2] = color[2] * g;
    hgt[p] = h; rough[p] = r;
  }

  // dilatar islas para evitar costuras con mipmaps
  const filled = new Uint8Array(NP);
  for (let p = 0; p < NP; p++) filled[p] = PC[p] >= 0 ? 1 : 0;
  for (let it = 0; it < 6; it++) {
    const add = [];
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const p = y * S + x;
      if (filled[p]) continue;
      const nb = filled[p - 1] ? p - 1 : filled[p + 1] ? p + 1 : filled[p - S] ? p - S : filled[p + S] ? p + S : -1;
      if (nb >= 0) add.push(p, nb);
    }
    for (let k = 0; k < add.length; k += 2) {
      const p = add[k], q = add[k + 1];
      col[p * 3] = col[q * 3]; col[p * 3 + 1] = col[q * 3 + 1]; col[p * 3 + 2] = col[q * 3 + 2];
      hgt[p] = hgt[q]; rough[p] = rough[q]; filled[p] = 1;
    }
  }

  const mk = () => { const cv = document.createElement('canvas'); cv.width = cv.height = S; return cv; };
  const cA = mk(), cNm = mk(), cR = mk();
  const gA = cA.getContext('2d'), gN = cNm.getContext('2d'), gR = cR.getContext('2d');
  const iA = gA.createImageData(S, S), iN = gN.createImageData(S, S), iR = gR.createImageData(S, S);
  const toS = (v) => Math.round(255 * v); // los colores ya estan en sRGB
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const p = y * S + x, o = p * 4;
    iA.data[o] = toS(Math.min(1, col[p * 3])); iA.data[o + 1] = toS(Math.min(1, col[p * 3 + 1])); iA.data[o + 2] = toS(Math.min(1, col[p * 3 + 2])); iA.data[o + 3] = 255;
    const hx = (hgt[y * S + Math.min(S - 1, x + 1)] - hgt[y * S + Math.max(0, x - 1)]) / (2 * mPerPx);
    const hy = (hgt[Math.min(S - 1, y + 1) * S + x] - hgt[Math.max(0, y - 1) * S + x]) / (2 * mPerPx);
    const k = 1 / Math.hypot(hx, hy, 1);
    iN.data[o] = (-hx * k * 0.5 + 0.5) * 255; iN.data[o + 1] = (-hy * k * 0.5 + 0.5) * 255; iN.data[o + 2] = (k * 0.5 + 0.5) * 255; iN.data[o + 3] = 255;
    const rv = Math.round(rough[p] * 255);
    iR.data[o] = rv; iR.data[o + 1] = rv; iR.data[o + 2] = rv; iR.data[o + 3] = 255;
  }
  gA.putImageData(iA, 0, 0); gN.putImageData(iN, 0, 0); gR.putImageData(iR, 0, 0);
  const tex = (cv, srgb) => {
    const t = new THREE.CanvasTexture(cv);
    t.flipY = false;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return { map: tex(cA, true), normal: tex(cNm, false), rough: tex(cR, false), canvas: cA };
}
