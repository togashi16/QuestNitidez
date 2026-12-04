package com.gaby.rika

import android.content.Context
import java.util.Locale

/** Ajustes guardados solo dentro del celular (nunca se suben a ningun lado). */
class Prefs(ctx: Context) {
    private val sp = ctx.applicationContext.getSharedPreferences("rika", Context.MODE_PRIVATE)

    init {
        // 1.5: el micro amplificado dejo a Rika sin contestar en algunos celulares; vuelve a ×1
        // (normal) una sola vez. Se puede subir otra vez en la app.
        if (!sp.getBoolean("mig_mic_15", false)) {
            sp.edit().putInt("mic_gain", 10).putBoolean("mig_mic_15", true).apply()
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

    /** Sensibilidad del micro en decimos: 10 = ×1 (normal) ... 60 = ×6. */
    var micGain: Int
        get() = sp.getInt("mic_gain", 10).coerceIn(10, MAX_GAIN)
        set(v) = sp.edit().putInt("mic_gain", v.coerceIn(10, MAX_GAIN)).apply()

    /** Huella de tu voz (las frases que grabaste al entrenar). Solo en este celular. */
    var voiceProfile: String
        get() = str("voice_profile", "")
        set(v) = put("voice_profile", v)

    /** Frases tuyas muy claras que Rika fue guardando para reconocerte mejor. */
    var voiceAdapt: String
        get() = str("voice_adapt", "")
        set(v) = put("voice_adapt", v)

    /** Contestar solo a tu voz. */
    var voiceLock: Boolean
        get() = sp.getBoolean("voice_lock", false)
        set(v) = sp.edit().putBoolean("voice_lock", v).apply()

    /** Que tanto se tiene que parecer a tu voz: 1 (muy poco) a 5 (mucho). */
    var voiceStrict: Int
        get() = sp.getInt("voice_strict", Voiceprint.DEFAULT_STRICTNESS).coerceIn(1, 5)
        set(v) = sp.edit().putInt("voice_strict", v.coerceIn(1, 5)).apply()

    /** El reconocedor de este celular no acepto el micro de Rika: se usa el normal. */
    var ownMicBroken: Boolean
        get() = sp.getBoolean("own_mic_broken", false)
        set(v) = sp.edit().putBoolean("own_mic_broken", v).apply()

    /**
     * Quien pasa a texto lo que oye el micro de Rika (lo elige la prueba al entrenar tu voz):
     * "" = el reconocedor normal del celular, [PIPE_ON_DEVICE], [PIPE_GEMINI] o el nombre de un
     * reconocedor instalado (p. ej. el de Google).
     */
    var pipeRecognizer: String
        get() = str("pipe_recognizer", "")
        set(v) = put("pipe_recognizer", v)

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
        const val MAX_GAIN = 60
        const val PIPE_ON_DEVICE = "ondevice"
        const val PIPE_GEMINI = "gemini"

        private val hexId = Regex("[0-9a-fA-F]{32}")

        fun voiceIdFrom(input: String): String {
            val t = input.trim()
            return hexId.find(t)?.value?.lowercase() ?: t
        }
    }
}
