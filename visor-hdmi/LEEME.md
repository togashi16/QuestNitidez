# Visor HDMI

Muestra en una ventana de tu PC lo que entra por HDMI (consola, otra PC, cámara…), con sonido.

## Lo que necesitas: una capturadora HDMI → USB

Las entradas HDMI del monitor solo reciben imagen: el monitor no se la pasa a la PC, y los puertos HDMI de la PC son de salida. Para que la PC vea esa señal hace falta una **capturadora HDMI a USB** (las baratas cuestan unos 10–20 USD).

- **Barata (chip MS2109):** 1080p a 30 fps. Sirve para ver cosas, pero se nota un poco el retraso en juegos rápidos.
- **USB 3.0 (chip MS2130) o Elgato/AVerMedia:** 1080p a 60 fps y menos retraso. Si tiene **salida HDMI (passthrough)**, puedes seguir mandando la señal a la segunda entrada del monitor a la vez.

Conexión: `consola/fuente → HDMI → capturadora → USB → PC`.

> **Sin comprar nada:** muchos monitores traen **PiP / PbP** (imagen en imagen o pantalla dividida) en su menú. Así ves las dos entradas a la vez sin retraso, pero lo hace el monitor, no una ventana de Windows.

## Uso

1. Conecta la capturadora y enciende la fuente HDMI.
2. **Windows:** doble clic en `Abrir visor HDMI.bat` (lo abre en una ventana propia con Chrome o Edge).
   **Mac/Linux:** abre `visor-hdmi.html` con Chrome o Edge.
3. La primera vez pulsa **Permitir**. La capturadora funciona como una cámara, por eso el navegador pide permiso de cámara y micrófono (el «micrófono» es el sonido del HDMI).

El visor elige solo la capturadora y su audio. Si se equivoca, cámbialo en **Video** y **Audio**: lo recordará la próxima vez.

| Tecla | Acción |
|---|---|
| `F` o doble clic | Pantalla completa |
| `P` | Ventana flotante (pequeña, siempre encima de las demás) |
| `M` | Silenciar / activar sonido |

Arriba a la izquierda se ve la resolución y los fps reales que llegan. Los controles se esconden solos si no mueves el ratón.

## Problemas

- **«La capturadora está ocupada»:** ciérrala en OBS, Discord, Zoom o la app Cámara (solo un programa a la vez puede usarla).
- **Imagen negra o «No Signal»:** la fuente HDMI está apagada o en reposo, o el cable va a la entrada equivocada.
- **Solo llega a 30 fps:** la capturadora no da más, o está en un puerto USB 2.0. Prueba un puerto USB 3.0 (azul).
- **No hay sonido:** en **Audio** elige la entrada de la capturadora (suele llamarse igual que ella o «Digital Audio Interface»).
- **Se oye eco o tu voz:** en **Audio** elegiste el micrófono; cambia a la capturadora o a «Sin audio».
