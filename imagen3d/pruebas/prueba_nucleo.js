/*
 * Pruebas del núcleo con formas de geometría exactamente conocida.
 * Ejecutar:  node imagen3d/pruebas/prueba_nucleo.js
 *
 * Cada forma se "fotografía" en vistas ortográficas (a escalas y encuadres
 * distintos a propósito), se reconstruye y se compara con la verdad:
 * medidas, volumen y coincidencia de siluetas.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const Nucleo3D = require('../nucleo.js');
const N = Nucleo3D();

const CAMARAS = {
  frente: { adelante: [0, 1, 0], der: [1, 0, 0], arr: [0, 0, 1] },
  atras: { adelante: [0, -1, 0], der: [-1, 0, 0], arr: [0, 0, 1] },
  derecha: { adelante: [1, 0, 0], der: [0, -1, 0], arr: [0, 0, 1] },
  izquierda: { adelante: [-1, 0, 0], der: [0, 1, 0], arr: [0, 0, 1] },
  arriba: { adelante: [0, 0, -1], der: [1, 0, 0], arr: [0, 1, 0] },
};

/** Render ortográfico de una función de distancia: delante rojo, detrás azul, fondo blanco. */
function render(sdf, vista, { w, h, px, centro }) {
  const c = CAMARAS[vista];
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) {
    const a = (u + 0.5 - w / 2) / px, b = (h / 2 - (v + 0.5)) / px;
    const o = [0, 1, 2].map(k => centro[k] + a * c.der[k] + b * c.arr[k] - 60 * c.adelante[k]);
    let t = 0, p = o;
    let golpe = false;
    for (let it = 0; it < 400 && t < 120; it++) {
      p = o.map((x, k) => x + t * c.adelante[k]);
      const d = sdf(p);
      if (d < 1e-4) { golpe = true; break; }
      t += Math.max(d * 0.8, 2e-3);
    }
    if (!golpe) continue;
    const i = (v * w + u) * 4;
    const delante = p[1] < 0;
    data[i] = delante ? 220 : 40; data[i + 1] = delante ? 50 : 70; data[i + 2] = delante ? 40 : 200;
  }
  return { w, h, data };
}

const len = (x, y, z = 0) => Math.hypot(x, y, z);
const FORMAS = {
  elipsoide: { sdf: p => { const k0 = len(p[0] / 4, p[1] / 2.5, (p[2] - 8) / 8), k1 = len(p[0] / 16, p[1] / 6.25, (p[2] - 8) / 64); return k0 * (k0 - 1) / k1; }, vol: 4 / 3 * Math.PI * 4 * 2.5 * 8, dims: [8, 5, 16] },
  cilindro: { sdf: p => { const dx = len(p[0], p[1]) - 3, dz = Math.abs(p[2] - 5) - 5; return Math.min(Math.max(dx, dz), 0) + len(Math.max(dx, 0), Math.max(dz, 0)); }, vol: Math.PI * 9 * 10, dims: [6, 6, 10] },
  caja: { sdf: p => { const q = [Math.abs(p[0]) - 3, Math.abs(p[1]) - 2, Math.abs(p[2] - 5) - 5]; return len(...q.map(v => Math.max(v, 0))) + Math.min(Math.max(...q), 0); }, vol: 6 * 4 * 10, dims: [6, 4, 10] },
  esfera: { sdf: p => len(p[0], p[1], p[2] - 4) - 4, vol: 4 / 3 * Math.PI * 64, dims: [8, 8, 8] },
  dosEsferas: { sdf: p => Math.min(len(p[0] - 3, p[1], p[2] - 2) - 2, len(p[0] + 3, p[1], p[2] - 2) - 2), vol: 2 * 4 / 3 * Math.PI * 8, dims: [10, 4, 4] },
};
// jarrón de revolución: r(z) = 2 + 0.8 sin(0.6 z), z en [0, 10]
const rJarron = z => 2 + 0.8 * Math.sin(0.6 * z);
FORMAS.jarron = {
  sdf: p => Math.max((len(p[0], p[1]) - rJarron(p[2])) * 0.8, -p[2], p[2] - 10),
  vol: (() => { let v = 0; const n = 20000; for (let i = 0; i < n; i++) { const z = (i + 0.5) * 10 / n; v += Math.PI * rJarron(z) ** 2 * 10 / n; } return v; })(),
  dims: [2 * (2 + 0.8), 2 * (2 + 0.8), 10],
};

// Cada vista con escala y encuadre distintos: el programa debe medirlas solo.
const ENCUADRES = {
  frente: { w: 300, h: 340, px: 18, d: [0, 0, 0] },
  atras: { w: 280, h: 330, px: 16.5, d: [0.4, 0, 0.3] },
  derecha: { w: 260, h: 300, px: 15, d: [0, -0.3, -0.2] },
  izquierda: { w: 270, h: 320, px: 16, d: [0, 0.2, 0.1] },
  arriba: { w: 280, h: 280, px: 17, d: [0.2, -0.1, 0] },
};

function fotos(forma, vistas) {
  const f = FORMAS[forma];
  const c = [0, 0, f.dims[2] / 2];
  const out = {};
  for (const v of vistas) {
    const e = ENCUADRES[v];
    const escala = 12 / Math.max(...f.dims);
    out[v] = render(f.sdf, v, { w: e.w, h: e.h, px: e.px * escala, centro: [c[0] + e.d[0], c[1] + e.d[1], c[2] + e.d[2]] });
  }
  return out;
}

let fallos = 0;
function comprobar(cond, msg) {
  if (cond) console.log('   ✓ ' + msg);
  else { console.log('   ✗ ' + msg); fallos++; }
}

function caso(nombre, forma, vistas, op, limites) {
  const f = FORMAS[forma];
  const t0 = Date.now();
  const res = N.reconstruir(fotos(forma, vistas), { resolucion: 160, textura: false, ...op });
  const H = f.dims[2];
  const vol = res.informe.volumen * H ** 3;
  const errVol = (vol - f.vol) / f.vol;
  const caja = res.caja;
  const dims = [0, 1, 2].map(k => (caja.max[k] - caja.min[k]) * H);
  const errDims = dims.map((d, k) => (d - f.dims[k]) / f.dims[k]);
  console.log(`\n▶ ${nombre}  [${vistas.join(', ')}]  exponente=${res.informe.exponente}  ${res.informe.triangulos} triángulos  ${Date.now() - t0} ms`);
  console.log(`   medidas ${dims.map(d => d.toFixed(2)).join(' × ')}  (real ${f.dims.join(' × ')})   volumen ${vol.toFixed(1)} (real ${f.vol.toFixed(1)}, error ${(100 * errVol).toFixed(2)}%)`);
  const fid = Object.entries(res.informe.vistas).map(([n, v]) => `${n} IoU ${(100 * v.iou).toFixed(2)}% err ${v.errorMedioPx.toFixed(2)}px`);
  console.log('   ' + fid.join(' · '));
  if (res.informe.avisos.length) console.log('   avisos: ' + res.informe.avisos.join(' | '));
  if (limites.vol !== undefined) comprobar(Math.abs(errVol) <= limites.vol, `volumen dentro de ±${(100 * limites.vol).toFixed(1)}%`);
  if (limites.volMin !== undefined) comprobar(errVol >= limites.volMin, `volumen sobreestimado al menos ${(100 * limites.volMin).toFixed(0)}% (casco visual clásico)`);
  comprobar(errDims.every(e => Math.abs(e) <= (limites.dims ?? 0.01)), `medidas dentro de ±${(100 * (limites.dims ?? 0.01)).toFixed(1)}%`);
  const iouMin = Math.min(...Object.values(res.informe.vistas).map(v => v.iou));
  comprobar(iouMin >= (limites.iou ?? 0.985), `siluetas coinciden (IoU mínimo ${(100 * iouMin).toFixed(2)}%)`);
  return res;
}

console.log('Imagen3D · pruebas del núcleo');

caso('Elipsoide desde frente + perfil', 'elipsoide', ['frente', 'derecha'], {}, { vol: 0.02 });
caso('Cilindro desde 4 vistas', 'cilindro', ['frente', 'atras', 'derecha', 'izquierda'], {}, { vol: 0.02 });
caso('Cilindro con casco visual clásico (comparación)', 'cilindro', ['frente', 'atras', 'derecha', 'izquierda'], { exponente: 'caja' }, { volMin: 0.2 });
caso('Caja con vista de arriba (forma automática)', 'caja', ['frente', 'derecha', 'arriba'], { exponente: 'auto' }, { vol: 0.015 });
caso('Esfera con vista de arriba (forma automática)', 'esfera', ['frente', 'derecha', 'arriba'], { exponente: 'auto' }, { vol: 0.03 });
caso('Dos piezas separadas', 'dosEsferas', ['frente', 'derecha'], {}, { vol: 0.03 });
caso('Jarrón solo con el frente (revolución)', 'jarron', ['frente'], { ratioProfundidad: 1 }, { vol: 0.02, dims: 0.012 });
// (la profundidad mide solo 56 px en estas imágenes de prueba: ±0,5 px ya es ±0,9 %)
caso('Elipsoide a alta resolución', 'elipsoide', ['frente', 'atras', 'derecha', 'izquierda'], { resolucion: 320 }, { vol: 0.01, dims: 0.01 });

console.log('\n▶ Orientación automática de perfiles');
{
  // un elipsoide con «nariz» para que frente y atrás se distingan
  const sdf = p => Math.min(FORMAS.elipsoide.sdf(p), len(p[0], p[1] + 2.6, p[2] - 12) - 1);
  FORMAS.conNariz = { sdf, vol: 0, dims: [8, 5.6, 16] };
  const fs4 = fotos('conNariz', ['frente', 'atras', 'derecha', 'izquierda']);
  const bien = N.analizar(fs4, {});
  comprobar(!bien.sugerencias.intercambiar && !(bien.sugerencias.voltear || []).length, 'perfiles bien orientados: no propone cambios');
  const mal = N.analizar({ ...fs4, derecha: N.espejar(fs4.derecha) }, {});
  comprobar((mal.sugerencias.voltear || []).includes('derecha'), 'perfil derecho al revés: propone voltearlo');
  const cruz = N.analizar({ ...fs4, derecha: fs4.izquierda, izquierda: fs4.derecha }, {});
  comprobar(cruz.sugerencias.intercambiar === true, 'perfiles intercambiados: propone intercambiarlos');

  console.log('\n▶ Separar hoja de turnaround');
  const orden = ['frente', 'derecha', 'atras', 'izquierda'];
  const piezas = orden.map(v => render(sdf, v, { w: 220, h: 300, px: 16, centro: [0, 0, 8] }));
  const W = piezas.reduce((s, p) => s + p.w, 0), H = 300;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  let x0 = 0;
  for (const p of piezas) {
    for (let y = 0; y < H; y++) data.set(p.data.subarray(y * p.w * 4, (y + 1) * p.w * 4), (y * W + x0) * 4);
    x0 += p.w;
  }
  const sep = N.separarHoja({ w: W, h: H, data }, {});
  const asign = sep.map(p => p.vista);
  console.log('   piezas: ' + asign.join(', '));
  comprobar(sep.length === 4, 'encuentra 4 piezas');
  comprobar(asign[0] === 'frente' && asign[2] === 'atras' && ['derecha', 'izquierda'].includes(asign[1]) && ['derecha', 'izquierda'].includes(asign[3]), 'reconoce frente/atrás y los dos perfiles');
}

console.log('\n▶ Exportadores');
{
  const res = N.reconstruir(fotos('cilindro', ['frente', 'derecha']), { resolucion: 96, tamTextura: 512 });
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const glb = N.crearGLB(res.malla, 0.1, res.caja.min[2], jpg, 'image/jpeg');
  const dv = new DataView(glb.buffer);
  comprobar(dv.getUint32(0, true) === 0x46546c67 && dv.getUint32(8, true) === glb.length, 'GLB: cabecera y longitud correctas');
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jl)));
  comprobar(json.accessors[0].count === res.malla.pos.length / 3 && json.images?.length === 1, 'GLB: accesores e imagen incrustada');
  comprobar(Math.abs(json.accessors[0].max[1] - json.accessors[0].min[1] - 0.1) < 0.002, 'GLB: altura escalada a metros (0.1 m)');
  const stl = N.crearSTL(res.malla.pos, res.malla.ind, 100, res.caja.min[2]);
  comprobar(stl.length === 84 + 50 * res.malla.ind.length / 3, 'STL: tamaño binario correcto');
  const zip = N.crearZIP([{ nombre: 'a.txt', datos: 'hola' }, { nombre: 'b.bin', datos: new Uint8Array([1, 2, 3]) }]);
  comprobar(new DataView(zip.buffer).getUint32(0, true) === 0x04034b50, 'ZIP: firma correcta');
  const dir = path.join(__dirname, 'salida');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'cilindro.glb'), glb);
  fs.writeFileSync(path.join(dir, 'cilindro.stl'), stl);
  fs.writeFileSync(path.join(dir, 'prueba.zip'), zip);
}

/* ---------- Pingüino de ejemplo (imágenes PNG reales) ---------- */
function leerPNG(archivo) {
  const b = fs.readFileSync(archivo);
  let p = 8, w = 0, h = 0, tipo = 0;
  const idat = [];
  while (p < b.length) {
    const L = b.readUInt32BE(p), t = b.toString('ascii', p + 4, p + 8);
    const d = b.subarray(p + 8, p + 8 + L);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); tipo = d[9]; if (d[8] !== 8) throw new Error('solo 8 bits'); }
    if (t === 'IDAT') idat.push(d);
    p += 12 + L;
  }
  const bpp = { 2: 3, 6: 4, 0: 1, 4: 2 }[tipo];
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * bpp, px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const r = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, up = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v;
      if (f === 0) v = r; else if (f === 1) v = r + a; else if (f === 2) v = r + up; else if (f === 3) v = r + ((a + up) >> 1);
      else { const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c); v = r + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c); }
      px[y * stride + x] = v & 255;
    }
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (bpp >= 3) { data[4 * i] = px[i * bpp]; data[4 * i + 1] = px[i * bpp + 1]; data[4 * i + 2] = px[i * bpp + 2]; data[4 * i + 3] = bpp === 4 ? px[i * bpp + 3] : 255; }
    else { data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = px[i * bpp]; data[4 * i + 3] = bpp === 2 ? px[i * bpp + 1] : 255; }
  }
  return { w, h, data };
}

const carpetaEj = path.join(__dirname, '..', 'ejemplo');
if (fs.existsSync(path.join(carpetaEj, 'arriba.png'))) {
  console.log('\n▶ Pingüino de ejemplo (PNG)');
  const ent = {};
  for (const v of N.NOMBRES) ent[v] = leerPNG(path.join(carpetaEj, v + '.png'));
  const an = N.analizar(ent, {});
  comprobar(!an.sugerencias.intercambiar && !(an.sugerencias.voltear || []).length, 'orientación de los perfiles correcta');
  for (const pedido of ['auto', 'caja']) {
    const t0 = Date.now();
    const res = N.reconstruir(ent, { resolucion: 256, exponente: pedido, tamTextura: 2048 });
    const exp = res.informe.exponente;
    if (pedido === 'auto') comprobar(exp === 2, `forma automática: sección redonda (exponente ${exp})`);
    const H = 14.2 + 3.2; // altura real del pingüino en cm (cabeza hasta la planta de los pies)
    const dims = [0, 1, 2].map(k => (res.caja.max[k] - res.caja.min[k]) * H);
    console.log(`   exponente ${exp}: ${dims.map(d => d.toFixed(2)).join(' × ')} cm · volumen ${(res.informe.volumen * H ** 3).toFixed(0)} cm³ · ${res.informe.triangulos} triángulos · ${Date.now() - t0} ms`);
    console.log('   ' + Object.entries(res.informe.vistas).map(([n, v]) => `${n} IoU ${(100 * v.iou).toFixed(2)}% err ${v.errorMedioPx.toFixed(2)}px uso ${(100 * v.uso).toFixed(0)}%`).join(' · '));
    if (res.informe.avisos.length) console.log('   avisos: ' + res.informe.avisos.join(' | '));
    const dir = path.join(__dirname, 'salida');
    fs.mkdirSync(dir, { recursive: true });
    const g = res.geometria;
    fs.writeFileSync(path.join(dir, `pinguino_${exp}.stl`), N.crearSTL(g.pos, g.ind, H * 10, res.caja.min[2]));
    fs.writeFileSync(path.join(dir, `pinguino_${exp}.json`), JSON.stringify({ H, base: res.caja.min[2], pos: Array.from(g.pos), ind: Array.from(g.ind) }));
    if (pedido === 'auto') comprobar(Math.min(...Object.values(res.informe.vistas).map(v => v.iou)) > 0.98, 'pingüino: siluetas coinciden en las 5 vistas');
  }
}

console.log(fallos ? `\n${fallos} comprobación(es) fallaron` : '\nTodo correcto');
process.exit(fallos ? 1 : 0);
