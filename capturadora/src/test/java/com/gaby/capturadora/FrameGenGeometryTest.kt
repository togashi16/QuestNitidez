package com.gaby.capturadora

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class FrameGenGeometryTest {

    @Test fun piramideDe4K() {
        assertEquals(
            listOf(480 to 270, 240 to 135, 120 to 68, 60 to 34),
            FrameGen.levelSizes(3840, 2160),
        )
        // El movimiento se mide igual en 1080p y en 4K
        assertEquals(FrameGen.levelSizes(3840, 2160), FrameGen.levelSizes(1920, 1080))
    }

    @Test fun piramideDeCuadrosChicos() {
        assertEquals(listOf(320 to 240, 160 to 120, 80 to 60, 40 to 30), FrameGen.levelSizes(320, 240))
        // Se detiene antes de llegar a niveles demasiado chicos
        assertEquals(listOf(24 to 12), FrameGen.levelSizes(24, 12))
        assertEquals(listOf(1 to 1), FrameGen.levelSizes(0, 0))
    }

    @Test fun zonaDeLaImagen() {
        // Imagen a pantalla completa en 1000 x 500: medio pixel hacia adentro
        assertArrayEquals(
            floatArrayOf(0.0005f, 0.001f, 0.9995f, 0.999f),
            FrameGen.imageRect(floatArrayOf(0f, 0f, 1f, 1f), 1000, 500),
            1e-6f,
        )
        // Con barras a los costados (imagen de la mitad del ancho)
        val r = FrameGen.imageRect(floatArrayOf(0f, 0f, 0.5f, 1f), 1000, 500)
        assertEquals(0.25f + 0.0005f, r[0], 1e-6f)
        assertEquals(0.75f - 0.0005f, r[2], 1e-6f)
        // Con zoom la imagen se sale de la pantalla: se limita a la pantalla
        val z = FrameGen.imageRect(floatArrayOf(0.3f, 0f, 2f, 2f), 1000, 500)
        assertEquals(0.0005f, z[0], 1e-6f)
        assertEquals(0.9995f, z[2], 1e-6f)
    }
}
