package com.gaby.rika

import com.gaby.rika.MediaCmd.App
import com.gaby.rika.MediaCmd.Cmd
import com.gaby.rika.MediaCmd.Key
import com.gaby.rika.MediaCmd.Level
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
        assertEquals(Cmd.Control(Key.PAUSE), MediaCmd.parse("pausa YouTube"))
        assertEquals(Cmd.Control(Key.RESUME), MediaCmd.parse("continúa"))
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
