package com.gaby.rika

import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * "Huella" de tu voz, calculada dentro del celular (no se manda a ningun lado).
 *
 * De cada frase saca el timbre (coeficientes MFCC: como suena tu garganta y tu boca) y el tono
 * (que tan aguda o grave es tu voz), y la compara con las frases que grabaste al entrenar.
 * Distingue bien entre personas distintas y la tele, pero no es infalible: alguien con una voz
 * muy parecida a la tuya podria pasar, y de muy lejos o con mucho ruido te puede desconocer.
 */
object Voiceprint {
    const val RATE = 16_000
    private const val WIN = 400        // 25 ms
    private const val HOP = 160        // 10 ms
    private const val NFFT = 512
    private const val MELS = 32
    const val CEPS = 16                // c1..c16 (sin c0: asi no importa el volumen)
    private const val PITCH_LEN = 320
    private const val MIN_LAG = 40     // 400 Hz
    private const val MAX_LAG = 228    // 70 Hz
    private const val MIN_FRAMES = 30  // 0,3 s de voz
    private const val PITCH_WEIGHT = 1.5
    private const val PITCH_FREE = 0.15 // octavas de diferencia que no cuentan

    /** Exigencia 1 (muy baja) .. 5 (muy alta): distancia maxima para aceptar la voz. */
    private val THRESHOLDS = doubleArrayOf(0.85, 0.62, 0.45, 0.36, 0.29)
    const val DEFAULT_STRICTNESS = 3
    const val MAX_ADAPT = 6

    /** Resumen de una frase: promedio y variacion del timbre, y el tono (log2 Hz; NaN si no hubo). */
    class Sample(val mean: DoubleArray, val vari: DoubleArray, val pitch: Double, val frames: Int) {
        val pitchHz: Double get() = if (pitch.isNaN()) Double.NaN else Math.pow(2.0, pitch)

        fun encode(): String = buildString {
            append(frames).append(';')
            append(fmt(pitch)).append(';')
            mean.joinTo(this, ",") { fmt(it) }
            append(';')
            vari.joinTo(this, ",") { fmt(it) }
        }

        companion object {
            private fun fmt(v: Double) = if (v.isNaN()) "NaN" else String.format(Locale.ROOT, "%.5g", v)

            fun decode(s: String): Sample? = try {
                val p = s.split(';')
                val mean = p[2].split(',').map { it.toDouble() }.toDoubleArray()
                val vari = p[3].split(',').map { it.toDouble() }.toDoubleArray()
                if (mean.size != CEPS || vari.size != CEPS || vari.any { !(it > 0) }) null
                else Sample(mean, vari, p[1].toDouble(), p[0].toInt())
            } catch (_: Exception) {
                null
            }
        }
    }

    fun encode(list: List<Sample>): String = list.joinToString("|") { it.encode() }

    fun decode(s: String): List<Sample> =
        if (s.isBlank()) emptyList() else s.split('|').mapNotNull { Sample.decode(it) }

    /** Distancia entre dos frases: 0 = igualitas; mas de ~0,5 suele ser otra persona. */
    fun distance(a: Sample, b: Sample): Double {
        var s = 0.0
        for (d in 0 until CEPS) {
            val va = a.vari[d]
            val vb = b.vari[d]
            val dm = a.mean[d] - b.mean[d]
            s += 0.5 * ((va / vb + vb / va - 2) + dm * dm * (1 / va + 1 / vb))
        }
        s /= CEPS
        if (!a.pitch.isNaN() && !b.pitch.isNaN()) s += PITCH_WEIGHT * max(0.0, abs(a.pitch - b.pitch) - PITCH_FREE)
        return s
    }

    /** Que tan lejos esta la frase de tu voz: la frase de entrenamiento mas parecida. */
    fun score(profile: List<Sample>, t: Sample): Double = profile.minOfOrNull { distance(it, t) } ?: Double.MAX_VALUE

    fun threshold(strictness: Int): Double = THRESHOLDS[(strictness - 1).coerceIn(0, THRESHOLDS.size - 1)]

    /** Para mostrar: 100 % = identica. */
    fun similarity(score: Double): Int = (100 * (1 - score / 1.2)).roundToInt().coerceIn(0, 100)

    // ---------------------------------------------------------------- Analisis

    private val hamming = DoubleArray(WIN) { 0.54 - 0.46 * cos(2 * PI * it / (WIN - 1)) }

    private val filters: Array<DoubleArray> by lazy {
        fun hzToMel(f: Double) = 2595 * log10(1 + f / 700)
        fun melToHz(m: Double) = 700 * (Math.pow(10.0, m / 2595) - 1)
        val lo = hzToMel(100.0)
        val hi = hzToMel(7000.0)
        val bins = IntArray(MELS + 2) {
            val mel = lo + (hi - lo) * it / (MELS + 1)
            floor((NFFT + 1) * melToHz(mel) / RATE).toInt()
        }
        Array(MELS) { m ->
            val f = DoubleArray(NFFT / 2 + 1)
            val a = bins[m]
            val b = bins[m + 1]
            val c = bins[m + 2]
            for (k in a until b) f[k] = (k - a).toDouble() / max(1, b - a)
            for (k in b until c) f[k] = (c - k).toDouble() / max(1, c - b)
            f
        }
    }

    private val dct: Array<DoubleArray> by lazy {
        Array(CEPS) { k -> DoubleArray(MELS) { m -> cos(PI * (k + 1) * (m + 0.5) / MELS) } }
    }

    /** Analiza una frase (PCM 16 bits, 16 kHz, mono). Null si casi no hubo voz. */
    fun analyze(pcm: ShortArray, n: Int = pcm.size): Sample? {
        if (n < WIN + HOP * MIN_FRAMES) return null
        val x = DoubleArray(n) { pcm[it].toDouble() }
        val y = DoubleArray(n)
        y[0] = x[0]
        for (i in 1 until n) y[i] = x[i] - 0.97 * x[i - 1]

        val frames = (n - WIN) / HOP + 1
        val ceps = Array(frames) { DoubleArray(CEPS) }
        val energy = DoubleArray(frames)
        val re = DoubleArray(NFFT)
        val im = DoubleArray(NFFT)
        val power = DoubleArray(NFFT / 2 + 1)
        val logMel = DoubleArray(MELS)
        for (f in 0 until frames) {
            val s = f * HOP
            for (i in 0 until NFFT) {
                re[i] = if (i < WIN) y[s + i] * hamming[i] else 0.0
                im[i] = 0.0
            }
            fft(re, im)
            var total = 0.0
            for (k in 0..NFFT / 2) {
                power[k] = re[k] * re[k] + im[k] * im[k]
                total += power[k]
            }
            energy[f] = 10 * log10(total + 1e-3)
            for (m in 0 until MELS) {
                val w = filters[m]
                var e = 0.0
                for (k in w.indices) if (w[k] != 0.0) e += w[k] * power[k]
                logMel[m] = ln(e + 1e-3)
            }
            for (k in 0 until CEPS) {
                val row = dct[k]
                var c = 0.0
                for (m in 0 until MELS) c += row[m] * logMel[m]
                ceps[f][k] = c
            }
        }

        // Solo los pedazos con voz (no el silencio de antes y despues).
        val sorted = energy.sortedArray()
        val top = percentile(sorted, 95.0)
        val bottom = percentile(sorted, 10.0)
        val selected = (0 until frames).filter { energy[it] >= top - 30 && energy[it] >= bottom + 10 }
        if (selected.size < MIN_FRAMES) return null

        val mean = DoubleArray(CEPS)
        for (f in selected) for (k in 0 until CEPS) mean[k] += ceps[f][k]
        val count = selected.size.toDouble()
        for (k in 0 until CEPS) mean[k] = mean[k] / count
        val vari = DoubleArray(CEPS)
        for (f in selected) for (k in 0 until CEPS) {
            val d = ceps[f][k] - mean[k]
            vari[k] += d * d
        }
        for (k in 0 until CEPS) vari[k] = vari[k] / count + 1e-6

        val tones = ArrayList<Double>()
        for (f in selected) {
            val lag = pitchLag(x, f * HOP) ?: continue
            tones += ln(RATE.toDouble() / lag) / ln(2.0)
        }
        val pitch = if (tones.size >= 10) percentile(tones.sorted().toDoubleArray(), 50.0) else Double.NaN
        return Sample(mean, vari, pitch, selected.size)
    }

    /** Periodo de la voz (en muestras) en ese pedazo, o null si no es voz con tono. */
    fun pitchLag(x: DoubleArray, s: Int): Int? {
        if (s < 0 || s + MAX_LAG + PITCH_LEN > x.size) return null
        var ea = 0.0
        for (i in 0 until PITCH_LEN) ea += x[s + i] * x[s + i]
        if (ea <= 0) return null
        var eb = 0.0
        for (i in 0 until PITCH_LEN) eb += x[s + MIN_LAG + i] * x[s + MIN_LAG + i]
        val r = DoubleArray(MAX_LAG - MIN_LAG + 1)
        var best = -1.0
        for (lag in MIN_LAG..MAX_LAG) {
            if (lag > MIN_LAG) {
                val out = x[s + lag - 1]
                val inn = x[s + lag - 1 + PITCH_LEN]
                eb += inn * inn - out * out
            }
            var dot = 0.0
            for (i in 0 until PITCH_LEN) dot += x[s + i] * x[s + lag + i]
            val v = dot / (sqrt(ea * max(eb, 0.0)) + 1e-9)
            r[lag - MIN_LAG] = v
            if (v > best) best = v
        }
        if (best <= 0.5) return null
        // El primer pico casi tan alto como el mejor (evita confundir la voz con una octava abajo).
        for (i in r.indices) if (r[i] >= 0.9 * best) return i + MIN_LAG
        return null
    }

    private fun percentile(sorted: DoubleArray, p: Double): Double {
        if (sorted.isEmpty()) return 0.0
        val pos = (sorted.size - 1) * p / 100
        val lo = floor(pos).toInt()
        val hi = minOf(lo + 1, sorted.size - 1)
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)
    }

    private fun fft(re: DoubleArray, im: DoubleArray) {
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (i < j) {
                var t = re[i]; re[i] = re[j]; re[j] = t
                t = im[i]; im[i] = im[j]; im[j] = t
            }
        }
        var len = 2
        while (len <= n) {
            val ang = -2 * PI / len
            val wr = cos(ang)
            val wi = kotlin.math.sin(ang)
            val half = len / 2
            var i = 0
            while (i < n) {
                var cr = 1.0
                var ci = 0.0
                for (k in 0 until half) {
                    val a = i + k
                    val b = a + half
                    val vr = re[b] * cr - im[b] * ci
                    val vi = re[b] * ci + im[b] * cr
                    re[b] = re[a] - vr
                    im[b] = im[a] - vi
                    re[a] += vr
                    im[a] += vi
                    val ncr = cr * wr - ci * wi
                    ci = cr * wi + ci * wr
                    cr = ncr
                }
                i += len
            }
            len = len shl 1
        }
    }
}
