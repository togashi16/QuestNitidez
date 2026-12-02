package com.gaby.rika

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.sin

/** "Ding-ding" corto para avisar que Rika te escucho. */
object Chime {
    private const val RATE = 22050

    fun play(rising: Boolean = true) {
        try {
            val notes = if (rising) listOf(1046.5, 1568.0) else listOf(1568.0, 1046.5) // Do6 -> Sol6
            val per = RATE * 85 / 1000
            val buf = ShortArray(per * notes.size)
            for ((n, f) in notes.withIndex()) {
                for (i in 0 until per) {
                    val t = i.toDouble() / RATE
                    val env = min(1.0, i / (RATE * 0.004)) * exp(-4.0 * i / per)
                    buf[n * per + i] = (sin(2 * PI * f * t) * env * 0.30 * Short.MAX_VALUE).toInt().toShort()
                }
            }
            val track = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANT)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setBufferSizeInBytes(buf.size * 2)
                .setTransferMode(AudioTrack.MODE_STATIC)
                .build()
            track.write(buf, 0, buf.size)
            track.play()
            val ms = buf.size * 1000L / RATE + 300
            Handler(Looper.getMainLooper()).postDelayed({ track.release() }, ms)
        } catch (_: Exception) {
        }
    }
}
