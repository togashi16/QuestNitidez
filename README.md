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

La moto de agua es un modelo de carreras detallado: casco en V profunda con pantoques, reposapiés hundidos con alfombrilla antideslizante, borda con defensa de goma, capó con tomas de aire y faros, asiento tapizado con costuras, manillar con puños de goma estriada, mandos y gatillo de acelerador, espejos, tobera y placa de planeo. La pintura usa materiales PBR con barniz y cada moto lleva su decoración y número. Las manos son una malla de mano articulada real que se cierra sobre los puños (o sobre los mandos en VR, donde los dedos siguen al gatillo y al grip) con guantes de carreras: dorso blanco perforado, palma con silicona antideslizante, protector de nudillos y puño con velcro.

## Jugar en las gafas
1. Activa GitHub Pages una sola vez: en GitHub, **Settings → Pages → Build and deployment → Source: Deploy from a branch → `gh-pages` / `(root)`**. El workflow "Publicar juego VR" sube el juego a la rama `gh-pages` cada vez que hay cambios en `main`.
2. En las Quest abre el navegador y entra en **https://togashi16.github.io/QuestNitidez/**
3. Pulsa **Entrar en VR**, siéntate y aprieta el **gatillo derecho** para empezar la carrera.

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
