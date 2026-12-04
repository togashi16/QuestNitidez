package com.gaby.rika

import android.os.Handler
import android.os.Looper
import java.util.concurrent.CopyOnWriteArrayList

/** Estado compartido entre el servicio y la pantalla (mismo proceso). */
object RikaState {
    @Volatile var status: String = "Apagada"
        private set
    @Volatile var heard: String = ""
        private set

    /** Como esta escuchando (micro normal, micro de Rika, solo tu voz) y lo ultimo que paso. */
    @Volatile var ears: String = ""
        private set

    /** Nivel del microfono 0..1 (para la barrita de la app). */
    @Volatile var level: Float = 0f
        private set
    private val levelListeners = CopyOnWriteArrayList<(Float) -> Unit>()
    @Volatile private var levelPosted = false

    private val lines = ArrayDeque<String>()
    private val listeners = CopyOnWriteArrayList<() -> Unit>()
    private val main = Handler(Looper.getMainLooper())

    fun log(): List<String> = synchronized(lines) { lines.toList() }

    fun add(line: String) {
        synchronized(lines) {
            lines.addLast(line)
            while (lines.size > 40) lines.removeFirst()
        }
        changed()
    }

    fun setStatus(s: String) { status = s; changed() }
    fun setHeard(s: String) { heard = s; changed() }
    fun setEars(s: String) { if (s != ears) { ears = s; changed() } }

    fun listen(l: () -> Unit) { listeners += l }
    fun unlisten(l: () -> Unit) { listeners -= l }

    fun setLevel(v: Float) {
        level = v
        if (levelListeners.isEmpty() || levelPosted) return
        levelPosted = true
        main.postDelayed({
            levelPosted = false
            levelListeners.forEach { it(level) }
        }, 80)
    }

    fun listenLevel(l: (Float) -> Unit) { levelListeners += l }
    fun unlistenLevel(l: (Float) -> Unit) { levelListeners -= l }

    private fun changed() { main.post { listeners.forEach { it() } } }
}
