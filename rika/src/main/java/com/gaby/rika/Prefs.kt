package com.gaby.rika

import android.content.Context
import java.util.Locale

/** Ajustes guardados solo dentro del celular (nunca se suben a ningun lado). */
class Prefs(ctx: Context) {
    private val sp = ctx.applicationContext.getSharedPreferences("rika", Context.MODE_PRIVATE)

    var geminiKey: String
        get() = str("gemini_key", "")
        set(v) = put("gemini_key", v.trim())

    var geminiModel: String
        get() = str("gemini_model", DEFAULT_GEMINI_MODEL).removePrefix("models/").ifBlank { DEFAULT_GEMINI_MODEL }
        set(v) = put("gemini_model", v.trim())

    var fishKey: String
        get() = str("fish_key", "")
        set(v) = put("fish_key", v.trim())

    /** ID de la voz de Fish Audio. Acepta tambien el enlace completo de la voz. */
    var fishVoice: String
        get() = str("fish_voice", "")
        set(v) = put("fish_voice", voiceIdFrom(v))

    var fishModel: String
        get() = str("fish_model", DEFAULT_FISH_MODEL).ifBlank { DEFAULT_FISH_MODEL }
        set(v) = put("fish_model", v.trim())

    var webSearch: Boolean
        get() = sp.getBoolean("web_search", false)
        set(v) = sp.edit().putBoolean("web_search", v).apply()

    var muteBeep: Boolean
        get() = sp.getBoolean("mute_beep", true)
        set(v) = sp.edit().putBoolean("mute_beep", v).apply()

    var offlineAsr: Boolean
        get() = sp.getBoolean("offline_asr", false)
        set(v) = sp.edit().putBoolean("offline_asr", v).apply()

    /** Ciudad escrita para el clima ("Guadalajara, México"). */
    var weatherCity: String
        get() = str("weather_city", "")
        set(v) = put("weather_city", v.trim())

    /** Lugar del clima ya ubicado (por GPS o por la ciudad escrita). */
    var weatherPlace: Weather.Place?
        get() {
            val n = sp.getString("wx_name", null) ?: return null
            if (!sp.contains("wx_lat") || !sp.contains("wx_lon")) return null
            return Weather.Place(n, sp.getFloat("wx_lat", 0f).toDouble(), sp.getFloat("wx_lon", 0f).toDouble())
        }
        set(v) {
            val e = sp.edit()
            if (v == null) e.remove("wx_name").remove("wx_lat").remove("wx_lon")
            else e.putString("wx_name", v.name).putFloat("wx_lat", v.lat.toFloat()).putFloat("wx_lon", v.lon.toFloat())
            e.apply()
        }

    /** Rika silencio multimedia (para quitar el pitido) y aun no lo devuelve. */
    var mutedByRika: Boolean
        get() = sp.getBoolean("muted_by_rika", false)
        set(v) = sp.edit().putBoolean("muted_by_rika", v).commit().let { }

    /** Idioma para escuchar y para la voz: el del celular si es espanol, si no espanol de Mexico. */
    val language: String
        get() {
            val l = Locale.getDefault()
            return if (l.language == "es") l.toLanguageTag() else "es-MX"
        }

    private fun str(k: String, def: String) = (sp.getString(k, def) ?: def).trim()
    private fun put(k: String, v: String) = sp.edit().putString(k, v).apply()

    companion object {
        const val DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
        const val DEFAULT_FISH_MODEL = "s3-pro"

        private val hexId = Regex("[0-9a-fA-F]{32}")

        fun voiceIdFrom(input: String): String {
            val t = input.trim()
            return hexId.find(t)?.value?.lowercase() ?: t
        }
    }
}
