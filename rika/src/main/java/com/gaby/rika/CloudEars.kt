package com.gaby.rika

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder
import java.util.Base64

/**
 * Pasa a texto una frase tuya con Gemini (con tu llave). Es el plan B de «solo mi voz» cuando el
 * reconocedor de voz del celular no acepta el micrófono de Rika: solo se mandan las frases que ya
 * pasaron la revisión de tu huella de voz, nunca el ruido ni las voces de otros.
 */
object CloudEars {

    sealed class Result {
        /** Lo que dijiste ("" si no se entendió ninguna palabra). */
        data class Text(val text: String) : Result()

        /** No se pudo. [fatal]: hay que arreglar algo en la app (la llave o el modelo). */
        data class Failed(val why: String, val network: Boolean, val fatal: Boolean) : Result()
    }

    /** El modelo no acepta el nivel de razonamiento: ya no se manda (se ahorra un intento). */
    @Volatile private var noThinking = false

    private const val PROMPT =
        "Eres un transcriptor de voz. Escribe exactamente las palabras que dice la persona en el audio, en español, " +
            "con ortografía y signos normales. No contestes, no expliques y no traduzcas: solo transcribe. " +
            "La persona suele llamar a su asistente «Mia»: escribe ese nombre como «Mia». " +
            "Si no se entiende ninguna palabra (solo ruido, música o silencio), responde solo con un guion: -"

    /** Bloquea el hilo: llamar fuera del hilo principal. [gain] es la sensibilidad del micro. */
    fun transcribe(prefs: Prefs, pcm: ShortArray, gain: Float): Result {
        val key = prefs.geminiKey
        if (key.isBlank()) return Result.Failed("falta tu llave de Gemini", network = false, fatal = true)
        val model = prefs.geminiModel
        val url = "https://generativelanguage.googleapis.com/v1beta/models/" +
            URLEncoder.encode(model, "UTF-8") + ":generateContent"
        val audio = Base64.getEncoder().encodeToString(wav(pcm, pcm.size, gain))
        val tries = if (noThinking) listOf(false) else listOf(true, false)
        var last: Result.Failed? = null
        for (thinking in tries) {
            val body = buildRequest(audio, thinking).toString().toByteArray(Charsets.UTF_8)
            val r = try {
                Http.post(
                    url,
                    mapOf("Content-Type" to "application/json", "x-goog-api-key" to key),
                    body,
                    connectMs = 8_000,
                    readMs = 15_000,
                )
            } catch (_: IOException) {
                return Result.Failed("sin conexión a internet", network = true, fatal = false)
            }
            val text = r.text()
            if (r.ok) return Result.Text(clean(Brain.parseText(text).orEmpty()))
            val msg = Brain.errorMessage(text)
            last = failure(r.code, msg, model)
            if (r.code == 400 && thinking && !msg.contains("API key", ignoreCase = true)) {
                noThinking = true
                continue
            }
            break
        }
        return last ?: Result.Failed("no contestó", network = true, fatal = false)
    }

    fun failure(code: Int, msg: String, model: String): Result.Failed = when {
        code == 429 -> Result.Failed("se acabó por ahora tu cuota de Gemini", network = false, fatal = false)
        code == 404 -> Result.Failed("no existe el modelo «$model»", network = false, fatal = true)
        code == 400 && !msg.contains("API key", ignoreCase = true) ->
            Result.Failed("el modelo «$model» no aceptó el audio", network = false, fatal = true)
        code in 400..403 -> Result.Failed("tu llave de Gemini no funciona", network = false, fatal = true)
        code >= 500 -> Result.Failed("Gemini está ocupado", network = true, fatal = false)
        else -> Result.Failed("Gemini respondió $code", network = false, fatal = false)
    }

    fun buildRequest(audioBase64: String, thinking: Boolean): JSONObject {
        val parts = JSONArray()
            .put(JSONObject().put("inlineData", JSONObject().put("mimeType", "audio/wav").put("data", audioBase64)))
            .put(JSONObject().put("text", "Transcribe este audio."))
        val gen = JSONObject().put("maxOutputTokens", 300)
        if (thinking) gen.put("thinkingConfig", JSONObject().put("thinkingLevel", "MINIMAL"))
        return JSONObject()
            .put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", PROMPT))))
            .put("contents", JSONArray().put(JSONObject().put("role", "user").put("parts", parts)))
            .put("generationConfig", gen)
    }

    private val quotes = Regex("^[\\s\"'«»“”]+|[\\s\"'«»“”]+$")
    private val label = Regex("^(?:transcripci[oó]n|texto)\\s*:\\s*", RegexOption.IGNORE_CASE)

    /** Quita comillas o «Transcripción:» que a veces agrega el modelo; "-" (nada) queda vacío. */
    fun clean(text: String): String {
        val t = text.trim().replace(label, "").replace(quotes, "").replace(Regex("\\s+"), " ").trim()
        return if (t.all { it == '-' || it == '.' || it == '…' || it.isWhitespace() }) "" else t
    }

    /** Audio WAV (PCM 16 bits, mono, 16 kHz) con el volumen subido como en el micro de Rika. */
    fun wav(pcm: ShortArray, n: Int, gain: Float): ByteArray {
        val data = n * 2
        val out = ByteArray(44 + data)
        fun str(at: Int, s: String) = s.forEachIndexed { i, c -> out[at + i] = c.code.toByte() }
        fun int(at: Int, v: Int) {
            for (i in 0 until 4) out[at + i] = ((v shr (8 * i)) and 0xFF).toByte()
        }
        fun short(at: Int, v: Int) {
            out[at] = (v and 0xFF).toByte()
            out[at + 1] = ((v shr 8) and 0xFF).toByte()
        }
        str(0, "RIFF"); int(4, 36 + data); str(8, "WAVE")
        str(12, "fmt "); int(16, 16); short(20, 1); short(22, 1)
        int(24, Mic.RATE); int(28, Mic.RATE * 2); short(32, 2); short(34, 16)
        str(36, "data"); int(40, data)
        val body = ByteArray(data)
        Mic.amplify(pcm, n, gain, body)
        System.arraycopy(body, 0, out, 44, data)
        return out
    }
}
