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
    fun search(query: String, prefs: Prefs): Video? = searchMany(query, prefs, 1).firstOrNull()

    /**
     * Los primeros [max] videos (el primero es el que se pone; los demas sirven si ese no se
     * deja ver fuera de YouTube, p. ej. con el celular bloqueado). Bloquea el hilo.
     */
    fun searchMany(query: String, prefs: Prefs, max: Int = 4): List<Video> {
        try {
            innertube(query, prefs.ytVersion, max).takeIf { it.isNotEmpty() }?.let { return it }
        } catch (_: Exception) {
        }
        return try {
            val (_, page) = Http.scan(
                "https://www.youtube.com/results?hl=es&search_query=" + URLEncoder.encode(query, "UTF-8"),
                mapOf("User-Agent" to UA, "Accept-Language" to "es-419,es;q=0.9", "Cookie" to "CONSENT=YES+1; SOCS=CAI"),
                maxChars = 3_000_000,
            ) { videos(it, max).size >= max }
            versionRe.find(page)?.groupValues?.get(1)?.let { if (it != prefs.ytVersion) prefs.ytVersion = it }
            videos(page, max).ifEmpty { listOfNotNull(anyVideo(page)) }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun innertube(query: String, version: String, max: Int): List<Video> {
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
        ) { videos(it, max).size >= max }
        return if (code in 200..299) videos(text, max).ifEmpty { listOfNotNull(anyVideo(text)) } else emptyList()
    }

    private val anyId = Regex("\"videoId\":\"([A-Za-z0-9_-]{11})\"")

    /** Si YouTube cambio el formato de los resultados: el primer video que aparezca (sin titulo). */
    fun anyVideo(text: CharSequence): Video? = anyId.find(text)?.let { Video(it.groupValues[1], null) }

    /** El primer video de los resultados (id y titulo). */
    fun firstVideo(text: CharSequence): Video? = videos(text, 1).firstOrNull()

    /** Los primeros [max] videos completos de los resultados (sin repetir). */
    fun videos(text: CharSequence, max: Int): List<Video> {
        val out = ArrayList<Video>()
        var from = 0
        while (out.size < max) {
            val i = text.indexOf(MARK, from)
            if (i < 0) break
            val idStart = i + MARK.length
            if (text.length < idStart + 12) break
            from = idStart
            val id = text.substring(idStart, idStart + 11)
            if (text[idStart + 11] != '"' || !id.all { it.isLetterOrDigit() || it == '-' || it == '_' }) continue
            // El titulo viene poco despues; si aun no llega, se espera a leer mas.
            val t = text.indexOf(TITLE, idStart)
            val v = if (t < 0 || t - idStart > 6000) {
                if (text.length - idStart > 6000) Video(id, null) else break
            } else {
                Video(id, jsonString(text, t + TITLE.length) ?: break)
            }
            if (out.none { it.id == v.id }) out += v
        }
        return out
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
