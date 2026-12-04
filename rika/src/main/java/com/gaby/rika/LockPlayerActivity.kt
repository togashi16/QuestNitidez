package com.gaby.rika

import android.annotation.SuppressLint
import android.app.Activity
import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.lang.ref.WeakReference

/**
 * Pone la musica con el celular bloqueado (o con la pantalla apagada).
 *
 *  - YouTube / YouTube Music: el video se ve y suena aqui mismo, encima de la pantalla de
 *    bloqueo, con el reproductor oficial de YouTube, sin desbloquear. YouTube no deja que su
 *    reproductor suene escondido, asi que la pantalla se queda prendida (con poco brillo)
 *    mientras suena; si la apagas, se pausa.
 *  - Spotify y lo demas: si no arrancaron solas detras del bloqueo, se enciende la pantalla y
 *    se pide desbloquear (huella, cara o PIN); al desbloquear, Rika la pone.
 *  - Si el celular no tenia bloqueo (solo estaba la pantalla apagada), abre la app de una vez.
 */
class LockPlayerActivity : Activity() {

    companion object {
        private const val EXTRA_TOKEN = "token"
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_APP = "app"
        private const val EXTRA_IDS = "ids"
        private const val EXTRA_TITLES = "titles"
        private const val EXTRA_TARGET = "target"
        private const val CHANNEL = "rika_lock"
        private const val NOTIF_ID = 9

        /** La pagina se carga "desde" el id de la app: asi YouTube sabe quien pone el video (HTTP Referer). */
        const val BASE_URL = "https://com.gaby.rika/"

        private val ID_RE = Regex("[A-Za-z0-9_-]{11}")

        @Volatile private var current: WeakReference<LockPlayerActivity>? = null

        /** Pausa, continuar y siguiente cuando el video suena aqui. False si no hay video aqui. */
        fun handle(key: MediaCmd.Key): Boolean = current?.get()?.control(key) ?: false

        /** ¿Suena el video aquí? null si no hay video en la pantalla de bloqueo. */
        fun playingHere(): Boolean? = current?.get()?.let { a -> if (a.web != null) a.playing else null }

        /**
         * Enciende la pantalla y muestra el reproductor encima del bloqueo. Se pide de dos formas:
         * como notificacion de pantalla completa (como las alarmas: Android la abre sola aunque la
         * pantalla este apagada) y directo, con el permiso de mostrarse sobre otras apps.
         */
        fun show(ctx: Context, launcher: AppLauncher, title: String, app: String, videos: List<YouTube.Video>, target: Intent) {
            val ok = videos.filter { ID_RE.matches(it.id) }
            val i = Intent(ctx, LockPlayerActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_TOKEN, SystemClock.elapsedRealtime())
                .putExtra(EXTRA_TITLE, title)
                .putExtra(EXTRA_APP, app)
                .putExtra(EXTRA_IDS, ok.map { it.id }.toTypedArray())
                .putExtra(EXTRA_TITLES, ok.map { it.title?.let { t -> Music.shortTitle(t) } ?: title }.toTypedArray())
                .putExtra(EXTRA_TARGET, target)
            try {
                notifyFullScreen(ctx, i, title, app)
            } catch (_: Exception) {
            }
            launcher.startOwn(i)
        }

        private fun notifyFullScreen(ctx: Context, i: Intent, title: String, app: String) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, "Música con el celular bloqueado", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Rika enciende la pantalla para poner tu música aunque el celular esté bloqueado"
                    setSound(null, null)
                    enableVibration(false)
                }
            )
            val pi = PendingIntent.getActivity(ctx, 101, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val n = Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_rika)
                .setContentTitle("🎵 $title")
                .setContentText("Toca para ponerla en $app")
                .setContentIntent(pi)
                .setFullScreenIntent(pi, true)
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .setAutoCancel(true)
                .setTimeoutAfter(60_000)
                .build()
            nm.notify(NOTIF_ID, n)
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var km: KeyguardManager
    private lateinit var titleView: TextView
    private lateinit var status: TextView
    private lateinit var playButton: Button
    private lateinit var unlockButton: Button
    private var web: WebView? = null
    private var token = 0L
    private var app = "la app"
    private var ids: List<String> = emptyList()
    private var titles: List<String> = emptyList()
    private var index = 0
    private var playing = false
    private var ready = false
    private var unlocking = false
    private var dimmed = false

    private val bg = Color.parseColor("#1B1022")
    private val accent = Color.parseColor("#FF6FB5")
    private val fg = Color.parseColor("#F6EEF9")
    private val muted = Color.parseColor("#B9A6C6")

    private val dimRunnable = Runnable { setDim(true) }
    private val readyTimeout = Runnable {
        if (!ready && web != null && !isFinishing) failEmbed("YouTube no cargó aquí (¿hay internet?).")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        km = getSystemService(KeyguardManager::class.java)
        current = WeakReference(this)
        cancelNotification()
        buildUi()
        start(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Llega dos veces (notificacion y directo): solo cuenta si es otra cancion.
        if (intent.getLongExtra(EXTRA_TOKEN, 0) == token) return
        setIntent(intent)
        cancelNotification()
        start(intent)
    }

    private fun start(i: Intent) {
        token = i.getLongExtra(EXTRA_TOKEN, 0)
        val title = i.getStringExtra(EXTRA_TITLE) ?: "tu música"
        app = i.getStringExtra(EXTRA_APP) ?: "la app"
        ids = i.getStringArrayExtra(EXTRA_IDS)?.toList().orEmpty()
        titles = i.getStringArrayExtra(EXTRA_TITLES)?.toList().orEmpty()
        index = 0
        unlocking = false
        titleView.text = "🎵 $title"
        if (!km.isKeyguardLocked) {
            // No habia bloqueo: solo estaba la pantalla apagada. Se abre la app de una vez.
            unlocked()
            return
        }
        if (ids.isEmpty()) {
            releaseWeb()
            playButton.visibility = View.GONE
            unlockButton.text = "🔓 Desbloquear y poner en $app"
            status.text = "$app no empieza con el celular bloqueado. Desbloquéalo (huella, cara o PIN) y la pongo."
            // Se pide cuando la pantalla ya se ve (si no, algunos celulares no muestran el desbloqueo).
            main.postDelayed({ askUnlock() }, 500)
        } else {
            playButton.visibility = View.VISIBLE
            unlockButton.text = "🔓 Abrir en $app"
            status.text = "Cargando el video…"
            loadEmbed(ids[0])
        }
    }

    // ---------------------------------------------------------------- YouTube aqui mismo

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    private fun loadEmbed(id: String) {
        ready = false
        playing = false
        val w = web ?: WebView(this).also { w ->
            w.settings.javaScriptEnabled = true
            w.settings.domStorageEnabled = true
            w.settings.mediaPlaybackRequiresUserGesture = false
            w.setBackgroundColor(Color.BLACK)
            w.webChromeClient = WebChromeClient()
            w.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    // Tocar el logo o el titulo abriria YouTube dentro de esta pantalla: mejor en la app.
                    if (request.isForMainFrame) {
                        askUnlock()
                        return true
                    }
                    return false
                }
            }
            w.addJavascriptInterface(Bridge(), "Rika")
            playerBox.addView(w, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            web = w
        }
        w.loadDataWithBaseURL(BASE_URL, page(id), "text/html", "utf-8", null)
        main.removeCallbacks(readyTimeout)
        main.postDelayed(readyTimeout, 20_000)
        showTitle()
    }

    private fun page(id: String) = """<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;padding:0;background:#000;width:100%;height:100%;overflow:hidden}#p{width:100%;height:100%}</style>
</head><body><div id="p"></div><script>
var player=null;
var tag=document.createElement('script');tag.src='https://www.youtube.com/iframe_api';
tag.onerror=function(){Rika.error(-1);};document.head.appendChild(tag);
function onYouTubeIframeAPIReady(){
 player=new YT.Player('p',{width:'100%',height:'100%',videoId:'$id',
  playerVars:{autoplay:1,playsinline:1,rel:0,origin:'${BASE_URL.trimEnd('/')}'},
  events:{onReady:function(e){Rika.ready();e.target.playVideo();},
          onStateChange:function(e){Rika.state(e.data);},
          onError:function(e){Rika.error(e.data);}}});
}
function rikaPlay(){if(player)player.playVideo();}
function rikaPause(){if(player)player.pauseVideo();}
function rikaLoad(id){if(player)player.loadVideoById(id);}
</script></body></html>"""

    private inner class Bridge {
        @JavascriptInterface fun ready() = runOnUiThread { onReady() }
        @JavascriptInterface fun state(s: Int) = runOnUiThread { onState(s) }
        @JavascriptInterface fun error(code: Int) = runOnUiThread { onError(code) }
    }

    private fun onReady() {
        ready = true
        main.removeCallbacks(readyTimeout)
        status.text = "Empezando…"
    }

    private fun onState(s: Int) {
        when (s) {
            1 -> { // sonando
                ready = true
                main.removeCallbacks(readyTimeout)
                playing = true
                status.text = "▶ Sonando con el celular bloqueado. Si apagas la pantalla, YouTube la pausa."
                playButton.text = "⏸ Pausa"
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                main.removeCallbacks(dimRunnable)
                main.postDelayed(dimRunnable, 20_000)
            }
            2, 0 -> { // pausa / termino
                playing = false
                status.text = if (s == 0) "Terminó." else "⏸ En pausa."
                playButton.text = "▶ Continuar"
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                main.removeCallbacks(dimRunnable)
                setDim(false)
            }
        }
    }

    private fun onError(code: Int) {
        when (code) {
            // El dueño no deja ponerlo fuera de YouTube, no existe o fallo: se prueba el siguiente.
            101, 150, 100, 2, 5 -> if (index + 1 < ids.size) {
                index++
                status.text = "Ese video no se deja poner aquí; pruebo otro…"
                showTitle()
                web?.evaluateJavascript("rikaLoad('${ids[index]}')", null)
            } else {
                failEmbed("Ninguno de los videos se deja poner fuera de YouTube.")
            }
            153 -> failEmbed("YouTube no aceptó su reproductor aquí.")
            else -> failEmbed("No cargó el reproductor de YouTube.")
        }
    }

    private fun failEmbed(why: String) {
        releaseWeb()
        playButton.visibility = View.GONE
        status.text = "$why Desbloquea el celular y lo abro en $app."
        askUnlock()
    }

    private fun showTitle() {
        titles.getOrNull(index)?.takeIf { it.isNotBlank() }?.let { titleView.text = "🎵 $it" }
    }

    private fun control(key: MediaCmd.Key): Boolean {
        val w = web ?: return false
        when (key) {
            MediaCmd.Key.PAUSE -> w.evaluateJavascript("rikaPause()", null)
            MediaCmd.Key.RESUME -> w.evaluateJavascript("rikaPlay()", null)
            // Aunque no haya otro video, no se manda a otra app (podria empezar a sonar Spotify).
            MediaCmd.Key.NEXT -> if (index + 1 < ids.size) {
                index++
                showTitle()
                w.evaluateJavascript("rikaLoad('${ids[index]}')", null)
            } else {
                status.text = "No hay más videos."
            }
            MediaCmd.Key.PREVIOUS -> if (index > 0) {
                index--
                showTitle()
                w.evaluateJavascript("rikaLoad('${ids[index]}')", null)
            } else {
                status.text = "Este es el primero."
            }
        }
        return true
    }

    private fun releaseWeb() {
        main.removeCallbacks(readyTimeout)
        main.removeCallbacks(dimRunnable)
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setDim(false)
        web?.let {
            try {
                it.evaluateJavascript("rikaPause()", null)
                playerBox.removeView(it)
                it.destroy()
            } catch (_: Exception) {
            }
        }
        web = null
        playing = false
    }

    // ---------------------------------------------------------------- Desbloquear

    private fun askUnlock() {
        if (unlocking || isFinishing) return
        if (!km.isKeyguardLocked) {
            unlocked()
            return
        }
        unlocking = true
        web?.evaluateJavascript("rikaPause()", null)
        km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = runOnUiThread { unlocked() }
            override fun onDismissCancelled() = runOnUiThread {
                unlocking = false
                status.text = "Cuando quieras, toca «${unlockButton.text}»."
            }
            override fun onDismissError() = runOnUiThread {
                unlocking = false
                status.text = "No pude pedir el desbloqueo. Desbloquea el celular y toca «${unlockButton.text}»."
            }
        })
    }

    /** Ya se puede abrir la app de musica: Rika la pone (con sus reintentos). */
    private fun unlocked() {
        releaseWeb()
        if (!AppLauncher.canOpenApps(this)) {
            // Sin el permiso de abrir apps, Rika no puede abrirla desde segundo plano: se abre desde aqui.
            @Suppress("DEPRECATION")
            val target = intent.getParcelableExtra<Intent>(EXTRA_TARGET)
            try {
                if (target != null) startActivity(Intent(target).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) {
            }
        }
        try {
            startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_MEDIA_UNLOCKED))
        } catch (_: Exception) {
        }
        finish()
    }

    // ---------------------------------------------------------------- Pantalla

    private lateinit var playerBox: LinearLayout

    private fun buildUi() {
        val dp = resources.displayMetrics.density
        fun px(v: Int) = (v * dp).toInt()
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(bg)
            setPadding(px(20), px(28), px(20), px(20))
        }
        root.addView(TextView(this).apply {
            text = "Rika ✨"
            setTextColor(accent)
            textSize = 22f
            typeface = Typeface.DEFAULT_BOLD
        })
        titleView = TextView(this).apply {
            setTextColor(fg)
            textSize = 18f
            setPadding(0, px(8), 0, px(12))
        }
        root.addView(titleView)
        // El reproductor: 16:9 y nunca menor a 200 x 200 (lo pide YouTube). Nada encima de el.
        val width = resources.displayMetrics.widthPixels - px(40)
        val height = maxOf(width * 9 / 16, px(220))
        playerBox = LinearLayout(this).apply { setBackgroundColor(Color.BLACK) }
        root.addView(playerBox, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, height))
        status = TextView(this).apply {
            setTextColor(muted)
            textSize = 15f
            setPadding(0, px(14), 0, px(14))
        }
        root.addView(status)
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        playButton = button("⏸ Pausa", filled = true) {
            web?.evaluateJavascript(if (playing) "rikaPause()" else "rikaPlay()", null)
        }
        row.addView(playButton, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = px(8) })
        row.addView(button("⏭ Otro video") { control(MediaCmd.Key.NEXT) },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(row)
        unlockButton = button("🔓 Abrir en la app") {
            unlocking = false
            askUnlock()
        }
        root.addView(unlockButton, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = px(10)
        })
        root.addView(button("✕ Cerrar") { finish() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = px(10)
            })
        root.addView(TextView(this).apply {
            text = "Mientras suena el video, la pantalla se queda prendida con poco brillo (YouTube no deja que su " +
                "reproductor suene con la pantalla apagada). Spotify sí sigue sonando con la pantalla apagada."
            setTextColor(muted)
            textSize = 12f
            setPadding(0, px(16), 0, 0)
        })
        setContentView(ScrollView(this).apply {
            isFillViewport = true
            setBackgroundColor(bg)
            addView(root)
        })
    }

    private fun button(text: String, filled: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        this.text = text
        isAllCaps = false
        textSize = 15f
        setTextColor(if (filled) Color.parseColor("#2A0F22") else fg)
        background = GradientDrawable().apply {
            cornerRadius = 22 * resources.displayMetrics.density
            setColor(if (filled) accent else Color.parseColor("#2B1A35"))
        }
        gravity = Gravity.CENTER
        setOnClickListener { onClick() }
    }

    /** Baja el brillo mientras suena (para no gastar tanta bateria); al tocar, vuelve. */
    private fun setDim(on: Boolean) {
        if (dimmed == on) return
        dimmed = on
        window.attributes = window.attributes.apply {
            screenBrightness = if (on) 0.02f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        }
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (ev.action == MotionEvent.ACTION_DOWN) {
            setDim(false)
            main.removeCallbacks(dimRunnable)
            if (playing) main.postDelayed(dimRunnable, 20_000)
        }
        return super.dispatchTouchEvent(ev)
    }

    override fun onStop() {
        super.onStop()
        // YouTube no deja que su reproductor suene sin verse (pantalla apagada o tapada).
        web?.evaluateJavascript("rikaPause()", null)
    }

    override fun onDestroy() {
        if (current?.get() === this) current = null
        main.removeCallbacksAndMessages(null)
        releaseWeb()
        super.onDestroy()
    }

    private fun cancelNotification() {
        try {
            getSystemService(NotificationManager::class.java).cancel(NOTIF_ID)
        } catch (_: Exception) {
        }
    }
}
