'use strict';

/*
 * Capturadora USB (UVC) con getUserMedia. En Windows Chromium usa Media Foundation,
 * igual que la app Camara: funciona con cualquier capturadora que no necesite drivers.
 * Se pide siempre la resolucion nativa (resizeMode: 'none'): nada se reescala.
 */
const Capture = (() => {
  // Nombres tipicos de capturadoras HDMI y de camaras web (para elegir la correcta sola).
  const CAPTURE_WORDS =
    /captur|hdmi|game ?capture|cam ?link|elgato|avermedia|live ?gamer|hd ?60|4k ?x|4k ?pro|razer|ripsaw|ezcap|usb ?3?\.?0? ?video|uvc|video ?capture|magewell|genki|shadowcast|nzxt|evga|startech|mirabox|acasis|ugreen|j5create|epiphan|blackmagic|4k ?60|digital audio interface|hagibis|guermok|y&h|kingma|tc-ux|gc5\d\d|gc31\d|bu1\d\d/i;
  const WEBCAM_WORDS =
    /webcam|web cam|facetime|integrated|built-?in|integrada|front|rear|ir camera|infrared|virtual|obs|snap ?camera|droidcam|iriun|broadcast|c9[0-9]{2}|brio|lifecam|kinect|surface camera|hd user facing/i;

  /** Modos que se ofrecen en el menu (se filtran con lo que dice la capturadora). */
  const PRESETS = [
    { w: 3840, h: 2160, fps: 60 },
    { w: 3840, h: 2160, fps: 30 },
    { w: 2560, h: 1440, fps: 60 },
    { w: 2560, h: 1440, fps: 30 },
    { w: 1920, h: 1080, fps: 120 },
    { w: 1920, h: 1080, fps: 60 },
    { w: 1920, h: 1080, fps: 30 },
    { w: 1280, h: 720, fps: 60 },
    { w: 1280, h: 720, fps: 30 },
  ];

  const AUTO = { w: 3840, h: 2160, fps: 60 };

  function score(label) {
    let s = 0;
    if (CAPTURE_WORDS.test(label)) s += 2;
    if (WEBCAM_WORDS.test(label)) s -= 2;
    return s;
  }

  async function list() {
    let devs = await navigator.mediaDevices.enumerateDevices();
    // Sin nombres todavia (primer uso): un getUserMedia corto da el permiso y los nombres.
    if (devs.some((d) => d.kind === 'videoinput') && devs.every((d) => !d.label)) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: true });
        s.getTracks().forEach((t) => t.stop());
        devs = await navigator.mediaDevices.enumerateDevices();
      } catch {
        // seguimos sin nombres
      }
    }
    return {
      video: devs.filter((d) => d.kind === 'videoinput'),
      audio: devs.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'),
    };
  }

  /** La capturadora: la elegida antes por el usuario o la que mas parezca capturadora. */
  function pickVideo(videos, savedLabel) {
    if (videos.length === 0) return null;
    if (savedLabel) {
      const saved = videos.find((d) => d.label === savedLabel);
      if (saved) return saved;
    }
    let best = videos[0];
    for (const d of videos) if (score(d.label) > score(best.label)) best = d;
    return best;
  }

  const words = (s) =>
    s
      .toLowerCase()
      .replace(/\(.*?\)|[^a-z0-9áéíóúñ ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !['usb', 'audio', 'video', 'device', 'input', 'microphone', 'micrófono', 'microfono', 'the', 'interface', 'digital'].includes(w));

  /**
   * El audio HDMI de la capturadora: mismo groupId (mismo aparato USB) o nombre parecido.
   * Nunca elige el microfono de la PC por su cuenta.
   */
  function pickAudio(audios, videoDev, savedLabel) {
    if (savedLabel === 'none') return null;
    if (savedLabel) {
      const saved = audios.find((d) => d.label === savedLabel);
      if (saved) return saved;
    }
    if (!videoDev) return null;
    if (videoDev.groupId) {
      const same = audios.find((d) => d.groupId && d.groupId === videoDev.groupId);
      if (same) return same;
    }
    // "Digital Audio Interface (USB3 Video)" va con "USB3 Video"
    const vlabel = videoDev.label.toLowerCase().replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/, '');
    const inner = audios.find((d) => {
      const m = d.label.toLowerCase().match(/\((?:\d+- *)?(.+?)\)/);
      return m && vlabel && (vlabel.includes(m[1].trim()) || m[1].includes(vlabel));
    });
    if (inner) return inner;
    const vw = new Set(words(videoDev.label));
    let best = null;
    let bestCommon = 0;
    for (const d of audios) {
      const common = words(d.label).filter((w) => vw.has(w)).length;
      if (common > bestCommon) {
        best = d;
        bestCommon = common;
      }
    }
    if (best) return best;
    if (score(videoDev.label) > 0) return audios.find((d) => score(d.label) > 0 && !WEBCAM_WORDS.test(d.label)) || null;
    return null;
  }

  /** Abre el video. mode = {w, h, fps} o null para automatico (lo mejor hasta 4K60). */
  async function openVideo(deviceId, mode) {
    const m = mode || AUTO;
    const video = {
      deviceId: { exact: deviceId },
      resizeMode: 'none',
      width: mode ? { exact: m.w } : { ideal: m.w },
      height: mode ? { exact: m.h } : { ideal: m.h },
      frameRate: { ideal: m.fps },
    };
    return navigator.mediaDevices.getUserMedia({ video, audio: false });
  }

  /** Audio sin procesar (sin cancelacion de eco ni supresion de ruido): es el sonido del juego. */
  async function openAudio(deviceId) {
    return navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        deviceId: { exact: deviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 2 },
        sampleRate: { ideal: 48000 },
        latency: { ideal: 0.01 },
      },
    });
  }

  /** Modos posibles segun lo que informa la capturadora. */
  function modesFor(track) {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    const maxW = caps.width?.max || 3840;
    const maxH = caps.height?.max || 2160;
    const maxF = caps.frameRate?.max || 60;
    const list = PRESETS.filter((p) => p.w <= maxW && p.h <= maxH && p.fps <= maxF + 0.5);
    const s = track.getSettings();
    if (s.width && s.height && !list.some((p) => p.w === s.width && p.h === s.height && Math.round(p.fps) === Math.round(s.frameRate || 0))) {
      list.push({ w: s.width, h: s.height, fps: Math.round(s.frameRate || 60) });
    }
    list.sort((a, b) => b.w * b.h - a.w * a.h || b.fps - a.fps);
    return list;
  }

  const modeLabel = (m) => `${m.w}×${m.h} · ${Math.round(m.fps)} fps`;
  const modeKey = (m) => `${m.w}x${m.h}@${Math.round(m.fps)}`;

  /** Mensaje entendible para los errores de getUserMedia. */
  function explain(err) {
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return {
        title: 'Windows no deja usar la capturadora',
        body:
          'Activa: Configuración → Privacidad y seguridad → Cámara → «Acceso a la cámara» y ' +
          '«Permitir que las aplicaciones de escritorio accedan a la cámara».\n' +
          'Para el sonido, lo mismo en «Micrófono».',
      };
    }
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
      return {
        title: 'La capturadora está ocupada',
        body:
          'Cierra OBS, Discord, Zoom, la app Cámara o el programa de la capturadora y pulsa Reintentar.\n' +
          'Si sigue igual, desconéctala y vuelve a conectarla.',
      };
    }
    if (name === 'OverconstrainedError') {
      return { title: 'La capturadora no ofrece ese modo', body: 'Elige otro en «Modo».' };
    }
    if (name === 'NotFoundError') {
      return { title: 'No se encontró la capturadora', body: 'Conéctala a un puerto USB 3 y espera unos segundos.' };
    }
    return { title: 'No se pudo abrir la capturadora', body: String((err && (err.message || err.name)) || err) };
  }

  return { list, pickVideo, pickAudio, openVideo, openAudio, modesFor, modeLabel, modeKey, explain, score, PRESETS };
})();

if (typeof module !== 'undefined') module.exports = Capture;
