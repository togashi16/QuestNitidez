package com.gaby.rika

import android.content.Context
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Los "oidos" de Rika: graba ella misma con el microfono normal del celular ([Recorder]), sin el
 * reconocedor de voz del celular. Cuando terminas una frase, Gemini (con tu llave) la pasa a texto.
 *
 * Contesta en cuanto terminas (~0,5 s de silencio); si la frase quedo a medias ("Mia, pon la
 * canción de…") te espera un poquito y la junta con lo que sigas diciendo.
 */
class Ears(private val ctx: Context, private val prefs: Prefs, private val listener: Listener) {

    interface Listener {
        /** Frases oidas (la mas probable primero). */
        fun onHeard(alternatives: List<String>)

        /** Empezaste a hablar (para ir abriendo la conexion y contestar mas rapido). */
        fun onSpeech()
        fun onEarsProblem(message: String, fatal: Boolean)

        /** ¿La frase va para Rika? */
        fun isForRika(text: String): Boolean
    }

    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private var recorder: Recorder? = null
    private var active = false
    private var held = false
    private var gen = 0             // cambia al pausar: lo que llegue de antes ya no cuenta
    private var routedBt = false
    private var startFails = 0
    private var speaking = false
    private var inFlight = 0        // frases que Gemini esta pasando a texto

    // Frase para Rika que quedo a medias: se junta con lo siguiente que digas.
    private var pending = ""
    private var pendingAt = 0L
    private var pendingUntil = 0L

    // Para no gastar tu cuota de Gemini de mas.
    private val sentAt = ArrayDeque<Long>()
    private var lastLongAt = 0L
    private var pauseUntil = 0L     // tras «se acabó la cuota» se espera un rato
    private var quotaStrikes = 0
    private var netFails = 0
    private var fatalFails = 0

    // Para saber si le llega sonido al micro.
    @Volatile private var maxLevel = 0f
    private var flatChecks = 0

    private var state = ""
    private val warned = HashSet<String>()

    private val retryStart = Runnable { startRecorder() }
    private val flushPending = Runnable { flush() }

    /** Cada 3 s: si el micro dejo de dar audio se vuelve a abrir; cada minuto se ve si llega sonido. */
    private val health = object : Runnable {
        var ticks = 0
        override fun run() {
            if (!active) return
            val r = recorder
            if (r != null && !r.isRunning) {
                r.stop()
                recorder = null
                setState("⚠ el micrófono se cortó, lo vuelvo a abrir")
                startRecorder()
            }
            if (++ticks % 20 == 0) checkFlat()
            main.postDelayed(this, 3_000)
        }
    }

    val isActive get() = active

    /** Suelta el microfono (p. ej. mientras pruebas el micro en la app) y no lo retoma hasta [hold] false. */
    fun hold(on: Boolean) {
        held = on
        if (on) pause()
    }

    fun resume() {
        if (active || held) return
        if (prefs.geminiKey.isBlank()) {
            listener.onEarsProblem(
                "Para escucharte necesito tu llave de Gemini: Rika graba con el micrófono y Gemini pasa tu voz a texto. " +
                    "Ponla en la app, en «Llaves».",
                fatal = true
            )
            return
        }
        active = true
        gen++
        if (Mic.isBluetooth(Mic.typeOf(prefs.micDevice)) && !routedBt) {
            Mic.routeBluetooth(ctx, prefs.micDevice, on = true)
            routedBt = true
        }
        startRecorder()
        main.removeCallbacks(health)
        main.postDelayed(health, 3_000)
        showInfo()
    }

    fun pause() {
        if (!active) return
        active = false
        gen++
        main.removeCallbacks(retryStart)
        main.removeCallbacks(health)
        main.removeCallbacks(flushPending)
        recorder?.stop()
        recorder = null
        speaking = false
        pending = ""
        RikaState.setLevel(0f)
        showInfo()
    }

    /** Ajustes cambiaron (llaves, micro...): se vuelve a abrir el micro. */
    fun reload() {
        held = false // los ajustes se cambian fuera de la prueba del micro: nunca se queda sorda por eso
        startFails = 0; netFails = 0; fatalFails = 0; quotaStrikes = 0; pauseUntil = 0
        flatChecks = 0; warned.clear(); state = ""
        val was = active
        pause()
        unrouteBt()
        if (was) resume() else showInfo()
    }

    fun destroy() {
        pause()
        unrouteBt()
        worker.shutdownNow()
    }

    private fun unrouteBt() {
        if (routedBt) Mic.routeBluetooth(ctx, prefs.micDevice, on = false)
        routedBt = false
    }

    private fun showInfo() {
        RikaState.setEars(
            if (!active) "" else "🎙 Micrófono del celular · Gemini pasa tu voz a texto" +
                if (state.isEmpty()) "" else " · $state"
        )
    }

    private fun setState(s: String) {
        if (s == state) return
        state = s
        showInfo()
    }

    /** Una falla nueva se avisa en la conversacion (una vez por tipo), para saber por que no oye. */
    private fun warnOnce(key: String, message: String) {
        if (warned.add(key)) listener.onEarsProblem(message, fatal = false)
    }

    // ================================================================ Microfono

    private fun startRecorder() {
        if (!active || recorder != null) return
        val g = gen
        val r = Recorder(ctx, prefs.micDevice, object : Recorder.Events {
            override fun onSpeechStart() {
                main.post { if (g == gen && active) speechStarted() }
            }

            override fun onUtterance(u: Recorder.Utterance) {
                main.post { if (g == gen && active) utterance(u) }
            }

            override fun onLevel(level: Float) {
                if (level > maxLevel) maxLevel = level
                main.post { if (g == gen && active) RikaState.setLevel(level) }
            }
        })
        if (r.start()) {
            recorder = r
            startFails = 0
            if (state.isEmpty() || state.startsWith("⚠ el micrófono")) setState("✔ escuchando")
            return
        }
        startFails++
        setState("⚠ el micrófono no abre")
        if (startFails == 3) {
            warnOnce(
                "busy",
                "No puedo abrir el micrófono: puede que otra app lo esté usando (una llamada, la grabadora u otro " +
                    "asistente) o que «Acceso al micrófono» esté apagado en los ajustes rápidos. Sigo intentando."
            )
        }
        main.removeCallbacks(retryStart)
        main.postDelayed(retryStart, minOf(15_000L, 1_000L * startFails))
    }

    /** Si en 2 minutos no llego nada de sonido (todo en cero), el micro esta bloqueado. */
    private fun checkFlat() {
        val flat = maxLevel <= 0f
        maxLevel = 0f
        flatChecks = if (flat) flatChecks + 1 else 0
        if (flatChecks == 2) {
            setState("⚠ no me llega sonido")
            warnOnce(
                "flat",
                "En 2 minutos no me llegó nada de sonido del micrófono (la barrita 🎤 no se movió). Revisa en los " +
                    "ajustes rápidos que «Acceso al micrófono» esté activado y que ninguna otra app lo esté usando."
            )
        } else if (!flat && state == "⚠ no me llega sonido") {
            setState("✔ escuchando")
        }
    }

    // ================================================================ Frases

    private fun speechStarted() {
        speaking = true
        listener.onSpeech()
    }

    /** Terminaste una frase: si parece voz, Gemini la pasa a texto. */
    private fun utterance(u: Recorder.Utterance) {
        speaking = false
        val now = SystemClock.elapsedRealtime()
        if (u.speechMs < MIN_SPEECH_MS || u.voicedRatio < MIN_VOICED) return
        if (now < pauseUntil) return
        if (u.long || u.speechMs >= LONGISH_MS) {
            // Sonido que no para (tele, musica): se revisa de vez en cuando por si le hablas encima.
            if (now - lastLongAt < LONG_EVERY_MS) return
            lastLongAt = now
        }
        while (sentAt.isNotEmpty() && now - sentAt.first() > 60_000) sentAt.removeFirst()
        if (sentAt.size >= MAX_PER_MINUTE) {
            setState("⏸ mucho ruido, espero un poquito")
            return
        }
        sentAt.addLast(now)
        inFlight++
        setState("✍ pasando a texto…")
        val g = gen
        val pcm = u.pcm
        try {
            worker.execute {
                val r = try {
                    CloudEars.transcribe(prefs, pcm)
                } catch (e: Exception) {
                    CloudEars.Result.Failed("falló: ${e.javaClass.simpleName}", network = true, fatal = false)
                }
                main.post {
                    inFlight--
                    if (g == gen && active) result(r)
                }
            }
        } catch (_: Exception) {
            inFlight-- // ya se cerro
        }
    }

    private fun result(r: CloudEars.Result) {
        when (r) {
            is CloudEars.Result.Text -> {
                netFails = 0; fatalFails = 0; quotaStrikes = 0
                warned.remove("net"); warned.remove("quota")
                setState("✔ escuchando")
                heard(r.text)
            }
            is CloudEars.Result.Failed -> failed(r)
        }
    }

    private fun failed(r: CloudEars.Result.Failed) {
        setState("⚠ ${r.why}")
        when {
            r.quota -> {
                // Se espera 1 minuto (luego 2, 4... hasta 10) antes de volver a mandar frases.
                quotaStrikes++
                pauseUntil = SystemClock.elapsedRealtime() + minOf(600_000L, 60_000L shl (quotaStrikes - 1).coerceAtMost(4))
                warnOnce(
                    "quota",
                    "Se acabó por ahora tu cuota de Gemini, así que no puedo pasar tu voz a texto. Vuelvo a intentar " +
                        "en un rato (si es la cuota del día, se renueva al día siguiente)."
                )
            }
            r.fatal -> if (++fatalFails >= 2) {
                listener.onEarsProblem("No puedo pasar tu voz a texto: ${r.why}. Revisa tu llave y el modelo de Gemini en la app.", fatal = true)
            } else {
                warnOnce("fatal", "No pude pasar tu voz a texto: ${r.why}.")
            }
            r.network -> if (++netFails >= 2) {
                warnOnce("net", "No pude pasar tu voz a texto (${r.why}): para escucharte necesito internet.")
            }
            else -> warnOnce("other:${r.why}", "No pude pasar tu voz a texto: ${r.why}.")
        }
        flush()
    }

    /**
     * Lo que dijiste. Si es para Rika y quedo a medias (o solo dijiste «Mia» y sigues hablando),
     * se espera un momentito y se junta con lo que sigue.
     */
    private fun heard(text: String) {
        val t = listOf(pending, text).filter { it.isNotBlank() }.joinToString(" ").trim()
        val first = pending.isEmpty()
        pending = ""
        main.removeCallbacks(flushPending)
        if (t.isEmpty()) return
        val now = SystemClock.elapsedRealtime()
        val busy = speaking || inFlight > 0
        val wait = when {
            !listener.isForRika(t) && !isWakeOnly(t) -> 0L
            isWakeOnly(t) -> if (busy) WAKE_HOLD_MS else 0L
            !waitFor(commandOf(t)).trustEnd -> UNFINISHED_HOLD_MS
            else -> 0L
        }
        if (wait == 0L) {
            listener.onHeard(listOf(t))
            return
        }
        pending = t
        if (first) pendingAt = now
        pendingUntil = now + wait
        RikaState.setHeard("$t…")
        main.postDelayed(flushPending, 150)
    }

    /** Se entrega lo que quedo a medias si ya no sigues hablando (o si ya se espero mucho). */
    private fun flush() {
        main.removeCallbacks(flushPending)
        if (pending.isEmpty() || !active) return
        val now = SystemClock.elapsedRealtime()
        val busy = speaking || inFlight > 0
        if ((busy && now - pendingAt < MAX_HOLD_MS) || now < pendingUntil) {
            main.postDelayed(flushPending, 150)
            return
        }
        val t = pending
        pending = ""
        listener.onHeard(listOf(t))
    }

    companion object {
        private const val MIN_SPEECH_MS = 300      // menos que esto no es una frase (un golpe, una tos)
        private const val MIN_VOICED = 0.2f        // que tanto debe sonar a voz
        private const val LONG_EVERY_MS = 20_000L  // tele o musica sin parar: una revision cada 20 s
        private const val LONGISH_MS = 7_000       // tanto sonido seguido ya no parece una orden para Rika
        private const val MAX_PER_MINUTE = 8       // frases por minuto como maximo (cuida tu cuota)
        private const val UNFINISHED_HOLD_MS = 1_500L
        private const val WAKE_HOLD_MS = 600L
        private const val MAX_HOLD_MS = 8_000L

        // Frases para Rika que ya se ven completas: se contesta rapido.
        private const val QUIET_MS = 500L
        private const val SETTLE_MS = 350L
        private const val STABLE_MS = 800L
        // Frases a medias ("pon la canción de…"): se espera un poco mas a que sigas.
        private const val UNFINISHED_QUIET_MS = 1_000L
        private const val UNFINISHED_STABLE_MS = 1_600L

        /** Cuanto esperar a que termines; [trustEnd]: la frase ya se ve completa. */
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

        /** Devuelve el volumen multimedia si una version anterior de Rika lo dejo silenciado. */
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
