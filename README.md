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

Está en la carpeta `rika/`. Vive en segundo plano escuchando hasta que la cierras. Se le llama diciendo **«Mia»**: le dices **«Mia, ¿qué hora es?»** y te contesta con voz alegre. Solo habla cuando le preguntas algo. (La app se sigue llamando Rika; desde la 1.8 se despierta con «Mia». Como a veces se escribe «mía», que también es palabra común, solo cuenta al inicio —«Mía, ¿qué hora es?», «Oye Mía…»— o al final de una pregunta u orden —«¿qué hora es, Mía?», «adiós, Mía»—; «es mía» o «la mía» no la despiertan.)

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
- «Mia, ¿cuánta RAM tengo libre?» · «¿Cuánta memoria me queda, Mia?» · «Mia» (suena un *ding*) → «¿qué día es hoy?»
- «Mia, apágate» / «Mia, adiós» / «Mia, ciérrate» la apaga. También el botón **Cerrar** de la notificación o de la app.
- La notificación tiene **Preguntar** (sin decir su nombre) y **Callar** mientras habla.
- **Abrir apps:** «Mia, abre YouTube», «Mia, ábreme el WhatsApp», «Mia, abre la cámara». Entiende cómo suelen salir los nombres al dictarlos («wasap», «yutub», «insta»…). Para que las abra estando en segundo plano, toca **Permitir abrir apps** y activa «Mostrar sobre otras apps» (en Xiaomi también «Mostrar ventanas emergentes en segundo plano»). Sin ese permiso te deja una notificación para tocarla.
- **Cerrar apps:** «Mia, cierra YouTube», «Mia, cierra la app» (la que tienes en pantalla), «Mia, cierra todo». Android no deja que una app cierre otras, así que Rika toca «Forzar detención» por ti usando un servicio de accesibilidad: actívalo en la app con **Activar en Accesibilidad** (si sale «Configuración restringida»: **Info de Rika** → ⋮ → «Permitir configuración restringida»). Ojo: si fuerzas la detención de WhatsApp y similares, no llegan sus mensajes hasta volver a abrirla.
- **Música y videos:** «Mia, reproduce Despacito en YouTube», «pon a Bad Bunny en Spotify», «pon La Bamba en YouTube Music», «busca recetas en YouTube». Rika te dice qué va a poner y luego abre la app y lo reproduce (en YouTube y YouTube Music busca el video y lo abre directo; si a los segundos no arrancó, le da play. En Spotify busca el enlace exacto de la canción —con la búsqueda pública de [Deezer](https://developers.deezer.com/api/search) y el traductor de [ListenBrainz](https://labs.api.listenbrainz.org/spotify-id-from-metadata), sin llaves— y lo abre, porque Spotify no reproduce lo que otras apps le piden buscar; si no la encuentra, abre la búsqueda de Spotify). También entiende «en youtube.com» o «en la app de Spotify». **Con el celular bloqueado** (desde la 1.9): en YouTube y YouTube Music, Rika prende la pantalla y pone el video encima de la pantalla de bloqueo, sin desbloquear, con el [reproductor oficial de YouTube](https://developers.google.com/youtube/iframe_api_reference). YouTube [no permite](https://developers.google.com/youtube/terms/developer-policies) que su reproductor suene sin verse, así que la pantalla se queda prendida con poco brillo mientras suena y, si la apagas, se pausa. Si el video no se deja poner fuera de YouTube, prueba con otro de los resultados. En Spotify primero intenta que empiece sola sin prender la pantalla; si a los 5 segundos no suena, prende la pantalla y te pide desbloquear (huella, cara o PIN), y al desbloquear la pone. Después puedes bloquear y Spotify sigue sonando. En Android 14 o más nuevo necesita el permiso «notificaciones de pantalla completa» (hay un botón en la app). Si no dices la app, usa la última que pediste. Para controlarla: «Mia, pausa», «continúa», «siguiente», «la anterior», «súbele», «bájale», «volumen al 50». Necesita el permiso de abrir apps.
- **Siguiente, continuar y la última canción en cualquier app** (desde la 1.13): «Mia, la siguiente» (o «siguiente canción», «la que sigue», «la siguiente en Spotify») pasa a la siguiente canción o video en la app donde estés escuchando. «Mia, continúa» o «continúa con la canción»: si algo suena, pone la siguiente; si está en pausa, sigue donde iba. «Mia, pon la última canción que estaba escuchando» vuelve a poner la última que sonó (en Spotify, YouTube, YouTube Music o cualquier app de música) o la última que le pediste; si la que suena ahorita es esa, pone la de antes. «Mia, ¿cuál fue la última canción?» te la dice. Para saber qué suena en otras apps Android pide el **acceso a notificaciones** ([`NotificationListenerService`](https://developer.android.com/reference/android/service/notification/NotificationListenerService) + [`MediaSessionManager`](https://developer.android.com/reference/android/media/session/MediaSessionManager#getActiveSessions(android.content.ComponentName))): en la tarjeta «🎵 Música en cualquier app» toca **Activar acceso** y activa «Rika: música en cualquier app». Rika no lee tus notificaciones: solo usa el permiso para ver y controlar la música. Si sale «Configuración restringida», toca «Info de Rika» → ⋮ → «Permitir configuración restringida». Sin ese permiso, «siguiente» y «continúa» funcionan con las teclas multimedia (van a la última app que sonó) y «la última canción» solo recuerda las que le pediste a Rika. Si Rika te acaba de contestar algo, «otra», «sigue» o «dale» solitos son para la plática (otro chiste, sigue contando); para la música di «la siguiente» o «continúa con la canción».
- **Volumen de Rika:** en la tarjeta **Volumen de Rika** eliges a qué volumen habla (lo sube solo mientras habla y luego lo regresa; con audífonos no lo sube) y un **refuerzo extra** para que suene más fuerte que el máximo normal. Por voz: «Mia, habla más fuerte» / «habla más bajito».
- **Micrófono (desde la 1.16, sin el reconocedor de voz del celular):** Rika graba ella misma con el micrófono del celular ([`AudioRecord`](https://developer.android.com/reference/android/media/AudioRecord)), detecta dentro del celular cuándo empiezas a hablar y cuándo terminas (compara con el ruido de fondo y revisa que tenga tono de voz, así los golpes o aplausos no cuentan) y manda **solo esa frase** a Gemini con tu llave para pasarla a texto ([audio en Gemini](https://ai.google.dev/gemini-api/docs/audio)). Ya no usa el reconocedor de Google ni el de Samsung. **Elegir micrófono** te deja usar otro micro conectado (audífonos con cable, USB o Bluetooth); la barrita 🎤 muestra cuánto te oye. Con micro Bluetooth, el audio de esos audífonos baja a calidad de llamada mientras Rika escucha.
- **Cuota de Gemini e internet:** cada frase que oye (tuya, de otra persona o de la tele) es una consulta a Gemini para pasarla a texto, y lo que preguntas es otra. Para cuidar tu cuota: los ruidos cortitos (menos de 0,3 s) o sin tono de voz no se mandan; con tele o música sin parar solo manda un pedacito cada 20 s; nunca más de 8 frases por minuto; y si Gemini dice que se acabó la cuota, espera 1 minuto (luego 2, 4… hasta 10) antes de volver a mandar. Los límites dependen de tu proyecto y del modelo: los ves en [aistudio.google.com/rate-limit](https://aistudio.google.com/rate-limit) ([límites de la API](https://ai.google.dev/gemini-api/docs/rate-limits)); la cuota del día se renueva a medianoche (hora del Pacífico). Sin internet o sin llave de Gemini, Rika no puede escucharte.
- **Si no te escucha:** en la tarjeta de sonido toca **🧪 Probar el micrófono**. Abre el micrófono como cuando te escucha, te pide decir «Mia, ¿qué hora es?» y te muestra lo que entendió Gemini, o qué falla: que no le llega nada de sonido (casi siempre es el «Acceso al micrófono» apagado en los ajustes rápidos), que otra app usa el micro, que no detectó una frase, la llave, la cuota o internet. Mientras escucha, si el micrófono se corta lo vuelve a abrir solo, y los problemas se avisan en la conversación. Debajo de la barrita 🎤 ves si está escuchando, pasando a texto o qué error da.
- **Contesta en cuanto terminas:** cuando dejas de hablar (~0,55 s de silencio; si hay tele, lo que queda muy por debajo de tu voz ya cuenta como silencio) la frase se manda a Gemini de inmediato. Si la frase quedó a medias («pon la canción de…», «reproduce…») o solo dijiste «Mia» y sigues hablando, te espera un poquito (~1,5 s) y junta las dos partes. En cuanto empiezas a hablar, Rika ya abre la conexión con Gemini y con Fish Audio (sin mandar nada tuyo) y la reutiliza, así no espera a conectarse. La hora, la fecha, la batería, la RAM y la memoria las contesta al instante, sin preguntarle a Gemini (solo se usa para pasar tu voz a texto).
- **Clima:** «Mia, ¿qué clima hace?», «¿va a llover mañana?», «¿necesito paraguas?», «¿cuántos grados hace en Madrid?». Da temperatura, sensación, lluvia, viento, humedad, índice UV, amanecer/anochecer y el pronóstico de 3 días. Usa [Open-Meteo](https://open-meteo.com) (gratis, sin llave). Por defecto toma tu ciudad de la zona horaria del celular; para que sea exacta, en la tarjeta **Clima** escribe tu ciudad y toca **Guardar ciudad**, o toca **📍 Mi ubicación** (pide la ubicación aproximada una sola vez, no te rastrea).

Rika nunca usa apodos como «mi amor» o «cariño»: te habla alegre, como siempre, pero sin apodos.

Notas: escuchar todo el tiempo gasta batería (y datos: cada frase oída se manda a Gemini). Al actualizar a la 1.16 se borran los ajustes del reconocedor de la 1.15 (tus llaves no se tocan) y ya no se silencia el volumen multimedia. Si actualizas la app y Android dice que "no se instaló", desinstala la versión anterior primero (tendrás que pegar las llaves otra vez).
