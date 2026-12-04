package com.gaby.rika

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.PixelFormat
import android.os.Handler
import android.os.Looper
import android.provider.AlarmClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager

/**
 * Abre apps del celular.
 *
 * Android no deja que una app en segundo plano abra otras, salvo que tenga el permiso
 * "Mostrar sobre otras apps". Con ese permiso Rika pone por un instante una ventanita
 * invisible de 1 pixel y abre la app. Sin el permiso, deja una notificacion para tocarla.
 */
class AppLauncher(private val ctx: Context) {

    data class Target(val name: String, val intent: Intent, val pkg: String?)
    enum class Result { OPENED, NOTIFIED, FAILED }

    private val main = Handler(Looper.getMainLooper())

    /** Busca la app (puede tardar un poco: llamarlo fuera del hilo principal). */
    fun find(target: String): Target? {
        val pm = ctx.packageManager
        val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        @Suppress("DEPRECATION")
        val apps = pm.queryIntentActivities(launcher, 0)
            .filter { it.activityInfo.packageName != ctx.packageName }
            .map { AppMatch.App(it.loadLabel(pm).toString(), it.activityInfo.packageName) }
        val app = AppMatch.best(target, apps)
        if (app != null) {
            val i = pm.getLaunchIntentForPackage(app.packageName)
            if (i != null) return Target(app.label, i, app.packageName)
        }
        val g = AppMatch.generic(target) ?: return null
        val i = genericIntent(g, pm) ?: return null
        @Suppress("DEPRECATION")
        val r = pm.resolveActivity(i, 0) ?: return null
        val pkg = r.activityInfo?.packageName?.takeIf { it != "android" }
        return Target(AppMatch.genericName(g), i, pkg)
    }

    /** Paquete del launcher (la pantalla de inicio). */
    fun homePackage(): String? = try {
        @Suppress("DEPRECATION")
        ctx.packageManager.resolveActivity(homeIntent(), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
    } catch (_: Exception) {
        null
    }

    /** Nombre visible de una app ("YouTube"). */
    fun labelOf(pkg: String): String = try {
        val pm = ctx.packageManager
        @Suppress("DEPRECATION")
        pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
    } catch (_: Exception) {
        "esa app"
    }

    /** Va a la pantalla de inicio. Devuelve false si Android no lo deja. */
    fun goHome(): Boolean {
        CloserService.instance?.let { return it.home() }
        if (!Settings.canDrawOverlays(ctx)) return false
        startWithOverlay(homeIntent().addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        return true
    }

    private fun homeIntent() = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)

    /** Abre la app. Llamar en el hilo principal. [media]: un video o cancion (no reiniciar la app). */
    fun launch(t: Target, media: Boolean = false): Result {
        val i = Intent(t.intent).addFlags(
            if (media) Intent.FLAG_ACTIVITY_NEW_TASK
            else Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED
        )
        return try {
            when {
                MainActivity.visible || CloserService.instance != null -> {
                    // Con la pantalla de Rika abierta, o con su servicio de accesibilidad activo,
                    // Android deja abrir apps directamente.
                    ctx.startActivity(i)
                    Result.OPENED
                }
                canOpenApps(ctx) -> {
                    startWithOverlay(i)
                    Result.OPENED
                }
                else -> {
                    notifyToOpen(t, i)
                    Result.NOTIFIED
                }
            }
        } catch (e: Exception) {
            try {
                notifyToOpen(t, i)
                Result.NOTIFIED
            } catch (_: Exception) {
                Result.FAILED
            }
        }
    }

    /** Abre una pantalla de la propia Rika desde segundo plano. False si Android no lo deja. */
    fun startOwn(i: Intent): Boolean = try {
        when {
            MainActivity.visible || CloserService.instance != null -> {
                ctx.startActivity(i)
                true
            }
            Settings.canDrawOverlays(ctx) -> {
                startWithOverlay(i)
                true
            }
            else -> false
        }
    } catch (_: Exception) {
        false
    }

    private fun startWithOverlay(i: Intent) {
        val wm = ctx.getSystemService(WindowManager::class.java)
        val v = View(ctx)
        val lp = WindowManager.LayoutParams(
            1, 1,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT
        ).apply { gravity = Gravity.TOP or Gravity.START }
        val added = try {
            wm.addView(v, lp)
            true
        } catch (_: Exception) {
            false
        }
        // Se espera a que la ventanita se muestre; asi Android cuenta a Rika como "visible".
        main.postDelayed({
            try {
                ctx.startActivity(i)
            } catch (_: Exception) {
            }
            main.postDelayed({ if (added) try { wm.removeView(v) } catch (_: Exception) {} }, 1500)
        }, if (added) 150 else 0)
    }

    private fun notifyToOpen(t: Target, i: Intent) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Abrir apps", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Cuando Rika no puede abrir una app sola, te deja aquí el acceso"
            }
        )
        val pi = PendingIntent.getActivity(ctx, 100, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_rika)
            .setContentTitle("Toca para abrir ${t.name}")
            .setContentText("Para que Rika abra apps sola, dale el permiso «Mostrar sobre otras apps».")
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setTimeoutAfter(60_000)
            .setCategory(Notification.CATEGORY_REMINDER)
            .build()
        nm.notify(NOTIF_ID, n)
    }

    private fun genericIntent(g: AppMatch.Generic, pm: PackageManager): Intent? = when (g) {
        AppMatch.Generic.CAMERA -> Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)
        AppMatch.Generic.SETTINGS -> Intent(Settings.ACTION_SETTINGS)
        AppMatch.Generic.PHONE -> Intent(Intent.ACTION_DIAL)
        AppMatch.Generic.CLOCK -> Intent(AlarmClock.ACTION_SHOW_ALARMS)
        AppMatch.Generic.STORE -> pm.getLaunchIntentForPackage("com.android.vending")
        AppMatch.Generic.MESSAGES -> selector(Intent.CATEGORY_APP_MESSAGING)
        AppMatch.Generic.CALCULATOR -> selector(Intent.CATEGORY_APP_CALCULATOR)
        AppMatch.Generic.CALENDAR -> selector(Intent.CATEGORY_APP_CALENDAR)
        AppMatch.Generic.CONTACTS -> selector(Intent.CATEGORY_APP_CONTACTS)
        AppMatch.Generic.EMAIL -> selector(Intent.CATEGORY_APP_EMAIL)
        AppMatch.Generic.GALLERY -> selector(Intent.CATEGORY_APP_GALLERY)
        AppMatch.Generic.MAPS -> selector(Intent.CATEGORY_APP_MAPS)
        AppMatch.Generic.MUSIC -> selector(Intent.CATEGORY_APP_MUSIC)
        AppMatch.Generic.BROWSER -> selector(Intent.CATEGORY_APP_BROWSER)
    }

    private fun selector(category: String) = Intent.makeMainSelectorActivity(Intent.ACTION_MAIN, category)

    companion object {
        private const val CHANNEL = "rika_apps"
        private const val NOTIF_ID = 8

        fun canOpenApps(ctx: Context) = Settings.canDrawOverlays(ctx) || CloserService.instance != null
    }
}
