package com.gaby.rika

import android.app.ActivityManager
import android.app.usage.StorageStatsManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.os.SystemClock
import android.os.storage.StorageManager
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.ceil

/** Lee la hora, bateria, RAM, almacenamiento, red... del celular. */
object DeviceInfo {

    val es: Locale = Locale("es", "MX")
    private const val GIB = 1024.0 * 1024 * 1024
    private const val GB = 1e9

    data class Battery(val pct: Int, val charging: Boolean, val plug: String?, val tempC: Float?, val fullInMin: Long?)
    data class Ram(val total: Long, val avail: Long, val low: Boolean)
    data class Storage(val total: Long, val free: Long)

    fun battery(ctx: Context): Battery? = try {
        val i = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = i?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        if (i == null || level < 0) null else {
            val scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100).takeIf { it > 0 } ?: 100
            val status = i.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
            val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
            val plug = when (i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0)) {
                BatteryManager.BATTERY_PLUGGED_AC -> "con cargador"
                BatteryManager.BATTERY_PLUGGED_USB -> "por USB"
                BatteryManager.BATTERY_PLUGGED_WIRELESS -> "inalámbrica"
                else -> null
            }
            val t = i.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
                .takeIf { it != Int.MIN_VALUE }?.let { it / 10f }
            val full = if (charging && Build.VERSION.SDK_INT >= 28) {
                ctx.getSystemService(BatteryManager::class.java)?.computeChargeTimeRemaining()
                    ?.takeIf { it > 0 }?.let { it / 60_000 }
            } else null
            Battery(level * 100 / scale, charging, plug, t, full)
        }
    } catch (e: Exception) {
        null
    }

    fun ram(ctx: Context): Ram {
        val mi = ActivityManager.MemoryInfo()
        ctx.getSystemService(ActivityManager::class.java).getMemoryInfo(mi)
        return Ram(mi.totalMem, mi.availMem, mi.lowMemory)
    }

    fun storage(ctx: Context): Storage {
        try {
            val ssm = ctx.getSystemService(StorageStatsManager::class.java)
            return Storage(ssm.getTotalBytes(StorageManager.UUID_DEFAULT), ssm.getFreeBytes(StorageManager.UUID_DEFAULT))
        } catch (_: Exception) {
        }
        val st = StatFs(Environment.getDataDirectory().path)
        return Storage(st.totalBytes, st.availableBytes)
    }

    fun network(ctx: Context): String = try {
        val cm = ctx.getSystemService(ConnectivityManager::class.java)
        val caps = cm.getNetworkCapabilities(cm.activeNetwork)
        if (caps == null) "sin conexión" else {
            val kind = when {
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "datos móviles"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "cable"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "VPN"
                else -> "otra red"
            }
            if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) kind else "$kind (sin internet)"
        }
    } catch (e: Exception) {
        "desconocida"
    }

    fun time(): String = SimpleDateFormat("h:mm a", es).format(Date())
    fun date(): String = SimpleDateFormat("EEEE d 'de' MMMM 'de' yyyy", es).format(Date())

    fun gib(bytes: Long) = String.format(es, "%.1f GB", bytes / GIB)
    fun gb(bytes: Long) = String.format(es, "%.1f GB", bytes / GB)

    /** RAM "de caja": Android reporta un poco menos que lo que dice la caja (7,4 -> 8 GB). */
    fun nominalRam(total: Long): String {
        val g = total / GIB
        val sizes = doubleArrayOf(1.0, 1.5, 2.0, 3.0, 4.0, 6.0, 8.0, 10.0, 12.0, 16.0, 18.0, 20.0, 24.0, 32.0, 64.0)
        val n = sizes.firstOrNull { it >= g } ?: ceil(g)
        return if (n % 1.0 == 0.0) n.toInt().toString() else String.format(es, "%.1f", n)
    }

    private fun uptime(): String {
        val min = SystemClock.elapsedRealtime() / 60_000
        val d = min / 1440
        val h = (min % 1440) / 60
        val m = min % 60
        return buildList {
            if (d > 0) add("$d ${if (d == 1L) "día" else "días"}")
            if (h > 0) add("$h ${if (h == 1L) "hora" else "horas"}")
            add("$m ${if (m == 1L) "minuto" else "minutos"}")
        }.joinToString(", ")
    }

    /** Resumen que se le pasa a Gemini en cada pregunta. */
    fun snapshot(ctx: Context): String = buildString {
        val now = Date()
        appendLine("- Fecha: ${date()}")
        appendLine(
            "- Hora: ${time()} (${SimpleDateFormat("HH:mm", es).format(now)} en formato 24 horas), " +
                "zona horaria ${TimeZone.getDefault().id}"
        )
        battery(ctx)?.let { b ->
            val estado = if (b.charging) "cargando${b.plug?.let { " $it" } ?: ""}" else "sin cargar"
            val temp = b.tempC?.let { String.format(es, ", temperatura %.1f °C", it) } ?: ""
            val lleno = b.fullInMin?.let { ", carga completa en unos $it minutos" } ?: ""
            appendLine("- Batería: ${b.pct} %, $estado$temp$lleno")
        }
        try {
            val p = (ctx.getSystemService(PowerManager::class.java)).isPowerSaveMode
            appendLine("- Ahorro de batería: ${if (p) "activado" else "desactivado"}")
        } catch (_: Exception) {
        }
        try {
            val r = ram(ctx)
            val used = r.total - r.avail
            val pct = if (r.total > 0) used * 100 / r.total else 0
            appendLine(
                "- RAM: ${gib(used)} en uso de ${gib(r.total)} ($pct %), ${gib(r.avail)} libres; " +
                    "el celular es de ${nominalRam(r.total)} GB de RAM" + if (r.low) ". ¡La RAM está casi llena!" else ""
            )
        } catch (_: Exception) {
        }
        try {
            val s = storage(ctx)
            val pct = if (s.total > 0) (s.total - s.free) * 100 / s.total else 0
            appendLine("- Almacenamiento interno («memoria»): ${gb(s.free)} libres de ${gb(s.total)} ($pct % ocupado)")
        } catch (_: Exception) {
        }
        appendLine("- Red: ${network(ctx)}")
        appendLine(
            "- Celular: ${Build.MANUFACTURER.replaceFirstChar { it.uppercase() }} ${Build.MODEL}, " +
                "Android ${Build.VERSION.RELEASE}, ${Runtime.getRuntime().availableProcessors()} núcleos"
        )
        append("- Encendido desde hace: ${uptime()}")
    }

    /** Respuestas sin internet para lo basico (si Gemini falla). */
    fun localAnswer(ctx: Context, question: String): String? = Local.kind(question)?.let { localAnswer(ctx, it) }

    fun localAnswer(ctx: Context, kind: Local.Kind): String? = when (kind) {
        Local.Kind.HORA -> "[happy] ¡Son las ${time()}!"
        Local.Kind.FECHA -> "[happy] ¡Hoy es ${date()}!"
        Local.Kind.BATERIA -> battery(ctx)?.let {
            "[happy] Tienes ${it.pct} por ciento de batería" + if (it.charging) " y estás cargando." else "."
        }
        Local.Kind.RAM -> ram(ctx).let { "[happy] Tienes ${gib(it.avail)} de RAM libres de ${gib(it.total)}." }
        Local.Kind.MEMORIA -> storage(ctx).let { "[happy] Te quedan ${gb(it.free)} libres de ${gb(it.total)} de memoria." }
    }
}

/** Reconoce preguntas basicas sin internet. */
object Local {
    enum class Kind { HORA, FECHA, BATERIA, RAM, MEMORIA }

    fun kind(question: String): Kind? {
        val n = " " + Wake.norm(question) + " "
        fun has(vararg w: String) = w.any { n.contains(" $it ") }
        return when {
            has("ram") -> Kind.RAM
            has("bateria", "pila", "carga", "cargado") -> Kind.BATERIA
            has("memoria", "almacenamiento", "espacio") -> Kind.MEMORIA
            has("que hora", "la hora", "hora es", "horas son") -> Kind.HORA
            has("fecha", "que dia", "dia es hoy", "dia de hoy") -> Kind.FECHA
            else -> null
        }
    }

    /** Palabras de una pregunta simple de hora, fecha, bateria, RAM o memoria. */
    private val simple = setOf(
        "que", "cual", "cuanta", "cuanto", "cuantos", "cuantas", "es", "son", "la", "el", "los", "las", "de", "del",
        "mi", "me", "te", "queda", "quedan", "tengo", "tiene", "tienes", "hay", "hora", "horas", "bateria", "pila",
        "carga", "ram", "memoria", "almacenamiento", "espacio", "libre", "libres", "disponible", "celular", "telefono",
        "cel", "dime", "dices", "decir", "puedes", "podrias", "sabes", "por", "favor", "fecha", "dia", "hoy",
        "porcentaje", "nivel", "actual", "ahora", "ahorita", "exactamente", "y", "a", "oye", "en", "este", "al", "con",
    )

    /**
     * Pregunta simple que Rika contesta al instante sin internet («¿qué hora es?», «¿cuánta
     * batería tengo?»). Si trae algo mas («¿qué hora es en Japón?», «¿a qué hora juega el
     * Madrid?») se la pasa a Gemini.
     */
    fun quick(question: String): Kind? {
        val k = kind(question) ?: return null
        val words = Wake.norm(question).split(" ").filter { it.isNotEmpty() }
        if (words.isEmpty() || words.size > 8 || words.any { it !in simple }) return null
        return k
    }
}
