package com.gaby.rika

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.sin
import kotlin.random.Random

class VoiceprintTest {

    /** Voz de mentiritas: pulsos de la "garganta" a [f0] Hz filtrados por los formantes de unas vocales. */
    private fun voice(f0: Double, tract: Double, vowels: List<Int>, seed: Long, noise: Double = 30.0): ShortArray {
        val rnd = Random(seed)
        val fs = 16_000.0
        val formants = arrayOf(
            doubleArrayOf(730.0, 1090.0, 2440.0), doubleArrayOf(530.0, 1840.0, 2480.0), doubleArrayOf(270.0, 2290.0, 3010.0),
            doubleArrayOf(570.0, 840.0, 2410.0), doubleArrayOf(300.0, 870.0, 2240.0),
        )
        val bw = doubleArrayOf(80.0, 90.0, 120.0)
        val perVowel = 4_000
        val n = perVowel * vowels.size + 6_000
        val out = DoubleArray(n)
        val y1 = DoubleArray(3)
        val y2 = DoubleArray(3)
        var phase = 0.0
        for (i in 0 until n) {
            val k = if (i < 3_000) -1 else (i - 3_000) / perVowel
            if (k !in vowels.indices) continue
            val f = f0 * (1 + 0.06 * sin(2 * PI * i / fs * 2.5) + rnd.nextDouble(-0.01, 0.01))
            phase += f / fs
            var s = rnd.nextDouble(-0.02, 0.02) // un poco de aire
            if (phase >= 1) {
                phase -= 1
                s += 1.0
            }
            for (j in 0 until 3) {
                val r = exp(-PI * bw[j] / fs)
                val a1 = 2 * r * cos(2 * PI * formants[vowels[k]][j] * tract / fs)
                val y = s + a1 * y1[j] - r * r * y2[j]
                y2[j] = y1[j]
                y1[j] = y
                s = y
            }
            out[i] = s
        }
        val peak = out.maxOf { kotlin.math.abs(it) }.coerceAtLeast(1e-9)
        return ShortArray(n) { (out[it] / peak * 12_000 + rnd.nextDouble(-noise, noise)).toInt().toShort() }
    }

    // Frases de 6 vocales (como una frase corta de verdad).
    private val a = listOf(listOf(0, 1, 2, 3, 4, 1), listOf(3, 4, 0, 2, 1, 0), listOf(1, 3, 2, 0, 4, 2), listOf(4, 2, 1, 3, 0, 3))
    private val q = listOf(2, 0, 3, 1, 4, 0)

    @Test
    fun distingueVoces() {
        val profile = a.mapIndexed { i, v -> Voiceprint.analyze(voice(118.0, 1.0, v, i.toLong()))!! }
        val me = Voiceprint.score(profile, Voiceprint.analyze(voice(124.0, 1.0, q, 99))!!)
        val otherMan = Voiceprint.score(profile, Voiceprint.analyze(voice(122.0, 1.22, q, 98))!!)
        val woman = Voiceprint.score(profile, Voiceprint.analyze(voice(215.0, 1.15, q, 97))!!)
        val th = Voiceprint.threshold(Voiceprint.DEFAULT_STRICTNESS)
        assertTrue("tu voz: $me", me <= th)
        assertTrue("otro hombre: $otherMan", otherMan > th)
        assertTrue("mujer: $woman", woman > th)
        assertTrue(Voiceprint.similarity(me) > Voiceprint.similarity(otherMan))
        assertTrue(profile.all { !it.pitch.isNaN() && it.pitchHz in 100.0..140.0 })
    }

    @Test
    fun guardaYLeeLaHuella() {
        val s = Voiceprint.analyze(voice(150.0, 1.0, q, 5))!!
        val back = Voiceprint.decode(Voiceprint.encode(listOf(s, s)))
        assertEquals(2, back.size)
        assertEquals(0.0, Voiceprint.distance(s, back[0]), 1e-3)
        assertEquals(s.frames, back[1].frames)
        assertTrue(Voiceprint.decode("").isEmpty())
        assertTrue(Voiceprint.decode("basura|1;2;3").isEmpty())
    }

    @Test
    fun sinVozNoHayHuella() {
        assertNull(Voiceprint.analyze(ShortArray(16_000)))      // silencio
        assertNull(Voiceprint.analyze(ShortArray(2_000) { 1000 }))  // muy corto
        assertNotNull(Voiceprint.analyze(voice(150.0, 1.0, listOf(0, 1), 3)))
    }

    @Test
    fun tonoDeVoz() {
        val rnd = Random(1)
        val tone = ShortArray(640) { (8000 * sin(2 * PI * 150 * it / 16_000.0)).toInt().toShort() }
        val hiss = ShortArray(640) { rnd.nextInt(-8000, 8000).toShort() }
        assertTrue(Mic.isVoiced(tone))
        assertFalse(Mic.isVoiced(hiss))
    }

    @Test
    fun ruidoSinVozNoActivaARika() {
        val vad = Mic.Vad()
        repeat(50) { assertNull(vad.feed(80.0, false, 20)) }
        // Un golpe o aplauso fuerte (sin tono de voz) no cuenta como que empezaste a hablar.
        repeat(30) { assertNull(vad.feed(5000.0, false, 20)) }
        repeat(30) { vad.feed(80.0, false, 20) }
        var started = false
        repeat(20) { if (vad.feed(3000.0, true, 20) == Mic.Vad.Event.START) started = true }
        assertTrue(started)
    }

    @Test
    fun preguntasRapidas() {
        assertEquals(Local.Kind.HORA, Local.quick("qué hora es"))
        assertEquals(Local.Kind.HORA, Local.quick("¿Qué horas son?"))
        assertEquals(Local.Kind.BATERIA, Local.quick("cuánta batería tengo"))
        assertEquals(Local.Kind.RAM, Local.quick("cuánta RAM me queda libre"))
        assertEquals(Local.Kind.MEMORIA, Local.quick("cuánto espacio libre tiene mi celular"))
        assertEquals(Local.Kind.FECHA, Local.quick("qué día es hoy"))
        // Con algo mas, que conteste Gemini.
        assertNull(Local.quick("qué hora es en Japón"))
        assertNull(Local.quick("a qué hora juega el Madrid"))
        assertNull(Local.quick("cómo ahorro batería"))
        assertNull(Local.quick("qué día es mañana"))
        assertNull(Local.quick("cuéntame un chiste"))
    }
}
