package com.gaby.capturadora

import android.opengl.GLES30

/**
 * Generacion de cuadros: muestra mas cuadros por segundo de los que entrega la capturadora
 * (por ejemplo 60 -> 120 fps en una pantalla de 120 Hz, o 30 -> 120) inventando los
 * cuadros intermedios a partir del movimiento de la imagen. Todo en la GPU.
 *
 * Por cada cuadro real ([push]):
 *  1. Piramide de luminancia: el cuadro se reduce a ~480 px de ancho y luego a la mitad
 *     tres veces (480, 240, 120, 60 px).
 *  2. Movimiento respecto del cuadro anterior: en el nivel mas chico se prueban todos los
 *     desplazamientos de hasta ±6 texeles (±48 px en el nivel de 480, ±384 px en 4K) y en
 *     cada nivel siguiente se afina el resultado (vecinos, ±1 texel y, al final, ±½ y ±¼).
 *     La busqueda es "simetrica": compara el cuadro anterior en p - v/2 con el nuevo en
 *     p + v/2, asi el vector queda ubicado en el instante intermedio y no quedan huecos.
 *  3. Vista: el llamador reduce el cuadro una sola vez al tamano de la pantalla.
 *
 * Se guardan los ultimos [RING] cuadros (vista + movimiento desde el anterior): asi siempre
 * hay un par que rodea el instante que toca mostrar aunque los cuadros lleguen desparejos.
 *
 * Por cada refresco de pantalla ([drawInterpolated]) se mezclan las dos vistas del par
 * desplazadas segun el movimiento (anterior en q - t*v, nuevo en q + (1-t)*v). Si no
 * coinciden (algo aparece o desaparece detras de otro objeto) se usa el cuadro mas cercano.
 *
 * Solo se usa en el hilo de OpenGL.
 */
internal class FrameGen(private val drawQuad: () -> Unit) {

    /** Un nivel de la piramide: luminancia de cada cuadro guardado y texturas de trabajo. */
    private class Level(val w: Int, val h: Int) {
        val luma = IntArray(RING)   // R8
        val lumaFbo = IntArray(RING)
        var motion = 0              // RGBA16I: movimiento (1/16 de texel de este nivel) y costo
        var motionFbo = 0
        var temp = 0                // RGBA16I: para suavizar en dos pasadas
        var tempFbo = 0
    }

    /** Un cuadro real guardado. */
    private class Entry {
        var ptsNs = 0L
        var view = 0                // RGBA8 del tamano de la pantalla
        var viewFbo = 0
        var motion = 0              // RGBA16I (nivel 0): movimiento desde el cuadro anterior
        var motionFbo = 0
        var global = 0              // RGBA16I 1x1: costo promedio (cambio de escena)
        var globalFbo = 0
        var hasMotion = false
    }

    private val progLuma0 = GlProgram(VS_QUAD, FS_LUMA0)
    private val progDown = GlProgram(VS_QUAD, FS_DOWN)
    private val progSearch = GlProgram(VS_QUAD, FS_SEARCH)
    private val progRefine = GlProgram(VS_QUAD, FS_REFINE)
    private val progSmooth = GlProgram(VS_QUAD, FS_SMOOTH)
    private val progGlobal = GlProgram(VS_QUAD, FS_GLOBAL)
    private val progInterp = GlProgram(VS_QUAD, FS_INTERP)

    private var levels: List<Level> = emptyList()
    private var srcW = 0
    private var srcH = 0

    private val entries = Array(RING) { Entry() }
    /** Indice del cuadro mas nuevo. */
    private var head = RING - 1
    /** Cuadros guardados (el mas viejo esta en head - count + 1). */
    var count = 0
        private set

    var viewW = 0
        private set
    var viewH = 0
        private set

    /** Tamano del nivel 0 (donde se mide el movimiento final). */
    val motionWidth get() = levels.firstOrNull()?.w ?: 0
    val motionHeight get() = levels.firstOrNull()?.h ?: 0

    // ---------------------------------------------------------------------

    /** Prepara las texturas para cuadros de w x h. Si cambia el tamano se empieza de cero. */
    fun ensure(w: Int, h: Int) {
        if (w == srcW && h == srcH && levels.isNotEmpty()) return
        releaseLevels()
        srcW = w
        srcH = h
        levels = levelSizes(w, h).map { (lw, lh) ->
            Level(lw, lh).apply {
                for (s in 0 until RING) {
                    luma[s] = newTexture(lw, lh, GLES30.GL_R8, GLES30.GL_LINEAR)
                    lumaFbo[s] = newFbo(luma[s])
                }
                motion = newTexture(lw, lh, GLES30.GL_RGBA16I, GLES30.GL_NEAREST)
                motionFbo = newFbo(motion)
                temp = newTexture(lw, lh, GLES30.GL_RGBA16I, GLES30.GL_NEAREST)
                tempFbo = newFbo(temp)
            }
        }
        val l0 = levels[0]
        for (e in entries) {
            e.motion = newTexture(l0.w, l0.h, GLES30.GL_RGBA16I, GLES30.GL_NEAREST)
            e.motionFbo = newFbo(e.motion)
            e.global = newTexture(1, 1, GLES30.GL_RGBA16I, GLES30.GL_NEAREST)
            e.globalFbo = newFbo(e.global)
        }
        clear()
    }

    /**
     * Vistas del tamano de la pantalla. Si cambia el tamano queda solo el cuadro mas nuevo,
     * y el llamador tiene que volver a dibujar su vista.
     */
    fun ensureViews(w: Int, h: Int) {
        if (w == viewW && h == viewH && entries[0].view != 0) return
        val had = count
        releaseViews()
        viewW = w
        viewH = h
        for (e in entries) {
            e.view = newTexture(w, h, GLES30.GL_RGBA8, GLES30.GL_LINEAR)
            e.viewFbo = newFbo(e.view)
        }
        count = minOf(had, 1)
    }

    /** Indice (en el anillo) del cuadro en la posicion pos: 0 = el mas viejo. */
    fun indexAt(pos: Int) = Math.floorMod(head - (count - 1) + pos, RING)

    /** pts del cuadro en la posicion pos (0 = el mas viejo). */
    fun ptsAt(pos: Int) = entries[indexAt(pos)].ptsNs

    /** Copia los pts guardados (del mas viejo al mas nuevo) y devuelve cuantos son. */
    fun ptsList(out: LongArray): Int {
        for (i in 0 until count) out[i] = ptsAt(i)
        return count
    }

    /** Framebuffer de la vista del cuadro mas nuevo: el llamador dibuja ahi el cuadro reducido. */
    fun newestViewFbo() = entries[head].viewFbo

    /**
     * Guarda un cuadro nuevo (textura srcTex del tamano de [ensure]) tomado en ptsNs. Si
     * continuous, mide el movimiento desde el cuadro anterior; si no, olvida los anteriores.
     * Despues hay que dibujar su vista en [newestViewFbo].
     */
    fun push(srcTex: Int, ptsNs: Long, continuous: Boolean) {
        val prev = head
        val havePrev = continuous && count > 0
        head = (head + 1) % RING
        count = if (havePrev) minOf(count + 1, RING) else 1
        val e = entries[head]
        e.ptsNs = ptsNs
        e.hasMotion = false
        buildPyramid(head, srcTex)
        if (havePrev) estimate(prev, head)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
    }

    /** Queda solo el cuadro mas nuevo (por ejemplo al cambiar el zoom: las vistas viejas no sirven). */
    fun keepNewest() {
        if (count > 1) count = 1
        entries[head].hasMotion = false
    }

    /** Olvida todos los cuadros guardados (otro video, corte, vistas nuevas). */
    fun clear() {
        count = 0
        for (e in entries) e.hasMotion = false
    }

    /** Piramide de luminancia del cuadro en srcTex, guardada en la ranura slot. */
    private fun buildPyramid(slot: Int, srcTex: Int) {
        val l0 = levels[0]
        begin(l0.lumaFbo[slot], l0.w, l0.h, progLuma0)
        bindTexture(0, srcTex, progLuma0, "uSrc")
        GLES30.glUniform2f(progLuma0.loc("uStep"), 0.25f / l0.w, 0.25f / l0.h)
        drawQuad()
        for (k in 1 until levels.size) {
            val src = levels[k - 1]
            val dst = levels[k]
            begin(dst.lumaFbo[slot], dst.w, dst.h, progDown)
            bindTexture(0, src.luma[slot], progDown, "uSrc")
            GLES30.glUniform2f(progDown.loc("uSrcTexel"), 1f / src.w, 1f / src.h)
            drawQuad()
        }
    }

    /** Movimiento entre el cuadro de la ranura prev y el de cur (se guarda en cur). */
    private fun estimate(prev: Int, cur: Int) {
        val last = entries[prev]
        val out = entries[cur]
        val n = levels.size
        // Nivel mas chico: busqueda completa (+ el movimiento del par anterior como candidato)
        val top = levels[n - 1]
        begin(top.motionFbo, top.w, top.h, progSearch)
        bindTexture(0, top.luma[prev], progSearch, "uA")
        bindTexture(1, top.luma[cur], progSearch, "uB")
        bindTexture(2, last.motion, progSearch, "uLast")
        GLES30.glUniform2f(progSearch.loc("uTexel"), 1f / top.w, 1f / top.h)
        GLES30.glUniform1i(progSearch.loc("uHasLast"), if (last.hasMotion) 1 else 0)
        GLES30.glUniform2f(
            progSearch.loc("uLastScale"),
            top.w.toFloat() / levels[0].w / 16f,
            top.h.toFloat() / levels[0].h / 16f,
        )
        drawQuad()
        smooth(top, prev, cur, top.motion, top.motionFbo)
        // Niveles siguientes: afinar
        for (k in n - 2 downTo 0) {
            val lv = levels[k]
            val coarse = levels[k + 1]
            val tex = if (k == 0) out.motion else lv.motion
            val fbo = if (k == 0) out.motionFbo else lv.motionFbo
            begin(fbo, lv.w, lv.h, progRefine)
            bindTexture(0, lv.luma[prev], progRefine, "uA")
            bindTexture(1, lv.luma[cur], progRefine, "uB")
            bindTexture(2, coarse.motion, progRefine, "uCoarse")
            GLES30.glUniform2f(progRefine.loc("uTexel"), 1f / lv.w, 1f / lv.h)
            GLES30.glUniform1i(progRefine.loc("uSubpixel"), if (k == 0) 1 else 0)
            drawQuad()
            smooth(lv, prev, cur, tex, fbo)
        }
        begin(out.globalFbo, 1, 1, progGlobal)
        bindTexture(0, out.motion, progGlobal, "uMotion")
        drawQuad()
        out.hasMotion = true
    }

    /**
     * Propagacion: cada texel compara su vector con los de sus 8 vecinos y su mediana; en
     * zonas lisas (donde cualquier vector "sirve") gana el de los vecinos. Dos pasadas,
     * el resultado vuelve a (tex, fbo).
     */
    private fun smooth(lv: Level, prev: Int, cur: Int, tex: Int, fbo: Int) {
        val p = progSmooth
        for (i in 0 until SMOOTH_PASSES) {
            val src = if (i % 2 == 0) tex else lv.temp
            val dst = if (i % 2 == 0) lv.tempFbo else fbo
            begin(dst, lv.w, lv.h, p)
            bindTexture(0, lv.luma[prev], p, "uA")
            bindTexture(1, lv.luma[cur], p, "uB")
            bindTexture(2, src, p, "uMotion")
            GLES30.glUniform2f(p.loc("uTexel"), 1f / lv.w, 1f / lv.h)
            drawQuad()
        }
    }

    /**
     * Dibuja en el framebuffer actual (la pantalla, w x h) el instante t (0..1) entre los
     * cuadros de las posiciones pos - 1 y pos. rect: el de ViewTransform.rect().
     */
    fun drawInterpolated(pos: Int, t: Float, rect: FloatArray, w: Int, h: Int) {
        if (count == 0) return
        val p = pos.coerceIn(0, count - 1)
        val cur = entries[indexAt(p)]
        val prev = if (p > 0) entries[indexAt(p - 1)] else cur
        val ok = p > 0 && cur.hasMotion && levels.isNotEmpty()
        val prog = progInterp
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        GLES30.glViewport(0, 0, w, h)
        GLES30.glUseProgram(prog.id)
        bindTexture(0, prev.view, prog, "uPrev")
        bindTexture(1, cur.view, prog, "uCurr")
        bindTexture(2, cur.motion, prog, "uMotion")
        bindTexture(3, cur.global, prog, "uGlobal")
        val l0 = levels.firstOrNull()
        if (l0 != null) {
            GLES30.glUniform2f(prog.loc("uMotionToUv"), 1f / (16f * l0.w), 1f / (16f * l0.h))
        } else {
            GLES30.glUniform2f(prog.loc("uMotionToUv"), 0f, 0f)
        }
        GLES30.glUniform4f(prog.loc("uRect"), rect[0], rect[1], rect[2], rect[3])
        val img = imageRect(rect, w, h)
        GLES30.glUniform4f(prog.loc("uImg"), img[0], img[1], img[2], img[3])
        GLES30.glUniform1f(prog.loc("uT"), if (ok) t.coerceIn(0f, 1f) else 1f)
        drawQuad()
    }

    fun release() {
        releaseLevels()
        releaseViews()
        for (p in listOf(progLuma0, progDown, progSearch, progRefine, progSmooth, progGlobal, progInterp)) GLES30.glDeleteProgram(p.id)
    }

    // ---------------------------------------------------------------------

    private fun begin(fbo: Int, w: Int, h: Int, prog: GlProgram) {
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, fbo)
        GLES30.glViewport(0, 0, w, h)
        GLES30.glUseProgram(prog.id)
    }

    private fun bindTexture(unit: Int, tex: Int, prog: GlProgram, name: String) {
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0 + unit)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex)
        GLES30.glUniform1i(prog.loc(name), unit)
    }

    private fun newTexture(w: Int, h: Int, internal: Int, filter: Int): Int {
        val ids = IntArray(1)
        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glGenTextures(1, ids, 0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, ids[0])
        GLES30.glTexStorage2D(GLES30.GL_TEXTURE_2D, 1, internal, w, h)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, filter)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, filter)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        return ids[0]
    }

    private fun newFbo(tex: Int): Int {
        val ids = IntArray(1)
        GLES30.glGenFramebuffers(1, ids, 0)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, ids[0])
        GLES30.glFramebufferTexture2D(GLES30.GL_FRAMEBUFFER, GLES30.GL_COLOR_ATTACHMENT0, GLES30.GL_TEXTURE_2D, tex, 0)
        val status = GLES30.glCheckFramebufferStatus(GLES30.GL_FRAMEBUFFER)
        GLES30.glBindFramebuffer(GLES30.GL_FRAMEBUFFER, 0)
        check(status == GLES30.GL_FRAMEBUFFER_COMPLETE) { "FBO de generación de cuadros incompleto: 0x" + Integer.toHexString(status) }
        return ids[0]
    }

    private fun deleteTex(tex: Int) {
        if (tex != 0) GLES30.glDeleteTextures(1, intArrayOf(tex), 0)
    }

    private fun deleteFbo(fbo: Int) {
        if (fbo != 0) GLES30.glDeleteFramebuffers(1, intArrayOf(fbo), 0)
    }

    private fun releaseLevels() {
        for (l in levels) {
            for (s in 0 until RING) {
                deleteFbo(l.lumaFbo[s])
                deleteTex(l.luma[s])
            }
            deleteFbo(l.motionFbo)
            deleteTex(l.motion)
            deleteFbo(l.tempFbo)
            deleteTex(l.temp)
        }
        levels = emptyList()
        for (e in entries) {
            deleteFbo(e.motionFbo)
            deleteTex(e.motion)
            deleteFbo(e.globalFbo)
            deleteTex(e.global)
            e.motionFbo = 0
            e.motion = 0
            e.globalFbo = 0
            e.global = 0
        }
        srcW = 0
        srcH = 0
        clear()
    }

    private fun releaseViews() {
        for (e in entries) {
            deleteFbo(e.viewFbo)
            deleteTex(e.view)
            e.viewFbo = 0
            e.view = 0
        }
        viewW = 0
        viewH = 0
        clear()
    }

    companion object {
        /** Cuadros reales guardados: cubren 3 intervalos de la capturadora (50 ms a 60 fps). */
        const val RING = 4

        /** Ancho del nivel 0 de la piramide (donde se mide el movimiento final). */
        const val MOTION_WIDTH = 480
        const val LEVELS = 4

        /** Pasadas de propagacion por nivel (par: el resultado vuelve a su textura). */
        const val SMOOTH_PASSES = 2

        /** Tamanos de los niveles de la piramide para un cuadro de w x h. */
        fun levelSizes(w: Int, h: Int): List<Pair<Int, Int>> {
            val w0 = minOf(MOTION_WIDTH, maxOf(1, w))
            val h0 = maxOf(1, Math.round(w0.toDouble() * h / maxOf(1, w)).toInt())
            val out = ArrayList<Pair<Int, Int>>()
            var lw = w0
            var lh = h0
            for (k in 0 until LEVELS) {
                out.add(lw to lh)
                if (lw < 16 || lh < 16) break
                lw = (lw + 1) / 2
                lh = (lh + 1) / 2
            }
            return out
        }

        /** Zona de la imagen dentro de la pantalla, en uv de la pantalla (y hacia arriba). */
        fun imageRect(rect: FloatArray, w: Int, h: Int): FloatArray {
            val hx = 0.5f / maxOf(1, w)
            val hy = 0.5f / maxOf(1, h)
            return floatArrayOf(
                ((rect[0] - rect[2] + 1f) / 2f).coerceIn(0f, 1f) + hx,
                ((rect[1] - rect[3] + 1f) / 2f).coerceIn(0f, 1f) + hy,
                ((rect[0] + rect[2] + 1f) / 2f).coerceIn(0f, 1f) - hx,
                ((rect[1] + rect[3] + 1f) / 2f).coerceIn(0f, 1f) - hy,
            )
        }

        // Todas las pasadas dibujan un cuadrado que cubre la textura de salida;
        // la fila 0 de cada textura es la de arriba de la imagen.
        const val VS_QUAD = """#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.0, 1.0);
}
"""

        // Cuadro completo (p. ej. 3840x2160) -> luminancia de ~480 px: promedia 4x4 muestras
        // bilineales que cubren toda la zona de cada texel de salida.
        const val FS_LUMA0 = """#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uStep;
void main() {
    float s = 0.0;
    for (int j = 0; j < 4; j++) {
        for (int i = 0; i < 4; i++) {
            vec2 o = (vec2(float(i), float(j)) - 1.5) * uStep;
            s += dot(texture(uSrc, vUv + o).rgb, vec3(0.299, 0.587, 0.114));
        }
    }
    fragColor = vec4(s / 16.0, 0.0, 0.0, 1.0);
}
"""

        // Mitad de tamano con un filtro 4x4 (suaviza: la busqueda es mas estable).
        const val FS_DOWN = """#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uSrc;
uniform vec2 uSrcTexel;
void main() {
    float s = texture(uSrc, vUv + vec2(-1.0, -1.0) * uSrcTexel).r
            + texture(uSrc, vUv + vec2(1.0, -1.0) * uSrcTexel).r
            + texture(uSrc, vUv + vec2(-1.0, 1.0) * uSrcTexel).r
            + texture(uSrc, vUv + vec2(1.0, 1.0) * uSrcTexel).r;
    fragColor = vec4(s * 0.25, 0.0, 0.0, 1.0);
}
"""

        // Costo de un vector v (en texeles del nivel) para el texel actual: diferencia de una
        // zona de 3x3 entre el cuadro anterior en p - v/2 y el nuevo en p + v/2, mas una
        // pequena penalizacion por alejarse de la prediccion (evita vectores al azar en
        // zonas lisas).
        const val ME_COMMON = """#version 300 es
precision highp float;
precision highp int;
precision highp isampler2D;
in vec2 vUv;
layout(location = 0) out ivec4 outMotion;
uniform sampler2D uA;
uniform sampler2D uB;
uniform vec2 uTexel;

float patchCost(vec2 v) {
    vec2 a = vUv - 0.5 * v * uTexel;
    vec2 b = vUv + 0.5 * v * uTexel;
    float c = 0.0;
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            vec2 o = vec2(float(i), float(j)) * uTexel;
            c += abs(texture(uA, a + o).r - texture(uB, b + o).r);
        }
    }
    return c;
}

// Vector en 1/16 de texel y costo (que tan bien coincide) en milesimas
ivec4 packMotion(vec2 v, float cost) {
    return ivec4(ivec2(round(clamp(v, -2000.0, 2000.0) * 16.0)), int(min(cost, 30.0) * 1000.0), 0);
}
"""

        // Nivel mas chico: prueba todos los vectores de hasta ±6 texeles, el del par anterior
        // y afina a ±½ texel.
        const val FS_SEARCH = ME_COMMON + """
#define RANGE 6
#define LAMBDA 0.015
uniform isampler2D uLast;
uniform int uHasLast;
uniform vec2 uLastScale;

void main() {
    vec2 best = vec2(0.0);
    float bc = patchCost(best);
    for (int y = -RANGE; y <= RANGE; y++) {
        for (int x = -RANGE; x <= RANGE; x++) {
            vec2 v = vec2(float(x), float(y));
            float c = patchCost(v) + LAMBDA * length(v);
            if (c < bc) {
                bc = c;
                best = v;
            }
        }
    }
    if (uHasLast != 0) {
        ivec2 sz = textureSize(uLast, 0);
        ivec2 p = clamp(ivec2(vUv * vec2(sz)), ivec2(0), sz - 1);
        vec2 v = vec2(texelFetch(uLast, p, 0).xy) * uLastScale;
        float c = patchCost(v) + LAMBDA * length(v);
        if (c < bc) {
            bc = c;
            best = v;
        }
    }
    vec2 center = best;
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            vec2 v = center + 0.5 * vec2(float(x), float(y));
            float c = patchCost(v) + LAMBDA * length(v);
            if (c < bc) {
                bc = c;
                best = v;
            }
        }
    }
    outMotion = packMotion(best, bc);
}
"""

        // Niveles siguientes: el vector del nivel de arriba (x2), los de sus vecinos (corrigen
        // los bordes de los objetos) y cero; luego ±1 texel y, en el ultimo nivel, ±½ y ±¼.
        const val FS_REFINE = ME_COMMON + """
#define LAMBDA 0.004
uniform isampler2D uCoarse;
uniform int uSubpixel;

vec2 coarseAt(ivec2 p) {
    ivec2 sz = textureSize(uCoarse, 0);
    return vec2(texelFetch(uCoarse, clamp(p, ivec2(0), sz - 1), 0).xy) * (2.0 / 16.0);
}

void main() {
    ivec2 cp = ivec2(gl_FragCoord.xy) / 2;
    vec2 pred = coarseAt(cp);
    vec2 best = pred;
    float bc = patchCost(pred);
    vec2 cands[5];
    cands[0] = coarseAt(cp + ivec2(1, 0));
    cands[1] = coarseAt(cp - ivec2(1, 0));
    cands[2] = coarseAt(cp + ivec2(0, 1));
    cands[3] = coarseAt(cp - ivec2(0, 1));
    cands[4] = vec2(0.0);
    for (int i = 0; i < 5; i++) {
        float c = patchCost(cands[i]) + LAMBDA * length(cands[i] - pred);
        if (c < bc) {
            bc = c;
            best = cands[i];
        }
    }
    float stepSize = 1.0;
    int steps = uSubpixel != 0 ? 3 : 1;
    for (int s = 0; s < 3; s++) {
        if (s >= steps) break;
        vec2 center = best;
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                if (x == 0 && y == 0) continue;
                vec2 v = center + stepSize * vec2(float(x), float(y));
                float c = patchCost(v) + LAMBDA * length(v - pred);
                if (c < bc) {
                    bc = c;
                    best = v;
                }
            }
        }
        stepSize *= 0.5;
    }
    outMotion = packMotion(best, bc);
}
"""

        // Propagacion: candidato = la mediana vectorial de los 3x3 vecinos y cada uno de ellos.
        // La penalizacion por alejarse de la mediana hace que en zonas lisas gane el vector
        // de alrededor; en zonas con detalle manda la imagen.
        const val FS_SMOOTH = ME_COMMON + """
#define LAMBDA_S 0.03
uniform isampler2D uMotion;

void main() {
    ivec2 p = ivec2(gl_FragCoord.xy);
    ivec2 mx = textureSize(uMotion, 0) - 1;
    vec2 v[9];
    int n = 0;
    for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
            v[n] = vec2(texelFetch(uMotion, clamp(p + ivec2(i, j), ivec2(0), mx), 0).xy) / 16.0;
            n++;
        }
    }
    int mi = 4;
    float md = 1e9;
    for (int a = 0; a < 9; a++) {
        float d = 0.0;
        for (int b = 0; b < 9; b++) d += length(v[a] - v[b]);
        if (d < md) {
            md = d;
            mi = a;
        }
    }
    vec2 prior = v[mi];
    vec2 best = prior;
    float bc = patchCost(prior);
    for (int a = 0; a < 9; a++) {
        float c = patchCost(v[a]) + LAMBDA_S * length(v[a] - prior);
        if (c < bc) {
            bc = c;
            best = v[a];
        }
    }
    outMotion = packMotion(best, bc);
}
"""

        // Costo promedio de 32x18 puntos de todo el cuadro, en un texel.
        const val FS_GLOBAL = """#version 300 es
precision highp float;
precision highp int;
precision highp isampler2D;
layout(location = 0) out ivec4 outCost;
uniform isampler2D uMotion;
void main() {
    ivec2 sz = textureSize(uMotion, 0);
    float s = 0.0;
    for (int j = 0; j < 18; j++) {
        for (int i = 0; i < 32; i++) {
            ivec2 p = ivec2((vec2(float(i), float(j)) + 0.5) / vec2(32.0, 18.0) * vec2(sz));
            s += float(texelFetch(uMotion, p, 0).z);
        }
    }
    outCost = ivec4(int(s / 576.0), 0, 0, 0);
}
"""

        // Cuadro intermedio en la pantalla. vUv: uv de la pantalla (y hacia arriba).
        // uRect como en la vista normal; el movimiento esta en uv del video (y hacia abajo).
        const val FS_INTERP = """#version 300 es
precision highp float;
precision highp int;
precision highp isampler2D;
in vec2 vUv;
out vec4 fragColor;
uniform sampler2D uPrev;
uniform sampler2D uCurr;
uniform isampler2D uMotion;
uniform isampler2D uGlobal;
uniform vec2 uMotionToUv;
uniform vec4 uRect;
uniform vec4 uImg;
uniform float uT;
// Costo de una zona (y promedio de todo el cuadro) a partir del cual no se interpola
#define BAD_LO 0.25
#define BAD_HI 0.5
#define CUT_LO 0.10
#define CUT_HI 0.18

// xy: movimiento en uv del video; z: costo (0 = coincide perfecto)
vec3 motionAt(vec2 src) {
    ivec2 isz = textureSize(uMotion, 0);
    vec2 p = src * vec2(isz) - 0.5;
    vec2 f = fract(p);
    ivec2 i0 = ivec2(floor(p));
    ivec2 mx = isz - 1;
    vec3 a = vec3(texelFetch(uMotion, clamp(i0, ivec2(0), mx), 0).xyz);
    vec3 b = vec3(texelFetch(uMotion, clamp(i0 + ivec2(1, 0), ivec2(0), mx), 0).xyz);
    vec3 c = vec3(texelFetch(uMotion, clamp(i0 + ivec2(0, 1), ivec2(0), mx), 0).xyz);
    vec3 d = vec3(texelFetch(uMotion, clamp(i0 + ivec2(1, 1), ivec2(0), mx), 0).xyz);
    vec3 m = mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    return vec3(m.xy * uMotionToUv, m.z / 1000.0);
}

void main() {
    vec2 q = vUv;
    if (uT >= 1.0 || any(lessThan(q, uImg.xy)) || any(greaterThan(q, uImg.zw))) {
        fragColor = texture(uCurr, q);
        return;
    }
    vec2 ap = (q * 2.0 - 1.0 - uRect.xy) / uRect.zw;
    vec2 src = vec2(ap.x * 0.5 + 0.5, 0.5 - ap.y * 0.5);
    vec3 m = motionAt(src);
    vec2 w = vec2(m.x * uRect.z, -m.y * uRect.w);
    vec3 a = texture(uPrev, clamp(q - uT * w, uImg.xy, uImg.zw)).rgb;
    vec3 b = texture(uCurr, clamp(q + (1.0 - uT) * w, uImg.xy, uImg.zw)).rgb;
    // Pixeles que no coinciden (algo tapado/destapado): el cuadro mas cercano en el tiempo
    float d = dot(abs(a - b), vec3(1.0 / 3.0));
    float k = smoothstep(0.06, 0.22, d);
    vec3 col = mix(a, b, mix(uT, step(0.5, uT), k));
    // Zonas donde el movimiento no se encontro (cambio de escena, destellos): el cuadro
    // mas cercano sin mover, como si no hubiera generacion de cuadros
    float global = float(texelFetch(uGlobal, ivec2(0), 0).x) / 1000.0;
    float bad = max(smoothstep(BAD_LO, BAD_HI, m.z), smoothstep(CUT_LO, CUT_HI, global));
    vec3 near = uT < 0.5 ? texture(uPrev, q).rgb : texture(uCurr, q).rgb;
    fragColor = vec4(mix(col, near, bad), 1.0);
}
"""
    }
}
