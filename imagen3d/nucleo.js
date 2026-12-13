/*
 * Imagen3D · núcleo de reconstrucción
 *
 * Reconstruye un modelo 3D cerrado y con textura a partir de vistas
 * ortográficas: frente, atrás, lado derecho, lado izquierdo y (opcional) arriba.
 *
 * Idea central ("casco redondeado fiel a las siluetas"):
 *   - Cada vista se segmenta, se MIDE (caja envolvente con precisión de píxel) y
 *     se lleva a un sistema común donde la altura del objeto vale 1.
 *   - Para cada altura z, la vista frontal da intervalos en X y la lateral da
 *     intervalos en Y. Un casco visual clásico usaría el rectángulo X×Y (sección
 *     cuadrada). Aquí se usa la superelipse inscrita |px|^n + |py|^n <= 1, que
 *     toca el rectángulo justo en sus cuatro lados: la proyección sigue siendo
 *     EXACTAMENTE la silueta de cada vista, pero la sección es redonda como la
 *     de un objeto real (n=2 elipse, n grande caja).
 *   - El campo se combina con distancias firmadas 2D de cada silueta (precisión
 *     vertical sub-vóxel), se extrae con Surface Nets, se suaviza (Taubin) y se
 *     reproyecta a la superficie para no perder fidelidad.
 *   - La textura se proyecta desde la mejor vista visible de cada cara.
 *
 * No usa el DOM: corre en un Web Worker del navegador y en Node (pruebas).
 * Coordenadas internas: Z arriba, el objeto mira hacia -Y, X hacia la derecha
 * de la imagen frontal. Altura del objeto = 1 (se escala a medidas reales al
 * exportar).
 */
function Nucleo3D() {
  'use strict';

  const INF = 1e20;
  const NOMBRES = ['frente', 'atras', 'derecha', 'izquierda', 'arriba'];
  const FRONTALES = ['frente', 'atras'];
  const LATERALES = ['derecha', 'izquierda'];

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* ------------------------------------------------------------------ */
  /* Imagen: espejo, segmentación del fondo, limpieza y medición         */
  /* ------------------------------------------------------------------ */

  function espejar(img) {
    const { w, h, data } = img;
    const out = new Uint8ClampedArray(data.length);
    for (let y = 0; y < h; y++) {
      const r = y * w;
      for (let x = 0; x < w; x++) {
        const s = (r + x) * 4, d = (r + w - 1 - x) * 4;
        out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3];
      }
    }
    return { w, h, data: out };
  }

  function indicesBorde(w, h) {
    const idx = [];
    for (let x = 0; x < w; x++) { idx.push(x, (h - 1) * w + x); }
    for (let y = 1; y < h - 1; y++) { idx.push(y * w, y * w + w - 1); }
    return idx;
  }

  function mediana(arr) {
    const a = Float64Array.from(arr).sort();
    return a.length ? a[a.length >> 1] : 0;
  }

  /**
   * Separa el objeto del fondo. Usa el canal alfa si la imagen trae
   * transparencia; si no, toma el color del borde como fondo y lo inunda desde
   * los bordes (así un objeto blanco sobre fondo blanco no pierde su interior).
   * Devuelve { mask: Uint8Array (1 = objeto), fondo:[r,g,b]|null, porAlfa }.
   */
  function segmentar(img, op = {}) {
    const { w, h, data } = img;
    const n = w * h;
    const tol = op.tolerancia ?? 12;
    const borde = indicesBorde(w, h);
    const mask = new Uint8Array(n);

    let transp = 0, bordeTransp = 0;
    for (let i = 0; i < n; i++) if (data[i * 4 + 3] < 128) transp++;
    for (const i of borde) if (data[i * 4 + 3] < 128) bordeTransp++;

    if (transp > n * 0.005 && bordeTransp > borde.length * 0.5) {
      for (let i = 0; i < n; i++) mask[i] = data[i * 4 + 3] >= 128 ? 1 : 0;
      limpiarMascara(mask, w, h, { ...op, huecos: true }); // con alfa, los huecos son reales
      return { mask, fondo: null, porAlfa: true };
    }

    const fondo = [0, 1, 2].map(c => mediana(borde.map(i => data[i * 4 + c])));
    const dist = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const dr = data[i * 4] - fondo[0], dg = data[i * 4 + 1] - fondo[1], db = data[i * 4 + 2] - fondo[2];
      dist[i] = Math.sqrt(dr * dr + dg * dg + db * db) / 4.416; // 0..100
    }
    const esFondo = new Uint8Array(n);
    const pila = new Int32Array(n);
    let sp = 0;
    for (const i of borde) if (dist[i] < tol && !esFondo[i]) { esFondo[i] = 1; pila[sp++] = i; }
    while (sp) {
      const p = pila[--sp];
      const x = p % w, y = (p - x) / w;
      if (x > 0 && !esFondo[p - 1] && dist[p - 1] < tol) { esFondo[p - 1] = 1; pila[sp++] = p - 1; }
      if (x < w - 1 && !esFondo[p + 1] && dist[p + 1] < tol) { esFondo[p + 1] = 1; pila[sp++] = p + 1; }
      if (y > 0 && !esFondo[p - w] && dist[p - w] < tol) { esFondo[p - w] = 1; pila[sp++] = p - w; }
      if (y < h - 1 && !esFondo[p + w] && dist[p + w] < tol) { esFondo[p + w] = 1; pila[sp++] = p + w; }
    }
    if (op.huecos) {
      // Huecos interiores (asas, espacio entre brazo y cuerpo): regiones cerradas
      // del color del fondo con área apreciable.
      const visto = new Uint8Array(n);
      const minArea = Math.max(24, n * 0.0003);
      const comp = [];
      for (let s = 0; s < n; s++) {
        if (esFondo[s] || visto[s] || dist[s] >= tol * 0.6) continue;
        comp.length = 0; visto[s] = 1; pila[0] = s; sp = 1;
        while (sp) {
          const p = pila[--sp]; comp.push(p);
          const x = p % w;
          const vec = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w];
          for (const q of vec) {
            if (q < 0 || q >= n || visto[q] || esFondo[q] || dist[q] >= tol * 0.6) continue;
            visto[q] = 1; pila[sp++] = q;
          }
        }
        if (comp.length >= minArea) for (const p of comp) esFondo[p] = 1;
      }
    }
    for (let i = 0; i < n; i++) mask[i] = esFondo[i] ? 0 : 1;
    limpiarMascara(mask, w, h, op);
    return { mask, fondo, porAlfa: false };
  }

  /** Quita motas (componentes < 1% de la mayor) y tapa poros diminutos. */
  function limpiarMascara(mask, w, h, op = {}) {
    const n = w * h;
    const etiqueta = new Int32Array(n).fill(-1);
    const pila = new Int32Array(n);
    const areas = [];
    for (let s = 0; s < n; s++) {
      if (!mask[s] || etiqueta[s] >= 0) continue;
      const id = areas.length;
      let area = 0, sp = 0;
      etiqueta[s] = id; pila[sp++] = s;
      while (sp) {
        const p = pila[--sp]; area++;
        const x = p % w, y = (p - x) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (mask[q] && etiqueta[q] < 0) { etiqueta[q] = id; pila[sp++] = q; }
          }
        }
      }
      areas.push(area);
    }
    if (!areas.length) return 0;
    const mayor = Math.max(...areas);
    const minimo = mayor * (op.minPieza ?? 0.01);
    for (let i = 0; i < n; i++) if (mask[i] && areas[etiqueta[i]] < minimo) mask[i] = 0;
    // poros: regiones de fondo que no tocan el borde y son diminutas
    const visto = new Uint8Array(n);
    const maxPoro = op.huecos ? Math.max(6, n * 0.0003) : n;
    for (let s = 0; s < n; s++) {
      if (mask[s] || visto[s]) continue;
      let sp = 0, tocaBorde = false;
      const comp = [];
      visto[s] = 1; pila[sp++] = s;
      while (sp) {
        const p = pila[--sp]; comp.push(p);
        const x = p % w, y = (p - x) / w;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) tocaBorde = true;
        if (x > 0 && !mask[p - 1] && !visto[p - 1]) { visto[p - 1] = 1; pila[sp++] = p - 1; }
        if (x < w - 1 && !mask[p + 1] && !visto[p + 1]) { visto[p + 1] = 1; pila[sp++] = p + 1; }
        if (y > 0 && !mask[p - w] && !visto[p - w]) { visto[p - w] = 1; pila[sp++] = p - w; }
        if (y < h - 1 && !mask[p + w] && !visto[p + w]) { visto[p + w] = 1; pila[sp++] = p + w; }
      }
      if (!tocaBorde && comp.length < maxPoro) for (const p of comp) mask[p] = 1;
    }
    return areas.filter(a => a >= minimo).length;
  }

  /** Caja envolvente en coordenadas continuas (bordes de píxel). */
  function medir(mask, w, h) {
    let x0 = w, x1 = -1, y0 = h, y1 = -1, area = 0;
    for (let y = 0; y < h; y++) {
      const r = y * w;
      for (let x = 0; x < w; x++) {
        if (!mask[r + x]) continue;
        area++;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    if (!area) return null;
    x1 += 1; y1 += 1;
    return { x0, x1, y0, y1, ancho: x1 - x0, alto: y1 - y0, area, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }

  /* ------------------------------------------------------------------ */
  /* Análisis previo: segmentación, medidas y orientación de perfiles    */
  /* ------------------------------------------------------------------ */

  function colorMedio(img, mask, y, u0, u1) {
    const { w, data } = img;
    let r = 0, g = 0, b = 0, c = 0;
    for (let x = Math.max(0, Math.floor(u0)); x < Math.min(w, Math.ceil(u1)); x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      r += data[i * 4]; g += data[i * 4 + 1]; b += data[i * 4 + 2]; c++;
    }
    return c ? [r / c, g / c, b / c] : null;
  }

  function tramoFila(mask, w, y) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (mask[y * w + x]) { if (a < 0) a = x; b = x; }
    return a < 0 ? null : [a, b + 1];
  }

  const difColor = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

  /**
   * ¿El perfil mira hacia el lado equivocado? Compara los colores del extremo
   * delantero / trasero del perfil con los colores de la vista de frente / atrás
   * a la misma altura. Devuelve { invertida, confianza } o null si no hay datos.
   */
  function orientacionPerfil(perfil, nombre, frente, atras) {
    if (!frente && !atras) return null;
    let costeN = 0, costeI = 0, filas = 0;
    for (let k = 0; k < 48; k++) {
      const t = 0.06 + 0.88 * k / 47;
      const ys = Math.floor(perfil.bbox.y1 - t * perfil.bbox.alto);
      const tr = tramoFila(perfil.mask, perfil.img.w, ys);
      if (!tr) continue;
      const largo = tr[1] - tr[0];
      if (largo < 6) continue;
      const izq = colorMedio(perfil.img, perfil.mask, ys, tr[0], tr[0] + largo * 0.2);
      const der = colorMedio(perfil.img, perfil.mask, ys, tr[1] - largo * 0.2, tr[1]);
      if (!izq || !der) continue;
      // derecha: el objeto mira hacia la derecha de la imagen; izquierda: hacia la izquierda
      const delante = nombre === 'derecha' ? der : izq;
      const detras = nombre === 'derecha' ? izq : der;
      const ref = v => {
        if (!v) return null;
        const y = Math.floor(v.bbox.y1 - t * v.bbox.alto);
        const trv = tramoFila(v.mask, v.img.w, y);
        if (!trv) return null;
        const l = trv[1] - trv[0];
        return colorMedio(v.img, v.mask, y, trv[0] + l * 0.25, trv[1] - l * 0.25);
      };
      const cf = ref(frente), cb = ref(atras);
      if (!cf && !cb) continue;
      let peso = 1;
      if (cf && cb) peso = Math.min(1, difColor(cf, cb) / 60);
      if (peso < 0.05) continue;
      if (cf) { costeN += peso * difColor(delante, cf); costeI += peso * difColor(detras, cf); }
      if (cb) { costeN += peso * difColor(detras, cb); costeI += peso * difColor(delante, cb); }
      filas++;
    }
    if (filas < 5 || costeN + costeI < 1e-6) return null;
    const invertida = costeI < costeN * 0.75;
    const confianza = Math.abs(costeN - costeI) / Math.max(costeN, costeI);
    return { invertida, confianza };
  }

  /** Simetría izquierda-derecha de una silueta (IoU con su espejo), 0..1. */
  function simetria(mask, w, bbox) {
    let inter = 0, union = 0;
    for (let y = bbox.y0; y < bbox.y1; y++) {
      for (let x = bbox.x0; x < bbox.x1; x++) {
        const xm = Math.floor(bbox.x0 + bbox.x1 - 1 - x);
        const a = mask[y * w + x], b = xm >= 0 && xm < w ? mask[y * w + xm] : 0;
        if (a && b) inter++;
        if (a || b) union++;
      }
    }
    return union ? inter / union : 0;
  }

  /**
   * Analiza todas las vistas cargadas: segmenta, mide y propone correcciones.
   * entrada: { frente: {w,h,data}, ... } (ya volteadas si el usuario lo pidió)
   */
  function analizar(entrada, op = {}) {
    const vistas = {};
    for (const nombre of NOMBRES) {
      const img = entrada[nombre];
      if (!img) continue;
      const seg = segmentar(img, op);
      const bbox = medir(seg.mask, img.w, img.h);
      vistas[nombre] = { img, mask: seg.mask, bbox, fondo: seg.fondo, porAlfa: seg.porAlfa };
    }
    const sugerencias = {};
    if (op.autoOrientar !== false) {
      const fr = vistas.frente?.bbox ? vistas.frente : null;
      const at = vistas.atras?.bbox ? vistas.atras : null;
      const inv = {};
      for (const n of LATERALES) {
        if (vistas[n]?.bbox) inv[n] = orientacionPerfil(vistas[n], n, fr, at);
      }
      const d = inv.derecha, i = inv.izquierda;
      if (d?.invertida && i?.invertida) sugerencias.intercambiar = true;
      else {
        if (d?.invertida && d.confianza > 0.15) sugerencias.voltear = [...(sugerencias.voltear || []), 'derecha'];
        if (i?.invertida && i.confianza > 0.15) sugerencias.voltear = [...(sugerencias.voltear || []), 'izquierda'];
      }
      sugerencias.detalle = inv;
    }
    const resumen = {};
    for (const [n, v] of Object.entries(vistas)) {
      resumen[n] = { bbox: v.bbox, fondo: v.fondo, porAlfa: v.porAlfa, w: v.img.w, h: v.img.h };
    }
    return { vistas: resumen, sugerencias, _interno: vistas };
  }

  /**
   * Separa una hoja de turnaround (varias vistas en una sola imagen, una al
   * lado de otra) y propone qué vista es cada pieza.
   */
  function separarHoja(img, op = {}) {
    const { w, h } = img;
    const { mask } = segmentar(img, op);
    const col = new Uint8Array(w);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) col[x] = 1;
    const hueco = Math.max(3, Math.round(w * 0.004));
    const tramos = [];
    let x = 0;
    while (x < w) {
      if (!col[x]) { x++; continue; }
      let fin = x, vacio = 0, k = x;
      while (k < w && vacio <= hueco) { if (col[k]) { fin = k; vacio = 0; } else vacio++; k++; }
      tramos.push([x, fin + 1]);
      x = fin + 1 + hueco;
    }
    let piezas = tramos.map(([a, b]) => {
      let y0 = h, y1 = -1, area = 0;
      for (let y = 0; y < h; y++) for (let xx = a; xx < b; xx++) if (mask[y * w + xx]) { area++; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      return { x0: a, x1: b, y0, y1: y1 + 1, area };
    }).filter(p => p.area > 0);
    const mayor = Math.max(0, ...piezas.map(p => p.area));
    piezas = piezas.filter(p => p.area >= mayor * 0.08);
    if (piezas.length > 4) piezas = piezas.sort((a, b) => b.area - a.area).slice(0, 4).sort((a, b) => a.x0 - b.x0);
    for (const p of piezas) {
      p.bbox = { x0: p.x0, x1: p.x1, y0: p.y0, y1: p.y1 };
      p.simetria = simetria(mask, w, p.bbox);
    }
    // IoU de una pieza con el espejo de otra (tras igualar alturas)
    const espejoIoU = (A, B) => {
      const N = 96;
      const muestra = (P, u, v, esp) => {
        const bw = P.x1 - P.x0, bh = P.y1 - P.y0;
        const s = bh / N;
        const cx = (P.x0 + P.x1) / 2;
        const xx = Math.floor(cx + (esp ? -u : u) * s), yy = Math.floor(P.y0 + v * s);
        if (xx < P.x0 || xx >= P.x0 + bw || yy < P.y0 || yy >= P.y1) return 0;
        return mask[yy * w + xx];
      };
      let inter = 0, union = 0;
      for (let v = 0; v < N; v++) for (let u = -N; u < N; u++) {
        const a = muestra(A, u + 0.5, v + 0.5, false), b = muestra(B, u + 0.5, v + 0.5, true);
        if (a && b) inter++; if (a || b) union++;
      }
      return union ? inter / union : 0;
    };
    const asignacion = [];
    const P = piezas;
    if (P.length === 1) asignacion.push('frente');
    else if (P.length === 2) {
      const lat = P[0].simetria < P[1].simetria - 0.03 ? 0 : 1;
      asignacion[lat] = 'derecha'; asignacion[1 - lat] = 'frente';
    } else if (P.length === 3) {
      let lat = 0;
      P.forEach((p, i) => { if (p.simetria < P[lat].simetria) lat = i; });
      const resto = [0, 1, 2].filter(i => i !== lat);
      asignacion[lat] = 'derecha'; asignacion[resto[0]] = 'frente'; asignacion[resto[1]] = 'atras';
    } else if (P.length === 4) {
      // orden habitual primero: frente, lado, atrás, lado
      const pares = [[[0, 2], [1, 3]], [[0, 1], [2, 3]], [[0, 3], [1, 2]]];
      let mejor = pares[0], mejorV = -1;
      for (const par of pares) {
        const v = espejoIoU(P[par[0][0]], P[par[0][1]]) + espejoIoU(P[par[1][0]], P[par[1][1]]);
        if (v > mejorV + 0.02) { mejorV = v; mejor = par; }
      }
      const sim = par => (P[par[0]].simetria + P[par[1]].simetria) / 2;
      const [fb, lr] = sim(mejor[0]) >= sim(mejor[1]) ? [mejor[0], mejor[1]] : [mejor[1], mejor[0]];
      asignacion[fb[0]] = 'frente'; asignacion[fb[1]] = 'atras';
      asignacion[lr[0]] = 'derecha'; asignacion[lr[1]] = 'izquierda';
    }
    return piezas.map((p, i) => ({ bbox: p.bbox, simetria: p.simetria, vista: asignacion[i] || null }));
  }

  /* ------------------------------------------------------------------ */
  /* Transformada de distancia (Felzenszwalb) y muestreo                 */
  /* ------------------------------------------------------------------ */

  function dt1(f, n, d, v, z) {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  }

  /** Distancia euclídea al cuadrado (en píxeles) a la celda más cercana con obj[i]=1. */
  function edt2(obj, w, h) {
    const m = Math.max(w, h);
    const f = new Float64Array(m), d = new Float64Array(m), v = new Int32Array(m), z = new Float64Array(m + 1);
    const g = new Float64Array(w * h);
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) f[y] = obj[y * w + x] ? 0 : INF;
      dt1(f, h, d, v, z);
      for (let y = 0; y < h; y++) g[y * w + x] = d[y];
    }
    for (let y = 0; y < h; y++) {
      const r = y * w;
      for (let x = 0; x < w; x++) f[x] = g[r + x];
      dt1(f, w, d, v, z);
      for (let x = 0; x < w; x++) g[r + x] = d[x];
    }
    return g;
  }

  /** Distancia firmada (negativa dentro) en unidades del mundo. */
  function distanciaFirmada(M, w, h, delta) {
    const n = w * h;
    const dentro = new Uint8Array(n), fuera = new Uint8Array(n);
    for (let i = 0; i < n; i++) { if (M[i] >= 0.5) dentro[i] = 1; else fuera[i] = 1; }
    const dOut = edt2(dentro, w, h);
    const dIn = edt2(fuera, w, h);
    const sd = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      sd[i] = (dentro[i] ? -(Math.sqrt(dIn[i]) - 0.5) : Math.sqrt(dOut[i]) - 0.5) * delta;
    }
    return sd;
  }

  /** Muestreo bilineal (centros de píxel en i+0.5), fuera de la imagen = vacío. */
  function bilineal(M, w, h, u, v, fuera = 0) {
    const fx = u - 0.5, fy = v - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? fuera : M[y * w + x]);
    return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
  }

  /** Muestreo bilineal con coordenadas recortadas al borde (para mapas de distancia). */
  function bilinealBorde(M, w, h, u, v) {
    const fx = clamp(u - 0.5, 0, w - 1), fy = clamp(v - 0.5, 0, h - 1);
    const x0 = Math.min(Math.floor(fx), w - 2 < 0 ? 0 : w - 2), y0 = Math.min(Math.floor(fy), h - 2 < 0 ? 0 : h - 2);
    const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
    const tx = fx - x0, ty = fy - y0;
    const extra = Math.hypot(Math.max(0, 0.5 - u, u - (w - 0.5)), Math.max(0, 0.5 - v, v - (h - 0.5)));
    return (M[y0 * w + x0] * (1 - tx) + M[y0 * w + x1] * tx) * (1 - ty) + (M[y1 * w + x0] * (1 - tx) + M[y1 * w + x1] * tx) * ty + extra;
  }

  /* ------------------------------------------------------------------ */
  /* Lienzos canónicos: cada grupo de vistas remuestreado al mundo       */
  /* ------------------------------------------------------------------ */

  /**
   * Proyección mundo → imagen de cada vista. A = eje horizontal de la vista
   * (x en frente/atrás/arriba, y en perfiles), B = eje vertical (z, o y arriba).
   */
  function crearMapa(nombre, v) {
    const b = v.bbox, s = v.s;
    switch (nombre) {
      case 'frente': return (A, B) => [b.cx + A * s, b.y1 - B * s];
      case 'atras': return (A, B) => [b.cx - A * s, b.y1 - B * s];
      case 'derecha': return (A, B) => [b.cx - A * s, b.y1 - B * s];
      case 'izquierda': return (A, B) => [b.cx + A * s, b.y1 - B * s];
      case 'arriba': return (A, B) => [b.cx + A * s, b.cy - B * s];
    }
    return null;
  }

  /** Desenfoque gaussiano separable (suaviza el escalonado de píxel del contorno). */
  function desenfocar(M, w, h, sigma) {
    if (sigma < 0.3) return;
    const r = Math.ceil(sigma * 2.5);
    const k = new Float32Array(2 * r + 1);
    let suma = 0;
    for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); suma += k[i + r]; }
    for (let i = 0; i < k.length; i++) k[i] /= suma;
    const tmp = new Float32Array(M.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) { const xx = x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i; a += k[i + r] * M[y * w + xx]; }
      tmp[y * w + x] = a;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) { const yy = y + i < 0 ? 0 : y + i >= h ? h - 1 : y + i; a += k[i + r] * tmp[yy * w + x]; }
      M[y * w + x] = a;
    }
  }

  function lienzo(vistas, nombres, ext, delta, modo) {
    const cols = Math.max(2, Math.ceil((ext.a1 - ext.a0) / delta));
    const rows = Math.max(2, Math.ceil((ext.b1 - ext.b0) / delta));
    const M = new Float32Array(cols * rows);
    const porVista = {};
    const presentes = nombres.filter(n => vistas[n]);
    for (const n of presentes) {
      const P = porVista[n] = new Float32Array(cols * rows);
      const v = vistas[n];
      for (let j = 0; j < rows; j++) {
        const B = ext.b1 - (j + 0.5) * delta;
        for (let i = 0; i < cols; i++) {
          const [u, vv] = v.mapa(ext.a0 + (i + 0.5) * delta, B);
          P[j * cols + i] = bilineal(v.mask, v.img.w, v.img.h, u, vv);
        }
      }
      // ~0,6 px de la imagen original: contorno sub-píxel en vez de escalones
      desenfocar(P, cols, rows, 0.6 / (v.s * delta));
    }
    for (let i = 0; i < M.length; i++) {
      let suma = 0, minimo = 1;
      for (const n of presentes) { const s = porVista[n][i]; suma += s; if (s < minimo) minimo = s; }
      M[i] = modo === 'interseccion' ? minimo : suma / presentes.length;
    }
    let iou = null;
    if (presentes.length === 2) {
      const [p, q] = presentes.map(n => porVista[n]);
      let inter = 0, union = 0;
      for (let i = 0; i < M.length; i++) {
        const a = p[i] >= 0.5, b = q[i] >= 0.5;
        if (a && b) inter++; if (a || b) union++;
      }
      iou = union ? inter / union : 0;
    }
    return { M, cols, rows, delta, ...ext, porVista, iou, presentes };
  }

  /** Intervalos (en el eje A, mundo) donde la fila j del lienzo es objeto. */
  function intervalosFila(L, j) {
    const { M, cols, delta, a0 } = L;
    const out = [];
    const r = j * L.cols;
    let prev = 0, dentro = false, ini = 0;
    for (let i = 0; i < cols; i++) {
      const val = M[r + i];
      const d = val >= 0.5;
      if (d !== dentro) {
        const f = (0.5 - prev) / ((val - prev) || 1e-9);
        const pos = a0 + (i - 0.5 + f) * delta; // entre los centros de i-1 e i
        if (d) ini = pos; else out.push(ini, pos);
        dentro = d;
      }
      prev = val;
    }
    if (dentro) out.push(ini, a0 + cols * delta);
    return Float64Array.from(out);
  }

  function intervalosColumna(L, i) {
    const { M, cols, rows, delta, b1 } = L;
    const out = [];
    let prev = 0, dentro = false, ini = 0;
    for (let j = 0; j < rows; j++) {
      const val = M[j * cols + i];
      const d = val >= 0.5;
      if (d !== dentro) {
        const f = (0.5 - prev) / ((val - prev) || 1e-9);
        const pos = b1 - (j - 0.5 + f) * delta; // B decrece con j
        if (d) ini = pos; else out.push(pos, ini);
        dentro = d;
      }
      prev = val;
    }
    if (dentro) out.push(b1 - rows * delta, ini);
    // ordenar de menor a mayor
    const pares = [];
    for (let k = 0; k < out.length; k += 2) pares.push([out[k], out[k + 1]]);
    pares.sort((p, q) => p[0] - q[0]);
    return Float64Array.from(pares.flat());
  }

  /** Intervalo más cercano a t → [centro, semiancho] (o null). */
  function masCercano(iv, t) {
    let mejor = -1, md = INF;
    for (let k = 0; k < iv.length; k += 2) {
      const c = (iv[k] + iv[k + 1]) / 2, a = (iv[k + 1] - iv[k]) / 2;
      const d = Math.abs(t - c) - a;
      if (d < md) { md = d; mejor = k; }
    }
    if (mejor < 0) return null;
    return [(iv[mejor] + iv[mejor + 1]) / 2, Math.max((iv[mejor + 1] - iv[mejor]) / 2, 1e-6)];
  }

  /* ------------------------------------------------------------------ */
  /* Campo implícito: superelipse inscrita + distancias de silueta       */
  /* ------------------------------------------------------------------ */

  function phiSuperelipse(pf, ps, a, b, n) {
    if (pf > 1e3) pf = 1e3;
    if (ps > 1e3) ps = 1e3;
    if (n === Infinity) return pf >= ps ? (pf - 1) * a : (ps - 1) * b;
    let r, gx, gy;
    if (n === 2) {
      r = Math.sqrt(pf * pf + ps * ps);
      if (r < 1e-9) return -Math.min(a, b);
      gx = pf / r / a; gy = ps / r / b;
    } else {
      r = Math.pow(Math.pow(pf, n) + Math.pow(ps, n), 1 / n);
      if (r < 1e-9) return -Math.min(a, b);
      gx = Math.pow(pf / r, n - 1) / a; gy = Math.pow(ps / r, n - 1) / b;
    }
    return (r - 1) / Math.sqrt(gx * gx + gy * gy);
  }

  function gamma(z) {
    const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
      12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    z -= 1;
    let x = c[0];
    for (let i = 1; i < 9; i++) x += c[i] / (z + i);
    const t = z + 7.5;
    return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
  }
  /** Fracción de su caja que ocupa una superelipse de exponente n (π/4 para n=2, 1 para n=∞). */
  const llenadoSuperelipse = n => gamma(1 + 1 / n) ** 2 / gamma(1 + 2 / n);

  /**
   * Exponente de la sección deducido de la vista de arriba: compara cuánto de
   * su caja envolvente llena la silueta superior (círculo → 2, cuadrado → ∞).
   */
  function exponenteDesdeArriba(v) {
    const llenado = v.bbox.area / (v.bbox.ancho * v.bbox.alto);
    if (llenado >= llenadoSuperelipse(24)) return Infinity;
    if (llenado <= llenadoSuperelipse(1.5)) return 1.5;
    let lo = 1.5, hi = 24;
    for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (llenadoSuperelipse(m) < llenado) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }

  /* ------------------------------------------------------------------ */
  /* Figura humana: brazos y piernas separados con el esqueleto (IA)     */
  /* ------------------------------------------------------------------ */
  /*
   * El esqueleto (hombros, codos, muñecas, caderas...) lo detecta la IA en cada
   * foto; aquí solo dice POR DÓNDE va cada extremidad. Los bordes salen de las
   * imágenes: el contorno exterior es la silueta (exacto) y, donde el brazo toca
   * el cuerpo, la costura se busca en los bordes de color y sombra de la foto,
   * con el ancho típico de un brazo como guía. Cada brazo se modela como un tubo
   * a lo largo del hueso, el tronco sin brazos y las piernas cortadas por su
   * costura. Todo sigue recortado por las siluetas: no se añade nada que no se vea.
   */

  const CADENAS = {
    brazoIzq: ['hombroIzq', 'codoIzq', 'munecaIzq', 'manoIzq'],
    brazoDer: ['hombroDer', 'codoDer', 'munecaDer', 'manoDer'],
    piernaIzq: ['caderaIzq', 'rodillaIzq', 'tobilloIzq'],
    piernaDer: ['caderaDer', 'rodillaDer', 'tobilloDer'],
  };
  // Semiancho típico en cada articulación de la cadena, en fracción del ancho de hombros.
  const RADIO_TIPICO = { brazo: [0.145, 0.105, 0.075, 0.07], pierna: [0.235, 0.15, 0.1] };

  // Puntos del modelo de pose de MediaPipe (BlazePose, 33 puntos) que usa el programa.
  const INDICES_POSE = {
    nariz: 0, hombroIzq: 11, hombroDer: 12, codoIzq: 13, codoDer: 14, munecaIzq: 15, munecaDer: 16,
    caderaIzq: 23, caderaDer: 24, rodillaIzq: 25, rodillaDer: 26, tobilloIzq: 27, tobilloDer: 28,
    talonIzq: 29, talonDer: 30, pieIzq: 31, pieDer: 32,
  };

  /**
   * Convierte los 33 puntos de la pose ([u, v, visibilidad] en píxeles de la
   * imagen) en las articulaciones con nombre. La punta de la mano se estima
   * prolongando muñeca → nudillos.
   */
  function esqueletoDesdePose(lm) {
    const e = {};
    for (const [k, i] of Object.entries(INDICES_POSE)) if (lm[i]) e[k] = [lm[i][0], lm[i][1], lm[i][2] ?? 1];
    for (const [lado, mu, me, ind] of [['Izq', 15, 17, 19], ['Der', 16, 18, 20]]) {
      const w = lm[mu], p = lm[me], q = lm[ind];
      if (!w || !p || !q) continue;
      const cx = (p[0] + q[0]) / 2, cy = (p[1] + q[1]) / 2;
      e['mano' + lado] = [w[0] + 2 * (cx - w[0]), w[1] + 2 * (cy - w[1]), Math.min(w[2] ?? 1, p[2] ?? 1, q[2] ?? 1)];
    }
    return e;
  }

  /**
   * En una persona, los huecos cerrados del color del fondo que quedan entre un
   * brazo y el tronco (o entre las piernas) son reales: por ahí se ve el fondo.
   * La segmentación los tapa por ser pequeños y el modelo los rellenaría con
   * una forma que la foto no muestra. Aquí se abren, solo en frente y espalda y
   * solo si el hueco está entre el hueso del brazo y el eje del tronco, pegado
   * al brazo (un estampado del pecho, lejos del brazo, no se toca).
   * Devuelve los píxeles abiertos.
   */
  function abrirHuecosCuerpo(v, esq, tol = 12) {
    if (!v.fondo || !esq) return 0; // con transparencia los huecos ya vienen de la imagen
    const { img, mask } = v;
    const { w, h, data } = img;
    const P = nom => (esq[nom] && (esq[nom][2] ?? 1) >= 0.3 ? esq[nom] : null);
    const medio = (a, b) => (a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a || b);
    const hombro = medio(P('hombroIzq'), P('hombroDer')), cadera = medio(P('caderaIzq'), P('caderaDer'));
    if (!hombro || !cadera || cadera[1] - hombro[1] < 10) return 0;
    const escala = cadera[1] - hombro[1]; // largo del tronco en píxeles
    const ejeU = vv => hombro[0] + clamp((vv - hombro[1]) / escala, 0, 1.6) * (cadera[0] - hombro[0]);
    const cad = {};
    for (const [nom, arts] of Object.entries(CADENAS)) { const c = arts.map(P); cad[nom] = c.every(Boolean) ? c : null; }
    const uEn = (c, vv) => {
      for (let i = 0; i + 1 < c.length; i++) {
        const a = c[i], b = c[i + 1];
        if (vv >= Math.min(a[1], b[1]) && vv <= Math.max(a[1], b[1]) && a[1] !== b[1]) return a[0] + (vv - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
      }
      return null;
    };
    const distCadena = (c, x, y) => {
      let d = INF;
      for (let i = 0; i + 1 < c.length; i++) {
        const [ax, ay] = c[i], [bx, by] = c[i + 1];
        const ux = bx - ax, uy = by - ay, l2 = ux * ux + uy * uy || 1;
        const t = clamp(((x - ax) * ux + (y - ay) * uy) / l2, 0, 1);
        d = Math.min(d, Math.hypot(x - ax - t * ux, y - ay - t * uy));
      }
      return d;
    };
    const f = v.fondo, lim = tol * 0.6 * 4.416;
    const pareceFondo = i => {
      const dr = data[4 * i] - f[0], dg = data[4 * i + 1] - f[1], db = data[4 * i + 2] - f[2];
      return dr * dr + dg * dg + db * db < lim * lim;
    };
    // solo se mira la franja del cuerpo, de los hombros a los tobillos
    const yA = clamp(Math.floor(hombro[1]), 0, h - 1);
    const pies = [P('tobilloIzq'), P('tobilloDer')].filter(Boolean).map(p => p[1]);
    const yB = clamp(Math.ceil(pies.length ? Math.max(...pies) : cadera[1] + escala), 0, h - 1);
    const visto = new Uint8Array(w * h);
    const pila = [];
    let abiertos = 0;
    for (let y0 = yA; y0 <= yB; y0++) for (let x0 = 0; x0 < w; x0++) {
      const s = y0 * w + x0;
      if (visto[s] || !mask[s] || !pareceFondo(s)) continue;
      const comp = [];
      visto[s] = 1; pila.push(s);
      let u0 = INF, u1 = -INF, v0 = INF, v1 = -INF, su = 0, sv = 0, grande = false;
      while (pila.length) {
        const p = pila.pop();
        const x = p % w, y = (p - x) / w;
        if (comp.length < 0.12 * escala * escala) comp.push(p); else grande = true;
        u0 = Math.min(u0, x); u1 = Math.max(u1, x); v0 = Math.min(v0, y); v1 = Math.max(v1, y); su += x; sv += y;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
          if (q >= 0 && !visto[q] && mask[q] && pareceFondo(q)) { visto[q] = 1; pila.push(q); }
        }
      }
      if (grande || comp.length < 3) continue;
      const area = comp.length;
      const cu = su / area, cv = sv / area;
      let abrir = false;
      // entre brazo y tronco, pegado al brazo
      if (u1 - u0 <= 0.4 * escala) {
        for (const nom of ['brazoIzq', 'brazoDer']) {
          const c = cad[nom];
          if (!c) continue;
          const au = uEn(c, cv), tu = ejeU(cv);
          if (au == null || (cu - au) * (cu - tu) >= 0) continue;
          let dmin = INF;
          for (const p of comp) { const x = p % w; dmin = Math.min(dmin, distCadena(c, x, (p - x) / w)); if (dmin <= 0.16 * escala) break; }
          if (dmin <= 0.16 * escala) { abrir = true; break; }
        }
      }
      // entre las dos piernas
      if (!abrir && cad.piernaIzq && cad.piernaDer && u1 - u0 <= 0.3 * escala) {
        const a = uEn(cad.piernaIzq, cv), b = uEn(cad.piernaDer, cv);
        if (a != null && b != null && (cu - a) * (cu - b) < 0) abrir = true;
      }
      if (abrir) { for (const p of comp) mask[p] = 0; abiertos += area; }
    }
    return abiertos;
  }

  /** Píxel de una vista → mundo: [A (x en frente/atrás, y en perfiles), z]. */
  function pixelAMundo(nombre, v, u, w) {
    const b = v.bbox;
    const A = nombre === 'frente' || nombre === 'izquierda' ? (u - b.cx) / v.s : (b.cx - u) / v.s;
    return [A, (b.y1 - w) / v.s];
  }

  /**
   * Esqueleto en el mundo. Frente y atrás se promedian (con los lados de atrás
   * corregidos si la IA los confundió); los perfiles se guardan aparte.
   */
  function esqueletoMundo(V, esq) {
    const porVista = {};
    for (const n of [...FRONTALES, ...LATERALES]) {
      const e = esq[n];
      if (!e || !V[n]) continue;
      const m = {};
      for (const [k, p] of Object.entries(e)) {
        if (!p || !isFinite(p[0]) || !isFinite(p[1])) continue;
        const c = p[2] ?? 1;
        if (c < 0.3) continue;
        m[k] = [...pixelAMundo(n, V[n], p[0], p[1]), c];
      }
      porVista[n] = m;
    }
    const f = porVista.frente, a = porVista.atras;
    if (f && a && f.hombroIzq && f.hombroDer && a.hombroIzq && a.hombroDer) {
      const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d(f.hombroIzq, a.hombroDer) + d(f.hombroDer, a.hombroIzq) < d(f.hombroIzq, a.hombroIzq) + d(f.hombroDer, a.hombroDer)) {
        const c = {};
        for (const [k, p] of Object.entries(a)) c[k.replace(/Izq$/, '#').replace(/Der$/, 'Izq').replace(/#$/, 'Der')] = p;
        porVista.atras = c;
      }
    }
    const fr = {};
    for (const n of FRONTALES) {
      for (const [k, p] of Object.entries(porVista[n] || {})) {
        if (!fr[k]) fr[k] = [0, 0, 0];
        fr[k][0] += p[0] * p[2]; fr[k][1] += p[1] * p[2]; fr[k][2] += p[2];
      }
    }
    for (const p of Object.values(fr)) { p[0] /= p[2]; p[1] /= p[2]; }
    return { fr, perfiles: { derecha: porVista.derecha, izquierda: porVista.izquierda } };
  }

  /** Muestrea una cadena de puntos cada `paso`: posición, tangente suavizada, normal y parámetro. */
  function muestrearCadena(P, paso) {
    const largos = [];
    let total = 0;
    for (let i = 0; i + 1 < P.length; i++) {
      const l = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]);
      largos.push(l); total += l;
    }
    const K = Math.max(3, Math.ceil(total / paso) + 1);
    const A = new Float64Array(K), B = new Float64Array(K), s = new Float64Array(K);
    const dA = new Float64Array(K), dB = new Float64Array(K);
    let seg = 0, acum = 0;
    for (let k = 0; k < K; k++) {
      const d = (k * total) / (K - 1);
      while (seg < largos.length - 1 && d > acum + largos[seg]) { acum += largos[seg]; seg++; }
      const l = largos[seg] || 1e-9;
      const f = clamp((d - acum) / l, 0, 1);
      A[k] = P[seg][0] + (P[seg + 1][0] - P[seg][0]) * f;
      B[k] = P[seg][1] + (P[seg + 1][1] - P[seg][1]) * f;
      s[k] = seg + f;
      dA[k] = (P[seg + 1][0] - P[seg][0]) / l; dB[k] = (P[seg + 1][1] - P[seg][1]) / l;
    }
    // tangente suavizada (el codo no debe dar un salto en la dirección de los cortes)
    const ven = Math.max(2, Math.round(0.012 / paso));
    const TA = new Float64Array(K), TB = new Float64Array(K), NA = new Float64Array(K), NB = new Float64Array(K);
    for (let k = 0; k < K; k++) {
      let sa = 0, sb = 0;
      for (let q = Math.max(0, k - ven); q <= Math.min(K - 1, k + ven); q++) { sa += dA[q]; sb += dB[q]; }
      const l = Math.hypot(sa, sb) || 1;
      TA[k] = sa / l; TB[k] = sb / l;
      NA[k] = -TB[k]; NB[k] = TA[k];
    }
    return { K, A, B, s, TA, TB, NA, NB, largo: total, largos };
  }

  /** Valor del lienzo (máscara) en un punto del mundo. */
  const enLienzo = (L, M, a, b) => bilineal(M, L.cols, L.rows, (a - L.a0) / L.delta, (L.b1 - b) / L.delta);

  /** Distancia hasta salir de la silueta en la dirección (na, nb); null si no sale antes de dmax, -1 si empieza fuera. */
  function rayoSalida(L, a, b, na, nb, dmax) {
    const paso = L.delta * 0.5;
    let prev = enLienzo(L, L.M, a, b);
    if (prev < 0.5) return -1;
    for (let d = paso; d <= dmax; d += paso) {
      const v = enLienzo(L, L.M, a + na * d, b + nb * d);
      if (v < 0.5) return d - paso + paso * (prev - 0.5) / ((prev - v) || 1e-9);
      prev = v;
    }
    return null;
  }

  function colorEn(img, u, v) {
    const { w, h, data } = img;
    const fx = clamp(u - 0.5, 0, w - 1.001), fy = clamp(v - 0.5, 0, h - 1.001);
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4;
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      out[c] = (data[i00 + c] * (1 - tx) + data[i10 + c] * tx) * (1 - ty) + (data[i01 + c] * (1 - tx) + data[i11 + c] * tx) * ty;
    }
    return out;
  }

  /** Fuerza del borde de color en el punto (a,b) a través de la dirección (na,nb), promediada en las vistas dadas. */
  function bordeImagen(V, nombres, a, b, na, nb) {
    let total = 0, n = 0;
    for (const nom of nombres) {
      const v = V[nom];
      if (!v) continue;
      const [u0, w0] = v.mapa(a, b);
      const [u1, w1] = v.mapa(a + na * 1e-3, b + nb * 1e-3);
      let du = u1 - u0, dw = w1 - w0;
      const l = Math.hypot(du, dw) || 1;
      du = (du / l) * 1.3; dw = (dw / l) * 1.3;
      n++;
      // solo bordes interiores: el contorno contra el fondo ya lo da la silueta
      const fuera = (u, w) => {
        const x = Math.floor(u), y = Math.floor(w);
        return x < 0 || y < 0 || x >= v.img.w || y >= v.img.h || !v.mask[y * v.img.w + x];
      };
      if (fuera(u0 + 2 * du, w0 + 2 * dw) || fuera(u0 - 2 * du, w0 - 2 * dw)) continue;
      const c1 = colorEn(v.img, u0 + du, w0 + dw), c0 = colorEn(v.img, u0 - du, w0 - dw);
      total += Math.hypot(c1[0] - c0[0], c1[1] - c0[1], c1[2] - c0[2]);
    }
    return n ? total / n : 0;
  }

  /**
   * Costura por programación dinámica a lo largo de una extremidad. Para cada
   * muestra elige la distancia desde el hueso que mejor equilibra el ancho
   * esperado (previo ± sigma), los bordes de la imagen y la continuidad.
   * fijo[k]: distancia ya conocida (contorno de la silueta) o null; [dmin, dmax]:
   * rango de búsqueda. evalBorde(k, d): fuerza del borde a distancia d;
   * dentro(k, d): ¿sigue dentro del objeto?
   */
  function costuraDP(K, fijo, previo, sigma, evalBorde, dentro, paso, dmin, dmax, WE = 1.2) {
    const d = new Float64Array(K);
    for (let k = 0; k < K; k++) d[k] = fijo[k] != null ? fijo[k] : previo[k];
    let k = 0;
    while (k < K) {
      if (fijo[k] != null) { k++; continue; }
      let fin = k;
      while (fin + 1 < K && fijo[fin + 1] == null) fin++;
      const n = fin - k + 1;
      let jlo = Infinity, jhi = 0;
      for (let q = k; q <= fin; q++) {
        jlo = Math.min(jlo, Math.floor(dmin[q] / paso));
        jhi = Math.max(jhi, Math.ceil(dmax[q] / paso));
      }
      jlo = Math.max(1, jlo); jhi = Math.max(jlo + 1, jhi);
      const C = jhi - jlo + 1;
      const E = new Float64Array(n * C);
      const maximos = [];
      for (let q = 0; q < n; q++) {
        let m = 0;
        for (let c = 0; c < C; c++) {
          const dist = (jlo + c) * paso;
          const e = dentro(k + q, dist) ? evalBorde(k + q, dist) : -1;
          E[q * C + c] = e;
          if (e > m) m = e;
        }
        maximos.push(m);
      }
      const ord = maximos.slice().sort((p, q) => p - q);
      const Eref = Math.max(15, ord[Math.floor(ord.length * 0.75)] || 0);
      const WS = 0.08, SALTO = 3;
      const coste = new Float64Array(n * C), desde = new Int32Array(n * C);
      const unario = (q, c) => {
        const e = E[q * C + c];
        if (e < 0) return 1e6; // fuera del objeto
        const dist = (jlo + c) * paso;
        if (dist > dmax[k + q] || dist < dmin[k + q]) return 1e6;
        const z = (dist - previo[k + q]) / sigma[k + q];
        return z * z + WE * (1 - Math.min(1, e / Eref));
      };
      const ant = k > 0 && fijo[k - 1] != null ? fijo[k - 1] / paso : null;
      const sig = fin + 1 < K && fijo[fin + 1] != null ? fijo[fin + 1] / paso : null;
      for (let c = 0; c < C; c++) {
        coste[c] = unario(0, c) + (ant != null ? WS * Math.min(100, (jlo + c - ant) ** 2) : 0);
      }
      for (let q = 1; q < n; q++) {
        for (let c = 0; c < C; c++) {
          let mejor = Infinity, de = c;
          for (let dc = -SALTO; dc <= SALTO; dc++) {
            const p = c + dc;
            if (p < 0 || p >= C) continue;
            const v = coste[(q - 1) * C + p] + WS * dc * dc;
            if (v < mejor) { mejor = v; de = p; }
          }
          coste[q * C + c] = mejor + unario(q, c);
          desde[q * C + c] = de;
        }
      }
      let mejor = Infinity, c = 0;
      for (let cc = 0; cc < C; cc++) {
        const v = coste[(n - 1) * C + cc] + (sig != null ? WS * Math.min(100, (jlo + cc - sig) ** 2) : 0);
        if (v < mejor) { mejor = v; c = cc; }
      }
      for (let q = n - 1; q >= 0; q--) {
        d[k + q] = (jlo + c) * paso;
        if (q > 0) c = desde[q * C + c];
      }
      k = fin + 1;
    }
    return d;
  }

  function suavizar1D(v, sigma) {
    const K = v.length, r = Math.ceil(sigma * 2.5), out = new Float64Array(K);
    for (let k = 0; k < K; k++) {
      let s = 0, w = 0;
      for (let q = Math.max(0, k - r); q <= Math.min(K - 1, k + r); q++) {
        const p = Math.exp(-((q - k) ** 2) / (2 * sigma * sigma));
        s += v[q] * p; w += p;
      }
      out[k] = s / w;
    }
    return out;
  }

  /** Interpola una tabla de valores por articulación en el parámetro s (índice de segmento + fracción). */
  function porParametro(tabla, s) {
    const i = Math.min(tabla.length - 2, Math.floor(s));
    const f = clamp(s - i, 0, 1);
    return tabla[i] + (tabla[i + 1] - tabla[i]) * f;
  }

  /**
   * Bordes de una extremidad en un lienzo: a cada lado del hueso, la silueta
   * (si la extremidad está suelta) o la costura (si toca otra parte).
   */
  function bordesExtremidad(L, mues, radio, vistasBorde, V, anchoPrevio, op = {}) {
    const { K, A, B, NA, NB } = mues;
    const limite = op.limite ?? 1.7, sigmaRel = op.sigmaRel ?? 0.3, dmaxRel = op.dmaxRel ?? 2.2, dmaxPrevio = op.dmaxPrevio ?? 2;
    const pos = new Array(K), neg = new Array(K), valida = new Uint8Array(K);
    for (let k = 0; k < K; k++) {
      const dmax = 3 * radio[k];
      const p = rayoSalida(L, A[k], B[k], NA[k], NB[k], dmax);
      const n = rayoSalida(L, A[k], B[k], -NA[k], -NB[k], dmax);
      valida[k] = p !== -1 && n !== -1 ? 1 : 0;
      // una salida mucho más lejos que el ancho típico no es el borde de la extremidad
      // (es el otro lado del tronco): ahí hay que buscar la costura
      pos[k] = p !== -1 && p !== null && p <= limite * radio[k] ? p : null;
      neg[k] = n !== -1 && n !== null && n <= limite * radio[k] ? n : null;
    }
    if (op.soloSalidas) return { pos, neg, valida };
    const lado = (fijoEste, fijoOtro, signo) => {
      const previo = new Float64Array(K), sigma = new Float64Array(K), dmin = new Float64Array(K), dmax = new Float64Array(K);
      for (let k = 0; k < K; k++) {
        const W0 = anchoPrevio ? anchoPrevio[k] : 2 * radio[k];
        const eo = fijoOtro[k];
        if (eo != null) {
          const ancho = 0.65 * W0 + 0.35 * 2 * eo;
          previo[k] = Math.max(0.3 * radio[k], ancho - eo);
          sigma[k] = sigmaRel * ancho;
        } else {
          previo[k] = W0 / 2;
          sigma[k] = sigmaRel * W0 / 2;
        }
        dmin[k] = 0.3 * previo[k];
        dmax[k] = Math.max(dmin[k] + 2 * L.delta, Math.min(dmaxPrevio * previo[k] + 2 * L.delta, dmaxRel * radio[k]));
      }
      return costuraDP(K, fijoEste.map((v, k) => (valida[k] ? v : previo[k])), previo, sigma,
        (k, d) => bordeImagen(V, vistasBorde, A[k] + signo * NA[k] * d, B[k] + signo * NB[k] * d, NA[k], NB[k]),
        (k, d) => enLienzo(L, L.M, A[k] + signo * NA[k] * d, B[k] + signo * NB[k] * d) >= 0.5,
        L.delta, dmin, dmax, op.pesoBorde ?? 1.2);
    };
    const dPos = lado(pos, neg, 1), dNeg = lado(neg, pos, -1);
    return { hi: suavizar1D(dPos, 2), lo: suavizar1D(dNeg.map(v => -v), 2), pos, neg, valida };
  }

  /**
   * Prepara la figura humana: tubos de los brazos, máscaras del tronco (sin
   * brazos y con las piernas separadas) y el campo φ de los brazos.
   */
  function prepararCuerpo(V, LF, LS, filasS, esq, delta, h) {
    const { fr, perfiles } = esqueletoMundo(V, esq);
    const info = { brazos: {}, piernas: null, avisos: [] };
    if (!fr.hombroIzq || !fr.hombroDer) { info.avisos.push('El esqueleto no tiene los dos hombros: se usa la forma normal.'); return { info }; }
    const anchoHombros = Math.hypot(fr.hombroIzq[0] - fr.hombroDer[0], fr.hombroIzq[1] - fr.hombroDer[1]);
    if (anchoHombros < 6 * delta) return { info };
    const MF = Float32Array.from(LF.M);
    const MS = LS ? Float32Array.from(LS.M) : null;
    const caderas = fr.caderaIzq && fr.caderaDer;
    const centro = caderas
      ? [(fr.hombroIzq[0] + fr.hombroDer[0] + fr.caderaIzq[0] + fr.caderaDer[0]) / 4, (fr.hombroIzq[1] + fr.hombroDer[1] + fr.caderaIzq[1] + fr.caderaDer[1]) / 4]
      : [(fr.hombroIzq[0] + fr.hombroDer[0]) / 2, (fr.hombroIzq[1] + fr.hombroDer[1]) / 2 - anchoHombros];
    const margen = Math.max(3.5 * h, 3 * delta);
    const tubos = [];

    const estampar = (L, M, mues, k, desde, hasta, extraT0, extraT1, valor, mapa) => {
      const pasoU = L.delta * 0.5;
      for (let t = extraT0; t <= extraT1 + 1e-12; t += pasoU) {
        for (let u = desde; u <= hasta + 1e-12; u += pasoU) {
          const a = mues.A[k] + mues.NA[k] * u + mues.TA[k] * t, b = mues.B[k] + mues.NB[k] * u + mues.TB[k] * t;
          const i = Math.floor((a - L.a0) / L.delta), j = Math.floor((L.b1 - b) / L.delta);
          if (i < 0 || j < 0 || i >= L.cols || j >= L.rows) continue;
          if (M) M[j * L.cols + i] = valor;
          if (mapa && !mapa[j * L.cols + i]) mapa[j * L.cols + i] = k + 1;
        }
      }
    };

    for (const nombre of ['brazoIzq', 'brazoDer']) {
      const cad = CADENAS[nombre];
      const P = cad.slice(0, 3).map(k => fr[k]);
      if (P.some(p => !p)) { info.brazos[nombre] = { usado: false, motivo: 'faltan articulaciones' }; continue; }
      const mano = fr[cad[3]] || [P[2][0] + 0.75 * (P[2][0] - P[1][0]), P[2][1] + 0.75 * (P[2][1] - P[1][1])];
      // la punta de la mano llega hasta donde acaba la silueta (máx. +50 %)
      const largoMano = Math.hypot(mano[0] - P[2][0], mano[1] - P[2][1]) || delta;
      const ua = (mano[0] - P[2][0]) / largoMano, ub = (mano[1] - P[2][1]) / largoMano;
      let extra = 0;
      while (extra < 0.5 * largoMano && enLienzo(LF, LF.M, mano[0] + ua * (extra + delta), mano[1] + ub * (extra + delta)) >= 0.5) extra += delta;
      const pts = [P[0], P[1], P[2], [mano[0] + ua * extra, mano[1] + ub * extra]];
      const mues = muestrearCadena(pts, delta);
      const { K } = mues;
      let radio = Array.from(mues.s, s => porParametro(RADIO_TIPICO.brazo, s) * anchoHombros);
      // calibra el ancho típico con los tramos donde el brazo está suelto por los
      // dos lados (y el hueso más o menos centrado): personajes de brazos gruesos o finos
      const libre = bordesExtremidad(LF, mues, radio, FRONTALES, V, null, { limite: 2.4, soloSalidas: true });
      const libres = [];
      for (let k = 0; k < K; k++) {
        const p = libre.pos[k], q = libre.neg[k];
        if (p != null && q != null && Math.abs(p - q) < 0.6 * (p + q)) libres.push((p + q) / 2 / radio[k]);
      }
      let rho = 1;
      if (libres.length > Math.max(15, 0.15 * K)) {
        libres.sort((p, q) => p - q);
        rho = clamp(libres[libres.length >> 1], 0.6, 1.8);
        radio = radio.map(r => r * rho);
      }
      const pre = bordesExtremidad(LF, mues, radio, FRONTALES, V, null);
      const { lo, hi, pos, neg, valida } = pre;
      // tramo útil: muestras dentro de la silueta
      let k0 = 0, k1 = K - 1;
      while (k0 < K && !valida[k0]) k0++;
      while (k1 > k0 && !valida[k1]) k1--;
      let nValidas = 0, raras = 0;
      for (let k = k0; k <= k1; k++) {
        if (valida[k]) nValidas++;
        // el lado exterior debería ser un borde de silueta cercano; si no, puede ser una capa o manga ancha
        if (pos[k] == null && neg[k] == null) raras++;
      }
      if (k1 - k0 < 20 || nValidas < 0.7 * (k1 - k0 + 1) || raras > 0.6 * (k1 - k0 + 1)) {
        info.brazos[nombre] = { usado: false, motivo: 'el brazo no se distingue en la silueta' };
        continue;
      }
      // recorta al tramo útil
      const corta = arr => arr.slice(k0, k1 + 1);
      const m = {};
      for (const key of ['A', 'B', 's', 'TA', 'TB', 'NA', 'NB']) m[key] = corta(mues[key]);
      m.K = k1 - k0 + 1;
      const LO = corta(lo), HI = corta(hi), POS = corta(pos), NEG = corta(neg);
      radio = corta(radio);
      const Kt = m.K;
      // lado interior (hacia el centro del cuerpo)
      let interior = 0;
      for (let k = 0; k < Kt; k++) interior += Math.sign(m.NA[k] * (centro[0] - m.A[k]) + m.NB[k] * (centro[1] - m.B[k]));
      const ladoInt = interior >= 0 ? POS : NEG;
      // axila: primer punto donde aparece hueco entre brazo y cuerpo
      let kAx = -1;
      for (let k = 0; k + 3 < Kt && m.s[k] < 0.85; k++) {
        if (ladoInt[k] != null && ladoInt[k + 1] != null && ladoInt[k + 2] != null && ladoInt[k + 3] != null) { kAx = k; break; }
      }
      // la axila anatómica está hacia un cuarto del brazo; un hueco más abajo (la cintura)
      // no la mueve, pero si el brazo se separa antes (brazos en A) se usa ese punto
      let k25 = 0;
      while (k25 < Kt - 1 && m.s[k25] < 0.25) k25++;
      const pegado = kAx < 0 || kAx > k25;
      if (kAx < 0 || kAx > k25) kAx = k25;
      let conCostura = 0;
      for (let k = kAx; k < Kt; k++) if (POS[k] == null || NEG[k] == null) conCostura++;

      const c = new Float64Array(Kt), a = new Float64Array(Kt);
      for (let k = 0; k < Kt; k++) {
        c[k] = (LO[k] + HI[k]) / 2;
        a[k] = clamp((HI[k] - LO[k]) / 2, delta, 2 * radio[k]);
      }

      // --- profundidad: perfil del brazo (si se ve de lado) o sección redonda ---
      const yc = new Float64Array(Kt), b = new Float64Array(Kt);
      let fuenteProf = 'redonda';
      const perfilBrazo = LS ? brazoDePerfil(nombre, perfiles, V, LS, m, a, delta) : null;
      for (let k = 0; k < Kt; k++) {
        let y0, y1;
        if (perfilBrazo && perfilBrazo.ok[k]) {
          y0 = perfilBrazo.y0[k]; y1 = perfilBrazo.y1[k];
        } else {
          let ycen = 0;
          if (perfilBrazo && perfilBrazo.yHueso) ycen = perfilBrazo.yHueso(m.s[k]);
          else if (LS) {
            const j = clamp(Math.floor((LS.b1 - m.B[k]) / delta), 0, LS.rows - 1);
            const iv = filasS[j];
            const t = iv && iv.length ? masCercano(iv, 0) : null;
            if (t) ycen = t[0];
          }
          y0 = ycen - a[k]; y1 = ycen + a[k];
        }
        if (LS) {
          // dentro de la silueta lateral a esa altura
          const j = clamp(Math.floor((LS.b1 - m.B[k]) / delta), 0, LS.rows - 1);
          const iv = filasS[j];
          const t = iv && iv.length ? masCercano(iv, (y0 + y1) / 2) : null;
          if (t) { y0 = Math.max(y0, t[0] - t[1]); y1 = Math.min(y1, t[0] + t[1]); }
        }
        if (y1 - y0 < 2 * delta) { const mm = (y0 + y1) / 2; y0 = mm - delta; y1 = mm + delta; }
        yc[k] = (y0 + y1) / 2;
        // sección anatómica: donde el brazo se superpone al tronco de perfil, los bordes
        // pueden ser del tronco; el brazo (no la mano) es casi redondo
        const [rMin, rMax] = bandaSeccion(m.s[k]);
        b[k] = clamp((y1 - y0) / 2, rMin * a[k], rMax * a[k]);
      }
      // sobre la axila el brazo se funde con el tronco también de perfil: sus bordes no son
      // fiables; del hombro a la axila se pasa de una sección redonda centrada en el hueso
      // del perfil (o en el tronco) a la medida de la foto
      if (kAx > 0) {
        for (let k = 0; k < kAx; k++) {
          const t = k / kAx, w = t * t * (3 - 2 * t);
          let yh = yc[k];
          if (perfilBrazo && perfilBrazo.yHueso) yh = perfilBrazo.yHueso(m.s[k]);
          yc[k] = (1 - w) * yh + w * yc[k];
          b[k] = (1 - w) * a[k] + w * b[k];
        }
      }
      if (perfilBrazo) {
        let n = 0;
        for (let k = 0; k < Kt; k++) if (perfilBrazo.ok[k]) n++;
        if (n > Kt * 0.5) fuenteProf = 'perfil';
        if (perfilBrazo.quitar && MS) perfilBrazo.quitar(MS, m.s[kAx]);
      }

      // --- el tronco pierde el brazo desde la axila; mapa para consultar el tubo ---
      const interiorPos = ladoInt === POS;
      let pasoMedio = 0;
      for (let k = 1; k < Kt; k++) pasoMedio += Math.hypot(m.A[k] - m.A[k - 1], m.B[k] - m.B[k - 1]);
      pasoMedio /= Math.max(1, Kt - 1);
      const nTrans = Math.min(kAx, Math.round(1.2 * 2 * a[kAx] / Math.max(pasoMedio, 1e-9)));
      const mapa = new Int32Array(LF.cols * LF.rows);
      for (let k = 0; k < Kt; k++) {
        const t0 = k === 0 ? -(a[k] + margen) : -delta;
        const t1 = k === Kt - 1 ? a[k] + margen : delta;
        estampar(LF, null, m, k, LO[k] - margen, HI[k] + margen, t0, t1, 0, mapa);
        if (k >= kAx) {
          const padLo = NEG[k] != null ? 1.5 * delta : 0, padHi = POS[k] != null ? 1.5 * delta : 0;
          estampar(LF, MF, m, k, LO[k] - padLo, HI[k] + padHi, -0.5 * delta, k === Kt - 1 ? a[k] + 2 * delta : 0.5 * delta, 0, null);
        } else if (k >= kAx - nTrans) {
          // transición sobre la axila: el tronco suelta el brazo poco a poco, desde fuera hacia dentro,
          // para que su anchura no dé un escalón (el hombro real es continuo)
          const f = (k - (kAx - nTrans) + 1) / (nTrans + 1);
          const ancho = f * (HI[k] - LO[k]);
          if (interiorPos) estampar(LF, MF, m, k, LO[k] - (NEG[k] != null ? 1.5 * delta : 0), LO[k] + ancho, -0.5 * delta, 0.5 * delta, 0, null);
          else estampar(LF, MF, m, k, HI[k] - ancho, HI[k] + (POS[k] != null ? 1.5 * delta : 0), -0.5 * delta, 0.5 * delta, 0, null);
        }
      }
      tubos.push({ nombre, K: Kt, A: m.A, B: m.B, TA: m.TA, TB: m.TB, NA: m.NA, NB: m.NB, c, a, yc, b, mapa });
      let anchoMedio = 0;
      for (let k = 0; k < Kt; k++) anchoMedio += 2 * a[k];
      info.brazos[nombre] = {
        usado: true, pegadoAlCuerpo: pegado, tramoConCostura: conCostura / Math.max(1, Kt - kAx),
        anchoMedio: anchoMedio / Kt, profundidad: fuenteProf,
      };
    }

    info.piernas = separarPiernas(fr, LF, MF, V, anchoHombros, delta);

    const cols = LF.cols;
    function phi(x, y, z) {
      let mejor = INF;
      const i = Math.floor((x - LF.a0) / delta), j = Math.floor((LF.b1 - z) / delta);
      if (i < 0 || j < 0 || i >= cols || j >= LF.rows) return mejor;
      for (const t of tubos) {
        const k0 = t.mapa[j * cols + i] - 1;
        if (k0 < 0) continue;
        let k = k0, md = INF;
        for (let q = Math.max(0, k0 - 8); q <= Math.min(t.K - 1, k0 + 8); q++) {
          const d = (x - t.A[q]) ** 2 + (z - t.B[q]) ** 2;
          if (d < md) { md = d; k = q; }
        }
        const dx = x - t.A[k], dz = z - t.B[k];
        const ax = dx * t.TA[k] + dz * t.TB[k];
        const u = dx * t.NA[k] + dz * t.NB[k];
        const a = t.a[k], b = t.b[k];
        const pu = Math.abs(u - t.c[k]) / a, py = Math.abs(y - t.yc[k]) / b;
        const fuera = k === 0 && ax < 0 ? -ax : k === t.K - 1 && ax > 0 ? ax : 0;
        let f;
        if (fuera > 0) {
          // extremos redondeados: la punta de la mano entera; en el hombro, corto,
          // porque sobre la articulación el hombro ya lo forma el tronco
          const pe = k === 0 && ax < 0 ? fuera / (0.45 * a) : fuera / a;
          f = (Math.sqrt(pu * pu + py * py + pe * pe) - 1) * Math.min(a, b);
        } else f = phiSuperelipse(pu, py, a, b, 2);
        if (f < mejor) mejor = f;
      }
      return mejor;
    }
    return { MF, MS, phi: tubos.length ? phi : null, info };
  }

  /**
   * Proporción profundidad / ancho admisible en cada punto del brazo
   * (s: 0 hombro, 1 codo, 2 muñeca, 3 punta de la mano). El brazo es casi
   * redondo; el antebrazo depende de cómo mire la palma; la mano es plana.
   */
  function bandaSeccion(s) {
    const tramo = (s0, s1, A, B) => { const t = clamp((s - s0) / (s1 - s0), 0, 1); return [A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])]; };
    if (s < 1.2) return tramo(0.8, 1.2, [0.85, 1.2], [0.6, 1.7]);
    return tramo(1.8, 2.2, [0.6, 1.7], [0.2, 5]);
  }

  /**
   * El brazo visto de perfil: con el esqueleto del perfil, busca su borde
   * delantero y trasero (silueta o costura con el tronco) y da su profundidad.
   */
  function brazoDePerfil(nombre, perfiles, V, LS, mf, aF, delta) {
    const propio = nombre === 'brazoDer' ? 'derecha' : 'izquierda';
    const vista = perfiles[propio] ? propio : perfiles[propio === 'derecha' ? 'izquierda' : 'derecha'] ? (propio === 'derecha' ? 'izquierda' : 'derecha') : null;
    if (!vista || !V[vista]) return null;
    const e = perfiles[vista];
    // de perfil la IA a veces confunde los lados: se toma la cadena más visible
    const cadena = lado => ['hombro', 'codo', 'muneca'].map(k => e[k + lado]);
    const vis = c => (c.every(Boolean) ? c.reduce((s, p) => s + p[2], 0) : -1);
    const cI = cadena('Izq'), cD = cadena('Der');
    const elegida = vis(cI) >= vis(cD) ? cI : cD;
    if (vis(elegida) < 0) return null;
    const ladoM = elegida === cI ? 'Izq' : 'Der';
    const manoP = e['mano' + ladoM];
    const pts = elegida.map(p => [p[0], p[1]]);
    pts.push(manoP ? [manoP[0], manoP[1]] : [pts[2][0] + 0.75 * (pts[2][0] - pts[1][0]), pts[2][1] + 0.75 * (pts[2][1] - pts[1][1])]);
    const yHueso = s => porParametro(pts.map(p => p[0]), clamp(s, 0, 3));
    // solo si el brazo va sobre todo en vertical (de lado se ve a lo largo)
    const vertical = [0, 1, 2].map(i => {
      const dz = Math.abs(pts[i + 1][1] - pts[i][1]), l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      return l > 0 && dz >= 0.8 * l;
    });
    const muesP = muestrearCadena(pts, delta);
    // ancho previo de perfil = ancho de frente en el mismo punto del brazo (sección redonda)
    const anchoEn = s => {
      let k = 0;
      while (k + 1 < mf.K && mf.s[k + 1] <= s) k++;
      return 2 * aF[k];
    };
    const W0 = Array.from(muesP.s, anchoEn);
    const radio = W0.map(w => w / 2);
    // la sección redonda es solo una guía: de perfil mandan los bordes de la foto
    const r = bordesExtremidad(LS, muesP, radio, [vista], V, W0, { limite: 1.5, sigmaRel: 1, dmaxRel: 3.5, dmaxPrevio: 3.5, pesoBorde: 2.5 });
    const ok = new Uint8Array(mf.K), y0 = new Float64Array(mf.K), y1 = new Float64Array(mf.K);
    let q = 0;
    for (let k = 0; k < mf.K; k++) {
      const s = mf.s[k];
      while (q + 1 < muesP.K && muesP.s[q + 1] <= s) q++;
      const seg = Math.min(2, Math.floor(s));
      if (!vertical[seg] || !r.valida[q]) continue;
      const ya = muesP.A[q] + muesP.NA[q] * r.lo[q], yb = muesP.A[q] + muesP.NA[q] * r.hi[q];
      y0[k] = Math.min(ya, yb); y1[k] = Math.max(ya, yb); ok[k] = 1;
    }
    // donde el brazo asoma por delante o por detrás del tronco, ese trozo no es tronco
    const quitar = (MS, sAx) => {
      for (let k = 0; k < muesP.K; k++) {
        if (muesP.s[k] < sAx || !r.valida[k] || (r.pos[k] == null && r.neg[k] == null)) continue;
        const seg = Math.min(2, Math.floor(muesP.s[k]));
        if (!vertical[seg]) continue;
        const pasoU = delta * 0.5;
        const ini = r.lo[k] - (r.neg[k] != null ? 1.5 * delta : 0), fin = r.hi[k] + (r.pos[k] != null ? 1.5 * delta : 0);
        for (let u = ini; u <= fin; u += pasoU) {
          for (const t of [-0.5 * delta, 0, 0.5 * delta]) {
            const a = muesP.A[k] + muesP.NA[k] * u + muesP.TA[k] * t, b = muesP.B[k] + muesP.NB[k] * u + muesP.TB[k] * t;
            const i = Math.floor((a - LS.a0) / delta), j = Math.floor((LS.b1 - b) / delta);
            if (i >= 0 && j >= 0 && i < LS.cols && j < LS.rows) MS[j * LS.cols + i] = 0;
          }
        }
      }
    };
    return { ok, y0, y1, yHueso, quitar };
  }

  /**
   * Piernas juntas: corta el tronco por la costura entre las dos piernas (de la
   * entrepierna hacia abajo), buscada en los bordes de la imagen.
   */
  function separarPiernas(fr, LF, MF, V, anchoHombros, delta) {
    const I = CADENAS.piernaIzq.map(k => fr[k]), D = CADENAS.piernaDer.map(k => fr[k]);
    if (I.some(p => !p) || D.some(p => !p)) return { usado: false, motivo: 'faltan articulaciones' };
    // de pie: cadera sobre rodilla sobre tobillo
    for (const c of [I, D]) if (!(c[0][1] > c[1][1] && c[1][1] > c[2][1])) return { usado: false, motivo: 'piernas no verticales' };
    const xEn = (c, z) => {
      if (z >= c[0][1]) return c[0][0];
      if (z >= c[1][1]) return c[1][0] + (c[0][0] - c[1][0]) * (z - c[1][1]) / (c[0][1] - c[1][1]);
      if (z >= c[2][1]) return c[2][0] + (c[1][0] - c[2][0]) * (z - c[2][1]) / (c[1][1] - c[2][1]);
      return c[2][0];
    };
    const rEn = (c, z) => {
      const s = z >= c[1][1] ? 1 - (z - c[1][1]) / (c[0][1] - c[1][1]) : 1 + (c[1][1] - z) / (c[1][1] - c[2][1]);
      return porParametro(RADIO_TIPICO.pierna, clamp(s, 0, 2)) * anchoHombros;
    };
    const fem = (Math.hypot(I[0][0] - I[1][0], I[0][1] - I[1][1]) + Math.hypot(D[0][0] - D[1][0], D[0][1] - D[1][1])) / 2;
    const zEntre = Math.min(I[0][1], D[0][1]) - 0.22 * fem;
    const L = { ...LF, M: MF };
    const filas = [];
    for (let j = 0; j < LF.rows; j++) {
      const z = LF.b1 - (j + 0.5) * delta;
      if (z > zEntre) continue;
      const xi = xEn(I, z), xd = xEn(D, z);
      if (xi - xd < 4 * delta) continue;
      const iv = intervalosFila(L, j);
      let cual = -1;
      for (let k = 0; k < iv.length; k += 2) if (iv[k] <= xd && iv[k + 1] >= xi) { cual = k; break; }
      if (cual < 0) continue; // ya hay hueco entre las piernas
      const ri = rEn(I, z), rd = rEn(D, z);
      const ancho = iv[cual + 1] - iv[cual];
      if (ancho > 1.6 * (xi - xd + ri + rd)) continue; // falda, abrigo: no son dos piernas
      // mitad: punto medio entre huesos; mitad: bordes interiores según el ancho típico de cada pierna
      const previo = 0.25 * (xi + xd) + 0.25 * ((iv[cual + 1] - 2 * ri) + (iv[cual] + 2 * rd));
      filas.push({ j, z, lo: xd + 0.3 * rd, hi: xi - 0.3 * ri, previo, sigma: 0.25 * (xi - xd) });
    }
    if (!filas.length) return { usado: true, filasCortadas: 0 };
    // programación dinámica a lo largo de las filas (por tramos consecutivos)
    let cortadas = 0, i = 0;
    while (i < filas.length) {
      let f = i;
      while (f + 1 < filas.length && filas[f + 1].j === filas[f].j + 1) f++;
      const tramo = filas.slice(i, f + 1);
      const base = Math.min(...tramo.map(t => t.lo));
      const fijo = tramo.map(() => null);
      const previo = tramo.map(t => t.previo - base);
      const sigma = tramo.map(t => t.sigma);
      const dmin = tramo.map(t => t.lo - base);
      const dmax = tramo.map(t => t.hi - base);
      const d = costuraDP(tramo.length, fijo, previo, sigma,
        (k, dd) => bordeImagen(V, FRONTALES, base + dd, tramo[k].z, 1, 0),
        (k, dd) => base + dd >= tramo[k].lo && base + dd <= tramo[k].hi && enLienzo(LF, MF, base + dd, tramo[k].z) >= 0.5,
        delta, dmin, dmax);
      for (let k = 0; k < tramo.length; k++) {
        const x = base + d[k];
        const col = Math.floor((x - LF.a0) / delta);
        if (col >= 0 && col < LF.cols) { MF[tramo[k].j * LF.cols + col] = 0; cortadas++; }
      }
      i = f + 1;
    }
    return { usado: true, filasCortadas: cortadas, entrepierna: zEntre };
  }

  /**
   * Construye el campo φ(x,y,z) (negativo dentro) a partir de las vistas medidas.
   */
  function crearCampo(V, geo, op) {
    const { W, D, delta, margen } = geo;
    let n = op.exponente ?? 2;
    const ratio = op.ratioProfundidad ?? 1;
    const modo = op.combinar || 'promedio';
    const extF = { a0: -W / 2 - margen, a1: W / 2 + margen, b0: -margen, b1: 1 + margen };
    const extS = { a0: -D / 2 - margen, a1: D / 2 + margen, b0: -margen, b1: 1 + margen };
    const extT = { a0: -W / 2 - margen, a1: W / 2 + margen, b0: -D / 2 - margen, b1: D / 2 + margen };
    const LF = lienzo(V, FRONTALES, extF, delta, modo);
    const hayLat = LATERALES.some(k => V[k]);
    const LS = hayLat ? lienzo(V, LATERALES, extS, delta, modo) : null;
    const LT = V.arriba ? lienzo(V, ['arriba'], extT, delta, modo) : null;
    LF.sd = distanciaFirmada(LF.M, LF.cols, LF.rows, delta);
    if (LS) LS.sd = distanciaFirmada(LS.M, LS.cols, LS.rows, delta);
    if (LT) LT.sd = distanciaFirmada(LT.M, LT.cols, LT.rows, delta);
    const filasS = [];
    if (LS) for (let j = 0; j < LS.rows; j++) filasS.push(intervalosFila(LS, j));
    // Figura humana: el tronco sin los brazos (que van como tubos) y con las piernas separadas
    const cuerpo = op.esqueleto ? prepararCuerpo(V, LF, LS, filasS, op.esqueleto, delta, geo.h) : null;
    const LFc = cuerpo && cuerpo.MF ? { ...LF, M: cuerpo.MF } : LF;
    const LSc = cuerpo && cuerpo.MS ? { ...LS, M: cuerpo.MS } : LS;
    const filasF = [], filasSc = [];
    for (let j = 0; j < LF.rows; j++) filasF.push(intervalosFila(LFc, j));
    if (LS) for (let j = 0; j < LS.rows; j++) filasSc.push(LSc === LS ? filasS[j] : intervalosFila(LSc, j));
    const sdTronco = LFc === LF ? LF.sd : distanciaFirmada(LFc.M, LF.cols, LF.rows, delta);
    const phiBrazos = cuerpo && cuerpo.phi;
    const colsT = LT ? new Array(LT.cols) : null;
    const colTop = i => colsT[i] || (colsT[i] = intervalosColumna(LT, i));

    const sdF = (x, z) => bilinealBorde(LF.sd, LF.cols, LF.rows, (x - LF.a0) / delta, (LF.b1 - z) / delta);
    const sdS = (y, z) => bilinealBorde(LS.sd, LS.cols, LS.rows, (y - LS.a0) / delta, (LS.b1 - z) / delta);
    const sdT = (x, y) => bilinealBorde(LT.sd, LT.cols, LT.rows, (x - LT.a0) / delta, (LT.b1 - y) / delta);

    // φ "redondo" en la fila j del lienzo (ambos lienzos comparten filas: mismo b1 y delta)
    // semiancho del intervalo frontal más ancho de cada fila (cuerpo principal)
    const anchoPrincipal = filasF.map(iv => { let m = 0; for (let k = 0; k < iv.length; k += 2) m = Math.max(m, (iv[k + 1] - iv[k]) / 2); return m; });
    const secundarias = op.piezasSecundarias !== false;

    function phiFila(j, x, y) {
      const zj = LF.b1 - (j + 0.5) * delta;
      const iv = filasF[j];
      if (!iv || !iv.length) return bilinealBorde(sdTronco, LF.cols, LF.rows, (x - LF.a0) / delta, j + 0.5);
      const f = masCercano(iv, x);
      const pf = Math.abs(x - f[0]) / f[1];
      let s;
      if (LS) {
        const ivs = filasSc[j];
        if (!ivs || !ivs.length) return sdS(y, zj);
        s = masCercano(ivs, y);
        // Pieza secundaria (brazo, aleta, asa): desde el perfil suele quedar tapada
        // por el cuerpo, así que su profundidad real no se ve. El cuerpo principal
        // ya cubre todo el perfil (la silueta lateral sigue exacta); a la pieza se le
        // da la profundidad que muestra la vista de arriba o, sin ella, una sección
        // redondeada en proporción a su ancho.
        if (secundarias && f[1] < 0.6 * anchoPrincipal[j]) {
          if (LT) {
            const ic = clamp(Math.floor((f[0] - LT.a0) / delta), 0, LT.cols - 1);
            const ivt = colTop(ic);
            const t = ivt.length ? masCercano(ivt, s[0]) : null;
            if (t) {
              const lo = Math.max(s[0] - s[1], t[0] - t[1]), hi = Math.min(s[0] + s[1], t[0] + t[1]);
              if (hi > lo) s = [(lo + hi) / 2, (hi - lo) / 2];
            }
          } else if (s[1] > 1.25 * f[1]) s = [s[0], 1.25 * f[1]];
        }
      } else if (LT) {
        const ic = clamp(Math.floor((f[0] - LT.a0) / delta), 0, LT.cols - 1);
        const ivt = colTop(ic);
        s = ivt.length ? masCercano(ivt, y) : [0, ratio * f[1]];
      } else {
        s = [0, ratio * f[1]];
      }
      const ps = Math.abs(y - s[0]) / s[1];
      return phiSuperelipse(pf, ps, f[1], s[1], n);
    }

    function phi(x, y, z, corte = INF) {
      let s0 = sdF(x, z);
      if (LS) { const b = sdS(y, z); if (b > s0) s0 = b; }
      if (LT) { const c = sdT(x, y); if (c > s0) s0 = c; }
      if (s0 > corte) return s0; // claramente fuera: no hace falta el detalle
      const jf = (LF.b1 - z) / delta - 0.5;
      let j0 = Math.floor(jf);
      let t = jf - j0;
      if (j0 < 0) { j0 = 0; t = 0; }
      if (j0 >= LF.rows - 1) { j0 = LF.rows - 2; t = 1; }
      let v = phiFila(j0, x, y) * (1 - t) + phiFila(j0 + 1, x, y) * t;
      if (phiBrazos) { const b = phiBrazos(x, y, z); if (b < v) v = b; }
      return v > s0 ? v : s0;
    }

    /**
     * Elige el exponente de la sección que mejor explica la vista de arriba:
     * proyecta hacia arriba las secciones de cada candidato y compara la huella
     * con la silueta superior (IoU). Necesita perfiles y vista de arriba.
     */
    function ajustarExponente(candidatos) {
      if (!LT || !LS) return null;
      const f = Math.max(1, Math.ceil(Math.max(LT.cols, LT.rows) / 160));
      const gw = Math.ceil(LT.cols / f), gh = Math.ceil(LT.rows / f), fd = f * delta;
      const ref = new Uint8Array(gw * gh);
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
        const pi = Math.min(LT.cols - 1, Math.floor(i * f + f / 2)), pj = Math.min(LT.rows - 1, Math.floor(j * f + f / 2));
        ref[j * gw + i] = LT.M[pj * LT.cols + pi] >= 0.5 ? 1 : 0;
      }
      const paso = Math.max(1, Math.floor(LF.rows / 220));
      const huella = new Uint8Array(gw * gh);
      let R = 0;
      for (let k = 0; k < ref.length; k++) R += ref[k];
      const stats = [];
      for (const cand of candidatos) {
        huella.fill(0);
        for (let j = 0; j < LF.rows; j += paso) {
          const F = filasF[j], S = filasSc[j];
          if (!F.length || !S.length) continue;
          // solo el cuerpo principal (intervalo más ancho de cada vista): las piezas
          // sueltas (brazos, aletas) son ambiguas desde el perfil y meterían ruido
          const masAncho = iv => { let k = 0; for (let q = 2; q < iv.length; q += 2) if (iv[q + 1] - iv[q] > iv[k + 1] - iv[k]) k = q; return k; };
          const a = masAncho(F), b = masAncho(S);
          const c = (F[a] + F[a + 1]) / 2, ra = Math.max((F[a + 1] - F[a]) / 2, 1e-9);
          const d = (S[b] + S[b + 1]) / 2, rb = Math.max((S[b + 1] - S[b]) / 2, 1e-9);
          const i0 = Math.max(0, Math.ceil((c - ra - LT.a0) / fd - 0.5)), i1 = Math.min(gw - 1, Math.floor((c + ra - LT.a0) / fd - 0.5));
          const j0 = Math.max(0, Math.ceil((LT.b1 - (d + rb)) / fd - 0.5)), j1 = Math.min(gh - 1, Math.floor((LT.b1 - (d - rb)) / fd - 0.5));
          for (let jj = j0; jj <= j1; jj++) {
            const py = Math.abs(LT.b1 - (jj + 0.5) * fd - d) / rb;
            const pyn = cand === Infinity ? 0 : Math.pow(py, cand);
            for (let ii = i0; ii <= i1; ii++) {
              if (huella[jj * gw + ii]) continue;
              const px = Math.abs(LT.a0 + (ii + 0.5) * fd - c) / ra;
              if (cand === Infinity ? (px <= 1 && py <= 1) : Math.pow(px, cand) + pyn <= 1) huella[jj * gw + ii] = 1;
            }
          }
        }
        let inter = 0, pred = 0;
        for (let k = 0; k < ref.length; k++) { if (huella[k]) { pred++; if (ref[k]) inter++; } }
        stats.push({ n: cand, falta: R - inter, sobra: pred - inter });
        if (typeof process !== 'undefined' && process.env && process.env.DEPURAR) console.log('exponente', cand, 'falta', R - inter, 'sobra', pred - inter);
      }
      // Se sube la «cuadratura» mientras cada paso cubra al menos la mitad de lo
      // que derrama fuera de la vista de arriba (círculo → se para en 2; cuadrado → caja).
      stats.sort((p, q) => p.n - q.n);
      let k = 0;
      while (k + 1 < stats.length) {
        const gana = stats[k].falta - stats[k + 1].falta;
        const pierde = stats[k + 1].sobra - stats[k].sobra;
        if (gana < 0.5 * pierde || (gana <= R * 0.002 && pierde > R * 0.002)) break;
        k++;
      }
      return { n: stats[k].n, detalle: stats };
    }

    return { phi, LF, LS, LT, extF, extS, extT, ajustarExponente, setExponente: v => { n = v; }, cuerpo: cuerpo ? cuerpo.info : null };
  }

  /* ------------------------------------------------------------------ */
  /* Surface Nets por capas (memoria O(nx·ny))                           */
  /* ------------------------------------------------------------------ */

  // Aristas de un cubo: pares de esquinas (bit0 = x, bit1 = y, bit2 = z).
  // 0-3 en X, 4-7 en Y, 8-11 en Z (índice = base + bits de los otros dos ejes).
  const ARISTAS = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

  /**
   * Para cada una de las 256 configuraciones de signos, agrupa las aristas
   * cortadas en componentes de superficie (una celda puede contener varias
   * láminas). En caras ambiguas se separan siempre las esquinas interiores, de
   * forma idéntica para las dos celdas que comparten la cara: así la malla sale
   * cerrada y sin aristas compartidas por más de dos triángulos.
   */
  const TABLA_COMP = (() => {
    const caras = [];
    for (let eje = 0; eje < 3; eje++) for (let lado = 0; lado < 2; lado++) {
      const [a, b] = [0, 1, 2].filter(e => e !== eje);
      const base = lado << eje;
      const ciclo = [base, base | (1 << a), base | (1 << a) | (1 << b), base | (1 << b)];
      const aristas = ciclo.map((c, i) => {
        const d = ciclo[(i + 1) % 4];
        return ARISTAS.findIndex(([p, q]) => (p === c && q === d) || (p === d && q === c));
      });
      caras.push({ ciclo, aristas });
    }
    const comp = new Int8Array(256 * 12).fill(-1);
    const ncomp = new Uint8Array(256);
    for (let m = 0; m < 256; m++) {
      const dentro = c => (m >> c) & 1;
      const padre = [...Array(12).keys()];
      const raiz = x => { while (padre[x] !== x) x = padre[x] = padre[padre[x]]; return x; };
      const unir = (x, y) => { padre[raiz(x)] = raiz(y); };
      const cortada = ARISTAS.map(([p, q]) => dentro(p) !== dentro(q));
      for (const { ciclo, aristas } of caras) {
        const cs = aristas.filter(e => cortada[e]);
        if (cs.length === 2) unir(cs[0], cs[1]);
        else if (cs.length === 4) {
          // ambigua: une las dos aristas que rodean cada esquina interior
          for (let i = 0; i < 4; i++) if (dentro(ciclo[i])) unir(aristas[(i + 3) % 4], aristas[i]);
        }
      }
      const ids = new Map();
      for (let e = 0; e < 12; e++) {
        if (!cortada[e]) continue;
        const r = raiz(e);
        if (!ids.has(r)) ids.set(r, ids.size);
        comp[m * 12 + e] = ids.get(r);
      }
      ncomp[m] = ids.size;
    }
    return { comp, ncomp };
  })();

  /**
   * Surface Nets por capas (memoria O(nx·ny)), con un vértice por componente
   * de superficie dentro de cada celda.
   */
  function superficieNets(nx, ny, nz, evalCapa, origen, h, progreso) {
    const [ox, oy, oz] = origen;
    const { comp, ncomp } = TABLA_COMP;
    const capas = [new Float32Array(nx * ny), new Float32Array(nx * ny)];
    const cx = nx - 1, cy = ny - 1;
    const base = [new Int32Array(cx * cy), new Int32Array(cx * cy)];
    const conf = [new Uint8Array(cx * cy), new Uint8Array(cx * cy)];
    let pos = new Float32Array(3 * 65536), nv = 0;
    let tri = new Uint32Array(3 * 65536), nt = 0;
    const crecerPos = () => { const p = new Float32Array(pos.length * 2); p.set(pos); pos = p; };
    const crecerTri = () => { const t = new Uint32Array(tri.length * 2); t.set(tri); tri = t; };
    const quad = (a, b, c, d, invertir) => {
      if (invertir) { const t = b; b = d; d = t; }
      if (nt + 6 > tri.length) crecerTri();
      const d02 = (pos[3 * a] - pos[3 * c]) ** 2 + (pos[3 * a + 1] - pos[3 * c + 1]) ** 2 + (pos[3 * a + 2] - pos[3 * c + 2]) ** 2;
      const d13 = (pos[3 * b] - pos[3 * d]) ** 2 + (pos[3 * b + 1] - pos[3 * d + 1]) ** 2 + (pos[3 * b + 2] - pos[3 * d + 2]) ** 2;
      if (d02 <= d13) { tri[nt++] = a; tri[nt++] = b; tri[nt++] = c; tri[nt++] = a; tri[nt++] = c; tri[nt++] = d; }
      else { tri[nt++] = a; tri[nt++] = b; tri[nt++] = d; tri[nt++] = b; tri[nt++] = c; tri[nt++] = d; }
    };
    const val = new Float64Array(8);
    const acc = new Float64Array(16);
    evalCapa(0, capas[0]);
    for (let k = 0; k < nz - 1; k++) {
      const A = capas[k & 1], B = capas[(k + 1) & 1];
      evalCapa(k + 1, B);
      const I = base[k & 1], Ip = base[(k + 1) & 1];
      const C = conf[k & 1], Cp = conf[(k + 1) & 1];
      for (let j = 0; j < cy; j++) {
        for (let i = 0; i < cx; i++) {
          const p = j * nx + i, q = j * cx + i;
          val[0] = A[p]; val[1] = A[p + 1]; val[2] = A[p + nx]; val[3] = A[p + nx + 1];
          val[4] = B[p]; val[5] = B[p + 1]; val[6] = B[p + nx]; val[7] = B[p + nx + 1];
          let m = 0;
          for (let c = 0; c < 8; c++) if (val[c] < 0) m |= 1 << c;
          C[q] = m;
          if (m === 0 || m === 255) { I[q] = -1; continue; }
          const nc = ncomp[m];
          acc.fill(0, 0, 4 * nc);
          for (let e = 0; e < 12; e++) {
            const g = comp[m * 12 + e];
            if (g < 0) continue;
            const [e0, e1] = ARISTAS[e];
            const a = val[e0], b = val[e1];
            const t = a / (a - b);
            acc[4 * g] += (e0 & 1) + t * ((e1 & 1) - (e0 & 1));
            acc[4 * g + 1] += ((e0 >> 1) & 1) + t * (((e1 >> 1) & 1) - ((e0 >> 1) & 1));
            acc[4 * g + 2] += ((e0 >> 2) & 1) + t * (((e1 >> 2) & 1) - ((e0 >> 2) & 1));
            acc[4 * g + 3]++;
          }
          I[q] = nv;
          for (let g = 0; g < nc; g++) {
            if (3 * nv + 3 > pos.length) crecerPos();
            pos[3 * nv] = ox + (i + acc[4 * g] / acc[4 * g + 3]) * h;
            pos[3 * nv + 1] = oy + (j + acc[4 * g + 1] / acc[4 * g + 3]) * h;
            pos[3 * nv + 2] = oz + (k + acc[4 * g + 2] / acc[4 * g + 3]) * h;
            nv++;
          }
        }
      }
      // vértice de la celda q (capa con bases Ib y configuraciones Cb) para su arista local e
      const vtx = (Ib, Cb, q, e) => Ib[q] + comp[Cb[q] * 12 + e];
      // aristas en Z entre las capas k y k+1
      for (let j = 1; j < ny - 1; j++) {
        for (let i = 1; i < nx - 1; i++) {
          const p = j * nx + i;
          const a = A[p] < 0, b = B[p] < 0;
          if (a === b) continue;
          quad(vtx(I, C, (j - 1) * cx + i - 1, 11), vtx(I, C, (j - 1) * cx + i, 10), vtx(I, C, j * cx + i, 8), vtx(I, C, j * cx + i - 1, 9), !a);
        }
      }
      // aristas en X e Y dentro de la capa k (celdas de las capas k-1 y k)
      if (k > 0) {
        for (let j = 1; j < ny - 1; j++) {
          for (let i = 0; i < nx - 1; i++) {
            const p = j * nx + i;
            const a = A[p] < 0, b = A[p + 1] < 0;
            if (a === b) continue;
            quad(vtx(Ip, Cp, (j - 1) * cx + i, 3), vtx(Ip, Cp, j * cx + i, 2), vtx(I, C, j * cx + i, 0), vtx(I, C, (j - 1) * cx + i, 1), !a);
          }
        }
        for (let j = 0; j < ny - 1; j++) {
          for (let i = 1; i < nx - 1; i++) {
            const p = j * nx + i;
            const a = A[p] < 0, b = A[p + nx] < 0;
            if (a === b) continue;
            quad(vtx(Ip, Cp, j * cx + i - 1, 7), vtx(I, C, j * cx + i - 1, 5), vtx(I, C, j * cx + i, 4), vtx(Ip, Cp, j * cx + i, 6), !a);
          }
        }
      }
      if (progreso && (k & 15) === 0) progreso(k / (nz - 1));
    }
    return { pos: pos.slice(0, 3 * nv), ind: tri.slice(0, nt) };
  }

  /* ------------------------------------------------------------------ */
  /* Utilidades de malla                                                 */
  /* ------------------------------------------------------------------ */

  /** Vecinos por aristas de triángulo (CSR). Cada arista interior aparece dos veces: pesos uniformes. */
  function vecindad(nv, ind) {
    const grado = new Uint32Array(nv + 1);
    for (let t = 0; t < ind.length; t += 3) {
      grado[ind[t]] += 2; grado[ind[t + 1]] += 2; grado[ind[t + 2]] += 2;
    }
    const ini = new Uint32Array(nv + 1);
    for (let i = 0; i < nv; i++) ini[i + 1] = ini[i] + grado[i];
    const lista = new Uint32Array(ini[nv]);
    const fill = ini.slice(0, nv);
    for (let t = 0; t < ind.length; t += 3) {
      const a = ind[t], b = ind[t + 1], c = ind[t + 2];
      lista[fill[a]++] = b; lista[fill[a]++] = c;
      lista[fill[b]++] = a; lista[fill[b]++] = c;
      lista[fill[c]++] = a; lista[fill[c]++] = b;
    }
    return { ini, lista };
  }

  function laplaciano(pos, vec, f) { taubin(pos, vec, 1, f, 0); }

  function taubin(pos, vec, iter, lambda = 0.5, mu = -0.53) {
    const nv = pos.length / 3;
    const tmp = new Float32Array(pos.length);
    const paso = f => {
      if (!f) return;
      for (let i = 0; i < nv; i++) {
        const a = vec.ini[i], b = vec.ini[i + 1];
        if (a === b) { tmp[3 * i] = pos[3 * i]; tmp[3 * i + 1] = pos[3 * i + 1]; tmp[3 * i + 2] = pos[3 * i + 2]; continue; }
        let sx = 0, sy = 0, sz = 0;
        for (let k = a; k < b; k++) { const q = vec.lista[k]; sx += pos[3 * q]; sy += pos[3 * q + 1]; sz += pos[3 * q + 2]; }
        const m = b - a;
        tmp[3 * i] = pos[3 * i] + f * (sx / m - pos[3 * i]);
        tmp[3 * i + 1] = pos[3 * i + 1] + f * (sy / m - pos[3 * i + 1]);
        tmp[3 * i + 2] = pos[3 * i + 2] + f * (sz / m - pos[3 * i + 2]);
      }
      pos.set(tmp);
    };
    for (let k = 0; k < iter; k++) { paso(lambda); paso(mu); }
  }

  /** Lleva cada vértice a la superficie φ=0 (pasos de Newton con gradiente numérico). */
  function proyectar(pos, phi, h, iter = 2) {
    const e = h * 0.25;
    const nv = pos.length / 3;
    for (let i = 0; i < nv; i++) {
      let x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
      for (let it = 0; it < iter; it++) {
        const f = phi(x, y, z);
        const gx = (phi(x + e, y, z) - f) / e;
        const gy = (phi(x, y + e, z) - f) / e;
        const gz = (phi(x, y, z + e) - f) / e;
        const g2 = gx * gx + gy * gy + gz * gz;
        if (g2 < 1e-12) break;
        let k = f / g2;
        const paso = Math.abs(k) * Math.sqrt(g2);
        if (paso > h) k *= h / paso;
        x -= k * gx; y -= k * gy; z -= k * gz;
        if (Math.abs(f) < h * 1e-3) break;
      }
      pos[3 * i] = x; pos[3 * i + 1] = y; pos[3 * i + 2] = z;
    }
  }

  function normales(pos, ind) {
    const nor = new Float32Array(pos.length);
    for (let t = 0; t < ind.length; t += 3) {
      const a = 3 * ind[t], b = 3 * ind[t + 1], c = 3 * ind[t + 2];
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const p of [a, b, c]) { nor[p] += nx; nor[p + 1] += ny; nor[p + 2] += nz; }
    }
    for (let i = 0; i < nor.length; i += 3) {
      const l = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1;
      nor[i] /= l; nor[i + 1] /= l; nor[i + 2] /= l;
    }
    return nor;
  }

  function volumen(pos, ind) {
    let v = 0;
    for (let t = 0; t < ind.length; t += 3) {
      const a = 3 * ind[t], b = 3 * ind[t + 1], c = 3 * ind[t + 2];
      v += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1])
        - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c])
        + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
    }
    return v / 6;
  }

  function cajaMalla(pos) {
    const mn = [INF, INF, INF], mx = [-INF, -INF, -INF];
    for (let i = 0; i < pos.length; i += 3) {
      for (let c = 0; c < 3; c++) { const v = pos[i + c]; if (v < mn[c]) mn[c] = v; if (v > mx[c]) mx[c] = v; }
    }
    return { min: mn, max: mx };
  }

  /** Une vértices repetidos y quita triángulos degenerados (para un STL limpio). */
  function quitarDegenerados(pos, ind) {
    const out = [];
    for (let t = 0; t < ind.length; t += 3) {
      const a = ind[t], b = ind[t + 1], c = ind[t + 2];
      if (a === b || b === c || a === c) continue;
      out.push(a, b, c);
    }
    return Uint32Array.from(out);
  }

  /* ------------------------------------------------------------------ */
  /* Rasterizado ortográfico (siluetas y visibilidad)                    */
  /* ------------------------------------------------------------------ */

  /**
   * Proyecta la malla en una vista: proy(x,y,z) → [u, v, profundidad] en píxeles
   * del lienzo (profundidad mayor = más cerca de la cámara). Llena una máscara
   * de silueta y, si se pide, un z-buffer.
   */
  function rasterizar(pos, ind, w, h, proy, conProf) {
    const nv = pos.length / 3;
    const P = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) {
      const r = proy(pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]);
      P[3 * i] = r[0]; P[3 * i + 1] = r[1]; P[3 * i + 2] = r[2];
    }
    const sil = new Uint8Array(w * h);
    const zb = conProf ? new Float32Array(w * h).fill(-INF) : null;
    for (let t = 0; t < ind.length; t += 3) {
      const a = 3 * ind[t], b = 3 * ind[t + 1], c = 3 * ind[t + 2];
      const ax = P[a], ay = P[a + 1], bx = P[b], by = P[b + 1], cx = P[c], cy = P[c + 1];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-12) continue;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let y = y0; y <= y1; y++) {
        const py = y + 0.5;
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          let w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
          let w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
          let w2 = 1 - w0 - w1;
          if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
          const q = y * w + x;
          sil[q] = 1;
          if (zb) {
            const z = w0 * P[a + 2] + w1 * P[b + 2] + w2 * P[c + 2];
            if (z > zb[q]) zb[q] = z;
          }
        }
      }
    }
    return { sil, zb, P };
  }

  /** Datos de proyección de cada vista hacia su lienzo canónico (en píxeles del lienzo). */
  function proyeccionVista(nombre, L) {
    const d = L.delta;
    const col = A => (A - L.a0) / d, fila = B => (L.b1 - B) / d;
    switch (nombre) {
      case 'frente': return { proy: (x, y, z) => [col(x), fila(z), -y], dir: [0, -1, 0] };
      case 'atras': return { proy: (x, y, z) => [col(x), fila(z), y], dir: [0, 1, 0] };
      case 'derecha': return { proy: (x, y, z) => [col(y), fila(z), -x], dir: [-1, 0, 0] };
      case 'izquierda': return { proy: (x, y, z) => [col(y), fila(z), x], dir: [1, 0, 0] };
      case 'arriba': return { proy: (x, y, z) => [col(x), fila(y), z], dir: [0, 0, 1] };
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  /* Textura: relleno de fondo, atlas y selección de vista por cara      */
  /* ------------------------------------------------------------------ */

  /** Rellena los píxeles sin objeto con colores vecinos (pirámide pull-push). */
  function rellenarFondo(rgb, w, h, valido) {
    const niveles = [];
    let cw = w, ch = h;
    let C = new Float32Array(w * h * 3), P = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (!valido[i]) continue;
      P[i] = 1; C[3 * i] = rgb[3 * i]; C[3 * i + 1] = rgb[3 * i + 1]; C[3 * i + 2] = rgb[3 * i + 2];
    }
    niveles.push({ C, P, w: cw, h: ch });
    while (cw > 1 || ch > 1) {
      const nw = Math.max(1, (cw + 1) >> 1), nh = Math.max(1, (ch + 1) >> 1);
      const NC = new Float32Array(nw * nh * 3), NP = new Float32Array(nw * nh);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = y * cw + x, o = (y >> 1) * nw + (x >> 1);
        if (!P[i]) continue;
        NP[o] += P[i]; NC[3 * o] += C[3 * i] * P[i]; NC[3 * o + 1] += C[3 * i + 1] * P[i]; NC[3 * o + 2] += C[3 * i + 2] * P[i];
      }
      for (let o = 0; o < nw * nh; o++) if (NP[o] > 0) { NC[3 * o] /= NP[o]; NC[3 * o + 1] /= NP[o]; NC[3 * o + 2] /= NP[o]; }
      C = NC; P = NP; cw = nw; ch = nh;
      niveles.push({ C, P, w: cw, h: ch });
    }
    for (let l = niveles.length - 2; l >= 0; l--) {
      const L = niveles[l], S = niveles[l + 1];
      for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
        const i = y * L.w + x;
        if (L.P[i] > 0) continue;
        const o = (y >> 1) * S.w + (x >> 1);
        L.C[3 * i] = S.C[3 * o]; L.C[3 * i + 1] = S.C[3 * o + 1]; L.C[3 * i + 2] = S.C[3 * o + 2]; L.P[i] = 1e-6;
      }
    }
    return niveles[0].C;
  }

  /** Recorte de la vista con el fondo rellenado (para que no haya halos en los bordes). */
  function recorteTextura(v) {
    const { img, mask, bbox } = v;
    const m = Math.round(0.04 * Math.max(bbox.ancho, bbox.alto)) + 6;
    const x0 = Math.max(0, bbox.x0 - m), y0 = Math.max(0, bbox.y0 - m);
    const x1 = Math.min(img.w, bbox.x1 + m), y1 = Math.min(img.h, bbox.y1 + m);
    const w = x1 - x0, h = y1 - y0;
    const rgb = new Float32Array(w * h * 3), valido = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const si = (y + y0) * img.w + (x + x0), di = y * w + x;
      rgb[3 * di] = img.data[4 * si]; rgb[3 * di + 1] = img.data[4 * si + 1]; rgb[3 * di + 2] = img.data[4 * si + 2];
      // erosión de 1 px: los píxeles del contorno suelen venir mezclados con el fondo
      let ok = mask[si];
      if (ok) {
        const gx = x + x0, gy = y + y0;
        if (gx <= 0 || gy <= 0 || gx >= img.w - 1 || gy >= img.h - 1 || !mask[si - 1] || !mask[si + 1] || !mask[si - img.w] || !mask[si + img.w]) ok = 0;
      }
      valido[di] = ok;
    }
    const lleno = rellenarFondo(rgb, w, h, valido);
    return { x0, y0, w, h, rgb: lleno };
  }

  /** Empaqueta los recortes en un atlas cuadrado (estantes) con escala común. */
  function empaquetar(recortes, S) {
    const pad = 4;
    const prueba = esc => {
      const orden = recortes.map((r, i) => i).sort((a, b) => recortes[b].h - recortes[a].h);
      let x = pad, y = pad, alto = 0;
      const pos = [];
      for (const i of orden) {
        const w = Math.ceil(recortes[i].w * esc), h = Math.ceil(recortes[i].h * esc);
        if (x + w + pad > S) { x = pad; y += alto + pad; alto = 0; }
        if (w + 2 * pad > S || y + h + pad > S) return null;
        pos[i] = { x, y, w, h };
        x += w + pad; alto = Math.max(alto, h);
      }
      return pos;
    };
    let lo = 0.01, hi = 1, mejor = prueba(lo);
    for (let k = 0; k < 24; k++) {
      const m = (lo + hi) / 2;
      const p = prueba(m);
      if (p) { lo = m; mejor = p; } else hi = m;
    }
    const pFinal = prueba(lo) || mejor;
    return { esc: lo, pos: pFinal };
  }

  function construirAtlas(recortes, S) {
    const { esc, pos } = empaquetar(recortes, S);
    const data = new Uint8ClampedArray(S * S * 4);
    for (let i = 0; i < S * S; i++) { data[4 * i] = 128; data[4 * i + 1] = 128; data[4 * i + 2] = 128; data[4 * i + 3] = 255; }
    recortes.forEach((r, k) => {
      const p = pos[k];
      for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
        let R = 0, G = 0, B = 0;
        for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) {
          const u = clamp((x + 0.25 + 0.5 * sx) / esc - 0.5, 0, r.w - 1), v = clamp((y + 0.25 + 0.5 * sy) / esc - 0.5, 0, r.h - 1);
          const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(x0 + 1, r.w - 1), y1 = Math.min(y0 + 1, r.h - 1);
          const tx = u - x0, ty = v - y0;
          for (let c = 0; c < 3; c++) {
            const val = (r.rgb[3 * (y0 * r.w + x0) + c] * (1 - tx) + r.rgb[3 * (y0 * r.w + x1) + c] * tx) * (1 - ty)
              + (r.rgb[3 * (y1 * r.w + x0) + c] * (1 - tx) + r.rgb[3 * (y1 * r.w + x1) + c] * tx) * ty;
            if (c === 0) R += val; else if (c === 1) G += val; else B += val;
          }
        }
        const o = ((p.y + y) * S + (p.x + x)) * 4;
        data[o] = R / 4; data[o + 1] = G / 4; data[o + 2] = B / 4;
      }
    });
    return { S, data, esc, pos };
  }

  /**
   * Asigna a cada cara la vista que mejor la ve (orientada y visible), suaviza
   * las etiquetas, construye el atlas y duplica vértices por vista para las UV.
   */
  function texturizar(pos, ind, V, lienzos, h, op, progreso) {
    const nombres = NOMBRES.filter(n => V[n]);
    const nt = ind.length / 3;
    // normales de cara
    const fn = new Float32Array(nt * 3);
    const cen = new Float32Array(nt * 3);
    for (let t = 0; t < nt; t++) {
      const a = 3 * ind[3 * t], b = 3 * ind[3 * t + 1], c = 3 * ind[3 * t + 2];
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      fn[3 * t] = nx / l; fn[3 * t + 1] = ny / l; fn[3 * t + 2] = nz / l;
      cen[3 * t] = (pos[a] + pos[b] + pos[c]) / 3; cen[3 * t + 1] = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3; cen[3 * t + 2] = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
    }
    // puntuación por vista: orientación × visibilidad
    const punt = nombres.map(() => new Float32Array(nt));
    nombres.forEach((n, vi) => {
      const L = lienzos[n];
      const pv = proyeccionVista(n, L);
      // z-buffer a resolución moderada
      const f = Math.max(1, Math.floor((h * 0.5) / L.delta));
      const w = Math.ceil(L.cols / f), hh = Math.ceil(L.rows / f);
      const proy = (x, y, z) => { const r = pv.proy(x, y, z); return [r[0] / f, r[1] / f, r[2]]; };
      const { zb } = rasterizar(pos, ind, w, hh, proy, true);
      const eps = 2.5 * h;
      for (let t = 0; t < nt; t++) {
        const d = fn[3 * t] * pv.dir[0] + fn[3 * t + 1] * pv.dir[1] + fn[3 * t + 2] * pv.dir[2];
        if (d <= 0) { punt[vi][t] = d; continue; }
        const r = proy(cen[3 * t], cen[3 * t + 1], cen[3 * t + 2]);
        const x = clamp(Math.floor(r[0]), 0, w - 1), y = clamp(Math.floor(r[1]), 0, hh - 1);
        const visible = r[2] >= zb[y * w + x] - eps;
        const peso = n === 'arriba' ? 0.75 : 1;
        punt[vi][t] = visible ? d * peso : d * 0.02 - 0.001;
      }
      if (progreso) progreso((vi + 1) / (nombres.length + 2));
    });
    const etiqueta = new Uint8Array(nt);
    for (let t = 0; t < nt; t++) {
      let mejor = 0, mv = -INF;
      for (let vi = 0; vi < nombres.length; vi++) if (punt[vi][t] > mv) { mv = punt[vi][t]; mejor = vi; }
      etiqueta[t] = mejor;
    }
    // vecinos de cara por aristas
    const mapaArista = new Map();
    const vecCara = new Int32Array(nt * 3).fill(-1);
    for (let t = 0; t < nt; t++) {
      for (let e = 0; e < 3; e++) {
        const a = ind[3 * t + e], b = ind[3 * t + (e + 1) % 3];
        const clave = a < b ? a * 4294967296 + b : b * 4294967296 + a;
        const otro = mapaArista.get(clave);
        if (otro === undefined) mapaArista.set(clave, t * 3 + e);
        else { vecCara[t * 3 + e] = Math.floor(otro / 3); vecCara[otro] = t; }
      }
    }
    for (let it = 0; it < 6; it++) {
      for (let t = 0; t < nt; t++) {
        const cuenta = {};
        for (let e = 0; e < 3; e++) { const q = vecCara[3 * t + e]; if (q >= 0) cuenta[etiqueta[q]] = (cuenta[etiqueta[q]] || 0) + 1; }
        for (const [l, c] of Object.entries(cuenta)) {
          const li = +l;
          if (c >= 2 && li !== etiqueta[t] && punt[li][t] > 0.2) { etiqueta[t] = li; break; }
        }
      }
    }
    // atlas
    const recortes = nombres.map(n => recorteTextura(V[n]));
    const atlas = construirAtlas(recortes, op.tamTextura || 2048);
    // duplicar vértices por (vértice, vista)
    const S = atlas.S;
    const clave = new Map();
    const nPos = [], nUV = [], nInd = new Uint32Array(ind.length);
    for (let t = 0; t < nt; t++) {
      const vi = etiqueta[t];
      const n = nombres[vi];
      const v = V[n], rc = recortes[vi], p = atlas.pos[vi];
      for (let e = 0; e < 3; e++) {
        const iv = ind[3 * t + e];
        const k = iv * 8 + vi;
        let ni = clave.get(k);
        if (ni === undefined) {
          ni = nPos.length / 3;
          clave.set(k, ni);
          const x = pos[3 * iv], y = pos[3 * iv + 1], z = pos[3 * iv + 2];
          nPos.push(x, y, z);
          let A, B;
          if (n === 'frente' || n === 'atras') { A = x; B = z; }
          else if (n === 'derecha' || n === 'izquierda') { A = y; B = z; }
          else { A = x; B = y; }
          const [u, vv] = v.mapa(A, B);
          const ua = ((u - rc.x0) * atlas.esc + p.x) / S;
          const va = ((vv - rc.y0) * atlas.esc + p.y) / S;
          nUV.push(clamp(ua, 0, 1), clamp(va, 0, 1));
        }
        nInd[3 * t + e] = ni;
      }
    }
    const usoVistas = {};
    nombres.forEach((n, vi) => { usoVistas[n] = 0; });
    for (let t = 0; t < nt; t++) usoVistas[nombres[etiqueta[t]]]++;
    for (const n of nombres) usoVistas[n] /= nt;
    return { pos: Float32Array.from(nPos), uv: Float32Array.from(nUV), ind: nInd, atlas, usoVistas };
  }

  /* ------------------------------------------------------------------ */
  /* Informe de fidelidad: silueta de la malla vs. cada imagen           */
  /* ------------------------------------------------------------------ */

  function fidelidad(pos, ind, V, lienzos) {
    const out = {};
    for (const n of NOMBRES) {
      if (!V[n]) continue;
      const L = lienzos[n];
      const ref = L.porVista[n];
      const pv = proyeccionVista(n, L);
      const { sil } = rasterizar(pos, ind, L.cols, L.rows, pv.proy, false);
      let inter = 0, union = 0;
      const refBin = new Uint8Array(ref.length);
      for (let i = 0; i < ref.length; i++) {
        const a = sil[i] === 1, b = ref[i] >= 0.5;
        refBin[i] = b ? 1 : 0;
        if (a && b) inter++; if (a || b) union++;
      }
      // error de contorno: distancia de cada píxel de borde de la malla al contorno de la imagen
      const sdRef = distanciaFirmada(refBin, L.cols, L.rows, 1);
      const errores = [];
      for (let j = 1; j < L.rows - 1; j++) for (let i = 1; i < L.cols - 1; i++) {
        const q = j * L.cols + i;
        if (!sil[q]) continue;
        if (sil[q - 1] && sil[q + 1] && sil[q - L.cols] && sil[q + L.cols]) continue;
        errores.push(Math.abs(sdRef[q]));
      }
      errores.sort((a, b) => a - b);
      // píxeles del lienzo → píxeles de la imagen original
      const aPx = V[n].s * L.delta;
      const media = errores.length ? errores.reduce((s, e) => s + e, 0) / errores.length : 0;
      const p95 = errores.length ? errores[Math.floor(errores.length * 0.95)] : 0;
      out[n] = { iou: union ? inter / union : 0, errorMedioPx: media * aPx, errorP95Px: p95 * aPx };
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Reconstrucción completa                                             */
  /* ------------------------------------------------------------------ */

  /**
   * entrada: { frente:{w,h,data}, atras, derecha, izquierda, arriba } (RGBA,
   *          ya volteadas según el usuario). Se requiere frente o atrás.
   * op: { resolucion, exponente, suavizado, tolerancia, huecos, combinar,
   *       ratioProfundidad, tamTextura, textura (bool) }
   */
  function reconstruir(entrada, op = {}, progreso = () => {}) {
    const t0 = Date.now();
    const tiempos = {};
    const avisos = [];
    progreso('Separando el objeto del fondo', 0.02);
    const an = analizar(entrada, { ...op, autoOrientar: false });
    const V = {};
    for (const [n, v] of Object.entries(an._interno)) {
      if (!v.bbox) { avisos.push(`No encontré el objeto en la vista «${n}»; se ignora.`); continue; }
      if (v.bbox.ancho < 8 || v.bbox.alto < 8) { avisos.push(`La vista «${n}» es demasiado pequeña; se ignora.`); continue; }
      V[n] = v;
    }
    if (!V.frente && !V.atras) throw new Error('Hace falta al menos la vista de frente (o la de atrás).');
    // con una persona: los huecos entre brazo y cuerpo (o entre las piernas) son reales
    const esqEntrada = op.cuerpo === false ? null : entrada.esqueleto || null;
    let huecosAbiertos = 0;
    if (esqEntrada) for (const n of FRONTALES) if (V[n] && esqEntrada[n]) huecosAbiertos += abrirHuecosCuerpo(V[n], esqEntrada[n], op.tolerancia ?? 12);
    tiempos.segmentar = Date.now() - t0;

    // --- Medición: todas las vistas comparten la altura del objeto (= 1) ---
    progreso('Midiendo y alineando las vistas', 0.08);
    for (const n of [...FRONTALES, ...LATERALES]) if (V[n]) V[n].s = V[n].bbox.alto;
    const anchoDe = n => V[n].bbox.ancho / V[n].s;
    const fr = FRONTALES.filter(n => V[n]);
    const la = LATERALES.filter(n => V[n]);
    const W = fr.reduce((s, n) => s + anchoDe(n), 0) / fr.length;
    let D = la.length ? la.reduce((s, n) => s + anchoDe(n), 0) / la.length : null;
    let fuenteD = la.length ? 'perfiles' : null;
    if (V.arriba) {
      V.arriba.s = V.arriba.bbox.ancho / W;
      const Dt = V.arriba.bbox.alto / V.arriba.s;
      if (D === null) { D = Dt; fuenteD = 'arriba'; }
      else if (Math.abs(Dt - D) / D > 0.06) avisos.push(`La vista de arriba indica una profundidad ${(100 * (Dt - D) / D).toFixed(0)}% distinta a la de los perfiles.`);
    }
    if (D === null) { D = W * (op.ratioProfundidad ?? 1); fuenteD = 'estimada'; avisos.push('Sin perfiles: la profundidad se estimó (sección de revolución). Agrega un perfil para un resultado exacto.'); }
    const consistencia = {};
    if (fr.length === 2) {
      const d = (anchoDe('atras') - anchoDe('frente')) / anchoDe('frente');
      consistencia.anchoFrenteAtras = d;
      if (Math.abs(d) > 0.04) avisos.push(`Frente y atrás no miden lo mismo de ancho (${(100 * d).toFixed(1)}%). Revisa que sean vistas rectas.`);
    }
    if (la.length === 2) {
      const d = (anchoDe('izquierda') - anchoDe('derecha')) / anchoDe('derecha');
      consistencia.profundidadPerfiles = d;
      if (Math.abs(d) > 0.04) avisos.push(`Los dos perfiles no miden lo mismo de profundidad (${(100 * d).toFixed(1)}%).`);
    }
    for (const n of Object.keys(V)) V[n].mapa = crearMapa(n, V[n]);

    // --- Rejilla ---
    const N = clamp(Math.round(op.resolucion || 256), 48, 768);
    const Lmax = Math.max(W, D, 1);
    const h = Lmax / N;
    const maxS = Math.max(...Object.values(V).map(v => v.s));
    let R = Math.min(maxS, 1600, 6 / h);
    const margen = 3 * h + 6 / R;
    const areaCanon = Math.max((W + 2 * margen) * (1 + 2 * margen), (D + 2 * margen) * (1 + 2 * margen), (W + 2 * margen) * (D + 2 * margen));
    R = Math.min(R, Math.sqrt(5e6 / areaCanon));
    const delta = 1 / R;
    progreso('Construyendo siluetas y distancias', 0.14);
    const auto = op.exponente === 'auto' || op.exponente == null;
    let exponente = auto ? 2 : op.exponente === 'caja' || op.exponente >= 50 ? Infinity : +op.exponente;
    const campo = crearCampo(V, { W, D, delta, h, margen: 3 * h + 6 * delta }, { ...op, exponente, esqueleto: esqEntrada });
    if (auto && V.arriba) {
      // con perfiles: el exponente que mejor reproduce la vista de arriba; sin ellos, por llenado
      const aj = campo.ajustarExponente([2, 2.5, 3, 1.5, 4, 6, 10, Infinity]);
      exponente = aj ? aj.n : exponenteDesdeArriba(V.arriba);
      campo.setExponente(exponente);
    }
    if (campo.LF.iou !== null) consistencia.iouFrenteAtras = campo.LF.iou;
    if (campo.LS && campo.LS.iou !== null) consistencia.iouPerfiles = campo.LS.iou;
    tiempos.medir = Date.now() - t0;

    const x0 = -W / 2 - 2 * h, y0 = -D / 2 - 2 * h, z0 = -2 * h;
    const nx = Math.ceil((W + 4 * h) / h) + 1, ny = Math.ceil((D + 4 * h) / h) + 1, nz = Math.ceil((1 + 4 * h) / h) + 1;
    const { phi } = campo;
    const evalCapa = (k, out) => {
      const z = z0 + k * h;
      for (let j = 0; j < ny; j++) {
        const y = y0 + j * h;
        for (let i = 0; i < nx; i++) {
          // los bordes de la rejilla siempre fuera: superficie cerrada
          if (i === 0 || j === 0 || k === 0 || i === nx - 1 || j === ny - 1 || k === nz - 1) { out[j * nx + i] = h; continue; }
          out[j * nx + i] = phi(x0 + i * h, y, z, 1.5 * h);
        }
      }
    };
    progreso('Esculpiendo el volumen', 0.2);
    let malla = superficieNets(nx, ny, nz, evalCapa, [x0, y0, z0], h, f => progreso('Esculpiendo el volumen', 0.2 + 0.45 * f));
    tiempos.superficie = Date.now() - t0;
    if (!malla.ind.length) throw new Error('No se pudo formar una superficie: revisa que las siluetas se correspondan.');

    progreso('Suavizando y ajustando a las siluetas', 0.68);
    const nvert = malla.pos.length / 3;
    const vec = vecindad(nvert, malla.ind);
    proyectar(malla.pos, phi, h, 2);
    // Relajación sobre la superficie: el laplaciano reparte los vértices (quita
    // las terrazas de las capas) y la proyección los devuelve a la forma exacta.
    const suav = op.suavizado ?? 4;
    for (let it = 0; it < suav; it++) {
      laplaciano(malla.pos, vec, 0.5);
      proyectar(malla.pos, phi, h, 1);
      progreso('Suavizando y ajustando a las siluetas', 0.68 + 0.08 * (it + 1) / suav);
    }
    if (suav > 0) taubin(malla.pos, vec, 2, 0.5, -0.53);
    const ind = quitarDegenerados(malla.pos, malla.ind);
    tiempos.suavizar = Date.now() - t0;

    // --- Fidelidad ---
    progreso('Midiendo la fidelidad con cada imagen', 0.76);
    const lienzos = { frente: campo.LF, atras: campo.LF, derecha: campo.LS, izquierda: campo.LS, arriba: campo.LT };
    const fid = fidelidad(malla.pos, ind, V, lienzos);
    tiempos.fidelidad = Date.now() - t0;

    // --- Textura ---
    let res;
    if (op.textura !== false) {
      progreso('Proyectando la textura', 0.82);
      res = texturizar(malla.pos, ind, V, lienzos, h, op, f => progreso('Proyectando la textura', 0.82 + 0.15 * f));
    } else {
      res = { pos: malla.pos, ind, uv: null, atlas: null, usoVistas: null };
    }
    const nor = normales(res.pos, res.ind);
    const vol = volumen(malla.pos, ind);
    const caja = cajaMalla(malla.pos);
    tiempos.total = Date.now() - t0;
    progreso('Listo', 1);

    // datos para superponer las imágenes originales en el visor
    const mapas = {};
    for (const [n, v] of Object.entries(V)) mapas[n] = { cx: v.bbox.cx, cy: v.bbox.cy, y1: v.bbox.y1, s: v.s, w: v.img.w, h: v.img.h };

    return {
      malla: { pos: res.pos, nor, uv: res.uv, ind: res.ind },
      // malla soldada (sin costuras de textura): para STL e impresión 3D
      geometria: { pos: malla.pos, ind },
      atlas: res.atlas ? { S: res.atlas.S, data: res.atlas.data } : null,
      medidas: { alto: 1, ancho: W, profundidad: D, fuenteProfundidad: fuenteD },
      caja,
      informe: {
        vistas: Object.fromEntries(Object.entries(V).map(([n, v]) => [n, { bboxPx: v.bbox, imagenPx: [v.img.w, v.img.h], ...fid[n], uso: res.usoVistas ? res.usoVistas[n] : null }])),
        consistencia, avisos, tiempos,
        triangulos: res.ind.length / 3, vertices: res.pos.length / 3,
        volumen: vol, rejilla: [nx, ny, nz], voxel: h, exponente: exponente === Infinity ? 'caja' : exponente,
        cuerpo: campo.cuerpo ? { ...campo.cuerpo, huecosAbiertos } : null,
      },
      mapas,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Exportadores (GLB, OBJ+MTL en ZIP, STL)                             */
  /* ------------------------------------------------------------------ */

  /** Del sistema interno (Z arriba, altura 1) a glTF (Y arriba, metros, frente hacia +Z). */
  function aYArriba(pos, escala, base) {
    const out = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 3) {
      out[i] = pos[i] * escala;
      out[i + 1] = (pos[i + 2] - base) * escala;
      out[i + 2] = -pos[i + 1] * escala;
    }
    return out;
  }
  function normalesYArriba(nor) {
    const out = new Float32Array(nor.length);
    for (let i = 0; i < nor.length; i += 3) { out[i] = nor[i]; out[i + 1] = nor[i + 2]; out[i + 2] = -nor[i + 1]; }
    return out;
  }

  const enc = s => new TextEncoder().encode(s);

  /**
   * GLB 2.0 con textura incrustada. escala: unidades internas → metros.
   * imagen: Uint8Array (JPEG o PNG) o null; mime: 'image/jpeg' | 'image/png'.
   */
  function crearGLB(malla, escala, base, imagen, mime) {
    const pos = aYArriba(malla.pos, escala, base);
    const nor = normalesYArriba(malla.nor);
    const uv = malla.uv;
    const ind = malla.ind;
    const partes = [];
    const vistasBuf = [];
    let off = 0;
    const agregar = (bytes, target) => {
      const len = bytes.byteLength;
      vistasBuf.push(target ? { buffer: 0, byteOffset: off, byteLength: len, target } : { buffer: 0, byteOffset: off, byteLength: len });
      partes.push(new Uint8Array(bytes.buffer, bytes.byteOffset, len));
      off += len;
      const pad = (4 - (off % 4)) % 4;
      if (pad) { partes.push(new Uint8Array(pad)); off += pad; }
      return vistasBuf.length - 1;
    };
    const mn = [INF, INF, INF], mx = [-INF, -INF, -INF];
    for (let i = 0; i < pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], pos[i + c]); mx[c] = Math.max(mx[c], pos[i + c]); }
    const nv = pos.length / 3;
    const accessors = [];
    accessors.push({ bufferView: agregar(pos, 34962), componentType: 5126, count: nv, type: 'VEC3', min: mn, max: mx });
    accessors.push({ bufferView: agregar(nor, 34962), componentType: 5126, count: nv, type: 'VEC3' });
    const attributes = { POSITION: 0, NORMAL: 1 };
    if (uv) { accessors.push({ bufferView: agregar(uv, 34962), componentType: 5126, count: nv, type: 'VEC2' }); attributes.TEXCOORD_0 = 2; }
    const iInd = accessors.length;
    accessors.push({ bufferView: agregar(ind, 34963), componentType: 5125, count: ind.length, type: 'SCALAR' });
    const json = {
      asset: { version: '2.0', generator: 'Imagen3D' },
      scene: 0, scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0, name: 'modelo' }],
      meshes: [{ name: 'modelo', primitives: [{ attributes, indices: iInd, material: 0 }] }],
      materials: [{ name: 'material', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.85 } }],
      accessors, bufferViews: vistasBuf, buffers: [],
    };
    if (imagen && uv) {
      const bv = agregar(imagen, 0);
      json.images = [{ bufferView: bv, mimeType: mime || 'image/jpeg' }];
      json.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }];
      json.textures = [{ source: 0, sampler: 0 }];
      json.materials[0].pbrMetallicRoughness.baseColorTexture = { index: 0 };
    }
    json.buffers.push({ byteLength: off });
    let js = enc(JSON.stringify(json));
    const padJ = (4 - (js.length % 4)) % 4;
    if (padJ) { const t = new Uint8Array(js.length + padJ); t.set(js); t.fill(0x20, js.length); js = t; }
    const total = 12 + 8 + js.length + 8 + off;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
    dv.setUint32(12, js.length, true); dv.setUint32(16, 0x4e4f534a, true);
    out.set(js, 20);
    let p = 20 + js.length;
    dv.setUint32(p, off, true); dv.setUint32(p + 4, 0x004e4942, true);
    p += 8;
    for (const parte of partes) { out.set(parte, p); p += parte.length; }
    return out;
  }

  /** STL binario. escala: unidades internas → unidad del archivo (normalmente mm). Z arriba. */
  function crearSTL(pos, ind, escala, base) {
    const nt = ind.length / 3;
    const out = new ArrayBuffer(84 + 50 * nt);
    const dv = new DataView(out);
    const cab = enc('Imagen3D - modelo en milimetros');
    new Uint8Array(out, 0, 80).set(cab.subarray(0, 80));
    dv.setUint32(80, nt, true);
    let o = 84;
    for (let t = 0; t < nt; t++) {
      const a = 3 * ind[3 * t], b = 3 * ind[3 * t + 1], c = 3 * ind[3 * t + 2];
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
      o += 12;
      for (const p of [a, b, c]) {
        dv.setFloat32(o, pos[p] * escala, true);
        dv.setFloat32(o + 4, pos[p + 1] * escala, true);
        dv.setFloat32(o + 8, (pos[p + 2] - base) * escala, true);
        o += 12;
      }
      dv.setUint16(o, 0, true); o += 2;
    }
    return new Uint8Array(out);
  }

  /** OBJ + MTL (Y arriba, metros). Devuelve textos. */
  function crearOBJ(malla, escala, base, nombreTextura) {
    const pos = aYArriba(malla.pos, escala, base);
    const nor = normalesYArriba(malla.nor);
    const uv = malla.uv;
    const L = ['# Imagen3D', 'mtllib modelo.mtl', 'o modelo'];
    const f6 = v => (Math.round(v * 1e6) / 1e6).toString();
    for (let i = 0; i < pos.length; i += 3) L.push(`v ${f6(pos[i])} ${f6(pos[i + 1])} ${f6(pos[i + 2])}`);
    if (uv) for (let i = 0; i < uv.length; i += 2) L.push(`vt ${f6(uv[i])} ${f6(1 - uv[i + 1])}`);
    for (let i = 0; i < nor.length; i += 3) L.push(`vn ${f6(nor[i])} ${f6(nor[i + 1])} ${f6(nor[i + 2])}`);
    L.push('usemtl material');
    const ind = malla.ind;
    for (let t = 0; t < ind.length; t += 3) {
      const a = ind[t] + 1, b = ind[t + 1] + 1, c = ind[t + 2] + 1;
      L.push(uv ? `f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}` : `f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }
    const mtl = ['newmtl material', 'Ka 1 1 1', 'Kd 1 1 1', 'Ks 0 0 0', 'd 1', 'illum 1'];
    if (uv && nombreTextura) mtl.push(`map_Kd ${nombreTextura}`);
    return { obj: L.join('\n') + '\n', mtl: mtl.join('\n') + '\n' };
  }

  let tablaCRC = null;
  function crc32(b) {
    if (!tablaCRC) {
      tablaCRC = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tablaCRC[n] = c >>> 0; }
    }
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = tablaCRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /** ZIP sin compresión (método "store"). archivos: [{nombre, datos: Uint8Array|string}] */
  function crearZIP(archivos) {
    const loc = [], cen = [];
    let off = 0;
    for (const a of archivos) {
      const datos = typeof a.datos === 'string' ? enc(a.datos) : a.datos;
      const nombre = enc(a.nombre);
      const crc = crc32(datos);
      const h = new Uint8Array(30 + nombre.length);
      const dv = new DataView(h.buffer);
      dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, 0, true);
      dv.setUint16(10, 0, true); dv.setUint16(12, 0x21, true); dv.setUint32(14, crc, true);
      dv.setUint32(18, datos.length, true); dv.setUint32(22, datos.length, true); dv.setUint16(26, nombre.length, true); dv.setUint16(28, 0, true);
      h.set(nombre, 30);
      const c = new Uint8Array(46 + nombre.length);
      const dc = new DataView(c.buffer);
      dc.setUint32(0, 0x02014b50, true); dc.setUint16(4, 20, true); dc.setUint16(6, 20, true); dc.setUint16(8, 0x0800, true); dc.setUint16(10, 0, true);
      dc.setUint16(12, 0, true); dc.setUint16(14, 0x21, true); dc.setUint32(16, crc, true); dc.setUint32(20, datos.length, true); dc.setUint32(24, datos.length, true);
      dc.setUint16(28, nombre.length, true); dc.setUint32(42, off, true);
      c.set(nombre, 46);
      loc.push(h, datos); cen.push(c);
      off += h.length + datos.length;
    }
    const tamCen = cen.reduce((s, c) => s + c.length, 0);
    const fin = new Uint8Array(22);
    const df = new DataView(fin.buffer);
    df.setUint32(0, 0x06054b50, true); df.setUint16(8, archivos.length, true); df.setUint16(10, archivos.length, true);
    df.setUint32(12, tamCen, true); df.setUint32(16, off, true);
    const total = off + tamCen + 22;
    const out = new Uint8Array(total);
    let p = 0;
    for (const parte of [...loc, ...cen, fin]) { out.set(parte, p); p += parte.length; }
    return out;
  }

  return {
    NOMBRES, CADENAS, espejar, segmentar, medir, analizar, separarHoja, reconstruir, esqueletoDesdePose, abrirHuecosCuerpo,
    crearGLB, crearSTL, crearOBJ, crearZIP, volumen, cajaMalla,
    // expuestos para pruebas
    _interno: { TABLA_COMP, phiSuperelipse, llenadoSuperelipse, exponenteDesdeArriba, superficieNets, distanciaFirmada, intervalosFila, edt2, rasterizar },
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = Nucleo3D;
