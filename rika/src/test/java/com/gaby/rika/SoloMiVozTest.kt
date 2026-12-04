package com.gaby.rika

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class SoloMiVozTest {

    private val phrase = VoiceTrainer.PHRASES[0] // «Mia, ¿qué hora es?»

    @Test
    fun laPruebaSoloValeSiEntendioTuFrase() {
        assertTrue(VoiceTrainer.heardPhrase(phrase, "Mia qué hora es"))
        assertTrue(VoiceTrainer.heardPhrase(phrase, "mía qué hora es"))
        assertTrue(VoiceTrainer.heardPhrase(phrase, "qué hora es"))
        assertTrue(VoiceTrainer.heardPhrase(phrase, "Mya, que hora es?"))
        assertTrue(VoiceTrainer.heardPhrase(phrase, "mia la hora"))
        // Lo que oiria con el micro normal (la tele, alguien mas), no tu frase:
        assertFalse(VoiceTrainer.heardPhrase(phrase, "qué es"))
        assertFalse(VoiceTrainer.heardPhrase(phrase, "hola"))
        assertFalse(VoiceTrainer.heardPhrase(phrase, ""))
        assertFalse(VoiceTrainer.heardPhrase(phrase, "y ahora qué pasa con el partido"))
    }

    @Test
    fun primeroLosReconocedoresDeGoogle() {
        val list = listOf(
            "com.samsung.android.bixby.agent/.Recognizer" to "Samsung",
            "com.google.android.googlequicksearchbox/com.google.android.voicesearch.serviceapi.GoogleRecognitionService" to "Google",
            "com.google.android.tts/com.google.android.apps.speech.tts.googletts.service.GoogleTTSRecognitionService" to "Speech Services",
            "com.samsung.android.bixby.agent/.Recognizer" to "Samsung",
            "com.otro/.Voz" to "Otro",
        )
        val order = Ears.orderServices(list).map { it.second }
        assertEquals(listOf("Speech Services", "Google", "Samsung", "Otro"), order)
    }

    @Test
    fun limpiaLoQueTranscribeGemini() {
        assertEquals("Mia, ¿qué hora es?", CloudEars.clean("Mia, ¿qué hora es?\n"))
        assertEquals("Mia, abre WhatsApp", CloudEars.clean("«Mia, abre WhatsApp»"))
        assertEquals("pon Despacito", CloudEars.clean("Transcripción: \"pon Despacito\""))
        assertEquals("", CloudEars.clean("-"))
        assertEquals("", CloudEars.clean(" - "))
        assertEquals("", CloudEars.clean(""))
    }

    @Test
    fun mandaElAudioComoWav() {
        val pcm = shortArrayOf(0, 1000, -1000, 32767)
        val wav = CloudEars.wav(pcm, pcm.size, 1f)
        assertEquals(44 + pcm.size * 2, wav.size)
        assertEquals("RIFF", String(wav, 0, 4, Charsets.US_ASCII))
        assertEquals("WAVE", String(wav, 8, 4, Charsets.US_ASCII))
        assertEquals("data", String(wav, 36, 4, Charsets.US_ASCII))
        val b = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(36 + pcm.size * 2, b.getInt(4))
        assertEquals(1, b.getShort(20).toInt())        // PCM
        assertEquals(1, b.getShort(22).toInt())        // mono
        assertEquals(Mic.RATE, b.getInt(24))
        assertEquals(16, b.getShort(34).toInt())
        assertEquals(pcm.size * 2, b.getInt(40))
        val body = ByteArray(pcm.size * 2)
        Mic.amplify(pcm, pcm.size, 1f, body)
        assertArrayEquals(body, wav.copyOfRange(44, wav.size))
    }

    @Test
    fun pideSoloLaTranscripcion() {
        val req = JSONObject(CloudEars.buildRequest("QUJD", thinking = true).toString())
        val parts = req.getJSONArray("contents").getJSONObject(0).getJSONArray("parts")
        val audio = parts.getJSONObject(0).getJSONObject("inlineData")
        assertEquals("audio/wav", audio.getString("mimeType"))
        assertEquals("QUJD", audio.getString("data"))
        assertTrue(req.getJSONObject("systemInstruction").toString().contains("transcri"))
        assertEquals("MINIMAL", req.getJSONObject("generationConfig").getJSONObject("thinkingConfig").getString("thinkingLevel"))
        assertFalse(CloudEars.buildRequest("QUJD", thinking = false).getJSONObject("generationConfig").has("thinkingConfig"))
    }

    @Test
    fun explicaPorQueNoPudo() {
        assertTrue(CloudEars.failure(429, "Resource exhausted", "m").let { !it.fatal && it.why.contains("cuota") })
        assertTrue(CloudEars.failure(400, "API key not valid. Please pass a valid API key.", "m").let { it.fatal && it.why.contains("llave") })
        assertTrue(CloudEars.failure(403, "Permission denied", "m").fatal)
        assertTrue(CloudEars.failure(404, "not found", "gemini-x").why.contains("gemini-x"))
        assertTrue(CloudEars.failure(503, "overloaded", "m").network)
    }
}
