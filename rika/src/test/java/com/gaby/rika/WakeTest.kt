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
        assertEquals("qué hora es", cmd("Yeye qué hora es"))
        assertEquals("¿qué hora es?", cmd("Yeye, ¿qué hora es?"))
        assertEquals("cuánta RAM tengo", cmd("yeyé cuánta RAM tengo"))
        assertEquals("¿cuánta batería me queda?", cmd("Oye Yeye, ¿cuánta batería me queda?"))
        assertEquals("qué hora es", cmd("hola yeye qué hora es"))
        assertEquals("cuéntame un chiste", cmd("Lleye cuéntame un chiste"))
    }

    @Test fun nombreEscritoDeOtrasFormas() {
        assertEquals("qué hora es", cmd("Ye ye, qué hora es"))
        assertEquals("qué hora es", cmd("ye ye qué hora es"))
        assertEquals("abre WhatsApp", cmd("Ye-ye abre WhatsApp"))
        assertEquals("pon música", cmd("Llelle pon música"))
        assertEquals("¿qué hora es", cmd("¿qué hora es, ye ye?"))
        assertTrue(Wake.isName("Yeyé"))
        assertTrue(Wake.isName("ye ye"))
        assertFalse(Wake.isName("Rika"))
        assertFalse(Wake.isName("ye"))
    }

    @Test fun nombreAlFinal() {
        assertEquals("¿Qué hora es", cmd("¿Qué hora es, Yeye?"))
        assertEquals("qué hora es", cmd("qué hora es yeye"))
        assertEquals("cuánta memoria me queda", cmd("cuánta memoria me queda yeyé"))
    }

    @Test fun soloElNombre() {
        assertEquals("", cmd("Yeye"))
        assertEquals("", cmd("ye ye"))
        assertEquals("", cmd("oye yeye"))
        assertEquals("hola", cmd("hola Yeye"))
    }

    @Test fun noSeActivaConConversacionNormal() {
        assertNull(Wake.find("la comida está rica"))
        assertNull(Wake.find("Rika qué hora es"))
        assertNull(Wake.find("ye no sé"))
        assertNull(Wake.find("mañana vamos al cine"))
        assertNull(Wake.find(""))
        assertNull(Wake.find("ayer hablé con yeye sobre el trabajo de la escuela"))
    }

    @Test fun apagarYOlvidalo() {
        assertTrue(Wake.isStop("apágate"))
        assertTrue(Wake.isStop("adiós"))
        assertTrue(Wake.isStop("vete a dormir"))
        assertFalse("ahora cierra la app abierta", Wake.isStop("cierra"))
        assertTrue(Wake.isStop("cierra Rika"))
        assertTrue(Wake.isStop("cierra Yeye"))
        assertTrue(Wake.isStop("apaga ye ye"))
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
