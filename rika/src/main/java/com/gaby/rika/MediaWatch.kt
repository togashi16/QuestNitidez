package com.gaby.rika

import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSession
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.service.notification.NotificationListenerService

/**
 * Para saber qué suena en cualquier app (Spotify, YouTube, YouTube Music, la música del celular...)
 * y controlarla directo: pausa, siguiente, continuar. Android solo lo deja con el "acceso a
 * notificaciones"; Rika no lee tus notificaciones, solo usa ese permiso para ver la música.
 */
class MediaWatch : NotificationListenerService() {

    private val main = Handler(Looper.getMainLooper())
    private val watched = HashMap<MediaSession.Token, Pair<MediaController, MediaController.Callback>>()
    private var sessions: MediaSessionManager.OnActiveSessionsChangedListener? = null

    override fun onListenerConnected() {
        super.onListenerConnected()
        val msm = getSystemService(MediaSessionManager::class.java) ?: return
        val me = ComponentName(this, MediaWatch::class.java)
        val l = MediaSessionManager.OnActiveSessionsChangedListener { list -> watch(list.orEmpty()) }
        sessions = l
        try {
            msm.addOnActiveSessionsChangedListener(l, me, main)
            watch(msm.getActiveSessions(me))
        } catch (_: Exception) {
        }
    }

    override fun onListenerDisconnected() {
        stopWatching()
        super.onListenerDisconnected()
    }

    override fun onDestroy() {
        stopWatching()
        super.onDestroy()
    }

    private fun stopWatching() {
        sessions?.let { l -> try { getSystemService(MediaSessionManager::class.java)?.removeOnActiveSessionsChangedListener(l) } catch (_: Exception) {} }
        sessions = null
        watched.values.forEach { (c, cb) -> try { c.unregisterCallback(cb) } catch (_: Exception) {} }
        watched.clear()
    }

    private fun watch(list: List<MediaController>) {
        val keys = list.map { it.sessionToken }.toSet()
        watched.keys.filter { it !in keys }.forEach { k ->
            watched.remove(k)?.let { (c, cb) -> try { c.unregisterCallback(cb) } catch (_: Exception) {} }
        }
        for (c in list) {
            if (c.packageName == packageName) continue
            val key = c.sessionToken
            if (key in watched) continue
            val cb = object : MediaController.Callback() {
                override fun onMetadataChanged(metadata: MediaMetadata?) = note(c)
                override fun onPlaybackStateChanged(state: PlaybackState?) = note(c)
            }
            try {
                c.registerCallback(cb, main)
                watched[key] = c to cb
            } catch (_: Exception) {
            }
            note(c)
        }
    }

    /** Si esta sonando, se anota en el historial. */
    private fun note(c: MediaController) {
        if (c.playbackState?.state != PlaybackState.STATE_PLAYING) return
        trackOf(c)?.let { record(this, it) }
    }

    companion object {
        private val lock = Any()

        fun component(ctx: Context) = ComponentName(ctx, MediaWatch::class.java)

        /** ¿Le diste el acceso a notificaciones? */
        fun enabled(ctx: Context): Boolean = try {
            if (Build.VERSION.SDK_INT >= 27) {
                ctx.getSystemService(NotificationManager::class.java).isNotificationListenerAccessGranted(component(ctx))
            } else {
                Settings.Secure.getString(ctx.contentResolver, "enabled_notification_listeners")
                    ?.contains(component(ctx).flattenToString()) == true
            }
        } catch (_: Exception) {
            false
        }

        /** Las apps con música o video abiertos (la más reciente primero); vacío sin el permiso. */
        fun controllers(ctx: Context): List<MediaController> = try {
            ctx.getSystemService(MediaSessionManager::class.java)
                ?.getActiveSessions(component(ctx))
                ?.filter { it.packageName != ctx.packageName }
                .orEmpty()
        } catch (_: Exception) {
            emptyList()
        }

        fun isPlaying(c: MediaController) = c.playbackState?.state.let {
            it == PlaybackState.STATE_PLAYING || it == PlaybackState.STATE_BUFFERING
        }

        fun trackOf(c: MediaController): MediaHistory.Track? {
            val m = c.metadata ?: return null
            val title = (m.getString(MediaMetadata.METADATA_KEY_TITLE) ?: m.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE))
                ?.trim().orEmpty()
            if (title.isBlank()) return null
            val artist = (m.getString(MediaMetadata.METADATA_KEY_ARTIST) ?: m.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
                ?: m.getString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE))?.trim().orEmpty()
            return MediaHistory.Track(title, artist, c.packageName, System.currentTimeMillis())
        }

        /** Anota una canción (vista sonar o pedida a Rika). */
        fun record(ctx: Context, t: MediaHistory.Track) {
            synchronized(lock) {
                val prefs = Prefs(ctx)
                val list = MediaHistory.decode(prefs.mediaHistory)
                val head = list.firstOrNull()
                // La misma que ya estaba hasta arriba hace menos de un minuto: no se reescribe a cada rato.
                if (head != null && head.same(t) && head.pkg == t.pkg && !t.asked && t.at - head.at < 60_000) return
                prefs.mediaHistory = MediaHistory.encode(MediaHistory.add(list, t))
            }
        }

        fun history(ctx: Context): List<MediaHistory.Track> = MediaHistory.decode(Prefs(ctx).mediaHistory)
    }
}
