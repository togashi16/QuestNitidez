/*
 * Imagen3D · visor 3D (WebGL2, sin dependencias)
 * Orbitar (arrastrar), acercar (rueda o pellizco), desplazar (clic derecho,
 * Mayús+arrastrar o dos dedos). Vistas fijas ortográficas para comparar el
 * modelo con las imágenes originales superpuestas, y cotas con medidas reales.
 *
 * Coordenadas de pantalla: Y arriba (como glTF). Del sistema interno
 * (Z arriba, el objeto mira a -Y): X = x, Y = z - zmin, Z = -y.
 */
function crearVisor(lienzo, capa2d, superpuesta) {
  'use strict';
  const gl = lienzo.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error('Este navegador no tiene WebGL2.');

  /* ---------- matemáticas mínimas ---------- */
  const m4 = {
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
      return o;
    },
    persp(fov, asp, n, f) {
      const t = 1 / Math.tan(fov / 2);
      return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]);
    },
    orto(hw, hh, n, f) {
      return new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
    },
    mirar(ojo, obj, arriba) {
      const z = norm(sub(ojo, obj)), x = norm(cruz(arriba, z)), y = cruz(z, x);
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, ojo), -dot(y, ojo), -dot(z, ojo), 1]);
    },
  };
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const esc = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  /* ---------- shaders ---------- */
  function programa(vs, fs) {
    const p = gl.createProgram();
    for (const [tipo, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(tipo);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  const progMalla = programa(`#version 300 es
    layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec2 aUV;
    uniform mat4 uMVP; out vec3 vNor; out vec2 vUV; out vec3 vPos;
    void main(){ vNor=aNor; vUV=aUV; vPos=aPos; gl_Position=uMVP*vec4(aPos,1.0); }`,
  `#version 300 es
    precision highp float;
    in vec3 vNor; in vec2 vUV; in vec3 vPos;
    uniform sampler2D uTex; uniform int uModo; uniform vec3 uLuz; uniform vec3 uOjo; uniform float uSombreado;
    out vec4 col;
    void main(){
      vec3 n = normalize(vNor); if(!gl_FrontFacing) n = -n;
      vec3 l = normalize(uLuz);
      float dif = max(dot(n,l),0.0), hemi = 0.5+0.5*n.y;
      vec3 base; float luz;
      if(uModo==0){ base = texture(uTex,vUV).rgb; luz = mix(1.0, 0.62+0.18*hemi+0.32*dif, uSombreado); }
      else if(uModo==2){ base = n*0.5+0.5; luz = 1.0; }
      else { base = vec3(0.80,0.79,0.76); luz = 0.28+0.27*hemi+0.62*dif; }
      vec3 h = normalize(l+normalize(uOjo-vPos));
      float spec = uModo==1 ? pow(max(dot(n,h),0.0),48.0)*0.22 : 0.0;
      col = vec4(base*luz+spec,1.0);
    }`);
  const progLinea = programa(`#version 300 es
    layout(location=0) in vec3 aPos; uniform mat4 uMVP;
    void main(){ gl_Position=uMVP*vec4(aPos,1.0); }`,
  `#version 300 es
    precision mediump float; uniform vec4 uColor; out vec4 col; void main(){ col=uColor; }`);

  /* ---------- estado ---------- */
  const st = {
    yaw: -0.6, pitch: 0.22, dist: 2.6, objetivo: [0, 0.5, 0], orto: false, vista: 'libre',
    modo: 'textura', sombreado: 0.6, malla: null, caja: null, tex: null, alambre: null,
    rejilla: null, medidas: { mostrar: true, factor: 1, unidad: '' }, sup: null, opacidad: 0, sucio: true,
  };
  let vao = null, nInd = 0;
  const bufRejilla = gl.createBuffer(), vaoRejilla = gl.createVertexArray();
  let nRejilla = 0;

  function texturaGris() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([200, 200, 200, 255]));
    return t;
  }
  st.tex = texturaGris();

  /** malla: {pos, nor, uv, ind} en el sistema interno; atlas: {S, data} o null */
  function cargar(malla, atlas, zmin) {
    const nv = malla.pos.length / 3;
    const P = new Float32Array(nv * 3), Nn = new Float32Array(nv * 3);
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < nv; i++) {
      const x = malla.pos[3 * i], y = malla.pos[3 * i + 1], z = malla.pos[3 * i + 2];
      const X = x, Y = z - zmin, Z = -y;
      P[3 * i] = X; P[3 * i + 1] = Y; P[3 * i + 2] = Z;
      Nn[3 * i] = malla.nor[3 * i]; Nn[3 * i + 1] = malla.nor[3 * i + 2]; Nn[3 * i + 2] = -malla.nor[3 * i + 1];
      const v = [X, Y, Z];
      for (let c = 0; c < 3; c++) { if (v[c] < mn[c]) mn[c] = v[c]; if (v[c] > mx[c]) mx[c] = v[c]; }
    }
    st.caja = { min: mn, max: mx };
    st.malla = { P, ind: malla.ind };
    st.alambre = null;
    if (vao) gl.deleteVertexArray(vao);
    vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = (datos, loc, n) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, datos, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
    };
    buf(P, 0, 3); buf(Nn, 1, 3);
    if (malla.uv) buf(malla.uv, 2, 2); else gl.disableVertexAttribArray(2);
    const bi = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bi);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, malla.ind, gl.STATIC_DRAW);
    nInd = malla.ind.length;
    gl.bindVertexArray(null);
    if (atlas) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlas.S, atlas.S, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(atlas.data.buffer, atlas.data.byteOffset, atlas.data.byteLength));
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      st.tex = t;
    }
    st.objetivo = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
    st.dist = encuadre();
    hacerRejilla();
    pedir();
  }

  function encuadre() {
    const c = st.caja;
    const r = Math.hypot(c.max[0] - c.min[0], c.max[1] - c.min[1], c.max[2] - c.min[2]) / 2;
    return r / Math.sin((35 * Math.PI / 180) / 2) * 1.05;
  }

  function pasoBonito(v) {
    const e = Math.pow(10, Math.floor(Math.log10(v)));
    const f = v / e;
    return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e;
  }

  /** Rejilla del suelo con separación "redonda" en unidades reales. */
  function hacerRejilla() {
    if (!st.caja) return;
    const c = st.caja;
    const tam = Math.max(c.max[0] - c.min[0], c.max[2] - c.min[2], c.max[1] - c.min[1]);
    const f = st.medidas.factor || 1;
    const paso = pasoBonito(tam * f / 6) / f;
    const ext = Math.ceil(tam * 1.1 / paso) * paso;
    const cx = Math.round(st.objetivo[0] / paso) * paso, cz = Math.round(st.objetivo[2] / paso) * paso;
    const v = [];
    for (let k = -ext; k <= ext + 1e-9; k += paso) {
      v.push(cx + k, 0, cz - ext, cx + k, 0, cz + ext);
      v.push(cx - ext, 0, cz + k, cx + ext, 0, cz + k);
    }
    st.pasoRejilla = paso;
    gl.bindVertexArray(vaoRejilla);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufRejilla);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    nRejilla = v.length / 3;
  }

  function hacerAlambre() {
    const ind = st.malla.ind;
    const claves = new Float64Array(ind.length);
    let n = 0;
    for (let t = 0; t < ind.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = ind[t + e], b = ind[t + (e + 1) % 3];
      claves[n++] = a < b ? a * 4294967296 + b : b * 4294967296 + a;
    }
    claves.sort();
    const lin = [];
    for (let i = 0; i < n; i++) {
      if (i && claves[i] === claves[i - 1]) continue;
      const a = Math.floor(claves[i] / 4294967296), b = claves[i] - a * 4294967296;
      lin.push(a, b);
    }
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    const bp = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bp);
    gl.bufferData(gl.ARRAY_BUFFER, st.malla.P, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const bi = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bi);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint32Array.from(lin), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    st.alambre = { vao: v, n: lin.length };
  }

  /* ---------- cámara ---------- */
  function camara() {
    const w = lienzo.width, h = lienzo.height, asp = w / Math.max(1, h);
    const cp = Math.cos(st.pitch);
    const dir = [cp * Math.sin(st.yaw), Math.sin(st.pitch), cp * Math.cos(st.yaw)];
    const ojo = add(st.objetivo, esc(dir, st.dist));
    const arriba = Math.abs(st.pitch) > 1.5 ? [-Math.sin(st.yaw) * Math.sign(st.pitch), 0, -Math.cos(st.yaw) * Math.sign(st.pitch)] : [0, 1, 0];
    const V = m4.mirar(ojo, st.objetivo, arriba);
    const fov = 35 * Math.PI / 180;
    const cerca = st.dist * 0.02, lejos = st.dist * 20;
    let Pm;
    if (st.orto) { const hh = st.dist * Math.tan(fov / 2); Pm = m4.orto(hh * asp, hh, cerca, lejos); }
    else Pm = m4.persp(fov, asp, cerca, lejos);
    const derecha = [V[0], V[4], V[8]], arr = [V[1], V[5], V[9]], atras = [V[2], V[6], V[10]];
    return { MVP: m4.mul(Pm, V), ojo, derecha, arr, atras, w, h };
  }

  function aPantalla(cam, p) {
    const M = cam.MVP;
    const x = M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12];
    const y = M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13];
    const w = M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15];
    return [(x / w * 0.5 + 0.5) * cam.w, (0.5 - y / w * 0.5) * cam.h, w];
  }

  /* ---------- dibujo ---------- */
  function dibujar() {
    st.sucio = false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(lienzo.clientWidth * dpr), H = Math.round(lienzo.clientHeight * dpr);
    if (lienzo.width !== W || lienzo.height !== H) { lienzo.width = W; lienzo.height = H; }
    if (capa2d.width !== W || capa2d.height !== H) { capa2d.width = W; capa2d.height = H; }
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const cam = camara();
    if (nRejilla) {
      gl.useProgram(progLinea);
      gl.uniformMatrix4fv(gl.getUniformLocation(progLinea, 'uMVP'), false, cam.MVP);
      const oscuro = getComputedStyle(lienzo).getPropertyValue('--rejilla').trim() || 'rgba(6,34,46,0.18)';
      gl.uniform4fv(gl.getUniformLocation(progLinea, 'uColor'), colorGL(oscuro));
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(vaoRejilla);
      gl.drawArrays(gl.LINES, 0, nRejilla);
      gl.disable(gl.BLEND);
    }
    if (vao && nInd) {
      gl.useProgram(progMalla);
      gl.uniformMatrix4fv(gl.getUniformLocation(progMalla, 'uMVP'), false, cam.MVP);
      const modo = st.modo === 'textura' ? 0 : st.modo === 'normales' ? 2 : 1;
      gl.uniform1i(gl.getUniformLocation(progMalla, 'uModo'), modo);
      const luz = add(add(esc(cam.derecha, -0.45), esc(cam.arr, 0.65)), esc(cam.atras, 0.75));
      gl.uniform3fv(gl.getUniformLocation(progMalla, 'uLuz'), luz);
      gl.uniform3fv(gl.getUniformLocation(progMalla, 'uOjo'), cam.ojo);
      gl.uniform1f(gl.getUniformLocation(progMalla, 'uSombreado'), st.sombreado);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, st.tex);
      gl.uniform1i(gl.getUniformLocation(progMalla, 'uTex'), 0);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, nInd, gl.UNSIGNED_INT, 0);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      if (st.modo === 'malla') {
        if (!st.alambre) hacerAlambre();
        gl.useProgram(progLinea);
        gl.uniformMatrix4fv(gl.getUniformLocation(progLinea, 'uMVP'), false, cam.MVP);
        gl.uniform4fv(gl.getUniformLocation(progLinea, 'uColor'), [0.02, 0.13, 0.18, 0.55]);
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(st.alambre.vao);
        gl.drawElements(gl.LINES, st.alambre.n, gl.UNSIGNED_INT, 0);
        gl.disable(gl.BLEND);
      }
      gl.bindVertexArray(null);
    }
    dibujarCotas(cam, dpr);
    colocarSuperpuesta(cam, dpr);
  }

  function colorGL(css) {
    const m = css.match(/rgba?\(([^)]+)\)/);
    if (m) { const p = m[1].split(',').map(Number); return [p[0] / 255, p[1] / 255, p[2] / 255, p[3] ?? 1]; }
    const hex = css.replace('#', '');
    if (hex.length >= 6) return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255, 0.25];
    return [0, 0, 0, 0.2];
  }

  /** Cotas: ancho, alto y profundidad sobre las aristas de la caja que miran a la cámara. */
  function dibujarCotas(cam, dpr) {
    const ctx = capa2d.getContext('2d');
    ctx.clearRect(0, 0, capa2d.width, capa2d.height);
    if (!st.caja || !st.medidas.mostrar) return;
    const { min, max } = st.caja;
    const f = st.medidas.factor, u = st.medidas.unidad;
    const ojo = cam.ojo;
    const zf = Math.abs(ojo[2] - max[2]) < Math.abs(ojo[2] - min[2]) ? max[2] : min[2];
    // arista vertical para el alto: la que queda más a la derecha en pantalla (fuera del objeto)
    let xa = max[0], za = zf, mejorX = -Infinity;
    for (const x of [min[0], max[0]]) for (const z of [min[2], max[2]]) {
      const p = aPantalla(cam, [x, (min[1] + max[1]) / 2, z]);
      if (p[2] > 0 && p[0] > mejorX) { mejorX = p[0]; xa = x; za = z; }
    }
    const xf = Math.abs(ojo[0] - max[0]) < Math.abs(ojo[0] - min[0]) ? max[0] : min[0];
    const yb = ojo[1] >= min[1] ? min[1] : max[1];
    const tinta = getComputedStyle(capa2d).color || '#06222e';
    const acento = getComputedStyle(capa2d).getPropertyValue('--acento').trim() || '#ff2e7e';
    const fmt = v => {
      const d = v >= 100 ? 0 : v >= 10 ? 1 : 2;
      return v.toFixed(d).replace('.', ',') + ' ' + u;
    };
    const cotas = [
      { a: [min[0], yb, zf], b: [max[0], yb, zf], v: (max[0] - min[0]) * f, t: 'Ancho' },
      { a: [xa, min[1], za], b: [xa, max[1], za], v: (max[1] - min[1]) * f, t: 'Alto' },
      { a: [xf, yb, min[2]], b: [xf, yb, max[2]], v: (max[2] - min[2]) * f, t: 'Profundidad' },
    ];
    ctx.lineWidth = 1.5 * dpr;
    ctx.font = `600 ${13 * dpr}px "Space Grotesk", system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const centro = aPantalla(cam, st.objetivo);
    for (const c of cotas) {
      const A = aPantalla(cam, c.a), B = aPantalla(cam, c.b);
      if (A[2] <= 0 || B[2] <= 0) continue;
      const largo = Math.hypot(B[0] - A[0], B[1] - A[1]);
      if (largo < 30 * dpr) continue;
      // desplaza la cota hacia fuera del objeto
      const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
      let nx = -(B[1] - A[1]) / largo, ny = (B[0] - A[0]) / largo;
      if (nx * (mid[0] - centro[0]) + ny * (mid[1] - centro[1]) < 0) { nx = -nx; ny = -ny; }
      const off = 16 * dpr;
      const a = [A[0] + nx * off, A[1] + ny * off], b = [B[0] + nx * off, B[1] + ny * off];
      ctx.strokeStyle = acento; ctx.fillStyle = acento;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      for (const [p, q] of [[a, A], [b, B]]) { ctx.beginPath(); ctx.moveTo(q[0] + nx * 4 * dpr, q[1] + ny * 4 * dpr); ctx.lineTo(p[0] + nx * 5 * dpr, p[1] + ny * 5 * dpr); ctx.stroke(); }
      const texto = `${c.t} ${fmt(c.v)}`;
      const tw = ctx.measureText(texto).width + 14 * dpr, th = 22 * dpr;
      const px = (a[0] + b[0]) / 2 + nx * 14 * dpr, py = (a[1] + b[1]) / 2 + ny * 14 * dpr;
      ctx.fillStyle = acento;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(px - tw / 2, py - th / 2, tw, th, th / 2); else ctx.rect(px - tw / 2, py - th / 2, tw, th);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(texto, px, py + 0.5 * dpr);
    }
    void tinta;
  }

  /* ---------- imagen original superpuesta (vistas fijas) ---------- */
  const VISTAS = {
    frente: { yaw: 0, pitch: 0 },
    derecha: { yaw: -Math.PI / 2, pitch: 0 },
    atras: { yaw: Math.PI, pitch: 0 },
    izquierda: { yaw: Math.PI / 2, pitch: 0 },
    arriba: { yaw: 0, pitch: Math.PI / 2 - 1e-4 },
  };

  /** Del píxel (u,v) de la imagen original a coordenadas de pantalla 3D. */
  function pixelAMundo(vista, m, u, v, zmin) {
    const A = vista === 'atras' || vista === 'derecha' ? -(u - m.cx) / m.s : (u - m.cx) / m.s;
    if (vista === 'arriba') { const y = (m.cy - v) / m.s; return [A, st.caja ? st.caja.max[1] : 0, -y]; }
    const B = (m.y1 - v) / m.s;
    const Y = B - zmin;
    if (vista === 'frente' || vista === 'atras') return [A, Y, 0];
    return [0, Y, -A];
  }

  function colocarSuperpuesta(cam, dpr) {
    if (!superpuesta) return;
    const s = st.sup;
    const ok = s && st.orto && st.vista !== 'libre' && s.imagenes[st.vista] && s.mapas[st.vista] && st.opacidad > 0;
    if (!ok) { superpuesta.style.display = 'none'; return; }
    const m = s.mapas[st.vista], img = s.imagenes[st.vista];
    const p0 = aPantalla(cam, pixelAMundo(st.vista, m, 0, 0, s.zmin));
    const p1 = aPantalla(cam, pixelAMundo(st.vista, m, m.w, m.h, s.zmin));
    const x = Math.min(p0[0], p1[0]) / dpr, y = Math.min(p0[1], p1[1]) / dpr;
    const w = Math.abs(p1[0] - p0[0]) / dpr, h = Math.abs(p1[1] - p0[1]) / dpr;
    if (superpuesta.dataset.vista !== st.vista) {
      superpuesta.width = img.width; superpuesta.height = img.height;
      superpuesta.getContext('2d').drawImage(img, 0, 0);
      superpuesta.dataset.vista = st.vista;
    }
    Object.assign(superpuesta.style, { display: 'block', left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', opacity: st.opacidad });
  }

  /* ---------- interacción ---------- */
  let anim = 0;
  function pedir() { st.sucio = true; if (!anim) anim = requestAnimationFrame(() => { anim = 0; dibujar(); }); }
  const punteros = new Map();
  let ultimo = null;
  lienzo.style.touchAction = 'none';
  lienzo.addEventListener('contextmenu', e => e.preventDefault());
  lienzo.addEventListener('pointerdown', e => {
    lienzo.setPointerCapture(e.pointerId);
    punteros.set(e.pointerId, { x: e.clientX, y: e.clientY, boton: e.button, shift: e.shiftKey });
    ultimo = null;
  });
  const soltar = e => { punteros.delete(e.pointerId); ultimo = null; };
  lienzo.addEventListener('pointerup', soltar);
  lienzo.addEventListener('pointercancel', soltar);
  lienzo.addEventListener('pointermove', e => {
    const p = punteros.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (punteros.size === 1) {
      if (p.boton === 2 || p.shift) desplazar(dx, dy);
      else { st.yaw -= dx * 0.008; st.pitch = Math.max(-1.55, Math.min(1.55, st.pitch + dy * 0.008)); soltarVista(); }
    } else if (punteros.size === 2) {
      const [a, b] = [...punteros.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), c = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      if (ultimo) {
        st.dist *= ultimo.d / Math.max(d, 1);
        desplazar(c[0] - ultimo.c[0], c[1] - ultimo.c[1]);
      }
      ultimo = { d, c };
    }
    pedir();
  });
  lienzo.addEventListener('wheel', e => {
    e.preventDefault();
    st.dist *= Math.exp(e.deltaY * 0.0012);
    pedir();
  }, { passive: false });
  lienzo.addEventListener('dblclick', () => { reiniciar(); });

  function desplazar(dx, dy) {
    const cam = camara();
    const k = st.dist * 0.0012 * (window.devicePixelRatio || 1) * 1000 / Math.max(300, lienzo.height);
    st.objetivo = add(st.objetivo, add(esc(cam.derecha, -dx * k), esc(cam.arr, dy * k)));
  }
  function soltarVista() {
    if (st.vista !== 'libre') { st.vista = 'libre'; if (api.alCambiarVista) api.alCambiarVista('libre'); }
  }
  function reiniciar() {
    if (!st.caja) return;
    const c = st.caja;
    st.objetivo = [(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2];
    st.dist = encuadre();
    if (st.vista === 'libre') { st.yaw = -0.6; st.pitch = 0.22; }
    pedir();
  }

  new ResizeObserver(() => pedir()).observe(lienzo);
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => pedir());

  const api = {
    cargar,
    pedir,
    setModo(m) { st.modo = m; pedir(); },
    setSombreado(v) { st.sombreado = v; pedir(); },
    setMedidas(m) { Object.assign(st.medidas, m); hacerRejilla(); pedir(); },
    setVista(nombre) {
      st.vista = nombre;
      if (nombre === 'libre') { st.orto = false; st.yaw = -0.6; st.pitch = 0.22; }
      else { st.orto = true; st.yaw = VISTAS[nombre].yaw; st.pitch = VISTAS[nombre].pitch; }
      reiniciar();
    },
    setSuperpuesta(datos) { st.sup = datos; if (superpuesta) superpuesta.dataset.vista = ''; pedir(); },
    setOpacidad(v) { st.opacidad = v; pedir(); },
    captura() { dibujar(); return new Promise(r => lienzo.toBlob(r, 'image/png')); },
    alCambiarVista: null,
    get estado() { return st; },
  };
  return api;
}
