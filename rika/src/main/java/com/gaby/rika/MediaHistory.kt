package com.gaby.rika

import org.json.JSONArray
import org.json.JSONObject

/**
 * Las últimas canciones o videos que sonaron (en cualquier app, con [MediaWatch]) o que le
 * pediste a Rika. Sirve para "reproduce la última canción que estaba escuchando".
 */
object MediaHistory {

    /** [asked]: se la pediste a Rika (si no, la vio sonar en [pkg]). */
    data class Track(val title: String, val artist: String, val pkg: String, val at: Long, val asked: Boolean = false) {
        /** Para buscarla de nuevo: "Título Artista". */
        val query get() = listOf(title, artist).filter { it.isNotBlank() }.joinToString(" ")

        /** Para decirla: «Título», de Artista. */
        val spoken get() = "«$title»" + if (artist.isNotBlank()) ", de $artist" else ""

        fun same(o: Track) = Wake.norm(title) == Wake.norm(o.title) && Wake.norm(artist) == Wake.norm(o.artist)
    }

    const val MAX = 12

    /** Lo que pediste a Rika y luego la app muestra con su nombre completo: es la misma. */
    const val MERGE_MS = 5 * 60_000L

    private fun words(s: String) = Wake.norm(cleanTitle(s)).split(' ').filter { it.isNotBlank() }.toSet()

    /**
     * ¿Es la misma canción aunque se escriba distinto? ("Animals" de Martin Garrix pedida a Rika y
     * "Martin Garrix - Animals (Official Video)" como la muestra YouTube).
     */
    fun alike(a: Track, b: Track): Boolean {
        if (a.same(b)) return true
        val ta = words(a.title)
        val tb = words(b.title)
        if (ta.isEmpty() || tb.isEmpty()) return false
        return words(a.query).containsAll(tb) || words(b.query).containsAll(ta)
    }

    /** Agrega al inicio (si ya estaba, se mueve arriba). */
    fun add(list: List<Track>, t: Track): List<Track> {
        if (t.title.isBlank()) return list
        val head = list.firstOrNull()
        // La que pediste a Rika ya empezó a sonar: se queda con el nombre que da la app.
        if (head != null && head.asked && !t.asked && head.pkg == t.pkg && t.at - head.at in 0..MERGE_MS && alike(head, t)) {
            return (listOf(t.copy(asked = true)) + list.drop(1).filterNot { it.same(t) && it.pkg == t.pkg }).take(MAX)
        }
        val rest = list.filterNot { it.same(t) && it.pkg == t.pkg }
        val keepAsked = list.firstOrNull { it.same(t) && it.pkg == t.pkg }?.asked == true
        return (listOf(t.copy(asked = t.asked || keepAsked)) + rest).take(MAX)
    }

    /**
     * La "última que estabas escuchando": la más reciente; pero si esa es la que suena ahorita
     * ([playingNow]), la de antes.
     */
    fun last(list: List<Track>, playingNow: Track?): Track? =
        list.firstOrNull { playingNow == null || !alike(it, playingNow) }

    /** Lo que pidió Rika: Spotify la dice como "Despacito, de Luis Fonsi" (título y artista). */
    fun asked(label: String, pkg: String, at: Long): Track {
        val i = label.lastIndexOf(", de ")
        return if (i > 0) Track(label.substring(0, i).trim(), label.substring(i + 5).trim(), pkg, at, asked = true)
        else Track(label.trim(), "", pkg, at, asked = true)
    }

    /** Para volver a buscarla: título limpio y el artista (si no viene ya en el título). */
    fun searchQuery(t: Track): String {
        val title = cleanTitle(t.title)
        val artist = t.artist.replace(Regex("(?i)\\s*-\\s*topic$|vevo$"), "").trim()
        val a = Wake.norm(artist)
        return if (a.isEmpty() || Wake.norm(title).contains(a)) title else "$title $artist"
    }

    fun encode(list: List<Track>): String = JSONArray().apply {
        list.forEach {
            put(JSONObject().put("t", it.title).put("a", it.artist).put("p", it.pkg).put("at", it.at).put("q", it.asked))
        }
    }.toString()

    fun decode(s: String): List<Track> = try {
        val arr = JSONArray(s)
        (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            Track(o.optString("t"), o.optString("a"), o.optString("p"), o.optLong("at"), o.optBoolean("q"))
                .takeIf { it.title.isNotBlank() }
        }
    } catch (_: Exception) {
        emptyList()
    }

    /** Titulos de video tipo "Bad Bunny - DtMF (Video Oficial)": se quita lo que estorba para buscarla. */
    fun cleanTitle(title: String): String = title
        .replace(Regex("(?i)\\s*[(\\[][^)\\]]*(?:official|oficial|video|audio|lyric|letra|visualizer|4k|hd)[^)\\]]*[)\\]]"), "")
        .replace(Regex("\\s+"), " ")
        .trim()
}
