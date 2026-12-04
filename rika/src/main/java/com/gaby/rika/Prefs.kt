package com.gaby.rika

import android.content.Context
import java.util.Locale

/** Ajustes guardados solo dentro del celular (nunca se suben a ningun lado). */
class Prefs(ctx: Context) {
    private val sp = ctx.applicationContext.getSharedPreferences("rika", Context.MODE_PRIVATE)

    init {
        // 1.14: ya no hay «solo mi voz» ni micro de Rika: se borra la huella de tu voz y esos ajustes
        // (las llaves de Gemini y Fish Audio no se tocan).
        if (OLD_KEYS.any { sp.contains(it) }) {
            sp.edit().apply { OLD_KEYS.forEach { remove(it) } }.apply()
        }
        // 1.15: el micro normal vuelve a como venia (el reconocedor del celular, con internet), que
        // es como te escuchaba bien; si ese falla, Rika prueba sola los demas.
        if (!sp.getBoolean("mig_mic_115", false)) {
            sp.edit().putBoolean("offline_asr", false).remove("normal_recognizer").putBoolean("mig_mic_115", true).apply()
        }
    }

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

    /** Volumen al que habla Rika, en % del volumen multimedia (0 = como esté el celular). */
    var voiceVolume: Int
        get() = sp.getInt("voice_volume", 85).coerceIn(0, 100)
        set(v) = sp.edit().putInt("voice_volume", v.coerceIn(0, 100)).apply()

    /** Refuerzo extra de la voz de Fish Audio, en decibeles (0 a 12). */
    var voiceBoost: Int
        get() = sp.getInt("voice_boost", 6).coerceIn(0, MAX_BOOST)
        set(v) = sp.edit().putInt("voice_boost", v.coerceIn(0, MAX_BOOST)).apply()

    /** Microfono elegido ("" = automatico). Ver [Mic.key]. */
    var micDevice: String
        get() = str("mic_device", "")
        set(v) = put("mic_device", v)

    /** Reconocedor para el micro normal que ya te entendio ("" = el del celular). */
    var normalRecognizer: String
        get() = str("normal_recognizer", "")
        set(v) = put("normal_recognizer", v)

    /** Las ultimas canciones que sonaron o que pediste (ver [MediaHistory]). */
    var mediaHistory: String
        get() = str("media_history", "[]")
        set(v) = put("media_history", v)

    /** Ultima app de musica que pediste por nombre (para "pon Despacito" sin decir donde). */
    var lastPlayer: String
        get() = str("last_player", "")
        set(v) = put("last_player", v)

    var ytVersion: String
        get() = str("yt_version", YouTube.DEFAULT_VERSION).ifBlank { YouTube.DEFAULT_VERSION }
        set(v) = put("yt_version", v)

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
        const val MAX_BOOST = 12

        /** Ajustes de «solo mi voz» y del micro de Rika (quitados en la 1.14). */
        private val OLD_KEYS = listOf(
            "mic_gain", "mig_mic_15", "voice_profile", "voice_adapt", "voice_lock", "voice_strict",
            "own_mic_broken", "pipe_recognizer",
        )

        private val hexId = Regex("[0-9a-fA-F]{32}")

        fun voiceIdFrom(input: String): String {
            val t = input.trim()
            return hexId.find(t)?.value?.lowercase() ?: t
        }
    }
}
