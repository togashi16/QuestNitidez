'use strict';

/*
 * Donde dibujar el cuadro dentro de la ventana, en coordenadas normalizadas (-1..1).
 * El video siempre se recibe a su resolucion completa (por ejemplo 3840x2160);
 * aqui solo se decide como se ve en una pantalla o ventana que puede ser mas chica.
 */
const View = (() => {
  const FIT = 0; // todo visible, con bordes negros
  const FILL = 1; // llena la ventana, recorta
  const STRETCH = 2; // estira sin respetar proporcion

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /** Escala base (sin zoom) en coordenadas normalizadas: [sx, sy]. */
  function baseScale(viewW, viewH, frameW, frameH, mode) {
    if (viewW <= 0 || viewH <= 0 || frameW <= 0 || frameH <= 0) return [1, 1];
    const fa = frameW / frameH;
    const va = viewW / viewH;
    let sx = 1;
    let sy = 1;
    if (mode === FILL) {
      if (fa > va) sx = fa / va;
      else sy = va / fa;
    } else if (mode !== STRETCH) {
      if (fa > va) sy = va / fa;
      else sx = fa / va;
    }
    return [sx, sy];
  }

  /** Rectangulo final {cx, cy, sx, sy} con zoom y desplazamiento (limitado a los bordes). */
  function rect(viewW, viewH, frameW, frameH, mode, zoom, panX, panY) {
    const [bx, by] = baseScale(viewW, viewH, frameW, frameH, mode);
    const sx = bx * zoom;
    const sy = by * zoom;
    const mx = Math.max(0, sx - 1);
    const my = Math.max(0, sy - 1);
    return { cx: clamp(panX, -mx, mx), cy: clamp(panY, -my, my), sx, sy };
  }

  /** Zoom con el que 1 pixel del video ocupa 1 pixel de la pantalla. */
  function pixelExactZoom(viewW, viewH, frameW, frameH, mode) {
    const [bx] = baseScale(viewW, viewH, frameW, frameH, mode);
    const shownW = bx * viewW;
    return shownW > 0 ? Math.max(1, frameW / shownW) : 1;
  }

  /** El mismo rectangulo en pixeles CSS (para dibujar con el elemento <video>). */
  function cssBox(viewW, viewH, r) {
    const w = r.sx * viewW;
    const h = r.sy * viewH;
    return {
      left: ((r.cx + 1) / 2) * viewW - w / 2,
      top: ((1 - r.cy) / 2) * viewH - h / 2,
      width: w,
      height: h,
    };
  }

  return { FIT, FILL, STRETCH, baseScale, rect, pixelExactZoom, cssBox };
})();

if (typeof module !== 'undefined') module.exports = View;
