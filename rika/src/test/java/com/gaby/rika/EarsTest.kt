package com.gaby.rika

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EarsTest {

    @Test
    fun contestaRapidoSiLaFraseYaEstaCompleta() {
        for (q in listOf("qué hora es", "pon Despacito en YouTube", "la siguiente", "súbele más", "cómo estás", "abre WhatsApp")) {
            val w = Ears.waitFor(q)
            assertTrue(q, w.trustEnd)
            assertTrue(q, w.quietMs <= 500 && w.stableMs <= 800)
        }
    }

    @Test
    fun esperaSiLaFraseQuedoAMedias() {
        for (q in listOf("pon la canción de", "reproduce", "abre la", "dime cuál es el", "pon música de Bad Bunny y", "este eh", "ponme una")) {
            val w = Ears.waitFor(q)
            assertFalse(q, w.trustEnd)
            assertTrue(q, w.quietMs >= 1_000 && w.stableMs >= 1_500)
        }
    }

    @Test
    fun separaElNombreDeLaPregunta() {
        assertEquals("qué hora es", Ears.commandOf("Mia, qué hora es"))
        assertEquals("pon la canción de", Ears.commandOf("Mia pon la canción de"))
        assertTrue(Ears.isWakeOnly("Mia"))
        assertFalse(Ears.isWakeOnly("Mia qué hora es"))
        assertFalse(Ears.isWakeOnly("qué hora es"))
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
    fun microNormalPrimeroElQueYaFunciono() {
        val google = "com.google.android.tts/x.Google"
        val samsung = "com.samsung.android.bixby.agent/.R"
        assertEquals(listOf("", google, samsung), Ears.orderNormal("", listOf(google, samsung)))
        assertEquals(listOf(samsung, "", google), Ears.orderNormal(samsung, listOf(google, samsung)))
        // Si ya no esta instalado, se ignora.
        assertEquals(listOf("", google), Ears.orderNormal("com.viejo/.X", listOf(google)))
        assertEquals(listOf(""), Ears.orderNormal("", emptyList()))
    }
}
