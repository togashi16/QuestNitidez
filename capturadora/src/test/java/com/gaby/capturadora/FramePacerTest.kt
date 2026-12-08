package com.gaby.capturadora

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

/** Ritmo de la generacion de cuadros (sin Android: solo tiempos). */
class FramePacerTest {

    private val ms = 1_000_000L
    private val frame60 = 16_666_667L

    @Test fun mideLosFpsYElRetraso() {
        val p = FramePacer()
        for (i in 0 until 120) p.onFrame(i * frame60, i * frame60 + 5 * ms)
        assertEquals(60.0, p.sourceFps, 0.1)
        // Un intervalo + lo que tarda en llegar (5 ms) + 2 ms de margen
        assertEquals((frame60 + 7 * ms).toDouble(), p.targetDelayNs.toDouble(), 0.2 * ms)
        // Lo que se agrega sobre mostrar cada cuadro apenas llega: un intervalo + el margen
        assertEquals((frame60 + 2 * ms).toDouble(), p.addedDelayNs.toDouble(), 0.2 * ms)
        val now = 200 * frame60
        assertEquals(now - p.targetDelayNs, p.shownTime(now))
    }

    @Test fun elRetrasoCambiaDeAPoco() {
        val p = FramePacer()
        for (i in 0 until 60) p.onFrame(i * frame60, i * frame60 + 4 * ms)
        var now = 60 * frame60
        p.shownTime(now)
        val base = p.delayNs
        // Los cuadros empiezan a llegar 20 ms mas tarde: el objetivo sube enseguida...
        for (i in 60 until 64) p.onFrame(i * frame60, i * frame60 + 24 * ms)
        assertTrue(p.targetDelayNs > base + 15 * ms)
        // ...pero lo mostrado se frena como mucho un 10 %: en 8,3 ms sube 0,83 ms
        now += 8_333_333L
        p.shownTime(now)
        assertEquals((base + 833_333L).toDouble(), p.delayNs.toDouble(), 0.01 * ms)
        // Al rato llega al objetivo
        repeat(60) {
            now += 8_333_333L
            p.shownTime(now)
        }
        assertEquals(p.targetDelayNs.toDouble(), p.delayNs.toDouble(), 0.01 * ms)
    }

    @Test fun eligeElParQueRodeaElInstante() {
        val pts = longArrayOf(100, 200, 300, 400)
        assertEquals(FramePacer.Pick(2, 0.5f), FramePacer.pick(pts, 4, 250))
        assertEquals(FramePacer.Pick(1, 0f), FramePacer.pick(pts, 4, 100))
        assertEquals(FramePacer.Pick(3, 0.25f), FramePacer.pick(pts, 4, 325))
        // Despues del mas nuevo: se queda en el mas nuevo (no inventa hacia adelante)
        assertEquals(FramePacer.Pick(3, 1f), FramePacer.pick(pts, 4, 999))
        // Antes del mas viejo: el mas viejo
        assertEquals(FramePacer.Pick(1, 0f), FramePacer.pick(pts, 4, 5))
        // Un solo cuadro
        assertEquals(FramePacer.Pick(0, 1f), FramePacer.pick(pts, 1, 150))
        assertEquals(-1, FramePacer.pick(pts, 0, 150).pos)
    }

    @Test fun sinDosCuadrosNoSeSabenLosFps() {
        val p = FramePacer()
        assertFalse(p.onFrame(1000 * ms, 1005 * ms))
        assertEquals(0.0, p.sourceFps, 0.0)
    }

    @Test fun cuadroSaltadoNoCambiaLosFps() {
        val p = FramePacer()
        var pts = 0L
        for (i in 0 until 60) {
            p.onFrame(pts, pts + 5 * ms)
            pts += frame60
        }
        pts += frame60  // se perdio uno
        assertTrue("con un cuadro perdido se puede interpolar", p.onFrame(pts, pts + 5 * ms))
        assertEquals(60.0, p.sourceFps, 0.5)
    }

    @Test fun pausaLargaCortaLaInterpolacion() {
        val p = FramePacer()
        for (i in 0 until 30) p.onFrame(i * frame60, i * frame60 + 5 * ms)
        val later = 29 * frame60 + 1_000 * ms
        assertFalse(p.onFrame(later, later + 5 * ms))
        p.reset()
        assertEquals(0.0, p.sourceFps, 0.0)
    }

    @Test fun seAdaptaSiBajaA30() {
        val p = FramePacer()
        var pts = 0L
        repeat(60) {
            p.onFrame(pts, pts + 5 * ms)
            pts += frame60
        }
        repeat(30) {
            pts += 2 * frame60
            p.onFrame(pts, pts + 5 * ms)
        }
        assertEquals(30.0, p.sourceFps, 0.5)
    }

    @Test fun retrasoSubeRapidoYBajaDespacio() {
        val p = FramePacer()
        for (i in 0 until 60) p.onFrame(i * frame60, i * frame60 + 4 * ms)
        val base = p.targetDelayNs
        // Unos cuadros llegan 20 ms tarde
        for (i in 60 until 64) p.onFrame(i * frame60, i * frame60 + 24 * ms)
        val alto = p.targetDelayNs
        assertTrue(alto > base + 15 * ms)
        // Vuelve a llegar a tiempo: baja, pero de a poco
        p.onFrame(64 * frame60, 64 * frame60 + 4 * ms)
        assertTrue(p.targetDelayNs < alto && p.targetDelayNs > alto - 2 * ms)
    }

    @Test fun cuandoValeLaPena() {
        assertTrue(FramePacer.useful(60.0, 120f))
        assertTrue(FramePacer.useful(60.0, 90f))
        assertTrue(FramePacer.useful(30.0, 60f))
        assertFalse(FramePacer.useful(60.0, 60f))
        assertFalse(FramePacer.useful(59.94, 60f))
        assertFalse(FramePacer.useful(120.0, 120f))
        assertFalse(FramePacer.useful(0.0, 120f))
    }

    /**
     * Simula la pantalla a 120 Hz con la capturadora a 60 fps que llegan con retrasos
     * variables: el tiempo que muestra cada refresco debe avanzar parejo (8,3 ms) y nunca
     * retroceder, que es lo que hace que se vea fluido.
     */
    @Test fun movimientoParejoA120Hz() = movimientoParejo(hz = 120.0, fps = 60.0)

    @Test fun movimientoParejoA90Hz() = movimientoParejo(hz = 90.0, fps = 60.0)

    @Test fun movimientoParejoDe30a120() = movimientoParejo(hz = 120.0, fps = 30.0)

    @Test fun movimientoParejoA144Hz() = movimientoParejo(hz = 144.0, fps = 60.0)

    @Test fun movimientoParejoConLlegadasMuyDesparejas() = movimientoParejo(hz = 120.0, fps = 60.0, latMaxMs = 20)

    private fun movimientoParejo(hz: Double, fps: Double, latMaxMs: Long = 9) {
        val rnd = Random(7)
        val vsync = (1e9 / hz).toLong()
        val interval = (1e9 / fps).toLong()
        val p = FramePacer()
        // Cuadros: pts con +-0,5 ms de variacion y llegada 2..latMaxMs ms despues
        val frames = (0 until (fps * 4).toInt()).map { i ->
            val pts = 1_000 * ms + i * interval + rnd.nextLong(-ms / 2, ms / 2)
            pts to pts + rnd.nextLong(2 * ms, latMaxMs * ms)
        }
        // Los ultimos cuadros guardados, como en FrameGen
        val ring = LongArray(FrameGen.RING)
        var n = 0
        var next = 0
        val shown = ArrayList<Double>()
        var now = 1_000 * ms + rnd.nextLong(0, vsync)
        val end = frames.last().second
        while (now < end) {
            // En cada refresco se recoge lo que haya llegado (como el hilo de render)
            while (next < frames.size && frames[next].second <= now) {
                val pts = frames[next].first
                if (p.onFrame(pts, now)) {
                    if (n == ring.size) System.arraycopy(ring, 1, ring, 0, --n)
                    ring[n++] = pts
                } else {
                    ring[0] = pts
                    n = 1
                }
                next++
            }
            if (n > 0) {
                val pick = FramePacer.pick(ring, n, p.shownTime(now))
                val b = ring[pick.pos].toDouble()
                val a = if (pick.pos > 0) ring[pick.pos - 1].toDouble() else b
                shown.add(a + pick.t * (b - a))
            }
            now += vsync
        }
        val steps = shown.zipWithNext { a, b -> (b - a) / 1e6 }.drop(hz.toInt())  // tras 1 s
        val expected = vsync / 1e6
        assertTrue("nunca retrocede: ${steps.minOrNull()}", steps.all { it >= 0 })
        // Parejo: cada paso a menos de un 15 % de un refresco (el retraso cambia como mucho un 10 %)
        val good = steps.count { kotlin.math.abs(it - expected) < expected * 0.15 }
        assertTrue("pasos parejos: $good de ${steps.size}", good >= steps.size * 0.98)
        // Retraso agregado razonable: menos de 2 intervalos + el margen
        assertTrue(p.addedDelayNs < 2 * interval + 3 * ms)
    }
}
