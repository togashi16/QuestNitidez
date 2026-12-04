package com.gaby.rika

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Process
import android.os.SystemClock
import kotlin.math.log10
import kotlin.math.sqrt

/**
 * Rika graba ella misma con el microfono normal del celular (sin el reconocedor de voz del
 * celular): detecta cuando empiezas a hablar y cuando terminas, y entrega cada frase como audio.
 * Todo pasa dentro del celular; que se hace con la frase lo decide [Ears].
 */
class Recorder(private val ctx: Context, private val deviceKey: String, private val events: Events) {

    interface Events {
        /** Empezaste a hablar (hilo del micro). */
        fun onSpeechStart()

        /** Terminaste una frase (hilo del micro). */
        fun onUtterance(u: Utterance)

        /** Nivel 0..1 para la barrita (unas 10 veces por segundo, hilo del micro). */
        fun onLevel(level: Float)
    }

    /**
     * Una frase: el audio (con un poquito de antes y despues), cuanto hablaste, que tanto sono a
     * voz y no a ruido, y si se corto por ser un sonido que no paraba ([long]: tele o musica).
     */
    class Utterance(val pcm: ShortArray, val speechMs: Int, val voicedRatio: Float, val long: Boolean)

    private class Utt {
        var pcm = ShortArray(RATE)
        var size = 0
        var speechMs = 0
        var loud = 0
        var voiced = 0
        var preroll = 0

        fun append(f: ShortArray, n: Int) {
            if (size + n > MAX_UTT) return
            if (size + n > pcm.size) pcm = pcm.copyOf(minOf(MAX_UTT, maxOf(size + n, pcm.size * 2)))
            System.arraycopy(f, 0, pcm, size, n)
            size += n
        }
    }

    private var rec: AudioRecord? = null
    private var thread: Thread? = null
    @Volatile private var running = false

    val isRunning get() = running

    @SuppressLint("MissingPermission") // el servicio solo arranca con el permiso de microfono
    fun start(): Boolean {
        if (running) return true
        val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) return false
        val r = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, maxOf(min * 2, 32_000)
            )
        } catch (_: Exception) {
            return false
        }
        if (r.state != AudioRecord.STATE_INITIALIZED) {
            r.release()
            return false
        }
        Mic.find(ctx, deviceKey)?.let { try { r.preferredDevice = it } catch (_: Exception) {} }
        try {
            r.startRecording()
        } catch (_: Exception) {
            r.release()
            return false
        }
        if (r.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
            r.release()
            return false
        }
        rec = r
        running = true
        thread = Thread({ loop(r) }, "rika-mic").also { it.start() }
        return true
    }

    fun stop() {
        running = false
        try { thread?.join(600) } catch (_: InterruptedException) {}
        thread = null
        rec?.let {
            try { it.stop() } catch (_: Exception) {}
            it.release()
        }
        rec = null
    }

    private fun loop(r: AudioRecord) {
        try { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) } catch (_: Exception) {}
        val frame = ShortArray(FRAME)
        val window = ShortArray(FRAME * 2) // los ultimos 40 ms, para saber si tiene tono de voz
        val vad = Vad()
        val ring = ArrayDeque<ShortArray>() // lo ultimo que oyo, para no cortar el inicio de la frase
        var cur: Utt? = null
        var lastLevelAt = 0L
        var fails = 0
        while (running) {
            val n = try { r.read(frame, 0, FRAME) } catch (_: Exception) { -1 }
            if (n <= 0) {
                if (++fails > 100) break // el micro dejo de dar audio (otra app se lo llevo)
                SystemClock.sleep(20)
                continue
            }
            fails = 0
            val rms = rmsOf(frame, n)
            System.arraycopy(window, n, window, 0, window.size - n)
            System.arraycopy(frame, 0, window, window.size - n, n)
            val loud = rms > vad.threshold()
            val voiced = loud && isVoiced(window)
            val ms = n * 1000 / RATE
            val ev = vad.feed(rms, voiced, ms)
            val copy = frame.copyOf(n)
            val u = cur
            if (u != null) {
                u.append(copy, n)
                if (vad.speaking) u.speechMs += ms
                if (loud) u.loud++
                if (voiced) u.voiced++
            } else {
                ring.addLast(copy)
                while (ring.size > PREROLL_FRAMES) ring.removeFirst()
            }
            if (ev == Vad.Event.START && cur == null) {
                val nu = Utt()
                for (f in ring) nu.append(f, f.size)
                nu.speechMs = vad.loudMs
                nu.loud = vad.loudMs / 20
                nu.voiced = vad.voicedMs / 20
                nu.preroll = nu.size
                ring.clear()
                cur = nu
                events.onSpeechStart()
            } else if ((ev == Vad.Event.END || ev == Vad.Event.LONG) && u != null) {
                cur = null
                val ratio = if (u.loud > 0) u.voiced.toFloat() / u.loud else 0f
                events.onUtterance(Utterance(trimmed(u), u.speechMs, ratio, long = ev == Vad.Event.LONG))
            }
            val now = SystemClock.elapsedRealtime()
            if (now - lastLevelAt >= 100) {
                lastLevelAt = now
                events.onLevel(levelOf(rms))
            }
        }
        running = false
        events.onLevel(0f)
    }

    /** Sin el silencio de antes y de despues (menos que subir: contesta antes). */
    private fun trimmed(u: Utt): ShortArray {
        val from = (u.preroll - RATE * 4 / 10).coerceIn(0, u.size)
        val to = (u.size - RATE * (END_MS - 250) / 1000).coerceIn(from, u.size)
        return u.pcm.copyOfRange(from, if (to - from >= RATE / 4) to else u.size)
    }

    /**
     * Detector de voz: compara con el ruido de fondo (que va aprendiendo) y pide que suene a voz
     * (con tono), asi los golpes, aplausos o portazos no cuentan.
     */
    class Vad {
        enum class Event { START, END, LONG }

        var speaking = false
            private set
        var loudMs = 0
            private set
        var voicedMs = 0
            private set
        private var floor = 60.0
        private var quietMs = 0
        private var speechMs = 0
        private var peak = 0.0

        fun threshold() = maxOf(floor * 3.0, MIN_THRESHOLD)

        fun feed(rms: Double, voiced: Boolean, ms: Int): Event? {
            val loud = rms > threshold()
            if (speaking) {
                // Que tan fuerte vienes hablando (baja despacito si hablas mas bajo).
                peak = if (voiced && rms > peak) rms else peak * PEAK_DECAY
            }
            // Mientras hablas, lo que quede muy por debajo de tu voz (la tele, ruido) ya cuenta como
            // silencio: asi Rika contesta en cuanto TU dejas de hablar.
            if (loud && (!speaking || rms >= peak * YOUR_VOICE)) {
                loudMs += ms
                if (voiced) voicedMs += ms
                quietMs = 0
                floor = floor * 0.999 + rms * 0.001
                if (speaking) {
                    speechMs += ms
                    // Sonido fuerte que no para (tele, musica, licuadora): se corta y se reaprende el fondo.
                    if (speechMs > MAX_SPEECH_MS) {
                        speaking = false
                        floor = rms
                        loudMs = 0
                        voicedMs = 0
                        speechMs = 0
                        return Event.LONG
                    }
                } else if (loudMs >= START_MS && voicedMs >= VOICED_MS) {
                    speaking = true
                    speechMs = loudMs
                    peak = rms
                    return Event.START
                }
            } else {
                quietMs += ms
                floor = if (loud) floor * 0.999 + rms * 0.001
                else if (rms < floor) floor * 0.9 + rms * 0.1 else floor * 0.99 + rms * 0.01
                floor = floor.coerceAtLeast(15.0)
                if (!speaking && quietMs >= 100) {
                    loudMs = 0
                    voicedMs = 0
                }
                if (speaking && quietMs >= END_MS) {
                    speaking = false
                    loudMs = 0
                    voicedMs = 0
                    speechMs = 0
                    return Event.END
                }
            }
            return null
        }
    }

    companion object {
        const val RATE = 16_000
        private const val FRAME = 320            // 20 ms
        private const val PREROLL_FRAMES = 40    // 0,8 s antes de que empieces a hablar
        private const val MAX_UTT = RATE * 16    // una frase de hasta 16 s
        private const val MIN_THRESHOLD = 150.0
        private const val START_MS = 200
        private const val VOICED_MS = 60
        const val END_MS = 550                   // silencio para saber que terminaste
        private const val YOUR_VOICE = 0.25      // -12 dB: mas bajo que eso ya no es tu voz
        private const val PEAK_DECAY = 0.998     // por cada 20 ms
        const val MAX_SPEECH_MS = 12_000

        fun rmsOf(x: ShortArray, n: Int): Double {
            var sum = 0.0
            for (i in 0 until n) sum += x[i].toDouble() * x[i]
            return if (n == 0) 0.0 else sqrt(sum / n)
        }

        /**
         * ¿Suena a voz (tiene tono, entre 70 y 400 Hz)? Autocorrelacion sobre la señal a la mitad
         * de muestras (8 kHz) para que sea barato.
         */
        fun isVoiced(w: ShortArray): Boolean {
            val m = w.size / 2
            val x = DoubleArray(m) { (w[2 * it].toDouble() + w[2 * it + 1]) / 2 }
            val minLag = 20  // 400 Hz a 8 kHz
            val maxLag = 114 // 70 Hz
            val len = m - maxLag
            if (len <= 40) return false
            var ea = 0.0
            for (i in 0 until len) ea += x[i] * x[i]
            if (ea <= 0) return false
            // Se busca el pico despues de la primera bajada (si no, un zumbido grave parece voz).
            var dipped = false
            for (lag in minLag..maxLag) {
                var dot = 0.0
                var eb = 0.0
                for (i in 0 until len) {
                    val b = x[i + lag]
                    dot += x[i] * b
                    eb += b * b
                }
                val r = dot / (sqrt(ea * eb) + 1e-9)
                if (!dipped) {
                    if (r < 0.2) dipped = true
                } else if (r > 0.5) {
                    return true
                }
            }
            return false
        }

        /** 0..1 para la barrita de nivel (de -60 dB a 0 dB). */
        fun levelOf(rms: Double): Float {
            if (rms <= 1) return 0f
            val db = 20 * log10(rms / 32768.0)
            return ((db + 60) / 60).toFloat().coerceIn(0f, 1f)
        }
    }
}
