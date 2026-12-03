package com.gaby.rika

import java.net.HttpURLConnection
import java.net.URL

object Http {
    class Response(val code: Int, val body: ByteArray, val contentType: String?) {
        val ok get() = code in 200..299
        fun text() = String(body, Charsets.UTF_8)
    }

    fun get(url: String, connectMs: Int = 10_000, readMs: Int = 15_000): Response {
        val c = URL(url).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = connectMs
            c.readTimeout = readMs
            c.setRequestProperty("Accept", "application/json")
            val code = c.responseCode
            val stream = if (code in 200..299) c.inputStream else c.errorStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            return Response(code, bytes, c.contentType)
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
