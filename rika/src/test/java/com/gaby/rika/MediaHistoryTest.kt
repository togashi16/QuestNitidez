package com.gaby.rika

import com.gaby.rika.MediaHistory.Track
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaHistoryTest {

    private val spotify = MediaCmd.App.SPOTIFY.pkg
    private val youtube = MediaCmd.App.YOUTUBE.pkg

    @Test
    fun laMasRecienteVaArribaSinRepetir() {
        var l = emptyList<Track>()
        l = MediaHistory.add(l, Track("Animals", "Martin Garrix", spotify, 1))
        l = MediaHistory.add(l, Track("Despacito", "Luis Fonsi", spotify, 2))
        l = MediaHistory.add(l, Track("Animals", "Martin Garrix", spotify, 3))
        assertEquals(listOf("Animals", "Despacito"), l.map { it.title })
        assertEquals(3L, l[0].at)
        l = MediaHistory.add(l, Track("", "x", spotify, 4))
        assertEquals(2, l.size)
        repeat(20) { l = MediaHistory.add(l, Track("Canción $it", "", spotify, 10L + it)) }
        assertEquals(MediaHistory.MAX, l.size)
    }

    @Test
    fun laUltimaNoEsLaQueSuenaAhorita() {
        val l = listOf(
            Track("Animals", "Martin Garrix", spotify, 3),
            Track("Despacito", "Luis Fonsi", spotify, 2),
        )
        assertEquals("Animals", MediaHistory.last(l, null)?.title)
        assertEquals("Despacito", MediaHistory.last(l, Track("Animals", "Martin Garrix", spotify, 5))?.title)
        assertEquals("Animals", MediaHistory.last(l, Track("Tusa", "Karol G", youtube, 5))?.title)
        assertNull(MediaHistory.last(l.take(1), Track("Animals", "Martin Garrix", spotify, 5)))
        assertNull(MediaHistory.last(emptyList(), null))
    }

    @Test
    fun loQuePedisteSeJuntaConLoQueMuestraLaApp() {
        // Rika pidió "Animals, de Martin Garrix" a Spotify y luego Spotify dice que suena "Animals".
        var l = listOf(MediaHistory.asked("Animals, de Martin Garrix", spotify, 1_000))
        assertEquals("Animals", l[0].title)
        assertEquals("Martin Garrix", l[0].artist)
        l = MediaHistory.add(l, Track("Animals", "Martin Garrix", spotify, 5_000))
        assertEquals(1, l.size)
        assertTrue(l[0].asked)

        // En YouTube Rika la dice corta y la app con el nombre completo del video.
        l = MediaHistory.add(l, MediaHistory.asked("Martin Garrix - Animals", youtube, 10_000))
        l = MediaHistory.add(l, Track("Martin Garrix - Animals (Official Video)", "Martin Garrix", youtube, 12_000))
        assertEquals(listOf(youtube, spotify), l.map { it.pkg })
        assertEquals("Martin Garrix - Animals (Official Video)", l[0].title)

        // Estando sonando, "la última" es la de antes aunque se escriba distinto (y no la misma en otra app).
        l = l + Track("Tusa", "Karol G", spotify, 500)
        assertEquals("Tusa", MediaHistory.last(l, Track("Martin Garrix - Animals (Official Video)", "Martin Garrix", youtube, 13_000))?.title)
    }

    @Test
    fun otraCancionNoSeJunta() {
        var l = listOf(MediaHistory.asked("Despacito, de Luis Fonsi", spotify, 1_000))
        l = MediaHistory.add(l, Track("Tusa", "Karol G", spotify, 5_000))
        assertEquals(listOf("Tusa", "Despacito"), l.map { it.title })
        assertFalse(MediaHistory.alike(l[0], l[1]))
    }

    @Test
    fun seGuardaYSeLee() {
        val l = listOf(
            Track("Animals", "Martin Garrix", spotify, 3, asked = true),
            Track("Tusa \"remix\"", "", youtube, 2),
        )
        assertEquals(l, MediaHistory.decode(MediaHistory.encode(l)))
        assertEquals(emptyList<Track>(), MediaHistory.decode("no es json"))
        assertEquals(emptyList<Track>(), MediaHistory.decode("[]"))
    }

    @Test
    fun paraBuscarlaOtraVez() {
        assertEquals("Bad Bunny - DtMF", MediaHistory.cleanTitle("Bad Bunny - DtMF (Video Oficial)"))
        assertEquals("Animals", MediaHistory.cleanTitle("Animals [Official Music Video]"))
        assertEquals("Animals (Remix)", MediaHistory.cleanTitle("Animals (Remix)"))
        assertEquals("Animals Martin Garrix", MediaHistory.searchQuery(Track("Animals", "Martin Garrix", spotify, 1)))
        assertEquals("Bad Bunny - DtMF", MediaHistory.searchQuery(Track("Bad Bunny - DtMF (Video Oficial)", "Bad Bunny", youtube, 1)))
        assertEquals("Tusa Karol G", MediaHistory.searchQuery(Track("Tusa", "Karol G - Topic", youtube, 1)))
        assertEquals("Tusa", MediaHistory.searchQuery(Track("Tusa", "", youtube, 1)))
        assertEquals("«Animals», de Martin Garrix", Track("Animals", "Martin Garrix", spotify, 1).spoken)
    }
}
