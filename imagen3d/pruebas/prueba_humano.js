/*
 * Prueba de la figura humana: un maniquí con los brazos pegados al cuerpo de
 * hombro a mano (herramientas/generar_humano.js), reconstruido sin esqueleto,
 * con el esqueleto exacto y con el que detectó la IA (MediaPipe, guardado en
 * humano_mediapipe.json). Se compara con la forma real.
 *
 * Uso:  node imagen3d/pruebas/prueba_humano.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const N = require('../nucleo.js')();
const GH = require('../herramientas/generar_humano.js');
const { leerPNG } = require('./png.js');

let fallos = 0;
function comprobar(cond, msg) {
  console.log(`   ${cond ? '✓' : '✗'} ${msg}`);
  if (!cond) fallos++;
}

const ej = path.join(__dirname, '..', 'ejemplo');
const VISTAS = ['frente', 'atras', 'derecha', 'izquierda'];
const ent = {};
for (const v of VISTAS) ent[v] = leerPNG(path.join(ej, `humano_${v}.png`));

/* ---------- verdad: muestreo de la forma real ---------- */
function muestrearVerdad(F) {
  const paso = 0.4;
  let dentro = 0;
  const sup = [], parteSup = [];
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  const { min, max } = F.caja;
  for (let x = min[0]; x < max[0]; x += paso) for (let y = min[1]; y < max[1]; y += paso) for (let z = min[2]; z < max[2]; z += paso) {
    const px = x + paso / 2, py = y + paso / 2, pz = z + paso / 2;
    const d = F.sdf(px, py, pz);
    if (d < 0) {
      dentro++;
      if (px < mn[0]) mn[0] = px; if (py < mn[1]) mn[1] = py; if (pz < mn[2]) mn[2] = pz;
      if (px > mx[0]) mx[0] = px; if (py > mx[1]) mx[1] = py; if (pz > mx[2]) mx[2] = pz;
    }
    if (Math.abs(d) < paso * 0.5) {
      sup.push(px, py, pz);
      const p = F.partes(px, py, pz);
      parteSup.push(Math.min(p.brazoIzq, p.brazoDer) < Math.min(p.tronco, p.cabeza) ? 1 : 0);
    }
  }
  return { F, paso, sup, parteSup, mn, mx, vol: dentro * paso ** 3, alto: mx[2] - mn[2] + paso, centro: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2] };
}

/** Errores de una malla reconstruida frente a la verdad. */
function evaluar(res, T) {
  const { F, sup, parteSup, mn, paso, centro } = T;
  const g = res.geometria;
  const H = T.alto / (res.caja.max[2] - res.caja.min[2]);
  const cx = (res.caja.min[0] + res.caja.max[0]) / 2, cy = (res.caja.min[1] + res.caja.max[1]) / 2;
  const nv = g.pos.length / 3;
  const P = new Float64Array(g.pos.length);
  for (let i = 0; i < nv; i++) {
    P[3 * i] = (g.pos[3 * i] - cx) * H + centro[0];
    P[3 * i + 1] = (g.pos[3 * i + 1] - cy) * H + centro[1];
    P[3 * i + 2] = (g.pos[3 * i + 2] - res.caja.min[2]) * H + mn[2] - paso / 2;
  }
  // malla → verdad
  const d1 = [], d1b = [];
  for (let i = 0; i < nv; i++) {
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    const d = Math.abs(F.sdf(x, y, z));
    d1.push(d);
    const p = F.partes(x, y, z);
    if (Math.min(p.brazoIzq, p.brazoDer) < Math.min(p.tronco, p.cabeza)) d1b.push(d);
  }
  // verdad → malla (vértice más cercano, rejilla de 1 cm)
  const celda = 1, mapa = new Map();
  const clave = (i, j, k) => (i + 100) * 1e6 + (j + 100) * 1e3 + (k + 100);
  for (let i = 0; i < nv; i++) {
    const c = clave(Math.floor(P[3 * i] / celda), Math.floor(P[3 * i + 1] / celda), Math.floor(P[3 * i + 2] / celda));
    let l = mapa.get(c); if (!l) mapa.set(c, l = []); l.push(i);
  }
  const d2 = [], d2b = [];
  for (let s = 0; s < sup.length / 3; s++) {
    const x = sup[3 * s], y = sup[3 * s + 1], z = sup[3 * s + 2];
    const ci = Math.floor(x / celda), cj = Math.floor(y / celda), ck = Math.floor(z / celda);
    let best = Infinity;
    for (let r = 1; r <= 6 && best > (r - 1) * celda; r++) {
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) for (let k = ck - r; k <= ck + r; k++) {
        const l = mapa.get(clave(i, j, k)); if (!l) continue;
        for (const v of l) { const d = Math.hypot(P[3 * v] - x, P[3 * v + 1] - y, P[3 * v + 2] - z); if (d < best) best = d; }
      }
    }
    d2.push(best);
    if (parteSup[s]) d2b.push(best);
  }
  const media = a => a.reduce((p, q) => p + q, 0) / a.length;
  const p95 = a => { const b = a.slice().sort((p, q) => p - q); return b[Math.floor(b.length * 0.95)]; };
  return {
    vol: res.informe.volumen * H ** 3,
    m2r: media(d1) * 10, m2r95: p95(d1) * 10, r2m: media(d2) * 10, r2m95: p95(d2) * 10,
    brazoM2r: media(d1b) * 10, brazoR2m: media(d2b) * 10, brazoR2m95: p95(d2b) * 10,
  };
}

function informe(nombre, res, e, T, ms) {
  console.log(`\n▶ ${nombre}  ${res.informe.triangulos} triángulos  ${ms} ms`);
  console.log(`   volumen ${(e.vol / 1000).toFixed(2)} L (error ${(100 * (e.vol - T.vol) / T.vol).toFixed(1)}%)`);
  console.log(`   superficie: malla→real ${e.m2r.toFixed(2)} mm (p95 ${e.m2r95.toFixed(1)}) · real→malla ${e.r2m.toFixed(2)} mm (p95 ${e.r2m95.toFixed(1)})`);
  console.log(`   brazos:     malla→real ${e.brazoM2r.toFixed(2)} mm · real→malla ${e.brazoR2m.toFixed(2)} mm (p95 ${e.brazoR2m95.toFixed(1)})`);
  console.log('   ' + Object.entries(res.informe.vistas).map(([n, v]) => `${n} IoU ${(100 * v.iou).toFixed(2)}%`).join(' · '));
}

const G = GH.figura();
const verdad = muestrearVerdad(G);
console.log(`Verdad: alto ${verdad.alto.toFixed(1)} cm, volumen ${(verdad.vol / 1000).toFixed(2)} L`);

function convertirGT() {
  const e = JSON.parse(fs.readFileSync(path.join(ej, 'humano_esqueleto.json'), 'utf8'));
  const out = {};
  for (const v of VISTAS) out[v] = Object.fromEntries(Object.entries(e.vistas[v]).map(([k, p]) => [k, [p[0], p[1], 1]]));
  return out;
}
function convertirIA() {
  const e = JSON.parse(fs.readFileSync(path.join(__dirname, 'humano_mediapipe.json'), 'utf8'));
  const out = {};
  for (const v of VISTAS) if (e[v] && e[v].length) out[v] = N.esqueletoDesdePose(e[v]);
  return out;
}

const casos = [
  ['sin esqueleto (forma normal)', null],
  ['esqueleto exacto', convertirGT()],
  ['esqueleto de la IA (MediaPipe)', convertirIA()],
];
const resultados = {};
for (const [nombre, esq] of casos) {
  const t0 = Date.now();
  const res = N.reconstruir({ ...ent, esqueleto: esq }, { resolucion: 256, textura: false });
  const ms = Date.now() - t0;
  const e = evaluar(res, verdad);
  resultados[nombre] = { e, res };
  informe(nombre, res, e, verdad, ms);
  if (res.informe.cuerpo) console.log('   cuerpo: ' + JSON.stringify(res.informe.cuerpo));
  const dir = path.join(__dirname, 'salida');
  fs.mkdirSync(dir, { recursive: true });
  const g = res.geometria;
  fs.writeFileSync(path.join(dir, `humano_${esq ? (nombre.includes('IA') ? 'ia' : 'exacto') : 'normal'}.stl`), N.crearSTL(g.pos, g.ind, verdad.alto * 10, res.caja.min[2]));
}

console.log('\n▶ Comprobaciones');
const base = resultados['sin esqueleto (forma normal)'].e;
for (const k of ['esqueleto exacto', 'esqueleto de la IA (MediaPipe)']) {
  const { e, res } = resultados[k];
  comprobar(e.brazoR2m < base.brazoR2m * 0.75, `${k}: brazos más fieles (${e.brazoR2m.toFixed(2)} mm frente a ${base.brazoR2m.toFixed(2)} mm sin esqueleto)`);
  comprobar(e.r2m <= base.r2m && e.m2r <= base.m2r * 1.05, `${k}: el resto no empeora`);
  comprobar(Math.min(...Object.values(res.informe.vistas).map(v => v.iou)) > 0.985, `${k}: siluetas intactas en las 4 vistas`);
  comprobar(res.informe.cuerpo && res.informe.cuerpo.brazos.brazoIzq.usado && res.informe.cuerpo.brazos.brazoDer.usado, `${k}: los dos brazos separados`);
  // entre brazo y cintura se ve el fondo (8 huecos cerrados, ~500 px en frente y espalda): no se rellenan
  comprobar(res.informe.cuerpo && res.informe.cuerpo.huecosAbiertos >= 400, `${k}: huecos entre brazo y cintura abiertos (${res.informe.cuerpo && res.informe.cuerpo.huecosAbiertos} px)`);
}

/* ---------- un estampado blanco en el pecho no es un hueco ---------- */
{
  const img = { w: ent.frente.w, h: ent.frente.h, data: Uint8ClampedArray.from(ent.frente.data) };
  const esq = convertirGT().frente;
  const cx = Math.round((esq.hombroIzq[0] + esq.hombroDer[0]) / 2);
  const cy = Math.round(esq.hombroIzq[1] + 0.35 * (esq.caderaIzq[1] - esq.hombroIzq[1]));
  const fondo = [0, 1, 2].map(c => img.data[c]);
  const logo = [];
  for (let y = cy - 10; y < cy + 10; y++) for (let x = cx - 12; x < cx + 12; x++) {
    const i = y * img.w + x; logo.push(i);
    for (let c = 0; c < 3; c++) img.data[4 * i + c] = fondo[c];
  }
  const seg = N.segmentar(img, {});
  const v = { img, mask: seg.mask, fondo: seg.fondo };
  const abiertos = N.abrirHuecosCuerpo(v, esq);
  comprobar(logo.every(i => v.mask[i] === 1), 'un estampado del color del fondo en el pecho sigue siendo cuerpo');
  comprobar(abiertos >= 200, `los huecos reales sí se abren a la vez (${abiertos} px)`);
}

/* ---------- otras poses, con un esqueleto con ruido como el de la IA (±2 cm) ---------- */
let semilla = 7;
const azar = () => { semilla = (semilla * 16807) % 2147483647; return semilla / 2147483647 - 0.5; };
for (const [titulo, opciones] of [['brazos en A y piernas juntas', { brazos: 'A', piernas: 'juntas' }]]) {
  console.log(`\n▶▶ ${titulo}`);
  const F = GH.figura(opciones);
  const T = muestrearVerdad(F);
  const { imgs, esqueleto } = GH.vistasDe(F, 0.7);
  const e2 = {};
  for (const v of VISTAS) e2[v] = GH.aRGBA(imgs[v]);
  const ruido = {};
  for (const v of VISTAS) {
    const px = GH.CONF[v][2] * 0.7;
    ruido[v] = Object.fromEntries(Object.entries(esqueleto.vistas[v]).map(([k, p]) => [k, [p[0] + 4 * azar() * px, p[1] + 4 * azar() * px, 1]]));
  }
  const r0 = N.reconstruir(e2, { resolucion: 256, textura: false });
  const ev0 = evaluar(r0, T);
  informe('sin esqueleto', r0, ev0, T, 0);
  const r1 = N.reconstruir({ ...e2, esqueleto: ruido }, { resolucion: 256, textura: false });
  const ev1 = evaluar(r1, T);
  informe('esqueleto con ruido', r1, ev1, T, 0);
  console.log('   cuerpo: ' + JSON.stringify(r1.informe.cuerpo));
  comprobar(ev1.brazoR2m < ev0.brazoR2m * 0.8, `${titulo}: brazos más fieles (${ev1.brazoR2m.toFixed(2)} frente a ${ev0.brazoR2m.toFixed(2)} mm)`);
  comprobar(ev1.r2m < ev0.r2m && ev1.m2r < ev0.m2r * 1.05, `${titulo}: el conjunto mejora o se mantiene`);
  comprobar(Math.abs(ev1.vol - T.vol) / T.vol < 0.04, `${titulo}: volumen dentro de ±4 %`);
  // en figuras delgadas a poca resolución el IoU baja por los bordes: se exige no empeorar y error de contorno < 1 px
  const vistasOK = Object.entries(r1.informe.vistas).every(([n, v]) => v.iou >= r0.informe.vistas[n].iou - 0.003 && v.errorMedioPx < 1);
  comprobar(vistasOK, `${titulo}: siluetas intactas (${Object.entries(r1.informe.vistas).map(([n, v]) => `${n} ${v.errorMedioPx.toFixed(2)} px`).join(', ')})`);
  comprobar(r1.informe.cuerpo.piernas.usado && r1.informe.cuerpo.piernas.filasCortadas > 50, `${titulo}: piernas juntas separadas por su costura`);
  fs.writeFileSync(path.join(__dirname, 'salida', 'humano_A_juntas.stl'), N.crearSTL(r1.geometria.pos, r1.geometria.ind, T.alto * 10, r1.caja.min[2]));
}

console.log(fallos ? `\n${fallos} comprobación(es) fallaron` : '\nTodo correcto');
process.exit(fallos ? 1 : 0);
