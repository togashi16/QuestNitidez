package com.gaby.capturadora

import android.Manifest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class QuestSupportTest {

    @Test fun reconoceElQuest() {
        assertTrue(QuestSupport.isQuestDevice("Oculus", "oculus", "Quest 3"))
        assertTrue(QuestSupport.isQuestDevice("Oculus", "oculus", "Quest 2"))
        assertTrue(QuestSupport.isQuestDevice("Meta", "meta", "Quest 3S"))
        assertFalse(QuestSupport.isQuestDevice("samsung", "samsung", "SM-S918B"))
        assertFalse(QuestSupport.isQuestDevice(null, null, null))
    }

    @Test fun permisosDeVideo() {
        // Celular: solo el de camara de Android
        assertEquals(listOf(Manifest.permission.CAMERA), QuestSupport.videoPermissions(false, false))
        // Quest: el propio de Horizon OS; el de camara solo si hace falta
        assertEquals(listOf(QuestSupport.PERM_USB_CAMERA), QuestSupport.videoPermissions(true, false))
        assertEquals(
            listOf(QuestSupport.PERM_USB_CAMERA, Manifest.permission.CAMERA),
            QuestSupport.videoPermissions(true, true),
        )
    }

    @Test fun rechazoSinAviso() {
        assertTrue(QuestSupport.deniedWithoutDialog(0))
        assertTrue(QuestSupport.deniedWithoutDialog(300))
        assertFalse(QuestSupport.deniedWithoutDialog(4000))
        assertFalse(QuestSupport.deniedWithoutDialog(-1))
    }

    @Test fun clasesUsb() {
        assertEquals("video", QuestSupport.usbClassName(14))
        assertEquals("audio", QuestSupport.usbClassName(1))
        assertEquals("42", QuestSupport.usbClassName(42))
    }
}
