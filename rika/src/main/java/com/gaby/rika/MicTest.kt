package com.gaby.rika

import android.content.Context
import android.os.Handler
import android.os.Looper

/**
 * «Probar el micrófono»: Rika abre el microfono como cuando te escucha, te pide una frase y
 * Gemini la pasa a texto. Asi se ve si le llega sonido, si detecta que hablaste y que entendio
 * (o por que no: el micro, la llave, la cuota o internet). Hilo principal.
 */
class MicTest(private val ctx: Context, private val prefs: Prefs, private val ui: Ui) {

    interface Ui {
        fun step(index: Int, total: Int, name: String)
        fun status(text: String)
        fun level(v: Float)
        fun finished(ok: Boolean, message: String)
    }

    private val main = Handler(Looper.getMainLooper())
    private var cancelled = false
    private var rec: Recorder? = null
    private var peak = 0f

    private val timeout = Runnable {
        stopRecorder()
        if (cancelled) return@Runnable
        cancelled = true
        ui.finished(
            false,
            when {
                peak <= 0f -> "Al micrófono no le llega nada de sonido (todo en silencio total). Casi siempre es que está " +
                    "apagado el «Acceso al micrófono»: baja la barra de ajustes rápidos y actívalo (en Samsung también en " +
                    "Ajustes › Seguridad y privacidad › Privacidad). Luego vuelve a probar."
                peak < 0.25f -> "Al micrófono le llega muy poquito sonido. Habla más cerca del celular (sin taparlo) o elige " +
                    "otro micrófono en «Elegir micrófono»."
                else -> "Le llega sonido, pero no detecté una frase completa. Di la frase seguida y luego quédate callado un momento."
            }
        )
    }

    fun start() {
        ui.step(0, 2, "el micrófono")
        if (prefs.geminiKey.isBlank()) {
            cancelled = true
            ui.finished(false, "Falta tu llave de Gemini: Rika graba con el micrófono y Gemini pasa tu voz a texto. Ponla en «Llaves» y guarda.")
            return
        }
        val r = Recorder(ctx, prefs.micDevice, object : Recorder.Events {
            override fun onSpeechStart() {
                main.post {
                    if (cancelled) return@post
                    ui.status("Te oigo… cuando termines, quédate callado un momento")
                    // Ya empezaste: se espera a que termines (una frase dura a lo mas 12 s).
                    main.removeCallbacks(timeout)
                    main.postDelayed(timeout, LISTEN_MS + 2_000)
                }
            }

            override fun onUtterance(u: Recorder.Utterance) {
                main.post { if (!cancelled) heard(u) }
            }

            override fun onLevel(level: Float) {
                main.post {
                    if (cancelled) return@post
                    if (level > peak) peak = level
                    ui.level(level)
                }
            }
        })
        if (!r.start()) {
            cancelled = true
            ui.finished(false, "No pude abrir el micrófono: otra app lo está usando (una llamada, la grabadora, otro " +
                "asistente) o está apagado el «Acceso al micrófono». Ciérrala o actívalo y vuelve a probar.")
            return
        }
        rec = r
        ui.status("🎤 Te escucho: di la frase")
        main.postDelayed(timeout, LISTEN_MS)
    }

    private fun heard(u: Recorder.Utterance) {
        // Algo cortito (un golpe, una tos): se sigue esperando la frase.
        if (u.speechMs < 300) return
        main.removeCallbacks(timeout)
        stopRecorder()
        ui.step(1, 2, "Gemini pasa tu voz a texto")
        ui.status("✍ Pasando a texto… (${u.speechMs / 100 / 10.0} s de voz)")
        ui.level(0f)
        Thread {
            val r = try {
                CloudEars.transcribe(prefs, u.pcm)
            } catch (e: Exception) {
                CloudEars.Result.Failed("falló: ${e.javaClass.simpleName}", network = true, fatal = false)
            }
            main.post {
                if (cancelled) return@post
                cancelled = true
                when (r) {
                    is CloudEars.Result.Text -> when {
                        r.text.isBlank() -> ui.finished(false, "El micrófono funciona y te oyó hablar, pero Gemini no entendió " +
                            "palabras. Habla un poco más fuerte o más cerca, sin música de fondo, y vuelve a probar.")
                        Wake.find(r.text) != null -> ui.finished(true, "✔ Te entendí: «${r.text}». ¡Ya te escucho con el micrófono!")
                        else -> ui.finished(true, "✔ El micrófono funciona. Entendí: «${r.text}». Recuerda decir «Mia» para hablarme.")
                    }
                    is CloudEars.Result.Failed -> ui.finished(false, "El micrófono te oyó, pero no pude pasar tu voz a texto: " +
                        "${r.why}." + when {
                            r.quota -> " Espera un rato (o al día siguiente) y vuelve a probar."
                            r.network -> " Revisa tu internet."
                            else -> " Revisa tu llave y el modelo de Gemini en «Llaves»."
                        })
                }
            }
        }.apply { isDaemon = true }.start()
    }

    private fun stopRecorder() {
        rec?.stop()
        rec = null
    }

    fun cancel() {
        cancelled = true
        main.removeCallbacks(timeout)
        stopRecorder()
    }

    private companion object {
        const val LISTEN_MS = 12_000L
    }
}
