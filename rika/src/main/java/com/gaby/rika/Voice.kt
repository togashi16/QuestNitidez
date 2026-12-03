package com.gaby.rika

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.audiofx.LoudnessEnhancer
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicInteger

/**
 * La voz de Rika: Fish Audio. Si falla (sin llave, sin saldo, sin internet) usa la voz del
 * sistema para no quedarse muda.
 *
 * El texto se parte en trozos: mientras suena el primero ya se esta generando el siguiente.
 */
class Voice(ctx: Context, private val prefs: Prefs) {

    private val app = ctx.applicationContext
    private val synth = Executors.newSingleThreadExecutor()
    private val play = Executors.newSingleThreadExecutor()
    private val am = app.getSystemService(AudioManager::class.java)
    private val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANT)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private val gen = AtomicInteger(0)
    private val fileSeq = AtomicInteger(0)
    @Volatile private var pending: List<Future<File>> = emptyList()
    private var focus: AudioFocusRequest? = null
    private var savedVolume = -1 // volumen multimedia antes de que Rika lo subiera
    private var setVolume = -1

    private val ttsReady = CountDownLatch(1)
    @Volatile private var ttsOk = false
    private val ttsDone = ConcurrentHashMap<String, CountDownLatch>()
    private val tts: TextToSpeech = TextToSpeech(app) { status ->
        ttsOk = status == TextToSpeech.SUCCESS
        if (ttsOk) setupTts()
        ttsReady.countDown()
    }

    init {
        app.cacheDir.listFiles { f -> f.name.startsWith("rika_") }?.forEach { it.delete() }
    }

    /** Habla [text]. [onDone] se llama (en otro hilo) al terminar, con un error si Fish Audio fallo. */
    fun speak(text: String, onDone: (String?) -> Unit) {
        val my = gen.incrementAndGet()
        cancelPending()
        val clean = SpeechText.clean(text)
        val chunks = SpeechText.chunks(clean)
        if (chunks.isEmpty()) {
            onDone(null)
            return
        }
        val useFish = prefs.fishKey.isNotBlank()
        val futures = if (useFish) {
            SpeechText.withTags(chunks).map { c -> synth.submit(Callable { fish(c) }) }
        } else emptyList()
        pending = futures

        play.execute {
            var err: String? = null
            requestFocus()
            louder()
            try {
                if (!useFish) {
                    err = androidSay(SpeechText.stripTags(clean), my)
                } else {
                    for (i in chunks.indices) {
                        if (my != gen.get()) break
                        val file = try {
                            await(futures[i], my)
                        } catch (e: ExecutionException) {
                            err = e.cause?.message ?: "error desconocido"
                            null
                        } catch (e: TimeoutException) {
                            err = "Fish Audio tardó demasiado"
                            null
                        } catch (e: Exception) {
                            err = e.message ?: e.javaClass.simpleName
                            null
                        }
                        if (my != gen.get()) {
                            file?.delete()
                            break
                        }
                        if (file == null) {
                            // Fish fallo: el resto lo dice la voz del sistema.
                            futures.drop(i + 1).forEach { it.cancel(true) }
                            androidSay(SpeechText.stripTags(chunks.drop(i).joinToString(" ")), my)
                            break
                        }
                        try {
                            playFile(file, my)
                        } finally {
                            file.delete()
                        }
                    }
                }
            } finally {
                restoreVolume()
                abandonFocus()
            }
            onDone(err)
        }
    }

    /** Calla a Rika de inmediato. */
    fun stop() {
        gen.incrementAndGet()
        cancelPending()
        try { tts.stop() } catch (_: Exception) {}
    }

    fun release() {
        stop()
        synth.shutdownNow()
        play.shutdownNow()
        try { tts.shutdown() } catch (_: Exception) {}
    }

    // ---------------- Fish Audio ----------------

    private fun fish(text: String): File {
        val body = JSONObject()
            .put("text", text)
            .put("format", "mp3")
            .put("mp3_bitrate", 128)
            .put("latency", "balanced")
            .put("normalize", true)
            .put("language", prefs.language)
        prefs.fishVoice.takeIf { it.isNotBlank() }?.let { body.put("reference_id", it) }

        val r = Http.post(
            "https://api.fish.audio/v1/tts",
            mapOf(
                "Authorization" to "Bearer ${prefs.fishKey}",
                "Content-Type" to "application/json",
                "model" to prefs.fishModel,
            ),
            body.toString().toByteArray(Charsets.UTF_8),
            readMs = 60_000,
        )
        if (!r.ok) {
            val detail = r.text().take(160)
            throw IOException(
                when (r.code) {
                    401 -> "la llave de Fish Audio no es válida (401)"
                    402 -> "Fish Audio dice que no hay saldo/créditos (402)"
                    404 -> "Fish Audio no encontró la voz; revisa el ID de voz (404)"
                    429 -> "demasiadas peticiones a Fish Audio (429)"
                    else -> "Fish Audio respondió ${r.code}: $detail"
                }
            )
        }
        if (r.body.size < 200 || r.contentType?.contains("json") == true) {
            throw IOException("Fish Audio no devolvió audio: ${r.text().take(160)}")
        }
        val f = File(app.cacheDir, "rika_${fileSeq.incrementAndGet()}.mp3")
        f.writeBytes(r.body)
        return f
    }

    private fun <T> await(f: Future<T>, my: Int): T? {
        val deadline = SystemClock.elapsedRealtime() + 60_000
        while (true) {
            if (my != gen.get()) return null
            try {
                return f.get(150, TimeUnit.MILLISECONDS)
            } catch (e: TimeoutException) {
                if (SystemClock.elapsedRealtime() > deadline) throw e
            }
        }
    }

    private fun cancelPending() {
        pending.forEach { it.cancel(true) }
        pending = emptyList()
    }

    private fun playFile(file: File, my: Int) {
        val mp = MediaPlayer()
        var boost: LoudnessEnhancer? = null
        try {
            mp.setAudioAttributes(attrs)
            mp.setDataSource(file.absolutePath)
            mp.prepare()
            boost = boostFor(mp)
            val done = CountDownLatch(1)
            mp.setOnCompletionListener { done.countDown() }
            mp.setOnErrorListener { _, _, _ -> done.countDown(); true }
            mp.start()
            val deadline = SystemClock.elapsedRealtime() + mp.duration.coerceAtLeast(1000) + 5000
            while (!done.await(100, TimeUnit.MILLISECONDS)) {
                if (my != gen.get()) {
                    try { mp.stop() } catch (_: Exception) {}
                    break
                }
                if (SystemClock.elapsedRealtime() > deadline) break
            }
        } catch (_: Exception) {
        } finally {
            try { boost?.release() } catch (_: Exception) {}
            mp.release()
        }
    }

    // ---------------- Volumen ----------------

    /** Refuerzo extra de la voz (mas fuerte que el maximo normal, con limitador). */
    private fun boostFor(mp: MediaPlayer): LoudnessEnhancer? {
        val db = prefs.voiceBoost
        if (db <= 0) return null
        return try {
            LoudnessEnhancer(mp.audioSessionId).apply {
                setTargetGain(db * 100)
                enabled = true
            }
        } catch (_: Exception) {
            null
        }
    }

    /** Mientras habla, pone el volumen multimedia al nivel elegido para Rika (y luego lo regresa). */
    private fun louder() {
        savedVolume = -1
        val pct = prefs.voiceVolume
        if (pct <= 0 || headphones()) return
        try {
            val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            val target = Math.round(max * pct / 100f).coerceIn(1, max)
            val cur = am.getStreamVolume(AudioManager.STREAM_MUSIC)
            if (cur == target) return
            am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
            savedVolume = cur
            setVolume = target
        } catch (_: Exception) {
        }
    }

    private fun restoreVolume() {
        if (savedVolume < 0) return
        try {
            // Si moviste el volumen mientras hablaba, se respeta lo tuyo.
            if (am.getStreamVolume(AudioManager.STREAM_MUSIC) == setVolume) {
                am.setStreamVolume(AudioManager.STREAM_MUSIC, savedVolume, 0)
            }
        } catch (_: Exception) {
        }
        savedVolume = -1
    }

    /** Con audifonos no se sube el volumen (para no lastimar tus oidos). */
    private fun headphones(): Boolean = try {
        am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
            it.type in setOf(
                AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_USB_HEADSET, 26 /* BLE_HEADSET */, 23 /* HEARING_AID */,
            )
        }
    } catch (_: Exception) {
        false
    }

    // ---------------- Voz del sistema (respaldo) ----------------

    private fun setupTts() {
        val mx = Locale(prefs.language.substringBefore('-'), prefs.language.substringAfter('-', "MX"))
        val r = tts.setLanguage(mx)
        if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) tts.setLanguage(Locale("es"))
        tts.setPitch(1.15f)
        tts.setSpeechRate(1.05f)
        tts.setAudioAttributes(attrs)
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) {}
            override fun onDone(id: String?) { id?.let { ttsDone.remove(it)?.countDown() } }
            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) { id?.let { ttsDone.remove(it)?.countDown() } }
            override fun onError(id: String?, errorCode: Int) { id?.let { ttsDone.remove(it)?.countDown() } }
            override fun onStop(id: String?, interrupted: Boolean) { id?.let { ttsDone.remove(it)?.countDown() } }
        })
    }

    /** Devuelve un error si no hay voz del sistema. */
    private fun androidSay(text: String, my: Int): String? {
        if (text.isBlank()) return null
        if (!ttsReady.await(5, TimeUnit.SECONDS) || !ttsOk) return "no hay voz del sistema disponible"
        val id = "rika_${fileSeq.incrementAndGet()}"
        val latch = CountDownLatch(1)
        ttsDone[id] = latch
        if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, id) != TextToSpeech.SUCCESS) {
            ttsDone.remove(id)
            return "la voz del sistema no pudo hablar"
        }
        val deadline = SystemClock.elapsedRealtime() + 120_000
        while (!latch.await(100, TimeUnit.MILLISECONDS)) {
            if (my != gen.get()) {
                tts.stop()
                break
            }
            if (SystemClock.elapsedRealtime() > deadline) break
        }
        ttsDone.remove(id)
        return null
    }

    private fun requestFocus() {
        try {
            val r = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                .setAudioAttributes(attrs)
                .build()
            focus = r
            am.requestAudioFocus(r)
        } catch (_: Exception) {
        }
    }

    private fun abandonFocus() {
        try { focus?.let { am.abandonAudioFocusRequest(it) } } catch (_: Exception) {}
        focus = null
    }
}
