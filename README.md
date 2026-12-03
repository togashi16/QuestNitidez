# Quest Nitidez

App para Meta Quest 3S que cambia la resolución de render (y la frecuencia en Hz) desde dentro de las gafas, al estilo de Quest Games Optimizer.

## Cómo obtener el APK
GitHub lo compila solo: pestaña **Actions** → último "Compilar APK" → descarga **QuestNitidez-apk** (viene en un .zip; dentro está `app-debug.apk`).

## Instalar en las gafas
1. Modo desarrollador activado (app Meta Horizon del celular).
2. Instala el APK con SideQuest o con `adb install app-debug.apk`.
3. Aparece en la Biblioteca → **Fuentes desconocidas**.

## Usar
1. Con las gafas conectadas a la PC: `adb tcpip 5555` (repetir tras cada reinicio de las gafas).
2. Desconecta el cable y abre **Quest Nitidez**.
3. La primera vez acepta "Permitir depuración" en el visor.
4. Elige una resolución y vuelve a abrir el juego.

Los cambios se borran al reiniciar las gafas. Si un juego va a tirones, usa "Nitidez media" o "Fábrica".

---

# Rika ✨ (asistente de voz para el celular)

Está en la carpeta `rika/`. Vive en segundo plano escuchando hasta que la cierras. Le dices **«Rika, ¿qué hora es?»** y te contesta con voz alegre. Solo habla cuando le preguntas algo.

- **Cerebro:** Gemini (`gemini-3.5-flash-lite` por defecto, tiene capa gratis).
- **Voz:** Fish Audio (`s3-pro`), con emociones como `[excited]`. Si Fish falla, usa la voz del celular para no quedarse muda.
- **Sabe:** hora, fecha, batería (y si carga), RAM, memoria (almacenamiento), red, modelo del celular, tiempo encendido, el clima… y responde cualquier otra pregunta.

## Instalar
GitHub la compila sola: **Actions** → último "Compilar APK" → descarga **Rika-apk** (zip con `rika-debug.apk`). Cuando esté en `main`, también queda en la rama `apk` como `Rika.apk`.

## Primera vez
1. Abre Rika y en **Llaves y voz** pega:
   - Llave de Gemini: https://aistudio.google.com/apikey
   - Llave de Fish Audio: https://fish.audio/app/api-keys
   - ID de la voz: abre en fish.audio la voz que te guste (https://fish.audio/app/discovery) y pega su enlace o su código de 32 caracteres.
2. **Guardar** → **Probar voz**.
3. **Activar Rika** y acepta micrófono y notificaciones.
4. **Permitir en segundo plano** (y en Xiaomi/Samsung/Huawei pon su batería en «Sin restricciones»).

Las llaves se guardan solo en el celular; no van en el código.

## Usar
- «Rika, ¿cuánta RAM tengo libre?» · «¿Cuánta memoria me queda, Rika?» · «Rika» (suena un *ding*) → «¿qué día es hoy?»
- «Rika, apágate» / «Rika, adiós» / «Rika, ciérrate» la apaga. También el botón **Cerrar** de la notificación o de la app.
- La notificación tiene **Preguntar** (sin decir su nombre) y **Callar** mientras habla.
- **Abrir apps:** «Rika, abre YouTube», «Rika, ábreme el WhatsApp», «Rika, abre la cámara». Entiende cómo suelen salir los nombres al dictarlos («wasap», «yutub», «insta»…). Para que las abra estando en segundo plano, toca **Permitir abrir apps** y activa «Mostrar sobre otras apps» (en Xiaomi también «Mostrar ventanas emergentes en segundo plano»). Sin ese permiso te deja una notificación para tocarla.
- **Cerrar apps:** «Rika, cierra YouTube», «Rika, cierra la app» (la que tienes en pantalla), «Rika, cierra todo». Android no deja que una app cierre otras, así que Rika toca «Forzar detención» por ti usando un servicio de accesibilidad: actívalo en la app con **Activar en Accesibilidad** (si sale «Configuración restringida»: **Info de Rika** → ⋮ → «Permitir configuración restringida»). Ojo: si fuerzas la detención de WhatsApp y similares, no llegan sus mensajes hasta volver a abrirla.
- **Clima:** «Rika, ¿qué clima hace?», «¿va a llover mañana?», «¿necesito paraguas?», «¿cuántos grados hace en Madrid?». Da temperatura, sensación, lluvia, viento, humedad, índice UV, amanecer/anochecer y el pronóstico de 3 días. Usa [Open-Meteo](https://open-meteo.com) (gratis, sin llave). Por defecto toma tu ciudad de la zona horaria del celular; para que sea exacta, en la tarjeta **Clima** escribe tu ciudad y toca **Guardar ciudad**, o toca **📍 Mi ubicación** (pide la ubicación aproximada una sola vez, no te rastrea).

Notas: mientras escucha se silencia el volumen multimedia para quitar el pitido del micrófono, pero solo si no hay otra app sonando (se puede desactivar). Escuchar todo el tiempo gasta batería. Si actualizas la app y Android dice que "no se instaló", desinstala la versión anterior primero (tendrás que pegar las llaves otra vez).
