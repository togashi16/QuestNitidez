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

# Dormir Tareas

App para Android (teléfono o Meta Quest) que **duerme las apps en segundo plano para liberar RAM**. Está en la carpeta `dormir/`.

## Cómo obtener el APK
Igual que Quest Nitidez: **Actions** → último "Compilar APK" → descarga **DormirTareas-apk** (dentro está `dormir-debug.apk`). En `main` también se guarda como `DormirTareas.apk` en la rama `apk`.

## Activarla (una vez por cada reinicio)
1. Activa las Opciones de desarrollador y la Depuración USB (en Quest: modo desarrollador desde la app Meta Horizon).
2. Conecta el dispositivo a la PC y ejecuta `adb tcpip 5555`.
3. Desconecta el cable, abre **Dormir Tareas** y acepta "Permitir depuración".

Si el teléfono tiene **root**, no hace falta PC: la app usa `su` y basta con conceder el permiso.

## Qué hace
- **Dormir todo**: fuerza la detención (`am force-stop`) de cada app instalada por ti que esté ocupando RAM, y luego vacía los procesos en caché del sistema (`am kill-all`). Muestra la RAM libre antes y después.
- **Modo exigente** (activado por defecto): además, les quita el permiso de funcionar en segundo plano (`RUN_ANY_IN_BACKGROUND`, la misma "restricción de batería" de Ajustes) y las pasa al cubo de espera `restricted`, para que no se vuelvan a despertar solas. Esto se queda guardado aunque reinicies.
- **Despertar apps**: deshace el modo exigente en todas las apps que restringió esta app.
- **Dormir al abrir**: si lo marcas, basta con abrir la app para dormir todo.

Nunca toca apps del sistema, ni el launcher, el teclado, los servicios de accesibilidad, las apps que leen notificaciones (relojes, etc.), el fondo animado o lo que esté reproduciendo música o video.

**Ojo:** una app dormida no recibe notificaciones ni alarmas hasta que la vuelvas a abrir. Toca una app en la lista para **protegerla** (WhatsApp, Telegram, Signal y Messenger ya vienen protegidas).
