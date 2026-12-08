package com.gaby.capturadora

import android.Manifest
import android.os.Build

/**
 * Lo propio de Meta Quest (Horizon OS).
 *
 * En el Quest no alcanza con el permiso de camara de Android para abrir una capturadora:
 * Horizon OS agrega su propio permiso, [PERM_USB_CAMERA]. Si la app no lo tiene, el sistema
 * rechaza el permiso USB al instante y sin mostrar ningun aviso (en el registro aparece
 * "USB Camera permission required for USB video class devices").
 *
 * Ademas el Quest no trae driver de video USB: las capturadoras no aparecen como camaras
 * (Camera2), solo se pueden leer por USB directo, que es lo que ya hace esta app.
 */
object QuestSupport {
    const val PERM_USB_CAMERA = "horizonos.permission.USB_CAMERA"

    /** Si el permiso USB se rechaza antes de esto, no hubo ningun aviso: lo rechazo el sistema. */
    const val INSTANT_DENIAL_MS = 1500L

    /** Si el aviso de permiso USB no responde en este tiempo se puede volver a pedir. */
    const val USB_REQUEST_TIMEOUT_MS = 20_000L

    fun isQuestDevice(
        manufacturer: String? = Build.MANUFACTURER,
        brand: String? = Build.BRAND,
        model: String? = Build.MODEL,
    ): Boolean = manufacturer.equals("Oculus", ignoreCase = true) ||
        brand.equals("oculus", ignoreCase = true) ||
        (manufacturer.equals("Meta", ignoreCase = true) && model.orEmpty().contains("Quest", ignoreCase = true)) ||
        model.orEmpty().startsWith("Quest", ignoreCase = true)

    /**
     * Permisos que el sistema exige antes de dejar abrir un dispositivo de video USB.
     *
     * @param usbCameraDefined el sistema define [PERM_USB_CAMERA] (Horizon OS).
     * @param cameraToo en el Quest tambien hace falta el de camara normal: se descubre si el
     *   permiso USB se rechaza al instante teniendo ya [PERM_USB_CAMERA].
     */
    fun videoPermissions(usbCameraDefined: Boolean, cameraToo: Boolean): List<String> = buildList {
        if (usbCameraDefined) add(PERM_USB_CAMERA)
        if (!usbCameraDefined || cameraToo) add(Manifest.permission.CAMERA)
    }

    /** El rechazo llego tan rapido que no pudo haber un aviso en pantalla. */
    fun deniedWithoutDialog(elapsedMs: Long) = elapsedMs in 0 until INSTANT_DENIAL_MS

    fun usbClassName(c: Int): String = when (c) {
        1 -> "audio"
        2 -> "comunicaciones"
        3 -> "HID"
        8 -> "almacenamiento"
        9 -> "hub"
        14 -> "video"
        239 -> "misc"
        255 -> "fabricante"
        else -> c.toString()
    }
}
