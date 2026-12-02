package com.gaby.dormirtareas

import android.app.Activity
import android.app.ActivityManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * Dormir Tareas
 * Duerme (fuerza la detencion de) las apps que estan ocupando RAM en segundo plano.
 *
 * Como funciona: una app normal no puede cerrar otras apps. El shell de ADB si.
 * La app se conecta al ADB inalambrico del propio dispositivo (127.0.0.1:5555)
 * o, si el telefono tiene root, usa "su".
 *
 * Modo exigente: ademas de cerrarlas, les quita el permiso de funcionar en segundo
 * plano (la misma "restriccion de bateria" de Ajustes) para que no se despierten solas.
 * Se deshace con "Despertar apps".
 */
class MainActivity : Activity() {

    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private val prefs by lazy { getSharedPreferences("dormir", MODE_PRIVATE) }
    private val labels = ConcurrentHashMap<String, String>()

    private lateinit var ramText: TextView
    private lateinit var ramBar: ProgressBar
    private lateinit var status: TextView
    private lateinit var list: LinearLayout
    private val actionButtons = mutableListOf<Button>()

    private var busy = false
    private var lastApps: List<RunningApp> = emptyList()

    // Colores
    private val bg = Color.parseColor("#12141C")
    private val card = Color.parseColor("#1D2130")
    private val accent = Color.parseColor("#B388FF")
    private val fg = Color.parseColor("#E8EAF0")
    private val muted = Color.parseColor("#9AA0B4")
    private val good = Color.parseColor("#69F0AE")
    private val bad = Color.parseColor("#FF8A80")

    /** Una app instalada por el usuario que esta ocupando RAM ahora mismo. */
    data class RunningApp(
        val pkg: String,
        val label: String,
        val kb: Long,
        /** Si no es null, la app nunca se duerme (teclado, launcher, musica sonando...). */
        val autoProtected: String?,
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        seedDefaults()
        setContentView(buildUi())
        updateRam()
        if (prefs.getBoolean(KEY_AUTO, false)) sleepAll() else refresh()
    }

    override fun onResume() {
        super.onResume()
        if (::ramText.isInitialized) updateRam()
    }

    override fun onDestroy() {
        worker.shutdownNow()
        super.onDestroy()
    }

    // ---------------- UI ----------------

    private fun buildUi(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(24), dp(24), dp(28))
            setBackgroundColor(bg)
        }

        root.addView(label("Dormir Tareas", 28f, fg, bold = true))
        root.addView(label("Duerme las apps en segundo plano para liberar RAM", 15f, muted).apply {
            setPadding(0, dp(4), 0, dp(16))
        })

        ramText = label("RAM libre: …", 17f, accent, bold = true)
        root.addView(ramText)
        ramBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = ColorStateList.valueOf(accent)
        }
        root.addView(ramBar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(14)).apply {
            topMargin = dp(6)
        })

        status = label("", 15f, fg).apply { setPadding(0, dp(12), 0, dp(12)) }
        root.addView(status)

        root.addView(bigButton("😴  Dormir todo", primary = true) { sleepAll() },
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(76)).apply {
                setMargins(dp(4), dp(4), dp(4), dp(8))
            })

        root.addView(checkBox(
            "Modo exigente: además de cerrarlas, prohibirles despertarse solas en segundo plano",
            KEY_EXIGENTE, default = true
        ))
        root.addView(checkBox("Dormir todo automáticamente al abrir esta app", KEY_AUTO, default = false))

        val toolsRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        toolsRow.addView(bigButton("Actualizar") { refresh() }, weighted())
        toolsRow.addView(bigButton("Despertar apps") { wakeAll() }, weighted())
        root.addView(toolsRow)

        root.addView(label("Apps despiertas", 18f, fg, bold = true).apply {
            setPadding(0, dp(18), 0, dp(2))
        })
        root.addView(label("Toca una app para protegerla (no se dormirá nunca).", 14f, muted).apply {
            setPadding(0, 0, 0, dp(8))
        })
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(list)

        root.addView(label(
            "Cómo activarla (una vez por cada reinicio):\n" +
            "1. Activa las Opciones de desarrollador y la Depuración USB.\n" +
            "    (En Meta Quest: modo desarrollador desde la app Meta Horizon.)\n" +
            "2. Conecta el dispositivo a la PC y ejecuta  adb tcpip 5555\n" +
            "3. Desconecta el cable, abre esta app y acepta «Permitir depuración».\n" +
            "Si tu teléfono tiene root no hace falta PC: concede el permiso de superusuario.\n\n" +
            "Qué hace «Dormir todo»: fuerza la detención de las apps instaladas por ti que " +
            "están en segundo plano (igual que «Forzar detención» en Ajustes) y vacía los " +
            "procesos en caché del sistema. No toca apps del sistema, ni el teclado, el " +
            "launcher o lo que esté sonando.\n\n" +
            "Ojo: una app dormida no recibe notificaciones ni alarmas hasta que la vuelvas a " +
            "abrir. Protege tus apps de mensajes, alarmas o reloj tocándolas en la lista.",
            14f, muted
        ).apply { setPadding(0, dp(20), 0, 0) })

        return ScrollView(this).apply {
            setBackgroundColor(bg)
            addView(root)
        }
    }

    private fun render(apps: List<RunningApp>) {
        lastApps = apps
        list.removeAllViews()
        if (apps.isEmpty()) {
            list.addView(label("No hay apps tuyas ocupando RAM ahora mismo. 💤", 15f, muted))
            return
        }
        val protectedSet = protectedPkgs()
        apps.forEach { app ->
            val (tag, color) = when {
                app.autoProtected != null -> "🔒 ${app.autoProtected}" to muted
                app.pkg in protectedSet -> "🔒 Protegida" to good
                else -> "😴 Se dormirá" to accent
            }
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(14), dp(10), dp(14), dp(10))
                background = GradientDrawable().apply {
                    cornerRadius = dp(12).toFloat()
                    setColor(card)
                }
                if (app.autoProtected == null) setOnClickListener { toggleProtected(app) }
            }
            val texts = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            texts.addView(label(app.label, 16f, fg, bold = true))
            texts.addView(label("${app.kb / 1024} MB · ${app.pkg}", 13f, muted))
            row.addView(texts, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(label(tag, 14f, color, bold = true).apply { setPadding(dp(8), 0, 0, 0) })
            list.addView(row, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { setMargins(0, dp(4), 0, dp(4)) })
        }
    }

    private fun updateRam() {
        val (avail, total) = memory()
        val usedPct = if (total > 0) ((total - avail) * 100 / total).toInt() else 0
        ramText.text = "RAM libre: ${gb(avail)} de ${gb(total)} · en uso $usedPct %"
        ramBar.progress = usedPct
    }

    private fun label(t: String, size: Float, color: Int, bold: Boolean = false) =
        TextView(this).apply {
            text = t
            textSize = size
            setTextColor(color)
            if (bold) typeface = Typeface.DEFAULT_BOLD
        }

    private fun checkBox(t: String, key: String, default: Boolean) = CheckBox(this).apply {
        text = t
        textSize = 15f
        setTextColor(fg)
        buttonTintList = ColorStateList.valueOf(accent)
        isChecked = prefs.getBoolean(key, default)
        setPadding(dp(6), dp(6), 0, dp(6))
        setOnCheckedChangeListener { _, checked -> prefs.edit().putBoolean(key, checked).apply() }
    }

    private fun weighted() = LinearLayout.LayoutParams(0, dp(64), 1f).apply {
        setMargins(dp(4), dp(6), dp(4), dp(6))
    }

    private fun bigButton(t: String, primary: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        text = t
        isAllCaps = false
        textSize = if (primary) 20f else 16f
        setTextColor(if (primary) bg else fg)
        if (primary) typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
            cornerRadius = dp(14).toFloat()
            setColor(if (primary) accent else card)
            setStroke(dp(2), accent)
        }
        setOnClickListener { onClick() }
        actionButtons += this
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun setStatus(msg: String, ok: Boolean = true) = main.post {
        status.text = msg
        status.setTextColor(if (ok) fg else bad)
    }

    // ---------------- Acciones ----------------

    /** Actualiza la lista de apps despiertas. */
    private fun refresh() = withShell("Conectando…") { sh ->
        val apps = snapshot(sh)
        main.post { render(apps); updateRam() }
        val asleep = apps.count { willSleep(it) }
        setStatus("Conectado por ${sh.kind} ✔ · $asleep apps se pueden dormir")
    }

    /** Duerme todas las apps despiertas que no esten protegidas. */
    private fun sleepAll() = withShell("Buscando apps despiertas…") { sh ->
        val exigente = prefs.getBoolean(KEY_EXIGENTE, true)
        val targets = snapshot(sh).filter { willSleep(it) }
        val before = memory().first
        val restricted = restrictedPkgs().toMutableSet()
        // "restricted" existe desde Android 12; antes, "rare" es el cubo mas bajo
        val bucket = if (Build.VERSION.SDK_INT >= 31) "restricted" else "rare"

        targets.forEachIndexed { i, app ->
            setStatus("Durmiendo ${app.label}… (${i + 1}/${targets.size})")
            if (exigente) {
                // Solo apuntamos las que restringimos nosotros, para deshacerlo despues
                val op = sh.run("cmd appops get ${app.pkg} RUN_ANY_IN_BACKGROUND")
                if (!Parsers.isBackgroundRestricted(op)) restricted += app.pkg
                saveRestricted(restricted)
                sh.run(
                    "am force-stop ${app.pkg}; " +
                    "cmd appops set ${app.pkg} RUN_ANY_IN_BACKGROUND ignore; " +
                    "am set-standby-bucket ${app.pkg} $bucket"
                )
            } else {
                sh.run("am force-stop ${app.pkg}")
            }
        }

        setStatus("Vaciando procesos en caché del sistema…")
        sh.run("am kill-all")
        Thread.sleep(1500) // dejar que el sistema recupere la memoria
        val after = memory().first
        val fresh = snapshot(sh)
        main.post { render(fresh); updateRam() }

        val gained = (after - before) / MB
        val ramLine = "RAM libre: ${before / MB} MB → ${after / MB} MB" +
            if (gained > 0) " (+$gained MB)" else ""
        if (targets.isEmpty()) {
            setStatus("No había apps tuyas despiertas. Vacié los procesos en caché del sistema.\n$ramLine")
        } else {
            val usedMb = targets.sumOf { it.kb } / 1024
            setStatus(
                "😴 Dormí ${targets.size} apps (usaban ≈ $usedMb MB).\n$ramLine" +
                if (exigente) "\nModo exigente: no podrán despertarse solas en segundo plano." else ""
            )
        }
    }

    /** Deshace el modo exigente: las apps vuelven a poder funcionar en segundo plano. */
    private fun wakeAll() = withShell("Despertando apps…") { sh ->
        val restricted = restrictedPkgs()
        restricted.forEach { sh.run(unrestrictCmd(it)) }
        saveRestricted(emptySet())
        val apps = snapshot(sh)
        main.post { render(apps) }
        setStatus(
            if (restricted.isEmpty()) "No había apps restringidas por esta app."
            else "☀️ Desperté ${restricted.size} apps: vuelven a funcionar en segundo plano."
        )
    }

    private fun toggleProtected(app: RunningApp) {
        if (busy) return
        val set = protectedPkgs().toMutableSet()
        val nowProtected = set.add(app.pkg)
        if (!nowProtected) set.remove(app.pkg)
        prefs.edit().putStringSet(KEY_PROTECTED, set).apply()
        render(lastApps)

        // Si el modo exigente la habia restringido, se lo quitamos ya
        if (nowProtected && app.pkg in restrictedPkgs()) {
            withShell("Quitando la restricción a ${app.label}…") { sh ->
                sh.run(unrestrictCmd(app.pkg))
                saveRestricted(restrictedPkgs() - app.pkg)
                setStatus("🔒 ${app.label} protegida y sin restricciones.")
            }
        } else {
            setStatus(if (nowProtected) "🔒 ${app.label} protegida." else "😴 ${app.label} se dormirá.")
        }
    }

    private fun willSleep(app: RunningApp) = app.autoProtected == null && app.pkg !in protectedPkgs()

    private fun unrestrictCmd(pkg: String) =
        "cmd appops set $pkg RUN_ANY_IN_BACKGROUND allow; am set-standby-bucket $pkg active"

    /** Abre el shell en segundo plano, ejecuta [block] y muestra los errores. */
    private fun withShell(working: String, block: (PrivShell) -> Unit) {
        if (busy) return
        busy = true
        actionButtons.forEach { it.isEnabled = false; it.alpha = 0.5f }
        setStatus(working)
        worker.execute {
            try {
                val sh = try {
                    Shells.open(filesDir)
                } catch (e: Exception) {
                    setStatus(
                        "No tengo permiso para dormir apps.\n" +
                        "• Conecta a la PC y ejecuta  adb tcpip 5555  (otra vez si reiniciaste).\n" +
                        "• Acepta «Permitir depuración» en la pantalla y toca «Actualizar».\n" +
                        "• Con root: concede el permiso de superusuario.\n" +
                        "(${e.javaClass.simpleName}: ${e.message ?: "sin detalle"})",
                        ok = false
                    )
                    return@execute
                }
                sh.use(block)
            } catch (e: Exception) {
                setStatus("Algo falló: ${e.javaClass.simpleName}: ${e.message ?: "sin detalle"}", ok = false)
            } finally {
                main.post {
                    busy = false
                    actionButtons.forEach { it.isEnabled = true; it.alpha = 1f }
                }
            }
        }
    }

    // ---------------- Datos ----------------

    /** Apps instaladas por el usuario que tienen procesos vivos, con su RAM. */
    private fun snapshot(sh: PrivShell): List<RunningApp> {
        val userPkgs = Parsers.packages(sh.run("pm list packages -3")) - packageName
        val ram = Parsers.ramByPackage(sh.run("ps -A -o RSS,NAME"), userPkgs)

        val auto = LinkedHashMap<String, String>()
        fun mark(pkgs: Collection<String>, reason: String) = pkgs.forEach { auto.putIfAbsent(it, reason) }
        mark(Parsers.playingMedia(sh.run("dumpsys media_session")), "Reproduciendo")
        mark(listOfNotNull(Parsers.homePackage(sh.run(
            "cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME"
        ))), "Launcher")
        mark(Parsers.componentPackages(sh.run("settings get secure default_input_method")), "Teclado")
        mark(Parsers.componentPackages(sh.run("settings get secure enabled_accessibility_services")), "Accesibilidad")
        mark(Parsers.componentPackages(sh.run("settings get secure enabled_notification_listeners")), "Lee notificaciones")
        mark(Parsers.wallpaperPackages(sh.run("dumpsys wallpaper")), "Fondo animado")

        return ram.map { (pkg, kb) -> RunningApp(pkg, labelOf(pkg), kb, auto[pkg]) }
            .sortedByDescending { it.kb }
    }

    private fun labelOf(pkg: String) = labels.getOrPut(pkg) {
        runCatching {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
        }.getOrDefault(pkg)
    }

    /** (RAM libre, RAM total) en bytes. */
    private fun memory(): Pair<Long, Long> {
        val info = ActivityManager.MemoryInfo()
        getSystemService(ActivityManager::class.java).getMemoryInfo(info)
        return info.availMem to info.totalMem
    }

    private fun gb(bytes: Long) = String.format(Locale.getDefault(), "%.1f GB", bytes / GB)

    private fun protectedPkgs(): Set<String> = prefs.getStringSet(KEY_PROTECTED, emptySet()) ?: emptySet()

    private fun restrictedPkgs(): Set<String> = prefs.getStringSet(KEY_RESTRICTED, emptySet()) ?: emptySet()

    private fun saveRestricted(set: Set<String>) {
        prefs.edit().putStringSet(KEY_RESTRICTED, HashSet(set)).apply()
    }

    /** La primera vez protege las apps de mensajes mas comunes (se pueden desmarcar). */
    private fun seedDefaults() {
        if (prefs.getBoolean(KEY_SEEDED, false)) return
        prefs.edit()
            .putStringSet(KEY_PROTECTED, DEFAULT_PROTECTED)
            .putBoolean(KEY_SEEDED, true)
            .apply()
    }

    companion object {
        private const val MB = 1024L * 1024L
        private const val GB = 1024.0 * 1024.0 * 1024.0
        private const val KEY_PROTECTED = "protected"
        private const val KEY_RESTRICTED = "restricted"
        private const val KEY_EXIGENTE = "exigente"
        private const val KEY_AUTO = "auto"
        private const val KEY_SEEDED = "seeded"
        private val DEFAULT_PROTECTED = setOf(
            "com.whatsapp", "com.whatsapp.w4b", "org.telegram.messenger",
            "org.thoughtcrime.securesms", "com.facebook.orca",
        )
    }
}
