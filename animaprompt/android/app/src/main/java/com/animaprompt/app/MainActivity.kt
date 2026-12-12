package com.animaprompt.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import java.io.File
import java.lang.ref.WeakReference
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class MainActivity : ComponentActivity() {
    companion object {
        private var current: WeakReference<MainActivity>? = null

        fun finishAll() {
            current?.get()?.let { it.runOnUiThread { it.finishAndRemoveTask() } }
        }
    }

    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var loading: LinearLayout
    private lateinit var loadingText: TextView
    private lateinit var loadingDetail: TextView
    private lateinit var progress: ProgressBar
    private lateinit var retry: Button
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var customView: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var loadedUrl: String? = null

    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val cb = fileCallback
        fileCallback = null
        cb?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
    }

    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        buildUi()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = goBack()
        })
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        startEngine()
    }

    // ------------------------------------------------------------------ interfaz
    @SuppressLint("SetJavaScriptEnabled")
    private fun buildUi() {
        val bg = ContextCompat.getColor(this, R.color.fondo)
        root = FrameLayout(this).apply { setBackgroundColor(bg) }
        web = WebView(this).apply {
            setBackgroundColor(bg)
            visibility = View.INVISIBLE
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false
            settings.allowContentAccess = true
            settings.textZoom = 100
            settings.setSupportZoom(false)
            settings.builtInZoomControls = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webViewClient = Client()
            webChromeClient = Chrome()
            addJavascriptInterface(Bridge(), "AnimaAndroid")
            setDownloadListener { url, _, _, _, _ -> saveFile(url, Uri.parse(url).lastPathSegment ?: "animacion.mp4") }
        }
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        val dp = resources.displayMetrics.density
        loading = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding((32 * dp).toInt(), 0, (32 * dp).toInt(), 0)
        }
        val logo = android.widget.ImageView(this).apply { setImageResource(R.mipmap.ic_launcher) }
        loading.addView(logo, LinearLayout.LayoutParams((88 * dp).toInt(), (88 * dp).toInt()))
        loadingText = TextView(this).apply {
            text = getString(R.string.cargando)
            setTextColor(ContextCompat.getColor(this@MainActivity, R.color.texto))
            textSize = 18f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, (20 * dp).toInt(), 0, (6 * dp).toInt())
        }
        loading.addView(loadingText)
        loadingDetail = TextView(this).apply {
            text = getString(R.string.cargando_detalle)
            setTextColor(ContextCompat.getColor(this@MainActivity, R.color.texto2))
            textSize = 14f
            gravity = Gravity.CENTER
        }
        loading.addView(loadingDetail)
        progress = ProgressBar(this).apply { isIndeterminate = true }
        loading.addView(progress, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = (20 * dp).toInt()
        })
        retry = Button(this).apply {
            text = getString(R.string.reintentar)
            visibility = View.GONE
            setOnClickListener { startEngine() }
        }
        loading.addView(retry)
        root.addView(loading, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
    }

    private fun showLoading(error: String?) {
        loading.visibility = View.VISIBLE
        progress.visibility = if (error == null) View.VISIBLE else View.GONE
        retry.visibility = if (error == null) View.GONE else View.VISIBLE
        loadingText.text = getString(if (error == null) R.string.cargando else R.string.error_motor)
        loadingDetail.text = error ?: getString(R.string.cargando_detalle)
    }

    private fun startEngine() {
        showLoading(null)
        Engine.start(this) { url, error ->
            if (isFinishing || isDestroyed) return@start
            if (url == null) {
                showLoading(error ?: "?")
                return@start
            }
            EngineService.start(this)
            if (loadedUrl != url) {
                loadedUrl = url
                web.loadUrl(url)
            } else {
                showWeb()
            }
        }
    }

    private fun showWeb() {
        web.visibility = View.VISIBLE
        loading.visibility = View.GONE
    }

    private fun goBack() {
        if (customView != null) {
            web.webChromeClient?.onHideCustomView()
            return
        }
        if (web.visibility != View.VISIBLE) {
            moveTaskToBack(true)
            return
        }
        web.evaluateJavascript("(function(){try{return !!(window.apBack&&window.apBack());}catch(e){return false;}})()") { r ->
            if (r != "true") moveTaskToBack(true)
        }
    }

    // ------------------------------------------------------------------ ciclo de vida
    override fun onResume() {
        super.onResume()
        EngineService.appVisible = true
        web.onResume()
        web.resumeTimers()
        if (Engine.url != null) EngineService.start(this)
    }

    override fun onPause() {
        EngineService.appVisible = false
        web.onPause()
        web.pauseTimers()
        super.onPause()
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        fileCallback?.onReceiveValue(null)
        fileCallback = null
        (web.parent as? ViewGroup)?.removeView(web)
        web.destroy()
        super.onDestroy()
    }

    // ------------------------------------------------------------------ vista web
    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            if (uri.host == "127.0.0.1" || uri.host == "localhost") return false
            openExternal(uri)
            return true
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (url.startsWith("http://127.0.0.1")) showWeb()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w(Engine.TAG, "La vista web se cerró (crash=${detail.didCrash()}); se reinicia la pantalla")
            recreate()
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            return try {
                val intent = params.createIntent().apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                pickFiles.launch(intent)
                true
            } catch (e: ActivityNotFoundException) {
                fileCallback = null
                toast(getString(R.string.sin_app))
                false
            }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) {
                callback.onCustomViewHidden()
                return
            }
            customView = view
            customCallback = callback
            view.setBackgroundColor(Color.BLACK)
            root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            web.visibility = View.INVISIBLE
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }

        override fun onHideCustomView() {
            customView?.let { root.removeView(it) }
            customView = null
            customCallback?.onCustomViewHidden()
            customCallback = null
            web.visibility = View.VISIBLE
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }

        override fun onConsoleMessage(msg: ConsoleMessage): Boolean {
            if (msg.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                Log.w(Engine.TAG, "JS: ${msg.message()} (${msg.sourceId()}:${msg.lineNumber()})")
            }
            return true
        }
    }

    // ------------------------------------------------------------------ puente con la interfaz
    private inner class Bridge {
        @JavascriptInterface
        fun saveVideo(path: String, name: String) = saveFile(path, name)

        @JavascriptInterface
        fun shareVideo(path: String, name: String) = shareFile(path, name)

        @JavascriptInterface
        fun openExternal(url: String) {
            runOnUiThread { openExternal(Uri.parse(url)) }
        }

        @JavascriptInterface
        fun version(): String = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun openExternal(uri: Uri) {
        if (uri.scheme != "http" && uri.scheme != "https" && uri.scheme != "mailto") return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            toast(getString(R.string.sin_app))
        }
    }

    /** Abre un archivo servido por el motor local (solo 127.0.0.1) con el código de acceso. */
    private fun openLocal(path: String): HttpURLConnection {
        val base = Engine.base ?: throw IllegalStateException("El motor no está iniciado")
        val url = URL(URL(base), path)
        if (url.host != "127.0.0.1") throw IllegalArgumentException("Dirección no permitida")
        val conn = url.openConnection() as HttpURLConnection
        conn.setRequestProperty("Cookie", "ap_k=" + (Engine.token ?: ""))
        conn.connectTimeout = 10_000
        conn.readTimeout = 60_000
        if (conn.responseCode != 200) throw IllegalStateException("HTTP ${conn.responseCode}")
        return conn
    }

    private fun cleanName(name: String, fallback: String): String {
        val n = name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]+"), " ").trim().ifEmpty { fallback }
        return if (n.contains('.')) n else "$n.mp4"
    }

    private fun saveFile(path: String, name: String) {
        val clean = cleanName(name, "animacion.mp4")
        val ext = clean.substringAfterLast('.', "mp4").lowercase()
        val isImage = ext in setOf("png", "jpg", "jpeg", "webp")
        thread(name = "anima-guardar") {
            try {
                val conn = openLocal(path)
                val resolver = contentResolver
                val folder = (if (isImage) Environment.DIRECTORY_PICTURES else Environment.DIRECTORY_MOVIES) + "/AnimaPrompt"
                val values = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, clean)
                    put(MediaStore.MediaColumns.MIME_TYPE, mime(ext))
                    put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
                    put(MediaStore.MediaColumns.IS_PENDING, 1)
                }
                val collection = if (isImage) MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                else MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                val uri = resolver.insert(collection, values) ?: throw IllegalStateException("MediaStore")
                try {
                    resolver.openOutputStream(uri)!!.use { out -> conn.inputStream.use { it.copyTo(out) } }
                    values.clear()
                    values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                    resolver.update(uri, values, null, null)
                } catch (e: Exception) {
                    resolver.delete(uri, null, null)
                    throw e
                } finally {
                    conn.disconnect()
                }
                toast(getString(R.string.guardado, "$folder/$clean"))
            } catch (e: Exception) {
                Log.e(Engine.TAG, "Guardar", e)
                toast(getString(R.string.error_guardar, e.message ?: e.toString()))
            }
        }
    }

    private fun shareFile(path: String, name: String) {
        val clean = cleanName(name, "animacion.mp4")
        val ext = clean.substringAfterLast('.', "mp4").lowercase()
        thread(name = "anima-compartir") {
            try {
                val dir = File(cacheDir, "compartir").apply { mkdirs() }
                dir.listFiles()?.forEach { it.delete() }
                val file = File(dir, clean)
                val conn = openLocal(path)
                try {
                    conn.inputStream.use { input -> file.outputStream().use { input.copyTo(it) } }
                } finally {
                    conn.disconnect()
                }
                val uri = FileProvider.getUriForFile(this, "$packageName.archivos", file)
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = mime(ext)
                    putExtra(Intent.EXTRA_STREAM, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                runOnUiThread {
                    try {
                        startActivity(Intent.createChooser(send, getString(R.string.compartir)))
                    } catch (_: ActivityNotFoundException) {
                        toast(getString(R.string.sin_app))
                    }
                }
            } catch (e: Exception) {
                Log.e(Engine.TAG, "Compartir", e)
                toast(getString(R.string.error_guardar, e.message ?: e.toString()))
            }
        }
    }

    private fun mime(ext: String) = when (ext) {
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "webm" -> "video/webm"
        else -> "video/mp4"
    }

    private fun toast(text: String) {
        runOnUiThread { Toast.makeText(this, text, Toast.LENGTH_LONG).show() }
    }
}
