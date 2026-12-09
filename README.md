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

# Ola Turbo VR (juego)

Carrera de motos de agua en realidad virtual para Meta Quest, en una bahía tropical: olas con físicas de flotación (la moto cabecea, se inclina en las curvas y salta con las olas), agua turquesa con espuma y estelas, selva, playas con palmeras, rocas, gradas con público, boyas, cinco rivales con IA y un HUD holográfico con velocidad, turbo, vuelta y minimapa.

Está hecho con WebXR + three.js (carpeta `jetski-vr/`), así que se juega desde el **navegador de las Quest**, sin instalar nada.

La moto de agua es un modelo de carreras supercargado detallado, al estilo de las motos de competición actuales: casco en V profunda negro brillante con pantoques, defensa gris gruesa en la borda y en el morro, capó facetado con pintura metálica turquesa, galones lima y rejillas, tablero de fibra de carbono con visera en tejado y tira LED, pantalla TFT octogonal con LCD central y medidores cian, mejillas pintadas y espejos negros angulosos (en calidad alta muestran la vista trasera real), manillar de carreras con carenado de fibra de carbono barnizada (escudo central facetado enmarcado por tiras LED cian), piñas de mandos con botones con iconos y columna de carbono con LEDs, reposapiés con alfombrilla clara, asiento escalonado bicolor, asa trasera en lazo, patines laterales con respiraderos, puños de goma estriada y gatillo de acelerador, tobera y placa de planeo. Cada zona tiene su propio material PBR (barniz, rugosidad y metal pintados en un mapa) y refleja el entorno real: un cubo de reflejos dinámico captura el cielo, la isla, el agua y los rivales alrededor del jugador. Cada moto lleva su color de capó y su número. Las manos son una malla de mano articulada real que se cierra sobre los puños (o sobre los mandos en VR, donde los dedos siguen al gatillo y al grip) con guantes de carreras: dorso blanco perforado, palma con silicona antideslizante, protector de nudillos y puño con velcro.

## Jugar en las gafas
1. Activa GitHub Pages una sola vez: en GitHub, **Settings → Pages → Build and deployment → Source: Deploy from a branch → `gh-pages` / `(root)`**. El workflow "Publicar juego VR" sube el juego a la rama `gh-pages` cada vez que hay cambios en `main`.
2. En las Quest abre el navegador y entra en **https://togashi16.github.io/QuestNitidez/**
3. Pulsa **Entrar en VR**, siéntate y aprieta el **gatillo derecho** para empezar la carrera.

## APK para las Quest (sin internet)
El juego también se instala como app. El APK lleva el juego dentro (módulo `olaturbo/`).
1. GitHub lo compila solo: pestaña **Actions** → último "Compilar APK" → descarga **OlaTurboVR-apk** (viene en un .zip; dentro está `olaturbo-debug.apk`).
2. Instálalo como la otra app: modo desarrollador y SideQuest o `adb install olaturbo-debug.apk`.
3. Abre **Ola Turbo VR** desde la Biblioteca → **Fuentes desconocidas**.

La app arranca un pequeño servidor dentro de las gafas y abre el juego en el **navegador de las Quest** (`http://127.0.0.1:8642`). Así funciona porque las Quest solo permiten la realidad virtual web en su navegador. No hace falta internet ni GitHub Pages. Después pulsa **Entrar en VR**. El botón **Cerrar servidor** (o "Cerrar" en el aviso del sistema) lo apaga.

Cada compilación de GitHub firma el APK con una clave de depuración nueva. Para instalar una versión más nueva, desinstala antes la anterior.

## Controles en VR
| Mando | Acción |
|---|---|
| Gatillo derecho | Acelerar |
| Gatillo izquierdo | Frenar / marcha atrás |
| Joystick | Girar |
| Los dos grips apretados | Manillar real: gira las manos como en una moto de agua |
| A (o clic del joystick izquierdo) | Turbo |
| B | Centrar la vista |
| Y | Volver al circuito |
| X | Pausa / continuar |

En pantalla (PC o móvil): `W/S` acelerar y frenar, `A/D` girar, `Shift` turbo, `C` cámara, `R` volver al circuito, `Esc` pausa; en el móvil aparecen botones táctiles.

## Calidad
En las Quest se usa automáticamente un nivel de detalle más ligero para ir fluido. Se puede forzar con `?calidad=alta` o `?calidad=baja` al final de la dirección.

## Probar en la PC
Desde la carpeta `jetski-vr/` ejecuta un servidor local (por ejemplo `npx http-server`) y abre la dirección que muestra.

## Créditos
- Malla de la mano: perfil `generic-hand` de [WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles) (W3C), licencia W3C Software and Document License; ver `jetski-vr/models/LICENSE-hands.md`.
- [three.js](https://threejs.org) y su `GLTFLoader` (licencia MIT).
