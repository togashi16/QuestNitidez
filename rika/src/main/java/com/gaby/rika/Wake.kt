package com.gaby.rika

import java.text.Normalizer
import java.util.Locale

/**
 * Detecta cuando le hablan a Rika y saca la pregunta.
 *
 * El reconocedor en espanol casi siempre escribe "Rika" como "rica", que tambien es una
 * palabra comun ("la comida esta rica"). Por eso:
 *  - "rika", "rikka", "erika"... cuentan al inicio (primeras 3 palabras) o al final.
 *  - "rica" solo cuenta al inicio (opcionalmente tras "oye", "hola"...) o al final de una
 *    pregunta clara ("que hora es rica").
 */
object Wake {

    data class Hit(val command: String)

    private val names = setOf(
        "rika", "rikka", "ricka", "rica", "rikah", "rhika", "ryka", "riika", "rieka",
        "erika", "rikha", "reeka"
    )

    /** Palabras que pueden ir antes de "rica" al inicio. */
    private val leads = setOf(
        "oye", "oiga", "hey", "ey", "eh", "ay", "ok", "okay", "oki", "hola", "buenas", "buenos",
        "dias", "tardes", "noches", "mira", "y", "ya", "pues", "bueno", "hi"
    )

    /** Muletillas que se quitan del principio o final de la pregunta. */
    private val fillers = setOf(
        "oye", "oiga", "hey", "ey", "eh", "ok", "okay", "oki", "este", "mmm", "pues", "bueno", "ah", "hi"
    )

    /** Como empieza una pregunta o pedido, para aceptar "rica" al final. */
    private val requestStarts = setOf(
        "que", "cual", "cuales", "cuanto", "cuanta", "cuantos", "cuantas", "como", "donde", "adonde",
        "cuando", "quien", "quienes", "por", "porque", "dime", "dame", "puedes", "podrias", "sabes",
        "cuentame", "explicame", "ayudame", "busca", "oye", "hola", "recuerdame", "di", "ponme", "tienes"
    )

    /** Pueden ir seguidas de mas palabras ("adios rika", "apagate ya"). */
    private val stops = listOf(
        "apagate", "apaguese", "cierrate", "desactivate", "descansa", "vete a dormir", "a dormir",
        "duermete", "adios", "hasta luego", "hasta manana", "deja de escuchar", "bye", "chao", "chau"
    )

    /** Solo si es la frase exacta: "cierra la app de youtube" NO apaga a Rika. */
    private val exactStops = setOf(
        "cierra", "apaga", "termina", "cierra la app", "cierra la aplicacion", "apaga la app",
        "cierra rika", "apaga rika", "cierrate rika"
    )

    private val nevermind = setOf(
        "nada", "no nada", "nada nada", "olvidalo", "olvidalo nada", "cancela", "cancelar",
        "no", "ninguna", "nada mas", "no importa"
    )

    /** Minusculas, sin acentos ni signos. */
    fun norm(s: String): String =
        Normalizer.normalize(s.lowercase(Locale.ROOT), Normalizer.Form.NFD)
            .replace(Regex("\\p{M}+"), "")
            .replace(Regex("[^a-z0-9 ]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()

    fun find(text: String): Hit? {
        val tokens = text.replace(",", ", ").trim().split(Regex("\\s+")).filter { it.isNotBlank() }
        if (tokens.isEmpty()) return null
        val words = tokens.map { norm(it) }
        val last = tokens.lastIndex

        for (i in tokens.indices) {
            val w = words[i]
            if (w !in names) continue
            val before = words.subList(0, i).filter { it.isNotEmpty() }
            val strong = w != "rica"

            val atStart = i <= 2 && (strong || before.all { it in leads })
            val atEnd = i == last && (strong || (before.size >= 2 && before.first() in requestStarts))
            if (!atStart && !atEnd) continue

            val after = clean(tokens.subList(i + 1, tokens.size))
            val prev = clean(tokens.subList(0, i))
            val command = if (atStart && after.isNotEmpty()) after else prev
            return Hit(command)
        }
        return null
    }

    /** Quita muletillas y signos sueltos de los extremos. */
    private fun clean(part: List<String>): String {
        var list = part
        while (list.isNotEmpty() && norm(list.first()).let { it.isEmpty() || it in fillers }) list = list.drop(1)
        while (list.isNotEmpty() && norm(list.last()).let { it.isEmpty() || it in fillers }) list = list.dropLast(1)
        val s = list.joinToString(" ").trim().trim(',', '.', ';', ':', ' ')
        return if (norm(s).isEmpty()) "" else s
    }

    /** "Rika, apagate", "Rika, adios"... */
    fun isStop(command: String): Boolean {
        val n = norm(command)
        if (n.isEmpty() || n.split(" ").size > 5) return false
        if (n in exactStops) return true
        return stops.any { n == it || n.startsWith("$it ") }
    }

    /** "Rika... nada, olvidalo" -> no responde. */
    fun isNevermind(command: String): Boolean = norm(command) in nevermind
}
