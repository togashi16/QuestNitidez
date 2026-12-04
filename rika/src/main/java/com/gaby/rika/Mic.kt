package com.gaby.rika

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build

/**
 * Los microfonos del celular, para elegir cual usa Rika. El reconocedor de voz del celular graba
 * con el que elija Android; los Bluetooth hay que encenderlos ([routeBluetooth]).
 */
object Mic {
    // ---------------- Elegir microfono ----------------

    data class Choice(val key: String, val name: String, val bluetooth: Boolean)

    private const val TYPE_BLE_HEADSET = 26 // AudioDeviceInfo.TYPE_BLE_HEADSET (Android 12)

    private val usable = setOf(
        AudioDeviceInfo.TYPE_BUILTIN_MIC, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE,
        AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_LINE_ANALOG, AudioDeviceInfo.TYPE_LINE_DIGITAL, TYPE_BLE_HEADSET,
    )

    fun key(d: AudioDeviceInfo) = "${d.type}|${d.productName}|${address(d)}"

    private fun address(d: AudioDeviceInfo): String = if (Build.VERSION.SDK_INT >= 28) d.address.orEmpty() else ""

    fun isBluetooth(type: Int) = type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || type == TYPE_BLE_HEADSET

    private fun inputs(ctx: Context): List<AudioDeviceInfo> = try {
        ctx.getSystemService(AudioManager::class.java)
            .getDevices(AudioManager.GET_DEVICES_INPUTS)
            .filter { it.type in usable }
    } catch (_: Exception) {
        emptyList()
    }

    /** Microfonos conectados, para elegir en la app. */
    fun choices(ctx: Context): List<Choice> =
        inputs(ctx).map { Choice(key(it), describe(it), isBluetooth(it.type)) }.distinctBy { it.key }

    /** El microfono guardado, si sigue conectado. */
    fun find(ctx: Context, key: String): AudioDeviceInfo? {
        if (key.isBlank()) return null
        val list = inputs(ctx)
        list.firstOrNull { key(it) == key }?.let { return it }
        // Al reconectar puede cambiar la direccion: se busca por tipo y nombre.
        val parts = key.split("|")
        return list.firstOrNull { "${it.type}" == parts.getOrNull(0) && "${it.productName}" == parts.getOrNull(1) }
    }

    fun typeOf(key: String): Int = key.substringBefore('|').toIntOrNull() ?: -1

    @SuppressLint("SwitchIntDef")
    fun describe(d: AudioDeviceInfo): String {
        val name = d.productName?.toString()?.trim().orEmpty()
        return when (d.type) {
            AudioDeviceInfo.TYPE_BUILTIN_MIC -> when (address(d).lowercase()) {
                "bottom" -> "Micrófono del celular (abajo)"
                "back" -> "Micrófono del celular (atrás)"
                "top" -> "Micrófono del celular (arriba)"
                "front" -> "Micrófono del celular (frente)"
                else -> "Micrófono del celular"
            }
            AudioDeviceInfo.TYPE_WIRED_HEADSET -> "Audífonos con cable"
            AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_ACCESSORY ->
                "USB: ${name.ifBlank { "micrófono" }}"
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "Bluetooth: ${name.ifBlank { "audífonos" }}"
            TYPE_BLE_HEADSET -> "Bluetooth LE: ${name.ifBlank { "audífonos" }}"
            else -> name.ifBlank { "Micrófono externo" }
        }
    }

    /** Nombre del microfono guardado (aunque ya no este conectado). */
    fun nameOf(ctx: Context, key: String): String {
        if (key.isBlank()) return "Automático"
        find(ctx, key)?.let { return describe(it) }
        val parts = key.split("|")
        return "${parts.getOrNull(1)?.ifBlank { null } ?: "Micrófono"} (no conectado)"
    }

    /**
     * Los micros Bluetooth solo mandan audio con el enlace de "llamada" encendido.
     * Sube un poco el consumo y baja la calidad del sonido en los audífonos mientras Rika escucha.
     */
    @Suppress("DEPRECATION")
    fun routeBluetooth(ctx: Context, key: String, on: Boolean) {
        val am = ctx.getSystemService(AudioManager::class.java)
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                if (on) {
                    val dev = find(ctx, key) ?: return
                    val target = am.availableCommunicationDevices.firstOrNull { it.type == dev.type && it.address == dev.address }
                        ?: am.availableCommunicationDevices.firstOrNull { it.type == dev.type }
                        ?: return
                    am.setCommunicationDevice(target)
                } else {
                    am.clearCommunicationDevice()
                }
            } else if (on) {
                am.startBluetoothSco()
                am.isBluetoothScoOn = true
            } else {
                am.isBluetoothScoOn = false
                am.stopBluetoothSco()
            }
        } catch (_: Exception) {
        }
    }
}
