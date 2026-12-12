package com.animaprompt.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlin.concurrent.thread

/**
 * Servicio en primer plano: mantiene vivo el proceso (y el motor) mientras hay animaciones
 * generándose, aunque cambies de app o apagues la pantalla. Se detiene solo cuando la app no
 * está a la vista y no queda ningún trabajo.
 */
class EngineService : Service() {
    companion object {
        private const val CHANNEL = "trabajos"
        private const val NOTIF_ID = 7860
        private const val ACTION_QUIT = "com.animaprompt.app.SALIR"
        private const val CHECK_MS = 5_000L
        private const val IDLE_STOP_MS = 60_000L

        @Volatile var appVisible = false

        fun start(context: Context) {
            val i = Intent(context, EngineService::class.java)
            try {
                ContextCompat.startForegroundService(context, i)
            } catch (_: Exception) {
                // Si el sistema no lo permite en este momento, la app sigue funcionando igual.
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var idleSince = 0L
    private var lastBusy = -1
    private var checking = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            val ch = NotificationChannel(CHANNEL, getString(R.string.canal), NotificationManager.IMPORTANCE_LOW)
            ch.description = getString(R.string.canal_desc)
            ch.setShowBadge(false)
            nm.createNotificationChannel(ch)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_QUIT) {
            quitApp()
            return START_NOT_STICKY
        }
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
        try {
            ServiceCompat.startForeground(this, NOTIF_ID, notification(0), type)
        } catch (_: Exception) {
            stopSelf()
            return START_NOT_STICKY
        }
        idleSince = System.currentTimeMillis()
        handler.removeCallbacks(tick)
        handler.postDelayed(tick, CHECK_MS)
        return START_NOT_STICKY
    }

    private val tick = object : Runnable {
        override fun run() {
            if (checking) {
                handler.postDelayed(this, CHECK_MS)
                return
            }
            checking = true
            thread(name = "anima-estado") {
                val busy = Engine.busy()
                handler.post {
                    checking = false
                    update(busy)
                }
            }
        }
    }

    private fun update(busy: Int) {
        val now = System.currentTimeMillis()
        if (busy > 0) {
            idleSince = now
            acquireWakeLock()
        } else {
            releaseWakeLock()
        }
        if (busy != lastBusy) {
            lastBusy = busy
            getSystemService(NotificationManager::class.java).notify(NOTIF_ID, notification(busy))
        }
        if (busy == 0 && !appVisible && now - idleSince > IDLE_STOP_MS) {
            stopSelf()
            return
        }
        handler.postDelayed(tick, CHECK_MS)
    }

    private fun notification(busy: Int): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val quit = PendingIntent.getService(
            this, 1,
            Intent(this, EngineService::class.java).setAction(ACTION_QUIT),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val text = if (busy > 0) getString(R.string.notif_trabajando, busy) else getString(R.string.notif_listo)
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_anima)
            .setContentTitle(getString(R.string.notif_activo))
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(0, getString(R.string.notif_cerrar), quit)
            .build()
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(PowerManager::class.java)
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AnimaPrompt:trabajos").apply {
            setReferenceCounted(false)
            acquire(3 * 60 * 60 * 1000L)
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    private fun quitApp() {
        handler.removeCallbacks(tick)
        releaseWakeLock()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
        MainActivity.finishAll()
        handler.postDelayed({ android.os.Process.killProcess(android.os.Process.myPid()) }, 300)
    }

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        releaseWakeLock()
        super.onDestroy()
    }
}
