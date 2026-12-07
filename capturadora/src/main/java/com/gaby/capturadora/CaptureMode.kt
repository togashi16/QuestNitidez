package com.gaby.capturadora

import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

/** Un modo de video que ofrece la capturadora (formato + tamano + FPS). */
data class CaptureMode(
    val kind: Int,
    val iface: Int,
    val formatIndex: Int,
    val frameIndex: Int,
    val width: Int,
    val height: Int,
    val interval: Int,  // en unidades de 100 ns (166666 = 60 fps)
) {
    val fps: Double get() = if (interval > 0) 10_000_000.0 / interval else 0.0
    val fpsRounded: Int get() = fps.roundToInt()
    val supported: Boolean get() = kind != KIND_UNSUPPORTED
    val pixels: Long get() = width.toLong() * height

    val formatName: String
        get() = when (kind) {
            KIND_MJPEG -> "MJPEG"
            KIND_YUYV -> "YUY2"
            KIND_UYVY -> "UYVY"
            KIND_NV12 -> "NV12"
            KIND_NV21 -> "NV21"
            KIND_I420 -> "I420"
            KIND_GRAY8 -> "Gris"
            KIND_RGB24 -> "RGB"
            KIND_BGR24 -> "BGR"
            else -> "no compatible"
        }

    fun fpsLabel(): String {
        val f = fps
        return if (abs(f - f.roundToInt()) < 0.05) f.roundToInt().toString()
        else String.format(Locale.US, "%.2f", f)
    }

    fun label(): String = "$width×$height · ${fpsLabel()} fps · $formatName"

    /** Para recordar el modo elegido. */
    fun key(): String = "$kind/$iface/$formatIndex/$frameIndex/$width/$height/$interval"

    companion object {
        // Mismos valores que cap::InputKind (frame_pipeline.h)
        const val KIND_UNSUPPORTED = 0
        const val KIND_MJPEG = 1
        const val KIND_YUYV = 2
        const val KIND_UYVY = 3
        const val KIND_NV12 = 4
        const val KIND_NV21 = 5
        const val KIND_I420 = 6
        const val KIND_GRAY8 = 7
        const val KIND_RGB24 = 8
        const val KIND_BGR24 = 9

        fun parse(flat: IntArray): List<CaptureMode> {
            val out = ArrayList<CaptureMode>()
            var i = 0
            while (i + NativeCapture.MODE_STRIDE <= flat.size) {
                out.add(
                    CaptureMode(
                        kind = flat[i], iface = flat[i + 1], formatIndex = flat[i + 2],
                        frameIndex = flat[i + 3], width = flat[i + 4], height = flat[i + 5],
                        interval = flat[i + 6],
                    ),
                )
                i += NativeCapture.MODE_STRIDE
            }
            return out.distinctBy { it.key() }
        }

        /** Sin comprimir es mejor (sin perdida y sin trabajo de CPU) cuando la capturadora lo da. */
        private fun formatPreference(kind: Int): Int = when (kind) {
            KIND_NV12, KIND_NV21, KIND_I420 -> 4
            KIND_YUYV, KIND_UYVY -> 3
            KIND_MJPEG -> 2
            KIND_RGB24, KIND_BGR24 -> 1
            else -> 0
        }

        private val ORDER = compareByDescending<CaptureMode> { it.pixels }
            .thenByDescending { it.fpsRounded }
            .thenByDescending { formatPreference(it.kind) }

        /** Lista para el menu: compatibles, de mejor a peor. */
        fun sorted(modes: List<CaptureMode>): List<CaptureMode> = modes.filter { it.supported }.sortedWith(ORDER)

        /**
         * Lo mejor hasta 4K (4096x2160) a 60 fps: maxima resolucion, luego mas FPS,
         * luego el formato de mejor calidad.
         */
        fun best(modes: List<CaptureMode>): CaptureMode? {
            val ok = modes.filter { it.supported }
            val capped = ok.filter { it.width <= 4096 && it.height <= 2160 && it.fps <= 61.0 }
            return (capped.ifEmpty { ok }).sortedWith(ORDER).firstOrNull()
        }

        /** Modos alternativos si el elegido no arranca (menos ancho de banda). */
        fun fallbacks(modes: List<CaptureMode>, failed: CaptureMode): List<CaptureMode> =
            sorted(modes).filter {
                it != failed && (it.pixels * it.fps < failed.pixels * failed.fps || it.kind == KIND_MJPEG)
            }.take(4)
    }
}
