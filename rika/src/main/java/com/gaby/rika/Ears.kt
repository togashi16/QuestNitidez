package com.gaby.rika

import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Los "oidos" de Rika: el reconocedor de voz de Android escuchando sin parar.
 * Todo corre en el hilo principal (asi lo exige SpeechRecognizer).
 */
class Ears(private val ctx: Context, private val prefs: Prefs, private val listener: Listener) {

    interface Listener {
        /** Frases oidas (varias alternativas, la mas probable primero). */
        fun onHeard(alternatives: List<String>)
        fun onPartial(text: String)
        fun onEarsProblem(message: String, fatal: Boolean)
    }

    private val main = Handler(Looper.getMainLooper())
    private val am = ctx.getSystemService(AudioManager::class.java)
    private var sr: SpeechRecognizer? = null
    private var active = false
    private var sessionStart = 0L
    private var quickFails = 0
    private var clientErrors = 0
    private var onDeviceFailed = false
    private var weMuted = false

    private val restartRunnable = Runnable { startSession() }
    private val watchdog = Runnable {
        // Algunos reconocedores se cuelgan sin avisar: se reinicia.
        recreate()
        restart(300)
    }

    /** Cada segundo: si otra app empezo a sonar (YouTube, musica...), se le devuelve el volumen. */
    private val musicWatch = object : Runnable {
        override fun run() {
            if (!active) return
            syncMute()
            main.postDelayed(this, 1000)
        }
    }

    val isActive get() = active

    fun resume() {
        if (active) return
        if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
            listener.onEarsProblem(
                "Este celular no tiene reconocimiento de voz. Instala o actualiza la app de Google.",
                fatal = true
            )
            return
        }
        active = true
        syncMute()
        main.removeCallbacks(musicWatch)
        main.postDelayed(musicWatch, 1000)
        startSession()
    }

    fun pause() {
        if (!active) return
        active = false
        main.removeCallbacks(restartRunnable)
        main.removeCallbacks(watchdog)
        main.removeCallbacks(musicWatch)
        try { sr?.cancel() } catch (_: Exception) {}
        unmute()
    }

    /** Ajustes cambiaron: se crea un reconocedor nuevo. */
    fun reload() {
        onDeviceFailed = false
        val was = active
        pause()
        destroyRecognizer()
        if (was) resume()
    }

    fun destroy() {
        pause()
        destroyRecognizer()
    }

    // ----------------------------------------------------------------

    private fun startSession() {
        if (!active) return
        main.removeCallbacks(restartRunnable)
        main.removeCallbacks(watchdog)
        try {
            val r = sr ?: create().also { sr = it }
            syncMute()
            sessionStart = SystemClock.elapsedRealtime()
            r.startListening(intent())
            main.postDelayed(watchdog, 30_000)
        } catch (e: Exception) {
            recreate()
            restart(1500)
        }
    }

    private fun restart(delayMs: Long) {
        main.removeCallbacks(restartRunnable)
        if (active) main.postDelayed(restartRunnable, delayMs)
    }

    private fun create(): SpeechRecognizer {
        val onDevice = prefs.offlineAsr && !onDeviceFailed && Build.VERSION.SDK_INT >= 33 &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)
        val r = if (onDevice && Build.VERSION.SDK_INT >= 33) SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
        else SpeechRecognizer.createSpeechRecognizer(ctx)
        r.setRecognitionListener(callbacks)
        return r
    }

    private fun recreate() = destroyRecognizer()

    private fun destroyRecognizer() {
        try { sr?.destroy() } catch (_: Exception) {}
        sr = null
    }

    private fun intent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, prefs.language)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
        putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.packageName)
        if (prefs.offlineAsr) putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
    }

    /**
     * El reconocedor de Google suele pitar cada vez que empieza a escuchar. Para no oirlo se
     * silencia multimedia, pero SOLO si no hay otra app sonando: asi no le quita el sonido
     * a YouTube, Spotify, etc.
     */
    private fun syncMute() {
        val othersPlaying = try { am.isMusicActive } catch (_: Exception) { false }
        if (weMuted && (othersPlaying || !prefs.muteBeep)) unmute()
        else if (!weMuted && !othersPlaying) mute()
    }

    private fun mute() {
        if (!prefs.muteBeep || weMuted) return
        try {
            if (!am.isStreamMute(AudioManager.STREAM_MUSIC)) {
                prefs.mutedByRika = true
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0)
                weMuted = true
            }
        } catch (_: Exception) {
        }
    }

    private fun unmute() {
        if (!weMuted) return
        weMuted = false
        restoreVolume(ctx, prefs)
    }

    private val callbacks = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {
            // Mientras hablas, el vigilante espera un poco mas.
            main.removeCallbacks(watchdog)
            main.postDelayed(watchdog, 45_000)
        }
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            val t = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
            if (!t.isNullOrBlank()) listener.onPartial(t)
        }

        override fun onResults(results: Bundle?) {
            main.removeCallbacks(watchdog)
            if (!active) return
            quickFails = 0
            clientErrors = 0
            val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                ?.filter { it.isNotBlank() }.orEmpty()
            if (list.isNotEmpty()) listener.onHeard(list)
            if (active) restart(60)
        }

        override fun onError(error: Int) {
            main.removeCallbacks(watchdog)
            if (!active) return
            val lasted = SystemClock.elapsedRealtime() - sessionStart
            if (error != SpeechRecognizer.ERROR_CLIENT) clientErrors = 0
            when (error) {
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                    // Silencio: normal. Si falla al instante muchas veces, se espera un poco.
                    if (lasted < 1000) quickFails++ else quickFails = 0
                    restart(if (quickFails > 3) minOf(10_000L, 500L * quickFails) else 60)
                }
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                    recreate(); restart(600)
                }
                SpeechRecognizer.ERROR_CLIENT -> {
                    clientErrors++
                    if (clientErrors >= 3) { recreate(); clientErrors = 0 }
                    restart(300)
                }
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                    active = false
                    unmute()
                    listener.onEarsProblem("Rika no tiene permiso de micrófono.", fatal = true)
                }
                SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> {
                    quickFails++
                    restart(minOf(30_000L, 2000L * quickFails))
                }
                SpeechRecognizer.ERROR_AUDIO -> {
                    // Otro programa usa el micro (llamada, grabadora...): reintenta despues.
                    quickFails++
                    restart(minOf(15_000L, 1500L * quickFails))
                }
                SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> restart(10_000)
                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> {
                    if (prefs.offlineAsr && !onDeviceFailed) {
                        onDeviceFailed = true
                        listener.onEarsProblem("El reconocimiento sin internet no tiene español; uso el normal.", fatal = false)
                    }
                    recreate(); restart(500)
                }
                else -> {
                    recreate(); restart(1000)
                }
            }
        }
    }

    companion object {
        /** Devuelve el volumen multimedia si Rika lo dejo silenciado (p. ej. si Android la cerro de golpe). */
        fun restoreVolume(ctx: Context, prefs: Prefs) {
            if (!prefs.mutedByRika) return
            try {
                ctx.getSystemService(AudioManager::class.java)
                    .adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0)
            } catch (_: Exception) {
            }
            prefs.mutedByRika = false
        }
    }
}
