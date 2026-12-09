// Oceano con trazado de rayos por pixel:
//  - reflejos trazados contra el relieve de la isla (campo de alturas) y contra las motos y pilotos (elipsoides)
//  - refraccion trazada hasta el fondo marino con absorcion fisica de la luz (Beer-Lambert) y causticas
//  - sombras trazadas de las motos y de las colinas sobre el agua y el fondo
//  - olas de Gerstner + espectro de oleaje (FFT) en tres escalas, brillos del sol con GGX, espuma y dispersion
import * as THREE from 'three';
import { GLSL_WAVES, waveUniforms } from './waves.js';
import { GLSL_EQUIRECT } from './sky.js';

export const MAXC = 6;
export const HULL_OFF = new THREE.Vector3(0, 0.3, 0.05);
export const RIDER_OFF = new THREE.Vector3(0, 1.15, 0.32);

export function createWater({ skyTex, normalMap, causTex, foamTex, hf, light, sunDir, fogColor, fogDensity, quality }) {
  const SEG = quality >= 1 ? 280 : 180;
  const R = 3200;
  const lin = 0.032;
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

  const far = () => new THREE.Vector4(0, -1000, 0, 0);
  const fogLin = new THREE.Vector3(fogColor.x ** 2.2, fogColor.y ** 2.2, fogColor.z ** 2.2);
  const uniforms = {
    ...waveUniforms,
    uOffset: { value: new THREE.Vector2() },
    uSky: { value: skyTex },
    uNormalMap: { value: normalMap },
    uCaus: { value: causTex },
    uFoam: { value: foamTex },
    uHF: { value: hf.tex },
    uLM: { value: light.tex },
    uAlb: { value: null },
    uRect: { value: hf.rect },
    uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(1.0, 0.93, 0.82).multiplyScalar(1.15) },
    uScatter: { value: new THREE.Vector3(0.004, 0.105, 0.15) },
    uSigma: { value: new THREE.Vector3(0.46, 0.1, 0.078) },
    uFogColor: { value: fogColor },
    uFogLin: { value: fogLin },
    uFogDensity: { value: fogDensity },
    uDebug: { value: 0 },
    uHull: { value: Array.from({ length: MAXC }, far) },
    uRider: { value: Array.from({ length: MAXC }, far) },
    uHullCol: { value: Array.from({ length: MAXC }, () => new THREE.Color(1, 1, 1)) },
    uRiderCol: { value: Array.from({ length: MAXC }, () => new THREE.Color(0.2, 0.2, 0.2)) },
  };
  const hq = quality >= 1;
  const defines = {
    MAXC,
    RT_STEPS: hq ? 30 : 16,
    RT_DT0: hq ? '0.45' : '0.9',
    RT_GROW: hq ? '1.25' : '1.46',
    RT_REFINE: hq ? 5 : 3,
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    defines,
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
      uniform sampler2D uSky, uNormalMap, uFoam, uHF, uLM, uAlb, uCaus;
      uniform vec4 uRect;
      uniform vec3 uSunDir, uSunColor, uFogColor, uFogLin, uScatter, uSigma;
      uniform float uFogDensity;
      uniform int uDebug;
      uniform vec4 uHull[MAXC];
      uniform vec4 uRider[MAXC];
      uniform vec3 uHullCol[MAXC];
      uniform vec3 uRiderCol[MAXC];
      varying vec3 vWorld;
      varying vec3 vN;
      varying float vCrest;
      ${GLSL_EQUIRECT}

      const vec3 HULL_R = vec3(0.62, 0.36, 1.62);
      const vec3 RIDER_R = vec3(0.3, 0.52, 0.28);
      const mat2 ROT1 = mat2(0.799, 0.602, -0.602, 0.799);
      const mat2 ROT2 = mat2(0.326, -0.946, 0.946, 0.326);

      vec2 hfUv(vec2 xz) { return (xz - uRect.xy) / uRect.z; }
      float hTop(vec2 xz) { return textureLod(uHF, hfUv(xz), 0.0).g; }
      float hGround(vec2 xz) { return textureLod(uHF, hfUv(xz), 0.0).r; }
      vec3 topView(vec2 xz, float lod) { vec2 u = hfUv(xz); return textureLod(uAlb, vec2(u.x, 1.0 - u.y), lod).rgb; }
      vec3 skyL(vec3 d, float lod) { d.y = max(d.y, 0.004); return textureLod(uSky, equirectUv(normalize(d)), lod).rgb; }

      // ---- rayos contra elipsoides girados (casco y piloto de cada moto) ----
      void toLocal(vec3 ro, vec3 rd, vec4 c, vec3 rad, out vec3 lo, out vec3 ld, out float cs, out float sn) {
        cs = cos(c.w); sn = sin(c.w);
        vec3 o = ro - c.xyz;
        lo = vec3(o.x * cs - o.z * sn, o.y, o.x * sn + o.z * cs) / rad;
        ld = vec3(rd.x * cs - rd.z * sn, rd.y, rd.x * sn + rd.z * cs) / rad;
      }
      float rayEll(vec3 ro, vec3 rd, vec4 c, vec3 rad, out vec3 n) {
        vec3 lo, ld; float cs, sn;
        toLocal(ro, rd, c, rad, lo, ld, cs, sn);
        float a = dot(ld, ld), b = dot(lo, ld), h = b * b - a * (dot(lo, lo) - 1.0);
        n = vec3(0.0, 1.0, 0.0);
        if (h < 0.0) return -1.0;
        float t = (-b - sqrt(h)) / a;
        vec3 lp = (lo + ld * t) / rad;
        n = normalize(vec3(lp.x * cs + lp.z * sn, lp.y, -lp.x * sn + lp.z * cs));
        return t;
      }
      // sombra suave: distancia minima del rayo al elipsoide
      float occEll(vec3 ro, vec3 rd, vec4 c, vec3 rad) {
        vec3 lo, ld; float cs, sn;
        toLocal(ro, rd, c, rad, lo, ld, cs, sn);
        float t = max(-dot(lo, ld) / dot(ld, ld), 0.0);
        return smoothstep(0.72, 1.3, length(lo + ld * t));
      }
      float craftShadow(vec3 p) {
        float s = 1.0;
        for (int i = 0; i < MAXC; i++) {
          vec2 d = uHull[i].xz - p.xz;
          if (dot(d, d) > 49.0) continue;
          s *= occEll(p, uSunDir, uHull[i], HULL_R) * occEll(p, uSunDir, uRider[i], RIDER_R);
        }
        return s;
      }
      vec3 craftShade(vec3 base, vec3 n, vec3 p) {
        float d = max(dot(n, uSunDir), 0.0);
        return base * (uSunColor * d * 1.2 + vec3(0.3, 0.38, 0.48) * (0.6 + 0.4 * n.y));
      }

      // ---- reflejo trazado: motos, relieve de la isla y cielo ----
      vec3 traceRefl(vec3 P, vec3 R, float lod, float F) {
        float tb = 1e5;
        vec3 col = vec3(0.0), n;
        for (int i = 0; i < MAXC; i++) {
          vec2 d = uHull[i].xz - P.xz;
          if (dot(d, d) > 22500.0) continue;
          float t = rayEll(P, R, uHull[i], HULL_R, n);
          if (t > 0.0 && t < tb) { tb = t; col = craftShade(uHullCol[i], n, P + R * t); }
          t = rayEll(P, R, uRider[i], RIDER_R, n);
          if (t > 0.0 && t < tb) { tb = t; col = craftShade(uRiderCol[i], n, P + R * t); }
        }
        if (R.y < 0.6 && F > 0.04) {
          float t = 0.0, dt = RT_DT0, tp = 0.0;
          for (int i = 0; i < RT_STEPS; i++) {
            tp = t; t += dt; dt *= RT_GROW;
            vec3 p = P + R * t;
            if (p.y > uRect.w || t > tb) break;
            if (p.y < hTop(p.xz)) {
              float a = tp, b = t;
              for (int k = 0; k < RT_REFINE; k++) {
                float m = 0.5 * (a + b);
                vec3 q = P + R * m;
                if (q.y < hTop(q.xz)) b = m; else a = m;
              }
              vec3 q = P + R * b;
              vec3 c = topView(q.xz, clamp(log2(1.0 + b * 0.03) + lod * 0.4, 0.0, 5.0));
              float fg = 1.0 - exp(-uFogDensity * uFogDensity * b * b);
              tb = b;
              col = mix(c, uFogLin, fg);
              break;
            }
          }
        }
        return tb < 1e4 ? col : skyL(R, lod);
      }

      // ---- refraccion trazada hasta el fondo con absorcion y causticas ----
      vec3 traceRefr(vec3 P, vec3 T, float sunV, float dist) {
        float ty = max(-T.y, 0.25);
        float d0 = P.y - hGround(P.xz);
        vec3 deep = uScatter * mix(0.5, 1.0, sunV);
        if (d0 > 30.0) return deep;
        float t = max(d0, 0.0) / ty;
        for (int k = 0; k < 3; k++) {
          vec3 q = P + T * min(t, 60.0);
          t = max(P.y - hGround(q.xz), 0.0) / ty;
        }
        t = min(t, 60.0);
        vec3 q = P + T * t;
        float dB = max(P.y - q.y, 0.0);
        float lodB = clamp(log2(1.0 + dist * 0.02), 0.0, 4.0);
        vec3 bed = topView(q.xz, lodB);
        float lodC = clamp(log2(1.0 + dist * 0.06), 0.0, 6.0);
        vec2 cu = q.xz * 0.085;
        float c1 = textureLod(uCaus, cu + vec2(uTime * 0.021, uTime * 0.013), lodC).r;
        float c2 = textureLod(uCaus, cu * 1.17 + vec2(-uTime * 0.017, uTime * 0.02) + 0.37, lodC).r;
        float caus = min(c1, c2) * 4.2;
        float sh = sunV * craftShadow(q);
        float causK = exp(-dB * 0.07) * smoothstep(0.0, 0.8, dB) * smoothstep(400.0, 40.0, dist);
        vec3 lit = bed * (0.4 + sh * (0.6 + (caus - 0.5) * 1.1 * causK));
        vec3 trans = exp(-uSigma * (t + dB * 1.2));
        return lit * trans + deep * (1.0 - exp(-uSigma * t));
      }

      void main() {
        vec3 V = cameraPosition - vWorld;
        float dist = length(V);
        V /= dist;
        vec2 p = vWorld.xz;
        // oleaje fino: espectro FFT en tres escalas y direcciones
        vec4 n1 = texture2D(uNormalMap, p * 0.027 + vec2(uTime * 0.012, uTime * 0.006));
        vec4 n2 = texture2D(uNormalMap, ROT1 * p * 0.071 + vec2(-uTime * 0.017, uTime * 0.021));
        vec4 n3 = texture2D(uNormalMap, ROT2 * p * 0.19 + vec2(uTime * 0.034, -uTime * 0.025));
        vec2 s1 = (n1.xy * 2.0 - 1.0) / max(n1.z * 2.0 - 1.0, 0.1);
        vec2 s2 = ((n2.xy * 2.0 - 1.0) / max(n2.z * 2.0 - 1.0, 0.1)) * ROT1;
        vec2 s3 = ((n3.xy * 2.0 - 1.0) / max(n3.z * 2.0 - 1.0, 0.1)) * ROT2;
        float fade = 1.0 / (1.0 + dist * 0.012);
        vec2 slope = (s1 * 0.85 + s2 * 0.6 + s3 * 0.42 * fade) * (0.6 * fade + 0.12);
        vec3 N = normalize(vN + vec3(slope.x, 0.0, slope.y));
        float NdV = max(dot(N, V), 0.002);

        vec4 lm = texture2D(uLM, hfUv(p));
        vec3 P = vWorld + vec3(0.0, 0.04, 0.0);
        float sunV = lm.r * craftShadow(P);

        // fresnel y reflejo trazado
        float rough = clamp(0.055 + dist * 0.00026, 0.055, 0.2);
        float F = (0.02 + 0.98 * pow(1.0 - NdV, 5.0)) * (1.0 - rough * 0.9);
        vec3 Rv = reflect(-V, N);
        Rv.y = abs(Rv.y) + 0.012;
        Rv = normalize(Rv);
        float lodR = rough * 8.0 + log2(1.0 + dist * 0.004);
        vec3 refl = traceRefl(P, Rv, lodR, F) * mix(0.75, 1.0, lm.g);

        // refraccion trazada
        vec3 T = refract(-V, N, 0.7519);
        vec3 refr = traceRefr(vWorld, T, sunV, dist);
        // dispersion de la luz del sol a traves de las crestas (contraluz)
        float sss = pow(clamp(dot(-V, uSunDir) * 0.6 + 0.4, 0.0, 1.0), 4.0) * clamp(vCrest * 1.7 + 0.25 + (n1.a - 0.5) * 0.6, 0.0, 1.4);
        refr += vec3(0.04, 0.4, 0.36) * uSunColor * sss * 0.55 * sunV;

        vec3 col = mix(refr, refl, F);

        // brillo del sol (GGX)
        vec3 H = normalize(uSunDir + V);
        float nh = clamp(dot(N, H), 0.0, 1.0), nl = clamp(dot(N, uSunDir), 0.0, 1.0), vh = clamp(dot(V, H), 0.0, 1.0);
        float a2 = rough * rough;
        float dd = nh * nh * (a2 - 1.0) + 1.0;
        float D = a2 / (3.14159 * dd * dd);
        float Fs = 0.02 + 0.98 * pow(1.0 - vh, 5.0);
        float kG = rough * 0.5;
        float G = nl / (nl * (1.0 - kG) + kG) * NdV / (NdV * (1.0 - kG) + kG);
        col += uSunColor * min(D * Fs * G / (4.0 * NdV) * 3.4, 70.0) * sunV;

        // espuma: crestas, orilla y oleaje rompiendo
        float depth = max(vWorld.y - hGround(p), 0.0);
        float fn = texture2D(uFoam, p * 0.075 + vec2(uTime * 0.012, 0.0)).r;
        float fn2 = texture2D(uFoam, p * 0.21 - vec2(0.0, uTime * 0.02)).r;
        float crestFoam = smoothstep(0.52, 0.95, vCrest + fn * 0.6 + (n1.a - 0.5) * 0.35) * 0.9;
        float shoreBand = smoothstep(0.9, 0.04, depth);
        float shoreWave = smoothstep(0.2, 0.9, 0.5 + 0.5 * sin(depth * 7.0 - uTime * 1.8));
        float shoreFoam = shoreBand * (0.35 + 0.65 * shoreWave) * smoothstep(0.25, 0.75, fn * 0.7 + fn2 * 0.5);
        float foam = clamp(crestFoam * (fn2 * 0.7 + 0.5) + shoreFoam, 0.0, 1.0);
        foam *= 1.0 / (1.0 + dist * 0.0025);
        vec3 foamCol = vec3(0.9, 0.95, 1.0) * (uSunColor * (0.35 + 0.65 * max(dot(vN, uSunDir), 0.0)) * sunV * 0.85 + vec3(0.42, 0.5, 0.6) * lm.g);
        col = mix(col, foamCol, foam);

        if (uDebug == 1) col = refl;
        else if (uDebug == 2) col = refr;
        else if (uDebug == 3) col = vec3(F);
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

  // posicion de cascos y pilotos para los rayos
  const tmp = new THREE.Vector3();
  function setCrafts(crafts) {
    for (let i = 0; i < MAXC; i++) {
      const c = crafts[i];
      const h = uniforms.uHull.value[i], r = uniforms.uRider.value[i];
      if (!c) { h.set(0, -1000, 0, 0); r.set(0, -1000, 0, 0); continue; }
      const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw);
      const at = (o, out) => {
        tmp.set(cs * o.x + sn * o.z, o.y, -sn * o.x + cs * o.z);
        out.set(c.x + tmp.x, c.y + tmp.y, c.z + tmp.z, c.yaw);
      };
      at(HULL_OFF, h);
      at(RIDER_OFF, r);
    }
  }
  function setCraftColors(i, hull, rider) {
    uniforms.uHullCol.value[i].copy(hull);
    uniforms.uRiderCol.value[i].copy(rider);
  }

  return { mesh, uniforms, follow, setCrafts, setCraftColors };
}
