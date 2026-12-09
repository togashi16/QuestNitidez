// Efectos de agua: rocio/salpicaduras (particulas) y estelas de espuma sobre las olas.
import * as THREE from 'three';
import { GLSL_WAVES, waveUniforms } from './waves.js';
import { smoothstep } from './util.js';

export function createSpray(fogColor, fogDensity, max = 4200) {
  const pos = new Float32Array(max * 3);
  const life = new Float32Array(max);
  const size = new Float32Array(max);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aLife', new THREE.BufferAttribute(life, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setDrawRange(0, 0);
  const uniforms = { uViewH: { value: 1000 }, uFogColor: { value: fogColor }, uFogDensity: { value: fogDensity } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aLife; attribute float aSize;
      uniform float uViewH;
      varying float vA; varying float vDist;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float depth = max(-mv.z, 0.1);
        gl_PointSize = min(aSize * projectionMatrix[1][1] * uViewH * 0.5 / depth, 400.0);
        vA = pow(1.0 - aLife, 1.4) * smoothstep(0.0, 0.06, aLife) * smoothstep(0.6, 3.2, depth);
        vDist = depth;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uFogColor; uniform float uFogDensity;
      varying float vA; varying float vDist;
      void main(){
        vec2 p = gl_PointCoord - 0.5;
        float d = length(p);
        float a = smoothstep(0.5, 0.12, d) * vA * 0.7;
        if (a < 0.01) discard;
        vec3 col = mix(vec3(0.78, 0.9, 0.97), vec3(1.0), 0.6 - p.y * 0.8);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float f = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, f);
      }`,
    transparent: true,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 5;

  const vel = new Float32Array(max * 3);
  const age = new Float32Array(max), dur = new Float32Array(max), s0 = new Float32Array(max), s1 = new Float32Array(max);
  let count = 0;

  function emit(x, y, z, vx, vy, vz, l, a, b) {
    if (count >= max) return;
    const i = count++;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    age[i] = 0; dur[i] = l; s0[i] = a; s1[i] = b;
  }

  function update(dt) {
    let i = 0;
    const drag = Math.exp(-1.6 * dt);
    while (i < count) {
      age[i] += dt;
      if (age[i] >= dur[i]) {
        const j = --count;
        if (i !== j) {
          pos[i * 3] = pos[j * 3]; pos[i * 3 + 1] = pos[j * 3 + 1]; pos[i * 3 + 2] = pos[j * 3 + 2];
          vel[i * 3] = vel[j * 3]; vel[i * 3 + 1] = vel[j * 3 + 1]; vel[i * 3 + 2] = vel[j * 3 + 2];
          age[i] = age[j]; dur[i] = dur[j]; s0[i] = s0[j]; s1[i] = s1[j];
        }
        continue;
      }
      vel[i * 3] *= drag; vel[i * 3 + 2] *= drag;
      vel[i * 3 + 1] = vel[i * 3 + 1] * drag - 9.81 * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      const t = age[i] / dur[i];
      life[i] = t;
      size[i] = s0[i] + (s1[i] - s0[i]) * t;
      i++;
    }
    geo.setDrawRange(0, count);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.aLife.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
  }

  return { points, emit, update, uniforms, get count() { return count; } };
}

// Emision por moto segun su velocidad
export function emitCraftSpray(spray, c, dt, camDist, rand) {
  if (!c.inWater) return;
  const sp = c.speed;
  if (sp < 3) return;
  const lod = camDist < 60 ? 1 : camDist < 180 ? 0.45 : camDist < 350 ? 0.15 : 0;
  if (lod === 0) return;
  const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
  const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
  const k = smoothstep(3, 30, sp);
  // laminas laterales en la proa
  const nSide = sp * 7 * dt * lod * (1 + Math.abs(c.steer) * 0.6);
  for (let s = -1; s <= 1; s += 2) {
    let n = nSide * (1 + c.steer * s * 0.8);
    while (n > 0) {
      if (n < 1 && rand() > n) break;
      n -= 1;
      const along = -0.2 + rand() * 0.9;
      const x = c.x + fx * along + rx * s * 0.62, z = c.z + fz * along + rz * s * 0.62;
      const out = 1.4 + sp * 0.09 * (0.5 + rand());
      const up = 1.2 + sp * 0.07 * rand() + rand();
      spray.emit(x, c.y + 0.08, z,
        c.vx * 0.45 + rx * s * out + (rand() - 0.5),
        up,
        c.vz * 0.45 + rz * s * out + (rand() - 0.5),
        0.45 + rand() * 0.55, 0.12 + rand() * 0.15, 0.45 + k * 0.6 * rand());
    }
  }
  // cola de gallo del chorro
  let nTail = (0.2 + c.throttle) * sp * 4.5 * dt * lod * (c.turboOn ? 1.6 : 1);
  while (nTail > 0) {
    if (nTail < 1 && rand() > nTail) break;
    nTail -= 1;
    const x = c.x - fx * 1.65 + rx * (rand() - 0.5) * 0.3, z = c.z - fz * 1.65 + rz * (rand() - 0.5) * 0.3;
    const back = 3 + sp * 0.22 * (0.5 + rand() * 0.6);
    spray.emit(x, c.y + 0.25, z,
      c.vx * 0.55 - fx * back + rx * (rand() - 0.5) * 2.2,
      2.4 + sp * 0.16 * (0.4 + rand() * 0.8),
      c.vz * 0.55 - fz * back + rz * (rand() - 0.5) * 2.2,
      0.7 + rand() * 0.7, 0.3 + rand() * 0.25, 1.0 + k * 1.6 * rand());
  }
}

export function emitSplash(spray, c, power, rand) {
  const n = Math.min(160, 30 + power * 22);
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2, r = 1 + rand() * 3 + power * 0.4;
    spray.emit(c.x + Math.cos(a) * 0.8, c.y + 0.1, c.z + Math.sin(a) * 0.8,
      c.vx * 0.4 + Math.cos(a) * r, 2 + rand() * (2 + power), c.vz * 0.4 + Math.sin(a) * r,
      0.6 + rand() * 0.8, 0.25, 0.8 + rand() * 0.8);
  }
}

export function createWakes(nCrafts, foamTex, fogColor, fogDensity) {
  const M = 60;
  const V = nCrafts * M * 2;
  const aXZ = new Float32Array(V * 2), aPerp = new Float32Array(V * 2);
  const aSide = new Float32Array(V), aBirth = new Float32Array(V), aInt = new Float32Array(V), aOdo = new Float32Array(V);
  const idx = [];
  for (let c = 0; c < nCrafts; c++) for (let k = 0; k < M; k++) {
    const b = (c * M + k) * 2;
    aSide[b] = -1; aSide[b + 1] = 1;
    if (k < M - 1) idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(V * 3), 3));
  const at = (name, arr, n) => geo.setAttribute(name, new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage));
  at('aXZ', aXZ, 2); at('aPerp', aPerp, 2); at('aSide', aSide, 1); at('aBirth', aBirth, 1); at('aInt', aInt, 1); at('aOdo', aOdo, 1);
  geo.setIndex(idx);
  const uniforms = { ...waveUniforms, uFoam: { value: foamTex }, uFogColor: { value: fogColor }, uFogDensity: { value: fogDensity } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${GLSL_WAVES}
      attribute vec2 aXZ; attribute vec2 aPerp; attribute float aSide; attribute float aBirth; attribute float aInt; attribute float aOdo;
      varying float vA; varying float vSide; varying vec3 vWorld; varying float vAge; varying vec2 vUv;
      void main(){
        float age = max(uTime - aBirth, 0.0);
        float w = 0.6 + age * 1.6;
        vUv = vec2(aSide * w * 0.18, aOdo * 0.022);
        vec2 p = aXZ + aPerp * aSide * w;
        float dist = length(p - cameraPosition.xz);
        vec3 n; float crest;
        vec3 d = gerstner(p, dist, n, crest);
        vec3 world = vec3(p.x + d.x, d.y + 0.06 + dist * 0.0006, p.y + d.z);
        vWorld = world;
        vSide = aSide;
        vAge = age;
        vA = aInt * pow(clamp(1.0 - age / 9.0, 0.0, 1.0), 1.7);
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uFoam; uniform vec3 uFogColor; uniform float uFogDensity;
      varying float vA; varying float vSide; varying vec3 vWorld; varying float vAge; varying vec2 vUv;
      void main(){
        float f = texture2D(uFoam, vUv * vec2(1.0, 1.0) + vec2(0.0, vAge * 0.01)).r;
        float f2 = texture2D(uFoam, vWorld.xz * 0.09 + 0.3).r;
        float s = abs(vSide);
        float edges = smoothstep(0.45, 0.9, s) * smoothstep(1.0, 0.88, s);
        float center = smoothstep(0.7, 0.0, s) * smoothstep(3.5, 0.0, vAge);
        float a = vA * clamp((edges * 1.0 + center * 1.2) * (0.25 + f * 1.1) * (0.6 + f2 * 0.6), 0.0, 1.0);
        if (a < 0.01) discard;
        gl_FragColor = vec4(vec3(0.95, 0.98, 1.0), a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float dist = length(cameraPosition - vWorld);
        float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fog);
      }`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;

  const trails = [];
  for (let c = 0; c < nCrafts; c++) trails.push({ x: new Float32Array(M), z: new Float32Array(M), b: new Float32Array(M).fill(-99), i: new Float32Array(M), px: new Float32Array(M), pz: new Float32Array(M), o: new Float32Array(M), odo: 0, lx: 0, lz: 0 });

  function reset(c, x, z) {
    const tr = trails[c];
    tr.x.fill(x); tr.z.fill(z); tr.b.fill(-99); tr.i.fill(0); tr.lx = x; tr.lz = z;
  }

  function update(crafts, t) {
    crafts.forEach((c, ci) => {
      const tr = trails[ci];
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      const sx = c.x - fx * 1.5, sz = c.z - fz * 1.5;
      const inten = c.inWater ? smoothstep(2, 18, c.speed) : 0;
      tr.odo += Math.hypot(sx - tr.lx, sz - tr.lz);
      tr.lx = sx; tr.lz = sz;
      const dx = sx - tr.x[1], dz = sz - tr.z[1];
      if (dx * dx + dz * dz > 2.2 * 2.2) {
        for (let k = M - 1; k > 1; k--) {
          tr.x[k] = tr.x[k - 1]; tr.z[k] = tr.z[k - 1]; tr.b[k] = tr.b[k - 1]; tr.i[k] = tr.i[k - 1];
          tr.px[k] = tr.px[k - 1]; tr.pz[k] = tr.pz[k - 1]; tr.o[k] = tr.o[k - 1];
        }
        tr.x[1] = sx; tr.z[1] = sz; tr.b[1] = t; tr.i[1] = inten; tr.px[1] = -fz; tr.pz[1] = fx; tr.o[1] = tr.odo;
      }
      tr.x[0] = sx; tr.z[0] = sz; tr.b[0] = t; tr.i[0] = inten * 0.6; tr.px[0] = -fz; tr.pz[0] = fx; tr.o[0] = tr.odo;
      tr.i[M - 1] = 0;
      for (let k = 0; k < M; k++) {
        const b = (ci * M + k) * 2;
        const taper = smoothstep(M - 1, M - 14, k);
        for (let s = 0; s < 2; s++) {
          aXZ[(b + s) * 2] = tr.x[k]; aXZ[(b + s) * 2 + 1] = tr.z[k];
          aPerp[(b + s) * 2] = tr.px[k]; aPerp[(b + s) * 2 + 1] = tr.pz[k];
          aBirth[b + s] = tr.b[k]; aInt[b + s] = tr.i[k] * taper; aOdo[b + s] = tr.o[k];
        }
      }
    });
    for (const n of ['aXZ', 'aPerp', 'aBirth', 'aInt', 'aOdo']) geo.attributes[n].needsUpdate = true;
  }

  return { mesh, update, reset };
}
