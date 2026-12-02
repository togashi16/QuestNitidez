package com.gaby.rika

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo

/**
 * Servicio de accesibilidad de Rika. Android no deja que una app cierre otras, pero un servicio
 * de accesibilidad puede tocar botones por ti:
 *  - Cerrar una app: abre su "Info de la app" y toca "Forzar detención" + "Aceptar".
 *  - Cerrar todo: abre Recientes y toca "Cerrar todo".
 * Solo actua cuando Rika se lo pide. Tambien permite abrir apps estando en segundo plano.
 */
class CloserService : AccessibilityService() {

    enum class Outcome { CLOSED, ALREADY_CLOSED, FAILED }

    private val main = Handler(Looper.getMainLooper())
    private var busy = false

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onUnbind(intent: Intent?): Boolean {
        instance = null
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        instance = null
        super.onDestroy()
    }

    override fun onInterrupt() {}

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return
        val pkg = event.packageName?.toString() ?: return
        val cls = event.className?.toString().orEmpty()
        if (pkg == "com.android.systemui" || cls.contains("InputMethod") || cls.contains("SoftInputWindow")) return
        lastPackage = pkg
    }

    /** Paquete de la app que esta en pantalla ahora. */
    fun currentPackage(): String? {
        val fromWindows = try {
            val apps = windows.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION }
            (apps.firstOrNull { it.isActive } ?: apps.firstOrNull { it.isFocused })?.root?.packageName?.toString()
        } catch (_: Exception) {
            null
        }
        return fromWindows ?: try { rootInActiveWindow?.packageName?.toString() } catch (_: Exception) { null } ?: lastPackage
    }

    fun home() = performGlobalAction(GLOBAL_ACTION_HOME)

    /** Cierra a fondo la app [pkg] tocando "Forzar detención" en su info. */
    fun forceStop(pkg: String, goHome: Boolean, done: (Outcome) -> Unit) {
        if (busy) {
            done(Outcome.FAILED)
            return
        }
        busy = true
        try {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", pkg, null)).addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK or
                        Intent.FLAG_ACTIVITY_NO_HISTORY or Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
                )
            )
        } catch (_: Exception) {
            busy = false
            done(Outcome.FAILED)
            return
        }

        val start = SystemClock.elapsedRealtime()
        var confirming = false
        var clickedAt = 0L
        var pageButton: AccessibilityNodeInfo? = null

        fun finish(o: Outcome) {
            busy = false
            // Sale de la pantalla de ajustes: al inicio si cerraste la app que tenias abierta,
            // o de regreso a donde estabas.
            main.postDelayed({
                performGlobalAction(if (goHome) GLOBAL_ACTION_HOME else GLOBAL_ACTION_BACK)
                main.postDelayed({ done(o) }, 250)
            }, 350)
        }

        val tick = object : Runnable {
            override fun run() {
                val now = SystemClock.elapsedRealtime()
                if (now - start > 9000) {
                    finish(Outcome.FAILED)
                    return
                }
                val roots = roots()
                if (!confirming) {
                    val btn = findByText(roots, FORCE_STOP, exact = false)
                    if (btn != null) {
                        if (!enabledUp(btn)) {
                            finish(Outcome.ALREADY_CLOSED)
                            return
                        }
                        if (click(btn)) {
                            confirming = true
                            clickedAt = now
                            pageButton = btn
                        }
                    }
                } else if (now - clickedAt >= 300) {
                    val ok = findById(roots, "android:id/button1")
                        ?: findByText(roots, CONFIRM, exact = true, exclude = pageButton)
                    if (ok != null && click(ok)) {
                        finish(Outcome.CLOSED)
                        return
                    }
                    // Algunos celulares no piden confirmacion.
                    if (now - clickedAt > 2500) {
                        finish(Outcome.CLOSED)
                        return
                    }
                }
                main.postDelayed(this, 200)
            }
        }
        main.postDelayed(tick, 500)
    }

    /** Abre Recientes y toca "Cerrar todo". */
    fun closeAll(done: (Outcome) -> Unit) {
        if (busy) {
            done(Outcome.FAILED)
            return
        }
        busy = true
        performGlobalAction(GLOBAL_ACTION_RECENTS)
        val start = SystemClock.elapsedRealtime()
        var scrolls = 0

        val tick = object : Runnable {
            override fun run() {
                val now = SystemClock.elapsedRealtime()
                if (now - start > 7000) {
                    busy = false
                    home()
                    done(Outcome.FAILED)
                    return
                }
                val roots = roots()
                val btn = findByText(roots, CLEAR_ALL, exact = false)
                if (btn != null && click(btn)) {
                    busy = false
                    main.postDelayed({
                        home()
                        done(Outcome.CLOSED)
                    }, 700)
                    return
                }
                // En algunos celulares (Pixel) "Borrar todo" esta al final de la lista: hay que desplazarse.
                if (now - start > 1200 && scrolls < 12) {
                    scroll(roots, backward = scrolls < 6)
                    scrolls++
                }
                main.postDelayed(this, 300)
            }
        }
        main.postDelayed(tick, 800)
    }

    // ---------------- Buscar y tocar botones ----------------

    private fun roots(): List<AccessibilityNodeInfo> {
        val list = mutableListOf<AccessibilityNodeInfo>()
        try { windows.forEach { w -> w.root?.let { list += it } } } catch (_: Exception) {}
        try { rootInActiveWindow?.let { list += it } } catch (_: Exception) {}
        return list
    }

    private fun findByText(
        roots: List<AccessibilityNodeInfo>,
        labels: List<String>,
        exact: Boolean,
        exclude: AccessibilityNodeInfo? = null,
    ): AccessibilityNodeInfo? {
        for (label in labels) {
            val want = Wake.norm(label)
            for (r in roots) {
                val found = try { r.findAccessibilityNodeInfosByText(label) } catch (_: Exception) { null } ?: continue
                val hit = found.firstOrNull { n ->
                    val t = Wake.norm((n.text ?: n.contentDescription ?: "").toString())
                    n != exclude && n.isVisibleToUser && (if (exact) t == want else t.contains(want))
                }
                if (hit != null) return hit
            }
        }
        return null
    }

    private fun findById(roots: List<AccessibilityNodeInfo>, id: String): AccessibilityNodeInfo? {
        for (r in roots) {
            val n = try { r.findAccessibilityNodeInfosByViewId(id) } catch (_: Exception) { null }
            n?.firstOrNull { it.isVisibleToUser && it.isEnabled }?.let { return it }
        }
        return null
    }

    /** Toca el nodo o el primer "padre" que se pueda tocar. */
    private fun click(node: AccessibilityNodeInfo): Boolean {
        var n: AccessibilityNodeInfo? = node
        repeat(6) {
            val cur = n ?: return false
            if (cur.isClickable && cur.isEnabled) return cur.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            n = cur.parent
        }
        return false
    }

    /** El boton esta activo (si "Forzar detención" esta gris, la app ya estaba cerrada). */
    private fun enabledUp(node: AccessibilityNodeInfo): Boolean {
        var n: AccessibilityNodeInfo? = node
        repeat(4) {
            val cur = n ?: return true
            if (!cur.isEnabled) return false
            if (cur.isClickable) return true
            n = cur.parent
        }
        return true
    }

    private fun scroll(roots: List<AccessibilityNodeInfo>, backward: Boolean) {
        val queue = ArrayDeque(roots)
        var seen = 0
        while (queue.isNotEmpty() && seen < 400) {
            val n = queue.removeFirst()
            seen++
            if (n.isScrollable) {
                n.performAction(
                    if (backward) AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD else AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                )
                return
            }
            for (i in 0 until n.childCount) n.getChild(i)?.let { queue.addLast(it) }
        }
    }

    companion object {
        @Volatile var instance: CloserService? = null
            private set
        @Volatile private var lastPackage: String? = null

        private val FORCE_STOP = listOf(
            "Forzar detención", "Forzar detencion", "Forzar cierre", "Forzar el cierre", "Forzar la detención",
            "Forzar parada", "Forzar detener", "Detener forzosamente", "Force stop", "Force close"
        )
        private val CONFIRM = listOf(
            "Aceptar", "OK", "Forzar detención", "Forzar cierre", "Forzar", "Sí", "Si", "Detener", "Force stop"
        )
        private val CLEAR_ALL = listOf(
            "Cerrar todo", "Cerrar todas", "Borrar todo", "Eliminar todo", "Limpiar todo", "Quitar todo",
            "Clear all", "Close all"
        )

        /** El servicio esta activado en Ajustes de accesibilidad. */
        fun isEnabled(ctx: Context): Boolean {
            if (instance != null) return true
            val s = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
            val cn = ComponentName(ctx, CloserService::class.java)
            return s.split(':').any { it.equals(cn.flattenToString(), true) || it.equals(cn.flattenToShortString(), true) }
        }
    }
}
