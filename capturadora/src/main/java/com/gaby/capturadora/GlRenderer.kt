package com.gaby.capturadora

import android.opengl.EGLSurface
import android.opengl.GLES30
import android.util.Log
import android.view.Surface
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.LockSupport

/**
 * Hilo de OpenGL ES 3:
 *  1. Sube el cuadro decodificado (planos YUV, YUY2, NV12...) a texturas.
 *  2. Lo convierte a RGB en una textura del tamano COMPLETO del video (p. ej. 3840x2160).
 *  3. Dibuja esa textura en la pantalla, reduciendola con un filtro de calidad si la
 *     pantalla es mas chica, y en el codificador de video a resolucion completa.
 *  4. Con la generacion de cuadros activa (FrameGen) dibuja la pantalla a su frecuencia
 *     (90/120/144 Hz) inventando los cuadros intermedios; la grabacion y las fotos siguen
 *     usando solo los cuadros reales.
 */
class GlRenderer(private val callbacks: Callbacks) : Thread("GlRenderer") {

    interface Callbacks {
        fun onRendererError(message: String)

        /** Llamado en el hilo de render con los pixeles RGBA de la captura (fila 0 = arriba). */
        fun onScreenshot(pixels: ByteBuffer, width: Int, height: Int)

        /** La generacion de cuadros no funciona en este equipo y se apago. */
        fun onFrameGenFailed(message: String) = onRendererError(message)
    }

    // ---- Ajustes que cambia la interfaz
    @Volatile var scaleMode = ViewTransform.SCALE_FIT
    @Volatile var zoom = 1f
    @Volatile var panX = 0f
    @Volatile var panY = 0f
    @Volatile var colorRange = 0   // 0 automatico, 1 completo, 2 limitado
    @Volatile var colorMatrix = 0  // 0 automatica, 1 BT.601, 2 BT.709

    // ---- Estadisticas para la interfaz
    @Volatile var framesDrawn = 0L
        private set
    @Volatile var framesEncoded = 0L
        private set
    @Volatile var frameWidth = 0
        private set
    @Volatile var frameHeight = 0
        private set

    // ---- Generacion de cuadros
    /** La pide la interfaz; solo se usa si la pantalla refresca mas rapido que la capturadora. */
    @Volatile var frameGenEnabled = false
    /** Frecuencia actual de la pantalla. */
    @Volatile var displayHz = 60f
    /** Se estan generando cuadros ahora mismo. */
    @Volatile var frameGenActive = false
        private set
    /** fps que entrega la capturadora (medido). */
    @Volatile var sourceFps = 0.0
        private set
    /** Retraso agregado por la generacion de cuadros (ms). */
    @Volatile var frameGenDelayMs = 0.0
        private set

    private val commands = ConcurrentLinkedQueue<Runnable>()
    private val wakeLock = Object()
    @Volatile private var quit = false
    @Volatile private var redraw = true
    @Volatile private var screenshotRequested = false

    // ---- Estado del hilo de render
    private var egl: EglCore? = null
    private var pbuffer: EGLSurface? = null
    private var window: EGLSurface? = null
    private var windowW = 0
    private var windowH = 0
    private var current: EGLSurface? = null
    private var encoder: EncoderTarget? = null
    private var source = 0L
    private val info = LongArray(NativeCapture.INFO_SIZE)

    private class EncoderTarget(
        val surface: EGLSurface,
        val width: Int,
        val height: Int,
        val minIntervalNs: Long,
    ) {
        var lastPtsNs = Long.MIN_VALUE
    }

    private class TexFormat(val internal: Int, val format: Int, val bytesPerTexel: Int)

    private var quadVbo = 0
    private val planeTex = IntArray(3)
    private val planeInternal = IntArray(3)
    private val planeW = IntArray(3)
    private val planeH = IntArray(3)
    private var fbo = 0
    private var fboTex = 0
    private var fboW = 0
    private var fboH = 0
    private var hasFrame = false

    private var frameGen: FrameGen? = null
    private val pacer = FramePacer()
    private val ptsBuf = LongArray(FrameGen.RING)
    private var lastViewRect: FloatArray? = null
    private var lastFrameNs = 0L
    private var lastSwapNs = 0L
    private val programs = HashMap<Int, GlProgram>()
    private var display: GlProgram? = null

    // =====================================================================
    // API (cualquier hilo)
    // =====================================================================

    /** Superficie de la pantalla. Con null se libera antes de volver (surfaceDestroyed). */
    fun setWindow(surface: Surface?, width: Int, height: Int) = runSync {
        val e = egl ?: return@runSync
        if (surface == null) {
            window?.let {
                if (current == it) useSurface(pbuffer!!)
                e.releaseSurface(it)
            }
            window = null
            windowW = 0
            windowH = 0
            return@runSync
        }
        if (window == null) {
            window = e.createWindowSurface(surface)
        }
        windowW = width
        windowH = height
        redraw = true
    }

    /** Captura nativa de la que leer cuadros (0 = ninguna). Espera a que el hilo la suelte. */
    fun setSource(handle: Long) = runSync {
        source = handle
        if (handle == 0L) {
            hasFrame = false
            frameWidth = 0
            frameHeight = 0
        }
        // Otra captura u otro modo: no se interpola con cuadros viejos
        pacer.reset()
        sourceFps = 0.0
        frameGen?.clear()
        redraw = true
    }

    /**
     * Superficie de entrada del codificador (grabacion). minIntervalNs > 0 salta cuadros
     * cuando se graba a menos FPS que la entrada.
     */
    fun setEncoder(surface: Surface?, width: Int, height: Int, minIntervalNs: Long) = runSync {
        val e = egl ?: return@runSync
        encoder?.let {
            if (current == it.surface) useSurface(window ?: pbuffer!!)
            e.releaseSurface(it.surface)
        }
        encoder = null
        if (surface != null) {
            encoder = EncoderTarget(e.createWindowSurface(surface), width, height, minIntervalNs)
        }
    }

    fun requestScreenshot() {
        screenshotRequested = true
        wake()
    }

    fun requestRedraw() {
        redraw = true
        wake()
    }

    fun shutdown() {
        quit = true
        wake()
        join(3000)
    }

    private fun runSync(block: () -> Unit) {
        if (currentThread() === this) {
            block()
            return
        }
        if (quit || !isAlive) return
        val latch = CountDownLatch(1)
        commands.add(Runnable {
            try {
                block()
            } catch (t: Throwable) {
                Log.e(TAG, "command failed", t)
                callbacks.onRendererError(t.message ?: t.toString())
            } finally {
                latch.countDown()
            }
        })
        wake()
        latch.await(3, TimeUnit.SECONDS)
    }

    private fun wake() {
        synchronized(wakeLock) { wakeLock.notifyAll() }
    }

    // =====================================================================
    // Hilo de render
    // =====================================================================

    override fun run() {
        try {
            val e = EglCore()
            egl = e
            pbuffer = e.createPbufferSurface(1, 1)
            useSurface(pbuffer!!)
            initGl()
            loop()
        } catch (t: Throwable) {
            Log.e(TAG, "render thread", t)
            callbacks.onRendererError(t.message ?: t.toString())
        } finally {
            quit = true
            // Libera a quien espere un comando
            while (true) commands.poll()?.run() ?: break
            cleanup()
        }
    }

    private fun loop() {
        while (!quit) {
            while (true) commands.poll()?.run() ?: break
            if (!frameGenEnabled && frameGen != null) releaseFrameGen()

            val src = source
            // Generando: la pantalla se dibuja a su frecuencia, sin esperar cuadros nuevos
            val generating = frameGenEnabled && frameGen != null && window != null && hasFrame && src != 0L &&
                System.nanoTime() - lastFrameNs < 500_000_000L && FramePacer.useful(pacer.sourceFps, displayHz)
            frameGenActive = generating
            var newFrame = false
            var ptsNs = 0L
            if (src != 0L) {
                val buf = NativeCapture.nativeAcquire(src, if (generating) 0 else 20, info)
                if (buf != null) {
                    val slot = info[0].toInt()
                    ptsNs = info[2]
                    try {
                        useSurface(window ?: pbuffer!!)
                        newFrame = uploadAndConvert(buf)
                    } finally {
                        NativeCapture.nativeRelease(src, slot)
                    }
                }
            } else if (!redraw && !screenshotRequested) {
                synchronized(wakeLock) {
                    if (commands.isEmpty() && !quit) wakeLock.wait(50)
                }
                continue
            }

            if (newFrame) {
                hasFrame = true
                val arrival = System.nanoTime()
                lastFrameNs = arrival
                val continuous = pacer.onFrame(ptsNs, arrival)
                sourceFps = pacer.sourceFps
                frameGenDelayMs = pacer.addedDelayNs / 1e6
                if (frameGenEnabled && (pacer.sourceFps == 0.0 || FramePacer.useful(pacer.sourceFps, displayHz))) {
                    prepareFrameGen(continuous, ptsNs)
                } else {
                    frameGen?.clear()  // este cuadro no se guardo: los anteriores ya no siguen
                }
                encodeFrame(ptsNs)
            }
            if (screenshotRequested && hasFrame) takeScreenshot()
            if (generating && frameGen != null) {
                redraw = false
                drawWindowGenerated()
                pace()
            } else if (newFrame || redraw) {
                redraw = false
                drawWindow()
            }
        }
    }

    private fun useSurface(s: EGLSurface) {
        if (current != s) {
            egl!!.makeCurrent(s)
            current = s
        }
    }

    private fun initGl() {
        val quad = floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)
        val fb: FloatBuffer = ByteBuffer.allocateDirect(quad.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
        fb.put(quad).position(0)
        val ids = IntArray(1)
        GLES30.glGenBuffers(1, ids, 0)
        quadVbo = ids[0]
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, quadVbo)
        GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, quad.size * 4, fb, GLES30.GL_STATIC_DRAW)
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 0, 0)
        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glDisable(GLES30.GL_BLEND)
        display = GlProgram(VS_DISPLAY, FS_DISPLAY)
    }

    private fun drawQuad() {
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, quadVbo)
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, 0, 0)
        GLES30.glDrawArrays(GLES30.GL_TRIANGLE_STRIP, 0, 4)
    }

    // ---------------------------------------------------------------------
    // Subida y conversion a RGB
    // ---------------------------------------------------------------------

    private fun texFormat(layout: Int, plane: Int): TexFormat = when (layout) {
        LAYOUT_YUYV, LAYOUT_UYVY, LAYOUT_RGBA -> TexFormat(GLES30.GL_RGBA8, GLES30.GL_RGBA, 4)
        LAYOUT_NV12, LAYOUT_NV21 ->
            if (plane == 0) TexFormat(GLES30.GL_R8, GLES30.GL_RED, 1)
            else TexFormat(GLES30.GL_RG8, GLES30.GL_RG, 2)
        LAYOUT_RGB24, LAYOUT_BGR24 -> TexFormat(GLES30.GL_RGB8, GLES30.GL_RGB, 3)
        else -> TexFormat(GLES30.GL_R8, GLES30.GL_RED, 1)
    }

    private fun ensurePlaneTexture(i: Int, f: TexFormat, w: Int, h: Int) {
        if (planeTex[i] != 0 && planeInternal[i] == f.internal && planeW[i] == w && planeH[i] == h) {
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, planeTex[i])
            return
        }
        if (planeTex[i] != 0) GLES30.glDeleteTextures(1, planeTex, i)
        GLES30.glGenTextures(1, planeTex, i)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, planeTex[i])
        GLES30.glTexStorage2D(GLES30.GL_TEXTURE_2D, 1, f.internal, w, h)
        // El plano 0 tiene el mismo tamano que la salida: muestreo exacto.
        // Los planos de color (submuestreados) se interpolan.
        val filter = if (i == 0) GLES30.GL_NEAREST else GLES30.GL_LINEAR
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, filter)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, filter)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        planeInternal[i] = f.internal
        planeW[i] = w
        planeH[i] = h
    }

    private fun ensureFbo(w: Int, h: Int) {
        if (fbo != 0 && fboW == w && fboH == h) return
        val ids = IntArray(1)
        if (fbo != 0) {
            ids[0] = fbo
            GLES30.glDeleteFramebuffers(1, ids, 0)
            ids[0] = fboTex
            GLES30.glDeleteTextures(1, ids, 0)
        }
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glGenTextures(1, ids, 0)
        fboTex = ids[0]
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, fboTex)
        GLES30.glTexStorage2D(GLES30.GL_TEXTURE_2D, 1, GLES30.GL_RGBA8, w, h)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glGenFramebuffers(1, ids, 0)
        fbo = ids[0]
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo)
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, fboTex, 0)
        val status = GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        check(status == GLES30.GL_FRAMEBUFFER_COMPLETE) { "FBO ${w}x$h incompleto: 0x" + Integer.toHexString(status) }
        fboW = w
        fboH = h
        hasFrame = false
    }

    private fun programFor(layout: Int): GlProgram? {
        programs[layout]?.let { return it }
        val fs = when (layout) {
            LAYOUT_YUV_PLANAR -> FS_PLANAR
            LAYOUT_GRAY -> FS_GRAY
            LAYOUT_YUYV -> FS_PACKED_422
            LAYOUT_UYVY -> FS_PACKED_422.replace("#define UYVY 0", "#define UYVY 1")
            LAYOUT_NV12 -> FS_NV12
            LAYOUT_NV21 -> FS_NV12.replace("c.x, c.y", "c.y, c.x")
            LAYOUT_RGB24, LAYOUT_RGBA -> FS_RGB
            LAYOUT_BGR24 -> FS_RGB.replace(".rgb", ".bgr")
            else -> return null
        }
        return GlProgram(VS_CONVERT, fs).also { programs[layout] = it }
    }

    private fun isYuv(layout: Int) = layout != LAYOUT_RGB24 && layout != LAYOUT_BGR24 && layout != LAYOUT_RGBA

    private fun uploadAndConvert(buf: ByteBuffer): Boolean {
        val layout = info[3].toInt()
        val w = info[4].toInt()
        val h = info[5].toInt()
        val planes = info[6].toInt()
        val jpeg = info[7] == 1L
        if (w <= 0 || h <= 0 || planes !in 1..3) return false
        val prog = programFor(layout) ?: return false

        ensureFbo(w, h)

        GLES30.glPixelStorei(GLES30.GL_UNPACK_ALIGNMENT, 1)
        for (i in 0 until planes) {
            val off = info[8 + i * 4].toInt()
            val stride = info[9 + i * 4].toInt()
            val pw = info[10 + i * 4].toInt()
            val ph = info[11 + i * 4].toInt()
            val f = texFormat(layout, i)
            GLES30.glActiveTexture(GLES30.GL_TEXTURE0 + i)
            ensurePlaneTexture(i, f, pw, ph)
            GLES30.glPixelStorei(GLES30.GL_UNPACK_ROW_LENGTH, stride / f.bytesPerTexel)
            buf.limit(buf.capacity())
            buf.position(off)
            GLES30.glTexSubImage2D(GLES30.GL_TEXTURE_2D, 0, 0, 0, pw, ph, f.format, GLES30.GL_UNSIGNED_BYTE, buf)
        }
        GLES30.glPixelStorei(GLES30.GL_UNPACK_ROW_LENGTH, 0)

        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo)
        GLES30.glViewport(0, 0, w, h)
        GLES30.glUseProgram(prog.id)
        for (i in 0 until planes) GLES30.glUniform1i(prog.loc("uTex$i"), i)
        if (isYuv(layout)) setColorUniforms(prog, jpeg, h)
        drawQuad()
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)

        frameWidth = w
        frameHeight = h
        return true
    }

    /** Matriz YUV -> RGB (BT.601 / BT.709, rango completo o limitado). */
    private fun setColorUniforms(prog: GlProgram, jpeg: Boolean, height: Int) {
        val full = when (colorRange) {
            1 -> true
            2 -> false
            else -> jpeg  // JPEG (JFIF) usa rango completo; el video sin comprimir, limitado
        }
        val bt709 = when (colorMatrix) {
            1 -> false
            2 -> true
            else -> !jpeg && height >= 720
        }
        val kr = if (bt709) 0.2126f else 0.299f
        val kb = if (bt709) 0.0722f else 0.114f
        val kg = 1f - kr - kb
        val ys = if (full) 1f else 255f / 219f
        val cs = if (full) 1f else 255f / 224f
        // Columnas: aporte de Y, de U y de V a (R, G, B)
        val m = floatArrayOf(
            ys, ys, ys,
            0f, -2f * kb * (1f - kb) / kg * cs, 2f * (1f - kb) * cs,
            2f * (1f - kr) * cs, -2f * kr * (1f - kr) / kg * cs, 0f,
        )
        GLES30.glUniformMatrix3fv(prog.loc("uYuv"), 1, false, m, 0)
        GLES30.glUniform3f(prog.loc("uOffset"), if (full) 0f else 16f / 255f, 128f / 255f, 128f / 255f)
    }

    // ---------------------------------------------------------------------
    // Salidas: pantalla, codificador y captura de imagen
    // ---------------------------------------------------------------------

    private fun drawFrame(targetW: Int, targetH: Int, rect: FloatArray) {
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        drawTexture(if (hasFrame) fboTex else 0, fboW, fboH, targetW, targetH, rect)
    }

    /** Dibuja un cuadro completo en el framebuffer actual (pantalla, codificador o vista). */
    private fun drawTexture(tex: Int, texW: Int, texH: Int, targetW: Int, targetH: Int, rect: FloatArray) {
        GLES30.glViewport(0, 0, targetW, targetH)
        GLES30.glClearColor(0f, 0f, 0f, 1f)
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT)
        if (tex == 0) return
        val p = display ?: return
        GLES30.glUseProgram(p.id)
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex)
        GLES30.glUniform1i(p.loc("uTex0"), 0)
        GLES30.glUniform4f(p.loc("uRect"), rect[0], rect[1], rect[2], rect[3])
        GLES30.glUniform2f(p.loc("uTexSize"), texW.toFloat(), texH.toFloat())
        drawQuad()
    }

    private fun drawWindow() {
        val win = window ?: return
        if (windowW <= 0 || windowH <= 0) return
        useSurface(win)
        val rect = ViewTransform.rect(windowW, windowH, fboW, fboH, scaleMode, zoom, panX, panY)
        drawFrame(windowW, windowH, rect)
        egl!!.swapBuffers(win)
        if (hasFrame) framesDrawn++
    }

    // ---------------------------------------------------------------------
    // Generacion de cuadros
    // ---------------------------------------------------------------------

    private fun frameGenOrNull(): FrameGen? {
        frameGen?.let { return it }
        return try {
            FrameGen(::drawQuad).also { frameGen = it }
        } catch (t: Throwable) {
            failFrameGen(t)
            null
        }
    }

    private fun viewRect() = ViewTransform.rect(windowW, windowH, fboW, fboH, scaleMode, zoom, panX, panY)

    /**
     * Las vistas guardadas siguen el tamano de la pantalla y el zoom. Si cambiaron, las viejas
     * ya no sirven (queda solo el cuadro mas nuevo) y devuelve true.
     */
    private fun syncViews(g: FrameGen, rect: FloatArray): Boolean {
        if (g.viewW == windowW && g.viewH == windowH && rect.contentEquals(lastViewRect)) return false
        g.ensureViews(windowW, windowH)
        g.keepNewest()
        lastViewRect = rect
        return true
    }

    /** Dibuja el cuadro completo actual, reducido, en la vista del cuadro mas nuevo. */
    private fun renderNewestView(g: FrameGen, rect: FloatArray) {
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, g.newestViewFbo())
        drawTexture(fboTex, fboW, fboH, windowW, windowH, rect)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
    }

    /** Llego un cuadro real: se guarda (piramide, movimiento desde el anterior y vista). */
    private fun prepareFrameGen(continuous: Boolean, ptsNs: Long) {
        val g = frameGenOrNull() ?: return
        try {
            if (window == null || windowW <= 0 || windowH <= 0) {
                g.clear()
                return
            }
            g.ensure(fboW, fboH)
            val rect = viewRect()
            // Vistas nuevas: la del cuadro anterior se perdio, se empieza de cero
            if (syncViews(g, rect)) g.clear()
            g.push(fboTex, ptsNs, continuous)
            renderNewestView(g, rect)
        } catch (t: Throwable) {
            failFrameGen(t)
        }
    }

    private fun drawWindowGenerated() {
        val win = window ?: return
        val g = frameGen ?: return
        try {
            useSurface(win)
            val rect = viewRect()
            if (syncViews(g, rect) && g.count > 0) renderNewestView(g, rect)
            if (g.count == 0) {
                drawFrame(windowW, windowH, rect)
            } else {
                val n = g.ptsList(ptsBuf)
                val pick = FramePacer.pick(ptsBuf, n, pacer.shownTime(System.nanoTime()))
                g.drawInterpolated(pick.pos, pick.t, rect, windowW, windowH)
            }
        } catch (t: Throwable) {
            failFrameGen(t)
            return
        }
        egl!!.swapBuffers(win)
        framesDrawn++
    }

    /** Si la pantalla no frena el dibujo (sin vsync) se espera un refresco. */
    private fun pace() {
        val now = System.nanoTime()
        val period = (1e9 / displayHz.coerceIn(30f, 240f)).toLong()
        val since = now - lastSwapNs
        if (lastSwapNs != 0L && since in 0 until period / 2) LockSupport.parkNanos(period - since)
        lastSwapNs = System.nanoTime()
    }

    private fun releaseFrameGen() {
        try {
            frameGen?.release()
        } catch (t: Throwable) {
            Log.w(TAG, "releaseFrameGen", t)
        }
        frameGen = null
        frameGenActive = false
        lastViewRect = null
    }

    private fun failFrameGen(t: Throwable) {
        Log.e(TAG, "generacion de cuadros", t)
        frameGenEnabled = false
        releaseFrameGen()
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        callbacks.onFrameGenFailed("La generación de cuadros no funciona en este equipo: ${t.message ?: t}")
    }

    private fun encodeFrame(ptsNs: Long) {
        val enc = encoder ?: return
        if (enc.lastPtsNs != Long.MIN_VALUE) {
            if (ptsNs <= enc.lastPtsNs) return
            if (ptsNs - enc.lastPtsNs < enc.minIntervalNs) return
        }
        useSurface(enc.surface)
        val rect = ViewTransform.rect(enc.width, enc.height, fboW, fboH, ViewTransform.SCALE_FIT, 1f, 0f, 0f)
        drawFrame(enc.width, enc.height, rect)
        egl!!.setPresentationTime(enc.surface, ptsNs)
        egl!!.swapBuffers(enc.surface)
        enc.lastPtsNs = ptsNs
        framesEncoded++
    }

    private fun takeScreenshot() {
        screenshotRequested = false
        try {
            val pixels = ByteBuffer.allocateDirect(fboW * fboH * 4).order(ByteOrder.nativeOrder())
            useSurface(window ?: pbuffer!!)
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo)
            GLES30.glPixelStorei(GLES30.GL_PACK_ALIGNMENT, 1)
            GLES30.glReadPixels(0, 0, fboW, fboH, GLES30.GL_RGBA, GLES30.GL_UNSIGNED_BYTE, pixels)
            GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
            pixels.position(0)
            callbacks.onScreenshot(pixels, fboW, fboH)
        } catch (oom: OutOfMemoryError) {
            callbacks.onRendererError("Sin memoria para la captura de pantalla")
        }
    }

    private fun cleanup() {
        val e = egl ?: return
        try {
            pbuffer?.let { useSurface(it) }
            val ids = IntArray(1)
            for (i in 0 until 3) if (planeTex[i] != 0) GLES30.glDeleteTextures(1, planeTex, i)
            frameGen?.release()
            frameGen = null
            if (fbo != 0) { ids[0] = fbo; GLES30.glDeleteFramebuffers(1, ids, 0) }
            if (fboTex != 0) { ids[0] = fboTex; GLES30.glDeleteTextures(1, ids, 0) }
            if (quadVbo != 0) { ids[0] = quadVbo; GLES30.glDeleteBuffers(1, ids, 0) }
            programs.values.forEach { GLES30.glDeleteProgram(it.id) }
            display?.let { GLES30.glDeleteProgram(it.id) }
        } catch (t: Throwable) {
            Log.w(TAG, "cleanup", t)
        }
        encoder?.let { e.releaseSurface(it.surface) }
        window?.let { e.releaseSurface(it) }
        pbuffer?.let { e.releaseSurface(it) }
        encoder = null
        window = null
        pbuffer = null
        e.release()
        egl = null
    }

    companion object {
        private const val TAG = "GlRenderer"

        // Mismos valores que cap::Layout en frame_pipeline.h
        const val LAYOUT_YUV_PLANAR = 1
        const val LAYOUT_GRAY = 2
        const val LAYOUT_YUYV = 3
        const val LAYOUT_UYVY = 4
        const val LAYOUT_NV12 = 5
        const val LAYOUT_NV21 = 6
        const val LAYOUT_RGB24 = 7
        const val LAYOUT_BGR24 = 8
        const val LAYOUT_RGBA = 9

        // Conversion: dibuja un cuadrado que cubre la textura de salida.
        // La fila 0 de las texturas (arriba de la imagen) cae en la fila 0 del FBO.
        private const val VS_CONVERT = """#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
}
"""

        private const val FS_YUV_HEADER = """#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 fragColor;
uniform mat3 uYuv;
uniform vec3 uOffset;
vec4 yuvToRgb(vec3 yuv) {
    return vec4(clamp(uYuv * (yuv - uOffset), 0.0, 1.0), 1.0);
}
"""

        private const val FS_PLANAR = FS_YUV_HEADER + """
uniform sampler2D uTex0;
uniform sampler2D uTex1;
uniform sampler2D uTex2;
void main() {
    fragColor = yuvToRgb(vec3(texture(uTex0, vUv).r, texture(uTex1, vUv).r, texture(uTex2, vUv).r));
}
"""

        private const val FS_GRAY = FS_YUV_HEADER + """
uniform sampler2D uTex0;
void main() {
    fragColor = yuvToRgb(vec3(texture(uTex0, vUv).r, uOffset.y, uOffset.z));
}
"""

        private const val FS_NV12 = FS_YUV_HEADER + """
uniform sampler2D uTex0;
uniform sampler2D uTex1;
void main() {
    vec2 c = texture(uTex1, vUv).rg;
    fragColor = yuvToRgb(vec3(texture(uTex0, vUv).r, c.x, c.y));
}
"""

        // YUY2 / UYVY: cada texel RGBA guarda 2 pixeles que comparten color.
        private const val FS_PACKED_422 = FS_YUV_HEADER + """
#define UYVY 0
uniform sampler2D uTex0;
void main() {
    ivec2 size = textureSize(uTex0, 0);
    ivec2 p = ivec2(gl_FragCoord.xy);
    int tx = p.x >> 1;
    vec4 t = texelFetch(uTex0, ivec2(tx, p.y), 0);
    vec4 n = texelFetch(uTex0, ivec2(min(tx + 1, size.x - 1), p.y), 0);
    bool odd = (p.x & 1) == 1;
#if UYVY
    float y = odd ? t.a : t.g;
    vec2 c = vec2(t.r, t.b);
    vec2 cn = vec2(n.r, n.b);
#else
    float y = odd ? t.b : t.r;
    vec2 c = vec2(t.g, t.a);
    vec2 cn = vec2(n.g, n.a);
#endif
    if (odd) c = mix(c, cn, 0.5);
    fragColor = yuvToRgb(vec3(y, c));
}
"""

        private const val FS_RGB = """#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex0;
void main() {
    fragColor = vec4(texture(uTex0, vUv).rgb, 1.0);
}
"""

        // Pantalla / codificador. Arriba de la imagen = arriba de la superficie.
        private const val VS_DISPLAY = """#version 300 es
layout(location = 0) in vec2 aPos;
uniform vec4 uRect;
out vec2 vUv;
void main() {
    vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
    gl_Position = vec4(aPos * uRect.zw + uRect.xy, 0.0, 1.0);
}
"""

        // Reduccion de calidad: si cada pixel de la pantalla cubre varios pixeles del
        // video (4K en una pantalla 1080p), promedia 9 muestras sobre esa zona en vez de
        // tomar una sola (evita el parpadeo y los dientes de sierra).
        private const val FS_DISPLAY = """#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uTex0;
uniform vec2 uTexSize;
void main() {
    vec2 fp = fwidth(vUv) * uTexSize;
    if (max(fp.x, fp.y) <= 1.05) {
        fragColor = texture(uTex0, vUv);
        return;
    }
    vec2 st = fp / (3.0 * uTexSize);
    vec4 c = vec4(0.0);
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            c += texture(uTex0, vUv + vec2(float(i), float(j)) * st);
        }
    }
    fragColor = c / 9.0;
}
"""
    }
}
