// Efectos de agua: gotas individuales (cada una con su fisica, reflejo, refraccion y destello del sol,
// alargadas por el movimiento), bruma de rocio iluminada a contraluz y ondas circulares donde cae cada gota.
// Tambien las estelas de espuma sobre las olas.
import * as THREE from 'three';
import { GLSL_WAVES, waveUniforms, waveHeightFast } from './waves.js';
import { GLSL_EQUIRECT } from './sky.js';
import { smoothstep } from './util.js';

export const DROP = 0, MIST = 1, RING = 2;

export function createSpray({ fogColor, fogDensity, skyTex, foamTex, sunDir, max = 6000, rand = Math.random }) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const iPS = new Float32Array(max * 4), iVL = new Float32Array(max * 4), iTS = new Float32Array(max * 2);
  const aPS = new THREE.InstancedBufferAttribute(iPS, 4).setUsage(THREE.DynamicDrawUsage);
  const aVL = new THREE.InstancedBufferAttribute(iVL, 4).setUsage(THREE.DynamicDrawUsage);
  const aTS = new THREE.InstancedBufferAttribute(iTS, 2).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iPS', aPS);
  geo.setAttribute('iVL', aVL);
  geo.setAttribute('iTS', aTS);
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const uniforms = {
    ...waveUniforms,
    uSky: { value: skyTex }, uFoam: { value: foamTex }, uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(1.0, 0.93, 0.82).multiplyScalar(1.15) },
    uFogColor: { value: fogColor }, uFogDensity: { value: fogDensity },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${GLSL_WAVES}
      attribute vec4 iPS; attribute vec4 iVL; attribute vec2 iTS;
      varying vec2 vC; varying float vA; varying float vType; varying vec3 vWorld; varying float vLen;
      varying vec2 vAxX; varying vec2 vAxY; varying float vSeed;
      void main() {
        float type = iTS.x, size = iPS.w, life = iVL.w;
        vType = type; vSeed = iTS.y; vC = position.xy; vLen = 1.0;
        vAxX = vec2(1.0, 0.0); vAxY = vec2(0.0, 1.0);
        if (type > 1.5) {
          // onda circular sobre la superficie (sigue a la ola)
          vec3 n; float crest;
          float dist = length(iPS.xz - cameraPosition.xz);
          vec3 d = gerstner(iPS.xz, dist, n, crest);
          float r = size * (0.12 + 0.88 * sqrt(life));
          vec3 w = vec3(iPS.x + d.x + position.x * r, d.y + 0.035, iPS.z + d.z + position.y * r);
          vWorld = w;
          vA = (1.0 - life) * (1.0 - life) * smoothstep(0.0, 0.06, life);
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
          return;
        }
        vec4 mv = viewMatrix * vec4(iPS.xyz, 1.0);
        vWorld = iPS.xyz;
        float depth = max(-mv.z, 0.05);
        if (type < 0.5) {
          // gota: tamano minimo de un pixel y estela en la direccion de su movimiento
          float s = max(size, depth * 0.0011);
          vec3 vv = mat3(viewMatrix) * iVL.xyz;
          vec2 dir = vv.xy;
          float sp = length(dir);
          vec2 ax = sp > 0.001 ? dir / sp : vec2(0.0, 1.0);
          vec2 ay = vec2(-ax.y, ax.x);
          float streak = sp * 0.014;
          float halfL = s + streak * 0.5;
          mv.xy += ax * (position.x * halfL - streak * 0.5) + ay * position.y * s;
          vLen = halfL / s;
          vAxX = ax; vAxY = ay;
          vA = smoothstep(0.0, 0.04, life) * (1.0 - smoothstep(0.8, 1.0, life)) * smoothstep(0.2, 0.7, depth) * (size / s) * (size / s);
        } else {
          // bruma: mancha suave que gira y crece
          float ang = vSeed * 6.283 + life * (vSeed - 0.5) * 2.5;
          float cs = cos(ang), sn = sin(ang);
          mv.xy += vec2(position.x * cs - position.y * sn, position.x * sn + position.y * cs) * size;
          vA = pow(1.0 - life, 1.4) * smoothstep(0.0, 0.1, life) * smoothstep(0.8, 3.5, depth);
        }
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSky, uFoam;
      uniform vec3 uSunDir, uSunColor, uFogColor;
      uniform float uFogDensity;
      varying vec2 vC; varying float vA; varying float vType; varying vec3 vWorld; varying float vLen;
      varying vec2 vAxX; varying vec2 vAxY; varying float vSeed;
      ${GLSL_EQUIRECT}
      vec3 env(vec3 d, float lod) {
        if (d.y < 0.0) return mix(vec3(0.08, 0.32, 0.36), vec3(0.03, 0.15, 0.2), clamp(-d.y * 3.0, 0.0, 1.0));
        return textureLod(uSky, equirectUv(d), lod).rgb;
      }
      void main() {
        vec3 toCam = cameraPosition - vWorld;
        float dist = length(toCam);
        vec3 V = toCam / dist;
        vec3 col; float a;
        if (vType > 1.5) {
          float r = length(vC);
          float ring = exp(-pow((r - 0.8) / 0.075, 2.0));
          float ring2 = exp(-pow((r - 0.56) / 0.09, 2.0)) * 0.45;
          vec3 n = normalize(vec3(vC.x, 6.0, vC.y) * vec3(ring - ring2, 1.0, ring - ring2) + vec3(0.0, 1.0, 0.0));
          vec3 rd = reflect(-V, n);
          col = env(normalize(vec3(rd.x, abs(rd.y) + 0.02, rd.z)), 1.5) * 1.05;
          a = (ring + ring2) * vA * 0.42 * smoothstep(1.0, 0.9, r);
        } else if (vType < 0.5) {
          // gota esferica (o capsula si va rapida): normal por pixel
          float x = vC.x * vLen;
          float dx = sign(x) * max(abs(x) - (vLen - 1.0), 0.0);
          vec2 q = vec2(dx, vC.y);
          float d2 = dot(q, q);
          if (d2 > 1.0) discard;
          vec3 nv = vec3(vAxX * q.x + vAxY * q.y, sqrt(1.0 - d2));
          vec3 n = normalize(nv * mat3(viewMatrix));
          float ndv = max(dot(n, V), 0.0);
          float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
          vec3 rd = reflect(-V, n);
          // a traves de la gota se ve el mundo invertido (lente esferica)
          vec3 td = normalize(-V - 1.3 * (n - V * dot(n, V)));
          col = mix(env(td, 2.0) * 0.9, env(rd, 1.0), F);
          // el agua pulverizada lleva aire: dispersa la luz y se ve blanquecina
          col = mix(col, vec3(0.78, 0.86, 0.94) * (0.55 + 0.6 * max(uSunDir.y, 0.0)) + uSunColor * 0.25, 0.42);
          col += uSunColor * pow(max(dot(rd, uSunDir), 0.0), 380.0) * 30.0;
          col += uSunColor * pow(max(dot(td, uSunDir), 0.0), 28.0) * 2.2;
          a = vA * (0.5 + 0.5 * F) / pow(vLen, 0.65) * smoothstep(1.0, 0.75, d2);
        } else {
          float r = length(vC);
          float nz = texture2D(uFoam, vC * 0.32 + vSeed * 7.31).r;
          a = smoothstep(1.0, 0.15, r) * (0.3 + nz * 0.95) * vA * 0.3;
          float cosT = dot(-V, uSunDir);
          float g = 0.62;
          float ph = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosT, 1.5) * 0.25;
          col = vec3(0.6, 0.7, 0.8) + uSunColor * (0.42 + ph * 1.5);
        }
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, min(a, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float f = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, f);
      }`,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.name = 'gotas';

  const vel = new Float32Array(max * 3);
  const age = new Float32Array(max), dur = new Float32Array(max), s0 = new Float32Array(max), s1 = new Float32Array(max);
  const typ = new Uint8Array(max), seed = new Float32Array(max);
  let count = 0, rings = 0;
  const pos = new Float32Array(max * 3);

  function emit(x, y, z, vx, vy, vz, l, a, b, type = DROP) {
    if (count >= max) return;
    if (type === RING) { if (rings > max * 0.15) return; rings++; }
    const i = count++;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    age[i] = 0; dur[i] = l; s0[i] = a; s1[i] = b; typ[i] = type; seed[i] = rand();
  }

  function kill(i) {
    if (typ[i] === RING) rings--;
    const j = --count;
    if (i === j) return;
    pos[i * 3] = pos[j * 3]; pos[i * 3 + 1] = pos[j * 3 + 1]; pos[i * 3 + 2] = pos[j * 3 + 2];
    vel[i * 3] = vel[j * 3]; vel[i * 3 + 1] = vel[j * 3 + 1]; vel[i * 3 + 2] = vel[j * 3 + 2];
    age[i] = age[j]; dur[i] = dur[j]; s0[i] = s0[j]; s1[i] = s1[j]; typ[i] = typ[j]; seed[i] = seed[j];
  }

  function update(dt) {
    const dragD = Math.exp(-0.35 * dt), dragM = Math.exp(-2.4 * dt);
    let i = 0;
    while (i < count) {
      age[i] += dt;
      if (age[i] >= dur[i]) { kill(i); continue; }
      const k = i * 3, ty = typ[i];
      if (ty === DROP) {
        vel[k] *= dragD; vel[k + 2] *= dragD;
        vel[k + 1] = vel[k + 1] * dragD - 9.81 * dt;
        pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
        // choque con la superficie: la gota desaparece y deja una onda (y a veces rebota una gotita)
        if (vel[k + 1] < 0 && pos[k + 1] < 1.6) {
          const wy = waveHeightFast(pos[k], pos[k + 2]);
          if (pos[k + 1] < wy) {
            const sz = s0[i], x = pos[k], z = pos[k + 2];
            if (sz > 0.011 && rand() < 0.42) emit(x, wy, z, 0, 0, 0, 0.75 + rand() * 0.5, 0.16 + sz * 13 * (0.7 + rand() * 0.6), 0, RING);
            if (sz > 0.028 && rand() < 0.3) emit(x, wy + 0.02, z, (rand() - 0.5) * 0.8, 0.9 + rand() * 0.9, (rand() - 0.5) * 0.8, 0.5, sz * 0.4, sz * 0.4, DROP);
            kill(i);
            continue;
          }
        }
      } else if (ty === MIST) {
        vel[k] *= dragM; vel[k + 2] *= dragM;
        vel[k + 1] = vel[k + 1] * dragM - 1.6 * dt;
        pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
      }
      const t = age[i] / dur[i];
      const o = i * 4;
      iPS[o] = pos[k]; iPS[o + 1] = pos[k + 1]; iPS[o + 2] = pos[k + 2];
      iPS[o + 3] = ty === DROP ? s0[i] : ty === RING ? s0[i] : s0[i] + (s1[i] - s0[i]) * t;
      iVL[o] = vel[k]; iVL[o + 1] = vel[k + 1]; iVL[o + 2] = vel[k + 2]; iVL[o + 3] = t;
      iTS[i * 2] = ty; iTS[i * 2 + 1] = seed[i];
      i++;
    }
    geo.instanceCount = count;
    for (const [a, n] of [[aPS, 4], [aVL, 4], [aTS, 2]]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, Math.max(count, 1) * n);
      a.needsUpdate = true;
    }
  }

  return { mesh, points: mesh, emit, update, uniforms, get count() { return count; } };
}

// Emision por moto segun su velocidad: laminas de gotas en la proa, cola de gallo del chorro y bruma
export function emitCraftSpray(spray, c, dt, camDist, rand) {
  if (!c.inWater) return;
  const sp = c.speed;
  if (sp < 3) return;
  const lod = camDist < 60 ? 1 : camDist < 180 ? 0.45 : camDist < 350 ? 0.15 : 0;
  if (lod === 0) return;
  const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
  const rx = Math.cos(c.yaw), rz = -Math.sin(c.yaw);
  const k = smoothstep(3, 30, sp);
  const each = (n, fn) => { while (n > 0) { if (n < 1 && rand() > n) break; n -= 1; fn(); } };
  // laminas laterales en la proa: muchas gotas pequenas y algo de bruma
  const nSide = sp * 7 * dt * lod * (1 + Math.abs(c.steer) * 0.6);
  for (let s = -1; s <= 1; s += 2) {
    const n = nSide * (1 + c.steer * s * 0.8);
    each(n * 3.2, () => {
      const along = -0.2 + rand() * 0.9;
      const x = c.x + fx * along + rx * s * 0.62, z = c.z + fz * along + rz * s * 0.62;
      const out = 1.4 + sp * 0.1 * (0.4 + rand());
      const up = 1.0 + sp * 0.08 * rand() + rand() * 1.2;
      spray.emit(x, c.y + 0.08, z,
        c.vx * 0.45 + rx * s * out + (rand() - 0.5) * 0.8, up, c.vz * 0.45 + rz * s * out + (rand() - 0.5) * 0.8,
        1.6, 0.007 + rand() * rand() * 0.03, 0, DROP);
    });
    each(n * 0.45, () => {
      const along = -0.1 + rand() * 0.8;
      const x = c.x + fx * along + rx * s * 0.75, z = c.z + fz * along + rz * s * 0.75;
      spray.emit(x, c.y + 0.12, z,
        c.vx * 0.5 + rx * s * (1.2 + sp * 0.06), 0.8 + rand() * 1.4, c.vz * 0.5 + rz * s * (1.2 + sp * 0.06),
        0.5 + rand() * 0.5, 0.16 + rand() * 0.12, 0.5 + k * 0.7 * rand(), MIST);
    });
  }
  // cola de gallo del chorro
  const nTail = (0.2 + c.throttle) * sp * 4.5 * dt * lod * (c.turboOn ? 1.6 : 1);
  each(nTail * 3, () => {
    const x = c.x - fx * 1.65 + rx * (rand() - 0.5) * 0.3, z = c.z - fz * 1.65 + rz * (rand() - 0.5) * 0.3;
    const back = 3 + sp * 0.22 * (0.5 + rand() * 0.6);
    spray.emit(x, c.y + 0.25, z,
      c.vx * 0.55 - fx * back + rx * (rand() - 0.5) * 2.4, 2.2 + sp * 0.17 * (0.4 + rand() * 0.8), c.vz * 0.55 - fz * back + rz * (rand() - 0.5) * 2.4,
      2.2, 0.009 + rand() * rand() * 0.04, 0, DROP);
  });
  each(nTail * 0.6, () => {
    const x = c.x - fx * 1.7, z = c.z - fz * 1.7;
    const back = 3 + sp * 0.2 * (0.5 + rand() * 0.6);
    spray.emit(x, c.y + 0.3, z,
      c.vx * 0.55 - fx * back + rx * (rand() - 0.5) * 2, 2 + sp * 0.14 * (0.4 + rand() * 0.8), c.vz * 0.55 - fz * back + rz * (rand() - 0.5) * 2,
      0.8 + rand() * 0.7, 0.3 + rand() * 0.25, 1.1 + k * 1.6 * rand(), MIST);
  });
}

// Salpicadura al caer de un salto: corona de gotas, bruma y ondas
export function emitSplash(spray, c, power, rand) {
  const n = Math.min(420, 80 + power * 60);
  for (let i = 0; i < n; i++) {
    const a = rand() * Math.PI * 2, r = 1 + rand() * 3 + power * 0.45;
    spray.emit(c.x + Math.cos(a) * 0.9, c.y + 0.1, c.z + Math.sin(a) * 0.9,
      c.vx * 0.35 + Math.cos(a) * r, 1.5 + rand() * (2.5 + power), c.vz * 0.35 + Math.sin(a) * r,
      2.5, 0.008 + rand() * rand() * 0.05, 0, DROP);
  }
  for (let i = 0; i < n * 0.25; i++) {
    const a = rand() * Math.PI * 2, r = 0.8 + rand() * 2 + power * 0.3;
    spray.emit(c.x + Math.cos(a) * 0.8, c.y + 0.15, c.z + Math.sin(a) * 0.8,
      c.vx * 0.3 + Math.cos(a) * r, 1 + rand() * (1.5 + power * 0.5), c.vz * 0.3 + Math.sin(a) * r,
      0.7 + rand() * 0.8, 0.3, 0.9 + rand() * 0.9, MIST);
  }
  for (let i = 0; i < 3; i++) spray.emit(c.x, c.y, c.z, 0, 0, 0, 1.2 + i * 0.3, 1.6 + i * 1.3 + power * 0.4, 0, RING);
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
