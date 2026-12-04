package com.gaby.rika

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import java.util.concurrent.Executors

/**
 * Rika en segundo plano: escucha sin parar hasta que la cierras (boton "Cerrar" de la
 * notificacion o de la app, o diciendo "Mia, apagate").
 * Solo habla cuando le preguntas algo empezando (o terminando) con "Mia".
 */
class RikaService : Service(), Ears.Listener {

    companion object {
        const val ACTION_START = "com.gaby.rika.START"
        const val ACTION_STOP = "com.gaby.rika.STOP"
        const val ACTION_ASK = "com.gaby.rika.ASK"     // escucha una pregunta sin decir "Mia"
        const val ACTION_TYPE = "com.gaby.rika.TYPE"   // pregunta escrita
        const val ACTION_SAY = "com.gaby.rika.SAY"     // decir un texto (prueba de voz)
        const val ACTION_HUSH = "com.gaby.rika.HUSH"   // callarse
        const val ACTION_RELOAD = "com.gaby.rika.RELOAD"
        const val ACTION_HOLD = "com.gaby.rika.HOLD"       // suelta el micro (probando el micro en la app)
        const val ACTION_RELEASE = "com.gaby.rika.RELEASE" // lo retoma
        const val ACTION_MEDIA_UNLOCKED = "com.gaby.rika.MEDIA_UNLOCKED" // ya desbloqueaste: pone la musica
        const val EXTRA_TEXT = "text"

        private const val CHANNEL = "rika"
        private const val NOTIF_ID = 7
        private const val ATTENTION_MS = 9_000L

        /** Tras una respuesta de Gemini, "otra", "sigue" o "dale" son para la platica, no la musica. */
        private const val CHAT_FOLLOW_MS = 45_000L
        private const val WARM_EVERY_MS = 20_000L
        private const val HOLD_MAX_MS = 6 * 60_000L
        const val IDLE = "Escuchando… di «Mia» y tu pregunta"

        @Volatile var running = false
            private set

        /** Nunca se cierran (pantalla de bloqueo, barra de estado...). */
        private val SYSTEM_PACKAGES = setOf("android", "com.android.systemui")
    }

    private enum class Mode { LISTENING, THINKING, SPEAKING }

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val net = Executors.newFixedThreadPool(2)
    private var warmedAt = 0L
    private lateinit var prefs: Prefs
    private lateinit var ears: Ears
    private lateinit var voice: Voice
    private lateinit var brain: Brain
    private lateinit var launcher: AppLauncher
    private lateinit var weather: Weather
    private lateinit var music: Music
    private var wakeLock: PowerManager.WakeLock? = null
    private var foreground = false
    private var mode = Mode.LISTENING
    private var attentionUntil = 0L
    private var chatEndedAt = 0L
    private var turn = 0
    private var stopAfterSpeaking = false
    private var closed = false
    private val resumeRunnable = Runnable { if (mode == Mode.LISTENING) ears.resume() }
    private val holdTimeout = Runnable { releaseHold() }

    /** Termino (o se abandono) la prueba del micro en la app: vuelve a escuchar. */
    private fun releaseHold() {
        main.removeCallbacks(holdTimeout)
        ears.hold(false)
        ears.reload()
        setStatus(IDLE)
        if (mode == Mode.LISTENING) ears.resume()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        prefs = Prefs(this)
        Ears.restoreVolume(this, prefs)
        voice = Voice(this, prefs)
        brain = Brain(prefs)
        launcher = AppLauncher(this)
        weather = Weather(prefs)
        music = Music(this, prefs)
        ears = Ears(this, prefs, this)
        createChannel()
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Rika::escucha")
            .apply { setReferenceCounted(false); acquire() }
        running = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action == ACTION_STOP) {
            shutdown()
            return START_NOT_STICKY
        }
        if (!goForeground()) return START_NOT_STICKY
        when (action) {
            ACTION_ASK -> listenForQuestion()
            ACTION_TYPE -> intent.getStringExtra(EXTRA_TEXT)?.takeIf { it.isNotBlank() }?.let { handleCommand(it.trim()) }
            ACTION_SAY -> intent.getStringExtra(EXTRA_TEXT)?.takeIf { it.isNotBlank() }?.let { say(it) }
            ACTION_HUSH -> hush()
            ACTION_RELOAD -> { ears.reload(); if (mode == Mode.LISTENING) ears.resume() }
            ACTION_HOLD -> {
                ++turn
                voice.stop()
                mode = Mode.LISTENING
                ears.hold(true)
                setStatus("Probando el micrófono…")
                // Si la app se cierra a media prueba y no avisa, Rika no se queda sorda para siempre.
                main.removeCallbacks(holdTimeout)
                main.postDelayed(holdTimeout, HOLD_MAX_MS)
            }
            ACTION_MEDIA_UNLOCKED -> lockedPlan?.let {
                lockedPlan = null
                // Sin el permiso de abrir apps, la abrio la pantalla de bloqueo.
                if (AppLauncher.canOpenApps(this)) launchMedia(it, allowLocked = false)
            }
            ACTION_RELEASE -> releaseHold()
            else -> if (mode == Mode.LISTENING) { setStatus(IDLE); ears.resume() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        shutdown()
        super.onDestroy()
    }

    // ---------------- Escuchar ----------------

    override fun onHeard(alternatives: List<String>) {
        if (mode != Mode.LISTENING) return
        val now = SystemClock.elapsedRealtime()
        RikaState.setHeard(alternatives.first())

        if (now < attentionUntil) {
            // Ya dijo "Mia": lo siguiente es la pregunta, sin repetir el nombre.
            val text = alternatives.first().trim()
            val q = Wake.find(text)?.command ?: text
            if (q.isBlank()) {
                attentionUntil = now + ATTENTION_MS
                return
            }
            attentionUntil = 0
            handleCommand(q)
            return
        }

        val hit = alternatives.firstNotNullOfOrNull { Wake.find(it) } ?: return
        if (hit.command.isBlank()) listenForQuestion() else handleCommand(hit.command)
    }

    override fun onPartial(text: String) {
        RikaState.setHeard(text)
        if (isForRika(text)) warmUp()
    }

    /**
     * Mientras todavia hablas, abre la conexion con Gemini y con Fish Audio: al terminar tu frase
     * la pregunta sale de inmediato (sin esperar a conectarse). No se manda nada tuyo.
     */
    private fun warmUp() {
        val now = SystemClock.elapsedRealtime()
        if (closed || now - warmedAt < WARM_EVERY_MS) return
        warmedAt = now
        if (prefs.geminiKey.isNotBlank()) net.execute { Http.warm("https://generativelanguage.googleapis.com/") }
        if (prefs.fishKey.isNotBlank()) net.execute { Http.warm("https://api.fish.audio/") }
    }

    /** ¿Le hablan a Rika? (dijo su nombre con una pregunta, o acaba de decir «Mia»). */
    override fun isForRika(text: String): Boolean {
        if (mode != Mode.LISTENING || text.isBlank()) return false
        if (SystemClock.elapsedRealtime() < attentionUntil) return true
        return Wake.find(text)?.command?.isNotBlank() == true
    }

    override fun onEarsProblem(message: String, fatal: Boolean) {
        RikaState.add("⚠ $message")
        if (fatal) {
            setStatus(message)
            shutdown()
        }
    }

    /** Dijo solo "Mia": suena el ding y espera la pregunta unos segundos. */
    private fun listenForQuestion() {
        ++turn
        voice.stop()
        mode = Mode.LISTENING
        main.removeCallbacks(resumeRunnable)
        ears.pause()
        Chime.play(rising = true)
        warmUp()
        setStatus("¿Sí? Te escucho…")
        attentionUntil = SystemClock.elapsedRealtime() + ATTENTION_MS
        main.postDelayed(resumeRunnable, 350)
        main.postDelayed({
            if (mode == Mode.LISTENING && SystemClock.elapsedRealtime() >= attentionUntil) setStatus(IDLE)
        }, ATTENTION_MS + 200)
    }

    private fun handleCommand(q: String) {
        when {
            Wake.isStop(q) -> goodbye()
            Wake.isNevermind(q) -> {
                attentionUntil = 0
                setStatus(IDLE)
            }
            else -> {
                MediaCmd.parse(q)?.let {
                    // "Cuéntame un chiste" → "otra": otro chiste, no otra canción.
                    if (MediaCmd.ambiguous(q) && SystemClock.elapsedRealtime() - chatEndedAt < CHAT_FOLLOW_MS) {
                        answer(q)
                        return
                    }
                    media(it, q)
                    return
                }
                val app = AppMatch.parseOpen(q)
                val close = if (app == null) AppMatch.parseClose(q) else null
                when {
                    app != null -> openApp(app, q)
                    close != null -> closeApp(close, q)
                    else -> answer(q)
                }
            }
        }
    }

    /** "Mia, abre YouTube". */
    private fun openApp(target: String, question: String) {
        val id = ++turn
        voice.stop()
        main.removeCallbacks(resumeRunnable)
        mode = Mode.THINKING
        ears.pause()
        Chime.play(rising = true)
        RikaState.add("Tú: $question")
        setStatus("Buscando $target…")
        worker.execute {
            val found = try { launcher.find(target) } catch (_: Exception) { null }
            main.post {
                if (id != turn || closed) return@post
                val reply = if (found == null) {
                    "[empathetic] Mmm, no encontré ninguna app que se llame $target en tu celular. ¿Me lo dices otra vez?"
                } else when (launcher.launch(found)) {
                    AppLauncher.Result.OPENED -> "[excited] ¡Abriendo ${found.name}!"
                    AppLauncher.Result.NOTIFIED ->
                        "[happy] ¡Te dejé ${found.name} en la notificación, tócala para abrirla! " +
                            "Si me das el permiso de mostrarme sobre otras apps, la abro yo solita."
                    AppLauncher.Result.FAILED -> "[surprised] ¡Uy! No pude abrir ${found.name}."
                }
                say(reply)
            }
        }
    }

    /** "Mia, cierra YouTube" / "cierra la app" / "cierra todo". */
    private fun closeApp(target: AppMatch.Close, question: String) {
        val id = ++turn
        voice.stop()
        main.removeCallbacks(resumeRunnable)
        mode = Mode.THINKING
        ears.pause()
        Chime.play(rising = true)
        RikaState.add("Tú: $question")
        setStatus("Cerrando…")
        val reply: (String) -> Unit = { text -> main.post { if (id == turn && !closed) say(text) } }

        val closer = CloserService.instance
        if (closer == null) {
            // Sin accesibilidad no se puede cerrar otra app; al menos se va al inicio.
            reply(
                if (launcher.goHome()) "[happy] Te regresé al inicio. Para cerrar apps del todo, actívame en Accesibilidad; en mi app te digo cómo."
                else "[happy] Para cerrar apps necesito que me actives en Accesibilidad. En mi app te explico cómo."
            )
            return
        }

        fun stop(pkg: String, name: String) {
            val inFront = closer.currentPackage() == pkg
            closer.forceStop(pkg, goHome = inFront) { o ->
                reply(
                    when (o) {
                        CloserService.Outcome.CLOSED -> "[happy] ¡Listo! Cerré $name."
                        CloserService.Outcome.ALREADY_CLOSED -> "[happy] $name ya estaba cerrada."
                        CloserService.Outcome.FAILED -> "[surprised] ¡Uy! No pude cerrar $name. No encontré el botón de forzar detención."
                    }
                )
            }
        }

        when (target) {
            AppMatch.Close.All -> closer.closeAll { o ->
                reply(
                    if (o == CloserService.Outcome.CLOSED) "[happy] ¡Listo! Cerré todas las apps."
                    else "[surprised] ¡Uy! No encontré el botón de cerrar todo, pero te dejé en el inicio."
                )
            }
            AppMatch.Close.Current -> {
                val pkg = closer.currentPackage()
                when {
                    pkg == null || pkg == launcher.homePackage() || pkg in SYSTEM_PACKAGES ->
                        reply("[happy] No hay ninguna app abierta ahorita.")
                    pkg == packageName -> {
                        closer.home()
                        reply("[happy] Listo, cerré mi pantalla. Sigo aquí escuchándote.")
                    }
                    else -> stop(pkg, launcher.labelOf(pkg))
                }
            }
            is AppMatch.Close.Named -> worker.execute {
                val found = try { launcher.find(target.name) } catch (_: Exception) { null }
                main.post {
                    if (id != turn || closed) return@post
                    val pkg = found?.pkg
                    when {
                        pkg == null -> reply("[empathetic] Mmm, no encontré ninguna app que se llame ${target.name}.")
                        pkg == packageName -> goodbye()
                        else -> stop(pkg, found?.name ?: launcher.labelOf(pkg))
                    }
                }
            }
        }
    }

    // ---------------- Musica, videos y volumen ----------------

    private fun media(cmd: MediaCmd.Cmd, question: String) {
        attentionUntil = 0
        when (cmd) {
            is MediaCmd.Cmd.Play -> playSong(cmd, question)
            is MediaCmd.Cmd.Search -> play(question) { music.prepareSearch(cmd) to cmd.query }
            is MediaCmd.Cmd.Control -> control(cmd.key, question, cmd.app)
            is MediaCmd.Cmd.Continue -> goOn(cmd.app, question)
            is MediaCmd.Cmd.Last -> lastSong(cmd, question)
            is MediaCmd.Cmd.Volume -> if (cmd.voice) voiceVolume(cmd.level, question) else mediaVolume(cmd.level, question)
        }
    }

    /** Pone la canción y la anota (para "pon la última canción que te pedí"). */
    private fun playSong(cmd: MediaCmd.Cmd.Play, question: String) = play(question) {
        val plan = music.prepare(cmd)
        if (cmd.query.isNotBlank()) {
            MediaWatch.record(this, MediaHistory.asked(plan.title ?: cmd.query, plan.app.pkg, System.currentTimeMillis()))
        }
        plan to cmd.query
    }

    /**
     * "Continúa", "continúa con la canción", "sigue": si algo suena, pasa a la siguiente; si está
     * en pausa, sigue donde iba. En la app que esté sonando (o la que dijiste).
     */
    private fun goOn(app: MediaCmd.App?, question: String) {
        val here = if (app == null) LockPlayerActivity.playingHere() else null
        val playing = when {
            here != null -> here
            app != null -> music.target(app)?.let { MediaWatch.isPlaying(it) } ?: false
            else -> music.playingNow()
        }
        control(if (playing) MediaCmd.Key.NEXT else MediaCmd.Key.RESUME, question, app)
    }

    /**
     * "Reproduce la última canción que estaba escuchando": la más reciente que sonó en cualquier
     * app o que le pediste a Rika (si esa suena ahorita, la de antes). "¿Cuál fue la última
     * canción?": solo la dice.
     */
    private fun lastSong(cmd: MediaCmd.Cmd.Last, question: String) {
        val cs = MediaWatch.controllers(this)
        val now = cs.firstOrNull { MediaWatch.isPlaying(it) }?.let { MediaWatch.trackOf(it) }
        val all = MediaWatch.history(this)
        val list = if (cmd.app != null) all.filter { it.pkg == cmd.app.pkg } else all
        val t = MediaHistory.last(list, now)
        if (t == null) {
            RikaState.add("Tú: $question")
            say(
                when {
                    now != null && (cmd.app == null || now.pkg == cmd.app.pkg) ->
                        "[happy] La que suena ahorita es ${now.spoken}, y antes de esa no tengo otra anotada."
                    !MediaWatch.enabled(this) && list.isEmpty() ->
                        "[thinking] Todavía no sé qué estabas escuchando. Para ver qué suena en Spotify, YouTube " +
                            "o cualquier app, dame el acceso a notificaciones en la app de Rika, en «Música en cualquier app»."
                    cmd.app != null -> "[thinking] No tengo anotada ninguna canción de ${cmd.app.label} todavía."
                    else -> "[thinking] Todavía no tengo ninguna canción anotada. Pídeme una y ya la recuerdo."
                }
            )
            return
        }
        val known = MediaCmd.App.values().firstOrNull { it.pkg == t.pkg }
        if (!cmd.play) {
            RikaState.add("Tú: $question")
            val where = known?.label ?: launcher.labelOf(t.pkg)
            say("[happy] La última fue ${t.spoken}, en $where. Si quieres, dime «pon la última canción» y te la pongo.")
            return
        }
        // Sigue en pausa en su app: se continúa ahí mismo, sin buscarla otra vez.
        val paused = cs.firstOrNull { c ->
            c.packageName == t.pkg && !MediaWatch.isPlaying(c) &&
                MediaWatch.trackOf(c)?.let { MediaHistory.alike(it, t) } == true
        }
        if (paused != null && LockPlayerActivity.playingHere() == null) {
            val ok = try {
                paused.transportControls.play()
                true
            } catch (_: Exception) {
                false
            }
            if (ok) {
                ++turn
                voice.stop()
                Chime.play(rising = true)
                ears.holdMute(15_000)
                RikaState.add("Tú: $question")
                RikaState.add("Rika: ▶ Sigue ${t.spoken}")
                backToListening()
                return
            }
        }
        val q = MediaHistory.searchQuery(t)
        RikaState.add("🎵 La última que sonó: ${t.spoken}")
        playSong(MediaCmd.Cmd.Play(q, known ?: cmd.app), question)
    }

    /** "Mia, reproduce Despacito en YouTube": avisa, y al terminar de hablar abre la app. */
    private fun play(question: String, prepare: () -> Pair<Music.Plan, String>) {
        val id = ++turn
        voice.stop()
        main.removeCallbacks(resumeRunnable)
        mode = Mode.THINKING
        ears.pause()
        Chime.play(rising = true)
        RikaState.add("Tú: $question")
        setStatus("Buscando la música…")
        worker.execute {
            val prepared = try {
                prepare()
            } catch (e: Exception) {
                RikaState.add("⚠ ${e.javaClass.simpleName}: ${e.message}")
                null
            }
            main.post {
                if (id != turn || closed) return@post
                if (prepared == null) {
                    say("[surprised] ¡Uy! No pude poner la música. ¿Me lo pides otra vez?")
                    return@post
                }
                val (plan, query) = prepared
                plan.note?.let { RikaState.add(it) }
                if (MainActivity.visible || AppLauncher.canOpenApps(this) || isLocked()) {
                    // Primero habla y luego pone la musica, para no hablar encima de la cancion.
                    say(Music.announce(plan, query)) { launchMedia(plan) }
                } else {
                    launchMedia(plan)
                    say(
                        "[happy] Te dejé ${plan.app.label} en la notificación, tócala para que empiece. " +
                            "Si me das el permiso de mostrarme sobre otras apps, la pongo yo solita."
                    )
                }
            }
        }
    }

    /** La musica que espera a que desbloquees (o al reproductor sobre el bloqueo). */
    private var lockedPlan: Music.Plan? = null

    private fun isLocked(): Boolean = try {
        getSystemService(KeyguardManager::class.java).isKeyguardLocked ||
            !getSystemService(PowerManager::class.java).isInteractive
    } catch (_: Exception) {
        false
    }

    /**
     * Con el celular bloqueado o la pantalla apagada las apps de musica no arrancan (YouTube no
     * suena si no se ve, y Spotify espera a que desbloquees):
     *  - YouTube: el video se pone encima de la pantalla de bloqueo ([LockPlayerActivity]).
     *  - Spotify y demas: primero se intenta sin despertar la pantalla; si a los segundos no
     *    suena, se enciende la pantalla y se pide desbloquear, y al desbloquear se pone.
     */
    private fun playLocked(plan: Music.Plan) {
        lockedPlan = plan
        ears.holdMute(60_000)
        val title = plan.title ?: plan.app.label
        if (plan.videos.isNotEmpty()) {
            RikaState.add("🔒 Celular bloqueado: pongo el video en la pantalla de bloqueo")
            LockPlayerActivity.show(this, launcher, title, plan.app.label, plan.videos, plan.target.intent)
            return
        }
        val mine = turn
        if (AppLauncher.canOpenApps(this)) {
            launcher.launch(plan.alt ?: plan.target, media = true)
            if (plan.pressPlay) {
                main.postDelayed({ if (turn == mine && !closed && !music.isPlaying()) music.key(MediaCmd.Key.RESUME) }, 2_500)
            }
        }
        main.postDelayed({
            if (turn != mine || closed || lockedPlan !== plan) return@postDelayed
            if (music.isPlaying()) {
                lockedPlan = null
                RikaState.add("▶ ${plan.app.label} ya suena con el celular bloqueado")
                return@postDelayed
            }
            RikaState.add("🔓 ${plan.app.label} no empieza con el celular bloqueado: desbloquéalo y la pongo")
            LockPlayerActivity.show(this, launcher, title, plan.app.label, emptyList(), plan.target.intent)
        }, 5_000)
    }

    private fun launchMedia(plan: Music.Plan, allowLocked: Boolean = true) {
        if (allowLocked && !MainActivity.visible && isLocked()) {
            playLocked(plan)
            return
        }
        ears.holdMute(20_000)
        val r = launcher.launch(plan.target, media = true)
        if (r == AppLauncher.Result.FAILED) RikaState.add("⚠ No pude abrir ${plan.app.label}")
        if (r != AppLauncher.Result.OPENED) return
        val mine = turn
        if (plan.pressPlay) {
            main.postDelayed({ if (turn == mine && !closed && !music.isPlaying()) music.key(MediaCmd.Key.RESUME) }, plan.pressAfterMs)
        }
        if (plan.retry) {
            // Spotify a veces solo abre si estaba cerrado: se le vuelve a pedir la cancion.
            main.postDelayed({
                if (turn == mine && !closed && !music.isPlaying()) launcher.launch(plan.target, media = true)
            }, 7_000)
        }
    }

    /**
     * Pausa, continuar, siguiente, anterior: sin hablar, para no interrumpir la musica. Va a la app
     * que esta sonando (o a [app] si la dijiste: "la siguiente en Spotify").
     */
    private fun control(key: MediaCmd.Key, question: String, app: MediaCmd.App? = null) {
        // Si el video suena en la pantalla de bloqueo, se controla ahi.
        val done = (app == null && LockPlayerActivity.handle(key)) || music.control(key, app)
        if (!done && app != null) {
            // La app que dijiste no esta abierta: se abre y se le da play.
            if (key == MediaCmd.Key.PAUSE) {
                RikaState.add("Tú: $question")
                say("[happy] ${app.label} no está sonando.")
            } else {
                play(question) { music.prepare(MediaCmd.Cmd.Play("", app)) to "" }
            }
            return
        }
        ++turn
        voice.stop()
        Chime.play(rising = key != MediaCmd.Key.PAUSE)
        if (key != MediaCmd.Key.PAUSE) ears.holdMute(15_000)
        RikaState.add("Tú: $question")
        RikaState.add(
            "Rika: " + when (key) {
                MediaCmd.Key.PAUSE -> "⏸ Pausa"
                MediaCmd.Key.RESUME -> "▶ Continúo la música"
                MediaCmd.Key.NEXT -> "⏭ Siguiente"
                MediaCmd.Key.PREVIOUS -> "⏮ Anterior"
            }
        )
        backToListening()
    }

    /** "Súbele", "volumen al 50": el volumen del celular (muestra la barrita, sin hablar). */
    private fun mediaVolume(level: MediaCmd.Level, question: String) {
        ++turn
        voice.stop()
        ears.holdMute(3_000)
        val pct = music.mediaVolume(level)
        RikaState.add("Tú: $question")
        RikaState.add("Rika: 🔊 Volumen al $pct %")
        backToListening()
    }

    /** "Habla más fuerte", "habla más bajito": el volumen de la voz de Rika. */
    private fun voiceVolume(level: MediaCmd.Level, question: String) {
        RikaState.add("Tú: $question")
        val vol = prefs.voiceVolume.takeIf { it > 0 } ?: 70
        val boost = prefs.voiceBoost
        val reply = when (level) {
            MediaCmd.Level.Up -> when {
                vol < 100 -> { prefs.voiceVolume = vol + 15; "[excited] ¡Así! ¿Ahora sí me escuchas bien?" }
                boost < Prefs.MAX_BOOST -> { prefs.voiceBoost = boost + 3; "[excited] ¡Más fuerte! ¿Así me escuchas bien?" }
                else -> "[laughing] ¡Ya estoy hablando lo más fuerte que puedo!"
            }
            MediaCmd.Level.Down -> when {
                vol >= 100 && boost > 0 -> { prefs.voiceBoost = maxOf(0, boost - 3); "[soft tone] Listo, hablo un poco más bajito. ¿Así está bien?" }
                vol > 15 -> { prefs.voiceVolume = maxOf(15, vol - 15); "[soft tone] Listo, hablo más bajito. ¿Así está bien?" }
                else -> "[soft tone] Ya estoy hablando bajito. Si quieres, baja el volumen del celular."
            }
            MediaCmd.Level.Max -> {
                prefs.voiceVolume = 100
                prefs.voiceBoost = Prefs.MAX_BOOST
                "[excited] ¡Listo! ¡A todo volumen!"
            }
            is MediaCmd.Level.Percent -> {
                prefs.voiceVolume = level.pct.coerceIn(10, 100)
                "[happy] Listo, mi voz al ${prefs.voiceVolume} por ciento."
            }
        }
        say(reply)
    }

    private fun backToListening() {
        main.removeCallbacks(resumeRunnable)
        mode = Mode.LISTENING
        setStatus(IDLE)
        if (!ears.isActive) ears.resume()
    }

    // ---------------- Pensar y hablar ----------------

    private fun answer(question: String) {
        val id = ++turn
        voice.stop()
        main.removeCallbacks(resumeRunnable)
        mode = Mode.THINKING
        ears.pause()
        Chime.play(rising = true)
        RikaState.add("Tú: $question")
        // Hora, fecha, bateria, RAM o memoria: se contesta al instante, sin preguntarle a Gemini.
        Local.quick(question)?.let { DeviceInfo.localAnswer(this, it) }?.let {
            say(it)
            return
        }
        setStatus("Pensando…")
        val snapshot = DeviceInfo.snapshot(this)
        val askWeather = Weather.isQuestion(question)
        if (askWeather) setStatus("Viendo el clima…")
        worker.execute {
            // Clima: si preguntas por el, o si fue lo ultimo que preguntaste ("¿y mañana?").
            val wx = if (askWeather) weather.forQuestion(question) else weather.recent()
            if (askWeather && wx == null) RikaState.add("⚠ No pude consultar el clima (¿sin internet o sin ciudad?)")
            val context = when {
                wx != null -> "$snapshot\n\n${wx.block}"
                askWeather -> "$snapshot\n\n(No se pudo consultar el clima ahora: sin internet o sin ubicación. Pide revisar la conexión o escribir la ciudad en la app.)"
                else -> snapshot
            }
            val reply = try {
                brain.ask(question, context)
            } catch (e: Brain.BrainError) {
                RikaState.add("⚠ ${e.message}")
                (if (askWeather) wx?.short else null) ?: DeviceInfo.localAnswer(this, question) ?: e.spoken
            } catch (e: Exception) {
                RikaState.add("⚠ ${e.javaClass.simpleName}: ${e.message}")
                (if (askWeather) wx?.short else null) ?: DeviceInfo.localAnswer(this, question)
                    ?: "[surprised] ¡Uy! Algo falló al pensar. Inténtalo otra vez."
            }
            main.post { if (id == turn && !closed) say(reply) { chatEndedAt = SystemClock.elapsedRealtime() } }
        }
    }

    /** Habla; [then] se hace al terminar (antes de volver a escuchar). */
    private fun say(text: String, then: (() -> Unit)? = null) {
        val id = ++turn
        main.removeCallbacks(resumeRunnable)
        mode = Mode.SPEAKING
        ears.pause()
        RikaState.add("Rika: ${SpeechText.stripTags(SpeechText.clean(text))}")
        setStatus("Hablando…")
        voice.speak(text) { err ->
            main.post {
                if (err != null) RikaState.add("⚠ Voz de Fish Audio: $err (usé la voz del celular)")
                if (id != turn || closed) return@post
                if (stopAfterSpeaking) {
                    shutdown()
                    return@post
                }
                then?.invoke()
                mode = Mode.LISTENING
                setStatus(IDLE)
                ears.resume()
            }
        }
    }

    private fun hush() {
        ++turn
        voice.stop()
        stopAfterSpeaking = false
        mode = Mode.LISTENING
        setStatus(IDLE)
        ears.resume()
    }

    private fun goodbye() {
        stopAfterSpeaking = true
        say("[happy] ¡Va! Me voy a descansar. Cuando me necesites, ábreme otra vez. ¡Bye!")
    }

    private fun shutdown() {
        if (closed) return
        closed = true
        running = false
        ++turn
        main.removeCallbacksAndMessages(null)
        try { ears.destroy() } catch (_: Exception) {}
        try { voice.release() } catch (_: Exception) {}
        worker.shutdownNow()
        net.shutdownNow()
        try { wakeLock?.release() } catch (_: Exception) {}
        RikaState.setStatus("Apagada")
        RikaState.setHeard("")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    // ---------------- Notificacion ----------------

    private fun goForeground(): Boolean {
        if (foreground) return true
        return try {
            val n = notification(IDLE)
            if (Build.VERSION.SDK_INT >= 30) {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
            } else {
                startForeground(NOTIF_ID, n)
            }
            foreground = true
            true
        } catch (e: Exception) {
            RikaState.add("⚠ Android no dejó encender a Rika en segundo plano. Ábrela desde su app. (${e.message})")
            shutdown()
            false
        }
    }

    private fun setStatus(text: String) {
        RikaState.setStatus(text)
        if (foreground && !closed) {
            try { getSystemService(NotificationManager::class.java).notify(NOTIF_ID, notification(text)) } catch (_: Exception) {}
        }
    }

    private fun createChannel() {
        val ch = NotificationChannel(CHANNEL, "Rika escuchando", NotificationManager.IMPORTANCE_LOW).apply {
            description = "Aviso fijo mientras Rika está activa"
            setShowBadge(false)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
    }

    private fun servicePending(action: String, code: Int) = PendingIntent.getService(
        this, code, Intent(this, RikaService::class.java).setAction(action),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    private fun action(title: String, action: String, code: Int) =
        Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_rika), title, servicePending(action, code)).build()

    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val b = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_rika)
            .setColor(Color.parseColor("#FF5FA8"))
            .setContentTitle("Rika está contigo ✨")
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setContentIntent(open)
        if (mode == Mode.SPEAKING) b.addAction(action("Callar", ACTION_HUSH, 3))
        else b.addAction(action("Preguntar", ACTION_ASK, 1))
        b.addAction(action("Cerrar", ACTION_STOP, 2))
        if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        return b.build()
    }
}
