package com.gaby.capturadora

import android.content.ContentValues
import android.content.Context
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.MediaMuxer
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.HandlerThread
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.util.Log
import android.view.Surface
import java.nio.ByteBuffer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Graba lo que llega de la capturadora en MP4 (Peliculas/Capturadora) con el
 * codificador por hardware del celular: HEVC si puede, si no H.264, a la resolucion
 * completa de la entrada (4K) cuando el chip lo soporta.
 */
class Recorder(
    private val context: Context,
    val config: VideoConfig,
    private val audioFormat: AudioFormat?,
) {
    data class VideoConfig(
        val mime: String,
        val codecName: String,
        val width: Int,
        val height: Int,
        val fps: Int,
        val bitrate: Int,
    ) {
        val codecLabel: String get() = if (mime == MediaFormat.MIMETYPE_VIDEO_HEVC) "HEVC" else "H.264"
    }

    data class AudioFormat(val sampleRate: Int, val channels: Int)

    private class Pending(val video: Boolean, val data: ByteArray, val info: MediaCodec.BufferInfo)

    private val thread = HandlerThread("Recorder").apply { start() }
    private val handler = Handler(thread.looper)

    private var uri: Uri? = null
    private var pfd: ParcelFileDescriptor? = null
    private var muxer: MediaMuxer? = null
    private var video: MediaCodec? = null
    private var audio: MediaCodec? = null
    private var inputSurface: Surface? = null

    private val muxLock = Any()
    private var videoTrack = -1
    private var audioTrack = -1

    /** La grabacion tiene pista de audio. */
    val hasAudio: Boolean get() = audioFormat != null
    private var muxerStarted = false
    private val pending = ArrayList<Pending>()
    private var pendingBytes = 0L
    private var samplesWritten = 0L

    private val videoEos = CountDownLatch(1)
    @Volatile private var failed: String? = null

    private val audioLock = Any()
    private var audioClosed = false
    private var lastAudioPtsUs = Long.MIN_VALUE
    private val audioInfo = MediaCodec.BufferInfo()

    /** Prepara archivo y codificadores. Devuelve la superficie donde dibujar el video. */
    fun start(): Surface {
        try {
            val name = "Captura_" + SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date()) + ".mp4"
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, name)
                put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Capturadora")
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val u = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("No se pudo crear el archivo de video")
            uri = u
            val fd = resolver.openFileDescriptor(u, "rw")
                ?: throw IllegalStateException("No se pudo abrir el archivo de video")
            pfd = fd
            muxer = MediaMuxer(fd.fileDescriptor, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

            // ---- Video
            val vf = MediaFormat.createVideoFormat(config.mime, config.width, config.height).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                setInteger(MediaFormat.KEY_BIT_RATE, config.bitrate)
                setInteger(MediaFormat.KEY_FRAME_RATE, config.fps)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
                setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT709)
                setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED)
                setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_SDR_VIDEO)
                // Sin limite de FPS al recibir cuadros (vienen con marca de tiempo real).
                setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER, config.fps.toFloat())
            }
            val vc = MediaCodec.createByCodecName(config.codecName)
            video = vc
            vc.setCallback(videoCallback, handler)
            vc.configure(vf, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            val surface = vc.createInputSurface()
            inputSurface = surface

            // ---- Audio (AAC)
            if (audioFormat != null) {
                val af = MediaFormat.createAudioFormat(
                    MediaFormat.MIMETYPE_AUDIO_AAC, audioFormat.sampleRate, audioFormat.channels,
                ).apply {
                    setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                    setInteger(MediaFormat.KEY_BIT_RATE, 192_000)
                    setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 64 * 1024)
                }
                val ac = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
                ac.configure(af, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                audio = ac
            }

            vc.start()
            audio?.start()
            // Un poco de silencio inicial: el codificador AAC entrega su formato enseguida
            // y el MP4 puede empezar aunque el audio tarde en llegar.
            audioFormat?.let {
                val frames = 1024
                writeAudio(ByteArray(frames * it.channels * 2), frames * it.channels * 2,
                    System.nanoTime() / 1000 - frames * 1_000_000L / it.sampleRate)
            }
            return surface
        } catch (t: Throwable) {
            abort()
            throw t
        }
    }

    private val videoCallback = object : MediaCodec.Callback() {
        override fun onInputBufferAvailable(codec: MediaCodec, index: Int) = Unit

        override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
            try {
                val buf = codec.getOutputBuffer(index)
                if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
                if (info.size > 0 && buf != null) writeSample(true, buf, info)
                codec.releaseOutputBuffer(index, false)
            } catch (t: Throwable) {
                Log.e(TAG, "video output", t)
            }
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) videoEos.countDown()
        }

        override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {
            addTrack(true, format)
        }

        override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) {
            Log.e(TAG, "video codec", e)
            failed = "Error del codificador de video: ${e.diagnosticInfo}"
            videoEos.countDown()
        }
    }

    private fun addTrack(isVideo: Boolean, format: MediaFormat) {
        synchronized(muxLock) {
            val m = muxer ?: return
            if (muxerStarted) return
            if (isVideo && videoTrack < 0) videoTrack = m.addTrack(format)
            if (!isVideo && audioTrack < 0) audioTrack = m.addTrack(format)
            val ready = videoTrack >= 0 && (audio == null || audioTrack >= 0)
            if (ready) {
                m.start()
                muxerStarted = true
                for (p in pending) {
                    val track = if (p.video) videoTrack else audioTrack
                    m.writeSampleData(track, ByteBuffer.wrap(p.data), p.info)
                    samplesWritten++
                }
                pending.clear()
                pendingBytes = 0
            }
        }
    }

    private fun writeSample(isVideo: Boolean, buf: ByteBuffer, info: MediaCodec.BufferInfo) {
        synchronized(muxLock) {
            val m = muxer ?: return
            buf.position(info.offset)
            buf.limit(info.offset + info.size)
            if (muxerStarted) {
                m.writeSampleData(if (isVideo) videoTrack else audioTrack, buf, info)
                samplesWritten++
                return
            }
            // Todavia falta el formato de la otra pista: guardar en memoria (con limite).
            if (pendingBytes + info.size > 256L * 1024 * 1024) return
            val copy = ByteArray(info.size)
            buf.get(copy)
            val ci = MediaCodec.BufferInfo().apply { set(0, info.size, info.presentationTimeUs, info.flags) }
            pending.add(Pending(isVideo, copy, ci))
            pendingBytes += info.size
        }
    }

    /** PCM 16 bits intercalado. Se llama desde el hilo de audio. */
    fun writeAudio(pcm: ByteArray, length: Int, ptsUs: Long) {
        synchronized(audioLock) {
            val ac = audio ?: return
            if (audioClosed) return
            val fmt = audioFormat ?: return
            val bytesPerFrame = fmt.channels * 2
            var offset = 0
            var tries = 0
            while (offset < length && tries < 50) {
                val idx = ac.dequeueInputBuffer(5_000)
                if (idx < 0) {
                    drainAudio(false)
                    tries++
                    continue
                }
                val inBuf = ac.getInputBuffer(idx) ?: break
                inBuf.clear()
                val n = min(length - offset, inBuf.remaining() / bytesPerFrame * bytesPerFrame)
                inBuf.put(pcm, offset, n)
                var pts = ptsUs + (offset / bytesPerFrame) * 1_000_000L / fmt.sampleRate
                if (pts <= lastAudioPtsUs) pts = lastAudioPtsUs + 1
                lastAudioPtsUs = pts
                ac.queueInputBuffer(idx, 0, n, pts, 0)
                offset += n
            }
            drainAudio(false)
        }
    }

    private fun drainAudio(endOfStream: Boolean) {
        val ac = audio ?: return
        val deadline = System.nanoTime() + 2_000_000_000L
        while (true) {
            val idx = ac.dequeueOutputBuffer(audioInfo, if (endOfStream) 10_000 else 0)
            when {
                idx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> addTrack(false, ac.outputFormat)
                idx == MediaCodec.INFO_TRY_AGAIN_LATER -> {
                    if (!endOfStream || System.nanoTime() > deadline) return
                }
                idx >= 0 -> {
                    val buf = ac.getOutputBuffer(idx)
                    if (audioInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) audioInfo.size = 0
                    if (audioInfo.size > 0 && buf != null) writeSample(false, buf, audioInfo)
                    ac.releaseOutputBuffer(idx, false)
                    if (audioInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                }
            }
        }
    }

    /**
     * Termina la grabacion. El renderizador ya debe haber soltado la superficie.
     * Devuelve el video guardado o null si fallo.
     */
    fun stop(): Uri? {
        try {
            video?.signalEndOfInputStream()
        } catch (t: Throwable) {
            Log.w(TAG, "signalEndOfInputStream", t)
        }
        synchronized(audioLock) {
            val ac = audio
            if (ac != null && !audioClosed) {
                try {
                    val idx = ac.dequeueInputBuffer(100_000)
                    if (idx >= 0) {
                        ac.queueInputBuffer(idx, 0, 0, max(lastAudioPtsUs + 1, 0), MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                    }
                    drainAudio(true)
                } catch (t: Throwable) {
                    Log.w(TAG, "audio eos", t)
                }
            }
            audioClosed = true
        }
        videoEos.await(5, TimeUnit.SECONDS)
        return finish()
    }

    private fun finish(): Uri? {
        var ok = false
        releaseCodecs()
        synchronized(muxLock) {
            try {
                if (muxerStarted && samplesWritten > 0) {
                    muxer?.stop()
                    ok = true
                }
            } catch (t: Throwable) {
                Log.e(TAG, "muxer stop", t)
            }
            try {
                muxer?.release()
            } catch (t: Throwable) {
                Log.w(TAG, "muxer release", t)
            }
            muxer = null
        }
        try {
            pfd?.close()
        } catch (_: Throwable) {
        }
        pfd = null
        thread.quitSafely()

        val u = uri ?: return null
        val resolver = context.contentResolver
        return if (ok) {
            resolver.update(u, ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }, null, null)
            u
        } else {
            resolver.delete(u, null, null)
            null
        }
    }

    private fun releaseCodecs() {
        synchronized(audioLock) {
            audioClosed = true
            try { audio?.stop() } catch (_: Throwable) {}
            try { audio?.release() } catch (_: Throwable) {}
            audio = null
        }
        try { video?.stop() } catch (_: Throwable) {}
        try { video?.release() } catch (_: Throwable) {}
        video = null
        inputSurface?.release()
        inputSurface = null
    }

    /** Cancela sin guardar (error al iniciar). */
    fun abort() {
        releaseCodecs()
        synchronized(muxLock) {
            try { muxer?.release() } catch (_: Throwable) {}
            muxer = null
        }
        try { pfd?.close() } catch (_: Throwable) {}
        pfd = null
        uri?.let { context.contentResolver.delete(it, null, null) }
        uri = null
        thread.quitSafely()
    }

    companion object {
        private const val TAG = "Recorder"

        /**
         * Elige el mejor codificador para grabar la entrada (ancho x alto a fps):
         * primero la misma resolucion y FPS, luego 30 FPS, luego 1080p.
         * quality: 0 normal, 1 alta, 2 maxima.
         */
        fun chooseVideoConfig(width: Int, height: Int, fps: Int, quality: Int): VideoConfig? {
            val targets = ArrayList<Triple<Int, Int, Int>>()
            fun add(w: Int, h: Int, f: Int) {
                val t = Triple(w and 1.inv(), h and 1.inv(), f)
                if (t.first > 0 && t.second > 0 && t.third > 0 && t !in targets) targets.add(t)
            }
            add(width, height, fps)
            if (fps > 30) add(width, height, 30)
            if (width > 1920) {
                val h1080 = (1920.0 * height / width).roundToInt()
                add(1920, h1080, fps)
                if (fps > 30) add(1920, h1080, 30)
            }
            add(1280, (1280.0 * height / width).roundToInt(), min(fps, 30))

            val codecs = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { it.isEncoder }
            val factor = when (quality) {
                0 -> 0.6
                2 -> 1.6
                else -> 1.0
            }
            for ((w, h, f) in targets) {
                for (mime in listOf(MediaFormat.MIMETYPE_VIDEO_HEVC, MediaFormat.MIMETYPE_VIDEO_AVC)) {
                    val candidates = codecs.filter { info ->
                        info.supportedTypes.any { it.equals(mime, ignoreCase = true) } &&
                            runCatching {
                                val caps = info.getCapabilitiesForType(mime)
                                caps.colorFormats.contains(MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface) &&
                                    caps.videoCapabilities?.areSizeAndRateSupported(w, h, f.toDouble()) == true
                            }.getOrDefault(false)
                    }.sortedByDescending { if (it.isHardwareAccelerated) 1 else 0 }
                    val codec = candidates.firstOrNull() ?: continue
                    val vcaps = codec.getCapabilitiesForType(mime).videoCapabilities
                    val bpp = if (mime == MediaFormat.MIMETYPE_VIDEO_HEVC) 0.12 else 0.18
                    val wanted = (w.toDouble() * h * f * bpp * factor).toInt()
                    val bitrate = vcaps.bitrateRange.clamp(max(wanted, 4_000_000))
                    return VideoConfig(mime, codec.name, w, h, f, bitrate)
                }
            }
            return null
        }
    }
}
