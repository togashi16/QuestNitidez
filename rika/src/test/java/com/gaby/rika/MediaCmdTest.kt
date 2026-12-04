package com.gaby.rika

import com.gaby.rika.MediaCmd.App
import com.gaby.rika.MediaCmd.Cmd
import com.gaby.rika.MediaCmd.Key
import com.gaby.rika.MediaCmd.Level
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaCmdTest {

    private fun play(q: String, app: App? = null, video: Boolean = false) = Cmd.Play(q, app, video)

    @Test
    fun reproducirEnYouTubeYSpotify() {
        assertEquals(play("Despacito", App.YOUTUBE), MediaCmd.parse("reproduce Despacito en YouTube"))
        assertEquals(play("Bad Bunny", App.SPOTIFY), MediaCmd.parse("pon a Bad Bunny en Spotify"))
        assertEquals(play("Peso Pluma", App.YOUTUBE), MediaCmd.parse("ponme la canción de Peso Pluma en YouTube"))
        assertEquals(play("Hawái de Maluma", App.SPOTIFY), MediaCmd.parse("reproduce en Spotify la canción Hawái de Maluma"))
        assertEquals(play("La Bamba", App.YOUTUBE_MUSIC), MediaCmd.parse("pon La Bamba en YouTube Music"))
        assertEquals(play("Shakira", App.SPOTIFY), MediaCmd.parse("me puedes poner a Shakira en espotifai por favor"))
        assertEquals(play("Despacito", App.YOUTUBE), MediaCmd.parse("reproduce Despacito en yutub"))
        assertEquals(play("Peña", App.SPOTIFY), MediaCmd.parse("pon Peña en la app de Spotify"))
        assertEquals(play("Despacito", App.YOUTUBE, video = true), MediaCmd.parse("abre YouTube y pon Despacito"))
    }

    @Test
    fun cualquierCancionDeUnArtista() {
        assertEquals(play("Martín Garrix", App.SPOTIFY), MediaCmd.parse("Reproduce cualquier canción de Martín Garrix en Spotify"))
        assertEquals(play("Karol G", App.YOUTUBE), MediaCmd.parse("pon una canción cualquiera de Karol G en YouTube"))
        assertEquals(play("Shakira", App.SPOTIFY), MediaCmd.parse("pon algo de Shakira en Spotify"))
        assertEquals(play("Bad Bunny", App.YOUTUBE), MediaCmd.parse("pon música de Bad Bunny en YouTube"))
        assertEquals(play("Peso Pluma", App.SPOTIFY), MediaCmd.parse("reproduce las canciones de Peso Pluma en Spotify"))
        assertEquals(play("Daddy Yankee", App.SPOTIFY), MediaCmd.parse("reproduce alguna canción de Daddy Yankee en Spotify"))
        // Géneros: se buscan tal cual.
        assertEquals(play("canciones de amor", App.YOUTUBE), MediaCmd.parse("pon canciones de amor en YouTube"))
        assertEquals(play("música relajante", App.SPOTIFY), MediaCmd.parse("pon música relajante en Spotify"))
        assertEquals(play("", App.SPOTIFY), MediaCmd.parse("pon algo de música en Spotify"))
    }

    @Test
    fun appDichaComoPagina() {
        assertEquals(play("Despacito", App.YOUTUBE), MediaCmd.parse("reproduce Despacito en youtube.com"))
        assertEquals(play("Despacito", App.YOUTUBE), MediaCmd.parse("reproduce Despacito en YouTube punto com"))
        assertEquals(play("Tusa", App.SPOTIFY), MediaCmd.parse("reproduce la canción Tusa en spotify.com"))
        assertEquals(play("Despacito", App.YOUTUBE), MediaCmd.parse("pon Despacito en el YouTube"))
        assertEquals(play("La Bamba", App.SPOTIFY), MediaCmd.parse("reproduce La Bamba en la aplicación de Spotify"))
        assertEquals(play("Despacito de Luis Fonsi", App.YOUTUBE), MediaCmd.parse("reproduce en youtube.com Despacito de Luis Fonsi"))
        assertEquals(play("Despacito", App.SPOTIFY), MediaCmd.parse("Mía reproduce Despacito en Spotify"))
        assertEquals(play("Tú eres mía", App.SPOTIFY), MediaCmd.parse("reproduce Tú eres mía en Spotify"))
        assertEquals(play("MIA de Bad Bunny", App.SPOTIFY), MediaCmd.parse("pon MIA de Bad Bunny en Spotify"))
    }

    @Test
    fun reproducirSinDecirLaApp() {
        assertEquals(play("Despacito"), MediaCmd.parse("ponme Despacito"))
        assertEquals(play("Despacito"), MediaCmd.parse("quiero escuchar Despacito"))
        assertEquals(play(""), MediaCmd.parse("pon música"))
        assertEquals(play("", App.SPOTIFY), MediaCmd.parse("pon Spotify"))
        assertEquals(play("Bad Bunny", video = true), MediaCmd.parse("pon el video de Bad Bunny"))
        assertEquals(play("gatos", video = true), MediaCmd.parse("quiero ver un video de gatos"))
        assertEquals(play("reggaetón viejito"), MediaCmd.parse("pon reggaetón viejito"))
    }

    @Test
    fun buscar() {
        assertEquals(Cmd.Search("recetas de pastel", App.YOUTUBE), MediaCmd.parse("busca recetas de pastel en YouTube"))
        assertNull(MediaCmd.parse("busca quién ganó el partido"))
    }

    @Test
    fun noEsMusica() {
        for (q in listOf(
            "pon una alarma a las 7", "pon un ejemplo", "pon el modo avión", "quiero escuchar un chiste",
            "abre YouTube", "qué hora es", "cierra Spotify", "pon atención", "quiero ver mis fotos",
            "sube la foto", "baja el brillo",
        )) assertNull(q, MediaCmd.parse(q))
    }

    @Test
    fun controles() {
        assertEquals(Cmd.Control(Key.PAUSE), MediaCmd.parse("pausa"))
        assertEquals(Cmd.Control(Key.PAUSE), MediaCmd.parse("pausa la música"))
        assertEquals(Cmd.Control(Key.PAUSE), MediaCmd.parse("para la canción"))
        assertEquals(Cmd.Control(Key.PAUSE), MediaCmd.parse("detén el video"))
        assertEquals(Cmd.Control(Key.PAUSE, App.YOUTUBE), MediaCmd.parse("pausa YouTube"))
        assertEquals(Cmd.Continue(), MediaCmd.parse("continúa"))
        assertEquals(Cmd.Control(Key.RESUME), MediaCmd.parse("dale play"))
        assertEquals(Cmd.Control(Key.RESUME), MediaCmd.parse("reproduce"))
        assertEquals(Cmd.Control(Key.NEXT), MediaCmd.parse("siguiente"))
        assertEquals(Cmd.Control(Key.NEXT), MediaCmd.parse("pon la siguiente canción"))
        assertEquals(Cmd.Control(Key.NEXT), MediaCmd.parse("cambia de canción"))
        assertEquals(Cmd.Control(Key.NEXT), MediaCmd.parse("sáltate esta canción"))
        assertEquals(Cmd.Control(Key.PREVIOUS), MediaCmd.parse("la anterior"))
        assertEquals(Cmd.Control(Key.PREVIOUS), MediaCmd.parse("regresa la canción"))
        assertNull(MediaCmd.parse("para"))
    }

    @Test
    fun siguienteEnCualquierApp() {
        for (q in listOf(
            "la siguiente", "siguiente canción", "la siguiente canción", "pon la siguiente",
            "ponme la siguiente rola", "continúa con la siguiente", "sigue con la siguiente canción",
            "pasa a la siguiente", "la que sigue", "pon la que sigue", "otra", "otra por favor",
        )) assertEquals(q, Cmd.Control(Key.NEXT), MediaCmd.parse(q))
        assertEquals(Cmd.Control(Key.NEXT, App.SPOTIFY), MediaCmd.parse("la siguiente en Spotify"))
        assertEquals(Cmd.Control(Key.NEXT, App.YOUTUBE), MediaCmd.parse("siguiente video en YouTube"))
        assertEquals(Cmd.Control(Key.PREVIOUS, App.SPOTIFY), MediaCmd.parse("la anterior en Spotify"))
    }

    @Test
    fun continuarConLaMusica() {
        for (q in listOf(
            "continúa", "continua con la canción", "continúa con la música", "sigue", "síguele",
            "sigue con la música", "continúa reproduciendo", "que siga la música", "dale",
        )) assertEquals(q, Cmd.Continue(), MediaCmd.parse(q))
        assertEquals(Cmd.Continue(App.SPOTIFY), MediaCmd.parse("continúa en Spotify"))
        // Solitas pueden ser para la plática (después de un chiste, "otra").
        for (q in listOf("otra", "Otra, por favor", "sigue", "dale", "continúa")) assertTrue(q, MediaCmd.ambiguous(q))
        for (q in listOf("la siguiente", "continúa con la canción", "sigue con la música", "pausa")) assertFalse(q, MediaCmd.ambiguous(q))
        assertEquals(Cmd.Control(Key.RESUME), MediaCmd.parse("reanuda la música"))
        // Otras cosas que no son la música.
        assertNull(MediaCmd.parse("continúa con la historia"))
        assertNull(MediaCmd.parse("sigue contándome"))
    }

    @Test
    fun laUltimaCancion() {
        for (q in listOf(
            "reproduce la última canción", "pon la última canción que estaba escuchando",
            "reproduce la última canción que estaba escuchando", "ponme la última que estaba oyendo",
            "pon otra vez la última canción", "pon la canción que estaba escuchando",
            "reproduce lo que estaba escuchando", "pon el último video",
        )) assertEquals(q, Cmd.Last(), MediaCmd.parse(q))
        assertEquals(Cmd.Last(App.SPOTIFY), MediaCmd.parse("pon la última canción en Spotify"))
        assertEquals(Cmd.Last(play = false), MediaCmd.parse("cuál fue la última canción"))
        assertEquals(Cmd.Last(play = false), MediaCmd.parse("qué canción estaba escuchando"))
        // "Lo último de" un artista es buscar su música nueva, no el historial.
        assertTrue(MediaCmd.parse("pon lo último de Bad Bunny") is Cmd.Play)
        assertTrue(MediaCmd.parse("reproduce la última canción de Martin Garrix") is Cmd.Play)
    }

    @Test
    fun volumen() {
        assertEquals(Cmd.Volume(false, Level.Up), MediaCmd.parse("sube el volumen"))
        assertEquals(Cmd.Volume(false, Level.Up), MediaCmd.parse("súbele"))
        assertEquals(Cmd.Volume(false, Level.Down), MediaCmd.parse("bájale a la música"))
        assertEquals(Cmd.Volume(false, Level.Max), MediaCmd.parse("volumen al máximo"))
        assertEquals(Cmd.Volume(false, Level.Percent(50)), MediaCmd.parse("pon el volumen al 50%"))
        assertEquals(Cmd.Volume(false, Level.Percent(50)), MediaCmd.parse("volumen a la mitad"))
        assertEquals(Cmd.Volume(false, Level.Up), MediaCmd.parse("más volumen"))
        assertEquals(Cmd.Volume(true, Level.Up), MediaCmd.parse("habla más fuerte"))
        assertEquals(Cmd.Volume(true, Level.Up), MediaCmd.parse("sube tu volumen"))
        assertEquals(Cmd.Volume(true, Level.Up), MediaCmd.parse("no te escucho"))
        assertEquals(Cmd.Volume(true, Level.Down), MediaCmd.parse("habla más bajito"))
        assertEquals(Cmd.Volume(true, Level.Down), MediaCmd.parse("baja el volumen de"))
        assertEquals(Cmd.Volume(true, Level.Percent(100)), MediaCmd.parse("pon tu volumen al 100"))
    }
}
