#!/usr/bin/env bash
# Instala el APK en el emulador, abre la app, espera a que arranque el motor de Python y
# recorre el flujo completo contra él. Uso: emulator_test.sh <apk> <carpeta de salida>
set -uo pipefail
APK="$1"
OUT="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"
PKG=com.animaprompt.app
mkdir -p "$OUT"

adb wait-for-device
adb shell settings put global window_animation_scale 0 || true
adb shell settings put global transition_animation_scale 0 || true
adb shell settings put global animator_duration_scale 0 || true
adb install -r -g "$APK" || exit 1
adb logcat -c || true
adb shell am start -W -n "$PKG/.MainActivity" || exit 1

URL=""
for _ in $(seq 1 150); do
  URL="$(adb logcat -d -s python.stdout:I 2>/dev/null | grep -o 'ANIMAPROMPT_URL http://127.0.0.1:[0-9]*/?k=[A-Za-z0-9_-]*' | tail -1 | cut -d' ' -f2)"
  [ -n "$URL" ] && break
  if adb logcat -d 2>/dev/null | grep -q "No se pudo iniciar el motor"; then break; fi
  sleep 2
done
adb logcat -d > "$OUT/logcat-arranque.txt" 2>&1
adb exec-out screencap -p > "$OUT/1-arranque.png" 2>/dev/null
if [ -z "$URL" ]; then
  echo "::error::El motor de AnimaPrompt no arrancó en el emulador"
  grep -iE "AnimaPrompt|python|chaquopy|FATAL|AndroidRuntime" "$OUT/logcat-arranque.txt" | tail -80
  exit 1
fi
echo "Motor listo en el emulador: ${URL%%\?*}"
grep "Motor listo" "$OUT/logcat-arranque.txt" | tail -1

PORT="$(echo "$URL" | sed -E 's|http://127.0.0.1:([0-9]+)/.*|\1|')"
TOKEN="${URL##*k=}"
adb forward tcp:7999 "tcp:$PORT" || exit 1

python3 "$HERE/smoke_api.py" "http://127.0.0.1:7999" "$TOKEN" "$OUT"
RC=$?
if [ $RC -ne 0 ]; then
  echo "=== Diagnóstico del fallo"
  echo "Proceso de la app: $(adb shell pidof $PKG || echo 'no está vivo')"
  adb shell dumpsys activity exit-info "$PKG" 2>/dev/null | head -60
  adb logcat -d > "$OUT/logcat-fallo.txt" 2>&1
  grep -E "F DEBUG|F libc|DEBUG   :|libc    :|lowmemorykiller|lmkd|ActivityManager: (Process|Killing|Force)|AndroidRuntime|python\.std(out|err)|AnimaPrompt|chaquopy|SIGSEGV|SIGABRT|backtrace|  #[0-9][0-9] pc" \
    "$OUT/logcat-fallo.txt" | grep -v ANIMAPROMPT_URL | tail -150
fi

# Captura de la interfaz con el proyecto ya generado.
adb shell am force-stop "$PKG"
adb shell am start -W -n "$PKG/.MainActivity" >/dev/null
sleep 25
adb exec-out screencap -p > "$OUT/2-interfaz.png" 2>/dev/null
adb logcat -d > "$OUT/logcat.txt" 2>&1
grep -E "AnimaPrompt|python.std" "$OUT/logcat.txt" | grep -vE "ANIMAPROMPT_URL" | tail -60
exit $RC
