package com.gaby.rika

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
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
    private var muteHoldUntil = 0L

    // Microfono amplificado (Android 13+)
    private var mic: Mic? = null
    private var source: ParcelFileDescriptor? = null
    private var boostOff = false   // el reconocedor no lo acepto: micro normal hasta recargar
    private var starved = 0        // escuchas en que el reconocedor no leyo nuestro audio
    private var deaf = 0           // hablaste fuerte y no entendio nada
    private var boostErrors = 0
    private var stuck = 0          // el reconocedor no termino solo y hubo que usar lo que iba oyendo
    private var lastPartial = ""
    private var eofAt = 0L         // cuando se cerro el audio amplificado de esta escucha
    private var routedBt = false

    private val micEvents = object : Mic.Events {
        override fun onSpeechStart() { main.post { main.removeCallbacks(endOfAudio) } }
        override fun onSpeechEnd() { main.post { endpointLater() } }
    }

    /** Por si el reconocedor no corta solo cuando terminas de hablar (con el micro amplificado). */
    private val endpoint = Runnable { if (active && source != null) try { sr?.stopListening() } catch (_: Exception) {} }

    /** Terminaste de hablar: se cierra el audio amplificado para que el reconocedor de su resultado. */
    private val endOfAudio = Runnable {
        if (active && source != null) {
            if (eofAt < sessionStart) eofAt = SystemClock.elapsedRealtime()
            mic?.finishInput()
            main.removeCallbacks(endpoint)
            main.postDelayed(endpoint, 1200)
        }
    }

    /**
     * Red de seguridad: si el reconocedor muestra lo que oye pero nunca da el resultado final,
     * se usa lo ultimo que mostro. Asi Rika nunca se queda callada.
     */
    private val fromPartial = Runnable { finishFromPartial() }

    private val restartRunnable = Runnable { startSession() }
    private val watchdog = Runnable {
        // Algunos reconocedores se cuelgan sin avisar: se reinicia.
        endSource(Outcome.ERROR)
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

    /** No silenciar multimedia por un rato (Rika acaba de poner musica). */
    fun holdMute(ms: Long) {
        muteHoldUntil = SystemClock.elapsedRealtime() + ms
        if (weMuted) unmute()
    }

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
        if (Mic.isBluetooth(Mic.typeOf(prefs.micDevice)) && !routedBt) {
            Mic.routeBluetooth(ctx, prefs.micDevice, on = true)
            routedBt = true
        }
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
        main.removeCallbacks(endpoint)
        main.removeCallbacks(endOfAudio)
        main.removeCallbacks(fromPartial)
        lastPartial = ""
        try { sr?.cancel() } catch (_: Exception) {}
        endSource(Outcome.CANCELLED)
        mic?.stop()
        RikaState.setLevel(0f)
        unmute()
    }

    /** Ajustes cambiaron: se crea un reconocedor nuevo. */
    fun reload() {
        onDeviceFailed = false
        boostOff = false
        starved = 0; deaf = 0; boostErrors = 0; stuck = 0
        val was = active
        pause()
        destroyRecognizer()
        mic = null
        unrouteBt()
        if (was) resume()
    }

    fun destroy() {
        pause()
        destroyRecognizer()
        mic = null
        unrouteBt()
    }

    private fun unrouteBt() {
        if (routedBt) Mic.routeBluetooth(ctx, prefs.micDevice, on = false)
        routedBt = false
    }

    // ----------------------------------------------------------------

    private fun startSession() {
        if (!active) return
        main.removeCallbacks(restartRunnable)
        main.removeCallbacks(watchdog)
        try {
            main.removeCallbacks(fromPartial)
            lastPartial = ""
            val audio = openSource() // antes de tomar el reconocedor: si falla, lo recrea
            val r = sr ?: create().also { sr = it }
            syncMute()
            sessionStart = SystemClock.elapsedRealtime()
            r.startListening(intent(audio))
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

    private fun boosting() = Mic.canBoost() && !boostOff && (prefs.micGain > 10 || prefs.micDevice.isNotBlank())

    /** Con el micro amplificado: abre un tubo con tu voz mas fuerte para el reconocedor. */
    private fun openSource(): ParcelFileDescriptor? {
        endSource(Outcome.CANCELLED)
        if (!boosting()) return null
        val m = mic ?: Mic(ctx, prefs, micEvents).also { mic = it }
        if (!m.isRunning && !m.start()) {
            disableBoost("No pude abrir el micrófono amplificado; uso el normal.")
            return null
        }
        val pfd = m.newSession()
        if (pfd == null) m.stop() // sin tubo: que el reconocedor use el micro (y no pelear por el)
        return pfd.also { source = it }
    }

    private enum class Outcome { HEARD, SILENCE, ERROR, CANCELLED }

    /** Termina la escucha amplificada y revisa si el reconocedor de verdad la esta usando. */
    private fun endSource(outcome: Outcome) {
        main.removeCallbacks(endpoint)
        main.removeCallbacks(endOfAudio)
        val pfd = source ?: return
        source = null
        val stats = mic?.endSession()
        try { pfd.close() } catch (_: Exception) {}
        if (stats == null || outcome == Outcome.CANCELLED) return
        // Tiempo que el tubo estuvo abierto (hasta que se cerro al terminar de hablar).
        val lasted = (if (eofAt >= sessionStart) eofAt else SystemClock.elapsedRealtime()) - sessionStart
        // Si el reconocedor lee el tubo se lleva ~32 KB por segundo; si no, se queda en el bufer (64 KB).
        if (lasted >= 3500 && stats.bytes < 80_000) starved++ else if (stats.bytes >= 100_000) starved = 0
        // Con musica sonando es normal que no entienda nada: eso no cuenta.
        val music = try { am.isMusicActive } catch (_: Exception) { false }
        if (outcome == Outcome.SILENCE && stats.speechMs >= 700 && !music) deaf++ else if (outcome == Outcome.HEARD) deaf = 0
        if (outcome == Outcome.ERROR) boostErrors++ else boostErrors = 0
        when {
            starved >= 2 -> disableBoost("Tu reconocedor de voz no acepta el micrófono amplificado; uso el normal.")
            deaf >= 4 -> disableBoost("Con el micrófono amplificado no te entendía; volví al normal. Prueba con menos sensibilidad.")
            boostErrors >= 4 -> disableBoost("El micrófono amplificado dio errores; volví al normal.")
        }
    }

    private fun disableBoost(why: String) {
        if (boostOff) return
        boostOff = true
        mic?.stop()
        mic = null
        RikaState.setLevel(0f)
        recreate()
        listener.onEarsProblem(why, fatal = false)
    }

    private fun endpointLater() {
        if (!active || source == null) return
        main.removeCallbacks(endOfAudio)
        main.postDelayed(endOfAudio, 700)
    }

    private fun finishFromPartial() {
        val text = lastPartial.trim()
        lastPartial = ""
        if (!active || text.isEmpty()) return
        main.removeCallbacks(watchdog)
        val boosted = source != null
        try { sr?.cancel() } catch (_: Exception) {}
        endSource(Outcome.HEARD)
        if (boosted && ++stuck >= 2) {
            disableBoost("Con el micrófono amplificado tu celular no terminaba de entender; volví al micrófono normal.")
        }
        listener.onHeard(listOf(text))
        if (active) restart(60)
    }

    private fun intent(audio: ParcelFileDescriptor? = null) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, prefs.language)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
        putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.packageName)
        if (prefs.offlineAsr) putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        if (audio != null && Build.VERSION.SDK_INT >= 33) {
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, audio)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, Mic.RATE)
        }
    }

    /**
     * El reconocedor de Google suele pitar cada vez que empieza a escuchar. Para no oirlo se
     * silencia multimedia, pero SOLO si no hay otra app sonando: asi no le quita el sonido
     * a YouTube, Spotify, etc.
     */
    private fun syncMute() {
        val othersPlaying = try { am.isMusicActive } catch (_: Exception) { false } ||
            SystemClock.elapsedRealtime() < muteHoldUntil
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
        override fun onRmsChanged(rmsdB: Float) {
            // Con el micro amplificado la barrita la mueve Mic.
            if (source == null) RikaState.setLevel(((rmsdB + 2f) / 12f).coerceIn(0f, 1f))
        }
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {
            // Con el micro amplificado algunos reconocedores esperan a que se acabe el audio.
            if (source != null) {
                main.removeCallbacks(endOfAudio)
                main.post(endOfAudio)
            }
        }
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            val t = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
            if (t.isNullOrBlank()) return
            listener.onPartial(t)
            if (t != lastPartial) {
                lastPartial = t
                main.removeCallbacks(fromPartial)
                main.postDelayed(fromPartial, if (source != null) PARTIAL_WAIT_BOOST_MS else PARTIAL_WAIT_MS)
            }
        }

        override fun onResults(results: Bundle?) {
            main.removeCallbacks(watchdog)
            if (!active) return
            quickFails = 0
            clientErrors = 0
            main.removeCallbacks(fromPartial)
            lastPartial = ""
            val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                ?.filter { it.isNotBlank() }.orEmpty()
            if (source != null && list.isNotEmpty()) stuck = 0
            endSource(if (list.isEmpty()) Outcome.SILENCE else Outcome.HEARD)
            if (list.isNotEmpty()) listener.onHeard(list)
            if (active) restart(60)
        }

        override fun onError(error: Int) {
            main.removeCallbacks(watchdog)
            if (!active) return
            // Si ya iba oyendo algo, mejor usar eso que perderlo.
            if (lastPartial.isNotBlank() && error != SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                main.removeCallbacks(fromPartial)
                finishFromPartial()
                return
            }
            val lasted = SystemClock.elapsedRealtime() - sessionStart
            endSource(
                when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> Outcome.SILENCE
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> Outcome.CANCELLED
                    else -> Outcome.ERROR
                }
            )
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
        private const val PARTIAL_WAIT_MS = 4_000L       // micro normal: el reconocedor casi siempre termina antes
        private const val PARTIAL_WAIT_BOOST_MS = 2_200L // micro amplificado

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
