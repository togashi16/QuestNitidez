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
            selfTest(clip) { r ->
                if (cancelled) return@selfTest
                prefs.voiceProfile = profile
                prefs.voiceAdapt = ""
                val tone = pitch?.let { " Tu tono de voz: unos ${it.toInt()} Hz." } ?: ""
                val ready = "¡Listo! Ya conozco tu voz y desde ahora solo te contesto a ti.$tone"
                val download = if (r.downloading && r.via != Prefs.PIPE_ON_DEVICE) {
                    " Además le pedí a tu celular que descargue el español para reconocer la voz sin internet; " +
                        "si lo descarga (tarda unos minutos, mejor con Wi-Fi), vuelve a entrenar y lo pruebo."
                } else ""
                when (r.test) {
                    Test.OK -> {
                        prefs.pipeRecognizer = r.via
                        prefs.voiceLock = true
                        prefs.ownMicBroken = false
                        val msg = if (r.via == Prefs.PIPE_GEMINI) {
                            "$ready El reconocedor de voz de tu celular no acepta el micrófono de Rika, así que tus frases " +
                                "las pasa a texto Gemini con tu llave (solo las que tienen tu voz; las de otros ni se mandan). " +
                                "Cada frase tuya usa una consulta de tu cuota de Gemini." +
                                (r.heard?.let { " (En la prueba entendió «$it».)" } ?: "")
                        } else {
                            "$ready (En la prueba, ${r.label} entendió «${r.heard}».)"
                        }
                        ui.finished(true, msg + download)
                    }
                    Test.NO_NETWORK -> {
                        prefs.voiceLock = false
                        ui.finished(false, "Guardé tu voz, pero la prueba necesita internet y no hay conexión. " +
                            "Conéctate y toca «Entrenar mi voz» otra vez. Mientras, Rika contesta a cualquier voz.$download")
                    }
                    Test.FAILED -> {
                        prefs.voiceLock = false
                        prefs.ownMicBroken = true
                        val fix = if (prefs.geminiKey.isBlank()) {
                            " Pon tu llave de Gemini en la app y vuelve a entrenar: así Gemini puede pasar tu voz a texto."
                        } else ""
                        ui.finished(false, "Guardé tu voz, pero ningún reconocedor de voz de tu celular aceptó el micrófono " +
                            "de Rika (${r.heard ?: "sin respuesta"}), y eso se necesita para contestar solo a tu voz.$fix " +
                            "Rika sigue contestando como siempre, a cualquier voz.$download")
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

    /** Resultado de la prueba: quien paso tu voz a texto ([via], ver [Prefs.pipeRecognizer]) y que entendio. */
    private class Outcome(
        val test: Test,
        val heard: String?,
        val via: String = "",
        val label: String = "",
        val downloading: Boolean = false,
    )

    /** Un reconocedor para probar ([key] como en [Prefs.pipeRecognizer]). */
    private class Candidate(val key: String, val label: String)

    private fun candidates(): List<Candidate> {
        val out = ArrayList<Candidate>()
        if (Build.VERSION.SDK_INT >= 33 && try { SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx) } catch (_: Exception) { false }) {
            out += Candidate(Prefs.PIPE_ON_DEVICE, "el reconocedor sin internet")
        }
        val services = Ears.recognitionServices(ctx)
        services.forEach { (key, name) -> out += Candidate(key, name) }
        if (services.isEmpty()) out += Candidate("", "el reconocedor del celular")
        return out
    }

    /**
     * Le pasa a cada reconocedor de voz del celular una de tus frases por el "tubo" (como lo hara
     * Rika al escucharte) y se queda con el primero que la entienda. Si ninguno, prueba Gemini.
     * Hilo principal.
     */
    private fun selfTest(pcm: ShortArray, done: (Outcome) -> Unit) {
        if (!Mic.canBoost()) {
            done(Outcome(Test.FAILED, "necesita Android 13 o más nuevo"))
            return
        }
        val list = candidates()
        var next = 0
        var network = false
        var downloading = false
        val heardWrong = ArrayList<String>()
        lateinit var step: () -> Unit
        step = {
            if (!cancelled) {
                if (next >= list.size) {
                    tryGemini(pcm, network, downloading, heardWrong, done)
                } else {
                    val c = list[next++]
                    ui.status("Probando cómo pasarle tu voz al reconocedor (${next} de ${list.size}: ${c.label})… no hables un momento.")
                    testOne(c, pcm) { t, heard, download ->
                        if (download) downloading = true
                        when (t) {
                            Test.OK -> done(Outcome(Test.OK, heard, c.key, c.label, downloading))
                            Test.NO_NETWORK -> { network = true; step() }
                            Test.FAILED -> {
                                heard?.let { heardWrong += it }
                                step()
                            }
                        }
                    }
                }
            }
        }
        step()
    }

    /** Ningun reconocedor acepto el micro de Rika: ¿Gemini puede pasar tu frase a texto? */
    private fun tryGemini(pcm: ShortArray, network: Boolean, downloading: Boolean, wrong: List<String>, done: (Outcome) -> Unit) {
        val why = wrong.firstOrNull()?.let { "entendían otra cosa, como «$it»" } ?: "no entendieron nada"
        if (prefs.geminiKey.isBlank()) {
            done(Outcome(if (network) Test.NO_NETWORK else Test.FAILED, why, downloading = downloading))
            return
        }
        ui.status("Tu celular no deja que su reconocedor use el micrófono de Rika. Probando con Gemini…")
        val gain = prefs.micGain / 10f
        Thread({
            val r = try {
                CloudEars.transcribe(prefs, pcm, gain)
            } catch (e: Exception) {
                CloudEars.Result.Failed(e.javaClass.simpleName, network = true, fatal = false)
            }
            main.post {
                if (cancelled) return@post
                when (r) {
                    is CloudEars.Result.Text -> if (r.text.isNotBlank()) {
                        done(Outcome(Test.OK, r.text, Prefs.PIPE_GEMINI, "Gemini", downloading))
                    } else {
                        done(Outcome(Test.FAILED, "$why, y Gemini tampoco entendió la grabación", downloading = downloading))
                    }
                    is CloudEars.Result.Failed -> done(
                        if (r.network) Outcome(Test.NO_NETWORK, r.why, downloading = downloading)
                        else Outcome(Test.FAILED, "$why; Gemini: ${r.why}", downloading = downloading)
                    )
                }
            }
        }, "rika-prueba-gemini").start()
    }

    /**
     * Prueba un reconocedor: [done] da OK con lo que entendio, NO_NETWORK, o FAILED (con lo que
     * entendio si fue otra cosa: oyo el micro normal y no el de Rika); y si empezo a bajar el idioma.
     */
    @SuppressLint("SwitchIntDef")
    private fun testOne(c: Candidate, pcm: ShortArray, done: (Test, String?, Boolean) -> Unit) {
        var finished = false
        var busyRetried = false
        var download = false
        val pipes = ArrayList<ParcelFileDescriptor>() // lados de lectura (el de escritura lo cierra feed)
        var timeout: Runnable? = null
        fun finish(t: Test, heard: String?) {
            if (finished) return
            finished = true
            timeout?.let { main.removeCallbacks(it) }
            cleanupTester()
            pipes.forEach { try { it.close() } catch (_: Exception) {} }
            if (!cancelled) done(t, heard, download)
        }
        lateinit var attempt: () -> Unit
        attempt = {
            cleanupTester()
            val pipe = try { ParcelFileDescriptor.createPipe() } catch (e: Exception) { null }
            if (pipe == null) finish(Test.FAILED, null) else {
                val (read, write) = pipe[0] to pipe[1]
                pipes += read
                val r = try { Ears.createRecognizer(ctx, c.key) } catch (e: Exception) { null }
                if (r == null) {
                    try { write.close() } catch (_: Exception) {}
                    finish(Test.FAILED, null)
                } else {
                    tester = r
                    val intent = Ears.recognizerIntent(ctx, prefs, read)
                    r.setRecognitionListener(object : RecognitionListener {
                        override fun onReadyForSpeech(params: Bundle?) {}
                        override fun onBeginningOfSpeech() {}
                        override fun onRmsChanged(rmsdB: Float) {}
                        override fun onBufferReceived(buffer: ByteArray?) {}
                        override fun onEndOfSpeech() {}
                        override fun onEvent(eventType: Int, params: Bundle?) {}
                        override fun onPartialResults(partialResults: Bundle?) {}
                        override fun onResults(results: Bundle?) {
                            val all = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                ?.map { it.trim() }?.filter { it.isNotBlank() }.orEmpty()
                            val good = all.firstOrNull { heardPhrase(PHRASES[0], it) }
                            // Si entendio otra cosa, oyo el microfono normal y no tu frase: no sirve.
                            if (good != null) finish(Test.OK, good) else finish(Test.FAILED, all.firstOrNull())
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
                                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
                                    if (c.key == Prefs.PIPE_ON_DEVICE && Build.VERSION.SDK_INT >= 33) {
                                        // Falta bajar el español para reconocer sin internet: se pide de una vez.
                                        try {
                                            r.triggerModelDownload(intent)
                                            download = true
                                        } catch (_: Exception) {
                                        }
                                    }
                            }
                            finish(Test.FAILED, null)
                        }
                    })
                    try {
                        r.startListening(intent)
                    } catch (e: Exception) {
                        try { write.close() } catch (_: Exception) {}
                        finish(Test.FAILED, null)
                    }
                    if (!finished) feed(write, pcm)
                }
            }
        }
        timeout = Runnable { finish(Test.FAILED, null) }.also { main.postDelayed(it, TEST_MS) }
        attempt()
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
        private const val TEST_MS = 9_000L

        /**
         * ¿El reconocedor entendio la frase que se le paso? Al menos la mitad de sus palabras y una
         * que no sea cortita (asi «que es» dicho por la tele no cuenta). «Mia» vale en cualquier forma.
         */
        fun heardPhrase(expected: String, heard: String): Boolean {
            val want = Wake.norm(expected).split(" ").filter { it.isNotEmpty() }.toSet()
            if (want.isEmpty()) return false
            val got = Wake.norm(heard).split(" ").filter { it.isNotEmpty() }
            val hits = want.filter { w -> got.any { it == w || (Wake.isName(w) && Wake.isName(it)) } }
            return hits.size * 2 >= want.size && hits.any { it.length >= 4 }
        }

        val PHRASES = listOf(
            "Mia, ¿qué hora es?",
            "Mia, pon música en YouTube",
            "Mia, ¿cuánta batería tengo?",
            "Mia, ¿qué clima hace hoy?",
            "Mia, abre WhatsApp",
            "Mia, cuéntame un chiste",
        )
    }
}
