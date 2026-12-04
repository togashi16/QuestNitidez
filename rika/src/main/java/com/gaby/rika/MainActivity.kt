package com.gaby.rika

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.text.method.LinkMovementMethod
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import java.util.Locale
import java.util.concurrent.Executors

/** Pantalla de Rika: encenderla/cerrarla, escribirle, y poner las llaves de Gemini y Fish Audio. */
class MainActivity : Activity() {

    private lateinit var prefs: Prefs
    private lateinit var statusView: TextView
    private lateinit var heardView: TextView
    private lateinit var logView: TextView
    private lateinit var toggle: Button
    private lateinit var askBtn: Button
    private lateinit var questionInput: EditText
    private lateinit var geminiKey: EditText
    private lateinit var geminiModel: EditText
    private lateinit var fishKey: EditText
    private lateinit var fishVoice: EditText
    private lateinit var fishModel: EditText
    private lateinit var webSearch: CheckBox
    private lateinit var muteBeep: CheckBox
    private lateinit var offlineAsr: CheckBox
    private lateinit var appsStatus: TextView
    private lateinit var lockStatusView: TextView
    private lateinit var lockButton: Button
    private lateinit var closeStatus: TextView
    private lateinit var mediaStatus: TextView
    private lateinit var cityInput: EditText
    private lateinit var weatherStatus: TextView
    private lateinit var levelBar: ProgressBar
    private lateinit var volLabel: TextView
    private lateinit var volBar: SeekBar
    private lateinit var boostLabel: TextView
    private lateinit var boostBar: SeekBar
    private lateinit var micLabel: TextView
    private lateinit var gainLabel: TextView
    private lateinit var gainBar: SeekBar
    private lateinit var earsView: TextView
    private lateinit var lockStatus: TextView
    private lateinit var lockCheck: CheckBox
    private lateinit var strictLabel: TextView
    private lateinit var strictBar: SeekBar
    private var trainer: VoiceTrainer? = null
    private var micTest: MicTest? = null
    private lateinit var recognizerLabel: TextView
    private val onLevel: (Float) -> Unit = { levelBar.progress = (it * 100).toInt() }
    private val io = Executors.newSingleThreadExecutor()
    private var testVoice: Voice? = null
    private var afterPermission: (() -> Unit)? = null
    private val onState: () -> Unit = { refresh() }

    // Colores
    private val bg = Color.parseColor("#1B1022")
    private val card = Color.parseColor("#2B1A35")
    private val accent = Color.parseColor("#FF6FB5")
    private val accent2 = Color.parseColor("#FFD166")
    private val fg = Color.parseColor("#F6EEF9")
    private val muted = Color.parseColor("#B9A6C6")
    private val field = Color.parseColor("#22152B")

    private val testText =
        "[excited] ¡Hola, hola! Soy Rika, tu asistente. Cuando me necesites, di «Mia» y pregúntame lo que quieras."

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        if (!RikaService.running) Ears.restoreVolume(this, prefs)
        window.statusBarColor = bg
        setContentView(buildUi())
        loadSettings()
    }

    override fun onResume() {
        super.onResume()
        visible = true
        RikaState.listen(onState)
        RikaState.listenLevel(onLevel)
        refresh()
        showSound(syncBars = true)
        showLock(syncBars = true)
    }

    override fun onPause() {
        visible = false
        RikaState.unlisten(onState)
        RikaState.unlistenLevel(onLevel)
        saveSettings(notifyService = false)
        super.onPause()
    }

    override fun onDestroy() {
        micTest?.let {
            it.cancel()
            if (RikaService.running) try {
                startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_RELEASE))
            } catch (_: Exception) {
            }
        }
        micTest = null
        trainer?.let {
            // Se cerro la app a media prueba de voz: que Rika vuelva a escuchar.
            it.cancel()
            if (RikaService.running) try {
                startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_RELEASE))
            } catch (_: Exception) {
            }
        }
        trainer = null
        io.shutdown()
        testVoice?.release()
        super.onDestroy()
    }

    // ---------------- Acciones ----------------

    private fun toggleRika() {
        if (RikaService.running) {
            stopService(Intent(this, RikaService::class.java))
            RikaState.setStatus("Apagada")
            refresh()
        } else {
            send(RikaService.ACTION_START)
        }
    }

    private fun send(action: String, text: String? = null) {
        saveSettings(notifyService = false)
        withPermissions {
            val i = Intent(this, RikaService::class.java).setAction(action)
            text?.let { i.putExtra(RikaService.EXTRA_TEXT, it) }
            try {
                if (RikaService.running) startService(i) else startForegroundService(i)
            } catch (e: Exception) {
                toast("No pude encender a Rika: ${e.message}")
            }
            main { refresh() }
        }
    }

    private fun sendTyped() {
        val q = questionInput.text.toString().trim()
        if (q.isEmpty()) return
        questionInput.setText("")
        send(RikaService.ACTION_TYPE, q)
    }

    private fun testVoice() {
        saveSettings(notifyService = false)
        if (RikaService.running) {
            send(RikaService.ACTION_SAY, testText)
            return
        }
        val v = testVoice ?: Voice(this, prefs).also { testVoice = it }
        RikaState.add("Probando la voz…")
        v.speak(testText) { err ->
            RikaState.add(if (err != null) "⚠ Voz de Fish Audio: $err (usé la voz del celular)" else "✔ ¡La voz de Fish Audio funciona!")
        }
    }

    private fun batteryOptimization() {
        val pm = getSystemService(PowerManager::class.java)
        if (pm.isIgnoringBatteryOptimizations(packageName)) {
            toast("¡Listo! Android ya no duerme a Rika.")
            return
        }
        try {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            try { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } catch (_: Exception) {}
        }
    }

    private fun allowOpeningApps() {
        if (AppLauncher.canOpenApps(this)) {
            toast("¡Listo! Rika ya puede abrir tus apps.")
            return
        }
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            try { startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)) } catch (_: Exception) {}
        }
    }

    private fun openAccessibility() {
        try {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
            toast("Busca «Rika: abrir y cerrar apps» y actívalo.")
        } catch (_: Exception) {
            toast("No pude abrir Accesibilidad. Búscala en Ajustes.")
        }
    }

    private fun openNotificationAccess() {
        val detail = if (Build.VERSION.SDK_INT >= 30) {
            Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, MediaWatch.component(this).flattenToString())
        } else null
        for (i in listOfNotNull(detail, Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))) {
            try {
                startActivity(i)
                toast("Activa «Rika: música en cualquier app».")
                return
            } catch (_: Exception) {
            }
        }
        toast("No pude abrir el acceso a notificaciones. Búscalo en Ajustes.")
    }

    private fun openRikaInfo() {
        try {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            toast("Toca ⋮ (arriba a la derecha) → «Permitir configuración restringida».")
        } catch (_: Exception) {
        }
    }

    // ---------------- Volumen y microfono ----------------

    private fun showSound(syncBars: Boolean = false) {
        if (syncBars) {
            volBar.progress = prefs.voiceVolume
            boostBar.progress = prefs.voiceBoost
            gainBar.progress = prefs.micGain - 10
        }
        volLabel.text = "Volumen de su voz: " +
            if (prefs.voiceVolume == 0) "como esté el celular" else "${prefs.voiceVolume} %"
        boostLabel.text = "Refuerzo extra: " + if (prefs.voiceBoost == 0) "sin refuerzo" else "+${prefs.voiceBoost} dB"
        micLabel.text = "Micrófono: ${Mic.nameOf(this, prefs.micDevice)}"
        recognizerLabel.text = "Reconocedor de voz del micrófono normal: " +
            prefs.normalRecognizer.let { if (it.isEmpty()) "el del celular" else Ears.serviceName(this, it) }
        gainLabel.text = if (Mic.canBoost()) {
            "Sensibilidad: ×" + String.format(Locale("es"), "%.1f", prefs.micGain / 10f) +
                if (prefs.micGain == 10) " (normal)" else ""
        } else {
            "Sensibilidad: necesita Android 13 o más nuevo"
        }
        gainBar.isEnabled = Mic.canBoost()
        gainBar.alpha = if (Mic.canBoost()) 1f else 0.4f
    }

    private fun reloadEars() {
        if (RikaService.running) {
            startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_RELOAD))
        }
    }

    private fun pickMic() {
        val list = Mic.choices(this)
        val names = (listOf("Automático (el que elija Android)") + list.map { it.name }).toTypedArray()
        val keys = listOf("") + list.map { it.key }
        val checked = keys.indexOf(prefs.micDevice).coerceAtLeast(0)
        AlertDialog.Builder(this)
            .setTitle("¿Qué micrófono uso?")
            .setSingleChoiceItems(names, checked) { d, which ->
                d.dismiss()
                prefs.micDevice = keys[which]
                showSound()
                reloadEars()
                val chosen = list.getOrNull(which - 1)
                when {
                    chosen?.bluetooth == true ->
                        toast("Con micrófono Bluetooth, la música en esos audífonos se oye como llamada mientras Rika escucha.")
                    chosen != null && !Mic.canBoost() ->
                        toast("En tu versión de Android, Rika usa ese micrófono cuando Android lo elige (al conectarlo).")
                }
            }
            .setNegativeButton("Cancelar", null)
            .show()
    }

    // ---------------- Solo mi voz ----------------

    private fun showLock(syncBars: Boolean = false) {
        val trained = Voiceprint.decode(prefs.voiceProfile).size
        val ok = Mic.canBoost()
        if (syncBars) strictBar.progress = prefs.voiceStrict - 1
        lockCheck.setOnCheckedChangeListener(null)
        lockCheck.isChecked = prefs.voiceLock && trained > 0 && !prefs.ownMicBroken
        lockCheck.isEnabled = ok && trained > 0
        lockCheck.alpha = if (lockCheck.isEnabled) 1f else 0.4f
        lockCheck.setOnCheckedChangeListener { _, on ->
            prefs.voiceLock = on
            if (on) prefs.ownMicBroken = false // se vuelve a intentar
            showLock()
            reloadEars()
        }
        val (text, good) = when {
            !ok -> "Necesita Android 13 o más nuevo; en este celular Rika contesta a cualquier voz." to false
            trained == 0 -> "Rika todavía no conoce tu voz. Toca «Entrenar mi voz»." to false
            prefs.ownMicBroken -> ("⚠ Tu celular no dejó que Rika use su micrófono con el reconocedor de voz, así que " +
                "contesta a cualquier voz. Toca «Entrenar mi voz» otra vez: ahora prueba todos los reconocedores de tu " +
                "celular y, si ninguno sirve, usa Gemini (con tu llave) para pasar tu voz a texto.") to false
            prefs.voiceLock -> ("✔ Activado: solo te contesta a ti ($trained frases de tu voz). " +
                "Pasa tu voz a texto: ${Ears.pipeName(this, prefs)}.") to true
            else -> "Apagado: contesta a cualquier voz. Ya conoce tu voz; activa la casilla." to false
        }
        lockStatus.text = text
        lockStatus.setTextColor(if (good) accent2 else muted)
        strictLabel.text = "Exigencia: ${Ears.strictName(prefs.voiceStrict)}"
    }

    private fun trainVoice() {
        if (!Mic.canBoost()) {
            toast("«Solo mi voz» necesita Android 13 o más nuevo.")
            return
        }
        withPermissions { openTrainer() }
    }

    private fun openTrainer() {
        val serviceWasOn = RikaService.running
        if (serviceWasOn) startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_HOLD))

        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), dp(8))
        }
        val step = label("", 14f, muted)
        val phrase = label("", 22f, accent, bold = true).apply { setPadding(0, dp(8), 0, dp(8)) }
        val state = label("Preparando…", 15f, fg)
        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = ColorStateList.valueOf(accent)
            progressBackgroundTintList = ColorStateList.valueOf(field)
        }
        box.addView(step)
        box.addView(phrase)
        box.addView(state)
        box.addView(bar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(12)).apply { topMargin = dp(12) })
        box.addView(hint("Habla como le hablas siempre, en un lugar sin ruido (sin tele ni música). Las primeras 3 frases cerca del celular y las otras 3 desde donde le hablas de lejos."))

        var done = false
        val dialog = AlertDialog.Builder(this)
            .setTitle("🎙 Entrenar mi voz")
            .setView(box)
            .setCancelable(false)
            .setNegativeButton("Cancelar", null)
            .create()
        fun close() {
            trainer?.cancel()
            trainer = null
            if (serviceWasOn && RikaService.running) {
                startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_RELEASE))
            }
            showLock()
        }
        dialog.setOnDismissListener { if (!done) close() }
        val t = VoiceTrainer(this, prefs, object : VoiceTrainer.Ui {
            override fun phrase(index: Int, total: Int, text: String, far: Boolean) {
                step.text = "Frase ${index + 1} de $total · " + if (far) "desde lejos (2 o 3 pasos)" else "cerca del celular"
                phrase.text = "«$text»"
            }

            override fun status(text: String) { state.text = text }
            override fun level(v: Float) { bar.progress = (v * 100).toInt() }

            override fun finished(ok: Boolean, message: String) {
                done = true
                close()
                step.text = if (ok) "¡Listo!" else "No se pudo"
                phrase.text = if (ok) "✔ Ya conozco tu voz" else "✖"
                state.text = message
                bar.progress = 0
                RikaState.add((if (ok) "🔒 " else "⚠ ") + message)
                dialog.getButton(AlertDialog.BUTTON_NEGATIVE)?.text = "Cerrar"
            }
        })
        trainer = t
        dialog.show()
        // Un momentito para que Rika suelte el micrófono.
        window.decorView.postDelayed({ if (trainer === t) t.start() }, 700)
    }

    // ---------------- Probar el micrófono normal ----------------

    private fun testNormalMic() = withPermissions { openMicTest() }

    private fun openMicTest() {
        val serviceWasOn = RikaService.running
        if (serviceWasOn) startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_HOLD))
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), dp(8))
        }
        val step = label("", 14f, muted)
        val phrase = label("«Mia, ¿qué hora es?»", 22f, accent, bold = true).apply { setPadding(0, dp(8), 0, dp(8)) }
        val state = label("Preparando…", 15f, fg)
        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = ColorStateList.valueOf(accent)
            progressBackgroundTintList = ColorStateList.valueOf(field)
        }
        box.addView(step)
        box.addView(phrase)
        box.addView(state)
        box.addView(bar, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(12)).apply { topMargin = dp(12) })
        box.addView(hint("Cuando veas «Te escucho», di la frase con tu voz normal. Se prueba con cada reconocedor de voz de tu celular."))
        var done = false
        val dialog = AlertDialog.Builder(this)
            .setTitle("🧪 Probar el micrófono normal")
            .setView(box)
            .setCancelable(false)
            .setNegativeButton("Cancelar", null)
            .create()
        fun close() {
            micTest?.cancel()
            micTest = null
            if (serviceWasOn && RikaService.running) {
                startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_RELEASE))
            }
            showSound()
            offlineAsr.isChecked = prefs.offlineAsr
        }
        dialog.setOnDismissListener { if (!done) close() }
        val t = MicTest(this, prefs, object : MicTest.Ui {
            override fun step(index: Int, total: Int, name: String) {
                step.text = "Prueba ${index + 1} de $total · $name"
                state.text = "Abriendo el reconocedor…"
            }

            override fun status(text: String) { state.text = text }
            override fun level(v: Float) { bar.progress = (v * 100).toInt() }

            override fun finished(ok: Boolean, message: String) {
                done = true
                close()
                step.text = if (ok) "¡Funciona!" else "No se pudo"
                phrase.text = if (ok) "✔" else "✖"
                state.text = message
                bar.progress = 0
                RikaState.add((if (ok) "🎤 " else "⚠ ") + message)
                dialog.getButton(AlertDialog.BUTTON_NEGATIVE)?.text = "Cerrar"
            }
        })
        micTest = t
        dialog.show()
        // Un momentito para que Rika suelte el micrófono.
        window.decorView.postDelayed({ if (micTest === t) t.start() }, 700)
    }

    private fun saveCity() {
        val city = cityInput.text.toString().trim()
        prefs.weatherCity = city
        prefs.weatherPlace = null
        if (city.isEmpty()) {
            refreshWeather()
            toast("Usaré la zona horaria de tu celular para el clima.")
            return
        }
        weatherStatus.text = "Buscando $city…"
        io.execute {
            val p = Weather(prefs).geocode(city)
            runOnUiThread {
                if (p != null) {
                    prefs.weatherPlace = p
                    toast("¡Listo! Clima de: ${p.name} ☀️")
                } else {
                    toast("No encontré «$city». Revisa el internet o prueba otro nombre.")
                }
                refreshWeather()
            }
        }
    }

    private fun useMyLocation() {
        if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION), REQ_LOCATION)
            return
        }
        weatherStatus.text = "Buscando dónde estás…"
        WhereAmI.locate(this) { loc ->
            if (loc == null) {
                toast("No pude saber dónde estás. Activa la ubicación o escribe tu ciudad.")
                refreshWeather()
                return@locate
            }
            io.execute {
                val name = WhereAmI.placeName(this, loc.latitude, loc.longitude) ?: "tu ubicación"
                runOnUiThread {
                    prefs.weatherPlace = Weather.Place(name, loc.latitude, loc.longitude)
                    prefs.weatherCity = ""
                    cityInput.setText("")
                    toast("¡Listo! Clima de: $name ☀️")
                    refreshWeather()
                }
            }
        }
    }

    private fun refreshWeather() {
        val p = prefs.weatherPlace
        weatherStatus.text = when {
            p != null -> "Clima de: ${p.name}"
            prefs.weatherCity.isNotBlank() -> "Clima de: ${prefs.weatherCity}"
            else -> Weather.timezoneCity()?.let { "Clima de: $it (por la zona horaria de tu celular)" }
                ?: "Escribe tu ciudad para el clima."
        }
    }

    private fun withPermissions(then: () -> Unit) {
        val need = mutableListOf<String>()
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            need += Manifest.permission.RECORD_AUDIO
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) need += Manifest.permission.POST_NOTIFICATIONS
        if (need.isEmpty()) then() else {
            afterPermission = then
            requestPermissions(need.toTypedArray(), 1)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_LOCATION) {
            if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) useMyLocation()
            else toast("Sin permiso de ubicación. Puedes escribir tu ciudad.")
            return
        }
        val then = afterPermission
        afterPermission = null
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            then?.invoke()
        } else {
            toast("Rika necesita el micrófono para escucharte 🎤")
        }
    }

    // ---------------- Ajustes ----------------

    private fun loadSettings() {
        geminiKey.setText(prefs.geminiKey)
        geminiModel.setText(prefs.geminiModel)
        fishKey.setText(prefs.fishKey)
        fishVoice.setText(prefs.fishVoice)
        fishModel.setText(prefs.fishModel)
        webSearch.isChecked = prefs.webSearch
        muteBeep.isChecked = prefs.muteBeep
        offlineAsr.isChecked = prefs.offlineAsr
        cityInput.setText(prefs.weatherCity)
        refreshWeather()
    }

    private fun saveSettings(notifyService: Boolean) {
        if (!::geminiKey.isInitialized) return
        val earsChanged = prefs.muteBeep != muteBeep.isChecked || prefs.offlineAsr != offlineAsr.isChecked
        prefs.geminiKey = geminiKey.text.toString()
        prefs.geminiModel = geminiModel.text.toString()
        prefs.fishKey = fishKey.text.toString()
        prefs.fishVoice = fishVoice.text.toString()
        prefs.fishModel = fishModel.text.toString()
        prefs.webSearch = webSearch.isChecked
        prefs.muteBeep = muteBeep.isChecked
        prefs.offlineAsr = offlineAsr.isChecked
        if (fishVoice.text.toString() != prefs.fishVoice) fishVoice.setText(prefs.fishVoice)
        if (notifyService && earsChanged && RikaService.running) {
            startService(Intent(this, RikaService::class.java).setAction(RikaService.ACTION_RELOAD))
        }
    }

    /** Android 14+: el permiso para encender la pantalla como las alarmas (puede venir apagado). */
    private fun canUseFullScreen(): Boolean = Build.VERSION.SDK_INT < 34 ||
        getSystemService(android.app.NotificationManager::class.java).canUseFullScreenIntent()

    private fun allowFullScreen() {
        if (Build.VERSION.SDK_INT < 34) return
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:$packageName")))
            toast("Activa «Permitir notificaciones de pantalla completa» para Rika.")
        } catch (_: Exception) {
            toast("Búscalo en Ajustes › Apps › Rika › Notificaciones de pantalla completa.")
        }
    }

    private fun refresh() {
        val canClose = CloserService.isEnabled(this)
        closeStatus.text = if (canClose) "✔ Activado: di «Mia, cierra YouTube», «Mia, cierra la app» o «Mia, cierra todo»."
            else "Falta activar a Rika en Accesibilidad."
        closeStatus.setTextColor(if (canClose) accent2 else muted)
        val canWatch = MediaWatch.enabled(this)
        mediaStatus.text = if (canWatch) "✔ Activado: «Mia, la siguiente», «Mia, continúa», «Mia, pon la última canción»."
            else "Falta activar el acceso a notificaciones (sin él, «siguiente» y «continúa» van a la última app que sonó)."
        mediaStatus.setTextColor(if (canWatch) accent2 else muted)
        val canOpen = AppLauncher.canOpenApps(this)
        appsStatus.text = if (canOpen) "✔ Permiso listo: di «Mia, abre YouTube»." else "Falta el permiso «Mostrar sobre otras apps»."
        appsStatus.setTextColor(if (canOpen) accent2 else muted)
        val fullScreen = canUseFullScreen()
        lockStatusView.text = if (fullScreen) "✔ Puede prender la pantalla para poner música con el celular bloqueado."
            else "Falta permitir «notificaciones de pantalla completa» para poner música con el celular bloqueado."
        lockStatusView.setTextColor(if (fullScreen) accent2 else muted)
        lockButton.visibility = if (fullScreen) View.GONE else View.VISIBLE
        val on = RikaService.running
        statusView.text = if (on) "● ${RikaState.status}" else "○ Apagada"
        statusView.setTextColor(if (on) accent2 else muted)
        toggle.text = if (on) "Cerrar Rika" else "Activar Rika"
        askBtn.isEnabled = on
        askBtn.alpha = if (on) 1f else 0.4f
        val h = RikaState.heard
        heardView.text = if (on && h.isNotBlank()) "Oí: «$h»" else ""
        heardView.visibility = if (heardView.text.isEmpty()) View.GONE else View.VISIBLE
        earsView.text = if (on) RikaState.ears else ""
        earsView.visibility = if (earsView.text.isEmpty()) View.GONE else View.VISIBLE
        if (::lockStatus.isInitialized && trainer == null) showLock()
        val lines = RikaState.log().takeLast(14)
        logView.text = if (lines.isEmpty()) "Aquí verás lo que le preguntes y lo que te responde." else lines.joinToString("\n\n")
    }

    // ---------------- UI ----------------

    private fun buildUi(): View {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(32))
            setBackgroundColor(bg)
        }

        root.addView(label("Rika ✨", 32f, accent, bold = true))
        root.addView(label("Tu asistente alegre. Di «Mia» y pregúntale la hora, tu RAM, tu memoria… ¡o lo que quieras!", 15f, muted).apply {
            setPadding(0, dp(4), 0, dp(12))
        })

        // Estado
        val status = card()
        statusView = label("○ Apagada", 17f, muted, bold = true)
        status.addView(statusView)
        heardView = label("", 14f, muted).apply { setPadding(0, dp(6), 0, 0) }
        status.addView(heardView)
        val lrow = row().apply { setPadding(0, dp(8), 0, 0) }
        lrow.addView(label("🎤", 14f, muted))
        levelBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = ColorStateList.valueOf(accent)
            progressBackgroundTintList = ColorStateList.valueOf(field)
        }
        lrow.addView(levelBar, LinearLayout.LayoutParams(0, dp(10), 1f).apply { marginStart = dp(8) })
        status.addView(lrow)
        earsView = label("", 12f, muted).apply { setPadding(0, dp(4), 0, 0) }
        status.addView(earsView)
        val row = row().apply { setPadding(0, dp(12), 0, 0) }
        toggle = button("Activar Rika", filled = true) { toggleRika() }
        askBtn = button("🎤 Preguntar") { send(RikaService.ACTION_ASK) }
        row.addView(toggle, weighted())
        row.addView(askBtn, weighted())
        status.addView(row)
        root.addView(status)

        // Escribirle
        val write = card()
        write.addView(section("Escríbele (te responde con voz)"))
        val wrow = row()
        questionInput = input("¿Cuánta RAM tengo? · reproduce Despacito en YouTube").apply {
            imeOptions = EditorInfo.IME_ACTION_SEND
            setOnEditorActionListener { _, id, _ -> if (id == EditorInfo.IME_ACTION_SEND) { sendTyped(); true } else false }
        }
        wrow.addView(questionInput, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        wrow.addView(button("Enviar") { sendTyped() }, LinearLayout.LayoutParams(dp(96), dp(52)).apply { marginStart = dp(8) })
        write.addView(wrow)
        root.addView(write)

        // Conversacion
        val conv = card()
        conv.addView(section("Conversación"))
        logView = label("", 14f, fg)
        conv.addView(logView)
        root.addView(conv)

        // Solo mi voz
        val lockCard = card()
        lockCard.addView(section("🔒 Solo mi voz"))
        lockCard.addView(hint("Entrena a Rika con tu voz y solo te contestará a ti: no hace caso a otras personas, a la tele ni a los ruidos. La huella de tu voz se queda en este celular."))
        lockStatus = label("", 14f, muted, bold = true).apply { setPadding(0, dp(6), 0, dp(2)) }
        lockCard.addView(lockStatus)
        lockCheck = check("Contestar solo a mi voz")
        lockCard.addView(lockCheck)
        strictLabel = label("", 14f, fg).apply { setPadding(0, dp(6), 0, 0) }
        lockCard.addView(strictLabel)
        strictBar = seek(4, { prefs.voiceStrict = it + 1; showLock() })
        lockCard.addView(strictBar)
        lockCard.addView(button("🎙 Entrenar mi voz", filled = true) { trainVoice() }, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(52)
        ).apply { topMargin = dp(6) })
        lockCard.addView(hint("Si a veces no te reconoce (por ejemplo de muy lejos o con ruido), baja la exigencia o vuelve a entrenarla; en la conversación verás «no reconocí tu voz» con qué tanto se parecía. No es infalible como una huella digital: alguien con una voz muy parecida a la tuya podría pasar."))
        lockCard.addView(hint("Al entrenar, Rika prueba los reconocedores de voz de tu celular. Si ninguno acepta su micrófono, tus frases (solo las que tienen tu voz) las pasa a texto Gemini con tu llave: cada frase usa una consulta de tu cuota de Gemini."))
        root.addView(lockCard)

        // Volumen y microfono
        val sound = card()
        sound.addView(section("Volumen de Rika"))
        volLabel = label("", 14f, fg)
        sound.addView(volLabel)
        volBar = seek(100, { prefs.voiceVolume = it; showSound() })
        sound.addView(volBar)
        boostLabel = label("", 14f, fg).apply { setPadding(0, dp(6), 0, 0) }
        sound.addView(boostLabel)
        boostBar = seek(Prefs.MAX_BOOST, { prefs.voiceBoost = it; showSound() })
        sound.addView(boostBar)
        sound.addView(hint("Mientras habla, Rika pone el volumen a ese nivel y luego lo regresa (con audífonos no lo sube). El refuerzo la hace sonar más fuerte que el máximo normal. También puedes decirle «Mia, habla más fuerte» o «habla más bajito». Prueba con «Probar voz»."))
        sound.addView(section("Micrófono"))
        micLabel = label("", 14f, accent2, bold = true)
        sound.addView(micLabel)
        sound.addView(button("🎙 Elegir micrófono") { pickMic() }, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(52)
        ).apply { topMargin = dp(8); bottomMargin = dp(6) })
        recognizerLabel = label("", 14f, fg).apply { setPadding(0, dp(4), 0, 0) }
        sound.addView(recognizerLabel)
        sound.addView(button("🧪 Probar el micrófono normal") { testNormalMic() }, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(52)
        ).apply { topMargin = dp(6); bottomMargin = dp(6) })
        sound.addView(hint("Si con «Solo mi voz» apagado Rika no te entiende, toca «Probar el micrófono normal»: te pide decir una frase con cada reconocedor de voz de tu celular y se queda con el que te entienda."))
        gainLabel = label("", 14f, fg).apply { setPadding(0, dp(6), 0, 0) }
        sound.addView(gainLabel)
        gainBar = seek(Prefs.MAX_GAIN - 10, { prefs.micGain = it + 10; showSound() }, onDone = { reloadEars() })
        sound.addView(gainBar)
        sound.addView(hint("×1 es el micrófono normal. Súbela para que te oiga desde lejos (Android 13+); si entiende mal o se activa con el ruido, bájala. Mira la barrita 🎤 de arriba: al hablarle debe moverse bastante. Si tu celular no acepta el micrófono de Rika, ella te avisa y vuelve sola al normal."))
        root.addView(sound)

        // Llaves
        val keys = card()
        keys.addView(section("Cerebro: Gemini"))
        keys.addView(hint("Llave (API key) de Google AI Studio: aistudio.google.com/apikey"))
        geminiKey = secret("AIza…")
        keys.addView(geminiKey)
        keys.addView(hint("Modelo (déjalo así si no sabes): ${Prefs.DEFAULT_GEMINI_MODEL}"))
        geminiModel = input(Prefs.DEFAULT_GEMINI_MODEL)
        keys.addView(geminiModel)
        webSearch = check("Buscar en Google para preguntas de actualidad (requiere Gemini de pago)")
        keys.addView(webSearch)

        keys.addView(section("Voz: Fish Audio"))
        keys.addView(hint("Llave (API key): fish.audio/app/api-keys"))
        fishKey = secret("Llave de Fish Audio")
        keys.addView(fishKey)
        keys.addView(hint("ID de la voz: abre la voz que te guste en fish.audio y pega aquí su enlace o su código (32 letras y números)."))
        fishVoice = input("Enlace o ID de la voz")
        keys.addView(fishVoice)
        keys.addView(hint("Modelo de voz: ${Prefs.DEFAULT_FISH_MODEL} (recomendado) o s2.1-pro"))
        fishModel = input(Prefs.DEFAULT_FISH_MODEL)
        keys.addView(fishModel)

        keys.addView(section("Oídos"))
        muteBeep = check("Quitar el pitido del micrófono (silencia multimedia mientras escucha)")
        keys.addView(muteBeep)
        offlineAsr = check("Reconocer la voz sin internet (Android 13+, si tu celular lo tiene)")
        keys.addView(offlineAsr)

        val show = check("Mostrar llaves").apply {
            setOnCheckedChangeListener { _, on ->
                val type = InputType.TYPE_CLASS_TEXT or
                    if (on) InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD else InputType.TYPE_TEXT_VARIATION_PASSWORD
                listOf(geminiKey, fishKey).forEach { it.inputType = type; it.typeface = Typeface.MONOSPACE }
            }
        }
        keys.addView(show)

        val krow = row().apply { setPadding(0, dp(10), 0, 0) }
        krow.addView(button("Guardar", filled = true) { saveSettings(notifyService = true); toast("¡Guardado! 💖") }, weighted())
        krow.addView(button("Probar voz") { testVoice() }, weighted())
        keys.addView(krow)
        keys.addView(hint("Las llaves se guardan solo en este celular."))
        root.addView(keys)

        // Abrir apps
        val apps = card()
        apps.addView(section("Abrir apps con la voz"))
        apps.addView(hint("Di «Mia, abre WhatsApp», «Mia, ábreme la cámara»… Android solo deja que Rika abra apps estando en segundo plano si le das el permiso «Mostrar sobre otras apps». En Xiaomi activa también «Mostrar ventanas emergentes en segundo plano» (en Otros permisos)."))
        appsStatus = label("", 14f, muted, bold = true).apply { setPadding(0, dp(6), 0, 0) }
        apps.addView(hint("Música y videos: «Mia, reproduce Despacito en YouTube», «pon a Bad Bunny en Spotify», «Mia, pausa», «la siguiente», «continúa», «pon la última canción», «súbele». Si no dices la app, usa la última que pediste."))
        apps.addView(appsStatus)
        apps.addView(button("Permitir abrir apps") { allowOpeningApps() }, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(52)
        ).apply { topMargin = dp(10) })
        apps.addView(hint("🔒 Con el celular bloqueado: en YouTube el video se pone encima de la pantalla de bloqueo, sin desbloquear (YouTube solo deja que suene con la pantalla prendida, así que Rika la deja prendida con poco brillo; si la apagas, se pausa). Spotify primero intenta empezar solo; si no, Rika prende la pantalla y te pide desbloquear (huella, cara o PIN) y la pone. Después puedes bloquear y Spotify sigue sonando."))
        lockStatusView = label("", 14f, muted, bold = true).apply { setPadding(0, dp(6), 0, 0) }
        apps.addView(lockStatusView)
        lockButton = button("Permitir pantalla completa") { allowFullScreen() }
        apps.addView(lockButton, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52)).apply { topMargin = dp(10) })
        root.addView(apps)

        // Musica en cualquier app
        val mw = card()
        mw.addView(section("🎵 Música en cualquier app"))
        mw.addView(hint("«Mia, la siguiente» o «Mia, la siguiente en Spotify»: pasa a la siguiente canción o video donde estés escuchando (Spotify, YouTube, YouTube Music…). «Mia, continúa» o «continúa con la canción»: si algo suena, pone la siguiente; si está en pausa, sigue donde iba. «Mia, pon la última canción que estaba escuchando»: vuelve a poner la última que sonó o que le pediste. «Mia, ¿cuál fue la última canción?»: te la dice."))
        mw.addView(hint("Para saber qué suena en otras apps, Android pide el «Acceso a notificaciones». Rika no lee tus mensajes ni tus notificaciones: solo lo usa para ver y controlar la música. Busca «Rika: música en cualquier app» y actívalo. Si sale «Configuración restringida»: toca «Info de Rika» → ⋮ → «Permitir configuración restringida», y vuelve a activarlo."))
        mediaStatus = label("", 14f, muted, bold = true).apply { setPadding(0, dp(6), 0, 0) }
        mw.addView(mediaStatus)
        val mrow = row().apply { setPadding(0, dp(10), 0, 0) }
        mrow.addView(button("Activar acceso", filled = true) { openNotificationAccess() }, weighted())
        mrow.addView(button("Info de Rika") { openRikaInfo() }, weighted())
        mw.addView(mrow)
        root.addView(mw)

        // Clima
        val wx = card()
        wx.addView(section("Clima"))
        wx.addView(hint("Pregúntale «Mia, ¿qué clima hace?», «¿va a llover mañana?», «¿necesito paraguas?», «¿cómo está el clima en Madrid?». Usa Open-Meteo: es gratis y no necesita llave."))
        weatherStatus = label("", 14f, accent2, bold = true).apply { setPadding(0, dp(6), 0, dp(6)) }
        wx.addView(weatherStatus)
        cityInput = input("Tu ciudad (ej. Guadalajara, México)")
        wx.addView(cityInput)
        val wrow2 = row().apply { setPadding(0, dp(10), 0, 0) }
        wrow2.addView(button("Guardar ciudad", filled = true) { saveCity() }, weighted())
        wrow2.addView(button("📍 Mi ubicación") { useMyLocation() }, weighted())
        wx.addView(wrow2)
        root.addView(wx)

        // Cerrar apps
        val close = card()
        close.addView(section("Cerrar apps con la voz"))
        close.addView(hint("Di «Mia, cierra YouTube», «Mia, cierra la app» (la que tienes en pantalla) o «Mia, cierra todo». Para apagar a Rika di «Mia, apágate» o «Mia, adiós»."))
        close.addView(hint("Android no deja que una app cierre otras, así que Rika lo hace tocando «Forzar detención» por ti (verás la pantalla de ajustes un segundo). Para eso actívala en Accesibilidad. Con esto también abre apps sin el otro permiso."))
        close.addView(hint("Si al activarla sale «Configuración restringida»: toca «Info de Rika» → ⋮ → «Permitir configuración restringida», y vuelve a activarla."))
        close.addView(hint("Ojo: al forzar la detención de WhatsApp, Messenger, etc., no te llegan sus mensajes hasta que la vuelvas a abrir."))
        closeStatus = label("", 14f, muted, bold = true).apply { setPadding(0, dp(6), 0, 0) }
        close.addView(closeStatus)
        val crow = row().apply { setPadding(0, dp(10), 0, 0) }
        crow.addView(button("Activar en Accesibilidad", filled = true) { openAccessibility() }, weighted())
        crow.addView(button("Info de Rika") { openRikaInfo() }, weighted())
        close.addView(crow)
        root.addView(close)

        // Bateria
        val bat = card()
        bat.addView(section("Que no se duerma"))
        bat.addView(hint("Para que Rika siga escuchando con la pantalla apagada, deja que ignore la optimización de batería. En Xiaomi, Samsung, Huawei, etc. pon también la batería de Rika en «Sin restricciones»."))
        bat.addView(button("Permitir en segundo plano") { batteryOptimization() }, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, dp(52)
        ).apply { topMargin = dp(10) })
        root.addView(bat)

        return ScrollView(this).apply {
            setBackgroundColor(bg)
            isFillViewport = true
            addView(root)
        }
    }

    private fun card() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(14), dp(16), dp(16))
        background = GradientDrawable().apply {
            cornerRadius = dp(18).toFloat()
            setColor(card)
        }
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply { topMargin = dp(12) }
    }

    private fun label(t: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = t
        textSize = size
        setTextColor(color)
        if (bold) typeface = Typeface.DEFAULT_BOLD
        setLineSpacing(0f, 1.1f)
    }

    private fun section(t: String) = label(t, 17f, fg, bold = true).apply { setPadding(0, dp(8), 0, dp(6)) }

    private fun hint(t: String) = label(t, 13f, muted).apply {
        setPadding(0, dp(6), 0, dp(4))
        movementMethod = LinkMovementMethod.getInstance()
    }

    private fun row() = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }

    private fun weighted() = LinearLayout.LayoutParams(0, dp(56), 1f).apply { setMargins(dp(4), dp(4), dp(4), dp(4)) }

    private fun button(t: String, filled: Boolean = false, onClick: () -> Unit) = Button(this).apply {
        text = t
        isAllCaps = false
        textSize = 16f
        setTextColor(if (filled) Color.parseColor("#2A0F22") else fg)
        typeface = Typeface.DEFAULT_BOLD
        background = GradientDrawable().apply {
            cornerRadius = dp(16).toFloat()
            setColor(if (filled) accent else card)
            setStroke(dp(2), accent)
        }
        stateListAnimator = null
        setOnClickListener { onClick() }
    }

    private fun input(hintText: String) = EditText(this).apply {
        hint = hintText
        setSingleLine()
        textSize = 15f
        setTextColor(fg)
        setHintTextColor(Color.parseColor("#7D6A8A"))
        setPadding(dp(12), dp(10), dp(12), dp(10))
        background = GradientDrawable().apply {
            cornerRadius = dp(12).toFloat()
            setColor(field)
            setStroke(dp(1), Color.parseColor("#5A3D6B"))
        }
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT
        )
    }

    private fun secret(hintText: String) = input(hintText).apply {
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        typeface = Typeface.MONOSPACE
    }

    private fun seek(max: Int, onChange: (Int) -> Unit, onDone: (() -> Unit)? = null) = SeekBar(this).apply {
        this.max = max
        progressTintList = ColorStateList.valueOf(accent)
        thumbTintList = ColorStateList.valueOf(accent)
        setPadding(dp(12), dp(12), dp(12), dp(12))
        setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(bar: SeekBar, value: Int, fromUser: Boolean) { if (fromUser) onChange(value) }
            override fun onStartTrackingTouch(bar: SeekBar) {}
            override fun onStopTrackingTouch(bar: SeekBar) { onDone?.invoke() }
        })
    }

    private fun check(t: String) = CheckBox(this).apply {
        text = t
        textSize = 14f
        setTextColor(fg)
        buttonTintList = ColorStateList.valueOf(accent)
        setPadding(dp(4), dp(6), 0, dp(6))
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun toast(t: String) = Toast.makeText(this, t, Toast.LENGTH_LONG).show()
    private fun main(block: () -> Unit) = window.decorView.post(block)

    companion object {
        /** La pantalla de Rika esta a la vista (entonces puede abrir apps sin permiso extra). */
        @Volatile var visible = false
            private set
        private const val REQ_LOCATION = 2
    }
}
