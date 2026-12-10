# Ola Turbo VR — versión Unity (Meta Quest)

El mismo juego que `jetski-vr/` (la versión web no se ha tocado), rehecho como proyecto de Unity
para compilar un APK nativo para las Quest con OpenXR.

## Cómo está hecho

- `herramientas/exportar.js` abre el juego web (calidad de Quest), y vuelca la escena entera en
  `Assets/Resources/OlaTurbo/`. Vuelca las mallas, los materiales, las texturas, las motos, las manos
  con sus huesos, la isla, las boyas, el circuito y las fuentes de los paneles.
  Se vuelve a ejecutar si cambia la versión web:
  `NODE_PATH=$(npm root -g) node unity/herramientas/exportar.js` (necesita Playwright).
- `Assets/Resources/Shaders/` son los shaders de three.js pasados a Unity con las mismas fórmulas.
  Incluyen los materiales PBR, el agua con trazado de rayos, el cielo, el terreno y la vegetación con
  la luz horneada, las gotas, las estelas, el mapeo de tonos ACES y la niebla.
- `Assets/Scripts/` es la lógica del juego en C#. Está portada de los `.js`:
  - física de la moto, IA de los rivales, circuito y vueltas;
  - HUD, tablero y reloj;
  - mandos y vibración;
  - sonido sintetizado;
  - reflejos del entorno.
- `Assets/Editor/Construir.cs` configura el proyecto para Quest y genera el APK (`Construir.Apk`):
  Android, IL2CPP ARM64, Vulkan y OpenXR con Meta Quest y los mandos Touch.

## Compilar el APK con GitHub Actions (con tu licencia gratuita de Unity)

1. En un PC instala **Unity Hub**, entra con tu cuenta de Unity y activa la licencia
   *Personal* (Preferencias → Licencias → Añadir → licencia personal gratuita).
2. Busca el archivo de licencia que crea Unity Hub:
   - Windows: `C:\ProgramData\Unity\Unity_lic.ulf`
   - macOS: `/Library/Application Support/Unity/Unity_lic.ulf`
   - Linux: `~/.local/share/unity3d/Unity/Unity_lic.ulf`
3. En GitHub, en el repositorio: **Settings → Secrets and variables → Actions → New repository secret**.
   Crea estos tres secretos:
   - `UNITY_LICENSE`: todo el contenido del archivo `Unity_lic.ulf`
   - `UNITY_EMAIL`: el correo de tu cuenta de Unity
   - `UNITY_PASSWORD`: la contraseña de tu cuenta de Unity
4. Ve a **Actions → "APK de Unity (Ola Turbo VR)" → Run workflow**. La primera compilación tarda
   bastante (unos 30–60 min).
5. Descarga el artefacto **OlaTurboVR-Unity-apk** e instálalo en las Quest
   (por ejemplo con SideQuest o `adb install OlaTurboVR.apk`).

Sin esos secretos el flujo no falla: solo avisa de que faltan y no compila.

## Controles

Son los mismos que en la web:

- Gatillo derecho: acelerar.
- Gatillo izquierdo: frenar o ir marcha atrás.
- Joystick: girar. También puedes agarrar los dos grips y girar las manos como un manillar.
- A o clic del joystick izquierdo: turbo.
- B: centrar la vista.
- Y: volver al circuito.
- X: menú.
