// Oceano: malla que sigue al jugador (mas densa en el centro) con olas de Gerstner,
// reflejo del cielo, fresnel, brillo del sol, espuma en crestas y orilla y color turquesa en lo poco profundo.
import * as THREE from 'three';
import { GLSL_WAVES, waveUniforms } from './waves.js';
import { GLSL_EQUIRECT } from './sky.js';

export function createWater({ skyTex, normalMap, foamTex, depthTex, depthRect, sunDir, fogColor, fogDensity, quality }) {
  const SEG = quality >= 1 ? 240 : 170;
  const R = 3200;
  const lin = 0.035;
  const geo = new THREE.BufferGeometry();
  const V = SEG + 1;
  const pos = new Float32Array(V * V * 3);
  const map = (u) => {
    const s = Math.sign(u), a = Math.abs(u);
    return s * R * (lin * a + (1 - lin) * a * a * a);
  };
  for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
    const k = (j * V + i) * 3;
    pos[k] = map((i / SEG) * 2 - 1);
    pos[k + 1] = 0;
    pos[k + 2] = map((j / SEG) * 2 - 1);
  }
  const idx = [];
  for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
    const a = j * V + i, b = a + 1, c = a + V, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const uniforms = {
    ...waveUniforms,
    uOffset: { value: new THREE.Vector2() },
    uSky: { value: skyTex },
    uNormalMap: { value: normalMap },
    uFoam: { value: foamTex },
    uDepth: { value: depthTex },
    uDepthRect: { value: depthRect },
    uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(1.0, 0.93, 0.82).multiplyScalar(1.15) },
    uDeep: { value: new THREE.Color(0x0a5876) },
    uMid: { value: new THREE.Color(0x118598) },
    uShallow: { value: new THREE.Color(0x38c6bd) },
    uFogColor: { value: fogColor },
    uFogDensity: { value: fogDensity },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      ${GLSL_WAVES}
      uniform vec2 uOffset;
      varying vec3 vWorld;
      varying vec3 vN;
      varying float vCrest;
      void main() {
        vec2 wp = position.xz + uOffset;
        float dist = length(wp - cameraPosition.xz);
        vec3 n; float crest;
        vec3 d = gerstner(wp, dist, n, crest);
        vec3 world = vec3(wp.x + d.x, d.y, wp.y + d.z);
        vWorld = world;
        vN = n;
        vCrest = crest;
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uSky, uNormalMap, uFoam, uDepth;
      uniform vec4 uDepthRect;
      uniform vec3 uSunDir, uSunColor, uDeep, uMid, uShallow, uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorld;
      varying vec3 vN;
      varying float vCrest;
      ${GLSL_EQUIRECT}
      void main() {
        vec3 V = cameraPosition - vWorld;
        float dist = length(V);
        V /= dist;
        vec2 uv1 = vWorld.xz * 0.043 + vec2(uTime * 0.011, uTime * 0.007);
        vec2 uv2 = vWorld.xz * 0.117 + vec2(-uTime * 0.016, uTime * 0.019);
        vec3 t1 = texture2D(uNormalMap, uv1).rgb * 2.0 - 1.0;
        vec3 t2 = texture2D(uNormalMap, uv2).rgb * 2.0 - 1.0;
        vec3 t3 = texture2D(uNormalMap, vWorld.xz * 0.29 + vec2(uTime * 0.03, -uTime * 0.021)).rgb * 2.0 - 1.0;
        float detail = 0.5 / (1.0 + dist * 0.012);
        vec3 N = normalize(vN + vec3(t1.x * 0.8 + t2.x * 0.6 + t3.x * 0.45, 0.0, t1.y * 0.8 + t2.y * 0.6 + t3.y * 0.45) * detail);

        vec2 duv = (vWorld.xz - uDepthRect.xy) / uDepthRect.z;
        float th = texture2D(uDepth, duv).r * 255.0 / 4.0 - 32.0;
        float depth = max(vWorld.y - th, 0.0);
        float shallow = exp(-depth * 0.22);
        float veryShallow = exp(-depth * 0.9);

        float NdV = max(dot(N, V), 0.0);
        float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
        vec3 R = reflect(-V, N);
        R.y = abs(R.y) + 0.02;
        vec3 refl = texture2D(uSky, equirectUv(normalize(R))).rgb;

        vec3 body = mix(uDeep, uMid, smoothstep(-0.2, 0.6, vCrest) * 0.6 + 0.2);
        body = mix(body, uShallow, shallow);
        body = mix(body, vec3(0.80, 0.86, 0.68), veryShallow * 0.55);
        float sss = pow(max(dot(-V, uSunDir) * 0.5 + 0.5, 0.0), 3.0) * max(vCrest + 0.15, 0.0);
        body += uShallow * sss * 0.9;
        float diff = max(dot(N, uSunDir), 0.0) * 0.45 + 0.55;
        vec3 col = body * diff * uSunColor;
        col = mix(col, refl * 0.9, clamp(F * 0.85, 0.0, 1.0));

        vec3 H = normalize(uSunDir + V);
        float nh = max(dot(N, H), 0.0);
        col += uSunColor * (pow(nh, 900.0) * 30.0 + pow(nh, 120.0) * 0.9) * (1.0 - veryShallow * 0.5);

        float fn = texture2D(uFoam, vWorld.xz * 0.075 + vec2(uTime * 0.012, 0.0)).r;
        float fn2 = texture2D(uFoam, vWorld.xz * 0.21 - vec2(0.0, uTime * 0.02)).r;
        float crestFoam = smoothstep(0.5, 0.95, vCrest + fn * 0.6) * 0.9;
        float shoreBand = smoothstep(0.9, 0.04, depth);
        float shoreWave = smoothstep(0.2, 0.9, 0.5 + 0.5 * sin(depth * 7.0 - uTime * 1.8));
        float shoreFoam = shoreBand * (0.35 + 0.65 * shoreWave) * smoothstep(0.25, 0.75, fn * 0.7 + fn2 * 0.5);
        float foam = clamp(crestFoam * (fn2 * 0.7 + 0.5) + shoreFoam, 0.0, 1.0);
        foam *= 1.0 / (1.0 + dist * 0.0025);
        col = mix(col, vec3(0.93, 0.97, 1.0) * (0.78 + 0.22 * diff), foam);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, fogF);
      }`,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = 'agua';

  function follow(x, z) {
    const sx = Math.round(x / 4) * 4, sz = Math.round(z / 4) * 4;
    uniforms.uOffset.value.set(sx, sz);
  }

  return { mesh, uniforms, follow };
}
