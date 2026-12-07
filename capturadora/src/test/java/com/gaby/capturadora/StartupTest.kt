package com.gaby.capturadora

import android.os.Looper
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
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
