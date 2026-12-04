package com.gaby.rika

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.sin
import kotlin.random.Random

/** Rika graba con el micro del celular ([Recorder]) y Gemini pasa tu voz a texto ([CloudEars]). */
class MicrofonoTest {

    @Test
    fun limpiaLoQueTranscribeGemini() {
        assertEquals("Mia, ¿qué hora es?", CloudEars.clean("Mia, ¿qué hora es?\n"))
        assertEquals("Mia, abre WhatsApp", CloudEars.clean("«Mia, abre WhatsApp»"))
        assertEquals("pon Despacito", CloudEars.clean("Transcripción: \"pon Despacito\""))
        assertEquals("", CloudEars.clean("-"))
        assertEquals("", CloudEars.clean(" - "))
        assertEquals("", CloudEars.clean("…"))
        assertEquals("", CloudEars.clean(""))
    }

    @Test
    fun mandaElAudioComoWav() {
        val pcm = shortArrayOf(0, 1000, -1000, 32767)
        val wav = CloudEars.wav(pcm, 1f)
        assertEquals(44 + pcm.size * 2, wav.size)
        assertEquals("RIFF", String(wav, 0, 4, Charsets.US_ASCII))
        assertEquals("WAVE", String(wav, 8, 4, Charsets.US_ASCII))
        assertEquals("data", String(wav, 36, 4, Charsets.US_ASCII))
        val b = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(36 + pcm.size * 2, b.getInt(4))
        assertEquals(1, b.getShort(20).toInt())        // PCM
        assertEquals(1, b.getShort(22).toInt())        // mono
        assertEquals(Recorder.RATE, b.getInt(24))
        assertEquals(16, b.getShort(34).toInt())
        assertEquals(pcm.size * 2, b.getInt(40))
        for (i in pcm.indices) assertEquals(pcm[i], b.getShort(44 + 2 * i))
    }

    @Test
    fun subeElVolumenSiHablasDeLejosSinSaturar() {
        assertEquals(8f, CloudEars.gainFor(shortArrayOf(0, 500, -800)), 0.01f)      // muy bajito: x8 maximo
        assertEquals(4f, CloudEars.gainFor(shortArrayOf(0, 5_750, -100)), 0.01f)
        assertEquals(1f, CloudEars.gainFor(shortArrayOf(0, 30_000, -32_768)), 0.01f) // ya fuerte: igual
        val wav = CloudEars.wav(shortArrayOf(1_000, -2_000, 2_875))   // x8
        val b = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(-16_000, b.getShort(46).toInt())
        assertEquals(23_000, b.getShort(48).toInt())
    }

    @Test
    fun pideSoloLaTranscripcion() {
        val req = JSONObject(CloudEars.buildRequest("QUJD", thinking = true).toString())
        val parts = req.getJSONArray("contents").getJSONObject(0).getJSONArray("parts")
        val audio = parts.getJSONObject(0).getJSONObject("inlineData")
        assertEquals("audio/wav", audio.getString("mimeType"))
        assertEquals("QUJD", audio.getString("data"))
        val prompt = req.getJSONObject("systemInstruction").toString()
        assertTrue(prompt.contains("transcri"))
        assertTrue(prompt.contains("Mia"))
        assertEquals("MINIMAL", req.getJSONObject("generationConfig").getJSONObject("thinkingConfig").getString("thinkingLevel"))
        assertFalse(CloudEars.buildRequest("QUJD", thinking = false).getJSONObject("generationConfig").has("thinkingConfig"))
    }

    @Test
    fun explicaPorQueNoPudo() {
        assertTrue(CloudEars.failure(429, "Resource exhausted", "m").let { !it.fatal && it.quota && it.why.contains("cuota") })
        assertTrue(CloudEars.failure(400, "API key not valid. Please pass a valid API key.", "m").let { it.fatal && it.why.contains("llave") })
        assertTrue(CloudEars.failure(400, "Unsupported audio", "m").let { it.fatal && it.why.contains("audio") })
        assertTrue(CloudEars.failure(403, "Permission denied", "m").fatal)
        assertTrue(CloudEars.failure(404, "not found", "gemini-x").why.contains("gemini-x"))
        assertTrue(CloudEars.failure(503, "overloaded", "m").let { it.network && !it.fatal })
    }

    /** Alimenta el detector con [ms] milisegundos de un nivel; guarda los eventos y cuando pasaron. */
    private fun Recorder.Vad.run(rms: Double, voiced: Boolean, ms: Int, events: MutableList<Pair<Recorder.Vad.Event, Int>>, t: IntArray) {
        repeat(ms / 20) {
            t[0] += 20
            feed(rms, voiced, 20)?.let { events += it to t[0] }
        }
    }

    @Test
    fun contestaEnCuantoDejasDeHablarAunqueHayaTele() {
        val vad = Recorder.Vad()
        val ev = ArrayList<Pair<Recorder.Vad.Event, Int>>()
        val t = intArrayOf(0)
        vad.run(40.0, false, 1_000, ev, t)          // cuarto en silencio
        vad.run(3_000.0, true, 1_500, ev, t)        // hablas
        assertEquals(Recorder.Vad.Event.START, ev.single().first)
        val stop = t[0]
        vad.run(400.0, true, 2_000, ev, t)          // la tele sigue, mas bajito que tu voz
        assertEquals(2, ev.size)
        assertEquals(Recorder.Vad.Event.END, ev[1].first)
        assertTrue("tardó ${ev[1].second - stop} ms", ev[1].second - stop <= Recorder.END_MS + 40)
    }

    @Test
    fun noTeCortaEnUnaPausaCortitaNiSiBajasUnPocoLaVoz() {
        val vad = Recorder.Vad()
        val ev = ArrayList<Pair<Recorder.Vad.Event, Int>>()
        val t = intArrayOf(0)
        vad.run(40.0, false, 1_000, ev, t)
        vad.run(3_000.0, true, 800, ev, t)
        vad.run(40.0, false, 300, ev, t)            // respiras
        vad.run(1_200.0, true, 800, ev, t)          // sigues, un poco mas bajito
        assertEquals(listOf(Recorder.Vad.Event.START), ev.map { it.first })
        vad.run(40.0, false, 1_000, ev, t)
        assertEquals(listOf(Recorder.Vad.Event.START, Recorder.Vad.Event.END), ev.map { it.first })
    }

    @Test
    fun unGolpeNoEsUnaFrase() {
        val vad = Recorder.Vad()
        val ev = ArrayList<Pair<Recorder.Vad.Event, Int>>()
        val t = intArrayOf(0)
        vad.run(40.0, false, 1_000, ev, t)
        vad.run(5_000.0, false, 400, ev, t)         // portazo / aplauso: fuerte pero sin tono de voz
        vad.run(40.0, false, 1_000, ev, t)
        assertTrue(ev.isEmpty())
    }

    @Test
    fun laTeleSinPararNoDejaLaFraseAbierta() {
        // Un sonido que no para (parejo o que sube y baja) se vuelve "fondo" o se corta: a lo mas 12 s.
        for (pattern in listOf(doubleArrayOf(2_500.0), doubleArrayOf(3_000.0, 9_000.0, 6_000.0))) {
            val vad = Recorder.Vad()
            val ev = ArrayList<Pair<Recorder.Vad.Event, Int>>()
            val t = intArrayOf(0)
            vad.run(40.0, false, 1_000, ev, t)
            repeat(14_000 / 20) { vad.run(pattern[it % pattern.size], true, 20, ev, t) }
            assertEquals(Recorder.Vad.Event.START, ev[0].first)
            assertTrue(ev.toString(), ev.size >= 2 && ev[1].second - ev[0].second <= Recorder.MAX_SPEECH_MS + 300)
        }
    }

    @Test
    fun distingueLaVozDelRuido() {
        fun tone(hz: Double) = ShortArray(640) { (sin(2 * PI * hz * it / Recorder.RATE) * 8_000).toInt().toShort() }
        assertTrue(Recorder.isVoiced(tone(150.0)))  // voz grave
        assertTrue(Recorder.isVoiced(tone(250.0)))  // voz aguda
        val rnd = Random(7)
        assertFalse(Recorder.isVoiced(ShortArray(640) { rnd.nextInt(-8_000, 8_000).toShort() })) // ruido
        assertFalse(Recorder.isVoiced(tone(50.0)))  // zumbido de la luz
        assertFalse(Recorder.isVoiced(ShortArray(640)))
        assertEquals(0f, Recorder.levelOf(0.0))
        assertEquals(1f, Recorder.levelOf(32_768.0))
    }
}
