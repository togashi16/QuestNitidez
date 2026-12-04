package com.gaby.rika

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RikaExtrasTest {

    @Test
    fun nuncaDiceMiAmor() {
        assertEquals("[happy] ¡Claro! Son las 5.", SpeechText.noPetNames("[happy] ¡Claro, mi amor! Son las 5."))
        assertEquals("[excited] Son las 5 y 10.", SpeechText.noPetNames("[excited] Mi amor, son las 5 y 10."))
        assertEquals("¡Qué gusto! ¿Cómo estás?", SpeechText.noPetNames("¡Mi vida, qué gusto! ¿Cómo estás, cariño?"))
        assertEquals("¡Hola! ¿En qué te ayudo?", SpeechText.noPetNames("¡Hola, linda! ¿En qué te ayudo?"))
        assertEquals("¡Hola! Ya casi.", SpeechText.noPetNames("¡Hola corazón! Ya casi."))
        assertEquals("Listo.", SpeechText.noPetNames("Listo, amor."))
        // "amor" que no es para llamarte se queda.
        assertEquals("Es una canción de amor muy bonita.", SpeechText.noPetNames("Es una canción de amor muy bonita."))
        assertEquals("El amor es lo más bonito.", SpeechText.noPetNames("El amor es lo más bonito."))
    }

    @Test
    fun amplificaSinTronar() {
        val input = shortArrayOf(1000, -1000, 20000, -30000, 0)
        val out = ByteArray(input.size * 2)
        Mic.amplify(input, input.size, 3f, out)
        fun sample(i: Int) = ((out[2 * i + 1].toInt() shl 8) or (out[2 * i].toInt() and 0xFF)).toShort().toInt()
        assertTrue(sample(0) in 2998..3002)
        assertTrue(sample(1) in -3002..-2998)
        assertTrue(sample(2) in 19_000..32_767)   // limitado, no se pasa del maximo
        assertTrue(sample(3) in -32_768..-19_000)
        assertEquals(0, sample(4))
        assertTrue(Mic.levelOf(32768.0) > 0.99f)
        assertEquals(0f, Mic.levelOf(0.0))
    }

    @Test
    fun detectaCuandoDejasDeHablar() {
        val vad = Mic.Vad()
        repeat(50) { assertNull(vad.feed(100.0, false, 20)) }   // ruido de fondo
        var started = false
        repeat(30) { if (vad.feed(3000.0, true, 20) == Mic.Vad.Event.START) started = true }
        assertTrue(started)
        assertTrue(vad.speaking)
        var ended = false
        repeat(60) { if (vad.feed(100.0, false, 20) == Mic.Vad.Event.END) ended = true }
        assertTrue(ended)
        assertFalse(vad.speaking)
    }

    @Test
    fun primerVideoDeYouTube() {
        val page = "...\"itemSectionRenderer\":{\"contents\":[{\"videoRenderer\":{\"videoId\":\"kJQP7kiw5Fk\"," +
            "\"thumbnail\":{},\"title\":{\"runs\":[{\"text\":\"Luis Fonsi - Despacito ft. Daddy Yankee \\u0026 \\\"amigos\\\"\"}]}}}"
        val v = YouTube.firstVideo(page)!!
        assertEquals("kJQP7kiw5Fk", v.id)
        assertEquals("Luis Fonsi - Despacito ft. Daddy Yankee & \"amigos\"", v.title)
        assertNull(YouTube.firstVideo("{\"contents\":[]}"))
        // El titulo aun no llega: espera a leer mas.
        assertNull(YouTube.firstVideo("{\"videoRenderer\":{\"videoId\":\"kJQP7kiw5Fk\",\"thumb"))
    }

    @Test
    fun variosVideosDeYouTube() {
        fun r(id: String, t: String) = "{\"videoRenderer\":{\"videoId\":\"$id\",\"thumbnail\":{},\"title\":{\"runs\":[{\"text\":\"$t\"}]}}},"
        val page = "{\"contents\":[" + r("kJQP7kiw5Fk", "Despacito") + r("kJQP7kiw5Fk", "repetido") + r("72UO0v5ESUo", "Despacito (Audio)") +
            r("whwe0KD_rGw", "Despacito Letra") + "]}"
        val vs = YouTube.videos(page, 4)
        assertEquals(listOf("kJQP7kiw5Fk", "72UO0v5ESUo", "whwe0KD_rGw"), vs.map { it.id })
        assertEquals("Despacito (Audio)", vs[1].title)
        assertEquals(listOf("kJQP7kiw5Fk"), YouTube.videos(page, 1).map { it.id })
        // El ultimo aun no trae titulo: se devuelven solo los completos.
        val cut = "{\"contents\":[" + r("kJQP7kiw5Fk", "Despacito") + "{\"videoRenderer\":{\"videoId\":\"72UO0v5ESUo\",\"thu"
        assertEquals(listOf("kJQP7kiw5Fk"), YouTube.videos(cut, 4).map { it.id })
    }

    @Test
    fun tituloCorto() {
        assertEquals("Bad Bunny - Tití Me Preguntó", Music.shortTitle("Bad Bunny - Tití Me Preguntó (Video Oficial) | Un Verano Sin Ti"))
        assertEquals("Luis Fonsi - Despacito ft. Daddy Yankee", Music.shortTitle("Luis Fonsi - Despacito ft. Daddy Yankee"))
        assertEquals("Queen - Bohemian Rhapsody", Music.shortTitle("Queen – Bohemian Rhapsody [Official Video Remastered]".replace("–", "-")))
    }
}
