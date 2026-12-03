package com.gaby.rika

import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap

/**
 * El clima con Open-Meteo (gratis y sin llave): temperatura, sensación, lluvia, viento,
 * humedad, índice UV, amanecer/anochecer y pronóstico de 3 días.
 */
class Weather(private val prefs: Prefs) {

    data class Place(val name: String, val lat: Double, val lon: Double)
    data class Report(val place: Place, val block: String, val short: String)

    @Volatile private var last: Pair<Long, Report>? = null
    private val geoCache = ConcurrentHashMap<String, Place>()

    /** Busca el clima para la pregunta ("¿qué clima hace?", "¿llueve en Madrid?"). Bloquea el hilo. */
    fun forQuestion(question: String): Report? {
        val wanted = placeFrom(question)
        val place = (if (wanted != null) geocode(wanted) else null) ?: home() ?: return null
        val r = fetch(place) ?: return null
        last = System.currentTimeMillis() to r
        return r
    }

    /** El ultimo clima consultado si fue hace poco (para "¿y mañana?"). */
    fun recent(): Report? = last?.takeIf { System.currentTimeMillis() - it.first < RECENT_MS }?.second

    /** Donde vives: la ubicacion guardada, la ciudad escrita o la zona horaria del celular. */
    fun home(): Place? {
        prefs.weatherPlace?.let { return it }
        val city = prefs.weatherCity
        if (city.isNotBlank()) {
            geocode(city)?.let {
                prefs.weatherPlace = it
                return it
            }
        }
        // Zona horaria ("Havana", "New York"): el nombre viene en ingles, se acepta el primer resultado.
        return timezoneCity()?.let { geocode(it, strict = false) }
    }

    /** [strict]: el lugar debe llamarse como lo que se dijo (evita "ir" -> "Irapuato"). */
    fun geocode(name: String, strict: Boolean = true): Place? {
        val key = Wake.norm(name)
        if (key.isEmpty()) return null
        geoCache[key]?.let { return it }
        val query = countryCapital(key) ?: name.trim()
        // "Lima Peru" no existe como nombre: se prueba quitando palabras del final.
        var words = query.split(Regex("[\\s,]+")).filter { it.isNotBlank() }
        while (words.isNotEmpty()) {
            val p = searchPlace(words.joinToString(" "))
                ?.takeIf { !strict || matchesName(it, words.first()) }
            if (p != null) {
                geoCache[key] = p
                return p
            }
            if (words.size == 1) break
            words = words.dropLast(1)
        }
        return null
    }

    private fun searchPlace(name: String): Place? = try {
        val r = Http.get(
            "https://geocoding-api.open-meteo.com/v1/search?count=1&language=es&format=json&name=" +
                URLEncoder.encode(name, "UTF-8")
        )
        if (r.ok) parsePlace(r.text()) else null
    } catch (_: Exception) {
        null
    }

    private fun fetch(place: Place): Report? = try {
        val url = "https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}" +
            "&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_gusts_10m" +
            "&hourly=temperature_2m,precipitation_probability,weather_code&forecast_hours=12" +
            "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max" +
            "&timezone=auto&forecast_days=3"
        val r = Http.get(url)
        if (r.ok) buildReport(place, r.text()) else null
    } catch (_: Exception) {
        null
    }

    companion object {
        private const val RECENT_MS = 5 * 60_000L
        private val es = Locale("es", "MX")

        private val weatherWords = listOf(
            "clima", "temperatura", "grados", "llover", "llueve", "lluvia", "lloviendo", "llovizna", "calor",
            "frio", "soleado", "nublado", "nubes", "viento", "humedad", "pronostico", "paraguas", "sombrilla",
            "tormenta", "nieve", "nevar", "granizo", "indice uv", "rayos uv", "sale el sol", "se pone el sol",
            "amanece", "anochece", "hace sol", "el tiempo", "que tiempo hace", "chamarra", "abrigo", "sueter"
        )

        /** ¿Pregunta por el clima? */
        fun isQuestion(q: String): Boolean {
            val n = " " + Wake.norm(q) + " "
            if (n.contains(" bateria ") || n.contains(" cpu ") || n.contains(" procesador ")) {
                if (!n.contains(" clima ") && !n.contains(" llover ") && !n.contains(" lluvia ")) return false
            }
            return weatherWords.any { n.contains(" $it ") }
        }

        /** Palabras de tiempo ("hoy", "mañana en la tarde"...) que no son un lugar. */
        private val timeCore = setOf(
            "hoy", "manana", "ahorita", "ahora", "pasado", "tarde", "noche", "semana", "fin", "mediodia",
            "madrugada", "momento", "dia", "dias", "rato", "luego", "despues", "temprano", "finde"
        )
        private val connectors = setOf("en", "la", "el", "de", "del", "por", "esta", "este", "para", "a", "las", "los")
        private val articles = setOf("la", "el", "los", "las")
        private val notPlaces = setOf(
            "temperatura", "clima", "tiempo", "lluvia", "calor", "frio", "viento", "humedad", "pronostico",
            "grados", "sol", "nubes", "paraguas"
        )
        private val homeWords = setOf(
            "aqui", "aca", "mi ciudad", "mi pais", "mi casa", "mi zona", "afuera", "casa", "donde estoy",
            "donde vivo", "mi colonia", "mi pueblo", "mi barrio", "mi region"
        )

        /** Lugar que se menciona en la pregunta ("en Madrid" -> "madrid"), o null si es donde vives. */
        fun placeFrom(q: String): String? {
            val tokens = Wake.norm(q).split(" ").filter { it.isNotBlank() }
            for (i in tokens.indices) {
                if (tokens[i] !in setOf("en", "para", "de", "del")) continue
                var rest = tokens.subList(i + 1, tokens.size)
                // Quita "mañana en la tarde", "hoy"... del final.
                while (rest.isNotEmpty() && (rest.last() in timeCore || rest.last() in connectors)) rest = rest.dropLast(1)
                if (rest.isEmpty()) continue
                val full = rest.joinToString(" ")
                if (full in homeWords) return null
                if (countryCapital(full) != null) return full
                while (rest.isNotEmpty() && rest.first() in articles) rest = rest.drop(1)
                if (rest.isEmpty() || rest.first() in timeCore || rest.first() in notPlaces || rest.first() == "mi") continue
                return rest.joinToString(" ")
            }
            return null
        }

        /** Si preguntan por un pais, se usa su capital. */
        fun countryCapital(n: String): String? = mapOf(
            "mexico" to "Ciudad de México", "colombia" to "Bogotá", "peru" to "Lima", "argentina" to "Buenos Aires",
            "chile" to "Santiago de Chile", "venezuela" to "Caracas", "ecuador" to "Quito", "bolivia" to "La Paz",
            "paraguay" to "Asunción", "uruguay" to "Montevideo", "espana" to "Madrid", "guatemala" to "Ciudad de Guatemala",
            "honduras" to "Tegucigalpa", "el salvador" to "San Salvador", "nicaragua" to "Managua",
            "costa rica" to "San José, Costa Rica", "panama" to "Ciudad de Panamá", "cuba" to "La Habana",
            "republica dominicana" to "Santo Domingo", "puerto rico" to "San Juan, Puerto Rico",
            "estados unidos" to "Washington", "canada" to "Ottawa", "brasil" to "Brasilia", "japon" to "Tokio",
            "francia" to "París", "italia" to "Roma", "alemania" to "Berlín", "inglaterra" to "Londres",
        )[n]

        /** "America/Lima" -> "Lima": la zona horaria dice en que pais estas, sin pedir permisos. */
        fun timezoneCity(id: String = TimeZone.getDefault().id): String? {
            if (!id.contains('/') || id.startsWith("Etc/")) return null
            return id.substringAfterLast('/').replace('_', ' ').ifBlank { null }
        }

        /** Evita lugares que solo empiezan igual ("ir" -> "Irapuato"). */
        fun matchesName(p: Place, firstWord: String): Boolean {
            val w = Wake.norm(firstWord)
            return w.isEmpty() || (" " + Wake.norm(p.name) + " ").contains(" $w ")
        }

        fun parsePlace(json: String): Place? {
            val r = JSONObject(json).optJSONArray("results")?.optJSONObject(0) ?: return null
            val name = r.optString("name")
            val country = r.optString("country")
            val label = if (country.isNotBlank() && country != name) "$name, $country" else name
            return Place(label, r.getDouble("latitude"), r.getDouble("longitude"))
        }

        /** Codigos WMO de Open-Meteo -> espanol. */
        fun describe(code: Int): String = when (code) {
            0 -> "despejado"
            1 -> "mayormente despejado"
            2 -> "parcialmente nublado"
            3 -> "nublado"
            45, 48 -> "con niebla"
            51 -> "con llovizna ligera"
            53 -> "con llovizna"
            55 -> "con llovizna intensa"
            56, 57 -> "con llovizna helada"
            61 -> "con lluvia ligera"
            63 -> "con lluvia"
            65 -> "con lluvia fuerte"
            66, 67 -> "con lluvia helada"
            71 -> "con nevada ligera"
            73 -> "con nevada"
            75 -> "con nevada fuerte"
            77 -> "con granizo fino"
            80 -> "con chubascos ligeros"
            81 -> "con chubascos"
            82 -> "con chubascos fuertes"
            85, 86 -> "con chubascos de nieve"
            95 -> "con tormenta eléctrica"
            96, 99 -> "con tormenta y granizo"
            else -> "con clima variable"
        }

        private fun deg(v: Double) = "${Math.round(v)} °C"
        private fun hour(iso: String) = iso.substringAfter('T', iso).trimStart('0').let { if (it.startsWith(":")) "0$it" else it }

        /** Arma el resumen que se le pasa a Gemini y una frase corta de respaldo. */
        fun buildReport(place: Place, json: String): Report {
            val root = JSONObject(json)
            val c = root.getJSONObject("current")
            val sb = StringBuilder()
            val t = c.optDouble("temperature_2m")
            val feels = c.optDouble("apparent_temperature")
            val code = c.optInt("weather_code", -1)
            sb.append("Clima en ${place.name} (Open-Meteo, datos de ahora mismo):\n")
            sb.append(
                "- Ahora: ${deg(t)} (sensación ${deg(feels)}), ${describe(code)}, humedad ${c.optInt("relative_humidity_2m")} %, " +
                    "viento ${Math.round(c.optDouble("wind_speed_10m"))} km/h (ráfagas ${Math.round(c.optDouble("wind_gusts_10m"))} km/h), " +
                    (if (c.optInt("is_day", 1) == 1) "es de día" else "es de noche") +
                    (c.optDouble("precipitation", 0.0).takeIf { it > 0 }?.let { String.format(es, ", lloviendo %.1f mm", it) } ?: "") +
                    "\n"
            )
            val d = root.optJSONObject("daily")
            var todayShort = ""
            if (d != null) {
                val names = listOf("Hoy", "Mañana", "Pasado mañana")
                val times = d.optJSONArray("time") ?: JSONArray()
                for (i in 0 until minOf(3, times.length())) {
                    val max = d.optJSONArray("temperature_2m_max")?.optDouble(i) ?: Double.NaN
                    val min = d.optJSONArray("temperature_2m_min")?.optDouble(i) ?: Double.NaN
                    val rain = d.optJSONArray("precipitation_probability_max")?.optInt(i, -1) ?: -1
                    val dc = d.optJSONArray("weather_code")?.optInt(i, -1) ?: -1
                    val uv = d.optJSONArray("uv_index_max")?.optDouble(i) ?: Double.NaN
                    val sunrise = d.optJSONArray("sunrise")?.optString(i).orEmpty()
                    val sunset = d.optJSONArray("sunset")?.optString(i).orEmpty()
                    sb.append("- ${names[i]} (${times.optString(i)}): máxima ${deg(max)}, mínima ${deg(min)}, ${describe(dc)}")
                    if (rain >= 0) sb.append(", probabilidad de lluvia $rain %")
                    if (!uv.isNaN()) sb.append(", índice UV ${Math.round(uv)}")
                    if (sunrise.isNotBlank()) sb.append(", amanece ${hour(sunrise)}")
                    if (sunset.isNotBlank()) sb.append(", anochece ${hour(sunset)}")
                    sb.append("\n")
                    if (i == 0) todayShort = " Hoy la máxima es de ${Math.round(max)} y la mínima de ${Math.round(min)} grados" +
                        (if (rain >= 0) ", con $rain por ciento de probabilidad de lluvia." else ".")
                }
            }
            val h = root.optJSONObject("hourly")
            if (h != null) {
                val times = h.optJSONArray("time") ?: JSONArray()
                val parts = (0 until times.length()).map { i ->
                    "${hour(times.optString(i))} ${deg(h.optJSONArray("temperature_2m")?.optDouble(i) ?: Double.NaN)} " +
                        "${h.optJSONArray("precipitation_probability")?.optInt(i, 0) ?: 0} % lluvia"
                }
                if (parts.isNotEmpty()) sb.append("- Próximas horas: ${parts.joinToString("; ")}\n")
            }
            val city = place.name.substringBefore(',')
            val sky = if (code in 0..3) "está ${describe(code)}" else "hay ${describe(code).removePrefix("con ")}"
            val short = "[happy] Ahorita en $city hay ${Math.round(t)} grados y $sky.$todayShort"
            return Report(place, sb.toString().trimEnd(), short)
        }
    }
}
