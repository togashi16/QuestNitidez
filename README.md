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
Pestaña **Actions** → último "Compilar APK" → descarga **Capturadora4K-apk** (dentro está `capturadora-phone-debug.apk`).
Para Meta Quest descarga **Capturadora4K-Quest-apk** (`capturadora-quest-debug.apk`, ver abajo).
En la rama `apk` también quedan como `Capturadora4K.apk` y `Capturadora4K-Quest.apk`.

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

## Cargar el celular mientras transmites
El USB-C del celular lo ocupa la capturadora, así que por ese puerto no puede cargar (ninguna app
puede cambiarlo). Hace falta un **hub USB-C con carga PD** (Power Delivery) que tenga un puerto USB 3:
cargador → puerto PD del hub · capturadora → USB 3 del hub · hub → celular.
- El botón de la batería en la barra muestra si carga y a qué ritmo sube o baja (%/h), y abre la guía.
- Si al enchufar el cargador el celular reinicia el USB, la app se reconecta sola y **la grabación
  sigue en el mismo video** (espera hasta 30 s).
- Si la batería llega al 5 % sin cargar, la grabación se guarda para que no se pierda.

## Versión para Meta Quest
El mismo código compila dos versiones (*product flavors*): `phone` y `quest`. La de Quest se llama
**Capturadora 4K Quest**, se instala junto a la del celular y se abre como ventana flotante 16:9.

Por qué la del celular decía **«Permiso USB rechazado»** en el Quest: Horizon OS, además del permiso de
cámara de Android, exige su propio permiso **`horizonos.permission.USB_CAMERA`** («Cámara USB») para
cualquier capturadora. Si la app no lo tiene, el sistema rechaza el permiso USB al instante y sin mostrar
aviso. Ahora la app lo declara y lo pide (las dos versiones), y si aun así el sistema rechaza sin aviso,
también pide el de cámara y lo vuelve a intentar.

1. Instala `capturadora-quest-debug.apk` con SideQuest o `adb install` (modo desarrollador activado).
   Aparece en la Biblioteca → **Orígenes desconocidos**.
2. **Cierra Meta Quest HDMI Link**: solo una app a la vez puede usar la capturadora.
3. PS5 → HDMI IN de la capturadora → cable USB-C (USB 3) → Quest.
4. Acepta «Cámara USB» y el micrófono (audio de la capturadora), y después el aviso de USB con «Usar siempre».
5. Si algo falla: **Ajustes → Diagnóstico** muestra qué permiso falta, la respuesta del sistema y los
   dispositivos USB conectados (se puede copiar). Plan B por cable desde una PC:
   `adb shell pm grant com.gaby.capturadora.quest horizonos.permission.USB_CAMERA`

En el Quest: gatillo = tocar, joystick arriba/abajo sobre la imagen = zoom, doble clic = píxeles 1:1.
El Quest no tiene driver de video USB (las capturadoras no aparecen como cámaras), por eso la app
lee la capturadora por USB directo con libusb/libuvc, igual que en el celular.

## Cómo funciona por dentro
- `cpp/third_party`: libusb 1.0.30, libuvc 0.0.9 (con un pequeño ajuste para Android, ver
  `CAPTURADORA_PATCHES.md`) y libjpeg-turbo 3.1.3.
- `cpp/frame_pipeline.cpp`: recibe los cuadros USB, decodifica MJPEG en paralelo directo a planos YUV
  y se queda solo con el más nuevo (latencia mínima).
- `GlRenderer.kt`: OpenGL ES 3. Convierte YUV→RGB en la GPU a resolución completa, lo dibuja en pantalla
  y en la superficie del codificador de video.
- `Recorder.kt` / `AudioEngine.kt`: MediaCodec + MediaMuxer, audio USB con AudioRecord.

---

# Capturadora 4K para PC (carpeta `pc/`)

La misma app para **Windows 10/11**: muestra y graba la señal HDMI de la PS5 desde una capturadora USB,
**hasta 3840×2160 a 60 fps aunque tu monitor o la ventana sean más chicos**.

- La imagen llega a resolución completa y se reduce solo para verla, con un filtro de calidad en la GPU.
- **Grabar** (F9) guarda MP4 H.264 a resolución completa con el audio HDMI, usando el codificador de tu
  tarjeta (NVIDIA, AMD o Intel), en *Videos\Capturadora*.
- **Foto** (F8) guarda PNG a resolución completa en *Imágenes\Capturadora*.
- El sonido del juego sale por la PC. Pantalla completa con F11 o doble clic. Con la rueda del mouse
  haces zoom y con Z ves los píxeles 1:1.
- Detecta sola la capturadora, la reconecta si se desconecta y avisa si llega imagen negra (HDCP).

## Obtener el programa
Pestaña **Actions** → último "Compilar APK" → descarga **Capturadora4K-PC**. Trae dos archivos:
- `Capturadora4K-Instalador-1.0.0.exe`: lo instala con acceso directo.
- `Capturadora4K-Portable-1.0.0.exe`: se abre sin instalar.

No está firmado: si Windows muestra «Windows protegió tu PC», pulsa **Más información → Ejecutar de todas formas**.

## Lo que hace falta para 4K 60 fps
- Una capturadora que **entregue** 3840×2160 a 60 fps por USB, conectada a un puerto **USB 3** de la PC.
- Para grabar en 4K60: tarjeta NVIDIA GTX 10 o más nueva, AMD RX 400 o más nueva, o Intel de 6.ª generación o más nueva.
- En la PS5: desactiva HDCP (Ajustes → Sistema → HDMI) y el HDR.
- Si Windows no deja usar la capturadora: Configuración → Privacidad y seguridad → Cámara / Micrófono →
  permite el acceso a las aplicaciones de escritorio.

## Desarrollo
Electron (Chromium): `getUserMedia` usa Media Foundation en Windows, WebGL2 dibuja la imagen y
`MediaRecorder` graba con el codificador por hardware.
```
cd pc
npm install
npm start      # abrir la app
npm test       # pruebas
npm run dist   # instalador y portable para Windows (en Windows)
```
