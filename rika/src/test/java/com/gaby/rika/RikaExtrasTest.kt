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
