package com.gaby.rika

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer

/**
 * Los "oidos" de Rika: el reconocedor de voz del celular con el microfono normal, escuchando sin
 * parar. Todo corre en el hilo principal (asi lo exige SpeechRecognizer).
 *
 * Contesta en cuanto terminas la frase (~0,5 s de silencio), sin esperar a que el reconocedor se
 * decida solo; si la frase quedo a medias ("pon la canción de…"), te espera un poquito mas.
 */
class Ears(private val ctx: Context, private val prefs: Prefs, private val listener: Listener) {

    interface Listener {
        /** Frases oidas (varias alternativas, la mas probable primero). */
        fun onHeard(alternatives: List<String>)
        fun onPartial(text: String)
        fun onEarsProblem(message: String, fatal: Boolean)

        /** ¿La frase va para Rika? Entonces se contesta en cuanto dejas de hablar. */
        fun isForRika(text: String): Boolean
    }

    private val main = Handler(Looper.getMainLooper())
    private val am = ctx.getSystemService(AudioManager::class.java)
    private var sr: SpeechRecognizer? = null
    private var active = false
    private var held = false
    private var onDeviceFailed = false
    private var weMuted = false
    private var muteHoldUntil = 0L
    private var routedBt = false

    private var sessionStart = 0L
    private var quickFails = 0
    private var clientErrors = 0
    private var lastPartial = ""
    private var partialAt = 0L
    private var loudAt = 0L
    private var endOfSpeechAt = 0L
    private var rmsFloor = 0f
    private var lastRmsAt = 0L
    private var spokeMs = 0L        // cuanto has hablado en esta escucha (segun el volumen)
    private var askedFinal = false  // ya se le pidio al reconocedor su resultado (dejaste de hablar)
    private var normalErrors = 0    // errores seguidos del reconocedor (para avisar)
    private var heardBegin = false  // el reconocedor dijo que empezaste a hablar
    private var normalKeys: List<String> = emptyList() // reconocedores a probar (ver [normalCandidates])
    private var normalIdx = 0
    private var hardErrors = 0      // fallas seguidas que no son silencio: se prueba otro reconocedor

    // ---- Salud del reconocedor (para no quedarse sorda sin avisar)
    private var gotCallback = false // el reconocedor ya dio señales en esta escucha
    private var sawPartial = false  // mostro algo de lo que oia
    private var hangs = 0           // se colgo sin dar ninguna señal
    private var deaf = 0            // hablaste fuerte y no entendio nada, varias veces seguidas
    private var state = ""          // lo que se ve en la app: escuchando, error...
    private val warned = HashSet<String>()
    private var levelMin = Float.MAX_VALUE
    private var levelMax = -Float.MAX_VALUE
    private var levelCount = 0
    private var levelSince = 0L
    private var flatWindows = 0

    private val restartRunnable = Runnable { startSession() }
    private val watchdog = Runnable {
        // Algunos reconocedores se cuelgan sin avisar: se usa lo que llevaba oido y se reinicia.
        if (lastPartial.isNotBlank()) finishFromPartial() else {
            try { sr?.cancel() } catch (_: Exception) {}
            recreate()
            hang("se quedó trabado")
            restart(300)
        }
    }

    /** Se le pidio escuchar y en unos segundos no dio ni una señal: no arranco (o se colgo). */
    private val readyCheck = Runnable {
        if (!active || gotCallback) return@Runnable
        main.removeCallbacks(watchdog)
        try { sr?.cancel() } catch (_: Exception) {}
        recreate()
        hang("no arrancó")
        restart(500)
    }

    /**
     * Revisa cada 0,1 s si ya terminaste de hablar para contestar de inmediato. Si lo que va
     * oyendo es para Rika, contesta con eso; si no (o el reconocedor no muestra lo que va oyendo),
     * le pide su resultado final en ese momento en vez de esperar a que se decida solo.
     */
    private val endpointCheck = object : Runnable {
        override fun run() {
            if (!active) return
            val now = SystemClock.elapsedRealtime()
            val quiet = now - loudAt
            val spoke = spokeMs >= SPOKE_MS
            if (lastPartial.isNotBlank()) {
                val stable = now - partialAt
                if (listener.isForRika(lastPartial)) {
                    val w = waitFor(commandOf(lastPartial))
                    if ((quiet >= w.quietMs && stable >= w.settleMs) || stable >= w.stableMs ||
                        (w.trustEnd && endOfSpeechAt >= partialAt && now - endOfSpeechAt >= FINAL_WAIT_MS)
                    ) {
                        finishFromPartial()
                        return
                    }
                } else if (isWakeOnly(lastPartial)) {
                    // Solo dijiste «Mia»: si no sigues hablando, suena el «ding» y te escucha.
                    if ((quiet >= WAKE_QUIET_MS && stable >= WAKE_QUIET_MS) || stable >= WAKE_STABLE_MS) {
                        finishFromPartial()
                        return
                    }
                } else if (stable >= OTHER_WAIT_MS) {
                    finishFromPartial()
                    return
                } else if (spoke && quiet >= OTHER_QUIET_MS && stable >= OTHER_QUIET_MS) {
                    askFinal()
                }
            } else if (spoke && heardBegin && quiet >= NO_TEXT_QUIET_MS) {
                askFinal()
            }
            if (spoke || lastPartial.isNotBlank()) main.postDelayed(this, 100)
        }
    }

    /** Dejaste de hablar: el reconocedor da ya su resultado (con todas sus alternativas). */
    private fun askFinal() {
        if (askedFinal) return
        askedFinal = true
        val started = sessionStart
        try { sr?.stopListening() } catch (_: Exception) {}
        // Si aun asi no contesta, se usa lo que llevaba oido (o se vuelve a escuchar: nunca se queda trabada).
        main.postDelayed({
            if (!active || sessionStart != started) return@postDelayed
            if (lastPartial.isNotBlank()) finishFromPartial() else {
                main.removeCallbacks(watchdog)
                try { sr?.cancel() } catch (_: Exception) {}
                restart(60)
            }
        }, FINAL_GRACE_MS)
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

    /** Suelta el microfono (p. ej. mientras pruebas el micro en la app) y no lo retoma hasta [hold] false. */
    fun hold(on: Boolean) {
        held = on
        if (on) {
            pause()
            destroyRecognizer()
        }
    }

    fun resume() {
        if (active || held) return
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
        showInfo()
    }

    fun pause() {
        if (!active) return
        active = false
        main.removeCallbacks(restartRunnable)
        main.removeCallbacks(watchdog)
        main.removeCallbacks(endpointCheck)
        main.removeCallbacks(musicWatch)
        main.removeCallbacks(readyCheck)
        lastPartial = ""
        try { sr?.cancel() } catch (_: Exception) {}
        RikaState.setLevel(0f)
        unmute()
    }

    /** Ajustes cambiaron: se crea un reconocedor nuevo. */
    fun reload() {
        held = false // los ajustes se cambian fuera de la prueba del micro: nunca se queda sorda por eso
        onDeviceFailed = false
        quickFails = 0; clientErrors = 0; normalErrors = 0
        normalKeys = emptyList(); normalIdx = 0; hardErrors = 0
        hangs = 0; deaf = 0; flatWindows = 0; levelSince = 0; warned.clear(); state = ""
        val was = active
        pause()
        destroyRecognizer()
        unrouteBt()
        if (was) resume() else showInfo()
    }

    fun destroy() {
        pause()
        destroyRecognizer()
        unrouteBt()
    }

    private fun unrouteBt() {
        if (routedBt) Mic.routeBluetooth(ctx, prefs.micDevice, on = false)
        routedBt = false
    }

    private fun showInfo() {
        RikaState.setEars(
            if (!active) "" else "🎙 Micrófono normal · " +
                normalKey().let { if (it.isEmpty()) "reconocedor del celular" else serviceName(ctx, it) } +
                (if (prefs.offlineAsr && !onDeviceFailed) " (sin internet)" else "") +
                if (state.isEmpty()) "" else " · $state"
        )
    }

    private fun setState(s: String) {
        if (s == state) return
        state = s
        showInfo()
    }

    /** Una falla nueva se avisa en la conversacion en seguida (una vez por tipo), para saber por que no oye. */
    private fun warnOnce(key: String, message: String) {
        if (warned.add(key)) listener.onEarsProblem(message, fatal = false)
    }

    /** Señal de vida del reconocedor. */
    private fun alive() {
        if (gotCallback) return
        gotCallback = true
        hangs = 0
        main.removeCallbacks(readyCheck)
    }

    /** El reconocedor se colgo: a la segunda seguida se cambia por otro. */
    private fun hang(why: String) {
        setState("⚠ $why")
        if (++hangs >= HANGS) {
            hangs = 0
            switchRecognizer(why)
        }
    }

    /**
     * Te oyo hablar (la barrita subio un buen rato) y aun asi dijo que no entendio nada: varias
     * veces seguidas es que esta sordo (p. ej. "sin internet" sin el español descargado).
     */
    private fun checkDeaf() {
        val music = try { am.isMusicActive } catch (_: Exception) { false }
        if (spokeMs < DEAF_SPOKE_MS || sawPartial || music) return
        if (++deaf >= DEAF_TIMES) {
            deaf = 0
            switchRecognizer("te oía hablar pero no entendía nada")
        }
    }

    /**
     * ¿Le llega sonido al micro? Si en 2 minutos la barrita no se movio nada, se avisa (puede
     * estar apagado el «Acceso al micrófono» o usandolo otra app).
     */
    private fun trackLevel(rmsdB: Float, now: Long) {
        if (levelSince == 0L) levelSince = now
        levelMin = minOf(levelMin, rmsdB)
        levelMax = maxOf(levelMax, rmsdB)
        levelCount++
        if (now - levelSince < FLAT_WINDOW_MS) return
        val flat = levelCount >= 100 && levelMax - levelMin < 0.5f
        flatWindows = if (flat) flatWindows + 1 else 0
        if (flatWindows >= 2) {
            setState("⚠ no me llega sonido")
            warnOnce("flat", "En 2 minutos no me llegó nada de sonido del micrófono (la barrita 🎤 no se movió). " +
                "Si me hablaste, revisa en los ajustes rápidos que «Acceso al micrófono» esté activado, que ninguna otra " +
                "app lo esté usando (grabadora, llamada) y que la app de Google tenga permiso de micrófono.")
        }
        levelSince = now; levelMin = Float.MAX_VALUE; levelMax = -Float.MAX_VALUE; levelCount = 0
    }

    // ================================================================ Escuchar

    private fun startSession() {
        if (!active) return
        main.removeCallbacks(restartRunnable)
        main.removeCallbacks(watchdog)
        main.removeCallbacks(endpointCheck)
        try {
            lastPartial = ""
            endOfSpeechAt = 0
            spokeMs = 0
            askedFinal = false
            heardBegin = false
            gotCallback = false
            sawPartial = false
            main.removeCallbacks(readyCheck)
            val r = recognizer()
            syncMute()
            sessionStart = SystemClock.elapsedRealtime()
            loudAt = sessionStart
            r.startListening(recognizerIntent(ctx, prefs, preferOffline = prefs.offlineAsr && !onDeviceFailed))
            main.postDelayed(watchdog, 30_000)
            main.postDelayed(readyCheck, READY_MS)
        } catch (e: Exception) {
            recreate()
            hardError("no arrancó: ${e.javaClass.simpleName}")
            restart(1500)
        }
    }

    private fun restart(delayMs: Long) {
        main.removeCallbacks(restartRunnable)
        if (active) main.postDelayed(restartRunnable, delayMs)
    }

    private fun recognizer(): SpeechRecognizer {
        sr?.let { return it }
        val r = normalRecognizer()
        r.setRecognitionListener(callbacks)
        sr = r
        return r
    }

    private fun recreate() = destroyRecognizer()

    // ---- Que reconocedor se usa

    private fun normalKey(): String {
        if (normalKeys.isEmpty()) normalKeys = normalCandidates(ctx, prefs)
        return normalKeys.getOrElse(normalIdx) { "" }
    }

    /** "" es el del celular (o el de sin internet, si lo pediste); si no, uno instalado (p. ej. el de Google). */
    private fun normalRecognizer(): SpeechRecognizer {
        val key = normalKey()
        if (key.isNotEmpty()) try { return createRecognizer(ctx, key) } catch (_: Exception) {}
        return newRecognizer(ctx, prefs, onDeviceFailed)
    }

    /**
     * Una falla que no es silencio (el reconocedor no arranca, no tiene español, se desconecta,
     * no deja usar el micro...). Varias seguidas: se cambia al siguiente reconocedor del celular.
     */
    private fun hardError(why: String) {
        setState("⚠ $why")
        if (++hardErrors < HARD_ERRORS) return
        hardErrors = 0
        switchRecognizer(why)
    }

    /** Este reconocedor no sirve ahorita: primero sin "sin internet"; luego el siguiente del celular. */
    private fun switchRecognizer(why: String) {
        hardErrors = 0; hangs = 0; deaf = 0
        if (normalKey().isEmpty() && prefs.offlineAsr && !onDeviceFailed) {
            onDeviceFailed = true
            recreate()
            listener.onEarsProblem("El reconocimiento sin internet no funcionó ($why); uso el normal, con internet.", fatal = false)
            showInfo()
            return
        }
        if (normalKeys.size <= 1) {
            recreate()
            warnOnce("only:$why", "El reconocedor de voz del celular no funciona bien ($why) y no hay otro instalado. " +
                "Actualiza la app de Google y revisa que tenga permiso de micrófono.")
            return
        }
        normalIdx = (normalIdx + 1) % normalKeys.size
        recreate()
        val name = normalKey().let { if (it.isEmpty()) "el del celular" else serviceName(ctx, it) }
        listener.onEarsProblem("El reconocedor de voz no me dejaba escucharte ($why); ahora pruebo con $name.", fatal = false)
        setState("")
    }

    /** Este reconocedor si te entiende: se recuerda para la proxima vez. */
    private fun normalWorks() {
        hardErrors = 0; hangs = 0; deaf = 0
        setState("✔ te entendí")
        val key = normalKey()
        if (key != prefs.normalRecognizer) prefs.normalRecognizer = key
    }

    private fun destroyRecognizer() {
        try { sr?.destroy() } catch (_: Exception) {}
        sr = null
    }

    /** Ya terminaste: se contesta con lo que el reconocedor iba oyendo, sin esperar su resultado final. */
    private fun finishFromPartial() {
        val text = lastPartial.trim()
        lastPartial = ""
        main.removeCallbacks(endpointCheck)
        if (!active || text.isEmpty()) return
        main.removeCallbacks(watchdog)
        try { sr?.cancel() } catch (_: Exception) {}
        listener.onHeard(listOf(text))
        if (active) restart(60)
    }

    private val callbacks = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            alive()
            if (!state.startsWith("✔")) setState("✔ escuchando")
        }

        override fun onBeginningOfSpeech() {
            alive()
            heardBegin = true
            // Mientras hablas, el vigilante espera un poco mas.
            main.removeCallbacks(watchdog)
            main.postDelayed(watchdog, 45_000)
        }

        override fun onRmsChanged(rmsdB: Float) {
            alive()
            RikaState.setLevel(((rmsdB + 2f) / 12f).coerceIn(0f, 1f))
            // Fondo aprendido: lo que pase de el por 4 dB es que sigues hablando.
            rmsFloor = if (rmsdB < rmsFloor) rmsFloor * 0.7f + rmsdB * 0.3f else rmsFloor * 0.995f + rmsdB * 0.005f
            val now = SystemClock.elapsedRealtime()
            val dt = (now - lastRmsAt).coerceIn(0L, 100L)
            lastRmsAt = now
            trackLevel(rmsdB, now)
            if (rmsdB > rmsFloor + 4f) {
                loudAt = now
                val was = spokeMs
                spokeMs += dt
                // Empezaste a hablar: se vigila cuando terminas (aunque el reconocedor no muestre nada).
                if (was < SPOKE_MS && spokeMs >= SPOKE_MS && lastPartial.isBlank() && active) {
                    main.removeCallbacks(endpointCheck)
                    main.postDelayed(endpointCheck, 100)
                }
            }
        }

        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {
            endOfSpeechAt = SystemClock.elapsedRealtime()
        }

        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            val t = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
            if (t.isNullOrBlank() || !active) return
            alive()
            hardErrors = 0
            deaf = 0
            sawPartial = true
            listener.onPartial(t)
            if (t != lastPartial) {
                lastPartial = t
                partialAt = SystemClock.elapsedRealtime()
            }
            main.removeCallbacks(endpointCheck)
            main.postDelayed(endpointCheck, 100)
        }

        override fun onResults(results: Bundle?) {
            main.removeCallbacks(watchdog)
            main.removeCallbacks(endpointCheck)
            alive()
            if (!active) return
            quickFails = 0
            clientErrors = 0
            normalErrors = 0
            val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                ?.map { it.trim() }?.filter { it.isNotBlank() }.orEmpty()
            val heard = list.ifEmpty { listOfNotNull(lastPartial.trim().ifBlank { null }) }
            lastPartial = ""
            if (heard.isNotEmpty()) {
                normalWorks()
                listener.onHeard(heard)
            } else {
                checkDeaf()
            }
            if (active) restart(60)
        }

        override fun onError(error: Int) {
            main.removeCallbacks(watchdog)
            main.removeCallbacks(endpointCheck)
            alive()
            if (!active) return
            // Si ya iba oyendo algo, mejor usar eso que perderlo.
            if (lastPartial.isNotBlank() && error != SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                finishFromPartial()
                return
            }
            val lasted = SystemClock.elapsedRealtime() - sessionStart
            if (error != SpeechRecognizer.ERROR_CLIENT) clientErrors = 0
            if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                normalErrors = 0
                hardErrors = 0 // escucho (aunque fuera silencio): no son fallas seguidas
                if (state.startsWith("⚠") && state != "⚠ no me llega sonido") setState("✔ escuchando")
                checkDeaf()
            } else {
                setState("⚠ ${errorName(error)}")
                // Que se vea en la conversacion por que no te oye (y sigue reintentando solo).
                if (++normalErrors == 3) {
                    warnOnce("err$error", "El reconocedor de voz del celular no me deja escuchar (${errorName(error)}). Sigo intentando.")
                }
            }
            when (error) {
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                    // Silencio: normal. Si falla al instante muchas veces, se espera un poco.
                    if (lasted < 1000) quickFails++ else quickFails = 0
                    restart(if (quickFails > 3) minOf(10_000L, 500L * quickFails) else 60)
                }
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                    hardError(errorName(error))
                    recreate(); restart(600)
                }
                SpeechRecognizer.ERROR_CLIENT -> {
                    hardError(errorName(error))
                    clientErrors++
                    if (clientErrors >= 3) { recreate(); clientErrors = 0 }
                    restart(300)
                }
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> if (hasMicPermission()) {
                    // Rika si tiene permiso: es el reconocedor el que no deja (algunos Samsung, o Android
                    // si Rika se encendio sola en segundo plano). Se avisa y se prueba otro.
                    warnOnce("perm", "El reconocedor de voz dice que no tiene permiso de micrófono. Revisa que la app de Google " +
                        "tenga permiso de micrófono; si Rika se encendió sola, ábrela y vuelve a activarla.")
                    hardError(errorName(error))
                    recreate(); restart(1000)
                } else {
                    noPermission()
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
                    if (prefs.offlineAsr && !onDeviceFailed) languageFailed() else {
                        hardError(errorName(error))
                        recreate()
                    }
                    restart(500)
                }
                else -> {
                    hardError(errorName(error))
                    recreate(); restart(1000)
                }
            }
        }
    }

    private fun hasMicPermission() = ctx.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun noPermission() {
        pause()
        listener.onEarsProblem("Rika no tiene permiso de micrófono.", fatal = true)
    }

    private fun languageFailed() {
        if (prefs.offlineAsr && !onDeviceFailed) {
            onDeviceFailed = true
            listener.onEarsProblem("El reconocimiento sin internet no tiene español; uso el normal.", fatal = false)
        }
        recreate()
    }

    // ================================================================ Pitido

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

    companion object {
        // Frases para Rika que ya se ven completas: se contesta rapido.
        private const val QUIET_MS = 500L          // silencio para contestar
        private const val SETTLE_MS = 350L         // y que el texto ya no cambie (para no comerse la ultima palabra)
        private const val STABLE_MS = 800L         // el texto ya no cambia (con ruido o musica de fondo)
        // Frases a medias ("pon la canción de…"): se espera un poco mas a que sigas.
        private const val UNFINISHED_QUIET_MS = 1_000L
        private const val UNFINISHED_STABLE_MS = 1_600L
        private const val WAKE_QUIET_MS = 800L     // solo «Mia»: un momentito por si sigues hablando
        private const val WAKE_STABLE_MS = 1_300L
        private const val FINAL_WAIT_MS = 150L     // tras el fin de voz que marca el reconocedor
        private const val OTHER_QUIET_MS = 600L    // frases que no son para Rika: sin prisa
        private const val OTHER_WAIT_MS = 3_500L
        private const val SPOKE_MS = 300L          // tanto volumen de voz = hablaste
        private const val FINAL_GRACE_MS = 2_000L  // tras pedir el resultado, lo que se le espera
        private const val HARD_ERRORS = 4          // fallas seguidas para cambiar de reconocedor
        private const val NO_TEXT_QUIET_MS = 800L  // sin texto todavia: el silencio que se espera para pedir el resultado
        private const val READY_MS = 6_000L        // si en esto no da ninguna señal, se colgo
        private const val HANGS = 2                // veces colgado seguidas para cambiar de reconocedor
        private const val DEAF_SPOKE_MS = 900L     // hablaste al menos esto (segun la barrita)...
        private const val DEAF_TIMES = 4           // ...y no entendio nada, tantas veces seguidas
        private const val FLAT_WINDOW_MS = 60_000L

        /** Cuanto esperar a que termines: silencio + texto quieto, o solo texto quieto. */
        data class Wait(val quietMs: Long, val settleMs: Long, val stableMs: Long, val trustEnd: Boolean)

        private val fast = Wait(QUIET_MS, SETTLE_MS, STABLE_MS, trustEnd = true)
        private val slow = Wait(UNFINISHED_QUIET_MS, UNFINISHED_QUIET_MS, UNFINISHED_STABLE_MS, trustEnd = false)

        /** Palabras con las que una frase no termina: si va en una de estas, vas a seguir hablando. */
        private val goesOn = setOf(
            "de", "del", "la", "el", "los", "las", "lo", "un", "una", "unos", "unas", "al", "a", "en", "con", "por",
            "para", "sin", "sobre", "entre", "hasta", "desde", "hacia", "y", "e", "o", "u", "ni", "pero", "que", "porque",
            "mi", "mis", "tu", "tus", "su", "sus", "nuestra", "nuestro", "me", "te", "se", "le", "les", "nos", "muy",
            "pon", "ponme", "ponle", "reproduce", "reproduceme", "abre", "abreme", "cierra", "busca", "buscame",
            "dime", "dame", "cuentame", "quiero", "eh", "em", "mm", "mmm", "ehh",
        )

        /** La frase para Rika, sin su nombre ("Mia, pon música" → "pon música"). */
        fun commandOf(text: String): String = Wake.find(text)?.command ?: text

        /** ¿Dijiste solo «Mia» (sin pregunta todavía)? */
        fun isWakeOnly(text: String): Boolean = Wake.find(text)?.command?.isBlank() == true

        /** Cuanto esperar segun como va la frase. */
        fun waitFor(command: String): Wait {
            val ws = Wake.norm(command).split(' ').filter { it.isNotBlank() }
            return if (ws.isEmpty() || ws.last() in goesOn) slow else fast
        }

        fun errorName(error: Int): String = when (error) {
            SpeechRecognizer.ERROR_AUDIO -> "otra app está usando el micrófono"
            SpeechRecognizer.ERROR_CLIENT -> "error del cliente"
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "sin permiso de micrófono"
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "sin internet"
            SpeechRecognizer.ERROR_SERVER -> "falla del servidor de voz"
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "el reconocedor está ocupado"
            SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> "demasiadas peticiones"
            SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "no tiene español"
            SpeechRecognizer.ERROR_NO_MATCH -> "no entendió nada"
            SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no oyó voz"
            11 -> "se desconectó"
            else -> "error $error"
        }

        fun newRecognizer(ctx: Context, prefs: Prefs, onDeviceFailed: Boolean = false): SpeechRecognizer {
            val onDevice = prefs.offlineAsr && !onDeviceFailed && Build.VERSION.SDK_INT >= 33 &&
                SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)
            return if (onDevice && Build.VERSION.SDK_INT >= 33) SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
            else SpeechRecognizer.createSpeechRecognizer(ctx)
        }

        /**
         * Un reconocedor por su nombre: "" el normal del celular o uno instalado ("paquete/clase").
         * Lanza excepcion si no se puede.
         */
        fun createRecognizer(ctx: Context, key: String): SpeechRecognizer =
            if (key.isEmpty()) SpeechRecognizer.createSpeechRecognizer(ctx)
            else SpeechRecognizer.createSpeechRecognizer(ctx, ComponentName.unflattenFromString(key) ?: throw IllegalArgumentException(key))

        /** Los reconocedores de voz instalados ("paquete/clase" y nombre), los de Google primero. */
        fun recognitionServices(ctx: Context): List<Pair<String, String>> {
            val pm = ctx.packageManager
            val intent = Intent(RecognitionService.SERVICE_INTERFACE)
            val list = try {
                if (Build.VERSION.SDK_INT >= 33) pm.queryIntentServices(intent, PackageManager.ResolveInfoFlags.of(0))
                else @Suppress("DEPRECATION") pm.queryIntentServices(intent, 0)
            } catch (_: Exception) {
                emptyList()
            }
            val found = list.mapNotNull { ri ->
                val si = ri.serviceInfo ?: return@mapNotNull null
                val name = try { ri.loadLabel(pm)?.toString() } catch (_: Exception) { null }
                ComponentName(si.packageName, si.name).flattenToString() to (name?.ifBlank { null } ?: si.packageName)
            }
            return orderServices(found)
        }

        /** Primero los de Google (los que mejor suelen entender), sin repetir. */
        fun orderServices(list: List<Pair<String, String>>): List<Pair<String, String>> {
            val preferred = listOf("com.google.android.tts", "com.google.android.as", "com.google.android.googlequicksearchbox")
            fun rank(key: String) = preferred.indexOf(key.substringBefore('/')).let { if (it < 0) preferred.size else it }
            return list.distinctBy { it.first }.sortedBy { rank(it.first) }
        }

        /**
         * Reconocedores para el micro normal, en orden: el que ya funciono, el del celular y los
         * demas instalados (los de Google primero). Si uno falla varias veces se usa el siguiente.
         */
        fun normalCandidates(ctx: Context, prefs: Prefs): List<String> =
            orderNormal(prefs.normalRecognizer, recognitionServices(ctx).map { it.first })

        fun orderNormal(saved: String, services: List<String>): List<String> =
            (listOfNotNull(saved.takeIf { it.isNotEmpty() && it in services }) + "" + services).distinct()

        /** Nombre de un reconocedor instalado ("paquete/clase"). */
        fun serviceName(ctx: Context, key: String): String =
            if (key.isEmpty()) "el reconocedor del celular"
            else recognitionServices(ctx).firstOrNull { it.first == key }?.second ?: key.substringBefore('/')

        /** Pedido al reconocedor de voz. */
        fun recognizerIntent(ctx: Context, prefs: Prefs, preferOffline: Boolean = prefs.offlineAsr) =
            Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, prefs.language)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
                putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.packageName)
                // Solo si se puede: pedirlo sin tener el español descargado deja al reconocedor sordo.
                if (preferOffline) putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                // Le dice al reconocedor que espere «Mia» (no todos lo usan; a los demas no les afecta).
                if (Build.VERSION.SDK_INT >= 33) putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, arrayListOf("Mia"))
            }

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
