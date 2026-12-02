package com.gaby.dormirtareas

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ParsersTest {

    @Test
    fun packages() {
        val out = """
            package:com.whatsapp
            package:com.spotify.music
            package:bad;rm -rf

            basura
        """.trimIndent()
        assertEquals(setOf("com.whatsapp", "com.spotify.music"), Parsers.packages(out))
    }

    @Test
    fun ramSumsAllProcessesOfAPackage() {
        val ps = """
              RSS NAME
            12000 init
           150000 com.whatsapp
            50000 com.whatsapp:pushservice
           300000 com.spotify.music
                0 com.zombie
           900000 system_server
        """.trimIndent()
        val ram = Parsers.ramByPackage(ps, setOf("com.whatsapp", "com.spotify.music", "com.zombie", "com.notrunning"))
        assertEquals(mapOf("com.whatsapp" to 200000L, "com.spotify.music" to 300000L), ram)
    }

    @Test
    fun componentPackages() {
        assertEquals(
            setOf("com.a", "com.b"),
            Parsers.componentPackages("com.a/.Svc:com.b/com.b.Other")
        )
        assertEquals(setOf("com.touchtype.swiftkey"),
            Parsers.componentPackages("com.touchtype.swiftkey/com.touchtype.KeyboardService"))
        assertTrue(Parsers.componentPackages("null").isEmpty())
        assertTrue(Parsers.componentPackages("").isEmpty())
    }

    @Test
    fun homePackage() {
        val out = """
            priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true
            com.teslacoilsw.launcher/com.teslacoilsw.launcher.NovaLauncher
        """.trimIndent()
        assertEquals("com.teslacoilsw.launcher", Parsers.homePackage(out))
        assertNull(Parsers.homePackage("No activity found"))
    }

    @Test
    fun playingMediaOnlyReturnsPlayingSessions() {
        val out = """
            Sessions Stack - have 3 sessions:
              Spotify com.spotify.music/Spotify (userId=0)
                ownerPid=1234, ownerUid=10200, userId=0
                package=com.spotify.music
                active=true
                state=PlaybackState {state=3, position=1000, buffered position=0, speed=1.0}
              YT com.google.android.youtube/YT (userId=0)
                package=com.google.android.youtube
                state=PlaybackState {state=2, position=0, buffered position=0, speed=0.0}
              Podcast app.podcast/Podcast (userId=0)
                package=app.podcast
                state=PlaybackState {state=PLAYING(3), position=0, buffered position=0, speed=1.0}
              Radio app.radio/Radio (userId=0)
                package=app.radio
                state=PlaybackState {state=PLAYING, position=0}
              Old app.old/Old (userId=0)
                package=app.old
                state=PlaybackState {state=30, position=0}
        """.trimIndent()
        assertEquals(setOf("com.spotify.music", "app.podcast", "app.radio"), Parsers.playingMedia(out))
    }

    @Test
    fun wallpaper() {
        val out = "  mWallpaperComponent=ComponentInfo{com.live.wall/com.live.wall.Service}\n" +
            "  mWallpaperComponent=ComponentInfo{com.android.systemui/com.android.systemui.ImageWallpaper}"
        assertEquals(setOf("com.live.wall", "com.android.systemui"), Parsers.wallpaperPackages(out))
    }

    @Test
    fun backgroundRestriction() {
        assertTrue(Parsers.isBackgroundRestricted("RUN_ANY_IN_BACKGROUND: ignore; time=+1d2h ago"))
        assertFalse(Parsers.isBackgroundRestricted("RUN_ANY_IN_BACKGROUND: allow"))
        assertFalse(Parsers.isBackgroundRestricted("No operations."))
    }
}
