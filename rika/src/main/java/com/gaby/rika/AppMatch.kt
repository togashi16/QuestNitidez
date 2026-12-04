package com.gaby.rika

/**
 * Entiende "abre YouTube", "ábreme el WhatsApp", "¿puedes abrir la cámara?"... y busca
 * la app instalada que mejor se parece a lo que dijiste (sin Android, para poder probarlo).
 */
object AppMatch {

    data class App(val label: String, val packageName: String)

    /** Apps genericas que se abren con un "intent" del sistema si no hay una app con ese nombre. */
    enum class Generic {
        CAMERA, SETTINGS, PHONE, MESSAGES, CALCULATOR, CALENDAR, CONTACTS, EMAIL, GALLERY, MAPS,
        MUSIC, BROWSER, CLOCK, STORE
    }

    private val verbs = Regex(
        "^(?:(?:oye|porfa|por favor|puedes|podrias|me puedes|me podrias|quiero|quisiera|me|tu|ahora|ya)\\s+)*" +
            "(?:abre|abreme|abrime|abres|abrir|abrirme|abra|abrela|abrelo|inicia|iniciar|iniciame|lanza|" +
            "ejecuta|arranca|entra a|entra en|entrar a|entrar en|llevame a|vamos a)\\s+(.+)$"
    )

    private val leadingJunk = setOf(
        "el", "la", "los", "las", "lo", "mi", "mis", "tu", "un", "una", "app", "apps", "aplicacion",
        "aplicaciones", "de", "del", "programa", "juego"
    )
    private val trailingJunk = setOf("porfa", "ahora", "ya", "rapido", "please", "porfis")

    /** Que cerrar: la app que esta en pantalla, todas, o una por nombre. */
    sealed class Close {
        object Current : Close()
        object All : Close()
        data class Named(val name: String) : Close()
    }

    private val closeVerbs = Regex(
        "^(?:(?:oye|porfa|por favor|puedes|podrias|me puedes|me podrias|quiero|quisiera|me|tu|ahora|ya)\\s+)*" +
            "(?:cierra|cierrame|cierrala|cierralo|cierralas|cierres|cerrar|cerrarme|cierre|quita|quitame|mata|" +
            "deten|sal de|salte de|salir de|finaliza|termina)(?:\\s+(.*))?$"
    )
    private val currentWords = setOf(
        "esto", "eso", "esta", "este", "ese", "esa", "aqui", "actual", "abierta", "abierto", "ahorita", "ya", "ahora"
    )
    private val allWords = setOf("todo", "todas", "todos")
    private val rikaNames = setOf("rika", "rikka")

    /** "cierra YouTube" -> Named("youtube"); "cierra la app" -> Current; "cierra todo" -> All. */
    fun parseClose(command: String): Close? {
        val n = Wake.norm(command).removeSuffix(" por favor").trim()
        val m = closeVerbs.find(n) ?: return null
        val raw = m.groupValues[1].split(" ").filter { it.isNotBlank() }
        // "cierra Rika" / "cierra Mia" apaga a Rika (lo ve Wake.isStop)
        // ("cierra la mía" no: ahí "mía" no es el nombre)
        val core = raw.filter { it !in trailingJunk }
        if (raw.any { it in rikaNames } || (core.size == 1 && Wake.isName(core[0]))) return null
        var words = raw
        while (words.isNotEmpty() && words.first() in leadingJunk) words = words.drop(1)
        while (words.isNotEmpty() && words.last() in trailingJunk) words = words.dropLast(1)
        if (words.isNotEmpty() && words.first() in allWords) return Close.All
        val meaningful = words.filter { it !in leadingJunk && it !in trailingJunk }
        if (meaningful.all { it in currentWords }) {
            // "cierra las apps" (en plural y sin nombre) = cerrar todas.
            return if (raw.any { it == "apps" || it == "aplicaciones" }) Close.All else Close.Current
        }
        return Close.Named(words.joinToString(" "))
    }

    /** Si es una orden de abrir algo, devuelve el nombre de la app ("youtube"). Si no, null. */
    fun parseOpen(command: String): String? {
        var n = Wake.norm(command).removeSuffix(" por favor").trim()
        val m = verbs.find(n) ?: return null
        var words = m.groupValues[1].split(" ").filter { it.isNotBlank() }
        while (words.isNotEmpty() && words.first() in leadingJunk) words = words.drop(1)
        while (words.isNotEmpty() && words.last() in trailingJunk) words = words.dropLast(1)
        n = words.joinToString(" ")
        return n.ifBlank { null }
    }

    /** Como suele salir el nombre de la app en el reconocedor de voz -> como se llama de verdad. */
    private val aliases = mapOf(
        "wasap" to "whatsapp", "guasap" to "whatsapp", "whats" to "whatsapp", "whatsap" to "whatsapp",
        "wats" to "whatsapp", "guats" to "whatsapp", "wasa" to "whatsapp", "guasa" to "whatsapp",
        "yutub" to "youtube", "yutu" to "youtube", "you tube" to "youtube",
        "yu tube" to "youtube", "youtub" to "youtube", "yutube" to "youtube", "insta" to "instagram",
        "instagran" to "instagram", "face" to "facebook", "feis" to "facebook", "feisbuk" to "facebook",
        "feisbuc" to "facebook", "tik tok" to "tiktok", "tictoc" to "tiktok", "tic toc" to "tiktok",
        "mesenger" to "messenger", "espotifai" to "spotify", "spoti" to "spotify", "espoti" to "spotify",
        "netflis" to "netflix", "crom" to "chrome", "cromo" to "chrome", "google chrome" to "chrome",
        "twitter" to "x", "equis" to "x", "telegran" to "telegram", "jimeil" to "gmail", "yimeil" to "gmail",
        "google mapas" to "maps", "mapas de google" to "maps", "playstore" to "play store", "plei store" to "play store", "la tienda" to "play store",
        "prime video" to "prime video",
        "amazon prime" to "prime video", "chat gpt" to "chatgpt",
    )

    private val generics = mapOf(
        "camara" to Generic.CAMERA, "la camara" to Generic.CAMERA, "camara de fotos" to Generic.CAMERA,
        "ajustes" to Generic.SETTINGS, "configuracion" to Generic.SETTINGS, "configuraciones" to Generic.SETTINGS,
        "telefono" to Generic.PHONE, "marcador" to Generic.PHONE, "llamadas" to Generic.PHONE,
        "mensajes" to Generic.MESSAGES, "sms" to Generic.MESSAGES, "calculadora" to Generic.CALCULATOR,
        "calendario" to Generic.CALENDAR, "agenda" to Generic.CALENDAR, "contactos" to Generic.CONTACTS,
        "correo" to Generic.EMAIL, "email" to Generic.EMAIL, "mail" to Generic.EMAIL,
        "galeria" to Generic.GALLERY, "fotos" to Generic.GALLERY, "mapas" to Generic.MAPS, "maps" to Generic.MAPS,
        "musica" to Generic.MUSIC, "navegador" to Generic.BROWSER, "internet" to Generic.BROWSER,
        "reloj" to Generic.CLOCK, "alarma" to Generic.CLOCK, "alarmas" to Generic.CLOCK,
        "play store" to Generic.STORE, "tienda" to Generic.STORE,
    )

    fun generic(target: String): Generic? = generics[Wake.norm(target)]

    /** Nombre bonito para decirlo en voz alta si se abre una app generica. */
    fun genericName(g: Generic): String = when (g) {
        Generic.CAMERA -> "la cámara"
        Generic.SETTINGS -> "los ajustes"
        Generic.PHONE -> "el teléfono"
        Generic.MESSAGES -> "los mensajes"
        Generic.CALCULATOR -> "la calculadora"
        Generic.CALENDAR -> "el calendario"
        Generic.CONTACTS -> "los contactos"
        Generic.EMAIL -> "el correo"
        Generic.GALLERY -> "la galería"
        Generic.MAPS -> "los mapas"
        Generic.MUSIC -> "la música"
        Generic.BROWSER -> "el navegador"
        Generic.CLOCK -> "el reloj"
        Generic.STORE -> "la Play Store"
    }

    private val packageNoise = setOf(
        "com", "android", "google", "apps", "app", "org", "net", "mobile", "client", "android2", "main", "lite"
    )

    /** La app instalada que mas se parece, o null si ninguna se parece lo suficiente. */
    fun best(target: String, apps: List<App>): App? {
        val t0 = Wake.norm(target)
        if (t0.isEmpty()) return null
        val wanted = listOfNotNull(t0, aliases[t0]).distinct()
        var bestApp: App? = null
        var bestScore = 0.0
        for (app in apps) {
            val label = Wake.norm(app.label)
            val pkgWords = app.packageName.lowercase().split('.', '_')
                .filter { it.length >= 3 && it !in packageNoise }
            var s = 0.0
            for (w in wanted) {
                s = maxOf(s, score(w, label))
                for (p in pkgWords) s = maxOf(s, score(w, p) - 8)
            }
            if (s > bestScore || (s == bestScore && s > 0 && bestApp != null && app.label.length < bestApp.label.length)) {
                bestScore = s
                bestApp = app
            }
        }
        return if (bestScore >= 60) bestApp else null
    }

    /** 0..100: que tanto se parece lo que dijiste [t] al nombre de la app [l] (ya normalizados). */
    fun score(t: String, l: String): Double {
        if (t.isEmpty() || l.isEmpty()) return 0.0
        val tc = t.replace(" ", "")
        val lc = l.replace(" ", "")
        if (tc == lc) return 100.0
        val lWords = l.split(" ")
        val tWords = t.split(" ")
        if (tc.length >= 3 && lc.startsWith(tc)) return 92.0 - minOf(20, lc.length - tc.length) * 0.5
        if (lc.length >= 3 && tc.startsWith(lc)) return 85.0 - minOf(20, tc.length - lc.length) * 0.5
        if (tWords.size == 1 && t in lWords) return 82.0
        if (tc.length >= 4 && lc.contains(tc)) return 72.0
        val sim = 1.0 - levenshtein(tc, lc).toDouble() / maxOf(tc.length, lc.length)
        var s = if (sim >= 0.7) 55.0 + 30.0 * sim else 0.0
        if (tWords.any { it.length >= 4 && it in lWords }) s = maxOf(s, 62.0)
        return s
    }

    private fun levenshtein(a: String, b: String): Int {
        var prev = IntArray(b.length + 1) { it }
        var cur = IntArray(b.length + 1)
        for (i in 1..a.length) {
            cur[0] = i
            for (j in 1..b.length) {
                val cost = if (a[i - 1] == b[j - 1]) 0 else 1
                cur[j] = minOf(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost)
            }
            val tmp = prev; prev = cur; cur = tmp
        }
        return prev[b.length]
    }
}
