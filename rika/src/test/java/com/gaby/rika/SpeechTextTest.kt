package com.gaby.rika

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechTextTest {

    @Test fun limpiaMarkdownYEmojis() {
        val s = SpeechText.clean("[happy] **¡Claro!** 😄 Tienes:\n- 5,2 GB libres\n- 72 % de batería [1]\nMira https://x.com")
        assertEquals("[happy] ¡Claro! Tienes: 5,2 GB libres. 72 % de batería. Mira.", s)
    }

    @Test fun quitaEtiquetasParaPantalla() {
        assertEquals("¡Hola! ¿Qué tal?", SpeechText.stripTags("[excited] ¡Hola! [curious] ¿Qué tal?"))
    }

    @Test fun partesCortasYPrimeraRapida() {
        val text = "[excited] ¡Claro que sí! Son las 5:10 p. m. del miércoles. " +
            "Tu batería está al setenta y dos por ciento y no estás cargando. " +
            "Además tienes bastante memoria libre, así que puedes instalar más juegos sin problema."
        val parts = SpeechText.chunks(text, max = 120, minFirst = 40)
        assertTrue(parts.size >= 2)
        assertTrue(parts.all { it.length <= 120 })
        assertEquals(text.replace(Regex("\\s+"), " "), parts.joinToString(" "))
        assertFalse("no corta en p. m.", parts.any { it.endsWith("p.") })
    }

    @Test fun cadaParteLlevaEmocion() {
        val parts = SpeechText.withTags(listOf("[happy] Hola. [curious] ¿Sabías?", "Es genial.", "[laughing] ¡Ja!"))
        assertEquals(listOf("[happy] Hola. [curious] ¿Sabías?", "[curious] Es genial.", "[laughing] ¡Ja!"), parts)
        assertEquals("[excited] Hola", SpeechText.withTags(listOf("Hola")).first())
    }

    @Test fun textoLargoSinPuntos() {
        val long = (1..80).joinToString(" ") { "palabra$it" }
        val parts = SpeechText.chunks(long, max = 100)
        assertTrue(parts.all { it.length <= 100 })
        assertEquals(long, parts.joinToString(" "))
    }

    @Test fun etiquetaSolaSePega() {
        assertEquals(listOf("[happy] ¡Hola!"), SpeechText.chunks("[happy]\n¡Hola!".let { SpeechText.clean(it) }))
    }
}
