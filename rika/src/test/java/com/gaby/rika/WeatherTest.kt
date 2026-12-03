package com.gaby.rika

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WeatherTest {

    @Test
    fun detectaPreguntasDelClima() {
        for (q in listOf(
            "qué clima hace", "¿Va a llover mañana?", "cuántos grados hace", "¿necesito paraguas?",
            "cómo está el clima en Madrid", "dime el pronóstico", "¿hace frío afuera?", "qué tiempo hace hoy",
            "a qué hora se pone el sol",
        )) assertTrue(q, Weather.isQuestion(q))
        for (q in listOf(
            "qué hora es", "cuánta batería tengo", "abre YouTube", "cuánta RAM me queda",
            "temperatura de la batería",
        )) assertFalse(q, Weather.isQuestion(q))
    }

    @Test
    fun sacaElLugarDeLaPregunta() {
        assertEquals("madrid", Weather.placeFrom("temperatura de hoy en Madrid"))
        assertEquals("ciudad de mexico", Weather.placeFrom("clima en la ciudad de México"))
        assertEquals("el salvador", Weather.placeFrom("clima en El Salvador"))
        assertEquals("guadalajara", Weather.placeFrom("¿va a llover en Guadalajara mañana en la tarde?"))
        assertEquals("buenos aires", Weather.placeFrom("¿qué clima hace en Buenos Aires?"))
        assertNull(Weather.placeFrom("va a llover mañana en la tarde"))
        assertNull(Weather.placeFrom("qué clima hace hoy"))
        assertNull(Weather.placeFrom("cómo está el clima de hoy"))
        assertNull(Weather.placeFrom("cuál es la temperatura de mi país"))
        assertNull(Weather.placeFrom("pronóstico del clima para mañana"))
        assertNull(Weather.placeFrom("qué clima hace aquí"))
    }

    @Test
    fun paisesUsanSuCapital() {
        assertEquals("Ciudad de México", Weather.countryCapital("mexico"))
        assertEquals("San Salvador", Weather.countryCapital("el salvador"))
        assertNull(Weather.countryCapital("guadalajara"))
    }

    @Test
    fun ciudadPorZonaHoraria() {
        assertEquals("Buenos Aires", Weather.timezoneCity("America/Argentina/Buenos_Aires"))
        assertEquals("Mexico City", Weather.timezoneCity("America/Mexico_City"))
        assertNull(Weather.timezoneCity("UTC"))
        assertNull(Weather.timezoneCity("Etc/GMT+5"))
    }

    @Test
    fun evitaLugaresQueSoloEmpiezanIgual() {
        assertFalse(Weather.matchesName(Weather.Place("Irapuato, México", 20.6, -101.3), "ir"))
        assertTrue(Weather.matchesName(Weather.Place("Ciudad de México, México", 19.4, -99.1), "méxico"))
        assertTrue(Weather.matchesName(Weather.Place("Bogotá, Colombia", 4.6, -74.1), "bogota"))
    }

    @Test
    fun leeElGeocodificador() {
        val p = Weather.parsePlace(
            """{"results":[{"name":"Guadalajara","latitude":20.66682,"longitude":-103.39182,"country":"México"}]}"""
        )!!
        assertEquals("Guadalajara, México", p.name)
        assertEquals(20.66682, p.lat, 1e-6)
        assertNull(Weather.parsePlace("""{"generationtime_ms":0.5}"""))
    }

    @Test
    fun describeCodigos() {
        assertEquals("despejado", Weather.describe(0))
        assertEquals("con lluvia", Weather.describe(63))
        assertEquals("con tormenta eléctrica", Weather.describe(95))
        assertEquals("con clima variable", Weather.describe(1234))
    }

    @Test
    fun armaElReporte() {
        val json = """
        {"current":{"time":"2026-12-03T15:00","temperature_2m":24.6,"relative_humidity_2m":40,
          "apparent_temperature":23.8,"is_day":1,"precipitation":0.0,"weather_code":2,
          "wind_speed_10m":11.3,"wind_gusts_10m":25.9},
         "hourly":{"time":["2026-12-03T15:00","2026-12-03T16:00"],"temperature_2m":[24.6,23.9],
          "precipitation_probability":[5,10],"weather_code":[2,3]},
         "daily":{"time":["2026-12-03","2026-12-04","2026-12-05"],"weather_code":[2,61,0],
          "temperature_2m_max":[26.1,22.4,25.0],"temperature_2m_min":[11.2,12.0,10.4],
          "precipitation_probability_max":[10,70,0],"sunrise":["2026-12-03T07:12","2026-12-04T07:13","2026-12-05T07:13"],
          "sunset":["2026-12-03T18:05","2026-12-04T18:05","2026-12-05T18:06"],"uv_index_max":[6.2,4.1,6.5]}}
        """.trimIndent()
        val r = Weather.buildReport(Weather.Place("Guadalajara, México", 20.67, -103.39), json)
        assertTrue(r.block, r.block.startsWith("Clima en Guadalajara, México"))
        assertTrue(r.block, r.block.contains("Ahora: 25 °C (sensación 24 °C), parcialmente nublado, humedad 40 %"))
        assertTrue(r.block, r.block.contains("es de día"))
        assertTrue(r.block, r.block.contains("Mañana (2026-12-04): máxima 22 °C, mínima 12 °C, con lluvia ligera, probabilidad de lluvia 70 %"))
        assertTrue(r.block, r.block.contains("amanece 7:12, anochece 18:05"))
        assertTrue(r.block, r.block.contains("Próximas horas: 15:00 25 °C 5 % lluvia; 16:00 24 °C 10 % lluvia"))
        assertEquals(
            "[happy] Ahorita en Guadalajara hay 25 grados y está parcialmente nublado. " +
                "Hoy la máxima es de 26 y la mínima de 11 grados, con 10 por ciento de probabilidad de lluvia.",
            r.short
        )
    }
}
