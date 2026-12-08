package com.gaby.capturadora

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.PermissionInfo
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.display.DisplayManager
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.GestureDetector
import android.view.Gravity
import android.view.Display
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import java.nio.ByteBuffer
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Capturadora 4K
 *
 * Muestra y graba la senal HDMI (por ejemplo de una PS5) que entrega una capturadora
 * USB (UVC) conectada al celular. La imagen se recibe a la resolucion completa de la
 * capturadora, hasta 3840x2160 a 60 fps, aunque la pantalla del celular sea menor:
 * solo se reduce al mostrarla; grabaciones y capturas se guardan a resolucion completa.
 */
class MainActivity : Activity(), SurfaceHolder.Callback, GlRenderer.Callbacks, AudioEngine.Listener {

    private lateinit var usb: UsbManager
    private lateinit var prefs: Prefs
    private lateinit var renderer: GlRenderer
    private lateinit var audio: AudioEngine
    private lateinit var power: PowerMonitor
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()     // USB y grabacion, en orden
    private val saver = Executors.newSingleThreadExecutor()  // guardar capturas de imagen

    // ---- Estado de la captura (se cambia en el hilo io)
    private val nativeLock = Any()
    @Volatile private var handle = 0L
    private var connection: UsbDeviceConnection? = null
    @Volatile private var device: UsbDevice? = null
    @Volatile private var modes: List<CaptureMode> = emptyList()
    @Volatile private var currentMode: CaptureMode? = null
    @Volatile private var autoMode = true
    @Volatile private var usbSpeed = 0
    @Volatile private var recorder: Recorder? = null
    @Volatile private var recordStartMs = 0L
    @Volatile private var modeStartMs = 0L
    @Volatile private var started = false
    @Volatile private var permissionPending = false

    // ---- Permisos (Meta Quest incluido)
    /** Meta Quest: textos para el visor (version Quest o instalada en un Quest). */
    private val quest = BuildConfig.QUEST || QuestSupport.isQuestDevice()
    /** Horizon OS rechazo el USB sin aviso teniendo ya su permiso: pedir tambien el de camara. */
    @Volatile private var cameraToo = false
    @Volatile private var usbRequestAtMs = 0L
    @Volatile private var lastUsbResult = "todavía no se pidió"
    private var openSettingsIfDenied = false

    // Reconexion sin cortar la grabacion: al enchufar el cargador en un hub USB-C con carga,
    // muchos celulares reinician el USB un instante y la capturadora "se desconecta".
    @Volatile private var reconnecting = false
    private val reconnectTimeout = Runnable { runIo { giveUpReconnectBlocking() } }

    // Avisos de bateria (hilo principal)
    private var lastCharging: Boolean? = null
    private var lowBatteryWarned = false
    private var hotWarned = false
    private var askedPermissions = false

    // ---- Vistas
    private lateinit var surfaceView: SurfaceView
    private lateinit var controls: View
    private lateinit var statusText: TextView
    private lateinit var statsText: TextView
    private lateinit var hintBox: View
    private lateinit var hintTitle: TextView
    private lateinit var hintBody: TextView
    private lateinit var hintActions: LinearLayout
    private var hintKey = ""
    private lateinit var recBadge: TextView
    private lateinit var recButton: TextView
    private lateinit var audioButton: TextView
    private lateinit var batteryButton: TextView
    private lateinit var frameGenButton: TextView
    private var frameGenSlowTicks = 0
    private var frameGenSlowWarned = false
    private var viewW = 0
    private var viewH = 0
    private var hintShown = true
    private val hideControls = Runnable { setControlsVisible(false) }

    // Colores
    private val accent = Color.parseColor("#4FC3F7")
    private val fg = Color.parseColor("#E8EAF0")
    private val muted = Color.parseColor("#9AA0B4")
    private val red = Color.parseColor("#FF5252")

    // =====================================================================
    // Ciclo de vida
    // =====================================================================

    // Antes de Android 13 no existe RECEIVER_NOT_EXPORTED. No hay riesgo: ATTACHED/DETACHED
    // solo los envia el sistema, y el permiso USB se vuelve a comprobar con hasPermission().
    @SuppressLint("UnspecifiedRegisterReceiverFlag")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        usb = getSystemService(Context.USB_SERVICE) as UsbManager
        prefs = Prefs(this)
        // Antes de construir la interfaz: los botones leen el estado del audio y del video.
        audio = AudioEngine(this, this).apply { monitorEnabled = prefs.monitorAudio }
        power = PowerMonitor(this) { onPowerChanged(it) }
        renderer = GlRenderer(this).apply {
            scaleMode = prefs.scaleMode
            colorRange = prefs.colorRange
            colorMatrix = prefs.colorMatrix
            frameGenEnabled = prefs.frameGen
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.attributes = window.attributes.apply {
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        setContentView(buildUi())
        renderer.start()

        val filter = IntentFilter().apply {
            addAction(ACTION_USB_PERMISSION)
            addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED)
            addAction(UsbManager.ACTION_USB_DEVICE_DETACHED)
        }
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(usbReceiver, filter)
        }
        showHint(TITLE_NO_DEVICE, BODY_NO_DEVICE)
    }

    override fun onStart() {
        super.onStart()
        started = true
        enterImmersive()
        power.start()
        (getSystemService(Context.DISPLAY_SERVICE) as DisplayManager).registerDisplayListener(displayListener, main)
        applyDisplayRate()
        main.post(statsTick)
        ensurePermissionsThenConnect()
    }

    override fun onStop() {
        started = false
        main.removeCallbacks(statsTick)
        main.removeCallbacks(reconnectTimeout)
        power.stop()
        (getSystemService(Context.DISPLAY_SERVICE) as DisplayManager).unregisterDisplayListener(displayListener)
        runIo { disconnectBlocking() }
        super.onStop()
    }

    override fun onDestroy() {
        unregisterReceiver(usbReceiver)
        runIo { disconnectBlocking() }
        io.shutdown()
        io.awaitTermination(5, TimeUnit.SECONDS)
        renderer.shutdown()
        saver.shutdown()
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == UsbManager.ACTION_USB_DEVICE_ATTACHED) connect()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) enterImmersive()
    }

    // =====================================================================
    // Permisos y USB
    // =====================================================================

    /** Permiso de Horizon OS para camaras USB; null si este sistema no lo tiene (celulares). */
    private val usbCameraPermission: PermissionInfo? by lazy {
        try {
            packageManager.getPermissionInfo(QuestSupport.PERM_USB_CAMERA, 0)
        } catch (_: PackageManager.NameNotFoundException) {
            null
        }
    }

    private val appName: String by lazy { applicationInfo.loadLabel(packageManager).toString() }

    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    /** Permisos sin los cuales el sistema rechaza el permiso USB de una capturadora. */
    private fun videoPermissions() = QuestSupport.videoPermissions(usbCameraPermission != null, cameraToo)

    private fun ensurePermissionsThenConnect() {
        val missing = (videoPermissions() + Manifest.permission.RECORD_AUDIO).filter { !granted(it) }
        if (missing.isNotEmpty() && !askedPermissions) {
            askedPermissions = true
            requestPermissions(missing.toTypedArray(), REQ_PERMISSIONS)
            return
        }
        connect()
    }

    /** Boton «Dar permiso»: vuelve a preguntar o, si ya no se puede, abre los ajustes de la app. */
    private fun askVideoPermissions() {
        val missing = videoPermissions().filter { !granted(it) }
        if (missing.isEmpty()) {
            connect()
            return
        }
        openSettingsIfDenied = true
        requestPermissions(missing.toTypedArray(), REQ_GRANT)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_GRANT && openSettingsIfDenied) {
            openSettingsIfDenied = false
            // Rechazado y sin poder volver a preguntar: hay que activarlo en los ajustes
            val blocked = permissions.indices.any { i ->
                grantResults.getOrNull(i) != PackageManager.PERMISSION_GRANTED &&
                    !shouldShowRequestPermissionRationale(permissions[i])
            }
            if (blocked) openAppSettings()
        }
        if ((requestCode == REQ_PERMISSIONS || requestCode == REQ_GRANT) && started) connect()
    }

    private fun openAppSettings() {
        try {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            toast("Activa los permisos de cámara y vuelve a la app")
        } catch (_: ActivityNotFoundException) {
            toast("Abre Configuración → Apps → $appName → Permisos")
        }
    }

    private val usbReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val dev: UsbDevice? = if (Build.VERSION.SDK_INT >= 33) {
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(UsbManager.EXTRA_DEVICE)
            }
            when (intent.action) {
                ACTION_USB_PERMISSION -> {
                    permissionPending = false
                    val granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false) ||
                        (dev != null && usb.hasPermission(dev))
                    val ms = SystemClock.elapsedRealtime() - usbRequestAtMs
                    val silent = !granted && QuestSupport.deniedWithoutDialog(ms)
                    lastUsbResult = (if (granted) "concedido" else "rechazado") + " a los $ms ms" +
                        if (silent) " (sin aviso: lo rechazó el sistema)" else ""
                    if (granted) connect() else onUsbDenied(silent)
                }
                UsbManager.ACTION_USB_DEVICE_ATTACHED -> connect()
                UsbManager.ACTION_USB_DEVICE_DETACHED -> {
                    if (dev != null && dev.deviceName == device?.deviceName) {
                        runIo {
                            if (recorder != null && started) {
                                suspendForReconnectBlocking()
                            } else {
                                disconnectBlocking()
                                showHint(TITLE_NO_DEVICE, BODY_NO_DEVICE)
                            }
                        }
                    }
                }
            }
        }
    }

    private fun findCaptureDevice(): UsbDevice? = usb.deviceList.values.firstOrNull { d ->
        (0 until d.interfaceCount).any { d.getInterface(it).interfaceClass == UsbConstants.USB_CLASS_VIDEO }
    }

    private fun requestUsbPermission(dev: UsbDevice) {
        val intent = Intent(ACTION_USB_PERMISSION).setPackage(packageName)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        usbRequestAtMs = SystemClock.elapsedRealtime()
        lastUsbResult = "esperando respuesta…"
        try {
            // Un codigo por dispositivo: con el mismo codigo algunos sistemas no muestran el segundo aviso
            usb.requestPermission(dev, PendingIntent.getBroadcast(this, dev.deviceName.hashCode(), intent, flags))
        } catch (e: RuntimeException) {
            Log.e(TAG, "requestPermission", e)
            permissionPending = false
            lastUsbResult = "no se pudo pedir: $e"
            showHint(TITLE_USB_DENIED, "El sistema no dejó pedir el permiso: ${e.message}", diagnosticsAction())
        }
    }

    private fun retryUsbPermission() {
        permissionPending = false
        connect()
    }

    private fun diagnosticsAction() = listOf<Pair<String, () -> Unit>>("Diagnóstico" to { showDiagnostics() })

    private fun onUsbDenied(silent: Boolean) {
        // Horizon OS lo rechazo sin aviso teniendo ya «Camara USB»: probar tambien con el de camara
        if (silent && usbCameraPermission != null && !cameraToo && !granted(Manifest.permission.CAMERA)) {
            cameraToo = true
            showHint(
                TITLE_CAMERA_PERMISSION,
                BODY_CAMERA_TOO,
                listOf<Pair<String, () -> Unit>>("Dar permiso" to { askVideoPermissions() }) + diagnosticsAction(),
            )
            requestPermissions(arrayOf(Manifest.permission.CAMERA), REQ_PERMISSIONS)
            return
        }
        val body = when {
            quest && silent -> BODY_USB_DENIED_QUEST_SILENT
            quest -> BODY_USB_DENIED_QUEST
            silent -> BODY_USB_DENIED_SILENT
            else -> BODY_USB_DENIED
        }
        showHint(TITLE_USB_DENIED, body, listOf<Pair<String, () -> Unit>>("Pedir permiso otra vez" to { retryUsbPermission() }) + diagnosticsAction())
    }

    private fun showMissingPermission(missing: List<String>) {
        val usbCamera = QuestSupport.PERM_USB_CAMERA in missing
        var body = if (usbCamera) BODY_USB_CAMERA_PERMISSION else BODY_CAMERA_PERMISSION
        if (usbCamera && usbCameraPermission?.protection != PermissionInfo.PROTECTION_DANGEROUS) {
            body += "\n\nSi «Dar permiso» no muestra nada, con el visor conectado a una PC:\n" +
                "adb shell pm grant $packageName ${QuestSupport.PERM_USB_CAMERA}"
        }
        showHint(
            if (usbCamera) TITLE_USB_CAMERA_PERMISSION else TITLE_CAMERA_PERMISSION,
            body,
            listOf<Pair<String, () -> Unit>>("Dar permiso" to { askVideoPermissions() }) + diagnosticsAction(),
        )
    }

    /**
     * Ejecuta en el hilo de USB/grabacion. Un error ahi no debe cerrar la app:
     * se muestra en pantalla para poder saber que paso.
     */
    private fun runIo(task: () -> Unit) {
        try {
            io.execute {
                try {
                    task()
                } catch (t: Throwable) {
                    Log.e(TAG, "io", t)
                    showHint("Ocurrió un error", t.toString())
                }
            }
        } catch (_: RejectedExecutionException) {
            // La actividad ya se esta cerrando
        }
    }

    private fun connect() {
        if (!started) return
        runIo { connectBlocking() }
    }

    private fun connectBlocking() {
        if (handle != 0L || !started) return
        val dev = findCaptureDevice()
        if (dev == null) {
            if (!reconnecting) showHint(TITLE_NO_DEVICE, BODY_NO_DEVICE)
            return
        }
        if (!usb.hasPermission(dev)) {
            val missing = videoPermissions().filter { !granted(it) }
            if (missing.isNotEmpty()) {
                showMissingPermission(missing)
                return
            }
            val waited = SystemClock.elapsedRealtime() - usbRequestAtMs
            if (!permissionPending || waited > QuestSupport.USB_REQUEST_TIMEOUT_MS) {
                permissionPending = true
                main.post { requestUsbPermission(dev) }
            }
            showHint(
                "Permiso USB",
                if (quest) BODY_USB_ASK_QUEST else BODY_USB_ASK,
                listOf<Pair<String, () -> Unit>>("No aparece el aviso" to { retryUsbPermission() }) + diagnosticsAction(),
            )
            return
        }
        openBlocking(dev)
    }

    private fun openBlocking(dev: UsbDevice) {
        showHint("Conectando…", dev.productName ?: "Capturadora USB")
        val conn = usb.openDevice(dev)
        if (conn == null) {
            showHint("No se pudo abrir la capturadora", "Desconéctala y vuelve a conectarla.")
            return
        }
        val h = NativeCapture.nativeCreate()
        val r = NativeCapture.nativeOpen(h, conn.fileDescriptor)
        if (r != 0) {
            val msg = NativeCapture.nativeLastError(h)
            NativeCapture.nativeDestroy(h)
            conn.close()
            showHint("No se pudo abrir la capturadora", msg)
            return
        }
        val list = CaptureMode.parse(NativeCapture.nativeModes(h))
        connection = conn
        device = dev
        modes = list
        usbSpeed = NativeCapture.nativeUsbSpeed(h)
        synchronized(nativeLock) { handle = h }

        val usable = CaptureMode.sorted(list)
        if (usable.isEmpty()) {
            val formats = list.map { it.formatName }.distinct().joinToString()
            showHint("Formato no compatible", "La capturadora solo ofrece: $formats")
            return
        }
        val saved = prefs.savedModeKey(dev)?.let { k -> usable.firstOrNull { it.key() == k } }
        autoMode = saved == null
        val resuming = reconnecting && recorder != null
        startModeBlocking(saved ?: CaptureMode.best(list)!!, keepRecording = resuming)
        if (resuming) {
            reconnecting = false
            main.removeCallbacks(reconnectTimeout)
            if (currentMode != null) {
                toast("Capturadora reconectada: la grabación sigue")
            } else {
                stopRecordingBlocking()
            }
        }
        audio.start(dev.productName)
        recorder?.let { if (it.hasAudio) audio.recorder = it }
    }

    private fun decodeThreadsFor(m: CaptureMode): Int {
        if (m.kind != CaptureMode.KIND_MJPEG) return 1
        if (prefs.decodeThreads > 0) return prefs.decodeThreads
        val cores = Runtime.getRuntime().availableProcessors()
        return if (m.pixels > 2_500_000) min(max(cores - 2, 2), 5) else 2
    }

    /** Arranca (o cambia) el modo de video. Si falla prueba modos mas livianos. */
    private fun startModeBlocking(mode: CaptureMode, keepRecording: Boolean = false) {
        val h = handle
        if (h == 0L) return
        if (!keepRecording) stopRecordingBlocking()
        renderer.setSource(0)
        NativeCapture.nativeStop(h)
        currentMode = null

        var firstError: String? = null
        for (m in listOf(mode) + CaptureMode.fallbacks(modes, mode)) {
            val r = NativeCapture.nativeStart(
                h, m.kind, m.iface, m.formatIndex, m.frameIndex, m.width, m.height, m.interval, decodeThreadsFor(m),
            )
            if (r == 0) {
                currentMode = m
                modeStartMs = SystemClock.elapsedRealtime()
                renderer.setSource(h)
                showHint("Esperando imagen…", m.label())
                if (m != mode) toast("No se pudo usar ${mode.label()} ($firstError). Usando ${m.label()}.")
                return
            }
            if (firstError == null) firstError = NativeCapture.nativeLastError(h)
        }
        showHint("No se pudo iniciar el video", firstError ?: "")
    }

    private fun disconnectBlocking() {
        reconnecting = false
        main.removeCallbacks(reconnectTimeout)
        stopRecordingBlocking()
        releaseDeviceBlocking()
    }

    /** Suelta la capturadora (sin tocar la grabacion). */
    private fun releaseDeviceBlocking() {
        audio.recorder = null
        audio.stop()
        renderer.setSource(0)
        val h = handle
        if (h != 0L) {
            NativeCapture.nativeStop(h)
            NativeCapture.nativeClose(h)
            synchronized(nativeLock) {
                handle = 0L
                NativeCapture.nativeDestroy(h)
            }
        }
        connection?.close()
        connection = null
        device = null
        currentMode = null
        modes = emptyList()
        usbSpeed = 0
    }

    /**
     * La capturadora desaparecio mientras se grababa (por ejemplo al enchufar el cargador
     * en el hub). La grabacion queda abierta hasta [RECONNECT_WAIT_MS]: si vuelve, sigue en
     * el mismo archivo (con un salto en el tiempo); si no, se guarda.
     */
    private fun suspendForReconnectBlocking() {
        releaseDeviceBlocking()
        reconnecting = true
        main.removeCallbacks(reconnectTimeout)
        main.postDelayed(reconnectTimeout, RECONNECT_WAIT_MS)
        showHint(
            "Reconectando la capturadora…",
            "La grabación sigue. Si no vuelve en ${RECONNECT_WAIT_MS / 1000} s se guarda el video.\n" +
                "Si el sistema pregunta por la capturadora, acepta (marca «Usar siempre»).",
        )
        connect()
    }

    private fun giveUpReconnectBlocking() {
        if (!reconnecting) return
        reconnecting = false
        if (device == null) {
            stopRecordingBlocking()
            showHint(TITLE_NO_DEVICE, BODY_NO_DEVICE)
        }
    }

    // =====================================================================
    // Grabacion y capturas
    // =====================================================================

    private fun toggleRecording() {
        if (recorder != null) runIo { stopRecordingBlocking() } else runIo { startRecordingBlocking() }
    }

    private fun startRecordingBlocking() {
        if (recorder != null) return
        val mode = currentMode
        if (mode == null || renderer.frameWidth <= 0) {
            toast("Todavía no llega video para grabar")
            return
        }
        val w = renderer.frameWidth
        val hgt = renderer.frameHeight
        val fps = max(1, mode.fpsRounded)
        val cfg = Recorder.chooseVideoConfig(w, hgt, fps, prefs.recQuality)
        if (cfg == null) {
            toast("Este celular no tiene un codificador de video compatible")
            return
        }
        val af = if (audio.active) Recorder.AudioFormat(audio.sampleRate, audio.channels) else null
        val rec = Recorder(this, cfg, af)
        val surface = try {
            rec.start()
        } catch (t: Throwable) {
            toast("No se pudo iniciar la grabación: ${t.message}")
            return
        }
        val minInterval = if (cfg.fps < fps) 1_000_000_000L / cfg.fps * 85 / 100 else 0L
        renderer.setEncoder(surface, cfg.width, cfg.height, minInterval)
        audio.recorder = rec
        recorder = rec
        recordStartMs = SystemClock.elapsedRealtime()
        var msg = "Grabando ${cfg.width}×${cfg.height} a ${cfg.fps} fps (${cfg.codecLabel})"
        if (cfg.width < w || cfg.fps < fps) msg += ". Tu celular no puede codificar ${w}×$hgt a $fps fps."
        if (af == null) msg += " Sin audio."
        toast(msg)
        main.post { updateRecordingUi(false) }
    }

    private fun stopRecordingBlocking() {
        val rec = recorder ?: return
        reconnecting = false
        main.removeCallbacks(reconnectTimeout)
        recorder = null
        audio.recorder = null
        renderer.setEncoder(null, 0, 0, 0)
        main.post { updateRecordingUi(true) }
        val uri = rec.stop()
        main.post { updateRecordingUi(false) }
        toast(if (uri != null) "Video guardado en Películas/Capturadora" else "No se pudo guardar el video")
    }

    private fun takeScreenshot() {
        if (renderer.frameWidth <= 0) {
            toast("Todavía no llega imagen")
            return
        }
        renderer.requestScreenshot()
    }

    override fun onScreenshot(pixels: ByteBuffer, width: Int, height: Int) {
        saver.execute {
            try {
                val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                bmp.copyPixelsFromBuffer(pixels)
                val name = "Captura_" + SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date()) + ".jpg"
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, name)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                    put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/Capturadora")
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
                val uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("MediaStore")
                contentResolver.openOutputStream(uri)?.use { bmp.compress(Bitmap.CompressFormat.JPEG, 97, it) }
                values.clear()
                values.put(MediaStore.Images.Media.IS_PENDING, 0)
                contentResolver.update(uri, values, null, null)
                bmp.recycle()
                toast("Captura ${width}×$height guardada en Imágenes/Capturadora")
            } catch (t: Throwable) {
                toast("No se pudo guardar la captura: ${t.message}")
            }
        }
    }

    override fun onRendererError(message: String) {
        toast("Error de video: $message")
    }

    override fun onFrameGenFailed(message: String) {
        main.post {
            prefs.frameGen = false
            applyDisplayRate()
            updateFrameGenButton()
        }
        toast(message)
    }

    override fun onAudioState(active: Boolean, message: String?) {
        main.post { updateAudioButton() }
        if (message != null) toast(message)
    }

    // =====================================================================
    // Interfaz
    // =====================================================================

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun label(size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        textSize = size
        setTextColor(color)
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

    private fun pill(text: String, color: Int = fg, onClick: () -> Unit) = TextView(this).apply {
        this.text = text
        textSize = 14f
        setTextColor(color)
        typeface = Typeface.DEFAULT_BOLD
        gravity = Gravity.CENTER
        setPadding(dp(14), dp(8), dp(14), dp(8))
        background = GradientDrawable().apply {
            cornerRadius = dp(18).toFloat()
            setColor(Color.argb(170, 29, 33, 48))
            setStroke(dp(1), Color.argb(90, 255, 255, 255))
        }
        setOnClickListener {
            onClick()
            scheduleHideControls()
        }
    }

    private fun buildUi(): View {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        surfaceView = SurfaceView(this).apply {
            holder.setFormat(PixelFormat.RGBA_8888)
            holder.addCallback(this@MainActivity)
        }
        root.addView(surfaceView, FrameLayout.LayoutParams(MATCH, MATCH))
        setupGestures()

        // Mensaje central (sin video). Con scroll: algunos avisos son largos.
        val hint = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(48), dp(64), dp(48), dp(32))
        }
        hintTitle = label(22f, fg, bold = true).apply { gravity = Gravity.CENTER }
        hintBody = label(15f, muted).apply {
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(16))
        }
        hintActions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        hint.addView(hintTitle)
        hint.addView(hintBody)
        hint.addView(hintActions)
        val hintScroll = ScrollView(this).apply {
            isFillViewport = true
            addView(hint, FrameLayout.LayoutParams(MATCH, WRAP))
        }
        hintBox = hintScroll
        root.addView(hintScroll, FrameLayout.LayoutParams(MATCH, MATCH))

        // Barra superior
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(20), dp(10), dp(20), dp(22))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.argb(210, 0, 0, 0), Color.TRANSPARENT),
            )
        }
        statusText = label(13f, fg).apply { maxLines = 2 }
        bar.addView(statusText, LinearLayout.LayoutParams(0, WRAP, 1f))
        fun addButton(v: View) {
            bar.addView(v, LinearLayout.LayoutParams(WRAP, WRAP).apply { marginStart = dp(8) })
        }
        addButton(pill("Modo") { showModeDialog() })
        addButton(pill("Foto") { takeScreenshot() })
        recButton = pill("● Grabar", red) { toggleRecording() }
        addButton(recButton)
        audioButton = pill("Audio") { toggleAudio() }
        addButton(audioButton)
        batteryButton = pill("🔋") { showChargingHelp() }
        addButton(batteryButton)
        frameGenButton = pill("Gen. cuadros") { toggleFrameGen() }
        addButton(frameGenButton)
        addButton(pill("Ajustes") { showSettings() })
        controls = bar
        root.addView(bar, FrameLayout.LayoutParams(MATCH, WRAP, Gravity.TOP))

        // Estadisticas (abajo a la izquierda)
        statsText = label(11f, fg).apply {
            typeface = Typeface.MONOSPACE
            setPadding(dp(10), dp(6), dp(10), dp(6))
            background = GradientDrawable().apply {
                cornerRadius = dp(8).toFloat()
                setColor(Color.argb(140, 0, 0, 0))
            }
        }
        root.addView(statsText, FrameLayout.LayoutParams(WRAP, WRAP, Gravity.BOTTOM or Gravity.START).apply {
            setMargins(dp(16), dp(16), dp(16), dp(16))
        })

        // Indicador de grabacion (abajo a la derecha, visible aunque se oculten los controles)
        recBadge = label(14f, Color.WHITE, bold = true).apply {
            setPadding(dp(12), dp(6), dp(12), dp(6))
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(Color.argb(200, 200, 30, 30))
            }
            visibility = View.GONE
        }
        root.addView(recBadge, FrameLayout.LayoutParams(WRAP, WRAP, Gravity.BOTTOM or Gravity.END).apply {
            setMargins(dp(16), dp(16), dp(16), dp(16))
        })

        updateAudioButton()
        updateFrameGenButton()
        return root
    }

    private fun setupGestures() {
        val scale = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(d: ScaleGestureDetector): Boolean {
                zoomAround(renderer.zoom * d.scaleFactor, d.focusX, d.focusY)
                return true
            }
        })
        val gestures = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                surfaceView.performClick()
                setControlsVisible(!controlsVisible())
                return true
            }

            override fun onDoubleTap(e: MotionEvent): Boolean {
                // Doble toque: alterna entre "ver todo" y "1 pixel del video = 1 pixel de pantalla"
                if (renderer.zoom > 1.01f) {
                    resetZoom()
                } else {
                    val fw = renderer.frameWidth
                    val fh = renderer.frameHeight
                    if (fw > 0) {
                        val z = ViewTransform.pixelExactZoom(viewW, viewH, fw, fh, renderer.scaleMode)
                        zoomAround(if (z > 1.05f) z else 2f, e.x, e.y)
                    }
                }
                return true
            }

            override fun onScroll(e1: MotionEvent?, e2: MotionEvent, dx: Float, dy: Float): Boolean {
                if (renderer.zoom <= 1.001f || viewW == 0) return false
                setPan(renderer.panX - 2f * dx / viewW, renderer.panY + 2f * dy / viewH)
                return true
            }
        })
        @Suppress("ClickableViewAccessibility")
        surfaceView.setOnTouchListener { _, ev ->
            scale.onTouchEvent(ev)
            gestures.onTouchEvent(ev)
            true
        }
        // Joystick del control del Quest (o rueda del raton) sobre la imagen: zoom
        surfaceView.setOnGenericMotionListener { _, ev ->
            val v = if (ev.action == MotionEvent.ACTION_SCROLL) ev.getAxisValue(MotionEvent.AXIS_VSCROLL) else 0f
            if (v == 0f || renderer.frameWidth <= 0) return@setOnGenericMotionListener false
            zoomAround(renderer.zoom * (1f + 0.15f * v.coerceIn(-2f, 2f)), ev.x, ev.y)
            true
        }
    }

    private fun zoomAround(newZoom: Float, x: Float, y: Float) {
        if (viewW == 0 || viewH == 0) return
        val old = renderer.zoom
        val z = newZoom.coerceIn(1f, 8f)
        val k = z / old
        val fx = 2f * x / viewW - 1f
        val fy = 1f - 2f * y / viewH
        renderer.zoom = z
        setPan(fx - (fx - renderer.panX) * k, fy - (fy - renderer.panY) * k)
    }

    private fun setPan(px: Float, py: Float) {
        val fw = max(1, renderer.frameWidth)
        val fh = max(1, renderer.frameHeight)
        val (cx, cy) = ViewTransform.clampPan(viewW, viewH, fw, fh, renderer.scaleMode, renderer.zoom, px, py)
        renderer.panX = cx
        renderer.panY = cy
        renderer.requestRedraw()
    }

    private fun resetZoom() {
        renderer.zoom = 1f
        renderer.panX = 0f
        renderer.panY = 0f
        renderer.requestRedraw()
    }

    private fun controlsVisible() = controls.visibility == View.VISIBLE

    private fun setControlsVisible(visible: Boolean) {
        main.removeCallbacks(hideControls)
        controls.visibility = if (visible || hintShown) View.VISIBLE else View.GONE
        statsText.visibility = if ((visible || hintShown) && prefs.showStats) View.VISIBLE else View.GONE
        if (visible) scheduleHideControls()
    }

    private fun scheduleHideControls() {
        main.removeCallbacks(hideControls)
        if (!hintShown) main.postDelayed(hideControls, 5000)
    }

    /**
     * Mensaje en el centro de la pantalla, con botones opcionales (ademas de la ayuda).
     * Se puede llamar desde cualquier hilo.
     */
    private fun showHint(title: String, body: String, actions: List<Pair<String, () -> Unit>> = emptyList()) {
        main.post {
            hintShown = true
            val t = say(title)
            val b = say(body)
            // Solo se rehace si cambio: se llama cada medio segundo y no debe cortar un toque
            val key = t + "\u0000" + b + "\u0000" + actions.joinToString { it.first }
            if (key != hintKey) {
                hintKey = key
                hintTitle.text = t
                hintBody.text = b
                hintActions.removeAllViews()
                for ((text, action) in actions) addHintButton(pill(text, accent, action))
                addHintButton(pill(helpTitle(), if (actions.isEmpty()) accent else fg) { showHelp() })
            }
            hintBox.visibility = View.VISIBLE
            setControlsVisible(true)
        }
    }

    private fun addHintButton(v: View) {
        hintActions.addView(v, LinearLayout.LayoutParams(WRAP, WRAP).apply { setMargins(dp(6), dp(4), dp(6), dp(4)) })
    }

    private fun helpTitle() = if (quest) "Cómo conectar la PS5 al Quest" else "Cómo conectar la PS5"

    /** Textos de la version de celular adaptados al visor. */
    private fun say(s: String): String {
        val t = s.replace("%APP%", appName)
        return if (quest) t.replace("celulares", "visores").replace("celular", "visor") else t
    }

    private fun hideHint() {
        if (!hintShown) return
        hintShown = false
        hintBox.visibility = View.GONE
        setControlsVisible(true)
    }

    private fun toast(msg: String) {
        main.post { Toast.makeText(this, say(msg), Toast.LENGTH_LONG).show() }
    }

    private fun updateRecordingUi(saving: Boolean) {
        when {
            saving -> {
                recButton.text = "Guardando…"
                recBadge.visibility = View.VISIBLE
                recBadge.text = "Guardando video…"
            }
            recorder != null -> {
                recButton.text = "■ Detener"
                recBadge.visibility = View.VISIBLE
            }
            else -> {
                recButton.text = "● Grabar"
                recBadge.visibility = View.GONE
            }
        }
    }

    private fun toggleAudio() {
        if (!audio.active) {
            val name = device?.productName
            if (device == null) {
                toast("Conecta la capturadora primero")
            } else {
                runIo { audio.start(name) }
            }
            return
        }
        val on = !audio.monitorEnabled
        audio.monitorEnabled = on
        prefs.monitorAudio = on
        updateAudioButton()
        toast(if (on) "Sonido en el celular activado" else "Sonido en el celular silenciado (se sigue grabando)")
    }

    private fun updateAudioButton() {
        audioButton.text = when {
            !audio.active -> "Audio ✕"
            audio.monitorEnabled -> "Audio ♪"
            else -> "Silencio"
        }
    }

    private fun enterImmersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let {
                it.hide(WindowInsets.Type.systemBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                or View.SYSTEM_UI_FLAG_FULLSCREEN
                or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
        }
    }

    // ---- Generacion de cuadros y frecuencia de la pantalla

    private val displayListener = object : DisplayManager.DisplayListener {
        override fun onDisplayAdded(displayId: Int) = Unit
        override fun onDisplayRemoved(displayId: Int) = Unit
        override fun onDisplayChanged(displayId: Int) {
            currentDisplay()?.let { renderer.displayHz = it.refreshRate }
        }
    }

    @Suppress("DEPRECATION")
    private fun currentDisplay(): Display? {
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                display?.let { return it }
            } catch (_: RuntimeException) {
                // Sin pantalla asociada todavia: se usa la principal
            }
        }
        return try {
            windowManager.defaultDisplay
        } catch (_: RuntimeException) {
            null
        }
    }

    /** Modo de pantalla con la frecuencia mas alta y la misma resolucion. */
    private fun fastestMode(d: Display): Display.Mode? {
        val cur = d.mode
        return d.supportedModes
            .filter { it.physicalWidth == cur.physicalWidth && it.physicalHeight == cur.physicalHeight }
            .maxByOrNull { it.refreshRate }
    }

    private fun maxRefreshHz(): Float {
        val d = currentDisplay() ?: return 60f
        return fastestMode(d)?.refreshRate ?: d.refreshRate
    }

    /** Con la generacion de cuadros se pide la frecuencia mas alta de la pantalla (90/120/144 Hz). */
    private fun applyDisplayRate() {
        val d = currentDisplay() ?: return
        val on = prefs.frameGen
        val best = if (on) fastestMode(d) else null
        val modeId = best?.modeId ?: 0
        if (window.attributes.preferredDisplayModeId != modeId) {
            window.attributes = window.attributes.apply { preferredDisplayModeId = modeId }
        }
        if (Build.VERSION.SDK_INT >= 30 && ::surfaceView.isInitialized) {
            try {
                val surface = surfaceView.holder.surface
                if (surface.isValid) {
                    surface.setFrameRate(best?.refreshRate ?: 0f, Surface.FRAME_RATE_COMPATIBILITY_DEFAULT)
                }
            } catch (e: RuntimeException) {
                Log.w(TAG, "setFrameRate", e)
            }
        }
        renderer.displayHz = d.refreshRate
    }

    private fun sourceFpsGuess(): Double {
        val measured = renderer.sourceFps
        return if (measured > 0) measured else currentMode?.fpsRounded?.toDouble() ?: 0.0
    }

    private fun toggleFrameGen() {
        val on = !prefs.frameGen
        prefs.frameGen = on
        renderer.frameGenEnabled = on
        frameGenSlowTicks = 0
        frameGenSlowWarned = false
        applyDisplayRate()
        updateFrameGenButton()
        if (!on) {
            toast("Generación de cuadros desactivada")
            return
        }
        val hz = maxRefreshHz()
        val src = sourceFpsGuess()
        toast(
            when {
                src > 0 && !FramePacer.useful(src, hz) ->
                    "Tu pantalla llega a ${hz.roundToInt()} Hz: no puede mostrar más que los ${src.roundToInt()} fps " +
                        "de la capturadora. Sirve con modos de 30 fps" +
                        if (quest) " o con el Quest a 120 Hz (Configuración → Sistema → Pantalla)." else "."
                src > 0 ->
                    "Generación de cuadros: ${src.roundToInt()} → ${hz.roundToInt()} fps. Agrega unos " +
                        "${(1000 / src + 8).roundToInt()} ms de retraso: para juegos competitivos mejor apágala."
                else ->
                    "Generación de cuadros activada: hasta ${hz.roundToInt()} fps (la frecuencia de tu pantalla)."
            },
        )
    }

    private fun updateFrameGenButton() {
        val on = prefs.frameGen
        frameGenButton.text = when {
            !on -> "Gen. cuadros ✕"
            renderer.frameGenActive -> "Gen. cuadros " + renderer.displayHz.roundToInt()
            else -> "Gen. cuadros ✓"
        }
        frameGenButton.setTextColor(if (on && renderer.frameGenActive) accent else fg)
    }

    /** Linea de estadisticas de la generacion de cuadros. */
    private fun frameGenStats(): String? {
        if (!prefs.frameGen) return null
        val hz = renderer.displayHz
        val src = renderer.sourceFps
        return when {
            renderer.frameGenActive ->
                String.format(Locale.US, "Gen.cuad. %.0f → %.0f fps · retraso +%.0f ms", src, hz, renderer.frameGenDelayMs)
            src > 0 && !FramePacer.useful(src, hz) ->
                String.format(Locale.US, "Gen.cuad. sin efecto: pantalla %.0f Hz, captura %.0f fps", hz, src)
            else -> "Gen.cuad. esperando video"
        }
    }

    /** Avisa una vez si el equipo no alcanza a dibujar a la frecuencia de la pantalla. */
    private fun checkFrameGenSpeed(drawFps: Double) {
        if (!prefs.frameGen || !renderer.frameGenActive) {
            frameGenSlowTicks = 0
            return
        }
        if (drawFps >= renderer.displayHz * 0.8) {
            frameGenSlowTicks = 0
        } else if (++frameGenSlowTicks >= 6 && !frameGenSlowWarned) {
            frameGenSlowWarned = true
            toast(
                "Este equipo no alcanza a dibujar ${renderer.displayHz.roundToInt()} fps con la generación de cuadros: " +
                    "prueba un modo de 1080p en «Modo» o apágala",
            )
        }
    }

    // ---- Bateria

    private fun batteryText(s: PowerMonitor.State, long: Boolean): String {
        val sb = StringBuilder()
        sb.append(if (s.charging) "⚡" else "🔋").append(' ').append(s.level).append(" %")
        if (!long) return sb.toString()
        sb.append(
            when {
                s.full -> " · llena"
                s.charging -> " · cargando"
                else -> " · sin cargar"
            },
        )
        s.ratePerHour?.let { r -> sb.append(String.format(Locale.US, " · %+.0f %%/h", r)) }
        PowerMonitor.hoursLeft(s.level, s.ratePerHour)?.let { h ->
            sb.append(String.format(Locale.US, " (≈ %.1f h)", h))
        }
        if (s.tempC > 0f) sb.append(String.format(Locale.US, " · %.0f °C", s.tempC))
        return sb.toString()
    }

    private fun updateBatteryButton(s: PowerMonitor.State?) {
        if (s == null) return
        batteryButton.text = batteryText(s, long = false)
        batteryButton.setTextColor(
            when {
                s.charging -> Color.parseColor("#69F0AE")
                s.level <= 20 -> red
                else -> fg
            },
        )
    }

    /** Llamado en el hilo principal cuando cambia la bateria o la temperatura. */
    private fun onPowerChanged(s: PowerMonitor.State) {
        updateBatteryButton(s)
        val capturing = device != null || reconnecting
        val prev = lastCharging
        lastCharging = s.charging
        if (s.charging) lowBatteryWarned = false
        if (!capturing) return

        if (prev != null && prev != s.charging) {
            toast(if (s.charging) "⚡ Cargando mientras transmites" else "El celular dejó de cargar")
        }
        if (!s.charging && s.level <= 5 && recorder != null) {
            toast("Batería al ${s.level} %: se guardó el video para no perderlo. Conecta el cargador al hub.")
            runIo { stopRecordingBlocking() }
        } else if (!s.charging && s.level <= 20 && !lowBatteryWarned) {
            lowBatteryWarned = true
            toast("Batería al ${s.level} % y sin cargar: usa un hub USB-C con carga (botón de la batería)")
        }
        if (s.thermal >= PowerManager.THERMAL_STATUS_SEVERE && !hotWarned) {
            hotWarned = true
            toast(
                if (quest) "El visor está muy caliente: usa 1080p en «Modo» o déjalo enfriar"
                else "El celular está muy caliente: quítale la funda, baja el brillo o usa 1080p",
            )
        } else if (s.thermal < PowerManager.THERMAL_STATUS_MODERATE) {
            hotWarned = false
        }
    }

    private fun showChargingHelp() {
        val s = power.state
        val head = if (s == null) "" else "Ahora: " + batteryText(s, long = true) + "\n\n"
        AlertDialog.Builder(this, dialogTheme)
            .setTitle(say("Cargar el celular mientras transmites"))
            .setMessage(head + say(if (quest) CHARGE_TEXT_QUEST else CHARGE_TEXT))
            .setPositiveButton("Entendido", null)
            .show()
    }

    // ---- Dialogos

    private val dialogTheme = android.R.style.Theme_DeviceDefault_Dialog_Alert

    private fun showModeDialog() {
        val dev = device
        val list = CaptureMode.sorted(modes)
        if (dev == null || list.isEmpty()) {
            toast("Conecta la capturadora primero")
            return
        }
        val best = CaptureMode.best(modes)
        val labels = listOf("Automático (${best?.label()})") + list.map { it.label() }
        val checked = if (autoMode) 0 else list.indexOf(currentMode) + 1
        AlertDialog.Builder(this, dialogTheme)
            .setTitle("Resolución de captura · ${speedLabel(usbSpeed)}")
            .setSingleChoiceItems(labels.toTypedArray(), checked) { d, which ->
                d.dismiss()
                val m = if (which == 0) best else list[which - 1]
                prefs.saveModeKey(dev, if (which == 0) null else m?.key())
                autoMode = which == 0
                if (m != null) {
                    if (recorder != null) toast("Se detuvo la grabación para cambiar de modo")
                    runIo { startModeBlocking(m) }
                }
            }
            .setNegativeButton("Cerrar", null)
            .show()
    }

    private fun choose(title: String, names: Array<String>, current: Int, onPick: (Int) -> Unit) {
        AlertDialog.Builder(this, dialogTheme)
            .setTitle(title)
            .setSingleChoiceItems(names, current) { d, which ->
                d.dismiss()
                onPick(which)
            }
            .show()
    }

    private fun showSettings() {
        val scaleNames = arrayOf("Ajustar (bordes negros)", "Llenar la pantalla (recorta)", "Estirar")
        val rangeNames = arrayOf("Automático", "Completo (0-255, PC)", "Limitado (16-235, TV)")
        val matrixNames = arrayOf("Automática", "BT.601", "BT.709 (HD)")
        val qualityNames = arrayOf("Normal (archivos chicos)", "Alta", "Máxima (archivos grandes)")
        val threadNames = arrayOf("Automático", "1", "2", "3", "4", "5", "6")
        val items = arrayOf(
            "Imagen: " + scaleNames[prefs.scaleMode],
            "Rango de color: " + rangeNames[prefs.colorRange],
            "Matriz de color: " + matrixNames[prefs.colorMatrix],
            "Calidad de grabación: " + qualityNames[prefs.recQuality],
            "Hilos para MJPEG: " + threadNames[prefs.decodeThreads.coerceIn(0, 6)],
            "Estadísticas: " + if (prefs.showStats) "visibles" else "ocultas",
            say("Cargar el celular mientras transmites"),
            "Generación de cuadros: " + if (prefs.frameGen) "activada" else "desactivada",
            "Diagnóstico (si no se conecta)",
            "Ayuda: " + helpTitle().replaceFirstChar { it.lowercase() },
        )
        AlertDialog.Builder(this, dialogTheme)
            .setTitle("Ajustes")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> choose("Imagen", scaleNames, prefs.scaleMode) {
                        prefs.scaleMode = it
                        renderer.scaleMode = it
                        resetZoom()
                    }
                    1 -> choose("Rango de color (si se ve lavado o muy oscuro)", rangeNames, prefs.colorRange) {
                        prefs.colorRange = it
                        renderer.colorRange = it
                    }
                    2 -> choose("Matriz de color", matrixNames, prefs.colorMatrix) {
                        prefs.colorMatrix = it
                        renderer.colorMatrix = it
                    }
                    3 -> choose("Calidad de grabación", qualityNames, prefs.recQuality) { prefs.recQuality = it }
                    4 -> choose("Hilos para decodificar MJPEG", threadNames, prefs.decodeThreads) {
                        prefs.decodeThreads = it
                        currentMode?.let { m -> runIo { startModeBlocking(m) } }
                    }
                    5 -> {
                        prefs.showStats = !prefs.showStats
                        setControlsVisible(true)
                    }
                    6 -> showChargingHelp()
                    7 -> toggleFrameGen()
                    8 -> showDiagnostics()
                    9 -> showHelp()
                }
            }
            .show()
    }

    private fun showHelp() {
        AlertDialog.Builder(this, dialogTheme)
            .setTitle(helpTitle())
            .setMessage(say(if (quest) HELP_TEXT_QUEST else HELP_TEXT))
            .setPositiveButton("Entendido", null)
            .show()
    }

    /** Todo lo necesario para saber por que no se conecta la capturadora. */
    private fun diagnosticsText(): String {
        val sb = StringBuilder()
        val version = try {
            packageManager.getPackageInfo(packageName, 0).versionName
        } catch (_: PackageManager.NameNotFoundException) {
            "?"
        }
        sb.append("App: ").append(appName).append(' ').append(version)
            .append(" · ").append(packageName).append('\n')
        sb.append("Equipo: ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL)
            .append(" · Android ").append(Build.VERSION.RELEASE).append(" (API ").append(Build.VERSION.SDK_INT).append(")\n")
        sb.append("Sistema: ").append(Build.DISPLAY).append('\n')
        sb.append("Meta Quest: ").append(if (quest) "sí" else "no").append("\n\n")

        sb.append("Permisos\n")
        fun perm(name: String, p: String, extra: String = "") {
            sb.append(if (granted(p)) "  ✓ " else "  ✗ ").append(name).append(extra).append('\n')
        }
        val usbCam = usbCameraPermission
        if (usbCam != null) {
            val how = when (usbCam.protection) {
                PermissionInfo.PROTECTION_DANGEROUS -> "se pide con un aviso"
                PermissionInfo.PROTECTION_NORMAL -> "automático"
                PermissionInfo.PROTECTION_SIGNATURE -> "solo apps del sistema"
                else -> "nivel " + usbCam.protection
            }
            perm("Cámara USB (Horizon OS)", QuestSupport.PERM_USB_CAMERA, " · $how")
        } else {
            sb.append("  · Cámara USB (Horizon OS): este sistema no la tiene\n")
        }
        perm("Cámara", Manifest.permission.CAMERA, if (cameraToo) " · necesaria aquí" else "")
        perm("Micrófono (audio de la capturadora)", Manifest.permission.RECORD_AUDIO)
        sb.append("  Último permiso USB: ").append(lastUsbResult).append("\n\n")

        sb.append("Dispositivos USB\n")
        val devs = try {
            usb.deviceList.values.toList()
        } catch (e: RuntimeException) {
            sb.append("  no se pudieron leer: ").append(e).append('\n')
            emptyList()
        }
        if (devs.isEmpty()) sb.append("  ninguno (revisa el cable, el adaptador o el hub)\n")
        for (d in devs) {
            val classes = (0 until d.interfaceCount).map { d.getInterface(it).interfaceClass }.distinct()
            sb.append(String.format(Locale.US, "  %04X:%04X ", d.vendorId, d.productId))
                .append(d.productName ?: d.deviceName).append('\n')
            sb.append("    ").append(classes.joinToString { QuestSupport.usbClassName(it) })
                .append(" · permiso USB: ").append(if (usb.hasPermission(d)) "sí" else "no").append('\n')
        }
        if (devs.isNotEmpty() && findCaptureDevice() == null) {
            sb.append("  Ninguno es de video (UVC): la capturadora no se reconoce como cámara USB\n")
        }
        sb.append('\n')
        val dev = device
        sb.append("Capturadora abierta: ").append(dev?.productName ?: if (dev != null) "sí" else "no").append('\n')
        currentMode?.let { sb.append("Modo: ").append(it.label()).append(" · ").append(speedLabel(usbSpeed)).append('\n') }
        sb.append("Audio de la capturadora: ").append(if (audio.active) "llega" else "no llega").append('\n')
        if (usbCam != null && !granted(QuestSupport.PERM_USB_CAMERA)) {
            sb.append("\nPara darlo desde una PC (adb):\nadb shell pm grant ").append(packageName)
                .append(' ').append(QuestSupport.PERM_USB_CAMERA).append('\n')
        }
        return sb.toString()
    }

    internal fun showDiagnostics() {
        val text = diagnosticsText()
        AlertDialog.Builder(this, dialogTheme)
            .setTitle("Diagnóstico")
            .setMessage(text)
            .setPositiveButton("Cerrar", null)
            .setNeutralButton("Copiar") { _, _ ->
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("Diagnóstico", text))
                toast("Diagnóstico copiado")
            }
            .setNegativeButton("Reintentar") { _, _ ->
                askedPermissions = false
                permissionPending = false
                ensurePermissionsThenConnect()
            }
            .show()
    }

    // ---- Estadisticas

    private val lastStats = LongArray(NativeCapture.STATS_SIZE)
    private val stats = LongArray(NativeCapture.STATS_SIZE)
    private var lastDrawn = 0L
    private var lastTickNs = 0L

    private val statsTick = object : Runnable {
        override fun run() {
            updateStats()
            main.postDelayed(this, 500)
        }
    }

    private fun updateStats() {
        val now = System.nanoTime()
        val dt = if (lastTickNs == 0L) 0.5 else (now - lastTickNs) / 1e9
        lastTickNs = now

        val have = synchronized(nativeLock) {
            if (handle != 0L) {
                NativeCapture.nativeStats(handle, stats)
                true
            } else {
                false
            }
        }
        if (!have) stats.fill(0)
        if (stats[0] < lastStats[0]) lastStats.fill(0)  // se reinicio la captura
        fun rate(i: Int) = (stats[i] - lastStats[i]) / dt
        val inFps = rate(0)
        val outFps = rate(1)
        val dropFps = rate(2)
        val mbps = rate(4) * 8 / 1e6
        val decCount = stats[6] - lastStats[6]
        val decMs = if (decCount > 0) (stats[5] - lastStats[5]) / decCount / 1e6 else 0.0
        val drawn = renderer.framesDrawn
        val drawFps = max(0L, drawn - lastDrawn) / dt
        lastDrawn = drawn
        System.arraycopy(stats, 0, lastStats, 0, stats.size)

        val dev = device
        val mode = currentMode
        val fw = renderer.frameWidth
        val fh = renderer.frameHeight

        // Estado
        statusText.text = if (dev == null) {
            appName
        } else {
            val name = dev.productName ?: "Capturadora USB"
            val line2 = mode?.let { (if (autoMode) "Auto · " else "") + it.label() } ?: "Sin video"
            var s = "$name · ${speedLabel(usbSpeed)}\n$line2"
            if (usbSpeed in 1..3) s += " · USB 2.0: para 4K60 usa puerto y cable USB 3"
            s
        }

        // Imagen llegando o no
        if (mode != null && fw > 0) {
            hideHint()
        } else if (mode != null && SystemClock.elapsedRealtime() - modeStartMs > 4000) {
            if (stats[0] > 0 && stats[1] == 0L) {
                showHint("Llegan datos pero no se pueden mostrar", "Prueba otro modo en «Modo» (por ejemplo MJPEG).")
            } else {
                showHint(TITLE_NO_SIGNAL, BODY_NO_SIGNAL)
            }
        }

        val sizeNow = if (fw > 0) "${fw}×$fh" else "-"

        if (prefs.showStats && mode != null) {
            val sb = StringBuilder()
            sb.append(String.format(Locale.US, "Entrada   %5.1f fps  %6.0f Mb/s\n", inFps, mbps))
            if (mode.kind == CaptureMode.KIND_MJPEG) {
                sb.append(String.format(Locale.US, "Decodif.  %5.1f fps  %5.1f ms (%d hilos)\n", outFps, decMs, decodeThreadsFor(mode)))
            }
            sb.append(String.format(Locale.US, "Pantalla  %5.1f fps  %s → %d×%d\n", drawFps, sizeNow, viewW, viewH))
            sb.append(String.format(Locale.US, "Descartes %5.1f/s  errores %d", dropFps, stats[3]))
            frameGenStats()?.let { sb.append('\n').append(it) }
            power.state?.let { sb.append("\nBatería   ").append(batteryText(it, long = true)) }
            statsText.text = sb.toString()
        } else if (prefs.showStats) {
            statsText.text = "Sin video"
        }

        checkFrameGenSpeed(drawFps)
        updateFrameGenButton()

        // Tiempo de grabacion
        if (recorder != null) {
            val s = (SystemClock.elapsedRealtime() - recordStartMs) / 1000
            recBadge.text = String.format(Locale.US, "● REC %02d:%02d", s / 60, s % 60) +
                if (reconnecting) " · reconectando" else ""
        }
    }

    private fun speedLabel(s: Int) = when (s) {
        1, 2 -> "USB 1.1"
        3 -> "USB 2.0"
        4 -> "USB 3 (5 Gb/s)"
        5 -> "USB 3 (10 Gb/s)"
        6 -> "USB 3 (20 Gb/s)"
        else -> "USB"
    }

    // =====================================================================
    // Superficie
    // =====================================================================

    override fun surfaceCreated(holder: SurfaceHolder) = Unit

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
        viewW = width
        viewH = height
        renderer.setWindow(holder.surface, width, height)
        applyDisplayRate()
    }

    override fun surfaceDestroyed(holder: SurfaceHolder) {
        renderer.setWindow(null, 0, 0)
    }

    companion object {
        private const val TAG = "Capturadora"
        internal const val ACTION_USB_PERMISSION = "com.gaby.capturadora.USB_PERMISSION"
        private const val REQ_PERMISSIONS = 1
        internal const val REQ_GRANT = 2
        private const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
        private const val WRAP = ViewGroup.LayoutParams.WRAP_CONTENT

        private const val RECONNECT_WAIT_MS = 30_000L

        private const val CHARGE_TEXT =
            "El USB-C del celular lo ocupa la capturadora (además el celular le da energía), así que por " +
                "ese mismo puerto no puede cargar. Ninguna app puede cambiar eso: hace falta un adaptador.\n\n" +
                "1. Consigue un hub USB-C con carga «PD» (Power Delivery, dice «PD IN» o «PD 60W/100W») que " +
                "tenga un puerto USB 3 (USB-A azul o USB-C de datos). Algunas capturadoras traen su propia " +
                "entrada de carga USB-C PD: también sirve.\n\n" +
                "2. Conecta: cargador → puerto PD del hub · capturadora → puerto USB 3 del hub · hub → celular.\n\n" +
                "3. Mejor enchufa el cargador al hub antes de conectar el hub al celular. Si lo enchufas " +
                "después, muchos celulares reinician el USB un segundo: la app se reconecta sola y la " +
                "grabación sigue en el mismo video.\n\n" +
                "4. Usa un cargador de 25 W o más. Con uno débil la batería igual puede bajar, aunque más lento: " +
                "aquí arriba ves si sube o baja (%/h).\n\n" +
                "5. Cuando Android pregunte «¿Abrir Capturadora 4K…?», marca «Usar siempre» para que la " +
                "reconexión sea automática.\n\n" +
                "Notas: con un hub USB 2.0 solo llegarás a 1080p. Si la batería llega al 5 % sin cargar, " +
                "la app guarda la grabación para que no se pierda."

        private const val TITLE_NO_DEVICE = "Conecta tu capturadora"
        private const val BODY_NO_DEVICE =
            "PS5 → HDMI → capturadora USB → celular (USB-C).\nLa app se abre sola al conectarla."
        private const val BODY_USB_ASK =
            "Acepta el aviso del sistema para usar la capturadora (marca «Usar siempre»)."
        private const val BODY_USB_ASK_QUEST =
            "Acepta el aviso del visor para usar la capturadora (marca «Usar siempre»).\n" +
                "El aviso puede abrirse en otra ventana: búscalo frente a ti."
        private const val TITLE_USB_DENIED = "Permiso USB rechazado"
        private const val BODY_USB_DENIED =
            "Toca «Pedir permiso otra vez» y acepta el aviso (marca «Usar siempre»).\n" +
                "También puedes desconectar y volver a conectar la capturadora."
        private const val BODY_USB_DENIED_SILENT =
            "El sistema lo rechazó sin mostrar ningún aviso.\n" +
                "• Cierra otras apps que usen la capturadora.\n" +
                "• Desconéctala y vuelve a conectarla; si pregunta qué app abrir, elige «%APP%» y marca «Usar siempre».\n" +
                "• «Diagnóstico» muestra qué permiso falta."
        private const val BODY_USB_DENIED_QUEST =
            "Toca «Pedir permiso otra vez» y elige «Permitir» en el aviso del visor (marca «Usar siempre»)."
        private const val BODY_USB_DENIED_QUEST_SILENT =
            "El visor lo rechazó sin mostrar ningún aviso.\n" +
                "• Cierra Meta Quest HDMI Link (solo una app a la vez puede usar la capturadora).\n" +
                "• Desconecta y vuelve a conectar la capturadora; si el visor pregunta qué app abrir, " +
                "elige «%APP%» y marca «Usar siempre».\n" +
                "• Revisa Configuración → Apps → %APP% → Permisos: activa «Cámara USB».\n" +
                "• «Diagnóstico» muestra qué permiso falta."
        private const val TITLE_CAMERA_PERMISSION = "Falta el permiso de cámara"
        private const val BODY_CAMERA_PERMISSION =
            "El sistema solo deja abrir capturadoras USB a apps con permiso de cámara.\n" +
                "Toca «Dar permiso» o actívalo en Ajustes → Apps → %APP% → Permisos."
        private const val BODY_CAMERA_TOO =
            "El sistema rechazó la capturadora: además de «Cámara USB» pide el permiso de cámara.\n" +
                "Acéptalo en el aviso o toca «Dar permiso»."
        private const val TITLE_USB_CAMERA_PERMISSION = "Falta el permiso «Cámara USB»"
        private const val BODY_USB_CAMERA_PERMISSION =
            "El Quest solo deja usar capturadoras a apps con este permiso: sin él sale «Permiso USB rechazado».\n" +
                "Toca «Dar permiso» y acepta. Si no aparece el aviso: Configuración → Apps → %APP% → " +
                "Permisos → activa «Cámara USB»."
        private const val TITLE_NO_SIGNAL = "Conectada, pero no llega imagen"
        private const val BODY_NO_SIGNAL =
            "• En la PS5 desactiva HDCP: Ajustes → Sistema → HDMI → Habilitar HDCP.\n" +
                "• Revisa que el HDMI vaya a la entrada (IN) de la capturadora.\n" +
                "• Prueba otro modo en «Modo»."

        private const val CHARGE_TEXT_QUEST =
            "El USB-C del visor lo ocupa la capturadora (además el visor le da energía), así que por " +
                "ese mismo puerto no puede cargar. Ninguna app puede cambiar eso: hace falta un adaptador.\n\n" +
                "1. Consigue un hub USB-C con carga «PD» (Power Delivery, dice «PD IN») que tenga un puerto " +
                "USB 3 de datos (USB-A azul o USB-C).\n\n" +
                "2. Conecta: cargador → puerto PD del hub · capturadora → puerto USB 3 del hub · hub → visor.\n\n" +
                "3. Mejor enchufa el cargador al hub antes de conectar el hub al visor. Si el USB se reinicia, " +
                "la app se reconecta sola y la grabación sigue en el mismo video.\n\n" +
                "4. Usa el cargador del Quest o uno más potente. Aquí arriba ves si la batería sube o baja (%/h).\n\n" +
                "5. Si el visor pregunta qué app abrir, elige «%APP%» y marca «Usar siempre».\n\n" +
                "Notas: no todos los hubs funcionan bien con el Quest; si la capturadora se desconecta seguido, " +
                "prueba otro. Si te quitas el visor y se suspende, la app guarda la grabación y vuelve a " +
                "conectar la capturadora cuando te lo pones."

        private const val FRAMEGEN_HELP =
            "Generación de cuadros («Gen. cuadros»): inventa cuadros intermedios a partir del movimiento " +
                "para que la imagen se vea más fluida que lo que entrega la capturadora, hasta la frecuencia " +
                "de tu pantalla (por ejemplo 60 → 120 fps o 30 → 120 fps). Agrega un cuadro de retraso " +
                "(unos 25 ms a 60 fps) y puede dejar pequeños defectos en los bordes de lo que se mueve rápido. " +
                "Las fotos y los videos se guardan con los cuadros reales."

        private const val HELP_TEXT_QUEST =
            "1. En la PS5: Ajustes → Sistema → HDMI → desactiva «Habilitar HDCP». " +
                "Con HDCP activo la capturadora recibe la imagen en negro.\n\n" +
                "2. Conexión: PS5 (HDMI OUT) → entrada HDMI IN de la capturadora → cable USB-C (USB 3) → " +
                "puerto USB-C del Quest.\n\n" +
                "3. Permisos: la primera vez el visor pide «Cámara USB» (sin él sale «Permiso USB rechazado») " +
                "y el micrófono (para el audio de la capturadora): acepta los dos. Después pide usar la " +
                "capturadora: acepta y marca «Usar siempre». Si algo falla: Ajustes → Diagnóstico.\n\n" +
                "4. Cierra «Meta Quest HDMI Link» antes de abrir esta app: solo una app a la vez puede usar " +
                "la capturadora.\n\n" +
                "5. 4K a 60 fps: la capturadora debe entregar 3840×2160 a 60 fps por USB 3 y el cable debe " +
                "ser USB 3 (el cable Link sirve). Las capturadoras USB 2.0 llegan a 1080p 60 fps o 4K 30 fps. " +
                "En «Modo» ves todo lo que ofrece la tuya.\n\n" +
                "6. Si la PS5 envía HDR los colores se ven lavados: Ajustes → Pantalla y video → " +
                "Salida de video → HDR: desactivado.\n\n" +
                "7. La imagen se recibe a la resolución completa aunque la ventana sea más chica. Fotos y " +
                "videos se guardan a resolución completa en el visor (Imágenes/Capturadora y " +
                "Películas/Capturadora): conecta el Quest a la PC para copiarlos.\n\n" +
                "8. Controles: apunta y aprieta el gatillo para tocar. Joystick arriba/abajo sobre la imagen: " +
                "zoom; doble clic: pixeles 1:1; arrastra para moverte. Agranda la ventana desde sus esquinas.\n\n" +
                FRAMEGEN_HELP + " En el Quest sube la frecuencia a 120 Hz: Configuración → Sistema → Pantalla."

        private const val HELP_TEXT =
            "1. En la PS5: Ajustes → Sistema → HDMI → desactiva «Habilitar HDCP». " +
                "Con HDCP activo la capturadora recibe la imagen en negro.\n\n" +
                "2. Conexión: PS5 (HDMI OUT) → entrada HDMI IN de la capturadora → cable USB-C → celular. " +
                "Si la capturadora tiene HDMI OUT puedes conectar también tu TV o monitor.\n\n" +
                "3. 4K a 60 fps: la capturadora debe entregar 3840×2160 a 60 fps por USB (USB 3.0 o mejor) " +
                "y el puerto USB-C del celular debe ser USB 3. Las capturadoras USB 2.0 suelen llegar a " +
                "1080p 60 fps o 4K 30 fps. En «Modo» ves todo lo que ofrece la tuya.\n\n" +
                "4. Si la PS5 envía HDR los colores se ven lavados: Ajustes → Pantalla y video → " +
                "Salida de video → HDR: desactivado.\n\n" +
                "5. La imagen siempre se recibe a la resolución completa de la capturadora, aunque la " +
                "pantalla del celular sea menor: se reduce solo para verla. Las fotos y los videos se " +
                "guardan a resolución completa (si el codificador del celular soporta 4K). " +
                "Doble toque o pellizco para ver los pixeles 1:1.\n\n" +
                "6. Para cargar el celular mientras transmites hace falta un hub USB-C con carga PD: " +
                "toca el botón de la batería para ver cómo conectarlo.\n\n" +
                FRAMEGEN_HELP
    }
}
