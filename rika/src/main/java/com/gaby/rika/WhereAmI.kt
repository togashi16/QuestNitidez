package com.gaby.rika

import android.annotation.SuppressLint
import android.content.Context
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

/** Ubicacion aproximada del celular, solo cuando tocas "Usar mi ubicación" (para el clima). */
object WhereAmI {

    /** Necesita el permiso de ubicacion ya concedido. [onResult] se llama en el hilo principal. */
    @SuppressLint("MissingPermission")
    fun locate(ctx: Context, onResult: (Location?) -> Unit) {
        val main = Handler(Looper.getMainLooper())
        val lm = ctx.getSystemService(LocationManager::class.java)
        val providers = try { lm.getProviders(true) } catch (_: Exception) { emptyList<String>() }
        val last = providers.mapNotNull { p -> try { lm.getLastKnownLocation(p) } catch (_: Exception) { null } }
            .maxByOrNull { it.time }
        val fresh = last != null && System.currentTimeMillis() - last.time < 3 * 3600_000L
        if (fresh || providers.isEmpty()) {
            main.post { onResult(last) }
            return
        }
        val provider = when {
            LocationManager.NETWORK_PROVIDER in providers -> LocationManager.NETWORK_PROVIDER
            Build.VERSION.SDK_INT >= 31 && LocationManager.FUSED_PROVIDER in providers -> LocationManager.FUSED_PROVIDER
            else -> providers.first()
        }
        val done = AtomicBoolean(false)
        fun finish(l: Location?) { if (done.compareAndSet(false, true)) main.post { onResult(l ?: last) } }

        val cancel = CancellationSignal()
        main.postDelayed({ cancel.cancel(); finish(null) }, 20_000)
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                lm.getCurrentLocation(provider, cancel, ctx.mainExecutor) { finish(it) }
            } else {
                val listener = object : LocationListener {
                    override fun onLocationChanged(location: Location) = finish(location)
                    @Deprecated("Deprecated in Java")
                    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
                    override fun onProviderEnabled(provider: String) {}
                    override fun onProviderDisabled(provider: String) {}
                }
                @Suppress("DEPRECATION")
                lm.requestSingleUpdate(provider, listener, Looper.getMainLooper())
                cancel.setOnCancelListener { lm.removeUpdates(listener) }
            }
        } catch (_: Exception) {
            finish(null)
        }
    }

    /** "Guadalajara, México" (bloquea el hilo: llamarlo en segundo plano). */
    fun placeName(ctx: Context, lat: Double, lon: Double): String? = try {
        if (!Geocoder.isPresent()) null else {
            @Suppress("DEPRECATION")
            val a = Geocoder(ctx, Locale("es")).getFromLocation(lat, lon, 1)?.firstOrNull()
            val city = a?.locality ?: a?.subAdminArea ?: a?.adminArea
            listOfNotNull(city, a?.countryName).joinToString(", ").ifBlank { null }
        }
    } catch (_: Exception) {
        null
    }
}
