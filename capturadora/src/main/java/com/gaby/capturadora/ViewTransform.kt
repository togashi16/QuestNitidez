package com.gaby.capturadora

import kotlin.math.max

/**
 * Donde dibujar el cuadro dentro de la pantalla, en coordenadas normalizadas (-1..1).
 * El video siempre se procesa a su resolucion completa (por ejemplo 3840x2160);
 * aqui solo se decide como se ve en una pantalla que puede ser mas chica.
 */
object ViewTransform {
    const val SCALE_FIT = 0      // todo visible, con bordes negros
    const val SCALE_FILL = 1     // llena la pantalla, recorta
    const val SCALE_STRETCH = 2  // estira sin respetar proporcion

    /** Escala base (sin zoom) en coordenadas normalizadas: [sx, sy]. */
    fun baseScale(viewW: Int, viewH: Int, frameW: Int, frameH: Int, mode: Int): FloatArray {
        if (viewW <= 0 || viewH <= 0 || frameW <= 0 || frameH <= 0) return floatArrayOf(1f, 1f)
        val fa = frameW.toFloat() / frameH
        val va = viewW.toFloat() / viewH
        var sx = 1f
        var sy = 1f
        when (mode) {
            SCALE_FILL -> if (fa > va) sx = fa / va else sy = va / fa
            SCALE_STRETCH -> Unit
            else -> if (fa > va) sy = va / fa else sx = fa / va
        }
        return floatArrayOf(sx, sy)
    }

    /** Rectangulo final [cx, cy, sx, sy] con zoom y desplazamiento (limitado a los bordes). */
    fun rect(
        viewW: Int, viewH: Int, frameW: Int, frameH: Int, mode: Int,
        zoom: Float, panX: Float, panY: Float,
    ): FloatArray {
        val b = baseScale(viewW, viewH, frameW, frameH, mode)
        val sx = b[0] * zoom
        val sy = b[1] * zoom
        val mx = max(0f, sx - 1f)
        val my = max(0f, sy - 1f)
        return floatArrayOf(panX.coerceIn(-mx, mx), panY.coerceIn(-my, my), sx, sy)
    }

    /** Zoom con el que 1 pixel del video ocupa 1 pixel de la pantalla. */
    fun pixelExactZoom(viewW: Int, viewH: Int, frameW: Int, frameH: Int, mode: Int): Float {
        val b = baseScale(viewW, viewH, frameW, frameH, mode)
        val shownW = b[0] * viewW
        return if (shownW > 0f) max(1f, frameW / shownW) else 1f
    }

    fun clampPan(
        viewW: Int, viewH: Int, frameW: Int, frameH: Int, mode: Int,
        zoom: Float, panX: Float, panY: Float,
    ): Pair<Float, Float> {
        val r = rect(viewW, viewH, frameW, frameH, mode, zoom, panX, panY)
        return r[0] to r[1]
    }
}
