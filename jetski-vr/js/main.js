// Ola Turbo VR: carrera de motos de agua en una bahia tropical (WebXR + three.js).
import * as THREE from 'three';
import { clamp, damp, rng, srgbVec, smoothstep } from './util.js';
import { sea, syncWaveUniforms, waveHeight } from './waves.js';
import { makeFoamTexture } from './textures.js';
import { makeOceanMaps } from './ocean.js';
import { createHeightField, bakeSunSky, applyBakedLight, bakeTopView } from './raytrace.js';
import { createSky, createSkyDome, SUN_DIR } from './sky.js';
import { createTrack, GATE_HALF } from './track.js';
import { createTerrain } from './terrain.js';
import { createWater } from './water.js';
import { createProps } from './props.js';
import { loadNatureTextures } from './vegetation.js';
import { buildJetski, buildPlayerRider, gloveGeometry, EYE, GRIP_X, GRIP_Y, GRIP_Z } from './jetski.js';
import { createGloveHand, mountOnBar } from './hands.js';
import { Craft, collideCrafts, LAPS } from './craft.js';
import { driveAI } from './ai.js';
import { createSpray, emitCraftSpray, emitSplash, createWakes } from './effects.js';
import { createHUD, fmtTime } from './hud.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';

const PAGES_URL = 'https://togashi16.github.io/QuestNitidez/';
const FLAT_EYE = new THREE.Vector3(0, -0.14, -0.08), FLAT_PITCH = -0.36;
const $ = (id) => document.getElementById(id);
const ui = {
  loading: $('loading'), progress: $('progress'), menu: $('menu'), vrBtn: $('btn-vr'), playBtn: $('btn-play'),
  freeBtn: $('btn-free'), vrNote: $('vr-note'), pause: $('pause'), touch: $('touch'), drops: $('drops'), hint: $('hint'),
};
const isQuest = /OculusBrowser|Quest|Pacific/i.test(navigator.userAgent);
const qParam = new URLSearchParams(location.search).get('calidad');
const quality = qParam === 'alta' ? 1 : qParam === 'baja' ? 0.5 : isQuest ? 0.5 : 1;
const R = rng(99);
const tick = () => new Promise((r) => setTimeout(r, 0));
const say = async (t) => { ui.progress.textContent = t; await tick(); };

const state = { maxDt: 0.05, autopilot: false, mode: 'menu', paused: false, raceTime: 0, countdown: 0, lastCount: 4, cam: 'fp', vr: false, tilt: 0.35, recenterAt: -1, results: null };

async function boot() {
  await say('Preparando el motor gráfico…');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local');
  renderer.xr.setFramebufferScaleFactor(1.0);
  document.body.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const FOG_HEX = 0xc4dcea, FOG_D = 0.00046;
  scene.fog = new THREE.FogExp2(FOG_HEX, FOG_D);
  const fogSrgb = srgbVec(FOG_HEX);

  const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 7000);
  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x5f7f4a, 1.25);
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.5);
  sun.position.copy(SUN_DIR).multiplyScalar(100);
  // sombras dinamicas del sol: la moto, el piloto y los guantes (en calidad alta tambien los rivales cercanos)
  const SHADOW_R = quality >= 1 ? 16 : 3.2;
  sun.castShadow = true;
  sun.shadow.mapSize.set(quality >= 1 ? 2048 : 1024, quality >= 1 ? 2048 : 1024);
  Object.assign(sun.shadow.camera, { left: -SHADOW_R, right: SHADOW_R, top: SHADOW_R, bottom: -SHADOW_R, near: 1, far: 80 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.012;
  scene.add(hemi, sun, sun.target);

  await say('Pintando el cielo tropical…');
  const sky = createSky(renderer);
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
  cubeRT.fromEquirectangularTexture(renderer, sky.texture);
  const envMap = cubeRT.texture;
  // reflejos dinamicos de las motos y los guantes: cubo del entorno real (cielo, isla, agua y
  // rivales) capturado alrededor del jugador, una cara por fotograma, y prefiltrado por
  // rugosidad (PMREM) al completar las seis caras
  const ENV_RES = quality >= 1 ? 256 : 128;
  const liveEnvRT = new THREE.WebGLCubeRenderTarget(ENV_RES, { type: THREE.HalfFloatType, generateMipmaps: false });
  const envCam = new THREE.CubeCamera(0.3, 6000, liveEnvRT);
  const dome = createSkyDome(sky.texture, fogSrgb);
  // el cubo arranca con el cielo (no en negro): asi las motos nunca se ven oscuras mientras
  // llega la primera captura del entorno real
  const seedScene = new THREE.Scene();
  seedScene.add(dome);
  envCam.update(renderer, seedScene);
  scene.add(dome);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const liveEnvPM = pmrem.fromCubemap(liveEnvRT.texture);
  const liveEnv = liveEnvPM.texture;
  // un texel no finito (NaN o infinito de algun shader en ciertas GPU moviles) se extenderia por
  // todo el mapa prefiltrado al desenfocarlo y dejaria negras todas las motos: se anula al copiarlo
  const cubeMat = pmrem._cubemapMaterial;
  const CUBE_READ = 'gl_FragColor = textureCube( envMap, vec3( flipEnvMap * vOutputDirection.x, vOutputDirection.yz ) );';
  if (cubeMat && cubeMat.fragmentShader.includes(CUBE_READ)) {
    cubeMat.fragmentShader = cubeMat.fragmentShader.replace(CUBE_READ, `
      vec3 c = textureCube( envMap, vec3( flipEnvMap * vOutputDirection.x, vOutputDirection.yz ) ).rgb;
      float s = c.r + c.g + c.b;
      c = ( isnan( s ) || isinf( s ) ) ? vec3( 0.0 ) : clamp( c, vec3( 0.0 ), vec3( 512.0 ) );
      gl_FragColor = vec4( c, 1.0 );`);
    cubeMat.needsUpdate = true;
    pmrem.fromCubemap(liveEnvRT.texture, liveEnvPM);
  }

  await say('Trazando el circuito de boyas…');
  const track = createTrack();

  await say('Descargando hojas, cortezas y rocas…');
  const nature = await loadNatureTextures(renderer).catch((e) => { console.warn('Sin texturas de naturaleza:', e); return null; });

  await say('Levantando la isla…');
  const terrain = createTerrain(track, quality, nature);
  scene.add(terrain.mesh);

  await say('Plantando palmeras y llenando las gradas…');
  const props = createProps({ scene, terrain, track, quality, renderer, nature });

  // trazado de rayos de la luz: sombras de las colinas y luz del cielo para todo el paisaje
  await say('Trazando rayos de sol sobre la isla…');
  const hf = createHeightField(terrain, quality >= 1 ? 512 : 384, props.canopy);
  const islandLight = bakeSunSky(renderer, hf, SUN_DIR, quality >= 1 ? 512 : 384);
  scene.traverse((o) => {
    if (!o.isMesh || o === dome) return;
    const m = o.material;
    if (m && (m.isMeshLambertMaterial || m.isMeshPhongMaterial)) applyBakedLight(m, islandLight, { translucent: m.alphaTest > 0 });
  });

  await say('Llenando el océano…');
  const ocean = makeOceanMaps(quality >= 1 ? 512 : 256);
  const foamTex = makeFoamTexture();
  const water = createWater({
    skyTex: sky.texture, normalMap: ocean.normal, causTex: ocean.caustics, foamTex, hf, light: islandLight,
    sunDir: SUN_DIR, fogColor: fogSrgb, fogDensity: FOG_D, quality,
  });
  scene.add(water.mesh);
  // vista cenital iluminada de la isla para los reflejos y el fondo que traza el agua
  water.uniforms.uAlb.value = bakeTopView(renderer, scene, hf.rect, quality >= 1 ? 1024 : 512, [water.mesh, dome]);

  await say('Preparando las motos de agua…');
  const RIVALS = [
    { name: 'Marina', number: '12', stripe: 0xffc400, side: 0x1b1b1b, suit: 0x23252b, vest: 0xffc400, helmet: 0xffd400, color: '#ffd400', skill: 0.99 },
    { name: 'Kai', number: '23', stripe: 0xe8322b, side: 0x1c1c1c, suit: 0x2a2a2a, vest: 0xe8322b, helmet: 0xffffff, color: '#ff5a48', skill: 0.98 },
    { name: 'Tiago', number: '31', stripe: 0x22c06a, side: 0x14361f, suit: 0x1f2a24, vest: 0x22c06a, helmet: 0x22c06a, color: '#4be37a', skill: 0.97 },
    { name: 'Leia', number: '44', stripe: 0xff6fb0, side: 0x2a1b26, suit: 0x2b1d2a, vest: 0xff6fb0, helmet: 0xffffff, color: '#ff8cc3', skill: 0.96 },
    { name: 'Bruno', number: '58', stripe: 0xff8a2a, side: 0x2a1c10, suit: 0x2c241d, vest: 0xff8a2a, helmet: 0x111111, color: '#ffa04a', skill: 0.945 },
  ];
  const crafts = [];
  const PLAYER_LOOK = { cowl: 0x078fa8, accent: 0xc6ef1d, decal: 0x17a6da };
  const playerParts = buildJetski({ ...PLAYER_LOOK, player: true, number: '07', hq: quality >= 1, lowTex: quality < 1 }, liveEnv);
  const playerRider = buildPlayerRider(liveEnv);
  playerRider.visible = false;
  playerParts.body.add(playerRider);
  const player = new Craft({ name: 'Tú', parts: playerParts, isPlayer: true, color: '#ffffff' });
  player.lane = 0; player.lanePhase = 0; player.corner = 0.85;
  crafts.push(player);
  scene.add(playerParts.root);
  RIVALS.forEach((r, i) => {
    const parts = buildJetski({ ...r, lowTex: quality < 1 }, liveEnv);
    const c = new Craft({ name: r.name, parts, color: r.color, skill: r.skill });
    c.lane = [-6, 5, -2, 7, -8][i];
    c.lanePhase = i * 1.7;
    c.corner = 0.82 + r.skill * 0.08;
    crafts.push(c);
    scene.add(parts.root);
  });
  const rivals = crafts.slice(1);
  const hullCol = new THREE.Color(), riderCol = new THREE.Color();
  // color medio de cada moto para sus reflejos trazados en el agua: casco negro y capó de color
  water.setCraftColors(0, hullCol.set(0x111316).lerp(new THREE.Color(PLAYER_LOOK.cowl), 0.3), riderCol.set(0x2a54b8));
  RIVALS.forEach((r, i) => water.setCraftColors(i + 1, hullCol.set(0x111316).lerp(new THREE.Color(r.stripe), 0.3), riderCol.set(r.vest).lerp(new THREE.Color(r.suit), 0.4)));

  // espejos retrovisores con la vista trasera real (calidad alta); en Quest reflejan el cielo
  let mirrorView = null;
  if (quality >= 1 && playerParts.mirror) {
    const rt = new THREE.WebGLRenderTarget(512, 112, { type: THREE.HalfFloatType });
    const cam = new THREE.PerspectiveCamera(24, 512 / 112, 0.3, 2500);
    cam.position.set(0, 1.24, -0.6);
    cam.rotation.set(-0.05, Math.PI, 0);
    playerParts.body.add(cam);
    playerParts.mirror.material = new THREE.MeshBasicMaterial({ map: rt.texture, color: 0xd6dbe2 });
    mirrorView = { rt, cam, n: 0 };
  }

  // HUD y camara del jugador
  const hud = createHUD(track);
  playerParts.body.add(hud.main);
  playerParts.root.add(hud.msg, hud.board);
  const eye = new THREE.Group();
  eye.position.copy(EYE);
  playerParts.root.add(eye);
  const offset = new THREE.Group();
  eye.add(offset);
  offset.add(camera);
  camera.position.copy(FLAT_EYE);
  camera.rotation.x = FLAT_PITCH;

  // guantes: malla de mano articulada cerrada sobre los puños (pantalla) o los mandos (VR)
  await say('Cosiendo los guantes…');
  const handsVR = {};
  const barHands = {};
  playerParts.gloves = [];
  try {
    for (const side of ['right', 'left']) {
      const s = side === 'right' ? 1 : -1;
      const h = await createGloveHand(side, 'bar', liveEnv);
      mountOnBar(h, playerParts.gripAnchors[side], new THREE.Vector3(0.12 * s, -0.08, 1));
      barHands[side] = h;
      playerParts.gloves.push(playerParts.gripAnchors[side]);
      handsVR[side] = await createGloveHand(side, 'controller', liveEnv);
    }
  } catch (err) {
    console.warn('Guantes de respaldo:', err);
    const gloveMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    playerParts.gloves = [1, -1].map((s) => {
      const g = new THREE.Mesh(gloveGeometry(s, true), gloveMat);
      g.position.set(GRIP_X * s, 0.005, 0);
      playerParts.bars.add(g);
      return g;
    });
  }
  const grips = [];
  for (let i = 0; i < 2; i++) {
    const grip = renderer.xr.getControllerGrip(i);
    grip.userData.hand = null;
    grip.addEventListener('connected', (e) => {
      grip.userData.hand = e.data.handedness;
      grip.clear();
      const right = e.data.handedness === 'right';
      const h = handsVR[right ? 'right' : 'left'];
      if (h) {
        grip.add(h.group);
      } else {
        const g = new THREE.Mesh(gloveGeometry(right ? 1 : -1, false), new THREE.MeshLambertMaterial({ vertexColors: true }));
        g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
          new THREE.Vector3(0, 0, right ? 1 : -1), new THREE.Vector3(right ? 1 : -1, 0, 0), new THREE.Vector3(0, 1, 0)));
        grip.add(g);
      }
    });
    grip.addEventListener('disconnected', () => { grip.userData.hand = null; grip.clear(); });
    offset.add(grip);
    grips.push(grip);
  }

  const spray = createSpray({ fogColor: fogSrgb, fogDensity: FOG_D, skyTex: sky.texture, foamTex, sunDir: SUN_DIR, max: quality >= 1 ? 7000 : 3600, rand: R });
  scene.add(spray.mesh);

  // quien proyecta y recibe sombras dinamicas
  const shadowify = (root) => root.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (!m || m.isMeshBasicMaterial || m.transparent) return;
    o.castShadow = true;
    o.receiveShadow = true;
  });
  shadowify(playerParts.root);
  for (const h of [barHands.left, barHands.right, handsVR.left, handsVR.right]) if (h?.group) shadowify(h.group);
  if (quality >= 1) rivals.forEach((c) => shadowify(c.parts.root));
  const wakes = createWakes(crafts.length, water.uniforms.uFoam.value, fogSrgb, FOG_D);
  scene.add(wakes.mesh);

  // captura del cubo de entorno desde el centro de la moto del jugador (sin ella, sus manos,
  // el HUD ni las gotas cercanas, que taparian todo el cubo)
  const envHide = [playerParts.root, spray.mesh];
  // full: captura completa (seis caras y prefiltrado) en el proximo fotograma, ya con todo colocado;
  // se pide al arrancar y cada vez que la moto del jugador salta de sitio
  const env = { face: 0, frame: 0, every: quality >= 1 ? 1 : 4, full: true };
  const ALL_FACES = [0, 1, 2, 3, 4, 5];
  function captureEnv(faces) {
    const xrOn = renderer.xr.enabled, prev = renderer.getRenderTarget(), shAuto = renderer.shadowMap.autoUpdate;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    if (envCam.coordinateSystem !== renderer.coordinateSystem) {
      envCam.coordinateSystem = renderer.coordinateSystem;
      envCam.updateCoordinateSystem();
    }
    envCam.position.set(player.x, player.y + 0.95, player.z);
    envCam.updateMatrixWorld(true);
    const vis = envHide.map((o) => o.visible);
    for (const o of envHide) o.visible = false;
    for (const f of faces) {
      renderer.setRenderTarget(liveEnvRT, f);
      renderer.render(scene, envCam.children[f]);
    }
    envHide.forEach((o, i) => { o.visible = vis[i]; });
    renderer.setRenderTarget(prev);
    renderer.xr.enabled = xrOn;
    renderer.shadowMap.autoUpdate = shAuto;
    // al cerrar el ciclo se vuelve a prefiltrar, fuera del render principal
    if (faces.includes(5)) pmrem.fromCubemap(liveEnvRT.texture, liveEnvPM);
  }

  const audio = createAudio();
  const input = createInput();
  for (const [id, prop] of [['t-left', 'left'], ['t-right', 'right'], ['t-gas', 'gas'], ['t-brake', 'brake'], ['t-turbo', 'turbo']]) input.bindTouch($(id), prop);

  // ---------- carrera ----------
  function gridSlot(k) {
    const rows = [[16, -8], [16, 0], [16, 8], [29, -8], [29, 0], [29, 8]];
    const [back, lat] = rows[k];
    const i = (track.N - Math.round(back / track.seg)) % track.N;
    return { x: track.px[i] + track.leftX(i) * lat, z: track.pz[i] + track.leftZ(i) * lat, yaw: Math.atan2(-track.tx[i], -track.tz[i]) };
  }
  const order = [4, 0, 1, 2, 3, 5];
  function placeGrid() {
    crafts.forEach((c, k) => {
      const s = gridSlot(order[k]);
      c.place(s.x, s.z, s.yaw);
      c.resetRace();
      c.turbo = 0.5;
      c.track(track, 0, false);
      wakes.reset(k, s.x, s.z);
    });
    env.full = true;
  }

  function startRace(free = false) {
    placeGrid();
    hud.hideBoard();
    hud.hideMessage();
    state.raceTime = 0;
    state.results = null;
    if (free) {
      state.mode = 'free';
      hud.message('PASEO LIBRE', 'Explora la bahía', 2.5, '#7ff0ff');
    } else {
      state.mode = 'countdown';
      state.countdown = 3.6;
      state.lastCount = 4;
      props.setLights(0, false);
    }
    if (state.vr) state.recenterAt = performance.now() + 150;
    hideMenus();
  }

  function standings() {
    return crafts.slice().sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
  }

  function onEvent(c, type) {
    if (c.isPlayer) {
      if (type === 'lap' && c.lap >= 2 && c.lap <= LAPS) {
        if (c.lap === LAPS) hud.message('¡ÚLTIMA VUELTA!', `Vuelta ${fmtTime(c.lapTimes[c.lapTimes.length - 1])}`, 2.5, '#ffe36b');
        else hud.message(`VUELTA ${c.lap}/${LAPS}`, `Vuelta ${fmtTime(c.lapTimes[c.lapTimes.length - 1])}`, 2.2);
        audio.beep(880, 0.15);
      } else if (type === 'miss') {
        hud.message('¡BOYA FALLADA!', '+2 segundos', 1.8, '#ff7a5a');
        audio.beep(220, 0.3);
        haptic('both', 0.6, 120);
      } else if (type === 'gate') {
        audio.beep(1320, 0.06, 0.1);
        haptic('both', 0.2, 30);
      } else if (type === 'finish') {
        const pos = crafts.filter((o) => o.finished).length;
        state.mode = 'finished';
        state.results = { pos };
        hud.message(pos === 1 ? '¡GANASTE!' : `${pos}º PUESTO`, fmtTime(c.finishTime), 4, pos === 1 ? '#ffe36b' : '#ffffff');
        audio.beep(pos === 1 ? 1046 : 660, 0.5);
        setTimeout(showResults, 2500);
      }
    }
  }

  function showResults() {
    if (state.mode !== 'finished') return;
    const lines = standings().map((c, i) => ({
      text: `${i + 1}. ${c.name}`,
      right: c.finished ? fmtTime(c.finishTime) + (c.penalty ? `  (+${c.penalty}s)` : '') : 'en carrera',
      hi: c.isPlayer,
    }));
    const best = player.lapTimes.length ? Math.min(...player.lapTimes) : 0;
    lines.push({ text: `Mejor vuelta: ${fmtTime(best)}`, hi: false });
    hud.showBoard('RESULTADOS', lines, state.vr ? 'Gatillo derecho: otra carrera\nBotón A: paseo libre' : 'Enter: otra carrera · F: paseo libre · Esc: menú');
  }

  function resetCraftToTrack(c) {
    const i = c.lastSafe ?? Math.max(0, c.idx);
    c.place(track.px[i], track.pz[i], Math.atan2(-track.tx[i], -track.tz[i]));
    c.idx = i;
    c.stuck = 0;
    if (c === player) env.full = true;
  }

  // ---------- VR ----------
  function haptic(hand, intensity, ms) {
    const s = renderer.xr.getSession();
    if (!s) return;
    for (const src of s.inputSources) {
      if (hand !== 'both' && src.handedness !== hand) continue;
      const h = src.gamepad && src.gamepad.hapticActuators && src.gamepad.hapticActuators[0];
      if (h && h.pulse) { try { h.pulse(Math.min(1, intensity), ms); } catch (e) { /* sin vibracion */ } }
    }
  }

  function recenter() {
    const p = camera.position.clone();
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    offset.rotation.set(0, -e.y, 0);
    offset.position.copy(p.applyAxisAngle(new THREE.Vector3(0, 1, 0), -e.y).multiplyScalar(-1));
  }

  async function enterVR() {
    audio.init();
    try {
      const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
      session.addEventListener('end', () => {
        state.vr = false;
        offset.position.set(0, 0, 0);
        offset.rotation.set(0, 0, 0);
        camera.position.copy(FLAT_EYE);
        camera.rotation.set(FLAT_PITCH, 0, 0);
        playerParts.gloves.forEach((g) => (g.visible = true));
        showMenu();
      });
      await renderer.xr.setSession(session);
      state.vr = true;
      state.cam = 'fp';
      attachCamera();
      hideMenus();
      if (session.updateTargetFrameRate && session.supportedFrameRates && [...session.supportedFrameRates].includes(90)) {
        session.updateTargetFrameRate(90).catch(() => {});
      }
      placeGrid();
      state.mode = 'vrmenu';
      state.recenterAt = performance.now() + 600;
      hud.showBoard('OLA TURBO VR', [
        { text: 'Gatillo derecho: acelerar', hi: true },
        { text: 'Gatillo izquierdo: frenar / atrás' },
        { text: 'Joystick: girar · o agarra los dos grips' },
        { text: '   y gira como un manillar de verdad', hi: true },
        { text: 'Botón A / clic joystick izq.: TURBO' },
        { text: 'B: centrar vista · Y: volver al circuito' },
        { text: 'X: menú' },
      ], 'Gatillo derecho: CARRERA (3 vueltas)\nBotón A: PASEO LIBRE');
    } catch (err) {
      console.warn(err);
      ui.vrNote.textContent = 'No se pudo iniciar la realidad virtual en este navegador.';
      ui.vrNote.hidden = false;
    }
  }

  // ---------- menus HTML ----------
  function hideMenus() {
    ui.menu.hidden = true;
    ui.pause.hidden = true;
    state.paused = false;
    ui.touch.hidden = !('ontouchstart' in window) || state.vr;
    ui.hint.hidden = state.vr || 'ontouchstart' in window;
  }
  function showMenu() {
    state.mode = 'menu';
    ui.menu.hidden = false;
    ui.pause.hidden = true;
    ui.touch.hidden = true;
    ui.hint.hidden = true;
    hud.hideBoard();
    hud.hideMessage();
    placeGrid();
  }
  function setPause(p) {
    if (state.mode === 'menu' || state.vr) return;
    state.paused = p;
    ui.pause.hidden = !p;
  }
  ui.playBtn.onclick = () => { audio.init(); state.cam = 'fp'; attachCamera(); startRace(false); };
  ui.freeBtn.onclick = () => { audio.init(); state.cam = 'fp'; attachCamera(); startRace(true); };
  ui.vrBtn.onclick = () => enterVR();
  $('btn-resume').onclick = () => setPause(false);
  $('btn-restart').onclick = () => startRace(state.mode === 'free');
  $('btn-tomenu').onclick = () => showMenu();
  $('btn-cam').onclick = () => toggleCam();
  $('btn-mute').onclick = (e) => { audio.setMuted(!audio.muted); e.target.textContent = audio.muted ? 'Activar sonido' : 'Silenciar'; };

  let xrOK = false;
  if (navigator.xr && navigator.xr.isSessionSupported) {
    try { xrOK = await navigator.xr.isSessionSupported('immersive-vr'); } catch (e) { xrOK = false; }
  }
  if (xrOK) {
    ui.vrBtn.hidden = false;
  } else {
    ui.vrBtn.hidden = true;
    ui.vrNote.hidden = false;
    const inPages = location.href.startsWith(PAGES_URL);
    ui.vrNote.innerHTML = inPages
      ? 'Para jugar en VR abre esta página en el <b>navegador de tus Meta Quest</b> y pulsa “Entrar en VR”.'
      : `Para jugar en VR abre <a href="${PAGES_URL}" target="_blank" rel="noopener">${PAGES_URL.replace('https://', '')}</a> en el <b>navegador de tus Meta Quest</b>.`;
  }

  // ---------- camara ----------
  const chase = { pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false };
  function attachCamera() {
    if (state.cam === 'fp' || state.vr) {
      offset.add(camera);
      if (state.vr) camera.position.set(0, 0, 0); else camera.position.copy(FLAT_EYE);
      camera.rotation.set(state.vr ? 0 : FLAT_PITCH, 0, 0);
      playerRider.visible = false;
      playerParts.gloves.forEach((g) => (g.visible = true));
    } else {
      scene.add(camera);
      chase.init = false;
      playerRider.visible = true;
      playerParts.gloves.forEach((g) => (g.visible = false));
    }
  }
  function toggleCam() {
    if (state.vr) return;
    state.cam = state.cam === 'fp' ? 'chase' : 'fp';
    attachCamera();
  }

  // ---------- gotas en la lente (solo pantalla) ----------
  let dropCount = 0;
  function addDrops(n) {
    if (state.vr || state.cam !== 'fp') return;
    for (let i = 0; i < n && dropCount < 26; i++) {
      const d = document.createElement('i');
      const s = 8 + Math.random() * 26;
      d.style.cssText = `left:${Math.random() * 100}%;top:${Math.random() * 70}%;width:${s}px;height:${s * (0.9 + Math.random() * 0.3)}px;animation-duration:${1.2 + Math.random() * 1.6}s`;
      ui.drops.appendChild(d);
      dropCount++;
      d.addEventListener('animationend', () => { d.remove(); dropCount--; });
    }
  }

  addEventListener('resize', () => {
    if (renderer.xr.isPresenting) return;
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  // ---------- bucle ----------
  placeGrid();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tmpV = new THREE.Vector3(), tmpL = new THREE.Vector3(), tmpR = new THREE.Vector3();
  let last = performance.now(), hudT = 0, rumbleT = 0, menuT = 0;
  const viewH = new THREE.Vector2();

  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, state.maxDt);
    last = now;
    const session = renderer.xr.getSession();
    const xr = renderer.xr.isPresenting;
    const visible = !session || session.visibilityState === 'visible';
    const inp = input.read(xr && session ? session.inputSources : null);

    // acciones
    if (state.recenterAt > 0 && now > state.recenterAt && xr) { recenter(); state.recenterAt = -1; }
    if (inp.actions.has('recenter') && xr) recenter();
    if (inp.actions.has('mute')) audio.setMuted(!audio.muted);
    if (inp.actions.has('camera')) toggleCam();
    if (state.mode === 'menu') {
      if (inp.actions.has('start')) ui.playBtn.onclick();
      if (inp.actions.has('free')) ui.freeBtn.onclick();
    } else if (state.mode === 'vrmenu' || state.mode === 'finished') {
      if (state.mode === 'vrmenu' && state.prevMode && inp.actions.has('menu')) {
        state.mode = state.prevMode;
        state.prevMode = null;
        hud.hideBoard();
      } else if (inp.actions.has('trigger') || inp.actions.has('start')) { state.prevMode = null; startRace(false); }
      else if (inp.actions.has('free')) { state.prevMode = null; startRace(true); }
      else if (inp.actions.has('menu') && !xr) showMenu();
    } else {
      if (inp.actions.has('menu')) {
        if (xr) {
          state.prevMode = state.mode;
          state.mode = 'vrmenu';
          hud.showBoard('PAUSA', [{ text: 'Botón X: continuar', hi: true }, { text: 'Gatillo derecho: nueva carrera' }, { text: 'Botón A: paseo libre' }, { text: 'B: centrar la vista' }], 'Pulsa el botón Meta para salir de VR');
        } else setPause(!state.paused);
      }
      if (inp.actions.has('reset') && (state.mode === 'race' || state.mode === 'free' || state.mode === 'finished')) resetCraftToTrack(player);
    }

    const running = visible && !state.paused;
    if (running) {
      sea.time += dt;
      syncWaveUniforms();

      // controles del jugador
      const drivable = state.mode === 'race' || state.mode === 'free' || state.mode === 'finished' || state.mode === 'countdown';
      let handlebar = false;
      if (xr && inp.squeeze.left > 0.5 && inp.squeeze.right > 0.5) {
        let L = null, Rg = null;
        for (const g of grips) { if (g.userData.hand === 'left') L = g; if (g.userData.hand === 'right') Rg = g; }
        if (L && Rg && L.visible && Rg.visible) {
          tmpL.copy(L.position).applyEuler(offset.rotation).add(offset.position);
          tmpR.copy(Rg.position).applyEuler(offset.rotation).add(offset.position);
          tmpV.subVectors(tmpR, tmpL);
          const ang = Math.atan2(tmpV.z, tmpV.x);
          let st = Math.abs(ang) < 0.05 ? 0 : ang / 0.55;
          if (!inp.stickUsed) inp.steer = clamp(st, -1, 1);
          handlebar = true;
        }
      }
      playerParts.gloves.forEach((g) => (g.visible = !xr || handlebar));
      grips.forEach((g) => g.children.forEach((m) => (m.visible = !handlebar)));
      // dedos: gatillo -> indice, agarre -> resto de la mano
      if (xr) {
        for (const side of ['left', 'right']) {
          const h = handsVR[side];
          if (h) h.setGrip(0.25 + 0.75 * inp.squeeze[side], 0.15 + 0.85 * inp.trig[side]);
        }
      }
      if (barHands.right) barHands.right.setGrip(1, 0.82 + 0.18 * (xr ? inp.trig.right : inp.throttle));

      if (state.mode === 'finished' || (state.autopilot && drivable)) {
        driveAI(player, track, dt, sea.time, 0);
        player.thrustMul = 0.62;
        player.turboReq = false;
      } else if (drivable) {
        player.throttle = inp.throttle;
        player.brake = inp.brake;
        player.steer = inp.steer;
        player.turboReq = inp.turbo;
        player.thrustMul = 1;
      } else {
        player.throttle = player.brake = player.steer = 0;
        player.turboReq = false;
      }

      // rivales
      const lead = player.progress;
      for (const c of rivals) {
        if (state.mode === 'race' || state.mode === 'finished' || state.mode === 'free') {
          driveAI(c, track, dt, sea.time, lead - c.progress);
          if (state.mode === 'free') c.thrustMul = c.skill * 0.85;
          if (c.stuck > 3 || Math.abs(track.lateral(Math.max(0, c.idx), c.x, c.z)) > 80) resetCraftToTrack(c);
        } else {
          c.throttle = state.mode === 'countdown' && state.countdown < 1.2 ? 0.3 : 0;
          c.steer = 0; c.brake = 0; c.turboReq = false;
        }
      }

      // cuenta atras
      if (state.mode === 'countdown') {
        state.countdown -= dt;
        const n = Math.ceil(state.countdown);
        if (n < state.lastCount && n >= 1 && n <= 3) {
          state.lastCount = n;
          hud.message(String(n), '', 0.9, '#ffffff');
          props.setLights(4 - n, false);
          audio.beep(520, 0.2);
          haptic('both', 0.3, 60);
        }
        if (state.countdown <= 0) {
          state.mode = 'race';
          state.raceTime = 0;
          hud.message('¡YA!', '', 1.2, '#6dff9a');
          props.setLights(3, true);
          audio.beep(1046, 0.45);
          haptic('both', 0.8, 150);
        }
      }

      // fisicas
      const steps = Math.max(1, Math.ceil(dt / (1 / 75)));
      const h = dt / steps;
      for (let s = 0; s < steps; s++) {
        for (const c of crafts) {
          const hold = state.mode === 'countdown' || state.mode === 'menu' || state.mode === 'vrmenu';
          const hx = c.x, hz = c.z, hyaw = c.yaw;
          c.step(h, sea.time, { terrain, colliders: props.colliders });
          if (hold) { c.x = hx; c.z = hz; c.yaw = hyaw; c.vx = c.vz = 0; c.yawRate = 0; }
        }
        collideCrafts(crafts);
      }
      if (state.mode === 'race' || state.mode === 'finished') state.raceTime += dt;
      const racing = state.mode === 'race' || state.mode === 'finished';
      for (const c of crafts) {
        c.track(track, state.raceTime, racing, onEvent);
        if (racing && !c.finished) c.addTurbo(dt * 0.045);
        if (state.mode === 'free') c.addTurbo(dt * 0.12);
      }
      if (player.wrongWay > 1.2 && state.mode === 'race') hud.message('¡SENTIDO CONTRARIO!', 'Da la vuelta', 0.5, '#ff7a5a');

      // eventos -> efectos
      const camPos = camera.getWorldPosition(tmpV);
      for (const c of crafts) {
        for (const ev of c.events) {
          const d = Math.hypot(c.x - camPos.x, c.z - camPos.z);
          if (ev.type === 'land' && ev.impact > 1.2) {
            if (d < 200) emitSplash(spray, c, ev.impact, R);
            if (c.isPlayer) {
              audio.splash(ev.impact);
              haptic('both', Math.min(1, 0.25 + ev.impact * 0.12), 90);
              addDrops(Math.round(3 + ev.impact * 2));
            }
          } else if (ev.type === 'bump' && c.isPlayer) {
            haptic('both', Math.min(1, 0.4 + ev.impact), 80);
            audio.splash(ev.impact * 0.5);
          }
        }
        c.events.length = 0;
        const d = Math.hypot(c.x - camPos.x, c.z - camPos.z);
        emitCraftSpray(spray, c, dt, c.isPlayer ? 30 : d, R);
        if (!c.isPlayer && d < 14 && c.speed > 12 && R() < dt * 4) addDrops(2);
      }
      if (player.turboOn && player.speed > 30 && R() < dt * 3) addDrops(1);
      spray.update(dt);
      wakes.update(crafts, sea.time);
      props.updateBuoys(dt, sea.time);

      if (xr) {
        rumbleT -= dt;
        if (rumbleT <= 0 && player.inWater && player.speed > 4) {
          rumbleT = 0.12;
          haptic('right', 0.04 + player.throttle * 0.06 + player.speed * 0.002, 100);
        }
      }
    }

    // visuales de las motos
    const tilt = xr ? state.tilt : 0.55;
    for (const c of crafts) {
      const p = c.parts;
      p.root.position.set(c.x, c.y, c.z);
      const k = c.isPlayer && state.cam === 'fp' ? tilt : 1;
      euler.set(c.pitch * k, c.yaw, c.roll * k, 'YXZ');
      p.root.quaternion.setFromEuler(euler);
      p.bars.rotation.y = -c.steerVis * 0.42;
    }

    // camara
    if (!xr) {
      if (state.mode === 'menu') {
        menuT += dt;
        if (camera.parent !== scene) scene.add(camera);
        const a = 2.4 + Math.sin(menuT * 0.05) * 0.6;
        const cx = player.x + Math.sin(a) * 16, cz = player.z + Math.cos(a) * 16;
        camera.position.set(cx, waveHeight(cx, cz) * 0.3 + 4.2, cz);
        camera.lookAt(player.x - Math.sin(player.yaw) * 30, 3.5, player.z - Math.cos(player.yaw) * 30);
        camera.fov = 60;
      } else if (state.cam === 'fp') {
        if (camera.parent !== offset) attachCamera();
        camera.fov = damp(camera.fov, 72 + smoothstep(10, 50, player.speed) * 10, 3, dt);
        const shake = player.inWater ? player.speed * 0.00012 : 0;
        camera.rotation.set(FLAT_PITCH + (Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0);
      } else {
        if (camera.parent !== scene) scene.add(camera);
        const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
        const want = tmpL.set(player.x - fx * 7.5, player.y + 2.8, player.z - fz * 7.5);
        const look = tmpR.set(player.x + fx * 6, player.y + 1.0, player.z + fz * 6);
        if (!chase.init) { chase.pos.copy(want); chase.look.copy(look); chase.init = true; }
        chase.pos.lerp(want, 1 - Math.exp(-6 * dt));
        chase.look.lerp(look, 1 - Math.exp(-10 * dt));
        camera.position.copy(chase.pos);
        camera.lookAt(chase.look);
        camera.fov = damp(camera.fov, 68 + smoothstep(10, 50, player.speed) * 10, 3, dt);
      }
      camera.updateProjectionMatrix();
    }

    // paneles: mas cerca en pantalla, mas lejos en VR (comodidad de enfoque)
    if (xr) { hud.board.position.set(0, 1.95, -2.3); hud.msg.position.set(0, 2.15, -2.6); }
    else { hud.board.position.set(0, 1.62, -1.5); hud.msg.position.set(0, 1.95, -2.4); }

    // agua y cielo siguen al jugador; los rayos del agua conocen la posicion de cada moto
    const cw = camera.getWorldPosition(tmpV);
    water.follow(cw.x, cw.z);
    water.setCrafts(crafts);
    sun.target.position.set(player.x, player.y + 0.8, player.z);
    sun.position.copy(SUN_DIR).multiplyScalar(40).add(sun.target.position);
    sun.target.updateMatrixWorld();
    dome.position.copy(cw);

    // HUD
    hudT -= dt;
    if (hudT <= 0) {
      hudT = 1 / 12;
      const st = standings();
      hud.draw({
        mph: player.speed * 2.237, turbo: player.turbo, turboOn: player.turboOn,
        lap: player.lap, laps: LAPS, pos: st.indexOf(player) + 1, total: crafts.length,
        time: state.mode === 'race' || state.mode === 'finished' ? (player.finished ? player.finishTime : state.raceTime) : 0,
        mode: state.mode === 'free' ? 'free' : 'race',
        dots: crafts.map((c) => ({ x: c.x, z: c.z, color: c.color, player: c.isPlayer })),
      });
      // pantalla del tablero y reloj del guante izquierdo
      const pos = st.indexOf(player) + 1;
      playerParts.dash?.draw({
        speed: player.speed * 2.237, rpm: clamp(0.12 + Math.abs(player.speed) / 34 * 0.7 + player.throttle * 0.18, 0, 1),
        turbo: player.turbo, pos, of: crafts.length, lap: Math.min(player.lap, LAPS), laps: LAPS,
      });
      barHands.left?.setWatch?.(pos, crafts.length, state.mode === 'race' ? state.raceTime : 0);
      handsVR.left?.setWatch?.(pos, crafts.length, state.mode === 'race' ? state.raceTime : 0);
    }
    hud.update(dt);

    // audio
    const fwdX = -Math.sin(player.yaw), fwdZ = -Math.cos(player.yaw);
    audio.update(player, rivals, { x: cw.x, y: cw.y, z: cw.z, fx: fwdX, fz: fwdZ }, state.mode !== 'menu' && running);

    // tamaño de las particulas segun la resolucion
    if (xr && session && session.renderState.baseLayer) viewH.set(0, session.renderState.baseLayer.framebufferHeight);
    else renderer.getDrawingBufferSize(viewH).set(0, viewH.y);

    // reflejos: una cara del cubo de entorno por fotograma (cada cuatro en calidad baja/Quest)
    if (env.full) {
      captureEnv(ALL_FACES);
      env.full = false;
      env.face = 0;
      env.frame = 0;
    } else if (++env.frame % env.every === 0) {
      captureEnv([env.face]);
      env.face = (env.face + 1) % 6;
    }

    // vista trasera para los espejos (en fotogramas alternos y solo en primera persona)
    if (mirrorView && state.cam === 'fp' && (mirrorView.n++ & 1) === 0) {
      const xrOn = renderer.xr.enabled, prev = renderer.getRenderTarget(), shAuto = renderer.shadowMap.autoUpdate;
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(mirrorView.rt);
      renderer.render(scene, mirrorView.cam);
      renderer.setRenderTarget(prev);
      renderer.xr.enabled = xrOn;
      renderer.shadowMap.autoUpdate = shAuto;
    }

    renderer.render(scene, camera);
  }

  renderer.setAnimationLoop(frame);
  ui.loading.hidden = true;
  showMenu();

  // ganchos para pruebas automaticas
  window.__game = { state, player, crafts, track, terrain, startRace, enterVR, renderer, scene, camera, spray, input, toggleCam, water, islandLight, hf, sun, captureEnv, liveEnvRT, liveEnv };
}

boot().catch((e) => {
  console.error(e);
  ui.progress.textContent = 'Error al cargar: ' + (e && e.message ? e.message : e);
});
