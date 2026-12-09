// Isla tropical: colinas de selva, playas de arena y una bahia que rodea el circuito.
import * as THREE from 'three';
import { fbm, ridged, smoothstep, clamp, lerp } from './util.js';
import { makeCanopyTexture, makeSandTexture } from './textures.js';

export function createTerrain(track, quality = 1, nature = null) {
  const S = 2900;
  const N = quality >= 1 ? 320 : 220;
  const cx = track.center.x, cz = track.center.y;
  const x0 = cx - S / 2, z0 = cz - S / 2;
  const step = S / N;
  const V = N + 1;
  const H = new Float32Array(V * V);
  const C = new Float32Array(V * V); // coordenada de costa (>0 tierra)

  // distancia al circuito en una malla gruesa e interpolada (rapido)
  const CN = 145, cstep = S / CN, CV = CN + 1;
  const DC = new Float32Array(CV * CV), IN = new Uint8Array(CV * CV);
  for (let j = 0; j < CV; j++) for (let i = 0; i < CV; i++) {
    const x = x0 + i * cstep, z = z0 + j * cstep;
    DC[j * CV + i] = track.distanceTo(x, z);
    IN[j * CV + i] = track.inside(x, z) ? 1 : 0;
  }
  const sampleCoarse = (arr, x, z) => {
    const fx = clamp((x - x0) / cstep, 0, CN - 0.001), fz = clamp((z - z0) / cstep, 0, CN - 0.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = arr[j * CV + i], b = arr[j * CV + i + 1], c = arr[(j + 1) * CV + i], d = arr[(j + 1) * CV + i + 1];
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  };

  const ISLET = { x: 150, z: -168, r: 30 };

  function height(x, z) {
    const d = sampleCoarse(DC, x, z);
    const ins = sampleCoarse(IN, x, z);
    let c = d - (122 + fbm(x * 0.0042, z * 0.0042, 4) * 62);
    if (ins > 0.5) c = Math.min(c, -d * 0.6 - 8);
    let h;
    if (c < 0) {
      h = Math.max(-24, c * 0.085) + fbm(x * 0.02, z * 0.02, 2) * 0.6;
    } else {
      const beach = Math.min(c, 28) * 0.06;
      const t = smoothstep(16, 330, c);
      const west = 1 + 0.9 * smoothstep(40, -260, x);
      const north = 1 + 0.4 * smoothstep(-420, -700, z);
      const big = fbm(x * 0.0021 + 5.2, z * 0.0021 - 3.1, 5) * 0.5 + 0.5;
      const mount = Math.pow(t, 1.3) * (50 + 125 * big) * west * north;
      const rid = ridged(x * 0.0065, z * 0.0065, 4) * 26 * smoothstep(30, 200, c);
      const bumps = fbm(x * 0.03, z * 0.03, 3) * 1.6 * smoothstep(8, 40, c);
      h = beach + mount + rid + bumps;
    }
    // islote dentro del circuito
    const di = Math.hypot(x - ISLET.x, z - ISLET.z);
    if (di < ISLET.r * 2) {
      const ih = 7.5 * (1 - smoothstep(0, ISLET.r, di)) + 1.2 * (1 - smoothstep(ISLET.r * 0.8, ISLET.r * 1.2, di)) - 1.4 * smoothstep(ISLET.r, ISLET.r * 2, di);
      h = Math.max(h, ih + fbm(x * 0.08, z * 0.08, 2) * 0.8);
      c = Math.max(c, ISLET.r - di);
    }
    // canal abierto al mar al noreste y caida en los bordes de la isla
    const open = smoothstep(390, 580, Math.hypot(x - 690, z + 900));
    const edge = smoothstep(S / 2 - 20, S / 2 - 420, Math.max(Math.abs(x - cx), Math.abs(z - cz)));
    const k = open * edge;
    h = lerp(-26, h, k);
    c = lerp(-200, c, k);
    return [h, c];
  }

  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const [h, c] = height(x0 + i * step, z0 + j * step);
    H[j * V + i] = h;
    C[j * V + i] = c;
  }

  const heightAt = (x, z) => {
    const fx = (x - x0) / step, fz = (z - z0) / step;
    if (fx < 0 || fz < 0 || fx >= N || fz >= N) return -26;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = H[j * V + i], b = H[j * V + i + 1], c = H[(j + 1) * V + i], d = H[(j + 1) * V + i + 1];
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  };
  const coastAt = (x, z) => {
    const i = clamp(Math.round((x - x0) / step), 0, N), j = clamp(Math.round((z - z0) / step), 0, N);
    return C[j * V + i];
  };

  // ---- malla ----
  const pos = new Float32Array(V * V * 3);
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const k = j * V + i;
    pos[k * 3] = x0 + i * step;
    pos[k * 3 + 1] = H[k];
    pos[k * 3 + 2] = z0 + j * step;
  }
  const idx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * V + i, b = a + 1, c = a + V, d = c + 1;
    if (Math.max(H[a], H[b], H[c], H[d]) < -7) continue;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nor = geo.attributes.normal.array;
  const col = new Float32Array(V * V * 3);
  const forest = new Float32Array(V * V);
  const rockW = new Float32Array(V * V);
  const white = new THREE.Color(1, 1, 1);
  const cSand = new THREE.Color(0xeadbb0), cWet = new THREE.Color(0xc4ae80), cUnder = new THREE.Color(0xd8c690);
  const cJ1 = new THREE.Color(0x2f6a26), cJ2 = new THREE.Color(0x467f2c), cJ3 = new THREE.Color(0x1f4c1d);
  const cRock = new THREE.Color(0x5f5c4c), cGrass = new THREE.Color(0x7d9a3e);
  const tmp = new THREE.Color();
  for (let k = 0; k < V * V; k++) {
    const x = pos[k * 3], h = H[k], z = pos[k * 3 + 2];
    const ny = nor[k * 3 + 1];
    const n = fbm(x * 0.05, z * 0.05, 3) * 0.5 + 0.5;
    if (h < -0.4) tmp.copy(cUnder);
    else if (h < 0.35) tmp.copy(cWet);
    else if (h < 2.3 + n * 1.2) tmp.copy(cSand).lerp(cGrass, smoothstep(1.6, 3.2, h + n));
    else {
      tmp.copy(cJ1).lerp(cJ2, n).lerp(cJ3, smoothstep(0.55, 0.9, fbm(x * 0.012, z * 0.012, 3) * 0.5 + 0.5));
      if (h < 4.5) tmp.lerp(cGrass, 0.4);
    }
    const rocky = smoothstep(0.52, 0.36, ny);
    if (h > 0.3) { tmp.lerp(cRock, rocky); rockW[k] = rocky; }
    const fw = smoothstep(2.2 + n, 4.8 + n, h) * (1 - rocky * 0.6);
    forest[k] = fw;
    tmp.lerp(white, fw * 0.8);
    tmp.multiplyScalar(0.88 + n * 0.22);
    col[k * 3] = tmp.r; col[k * 3 + 1] = tmp.g; col[k * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aForest', new THREE.BufferAttribute(forest, 1));
  geo.setAttribute('aRock', new THREE.BufferAttribute(rockW, 1));
  const tmat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const canopy = nature ? nature.canopy : makeCanopyTexture(), sand = nature ? nature.sand : makeSandTexture();
  tmat.onBeforeCompile = (sh) => {
    sh.uniforms.uCanopy = { value: canopy };
    sh.uniforms.uSand = { value: sand };
    sh.uniforms.uRock = { value: nature ? nature.rock : sand };
    sh.vertexShader = 'attribute float aForest;\nattribute float aRock;\nvarying vec3 vWP;\nvarying float vForest;\nvarying float vRock;\n' + sh.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvForest = aForest;\nvRock = aRock;');
    sh.fragmentShader = 'uniform sampler2D uCanopy;\nuniform sampler2D uSand;\nuniform sampler2D uRock;\nvarying vec3 vWP;\nvarying float vForest;\nvarying float vRock;\n' + sh.fragmentShader.replace(
      '#include <map_fragment>', `
      vec3 can = texture2D(uCanopy, vWP.xz * 0.019).rgb;
      vec3 can2 = texture2D(uCanopy, vWP.xz * 0.0051 + 0.37).rgb;
      vec3 canopyC = (can * 0.62 + can2 * 0.5) * ${nature ? '1.5' : '1.35'};
      vec3 sd = ${nature
        ? '(texture2D(uSand, vWP.xz * 0.21).rgb * 0.6 + texture2D(uSand, vWP.xz * 0.047 + 0.31).rgb * 0.4) * 2.0'
        : 'vec3(texture2D(uSand, vWP.xz * 0.3).r * 1.12)'};
      ${nature ? `vec3 rk = (texture2D(uRock, vWP.xz * 0.05).rgb + texture2D(uRock, vec2(vWP.x + vWP.z, vWP.y) * 0.07).rgb) * 1.0;
      sd = mix(sd, rk * 1.15, smoothstep(0.1, 0.6, vRock));` : ''}
      diffuseColor.rgb *= mix(sd, canopyC, vForest);
      // arena mojada junto a la orilla: mas oscura y saturada
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.6, 0.56), smoothstep(0.75, 0.05, vWP.y) * smoothstep(-0.5, 0.0, vWP.y) * (1.0 - vForest));`);
  };
  const mesh = new THREE.Mesh(geo, tmat);
  mesh.name = 'terreno';

  // ---- textura de profundidad para el agua ----
  const DS = 256;
  const dd = new Uint8Array(DS * DS * 4);
  for (let j = 0; j < DS; j++) for (let i = 0; i < DS; i++) {
    const h = heightAt(x0 + ((i + 0.5) / DS) * S, z0 + ((j + 0.5) / DS) * S);
    const v = clamp(Math.round(128 + h * 4), 0, 255);
    const o = (j * DS + i) * 4;
    dd[o] = v; dd[o + 1] = v; dd[o + 2] = v; dd[o + 3] = 255;
  }
  const depthTex = new THREE.DataTexture(dd, DS, DS, THREE.RGBAFormat);
  depthTex.magFilter = THREE.LinearFilter;
  depthTex.minFilter = THREE.LinearFilter;
  depthTex.needsUpdate = true;

  const forestAt = (x, z) => {
    const fx = clamp((x - x0) / step, 0, N - 0.001), fz = clamp((z - z0) / step, 0, N - 0.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const a = forest[j * V + i], b = forest[j * V + i + 1], c = forest[(j + 1) * V + i], d = forest[(j + 1) * V + i + 1];
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  };

  const normalAt = (x, z) => {
    const e = 2;
    const hx = heightAt(x + e, z) - heightAt(x - e, z);
    const hz = heightAt(x, z + e) - heightAt(x, z - e);
    return new THREE.Vector3(-hx, 2 * e, -hz).normalize();
  };

  return {
    mesh, heightAt, coastAt, normalAt, forestAt, depthTex,
    rect: new THREE.Vector4(x0, z0, S, 0),
    bounds: { x0, z0, S }, islet: ISLET,
  };
}
