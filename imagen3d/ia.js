/*
 * Imagen3D · detección de la pose humana con IA (MediaPipe Pose Landmarker).
 *
 * Se carga solo cuando hace falta (unos 25 MB la primera vez) y corre en el
 * navegador: las imágenes no se envían a ningún sitio. Devuelve los 33 puntos
 * de la pose en píxeles de la imagen: [u, v, visibilidad].
 */
const IAPose = (() => {
  'use strict';
  const base = new URL('ia/', document.baseURI).href;
  let promesa = null;

  function cargarScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('No se pudo cargar la IA de pose.'));
      document.head.appendChild(s);
    });
  }

  async function iniciar() {
    if (location.protocol === 'file:') throw new Error('Abierta como archivo local, el navegador no deja cargar la IA de pose.');
    if (typeof WebAssembly === 'undefined') throw new Error('Este navegador no tiene WebAssembly.');
    if (!window.Vision) await cargarScript(base + 'vision_bundle.js');
    const archivos = await window.Vision.FilesetResolver.forVisionTasks(base.replace(/\/$/, ''));
    return window.Vision.PoseLandmarker.createFromOptions(archivos, {
      baseOptions: { modelAssetPath: base + 'pose_landmarker_full.task', delegate: 'CPU' },
      runningMode: 'IMAGE',
      numPoses: 1,
      minPoseDetectionConfidence: 0.3,
      minPosePresenceConfidence: 0.3,
    });
  }

  return {
    /** Carga el modelo (una sola vez). */
    cargar() {
      if (!promesa) promesa = iniciar().catch(e => { promesa = null; throw e; });
      return promesa;
    },
    /** Pose en un lienzo; null si no hay ninguna persona. */
    async detectar(lienzo) {
      const modelo = await this.cargar();
      // con un margen alrededor la IA encuentra mejor a una persona que llena la imagen
      const m = Math.round(Math.max(lienzo.width, lienzo.height) * 0.08);
      const c = document.createElement('canvas');
      c.width = lienzo.width + 2 * m; c.height = lienzo.height + 2 * m;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(lienzo, m, m);
      const r = modelo.detect(c);
      const lm = r && r.landmarks && r.landmarks[0];
      if (!lm) return null;
      return lm.map(p => [p.x * c.width - m, p.y * c.height - m, p.visibility ?? 0]);
    },
  };
})();
