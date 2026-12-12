# AnimaPrompt — estudio de animación con IA

Programa para crear animaciones **estilo anime o de animación en general** a partir de
**texto (prompts)** y de **imágenes**, y para **cambiar cualquier parte del vídeo** después:
una escena, un momento concreto o solo una zona del fotograma que pintes con el pincel.

Se usa desde el navegador, pero todo corre en tu PC: tus proyectos se guardan en la carpeta `datos/`.

---

## 1. Cómo abrirlo

**Windows sin instalar nada (recomendado)**
1. En GitHub ve a **Actions → «AnimaPrompt para Windows»**, abre la última ejecución en verde
   y descarga el artefacto **AnimaPrompt-windows**.
2. Descomprime el zip y abre `AnimaPrompt.exe`. Se abre el navegador en `http://127.0.0.1:7860`.
   No cierres la ventana negra mientras lo usas.

**Con Python 3.10 o superior**
- Windows: doble clic en `iniciar.bat`
- Linux: `./iniciar.sh` · macOS: `iniciar-mac.command`

La primera vez crea un entorno `.venv` e instala lo necesario (incluye ffmpeg).
Opciones: `python run.py --port 8000 --no-browser` · `--celular` (activa el acceso desde el celular).

### Versión PC y versión celular
La interfaz tiene dos versiones y elige sola según la pantalla:

| | PC | Celular |
|---|---|---|
| Distribución | Visor, panel de escena y línea de tiempo a la vez | Una pantalla a la vez con barra inferior: **Escenas · Editar · Película · Trabajos** |
| Menú | Botones arriba | ☰ (proyectos, guion, personajes, música, ajustes) |
| Editar región | Con el ratón | Pintando con el dedo |
| Celular girado | — | Menú lateral y vídeo grande |

Puedes forzar una u otra en **☰ → Vista** (o en la PC: **📱 Celular → Vista en esta pantalla**),
o con `?vista=pc`, `?vista=movil` o `?vista=auto` al final de la dirección.

### Usar desde el celular
El programa sigue corriendo en la PC (proyectos, IA y render); el celular es la pantalla.
1. El celular y la PC deben estar en la **misma red Wi‑Fi**.
2. En la PC pulsa **📱 Celular → Activar acceso desde el celular**.
3. Escanea el código QR con la cámara del celular. Opcional: en el navegador del celular,
   **«Añadir a pantalla de inicio»** para tenerlo como una app con su icono.
4. Si Windows pregunta por el firewall, marca **«Redes privadas»** y pulsa **Permitir**.

Solo entra quien tenga el código secreto del QR (se guarda en el celular para no volver a escanearlo).
Desde el celular no se puede activar, desactivar ni cambiar ese código: solo desde la PC
(**Cambiar código** desconecta a todos los celulares). El acceso queda activado al reiniciar
hasta que pulses **Desactivar**. La dirección para el celular usa el puerto siguiente (7861).

### App de Android (sin PC)
`AnimaPrompt.apk` es el mismo programa funcionando **dentro del teléfono**: el motor (Python),
ffmpeg y la interfaz van en la app, así que no hace falta la PC para nada.
1. Copia `AnimaPrompt.apk` al teléfono y ábrelo. Android pedirá permiso para
   **instalar apps de fuentes desconocidas** (es normal al instalar fuera de Play Store).
2. Abre **AnimaPrompt**. La primera vez tarda unos segundos en preparar el motor.
3. Para IA de verdad: **☰ → Ajustes IA**, elige Replicate o fal.ai y pega tu clave
   (la generación se hace en sus servidores, así que hace falta internet). Sin clave, el modo
   **Demo** funciona sin conexión para aprender el flujo. Claude (guion) también funciona con tu clave.
4. Los vídeos se guardan en el teléfono con **💾 Guardar en el teléfono** (carpeta
   *Películas/AnimaPrompt*) o se envían con **📤 Compartir**.

Mientras genera, la app muestra una notificación «AnimaPrompt está activo» para que el trabajo
siga aunque cambies de app o apagues la pantalla; desde ella puedes cerrarla del todo.
Necesita Android 10 o más nuevo con procesador de 64 bits (arm64, la gran mayoría).
ComfyUI solo sirve si tienes un servidor ComfyUI accesible desde el teléfono.

---

## 2. Proveedores de IA (Ajustes IA)

Cada tarea puede usar un proveedor distinto:

| Tarea | Qué hace |
|---|---|
| Texto → imagen | Crea la imagen clave de una escena |
| Editar imagen | Cambia una imagen con una instrucción (zonas pintadas, personajes) |
| Imagen → vídeo | Anima la imagen clave (y opcionalmente llega a una imagen final) |
| Texto → vídeo | Vídeo directamente desde el prompt |
| Vídeo → vídeo | Edita un clip entero (alcance «Todo el clip») |

| Proveedor | Para qué |
|---|---|
| **Demo (sin conexión)** | Viene activado. Dibuja escenas y animaciones de prueba sin IA ni coste, para aprender el flujo. |
| **Replicate** | Nube, pago por uso. Pega tu token (o usa la variable `REPLICATE_API_TOKEN`). |
| **fal.ai** | Nube, pago por uso. Pega tu clave (o `FAL_KEY`). |
| **ComfyUI** | Gratis con tu propia GPU. Ver `workflows/LEEME.md`. |

Modelos por defecto (puedes escribir cualquier otro en *Ajustes IA*):

| Tarea | Replicate | fal.ai |
|---|---|---|
| Texto → imagen | `black-forest-labs/flux-schnell` | `fal-ai/flux/schnell` |
| Editar imagen | `black-forest-labs/flux-kontext-pro` | `fal-ai/flux-pro/kontext` |
| Imagen → vídeo | `wan-video/wan-2.2-i2v-fast` | `fal-ai/wan/v2.7/image-to-video` |
| Texto → vídeo | `wan-video/wan-2.2-t2v-fast` | `fal-ai/wan/v2.7/text-to-video` |
| Vídeo → vídeo | (elige uno) | (elige uno) |

El programa lee el esquema de cada modelo y adapta solo los parámetros (imagen, imagen final,
duración, fotogramas, proporción, semilla…). Si un modelo necesita algo más, ponlo en
**«Parámetros extra (JSON)»** de esa tarea, por ejemplo `{"resolution": "720p"}`.

> Los servicios en la nube cobran por cada imagen o vídeo. Prueba primero en **borrador** y con escenas cortas.

### Claude (opcional): guion y mejora de prompts
Con Claude, **«Guion con IA»** convierte una idea en escenas completas (prompt, cámara, duración,
transición, personajes) y el botón **✨ Mejorar** reescribe el prompt de una escena.
Para conectarlo en tu PC:
- `ant auth login` (inicia sesión en el navegador con tu cuenta de Claude Console; no hace falta clave), **o**
- una clave de API en *Ajustes IA → Claude* o en la variable `ANTHROPIC_API_KEY`.

Modelo por defecto: `claude-opus-5-5`. Sin Claude, el guion divide tu idea en escenas por frases.

---

## 3. Flujo de trabajo

1. **Proyecto**: nombre, estilo (anime moderno, anime 90s, acuarela, shōnen, chibi, manga B/N,
   cyberpunk, 3D cartoon, 2D cartoon, stop‑motion, pixel art, cinemático o libre),
   proporción (16:9, 9:16, 1:1…), resolución y fps.
2. **Personajes**: descripción y foto de referencia. Marca qué personajes salen en cada escena
   para que se mantengan iguales entre escenas.
3. **Escenas** (línea de tiempo inferior): prompt, prompt negativo, cámara (zoom, paneo, órbita,
   travelling, cámara en mano, crash zoom, aérea…), intensidad de movimiento, duración y semilla.
   - **Imagen clave**: genérala, súbela o usa un fotograma de otro vídeo.
   - **Imagen final** (opcional): la animación termina en esa imagen.
   - **Continuidad**: empieza donde terminó la escena anterior / termina donde empieza la siguiente.
   - **Generar** hace imagen clave + animación; **Generar pendientes** hace todas las escenas.
4. **Cambiar una parte del vídeo** (botón *Editar región* en el visor): para el vídeo en el
   momento exacto, pinta la zona y escribe qué quieres cambiar. Elige el alcance:
   - **Reanimar toda la escena**: el fotograma editado pasa a ser el inicio y se vuelve a animar.
   - **Solo desde este momento**: divide la escena ahí y regenera solo lo que viene después.
   - **Todo el clip (vídeo→vídeo)**: edita el clip entero y mezcla solo la zona pintada.
   - **Solo guardar la imagen**: guarda el fotograma editado como imagen clave.
5. **Otras herramientas de escena**: dividir en el cursor, extender (continúa desde el último
   fotograma), transición generada por IA entre dos escenas, recorte (entrada/salida),
   velocidad, invertir, ajuste de encuadre, gradación de color, texto/subtítulos y transición
   de unión (corte, fundido, barridos…). Arrastra las tarjetas para reordenar (en el celular: «⬅ Mover antes / Mover después ➡» en Edición).
6. **Versiones**: cada generación o edición crea una versión; puedes volver a cualquiera.
7. **Música** y **Película → Render**: *Borrador* (480p, rápido) o *Final*. Descarga el MP4.

Atajos: `Espacio` reproduce/pausa · `Esc` cierra ventanas.

---

## 4. Consejos

- Escribe los prompts de escena en inglés para los modelos de la nube (Claude lo hace por ti en el guion).
- Usa la misma semilla y los mismos personajes para mantener el aspecto entre escenas.
- Para cambiar algo pequeño (ojos, ropa, un objeto) usa *Editar región* en lugar de regenerar todo.
- Los estilos describen rasgos visuales; no copian a estudios ni artistas concretos.

## 5. Límites conocidos

- Cada modelo de la nube acepta duraciones y resoluciones distintas; el programa ajusta los valores
  al rango del modelo, por eso un clip puede salir algo más corto o largo de lo pedido.
- La opción *Invertir* se aplica en el render, no en la vista previa del visor.
- El modo Demo es solo para probar: sus dibujos llevan la marca «DEMO · sin IA».

## 6. Para desarrolladores

```
pip install -r requirements.txt pytest
python -m pytest -q          # pruebas con el proveedor demo (sin red)
pyinstaller AnimaPrompt.spec # crea dist/AnimaPrompt/AnimaPrompt.exe
```

**APK de Android** (`android/`, lo compila `.github/workflows/animaprompt-android.yml`):
- [Chaquopy](https://chaquo.com/chaquopy/) mete Python 3.12 y el paquete `app/` en la app; la
  interfaz es una vista web que abre el servidor local (solo `127.0.0.1` del teléfono, con un
  código secreto por sesión: ver `ANIMAPROMPT_APP_TOKEN` en `lan.py`).
- Sin FastAPI ni pydantic 2 (llevan código en Rust sin versión para Android): el servidor usa
  `app/miniapi.py`, la misma API hecha con Starlette. Para probar ese modo en la PC:
  `ANIMAPROMPT_MINIAPI=1 python -m pytest -q`. El SDK de Anthropic funciona con pydantic 1 y
  `android/shims/jiter` (sustituto en Python puro).
- ffmpeg + x264 se compilan con el NDK (`android/ffmpeg/build_ffmpeg.sh`) y van como
  `libffmpeg.so`, que Android instala en la carpeta desde la que una app puede ejecutar programas.
- Compilar: `gradle -p android assembleRelease` (con el NDK y Python 3.12 instalados; antes
  `android/ffmpeg/build_ffmpeg.sh`). La prueba en emulador está en `android/ci/`.
- Firma: si el repositorio tiene los secretos `ANIMA_KEYSTORE_B64` (el `.jks` en base64) y
  `ANIMA_KEYSTORE_PASSWORD` (alias `animaprompt`), todas las versiones llevan la misma firma y
  se actualizan sin desinstalar. Sin ellos, cada compilación usa una clave temporal.

Estructura: `app/` (servidor FastAPI o `miniapi.py` en Android, proyectos, trabajos en segundo plano, ffmpeg, proveedores, acceso desde el celular en `lan.py`),
`web/` (interfaz), `workflows/` (ComfyUI), `android/` (app de Android), `datos/` (tus proyectos y ajustes, se crea solo).
