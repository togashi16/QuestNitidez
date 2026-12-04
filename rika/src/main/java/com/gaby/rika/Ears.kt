package com.gaby.rika

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.util.Locale
import java.util.concurrent.Executors

/**
 * Los "oidos" de Rika. Todo corre en el hilo principal (asi lo exige SpeechRecognizer).
 *
 * Dos formas de escuchar:
 *  - Normal: el reconocedor de Android usa el microfono y escucha sin parar.
 *  - Micro de Rika (Android 13+, para «solo mi voz» o mas sensibilidad): Rika graba ella misma,
 *    detecta cuando hablas y solo entonces le pasa tu frase al reconocedor. Al terminar compara
 *    la frase con tu huella de voz y, si no eres tu, la ignora.
 *    Si el reconocedor del celular no acepta el micro de Rika, con «solo mi voz» Gemini pasa a
 *    texto tus frases (solo las que tienen tu voz): ver [CloudEars].
 *
 * En las dos, en cuanto dejas de hablar (~0,7 s) contesta, sin esperar a que el reconocedor se
 * decida solo.
 */
class Ears(private val ctx: Context, private val prefs: Prefs, private val listener: Listener) {

    interface Listener {
        /** Frases oidas (varias alternativas, la mas probable primero). */
        fun onHeard(alternatives: List<String>)
        fun onPartial(text: String)
        fun onEarsProblem(message: String, fatal: Boolean)

        /** ¿La frase va para Rika? Entonces se contesta en cuanto dejas de hablar. */
        fun isForRika(text: String): Boolean

        /** Oyo una frase pero no era tu voz ([similarity] -1: muy corta para saber). */
        fun onNotYourVoice(text: String, similarity: Int, needed: Int)
    }

    private val main = Handler(Looper.getMainLooper())
    private val am = ctx.getSystemService(AudioManager::class.java)
    private var sr: SpeechRecognizer? = null
    private var srOwn = false // el reconocedor actual es para el micro de Rika
    private var active = false
    private var held = false
    private var onDeviceFailed = false
    private var weMuted = false
    private var muteHoldUntil = 0L
    private var routedBt = false

    // ---- Modo normal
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
    private var normalErrors = 0    // errores seguidos del reconocedor normal (para avisar)
    private var micStoppedAt = 0L   // el micro de Rika se acaba de soltar
    private var heardBegin = false  // el reconocedor dijo que empezaste a hablar
    private var normalKeys: List<String> = emptyList() // reconocedores para el modo normal (ver [normalCandidates])
    private var normalIdx = 0
    private var hardErrors = 0      // fallas seguidas que no son silencio: se prueba otro reconocedor

    // ---- Micro de Rika
    private var own = false
    private var ownOff = false // fallo en esta corrida: modo normal hasta recargar
    private var mic: Mic? = null
    private var micGen = 0
    private var session: OwnSession? = null
    private var source: ParcelFileDescriptor? = null
    private val endedEarly = LinkedHashMap<Int, Mic.Utterance>()
    private var profile: List<Voiceprint.Sample> = emptyList()
    private var deaf = 0
    private var errors = 0
    private var starved = 0
    private var busyRetryFor = -1

    // ---- Gemini pasa tu voz a texto
    private val cloudTimes = ArrayDeque<Long>()
    private var cloudFails = 0
    private var cloudWaiting: Pair<String, Long>? = null // llego mientras Rika no escuchaba

    private class OwnSession(val id: Int, val startedAt: Long) {
        var results: List<String>? = null
        var partial = ""
        var error = 0
        var utt: Mic.Utterance? = null
        var endAt = 0L
        var timedOut = false
        var waitingVoice = false
        var voiceTimedOut = false
        var done = false
    }

    private val restartRunnable = Runnable { startSession() }
    private val watchdog = Runnable {
        // Algunos reconocedores se cuelgan sin avisar: se usa lo que llevaba oido y se reinicia.
        if (lastPartial.isNotBlank()) finishFromPartial() else {
            recreate()
            restart(300)
        }
    }

    /**
     * Modo normal: revisa cada 0,1 s si ya dejaste de hablar para contestar de inmediato. Si lo
     * que va oyendo es para Rika, contesta con eso; si no (o el reconocedor no muestra lo que va
     * oyendo), le pide su resultado final en ese momento en vez de esperar a que se decida solo.
     */
    private val endpointCheck = object : Runnable {
        override fun run() {
            if (!active || own) return
            val now = SystemClock.elapsedRealtime()
            val quiet = now - loudAt
            val spoke = spokeMs >= SPOKE_MS
            if (lastPartial.isNotBlank()) {
                val stable = now - partialAt
                if (listener.isForRika(lastPartial)) {
                    if ((stable >= QUIET_MS && quiet >= QUIET_MS) || stable >= STABLE_MS ||
                        (endOfSpeechAt >= partialAt && now - endOfSpeechAt >= FINAL_WAIT_MS)
                    ) {
                        finishFromPartial()
                        return
                    }
                } else if (stable >= OTHER_WAIT_MS) {
                    finishFromPartial()
                    return
                } else if (spoke && quiet >= QUIET_MS && stable >= QUIET_MS) {
                    askFinal()
                }
            } else if (spoke && heardBegin && quiet >= QUIET_MS) {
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
            if (!active || own || sessionStart != started) return@postDelayed
            if (lastPartial.isNotBlank()) finishFromPartial() else {
                main.removeCallbacks(watchdog)
                try { sr?.cancel() } catch (_: Exception) {}
                restart(60)
            }
        }, FINAL_GRACE_MS)
    }

    private val ownWatchdog = Runnable {
        session?.let {
            it.timedOut = true
            it.voiceTimedOut = true
            if (it.results == null) it.results = emptyList()
            tryDeliver(it)
        }
        recreate()
    }

    private val ownResultTimeout = Runnable { session?.let { it.timedOut = true; tryDeliver(it) } }

    /** Cada segundo: si otra app empezo a sonar (YouTube, musica...), se le devuelve el volumen. */
    private val musicWatch = object : Runnable {
        override fun run() {
            if (!active) return
            syncMute()
            main.postDelayed(this, 1000)
        }
    }

    val isActive get() = active

    /** Rika escucha con su propio micro (lo puede dejar encendido mientras suena el «ding»). */
    val listensWithOwnMic get() = active && own


    /** No silenciar multimedia por un rato (Rika acaba de poner musica). */
    fun holdMute(ms: Long) {
        muteHoldUntil = SystemClock.elapsedRealtime() + ms
        if (weMuted) unmute()
    }

    /** Suelta el microfono (p. ej. mientras entrenas tu voz en la app) y no lo retoma hasta [hold] false. */
    fun hold(on: Boolean) {
        held = on
        if (on) {
            pause()
            destroyRecognizer()
            mic = null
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
        own = useOwnMic()
        when {
            own -> startOwn()
            // Recien se solto el micro de Rika: un momentito para que el reconocedor lo encuentre libre.
            SystemClock.elapsedRealtime() - micStoppedAt < MIC_RELEASE_MS -> restart(MIC_RELEASE_MS)
            else -> startSession()
        }
        showInfo()
        // Una frase que Gemini termino de pasar a texto justo cuando Rika no escuchaba (p. ej. tras el «¿Sí?»).
        cloudWaiting?.let { (text, at) ->
            cloudWaiting = null
            if (own && cloud() && SystemClock.elapsedRealtime() - at < CLOUD_KEEP_MS) main.post { if (active) listener.onHeard(listOf(text)) }
        }
    }

    fun pause() {
        if (!active) return
        active = false
        main.removeCallbacks(restartRunnable)
        main.removeCallbacks(watchdog)
        main.removeCallbacks(endpointCheck)
        main.removeCallbacks(musicWatch)
        main.removeCallbacks(ownWatchdog)
        main.removeCallbacks(ownResultTimeout)
        lastPartial = ""
        try { sr?.cancel() } catch (_: Exception) {}
        closeOwn()
        endedEarly.clear()
        stopMic()
        RikaState.setLevel(0f)
        unmute()
    }

    private fun stopMic() {
        mic?.let {
            if (it.isRunning) micStoppedAt = SystemClock.elapsedRealtime()
            it.stop()
        }
    }

    /** Ajustes cambiaron: se crea un reconocedor nuevo. */
    fun reload() {
        held = false // los ajustes se cambian fuera del entrenamiento: nunca se queda sorda por eso
        onDeviceFailed = false
        ownOff = false
        deaf = 0; errors = 0; starved = 0
        quickFails = 0; clientErrors = 0; normalErrors = 0
        cloudFails = 0
        normalKeys = emptyList(); normalIdx = 0; hardErrors = 0
        val was = active
        pause()
        destroyRecognizer()
        mic = null
        unrouteBt()
        if (was) resume() else showInfo()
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

    private fun lockOn() = Mic.canBoost() && prefs.voiceLock && prefs.voiceProfile.isNotBlank()

    /** El reconocedor del celular no acepta el micro de Rika: tus frases las pasa a texto Gemini. */
    private fun cloud() = prefs.pipeRecognizer == Prefs.PIPE_GEMINI

    /**
     * Rika graba ella misma (Android 13+): para «solo mi voz» o para subir la sensibilidad (esto
     * ultimo no con Gemini: le mandaria todo lo que oye).
     */
    private fun useOwnMic() = Mic.canBoost() && !ownOff && !prefs.ownMicBroken &&
        (lockOn() || (prefs.micGain > 10 && !cloud()))

    private fun showInfo(extra: String = "") {
        val base = when {
            !active -> ""
            own && lockOn() && cloud() -> "🔒 Solo tu voz (exigencia ${strictName(prefs.voiceStrict)}) · Gemini la pasa a texto"
            own && lockOn() -> "🔒 Solo tu voz (exigencia ${strictName(prefs.voiceStrict)})"
            own -> "🎙 Micrófono de Rika ×" + String.format(Locale("es"), "%.1f", prefs.micGain / 10f)
            else -> "🎙 Micrófono normal" + normalKey().let { if (it.isEmpty()) "" else " · " + serviceName(ctx, it) }
        }
        RikaState.setEars(if (extra.isBlank() || base.isBlank()) base else "$base · $extra")
    }

    // ================================================================ Modo normal

    private fun startSession() {
        if (!active || own) return
        main.removeCallbacks(restartRunnable)
        main.removeCallbacks(watchdog)
        main.removeCallbacks(endpointCheck)
        try {
            lastPartial = ""
            endOfSpeechAt = 0
            spokeMs = 0
            askedFinal = false
            heardBegin = false
            val r = recognizer(ownMode = false)
            syncMute()
            sessionStart = SystemClock.elapsedRealtime()
            loudAt = sessionStart
            r.startListening(recognizerIntent(ctx, prefs, null, preferOffline = prefs.offlineAsr && !onDeviceFailed))
            main.postDelayed(watchdog, 30_000)
        } catch (e: Exception) {
            recreate()
            hardError("no arrancó: ${e.javaClass.simpleName}")
            restart(1500)
        }
    }

    private fun restart(delayMs: Long) {
        main.removeCallbacks(restartRunnable)
        if (active && !own) main.postDelayed(restartRunnable, delayMs)
    }

    private fun recognizer(ownMode: Boolean): SpeechRecognizer {
        sr?.let { if (srOwn == ownMode) return it }
        destroyRecognizer()
        val r = if (ownMode) pipeRecognizer(ctx, prefs) else normalRecognizer()
        r.setRecognitionListener(if (ownMode) ownCallbacks else callbacks)
        srOwn = ownMode
        sr = r
        return r
    }

    private fun recreate() = destroyRecognizer()

    // ---- Que reconocedor usa el modo normal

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
        if (++hardErrors < HARD_ERRORS) return
        hardErrors = 0
        if (normalKey().isEmpty() && prefs.offlineAsr && !onDeviceFailed) {
            onDeviceFailed = true // primero, sin el reconocimiento sin internet
            listener.onEarsProblem("El reconocimiento sin internet no funcionó ($why); uso el normal.", fatal = false)
            return
        }
        if (normalKeys.size <= 1) return
        normalIdx = (normalIdx + 1) % normalKeys.size
        recreate()
        val name = normalKey().let { if (it.isEmpty()) "el del celular" else serviceName(ctx, it) }
        listener.onEarsProblem("El reconocedor de voz no me dejaba escucharte ($why); ahora uso $name.", fatal = false)
        showInfo()
    }

    /** Este reconocedor si te entiende: se recuerda para la proxima vez. */
    private fun normalWorks() {
        hardErrors = 0
        val key = normalKey()
        if (key != prefs.normalRecognizer) prefs.normalRecognizer = key
    }

    private fun destroyRecognizer() {
        try { sr?.destroy() } catch (_: Exception) {}
        sr = null
    }

    /** El reconocedor mostro lo que oia pero no dio el resultado a tiempo: se usa eso. */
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
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {
            heardBegin = true
            // Mientras hablas, el vigilante espera un poco mas.
            main.removeCallbacks(watchdog)
            main.postDelayed(watchdog, 45_000)
        }

        override fun onRmsChanged(rmsdB: Float) {
            RikaState.setLevel(((rmsdB + 2f) / 12f).coerceIn(0f, 1f))
            // Fondo aprendido: lo que pase de el por 4 dB es que sigues hablando.
            rmsFloor = if (rmsdB < rmsFloor) rmsFloor * 0.7f + rmsdB * 0.3f else rmsFloor * 0.995f + rmsdB * 0.005f
            val now = SystemClock.elapsedRealtime()
            val dt = (now - lastRmsAt).coerceIn(0L, 100L)
            lastRmsAt = now
            if (rmsdB > rmsFloor + 4f) {
                loudAt = now
                val was = spokeMs
                spokeMs += dt
                // Empezaste a hablar: se vigila cuando terminas (aunque el reconocedor no muestre nada).
                if (was < SPOKE_MS && spokeMs >= SPOKE_MS && lastPartial.isBlank() && active && !own) {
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
            hardErrors = 0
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
            }
            if (active) restart(60)
        }

        override fun onError(error: Int) {
            main.removeCallbacks(watchdog)
            main.removeCallbacks(endpointCheck)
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
            } else if (++normalErrors == 6) {
                // Que se vea en la conversacion por que no te oye (y sigue reintentando solo).
                listener.onEarsProblem("El reconocedor de voz del celular no me deja escuchar (${errorName(error)}). Sigo intentando.", fatal = false)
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
                    // Rika si tiene permiso: es el reconocedor el que no deja (algunos Samsung). Se prueba otro.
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

    // ================================================================ Micro de Rika

    private fun startOwn() {
        profile = Voiceprint.decode(prefs.voiceProfile) + Voiceprint.decode(prefs.voiceAdapt)
        val m = mic ?: Mic(ctx, prefs, eventsFor(++micGen), analyzeVoice = lockOn(), keepAudio = cloud()).also { mic = it }
        if (!m.isRunning && !m.start()) {
            fallBack("No pude abrir el micrófono de Rika; uso el normal.", persist = false)
            return
        }
        main.removeCallbacks(restartRunnable)
    }

    private fun eventsFor(gen: Int) = object : Mic.Events {
        override fun onSpeechStart(id: Int) {
            main.post { if (gen == micGen && active && own && session == null && !cloud()) startOwnSession() }
        }

        override fun onUtterance(u: Mic.Utterance) {
            main.post { if (gen == micGen && active && own) ownUtterance(u) }
        }
    }

    /** Empezaste a hablar: se abre el tubo con tu frase y el reconocedor la escucha. */
    private fun startOwnSession() {
        val m = mic ?: return
        if (session != null) return
        val (pfd, id) = m.openPipe() ?: run {
            fallBack("No pude pasarle el audio al reconocedor; uso el micrófono normal.", persist = false)
            return
        }
        if (id < 0) {
            m.closePipe()
            try { pfd.close() } catch (_: Exception) {}
            return
        }
        val now = SystemClock.elapsedRealtime()
        val s = OwnSession(id, now)
        session = s
        source = pfd
        endedEarly.remove(id)?.let { s.utt = it; s.endAt = now }
        try {
            val r = recognizer(ownMode = true)
            syncMute()
            r.startListening(recognizerIntent(ctx, prefs, pfd, preferOffline = prefs.offlineAsr && !onDeviceFailed))
        } catch (e: Exception) {
            closeOwn()
            recreate()
            if (++errors >= 4) fallBack("El reconocedor de voz no aceptó el micrófono de Rika; volví al normal.", persist = true)
            return
        }
        main.removeCallbacks(ownWatchdog)
        main.postDelayed(ownWatchdog, 20_000)
        if (s.endAt > 0) armResultTimeout(s)
    }

    private fun ownUtterance(u: Mic.Utterance) {
        if (cloud()) {
            cloudUtterance(u)
            return
        }
        val s = session
        if (s != null && s.id == u.id) {
            if (u.ended || s.utt == null) s.utt = u
            if (u.ended && s.endAt == 0L) {
                s.endAt = SystemClock.elapsedRealtime()
                armResultTimeout(s)
            }
            tryDeliver(s)
            return
        }
        if (!u.ended) return
        // Termino una frase que el reconocedor aun no oia (estaba ocupado): se oye en seguida.
        endedEarly[u.id] = u
        while (endedEarly.size > 3) endedEarly.remove(endedEarly.keys.first())
        if (s == null) startOwnSession()
    }

    /** Terminaste de hablar: el reconocedor tiene un ratito para dar su resultado final. */
    private fun armResultTimeout(s: OwnSession) {
        main.removeCallbacks(ownResultTimeout)
        main.postDelayed(ownResultTimeout, if (listener.isForRika(s.partial)) OWN_FINAL_FOR_RIKA_MS else OWN_FINAL_MS)
    }

    private val ownCallbacks = @SuppressLint("SwitchIntDef") object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {} // la barrita la mueve Mic
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            val s = session ?: return
            val t = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()
            if (t.isNullOrBlank()) return
            s.partial = t
            // Con «solo mi voz» no se muestra lo que dicen otros.
            if (!lockOn()) listener.onPartial(t)
        }

        override fun onResults(results: Bundle?) {
            val s = session ?: return
            s.results = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                ?.map { it.trim() }?.filter { it.isNotBlank() }.orEmpty()
            tryDeliver(s)
        }

        override fun onError(error: Int) {
            val s = session ?: return
            when (error) {
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                    closeOwn()
                    noPermission()
                    return
                }
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> if (s.partial.isBlank() && busyRetryFor != s.id) {
                    // Aun no soltaba la frase anterior: se reintenta una vez con la misma frase.
                    busyRetryFor = s.id
                    s.utt?.let { if (it.ended) endedEarly[s.id] = it }
                    closeOwn(keep = true)
                    recreate()
                    main.postDelayed({ if (active && own && session == null) startOwnSession() }, 250)
                    return
                }
                SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> languageFailed()
            }
            s.error = error
            if (s.results == null) s.results = emptyList()
            tryDeliver(s)
        }
    }

    /** Cuando ya hay texto (o se acabo el tiempo) y huella de voz, se decide. */
    private fun tryDeliver(s: OwnSession) {
        if (s.done || s !== session) return
        if (s.results == null && !s.timedOut) return
        val texts = s.results.orEmpty().ifEmpty { listOfNotNull(s.partial.ifBlank { null }) }
        if (lockOn() && texts.isNotEmpty() && s.utt == null && !s.voiceTimedOut) {
            // El reconocedor termino antes que tu frase: se pide la huella de lo que va.
            if (!s.waitingVoice) {
                s.waitingVoice = true
                mic?.snapshot(s.id)
                main.postDelayed({ if (session === s) { s.voiceTimedOut = true; tryDeliver(s) } }, 800)
            }
            return
        }
        s.done = true
        val stats = closeOwn()
        checkHealth(s, texts, stats)
        if (texts.isNotEmpty()) decide(texts, s.utt)
        // Si mientras tanto empezaste otra frase, se escucha de una vez.
        if (active && own && session == null && mic?.hasSpeech() == true) main.post { if (active && own && session == null) startOwnSession() }
    }

    private fun decide(texts: List<String>, u: Mic.Utterance?) {
        if (!lockOn()) {
            showInfo()
            listener.onHeard(texts)
            return
        }
        val needed = Voiceprint.similarity(Voiceprint.threshold(prefs.voiceStrict))
        val v = u?.voice
        if (v == null) {
            // Muy corta para sacar la huella: solo se acepta si es solo el nombre («Mia»);
            // la pregunta que sigue si se revisa.
            if (Wake.norm(texts.first()).split(" ").size <= 2) listener.onHeard(texts)
            else listener.onNotYourVoice(texts.first(), -1, needed)
            return
        }
        val score = Voiceprint.score(profile, v)
        val th = Voiceprint.threshold(prefs.voiceStrict)
        val sim = Voiceprint.similarity(score)
        if (score <= th) {
            showInfo("tu voz ✔ $sim %")
            adapt(v, score, th)
            listener.onHeard(texts)
        } else {
            showInfo("otra voz ✖ $sim %")
            listener.onNotYourVoice(texts.first(), sim, needed)
        }
    }

    /** Frases tuyas muy claras se guardan para reconocerte mejor (en otros lugares o distancias). */
    private fun adapt(v: Voiceprint.Sample, score: Double, th: Double) {
        if (score > th * 0.6 || v.frames < 80) return
        val list = (Voiceprint.decode(prefs.voiceAdapt) + v).takeLast(Voiceprint.MAX_ADAPT)
        prefs.voiceAdapt = Voiceprint.encode(list)
        profile = Voiceprint.decode(prefs.voiceProfile) + list
    }

    /** ¿El reconocedor de verdad oye el micro de Rika? Si no, se vuelve al normal y se avisa. */
    @SuppressLint("InlinedApi") // son numeros fijos: comparar no falla en Android viejo
    private fun checkHealth(s: OwnSession, texts: List<String>, st: Mic.PipeStats) {
        val music = try { am.isMusicActive } catch (_: Exception) { false }
        val u = s.utt
        val silent = s.error == 0 || s.error == SpeechRecognizer.ERROR_NO_MATCH || s.error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
        val network = s.error == SpeechRecognizer.ERROR_NETWORK || s.error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ||
            s.error == SpeechRecognizer.ERROR_SERVER || s.error == SpeechRecognizer.ERROR_TOO_MANY_REQUESTS
        if (texts.isNotEmpty()) {
            deaf = 0
            errors = 0
        } else if (silent && u != null && u.speechMs >= 1_200 && u.voicedRatio >= 0.5f && !music) {
            // Hablaste claro y no entendio nada (puede ser musica de otro aparato: por eso hacen falta varias).
            deaf++
        }
        if (!silent && !network && texts.isEmpty()) errors++
        // Terminaste de hablar y el reconocedor ni leyo tu frase: no acepta el micro de Rika.
        if (s.endAt > 0 && st.unread > 32_000 && SystemClock.elapsedRealtime() - s.startedAt > 2_500) starved++
        else if (st.written > 32_000) starved = 0
        when {
            starved >= 2 -> fallBack("Tu reconocedor de voz no acepta el micrófono de Rika; volví al normal.", persist = true)
            deaf >= 5 -> fallBack("Con el micrófono de Rika tu celular no entendía nada; volví al normal por ahora.", persist = false)
            errors >= 4 -> fallBack("El reconocedor de voz dio errores con el micrófono de Rika; volví al normal por ahora.", persist = false)
        }
    }

    // ================================================================ Gemini pasa tu voz a texto

    /** Terminaste una frase: si es tu voz, Gemini la pasa a texto. Las de otros ni se mandan. */
    private fun cloudUtterance(u: Mic.Utterance) {
        if (!u.ended || !lockOn()) return
        val pcm = u.pcm ?: return
        if (u.speechMs < CLOUD_MIN_MS || u.voicedRatio < 0.2f) return // un golpe o un ruidito
        val th = Voiceprint.threshold(prefs.voiceStrict)
        val needed = Voiceprint.similarity(th)
        val v = u.voice
        if (v != null) {
            val score = Voiceprint.score(profile, v)
            val sim = Voiceprint.similarity(score)
            if (score > th) {
                showInfo("otra voz ✖ $sim % (pido $needed %)")
                return
            }
            showInfo("tu voz ✔ $sim %")
        }
        val now = SystemClock.elapsedRealtime()
        while (cloudTimes.isNotEmpty() && now - cloudTimes.first() > 60_000) cloudTimes.removeFirst()
        if (cloudTimes.size >= CLOUD_PER_MINUTE) {
            showInfo("muchas frases seguidas: espero un momento")
            return
        }
        cloudTimes.addLast(now)
        val gen = micGen
        val gain = mic?.gain ?: (prefs.micGain / 10f)
        cloudPool.execute {
            val r = try {
                CloudEars.transcribe(prefs, pcm, gain)
            } catch (e: Exception) {
                CloudEars.Result.Failed(e.javaClass.simpleName, network = true, fatal = false)
            }
            main.post { if (gen == micGen && own && cloud()) cloudResult(r, v, needed) }
        }
    }

    private fun cloudResult(r: CloudEars.Result, v: Voiceprint.Sample?, needed: Int) {
        when (r) {
            is CloudEars.Result.Text -> {
                cloudFails = 0
                val text = r.text
                if (text.isBlank()) return
                if (v == null && Wake.norm(text).split(" ").size > 2) {
                    // Muy corta para sacar la huella y no era solo el nombre: no se acepta.
                    if (active) listener.onNotYourVoice(text, -1, needed)
                    return
                }
                v?.let {
                    val th = Voiceprint.threshold(prefs.voiceStrict)
                    adapt(it, Voiceprint.score(profile, it), th)
                }
                if (active) listener.onHeard(listOf(text)) else cloudWaiting = text to SystemClock.elapsedRealtime()
            }
            is CloudEars.Result.Failed -> {
                cloudFails++
                if (r.fatal || cloudFails >= 3) {
                    cloudFails = 0
                    if (active) fallBack("Gemini no pudo pasar tu voz a texto (${r.why}); volví al micrófono normal por ahora.", persist = false)
                } else if (cloudFails == 1) {
                    listener.onEarsProblem("Gemini no pudo pasar tu frase a texto (${r.why}). Repítela, porfa.", fatal = false)
                }
            }
        }
    }

    /** Cierra la escucha actual del micro de Rika (sin apagar el micro). */
    private fun closeOwn(keep: Boolean = false): Mic.PipeStats {
        main.removeCallbacks(ownWatchdog)
        main.removeCallbacks(ownResultTimeout)
        val had = session != null
        session = null
        if (had) try { sr?.cancel() } catch (_: Exception) {}
        val st = mic?.closePipe(keep) ?: Mic.PipeStats(0, 0)
        source?.let { try { it.close() } catch (_: Exception) {} }
        source = null
        return st
    }

    /** El micro de Rika no funciono en este celular: se usa el normal (y se avisa). */
    private fun fallBack(why: String, persist: Boolean) {
        if (persist) prefs.ownMicBroken = true
        ownOff = true
        val lock = lockOn()
        closeOwn()
        stopMic()
        mic = null
        own = false
        RikaState.setLevel(0f)
        recreate()
        listener.onEarsProblem(
            why + if (lock) " Por eso «solo mi voz» queda en pausa y te contesto a cualquier voz." else "",
            fatal = false
        )
        showInfo()
        if (active) restart(MIC_RELEASE_MS)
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
        if (weMuted && (othersPlaying || !prefs.muteBeep || noBeep())) unmute()
        else if (!weMuted && !othersPlaying) mute()
    }

    /** Con Gemini no hay reconocedor que pite: no hace falta silenciar nada. */
    private fun noBeep() = active && own && cloud()

    private fun mute() {
        if (!prefs.muteBeep || weMuted || noBeep()) return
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
        private const val QUIET_MS = 600L          // silencio para contestar
        private const val STABLE_MS = 1_100L       // el texto ya no cambia: terminaste
        private const val FINAL_WAIT_MS = 250L     // tras el fin de voz, lo que se espera el resultado final
        private const val OTHER_WAIT_MS = 3_500L   // frases que no son para Rika: sin prisa
        private const val SPOKE_MS = 300L          // tanto volumen de voz = hablaste
        private const val FINAL_GRACE_MS = 2_000L  // tras pedir el resultado, lo que se le espera
        private const val MIC_RELEASE_MS = 400L
        private const val HARD_ERRORS = 4         // fallas seguidas para cambiar de reconocedor
        private const val OWN_FINAL_FOR_RIKA_MS = 500L
        private const val OWN_FINAL_MS = 1_500L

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
        private const val CLOUD_MIN_MS = 250          // menos que esto no es una palabra
        private const val CLOUD_PER_MINUTE = 10       // tope de frases a Gemini por minuto
        private const val CLOUD_KEEP_MS = 4_000L

        /** Un solo hilo: las frases se pasan a texto en orden. */
        private val cloudPool = Executors.newSingleThreadExecutor { r -> Thread(r, "rika-gemini-oye").apply { isDaemon = true } }

        fun strictName(level: Int) = when (level) {
            1 -> "muy baja"
            2 -> "baja"
            4 -> "alta"
            5 -> "muy alta"
            else -> "media"
        }

        fun newRecognizer(ctx: Context, prefs: Prefs, onDeviceFailed: Boolean = false): SpeechRecognizer {
            val onDevice = prefs.offlineAsr && !onDeviceFailed && Build.VERSION.SDK_INT >= 33 &&
                SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)
            return if (onDevice && Build.VERSION.SDK_INT >= 33) SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
            else SpeechRecognizer.createSpeechRecognizer(ctx)
        }

        /**
         * Un reconocedor por su nombre: "" el normal del celular, [Prefs.PIPE_ON_DEVICE] el que
         * funciona sin internet o uno instalado ("paquete/clase"). Lanza excepcion si no se puede.
         */
        fun createRecognizer(ctx: Context, key: String): SpeechRecognizer = when (key) {
            "" -> SpeechRecognizer.createSpeechRecognizer(ctx)
            Prefs.PIPE_ON_DEVICE -> if (Build.VERSION.SDK_INT >= 33) SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
            else throw UnsupportedOperationException("sin reconocedor en el celular")
            else -> SpeechRecognizer.createSpeechRecognizer(
                ctx, ComponentName.unflattenFromString(key) ?: throw IllegalArgumentException(key)
            )
        }

        /** El reconocedor que la prueba de «entrenar mi voz» vio que si acepta el micro de Rika. */
        fun pipeRecognizer(ctx: Context, prefs: Prefs): SpeechRecognizer {
            val key = prefs.pipeRecognizer
            val usable = when (key) {
                "", Prefs.PIPE_GEMINI -> false
                Prefs.PIPE_ON_DEVICE -> Build.VERSION.SDK_INT >= 33 && SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)
                else -> recognitionServices(ctx).any { it.first == key } // sigue instalado
            }
            if (usable) try { return createRecognizer(ctx, key) } catch (_: Exception) {}
            return newRecognizer(ctx, prefs)
        }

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

        /** Primero los de Google (los que mas suelen aceptar el audio de otra app), sin repetir. */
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

        /** Quien pasa tu voz a texto con el micro de Rika, para mostrarlo en la app. */
        fun pipeName(ctx: Context, prefs: Prefs): String = when (val key = prefs.pipeRecognizer) {
            "" -> "el reconocedor de voz del celular"
            Prefs.PIPE_ON_DEVICE -> "el reconocedor sin internet del celular"
            Prefs.PIPE_GEMINI -> "Gemini (con tu llave)"
            else -> recognitionServices(ctx).firstOrNull { it.first == key }?.second ?: "el reconocedor de voz del celular"
        }

        /** Pedido al reconocedor; con [audio], escucha ese tubo en vez del microfono (Android 13+). */
        fun recognizerIntent(ctx: Context, prefs: Prefs, audio: ParcelFileDescriptor?, preferOffline: Boolean = prefs.offlineAsr) =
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
                if (audio != null && Build.VERSION.SDK_INT >= 33) {
                    putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, audio)
                    putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
                    putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                    putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, Mic.RATE)
                }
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
