// Cielo tropical: se genera una sola vez en una textura equirectangular HDR
// (gradiente, sol y cumulos) y se usa para la cupula, los reflejos del agua y la iluminacion.
import * as THREE from 'three';

export const SUN_DIR = new THREE.Vector3(-0.42, 0.62, -0.66).normalize();

export const GLSL_EQUIRECT = /* glsl */ `
vec2 equirectUv(vec3 d) {
  return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5);
}
`;

const genFrag = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uSun;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 7; i++) { s += a * vn(p); p = p * 2.03 + vec2(17.1, 9.3); a *= 0.5; }
  return s;
}
void main(){
  float ang = (vUv.x - 0.5) * 6.2831853;
  float lat = (vUv.y - 0.5) * 3.1415926;
  vec3 dir = vec3(cos(ang) * cos(lat), sin(lat), sin(ang) * cos(lat));
  float y = dir.y;
  vec3 zenith = vec3(0.045, 0.21, 0.62);
  vec3 mid = vec3(0.16, 0.45, 0.86);
  vec3 horizon = vec3(0.62, 0.80, 0.93);
  float t = pow(clamp(y, 0.0, 1.0), 0.5);
  vec3 col = mix(horizon, mid, smoothstep(0.0, 0.45, t));
  col = mix(col, zenith, smoothstep(0.45, 1.0, t));
  if (y < 0.0) col = mix(horizon, vec3(0.30, 0.50, 0.62), clamp(-y * 2.5, 0.0, 1.0));
  float sd = max(dot(dir, uSun), 0.0);
  vec3 sunCol = vec3(1.0, 0.95, 0.85);
  col += sunCol * (pow(sd, 6.0) * 0.18 + pow(sd, 60.0) * 0.6);
  // nubes cumulo proyectadas sobre un plano
  if (y > 0.0) {
    vec2 cp = dir.xz / (y + 0.09) * 1.15;
    vec2 w = vec2(fbm(cp * 0.55 + 3.1), fbm(cp * 0.55 - 7.7));
    float n = fbm(cp * 0.8 + w * 1.4);
    float cover = mix(0.56, 0.47, smoothstep(0.35, 0.02, y));
    float dens = smoothstep(cover, cover + 0.17, n);
    float nl = fbm(cp * 0.8 + w * 1.4 + uSun.xz * 0.35);
    float shade = clamp(0.55 + (n - nl) * 3.5, 0.0, 1.0);
    vec3 cLit = vec3(1.08, 1.06, 1.02) * (1.0 + pow(sd, 8.0) * 0.6);
    vec3 cDark = vec3(0.55, 0.64, 0.76);
    vec3 cloud = mix(cDark, cLit, shade);
    float fadeH = smoothstep(0.0, 0.07, y);
    col = mix(col, cloud, dens * fadeH * 0.96);
    col = mix(col, horizon * 1.05, smoothstep(0.12, 0.0, y) * 0.55);
  }
  // disco solar
  col += sunCol * smoothstep(0.99986, 0.99993, sd) * 40.0 + sunCol * pow(sd, 2200.0) * 3.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

export function createSky(renderer) {
  const rt = new THREE.WebGLRenderTarget(2048, 1024, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mat = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: genFrag,
    uniforms: { uSun: { value: SUN_DIR } },
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  scene.add(quad);
  const prevRT = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  renderer.setRenderTarget(prevRT);
  mat.dispose();
  quad.geometry.dispose();

  const texture = rt.texture;
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.wrapS = THREE.RepeatWrapping;

  return { texture, rt };
}

export function createSkyDome(texture, fogColorSrgb) {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSky: { value: texture }, uFog: { value: fogColorSrgb } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSky;
      uniform vec3 uFog;
      varying vec3 vDir;
      ${GLSL_EQUIRECT}
      void main(){
        vec3 d = normalize(vDir);
        gl_FragColor = vec4(texture2D(uSky, equirectUv(d)).rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFog, smoothstep(0.05, -0.01, d.y) * 0.85 + smoothstep(0.12, 0.0, d.y) * 0.15);
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3500, 48, 24), mat);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  return dome;
}
