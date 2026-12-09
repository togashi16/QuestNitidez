// Superficie del oceano generada como en los simuladores: espectro de oleaje de Phillips -> FFT inversa
// -> mapa de normales sin costuras (pendientes reales de las ondas) y, a partir de esa misma superficie,
// causticas por trazado de fotones: cada foton del sol se refracta en la superficie y se acumula en el fondo.
import * as THREE from 'three';
import { rng } from './util.js';

function fft1(re, im, n, inv) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inv ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

function ifft2(re, im, N) {
  const rr = new Float64Array(N), ri = new Float64Array(N);
  for (let y = 0; y < N; y++) {
    const o = y * N;
    for (let x = 0; x < N; x++) { rr[x] = re[o + x]; ri[x] = im[o + x]; }
    fft1(rr, ri, N, true);
    for (let x = 0; x < N; x++) { re[o + x] = rr[x]; im[o + x] = ri[x]; }
  }
  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) { rr[y] = re[y * N + x]; ri[y] = im[y * N + x]; }
    fft1(rr, ri, N, true);
    for (let y = 0; y < N; y++) { re[y * N + x] = rr[y]; im[y * N + x] = ri[y]; }
  }
}

function spectrum(N, seed, pw, kmax, kcut) {
  const r = rng(seed);
  const gauss = () => {
    const u = Math.max(r(), 1e-9), v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  // espectro de Phillips con dispersion direccional (viento a 20 grados) y corte en las ondas mas cortas
  const wind = (20 * Math.PI) / 180, wx = Math.cos(wind), wz = Math.sin(wind);
  const k0 = 2.2;
  const Hr = new Float64Array(N * N), Hi = new Float64Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const kx = i < N / 2 ? i : i - N, kz = j < N / 2 ? j : j - N;
    const k = Math.hypot(kx, kz);
    const g1 = gauss(), g2 = gauss();
    if (k < 0.5) continue;
    const c = (kx * wx + kz * wz) / k;
    const dir = 0.25 + 0.75 * c * c;
    let P = Math.exp(-(k0 * k0) / (k * k)) * Math.pow(k, -pw) * dir * Math.exp(-(k * k) / (kmax * kmax));
    if (kcut) P *= Math.exp(-Math.pow(k / kcut, 4));
    const a = Math.sqrt(P * 0.5);
    Hr[j * N + i] = g1 * a;
    Hi[j * N + i] = g2 * a;
  }
  // pendientes (i*k*H) y altura: parte real de la FFT inversa
  const field = (fx, fz) => {
    const re = new Float64Array(N * N), im = new Float64Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const kx = i < N / 2 ? i : i - N, kz = j < N / 2 ? j : j - N;
      const m = fx * kx + fz * kz, o = j * N + i;
      if (fx === 0 && fz === 0) { re[o] = Hr[o]; im[o] = Hi[o]; }
      else { re[o] = -Hi[o] * m; im[o] = Hr[o] * m; }
    }
    ifft2(re, im, N);
    return re;
  };
  return field;
}

export function makeOceanMaps(N = 256, seed = 5) {
  const field = spectrum(N, seed, 4.6, N / 4);
  const sx = field(1, 0), sz = field(0, 1), h = field(0, 0);
  let ms = 0, mh = 0;
  for (let i = 0; i < N * N; i++) { ms += sx[i] * sx[i] + sz[i] * sz[i]; mh += h[i] * h[i]; }
  const slopeK = 0.32 / Math.sqrt(ms / (N * N)), hK = 0.22 / Math.sqrt(mh / (N * N));

  const nd = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const gx = sx[i] * slopeK, gz = sz[i] * slopeK;
    const inv = 1 / Math.hypot(gx, gz, 1);
    nd[i * 4] = (-gx * inv * 0.5 + 0.5) * 255;
    nd[i * 4 + 1] = (-gz * inv * 0.5 + 0.5) * 255;
    nd[i * 4 + 2] = (inv * 0.5 + 0.5) * 255;
    nd[i * 4 + 3] = Math.max(0, Math.min(255, (h[i] * hK + 0.5) * 255));
  }
  const normal = new THREE.DataTexture(nd, N, N, THREE.RGBAFormat);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.magFilter = THREE.LinearFilter;
  normal.minFilter = THREE.LinearMipmapLinearFilter;
  normal.generateMipmaps = true;
  normal.anisotropy = 8;
  normal.colorSpace = THREE.NoColorSpace;
  normal.needsUpdate = true;

  const { caustics, cd } = makeCaustics(256, seed);
  return { normal, caustics, data: { nd, cd, N } };
}

// causticas: trazado de fotones del sol a traves de una superficie suave hasta un fondo a profundidad D
function makeCaustics(N, seed) {
  const field = spectrum(N, seed, 4.6, N / 4, N * 0.094);
  const sx = field(1, 0), sz = field(0, 1);
  let ms = 0;
  for (let i = 0; i < N * N; i++) ms += sx[i] * sx[i] + sz[i] * sz[i];
  const cK = 0.32 / Math.sqrt(ms / (N * N));
  const C = new Float32Array(N * N);
  const ior = 1 / 1.333, D = N * 0.42, SUB = 3, w = 1 / (SUB * SUB);
  const sample = (arr, x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi;
    const i0 = ((xi % N) + N) % N, j0 = ((yi % N) + N) % N, i1 = (i0 + 1) % N, j1 = (j0 + 1) % N;
    return (arr[j0 * N + i0] * (1 - u) + arr[j0 * N + i1] * u) * (1 - v) + (arr[j1 * N + i0] * (1 - u) + arr[j1 * N + i1] * u) * v;
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) for (let b = 0; b < SUB; b++) for (let a = 0; a < SUB; a++) {
    const px = i + (a + 0.5) / SUB, pz = j + (b + 0.5) / SUB;
    const gx = sample(sx, px, pz) * cK, gz = sample(sz, px, pz) * cK;
    const il = 1 / Math.hypot(gx, gz, 1);
    const nx = -gx * il, ny = il, nz = -gz * il;
    const k = 1 - ior * ior * (1 - ny * ny);
    const f = ior * ny - Math.sqrt(k);
    const tx = f * nx, ty = -ior + f * ny, tz = f * nz;
    const lx = px + (tx / -ty) * D, lz = pz + (tz / -ty) * D;
    const xi = Math.floor(lx), zi = Math.floor(lz), u = lx - xi, v = lz - zi;
    const i0 = ((xi % N) + N) % N, j0 = ((zi % N) + N) % N, i1 = (i0 + 1) % N, j1 = (j0 + 1) % N;
    C[j0 * N + i0] += w * (1 - u) * (1 - v);
    C[j0 * N + i1] += w * u * (1 - v);
    C[j1 * N + i0] += w * (1 - u) * v;
    C[j1 * N + i1] += w * u * v;
  }
  // dos pasadas de suavizado (quita el punteado de los fotones)
  let A = C, B = new Float32Array(N * N);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      let s = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        s += A[((j + dj + N) % N) * N + ((i + di + N) % N)] * (di === 0 ? 2 : 1) * (dj === 0 ? 2 : 1);
      }
      B[j * N + i] = s / 16;
    }
    [A, B] = [B, A];
  }
  const cd = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const v = Math.pow(Math.max(A[i], 0), 1.6) * 0.34;
    cd[i * 4] = cd[i * 4 + 1] = cd[i * 4 + 2] = Math.min(255, v * 255);
    cd[i * 4 + 3] = 255;
  }
  const caustics = new THREE.DataTexture(cd, N, N, THREE.RGBAFormat);
  caustics.wrapS = caustics.wrapT = THREE.RepeatWrapping;
  caustics.magFilter = THREE.LinearFilter;
  caustics.minFilter = THREE.LinearMipmapLinearFilter;
  caustics.generateMipmaps = true;
  caustics.colorSpace = THREE.NoColorSpace;
  caustics.needsUpdate = true;
  return { caustics, cd };
}
