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

# Capturadora 4K (carpeta `capturadora/`)

App para celular Android que muestra y graba la señal HDMI de tu PS5 (o cualquier consola/PC)
usando una **capturadora HDMI → USB** (tipo UVC, las que funcionan sin drivers en PC) conectada al USB-C del celular.

- Recibe el video a la **resolución completa de la capturadora, hasta 3840×2160 a 60 fps**,
  aunque la pantalla del celular sea menor. Solo se reduce al mostrarlo (con filtro de calidad, sin dientes de sierra).
- **Grabar** guarda MP4 (HEVC o H.264 por hardware) a resolución completa en *Películas/Capturadora*, con el audio HDMI.
- **Foto** guarda la imagen a resolución completa (por ejemplo 3840×2160) en *Imágenes/Capturadora*.
- Escuchas el audio del juego en el celular. Pellizco o doble toque para ver los píxeles 1:1.
- Formatos: MJPEG (decodificado en varios hilos con libjpeg-turbo + NEON), YUY2, UYVY, NV12, NV21, I420.

## Obtener el APK
Pestaña **Actions** → último "Compilar APK" → descarga **Capturadora4K-apk** (dentro está `capturadora-debug.apk`).
En la rama `apk` también queda como `Capturadora4K.apk`.

## Conectar la PS5
1. PS5: **Ajustes → Sistema → HDMI → desactiva «Habilitar HDCP»** (si no, la imagen sale negra).
2. PS5 (HDMI) → **HDMI IN** de la capturadora → cable USB-C → celular. La app se abre sola al conectar.
3. Acepta los permisos (cámara y micrófono: Android los exige para capturadoras USB y su audio).
4. Si los colores se ven lavados, desactiva el HDR de la PS5 o cambia «Rango de color» en Ajustes.

## Lo que hace falta para 4K 60 fps
- Una capturadora que **entregue** 3840×2160 a 60 fps por USB (USB 3.0 o mejor). Muchas aceptan 4K60
  en la entrada pero por USB solo dan 1080p60 o 4K30: en **Modo** ves exactamente lo que ofrece la tuya.
- Un celular con USB-C **3.x** (en USB 2.0 la app lo avisa) y procesador de 64 bits reciente.
- Para grabar en 4K60 el codificador de video del celular debe soportarlo; si no, la app graba al
  máximo que soporte (4K30 o 1080p60) y lo indica.

## Cómo funciona por dentro
- `cpp/third_party`: libusb 1.0.30, libuvc 0.0.9 (con un pequeño ajuste para Android, ver
  `CAPTURADORA_PATCHES.md`) y libjpeg-turbo 3.1.3.
- `cpp/frame_pipeline.cpp`: recibe los cuadros USB, decodifica MJPEG en paralelo directo a planos YUV
  y se queda solo con el más nuevo (latencia mínima).
- `GlRenderer.kt`: OpenGL ES 3. Convierte YUV→RGB en la GPU a resolución completa, lo dibuja en pantalla
  y en la superficie del codificador de video.
- `Recorder.kt` / `AudioEngine.kt`: MediaCodec + MediaMuxer, audio USB con AudioRecord.
