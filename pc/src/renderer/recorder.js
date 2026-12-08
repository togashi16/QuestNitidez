'use strict';

/*
 * Grabacion con MediaRecorder: codifica la pista original de la capturadora (resolucion
 * completa, p. ej. 3840x2160 a 60 fps) con el codificador por hardware de la PC
 * (NVIDIA, AMD o Intel) cuando existe, y escribe el archivo por partes mientras graba.
 */
const Recorder = (() => {
  // bpp = bits por pixel y cuadro para la calidad "Alta"
  const FORMATS = {
    h264: [
      { mime: 'video/mp4;codecs=avc1.640034,mp4a.40.2', ext: 'mp4', label: 'H.264', bpp: 0.11 },
      { mime: 'video/mp4;codecs=avc1.640034,opus', ext: 'mp4', label: 'H.264', bpp: 0.11 },
      { mime: 'video/mp4;codecs=avc1.640034', ext: 'mp4', label: 'H.264', bpp: 0.11, videoOnly: true },
      { mime: 'video/mp4;codecs=avc1', ext: 'mp4', label: 'H.264', bpp: 0.11, videoOnly: true },
    ],
    hevc: [
      { mime: 'video/mp4;codecs=hvc1.1.6.L156.B0,mp4a.40.2', ext: 'mp4', label: 'HEVC', bpp: 0.07 },
      { mime: 'video/mp4;codecs=hvc1.1.6.L156.B0,opus', ext: 'mp4', label: 'HEVC', bpp: 0.07 },
      { mime: 'video/mp4;codecs=hvc1.1.6.L156.B0', ext: 'mp4', label: 'HEVC', bpp: 0.07, videoOnly: true },
    ],
    vp9: [
      { mime: 'video/webm;codecs=vp9,opus', ext: 'webm', label: 'VP9', bpp: 0.09 },
      { mime: 'video/webm;codecs=vp9', ext: 'webm', label: 'VP9', bpp: 0.09, videoOnly: true },
    ],
    vp8: [
      { mime: 'video/webm;codecs=vp8,opus', ext: 'webm', label: 'VP8', bpp: 0.12 },
      { mime: 'video/webm;codecs=vp8', ext: 'webm', label: 'VP8', bpp: 0.12, videoOnly: true },
      { mime: 'video/webm', ext: 'webm', label: 'WebM', bpp: 0.12, videoOnly: true },
    ],
  };

  const QUALITY = [0.6, 1.0, 1.6]; // Normal, Alta, Maxima

  const supported = (mime) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime);

  /** Formatos a probar, en orden: el preferido y luego los demas. */
  function candidates(preferred, withAudio) {
    const order = [preferred, 'h264', 'hevc', 'vp9', 'vp8'].filter((v, i, a) => FORMATS[v] && a.indexOf(v) === i);
    const out = [];
    for (const key of order) {
      for (const f of FORMATS[key]) {
        if (withAudio === !f.videoOnly && supported(f.mime)) {
          out.push(f);
          break;
        }
      }
    }
    if (withAudio) {
      // sin un formato con audio, al menos grabar el video
      for (const f of candidates(preferred, false)) if (!out.some((o) => o.label === f.label)) out.push({ ...f, noAudio: true });
    }
    return out;
  }

  function bitrate(format, width, height, fps, quality) {
    const q = QUALITY[quality] ?? 1;
    const bits = width * height * Math.max(fps, 24) * format.bpp * q;
    return Math.round(Math.min(150e6, Math.max(6e6, bits)));
  }

  /** Destino del archivo: la app de PC escribe en Videos/Capturadora mientras graba. */
  class FileSink {
    constructor(api) {
      this.api = api;
      this.chain = Promise.resolve();
      this.failed = null;
      this.bytes = 0;
      this.pending = 0;
    }

    async open(ext) {
      const r = await this.api.recOpen(ext);
      this.id = r.id;
      this.file = r.file;
    }

    write(blob) {
      this.pending += blob.size;
      this.chain = this.chain.then(async () => {
        if (this.failed) return;
        try {
          const buf = await blob.arrayBuffer();
          this.bytes = await this.api.recWrite(this.id, buf);
        } catch (e) {
          this.failed = e;
        } finally {
          this.pending -= blob.size;
        }
      });
      return this.chain;
    }

    async close() {
      await this.chain;
      const file = await this.api.recClose(this.id);
      if (this.failed) throw this.failed;
      return file;
    }
  }

  /** En un navegador (sin la app): se junta en memoria y se descarga al terminar. */
  class DownloadSink {
    constructor() {
      this.parts = [];
      this.bytes = 0;
      this.pending = 0;
    }

    async open(ext) {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      this.name = `Captura_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
      this.file = this.name;
    }

    write(blob) {
      this.parts.push(blob);
      this.bytes += blob.size;
      return Promise.resolve();
    }

    async close() {
      if (this.bytes === 0) return null;
      const url = URL.createObjectURL(new Blob(this.parts, { type: this.parts[0].type }));
      const a = document.createElement('a');
      a.href = url;
      a.download = this.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return this.name;
    }
  }

  class Session {
    /**
     * @param videoTrack pista de la capturadora
     * @param audioTrack pista de audio o null
     * @param opts {format, quality, width, height, fps, api, onError}
     */
    constructor(videoTrack, audioTrack, opts) {
      this.videoTrack = videoTrack;
      this.audioTrack = audioTrack;
      this.opts = opts;
      this.startedAt = 0;
      this.stopped = false;
    }

    async start() {
      const list = candidates(this.opts.format, !!this.audioTrack);
      if (list.length === 0) throw new Error('Este equipo no tiene un codificador de video compatible');
      let lastErr = null;
      for (const f of list) {
        try {
          await this.tryStart(f);
          return;
        } catch (e) {
          lastErr = e;
          await this.abortSink();
        }
      }
      throw lastErr || new Error('No se pudo iniciar la grabación');
    }

    async tryStart(format) {
      const tracks = [this.videoTrack];
      if (this.audioTrack && !format.noAudio) tracks.push(this.audioTrack);
      const stream = new MediaStream(tracks);
      const bps = bitrate(format, this.opts.width, this.opts.height, this.opts.fps, this.opts.quality);
      const mr = new MediaRecorder(stream, {
        mimeType: format.mime,
        videoBitsPerSecond: bps,
        audioBitsPerSecond: 192000,
        videoKeyFrameIntervalDuration: 2000,
      });
      this.sink = this.opts.api ? new FileSink(this.opts.api) : new DownloadSink();
      await this.sink.open(format.ext);
      this.format = format;
      this.bitrate = bps;
      this.hasAudio = tracks.length > 1;
      this.recorder = mr;

      // Si el codificador falla al arrancar (p. ej. HEVC sin soporte) se prueba el siguiente formato.
      await new Promise((resolve, reject) => {
        let started = false;
        mr.onstart = () => {
          started = true;
          resolve();
        };
        mr.onerror = (e) => {
          const err = (e && e.error) || new Error('Error del codificador');
          if (!started) reject(err);
          else if (this.opts.onError) this.opts.onError(err);
        };
        mr.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) this.sink.write(e.data);
        };
        try {
          mr.start(1000);
        } catch (err) {
          reject(err);
        }
        setTimeout(() => (started ? null : reject(new Error('El codificador no arrancó'))), 4000);
      });
      this.startedAt = performance.now();
    }

    async abortSink() {
      try {
        if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
      } catch {
        // ignorar
      }
      this.recorder = null;
      if (this.sink) {
        try {
          await this.sink.close();
        } catch {
          // ignorar
        }
      }
      this.sink = null;
    }

    get bytes() {
      return this.sink ? this.sink.bytes : 0;
    }

    get pendingBytes() {
      return this.sink ? this.sink.pending : 0;
    }

    /** Termina y devuelve la ruta del archivo (o null si quedo vacio). */
    async stop() {
      if (this.stopped) return this.result;
      this.stopped = true;
      const mr = this.recorder;
      if (mr && mr.state !== 'inactive') {
        await new Promise((resolve) => {
          mr.onstop = () => resolve();
          try {
            mr.stop();
          } catch {
            resolve();
          }
          setTimeout(resolve, 5000);
        });
      }
      this.result = await this.sink.close();
      return this.result;
    }
  }

  return { Session, candidates, bitrate, FORMATS, QUALITY };
})();

if (typeof module !== 'undefined') module.exports = Recorder;
