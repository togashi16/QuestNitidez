package com.gaby.capturadora

import java.nio.ByteBuffer

/** Puente JNI con libcapture.so (libusb + libuvc + libjpeg-turbo). */
object NativeCapture {

    init {
        System.loadLibrary("capture")
    }

    const val MODE_STRIDE = 8
    const val INFO_SIZE = 20
    const val STATS_SIZE = 7

    @JvmStatic external fun nativeCreate(): Long
    @JvmStatic external fun nativeDestroy(handle: Long)

    /** Envuelve el descriptor de un UsbDeviceConnection. 0 = OK. */
    @JvmStatic external fun nativeOpen(handle: Long, fd: Int): Int
    @JvmStatic external fun nativeClose(handle: Long)

    /** Velocidad USB (libusb_speed): 3 = USB 2.0, 4 = USB 3 5 Gbps, 5 = 10 Gbps. */
    @JvmStatic external fun nativeUsbSpeed(handle: Long): Int

    /** Modos planos, MODE_STRIDE enteros por modo (ver capture_jni.cpp). */
    @JvmStatic external fun nativeModes(handle: Long): IntArray

    @JvmStatic external fun nativeStart(
        handle: Long, kind: Int, iface: Int, formatIndex: Int, frameIndex: Int,
        width: Int, height: Int, interval: Int, decodeThreads: Int,
    ): Int

    @JvmStatic external fun nativeStop(handle: Long)
    @JvmStatic external fun nativeLastError(handle: Long): String

    /**
     * Espera el siguiente cuadro (hasta timeoutMs). El ByteBuffer apunta a memoria nativa
     * y solo es valido hasta [nativeRelease]. info recibe INFO_SIZE valores.
     */
    @JvmStatic external fun nativeAcquire(handle: Long, timeoutMs: Int, info: LongArray): ByteBuffer?
    @JvmStatic external fun nativeRelease(handle: Long, slot: Int)

    /** [recibidos, publicados, descartados, errores, bytes, nsDecodificando, decodificados] */
    @JvmStatic external fun nativeStats(handle: Long, out: LongArray)
}
