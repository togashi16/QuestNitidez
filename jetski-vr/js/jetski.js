// Modelos procedurales: moto de agua, piloto, guantes y cabina del jugador.
import * as THREE from 'three';
import { mergeGeometries, mat, smoothstep } from './util.js';
import { makeCarbonTexture, makeDashTexture } from './textures.js';

const DECK = 0.5;
export const GRIP_Y = 1.03, GRIP_Z = -0.36, GRIP_X = 0.34;
export const EYE = new THREE.Vector3(0, 1.66, 0.2);

function hullGeometry(cBody, cStripe, cSide, cBottom) {
  const RN = 30;
  const items = [];
  const rings = [];
  for (let k = 0; k <= RN; k++) {
    const t = k / RN;
    const z = 1.55 - t * 3.35;
    const w = 0.6 * (t < 0.62 ? 0.94 + 0.06 * (t / 0.62) : Math.pow(Math.cos(((t - 0.62) / 0.38) * Math.PI * 0.5), 0.62)) + 0.012;
    const deck = DECK + 0.13 * smoothstep(0.55, 1.0, t);
    const keel = -0.22 + 0.44 * Math.pow(smoothstep(0.6, 1.0, t), 1.5);
    const chine = keel + 0.17;
    rings.push({ z, pts: [
      [0, deck + 0.05], [w * 0.78, deck], [w * 0.98, deck - 0.07], [w, deck - 0.17],
      [w * 0.97, (deck - 0.17 + chine) * 0.5], [w * 0.9, chine], [w * 0.42, keel + 0.07], [0, keel],
    ] });
  }
  const colors = [cBody, cBody, cStripe, cSide, cBody, cBottom, cBottom];
  for (let s = 0; s < 7; s++) {
    for (const side of [1, -1]) {
      const pos = [];
      for (const r of rings) {
        pos.push(r.pts[s][0] * side, r.pts[s][1], r.z, r.pts[s + 1][0] * side, r.pts[s + 1][1], r.z);
      }
      const idx = [];
      for (let k = 0; k < RN; k++) {
        const A = k * 2, B = A + 1, C = A + 2, D = A + 3;
        if (side > 0) idx.push(A, B, C, B, D, C);
        else idx.push(A, C, B, B, C, D);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      items.push({ geo: g, color: colors[s] });
    }
  }
  // tapa de popa
  const r0 = rings[0];
  const outline = [...r0.pts.map(([x, y]) => [x, y]), ...r0.pts.slice(1, -1).reverse().map(([x, y]) => [-x, y])];
  const cap = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    cap.push(0, DECK * 0.3, r0.z, b[0], b[1], r0.z, a[0], a[1], r0.z);
  }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.Float32BufferAttribute(cap, 3));
  cg.computeVertexNormals();
  items.push({ geo: cg, color: cBottom });
  return items;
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
  const dark = 0x1c1f26;
  items.push(limb([0, 0.92, 0.52], [0, 1.4, 0.3], 0.19, vest));
  items.push(limb([0.14, 0.9, 0.5], [0.3, 0.98, 0.04], 0.085, suit));
  items.push(limb([-0.14, 0.9, 0.5], [-0.3, 0.98, 0.04], 0.085, suit));
  items.push(limb([0.3, 0.98, 0.04], [0.37, 0.5, 0.32], 0.07, suit));
  items.push(limb([-0.3, 0.98, 0.04], [-0.37, 0.5, 0.32], 0.07, suit));
  items.push(limb([0.37, 0.5, 0.32], [0.37, 0.5, 0.12], 0.06, dark));
  items.push(limb([-0.37, 0.5, 0.32], [-0.37, 0.5, 0.12], 0.06, dark));
  for (const s of [1, -1]) {
    items.push(limb([0.21 * s, 1.42, 0.28], [0.3 * s, 1.18, -0.04], 0.065, suit));
    items.push(limb([0.3 * s, 1.18, -0.04], [GRIP_X * s, GRIP_Y + 0.02, GRIP_Z + 0.05], 0.055, suit));
    items.push({ geo: new THREE.SphereGeometry(0.055, 10, 8), color: dark, matrix: mat([GRIP_X * s, GRIP_Y + 0.01, GRIP_Z + 0.01]) });
  }
  items.push({ geo: new THREE.SphereGeometry(0.155, 16, 12), color: helmet, matrix: mat([0, 1.66, 0.2], [0, 0, 0], [1, 1.05, 1.12]) });
  items.push({ geo: new THREE.SphereGeometry(0.12, 14, 8, -Math.PI * 0.85, Math.PI * 0.7, Math.PI * 0.32, Math.PI * 0.32), color: 0x10141c, matrix: mat([0, 1.66, 0.19], [0, Math.PI, 0], [1.18, 1.1, 1.38]) });
  items.push({ geo: new THREE.CylinderGeometry(0.07, 0.08, 0.1, 10), color: dark, matrix: mat([0, 1.5, 0.24]) });
  return mergeGeometries(items);
}

export function gloveGeometry(side, withForearm = true) {
  // ejes: X = manillar (side=+1 derecha), -Z adelante, origen en el centro del puño
  const s = side;
  const blue = 0x2850b4, white = 0xeef1f6, black = 0x15171c, carbon = 0x3a3f49;
  const E = (r, pos, scl, color, rot = [0, 0, 0]) => ({ geo: new THREE.SphereGeometry(r, 16, 12), color, matrix: mat(pos, rot, scl) });
  const items = [];
  // mano (base negra que envuelve el puño)
  items.push(E(0.05, [0, 0.008, 0.006], [1.0, 0.92, 1.12], black));
  // protector del dorso (blanco) y franja azul
  items.push(E(0.05, [0.004 * s, 0.036, 0.012], [0.88, 0.36, 0.86], white, [0.35, 0, 0]));
  items.push(E(0.05, [0.004 * s, 0.047, 0.028], [0.55, 0.2, 0.42], blue, [0.4, 0, 0]));
  // protector de nudillos (carbono)
  items.push(E(0.05, [0, 0.036, -0.03], [0.92, 0.24, 0.34], carbon, [-0.5, 0, 0]));
  // dedos que rodean el puño
  for (let f = 0; f < 4; f++) {
    const x = (f - 1.5) * 0.021 * s;
    items.push({ geo: new THREE.CapsuleGeometry(0.0125, 0.026, 3, 8), color: black, matrix: mat([x, 0.016, -0.043], [-0.75, 0, 0]) });
    items.push({ geo: new THREE.CapsuleGeometry(0.0118, 0.018, 3, 8), color: black, matrix: mat([x, -0.02, -0.04], [0.75, 0, 0]) });
  }
  // pulgar
  items.push({ geo: new THREE.CapsuleGeometry(0.014, 0.036, 3, 8), color: black, matrix: mat([-0.045 * s, -0.006, -0.012], [0.3, 0, 1.25 * s]) });
  if (withForearm) {
    items.push({ geo: new THREE.CylinderGeometry(0.047, 0.044, 0.085, 16), color: white, matrix: mat([0.004 * s, 0.012, 0.075], [Math.PI / 2 - 0.3, 0, 0]) });
    items.push({ geo: new THREE.CylinderGeometry(0.049, 0.049, 0.022, 16), color: blue, matrix: mat([0.004 * s, 0.02, 0.105], [Math.PI / 2 - 0.3, 0, 0]) });
    items.push(limb([0.01 * s, 0.03, 0.12], [0.1 * s, 0.14, 0.5], 0.05, blue));
    items.push(limb([0.034 * s, 0.072, 0.15], [0.112 * s, 0.182, 0.47], 0.018, white));
  } else {
    items.push({ geo: new THREE.CylinderGeometry(0.046, 0.043, 0.06, 16), color: white, matrix: mat([0, 0.012, 0.07], [Math.PI / 2 - 0.3, 0, 0]) });
  }
  return mergeGeometries(items);
}

// Moto de agua completa. opts: { body, stripe, side, bottom, suit, vest, helmet, player }
export function buildJetski(opts, envMap) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const shiny = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 90, specular: 0x666666, envMap, reflectivity: 0.18, combine: THREE.MixOperation });
  const matte = new THREE.MeshLambertMaterial({ vertexColors: true });

  const items = hullGeometry(opts.body, opts.stripe, opts.side, opts.bottom);
  items.push({ geo: new THREE.SphereGeometry(0.5, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), color: opts.body, matrix: mat([0, DECK + 0.02, -0.98], [0, 0, 0], [0.92, 0.5, 1.45]) });
  items.push({ geo: new THREE.SphereGeometry(0.5, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), color: opts.stripe, matrix: mat([0, DECK + 0.05, -0.92], [0, 0, 0], [0.55, 0.47, 1.2]) });
  items.push({ geo: new THREE.CylinderGeometry(0.045, 0.07, 0.5, 12), color: 0x1b1d22, matrix: mat([0, DECK + 0.25, -0.4], [0.3, 0, 0]) });
  for (const s of [1, -1]) items.push({ geo: new THREE.BoxGeometry(0.2, 0.05, 1.3), color: 0x22252c, matrix: mat([0.41 * s, DECK - 0.04, 0.45]) });
  items.push({ geo: new THREE.CylinderGeometry(0.13, 0.15, 0.25, 14), color: 0x2a2d33, matrix: mat([0, 0.02, 1.62], [Math.PI / 2, 0, 0]) });
  const hull = new THREE.Mesh(mergeGeometries(items), shiny);
  body.add(hull);

  const seat = new THREE.Mesh(mergeGeometries([
    { geo: new THREE.CapsuleGeometry(0.21, 1.0, 6, 14), color: 0x16181d, matrix: mat([0, DECK + 0.2, 0.62], [Math.PI / 2, 0, 0], [1.25, 1, 0.62]) },
    { geo: new THREE.CapsuleGeometry(0.215, 1.0, 6, 14), color: opts.stripe, matrix: mat([0, DECK + 0.16, 0.62], [Math.PI / 2, 0, 0], [1.28, 1, 0.5]) },
  ]), matte);
  body.add(seat);

  // manillar (gira con la direccion)
  const bars = new THREE.Group();
  bars.position.set(0, GRIP_Y, GRIP_Z);
  body.add(bars);
  const barItems = [
    { geo: new THREE.CylinderGeometry(0.02, 0.02, GRIP_X * 2 - 0.1, 10), color: 0x2b2e35, matrix: mat([0, 0, 0], [0, 0, Math.PI / 2]) },
    { geo: new THREE.CylinderGeometry(0.034, 0.034, 0.13, 12), color: 0x111216, matrix: mat([GRIP_X, 0, 0], [0, 0, Math.PI / 2]) },
    { geo: new THREE.CylinderGeometry(0.034, 0.034, 0.13, 12), color: 0x111216, matrix: mat([-GRIP_X, 0, 0], [0, 0, Math.PI / 2]) },
    { geo: new THREE.SphereGeometry(0.035, 12, 10), color: 0x2b2e35, matrix: mat([GRIP_X - 0.095, 0.012, 0], [0, 0, 0], [0.8, 1, 1.15]) },
    { geo: new THREE.SphereGeometry(0.035, 12, 10), color: 0x2b2e35, matrix: mat([-GRIP_X + 0.095, 0.012, 0], [0, 0, 0], [0.8, 1, 1.15]) },
    { geo: new THREE.CylinderGeometry(0.01, 0.01, 0.012, 10), color: 0xe02a2a, matrix: mat([GRIP_X - 0.095, 0.045, -0.012]) },
    { geo: new THREE.CylinderGeometry(0.009, 0.009, 0.012, 10), color: 0x9aa3b2, matrix: mat([-GRIP_X + 0.095, 0.045, -0.012]) },
  ];
  bars.add(new THREE.Mesh(mergeGeometries(barItems), shiny));

  const parts = { root, body, bars, hull };

  if (opts.player) {
    const carbon = makeCarbonTexture();
    const carbonMat = new THREE.MeshPhongMaterial({ map: carbon, shininess: 120, specular: 0x888888, envMap, reflectivity: 0.25, combine: THREE.MixOperation });
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 14), carbonMat);
    pad.scale.set(1.35, 0.36, 0.72);
    pad.position.set(0, 0.035, 0.0);
    bars.add(pad);
    const glow = new THREE.MeshBasicMaterial({ color: 0x45d9ff, toneMapped: false });
    const ledL = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.005, 6, 24, Math.PI * 0.55), glow);
    ledL.rotation.set(-Math.PI / 2, 0, Math.PI * 0.225);
    ledL.scale.set(1, 0.55, 1);
    ledL.position.set(0, 0.05, 0.035);
    bars.add(ledL);
    for (const s of [1, -1]) {
      const cowlLed = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.36, 2, 6), glow);
      cowlLed.position.set(0.27 * s, DECK + 0.25, -0.86);
      cowlLed.rotation.set(Math.PI / 2 - 0.42, 0, 0.42 * s);
      body.add(cowlLed);
    }
    // carenado oscuro del tablero con la pantalla
    const dashShell = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), carbonMat);
    dashShell.scale.set(1.25, 0.42, 1.0);
    dashShell.position.set(0, DECK + 0.2, -0.66);
    dashShell.rotation.x = 0.25;
    body.add(dashShell);
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.12), new THREE.MeshBasicMaterial({ map: makeDashTexture(), toneMapped: false }));
    dash.position.set(0, DECK + 0.285, -0.6);
    dash.rotation.x = -0.95;
    body.add(dash);
    // espejos
    const mirrorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.04, envMap, envMapIntensity: 1 });
    for (const s of [1, -1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.2, 6), carbonMat);
      arm.position.set(0.34 * s, DECK + 0.3, -0.72);
      arm.rotation.set(0, 0, -1.05 * s);
      body.add(arm);
      const housing = new THREE.Mesh(new THREE.SphereGeometry(0.1, 18, 10), carbonMat);
      housing.scale.set(1, 0.5, 0.32);
      housing.position.set(0.45 * s, DECK + 0.36, -0.74);
      housing.rotation.y = 0.22 * s;
      body.add(housing);
      const glass = new THREE.Mesh(new THREE.CircleGeometry(0.085, 24), mirrorMat);
      glass.scale.set(1, 0.45, 1);
      glass.position.set(0.45 * s + 0.005 * s, DECK + 0.36, -0.705);
      glass.rotation.y = 0.22 * s;
      body.add(glass);
    }
    // guantes del piloto (modo pantalla; en VR siguen a los mandos)
    const gloveMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const gloves = [];
    for (const s of [1, -1]) {
      const g = new THREE.Mesh(gloveGeometry(s, true), gloveMat);
      g.position.set(GRIP_X * s, 0.005, 0.0);
      bars.add(g);
      gloves.push(g);
    }
    const watch = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.01, 0.04), glow);
    watch.position.set(-0.006, 0.058, 0.098);
    watch.rotation.x = -0.3;
    gloves[1].add(watch);
    parts.gloves = gloves;
  } else {
    const rider = new THREE.Mesh(riderGeometry(opts.suit, opts.vest, opts.helmet), matte);
    body.add(rider);
    parts.rider = rider;
  }
  return parts;
}

export function buildPlayerRider(envMap) {
  return new THREE.Mesh(riderGeometry(0x2a54b8, 0x1a2a55, 0xf2f2f2), new THREE.MeshLambertMaterial({ vertexColors: true }));
}
