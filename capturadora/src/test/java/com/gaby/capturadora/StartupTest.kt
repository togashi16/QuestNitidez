package com.gaby.capturadora

import android.content.Intent
import android.os.BatteryManager
import android.os.Looper
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import java.time.Duration

/**
 * La app debe abrir, responder a todos sus botones y cerrarse sin fallar,
 * aunque no haya capturadora conectada.
 */
@RunWith(RobolectricTestRunner::class)
class StartupTest {

    @Test @Config(sdk = [34]) fun abreEnAndroid14() = abrirYUsar()

    @Test @Config(sdk = [29]) fun abreEnAndroid10() = abrirYUsar()

    @Test @Config(sdk = [34]) fun muestraSiCarga() {
        bateria(nivel = 78, enchufado = 0)
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val looper = shadowOf(Looper.getMainLooper())
        looper.idle()
        val root = controller.get().window.decorView
        val boton = { find<TextView>(root).first { it.text.contains("%") && it.hasOnClickListeners() } }
        assertEquals("🔋 78 %", boton().text.toString())

        // Se enchufa el cargador en el hub
        bateria(nivel = 79, enchufado = BatteryManager.BATTERY_PLUGGED_AC)
        looper.idle()
        assertEquals("⚡ 79 %", boton().text.toString())

        // La guia se abre al tocar la bateria
        boton().performClick()
        looper.idle()
        assertNotNull(ShadowDialog.getLatestDialog())
        ShadowDialog.getLatestDialog().dismiss()
        controller.pause().stop().destroy()
    }

    private fun bateria(nivel: Int, enchufado: Int) {
        val i = Intent(Intent.ACTION_BATTERY_CHANGED).apply {
            putExtra(BatteryManager.EXTRA_LEVEL, nivel)
            putExtra(BatteryManager.EXTRA_SCALE, 100)
            putExtra(BatteryManager.EXTRA_PLUGGED, enchufado)
            putExtra(
                BatteryManager.EXTRA_STATUS,
                if (enchufado != 0) BatteryManager.BATTERY_STATUS_CHARGING else BatteryManager.BATTERY_STATUS_DISCHARGING,
            )
            putExtra(BatteryManager.EXTRA_TEMPERATURE, 345)
        }
        @Suppress("DEPRECATION")
        RuntimeEnvironment.getApplication().sendStickyBroadcast(i)
    }

    private fun abrirYUsar() {
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity = controller.get()
        val looper = shadowOf(Looper.getMainLooper())
        looper.idleFor(Duration.ofSeconds(2))
        assertFalse(activity.isFinishing)

        val root = activity.window.decorView
        val surface = find<SurfaceView>(root).firstOrNull()
        assertNotNull(surface)
        activity.surfaceChanged(surface!!.holder, 0, 2400, 1080)
        looper.idleFor(Duration.ofSeconds(1))

        val buttons = find<TextView>(root).filter { it.hasOnClickListeners() }
        assertTrue(buttons.size >= 6)
        for (b in buttons) {
            b.performClick()
            looper.idleFor(Duration.ofSeconds(1))
            ShadowDialog.getLatestDialog()?.dismiss()
            looper.idle()
        }

        looper.idleFor(Duration.ofSeconds(6))
        controller.pause().stop()
        looper.idleFor(Duration.ofSeconds(1))
        controller.start().resume()
        looper.idleFor(Duration.ofSeconds(1))
        controller.pause().stop().destroy()
        looper.idle()
    }

    private inline fun <reified T : View> find(v: View): List<T> = allViews(v).filterIsInstance<T>()

    private fun allViews(v: View): List<View> =
        if (v is ViewGroup) listOf(v) + (0 until v.childCount).flatMap { allViews(v.getChildAt(it)) } else listOf(v)
}
