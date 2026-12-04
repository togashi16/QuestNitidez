package com.gaby.rika

import java.text.Normalizer
import java.util.Locale

/**
 * Detecta cuando le hablan a Rika (se le llama diciendo «Mia») y saca la pregunta.
 *
 * El reconocedor casi siempre escribe el nombre como "mía", que tambien es una palabra comun
 * ("es mía", "la mía"). Por eso:
 *  - "mia" solo cuenta al inicio (opcionalmente tras "oye", "hola"...) o al final de una
 *    pregunta u orden clara ("que hora es mia", "adios mia"), y nunca en "la mia".
 *  - Formas que no son palabras ("mya", "miah") cuentan al inicio (primeras 3 palabras) o al final.
 * "Rika" ya no la despierta.
 */
object Wake {

    data class Hit(val command: String)

    /** Como puede salir escrito «Mia» (ya normalizado: sin acentos ni signos). */
    private val names = setOf("mia", "mya", "miah", "miia", "mhia", "myah")

    /** Tambien es palabra comun ("es mía"): solo cuenta en lugares claros. */
    private val weak = setOf("mia")

    /** ¿Es el nombre con el que se llama a Rika? */
    fun isName(word: String): Boolean = norm(word) in names

    /** Palabras que pueden ir antes de "mia" al inicio. */
    private val leads = setOf(
        "oye", "oiga", "hey", "ey", "eh", "ay", "ok", "okay", "oki", "hola", "buenas", "buenos",
        "dias", "tardes", "noches", "mira", "y", "ya", "pues", "bueno", "hi", "porfa"
    )

    /** Como empieza una pregunta o pedido, para aceptar "mia" al final. */
    private val requestStarts = setOf(
        "que", "cual", "cuales", "cuanto", "cuanta", "cuantos", "cuantas", "como", "donde", "adonde",
        "cuando", "quien", "quienes", "por", "porque", "dime", "dame", "puedes", "podrias", "sabes",
        "cuentame", "explicame", "ayudame", "busca", "oye", "hola", "recuerdame", "di", "tienes",
        "reproduce", "abre", "abreme", "cierra", "subele", "bajale", "sube", "baja", "pausa"
    )

    /** "la mía", "lo mío": ahi "mia" no es el nombre. */
    private val possessive = setOf("la", "las", "el", "lo", "los", "una", "un")

    /** Muletillas que se quitan del principio o final de la pregunta. */
    private val fillers = setOf(
        "oye", "oiga", "hey", "ey", "eh", "ok", "okay", "oki", "este", "mmm", "pues", "bueno", "ah", "hi"
    )

    /** Pueden ir seguidas de mas palabras ("adios mia", "apagate ya"). */
    private val stops = listOf(
        "apagate", "apaguese", "cierrate", "desactivate", "descansa", "vete a dormir", "a dormir",
        "duermete", "adios", "hasta luego", "hasta manana", "deja de escuchar", "bye", "chao", "chau"
    )

    /** Solo si es la frase exacta. "cierra", "cierra la app"... ahora cierran la app abierta, no a Rika. */
    private val exactStops = setOf("apaga") +
        listOf("apaga", "cierra", "cierrate", "apagate").flatMap { v -> listOf("$v rika", "$v mia") }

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
            val strong = w !in weak
            val prev = clean(tokens.subList(0, i))
            // "la mía" (sin coma en medio) es "la mía", no el nombre.
            val afterArticle = i > 0 && words[i - 1] in possessive && !tokens[i - 1].endsWith(",")

            val atStart = i <= 2 && (strong || before.all { it in leads })
            val atEnd = i == last && !afterArticle &&
                (strong || (before.size >= 2 && before.first() in requestStarts) || (prev.isNotEmpty() && isStop(prev)))
            if (!atStart && !atEnd) continue

            val after = clean(tokens.subList(i + 1, tokens.size))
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

    /** "Mia, apagate", "Mia, adios"... */
    fun isStop(command: String): Boolean {
        val n = norm(command)
        if (n.isEmpty() || n.split(" ").size > 5) return false
        if (n in exactStops) return true
        return stops.any { n == it || n.startsWith("$it ") }
    }

    /** "Mia... nada, olvidalo" -> no responde. */
    fun isNevermind(command: String): Boolean = norm(command) in nevermind
}
