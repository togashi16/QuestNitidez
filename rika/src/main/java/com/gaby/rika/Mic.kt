package com.gaby.rika

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.Process
import android.os.SystemClock
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.IOException
import java.util.concurrent.Executors
import kotlin.math.log10
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * El microfono propio de Rika (Android 13+): graba ella misma con el micro que elegiste, sube el
 * volumen de tu voz si se lo pediste y detecta cuando hablas (y cuando dejas de hablar).
 *
 * Cada frase se le pasa al reconocedor de Google por un "tubo" (solo mientras hablas: el ruido y
 * el silencio no se mandan) y se guarda para sacar la huella de la voz ([Voiceprint]).
 */
class Mic(
    private val ctx: Context,
    prefs: Prefs,
    private val events: Events,
    private val analyzeVoice: Boolean,
    private val keepAudio: Boolean = false,
) {

    interface Events {
        /** Empezaste a hablar (lo llama el hilo del micro). */
        fun onSpeechStart(id: Int)

        /** Datos de una frase: al terminar ([Utterance.ended]) o cuando se piden con [snapshot]. */
        fun onUtterance(u: Utterance)
    }

    /**
     * Una frase: cuanto hablaste, que tanto sono a voz (y no a ruido) y su huella. Con [keepAudio],
     * al terminar trae tambien el audio ([pcm], sin amplificar) para pasarlo a texto con Gemini.
     */
    class Utterance(
        val id: Int,
        val speechMs: Int,
        val voicedRatio: Float,
        val voice: Voiceprint.Sample?,
        val ended: Boolean,
        val pcm: ShortArray? = null,
    )

    /** Cuanto audio se llevo el reconocedor y cuanto se quedo sin leer. */
    class PipeStats(val written: Long, val unread: Long)

    private class Utt(val id: Int) {
        var pcm = ShortArray(RATE)
        var size = 0
        var speechMs = 0
        var loud = 0
        var voiced = 0
        var endedAt = 0L
        var preroll = 0   // muestras de antes de que se detectara tu voz
        var heard = false // ya paso por el tubo (no se le vuelve a pasar al reconocedor)

        fun append(f: ShortArray, n: Int) {
            if (size + n > MAX_UTT) return
            if (size + n > pcm.size) pcm = pcm.copyOf(minOf(MAX_UTT, maxOf(size + n, pcm.size * 2)))
            System.arraycopy(f, 0, pcm, size, n)
            size += n
        }
    }

    /** Lo que se sube el volumen de tu voz (la sensibilidad). */
    val gain = prefs.micGain / 10f
    private val deviceKey = prefs.micDevice
    private val lock = Any()
    private var rec: AudioRecord? = null
    private var thread: Thread? = null
    @Volatile private var running = false
    private var lastLevelAt = 0L

    // Todo esto, con lock
    private var seq = 0
    private val ring = ArrayDeque<ShortArray>()     // lo ultimo que oyo (para no cortar el inicio de la frase)
    private var current: Utt? = null                // la frase que estas diciendo
    private var pending: Utt? = null                // una frase que termino sin que nadie la oyera aun
    private var write: ParcelFileDescriptor? = null // el lado del tubo donde escribe Rika
    private var bound: Utt? = null                  // la frase que va por el tubo
    private val backlog = ArrayDeque<ByteArray>()   // lo que el reconocedor aun no lee
    private var headOffset = 0
    private var written = 0L
    private var closeWhenDrained = false
    private var drainDeadline = 0L
    private var lastUnread = 0L

    val isRunning get() = running

    @SuppressLint("MissingPermission")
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
        find(ctx, deviceKey)?.let { try { r.preferredDevice = it } catch (_: Exception) {} }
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
        synchronized(lock) {
            closeWriteLocked()
            bound = null
            ring.clear()
            current = null
            pending = null
        }
        RikaState.setLevel(0f)
    }

    /**
     * Abre un tubo para el reconocedor con la frase que estas diciendo (o la que acaba de
     * terminar y nadie oyo). Devuelve el lado que lee el reconocedor y el numero de frase
     * (-1 si no hay ninguna).
     */
    fun openPipe(): Pair<ParcelFileDescriptor, Int>? {
        val pipe = try { ParcelFileDescriptor.createPipe() } catch (_: IOException) { return null }
        val (read, w) = pipe[0] to pipe[1]
        // Sin bloquear: si el reconocedor no lee, el audio espera en [backlog] y el micro sigue.
        if (Build.VERSION.SDK_INT >= 30) {
            try { Os.fcntlInt(w.fileDescriptor, OsConstants.F_SETFL, OsConstants.O_NONBLOCK) } catch (_: Exception) {}
        }
        val now = SystemClock.elapsedRealtime()
        val id = synchronized(lock) {
            closeWriteLocked()
            write = w
            written = 0
            lastUnread = 0
            pending?.let { if (now - it.endedAt > PENDING_MAX_MS || it.heard) pending = null }
            val u = pending ?: current?.takeIf { !it.heard }
            bound = u
            if (u != null) {
                u.heard = true
                enqueueLocked(u.pcm, u.size)
                if (u === pending) {
                    pending = null
                    closeWhenDrained = true
                    drainDeadline = now + DRAIN_MS + u.size * 1000L / RATE
                }
            }
            flushLocked(now)
            u?.id ?: -1
        }
        return read to id
    }

    /**
     * Cierra el tubo. Con [keep], si la frase ya habia terminado se guarda para volver a
     * intentarlo (p. ej. si el reconocedor estaba ocupado).
     */
    fun closePipe(keep: Boolean = false): PipeStats = synchronized(lock) {
        val unread = if (write != null) backlogBytesLocked() else lastUnread
        val st = PipeStats(written, unread)
        val b = bound
        if (keep && b != null) {
            b.heard = false // se vuelve a intentar con la misma frase
            if (b.endedAt > 0 && pending == null) pending = b
        }
        closeWriteLocked()
        bound = null
        st
    }

    /** ¿Hay una frase (en curso o recien terminada) esperando que la oigan? */
    fun hasSpeech(): Boolean = synchronized(lock) {
        current?.heard == false || pending?.let { !it.heard && SystemClock.elapsedRealtime() - it.endedAt <= PENDING_MAX_MS } == true
    }

    /** Pide la huella de la frase [id] tal como va (si aun no termina). */
    fun snapshot(id: Int) {
        val copy = synchronized(lock) {
            val u = listOfNotNull(current, pending, bound).firstOrNull { it.id == id } ?: return
            Utt(u.id).also { c ->
                c.pcm = u.pcm.copyOf(u.size); c.size = u.size
                c.speechMs = u.speechMs; c.loud = u.loud; c.voiced = u.voiced
            }
        }
        analyzer.execute { events.onUtterance(summary(copy, ended = false)) }
    }

    private fun summary(u: Utt, ended: Boolean): Utterance {
        val voice = if (analyzeVoice) try { Voiceprint.analyze(u.pcm, u.size) } catch (_: Exception) { null } else null
        val ratio = if (u.loud > 0) u.voiced.toFloat() / u.loud else 0f
        val audio = if (keepAudio && ended) trimmed(u) else null
        return Utterance(u.id, u.speechMs, ratio, voice, ended, audio)
    }

    /**
     * Para Gemini: sin el silencio de antes y de despues (menos que subir, contesta antes).
     * Deja 0,4 s antes de que se detectara tu voz y 0,25 s despues de que terminaste.
     */
    private fun trimmed(u: Utt): ShortArray {
        val from = (u.preroll - RATE * 4 / 10).coerceIn(0, u.size)
        val to = (u.size - RATE * (END_MS - 250) / 1000).coerceIn(from, u.size)
        return u.pcm.copyOfRange(from, if (to - from >= RATE / 4) to else u.size)
    }

    private fun closeWriteLocked() {
        write?.let { try { it.close() } catch (_: Exception) {} }
        write = null
        backlog.clear()
        headOffset = 0
        closeWhenDrained = false
    }

    private fun backlogBytesLocked(): Long = backlog.sumOf { it.size.toLong() } - headOffset

    private fun enqueueLocked(pcm: ShortArray, n: Int) {
        var i = 0
        while (i < n) {
            val len = minOf(CHUNK, n - i)
            val part = pcm.copyOfRange(i, i + len)
            val out = ByteArray(len * 2)
            amplify(part, len, gain, out)
            backlog.addLast(out)
            i += len
        }
    }

    /** Escribe en el tubo lo que quepa; si la frase ya termino y todo se leyo, cierra el tubo. */
    private fun flushLocked(now: Long) {
        val w = write ?: return
        while (backlog.isNotEmpty()) {
            val b = backlog.first()
            val n = try {
                Os.write(w.fileDescriptor, b, headOffset, b.size - headOffset)
            } catch (e: ErrnoException) {
                if (e.errno == OsConstants.EAGAIN) 0 else -1 // -1: el reconocedor ya cerro su lado
            } catch (_: Exception) {
                -1
            }
            if (n < 0) {
                backlog.clear()
                headOffset = 0
                break
            }
            if (n == 0) break
            written += n
            headOffset += n
            if (headOffset >= b.size) {
                backlog.removeFirst()
                headOffset = 0
            }
        }
        if (closeWhenDrained && (backlog.isEmpty() || now >= drainDeadline)) {
            // Fin del audio: asi el reconocedor sabe que ya terminaste y da su resultado.
            lastUnread = backlogBytesLocked()
            try { w.close() } catch (_: Exception) {}
            write = null
            backlog.clear()
            headOffset = 0
            closeWhenDrained = false
        }
    }

    private fun loop(r: AudioRecord) {
        try { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) } catch (_: Exception) {}
        val frame = ShortArray(FRAME)
        val window = ShortArray(FRAME * 2) // los ultimos 40 ms, para saber si tiene tono de voz
        val vad = Vad()
        while (running) {
            val n = try { r.read(frame, 0, FRAME) } catch (_: Exception) { -1 }
            if (n <= 0) {
                SystemClock.sleep(20)
                continue
            }
            val out = ByteArray(n * 2)
            val rms = amplify(frame, n, gain, out)
            System.arraycopy(window, n, window, 0, window.size - n)
            System.arraycopy(frame, 0, window, window.size - n, n)
            val loud = rms > vad.threshold()
            val voiced = loud && isVoiced(window)
            val ms = n * 1000 / RATE
            val ev = vad.feed(rms, voiced, ms)
            val now = SystemClock.elapsedRealtime()
            var started = -1
            var ended: Utt? = null
            synchronized(lock) {
                val copy = frame.copyOf(n)
                val cur = current
                if (cur != null) {
                    cur.append(copy, n)
                    if (vad.speaking) cur.speechMs += ms
                    if (loud) cur.loud++
                    if (voiced) cur.voiced++
                    if (write != null && bound === cur && !closeWhenDrained) backlog.addLast(out)
                } else {
                    ring.addLast(copy)
                    while (ring.size > PREROLL_FRAMES) ring.removeFirst()
                }
                if (ev == Vad.Event.START && current == null) {
                    val u = Utt(++seq)
                    for (f in ring) {
                        u.append(f, f.size)
                    }
                    u.speechMs = vad.loudMs
                    u.loud = vad.loudMs / 20
                    u.voiced = vad.voicedMs / 20
                    u.preroll = u.size
                    ring.clear()
                    current = u
                    started = u.id
                }
                if (ev == Vad.Event.END) {
                    val u = current
                    if (u != null) {
                        current = null
                        u.endedAt = now
                        ended = u
                        if (write != null && bound === u) {
                            closeWhenDrained = true
                            drainDeadline = now + DRAIN_MS
                        } else {
                            pending = u // nadie la estaba oyendo: se guarda un ratito
                        }
                    }
                }
                flushLocked(now)
            }
            if (now - lastLevelAt >= 100) {
                lastLevelAt = now
                RikaState.setLevel(levelOf(rms))
            }
            if (started >= 0) events.onSpeechStart(started)
            ended?.let { u -> analyzer.execute { events.onUtterance(summary(u, ended = true)) } }
        }
    }

    /**
     * Detector de voz: compara con el ruido de fondo (que va aprendiendo) y pide que suene a voz
     * (con tono), asi los golpes, aplausos o portazos no cuentan.
     */
    class Vad {
        enum class Event { START, END }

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
            // Mientras hablas, lo que quede muy por debajo de tu voz (la tele, ruido) ya cuenta como silencio:
            // asi Rika contesta en cuanto TU dejas de hablar.
            if (loud && (!speaking || rms >= peak * YOUR_VOICE)) {
                loudMs += ms
                if (voiced) voicedMs += ms
                quietMs = 0
                floor = floor * 0.999 + rms * 0.001
                if (speaking) {
                    speechMs += ms
                    // Ruido fuerte que no para (tele, licuadora): se reaprende el fondo.
                    if (speechMs > MAX_SPEECH_MS) {
                        speaking = false
                        floor = rms
                        loudMs = 0
                        voicedMs = 0
                        speechMs = 0
                        return Event.END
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
        private const val KNEE = 0.6
        private const val CHUNK = 3_200          // 0,2 s
        private const val MAX_UTT = RATE * 16    // una frase de hasta 16 s
        private const val DRAIN_MS = 2_500L      // si el reconocedor no lee, se corta igual
        private const val PENDING_MAX_MS = 4_000L
        private const val MIN_THRESHOLD = 150.0
        private const val START_MS = 200
        private const val VOICED_MS = 60
        const val END_MS = 600                   // silencio para saber que terminaste
        private const val YOUR_VOICE = 0.25      // -12 dB: mas bajo que eso ya no es tu voz
        private const val PEAK_DECAY = 0.998     // por cada 20 ms
        private const val MAX_SPEECH_MS = 15_000

        /** Hilo para sacar la huella de voz sin trabar el micro. */
        private val analyzer = Executors.newSingleThreadExecutor { r -> Thread(r, "rika-voz").apply { isDaemon = true } }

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

        /** Android 13+ deja pasarle al reconocedor un audio propio. */
        fun canBoost() = Build.VERSION.SDK_INT >= 33

        /**
         * Sube el volumen [gain] veces con un limitador suave (sin que truene) y lo escribe en
         * [out] como PCM 16 bits. Devuelve el nivel (RMS) del resultado.
         */
        fun amplify(input: ShortArray, n: Int, gain: Float, out: ByteArray): Double {
            var sum = 0.0
            for (i in 0 until n) {
                var x = input[i] / 32768.0 * gain
                val a = kotlin.math.abs(x)
                if (a > KNEE) {
                    val y = KNEE + (1 - KNEE) * tanh((a - KNEE) / (1 - KNEE))
                    x = if (x < 0) -y else y
                }
                val v = (x * 32767).toInt().coerceIn(-32768, 32767)
                out[2 * i] = (v and 0xFF).toByte()
                out[2 * i + 1] = ((v shr 8) and 0xFF).toByte()
                sum += v.toDouble() * v
            }
            return if (n == 0) 0.0 else sqrt(sum / n)
        }

        /** 0..1 para la barrita de nivel (de -60 dB a 0 dB). */
        fun levelOf(rms: Double): Float {
            if (rms <= 1) return 0f
            val db = 20 * log10(rms / 32768.0)
            return ((db + 60) / 60).toFloat().coerceIn(0f, 1f)
        }

        // ---------------- Elegir microfono ----------------

        data class Choice(val key: String, val name: String, val bluetooth: Boolean)

        private const val TYPE_BLE_HEADSET = 26 // AudioDeviceInfo.TYPE_BLE_HEADSET (Android 12)

        private val usable = setOf(
            AudioDeviceInfo.TYPE_BUILTIN_MIC, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_LINE_DIGITAL, TYPE_BLE_HEADSET,
        )

        fun key(d: AudioDeviceInfo) = "${d.type}|${d.productName}|${address(d)}"

        private fun address(d: AudioDeviceInfo): String = if (Build.VERSION.SDK_INT >= 28) d.address.orEmpty() else ""

        fun isBluetooth(type: Int) = type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || type == TYPE_BLE_HEADSET

        private fun inputs(ctx: Context): List<AudioDeviceInfo> = try {
            ctx.getSystemService(AudioManager::class.java)
                .getDevices(AudioManager.GET_DEVICES_INPUTS)
                .filter { it.type in usable }
        } catch (_: Exception) {
            emptyList()
        }

        /** Microfonos conectados, para elegir en la app. */
        fun choices(ctx: Context): List<Choice> =
            inputs(ctx).map { Choice(key(it), describe(it), isBluetooth(it.type)) }.distinctBy { it.key }

        /** El microfono guardado, si sigue conectado. */
        fun find(ctx: Context, key: String): AudioDeviceInfo? {
            if (key.isBlank()) return null
            val list = inputs(ctx)
            list.firstOrNull { key(it) == key }?.let { return it }
            // Al reconectar puede cambiar la direccion: se busca por tipo y nombre.
            val parts = key.split("|")
            return list.firstOrNull { "${it.type}" == parts.getOrNull(0) && "${it.productName}" == parts.getOrNull(1) }
        }

        fun typeOf(key: String): Int = key.substringBefore('|').toIntOrNull() ?: -1

        @SuppressLint("SwitchIntDef")
        fun describe(d: AudioDeviceInfo): String {
            val name = d.productName?.toString()?.trim().orEmpty()
            return when (d.type) {
                AudioDeviceInfo.TYPE_BUILTIN_MIC -> when (address(d).lowercase()) {
                    "bottom" -> "Micrófono del celular (abajo)"
                    "back" -> "Micrófono del celular (atrás)"
                    "top" -> "Micrófono del celular (arriba)"
                    "front" -> "Micrófono del celular (frente)"
                    else -> "Micrófono del celular"
                }
                AudioDeviceInfo.TYPE_WIRED_HEADSET -> "Audífonos con cable"
                AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY ->
                    "USB: ${name.ifBlank { "micrófono" }}"
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "Bluetooth: ${name.ifBlank { "audífonos" }}"
                TYPE_BLE_HEADSET -> "Bluetooth LE: ${name.ifBlank { "audífonos" }}"
                else -> name.ifBlank { "Micrófono externo" }
            }
        }

        /** Nombre del microfono guardado (aunque ya no este conectado). */
        fun nameOf(ctx: Context, key: String): String {
            if (key.isBlank()) return "Automático"
            find(ctx, key)?.let { return describe(it) }
            val parts = key.split("|")
            return "${parts.getOrNull(1)?.ifBlank { null } ?: "Micrófono"} (no conectado)"
        }

        /**
         * Los micros Bluetooth solo mandan audio con el enlace de "llamada" encendido.
         * Sube un poco el consumo y baja la calidad del sonido en los audífonos mientras Rika escucha.
         */
        @Suppress("DEPRECATION")
        fun routeBluetooth(ctx: Context, key: String, on: Boolean) {
            val am = ctx.getSystemService(AudioManager::class.java)
            try {
                if (Build.VERSION.SDK_INT >= 31) {
                    if (on) {
                        val dev = find(ctx, key) ?: return
                        val target = am.availableCommunicationDevices.firstOrNull { it.type == dev.type && it.address == dev.address }
                            ?: am.availableCommunicationDevices.firstOrNull { it.type == dev.type }
                            ?: return
                        am.setCommunicationDevice(target)
                    } else {
                        am.clearCommunicationDevice()
                    }
                } else if (on) {
                    am.startBluetoothSco()
                    am.isBluetoothScoOn = true
                } else {
                    am.isBluetoothScoOn = false
                    am.stopBluetoothSco()
                }
            } catch (_: Exception) {
            }
        }
    }
}
