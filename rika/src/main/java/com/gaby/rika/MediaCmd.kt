package com.gaby.rika

/**
 * Ordenes de musica, video y volumen (sin Android, para poder probarlo):
 * "reproduce Despacito en YouTube", "pon a Bad Bunny en Spotify", "pausa", "siguiente",
 * "súbele", "volumen al 50", "habla más fuerte"...
 */
object MediaCmd {

    enum class App(val pkg: String, val label: String) {
        YOUTUBE("com.google.android.youtube", "YouTube"),
        YOUTUBE_MUSIC("com.google.android.apps.youtube.music", "YouTube Music"),
        SPOTIFY("com.spotify.music", "Spotify"),
    }

    enum class Key { PAUSE, RESUME, NEXT, PREVIOUS }

    sealed class Level {
        object Up : Level()
        object Down : Level()
        object Max : Level()
        data class Percent(val pct: Int) : Level()
    }

    sealed class Cmd {
        /** [query] vacio = "pon musica" (continuar o lo que sea). */
        data class Play(val query: String, val app: App?, val video: Boolean = false) : Cmd()
        /** "busca X en YouTube": abre la busqueda sin reproducir. */
        data class Search(val query: String, val app: App) : Cmd()
        /** Pausa, siguiente... en la app que suena ([app] si la dijiste: "la siguiente en Spotify"). */
        data class Control(val key: Key, val app: App? = null) : Cmd()
        /**
         * "Continúa", "continúa con la canción", "sigue": si la música está en pausa, sigue donde
         * iba; si ya está sonando, pasa a la siguiente. Siempre en la app que estaba sonando.
         */
        data class Continue(val app: App? = null) : Cmd()
        /** "Reproduce la última canción que estaba escuchando"; [play] false: "¿cuál fue la última canción?". */
        data class Last(val app: App? = null, val play: Boolean = true) : Cmd()
        /** [voice] = el volumen de la voz de Rika; si no, el multimedia del celular. */
        data class Volume(val voice: Boolean, val level: Level) : Cmd()
    }

    fun parse(command: String): Cmd? {
        var ws = words(command)
        ws = trimEnd(trimStart(ws))
        if (ws.isEmpty()) return null
        val s = ws.joinToString(" ") { it.n }
        return parseVolume(s) ?: parseControl(ws) ?: parseLast(ws) ?: parseOpenAndPlay(ws, s) ?: parsePlay(ws)
    }

    // ---------------- Palabras ----------------

    /** Palabra normalizada [n] y como se dijo [raw] (con acentos, para buscar bien "Peña"). */
    private data class W(val n: String, val raw: String)

    private fun words(text: String): List<W> = text.trim().split(Regex("\\s+")).flatMap { tok ->
        val n = Wake.norm(tok)
        when {
            n.isEmpty() -> emptyList()
            n.contains(' ') -> n.split(' ').map { W(it, it) }
            else -> listOf(W(n, tok.trim { !it.isLetterOrDigit() }))
        }
    }

    private val politeStart = listOf(
        "me haces el favor de", "hazme el favor de", "por favor", "me puedes", "me podrias", "quiero que",
        "quisiera que", "puedes", "podrias", "oye", "porfa", "porfis", "ahora", "ahorita", "ya", "y", "me", "tu",
        "mia", "este", "bueno", "pues", "ok", "okay", "oki", "hey", "plis", "please", "a ver",
    ).map { it.split(" ") }

    private val politeEnd = listOf(
        "por favor", "porfa", "porfis", "please", "plis", "ya", "ahora", "ahorita", "rapido", "gracias",
    ).map { it.split(" ") }

    private fun trimStart(ws: List<W>): List<W> {
        var list = ws
        loop@ while (list.isNotEmpty()) {
            for (p in politeStart) {
                // "me" solo si sigue un verbo: "me pones Despacito"; "me" suelto no se quita de mas.
                if (list.size > p.size && list.take(p.size).map { it.n } == p) {
                    list = list.drop(p.size)
                    continue@loop
                }
            }
            break
        }
        return list
    }

    private fun trimEnd(ws: List<W>): List<W> {
        var list = ws
        loop@ while (list.isNotEmpty()) {
            for (p in politeEnd) {
                if (list.size > p.size && list.takeLast(p.size).map { it.n } == p) {
                    list = list.dropLast(p.size)
                    continue@loop
                }
            }
            break
        }
        return list
    }

    // ---------------- Volumen ----------------

    private val voiceUp = Regex(
        "^(?:habla|hablame|hablas|hablale|hablanos)(?: un poco| tantito| un poquito)? mas (?:fuerte|alto|recio|duro)$|" +
            "^no te (?:oigo|escucho)(?: bien| nada| muy bien)?$|^(?:mas fuerte|mas alto)$|^(?:subete|aumentate) (?:el |tu )?volumen$|" +
            "^(?:pon|ponte) (?:tu|la) (?:voz|volumen) mas (?:fuerte|alto)$"
    )
    private val voiceDown = Regex(
        "^(?:habla|hablame|hablas|hablale)(?: un poco| tantito| un poquito)? mas (?:bajo|bajito|quedito|suave|suavecito)$|" +
            "^(?:mas bajito|mas quedito|mas suave)$|^bajate (?:el |tu )?volumen$|^no grites$|" +
            "^(?:pon|ponte) (?:tu|la) (?:voz|volumen) mas (?:bajo|bajito|suave)$"
    )
    private val upVerbs = setOf("sube", "subele", "subelo", "subir", "aumenta", "aumentale", "subanle", "subale", "mas")
    private val downVerbs = setOf("baja", "bajale", "bajalo", "bajar", "disminuye", "disminuyele", "bajenle", "bajele", "menos")
    private val implicitVolume = setOf("subele", "bajale", "subelo", "bajalo", "subanle", "bajenle", "subale", "bajele")
    private val setVerbs = setOf("pon", "ponle", "ponme", "deja", "dejale", "cambia", "volumen", "sube", "baja", "subele", "bajale")

    private fun parseVolume(s: String): Cmd? {
        if (voiceUp.matches(s)) return Cmd.Volume(true, Level.Up)
        if (voiceDown.matches(s)) return Cmd.Volume(true, Level.Down)
        val ws = s.split(" ")
        val first = ws.first()
        val hasVolume = "volumen" in ws || ("voz" in ws && ("tu" in ws || "su" in ws))
        if (!hasVolume && first !in implicitVolume) return null
        val voice = (("tu" in ws || "su" in ws) && ("volumen" in ws || "voz" in ws)) ||
            ws.any { it == "rika" || it == "mia" } || s.contains("de tu voz") ||
            s.endsWith(" volumen de") // "baja el volumen de Mia" (el nombre se lo quedo el detector)
        // Nivel exacto: "volumen al 50", "volumen al máximo", "a la mitad".
        val number = ws.firstNotNullOfOrNull { it.toIntOrNull() }?.takeIf { it in 0..100 }
        val level: Level? = when {
            ws.any { it == "maximo" || it == "tope" || it == "full" } || s.contains("a todo") -> Level.Max
            number != null -> Level.Percent(number)
            "mitad" in ws -> Level.Percent(50)
            first in upVerbs -> Level.Up
            first in downVerbs -> Level.Down
            else -> null
        }
        if (level == null) return null
        if (level is Level.Up || level is Level.Down) {
            if (first !in upVerbs && first !in downVerbs) return null
        } else if (first !in setVerbs && first !in upVerbs) {
            return null
        }
        return Cmd.Volume(voice, level)
    }

    // ---------------- Pausa, siguiente... ----------------

    private const val THING = "(?: (?:a |con )?(?:la|el|esta|este|esa|ese) (?:musica|cancion|video|rola|tema|reproduccion|cancioncita))?"

    private val pause = Regex(
        "^(?:pausa|pausala|pausalo|pausar|pon pausa|ponle pausa|ponla en pausa|ponlo en pausa|dale pausa|stop)$THING$|" +
            "^(?:para|parale|parala|detén|deten|detenla|detenlo|detener|quita|quitale|quitala|apaga|apagale|apagala|calla|callale)" +
            " (?:a )?(?:la|el|esta|este|esa|ese) (?:musica|cancion|video|rola|tema|reproduccion)$"
    )
    private val resume = Regex(
        "^(?:reanuda|reanudala|reanudalo|despausa|despausala|dale play|play|reproduce|reproducela|" +
            "quita la pausa|quitale la pausa|quitale pausa)$THING$|" +
            "^(?:vuelve a poner|pon|ponle|dale) play$"
    )
    private val goOn = Regex(
        "^(?:continua|continuala|continualo|continuemos|sigue|siguele|siguela|seguimos|sigamos|dale)$THING$|" +
            "^(?:continua|sigue|siguele|seguimos|sigamos) (?:con )?(?:la|el|las|los) (?:musica|cancion|canciones|video|videos|rola|rolas|tema|reproduccion)$|" +
            "^(?:continua|sigue) (?:reproduciendo|tocando|sonando|poniendo)(?: (?:la|el) (?:musica|cancion|video|rola))?$|" +
            "^(?:que siga|que continue) (?:la|el) (?:musica|cancion|video|rola)$"
    )
    private val next = Regex(
        "^(?:(?:pon|ponme|ponle|pasa a|pasate a|cambia a|salta a|ve a|vete a|continua con|sigue con|siguele con|seguimos con|" +
            "dale a|dale con|reproduce|reproduceme|quiero escuchar|quiero oir) )?(?:la |el )?siguiente" +
            "(?: (?:cancion|rola|video|tema|pista))?(?: por favor)?$|" +
            "^(?:(?:pon|ponme|dale|reproduce) )?(?:la|el) que sigue(?: por favor)?$|" +
            "^(?:pasa|pasale|pasala|salta|saltate|saltala|saltale|brinca|brincate|brincale|cambia|cambiale|cambiala|adelanta|skip|skipea)" +
            "(?: (?:la|esta|el|este|esa|de|a la))? (?:cancion|rola|video|tema)$|" +
            "^(?:otra|otra cancion|otra rola|pon otra|ponme otra|pon otra cancion|ponme otra cancion|next|siguiente por favor)(?: por favor)?$"
    )
    private val previous = Regex(
        "^(?:(?:pon|ponme|regresa a|vuelve a|ve a|regresate a) )?(?:la )?(?:cancion |rola |video )?anterior(?: cancion| rola| video)?$|" +
            "^(?:regresa|regresale|regresala|atrasa)(?: (?:la|el|a la))? (?:cancion|rola|video)(?: anterior)?$|" +
            "^(?:la de antes|la cancion de antes|pon la de antes|ponme la de antes)$"
    )

    /** Pausa, siguiente, continúa... (con o sin la app: "la siguiente en Spotify"). */
    private fun parseControl(all: List<W>): Cmd? {
        val (app, ws) = extractApp(all)
        val s = ws.joinToString(" ") { it.n }
        return when {
            s.isEmpty() -> null
            pause.matches(s) -> Cmd.Control(Key.PAUSE, app)
            next.matches(s) -> Cmd.Control(Key.NEXT, app)
            previous.matches(s) -> Cmd.Control(Key.PREVIOUS, app)
            goOn.matches(s) -> Cmd.Continue(app)
            resume.matches(s) -> Cmd.Control(Key.RESUME, app)
            else -> null
        }
    }

    // ---------------- La última canción ----------------

    private val lastWords = setOf("ultima", "ultimo", "ultimita", "ultimas")
    private val lastLead = setOf(
        "pon", "ponme", "ponle", "reproduce", "reproduceme", "reproducir", "toca", "tocame", "dale", "vuelve", "volver",
        "regresa", "regresame", "quiero", "escuchar", "oir", "a", "poner", "otra", "vez", "la", "el", "lo", "las",
        "cancion", "musica", "rola", "tema", "video", "que", "puedes", "podrias", "me", "por", "favor",
    )
    private val questionLead = setOf("cual", "como", "que", "dime", "sabes", "se", "llama", "llamaba", "fue", "era")
    private val listening = setOf(
        "escuchando", "oyendo", "viendo", "escuche", "escuchamos", "oi", "puse", "pusiste", "pusimos", "pedi", "sono",
        "sonando", "sonaba", "estaba", "estabamos", "estuve", "estuvimos", "te", "hace", "rato", "antes", "de", "en",
    )

    /**
     * "Reproduce la última canción (que estaba escuchando)", "pon la última", "vuelve a poner la
     * canción que estaba escuchando", "¿cuál fue la última canción?". No: "lo último de Bad Bunny".
     */
    private val ambiguousWords = setOf(
        "otra", "otro", "dale", "sigue", "siguele", "siguela", "seguimos", "sigamos",
        "continua", "continuala", "continualo", "continuemos",
    )

    /** "Otra", "sigue", "dale" solitos: pueden ser para la plática (otro chiste, sigue contando). */
    fun ambiguous(text: String): Boolean {
        val ns = Wake.norm(text).split(' ').filter { it.isNotBlank() && it !in setOf("mia", "por", "favor", "porfa") }
        return ns.size == 1 && ns[0] in ambiguousWords
    }

    private fun parseLast(all: List<W>): Cmd? {
        val (app, ws) = extractApp(all)
        val ns = ws.map { it.n }
        if (ns.isEmpty()) return null
        val i = ns.indexOfFirst { it in lastWords }
        val heard = ns.indexOfFirst { it in setOf("escuchando", "oyendo", "escuche", "sonando", "sonaba") }
        val k = if (i >= 0) i else heard
        if (k < 0) return null
        val before = ns.subList(0, k)
        val after = ns.subList(k + 1, ns.size)
        // "lo último de Bad Bunny", "la última canción de Shakira": lo más nuevo de alguien, no la última que oíste.
        if (i >= 0 && after.contains("de") && !(after.containsAll(listOf("hace", "rato")))) return null
        if (after.any { it !in listening && it !in lastLead }) return null
        val question = before.firstOrNull() in setOf("cual", "como", "dime", "sabes") ||
            (before.firstOrNull() == "que" && before.getOrNull(1) in setOf("cancion", "rola", "musica", "tema", "video"))
        if (before.any { it !in lastLead && it !in questionLead && it !in listening }) return null
        val music = (before + after).any { it in setOf("cancion", "musica", "rola", "tema", "video", "canciones") }
        val verb = before.any { it in setOf("pon", "ponme", "ponle", "reproduce", "reproduceme", "toca", "tocame", "dale", "vuelve", "regresa", "regresame", "quiero", "poner") }
        if (i < 0) {
            // Sin «última»: "pon la canción que estaba escuchando", "reproduce lo que estaba oyendo".
            val whatIWas = verb && before.containsAll(listOf("lo", "que"))
            if (!(music || whatIWas) || !(verb || question)) return null
            val was = before.any { it in setOf("estaba", "estabamos", "estuve", "estuvimos") }
            if (!was && ns[k] !in setOf("escuche", "sonando", "sonaba")) return null
        } else if (!music && !verb && !question) {
            return null
        }
        return Cmd.Last(app, play = !question)
    }

    // ---------------- Reproducir ----------------

    private val appNames: List<Pair<List<String>, App>> = listOf(
        "youtube music" to App.YOUTUBE_MUSIC, "youtube musica" to App.YOUTUBE_MUSIC, "yutub music" to App.YOUTUBE_MUSIC,
        "you tube music" to App.YOUTUBE_MUSIC, "yutu music" to App.YOUTUBE_MUSIC, "yt music" to App.YOUTUBE_MUSIC,
        "youtube" to App.YOUTUBE, "you tube" to App.YOUTUBE, "yu tube" to App.YOUTUBE, "yutub" to App.YOUTUBE,
        "yutu" to App.YOUTUBE, "youtub" to App.YOUTUBE, "yutube" to App.YOUTUBE, "yutuv" to App.YOUTUBE, "yutuf" to App.YOUTUBE,
        "spotify" to App.SPOTIFY, "espotifai" to App.SPOTIFY, "spotifai" to App.SPOTIFY, "espotify" to App.SPOTIFY,
        "spoti" to App.SPOTIFY, "espoti" to App.SPOTIFY, "spotyfy" to App.SPOTIFY, "spotifay" to App.SPOTIFY,
        "espotifay" to App.SPOTIFY,
    ).map { (k, v) -> k.split(" ") to v }.sortedByDescending { it.first.size }

    private val prepositions = setOf("en", "por", "de", "desde", "con", "del", "usando")
    private val appWords = setOf("app", "aplicacion", "aplicaciones", "pagina", "web")

    /** Lo que puede seguir al nombre: "youtube.com" (el reconocedor lo deja como "youtube com"). */
    private val domainTails = listOf(listOf("punto", "com"), listOf("punto", "con"), listOf("com"), listOf("app"))

    /** Quita "en YouTube" / "por Spotify" / "en youtube.com" / "en la app de YouTube" y dice cual app pidieron. */
    private fun extractApp(ws: List<W>): Pair<App?, List<W>> {
        val ns = ws.map { it.n }
        for (i in ns.indices) {
            for ((name, app) in appNames) {
                if (i + name.size <= ns.size && ns.subList(i, i + name.size) == name) {
                    var from = i
                    // "la app de YouTube", "la aplicación YouTube"
                    if (from >= 2 && ns[from - 1] in setOf("de", "del") && ns[from - 2] in appWords) from -= 2
                    else if (from >= 1 && ns[from - 1] in appWords) from -= 1
                    // "en el YouTube", "en la app..."
                    if (from >= 2 && ns[from - 1] in setOf("la", "el") && ns[from - 2] in prepositions) from -= 2
                    else if (from > 0 && ns[from - 1] in prepositions) from--
                    var to = i + name.size
                    domainTails.firstOrNull { t -> to + t.size <= ns.size && ns.subList(to, to + t.size) == t }
                        ?.let { to += it.size }
                    return app to (ws.subList(0, from) + ws.subList(to, ws.size))
                }
            }
        }
        return null to ws
    }

    private val strongVerbs = listOf(
        "reproduce", "reproduceme", "reproducir", "reproduzca", "reproduzcas", "reproducela", "reproducelo",
        "quiero escuchar", "quiero oir", "quisiera escuchar", "quisiera oir", "quiero escuchar la", "ponme a escuchar",
        "play", "toca la cancion", "tocame la cancion",
    ).map { it.split(" ") }.sortedByDescending { it.size }
    private val weakVerbs = listOf(
        "pon", "ponme", "pones", "poner", "ponle", "ponga", "pongas", "ponnos", "toca", "tocame", "tocar",
        "quiero ver", "quisiera ver", "echate", "echame",
    ).map { it.split(" ") }.sortedByDescending { it.size }
    private val searchVerbs = listOf("busca", "buscame", "buscar", "busques", "encuentra", "encuentrame", "busca me")
        .map { it.split(" ") }.sortedByDescending { it.size }

    /** Palabras que dicen que es musica o video aunque no digas la app. */
    private val musicWords = setOf(
        "cancion", "canciones", "cancioncita", "musica", "musiquita", "rola", "rolas", "tema", "temas", "video", "videos",
        "videoclip", "playlist", "lista", "album", "disco", "podcast", "mix", "radio", "reggaeton", "regueton", "cumbia",
        "cumbias", "salsa", "bachata", "rock", "pop", "banda", "corridos", "corrido", "rancheras", "ranchera", "mariachi",
        "jazz", "clasica", "electronica", "rap", "trap", "hip", "merengue", "boleros", "bolero", "baladas", "balada",
        "lofi", "nortenas", "nortena", "metal", "kpop", "villancicos", "himnos", "alabanzas",
    )

    /** "pon una alarma", "pon el brillo"... no son musica. */
    private val notMusic = setOf(
        "alarma", "alarmas", "temporizador", "timer", "recordatorio", "modo", "brillo", "wifi", "bluetooth", "datos",
        "linterna", "nota", "atencion", "cuidado", "contrasena", "huevos", "pausa", "volumen",
    )

    /** Al inicio de lo que pides con "pon": no es el nombre de una cancion ("pon un ejemplo"). */
    private val determiners = setOf(
        "un", "una", "unos", "unas", "el", "la", "los", "las", "lo", "mi", "mis", "tu", "tus", "su", "sus", "mas", "otro",
        "otra", "esto", "eso", "este", "esta", "ese", "esa", "que", "como", "cuanto", "de", "en", "al", "le", "les", "se", "te", "me",
    )

    /** Despues de "quiero escuchar": no es una cancion. */
    private val notSongs = setOf("chiste", "chistes", "cuento", "cuentos", "historia", "broma", "bromas", "adivinanza", "poema", "tu", "te")

    private val itemWords = setOf("cancion", "cancioncita", "rola", "tema", "video", "videoclip")
    private val emptyQueries = setOf(
        "", "musica", "musiquita", "algo", "algo de musica", "algo de musiquita", "una cancion", "cancion", "canciones",
        "un video", "video", "videos", "la musica", "una rola", "rolas", "algo bonito", "algo de musica bonita",
    )

    private fun startsWith(ns: List<String>, verbs: List<List<String>>): Int =
        verbs.firstOrNull { v -> ns.size >= v.size && ns.subList(0, v.size) == v }?.size ?: 0

    private fun parsePlay(all: List<W>): Cmd? {
        val (app, ws) = extractApp(all)
        val ns = ws.map { it.n }
        if (ns.isEmpty()) return null

        val strong = startsWith(ns, strongVerbs)
        val weak = if (strong == 0) startsWith(ns, weakVerbs) else 0
        val search = if (strong == 0 && weak == 0) startsWith(ns, searchVerbs) else 0
        val verbLen = maxOf(strong, weak, search)
        if (verbLen == 0) return null
        var obj = ws.drop(verbLen)
        val on = obj.map { it.n }

        if (search > 0) {
            // "busca X" sin app es una pregunta para Gemini.
            if (app == null || obj.isEmpty()) return null
            return Cmd.Search(clean(obj), app)
        }
        if (on.any { it in notMusic }) return null
        if (strong > 0 && app == null && on.any { it in notSongs } && on.none { it in musicWords }) return null
        val wantsToSee = ns.take(verbLen).contains("ver")
        val videoWord = on.any { it == "video" || it == "videos" || it == "videoclip" }
        val video = wantsToSee || videoWord
        val musical = on.any { it in musicWords } || on.firstOrNull() == "a" ||
            (on.size >= 2 && on[0] == "algo" && on[1] == "de") || (on.size >= 2 && on[0] == "lo" && on[1] == "ultimo")
        // "ponme Despacito" sí; "pon un ejemplo" no (eso se lo pregunta a Gemini).
        if (weak > 0 && app == null && !musical && !videoWord && (on.isEmpty() || on.first() in determiners)) return null
        if (wantsToSee && app == null && !videoWord) return null // "quiero ver mis fotos"

        if (on.firstOrNull() == "a" && on.size > 1) obj = obj.drop(1) // "pon a Shakira"
        return Cmd.Play(clean(obj), app, video)
    }

    /** Antes de "canción": "la", "una", "cualquier"... */
    private val itemLeads = setOf(
        "la", "el", "las", "los", "una", "un", "unas", "unos", "esa", "esta", "ese", "este", "cualquier", "alguna",
        "algun", "algunas", "algunos", "otra", "otro",
    )

    /**
     * "canciones de X", "música de X", "éxitos de X": solo se quitan si sigue "de" y un nombre
     * (con mayúscula, como escribe los nombres el reconocedor): "canciones de amor" se queda igual.
     */
    private val groupWords = setOf("canciones", "rolas", "temas", "videos", "musica", "musiquita", "exitos", "cosa", "algo")

    /**
     * "la canción de Despacito" -> "Despacito"; "cualquier canción de Martín Garrix" -> "Martín
     * Garrix"; "algo de Shakira" -> "Shakira"; "música" -> "" (lo que sea).
     */
    private fun clean(obj: List<W>): String {
        var list = obj
        while (list.isNotEmpty() && list.last().n in prepositions) list = list.dropLast(1)
        if (Wake.norm(list.joinToString(" ") { it.raw }) in emptyQueries) return ""
        val ns = list.map { it.n }
        var skip = 0
        if (ns.size > skip && ns[skip] in itemLeads) skip++
        if (ns.size > skip + 1 && ns[skip] in itemWords) {
            skip++
            if (ns.size > skip + 1 && ns[skip] == "cualquiera") skip++ // "una canción cualquiera de X"
            if (ns.size > skip + 1 && ns[skip] in setOf("de", "del")) skip++
            else if (ns.size > skip + 3 && ns.subList(skip, skip + 3) == listOf("que", "se", "llama")) skip += 3
            else if (ns.size > skip + 1 && ns[skip] in setOf("llamada", "llamado")) skip++
            list = list.drop(skip)
        } else if (ns.size > skip + 2 && ns[skip] in groupWords && ns[skip + 1] in setOf("de", "del") &&
            list[skip + 2].raw.firstOrNull()?.isUpperCase() == true
        ) {
            list = list.drop(skip + 2)
        }
        val q = list.joinToString(" ") { it.raw }.trim()
        return if (Wake.norm(q) in emptyQueries) "" else q
    }

    private val openVerbs = setOf("abre", "abreme", "abrir", "entra", "inicia")
    private val thenVerbs = listOf("pon", "ponme", "reproduce", "reproduceme", "busca", "buscame", "toca", "tocame")

    /** "abre YouTube y pon Despacito". */
    private fun parseOpenAndPlay(ws: List<W>, s: String): Cmd? {
        if (ws.first().n !in openVerbs) return null
        val y = ws.indexOfFirst { it.n == "y" }
        if (y < 2 || y + 2 > ws.size) return null
        val (app, rest) = extractApp(ws.subList(0, y))
        if (app == null || rest.size > 3) return null
        val verb = ws[y + 1].n
        if (verb !in thenVerbs) return null
        val obj = ws.drop(y + 2)
        if (s.isEmpty() || obj.isEmpty()) return null
        return if (verb.startsWith("busca")) Cmd.Search(clean(obj), app)
        else Cmd.Play(clean(if (obj.first().n == "a" && obj.size > 1) obj.drop(1) else obj), app, video = app == App.YOUTUBE)
    }
}
