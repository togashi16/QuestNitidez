@echo off
chcp 65001 >nul
title AnimaPrompt
cd /d "%~dp0"
set "PY=python"
where py >nul 2>nul && set "PY=py -3"
if not exist ".venv\Scripts\python.exe" (
  echo Preparando AnimaPrompt por primera vez, espera un momento...
  %PY% -m venv .venv
  if errorlevel 1 (
    echo.
    echo No se encontro Python 3.10 o superior.
    echo Instalalo desde https://www.python.org/downloads/ marcando "Add python.exe to PATH".
    pause
    exit /b 1
  )
)
".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt
if errorlevel 1 (
  echo Error instalando dependencias. Revisa tu conexion a internet.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" run.py %*
pause
