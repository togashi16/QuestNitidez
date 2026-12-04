package com.gaby.rika

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpotifyLinkTest {

    private val deezer = """
        {"data":[
          {"id":623698142,"readable":true,"title":"Despacito","title_short":"Despacito","duration":228,
           "artist":{"id":9198,"name":"Luis Fonsi"},"album":{"id":1,"title":"VIDA"},"type":"track"},
          {"id":3389132901,"title":"Hips Don't Lie (feat. Wyclef Jean)","title_short":"Hips Don't Lie","duration":221,
           "artist":{"name":"Shakira"},"album":{"title":"Oral Fixation, Vol. 2"},"type":"track"},
          {"id":0,"title":"sin id","artist":{"name":"x"},"type":"track"}
        ],"total":3}
    """.trimIndent()

    private fun song(title: String, artist: String, album: String = "", short: String = title) =
        SpotifyLink.Song(1, title, short, artist, album, 200)

    @Test
    fun leeLaBusquedaDeDeezer() {
        val songs = SpotifyLink.parseDeezerSearch(deezer)
        assertEquals(2, songs.size)
        assertEquals(SpotifyLink.Song(623698142, "Despacito", "Despacito", "Luis Fonsi", "VIDA", 228), songs[0])
        assertEquals("Hips Don't Lie", songs[1].shortTitle)
        assertEquals(emptyList<SpotifyLink.Song>(), SpotifyLink.parseDeezerSearch("""{"data":[],"total":0}"""))
        assertEquals(emptyList<SpotifyLink.Song>(), SpotifyLink.parseDeezerSearch("""{"error":{"type":"Exception"}}"""))
    }

    @Test
    fun leeTodosLosArtistas() {
        val track = """{"id":623698142,"title":"Despacito","artist":{"name":"Luis Fonsi"},
            "contributors":[{"name":"Luis Fonsi","role":"Main"},{"name":"Daddy Yankee","role":"Main"}]}"""
        assertEquals(listOf("Luis Fonsi", "Daddy Yankee"), SpotifyLink.parseContributors(track))
        assertEquals(listOf("Wyclef Jean"), SpotifyLink.featured("Hips Don't Lie (feat. Wyclef Jean)"))
        assertEquals(listOf("A", "B"), SpotifyLink.featured("Canción (ft. A & B)"))
        assertEquals(emptyList<String>(), SpotifyLink.featured("Despacito"))
    }

    @Test
    fun preguntaConVariasFormasDeEscribirLosArtistas() {
        val s = song("Despacito", "Luis Fonsi", "VIDA")
        val asks = SpotifyLink.lookups(s, listOf("Luis Fonsi", "Daddy Yankee"))
        val artists = asks.map { it.artist }
        assertEquals("Luis Fonsi, Daddy Yankee", artists.first())
        assertTrue("Luis Fonsi & Daddy Yankee" in artists)
        assertTrue("Luis Fonsi feat. Daddy Yankee" in artists)
        assertTrue("Luis Fonsi" in artists)
        assertEquals(artists.size, artists.toSet().size)

        val body = JSONArray(SpotifyLink.buildLookupBody(asks))
        assertEquals(asks.size, body.length())
        assertEquals("Despacito", body.getJSONObject(0).getString("track_name"))
        assertEquals("VIDA", body.getJSONObject(0).getString("release_name"))

        val two = SpotifyLink.lookups(song("Hips Don't Lie (feat. Wyclef Jean)", "Shakira", short = "Hips Don't Lie"), listOf("Shakira"))
        assertEquals(listOf("Hips Don't Lie", "Hips Don't Lie (feat. Wyclef Jean)"), two.map { it.track })
    }

    @Test
    fun leeLosIdsDeSpotify() {
        val r = """[{"artist_name":"Luis Fonsi, Daddy Yankee","spotify_track_ids":["5AgTL2WmiCvoObA8fpncKs","6habFhsOp2NvshLv26DqMb"]},
            {"artist_name":"Luis Fonsi","spotify_track_ids":[]},{"artist_name":"x","spotify_track_ids":["no-es-un-id"]}]"""
        val ids = SpotifyLink.parseLookupIds(r)
        assertEquals(3, ids.size)
        assertEquals("5AgTL2WmiCvoObA8fpncKs", ids[0].first())
        assertTrue(ids[1].isEmpty())
        assertTrue(ids[2].isEmpty())
        val found = SpotifyLink.Found("5AgTL2WmiCvoObA8fpncKs", song("Despacito", "Luis Fonsi"), listOf("Luis Fonsi", "Daddy Yankee"))
        assertEquals("spotify:track:5AgTL2WmiCvoObA8fpncKs", found.uri)
        assertEquals("Despacito, de Luis Fonsi y Daddy Yankee", found.label)
    }

    @Test
    fun revisaQueSeaLoQuePediste() {
        val despacito = song("Despacito", "Luis Fonsi", "VIDA")
        assertTrue(SpotifyLink.matches("Despacito", despacito))
        assertTrue(SpotifyLink.matches("Despacito de Luis Fonsi", despacito))
        assertTrue(SpotifyLink.matches("despasito", despacito))
        assertTrue(SpotifyLink.matches("Daddy Yankee Despacito", despacito))
        assertTrue(SpotifyLink.matches("Bad Bunny", song("DtMF", "Bad Bunny")))
        assertTrue(SpotifyLink.matches("Tití me preguntó", song("Tití Me Preguntó", "Bad Bunny")))
        assertFalse(SpotifyLink.matches("La Bamba", despacito))
        assertFalse(SpotifyLink.matches("canción del mar azul", despacito))
    }

    @Test
    fun quitaPalabrasDeRellenoParaReintentar() {
        assertEquals("Martín Garrix", SpotifyLink.simplify("cualquier canción de Martín Garrix"))
        assertEquals("Shakira", SpotifyLink.simplify("los mejores éxitos de Shakira"))
        assertEquals(null, SpotifyLink.simplify("Despacito"))
        assertEquals(null, SpotifyLink.simplify("una canción"))
    }

    @Test
    fun eligeLaVersionDelAlbumOriginal() {
        val html = """<head><meta property="og:title" content="Hips Don&#x27;t Lie (featuring Wyclef Jean)"/>
            <meta property="og:description" content="Shakira, Wyclef Jean · Oral Fixation, Vol. 2 · Song · 2006"/>"""
        assertEquals(SpotifyLink.Page("Hips Don't Lie (featuring Wyclef Jean)", "Oral Fixation, Vol. 2", "Song"), SpotifyLink.parsePage(html))
        assertEquals(null, SpotifyLink.parsePage("<html>sin datos</html>"))

        val s = song("Despacito", "Luis Fonsi", "VIDA")
        val ids = listOf("aaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbb", "cccccccccccccccccccccc")
        val compilation = SpotifyLink.Page("Despacito", "Shut Up Lets Dance", "Song")
        val original = SpotifyLink.Page("Despacito", "VIDA", "Song")
        val other = SpotifyLink.Page("Échame La Culpa", "VIDA", "Song")
        assertEquals("bbbbbbbbbbbbbbbbbbbbbb", SpotifyLink.pick(s, ids, listOf(compilation, original, null)))
        assertEquals("aaaaaaaaaaaaaaaaaaaaaa", SpotifyLink.pick(s, ids, listOf(compilation, null, null)))
        assertEquals("bbbbbbbbbbbbbbbbbbbbbb", SpotifyLink.pick(s, ids, listOf(other, compilation, null)))
        assertEquals(null, SpotifyLink.pick(s, ids, listOf(other, null, null)))
        assertEquals("aaaaaaaaaaaaaaaaaaaaaa", SpotifyLink.pick(s, ids, listOf(null, null, null)))
        val video = SpotifyLink.Page("Despacito", "Otro", "Music video")
        val single = SpotifyLink.Page("Despacito", "Despacito", "Song")
        assertEquals("bbbbbbbbbbbbbbbbbbbbbb", SpotifyLink.pick(s, ids, listOf(video, single, null)))
        val feat = SpotifyLink.Found("x", song("Hips Don't Lie (feat. Wyclef Jean)", "Shakira"), listOf("Shakira", "Wyclef Jean"))
        assertEquals("Hips Don't Lie, de Shakira y Wyclef Jean", feat.label)
    }
}
