package com.animaprompt.app

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import java.io.File
import kotlin.concurrent.thread

/** Motor de AnimaPrompt: el mismo programa en Python de la PC, ejecutándose dentro del teléfono. */
object Engine {
    const val TAG = "AnimaPrompt"

    @Volatile var url: String? = null
        private set
    @Volatile var error: String? = null
        private set

    private val waiting = mutableListOf<(String?, String?) -> Unit>()
    private var starting = false

    /** Dirección base (http://127.0.0.1:puerto) y código de acceso. */
    val base: String? get() = url?.let { Uri.parse(it).let { u -> "${u.scheme}://${u.authority}" } }
    val token: String? get() = url?.let { Uri.parse(it).getQueryParameter("k") }

    fun start(context: Context, done: (url: String?, error: String?) -> Unit) {
        val main = Handler(Looper.getMainLooper())
        synchronized(this) {
            url?.let { u -> main.post { done(u, null) }; return }
            waiting += done
            if (starting) return
            starting = true
            error = null
        }
        val app = context.applicationContext
        thread(name = "anima-motor") {
            var u: String? = null
            var e: String? = null
            try {
                val dirs = AssetSync.sync(app)
                if (!Python.isStarted()) Python.start(AndroidPlatform(app))
                val mod = Python.getInstance().getModule("android_main")
                u = mod.callAttr(
                    "start",
                    app.filesDir.absolutePath,
                    app.cacheDir.absolutePath,
                    dirs.web.absolutePath,
                    dirs.workflows.absolutePath,
                    app.applicationInfo.nativeLibraryDir,
                ).toString()
                Log.i(TAG, "Motor listo: " + mod.callAttr("info").toString())
            } catch (t: Throwable) {
                Log.e(TAG, "No se pudo iniciar el motor", t)
                e = t.message ?: t.toString()
            }
            val callbacks: List<(String?, String?) -> Unit>
            synchronized(this) {
                url = u
                error = e
                starting = false
                callbacks = waiting.toList()
                waiting.clear()
            }
            main.post { callbacks.forEach { it(u, e) } }
        }
    }

    /** Trabajos en cola o en marcha (0 si el motor no está iniciado). */
    fun busy(): Int {
        if (url == null || !Python.isStarted()) return 0
        return try {
            Python.getInstance().getModule("android_main").callAttr("busy").toInt()
        } catch (t: Throwable) {
            0
        }
    }
}

/** Copia la interfaz web (y los flujos de ComfyUI) del APK a la memoria de la app. */
object AssetSync {
    class Dirs(val web: File, val workflows: File)

    fun sync(context: Context): Dirs {
        val root = File(context.filesDir, "interfaz")
        val dirs = Dirs(File(root, "web"), File(root, "workflows"))
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        val stamp = "${info.longVersionCode}-${info.lastUpdateTime}"
        val marker = File(root, ".version")
        if (marker.exists() && marker.readText() == stamp && File(dirs.web, "index.html").exists()) return dirs
        root.deleteRecursively()
        root.mkdirs()
        copy(context, "web", dirs.web)
        copy(context, "workflows", dirs.workflows)
        dirs.workflows.mkdirs()
        marker.writeText(stamp)
        return dirs
    }

    private fun copy(context: Context, path: String, dest: File) {
        val am = context.assets
        val children = am.list(path) ?: emptyArray()
        if (children.isEmpty()) {
            // Es un archivo (o una carpeta vacía).
            try {
                am.open(path).use { input ->
                    dest.parentFile?.mkdirs()
                    dest.outputStream().use { input.copyTo(it) }
                }
            } catch (_: java.io.IOException) {
                dest.mkdirs()
            }
            return
        }
        dest.mkdirs()
        for (child in children) copy(context, "$path/$child", File(dest, child))
    }
}
