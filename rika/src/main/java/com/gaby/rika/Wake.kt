package com.gaby.rika

import java.text.Normalizer
import java.util.Locale

/**
 * Detecta cuando le hablan a Rika (se le llama diciendo «Yeye») y saca la pregunta.
 *
 * El reconocedor puede escribir el nombre como "Yeye", "Yeyé", "Ye ye", "Ye-ye", "lleye",
 * "llelle"... Todas cuentan al inicio (primeras 3 palabras) o al final de la frase.
 * "Rika" ya no la despierta (asi no se activa con "la comida esta rica").
 */
object Wake {

    data class Hit(val command: String)

    /** Como puede salir escrito «Yeye» (ya normalizado: sin acentos ni signos). */
    private val names = setOf(
        "yeye", "yeyes", "yeyey", "yeyee", "yeyi", "yeie", "llelle", "lleye", "yelle", "llelles", "lleyes", "yelles"
    )

    /** "Ye ye", "lle lle": el nombre partido en dos palabras. */
    private val halves = setOf("ye", "lle", "yey", "yei")

    /** ¿Es el nombre con el que se llama a Rika? */
    fun isName(word: String): Boolean = norm(word).replace(" ", "") in names

    /** Muletillas que se quitan del principio o final de la pregunta. */
    private val fillers = setOf(
        "oye", "oiga", "hey", "ey", "eh", "ok", "okay", "oki", "este", "mmm", "pues", "bueno", "ah", "hi"
    )

    /** Pueden ir seguidas de mas palabras ("adios yeye", "apagate ya"). */
    private val stops = listOf(
        "apagate", "apaguese", "cierrate", "desactivate", "descansa", "vete a dormir", "a dormir",
        "duermete", "adios", "hasta luego", "hasta manana", "deja de escuchar", "bye", "chao", "chau"
    )

    /** Solo si es la frase exacta. "cierra", "cierra la app"... ahora cierran la app abierta, no a Rika. */
    private val exactStops = setOf("apaga") +
        listOf("apaga", "cierra", "cierrate", "apagate").flatMap { v -> listOf("$v rika", "$v yeye", "$v ye ye", "$v lleye") }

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
        val tokens = joinName(text.replace(",", ", ").trim().split(Regex("\\s+")).filter { it.isNotBlank() })
        if (tokens.isEmpty()) return null
        val last = tokens.lastIndex

        for (i in tokens.indices) {
            if (!isName(tokens[i])) continue
            val atStart = i <= 2
            val atEnd = i == last
            if (!atStart && !atEnd) continue

            val after = clean(tokens.subList(i + 1, tokens.size))
            val prev = clean(tokens.subList(0, i))
            val command = if (atStart && after.isNotEmpty()) after else prev
            return Hit(command)
        }
        return null
    }

    /** "Ye ye," -> "Yeye," y "Ye-ye" -> "Yeye": el nombre en una sola palabra. */
    private fun joinName(tokens: List<String>): List<String> {
        val out = ArrayList<String>(tokens.size)
        var i = 0
        while (i < tokens.size) {
            val t = tokens[i]
            val next = tokens.getOrNull(i + 1)
            val bare = t.trimEnd { !it.isLetterOrDigit() }
            when {
                t.contains('-') && isName(t.replace("-", "")) -> out += t.replace("-", "")
                next != null && bare == t && norm(t) in halves && norm(next) in halves -> {
                    out += t + next
                    i++
                }
                else -> out += t
            }
            i++
        }
        return out
    }

    /** Quita muletillas y signos sueltos de los extremos. */
    private fun clean(part: List<String>): String {
        var list = part
        while (list.isNotEmpty() && norm(list.first()).let { it.isEmpty() || it in fillers }) list = list.drop(1)
        while (list.isNotEmpty() && norm(list.last()).let { it.isEmpty() || it in fillers }) list = list.dropLast(1)
        val s = list.joinToString(" ").trim().trim(',', '.', ';', ':', ' ')
        return if (norm(s).isEmpty()) "" else s
    }

    /** "Yeye, apagate", "Yeye, adios"... */
    fun isStop(command: String): Boolean {
        val n = norm(command)
        if (n.isEmpty() || n.split(" ").size > 5) return false
        if (n in exactStops) return true
        return stops.any { n == it || n.startsWith("$it ") }
    }

    /** "Yeye... nada, olvidalo" -> no responde. */
    fun isNevermind(command: String): Boolean = norm(command) in nevermind
}
