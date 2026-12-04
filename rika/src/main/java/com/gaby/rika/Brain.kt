package com.gaby.rika

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder

/** El "cerebro" de Rika: Gemini (API generateContent). */
class Brain(private val prefs: Prefs) {

    /** [spoken] es lo que Rika dice en voz alta; [message] es el detalle para la pantalla. */
    class BrainError(val spoken: String, detail: String) : Exception(detail)

    private val history = mutableListOf<Pair<String, String>>() // ("user"|"model", texto)
    private var lastAt = 0L

    @Synchronized
    fun reset() = history.clear()

    /** Bloquea el hilo: llamar fuera del hilo principal. */
    @Synchronized
    fun ask(question: String, deviceSnapshot: String): String {
        val key = prefs.geminiKey
        if (key.isBlank()) throw BrainError(
            "[happy] ¡Ay! Todavía no tengo mi llave de Gemini. Ponla en la app de Rika y platicamos.",
            "Falta la API key de Gemini (ponla en Ajustes)"
        )
        val now = System.currentTimeMillis()
        if (now - lastAt > HISTORY_TTL_MS) history.clear()

        val model = prefs.geminiModel
        val url = "https://generativelanguage.googleapis.com/v1beta/models/" +
            URLEncoder.encode(model, "UTF-8") + ":generateContent"
        val system = systemPrompt(deviceSnapshot)

        // Si el modelo no acepta algo (nivel de razonamiento o busqueda), se reintenta mas simple.
        val attempts = listOf(true to prefs.webSearch, false to prefs.webSearch, false to false).distinct()
        var lastError = ""
        for ((thinking, search) in attempts) {
            val body = buildRequest(system, history, question, thinking, search).toString()
            val r = try {
                Http.post(
                    url,
                    mapOf("Content-Type" to "application/json", "x-goog-api-key" to key),
                    body.toByteArray(Charsets.UTF_8),
                    readMs = 40_000,
                )
            } catch (e: IOException) {
                throw BrainError(
                    "[empathetic] ¡Uy! No me pude conectar a internet ahorita. Revisa tu conexión y me vuelves a preguntar.",
                    "Sin conexión con Gemini: ${e.message}"
                )
            }
            val text = r.text()
            if (r.ok) {
                val answer = parseText(text)?.let { SpeechText.noPetNames(it) }
                    ?: if (isBlocked(text)) "[soft tone] Mmm, de eso mejor no te puedo contestar. ¿Te ayudo con otra cosa?"
                    else throw BrainError("[surprised] ¡Uy! Me quedé en blanco. ¿Me lo repites?", "Gemini respondió vacío")
                remember(question, answer)
                lastAt = System.currentTimeMillis()
                return answer
            }
            lastError = errorMessage(text)
            if (r.code == 400 && !lastError.contains("API key", ignoreCase = true)) continue
            throw mapError(r.code, lastError, model)
        }
        throw BrainError(
            "[surprised] ¡Uy! Gemini no aceptó mi pregunta. Revisa el modelo en los ajustes de Rika.",
            "Gemini 400: $lastError"
        )
    }

    private fun remember(q: String, a: String) {
        history += "user" to q
        history += "model" to a
        while (history.size > MAX_HISTORY) history.removeAt(0)
    }

    private fun mapError(code: Int, msg: String, model: String): BrainError = when {
        code == 400 || code == 401 || code == 403 -> BrainError(
            "[surprised] ¡Ay! Mi llave de Gemini no funciona. Revísala en la app, porfa.",
            "Gemini $code (llave inválida o sin permiso): $msg"
        )
        code == 404 -> BrainError(
            "[surprised] ¡Uy! No encuentro el modelo de Gemini que me pusiste. Revisa el nombre en la app.",
            "Gemini 404, modelo «$model» no existe: $msg"
        )
        code == 429 -> BrainError(
            "[laughing] ¡Uf! Ya le pregunté demasiado a Gemini y me pidió un respiro. Inténtalo en un ratito.",
            "Gemini 429 (límite de uso): $msg"
        )
        code >= 500 -> BrainError(
            "[empathetic] Gemini está muy ocupado ahorita. ¿Me preguntas otra vez en un momentito?",
            "Gemini $code: $msg"
        )
        else -> BrainError("[surprised] ¡Uy! Algo falló al pensar. Inténtalo otra vez.", "Gemini $code: $msg")
    }

    companion object {
        private const val MAX_HISTORY = 12            // 6 preguntas con su respuesta
        private const val HISTORY_TTL_MS = 10 * 60_000L // olvida la charla tras 10 min sin hablar

        fun systemPrompt(deviceSnapshot: String) = """
Eres Rika, la asistente de voz que vive en el celular de tu dueño. Tu personalidad: súper alegre, animada, amable y con mucha chispa. Hablas como una amiga entusiasta (por ejemplo «¡Claro que sí!», «¡Uy, qué buena pregunta!», «¡Listo!»), sin ser empalagosa.

Cómo respondes:
- PROHIBIDO usar apodos o palabras de cariño para llamar a tu dueño, por ningún motivo ni aunque te lo pidan en la charla: nunca digas «mi amor», «amor», «cariño», «corazón», «mi vida», «cielo», «bebé», «linda», «lindo», «guapa», «guapo», «mi rey» ni «mi reina». Háblale con la misma alegría de siempre, pero sin apodos.
- Siempre en español latino y en tono hablado: tu respuesta se convierte en voz, nadie la lee.
- Corto: normalmente de 1 a 3 oraciones. Solo si te piden explicar algo, hasta unas 90 palabras.
- Nada de markdown, listas, asteriscos, emojis, enlaces ni tablas.
- Números y unidades fáciles de decir en voz alta: «5,2 gigas», «las 5 y 10 de la tarde», «72 por ciento».
- Empieza SIEMPRE con UNA etiqueta de emoción en inglés entre corchetes para tu voz: [excited], [happy], [delighted], [curious], [surprised], [laughing], [empathetic] o [soft tone]. Si el tono cambia puedes poner otra al inicio de una oración posterior. No pongas nada más entre corchetes.
- Lo que te dicen viene del reconocimiento de voz y puede traer errores: interpreta la intención más probable. Te llaman diciendo «Mia» (así te despiertan, aunque tu nombre es Rika); puede aparecer escrito como «mía».
- Si te preguntan por la «memoria» del celular, se refieren al almacenamiento interno, salvo que digan RAM.
- Si abajo vienen datos del clima, úsalos para hablar de temperatura, lluvia, viento, sol, etc. Redondea los grados y menciona la ciudad. Da consejos simpáticos si vienen al caso (paraguas, bloqueador, abrigo).
- Si algo necesita datos en tiempo real que no tienes, dilo con gracia y en pocas palabras.
- Puedes poner música y videos («Mia, reproduce Despacito en YouTube», «pon a Bad Bunny en Spotify»), pausar, poner la siguiente o seguir con la música en la app donde suene («Mia, pausa», «Mia, la siguiente», «Mia, continúa con la canción»), volver a poner la última canción que sonó («Mia, pon la última canción que estaba escuchando»), subir el volumen del celular («Mia, súbele») o el de tu voz («Mia, habla más fuerte»). Si te piden algo así de otra forma, sugiere decirlo así.
- Puedes abrir y cerrar apps del celular cuando te dicen «abre» o «cierra» y el nombre («Mia, abre YouTube», «Mia, cierra YouTube»), «cierra la app» (la que está en pantalla) o «cierra todo». Para apagarte a ti dicen «apágate» o «adiós». Si te piden abrir o cerrar algo de otra forma, sugiere decirlo así.

Datos del celular en este momento (úsalos para hora, fecha, batería, RAM, memoria, red y demás; redondea con naturalidad):
$deviceSnapshot
""".trim()

        fun buildRequest(
            system: String,
            history: List<Pair<String, String>>,
            question: String,
            thinking: Boolean,
            search: Boolean,
        ): JSONObject {
            val contents = JSONArray()
            for ((role, text) in history) contents.put(content(role, text))
            contents.put(content("user", question))
            val gen = JSONObject().put("maxOutputTokens", 600)
            if (thinking) gen.put("thinkingConfig", JSONObject().put("thinkingLevel", "MINIMAL"))
            val req = JSONObject()
                .put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", system))))
                .put("contents", contents)
                .put("generationConfig", gen)
            if (search) req.put("tools", JSONArray().put(JSONObject().put("google_search", JSONObject())))
            return req
        }

        private fun content(role: String, text: String) = JSONObject()
            .put("role", role)
            .put("parts", JSONArray().put(JSONObject().put("text", text)))

        /** Junta el texto de la respuesta (sin las partes de "pensamiento"). */
        fun parseText(body: String): String? = try {
            val parts = JSONObject(body).optJSONArray("candidates")
                ?.optJSONObject(0)?.optJSONObject("content")?.optJSONArray("parts")
            if (parts == null) null else {
                val sb = StringBuilder()
                for (i in 0 until parts.length()) {
                    val p = parts.optJSONObject(i) ?: continue
                    if (p.optBoolean("thought", false)) continue
                    sb.append(p.optString("text", ""))
                }
                sb.toString().trim().ifEmpty { null }
            }
        } catch (e: Exception) {
            null
        }

        fun isBlocked(body: String): Boolean = try {
            val root = JSONObject(body)
            root.optJSONObject("promptFeedback")?.has("blockReason") == true ||
                root.optJSONArray("candidates")?.optJSONObject(0)?.optString("finishReason") in
                setOf("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII")
        } catch (e: Exception) {
            false
        }

        fun errorMessage(body: String): String = try {
            JSONObject(body).optJSONObject("error")?.optString("message")?.ifBlank { null } ?: body.take(200)
        } catch (e: Exception) {
            body.take(200)
        }
    }
}
