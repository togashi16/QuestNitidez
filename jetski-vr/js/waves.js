// Olas de Gerstner compartidas entre la GPU (shader del agua, estelas) y la CPU (fisicas de flotacion).
import * as THREE from 'three';

const G = 9.81;
const STEEP = 0.62;
const DEF = [
  { dir: 18, L: 41, A: 0.46 },
  { dir: -38, L: 23, A: 0.26 },
  { dir: 72, L: 14.5, A: 0.14 },
  { dir: 148, L: 8.3, A: 0.075 },
  { dir: -105, L: 5.4, A: 0.042 },
];
export const NW = DEF.length;

export const WAVES = DEF.map((w) => {
  const a = (w.dir * Math.PI) / 180;
  const k = (Math.PI * 2) / w.L;
  return { dx: Math.cos(a), dz: Math.sin(a), k, A: w.A, w: Math.sqrt(G * k), q: STEEP / (k * w.A * DEF.length), L: w.L };
});

export const sea = { amp: 1, time: 0 };

export const waveUniforms = {
  uWaveA: { value: WAVES.map((w) => new THREE.Vector4(w.dx, w.dz, w.k, w.A)) },
  uWaveB: { value: WAVES.map((w) => new THREE.Vector4(w.w, w.q, w.L, 0)) },
  uTime: { value: 0 },
  uAmp: { value: 1 },
};

export function syncWaveUniforms() {
  waveUniforms.uTime.value = sea.time;
  waveUniforms.uAmp.value = sea.amp;
}

const _d = { x: 0, y: 0, z: 0 };
function displace(x, z, t) {
  let dx = 0, dy = 0, dz = 0;
  for (let i = 0; i < NW; i++) {
    const w = WAVES[i];
    const A = w.A * sea.amp;
    const th = w.k * (w.dx * x + w.dz * z) - w.w * t;
    const c = Math.cos(th);
    dx += w.q * A * w.dx * c;
    dz += w.q * A * w.dz * c;
    dy += A * Math.sin(th);
  }
  _d.x = dx; _d.y = dy; _d.z = dz;
  return _d;
}

// Altura aproximada (sin invertir el desplazamiento horizontal): para miles de gotas por fotograma.
export function waveHeightFast(x, z, t = sea.time) {
  return displace(x, z, t).y;
}

// Altura del agua en (x,z) del mundo: invierte el desplazamiento horizontal de Gerstner.
export function waveHeight(x, z, t = sea.time) {
  let px = x, pz = z;
  for (let i = 0; i < 3; i++) {
    const d = displace(px, pz, t);
    px = x - d.x;
    pz = z - d.z;
  }
  return displace(px, pz, t).y;
}

export const GLSL_WAVES = /* glsl */ `
#define NW ${NW}
uniform vec4 uWaveA[NW];
uniform vec4 uWaveB[NW];
uniform float uTime;
uniform float uAmp;
vec3 gerstner(vec2 p, float dist, out vec3 n, out float crest) {
  vec3 d = vec3(0.0);
  vec3 nn = vec3(0.0, 1.0, 0.0);
  crest = 0.0;
  for (int i = 0; i < NW; i++) {
    vec4 a = uWaveA[i];
    vec4 b = uWaveB[i];
    float fade = 1.0 - smoothstep(b.z * 7.0, b.z * 18.0, dist);
    float A = a.w * uAmp * fade;
    float th = a.z * (a.x * p.x + a.y * p.y) - b.x * uTime;
    float s = sin(th);
    float c = cos(th);
    d.x += b.y * A * a.x * c;
    d.z += b.y * A * a.y * c;
    d.y += A * s;
    float wa = a.z * A;
    nn.x -= a.x * wa * c;
    nn.z -= a.y * wa * c;
    nn.y -= b.y * wa * s;
    crest += b.y * wa * s;
  }
  n = normalize(nn);
  return d;
}
`;
