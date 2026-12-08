package com.gaby.capturadora

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PowerMonitorTest {
    private val min = 60_000L

    @Test fun ritmoDeCarga() {
        // menos de 1 minuto: todavia no se sabe
        assertNull(PowerMonitor.rateOf(0, 50, 30_000, 51))
        // 1 % en 5 minutos es ruido
        assertNull(PowerMonitor.rateOf(0, 50, 5 * min, 51))
        // 3 % en 10 minutos = 18 %/h
        assertEquals(18f, PowerMonitor.rateOf(0, 50, 10 * min, 53)!!, 0.01f)
        // bajando 5 % en 15 minutos = -20 %/h
        assertEquals(-20f, PowerMonitor.rateOf(0, 80, 15 * min, 75)!!, 0.01f)
        // tras 15 minutos se muestra aunque cambie poco
        assertEquals(-4f, PowerMonitor.rateOf(0, 80, 15 * min, 79)!!, 0.01f)
    }

    @Test fun horasRestantes() {
        assertEquals(3f, PowerMonitor.hoursLeft(60, -20f)!!, 0.01f)
        assertNull(PowerMonitor.hoursLeft(60, 10f))
        assertNull(PowerMonitor.hoursLeft(60, null))
    }
}
