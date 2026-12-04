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

Está en la carpeta `rika/`. Vive en segundo plano escuchando hasta que la cierras. Se le llama diciendo **«Mia»**: le dices **«Mia, ¿qué hora es?»** y te contesta con voz alegre. Solo habla cuando le preguntas algo. (La app se sigue llamando Rika; desde la 1.8 se despierta con «Mia». Como el reconocedor lo escribe «mía», que también es palabra común, solo cuenta al inicio —«Mía, ¿qué hora es?», «Oye Mía…»— o al final de una pregunta u orden —«¿qué hora es, Mía?», «adiós, Mía»—; «es mía» o «la mía» no la despiertan.)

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
- **Micrófono:** **Elegir micrófono** te deja usar otro micro conectado (audífonos con cable, USB o Bluetooth). La **sensibilidad** (Android 13+, empieza en ×1 = micro normal) amplifica tu voz para que te escuche de lejos; la barrita 🎤 muestra cuánto te oye. Si el reconocedor de tu celular no acepta el micro amplificado, Rika te avisa y vuelve al normal. Con micro Bluetooth, el audio de esos audífonos baja a calidad de llamada mientras Rika escucha.
- **Solo mi voz:** en la tarjeta **🔒 Solo mi voz** toca **Entrenar mi voz** y di 6 frases (3 cerca del celular y 3 desde donde le hablas de lejos). Rika saca una huella de tu voz (timbre y tono) dentro del celular y desde ahí solo te contesta a ti: no hace caso a otras personas, a la tele ni a ruidos. La **exigencia** dice qué tanto se tiene que parecer; si a veces no te reconoce, bájala o vuelve a entrenar (en la conversación sale «no reconocí tu voz» con qué tanto se parecía). Necesita Android 13+. Al final del entrenamiento Rika prueba **todos** los reconocedores de voz del celular (el de sin internet, el de Google, el de Samsung…) y se queda con el que sí acepte su micrófono. Si ninguno lo acepta (pasa en algunos Samsung), tus frases las pasa a texto **Gemini** con tu llave: solo las que pasan la revisión de tu huella de voz (las de otros ni se mandan), hasta 10 por minuto, y cada una usa una consulta de tu cuota de Gemini. En la tarjeta se ve quién pasa tu voz a texto. No es infalible: una voz muy parecida a la tuya podría pasar.
- **Micrófono normal que no entiende:** en la tarjeta de sonido toca **🧪 Probar el micrófono normal**. Te pide decir «Mia, ¿qué hora es?» con cada reconocedor de voz del celular (el del celular, el de Google, el de Samsung…) y se queda con el primero que te entienda; si ninguno, te dice el error de cada uno. Además, si mientras escucha un reconocedor falla varias veces seguidas, Rika cambia sola al siguiente y lo avisa en la conversación.
- **Contesta en cuanto terminas:** cuando dejas de hablar (~0,6 s) Rika contesta, sin esperar a que el reconocedor se decida (si no muestra lo que va oyendo, se le pide su resultado en ese momento). Con el micrófono de Rika, lo que queda muy por debajo de tu voz (la tele, ruido) ya cuenta como silencio, y al decir solo «Mia» el micrófono sigue encendido para no perder tu pregunta. La hora, la fecha, la batería, la RAM y la memoria las contesta al instante, sin Gemini. Debajo de la barrita 🎤 ves cómo está escuchando (micrófono normal, micrófono de Rika o solo tu voz).
- **Clima:** «Mia, ¿qué clima hace?», «¿va a llover mañana?», «¿necesito paraguas?», «¿cuántos grados hace en Madrid?». Da temperatura, sensación, lluvia, viento, humedad, índice UV, amanecer/anochecer y el pronóstico de 3 días. Usa [Open-Meteo](https://open-meteo.com) (gratis, sin llave). Por defecto toma tu ciudad de la zona horaria del celular; para que sea exacta, en la tarjeta **Clima** escribe tu ciudad y toca **Guardar ciudad**, o toca **📍 Mi ubicación** (pide la ubicación aproximada una sola vez, no te rastrea).

Rika nunca usa apodos como «mi amor» o «cariño»: te habla alegre, como siempre, pero sin apodos.

Notas: mientras escucha se silencia el volumen multimedia para quitar el pitido del micrófono, pero solo si no hay otra app sonando (se puede desactivar). Escuchar todo el tiempo gasta batería. Si actualizas la app y Android dice que "no se instaló", desinstala la versión anterior primero (tendrás que pegar las llaves otra vez).
