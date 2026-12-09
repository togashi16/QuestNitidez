// Trazado de rayos sobre el relieve de la isla (en la GPU, una sola vez al cargar):
//  - campo de alturas del suelo y de la copa de los arboles en una textura de media precision
//  - luz del sol con sombras suaves y luz del cielo con oclusion: cada punto lanza rayos hacia el sol
//    y en 16 direcciones y busca el horizonte que tapa la luz (las colinas se hacen sombra entre si)
//  - vista cenital de la isla ya iluminada, que el agua usa para colorear sus reflejos trazados
import * as THREE from 'three';
import { DataUtils } from 'three';

// alturas: R = suelo (incluye el fondo marino), G = techo de la vegetacion
export function createHeightField(terrain, res, blobs = []) {
  const { x0, z0, S } = terrain.bounds;
  const ground = new Float32Array(res * res), top = new Float32Array(res * res);
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const x = x0 + ((i + 0.5) / res) * S, z = z0 + ((j + 0.5) / res) * S;
    const h = terrain.heightAt(x, z);
    ground[j * res + i] = h;
    top[j * res + i] = h + terrain.forestAt(x, z) * 12;
  }
  // palmeras y arboles sueltos como cupulas sobre el suelo
  const cell = S / res;
  for (const b of blobs) {
    const ci = (b.x - x0) / cell - 0.5, cj = (b.z - z0) / cell - 0.5, rr = Math.max(b.r / cell, 0.75);
    for (let j = Math.floor(cj - rr); j <= Math.ceil(cj + rr); j++) for (let i = Math.floor(ci - rr); i <= Math.ceil(ci + rr); i++) {
      if (i < 0 || j < 0 || i >= res || j >= res) continue;
      const d = Math.hypot(i - ci, j - cj) / rr;
      if (d >= 1) continue;
      const k = j * res + i;
      top[k] = Math.max(top[k], ground[k] + (b.top - ground[k]) * Math.sqrt(1 - d * d));
    }
  }
  const data = new Uint16Array(res * res * 2);
  let maxTop = 0;
  for (let k = 0; k < res * res; k++) {
    data[k * 2] = DataUtils.toHalfFloat(ground[k]);
    data[k * 2 + 1] = DataUtils.toHalfFloat(top[k]);
    maxTop = Math.max(maxTop, top[k]);
  }
  const tex = new THREE.DataTexture(data, res, res, THREE.RGFormat, THREE.HalfFloatType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return { tex, rect: new THREE.Vector4(x0, z0, S, maxTop + 2), res, ground, top };
}

function fullscreenPass(renderer, rt, material) {
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  const prev = renderer.getRenderTarget(), xr = renderer.xr.enabled;
  renderer.xr.enabled = false;
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  renderer.setRenderTarget(prev);
  renderer.xr.enabled = xr;
  quad.geometry.dispose();
  material.dispose();
}

// R = sol visible (sombras suaves de las colinas), G = cielo visible (oclusion ambiental)
export function bakeSunSky(renderer, hf, sunDir, res = 512) {
  const rt = new THREE.WebGLRenderTarget(res, res, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const mat = new THREE.ShaderMaterial({
    uniforms: { uH: { value: hf.tex }, uRect: { value: hf.rect }, uSun: { value: sunDir.clone().normalize() } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uH;
      uniform vec4 uRect;
      uniform vec3 uSun;
      varying vec2 vUv;
      float top(vec2 uv) { return textureLod(uH, uv, 0.0).g; }
      void main() {
        float h0 = max(top(vUv), 0.0) + 0.5;
        float inv = 1.0 / uRect.z;
        // rayo hacia el sol: el angulo mas alto del horizonte en esa direccion
        vec2 sd = normalize(uSun.xz);
        float sunEl = atan(uSun.y, length(uSun.xz));
        float maxEl = -1.6;
        float t = 1.5;
        for (int i = 0; i < 72; i++) {
          vec2 q = vUv + sd * (t * inv);
          maxEl = max(maxEl, atan(top(q) - h0, t));
          t *= 1.09;
        }
        // penumbra: el disco solar se tapa poco a poco
        float sunV = smoothstep(-0.03, 0.04, sunEl - maxEl);
        // cielo: 16 direcciones, cada una con su horizonte
        float sky = 0.0;
        for (int k = 0; k < 16; k++) {
          float a = float(k) * 0.3926991 + 0.2;
          vec2 d = vec2(cos(a), sin(a));
          float m = 0.0, tt = 2.0;
          for (int i = 0; i < 26; i++) {
            m = max(m, (top(vUv + d * (tt * inv)) - h0) / tt);
            tt *= 1.19;
          }
          float s2 = m * m / (1.0 + m * m);
          sky += 1.0 - s2;
        }
        sky /= 16.0;
        gl_FragColor = vec4(sunV, sky, 0.0, 1.0);
      }`,
    depthTest: false,
    depthWrite: false,
  });
  fullscreenPass(renderer, rt, mat);
  const tex = rt.texture;
  return { tex, rt, rect: hf.rect };
}

// la luz horneada en los materiales Lambert/Phong del paisaje (tambien instanciados)
export function applyBakedLight(mat, light, { translucent = false } = {}) {
  if (!mat || mat.userData.bakedLight) return;
  mat.userData.bakedLight = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.uniforms.uLM = { value: light.tex };
    sh.uniforms.uLMRect = { value: light.rect };
    sh.vertexShader = 'uniform vec4 uLMRect;\nvarying vec2 vLMuv;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        vec4 lmW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          lmW = instanceMatrix * lmW;
        #endif
        lmW = modelMatrix * lmW;
        vLMuv = (lmW.xz - uLMRect.xy) / uLMRect.z;
      }`);
    const trans = translucent ? `
      #if NUM_DIR_LIGHTS > 0
        {
          // hojas a contraluz: el sol las atraviesa y brillan verde-amarillo
          float back = pow(saturate(dot(-geometryViewDir, directionalLights[0].direction)), 3.0);
          reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * back * vec3(0.55, 0.62, 0.22);
        }
      #endif` : '';
    sh.fragmentShader = 'uniform sampler2D uLM;\nvarying vec2 vLMuv;\n' + sh.fragmentShader.replace('#include <aomap_fragment>', `${trans}
      {
        vec4 lm = texture2D(uLM, vLMuv);
        reflectedLight.directDiffuse *= lm.r;
        reflectedLight.directSpecular *= lm.r;
        reflectedLight.indirectDiffuse *= mix(0.3, 1.08, lm.g);
      }
      #include <aomap_fragment>`);
  };
  const prevKey = mat.customProgramCacheKey;
  mat.customProgramCacheKey = function () { return (prevKey ? prevKey.call(this) : '') + (translucent ? '|lmT' : '|lm'); };
  mat.needsUpdate = true;
}

// vista cenital (ortografica) de la isla ya iluminada, en color lineal HDR
export function bakeTopView(renderer, scene, rect, res, hide = []) {
  const rt = new THREE.WebGLRenderTarget(res, res, {
    type: THREE.HalfFloatType, samples: 4, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
  });
  const S = rect.z, cx = rect.x + S / 2, cz = rect.y + S / 2;
  const cam = new THREE.OrthographicCamera(-S / 2, S / 2, S / 2, -S / 2, 10, 2400);
  cam.position.set(cx, 1200, cz);
  cam.up.set(0, 0, -1);
  cam.lookAt(cx, 0, cz);
  cam.updateMatrixWorld();
  const vis = hide.map((o) => o.visible);
  hide.forEach((o) => { o.visible = false; });
  const fog = scene.fog, bg = scene.background;
  scene.fog = null;
  scene.background = null;
  const prev = renderer.getRenderTarget(), xr = renderer.xr.enabled;
  const cc = new THREE.Color(); renderer.getClearColor(cc); const ca = renderer.getClearAlpha();
  renderer.xr.enabled = false;
  renderer.setClearColor(0x0b3a48, 1);
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, cam);
  renderer.setRenderTarget(prev);
  renderer.setClearColor(cc, ca);
  renderer.xr.enabled = xr;
  scene.fog = fog;
  scene.background = bg;
  hide.forEach((o, i) => { o.visible = vis[i]; });
  rt.texture.wrapS = rt.texture.wrapT = THREE.ClampToEdgeWrapping;
  rt.texture.userData.rt = rt;
  return rt.texture;
}

// sol visible en un punto (CPU): para atenuar la luz de las motos bajo la sombra de las colinas
export function sunVisibilityAt(hf, sunDir, x, z, y) {
  const { res, top, rect } = hf;
  const S = rect.z;
  const hAt = (px, pz) => {
    const fx = ((px - rect.x) / S) * res - 0.5, fz = ((pz - rect.y) / S) * res - 0.5;
    const i = Math.max(0, Math.min(res - 2, Math.floor(fx))), j = Math.max(0, Math.min(res - 2, Math.floor(fz)));
    const u = Math.min(1, Math.max(0, fx - i)), v = Math.min(1, Math.max(0, fz - j));
    const a = top[j * res + i], b = top[j * res + i + 1], c = top[(j + 1) * res + i], d = top[(j + 1) * res + i + 1];
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };
  const l = Math.hypot(sunDir.x, sunDir.z), dx = sunDir.x / l, dz = sunDir.z / l;
  const sunEl = Math.atan2(sunDir.y, l);
  let maxEl = -1.6, t = 3;
  for (let i = 0; i < 40; i++) {
    maxEl = Math.max(maxEl, Math.atan2(hAt(x + dx * t, z + dz * t) - y, t));
    t *= 1.16;
  }
  const e = Math.max(0, Math.min(1, (sunEl - maxEl + 0.03) / 0.07));
  return e * e * (3 - 2 * e);
}
