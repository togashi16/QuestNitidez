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
import kotlin.math.log10
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * Microfono amplificado (Android 13+): Rika graba ella misma con el micro que elegiste, sube el
 * volumen de tu voz (para oirte de lejos) y se lo pasa al reconocedor de Google por un "tubo".
 * Si el reconocedor no lo acepta, [Ears] lo nota y vuelve al micro normal.
 */
class Mic(private val ctx: Context, prefs: Prefs, private val events: Events) {

    interface Events {
        /** Empezaste a hablar / dejaste de hablar (lo llama el hilo del micro). */
        fun onSpeechStart()
        fun onSpeechEnd()
    }

    class Stats(val bytes: Long, val speechMs: Long)

    private val gain = prefs.micGain / 10f
    private val deviceKey = prefs.micDevice
    private val lock = Any()
    private var rec: AudioRecord? = null
    private var thread: Thread? = null
    @Volatile private var running = false
    private var write: ParcelFileDescriptor? = null // con lock
    private val preroll = ArrayDeque<ByteArray>()   // con lock: lo que oyo entre una escucha y otra
    private var bytes = 0L                          // con lock
    private var speechMs = 0L                       // con lock
    private var lastLevelAt = 0L

    val isRunning get() = running

    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        if (running) return true
        val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) return false
        val r = try {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, maxOf(min * 2, 16_000)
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
            closeWrite()
            preroll.clear()
        }
        RikaState.setLevel(0f)
    }

    /** Abre un tubo nuevo para una escucha; devuelve el lado que lee el reconocedor. */
    fun newSession(): ParcelFileDescriptor? {
        val pipe = try { ParcelFileDescriptor.createPipe() } catch (_: IOException) { return null }
        val (read, w) = pipe[0] to pipe[1]
        // Sin bloquear: si el reconocedor no lee, se tira el audio en vez de colgar el micro.
        if (Build.VERSION.SDK_INT >= 30) {
            try { Os.fcntlInt(w.fileDescriptor, OsConstants.F_SETFL, OsConstants.O_NONBLOCK) } catch (_: Exception) {}
        }
        synchronized(lock) {
            closeWrite()
            write = w
            bytes = 0
            speechMs = 0
            while (preroll.isNotEmpty()) writeLocked(preroll.removeFirst())
        }
        return read
    }

    /**
     * Cierra el tubo (fin del audio) sin terminar la escucha: asi el reconocedor sabe que ya
     * acabaste y da su resultado. Lo que digas despues se guarda para la siguiente escucha.
     */
    fun finishInput() = synchronized(lock) { closeWrite() }

    /** Termina la escucha actual y dice cuanto audio se llevo el reconocedor. */
    fun endSession(): Stats = synchronized(lock) {
        val s = Stats(bytes, speechMs)
        closeWrite()
        s
    }

    private fun closeWrite() {
        write?.let { try { it.close() } catch (_: Exception) {} }
        write = null
    }

    private fun writeLocked(b: ByteArray) {
        val w = write ?: return
        try {
            val n = Os.write(w.fileDescriptor, b, 0, b.size)
            if (n > 0) bytes += n
        } catch (_: ErrnoException) {
            // EAGAIN: el tubo esta lleno (el reconocedor no lee); EPIPE: ya lo cerro.
        } catch (_: Exception) {
        }
    }

    private fun loop(r: AudioRecord) {
        try { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO) } catch (_: Exception) {}
        val frame = ShortArray(FRAME)
        val vad = Vad()
        while (running) {
            val n = try { r.read(frame, 0, FRAME) } catch (_: Exception) { -1 }
            if (n <= 0) {
                SystemClock.sleep(20)
                continue
            }
            val out = ByteArray(n * 2)
            val rms = amplify(frame, n, gain, out)
            val ev = vad.feed(rms, n * 1000 / RATE)
            synchronized(lock) {
                if (write != null) {
                    writeLocked(out)
                    if (vad.speaking) speechMs += n * 1000L / RATE
                } else {
                    preroll.addLast(out)
                    while (preroll.size > PREROLL_FRAMES) preroll.removeFirst()
                }
            }
            val now = SystemClock.elapsedRealtime()
            if (now - lastLevelAt >= 100) {
                lastLevelAt = now
                RikaState.setLevel(levelOf(rms))
            }
            if (ev == Vad.Event.START) events.onSpeechStart()
            if (ev == Vad.Event.END) events.onSpeechEnd()
        }
    }

    /** Detector de voz sencillo: compara con el ruido de fondo, que va aprendiendo. */
    class Vad {
        enum class Event { START, END }

        var speaking = false
            private set
        private var floor = 120.0
        private var loudMs = 0
        private var quietMs = 0
        private var speechMs = 0

        fun feed(rms: Double, ms: Int): Event? {
            val threshold = maxOf(floor * 3.0, 350.0)
            if (rms > threshold) {
                loudMs += ms
                quietMs = 0
                floor = floor * 0.999 + rms * 0.001
                if (speaking) {
                    speechMs += ms
                    // Ruido fuerte que no para (tele, licuadora): se reaprende el fondo.
                    if (speechMs > 15_000) {
                        speaking = false
                        floor = rms
                        loudMs = 0
                        speechMs = 0
                        return Event.END
                    }
                } else if (loudMs >= 200) {
                    speaking = true
                    speechMs = loudMs
                    return Event.START
                }
            } else {
                quietMs += ms
                floor = if (rms < floor) floor * 0.9 + rms * 0.1 else floor * 0.99 + rms * 0.01
                floor = floor.coerceAtLeast(20.0)
                if (!speaking) loudMs = 0
                if (speaking && quietMs >= 800) {
                    speaking = false
                    loudMs = 0
                    speechMs = 0
                    return Event.END
                }
            }
            return null
        }
    }

    companion object {
        const val RATE = 16_000
        private const val FRAME = 320 // 20 ms
        private const val PREROLL_FRAMES = 40 // 0,8 s
        private const val KNEE = 0.6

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
