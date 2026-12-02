package com.gaby.dormirtareas

/**
 * Lee la salida de los comandos del shell de Android.
 * Son funciones puras para poder probarlas sin dispositivo.
 */
object Parsers {

    /** `pm list packages -3` -> paquetes instalados por el usuario. */
    fun packages(out: String): Set<String> =
        out.lineSequence()
            .map { it.trim() }
            .filter { it.startsWith("package:") }
            .map { it.removePrefix("package:").trim() }
            .filter { validPkg.matches(it) }
            .toSet()

    /** Solo letras, numeros, "." y "_": nunca se cuela nada raro en los comandos. */
    private val validPkg = Regex("[A-Za-z0-9._]+")

    /**
     * `ps -A -o RSS,NAME` -> KB de RAM que usa cada paquete de [pkgs].
     * Suma todos sus procesos ("com.app", "com.app:servicio", ...).
     */
    fun ramByPackage(ps: String, pkgs: Set<String>): Map<String, Long> {
        val ram = mutableMapOf<String, Long>()
        ps.lineSequence().forEach { line ->
            val parts = line.trim().split(Regex("\\s+"), limit = 2)
            if (parts.size < 2) return@forEach
            val kb = parts[0].toLongOrNull() ?: return@forEach
            if (kb <= 0) return@forEach
            val pkg = parts[1].trim().substringBefore(':')
            if (pkg in pkgs) ram[pkg] = (ram[pkg] ?: 0L) + kb
        }
        return ram
    }

    /**
     * Lista de componentes "pkg/clase:pkg2/clase2" (accesibilidad, notificaciones,
     * teclado...) -> paquetes. "null" o vacio -> nada.
     */
    fun componentPackages(value: String): Set<String> =
        value.trim()
            .split(':')
            .map { it.trim() }
            .filter { it.contains('/') }
            .map { it.substringBefore('/') }
            .filter { it.isNotEmpty() }
            .toSet()

    /** `cmd package resolve-activity --brief ... HOME` -> paquete del launcher. */
    fun homePackage(out: String): String? =
        out.lineSequence()
            .map { it.trim() }
            .lastOrNull { it.contains('/') && !it.contains('=') && !it.contains(' ') }
            ?.substringBefore('/')
            ?.takeIf { it.isNotEmpty() }

    // "state=3", "state=PLAYING" o "state=PLAYING(3)" segun la version de Android
    private val playing = Regex("PlaybackState \\{state=(PLAYING\\b|(\\w+\\()?3\\b)")

    /** `dumpsys media_session` -> paquetes que estan reproduciendo musica o video. */
    fun playingMedia(out: String): Set<String> {
        val result = mutableSetOf<String>()
        var current: String? = null
        out.lineSequence().forEach { raw ->
            val line = raw.trim()
            if (line.startsWith("package=")) {
                current = line.removePrefix("package=").trim()
            } else if (playing.containsMatchIn(line)) {
                current?.let { result += it }
            }
        }
        return result
    }

    private val wallpaper = Regex("mWallpaperComponent=ComponentInfo\\{([^/}]+)/")

    /** `dumpsys wallpaper` -> paquete del fondo animado, si hay. */
    fun wallpaperPackages(out: String): Set<String> =
        wallpaper.findAll(out).map { it.groupValues[1] }.toSet()

    /** `cmd appops get <pkg> RUN_ANY_IN_BACKGROUND` -> ya estaba restringida. */
    fun isBackgroundRestricted(out: String): Boolean =
        Regex("RUN_ANY_IN_BACKGROUND:\\s*(ignore|deny)").containsMatchIn(out)
}
