package com.gaby.rika

import android.app.SearchManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.session.MediaController
import android.media.session.PlaybackState
import android.net.Uri
import android.provider.MediaStore
import android.view.KeyEvent
import com.gaby.rika.MediaCmd.App

/** Pone musica y videos en YouTube, YouTube Music o Spotify, y maneja pausa/siguiente/volumen. */
class Music(private val ctx: Context, private val prefs: Prefs) {

    /**
     * Lo que se va a abrir. [retry]: Spotify a veces solo abre y no reproduce si estaba
     * cerrado; si a los segundos no suena nada, se le vuelve a pedir. [pressPlay]: si a los
     * [pressAfterMs] no suena nada, le da play. [note]: que se encontro (para el historial).
     * [videos]: los videos encontrados (para ponerlos en la pantalla de bloqueo). [alt]: otra
     * forma de pedirlo que a veces arranca sola (Spotify con ":play"), para el reintento.
     */
    data class Plan(
        val target: AppLauncher.Target,
        val app: App,
        val title: String?,
        val missing: App?,
        val retry: Boolean,
        val pressPlay: Boolean,
        val pressAfterMs: Long = 3_000,
        val note: String? = null,
        val videos: List<YouTube.Video> = emptyList(),
        val alt: AppLauncher.Target? = null,
    )

    private val pm = ctx.packageManager
    private val am = ctx.getSystemService(AudioManager::class.java)

    fun installed(app: App): Boolean = pm.getLaunchIntentForPackage(app.pkg) != null

    /** La app a usar: la que pediste; si no dijiste, la ultima que usaste, Spotify o YouTube. */
    fun choose(wanted: App?, video: Boolean): Pair<App, App?> {
        if (wanted != null) {
            if (installed(wanted)) return wanted to null
            val alt = if (wanted == App.SPOTIFY && installed(App.YOUTUBE_MUSIC) && !video) App.YOUTUBE_MUSIC else App.YOUTUBE
            return alt to wanted
        }
        if (video) return App.YOUTUBE to null
        val last = App.values().firstOrNull { it.name == prefs.lastPlayer }
        val order = listOfNotNull(last, App.SPOTIFY, App.YOUTUBE, App.YOUTUBE_MUSIC)
        return (order.firstOrNull { installed(it) } ?: App.YOUTUBE) to null
    }

    /** Prepara que abrir (busca el video en YouTube): bloquea, llamarlo en segundo plano. */
    fun prepare(cmd: MediaCmd.Cmd.Play): Plan {
        val (app, missing) = choose(cmd.app, cmd.video)
        if (cmd.app != null && missing == null) prefs.lastPlayer = cmd.app.name
        val q = cmd.query.trim()
        if (q.isEmpty()) {
            val open = pm.getLaunchIntentForPackage(app.pkg) ?: Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com"))
            return Plan(target(app, open), app, null, missing, retry = false, pressPlay = app != App.YOUTUBE)
        }
        return when (app) {
            App.SPOTIFY -> spotify(q, missing)
            App.YOUTUBE_MUSIC -> {
                // Primero el video exacto (se reproduce solo); si no se encontro, que YouTube Music lo busque.
                val vs = YouTube.searchMany(q, prefs)
                val play = playFromSearch(App.YOUTUBE_MUSIC, q)
                if (vs.isEmpty() && resolves(play)) Plan(target(app, play), app, null, missing, retry = true, pressPlay = false)
                else youtube(q, vs, music = true, missing = missing)
            }
            App.YOUTUBE -> youtube(q, YouTube.searchMany(q, prefs), music = false, missing = missing)
        }
    }

    /**
     * Spotify no reproduce lo que le piden otras apps (solo abre su buscador), pero si abre y
     * reproduce el enlace directo de una cancion: se busca ese enlace ([SpotifyLink]).
     */
    private fun spotify(q: String, missing: App?): Plan {
        val app = App.SPOTIFY
        val found = try {
            SpotifyLink.find(q)
        } catch (_: Exception) {
            null
        }
        if (found != null) {
            val track = view(Uri.parse(found.uri), app.pkg)
            if (resolves(track)) {
                // "spotify:track:ID:play": segun usuarios de Spotify, asi arranca sola; si no la entiende,
                // la primera vez se usa el enlace normal (el que se sabe que abre la cancion).
                val autoplay = view(Uri.parse(found.uri + ":play"), app.pkg)
                return Plan(target(app, track), app, found.label, missing, retry = true, pressPlay = false,
                    note = "🎵 Encontré «${found.label}» en Spotify", alt = target(app, autoplay))
            }
        }
        val note = "⚠ No encontré «$q» exacta para Spotify; la busco ahí (tócala si no empieza sola)"
        val play = playFromSearch(app, q)
        if (resolves(play)) return Plan(target(app, play), app, null, missing, retry = true, pressPlay = false, note = note)
        return Plan(target(app, view(Uri.parse("spotify:search:" + Uri.encode(q)), app.pkg)), app, null, missing,
            retry = false, pressPlay = false, note = note)
    }

    /** "busca X en YouTube": abre los resultados sin reproducir. */
    fun prepareSearch(cmd: MediaCmd.Cmd.Search): Plan {
        val (app, missing) = choose(cmd.app, video = cmd.app == App.YOUTUBE)
        val i = when (app) {
            App.SPOTIFY -> Intent(Intent.ACTION_VIEW, Uri.parse("spotify:search:" + Uri.encode(cmd.query))).setPackage(app.pkg)
            else -> Intent(Intent.ACTION_SEARCH).setPackage(app.pkg).putExtra(SearchManager.QUERY, cmd.query)
                .takeIf { resolves(it) }
                ?: Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/results?search_query=" + Uri.encode(cmd.query)))
        }
        return Plan(target(app, i), app, null, missing, retry = false, pressPlay = false)
    }

    private fun youtube(q: String, vs: List<YouTube.Video>, music: Boolean, missing: App?): Plan {
        val app = if (music) App.YOUTUBE_MUSIC else App.YOUTUBE
        val v = vs.firstOrNull()
        val pkg = app.pkg.takeIf { installed(app) }
        val results = Uri.parse("https://www.youtube.com/results?search_query=" + Uri.encode(q))
        val options = if (v != null) {
            val watch = Uri.parse(if (music) "https://music.youtube.com/watch?v=${v.id}" else "https://www.youtube.com/watch?v=${v.id}")
            listOf(view(watch, pkg), view(Uri.parse("https://www.youtube.com/watch?v=${v.id}"), pkg), view(watch, null))
        } else {
            listOfNotNull(
                if (!music && pkg != null) Intent(Intent.ACTION_SEARCH).setPackage(pkg).putExtra(SearchManager.QUERY, q) else null,
                view(results, pkg),
                view(results, null),
            )
        }
        // La primera que alguna app sepa abrir (si no, el navegador).
        val i = options.firstOrNull { resolves(it) } ?: options.last()
        val title = v?.title?.let { shortTitle(it) }
        val note = if (v != null) "🎵 Encontré «${title ?: v.id}» en YouTube"
        else "⚠ No pude buscar «$q» en YouTube; abro los resultados"
        // Si a los segundos el video no arranco solo, se le da play.
        return Plan(target(app, i), app, title, missing, retry = false, pressPlay = v != null && pkg != null,
            pressAfterMs = 6_000, note = note, videos = vs)
    }

    private fun view(uri: Uri, pkg: String?) = Intent(Intent.ACTION_VIEW, uri).apply { if (pkg != null) setPackage(pkg) }

    private fun playFromSearch(app: App, q: String) = Intent(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH)
        .setPackage(app.pkg)
        .putExtra(SearchManager.QUERY, q)
        .putExtra(MediaStore.EXTRA_MEDIA_FOCUS, "vnd.android.cursor.item/*")

    @Suppress("DEPRECATION")
    private fun resolves(i: Intent) = try {
        pm.resolveActivity(i, PackageManager.MATCH_DEFAULT_ONLY) != null
    } catch (_: Exception) {
        false
    }

    private fun target(app: App, i: Intent) = AppLauncher.Target(app.label, i, app.pkg)

    fun isPlaying(): Boolean = try { am.isMusicActive } catch (_: Exception) { false }

    /** ¿Suena algo? Con [MediaWatch], lo que diga la app; si no, si suena audio multimedia. */
    fun playingNow(): Boolean {
        val cs = MediaWatch.controllers(ctx)
        if (cs.any { MediaWatch.isPlaying(it) }) return true
        // Con el permiso, las apps dicen si estan en pausa; sin el, se ve si suena audio.
        return cs.isEmpty() && isPlaying()
    }

    /** La app a la que van las ordenes: la que suena, o la ultima que sono ([app] si la dijiste). */
    fun target(app: App? = null): MediaController? {
        val cs = MediaWatch.controllers(ctx)
        if (app != null) return cs.firstOrNull { it.packageName == app.pkg }
        return cs.firstOrNull { MediaWatch.isPlaying(it) }
            ?: cs.firstOrNull { it.playbackState?.state == PlaybackState.STATE_PAUSED }
            ?: cs.firstOrNull()
    }

    /**
     * Pausa, play, siguiente o anterior directo en la app (con [MediaWatch]); si no hay permiso o
     * no se encontro la app, con las teclas multimedia (van a la ultima app que sono).
     * Devuelve false si pediste una app que no esta abierta.
     */
    fun control(k: MediaCmd.Key, app: App? = null): Boolean {
        val c = target(app)
        if (c == null) {
            if (app != null && MediaWatch.enabled(ctx)) return false
            key(k)
            return true
        }
        try {
            val t = c.transportControls
            when (k) {
                MediaCmd.Key.PAUSE -> t.pause()
                MediaCmd.Key.RESUME -> t.play()
                MediaCmd.Key.NEXT -> t.skipToNext()
                MediaCmd.Key.PREVIOUS -> t.skipToPrevious()
            }
        } catch (_: Exception) {
            key(k)
        }
        return true
    }

    /** Pausa, play, siguiente o anterior en la app que este sonando (teclas multimedia). */
    fun key(k: MediaCmd.Key) {
        val code = when (k) {
            MediaCmd.Key.PAUSE -> KeyEvent.KEYCODE_MEDIA_PAUSE
            MediaCmd.Key.RESUME -> KeyEvent.KEYCODE_MEDIA_PLAY
            MediaCmd.Key.NEXT -> KeyEvent.KEYCODE_MEDIA_NEXT
            MediaCmd.Key.PREVIOUS -> KeyEvent.KEYCODE_MEDIA_PREVIOUS
        }
        try {
            am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
            am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
        } catch (_: Exception) {
        }
    }

    /** Volumen multimedia del celular; devuelve el nuevo % (muestra la barrita de volumen). */
    fun mediaVolume(level: MediaCmd.Level): Int {
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        val cur = am.getStreamVolume(AudioManager.STREAM_MUSIC)
        val step = maxOf(1, Math.round(max * 0.15f))
        val target = when (level) {
            MediaCmd.Level.Up -> cur + step
            MediaCmd.Level.Down -> cur - step
            MediaCmd.Level.Max -> max
            is MediaCmd.Level.Percent -> Math.round(max * level.pct / 100f)
        }.coerceIn(0, max)
        try {
            am.setStreamVolume(AudioManager.STREAM_MUSIC, target, AudioManager.FLAG_SHOW_UI)
        } catch (_: Exception) {
        }
        return Math.round(target * 100f / max)
    }

    companion object {
        /** "Bad Bunny - Tití Me Preguntó (Video Oficial) | Un Verano Sin Ti" -> "Bad Bunny - Tití Me Preguntó". */
        fun shortTitle(t: String): String {
            var s = t.replace(Regex("\\[[^\\]]*]|\\([^)]*\\)|【[^】]*】"), " ")
            s = s.substringBefore(" | ").substringBefore(" // ")
            s = s.replace(Regex("(?i)\\b(official|oficial)\\s+(music\\s+)?(video|audio|lyric video)\\b"), " ")
            s = s.replace(Regex("[\"“”«»#]"), "").replace(Regex("\\s+"), " ").trim().trimEnd('-', '–', ',', ' ')
            return if (s.length > 70) s.take(70).substringBeforeLast(' ') else s
        }

        /** Lo que dice Rika antes de poner la musica. */
        fun announce(plan: Plan, query: String): String {
            val what = plan.title?.let { "«${it.take(80)}»" } ?: query.takeIf { it.isNotBlank() }?.let { "«$it»" }
            val prefix = plan.missing?.let { "No tienes ${it.label}, así que " } ?: ""
            return when {
                what == null && prefix.isEmpty() -> "[excited] ¡Va! Abro ${plan.app.label}."
                what == null -> "[happy] ${prefix}abro ${plan.app.label}."
                prefix.isEmpty() -> "[excited] ¡Va! Te pongo $what en ${plan.app.label}."
                else -> "[happy] ${prefix}te pongo $what en ${plan.app.label}."
            }
        }
    }
}
