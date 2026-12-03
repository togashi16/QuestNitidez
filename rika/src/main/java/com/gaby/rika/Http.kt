package com.gaby.rika

import java.net.HttpURLConnection
import java.net.URL

object Http {
    class Response(val code: Int, val body: ByteArray, val contentType: String?) {
        val ok get() = code in 200..299
        fun text() = String(body, Charsets.UTF_8)
    }

    fun get(
        url: String,
        connectMs: Int = 10_000,
        readMs: Int = 15_000,
        headers: Map<String, String> = mapOf("Accept" to "application/json"),
    ): Response {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = connectMs
            c.readTimeout = readMs
            headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            return Response(code, bytes, c.contentType)
        } finally {
            c.disconnect()
        }
    }

    /**
     * Lee la respuesta como texto solo hasta que [enough] diga que ya basta (para no bajar
     * paginas enteras con los datos del celular). Devuelve el codigo y lo leido.
     */
    fun scan(
        url: String,
        headers: Map<String, String>,
        body: ByteArray? = null,
        maxChars: Int = 2_000_000,
        readMs: Int = 15_000,
        enough: (CharSequence) -> Boolean,
    ): Pair<Int, String> {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 10_000
            c.readTimeout = readMs
            headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            if (body != null) {
                c.requestMethod = "POST"
                c.doOutput = true
                c.setFixedLengthStreamingMode(body.size)
                c.outputStream.use { it.write(body) }
            }
            val code = c.responseCode
            val stream = (if (code in 200..299) c.inputStream else c.errorStream) ?: return code to ""
            val sb = StringBuilder()
            stream.bufferedReader(Charsets.UTF_8).use { r ->
                val buf = CharArray(16 * 1024)
                while (sb.length < maxChars) {
                    val n = r.read(buf)
                    if (n < 0) break
                    sb.append(buf, 0, n)
                    if (enough(sb)) break
                }
            }
            return code to sb.toString()
        } finally {
            c.disconnect()
        }
    }

    fun post(
        url: String,
        headers: Map<String, String>,
        body: ByteArray,
        connectMs: Int = 15_000,
        readMs: Int = 45_000,
    ): Response {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"
            c.doOutput = true
            c.connectTimeout = connectMs
            c.readTimeout = readMs
            headers.forEach { (k, v) -> c.setRequestProperty(k, v) }
            c.setFixedLengthStreamingMode(body.size)
            c.outputStream.use { it.write(body) }
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            return Response(code, bytes, c.contentType)
        } finally {
            c.disconnect()
        }
    }
}
