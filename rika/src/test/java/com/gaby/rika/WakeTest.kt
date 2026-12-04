package com.gaby.rika

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WakeTest {
    private fun cmd(s: String) = Wake.find(s)?.command

    @Test fun nombreAlInicio() {
        assertEquals("qué hora es", cmd("Mia qué hora es"))
        assertEquals("¿qué hora es?", cmd("Mía, ¿qué hora es?"))
        assertEquals("cuánta RAM tengo", cmd("mía cuánta RAM tengo"))
        assertEquals("¿cuánta batería me queda?", cmd("Oye Mia, ¿cuánta batería me queda?"))
        assertEquals("qué hora es", cmd("hola mía qué hora es"))
        assertEquals("cuéntame un chiste", cmd("Mya cuéntame un chiste"))
        assertEquals("pon MIA de Bad Bunny en Spotify", cmd("Mía pon MIA de Bad Bunny en Spotify"))
        assertTrue(Wake.isName("Mía"))
        assertFalse(Wake.isName("Rika"))
        assertFalse(Wake.isName("Yeye"))
    }

    @Test fun nombreAlFinal() {
        assertEquals("¿Qué hora es", cmd("¿Qué hora es, Mía?"))
        assertEquals("qué hora es", cmd("qué hora es mía"))
        assertEquals("cuánta memoria me queda", cmd("cuánta memoria me queda mía"))
        assertEquals("adiós", cmd("adiós Mía"))
        assertEquals("reproduce Despacito en YouTube", cmd("reproduce Despacito en YouTube Mía"))
    }

    @Test fun soloElNombre() {
        assertEquals("", cmd("Mía"))
        assertEquals("", cmd("oye mía"))
        assertEquals("hola", cmd("hola Mia"))
    }

    @Test fun noSeActivaConConversacionNormal() {
        assertNull(Wake.find("esa casa es mía"))
        assertNull(Wake.find("es mía"))
        assertNull(Wake.find("tú eres mía"))
        assertNull(Wake.find("la mía es mejor"))
        assertNull(Wake.find("dame la mía"))
        assertNull(Wake.find("qué hay de la mía"))
        assertNull(Wake.find("esta es una canción mía"))
        assertNull(Wake.find("la comida está rica"))
        assertNull(Wake.find("Rika qué hora es"))
        assertNull(Wake.find("Yeye qué hora es"))
        assertNull(Wake.find("mañana vamos al cine"))
        assertNull(Wake.find(""))
        assertNull(Wake.find("ayer hablé con mía sobre el trabajo de la escuela"))
    }

    @Test fun apagarYOlvidalo() {
        assertTrue(Wake.isStop("apágate"))
        assertTrue(Wake.isStop("adiós"))
        assertTrue(Wake.isStop("vete a dormir"))
        assertFalse("ahora cierra la app abierta", Wake.isStop("cierra"))
        assertTrue(Wake.isStop("cierra Rika"))
        assertTrue(Wake.isStop("cierra Mía"))
        assertTrue(Wake.isStop("apaga mia"))
        assertTrue(Wake.isStop("ciérrate"))
        assertFalse(Wake.isStop("cuánto descansa un perro"))
        assertFalse(Wake.isStop("qué hora es"))
        assertTrue(Wake.isNevermind("nada"))
        assertTrue(Wake.isNevermind("olvídalo"))
        assertFalse(Wake.isNevermind("nada de nada me sale bien hoy"))
    }

    @Test fun preguntasLocales() {
        assertEquals(Local.Kind.HORA, Local.kind("¿qué hora es?"))
        assertEquals(Local.Kind.RAM, Local.kind("cuánta memoria RAM tengo"))
        assertEquals(Local.Kind.MEMORIA, Local.kind("cuánta memoria me queda"))
        assertEquals(Local.Kind.BATERIA, Local.kind("cuánta batería tengo"))
        assertEquals(Local.Kind.FECHA, Local.kind("qué día es hoy"))
        assertNull(Local.kind("cuéntame un chiste"))
    }

    @Test fun idDeVoz() {
        assertEquals("9a9cf47702da476aa4629e2506d4a857", Prefs.voiceIdFrom("https://fish.audio/m/9a9cf47702da476aa4629e2506d4a857/"))
        assertEquals("9a9cf47702da476aa4629e2506d4a857", Prefs.voiceIdFrom(" 9A9CF47702DA476AA4629E2506D4A857 "))
        assertNotNull(Prefs.voiceIdFrom(""))
    }
}
