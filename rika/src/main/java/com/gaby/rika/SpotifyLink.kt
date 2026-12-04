package com.gaby.rika

import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Encuentra la cancion exacta en Spotify para reproducirla (no solo buscarla).
 *
 * Spotify no hace caso cuando otra app le pide "reproduce X": solo abre su buscador. Pero un
 * enlace directo a una cancion (spotify:track:...) si lo abre y lo reproduce. Para sacar ese
 * enlace sin llaves ni cuenta:
 *  1. Deezer (busqueda publica) dice cual es la cancion: titulo, artistas y album.
 *  2. ListenBrainz (proyecto abierto de MetaBrainz) traduce titulo + artistas al id de Spotify.
 *  3. La pagina publica de cada id (open.spotify.com) dice titulo y album: se elige la version
 *     del album original (no la de un recopilatorio) y se descarta si es otra cancion.
 * Solo se manda lo que pediste (el nombre de la cancion), nada mas del celular.
 */
object SpotifyLink {

    data class Song(
        val deezerId: Long,
        val title: String,
        val shortTitle: String,
        val artist: String,
        val album: String,
        val seconds: Int,
    )

    data class Found(val id: String, val song: Song, val artists: List<String>) {
        val uri get() = "spotify:track:$id"

        /** Para decirlo en voz alta: "Despacito, de Luis Fonsi y Daddy Yankee". */
        val label: String
            get() = song.shortTitle.replace(featRe, "").trim() + ", de " + when (artists.size) {
                0 -> song.artist
                1 -> artists[0]
                else -> artists.take(2).joinToString(" y ")
            }
    }

    /** Lo que se le pregunta a ListenBrainz: artistas como los escribe Spotify, titulo y album. */
    data class Lookup(val artist: String, val track: String, val album: String)

    private const val BUDGET_MS = 9_000L
    /** Con un navegador "de escritorio" Spotify manda la pagina sin titulo ni album; asi si los manda. */
    private const val UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"
    private val featRe = Regex("(?i)\\s*[(\\[](?:feat\\.?|ft\\.?|featuring|with)\\s[^)\\]]*[)\\]]")

    /** Bloquea el hilo (hace hasta ~5 consultas): llamarlo en segundo plano. Null si no la encontro. */
    fun find(query: String): Found? {
        val start = SystemClock.elapsedRealtime()
        var songs = search(query)
        // "cualquier canción de Martín Garrix": si no hay nada, se busca solo "Martín Garrix".
        if (songs.isEmpty()) simplify(query)?.let { songs = search(it) }
        for ((k, song) in songs.withIndex()) {
            if (k > 0 && SystemClock.elapsedRealtime() - start > BUDGET_MS) break
            val credited = try {
                parseContributors(get("https://api.deezer.com/track/${song.deezerId}"))
            } catch (_: Exception) {
                emptyList()
            }
            val artists = credited.ifEmpty { listOf(song.artist) + featured(song.title) }
            val asks = lookups(song, artists)
            val body = buildLookupBody(asks).toByteArray(Charsets.UTF_8)
            val r = try {
                lookup(body)
            } catch (_: java.io.IOException) {
                lookup(body)
            }
            if (!r.ok) continue
            val ids = parseLookupIds(r.text()).flatten().distinct().take(4)
            if (ids.isEmpty()) continue
            val id = pick(song, ids, pages(ids)) ?: continue
            return Found(id, song, artists)
        }
        return null
    }

    private fun search(q: String): List<Song> =
        parseDeezerSearch(get("https://api.deezer.com/search?limit=5&q=" + enc(q))).filter { matches(q, it) }.take(3)

    private val generic = setOf(
        "cualquier", "cualquiera", "alguna", "algun", "algunas", "algunos", "algo", "cosa", "cancion", "canciones", "rola",
        "rolas", "tema", "temas", "musica", "musiquita", "exito", "exitos", "mejores", "mejor", "de", "del", "la", "las",
        "el", "los", "una", "un", "unas", "unos", "lo", "mas", "su", "sus", "otra", "otro",
    )

    /** La busqueda sin palabras de relleno ("cualquier canción de X" -> "X"); null si no cambia o no queda nada. */
    fun simplify(query: String): String? {
        val words = query.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
        val kept = words.filter { Wake.norm(it) !in generic }
        if (kept.isEmpty() || kept.size == words.size) return null
        return kept.joinToString(" ")
    }

    private fun lookup(body: ByteArray) = Http.post(
        "https://labs.api.listenbrainz.org/spotify-id-from-metadata/json",
        mapOf("Content-Type" to "application/json", "Accept" to "application/json"),
        body, connectMs = 8_000, readMs = 10_000,
    )

    /** Lee a la vez el titulo y el album de cada id en su pagina publica (null si no se pudo). */
    private fun pages(ids: List<String>): List<Page?> {
        val pool = Executors.newFixedThreadPool(ids.size)
        try {
            val tasks = ids.map { id ->
                Callable {
                    try {
                        val (code, html) = Http.scan(
                            "https://open.spotify.com/track/$id",
                            mapOf("User-Agent" to UA),
                            maxChars = 120_000, readMs = 6_000,
                        ) { descRe.containsMatchIn(it) }
                        if (code in 200..299) parsePage(html) else null
                    } catch (_: Exception) {
                        null
                    }
                }
            }
            return pool.invokeAll(tasks, 7, TimeUnit.SECONDS).map { f ->
                try {
                    if (f.isCancelled) null else f.get()
                } catch (_: Exception) {
                    null
                }
            }
        } finally {
            pool.shutdownNow()
        }
    }

    /** Con un reintento si se corta la conexion (pasa a veces con datos moviles). */
    private fun get(url: String): String {
        val r = try {
            Http.get(url, connectMs = 8_000, readMs = 10_000)
        } catch (_: java.io.IOException) {
            Http.get(url, connectMs = 8_000, readMs = 10_000)
        }
        if (!r.ok) throw IllegalStateException("HTTP ${r.code}")
        return r.text()
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    // ---------------------------------------------------------------- Partes sin red (probadas)

    fun parseDeezerSearch(json: String): List<Song> {
        val data = JSONObject(json).optJSONArray("data") ?: return emptyList()
        val out = ArrayList<Song>()
        for (i in 0 until data.length()) {
            val t = data.optJSONObject(i) ?: continue
            if (t.optString("type", "track") != "track") continue
            val id = t.optLong("id", 0)
            val title = t.optString("title").trim()
            val artist = t.optJSONObject("artist")?.optString("name")?.trim().orEmpty()
            if (id <= 0 || title.isEmpty() || artist.isEmpty()) continue
            out += Song(
                deezerId = id,
                title = title,
                shortTitle = t.optString("title_short").trim().ifEmpty { title },
                artist = artist,
                album = t.optJSONObject("album")?.optString("title")?.trim().orEmpty(),
                seconds = t.optInt("duration", 0),
            )
        }
        return out
    }

    /** Todos los artistas de la cancion, el principal primero ("Luis Fonsi", "Daddy Yankee"). */
    fun parseContributors(json: String): List<String> {
        val o = JSONObject(json)
        val list = ArrayList<String>()
        o.optJSONObject("artist")?.optString("name")?.trim()?.takeIf { it.isNotEmpty() }?.let { list += it }
        val c = o.optJSONArray("contributors") ?: JSONArray()
        for (i in 0 until c.length()) {
            val name = c.optJSONObject(i)?.optString("name")?.trim().orEmpty()
            if (name.isNotEmpty() && list.none { it.equals(name, ignoreCase = true) }) list += name
        }
        return list
    }

    /** "Hips Don't Lie (feat. Wyclef Jean)" -> ["Wyclef Jean"]. */
    fun featured(title: String): List<String> {
        val m = Regex("(?i)[(\\[](?:feat\\.?|ft\\.?|featuring|con|with)\\s+([^)\\]]+)[)\\]]").find(title) ?: return emptyList()
        return m.groupValues[1].split(Regex("\\s*(?:,|&|\\by\\b|\\band\\b)\\s*")).map { it.trim() }.filter { it.isNotEmpty() }
    }

    /**
     * Formas de escribir a los artistas, porque ListenBrainz las busca tal cual:
     * "Luis Fonsi, Daddy Yankee", "Luis Fonsi & Daddy Yankee", "Luis Fonsi feat. Daddy Yankee", "Luis Fonsi".
     */
    fun lookups(song: Song, artists: List<String>): List<Lookup> {
        val names = artists.ifEmpty { listOf(song.artist) }
        val credits = LinkedHashSet<String>()
        credits += names.joinToString(", ")
        if (names.size >= 2) {
            credits += names.joinToString(" & ")
            credits += names.first() + " feat. " + names.drop(1).joinToString(", ")
            credits += names.take(2).joinToString(", ")
        }
        credits += names.first()
        val titles = LinkedHashSet<String>()
        titles += song.shortTitle
        titles += song.title
        return titles.flatMap { t -> credits.map { a -> Lookup(a, t, song.album) } }
    }

    fun buildLookupBody(asks: List<Lookup>): String {
        val a = JSONArray()
        for (l in asks) {
            a.put(JSONObject().put("artist_name", l.artist).put("release_name", l.album).put("track_name", l.track))
        }
        return a.toString()
    }

    /** Los ids de Spotify de cada consulta, en el mismo orden (lista vacia si no hubo). */
    fun parseLookupIds(json: String): List<List<String>> {
        val a = JSONArray(json)
        return (0 until a.length()).map { i ->
            val ids = a.optJSONObject(i)?.optJSONArray("spotify_track_ids") ?: JSONArray()
            (0 until ids.length()).map { ids.optString(it) }.filter { isTrackId(it) }
        }
    }

    /** Lo que dice la pagina de Spotify de una cancion: "Despacito" · album "VIDA" · "Song". */
    data class Page(val title: String, val album: String, val kind: String)

    private val titleRe = Regex("<meta property=\"og:title\" content=\"([^\"]*)\"")
    private val descRe = Regex("<meta property=\"og:description\" content=\"([^\"]*)\"")

    fun parsePage(html: CharSequence): Page? {
        val title = titleRe.find(html)?.groupValues?.get(1)?.let { unescape(it) } ?: return null
        val desc = descRe.find(html)?.groupValues?.get(1)?.let { unescape(it) } ?: return null
        // "Luis Fonsi, Daddy Yankee · VIDA · Song · 2019"
        val parts = desc.split(" · ")
        return Page(title, parts.getOrNull(1).orEmpty(), parts.getOrNull(2).orEmpty())
    }

    private fun unescape(s: String): String = s
        .replace(Regex("&#x([0-9a-fA-F]+);")) { m -> m.groupValues[1].toInt(16).toChar().toString() }
        .replace(Regex("&#([0-9]+);")) { m -> m.groupValues[1].toInt().toChar().toString() }
        .replace("&quot;", "\"").replace("&apos;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")

    /**
     * Cual id usar: de los que de verdad son esa cancion, el del mismo album que en Deezer;
     * si no, el que es cancion (no video); si no, el primero. Null si ninguno es esa cancion.
     * Si no se pudo leer ninguna pagina, se confia en el primero.
     */
    fun pick(song: Song, ids: List<String>, pages: List<Page?>): String? {
        val known = ids.indices.filter { pages.getOrNull(it) != null }
        if (known.isEmpty()) return ids.firstOrNull()
        val same = known.filter { sameTitle(song, pages[it]!!.title) }
        if (same.isEmpty()) return null
        val album = Wake.norm(song.album)
        return ids[
            same.firstOrNull { album.isNotEmpty() && Wake.norm(pages[it]!!.album) == album }
                ?: same.firstOrNull { pages[it]!!.kind.equals("Song", true) || pages[it]!!.kind.equals("Canción", true) }
                ?: same.first()
        ]
    }

    private fun sameTitle(song: Song, title: String): Boolean {
        val want = tokens(song.shortTitle.replace(featRe, ""))
        val got = tokens(title.replace(featRe, ""))
        if (want.isEmpty() || got.isEmpty()) return true
        return want.count { w -> got.any { same(w, it) } } * 2 >= want.size
    }

    fun isTrackId(id: String) = id.length == 22 && id.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' }

    // ---------------------------------------------------------------- ¿Es lo que pediste?

    private val stop = setOf(
        "de", "del", "la", "el", "los", "las", "lo", "un", "una", "y", "e", "a", "en", "con", "por", "para", "que",
        "the", "of", "and", "feat", "ft", "cancion", "musica", "rola", "tema",
    )

    private fun tokens(s: String) = Wake.norm(s).split(" ").filter { it.isNotEmpty() && it !in stop }

    /**
     * Que la cancion que encontro Deezer se parezca a lo que pediste: alguna palabra del titulo,
     * o la mitad de las palabras entre titulo, artista y album ("pon a Bad Bunny").
     */
    fun matches(query: String, song: Song): Boolean {
        val q = tokens(query)
        if (q.isEmpty()) return true
        val title = tokens(song.title)
        if (q.any { w -> title.any { same(w, it) } }) return true
        val all = title + tokens(song.artist) + tokens(song.album)
        return q.count { w -> all.any { same(w, it) } } * 2 >= q.size
    }

    private fun same(a: String, b: String): Boolean {
        if (a == b) return true
        if (minOf(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) return true
        if (minOf(a.length, b.length) < 5) return false
        return distance(a, b) <= if (minOf(a.length, b.length) >= 8) 2 else 1
    }

    private fun distance(a: String, b: String): Int {
        var prev = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            val cur = IntArray(b.length + 1)
            cur[0] = i
            for (j in 1..b.length) {
                cur[j] = minOf(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
            }
            prev = cur
        }
        return prev[b.length]
    }
}
