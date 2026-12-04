package com.gaby.rika

import org.json.JSONObject
import java.net.URLEncoder
import java.util.Locale

/**
 * Busca en YouTube el primer video para "reproduce X en YouTube", sin llave de API:
 * primero con la busqueda interna de YouTube (respuesta chica), y si falla con la pagina web.
 */
object YouTube {

    data class Video(val id: String, val title: String?)

    /** Version del cliente web de YouTube; se actualiza sola desde la pagina si deja de servir. */
    const val DEFAULT_VERSION = "2.20261202.10.00"

    private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
    private const val MARK = "\"videoRenderer\":{\"videoId\":\""
    private const val TITLE = "\"title\":{\"runs\":[{\"text\":\""
    private val versionRe = Regex("\"INNERTUBE_CLIENT_VERSION\":\"([0-9.]+)\"")

    /** Bloquea el hilo: llamar en segundo plano. */
    fun search(query: String, prefs: Prefs): Video? {
        try {
            innertube(query, prefs.ytVersion)?.let { return it }
        } catch (_: Exception) {
        }
        return try {
            val (_, page) = Http.scan(
                "https://www.youtube.com/results?hl=es&search_query=" + URLEncoder.encode(query, "UTF-8"),
                mapOf("User-Agent" to UA, "Accept-Language" to "es-419,es;q=0.9", "Cookie" to "CONSENT=YES+1; SOCS=CAI"),
                maxChars = 3_000_000,
            ) { firstVideo(it) != null }
            versionRe.find(page)?.groupValues?.get(1)?.let { if (it != prefs.ytVersion) prefs.ytVersion = it }
            firstVideo(page) ?: anyVideo(page)
        } catch (_: Exception) {
            null
        }
    }

    private fun innertube(query: String, version: String): Video? {
        val client = JSONObject()
            .put("clientName", "WEB")
            .put("clientVersion", version)
            .put("hl", "es")
        Locale.getDefault().country.takeIf { it.length == 2 }?.let { client.put("gl", it) }
        val body = JSONObject()
            .put("context", JSONObject().put("client", client))
            .put("query", query)
            .put("params", "EgIQAQ==") // solo videos
        val (code, text) = Http.scan(
            "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
            mapOf("Content-Type" to "application/json", "User-Agent" to UA, "Accept-Language" to "es-419,es;q=0.9"),
            body.toString().toByteArray(Charsets.UTF_8),
            maxChars = 600_000,
        ) { firstVideo(it) != null }
        return if (code in 200..299) firstVideo(text) ?: anyVideo(text) else null
    }

    private val anyId = Regex("\"videoId\":\"([A-Za-z0-9_-]{11})\"")

    /** Si YouTube cambio el formato de los resultados: el primer video que aparezca (sin titulo). */
    fun anyVideo(text: CharSequence): Video? = anyId.find(text)?.let { Video(it.groupValues[1], null) }

    /** El primer video de los resultados (id y titulo). */
    fun firstVideo(text: CharSequence): Video? {
        val i = text.indexOf(MARK)
        if (i < 0) return null
        val idStart = i + MARK.length
        if (text.length < idStart + 12) return null
        val id = text.substring(idStart, idStart + 11)
        if (text[idStart + 11] != '"' || !id.all { it.isLetterOrDigit() || it == '-' || it == '_' }) return null
        // El titulo viene poco despues; si aun no llega, se espera a leer mas.
        val t = text.indexOf(TITLE, idStart)
        if (t < 0 || t - idStart > 6000) return if (text.length - idStart > 6000) Video(id, null) else null
        val title = jsonString(text, t + TITLE.length) ?: return null
        return Video(id, title)
    }

    /** Lee una cadena JSON que empieza en [from] (despues de la comilla). */
    private fun jsonString(text: CharSequence, from: Int): String? {
        var j = from
        while (j < text.length) {
            when (text[j]) {
                '\\' -> j += 2
                '"' -> return try {
                    JSONObject("{\"t\":\"" + text.substring(from, j) + "\"}").getString("t")
                } catch (_: Exception) {
                    null
                }
                else -> j++
            }
        }
        return null
    }
}
