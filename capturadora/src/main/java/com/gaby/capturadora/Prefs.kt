package com.gaby.capturadora

import android.content.Context
import android.hardware.usb.UsbDevice

/** Ajustes guardados. */
class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("capturadora", Context.MODE_PRIVATE)

    var scaleMode: Int
        get() = sp.getInt("scale", ViewTransform.SCALE_FIT)
        set(v) = sp.edit().putInt("scale", v).apply()

    var colorRange: Int
        get() = sp.getInt("range", 0)
        set(v) = sp.edit().putInt("range", v).apply()

    var colorMatrix: Int
        get() = sp.getInt("matrix", 0)
        set(v) = sp.edit().putInt("matrix", v).apply()

    var recQuality: Int
        get() = sp.getInt("quality", 1)
        set(v) = sp.edit().putInt("quality", v).apply()

    /** 0 = automatico */
    var decodeThreads: Int
        get() = sp.getInt("threads", 0)
        set(v) = sp.edit().putInt("threads", v).apply()

    var showStats: Boolean
        get() = sp.getBoolean("stats", true)
        set(v) = sp.edit().putBoolean("stats", v).apply()

    /** Generacion de cuadros (mas fps en pantallas de 90/120/144 Hz). */
    var frameGen: Boolean
        get() = sp.getBoolean("framegen", false)
        set(v) = sp.edit().putBoolean("framegen", v).apply()

    var monitorAudio: Boolean
        get() = sp.getBoolean("monitor", true)
        set(v) = sp.edit().putBoolean("monitor", v).apply()

    private fun deviceKey(d: UsbDevice) = "mode_%04x_%04x".format(d.vendorId, d.productId)

    /** null = automatico */
    fun savedModeKey(d: UsbDevice): String? = sp.getString(deviceKey(d), null)

    fun saveModeKey(d: UsbDevice, key: String?) {
        sp.edit().apply { if (key == null) remove(deviceKey(d)) else putString(deviceKey(d), key) }.apply()
    }
}
