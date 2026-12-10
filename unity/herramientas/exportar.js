// Exporta la escena del juego web (jetski-vr) al proyecto de Unity.
// Uso (desde la raiz del repositorio):
//   npm install playwright && npx playwright install chromium
//   node unity/herramientas/exportar.js
// Abre el juego en un Chromium sin pantalla con la calidad de las Quest (baja), espera a que
// termine de construir la bahia y vuelca mallas, materiales, texturas y datos a
// unity/Assets/Resources/OlaTurbo. El juego web no se modifica: los dos ajustes que exponen
// objetos internos (manos, HUD, boyas) se aplican solo a la copia que sirve este script.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.resolve(__dirname, '..', '..');
const WEB = path.join(RAIZ, 'jetski-vr');
const SALIDA = path.join(RAIZ, 'unity', 'Assets', 'Resources', 'OlaTurbo');
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.md': 'text/plain' };

function servidor() {
  return new Promise((ok) => {
    const s = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
      const f = path.resolve(WEB, rel);
      if (!f.startsWith(WEB + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(res);
    });
    s.listen(0, '127.0.0.1', () => ok(s));
  });
}

function parche(src, buscar, poner) {
  if (!src.includes(buscar)) throw new Error('No se encontro el punto de enganche: ' + buscar.slice(0, 60));
  return src.replace(buscar, poner);
}

(async () => {
  const srv = await servidor();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') console.log('[pagina]', m.text()); });
  page.on('pageerror', (e) => console.log('[pagina] ERROR', e.message));

  await page.route('**/js/main.js', async (route) => {
    let src = fs.readFileSync(path.join(WEB, 'js', 'main.js'), 'utf8');
    src = parche(src, '  window.__game = {', '  window.__extra = { barHands, handsVR, hud, dome, wakes, playerRider, sky };\n  window.__game = {');
    // sin bucle de animacion: la escena queda quieta en el estado inicial
    src = parche(src, 'renderer.setAnimationLoop(frame);', 'renderer.setAnimationLoop(null);');
    route.fulfill({ contentType: 'text/javascript', body: src });
  });
  await page.route('**/js/props.js', async (route) => {
    let src = fs.readFileSync(path.join(WEB, 'js', 'props.js'), 'utf8');
    src = parche(src, '  return { colliders, updateBuoys, setLights, buoyList, canopy };',
      '  window.__props = { colliders, buoyList, lights, yMesh, rMesh };\n  return { colliders, updateBuoys, setLights, buoyList, canopy };');
    route.fulfill({ contentType: 'text/javascript', body: src });
  });

  console.log('Cargando el juego web…');
  await page.goto(base + '/index.html?calidad=baja');
  await page.waitForFunction(() => window.__game || /Error/.test(document.getElementById('progress').textContent), null, { timeout: 600000 });
  const err = await page.evaluate(() => (window.__game ? null : document.getElementById('progress').textContent));
  if (err) throw new Error(err);
  // un fotograma para que los materiales tengan sus programas (tabla DFG)
  await page.evaluate(() => { const g = window.__game; g.renderer.render(g.scene, g.camera); });
  await page.addScriptTag({ path: path.join(__dirname, 'pagina-exportar.js') });

  console.log('Exportando la escena…');
  const r = await page.evaluate(() => window.__exportar());
  const fuentes = await page.evaluate(() => window.__fuentes());
  await browser.close();
  srv.close();

  // ---- escribir ----
  fs.rmSync(SALIDA, { recursive: true, force: true });
  fs.mkdirSync(path.join(SALIDA, 'Texturas'), { recursive: true });
  fs.mkdirSync(path.join(SALIDA, 'Fuentes'), { recursive: true });
  const json = JSON.parse(r.json);

  // tabla DFG: si no se pudo leer del material, se saca del propio three.js
  if (json.tex.dfg === undefined || json.tex.dfg < 0) {
    const three = fs.readFileSync(path.join(WEB, 'js', 'three.module.min.js'), 'utf8');
    const m = three.match(/new\s+\w+\((\w+),16,16,\w+,\w+\),\w+\.name="DFG_LUT"/);
    if (!m) throw new Error('No se encontro la tabla DFG de three.js');
    const arr = three.match(new RegExp('var ' + m[1] + '=new Uint16Array\\(\\[([^\\]]*)\\]\\)'))[1].split(',').map(Number);
    json.dfg = arr;
  }

  fs.writeFileSync(path.join(SALIDA, 'escena_bin.bytes'), Buffer.from(r.bin, 'base64'));
  for (const [name, url] of Object.entries(r.pngs)) fs.writeFileSync(path.join(SALIDA, 'Texturas', name), Buffer.from(url.split(',')[1], 'base64'));
  for (const [name, src] of Object.entries(r.srcFiles)) fs.copyFileSync(path.join(WEB, 'textures', src), path.join(SALIDA, 'Texturas', name));
  const fmeta = fuentes.map((f, i) => {
    const file = `fuente_${i}.png`;
    fs.writeFileSync(path.join(SALIDA, 'Fuentes', file), Buffer.from(f.png.split(',')[1], 'base64'));
    const { png, ...rest } = f;
    return { ...rest, file };
  });
  json.fonts = fmeta;
  fs.writeFileSync(path.join(SALIDA, 'escena.json'), JSON.stringify(json));

  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  console.log(`Listo: ${json.geometries.length} mallas, ${json.materials.length} materiales, ${json.textures.length} texturas, ${json.nodes.length} nodos, binario ${mb(r.size)}`);
})().catch((e) => { console.error(e); process.exit(1); });
