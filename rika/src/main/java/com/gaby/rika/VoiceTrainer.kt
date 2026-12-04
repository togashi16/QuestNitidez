package com.gaby.rika

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.SpeechRecognizer
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import kotlin.math.sqrt

/**
 * Entrena «solo mi voz»: graba unas frases tuyas (cerca y de lejos), saca su huella
 * ([Voiceprint]) y prueba que el reconocedor de voz del celular acepte el microfono de Rika.
 * Todo se queda en el celular.
 */
class VoiceTrainer(private val ctx: Context, private val prefs: Prefs, private val ui: Ui) {

    interface Ui {
        /** Frase [index] de [total] que hay que decir ([far]: desde lejos). Hilo principal. */
        fun phrase(index: Int, total: Int, text: String, far: Boolean)
        fun status(text: String)
        fun level(v: Float)
        fun finished(ok: Boolean, message: String)
    }

    private val main = Handler(Looper.getMainLooper())
    @Volatile private var cancelled = false
    private var thread: Thread? = null
    private var tester: SpeechRecognizer? = null

    fun start() {
        cancelled = false
        thread = Thread({ run() }, "rika-entrena").also { it.start() }
    }

    fun cancel() {
        cancelled = true
        main.post { cleanupTester() }
    }

    private fun ui(block: () -> Unit) = main.post { if (!cancelled) block() }

    private fun run() {
        val samples = ArrayList<Voiceprint.Sample>()
        var first: ShortArray? = null
        for (i in PHRASES.indices) {
            val far = i >= NEAR
            if (i == NEAR) {
                for (s in 5 downTo 1) {
                    ui { ui.status("Ahora aléjate 2 o 3 pasos (como cuando me hablas de lejos). Empiezo en $s…") }
                    SystemClock.sleep(1000)
                    if (cancelled) return
                }
            }
            var got = false
            for (attempt in 0 until 4) {
                if (cancelled) return
                ui { ui.phrase(i, PHRASES.size, PHRASES[i], far) }
                ui { ui.status(if (attempt == 0) "Te escucho… dilo con tu voz normal." else "Otra vez, porfa.") }
                val pcm = record() ?: run {
                    if (cancelled) return
                    ui { ui.status("No te oí. Dilo otra vez, un poco más fuerte.") }
                    SystemClock.sleep(1500)
                    null
                } ?: continue
                val s = Voiceprint.analyze(pcm)
                if (s == null) {
                    ui { ui.status("Fue muy cortito. Dilo completo, porfa.") }
                    SystemClock.sleep(1500)
                    continue
                }
                samples += s
                if (first == null) first = pcm
                ui { ui.status("¡Bien! ✔") }
                SystemClock.sleep(700)
                got = true
                break
            }
            if (!got) {
                ui { ui.finished(false, "No pude oírte bien. Revisa que el micrófono no esté tapado e inténtalo otra vez en un lugar sin ruido.") }
                return
            }
        }
        if (cancelled) return
        val profile = Voiceprint.encode(samples)
        val pitch = samples.mapNotNull { it.pitchHz.takeIf { hz -> !hz.isNaN() } }.sorted().let { it.getOrNull(it.size / 2) }
        val clip = first!!
        main.post {
            if (cancelled) return@post
            ui.status("Probando que tu celular deje usar el micrófono de Rika…")
            selfTest(clip) { result, heard ->
                if (cancelled) return@selfTest
                prefs.voiceProfile = profile
                prefs.voiceAdapt = ""
                val tone = pitch?.let { " Tu tono de voz: unos ${it.toInt()} Hz." } ?: ""
                when (result) {
                    Test.OK -> {
                        prefs.voiceLock = true
                        prefs.ownMicBroken = false
                        ui.finished(true, "¡Listo! Ya conozco tu voz y desde ahora solo te contesto a ti.$tone" +
                            (heard?.let { " (En la prueba entendí «$it».)" } ?: ""))
                    }
                    Test.NO_NETWORK -> {
                        prefs.voiceLock = true
                        prefs.ownMicBroken = false
                        ui.finished(true, "¡Listo! Ya conozco tu voz y desde ahora solo te contesto a ti.$tone " +
                            "No pude terminar la prueba porque no hay internet; si después no te contesto, avísame en la conversación.")
                    }
                    Test.FAILED -> {
                        prefs.voiceLock = false
                        prefs.ownMicBroken = true
                        ui.finished(false, "Guardé tu voz, pero tu celular no deja que Rika le pase su micrófono al " +
                            "reconocedor de voz (${heard ?: "sin respuesta"}), y eso se necesita para contestar solo a tu voz. " +
                            "Rika sigue contestando como siempre, a cualquier voz.")
                    }
                }
            }
        }
    }

    /** Graba una frase: espera a que hables y corta cuando terminas. Null si no hablaste. */
    @SuppressLint("MissingPermission")
    private fun record(): ShortArray? {
        val min = AudioRecord.getMinBufferSize(Mic.RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) return null
        val r = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION, Mic.RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, maxOf(min * 2, 32_000)
            )
        } catch (_: Exception) {
            return null
        }
        if (r.state != AudioRecord.STATE_INITIALIZED) {
            r.release()
            return null
        }
        Mic.find(ctx, prefs.micDevice)?.let { try { r.preferredDevice = it } catch (_: Exception) {} }
        try {
            r.startRecording()
        } catch (_: Exception) {
            r.release()
            return null
        }
        val frame = ShortArray(FRAME)
        val window = ShortArray(FRAME * 2)
        val ring = ArrayDeque<ShortArray>()
        val vad = Mic.Vad()
        var out: ShortArray? = null
        var buf = ShortArray(Mic.RATE * 4)
        var size = 0
        var recording = false
        val startAt = SystemClock.elapsedRealtime()
        var lastLevel = 0L
        try {
            while (!cancelled) {
                val n = try { r.read(frame, 0, FRAME) } catch (_: Exception) { -1 }
                if (n <= 0) {
                    SystemClock.sleep(20)
                    continue
                }
                var sum = 0.0
                for (i in 0 until n) sum += frame[i].toDouble() * frame[i]
                val rms = sqrt(sum / n) * prefs.micGain / 10.0
                System.arraycopy(window, n, window, 0, window.size - n)
                System.arraycopy(frame, 0, window, window.size - n, n)
                val loud = rms > vad.threshold()
                val ev = vad.feed(rms, loud && Mic.isVoiced(window), n * 1000 / Mic.RATE)
                val now = SystemClock.elapsedRealtime()
                if (now - lastLevel >= 80) {
                    lastLevel = now
                    val v = Mic.levelOf(rms)
                    main.post { ui.level(v) }
                }
                val copy = frame.copyOf(n)
                if (!recording) {
                    ring.addLast(copy)
                    while (ring.size > 25) ring.removeFirst() // 0,5 s antes
                    if (ev == Mic.Vad.Event.START) {
                        recording = true
                        for (f in ring) {
                            if (size + f.size > buf.size) buf = buf.copyOf(buf.size * 2)
                            System.arraycopy(f, 0, buf, size, f.size)
                            size += f.size
                        }
                        ring.clear()
                    } else if (now - startAt > 10_000) {
                        break // no hablaste
                    }
                } else {
                    if (size + n > buf.size) buf = buf.copyOf(buf.size * 2)
                    System.arraycopy(copy, 0, buf, size, n)
                    size += n
                    if (ev == Mic.Vad.Event.END || size >= Mic.RATE * 8) {
                        out = buf.copyOf(size)
                        break
                    }
                }
            }
        } finally {
            try { r.stop() } catch (_: Exception) {}
            r.release()
            main.post { ui.level(0f) }
        }
        return out
    }

    private enum class Test { OK, NO_NETWORK, FAILED }

    /**
     * Le pasa al reconocedor de voz una de tus frases por el "tubo" (como lo hara Rika al
     * escucharte) y revisa que la entienda. Hilo principal.
     */
    @SuppressLint("SwitchIntDef")
    private fun selfTest(pcm: ShortArray, done: (Test, String?) -> Unit) {
        if (!Mic.canBoost()) {
            done(Test.FAILED, "necesita Android 13 o más nuevo")
            return
        }
        var finished = false
        var busyRetried = false
        val pipes = ArrayList<ParcelFileDescriptor>() // lados de lectura (el de escritura lo cierra feed)
        fun finish(t: Test, detail: String?) {
            if (finished) return
            finished = true
            cleanupTester()
            pipes.forEach { try { it.close() } catch (_: Exception) {} }
            done(t, detail)
        }
        lateinit var attempt: () -> Unit
        attempt = {
            cleanupTester()
            val pipe = try { ParcelFileDescriptor.createPipe() } catch (e: Exception) { null }
            if (pipe == null) finish(Test.FAILED, "no se pudo crear el tubo") else {
                val (read, write) = pipe[0] to pipe[1]
                pipes += read
                val r = try { Ears.newRecognizer(ctx, prefs) } catch (e: Exception) { null }
                if (r == null) {
                    try { write.close() } catch (_: Exception) {}
                    finish(Test.FAILED, "no hay reconocedor de voz")
                } else {
                    tester = r
                    r.setRecognitionListener(object : RecognitionListener {
                        override fun onReadyForSpeech(params: Bundle?) {}
                        override fun onBeginningOfSpeech() {}
                        override fun onRmsChanged(rmsdB: Float) {}
                        override fun onBufferReceived(buffer: ByteArray?) {}
                        override fun onEndOfSpeech() {}
                        override fun onEvent(eventType: Int, params: Bundle?) {}
                        override fun onPartialResults(partialResults: Bundle?) {}
                        override fun onResults(results: Bundle?) {
                            val t = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                ?.firstOrNull { it.isNotBlank() }?.trim()
                            if (t != null) finish(Test.OK, t) else finish(Test.FAILED, "no entendió nada")
                        }

                        override fun onError(error: Int) {
                            when (error) {
                                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> if (!busyRetried) {
                                    busyRetried = true
                                    main.postDelayed({ if (!finished) attempt() }, 600)
                                    return
                                }
                                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
                                SpeechRecognizer.ERROR_SERVER -> {
                                    finish(Test.NO_NETWORK, null)
                                    return
                                }
                            }
                            finish(Test.FAILED, "error $error")
                        }
                    })
                    try {
                        r.startListening(Ears.recognizerIntent(ctx, prefs, read))
                    } catch (e: Exception) {
                        try { write.close() } catch (_: Exception) {}
                        finish(Test.FAILED, e.javaClass.simpleName)
                    }
                    if (!finished) feed(write, pcm)
                }
            }
        }
        attempt()
        main.postDelayed({ finish(Test.FAILED, "no contestó a tiempo") }, 12_000)
    }

    /** Escribe la frase (y un poco de silencio) en el tubo sin trabarse, y lo cierra. */
    private fun feed(write: ParcelFileDescriptor, pcm: ShortArray) {
        if (Build.VERSION.SDK_INT >= 30) {
            try { Os.fcntlInt(write.fileDescriptor, OsConstants.F_SETFL, OsConstants.O_NONBLOCK) } catch (_: Exception) {}
        }
        val all = pcm + ShortArray(Mic.RATE * 6 / 10)
        val bytes = ByteArray(all.size * 2)
        val gain = prefs.micGain / 10f
        Mic.amplify(all, all.size, gain, bytes)
        Thread({
            var off = 0
            val deadline = SystemClock.elapsedRealtime() + 8_000
            while (off < bytes.size && !cancelled && SystemClock.elapsedRealtime() < deadline) {
                val n = try {
                    Os.write(write.fileDescriptor, bytes, off, minOf(6_400, bytes.size - off))
                } catch (e: ErrnoException) {
                    if (e.errno == OsConstants.EAGAIN) 0 else -1
                } catch (_: Exception) {
                    -1
                }
                if (n < 0) break
                if (n == 0) SystemClock.sleep(20) else off += n
            }
            try { write.close() } catch (_: Exception) {}
        }, "rika-prueba").start()
    }

    private fun cleanupTester() {
        tester?.let {
            try { it.cancel() } catch (_: Exception) {}
            try { it.destroy() } catch (_: Exception) {}
        }
        tester = null
    }

    companion object {
        private const val FRAME = 320
        const val NEAR = 3

        val PHRASES = listOf(
            "Rika, ¿qué hora es?",
            "Rika, pon música en YouTube",
            "Rika, ¿cuánta batería tengo?",
            "Rika, ¿qué clima hace hoy?",
            "Rika, abre WhatsApp",
            "Rika, cuéntame un chiste",
        )
    }
}
