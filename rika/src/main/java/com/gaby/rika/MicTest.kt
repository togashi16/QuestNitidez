package com.gaby.rika

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.SpeechRecognizer

/**
 * «Probar el micrófono normal»: le pide que digas una frase a cada reconocedor de voz del
 * celular (con el micrófono normal) y se queda con el primero que te entienda. Asi se sabe cual
 * sirve en este celular y, si ninguno, por que (el error de cada uno). Hilo principal.
 */
class MicTest(private val ctx: Context, private val prefs: Prefs, private val ui: Ui) {

    interface Ui {
        fun step(index: Int, total: Int, name: String)
        fun status(text: String)
        fun level(v: Float)
        fun finished(ok: Boolean, message: String)
    }

    private class Candidate(val key: String, val name: String, val offline: Boolean)

    private val main = Handler(Looper.getMainLooper())
    private var cancelled = false
    private var current: SpeechRecognizer? = null
    private val notes = ArrayList<String>()
    private var micOk = false

    fun start() {
        ui.step(0, 1, "el micrófono")
        ui.status("Revisando que le llegue sonido al micrófono… di algo o haz ruido")
        Thread {
            val peak = rawPeak()
            main.post {
                if (cancelled) return@post
                when {
                    peak == BUSY -> ui.finished(false, "No pude abrir el micrófono: otra app lo está usando (una llamada, " +
                        "la grabadora, otra app de voz). Ciérrala y vuelve a probar.")
                    peak == 0 -> ui.finished(false, "Al micrófono no le llega nada de sonido (todo en silencio total). Casi " +
                        "siempre es que está apagado el «Acceso al micrófono»: baja la barra de ajustes rápidos y actívalo " +
                        "(en Samsung también en Ajustes › Seguridad y privacidad › Privacidad). Luego vuelve a probar.")
                    else -> {
                        micOk = true
                        recognizers()
                    }
                }
            }
        }.apply { isDaemon = true }.start()
    }

    /**
     * Graba 2 s con el micro (como lo haria cualquier app) y devuelve el sonido mas fuerte: 0 es
     * silencio total (el micro esta bloqueado), [BUSY] que no se pudo abrir.
     */
    @SuppressLint("MissingPermission") // la app pide el permiso antes de la prueba
    private fun rawPeak(): Int {
        val rate = 16_000
        val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val rec = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, maxOf(min, rate))
        } catch (_: Exception) {
            return BUSY
        }
        try {
            if (rec.state != AudioRecord.STATE_INITIALIZED) return BUSY
            rec.startRecording()
            if (rec.recordingState != AudioRecord.RECORDSTATE_RECORDING) return BUSY
            val buf = ShortArray(1_600)
            var peak = 0
            val end = android.os.SystemClock.elapsedRealtime() + 2_000
            while (android.os.SystemClock.elapsedRealtime() < end && !cancelled) {
                val n = rec.read(buf, 0, buf.size)
                if (n < 0) return BUSY
                for (i in 0 until n) peak = maxOf(peak, kotlin.math.abs(buf[i].toInt()))
                main.post { ui.level((peak / 8_000f).coerceIn(0f, 1f)) }
            }
            return peak
        } catch (_: Exception) {
            return BUSY
        } finally {
            try { rec.stop() } catch (_: Exception) {}
            rec.release()
        }
    }

    private fun recognizers() {
        val names = Ears.recognitionServices(ctx).toMap()
        val list = ArrayList<Candidate>()
        for (key in Ears.normalCandidates(ctx, prefs)) {
            val name = if (key.isEmpty()) "el del celular" else names[key] ?: key.substringBefore('/')
            // Si pediste reconocer sin internet, primero asi (como lo usa Rika) y luego sin eso.
            if (key.isEmpty() && prefs.offlineAsr) list += Candidate(key, "$name, sin internet", offline = true)
            list += Candidate(key, name, offline = false)
        }
        next(list, 0)
    }

    fun cancel() {
        cancelled = true
        main.removeCallbacksAndMessages(null)
        cleanup()
    }

    private fun next(list: List<Candidate>, i: Int) {
        if (cancelled) return
        if (i >= list.size) {
            ui.finished(false, (if (micOk) "Al micrófono sí le llega sonido, pero ningún" else "Ningún") +
                " reconocedor de voz de tu celular me entendió:\n" +
                notes.joinToString("\n") + "\n\nRevisa que la app de Google esté actualizada y que tenga permiso de micrófono.")
            return
        }
        val c = list[i]
        ui.step(i, list.size, c.name)
        tryOne(c) { heard, error ->
            if (cancelled) return@tryOne
            if (heard != null) {
                prefs.normalRecognizer = c.key
                // Sin internet no funciono (se prueba primero): se apaga para que no deje sordo al normal.
                val off = if (!c.offline && prefs.offlineAsr) {
                    prefs.offlineAsr = false
                    " Apagué «Reconocer la voz sin internet» porque así no te entendía."
                } else ""
                ui.finished(true, "✔ Con ${c.name} te entendí «$heard». Desde ahora Rika usa ese para el micrófono normal.$off" +
                    if (notes.isEmpty()) "" else "\n\nLos que no sirvieron:\n" + notes.joinToString("\n"))
            } else {
                notes += "✖ ${c.name}: $error"
                ui.status("✖ ${c.name}: $error")
                main.postDelayed({ next(list, i + 1) }, 1_200)
            }
        }
    }

    /** [done] con lo que entendio, o null y por que no. */
    @SuppressLint("SwitchIntDef")
    private fun tryOne(c: Candidate, done: (String?, String) -> Unit) {
        cleanup()
        var finished = false
        var low = Float.MAX_VALUE
        var high = -Float.MAX_VALUE
        fun finish(heard: String?, why0: String) {
            if (finished) return
            finished = true
            // ¿Le llego tu voz al reconocedor? (si la barrita ni se movio, no le llega el sonido)
            val why = when {
                heard != null -> why0
                high < low -> "$why0 (no mostró ningún sonido)"
                high - low < 1f -> "$why0 (no le llegó tu voz: la barrita no se movió)"
                else -> "$why0 (sí oyó sonido pero no entendió)"
            }
            main.removeCallbacksAndMessages(TOKEN)
            cleanup()
            ui.level(0f)
            done(heard, why)
        }
        val r = try {
            if (c.key.isEmpty()) Ears.newRecognizer(ctx, prefs, onDeviceFailed = !c.offline) else Ears.createRecognizer(ctx, c.key)
        } catch (e: Exception) {
            finish(null, "no se pudo abrir (${e.javaClass.simpleName})")
            return
        }
        current = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) { ui.status("🎤 Te escucho: di «Mia, ¿qué hora es?»") }
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {
                low = minOf(low, rmsdB)
                high = maxOf(high, rmsdB)
                ui.level(((rmsdB + 2f) / 12f).coerceIn(0f, 1f))
            }
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() { ui.status("Pensando…") }
            override fun onEvent(eventType: Int, params: Bundle?) {}
            override fun onPartialResults(partialResults: Bundle?) {
                partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    ?.takeIf { it.isNotBlank() }?.let { ui.status("Oigo: «$it»") }
            }

            override fun onResults(results: Bundle?) {
                val t = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull { it.isNotBlank() }?.trim()
                if (t != null) finish(t, "") else finish(null, "no entendió nada")
            }

            override fun onError(error: Int) = finish(null, Ears.errorName(error))
        })
        try {
            r.startListening(Ears.recognizerIntent(ctx, prefs, preferOffline = c.offline))
        } catch (e: Exception) {
            finish(null, "no arrancó (${e.javaClass.simpleName})")
            return
        }
        main.postAtTime({ finish(null, "no contestó") }, TOKEN, android.os.SystemClock.uptimeMillis() + TIMEOUT_MS)
    }

    private fun cleanup() {
        current?.let {
            try { it.cancel() } catch (_: Exception) {}
            try { it.destroy() } catch (_: Exception) {}
        }
        current = null
    }

    companion object {
        private val TOKEN = Any()
        private const val TIMEOUT_MS = 12_000L
        private const val BUSY = -1
    }
}
