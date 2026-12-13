/* Imagen3D · interfaz */
{
  'use strict';
  const N = Nucleo3D();
  const $ = id => document.getElementById(id);

  const VISTAS = [
    { id: 'frente', nombre: 'Frente', pista: 'necesaria' },
    { id: 'derecha', nombre: 'Derecho', pista: 'mira →' },
    { id: 'atras', nombre: 'Atrás', pista: 'espalda' },
    { id: 'izquierda', nombre: 'Izquierdo', pista: 'mira ←' },
    { id: 'arriba', nombre: 'Arriba', pista: 'opcional' },
  ];
  const NOMBRE = Object.fromEntries(VISTAS.map(v => [v.id, v.nombre]));
  const MAX_LADO = 1280;
  const UNI = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254 };
  const ETQ = { mm: 'mm', cm: 'cm', m: 'm', in: 'pulg' };

  const estado = { vistas: {}, analisis: {}, resultado: null, generadoAlgunaVez: false, cuerpo: { ia: {}, manual: {} } };

  /* ---------------- trabajador en segundo plano ---------------- */
  const codigoWorker = `const N = (${Nucleo3D.toString()})();
  self.onmessage = e => {
    const m = e.data;
    try {
      if (m.tipo === 'analizar') {
        const r = N.analizar(m.imagenes, m.op);
        const mascaras = {}, tr = [];
        for (const [n, v] of Object.entries(r._interno)) { mascaras[n] = v.mask; tr.push(v.mask.buffer); }
        delete r._interno;
        self.postMessage({ id: m.id, tipo: 'ok', r, mascaras }, tr);
      } else if (m.tipo === 'reconstruir') {
        const r = N.reconstruir(m.imagenes, m.op, (texto, f) => self.postMessage({ id: m.id, tipo: 'progreso', texto, f }));
        const tr = new Set([r.malla.pos.buffer, r.malla.nor.buffer, r.malla.ind.buffer, r.geometria.pos.buffer, r.geometria.ind.buffer]);
        if (r.malla.uv) tr.add(r.malla.uv.buffer);
        if (r.atlas) tr.add(r.atlas.data.buffer);
        self.postMessage({ id: m.id, tipo: 'ok', r }, [...tr]);
      } else if (m.tipo === 'separar') {
        self.postMessage({ id: m.id, tipo: 'ok', r: N.separarHoja(m.imagen, m.op) });
      }
    } catch (err) { self.postMessage({ id: m.id, tipo: 'error', mensaje: (err && err.message) || String(err) }); }
  };`;
  const urlWorker = URL.createObjectURL(new Blob([codigoWorker], { type: 'text/javascript' }));
  const crearWorker = () => new Worker(urlWorker);
  let wAnalisis = crearWorker();
  let wRecon = null;
  let secuencia = 0;

  function pedirWorker(w, msg, alProgreso) {
    return new Promise((resolve, reject) => {
      const id = ++secuencia;
      const oir = e => {
        const m = e.data;
        if (m.id !== id) return;
        if (m.tipo === 'progreso') { if (alProgreso) alProgreso(m.texto, m.f); return; }
        w.removeEventListener('message', oir);
        if (m.tipo === 'ok') resolve(m); else reject(new Error(m.mensaje));
      };
      w.addEventListener('message', oir);
      w.addEventListener('error', ev => reject(new Error(ev.message || 'Error en el procesamiento')), { once: true });
      w.postMessage({ ...msg, id });
    });
  }

  /* ---------------- imágenes ---------------- */
  function cargarImg(src) {
    return new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('No se pudo leer la imagen.'));
      i.src = src;
    });
  }

  async function aRGBA(fuente, maxLado = MAX_LADO) {
    const url = typeof fuente === 'string' ? fuente : URL.createObjectURL(fuente);
    try {
      const img = await cargarImg(url);
      const k = Math.min(1, maxLado / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      return { w, h, data: ctx.getImageData(0, 0, w, h).data, canvas: c };
    } finally {
      if (typeof fuente !== 'string') URL.revokeObjectURL(url);
    }
  }

  /** Imagen tal como se procesa (volteada si el usuario lo pidió), con su lienzo. */
  function efectiva(id) {
    const v = estado.vistas[id];
    if (!v) return null;
    if (!v.volteada) return v.base;
    if (!v.espejo) {
      const e = N.espejar(v.base);
      const c = document.createElement('canvas');
      c.width = e.w; c.height = e.h;
      c.getContext('2d').putImageData(new ImageData(e.data, e.w, e.h), 0, 0);
      v.espejo = { ...e, canvas: c };
    }
    return v.espejo;
  }

  function ponerVista(id, img, nombre, sinPersona = false) {
    estado.vistas[id] = { base: img, nombre, volteada: false, espejo: null, sinPersona };
    delete estado.analisis[id];
  }

  /* ---------------- ranuras ---------------- */
  const ranuras = {};
  let ranuraDestino = null;
  for (const v of VISTAS) {
    const el = document.createElement('div');
    el.className = 'ranura';
    el.innerHTML = `<div class="nom">${v.nombre} <span>${v.pista}</span></div>
      <button class="vacia" type="button">Toca o arrastra<br>una imagen</button>
      <canvas class="oculto" aria-label="Vista ${v.nombre}"></canvas>
      <div class="med"></div>
      <div class="acc oculto"><button type="button" data-a="cambiar">Cambiar</button><button type="button" data-a="voltear" aria-pressed="false">Voltear</button><button type="button" data-a="quitar">Quitar</button></div>`;
    $('ranuras').appendChild(el);
    ranuras[v.id] = el;
    const abrir = () => { ranuraDestino = v.id; $('archivo').value = ''; $('archivo').click(); };
    el.querySelector('.vacia').addEventListener('click', abrir);
    el.querySelector('canvas').addEventListener('click', abrir);
    el.querySelector('.acc').addEventListener('click', e => {
      const a = e.target.dataset.a;
      if (a === 'cambiar') abrir();
      if (a === 'voltear') { estado.vistas[v.id].volteada = !estado.vistas[v.id].volteada; cambioVistas(false); }
      if (a === 'quitar') { delete estado.vistas[v.id]; delete estado.analisis[v.id]; cambioVistas(false); }
    });
    el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('sobre'); });
    el.addEventListener('dragleave', () => el.classList.remove('sobre'));
    el.addEventListener('drop', async e => {
      e.preventDefault(); e.stopPropagation(); el.classList.remove('sobre');
      const f = [...(e.dataTransfer?.files || [])].find(f => f.type.startsWith('image/'));
      if (f) await cargarEnRanura(v.id, f);
    });
  }

  function pintarRanura(id) {
    const el = ranuras[id], v = estado.vistas[id];
    const lienzo = el.querySelector('canvas');
    el.classList.toggle('llena', !!v);
    el.querySelector('.vacia').classList.toggle('oculto', !!v);
    lienzo.classList.toggle('oculto', !v);
    el.querySelector('.acc').classList.toggle('oculto', !v);
    const med = el.querySelector('.med');
    if (!v) { med.textContent = ''; return; }
    el.querySelector('[data-a=voltear]').setAttribute('aria-pressed', String(v.volteada));
    const img = efectiva(id);
    const an = estado.analisis[id];
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(40, Math.round(lienzo.clientWidth * dpr)), H = Math.max(40, Math.round(lienzo.clientHeight * dpr));
    lienzo.width = W; lienzo.height = H;
    const ctx = lienzo.getContext('2d');
    const k = Math.min(W / img.w, H / img.h);
    const dx = (W - img.w * k) / 2, dy = (H - img.h * k) / 2;
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(img.canvas, dx, dy, img.w * k, img.h * k);
    if (an && an.mask && an.mask.length === img.w * img.h) {
      if (!an.capa) {
        const c = document.createElement('canvas');
        c.width = img.w; c.height = img.h;
        const id2 = new ImageData(img.w, img.h);
        for (let i = 0; i < an.mask.length; i++) {
          if (an.mask[i]) continue;
          const x = i % img.w, y = (i - x) / img.w;
          const raya = ((x + y) >> 2) & 1;
          id2.data[4 * i] = 255; id2.data[4 * i + 1] = 46; id2.data[4 * i + 2] = 126; id2.data[4 * i + 3] = raya ? 70 : 25;
        }
        c.getContext('2d').putImageData(id2, 0, 0);
        an.capa = c;
      }
      ctx.drawImage(an.capa, dx, dy, img.w * k, img.h * k);
      const b = an.bbox;
      if (b) {
        ctx.strokeStyle = '#ff2e7e'; ctx.lineWidth = 1.5 * dpr;
        ctx.strokeRect(dx + b.x0 * k, dy + b.y0 * k, b.ancho * k, b.alto * k);
      }
      med.textContent = b ? `${b.ancho} × ${b.alto} px medidos` : 'No se encontró el objeto';
    } else med.textContent = 'Midiendo…';
    const act = esqueletosActivos();
    const esq = act && act[id];
    if (esq) dibujarEsqueleto(ctx, esq, (u, w) => [dx + u * k, dy + w * k], 1.4 * dpr, 2.4 * dpr);
  }

  function pintarRanuras() { for (const v of VISTAS) pintarRanura(v.id); }
  new ResizeObserver(() => pintarRanuras()).observe($('ranuras'));

  async function cargarEnRanura(id, archivo) {
    try {
      const img = await aRGBA(archivo);
      ponerVista(id, img, archivo.name);
      usarPropias();
      await cambioVistas(true);
    } catch (e) { mensaje(e.message, true); }
  }

  const CLAVES = [
    ['frente', /fren|front|delan/i], ['atras', /atr[aá]s|back|espal|tras|poster/i],
    ['derecha', /dere|right|dch/i], ['izquierda', /izq|left/i], ['arriba', /arrib|top|super|planta/i],
  ];
  async function cargarVarias(archivos) {
    const libres = ['frente', 'derecha', 'atras', 'izquierda', 'arriba'];
    const asign = {};
    const resto = [];
    for (const f of archivos) {
      const c = CLAVES.find(([id, re]) => re.test(f.name) && !asign[id]);
      if (c) asign[c[0]] = f; else resto.push(f);
    }
    for (const f of resto) { const id = libres.find(l => !asign[l]); if (id) asign[id] = f; }
    estado.vistas = {}; estado.analisis = {};
    for (const [id, f] of Object.entries(asign)) {
      try { ponerVista(id, await aRGBA(f), f.name); } catch (e) { mensaje(e.message, true); }
    }
    usarPropias();
    await cambioVistas(true);
  }

  /** Una sola imagen con varias vistas juntas: se separa y se reparte. */
  async function cargarHoja(fuente, nombre) {
    mensaje('Separando la hoja…');
    const hoja = await aRGBA(fuente, 2600);
    const m = await pedirWorker(wAnalisis, { tipo: 'separar', imagen: { w: hoja.w, h: hoja.h, data: hoja.data }, op: opcionesFondo() });
    const piezas = m.r.filter(p => p.vista);
    if (!piezas.length) { mensaje('No encontré vistas separadas en la hoja.', true); return; }
    estado.vistas = {}; estado.analisis = {};
    for (const p of piezas) {
      const b = p.bbox;
      const mg = Math.round(Math.max(b.x1 - b.x0, b.y1 - b.y0) * 0.04) + 4;
      const x0 = Math.max(0, b.x0 - mg), y0 = Math.max(0, b.y0 - mg);
      const x1 = Math.min(hoja.w, b.x1 + mg), y1 = Math.min(hoja.h, b.y1 + mg);
      const c = document.createElement('canvas');
      c.width = x1 - x0; c.height = y1 - y0;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(hoja.canvas, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
      let img = { w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data, canvas: c };
      if (Math.max(img.w, img.h) > MAX_LADO) {
        const k = MAX_LADO / Math.max(img.w, img.h);
        const c2 = document.createElement('canvas');
        c2.width = Math.round(img.w * k); c2.height = Math.round(img.h * k);
        const x2 = c2.getContext('2d', { willReadFrequently: true });
        x2.drawImage(c, 0, 0, c2.width, c2.height);
        img = { w: c2.width, h: c2.height, data: x2.getImageData(0, 0, c2.width, c2.height).data, canvas: c2 };
      }
      ponerVista(p.vista, img, nombre);
    }
    mensaje(`Hoja separada en ${piezas.length} vistas: ${piezas.map(p => NOMBRE[p.vista]).join(', ')}. Revisa que cada una esté en su sitio.`);
    await cambioVistas(true);
  }

  /* ---------------- análisis (medición y orientación) ---------------- */
  let analisisEnCurso = 0;
  async function cambioVistas(autoOrientar) {
    pintarRanuras();
    const ids = Object.keys(estado.vistas);
    if (!ids.length) { programarGeneracion(false); return; }
    const turno = ++analisisEnCurso;
    const imagenes = {};
    for (const id of ids) { const e = efectiva(id); imagenes[id] = { w: e.w, h: e.h, data: e.data }; }
    let m;
    try {
      m = await pedirWorker(wAnalisis, { tipo: 'analizar', imagenes, op: { ...opcionesFondo(), autoOrientar: autoOrientar && $('autoOrientar').checked } });
    } catch (e) { mensaje(e.message, true); return; }
    if (turno !== analisisEnCurso) return;
    for (const id of ids) {
      if (!m.r.vistas[id]) continue;
      estado.analisis[id] = { ...m.r.vistas[id], mask: m.mascaras[id] };
    }
    const sug = m.r.sugerencias || {};
    if (autoOrientar && (sug.intercambiar || (sug.voltear || []).length)) {
      if (sug.intercambiar) {
        const d = estado.vistas.derecha, i = estado.vistas.izquierda;
        estado.vistas.derecha = i; estado.vistas.izquierda = d;
        mensaje('Los perfiles estaban intercambiados; los puse en su sitio.');
      } else {
        for (const id of sug.voltear) estado.vistas[id].volteada = !estado.vistas[id].volteada;
        mensaje(`Volteé ${sug.voltear.map(id => 'el perfil ' + NOMBRE[id].toLowerCase()).join(' y ')} porque miraba hacia el otro lado. Puedes deshacerlo con «Voltear».`);
      }
      estado.analisis = {};
      return cambioVistas(false);
    }
    pintarRanuras();
    programarGeneracion(true);
    detectarCuerpo();
  }

  /* ---------------- figura humana (IA de pose) ---------------- */
  const VISTAS_CUERPO = ['frente', 'atras', 'derecha', 'izquierda'];
  const HUESOS = [
    ['hombroIzq', 'hombroDer'], ['caderaIzq', 'caderaDer'], ['hombroIzq', 'caderaIzq'], ['hombroDer', 'caderaDer'],
    ...['Izq', 'Der'].flatMap(l => [['hombro' + l, 'codo' + l], ['codo' + l, 'muneca' + l], ['muneca' + l, 'mano' + l],
      ['cadera' + l, 'rodilla' + l], ['rodilla' + l, 'tobillo' + l]]),
  ];
  const ARTICULACIONES = [...new Set(HUESOS.flat())];
  let firmaCuerpo = '';
  const EN_VISTA = { frente: 'el frente', atras: 'la espalda', derecha: 'el perfil derecho', izquierda: 'el perfil izquierdo' };

  /** Esqueleto vigente de una vista: el corregido a mano o el de la IA (si es de esta misma imagen). */
  function esqueletoDeVista(id) {
    const img = estado.vistas[id] && efectiva(id);
    if (!img) return null;
    const m = estado.cuerpo.manual[id];
    if (m && m.img === img) return m.esq;
    const a = estado.cuerpo.ia[id];
    return a && a.img === img ? a.esq : null;
  }

  /** Esqueletos que se envían a la reconstrucción (o null si no hay una persona). */
  function esqueletosActivos() {
    const out = {};
    for (const id of VISTAS_CUERPO) {
      const e = esqueletoDeVista(id);
      if (!e) continue;
      const manual = estado.cuerpo.manual[id] && estado.cuerpo.manual[id].img === efectiva(id);
      if (!manual && !$('cuerpoIA').checked) continue;
      out[id] = e;
    }
    return out.frente || out.atras ? out : null;
  }

  function dibujarEsqueleto(ctx, esq, aLienzo, grosor, radio) {
    ctx.save();
    ctx.lineCap = 'round';
    // las articulaciones que la IA no ve (confianza < 0,3) no se usan: se dibujan tenues
    const tenue = n => esq[n][2] != null && esq[n][2] < 0.3;
    HUESOS.forEach(([a, b], i) => {
      if (!esq[a] || !esq[b]) return;
      ctx.globalAlpha = tenue(a) || tenue(b) ? 0.3 : 1;
      const p = aLienzo(esq[a][0], esq[a][1]), q = aLienzo(esq[b][0], esq[b][1]);
      // los 4 primeros son el tronco (gris); brazos y piernas llevan el color de su lado
      ctx.strokeStyle = i < 4 ? '#7a8f98' : a.endsWith('Izq') ? '#ff2e7e' : '#06222e';
      ctx.lineWidth = grosor;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke();
    });
    for (const n of ARTICULACIONES) {
      if (!esq[n]) continue;
      ctx.globalAlpha = tenue(n) ? 0.3 : 1;
      const p = aLienzo(esq[n][0], esq[n][1]);
      ctx.fillStyle = n.endsWith('Izq') ? '#ff2e7e' : '#06222e';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = Math.max(1, grosor * 0.6);
      ctx.beginPath(); ctx.arc(p[0], p[1], radio, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * ¿La pose es fiable? Las articulaciones clave deben verse bien y caer dentro
   * de la silueta medida (así un objeto que no es una persona no se deforma).
   */
  function valorarPose(id, lm) {
    if (!lm) return null;
    const an = estado.analisis[id];
    const img = efectiva(id);
    const dentro = i => {
      if (!an || !an.mask) return true;
      const [u, v] = lm[i];
      for (let dy = -3; dy <= 3; dy += 3) for (let dx = -3; dx <= 3; dx += 3) {
        const x = Math.round(u + dx), y = Math.round(v + dy);
        if (x >= 0 && y >= 0 && x < img.w && y < img.h && an.mask[y * img.w + x]) return true;
      }
      return false;
    };
    const media = idx => idx.reduce((s, i) => s + lm[i][2], 0) / idx.length;
    const enSilueta = idx => idx.filter(dentro).length / idx.length;
    let ok;
    if (id === 'frente' || id === 'atras') {
      const clave = [11, 12, 13, 14, 15, 16, 23, 24];
      ok = media(clave) >= 0.5 && enSilueta(clave) >= 0.75;
    } else {
      const cad = Math.max(media([11, 13, 15]), media([12, 14, 16]));
      ok = cad >= 0.5 && enSilueta([11, 12, 13, 14, 15, 16, 23, 24]) >= 0.6;
    }
    return ok ? N.esqueletoDesdePose(lm) : null;
  }

  function textoCuerpo(html) { $('cuerpoEstado').innerHTML = html; }
  const escaparHTML = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function resumenCuerpo() {
    const act = esqueletosActivos();
    if (!$('cuerpoIA').checked && !act) { textoCuerpo('Detección desactivada: se usa la forma normal.'); return; }
    if (!act) {
      const algunaIA = VISTAS_CUERPO.some(id => estado.cuerpo.ia[id] && estado.cuerpo.ia[id].img === efectiva(id));
      textoCuerpo(algunaIA || VISTAS_CUERPO.every(id => !estado.vistas[id] || estado.vistas[id].sinPersona)
        ? 'No hay una persona en las imágenes: se usa la forma normal. Si la hay, colócala con «Revisar esqueleto».'
        : 'Si las imágenes son de una persona, la IA marca su esqueleto y el programa separa brazos y piernas aunque toquen el cuerpo.');
      return;
    }
    const nombres = VISTAS_CUERPO.filter(id => act[id]).map(id => EN_VISTA[id]);
    const lista = nombres.length > 1 ? nombres.slice(0, -1).join(', ') + ' y ' + nombres[nombres.length - 1] : nombres[0];
    const guardada = VISTAS_CUERPO.some(id => act[id] && estado.cuerpo.ia[id] && estado.cuerpo.ia[id].guardada && estado.cuerpo.ia[id].esq === act[id]);
    textoCuerpo(`<b>Persona detectada</b> en ${lista}. Brazos y piernas se separan siguiendo el esqueleto; los bordes salen de la silueta y de la foto.` +
      (guardada ? ` <br>La IA de pose no se puede cargar aquí (${escaparHTML(estado.cuerpo.motivoSinIA || '')}): en el ejemplo se usa el esqueleto que la IA detectó al prepararlo. Con tus fotos, colócalo con «Revisar esqueleto».` : ''));
  }

  let deteccionEnCurso = 0;
  async function detectarCuerpo(forzar = []) {
    const turno = ++deteccionEnCurso;
    if ($('cuerpoIA').checked && typeof IAPose !== 'undefined') {
      const pendientes = VISTAS_CUERPO.filter(id => {
        const v = estado.vistas[id];
        if (!v || v.sinPersona || !estado.analisis[id]) return false;
        const a = estado.cuerpo.ia[id];
        return forzar.includes(id) || !a || a.img !== efectiva(id);
      });
      if (pendientes.length) {
        // primero el frente: si no hay persona de frente, no se buscan en el resto
        pendientes.sort((p, q) => VISTAS_CUERPO.indexOf(p) - VISTAS_CUERPO.indexOf(q));
        try {
          textoCuerpo('Cargando la IA de pose (unos 25 MB, solo la primera vez)…');
          await IAPose.cargar();
          for (const id of pendientes) {
            if (turno !== deteccionEnCurso) return;
            const img = efectiva(id);
            if (!img) continue;
            textoCuerpo(`Buscando una persona en ${EN_VISTA[id]}…`);
            const lm = await IAPose.detectar(img.canvas);
            estado.cuerpo.ia[id] = { img, lm, esq: valorarPose(id, lm) };
            if ((id === 'frente' || (id === 'atras' && !estado.vistas.frente)) && !estado.cuerpo.ia[id].esq) {
              // de frente no hay persona: no hace falta mirar los perfiles
              for (const r of pendientes) if (r !== id && estado.vistas[r]) estado.cuerpo.ia[r] = { img: efectiva(r), lm: null, esq: null };
              break;
            }
          }
        } catch (e) {
          if (turno !== deteccionEnCurso) return;
          const motivo = String(e.message).replace(/\.$/, '');
          // en la persona de ejemplo queda la pose que la IA detectó al preparar el ejemplo
          let guardadas = 0;
          for (const id of pendientes) {
            const v = estado.vistas[id];
            if (!v || !v.poseGuardada || v.volteada) continue;
            estado.cuerpo.ia[id] = { img: efectiva(id), lm: v.poseGuardada, esq: valorarPose(id, v.poseGuardada), guardada: true };
            guardadas++;
          }
          if (!guardadas) {
            textoCuerpo(`La IA de pose no está disponible aquí (${escaparHTML(motivo)}). Puedes colocar el esqueleto a mano con «Revisar esqueleto».`);
            pintarRanuras();
            return;
          }
          estado.cuerpo.motivoSinIA = motivo;
        }
      }
    }
    if (turno !== deteccionEnCurso) return;
    pintarRanuras();
    resumenCuerpo();
    const firma = JSON.stringify(esqueletosActivos());
    if (firma !== firmaCuerpo) { firmaCuerpo = firma; programarGeneracion(true); }
  }

  $('cuerpoIA').addEventListener('change', () => { guardarAjustes(); detectarCuerpo(); });

  /* --- editor del esqueleto --- */
  const editor = { id: null, arrastre: null, cambio: false, k: 1, dx: 0, dy: 0 };

  function plantilla(id) {
    const an = estado.analisis[id];
    const b = an && an.bbox;
    if (!b) return null;
    const H = b.alto, cx = b.cx, y0 = b.y0;
    const e = {};
    const hombro = Math.min(0.115 * H, 0.4 * b.ancho);
    // proporciones típicas de un adulto de pie (fracción de la altura desde la cabeza)
    const alturas = { hombro: 0.19, codo: 0.35, muneca: 0.49, mano: 0.58, cadera: 0.47, rodilla: 0.7, tobillo: 0.95 };
    const ancho = { hombro, codo: hombro + 0.01 * H, muneca: hombro + 0.015 * H, mano: hombro + 0.015 * H, cadera: 0.055 * H, rodilla: 0.05 * H, tobillo: 0.045 * H };
    const perfil = id === 'derecha' || id === 'izquierda';
    for (const [art, f] of Object.entries(alturas)) {
      for (const [lado, sx] of [['Izq', 1], ['Der', -1]]) {
        // de frente la izquierda de la persona queda a la derecha de la imagen; de espaldas, al revés
        const signo = id === 'atras' ? -sx : sx;
        e[art + lado] = [perfil ? cx : cx + signo * ancho[art], y0 + f * H, 1];
      }
    }
    if (perfil) {
      // de perfil solo se ve bien el brazo del lado de la cámara
      const oculto = id === 'derecha' ? 'Izq' : 'Der';
      for (const art of ['hombro', 'codo', 'muneca', 'mano']) e[art + oculto][2] = 0.2;
    }
    return e;
  }

  function abrirEditor(id) {
    const ids = VISTAS_CUERPO.filter(v => estado.vistas[v]);
    if (!ids.length) { mensaje('Carga primero las vistas.', true); return; }
    editor.id = ids.includes(id) ? id : ids[0];
    editor.cambio = false;
    const g = $('editorVistas');
    g.textContent = '';
    for (const v of ids) {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.vista = v; b.textContent = NOMBRE[v];
      g.appendChild(b);
    }
    $('editor').classList.remove('oculto');
    pintarEditor();
    $('editorListo').focus();
  }

  function cerrarEditor() {
    $('editor').classList.add('oculto');
    if (editor.cambio) { pintarRanuras(); resumenCuerpo(); firmaCuerpo = JSON.stringify(esqueletosActivos()); programarGeneracion(true); }
  }

  function pintarEditor() {
    const id = editor.id, img = efectiva(id);
    for (const b of $('editorVistas').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.vista === id));
    const c = $('editorLienzo');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(c.clientWidth * dpr); c.height = Math.round(c.clientHeight * dpr);
    const ctx = c.getContext('2d');
    const k = Math.min(c.width / img.w, c.height / img.h);
    editor.k = k / dpr; editor.dx = (c.width - img.w * k) / 2 / dpr; editor.dy = (c.height - img.h * k) / 2 / dpr; editor.dpr = dpr;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(img.canvas, (c.width - img.w * k) / 2, (c.height - img.h * k) / 2, img.w * k, img.h * k);
    const esq = esqueletoDeVista(id);
    if (esq) dibujarEsqueleto(ctx, esq, (u, w) => [(editor.dx + u * editor.k) * dpr, (editor.dy + w * editor.k) * dpr], 2.5 * dpr, 7 * dpr);
    $('editorNota').textContent = esq
      ? 'Arrastra cada punto a su articulación. Rosa: lado izquierdo de la persona; oscuro: lado derecho.'
      : 'Sin esqueleto en esta vista. Usa «Detectar con IA» o «Colocar plantilla» y ajusta los puntos.';
  }

  function guardarManual(id, esq) {
    estado.cuerpo.manual[id] = { img: efectiva(id), esq };
    editor.cambio = true;
  }

  $('editarEsqueleto').addEventListener('click', () => abrirEditor('frente'));
  $('editorListo').addEventListener('click', cerrarEditor);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('editor').classList.contains('oculto')) cerrarEditor(); });
  $('editor').addEventListener('click', e => { if (e.target === $('editor')) cerrarEditor(); });
  $('editorVistas').addEventListener('click', e => { const v = e.target.dataset.vista; if (v) { editor.id = v; pintarEditor(); } });
  $('editorPlantilla').addEventListener('click', () => { const p = plantilla(editor.id); if (p) { guardarManual(editor.id, p); pintarEditor(); } });
  $('editorQuitar').addEventListener('click', () => { guardarManual(editor.id, null); pintarEditor(); });
  $('editorIA').addEventListener('click', async () => {
    const id = editor.id;
    delete estado.cuerpo.manual[id];
    editor.cambio = true;
    $('editorNota').textContent = 'Buscando la pose…';
    try {
      await IAPose.cargar();
      const img = efectiva(id);
      const lm = await IAPose.detectar(img.canvas);
      const esq = lm ? N.esqueletoDesdePose(lm) : null;
      estado.cuerpo.ia[id] = { img, lm, esq: valorarPose(id, lm) };
      if (esq && !estado.cuerpo.ia[id].esq) guardarManual(id, esq); // la usuaria la pidió: se muestra aunque dude
      pintarEditor();
      if (!esq) $('editorNota').textContent = 'La IA no encontró una persona en esta vista. Prueba con «Colocar plantilla».';
    } catch (e) { $('editorNota').textContent = `La IA de pose no está disponible aquí (${String(e.message).replace(/\.$/, "")}).`; }
  });

  const lienzoEd = $('editorLienzo');
  const aImagen = e => { const r = lienzoEd.getBoundingClientRect(); return [(e.clientX - r.left - editor.dx) / editor.k, (e.clientY - r.top - editor.dy) / editor.k]; };
  lienzoEd.addEventListener('pointerdown', e => {
    const esq = esqueletoDeVista(editor.id);
    if (!esq) return;
    const [u, v] = aImagen(e);
    let mejor = null, md = (18 / editor.k) ** 2;
    for (const n of ARTICULACIONES) {
      if (!esq[n]) continue;
      const d = (esq[n][0] - u) ** 2 + (esq[n][1] - v) ** 2;
      if (d < md) { md = d; mejor = n; }
    }
    if (!mejor) return;
    const copia = JSON.parse(JSON.stringify(esq));
    guardarManual(editor.id, copia);
    editor.arrastre = mejor;
    lienzoEd.classList.add('arrastrando');
    lienzoEd.setPointerCapture(e.pointerId);
  });
  lienzoEd.addEventListener('pointermove', e => {
    if (!editor.arrastre) return;
    const esq = estado.cuerpo.manual[editor.id].esq;
    const [u, v] = aImagen(e);
    esq[editor.arrastre] = [u, v, 1];
    pintarEditor();
  });
  const soltar = () => { editor.arrastre = null; lienzoEd.classList.remove('arrastrando'); };
  lienzoEd.addEventListener('pointerup', soltar);
  lienzoEd.addEventListener('pointercancel', soltar);
  new ResizeObserver(() => { if (!$('editor').classList.contains('oculto')) pintarEditor(); }).observe(lienzoEd);

  /* ---------------- opciones ---------------- */
  const AJUSTES = ['resolucion', 'forma', 'suavizado', 'tolerancia', 'combinar', 'tamTextura', 'ratio', 'huecos', 'autoOrientar', 'cuerpoIA'];
  function opcionesFondo() { return { tolerancia: +$('tolerancia').value, huecos: $('huecos').checked }; }
  function opciones() {
    const forma = $('forma').value;
    return {
      ...opcionesFondo(),
      resolucion: +$('resolucion').value,
      exponente: forma === 'auto' || forma === 'caja' ? forma : +forma,
      suavizado: +$('suavizado').value,
      combinar: $('combinar').value,
      tamTextura: +$('tamTextura').value,
      ratioProfundidad: +$('ratio').value,
    };
  }
  try {
    const g = JSON.parse(localStorage.getItem('imagen3d.ajustes') || '{}');
    for (const k of AJUSTES) if (k in g) { const el = $(k); if (el.type === 'checkbox') el.checked = !!g[k]; else el.value = g[k]; }
  } catch (e) { /* sin almacenamiento */ }
  function guardarAjustes() {
    try { localStorage.setItem('imagen3d.ajustes', JSON.stringify(Object.fromEntries(AJUSTES.map(k => [k, $(k).type === 'checkbox' ? $(k).checked : $(k).value])))); } catch (e) { /* nada */ }
  }
  const salidas = () => {
    $('suavizadoV').textContent = $('suavizado').value;
    $('toleranciaV').textContent = $('tolerancia').value;
    $('ratioV').textContent = (+$('ratio').value).toFixed(2).replace('.', ',');
  };
  salidas();
  for (const k of AJUSTES) {
    $(k).addEventListener('input', salidas);
    $(k).addEventListener('change', () => {
      guardarAjustes();
      if (k === 'tolerancia' || k === 'huecos') { estado.analisis = {}; cambioVistas(false); }
      else if (k !== 'autoOrientar' && k !== 'cuerpoIA') programarGeneracion(true);
    });
  }
  for (const k of ['medidaTipo', 'medidaValor', 'medidaUnidad']) $(k).addEventListener('input', () => { if (estado.resultado) actualizarMedidas(); });

  /* ---------------- generación ---------------- */
  let temporizador = 0;
  function programarGeneracion(auto) {
    clearTimeout(temporizador);
    if (!auto) return;
    if (!estado.vistas.frente && !estado.vistas.atras) return;
    temporizador = setTimeout(generar, 350);
  }

  async function generar() {
    clearTimeout(temporizador);
    if (!estado.vistas.frente && !estado.vistas.atras) { mensaje('Falta la vista de frente (o la de atrás).', true); return; }
    if (wRecon) wRecon.terminate();
    const w = wRecon = crearWorker();
    const imagenes = {};
    for (const id of Object.keys(estado.vistas)) { const e = efectiva(id); imagenes[id] = { w: e.w, h: e.h, data: e.data }; }
    const esq = esqueletosActivos();
    if (esq) imagenes.esqueleto = esq;
    $('progreso').classList.add('activo');
    $('generar').disabled = true;
    $('generar').textContent = 'Generando…';
    progreso('Preparando', 0);
    try {
      const m = await pedirWorker(w, { tipo: 'reconstruir', imagenes, op: opciones() }, progreso);
      if (w !== wRecon) return;
      estado.resultado = m.r;
      estado.generadoAlgunaVez = true;
      mostrarResultado();
    } catch (e) {
      if (w === wRecon) mensaje(e.message, true);
    } finally {
      if (w === wRecon) {
        $('progreso').classList.remove('activo');
        $('generar').disabled = false;
        $('generar').textContent = 'Generar modelo 3D';
        w.terminate(); wRecon = null;
      }
    }
  }
  function progreso(texto, f) {
    $('progTexto').textContent = texto + '…';
    $('progBarra').style.width = Math.round(100 * f) + '%';
  }

  /* ---------------- resultado ---------------- */
  const visor = crearVisor($('gl'), $('capa2d'), $('superpuesta'));

  function escalas() {
    const r = estado.resultado;
    const c = r.caja;
    const dims = { alto: c.max[2] - c.min[2], ancho: c.max[0] - c.min[0], profundidad: c.max[1] - c.min[1] };
    const unidad = $('medidaUnidad').value;
    let valor = parseFloat(String($('medidaValor').value).replace(',', '.'));
    if (!(valor > 0)) valor = 1;
    const metrosPorU = valor * UNI[unidad] / dims[$('medidaTipo').value];
    return { metrosPorU, factor: metrosPorU / UNI[unidad], unidad, dims };
  }

  const num = (v, d) => v.toLocaleString('es', { minimumFractionDigits: d, maximumFractionDigits: d });
  const dec = v => (v >= 100 ? 0 : v >= 10 ? 1 : 2);
  const medida = (v, u) => `${num(v, dec(v))} ${ETQ[u]}`;

  function actualizarMedidas() {
    const r = estado.resultado;
    const { metrosPorU, factor, unidad, dims } = escalas();
    $('rAlto').textContent = medida(dims.alto * factor, unidad);
    $('rAncho').textContent = medida(dims.ancho * factor, unidad);
    $('rProf').textContent = medida(dims.profundidad * factor, unidad);
    $('rProfEt').textContent = r.medidas.fuenteProfundidad === 'estimada' ? 'Profundidad (estimada)' : 'Profundidad';
    const m3 = r.informe.volumen * metrosPorU ** 3;
    $('rVol').textContent = m3 < 1e-3 ? `${num(m3 * 1e6, m3 * 1e6 >= 100 ? 0 : 1)} cm³` : m3 < 1 ? `${num(m3 * 1e3, 2)} L` : `${num(m3, 2)} m³`;
    visor.setMedidas({ factor, unidad: ETQ[unidad] });
  }

  function mostrarResultado() {
    const r = estado.resultado;
    visor.cargar(r.malla, r.atlas, r.caja.min[2]);
    const imagenes = {};
    for (const id of Object.keys(r.mapas)) imagenes[id] = efectiva(id)?.canvas;
    visor.setSuperpuesta({ imagenes, mapas: r.mapas, zmin: r.caja.min[2] });
    actualizarMedidas();
    const inf = r.informe;
    $('rTri').textContent = num(inf.triangulos, 0);
    $('rForma').textContent = inf.exponente === 'caja' ? 'caja' : Math.abs(inf.exponente - 2) < 0.08 ? 'redonda' : `superelipse ${num(+inf.exponente, 1)}`;
    $('rTiempo').textContent = `${num(inf.tiempos.total / 1000, 1)} s`;
    const cu = inf.cuerpo;
    const avisosCuerpo = [];
    if (cu) {
      const brazos = Object.values(cu.brazos || {}).filter(b => b.usado).length;
      const piernas = cu.piernas && cu.piernas.usado;
      $('rCuerpo').textContent = brazos || piernas ? [brazos ? (brazos === 2 ? 'brazos' : '1 brazo') : '', piernas ? 'piernas' : ''].filter(Boolean).join(' y ') + ' separados' : 'no se pudo separar';
      for (const [n, b] of Object.entries(cu.brazos || {})) {
        if (!b.usado) avisosCuerpo.push(`No separé el brazo ${n === 'brazoIzq' ? 'izquierdo' : 'derecho'}: ${b.motivo}. Revisa su esqueleto.`);
      }
      avisosCuerpo.push(...(cu.avisos || []));
    } else $('rCuerpo').textContent = 'no';
    const filas = VISTAS.filter(v => inf.vistas[v.id]).map(v => {
      const f = inf.vistas[v.id];
      return { t: v.nombre, p: f.iou, e: `${num(100 * f.iou, 1)} % · ${num(f.errorMedioPx, 1)} px` };
    });
    pintarBarras($('barras'), filas);
    const c = inf.consistencia, cons = [];
    if (c.iouFrenteAtras != null) cons.push({ t: 'Frente ↔ atrás', p: c.iouFrenteAtras, e: `${num(100 * c.iouFrenteAtras, 1)} %` });
    if (c.iouPerfiles != null) cons.push({ t: 'Perfiles', p: c.iouPerfiles, e: `${num(100 * c.iouPerfiles, 1)} %` });
    pintarBarras($('consistencia'), cons);
    const av = $('avisos');
    av.textContent = '';
    const todos = [...inf.avisos, ...avisosCuerpo];
    const lista = todos.length ? todos : ['Sin avisos: las vistas cuadran entre sí.'];
    for (const t of lista) {
      const li = document.createElement('li');
      li.textContent = t;
      if (!todos.length) li.className = 'ok';
      av.appendChild(li);
    }
    for (const b of ['dGLB', 'dOBJ', 'dSTL']) $(b).disabled = false;
    $('dGLB').disabled = $('dOBJ').disabled = false;
  }

  function pintarBarras(cont, filas) {
    cont.textContent = '';
    for (const f of filas) {
      const d = document.createElement('div');
      d.className = 'bar';
      const t = document.createElement('span'); t.textContent = f.t;
      const riel = document.createElement('div'); riel.className = 'riel';
      const i = document.createElement('i');
      i.style.width = `${Math.max(2, 100 * f.p).toFixed(1)}%`;
      if (f.p < 0.97) i.className = 'mal';
      riel.appendChild(i);
      const e = document.createElement('em'); e.textContent = f.e;
      d.append(t, riel, e);
      cont.appendChild(d);
    }
  }

  /* ---------------- descargas ---------------- */
  let capDescargas = null;
  setTimeout(() => {
    try { capDescargas = window.claude && window.claude.use ? window.claude.use('downloads') : null; } catch (e) { capDescargas = null; }
  }, 0);
  const PERMITIDAS = /\.(stl|zip|png|jpg|jpeg)$/i;

  async function guardar(nombre, datos) {
    let dl = null;
    if (capDescargas) dl = await Promise.race([capDescargas, new Promise(r => setTimeout(() => r(null), 4000))]).catch(() => null);
    if (dl) {
      let fn = nombre, d = datos;
      if (!PERMITIDAS.test(nombre)) { d = N.crearZIP([{ nombre, datos }]); fn = nombre.replace(/\.[^.]+$/, '') + '.zip'; }
      try {
        await dl.save({ filename: fn, data: new Blob([d]) });
        mensaje(`Guardado: ${fn}`);
      } catch (e) {
        if (e && e.code === 'declined') return;
        mensaje(e && e.code === 'host_unavailable' ? 'Esta app no puede guardar archivos: abre la página en un navegador o en un ordenador.' : 'No se pudo guardar el archivo aquí.', true);
      }
      return;
    }
    const url = URL.createObjectURL(new Blob([datos]));
    const a = document.createElement('a');
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function texturaJPEG() {
    const at = estado.resultado.atlas;
    if (!at) return Promise.resolve(null);
    const c = document.createElement('canvas');
    c.width = at.S; c.height = at.S;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(at.data.buffer, at.data.byteOffset, at.data.byteLength), at.S, at.S), 0, 0);
    return new Promise(res => c.toBlob(async b => res(new Uint8Array(await b.arrayBuffer())), 'image/jpeg', 0.92));
  }

  const nombreBase = () => (estado.vistas.frente?.nombre || estado.vistas.atras?.nombre || 'modelo').replace(/\.[^.]+$/, '').replace(/[^\w\-áéíóúñ]+/gi, '_').slice(0, 40) || 'modelo';

  $('dGLB').addEventListener('click', async () => {
    const r = estado.resultado; if (!r) return;
    const { metrosPorU } = escalas();
    const jpg = await texturaJPEG();
    await guardar(`${nombreBase()}.glb`, N.crearGLB(r.malla, metrosPorU, r.caja.min[2], jpg, 'image/jpeg'));
  });
  $('dOBJ').addEventListener('click', async () => {
    const r = estado.resultado; if (!r) return;
    const { metrosPorU } = escalas();
    const jpg = await texturaJPEG();
    const { obj, mtl } = N.crearOBJ(r.malla, metrosPorU, r.caja.min[2], jpg ? 'textura.jpg' : null);
    const arch = [{ nombre: 'modelo.obj', datos: obj }, { nombre: 'modelo.mtl', datos: mtl }];
    if (jpg) arch.push({ nombre: 'textura.jpg', datos: jpg });
    await guardar(`${nombreBase()}_obj.zip`, N.crearZIP(arch));
  });
  $('dSTL').addEventListener('click', async () => {
    const r = estado.resultado; if (!r) return;
    const { metrosPorU } = escalas();
    await guardar(`${nombreBase()}.stl`, N.crearSTL(r.geometria.pos, r.geometria.ind, metrosPorU * 1000, r.caja.min[2]));
  });
  $('captura').addEventListener('click', async () => {
    const b = await visor.captura();
    if (b) await guardar(`${nombreBase()}_captura.png`, new Uint8Array(await b.arrayBuffer()));
  });

  /* ---------------- controles del visor ---------------- */
  const marcar = (grupo, attr, valor) => { for (const b of $(grupo).querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset[attr] === valor)); };
  $('modos').addEventListener('click', e => { const m = e.target.dataset.modo; if (!m) return; visor.setModo(m); marcar('modos', 'modo', m); });
  $('vistasBtn').addEventListener('click', e => { const v = e.target.dataset.vista; if (!v) return; visor.setVista(v); marcar('vistasBtn', 'vista', v); });
  visor.alCambiarVista = v => marcar('vistasBtn', 'vista', v);
  $('comparar').addEventListener('input', () => {
    const v = +$('comparar').value;
    if (v > 0 && visor.estado.vista === 'libre') { visor.setVista('frente'); marcar('vistasBtn', 'vista', 'frente'); }
    visor.setOpacidad(v);
  });
  $('cotas').addEventListener('change', () => visor.setMedidas({ mostrar: $('cotas').checked }));

  /* ---------------- carga de archivos ---------------- */
  $('archivo').addEventListener('change', async () => {
    const f = $('archivo').files[0];
    if (f && ranuraDestino) await cargarEnRanura(ranuraDestino, f);
  });
  $('cargarVarias').addEventListener('click', () => { $('archivos').value = ''; $('archivos').click(); });
  $('archivos').addEventListener('change', async () => { const fs = [...$('archivos').files]; if (fs.length) await cargarVarias(fs); });
  $('cargarHoja').addEventListener('click', () => { $('archivoHoja').value = ''; $('archivoHoja').click(); });
  $('archivoHoja').addEventListener('change', async () => {
    const f = $('archivoHoja').files[0];
    if (!f) return;
    usarPropias();
    try { await cargarHoja(f, f.name); } catch (e) { mensaje(e.message, true); }
  });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', async e => {
    e.preventDefault();
    const fs = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'));
    if (fs.length) await cargarVarias(fs);
  });
  $('generar').addEventListener('click', generar);

  function mensaje(t, error) {
    const m = $('mensaje');
    m.textContent = t || '';
    m.classList.toggle('error', !!error);
  }
  function usarPropias() {
    $('notaEjemplo').classList.add('oculto');
  }

  async function cargarEjemplo() {
    estado.vistas = {}; estado.analisis = {};
    // el pingüino no es una persona: no hace falta cargar la IA de pose
    for (const v of VISTAS) ponerVista(v.id, await aRGBA(EJEMPLO[v.id]), `pinguino_${v.id}.png`, true);
    $('medidaTipo').value = 'alto'; $('medidaValor').value = '17.4'; $('medidaUnidad').value = 'cm';
    $('notaEjemplo').textContent = 'Imágenes de muestra: un pingüino de 17,4 cm. Toca una vista para cambiarla o arrastra tus imágenes encima.';
    $('notaEjemplo').classList.remove('oculto');
    mensaje('');
    await cambioVistas(true);
  }
  async function cargarPersona() {
    estado.vistas = {}; estado.analisis = {};
    for (const id of VISTAS_CUERPO) {
      ponerVista(id, await aRGBA(EJEMPLO_HUMANO[id]), `persona_${id}.png`);
      if (typeof EJEMPLO_POSE !== 'undefined' && EJEMPLO_POSE[id]) estado.vistas[id].poseGuardada = EJEMPLO_POSE[id];
    }
    $('medidaTipo').value = 'alto'; $('medidaValor').value = '169.6'; $('medidaUnidad').value = 'cm';
    $('notaEjemplo').textContent = 'Imágenes de muestra: una persona de 169,6 cm con los brazos pegados al cuerpo de hombro a mano. La IA marca el esqueleto y el programa separa brazos y piernas.';
    $('notaEjemplo').classList.remove('oculto');
    mensaje('');
    await cambioVistas(true);
  }
  $('ejemplo').addEventListener('click', cargarEjemplo);
  $('ejemploPersona').addEventListener('click', () => cargarPersona().catch(e => mensaje(e.message, true)));

  // Arranca con el ejemplo listo para usar (salvo que se pida la hoja: #hoja)
  if (location.hash === '#hoja' && typeof EJEMPLO !== 'undefined') cargarHoja(EJEMPLO.hoja_turnaround, 'hoja_turnaround.png').catch(e => mensaje(e.message, true));
  else if (location.hash === '#persona' && typeof EJEMPLO_HUMANO !== 'undefined') cargarPersona().catch(e => mensaje(e.message, true));
  else if (typeof EJEMPLO !== 'undefined') cargarEjemplo().catch(e => mensaje(e.message, true));

  window.__imagen3d = { estado, generar, visor, detectarCuerpo, esqueletosActivos, abrirEditor };
}
