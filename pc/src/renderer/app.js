'use strict';

/*
 * Capturadora 4K para PC: muestra y graba la senal HDMI (por ejemplo de una PS5) que
 * entrega una capturadora USB. La imagen se recibe a la resolucion completa de la
 * capturadora, hasta 3840x2160 a 60 fps, aunque el monitor o la ventana sean mas chicos:
 * solo se reduce al mostrarla; grabaciones y fotos se guardan a resolucion completa.
 */
(() => {
  const api = window.capturadora || null; // null si se abre en un navegador
  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const video = $('video');
  const canvas = $('canvas');

  // =========================================================================
  // Ajustes guardados
  // =========================================================================

  const DEFAULTS = {
    scaleMode: View.FIT,
    smooth: true,
    quality: 1,
    format: 'h264',
    photo: 'png',
    showStats: true,
    monitor: true,
    volume: 1,
    videoLabel: '',
    audioLabel: '',
    modes: {},
  };

  const prefs = (() => {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('capturadora.prefs') || '{}') };
    } catch {
      return { ...DEFAULTS };
    }
  })();

  function savePrefs() {
    localStorage.setItem('capturadora.prefs', JSON.stringify(prefs));
  }

  // =========================================================================
  // Estado
  // =========================================================================

  const S = {
    devices: { video: [], audio: [] },
    videoDev: null,
    audioDev: null,
    stream: null,
    track: null,
    mode: null, // modo elegido (null = automatico)
    modes: [],
    connectedAt: 0,
    lastFrameAt: 0,
    frames: 0,
    gotFrame: false,
    seenImage: false,
    blackSecs: 0,
    vfc: null,
    gl: null,
    glError: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    rec: null,
    recStarting: false,
    recSaving: false,
    recStart: 0,
    audioStream: null,
    audioTrack: null,
    audioCtx: null,
    audioSrc: null,
    gain: null,
    analyser: null,
    monitorMuted: false,
    hintShown: true,
    fullscreen: false,
    dialogOpen: false,
  };

  // =========================================================================
  // Vista: WebGL con filtro de calidad, o el <video> directo si no hay WebGL2
  // =========================================================================

  function initGl() {
    try {
      S.gl = new GlView(canvas);
      S.glError = null;
    } catch (e) {
      S.gl = null;
      S.glError = e.message;
      console.warn('WebGL2:', e);
    }
    applyRenderMode();
  }

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    if (S.gl) S.gl.lost = true;
    applyRenderMode();
  });
  canvas.addEventListener('webglcontextrestored', () => initGl());

  const useGl = () => !!(prefs.smooth && S.gl && !S.gl.lost);

  function applyRenderMode() {
    document.body.classList.toggle('gl', useGl());
    if (useGl()) {
      video.style.left = '0';
      video.style.top = '0';
      video.style.width = '100%';
      video.style.height = '100%';
      if (video.videoWidth) S.gl.upload(video);
    }
    draw();
  }

  function draw() {
    const vw = stage.clientWidth;
    const vh = stage.clientHeight;
    const fw = video.videoWidth;
    const fh = video.videoHeight;
    if (useGl()) {
      const dpr = window.devicePixelRatio || 1;
      const W = Math.max(1, Math.round(vw * dpr));
      const H = Math.max(1, Math.round(vh * dpr));
      const r = fw && S.track ? View.rect(W, H, fw, fh, prefs.scaleMode, S.zoom, S.panX, S.panY) : null;
      S.gl.draw(W, H, r);
    } else {
      const r = View.rect(vw, vh, fw || 16, fh || 9, prefs.scaleMode, S.zoom, S.panX, S.panY);
      const b = View.cssBox(vw, vh, r);
      video.style.left = `${b.left}px`;
      video.style.top = `${b.top}px`;
      video.style.width = `${b.width}px`;
      video.style.height = `${b.height}px`;
    }
  }

  let redrawQueued = false;
  function requestRedraw() {
    if (redrawQueued) return;
    redrawQueued = true;
    requestAnimationFrame(() => {
      redrawQueued = false;
      draw();
    });
  }

  function onVideoFrame() {
    S.vfc = video.requestVideoFrameCallback(onVideoFrame);
    S.frames++;
    S.lastFrameAt = performance.now();
    if (useGl()) {
      try {
        S.gl.upload(video);
        draw();
      } catch (e) {
        console.error(e);
        S.gl = null;
        S.glError = e.message;
        applyRenderMode();
      }
    }
    if (!S.gotFrame) {
      S.gotFrame = true;
      draw();
    }
  }

  function watchFrames() {
    if (S.vfc !== null) video.cancelVideoFrameCallback(S.vfc);
    S.vfc = video.requestVideoFrameCallback(onVideoFrame);
  }

  video.addEventListener('resize', () => {
    S.panX = 0;
    S.panY = 0;
    S.zoom = 1;
    draw();
    updateStatus();
  });
  window.addEventListener('resize', () => requestRedraw());

  // ---- Zoom y desplazamiento

  function zoomAround(z, x, y) {
    const vw = stage.clientWidth;
    const vh = stage.clientHeight;
    if (!video.videoWidth || !vw || !vh) return;
    const old = S.zoom;
    const nz = Math.min(8, Math.max(1, z));
    const k = nz / old;
    const fx = (2 * x) / vw - 1;
    const fy = 1 - (2 * y) / vh;
    S.zoom = nz;
    setPan(fx - (fx - S.panX) * k, fy - (fy - S.panY) * k);
  }

  function setPan(px, py) {
    const r = View.rect(stage.clientWidth, stage.clientHeight, video.videoWidth || 16, video.videoHeight || 9, prefs.scaleMode, S.zoom, px, py);
    S.panX = r.cx;
    S.panY = r.cy;
    requestRedraw();
  }

  function resetZoom() {
    S.zoom = 1;
    S.panX = 0;
    S.panY = 0;
    requestRedraw();
  }

  /** Alterna entre "ver todo" y "1 pixel del video = 1 pixel del monitor". */
  function togglePixelZoom(x, y) {
    if (S.zoom > 1.01) {
      resetZoom();
      return;
    }
    if (!video.videoWidth) return;
    const dpr = window.devicePixelRatio || 1;
    const z = View.pixelExactZoom(stage.clientWidth * dpr, stage.clientHeight * dpr, video.videoWidth, video.videoHeight, prefs.scaleMode);
    zoomAround(z > 1.05 ? z : 2, x ?? stage.clientWidth / 2, y ?? stage.clientHeight / 2);
  }

  // =========================================================================
  // Conexion con la capturadora
  // =========================================================================

  // Abrir y cerrar la capturadora nunca se hace en paralelo (conexion, menus, desconexion).
  let opChain = Promise.resolve();
  function serial(fn) {
    const run = async () => {
      try {
        await fn();
      } catch (e) {
        console.error(e);
        showHint('Ocurrió un error', String(e && (e.message || e)), { retry: true });
      }
    };
    opChain = opChain.then(run);
    return opChain;
  }

  let connectQueued = false;
  function connect() {
    if (connectQueued) return opChain;
    connectQueued = true;
    return serial(async () => {
      connectQueued = false;
      await connectOnce();
    });
  }

  const switchDevice = (dev, mode) => serial(() => openDevice(dev, mode));

  async function connectOnce() {
    let devs;
    try {
      devs = await Capture.list();
    } catch (e) {
      const ex = Capture.explain(e);
      showHint(ex.title, ex.body, { retry: true });
      return;
    }
    S.devices = devs;
    const dev = Capture.pickVideo(devs.video, prefs.videoLabel);
    if (!dev) {
      if (S.track) await closeVideo();
      showHint(TITLE_NO_DEVICE, BODY_NO_DEVICE);
      updateStatus();
      return;
    }
    if (S.track && S.track.readyState === 'live' && S.videoDev && S.videoDev.deviceId === dev.deviceId) {
      // Ya esta abierta. Si el audio aparecio despues (Windows lo instala aparte), se conecta.
      if (!S.audioStream) await pairAudio();
      return;
    }
    await openDevice(dev, savedMode(dev));
  }

  const savedMode = (dev) => prefs.modes[dev.label] || null;

  async function openDevice(dev, mode) {
    if (S.rec) {
      toast('Se detuvo la grabación para cambiar la captura');
      await stopRecording();
    }
    const sameDevice = S.videoDev && S.videoDev.deviceId === dev.deviceId;
    await closeVideo(!sameDevice);
    S.videoDev = dev;
    showHint('Conectando…', dev.label || 'Capturadora USB');

    let stream = null;
    let error = null;
    try {
      stream = await Capture.openVideo(dev.deviceId, mode);
    } catch (e) {
      error = e;
    }
    if (!stream && mode) {
      // El modo guardado ya no existe (otra capturadora con el mismo nombre, etc.)
      toast(`No se pudo usar ${Capture.modeLabel(mode)}. Usando el modo automático.`);
      mode = null;
      try {
        stream = await Capture.openVideo(dev.deviceId, null);
      } catch (e) {
        error = e;
      }
    }
    if (!stream) {
      S.videoDev = null;
      const ex = Capture.explain(error);
      showHint(ex.title, ex.body, { retry: true });
      updateStatus();
      return;
    }

    S.stream = stream;
    S.track = stream.getVideoTracks()[0];
    S.mode = mode;
    S.track.addEventListener('ended', onTrackEnded);
    S.modes = Capture.modesFor(S.track);
    S.connectedAt = performance.now();
    S.gotFrame = false;
    S.seenImage = false;
    S.lastFrameAt = 0;
    S.blackSecs = 0;
    resetZoom();
    video.srcObject = stream;
    video.play().catch(() => {});
    watchFrames();
    showHint('Esperando imagen…', modeText());
    if (api) api.keepAwake(true);

    const s = S.track.getSettings();
    if (mode && (s.width !== mode.w || s.height !== mode.h || Math.abs((s.frameRate || 0) - mode.fps) > 1.5)) {
      toast(`La capturadora entrega ${s.width}×${s.height} a ${Math.round(s.frameRate || 0)} fps (no ${Capture.modeLabel(mode)}).`);
    }
    if (!sameDevice || !S.audioStream) await pairAudio();
    updateStatus();
  }

  async function closeVideo(withAudio = true) {
    if (S.vfc !== null) {
      video.cancelVideoFrameCallback(S.vfc);
      S.vfc = null;
    }
    if (S.track) S.track.removeEventListener('ended', onTrackEnded);
    if (S.stream) S.stream.getTracks().forEach((t) => t.stop());
    S.stream = null;
    S.track = null;
    S.modes = [];
    video.srcObject = null;
    if (S.gl) S.gl.forget();
    if (withAudio) stopAudio();
    if (api) api.keepAwake(false);
    draw();
  }

  function onTrackEnded() {
    serial(async () => {
      const name = S.videoDev ? S.videoDev.label : 'La capturadora';
      if (S.rec) await stopRecording();
      await closeVideo();
      S.videoDev = null;
      showHint('Se desconectó la capturadora', `${name}\nVuelve a conectarla: la app la toma sola.`, { retry: true });
      updateStatus();
    });
    setTimeout(connect, 1500);
  }

  let deviceTimer = null;
  navigator.mediaDevices.addEventListener('devicechange', () => {
    clearTimeout(deviceTimer);
    deviceTimer = setTimeout(() => {
      if (!S.rec) connect();
    }, 800);
  });

  function modeText() {
    const s = S.track ? S.track.getSettings() : null;
    if (!s || !s.width) return '';
    return `${S.mode ? '' : 'Auto · '}${s.width}×${s.height} · ${Math.round(s.frameRate || 0)} fps`;
  }

  // =========================================================================
  // Audio HDMI de la capturadora
  // =========================================================================

  async function pairAudio() {
    const a = Capture.pickAudio(S.devices.audio, S.videoDev, prefs.audioLabel);
    S.audioDev = a;
    // Un aparato que no parece capturadora podria ser una camara web con microfono:
    // se conecta para grabar pero no se escucha hasta pulsar Audio (evita acoples).
    S.monitorMuted = !!a && !prefs.audioLabel && Capture.score(S.videoDev ? S.videoDev.label : '') <= 0;
    await startAudio();
  }

  async function startAudio() {
    stopAudio();
    if (!S.audioDev) {
      updateAudioButton();
      return;
    }
    try {
      S.audioStream = await Capture.openAudio(S.audioDev.deviceId);
      S.audioTrack = S.audioStream.getAudioTracks()[0];
      if (!S.audioCtx) S.audioCtx = new AudioContext({ latencyHint: 'interactive' });
      const ctx = S.audioCtx;
      S.audioSrc = ctx.createMediaStreamSource(S.audioStream);
      S.gain = ctx.createGain();
      S.analyser = ctx.createAnalyser();
      S.analyser.fftSize = 2048;
      S.audioSrc.connect(S.analyser);
      S.audioSrc.connect(S.gain).connect(ctx.destination);
      applyMonitor();
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      S.audioTrack.addEventListener('ended', () => {
        stopAudio();
        updateAudioButton();
      });
      if (S.monitorMuted) toast('Audio conectado en silencio: pulsa «Audio» para escucharlo en la PC');
    } catch (e) {
      stopAudio();
      toast(`No se pudo abrir el audio (${S.audioDev.label}): ${Capture.explain(e).title}`);
    }
    updateAudioButton();
  }

  function stopAudio() {
    for (const n of [S.audioSrc, S.gain, S.analyser]) {
      try {
        if (n) n.disconnect();
      } catch {
        // ya desconectado
      }
    }
    if (S.audioStream) S.audioStream.getTracks().forEach((t) => t.stop());
    S.audioSrc = null;
    S.gain = null;
    S.analyser = null;
    S.audioStream = null;
    S.audioTrack = null;
  }

  const audioLive = () => !!(S.audioTrack && S.audioTrack.readyState === 'live');
  const monitorOn = () => prefs.monitor && !S.monitorMuted;

  function applyMonitor() {
    if (S.gain) S.gain.gain.value = monitorOn() ? prefs.volume : 0;
    if (S.audioCtx && monitorOn() && S.audioCtx.state !== 'running') S.audioCtx.resume().catch(() => {});
  }

  function toggleMonitor() {
    if (!audioLive()) {
      chooseAudioDevice();
      return;
    }
    if (S.monitorMuted) {
      S.monitorMuted = false;
      prefs.monitor = true;
    } else {
      prefs.monitor = !prefs.monitor;
    }
    savePrefs();
    applyMonitor();
    updateAudioButton();
    toast(monitorOn() ? 'Sonido en la PC activado' : 'Sonido en la PC silenciado (se sigue grabando)');
  }

  function audioLevel() {
    if (!S.analyser) return null;
    const buf = new Float32Array(S.analyser.fftSize);
    S.analyser.getFloatTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    return peak;
  }

  // =========================================================================
  // Grabacion y fotos
  // =========================================================================

  async function toggleRecording() {
    if (S.rec) await stopRecording();
    else await startRecording();
  }

  async function startRecording() {
    if (S.rec || S.recStarting || S.recSaving) return;
    if (!S.track || !video.videoWidth || !S.gotFrame) {
      toast('Todavía no llega video para grabar');
      return;
    }
    S.recStarting = true;
    updateRecUi();
    const w = video.videoWidth;
    const h = video.videoHeight;
    const fps = Math.round(S.track.getSettings().frameRate || 60);
    const session = new Recorder.Session(S.track, audioLive() ? S.audioTrack : null, {
      format: prefs.format,
      quality: prefs.quality,
      width: w,
      height: h,
      fps,
      api,
      onError: (e) => {
        toast(`Error al grabar: ${e.message || e}`);
        stopRecording();
      },
    });
    try {
      await session.start();
    } catch (e) {
      S.recStarting = false;
      updateRecUi();
      toast(`No se pudo iniciar la grabación: ${e.message || e}`);
      return;
    }
    S.rec = session;
    S.recStarting = false;
    S.recStart = Date.now();
    if (api) api.setRecording(true);
    updateRecUi();
    let msg = `Grabando ${w}×${h} a ${fps} fps (${session.format.label}, ${Math.round(session.bitrate / 1e6)} Mb/s)`;
    if (!session.hasAudio) msg += ' · sin audio';
    if (session.format.label !== formatName(prefs.format)) msg += ` · ${formatName(prefs.format)} no está disponible aquí`;
    toast(msg);
  }

  async function stopRecording() {
    const session = S.rec;
    if (!session) return;
    S.rec = null;
    S.recSaving = true;
    updateRecUi();
    try {
      const file = await session.stop();
      if (!file) toast('La grabación quedó vacía');
      else if (api) toast(`Video guardado en Videos${SEP}Capturadora: ${baseName(file)}`, { label: 'Mostrar', fn: () => api.showFile(file) });
      else toast(`Video descargado: ${file}`);
    } catch (e) {
      toast(`No se pudo guardar el video: ${e.message || e}`);
    } finally {
      S.recSaving = false;
      if (api) api.setRecording(false);
      updateRecUi();
    }
  }

  async function screenshot() {
    if (!S.track || !video.videoWidth) {
      toast('Todavía no llega imagen');
      return;
    }
    const w = video.videoWidth;
    const h = video.videoHeight;
    try {
      const c = new OffscreenCanvas(w, h);
      c.getContext('2d', { alpha: false }).drawImage(video, 0, 0, w, h);
      flash();
      const ext = prefs.photo === 'jpg' ? 'jpg' : 'png';
      const blob = await c.convertToBlob(ext === 'jpg' ? { type: 'image/jpeg', quality: 0.95 } : { type: 'image/png' });
      if (api) {
        const file = await api.savePicture(ext, await blob.arrayBuffer());
        toast(`Foto ${w}×${h} guardada en Imágenes${SEP}Capturadora`, { label: 'Mostrar', fn: () => api.showFile(file) });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `Captura_${Date.now()}.${ext}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        toast(`Foto ${w}×${h} descargada`);
      }
    } catch (e) {
      toast(`No se pudo guardar la foto: ${e.message || e}`);
    }
  }

  function flash() {
    stage.animate([{ filter: 'brightness(1.8)' }, { filter: 'brightness(1)' }], { duration: 180 });
  }

  const baseName = (f) => String(f).split(/[\\/]/).pop();
  const SEP = /Windows/.test(navigator.userAgent) ? '\\' : '/';

  // =========================================================================
  // Interfaz
  // =========================================================================

  const TITLE_NO_DEVICE = 'Conecta tu capturadora';
  const BODY_NO_DEVICE = 'PS5 → HDMI → capturadora USB → puerto USB 3 de la PC.\nLa app la detecta sola al conectarla.';
  const TITLE_NO_SIGNAL = 'Conectada, pero no llega imagen';
  const BODY_NO_SIGNAL =
    '• Revisa que la PS5 esté encendida y el HDMI vaya a la entrada (IN) de la capturadora.\n' +
    '• En la PS5 desactiva HDCP: Ajustes → Sistema → HDMI → Habilitar HDCP.\n' +
    '• Prueba otro modo en «Modo».';
  const TITLE_BLACK = 'Llega imagen negra';
  const BODY_BLACK =
    'Casi siempre es el HDCP de la PS5: Ajustes → Sistema → HDMI → desactiva «Habilitar HDCP».\n' +
    'Si la PS5 está en reposo, enciéndela con el control.';

  function showHint(title, body, opts = {}) {
    S.hintShown = true;
    $('hintTitle').textContent = title;
    $('hintBody').textContent = body || '';
    $('retryBtn').classList.toggle('hidden', !opts.retry);
    $('hint').classList.remove('hidden');
    showControls();
  }

  function hideHint() {
    if (!S.hintShown) return;
    S.hintShown = false;
    $('hint').classList.add('hidden');
    showControls();
  }

  // ---- Avisos

  function toast(text, action) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = text;
    if (action) {
      const a = document.createElement('a');
      a.textContent = action.label;
      a.addEventListener('click', action.fn);
      el.appendChild(a);
    }
    const box = $('toasts');
    box.appendChild(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => el.remove(), action ? 7000 : 4500);
  }

  // ---- Controles que se ocultan solos

  let idleTimer = null;
  function showControls() {
    document.body.classList.remove('idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!S.hintShown && !S.dialogOpen) document.body.classList.add('idle');
    }, 3000);
  }

  function updateStatus() {
    const dev = S.videoDev;
    const s = S.track ? S.track.getSettings() : null;
    let text = 'Capturadora 4K';
    if (dev) {
      text = dev.label || 'Capturadora USB';
      text += '\n' + (s && s.width ? modeText() : 'Sin video');
    }
    $('status').textContent = text;
    document.title = s && s.width ? `Capturadora 4K — ${s.width}×${s.height} ${Math.round(s.frameRate || 0)} fps` : 'Capturadora 4K';
  }

  function updateRecUi() {
    const btn = $('btnRec');
    const badge = $('recBadge');
    if (S.recSaving) {
      btn.textContent = 'Guardando…';
      badge.textContent = 'Guardando video…';
      badge.classList.remove('hidden');
    } else if (S.recStarting) {
      btn.textContent = 'Iniciando…';
    } else if (S.rec) {
      btn.textContent = '■ Detener';
      badge.classList.remove('hidden');
      updateRecBadge();
    } else {
      btn.textContent = '● Grabar';
      badge.classList.add('hidden');
    }
  }

  function updateRecBadge() {
    if (!S.rec) return;
    const s = Math.floor((Date.now() - S.recStart) / 1000);
    const hh = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    $('recBadge').textContent = `● REC ${hh > 0 ? hh + ':' : ''}${mm}:${ss}`;
  }

  function updateAudioButton() {
    const b = $('btnAudio');
    b.textContent = !audioLive() ? 'Audio ✕' : monitorOn() ? 'Audio ♪' : 'Silencio';
    b.title = audioLive() ? `${S.audioDev ? S.audioDev.label : ''} (M para silenciar)` : 'Elegir el audio de la capturadora';
  }

  function setFullscreen(on) {
    if (api) {
      api.setFullScreen(on);
    } else if (on) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }

  const toggleFullscreen = () => setFullscreen(!S.fullscreen);

  if (api) {
    api.onFullScreen((on) => {
      S.fullscreen = on;
      requestRedraw();
    });
  }
  document.addEventListener('fullscreenchange', () => {
    if (!api) S.fullscreen = !!document.fullscreenElement;
  });

  // ---- Estadisticas (abajo a la izquierda) y vigilancia de la senal

  let last = { t: performance.now(), frames: 0, total: 0, dropped: 0 };

  function updateStats() {
    const now = performance.now();
    const dt = Math.max(0.001, (now - last.t) / 1000);
    const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : { totalVideoFrames: 0, droppedVideoFrames: 0 };
    const shownFps = (S.frames - last.frames) / dt;
    const inFps = (q.totalVideoFrames - last.total) / dt;
    last = { t: now, frames: S.frames, total: q.totalVideoFrames, dropped: q.droppedVideoFrames };
    if (S.rec) updateRecBadge();

    const el = $('stats');
    if (!prefs.showStats) {
      el.textContent = '';
      return;
    }
    if (!S.track) {
      el.textContent = 'Sin video';
      return;
    }
    const s = S.track.getSettings();
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(stage.clientWidth * dpr);
    const H = Math.round(stage.clientHeight * dpr);
    const lines = [];
    lines.push(`Captura   ${s.width}×${s.height} a ${Math.round(s.frameRate || 0)} fps · llegan ${inFps.toFixed(1)} fps`);
    lines.push(`Pantalla  ${shownFps.toFixed(1)} fps → ${W}×${H} ${useGl() ? '(filtro de calidad)' : '(directo)'}`);
    if (audioLive()) {
      const peak = audioLevel() || 0;
      const db = peak > 0 ? 20 * Math.log10(peak) : -99;
      const bars = Math.max(0, Math.min(10, Math.round((db + 60) / 6)));
      const st = S.audioTrack.getSettings();
      lines.push(`Audio     ${'█'.repeat(bars)}${'░'.repeat(10 - bars)} ${st.sampleRate ? st.sampleRate / 1000 + ' kHz' : ''} ${st.channelCount === 1 ? 'mono' : 'estéreo'}${monitorOn() ? '' : ' (silencio)'}`);
    } else {
      lines.push('Audio     sin audio (Ajustes → Audio)');
    }
    if (S.rec) {
      const mb = S.rec.bytes / 1e6;
      const secs = Math.max(1, (Date.now() - S.recStart) / 1000);
      let l = `Graba     ${S.rec.format.label} · ${((mb * 8) / secs).toFixed(0)} Mb/s · ${mb >= 1000 ? (mb / 1000).toFixed(2) + ' GB' : mb.toFixed(0) + ' MB'}`;
      if (S.rec.pendingBytes > 64e6) l += ' · el disco va lento';
      lines.push(l);
    }
    el.textContent = lines.join('\n');
  }

  // Muestra de 32x18 para saber si llega una imagen negra (HDCP activo).
  const probe = document.createElement('canvas');
  probe.width = 32;
  probe.height = 18;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });

  function frameIsBlack() {
    try {
      probeCtx.drawImage(video, 0, 0, 32, 18);
      const d = probeCtx.getImageData(0, 0, 32, 18).data;
      let max = 0;
      for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i], d[i + 1], d[i + 2]);
      return max < 28;
    } catch {
      return false;
    }
  }

  function watchdog() {
    if (!S.track || S.track.readyState !== 'live' || document.visibilityState !== 'visible') return;
    const now = performance.now();
    if (!S.gotFrame || now - S.lastFrameAt > 3000) {
      if (now - S.connectedAt > 4000) showHint(TITLE_NO_SIGNAL, BODY_NO_SIGNAL);
      return;
    }
    if (!S.seenImage && frameIsBlack()) {
      S.blackSecs++;
      if (S.blackSecs >= 4) showHint(TITLE_BLACK, BODY_BLACK);
      return;
    }
    S.seenImage = true;
    S.blackSecs = 0;
    hideHint();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') S.lastFrameAt = performance.now();
  });

  // =========================================================================
  // Dialogos
  // =========================================================================

  function openDialog(title, nodes, actions) {
    $('dialogTitle').textContent = title;
    const body = $('dialogBody');
    body.replaceChildren(...nodes);
    const bar = $('dialogActions');
    bar.replaceChildren();
    for (const a of actions || [{ label: 'Cerrar' }]) {
      const b = document.createElement('button');
      b.className = 'pill';
      b.textContent = a.label;
      b.addEventListener('click', () => {
        closeDialog();
        if (a.fn) a.fn();
      });
      bar.appendChild(b);
    }
    $('dialog').classList.remove('hidden');
    S.dialogOpen = true;
    showControls();
    const first = body.querySelector('button') || bar.querySelector('button');
    if (first) first.focus();
  }

  function closeDialog() {
    $('dialog').classList.add('hidden');
    S.dialogOpen = false;
    showControls();
  }

  $('dialog').addEventListener('mousedown', (e) => {
    if (e.target === $('dialog')) closeDialog();
  });

  function item(label, opts = {}) {
    const b = document.createElement('button');
    b.className = 'item' + (opts.checked ? ' checked' : '');
    if (opts.radio) {
      const r = document.createElement('span');
      r.className = 'radio';
      b.appendChild(r);
    }
    const t = document.createElement('span');
    t.textContent = label;
    b.appendChild(t);
    if (opts.value !== undefined) {
      const v = document.createElement('span');
      v.className = 'value';
      v.textContent = opts.value;
      b.appendChild(v);
    }
    b.addEventListener('click', () => {
      closeDialog();
      if (opts.fn) opts.fn();
    });
    return b;
  }

  function choose(title, names, current, onPick) {
    openDialog(
      title,
      names.map((n, i) => item(n, { radio: true, checked: i === current, fn: () => onPick(i) })),
      [{ label: 'Cancelar' }],
    );
  }

  function message(title, text) {
    const p = document.createElement('div');
    p.className = 'dialog-text';
    p.textContent = text;
    openDialog(title, [p], [{ label: 'Entendido' }]);
  }

  // ---- Modo de captura

  function showModeDialog() {
    if (!S.track || !S.videoDev) {
      toast('Conecta la capturadora primero');
      return;
    }
    const dev = S.videoDev;
    const modes = S.modes;
    const names = ['Automático (lo mejor hasta 4K 60 fps)', ...modes.map(Capture.modeLabel)];
    const current = S.mode ? 1 + modes.findIndex((m) => Capture.modeKey(m) === Capture.modeKey(S.mode)) : 0;
    choose('Resolución de captura', names, Math.max(0, current), (i) => {
      const m = i === 0 ? null : modes[i - 1];
      if (m) prefs.modes[dev.label] = m;
      else delete prefs.modes[dev.label];
      savePrefs();
      switchDevice(dev, m);
    });
  }

  // ---- Ajustes

  const SCALE_NAMES = ['Ajustar (bordes negros)', 'Llenar la ventana (recorta)', 'Estirar'];
  const QUALITY_NAMES = ['Normal (archivos chicos)', 'Alta', 'Máxima (archivos grandes)'];
  const FORMAT_KEYS = ['h264', 'hevc', 'vp9'];
  const FORMAT_LABELS = ['H.264 en MP4 (se abre en todos lados)', 'HEVC en MP4 (archivos más chicos)', 'VP9 en WebM'];
  const formatName = (k) => ({ h264: 'H.264', hevc: 'HEVC', vp9: 'VP9', vp8: 'VP8' })[k] || k;

  async function showSettings() {
    const cfg = api ? await api.getConfig() : {};
    const audioName = prefs.audioLabel === 'none' ? 'Sin audio' : S.audioDev ? S.audioDev.label : prefs.audioLabel || 'Automático';
    const items = [
      item('Imagen', { value: SCALE_NAMES[prefs.scaleMode], fn: () => choose('Imagen', SCALE_NAMES, prefs.scaleMode, (i) => {
        prefs.scaleMode = i;
        savePrefs();
        resetZoom();
      }) }),
      item('Filtro de calidad al reducir', { value: prefs.smooth ? (S.gl ? 'Activado' : 'No disponible') : 'Desactivado', fn: () =>
        choose('Filtro de calidad al reducir (4K en un monitor más chico)', ['Activado (recomendado)', 'Desactivado (usa menos la tarjeta de video)'], prefs.smooth ? 0 : 1, (i) => {
          prefs.smooth = i === 0;
          savePrefs();
          if (prefs.smooth && !S.gl) toast(`WebGL2 no está disponible: ${S.glError || ''}`);
          applyRenderMode();
        }) }),
      item('Calidad de grabación', { value: QUALITY_NAMES[prefs.quality], fn: () => choose('Calidad de grabación', QUALITY_NAMES, prefs.quality, (i) => {
        prefs.quality = i;
        savePrefs();
      }) }),
      item('Formato de grabación', { value: formatName(prefs.format), fn: () => {
        const labels = FORMAT_LABELS.map((l, i) => (Recorder.candidates(FORMAT_KEYS[i], false)[0]?.label === formatName(FORMAT_KEYS[i]) ? l : `${l} — no disponible`));
        choose('Formato de grabación', labels, Math.max(0, FORMAT_KEYS.indexOf(prefs.format)), (i) => {
          prefs.format = FORMAT_KEYS[i];
          savePrefs();
        });
      } }),
      item('Formato de foto', { value: prefs.photo === 'jpg' ? 'JPG' : 'PNG', fn: () => choose('Formato de foto', ['PNG (sin pérdida)', 'JPG (archivos más chicos)'], prefs.photo === 'jpg' ? 1 : 0, (i) => {
        prefs.photo = i === 1 ? 'jpg' : 'png';
        savePrefs();
      }) }),
      item('Capturadora', { value: S.videoDev ? S.videoDev.label : prefs.videoLabel || 'Automática', fn: chooseVideoDevice }),
      item('Audio de la capturadora', { value: audioName, fn: chooseAudioDevice }),
      item('Volumen en la PC', { value: `${Math.round(prefs.volume * 100)} %`, fn: () => {
        const v = [0.25, 0.5, 0.75, 1];
        choose('Volumen en la PC', v.map((x) => `${x * 100} %`), Math.max(0, v.indexOf(prefs.volume)), (i) => {
          prefs.volume = v[i];
          savePrefs();
          applyMonitor();
        });
      } }),
      item('Estadísticas', { value: prefs.showStats ? 'Visibles' : 'Ocultas', fn: () => {
        prefs.showStats = !prefs.showStats;
        savePrefs();
        updateStats();
      } }),
    ];
    if (api && (await api.info()).platform === 'win32') {
      items.push(item('Compatibilidad de captura', { value: cfg.directShow ? 'DirectShow' : 'Media Foundation', fn: () =>
        choose('Compatibilidad de captura (se reinicia la app)', ['Media Foundation (recomendado)', 'DirectShow (si la capturadora no se ve bien)'], cfg.directShow ? 1 : 0, async (i) => {
          if (!!cfg.directShow === (i === 1)) return;
          if (S.rec) await stopRecording();
          await api.setConfig({ directShow: i === 1 });
          api.relaunch();
        }) }));
    }
    if (api) {
      items.push(item('Abrir la carpeta de videos', { fn: () => api.openFolder('video') }));
      items.push(item('Abrir la carpeta de fotos', { fn: () => api.openFolder('picture') }));
    }
    items.push(item('Ayuda: cómo conectar la PS5', { fn: () => message('Cómo conectar la PS5', HELP_TEXT) }));
    items.push(item('Atajos de teclado y mouse', { fn: () => message('Atajos', SHORTCUTS_TEXT) }));
    items.push(item('Acerca de', { fn: showAbout }));
    openDialog('Ajustes', items, [{ label: 'Cerrar' }]);
  }

  function chooseVideoDevice() {
    const devs = S.devices.video;
    const names = ['Automática', ...devs.map((d) => d.label || 'Capturadora sin nombre')];
    const cur = prefs.videoLabel ? 1 + devs.findIndex((d) => d.label === prefs.videoLabel) : 0;
    choose('Capturadora', names, Math.max(0, cur), (i) => {
      prefs.videoLabel = i === 0 ? '' : devs[i - 1].label;
      savePrefs();
      const dev = i === 0 ? Capture.pickVideo(devs, '') : devs[i - 1];
      if (dev) switchDevice(dev, savedMode(dev));
    });
  }

  async function chooseAudioDevice() {
    if (S.rec) {
      toast('Detén la grabación para cambiar el audio');
      return;
    }
    try {
      S.devices = await Capture.list();
    } catch {
      // se usa la lista anterior
    }
    const devs = S.devices.audio;
    const names = ['Automático (el de la capturadora)', ...devs.map((d) => d.label || 'Entrada sin nombre'), 'Sin audio'];
    let cur = 0;
    if (prefs.audioLabel === 'none') cur = names.length - 1;
    else if (prefs.audioLabel) cur = 1 + devs.findIndex((d) => d.label === prefs.audioLabel);
    choose('Audio de la capturadora', names, Math.max(0, cur), async (i) => {
      if (i === 0) prefs.audioLabel = '';
      else if (i === names.length - 1) prefs.audioLabel = 'none';
      else prefs.audioLabel = devs[i - 1].label;
      if (i > 0 && i < names.length - 1) prefs.monitor = true;
      savePrefs();
      await serial(() => pairAudio());
      if (i === 0 && !S.audioDev) toast('No se encontró el audio de la capturadora: elígelo en la lista');
    });
  }

  async function showAbout() {
    const info = api ? await api.info() : null;
    let text = 'Capturadora 4K para PC\nMuestra y graba la señal HDMI de la PS5 desde una capturadora USB, hasta 4K a 60 fps.';
    if (info) {
      text += `\n\nVersión ${info.version} · Electron ${info.electron} · Chromium ${info.chrome}`;
      text += `\nVideos: ${info.videosDir}\nFotos: ${info.picturesDir}`;
      if (info.directShowActive) text += '\nCaptura: DirectShow (compatibilidad)';
    }
    text += S.gl ? '\nVista: WebGL2 con filtro de calidad' : `\nVista: directa (${S.glError || 'sin WebGL2'})`;
    message('Acerca de', text);
  }

  const HELP_TEXT =
    '1. En la PS5: Ajustes → Sistema → HDMI → desactiva «Habilitar HDCP». Con HDCP activo la capturadora recibe la imagen en negro.\n\n' +
    '2. Conexión: PS5 (HDMI) → entrada HDMI IN de la capturadora → puerto USB 3 de la PC (suele ser azul o decir SS). ' +
    'Si la capturadora tiene HDMI OUT, conecta ahí tu TV o monitor para jugar sin retraso.\n\n' +
    '3. 4K a 60 fps: la capturadora debe entregar 3840×2160 a 60 fps por USB (USB 3.0 o mejor). Muchas aceptan 4K60 por HDMI ' +
    'pero por USB solo dan 1080p 60 fps o 4K 30 fps. En «Modo» ves lo que ofrece la tuya.\n\n' +
    '4. Si los colores se ven lavados, desactiva el HDR de la PS5: Ajustes → Pantalla y video → Salida de video → HDR.\n\n' +
    '5. La imagen siempre se recibe a la resolución completa de la capturadora, aunque tu monitor o la ventana sean más chicos: ' +
    'se reduce solo para verla. Fotos y videos se guardan a resolución completa. Con la rueda del mouse o la tecla Z ves los píxeles 1:1.\n\n' +
    '6. Grabar en 4K 60 fps necesita el codificador de video de tu tarjeta (NVIDIA GTX 10 o más nueva, AMD RX 400 o más nueva, ' +
    'Intel de 6.ª generación o más nueva). Los videos quedan en Videos\\Capturadora y las fotos en Imágenes\\Capturadora.\n\n' +
    '7. Si Windows no deja usar la capturadora: Configuración → Privacidad y seguridad → Cámara (y Micrófono) → ' +
    'permite el acceso a las aplicaciones de escritorio.\n\n' +
    '8. Si no se ve: cierra OBS, Discord o la app Cámara (solo un programa puede usarla a la vez) o prueba ' +
    'Ajustes → Compatibilidad de captura → DirectShow.';

  const SHORTCUTS_TEXT =
    'F11, F o doble clic: pantalla completa (Esc para salir)\n' +
    'F9 o G: grabar / detener\n' +
    'F8 o P: foto a resolución completa\n' +
    'M: sonido en la PC sí / no\n' +
    'Rueda del mouse: zoom donde apunta el mouse\n' +
    'Arrastrar: mover la imagen con zoom\n' +
    'Z: píxeles 1:1 / ver todo · 0: ver todo\n' +
    'S: estadísticas';

  // =========================================================================
  // Mouse y teclado
  // =========================================================================

  $('btnMode').addEventListener('click', showModeDialog);
  $('btnShot').addEventListener('click', screenshot);
  $('btnRec').addEventListener('click', toggleRecording);
  $('btnAudio').addEventListener('click', toggleMonitor);
  $('btnFull').addEventListener('click', toggleFullscreen);
  $('btnSettings').addEventListener('click', showSettings);
  $('helpBtn').addEventListener('click', () => message('Cómo conectar la PS5', HELP_TEXT));
  $('retryBtn').addEventListener('click', () => connect());

  // Que los botones no se queden con el foco (Espacio/Enter no deben repetir la accion).
  for (const b of document.querySelectorAll('.bar .pill')) b.addEventListener('mouseup', () => b.blur());

  document.addEventListener('mousemove', showControls);

  stage.addEventListener('dblclick', toggleFullscreen);

  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      zoomAround(S.zoom * Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    },
    { passive: false },
  );

  let drag = null;
  stage.addEventListener('mousedown', (e) => {
    if (e.button === 1) {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      togglePixelZoom(e.clientX - r.left, e.clientY - r.top);
      return;
    }
    if (e.button !== 0 || S.zoom <= 1.001) return;
    drag = { x: e.clientX, y: e.clientY };
    stage.style.cursor = 'grabbing';
  });
  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag = { x: e.clientX, y: e.clientY };
    setPan(S.panX + (2 * dx) / stage.clientWidth, S.panY - (2 * dy) / stage.clientHeight);
  });
  window.addEventListener('mouseup', () => {
    drag = null;
    stage.style.cursor = '';
  });

  window.addEventListener('keydown', (e) => {
    if (S.dialogOpen) {
      if (e.key === 'Escape') closeDialog();
      return;
    }
    if (e.ctrlKey && e.shiftKey && (e.key === 'I' || e.key === 'i')) {
      if (api) api.toggleDevTools();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
    switch (e.key) {
      case 'F11':
      case 'f':
      case 'F':
        toggleFullscreen();
        break;
      case 'Escape':
        if (S.fullscreen) setFullscreen(false);
        break;
      case 'F9':
      case 'g':
      case 'G':
        toggleRecording();
        break;
      case 'F8':
      case 'p':
      case 'P':
        screenshot();
        break;
      case 'm':
      case 'M':
        toggleMonitor();
        break;
      case 'z':
      case 'Z':
        togglePixelZoom();
        break;
      case '0':
        resetZoom();
        break;
      case 's':
      case 'S':
        prefs.showStats = !prefs.showStats;
        savePrefs();
        updateStats();
        break;
      default:
        return;
    }
    e.preventDefault();
    showControls();
  });

  // Cerrar la ventana mientras se graba: primero se guarda el video.
  if (api) {
    api.onClosing(async () => {
      toast('Guardando el video antes de cerrar…');
      await stopRecording();
      api.quitNow();
    });
  } else {
    window.addEventListener('beforeunload', (e) => {
      if (S.rec) e.preventDefault();
    });
  }

  // =========================================================================
  // Arranque
  // =========================================================================

  initGl();
  updateRecUi();
  updateAudioButton();
  updateStatus();
  showHint('Buscando capturadora…', '');
  setInterval(updateStats, 500);
  setInterval(watchdog, 1000);
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showHint('No se puede capturar video aquí', 'Abre la app de escritorio Capturadora 4K o usa Chrome / Edge.');
  } else {
    connect();
  }

  // Para las pruebas automaticas
  window.__capturadora = { S, prefs, connect, startRecording, stopRecording, screenshot, togglePixelZoom, useGl };
})();
