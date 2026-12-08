package com.gaby.capturadora

import android.Manifest
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.PermissionInfo
import android.hardware.usb.UsbConfiguration
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.os.Looper
import android.os.Parcelable
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import java.lang.reflect.Proxy

/**
 * Permisos para abrir la capturadora, como en un Meta Quest: Horizon OS exige su permiso
 * «Camara USB» y, si falta, rechaza el permiso USB al instante y sin aviso.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PermisoUsbTest {

    private val app get() = RuntimeEnvironment.getApplication()
    private val looper get() = shadowOf(Looper.getMainLooper())

    @Test fun enCelularPideCamara() {
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val pedidos = shadowOf(controller.get()).lastRequestedPermission.requestedPermissions.toList()
        assertTrue(Manifest.permission.CAMERA in pedidos)
        assertFalse(QuestSupport.PERM_USB_CAMERA in pedidos)
        controller.pause().stop().destroy()
    }

    @Test fun enQuestPideCamaraUsb() {
        definirPermisoDelQuest()
        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val pedidos = shadowOf(controller.get()).lastRequestedPermission.requestedPermissions.toList()
        assertTrue(QuestSupport.PERM_USB_CAMERA in pedidos)
        assertTrue(Manifest.permission.RECORD_AUDIO in pedidos)
        assertFalse(Manifest.permission.CAMERA in pedidos)
        controller.pause().stop().destroy()
    }

    @Test fun flujoDePermisosEnQuest() {
        definirPermisoDelQuest()
        val dev = capturadoraFalsa()
        shadowOf(app.getSystemService(UsbManager::class.java)).addOrUpdateUsbDevice(dev, false)

        val controller = Robolectric.buildActivity(MainActivity::class.java).setup()
        val act = controller.get()
        val root = act.window.decorView
        val sombra = shadowOf(act)

        // 1. Se niega «Camara USB»: el aviso lo explica y ofrece darlo
        val pedidos = sombra.lastRequestedPermission.requestedPermissions
        act.onRequestPermissionsResult(1, pedidos, IntArray(pedidos.size) { PackageManager.PERMISSION_DENIED })
        esperarTexto(root, "Falta el permiso «Cámara USB»")

        // 2. «Dar permiso» lo vuelve a pedir
        boton(root, "Dar permiso").performClick()
        looper.idle()
        val pedido2 = sombra.lastRequestedPermission
        assertEquals(MainActivity.REQ_GRANT, pedido2.requestCode)
        assertEquals(listOf(QuestSupport.PERM_USB_CAMERA), pedido2.requestedPermissions.toList())

        // 3. Se acepta: ahora si se pide el permiso USB
        shadowOf(app).grantPermissions(QuestSupport.PERM_USB_CAMERA)
        act.onRequestPermissionsResult(MainActivity.REQ_GRANT, pedido2.requestedPermissions, intArrayOf(PackageManager.PERMISSION_GRANTED))
        esperarTexto(root, "Permiso USB")
        assertTrue(textos(root).toString(), textos(root).any { it.startsWith("Acepta el aviso") })
        assertTrue(textos(root).any { it == "No aparece el aviso" })

        // 4. El sistema lo rechaza al instante (sin aviso): se prueba pedir tambien el de camara
        permisoUsb(act, dev, concedido = false)
        esperarTexto(root, "Falta el permiso de cámara")
        val pedido3 = sombra.lastRequestedPermission.requestedPermissions.toList()
        assertEquals(listOf(Manifest.permission.CAMERA), pedido3)

        // 5. Con camara concedida se vuelve a pedir el USB; otro rechazo muestra que hacer
        shadowOf(app).grantPermissions(Manifest.permission.CAMERA)
        act.onRequestPermissionsResult(1, arrayOf(Manifest.permission.CAMERA), intArrayOf(PackageManager.PERMISSION_GRANTED))
        esperarTexto(root, "Permiso USB")
        permisoUsb(act, dev, concedido = false)
        esperarTexto(root, "Permiso USB rechazado")
        assertTrue(textos(root).any { it.contains("sin mostrar ningún aviso") })

        // 6. El diagnostico muestra permisos y dispositivos
        boton(root, "Diagnóstico").performClick()
        looper.idle()
        val dialogo = ShadowDialog.getLatestDialog() as AlertDialog
        val texto = shadowOf(dialogo).message.toString()
        assertTrue(texto, texto.contains("✓ Cámara USB (Horizon OS)"))
        assertTrue(texto, texto.contains("534D:2109"))
        assertTrue(texto, texto.contains("video"))
        assertTrue(texto, texto.contains("sin aviso"))
        dialogo.dismiss()

        // 7. «Pedir permiso otra vez» vuelve a pedirlo
        boton(root, "Pedir permiso otra vez").performClick()
        esperarTexto(root, "Permiso USB")

        controller.pause().stop().destroy()
        looper.idle()
    }

    // ---- Ayudas

    private fun definirPermisoDelQuest() {
        shadowOf(app.packageManager).addPermissionInfo(
            PermissionInfo().apply {
                name = QuestSupport.PERM_USB_CAMERA
                packageName = "com.oculus.systemux"
                protectionLevel = PermissionInfo.PROTECTION_DANGEROUS
            },
        )
    }

    /** Capturadora UVC tipica (MacroSilicon 534D:2109) creada con las APIs ocultas de Android. */
    private fun capturadoraFalsa(): UsbDevice {
        val int = Int::class.javaPrimitiveType
        val bool = Boolean::class.javaPrimitiveType
        val str = String::class.java
        val iface = UsbInterface::class.java.getConstructor(int, int, str, int, int, int)
            .newInstance(0, 0, "Video Control", 14, 1, 0)
        val cfg = UsbConfiguration::class.java.getConstructor(int, str, int, int).newInstance(1, null, 0x80, 250)
        UsbConfiguration::class.java.getMethod("setInterfaces", Array<Parcelable>::class.java)
            .invoke(cfg, arrayOf<Parcelable>(iface))
        val builder = Class.forName("android.hardware.usb.UsbDevice\$Builder")
        val b = builder.getConstructor(
            str, int, int, int, int, int, str, str, str, Array<UsbConfiguration>::class.java, str,
            bool, bool, bool, bool, bool,
        ).newInstance(
            "/dev/bus/usb/001/002", 0x534D, 0x2109, 239, 2, 1, "MacroSilicon", "USB Video", "1.00",
            arrayOf(cfg), "", false, true, false, false, true,
        )
        val lector = Class.forName("android.hardware.usb.IUsbSerialReader")
        val serie = Proxy.newProxyInstance(lector.classLoader, arrayOf(lector)) { _, m, _ ->
            if (m.name == "getSerial") "0001" else null
        }
        return builder.getMethod("build", lector).invoke(b, serie) as UsbDevice
    }

    private fun permisoUsb(act: MainActivity, dev: UsbDevice, concedido: Boolean) {
        act.sendBroadcast(
            Intent(MainActivity.ACTION_USB_PERMISSION)
                .setPackage(act.packageName)
                .putExtra(UsbManager.EXTRA_DEVICE, dev)
                .putExtra(UsbManager.EXTRA_PERMISSION_GRANTED, concedido),
        )
        looper.idle()
    }

    private fun esperarTexto(root: View, texto: String) {
        val fin = System.currentTimeMillis() + 5000
        while (System.currentTimeMillis() < fin) {
            looper.idle()
            if (textos(root).any { it == texto }) return
            Thread.sleep(10)
        }
        fail("No apareció «$texto». En pantalla: ${textos(root)}")
    }

    private fun boton(root: View, texto: String): TextView =
        allViews(root).filterIsInstance<TextView>().firstOrNull { it.text.toString() == texto && it.isShown }
            ?: throw AssertionError("No hay botón «$texto». En pantalla: ${textos(root)}")

    private fun textos(root: View) =
        allViews(root).filterIsInstance<TextView>().filter { it.isShown }.map { it.text.toString() }

    private fun allViews(v: View): List<View> =
        if (v is ViewGroup) listOf(v) + (0 until v.childCount).flatMap { allViews(v.getChildAt(it)) } else listOf(v)
}
