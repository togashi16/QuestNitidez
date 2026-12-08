package com.gaby.capturadora

/**
 * Ritmo de la generacion de cuadros: que instante de la captura muestra cada refresco de
 * la pantalla.
 *
 * Para inventar cuadros entre A y B hay que tener B, asi que la imagen se muestra con un
 * retraso: un intervalo de la capturadora (16,7 ms a 60 fps) mas lo que tarda en llegar,
 * decodificarse y ser recogido un cuadro (el peor caso reciente: sube rapido y baja
 * despacio) y 2 ms de margen. El retraso cambia de a poco (la imagen se acelera o frena
 * como mucho un 10 %), asi el movimiento sigue parejo aunque los cuadros lleguen desparejos.
 *
 * Con los ultimos cuadros guardados (FrameGen.RING), [pick] elige el par que rodea ese
 * instante.
 *
 * Tiempos en nanosegundos de CLOCK_MONOTONIC (System.nanoTime).
 */
class FramePacer {
    /** Intervalo medio entre cuadros de la capturadora (0 = todavia no se sabe). */
    var intervalNs = 0.0
        private set
    private var latencyHigh = 0.0
    private var latencyAvg = 0.0
    private var lastPts = 0L
    private var count = 0
    private var slowRun = 0
    private var delay = 0.0
    private var lastCallNs = 0L

    /** fps que entrega la capturadora (0 = todavia no se sabe). */
    val sourceFps: Double get() = if (intervalNs > 0) 1e9 / intervalNs else 0.0

    /** Retraso al que se quiere llegar (desde que la capturadora entrega el cuadro). */
    val targetDelayNs: Long get() = (intervalNs + latencyHigh + MARGIN_NS).toLong()

    /** Retraso actual desde que la capturadora entrega el cuadro hasta que se muestra. */
    val delayNs: Long get() = if (delay > 0) delay.toLong() else targetDelayNs

    /** Retraso que agrega la generacion de cuadros (sobre mostrar cada cuadro apenas llega). */
    val addedDelayNs: Long get() = (delayNs - latencyAvg).toLong().coerceAtLeast(0L)

    /**
     * Llego un cuadro nuevo: ptsNs = cuando lo entrego la capturadora, arrivalNs = cuando
     * quedo listo para mostrarse. Devuelve true si sigue al anterior sin un salto grande
     * (se puede interpolar entre los dos).
     */
    fun onFrame(ptsNs: Long, arrivalNs: Long): Boolean {
        val lat = (arrivalNs - ptsNs).coerceIn(0L, MAX_LATENCY_NS).toDouble()
        if (count == 0) {
            latencyHigh = lat
            latencyAvg = lat
        } else {
            latencyHigh += (lat - latencyHigh) * if (lat > latencyHigh) 0.5 else 0.01
            latencyAvg += (lat - latencyAvg) * 0.05
        }
        val dt = ptsNs - lastPts
        lastPts = ptsNs
        count++
        if (count < 2 || dt <= 0) return false
        when {
            intervalNs == 0.0 -> intervalNs = dt.toDouble()
            dt < intervalNs * 1.5 -> {
                intervalNs += (dt - intervalNs) * 0.05
                slowRun = 0
            }
            // Cuadros saltados no cambian el intervalo, salvo que se repita (bajo el fps)
            ++slowRun >= 8 -> {
                intervalNs = dt.toDouble()
                slowRun = 0
            }
        }
        return dt < intervalNs * 4
    }

    /** Instante de la captura que muestra un refresco dibujado en nowNs. */
    fun shownTime(nowNs: Long): Long {
        val target = targetDelayNs.toDouble()
        val dt = if (lastCallNs == 0L) 0L else (nowNs - lastCallNs).coerceIn(0L, 100_000_000L)
        lastCallNs = nowNs
        delay = when {
            delay == 0.0 -> target
            target > delay -> minOf(target, delay + dt * 0.10)   // frena la imagen hasta un 10 %
            else -> maxOf(target, delay - dt * 0.01)             // la acelera un 1 %
        }
        return nowNs - delay.toLong()
    }

    fun reset() {
        intervalNs = 0.0
        latencyHigh = 0.0
        latencyAvg = 0.0
        lastPts = 0L
        count = 0
        slowRun = 0
        delay = 0.0
        lastCallNs = 0L
    }

    /** Par elegido: se muestra el instante t (0..1) entre los cuadros pos - 1 y pos. */
    data class Pick(val pos: Int, val t: Float)

    companion object {
        private const val MARGIN_NS = 2_000_000L
        private const val MAX_LATENCY_NS = 60_000_000L

        /** Vale la pena generar cuadros: la pantalla refresca bastante mas rapido que la fuente. */
        fun useful(sourceFps: Double, displayHz: Float) = sourceFps > 0 && displayHz > sourceFps * 1.15

        /**
         * pts: los n cuadros guardados, del mas viejo al mas nuevo. Devuelve el par que rodea
         * el instante x; si x es posterior al mas nuevo se queda en el mas nuevo (no inventa
         * hacia adelante) y si es anterior al mas viejo, en el mas viejo.
         */
        fun pick(pts: LongArray, n: Int, x: Long): Pick {
            if (n <= 0) return Pick(-1, 1f)
            if (n == 1 || x >= pts[n - 1]) return Pick(n - 1, 1f)
            if (x <= pts[0]) return Pick(1, 0f)
            for (i in 1 until n) {
                if (x < pts[i]) {
                    val span = (pts[i] - pts[i - 1]).toDouble()
                    val t = if (span > 0) ((x - pts[i - 1]) / span).toFloat() else 1f
                    return Pick(i, t.coerceIn(0f, 1f))
                }
            }
            return Pick(n - 1, 1f)
        }
    }
}
