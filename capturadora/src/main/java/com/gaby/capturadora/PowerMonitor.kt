package com.gaby.capturadora

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock

/**
 * Bateria y temperatura del celular mientras se transmite.
 *
 * El USB-C del celular esta ocupado por la capturadora, asi que solo carga si se usa un
 * hub USB-C con carga PD (Power Delivery). Aqui solo se observa: si carga, a que ritmo
 * sube o baja la bateria y si el celular se esta calentando.
 */
class PowerMonitor(private val context: Context, private val listener: (State) -> Unit) {

    data class State(
        val level: Int,          // 0..100
        val charging: Boolean,   // conectado a un cargador (cargando o llena)
        val full: Boolean,
        val tempC: Float,
        /** Cambio de la bateria en %/hora desde que cambio el estado de carga (null = aun no se sabe). */
        val ratePerHour: Float?,
        val thermal: Int,        // PowerManager.THERMAL_STATUS_*
    )

    @Volatile var state: State? = null
        private set

    private val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    private var thermal = PowerManager.THERMAL_STATUS_NONE
    private var segmentCharging: Boolean? = null
    private var segmentStartMs = 0L
    private var segmentStartLevel = 0
    private var lastIntent: Intent? = null
    private var registered = false
    private var thermalRegistered = false

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, intent: Intent) = update(intent)
    }

    private val thermalListener = PowerManager.OnThermalStatusChangedListener { status ->
        thermal = status
        lastIntent?.let { update(it) }
    }

    fun start() {
        if (registered) return
        registered = true
        val filter = IntentFilter(Intent.ACTION_BATTERY_CHANGED)
        val sticky = if (Build.VERSION.SDK_INT >= 33) {
            context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            context.registerReceiver(receiver, filter)
        }
        // La temperatura es opcional: en celulares sin servicio termico, registrarse lanza
        // RuntimeException("Listener failed to set") y no debe cerrar la app.
        try {
            thermal = power.currentThermalStatus
            power.addThermalStatusListener(context.mainExecutor, thermalListener)
            thermalRegistered = true
        } catch (t: RuntimeException) {
            thermal = PowerManager.THERMAL_STATUS_NONE
        }
        sticky?.let { update(it) }
    }

    fun stop() {
        if (!registered) return
        registered = false
        context.unregisterReceiver(receiver)
        if (thermalRegistered) {
            thermalRegistered = false
            try {
                power.removeThermalStatusListener(thermalListener)
            } catch (_: RuntimeException) {
                // ya no estaba registrado
            }
        }
    }

    private fun update(intent: Intent) {
        lastIntent = intent
        val raw = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
        if (raw < 0 || scale <= 0) return
        val level = (raw * 100f / scale).toInt().coerceIn(0, 100)
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN)
        val plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0)
        val full = status == BatteryManager.BATTERY_STATUS_FULL
        val charging = plugged != 0 || status == BatteryManager.BATTERY_STATUS_CHARGING || full
        val tempC = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) / 10f

        val now = SystemClock.elapsedRealtime()
        if (segmentCharging != charging) {
            segmentCharging = charging
            segmentStartMs = now
            segmentStartLevel = level
        }
        val s = State(level, charging, full, tempC, rate(now, level), thermal)
        state = s
        listener(s)
    }

    private fun rate(now: Long, level: Int): Float? = rateOf(segmentStartMs, segmentStartLevel, now, level)

    companion object {
        /**
         * %/hora entre dos lecturas. La bateria se informa en pasos de 1 %, asi que se
         * espera a tener al menos 2 % de cambio o 15 minutos para no mostrar ruido.
         */
        fun rateOf(startMs: Long, startLevel: Int, nowMs: Long, level: Int): Float? {
            val hours = (nowMs - startMs) / 3_600_000f
            val delta = level - startLevel
            if (hours < 1f / 60f) return null
            if (kotlin.math.abs(delta) < 2 && hours < 0.25f) return null
            return delta / hours
        }

        /** Horas que quedan con ese ritmo de descarga (null si no se descarga). */
        fun hoursLeft(level: Int, ratePerHour: Float?): Float? =
            if (ratePerHour == null || ratePerHour >= -0.5f) null else level / -ratePerHour
    }
}
