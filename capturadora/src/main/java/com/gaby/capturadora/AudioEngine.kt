package com.gaby.capturadora

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Process
import android.util.Log

/**
 * Audio HDMI: la capturadora aparece en Android como microfono USB. Se lee con
 * AudioRecord, se reproduce en el celular (para jugar con sonido) y se pasa a la
 * grabacion con su marca de tiempo (mismo reloj que el video).
 */
class AudioEngine(context: Context, private val listener: Listener) {

    interface Listener {
        fun onAudioState(active: Boolean, message: String?)
    }

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    @Volatile var monitorEnabled = true
    @Volatile var recorder: Recorder? = null
    @Volatile var active = false
        private set

    val sampleRate = 48_000
    val channels = 2

    private var thread: Thread? = null
    @Volatile private var running = false

    /** Busca la entrada de audio USB (preferiblemente la que se llama como la capturadora). */
    fun findUsbInput(productName: String?): AudioDeviceInfo? {
        val inputs = audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS).filter {
            it.type == AudioDeviceInfo.TYPE_USB_DEVICE || it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
                it.type == AudioDeviceInfo.TYPE_USB_ACCESSORY
        }
        if (productName != null) {
            inputs.firstOrNull { it.productName?.toString()?.contains(productName, ignoreCase = true) == true }
                ?.let { return it }
        }
        return inputs.firstOrNull()
    }

    /**
     * Empieza a leer el audio de la capturadora. Android registra el audio USB un poco
     * despues que el video (sobre todo al reconectar), asi que se espera hasta 5 s a que aparezca.
     */
    @Synchronized
    fun start(productName: String?) {
        if (running) return
        running = true
        thread = Thread({
            var device = findUsbInput(productName)
            var waited = 0
            while (device == null && running && waited < WAIT_FOR_DEVICE_MS) {
                Thread.sleep(250)
                waited += 250
                device = findUsbInput(productName)
            }
            if (device == null) {
                running = false
                if (waited >= WAIT_FOR_DEVICE_MS) {
                    listener.onAudioState(false, "La capturadora no entrega audio por USB (o aun no aparece)")
                }
                return@Thread
            }
            loop(device)
        }, "AudioEngine").apply { start() }
    }

    @Synchronized
    fun stop() {
        running = false
        thread?.join(1500)
        thread = null
    }

    private fun isUsb(d: AudioDeviceInfo?) = d != null && (d.type == AudioDeviceInfo.TYPE_USB_DEVICE ||
        d.type == AudioDeviceInfo.TYPE_USB_HEADSET || d.type == AudioDeviceInfo.TYPE_USB_ACCESSORY)

    @SuppressLint("MissingPermission")
    private fun loop(device: AudioDeviceInfo) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val channelIn = AudioFormat.CHANNEL_IN_STEREO
        val channelOut = AudioFormat.CHANNEL_OUT_STEREO
        val encoding = AudioFormat.ENCODING_PCM_16BIT
        val bytesPerFrame = channels * 2
        val chunk = sampleRate / 100 * bytesPerFrame  // 10 ms

        var record: AudioRecord? = null
        var track: AudioTrack? = null
        try {
            val minRec = AudioRecord.getMinBufferSize(sampleRate, channelIn, encoding)
            record = AudioRecord.Builder()
                .setAudioSource(MediaRecorder.AudioSource.MIC)
                .setAudioFormat(
                    AudioFormat.Builder().setSampleRate(sampleRate).setChannelMask(channelIn)
                        .setEncoding(encoding).build(),
                )
                .setBufferSizeInBytes(maxOf(minRec * 2, chunk * 8))
                .build()
            record.preferredDevice = device
            record.startRecording()

            // Comprobar que de verdad graba de la capturadora y no del microfono del celular.
            var routed = record.routedDevice
            var waited = 0
            while (!isUsb(routed) && waited < 1000 && running) {
                Thread.sleep(100)
                waited += 100
                routed = record.routedDevice
            }
            if (!isUsb(routed)) {
                listener.onAudioState(false, "Android no permitio usar el audio de la capturadora")
                return
            }

            val minTrack = AudioTrack.getMinBufferSize(sampleRate, channelOut, encoding)
            track = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build(),
                )
                .setAudioFormat(
                    AudioFormat.Builder().setSampleRate(sampleRate).setChannelMask(channelOut)
                        .setEncoding(encoding).build(),
                )
                .setBufferSizeInBytes(maxOf(minTrack, chunk * 4))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                .build()
            track.play()

            active = true
            listener.onAudioState(true, null)

            val buf = ByteArray(chunk)
            val ts = AudioTimestamp()
            var framesRead = 0L
            var anchorNs = Long.MIN_VALUE
            while (running) {
                val n = record.read(buf, 0, buf.size)
                if (n < 0) {
                    listener.onAudioState(false, "Se perdio el audio de la capturadora ($n)")
                    break
                }
                if (n == 0) continue
                val frames = n / bytesPerFrame
                if (anchorNs == Long.MIN_VALUE) {
                    // Hora (CLOCK_MONOTONIC, igual que el video) del primer cuadro de audio
                    anchorNs = if (record.getTimestamp(ts, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS) {
                        ts.nanoTime - ts.framePosition * 1_000_000_000L / sampleRate
                    } else {
                        System.nanoTime() - frames * 1_000_000_000L / sampleRate
                    }
                }
                val ptsNs = anchorNs + framesRead * 1_000_000_000L / sampleRate
                framesRead += frames

                if (monitorEnabled) {
                    // Sin bloquear: si la salida va atrasada se descarta en vez de acumular retraso
                    track.write(buf, 0, n, AudioTrack.WRITE_NON_BLOCKING)
                }
                recorder?.writeAudio(buf, n, ptsNs / 1000)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "audio", t)
            listener.onAudioState(false, "Error de audio: ${t.message}")
        } finally {
            active = false
            try { record?.stop() } catch (_: Throwable) {}
            record?.release()
            try { track?.stop() } catch (_: Throwable) {}
            track?.release()
            running = false
        }
    }

    private companion object {
        const val TAG = "AudioEngine"
        const val WAIT_FOR_DEVICE_MS = 5000
    }
}
