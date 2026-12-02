package com.gaby.dormirtareas

import dadb.AdbKeyPair
import dadb.Dadb
import java.io.Closeable
import java.io.File

/**
 * Un shell con permisos de ADB (o root) dentro del propio dispositivo.
 * Una app normal no puede cerrar otras apps; el shell de ADB si.
 */
interface PrivShell : Closeable {
    /** "ADB" o "root", para mostrarlo en pantalla. */
    val kind: String
    fun run(cmd: String): String
}

/** ADB inalambrico del propio dispositivo (127.0.0.1:5555, activado con "adb tcpip 5555"). */
class AdbShell(private val adb: Dadb) : PrivShell {
    override val kind = "ADB"
    override fun run(cmd: String): String = adb.shell(cmd).allOutput.trim()
    override fun close() = adb.close()
}

/** Alternativa para telefonos con root: no hace falta PC. */
class RootShell : PrivShell {
    override val kind = "root"
    override fun run(cmd: String): String {
        val p = ProcessBuilder("su", "-c", cmd).redirectErrorStream(true).start()
        val out = p.inputStream.bufferedReader().use { it.readText() }
        p.waitFor()
        return out.trim()
    }
    override fun close() {}
}

object Shells {

    /** Intenta ADB local; si no hay, prueba root. Si nada funciona, lanza el error de ADB. */
    fun open(filesDir: File): PrivShell {
        val adbError: Exception = try {
            val adb = Dadb.create("127.0.0.1", 5555, keyPair(filesDir))
            try {
                adb.shell("echo ok")
                return AdbShell(adb)
            } catch (e: Exception) {
                runCatching { adb.close() }
                throw e
            }
        } catch (e: Exception) {
            e
        }

        val hasRoot = runCatching { RootShell().run("id").contains("uid=0") }.getOrDefault(false)
        if (hasRoot) return RootShell()

        throw adbError
    }

    private fun keyPair(dir: File): AdbKeyPair {
        val priv = File(dir, "adbkey")
        val pub = File(dir, "adbkey.pub")
        if (!priv.exists() || !pub.exists()) AdbKeyPair.generate(priv, pub)
        return AdbKeyPair.read(priv, pub)
    }
}
