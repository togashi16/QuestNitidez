package com.gaby.capturadora

import android.content.Context
import android.hardware.display.DisplayManager
import android.os.Looper
import android.view.Display
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDisplayManager
import org.robolectric.shadows.ShadowToast

/** El boton «Gen. cuadros» se activa, pide la frecuencia mas alta de la pantalla y se recuerda. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class GeneracionCuadrosTest {

    @Test fun activaYPideLaFrecuenciaMasAlta() {
        val app = RuntimeEnvironment.getApplication()
        val dm = app.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
        val cur = dm.getDisplay(Display.DEFAULT_DISPLAY).mode
        // Pantalla de 60/120 Hz (y un modo de otra resolucion a 144 Hz, que no se debe elegir)
        ShadowDisplayManager.setSupportedModes(
            Display.DEFAULT_DISPLAY,
            mode(cur.modeId, cur.physicalWidth, cur.physicalHeight, 60f),
            mode(cur.modeId + 1, cur.physicalWidth, cur.physicalHeight, 120f),
            mode(cur.modeId + 2, cur.physicalWidth * 2, cur.physicalHeight * 2, 144f),
        )

        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val activity = controller.get()
        val looper = shadowOf(Looper.getMainLooper())
        looper.idle()
        val boton = find<TextView>(activity.window.decorView).first { it.text.startsWith("Gen. cuadros") }
        assertEquals("Gen. cuadros ✕", boton.text.toString())

        boton.performClick()
        looper.idle()
        assertTrue(Prefs(app).frameGen)
        assertEquals("Gen. cuadros ✓", boton.text.toString())
        assertEquals(cur.modeId + 1, activity.window.attributes.preferredDisplayModeId)
        assertTrue(ShadowToast.getTextOfLatestToast(), ShadowToast.getTextOfLatestToast().contains("120"))
        controller.pause().stop().destroy()

        // Se recuerda al volver a abrir
        val again = Robolectric.buildActivity(MainActivity::class.java).setup()
        looper.idle()
        val boton2 = find<TextView>(again.get().window.decorView).first { it.text.startsWith("Gen. cuadros") }
        assertEquals("Gen. cuadros ✓", boton2.text.toString())
        assertEquals(cur.modeId + 1, again.get().window.attributes.preferredDisplayModeId)

        // Y se apaga: vuelve la frecuencia que elija el sistema
        boton2.performClick()
        looper.idle()
        assertFalse(Prefs(app).frameGen)
        assertEquals("Gen. cuadros ✕", boton2.text.toString())
        assertEquals(0, again.get().window.attributes.preferredDisplayModeId)
        again.pause().stop().destroy()
    }

    private fun mode(id: Int, w: Int, h: Int, hz: Float): Display.Mode =
        Display.Mode::class.java
            .getDeclaredConstructor(Int::class.javaPrimitiveType, Int::class.javaPrimitiveType, Int::class.javaPrimitiveType, Float::class.javaPrimitiveType)
            .newInstance(id, w, h, hz)

    private inline fun <reified T : View> find(v: View): List<T> = allViews(v).filterIsInstance<T>()

    private fun allViews(v: View): List<View> =
        if (v is ViewGroup) listOf(v) + (0 until v.childCount).flatMap { allViews(v.getChildAt(it)) } else listOf(v)
}
