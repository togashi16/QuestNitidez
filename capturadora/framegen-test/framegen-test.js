'use strict';
/*
 * Prueba de la generacion de cuadros (FrameGen.kt) en WebGL2, que usa el mismo lenguaje de
 * shaders que OpenGL ES 3 de Android (GLSL ES 3.00).
 *
 * Toma los shaders tal cual de FrameGen.kt y GlRenderer.kt, arma escenas con movimiento
 * conocido, genera el cuadro intermedio y lo compara con el cuadro real de ese instante.
 *
 *   node capturadora/framegen-test/framegen-test.js [carpeta-de-imagenes]
 *
 * Sale con error si el cuadro generado no es claramente mejor que mezclar los dos cuadros.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const SRC = path.join(__dirname, '..', 'src', 'main', 'java', 'com', 'gaby', 'capturadora');

/** Lee las constantes `const val NOMBRE = A + """..."""` de un archivo Kotlin. */
function kotlinStrings(file) {
  const text = fs.readFileSync(file, 'utf8');
  const out = {};
  const re = /const val (\w+) =\s*((?:\w+\s*\+\s*)*)"""([\s\S]*?)"""/g;
  let m;
  while ((m = re.exec(text))) {
    const parts = m[2].split('+').map((s) => s.trim()).filter(Boolean);
    out[m[1]] = parts.map((p) => {
      if (!(p in out)) throw new Error(`${m[1]}: no se encontró ${p}`);
      return out[p];
    }).join('') + m[3];
  }
  return out;
}

const fg = kotlinStrings(path.join(SRC, 'FrameGen.kt'));
const gr = kotlinStrings(path.join(SRC, 'GlRenderer.kt'));
const fgKt = fs.readFileSync(path.join(SRC, 'FrameGen.kt'), 'utf8');
const shaders = {
  VS_QUAD: fg.VS_QUAD, FS_LUMA0: fg.FS_LUMA0, FS_DOWN: fg.FS_DOWN, FS_SEARCH: fg.FS_SEARCH,
  FS_REFINE: fg.FS_REFINE, FS_SMOOTH: fg.FS_SMOOTH, FS_GLOBAL: fg.FS_GLOBAL, FS_INTERP: fg.FS_INTERP, VS_DISPLAY: gr.VS_DISPLAY, FS_DISPLAY: gr.FS_DISPLAY,
};
for (const [k, v] of Object.entries(shaders)) if (!v) throw new Error('Falta el shader ' + k);
const consts = {
  MOTION_WIDTH: Number(/const val MOTION_WIDTH = (\d+)/.exec(fgKt)[1]),
  LEVELS: Number(/const val LEVELS = (\d+)/.exec(fgKt)[1]),
  SMOOTH_PASSES: Number(/const val SMOOTH_PASSES = (\d+)/.exec(fgKt)[1]),
};

// ---------------------------------------------------------------------------
// Lo que corre en el navegador (mismo orden de pasadas que FrameGen.kt / GlRenderer.kt)
// ---------------------------------------------------------------------------
async function inPage({ shaders, consts, cases }) {
  const W = 1280, H = 720;          // cuadro de la "capturadora"
  const WIN_W = 1000, WIN_H = 700;  // pantalla: mas chica y con bordes negros arriba/abajo

  const canvas = document.createElement('canvas');
  canvas.width = WIN_W;
  canvas.height = WIN_H;
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 no disponible');

  // ---- utilidades GL
  function program(vs, fsrc) {
    const mk = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('Shader: ' + gl.getShaderInfoLog(s) + '\n' + src);
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fsrc));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Link: ' + gl.getProgramInfoLog(p));
    const locs = {};
    return { id: p, loc: (n) => (n in locs ? locs[n] : (locs[n] = gl.getUniformLocation(p, n))) };
  }
  function texture(w, h, internal, filter) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function fbo(tex) {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (st !== gl.FRAMEBUFFER_COMPLETE) throw new Error('FBO incompleto 0x' + st.toString(16));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return f;
  }
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const quad = () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  function bind(unit, tex, prog, name) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(prog.loc(name), unit);
  }
  function begin(f, w, h, prog) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog.id);
  }

  const P = {
    display: program(shaders.VS_DISPLAY, shaders.FS_DISPLAY),
    luma0: program(shaders.VS_QUAD, shaders.FS_LUMA0),
    down: program(shaders.VS_QUAD, shaders.FS_DOWN),
    search: program(shaders.VS_QUAD, shaders.FS_SEARCH),
    refine: program(shaders.VS_QUAD, shaders.FS_REFINE),
    smooth: program(shaders.VS_QUAD, shaders.FS_SMOOTH),
    global: program(shaders.VS_QUAD, shaders.FS_GLOBAL),
    interp: program(shaders.VS_QUAD, shaders.FS_INTERP),
  };

  // ---- ViewTransform.rect (ajustar, sin zoom) y FrameGen.levelSizes / imageRect
  function rect(vw, vh, fw, fh) {
    const fa = fw / fh, va = vw / vh;
    let sx = 1, sy = 1;
    if (fa > va) sy = va / fa; else sx = fa / va;
    return [0, 0, sx, sy];
  }
  function levelSizes(w, h) {
    const w0 = Math.min(consts.MOTION_WIDTH, Math.max(1, w));
    const h0 = Math.max(1, Math.round((w0 * h) / Math.max(1, w)));
    const out = [];
    let lw = w0, lh = h0;
    for (let k = 0; k < consts.LEVELS; k++) {
      out.push([lw, lh]);
      if (lw < 16 || lh < 16) break;
      lw = Math.floor((lw + 1) / 2);
      lh = Math.floor((lh + 1) / 2);
    }
    return out;
  }
  function imageRect(r, w, h) {
    const c = (v) => Math.min(1, Math.max(0, v));
    const hx = 0.5 / w, hy = 0.5 / h;
    return [c((r[0] - r[2] + 1) / 2) + hx, c((r[1] - r[3] + 1) / 2) + hy, c((r[0] + r[2] + 1) / 2) - hx, c((r[1] + r[3] + 1) / 2) - hy];
  }

  // ---- Escena: fondo con detalle (se panea) + objeto que se mueve
  function rng(seed) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  }
  function makeBackground(seed) {
    const c = document.createElement('canvas');
    c.width = W + 400;
    c.height = H + 400;
    const x = c.getContext('2d');
    const r = rng(seed);
    const g = x.createLinearGradient(0, 0, c.width, c.height);
    g.addColorStop(0, `hsl(${r() * 360},60%,35%)`);
    g.addColorStop(1, `hsl(${r() * 360},60%,55%)`);
    x.fillStyle = g;
    x.fillRect(0, 0, c.width, c.height);
    for (let i = 0; i < 350; i++) {
      x.fillStyle = `hsl(${r() * 360},${40 + r() * 50}%,${25 + r() * 60}%)`;
      x.beginPath();
      x.arc(r() * c.width, r() * c.height, 4 + r() * 40, 0, Math.PI * 2);
      x.fill();
    }
    x.strokeStyle = 'rgba(255,255,255,0.5)';
    for (let i = 0; i < c.width; i += 64) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + 200, c.height); x.stroke(); }
    x.fillStyle = 'white';
    x.font = 'bold 48px sans-serif';
    for (let i = 0; i < 12; i++) x.fillText('PS5 HDMI ' + i, r() * c.width, r() * c.height);
    return c;
  }
  function makeSprite() {
    const c = document.createElement('canvas');
    c.width = 260;
    c.height = 180;
    const x = c.getContext('2d');
    for (let i = 0; i < 13; i++) {
      x.fillStyle = i % 2 ? '#ffd54f' : '#d32f2f';
      x.fillRect(i * 20, 0, 20, 180);
    }
    x.fillStyle = '#000';
    x.font = 'bold 40px sans-serif';
    x.fillText('JUGADOR', 20, 100);
    return c;
  }
  const bgs = [makeBackground(7), makeBackground(99)];
  const sprite = makeSprite();

  /** Cuadro con el fondo desplazado (bx, by) y el objeto en (fx, fy); ruido opcional. */
  function frame(bgIndex, bx, by, fx, fy, noise = 0, seed = 1) {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const x = c.getContext('2d');
    x.drawImage(bgs[bgIndex], -200 - bx, -200 - by);
    if (fx !== null) x.drawImage(sprite, fx, fy);
    if (noise > 0) {
      const img = x.getImageData(0, 0, W, H);
      const r = rng(seed * 7919 + 13);
      for (let i = 0; i < img.data.length; i += 4) {
        const n = (r() - 0.5) * 2 * noise;
        img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
      }
      x.putImageData(img, 0, 0);
    }
    return c;
  }

  // ---- Texturas de cuadro completo, vistas y piramides (2 ranuras, como en la app)
  const slotTex = [texture(W, H, gl.RGBA8, gl.LINEAR), texture(W, H, gl.RGBA8, gl.LINEAR)];
  function upload(slot, canvas2d) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, slotTex[slot]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, canvas2d);
  }
  const views = [0, 1].map(() => { const t = texture(WIN_W, WIN_H, gl.RGBA8, gl.LINEAR); return { tex: t, fbo: fbo(t) }; });
  const extraView = (() => { const t = texture(WIN_W, WIN_H, gl.RGBA8, gl.LINEAR); return { tex: t, fbo: fbo(t) }; })();
  const out = (() => { const t = texture(WIN_W, WIN_H, gl.RGBA8, gl.LINEAR); return { tex: t, fbo: fbo(t) }; })();
  const R = rect(WIN_W, WIN_H, W, H);
  const IMG = imageRect(R, WIN_W, WIN_H);

  function renderView(srcTex, target) {
    begin(target.fbo, WIN_W, WIN_H, P.display);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    bind(0, srcTex, P.display, 'uTex0');
    gl.uniform4f(P.display.loc('uRect'), R[0], R[1], R[2], R[3]);
    gl.uniform2f(P.display.loc('uTexSize'), W, H);
    quad();
  }

  const levels = levelSizes(W, H).map(([w, h]) => {
    const L = { w, h, luma: [], lumaFbo: [] };
    for (let s = 0; s < 2; s++) { L.luma[s] = texture(w, h, gl.R8, gl.LINEAR); L.lumaFbo[s] = fbo(L.luma[s]); }
    L.motion = texture(w, h, gl.RGBA16I, gl.NEAREST);
    L.motionFbo = fbo(L.motion);
    L.temp = texture(w, h, gl.RGBA16I, gl.NEAREST);
    L.tempFbo = fbo(L.temp);
    return L;
  });
  const finalMotion = [0, 1].map(() => texture(levels[0].w, levels[0].h, gl.RGBA16I, gl.NEAREST));
  const finalMotionFbo = finalMotion.map(fbo);
  const globalTex = texture(1, 1, gl.RGBA16I, gl.NEAREST);
  const globalFbo = fbo(globalTex);
  let finalIdx = 0;
  let hasLast = false;

  function buildPyramid(slot) {
    const l0 = levels[0];
    begin(l0.lumaFbo[slot], l0.w, l0.h, P.luma0);
    bind(0, slotTex[slot], P.luma0, 'uSrc');
    gl.uniform2f(P.luma0.loc('uStep'), 0.25 / l0.w, 0.25 / l0.h);
    quad();
    for (let k = 1; k < levels.length; k++) {
      const s = levels[k - 1], d = levels[k];
      begin(d.lumaFbo[slot], d.w, d.h, P.down);
      bind(0, s.luma[slot], P.down, 'uSrc');
      gl.uniform2f(P.down.loc('uSrcTexel'), 1 / s.w, 1 / s.h);
      quad();
    }
  }
  function smooth(lv, prev, cur, tex, f) {
    for (let i = 0; i < consts.SMOOTH_PASSES; i++) {
      const src = i % 2 === 0 ? tex : lv.temp;
      const dst = i % 2 === 0 ? lv.tempFbo : f;
      begin(dst, lv.w, lv.h, P.smooth);
      bind(0, lv.luma[prev], P.smooth, 'uA');
      bind(1, lv.luma[cur], P.smooth, 'uB');
      bind(2, src, P.smooth, 'uMotion');
      gl.uniform2f(P.smooth.loc('uTexel'), 1 / lv.w, 1 / lv.h);
      quad();
    }
  }
  function estimate(prev, cur) {
    const o = 1 - finalIdx;
    const n = levels.length;
    const top = levels[n - 1];
    begin(top.motionFbo, top.w, top.h, P.search);
    bind(0, top.luma[prev], P.search, 'uA');
    bind(1, top.luma[cur], P.search, 'uB');
    bind(2, finalMotion[finalIdx], P.search, 'uLast');
    gl.uniform2f(P.search.loc('uTexel'), 1 / top.w, 1 / top.h);
    gl.uniform1i(P.search.loc('uHasLast'), hasLast ? 1 : 0);
    gl.uniform2f(P.search.loc('uLastScale'), top.w / levels[0].w / 16, top.h / levels[0].h / 16);
    quad();
    smooth(top, prev, cur, top.motion, top.motionFbo);
    for (let k = n - 2; k >= 0; k--) {
      const lv = levels[k], coarse = levels[k + 1];
      const tex = k === 0 ? finalMotion[o] : lv.motion, f = k === 0 ? finalMotionFbo[o] : lv.motionFbo;
      begin(f, lv.w, lv.h, P.refine);
      bind(0, lv.luma[prev], P.refine, 'uA');
      bind(1, lv.luma[cur], P.refine, 'uB');
      bind(2, coarse.motion, P.refine, 'uCoarse');
      gl.uniform2f(P.refine.loc('uTexel'), 1 / lv.w, 1 / lv.h);
      gl.uniform1i(P.refine.loc('uSubpixel'), k === 0 ? 1 : 0);
      quad();
      smooth(lv, prev, cur, tex, f);
    }
    begin(globalFbo, 1, 1, P.global);
    bind(0, finalMotion[o], P.global, 'uMotion');
    quad();
    finalIdx = o;
    hasLast = true;
  }
  function interpolate(prev, cur, t) {
    begin(out.fbo, WIN_W, WIN_H, P.interp);
    bind(0, views[prev].tex, P.interp, 'uPrev');
    bind(1, views[cur].tex, P.interp, 'uCurr');
    bind(2, finalMotion[finalIdx], P.interp, 'uMotion');
    bind(3, globalTex, P.interp, 'uGlobal');
    gl.uniform2f(P.interp.loc('uMotionToUv'), 1 / (16 * levels[0].w), 1 / (16 * levels[0].h));
    gl.uniform4f(P.interp.loc('uRect'), R[0], R[1], R[2], R[3]);
    gl.uniform4f(P.interp.loc('uImg'), IMG[0], IMG[1], IMG[2], IMG[3]);
    gl.uniform1f(P.interp.loc('uT'), t);
    quad();
  }
  function read(f) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    const px = new Uint8Array(WIN_W * WIN_H * 4);
    gl.readPixels(0, 0, WIN_W, WIN_H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  }
  function readMotion() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, finalMotionFbo[finalIdx]);
    const l0 = levels[0];
    const px = new Int32Array(l0.w * l0.h * 4);
    gl.readPixels(0, 0, l0.w, l0.h, gl.RGBA_INTEGER, gl.INT, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { px, w: l0.w, h: l0.h };
  }
  // PSNR solo dentro de la imagen
  const x0 = Math.ceil(IMG[0] * WIN_W), x1 = Math.floor(IMG[2] * WIN_W);
  const y0 = Math.ceil(IMG[1] * WIN_H), y1 = Math.floor(IMG[3] * WIN_H);
  function psnr(a, b) {
    let se = 0, n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * WIN_W + x) * 4;
        for (let c = 0; c < 3; c++) { const d = a[i + c] - b[i + c]; se += d * d; }
        n += 3;
      }
    }
    const mse = se / n;
    return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
  }
  function blend(a, b, t) {
    const o = new Uint8Array(a.length);
    for (let i = 0; i < a.length; i++) o[i] = Math.round(a[i] * (1 - t) + b[i] * t);
    return o;
  }
  function png(px) {
    const c = document.createElement('canvas');
    c.width = WIN_W;
    c.height = WIN_H;
    const x = c.getContext('2d');
    const img = x.createImageData(WIN_W, WIN_H);
    for (let y = 0; y < WIN_H; y++) img.data.set(px.subarray((WIN_H - 1 - y) * WIN_W * 4, (WIN_H - y) * WIN_W * 4), y * WIN_W * 4);
    x.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  // ---- Casos
  const results = [];
  for (const cs of cases) {
    hasLast = false;
    // Secuencia de cuadros: el par medido es el ultimo (los anteriores dejan el candidato temporal)
    const seq = cs.frames;
    let slot = 0;
    const pos = (f, i) => frame(f.bg ?? 0, f.bx, f.by, f.fx, f.fy, cs.noise || 0, i + 1);
    upload(slot, pos(seq[0], 0));
    buildPyramid(slot);
    renderView(slotTex[slot], views[slot]);
    let prev = slot;
    const t0 = performance.now();
    for (let i = 1; i < seq.length; i++) {
      slot = 1 - slot;
      upload(slot, pos(seq[i], i));
      buildPyramid(slot);
      estimate(prev, slot);
      renderView(slotTex[slot], views[slot]);
      prev = slot;
    }
    gl.finish();
    const meMs = (performance.now() - t0) / (seq.length - 1);
    const a = 1 - slot, b = slot;
    const viewA = read(views[a].fbo), viewB = read(views[b].fbo);
    const row = { name: cs.name, meMs: Math.round(meMs), t: [] };
    for (const t of cs.ts) {
      const g = cs.truths[String(t)];
      upload(a, frame(g.bg ?? 0, g.bx, g.by, g.fx, g.fy)); // usa la ranura A de forma temporal
      renderView(slotTex[a], extraView);
      const truth = read(extraView.fbo);
      upload(a, pos(seq[seq.length - 2], seq.length - 2));
      interpolate(a, b, t);
      const gen = read(out.fbo);
      const r = {
        t,
        generado: +psnr(gen, truth).toFixed(2),
        mezcla: +psnr(blend(viewA, viewB, t), truth).toFixed(2),
        cercano: +psnr(t < 0.5 ? viewA : viewB, truth).toFixed(2),
      };
      if (t === cs.ts[0]) {
        r.png = { generado: png(gen), real: png(truth), mezcla: png(blend(viewA, viewB, t)) };
      }
      row.t.push(r);
    }
    // Movimiento medido en el centro del fondo y del objeto (en px del cuadro)
    const m = readMotion();
    const at = (u, v) => {
      const xi = Math.min(m.w - 1, Math.floor(u * m.w)), yi = Math.min(m.h - 1, Math.floor(v * m.h));
      const i = (yi * m.w + xi) * 4;
      return [+(m.px[i] / 16 * W / m.w).toFixed(1), +(m.px[i + 1] / 16 * H / m.h).toFixed(1)];
    };
    {
      const cs2 = [];
      for (let i = 0; i < m.px.length; i += 4) cs2.push(m.px[i + 2] / 1000);
      cs2.sort((p, q) => p - q);
      const pc = (f) => cs2[Math.min(cs2.length - 1, Math.floor(f * cs2.length))].toFixed(2);
      row.costos = `costo p10 ${pc(0.1)} p50 ${pc(0.5)} p90 ${pc(0.9)} p99 ${pc(0.99)}`;
    }
    row.movFondo = at(0.12, 0.85);
    if (cs.spriteCenter) row.movObjeto = at(...cs.spriteCenter);
    // Vectores equivocados (> 2 px) en el fondo y en el objeto, sin contar una franja
    // alrededor del borde del objeto (ahi hay oclusion: no existe un vector correcto)
    if (cs.motion) {
      const { bg, fg, rect: sr, margin } = cs.motion;
      let bad = [0, 0], tot = [0, 0];
      for (let yi = 0; yi < m.h; yi++) {
        for (let xi = 0; xi < m.w; xi++) {
          const px = (xi + 0.5) * W / m.w, py = (yi + 0.5) * H / m.h;
          if (px < margin || py < margin || px > W - margin || py > H - margin) continue;
          const inS = px > sr[0] + margin && px < sr[2] - margin && py > sr[1] + margin && py < sr[3] - margin;
          const nearS = px > sr[0] - margin && px < sr[2] + margin && py > sr[1] - margin && py < sr[3] + margin;
          if (nearS && !inS) continue;
          const want = inS ? fg : bg;
          const i = (yi * m.w + xi) * 4;
          const dx = m.px[i] / 16 * W / m.w - want[0], dy = m.px[i + 1] / 16 * H / m.h - want[1];
          const k = inS ? 1 : 0;
          tot[k]++;
          if (Math.hypot(dx, dy) > 2) bad[k]++;
        }
      }
      // Mapa de error (blanco = vector equivocado), para revisar a ojo
      {
        const c = document.createElement('canvas');
        c.width = m.w; c.height = m.h;
        const x = c.getContext('2d');
        const img = x.createImageData(m.w, m.h);
        for (let yi = 0; yi < m.h; yi++) for (let xi = 0; xi < m.w; xi++) {
          const px = (xi + 0.5) * W / m.w, py = (yi + 0.5) * H / m.h;
          const inS = px > sr[0] && px < sr[2] && py > sr[1] && py < sr[3];
          const want = inS ? fg : bg;
          const i = (yi * m.w + xi) * 4;
          const e = Math.hypot(m.px[i] / 16 * W / m.w - want[0], m.px[i + 1] / 16 * H / m.h - want[1]);
          const o = (yi * m.w + xi) * 4;
          img.data[o] = Math.min(255, e * 40); img.data[o + 1] = inS ? 80 : 0; img.data[o + 2] = Math.min(255, e * 40); img.data[o + 3] = 255;
        }
        x.putImageData(img, 0, 0);
        row.mapa = c.toDataURL('image/png');
      }
      row.malos = { fondo: +(100 * bad[0] / Math.max(1, tot[0])).toFixed(1), objeto: +(100 * bad[1] / Math.max(1, tot[1])).toFixed(1) };
    }
    results.push(row);
  }
  return results;
}

// Movimiento por cuadro: fondo (bx, by) y objeto (fx, fy). El cuadro real del instante t
// se dibuja con la mitad (o la fraccion t) del movimiento.
function linear(name, bgStep, fgStep, { start = [500, 260], n = 3, ts = [0.5, 0.25, 0.75], noise = 0 } = {}) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    frames.push({ bx: bgStep[0] * i, by: bgStep[1] * i, fx: start[0] + fgStep[0] * i, fy: start[1] + fgStep[1] * i });
  }
  const k = n - 2;
  return {
    name,
    frames,
    ts,
    noise,
    truth: (t) => ({
      bx: bgStep[0] * (k + t), by: bgStep[1] * (k + t),
      fx: start[0] + fgStep[0] * (k + t), fy: start[1] + fgStep[1] * (k + t),
    }),
    spriteCenter: [(start[0] + fgStep[0] * (k + 0.5) + 130) / 1280, (start[1] + fgStep[1] * (k + 0.5) + 90) / 720],
    motion: (() => {
      const sx = start[0] + fgStep[0] * (k + 0.5), sy = start[1] + fgStep[1] * (k + 0.5);
      const rel = Math.hypot(fgStep[0] - -bgStep[0], fgStep[1] - -bgStep[1]);
      return { bg: [-bgStep[0], -bgStep[1]], fg: fgStep, rect: [sx, sy, sx + 260, sy + 180], margin: Math.max(12, rel / 2 + 8) };
    })(),
  };
}

const cases = [
  linear('paneo + objeto', [16, 8], [-32, 16]),
  linear('paneo rápido', [96, 0], [0, 0]),
  linear('objeto rápido', [0, 0], [64, -24]),
  linear('quieto', [0, 0], [0, 0], { ts: [0.5] }),
  linear('paneo con ruido de compresión', [12, -6], [20, 10], { noise: 6 }),
  {
    name: 'corte de escena',
    frames: [{ bg: 0, bx: 0, by: 0, fx: null, fy: 0 }, { bg: 1, bx: 0, by: 0, fx: null, fy: 0 }],
    ts: [0.25, 0.75],
    // En un corte no hay cuadro intermedio real: lo correcto es mostrar el mas cercano
    truth: (t) => (t < 0.5 ? { bg: 0, bx: 0, by: 0, fx: null, fy: 0 } : { bg: 1, bx: 0, by: 0, fx: null, fy: 0 }),
  },
];

(async () => {
  const outDir = process.argv[2];
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  page.on('console', (m) => console.log('[página]', m.text()));
  let results;
  try {
    // truth() no viaja al navegador: se calcula aqui el cuadro real de cada instante
    const data = cases.map((c) => ({
      name: c.name, frames: c.frames, ts: c.ts, noise: c.noise || 0, spriteCenter: c.spriteCenter || null, motion: c.motion || null,
      truths: Object.fromEntries(c.ts.map((t) => [String(t), c.truth(t)])),
    }));
    results = await page.evaluate(inPage, { shaders, consts, cases: data });
  } finally {
    await browser.close();
  }

  let ok = true;
  for (const r of results) {
    console.log(`\n${r.name}  (movimiento: ${r.meMs} ms en SwiftShader/CPU)  fondo ${JSON.stringify(r.movFondo)}` +
      (r.movObjeto ? ` objeto ${JSON.stringify(r.movObjeto)}` : '') +
      (r.malos ? `  vectores malos: fondo ${r.malos.fondo}% · objeto ${r.malos.objeto}%` : '') + `\n  ${r.costos}`);
    if (outDir && r.mapa) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, `${r.name.replace(/[^a-z0-9]+/gi, '_')}_vectores.png`), Buffer.from(r.mapa.split(',')[1], 'base64'));
    }
    for (const t of r.t) {
      console.log(`  t=${t.t}: generado ${t.generado} dB · mezcla ${t.mezcla} dB · cuadro cercano ${t.cercano} dB`);
      if (outDir && t.png) {
        fs.mkdirSync(outDir, { recursive: true });
        for (const [k, v] of Object.entries(t.png)) {
          const file = path.join(outDir, `${r.name.replace(/[^a-z0-9]+/gi, '_')}_${k}.png`);
          fs.writeFileSync(file, Buffer.from(v.split(',')[1], 'base64'));
        }
      }
      // Debe ganarle a la mezcla y al cuadro mas cercano (salvo en el corte, donde basta no empeorar)
      const best = Math.max(t.mezcla, t.cercano);
      if (r.name === 'corte de escena') {
        if (t.generado < t.cercano - 1) ok = false;
      } else if (r.name === 'quieto') {
        if (t.generado < 45) ok = false;
      } else if (t.generado < best + 3) {
        ok = false;
      }
    }
  }
  console.log(ok ? '\nOK: la generación de cuadros funciona' : '\nFALLA: el cuadro generado no es mejor que mezclar');
  process.exit(ok ? 0 : 1);
})();
