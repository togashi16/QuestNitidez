// Circuito: curva cerrada con boyas. Calcula progreso, puertas y curvatura.
import * as THREE from 'three';

const CTRL = [
  [0, 40], [-15, -130], [15, -290], [100, -400], [225, -432], [335, -368],
  [372, -242], [300, -140], [345, -22], [312, 108], [190, 176], [70, 150],
];

export const GATE_HALF = 15;

export function createTrack() {
  const curve = new THREE.CatmullRomCurve3(CTRL.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  const N = 640;
  const pts = curve.getSpacedPoints(N).slice(0, N);
  const length = curve.getLength();
  const seg = length / N;
  const px = new Float32Array(N), pz = new Float32Array(N);
  const tx = new Float32Array(N), tz = new Float32Array(N);
  const curv = new Float32Array(N);
  for (let i = 0; i < N; i++) { px[i] = pts[i].x; pz[i] = pts[i].z; }
  for (let i = 0; i < N; i++) {
    const a = (i + N - 1) % N, b = (i + 1) % N;
    let dx = px[b] - px[a], dz = pz[b] - pz[a];
    const l = Math.hypot(dx, dz);
    tx[i] = dx / l; tz[i] = dz / l;
  }
  for (let i = 0; i < N; i++) {
    const a = (i + N - 3) % N, b = (i + 3) % N;
    const ha = Math.atan2(tx[a], tz[a]), hb = Math.atan2(tx[b], tz[b]);
    let d = hb - ha;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    curv[i] = Math.abs(d) / (seg * 6);
  }

  // Puertas en cada punto de control
  const gates = CTRL.map(([x, z]) => {
    let best = 0, bd = 1e9;
    for (let i = 0; i < N; i++) {
      const d = (px[i] - x) ** 2 + (pz[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  });
  gates[0] = 0;

  // Normal izquierda (vista desde arriba) del tramo i
  const leftX = (i) => tz[i];
  const leftZ = (i) => -tx[i];

  function nearest(x, z, hint = -1, win = 40) {
    let best = 0, bd = 1e12;
    if (hint < 0) {
      for (let i = 0; i < N; i++) {
        const d = (px[i] - x) ** 2 + (pz[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    } else {
      for (let k = -win; k <= win; k++) {
        const i = (hint + k + N) % N;
        const d = (px[i] - x) ** 2 + (pz[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    }
    return best;
  }

  // desplazamiento lateral (positivo = izquierda)
  function lateral(i, x, z) {
    return (x - px[i]) * leftX(i) + (z - pz[i]) * leftZ(i);
  }

  function distanceTo(x, z) {
    let bd = 1e12;
    for (let i = 0; i < N; i += 2) {
      const d = (px[i] - x) ** 2 + (pz[i] - z) ** 2;
      if (d < bd) bd = d;
    }
    return Math.sqrt(bd);
  }

  function inside(x, z) {
    let c = false;
    for (let i = 0, j = N - 1; i < N; j = i++) {
      if ((pz[i] > z) !== (pz[j] > z) && x < ((px[j] - px[i]) * (z - pz[i])) / (pz[j] - pz[i]) + px[i]) c = !c;
    }
    return c;
  }

  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (let i = 0; i < N; i++) {
    minX = Math.min(minX, px[i]); maxX = Math.max(maxX, px[i]);
    minZ = Math.min(minZ, pz[i]); maxZ = Math.max(maxZ, pz[i]);
  }

  return {
    N, length, seg, px, pz, tx, tz, curv, gates, leftX, leftZ,
    nearest, lateral, distanceTo, inside,
    bounds: { minX, maxX, minZ, maxZ },
    center: new THREE.Vector2((minX + maxX) / 2, (minZ + maxZ) / 2),
    ctrl: CTRL,
  };
}
