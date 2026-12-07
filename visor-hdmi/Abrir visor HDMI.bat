@echo off
rem Abre el Visor HDMI en su propia ventana (sin pestanas ni barra de direcciones).
setlocal
set "ARCHIVO=%~dp0visor-hdmi.html"
set "URL=file:///%ARCHIVO:\=/%"

set "NAV="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "NAV=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined NAV if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "NAV=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined NAV if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "NAV=%LocalAppData%\Google\Chrome\Application\chrome.exe"

if defined NAV (
  start "" "%NAV%" --app="%URL%" --window-size=1280,760
) else (
  start "" msedge --app="%URL%" --window-size=1280,760
)
