package com.gaby.rika

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppMatchTest {

    private val apps = listOf(
        AppMatch.App("YouTube", "com.google.android.youtube"),
        AppMatch.App("YouTube Music", "com.google.android.apps.youtube.music"),
        AppMatch.App("WhatsApp", "com.whatsapp"),
        AppMatch.App("Instagram", "com.instagram.android"),
        AppMatch.App("Facebook", "com.facebook.katana"),
        AppMatch.App("Spotify", "com.spotify.music"),
        AppMatch.App("Chrome", "com.android.chrome"),
        AppMatch.App("Cámara", "com.sec.android.app.camera"),
        AppMatch.App("Galería", "com.sec.android.gallery3d"),
        AppMatch.App("Ajustes", "com.android.settings"),
        AppMatch.App("TikTok", "com.zhiliaoapp.musically"),
        AppMatch.App("Free Fire", "com.dts.freefireth"),
        AppMatch.App("Mercado Libre", "com.mercadolibre"),
        AppMatch.App("Quest Nitidez", "com.gaby.questnitidez"),
        AppMatch.App("X", "com.twitter.android"),
        AppMatch.App("Netflix", "com.netflix.mediaclient"),
    )

    private fun pkg(target: String) = AppMatch.best(target, apps)?.packageName

    @Test fun entiendeOrdenesDeAbrir() {
        assertEquals("youtube", AppMatch.parseOpen("abre YouTube"))
        assertEquals("whatsapp", AppMatch.parseOpen("ábreme el WhatsApp"))
        assertEquals("camara", AppMatch.parseOpen("¿puedes abrir la cámara?"))
        assertEquals("free fire", AppMatch.parseOpen("abre la app de Free Fire por favor"))
        assertEquals("spotify", AppMatch.parseOpen("me abres spotify"))
        assertEquals("instagram", AppMatch.parseOpen("entra a instagram"))
        assertEquals("ajustes", AppMatch.parseOpen("quiero abrir los ajustes"))
        assertNull(AppMatch.parseOpen("qué hora es"))
        assertNull(AppMatch.parseOpen("cuánta RAM tengo"))
        assertNull(AppMatch.parseOpen("abre"))
        assertNull(AppMatch.parseOpen("cómo se abre una lata"))
    }

    @Test fun encuentraLaAppCorrecta() {
        assertEquals("com.google.android.youtube", pkg("youtube"))
        assertEquals("com.google.android.apps.youtube.music", pkg("youtube music"))
        assertEquals("com.whatsapp", pkg("whatsapp"))
        assertEquals("com.whatsapp", pkg("wasap"))
        assertEquals("com.whatsapp", pkg("guasap"))
        assertEquals("com.google.android.youtube", pkg("yutub"))
        assertEquals("com.instagram.android", pkg("insta"))
        assertEquals("com.facebook.katana", pkg("face"))
        assertEquals("com.zhiliaoapp.musically", pkg("tik tok"))
        assertEquals("com.spotify.music", pkg("espotifai"))
        assertEquals("com.sec.android.app.camera", pkg("camara"))
        assertEquals("com.sec.android.gallery3d", pkg("galeria"))
        assertEquals("com.dts.freefireth", pkg("free fire"))
        assertEquals("com.mercadolibre", pkg("mercado libre"))
        assertEquals("com.gaby.questnitidez", pkg("quest nitidez"))
        assertEquals("com.twitter.android", pkg("twitter"))
        assertEquals("com.netflix.mediaclient", pkg("netflis"))
    }

    @Test fun noInventaApps() {
        assertNull(pkg("calculadora cientifica de la nasa"))
        assertNull(pkg("uber"))
        assertNull(pkg("telegram"))
    }

    @Test fun appsGenericas() {
        assertEquals(AppMatch.Generic.CAMERA, AppMatch.generic("cámara"))
        assertEquals(AppMatch.Generic.SETTINGS, AppMatch.generic("configuración"))
        assertEquals(AppMatch.Generic.BROWSER, AppMatch.generic("navegador"))
        assertNull(AppMatch.generic("youtube"))
        assertTrue(AppMatch.score("youtube", "youtube") > AppMatch.score("youtube", "youtube music"))
    }

    @Test fun cerrarOtraAppNoApagaARika() {
        assertEquals(false, Wake.isStop("cierra la app de YouTube"))
        assertEquals(false, Wake.isStop("cierra la app"))
        assertEquals(true, Wake.isStop("apágate"))
    }

    @Test fun ordenCompletaConNombre() {
        val cmd = Wake.find("Yeye, abre YouTube")?.command
        assertEquals("abre YouTube", cmd)
        assertEquals("youtube", AppMatch.parseOpen(cmd!!))
    }

    @Test fun entiendeOrdenesDeCerrar() {
        assertEquals(AppMatch.Close.Named("youtube"), AppMatch.parseClose("cierra YouTube"))
        assertEquals(AppMatch.Close.Named("whatsapp"), AppMatch.parseClose("ciérrame el WhatsApp"))
        assertEquals(AppMatch.Close.Named("youtube"), AppMatch.parseClose("cierra la app de YouTube"))
        assertEquals(AppMatch.Close.Named("spotify"), AppMatch.parseClose("puedes cerrar spotify por favor"))
        assertEquals(AppMatch.Close.Named("free fire"), AppMatch.parseClose("sal de free fire"))
        assertEquals(AppMatch.Close.Current, AppMatch.parseClose("cierra"))
        assertEquals(AppMatch.Close.Current, AppMatch.parseClose("cierra la app"))
        assertEquals(AppMatch.Close.Current, AppMatch.parseClose("cierra esta app"))
        assertEquals(AppMatch.Close.Current, AppMatch.parseClose("ciérrala"))
        assertEquals(AppMatch.Close.Current, AppMatch.parseClose("cierra esto"))
        assertEquals(AppMatch.Close.All, AppMatch.parseClose("cierra todo"))
        assertEquals(AppMatch.Close.All, AppMatch.parseClose("cierra todas las apps"))
        assertEquals(AppMatch.Close.All, AppMatch.parseClose("cierra las apps"))
        assertNull(AppMatch.parseClose("cierra Rika"))
        assertNull(AppMatch.parseClose("cierra Yeye"))
        assertNull(AppMatch.parseClose("qué hora es"))
        assertNull(AppMatch.parseClose("abre YouTube"))
        assertNull(AppMatch.parseClose("a qué hora cierra el banco"))
    }

    @Test fun cerrarConNombreDeRika() {
        val cmd = Wake.find("Yeye, cierra YouTube")?.command
        assertEquals("cierra YouTube", cmd)
        assertEquals(false, Wake.isStop(cmd!!))
        assertEquals(AppMatch.Close.Named("youtube"), AppMatch.parseClose(cmd))
        assertEquals("com.google.android.youtube", pkg("youtube"))
    }
}
