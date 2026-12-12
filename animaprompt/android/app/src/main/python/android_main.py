"""Arranque de AnimaPrompt dentro de la app de Android.

La app (Kotlin) llama a start() una vez; esto levanta el mismo servidor que en la PC, pero
solo en 127.0.0.1 del teléfono y con un código secreto que solo conoce la app.
"""
from __future__ import annotations

import os
import secrets
import socket
import sys
import threading
import time
import traceback

_lock = threading.Lock()
_state: dict = {}


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _setup_env(files_dir: str, cache_dir: str, web_dir: str, workflows_dir: str, native_dir: str):
    os.environ["ANIMAPROMPT_ANDROID"] = "1"
    os.environ["ANIMAPROMPT_DATA"] = os.path.join(files_dir, "datos")
    os.environ["ANIMAPROMPT_WEB"] = web_dir
    os.environ["ANIMAPROMPT_WORKFLOWS"] = workflows_dir
    os.environ["ANIMAPROMPT_MINIAPI"] = "1"
    os.environ.setdefault("ANIMAPROMPT_X264_PRESET", "veryfast")
    ff = os.path.join(native_dir, "libffmpeg.so")
    if os.path.exists(ff):
        os.environ["ANIMAPROMPT_FFMPEG"] = ff
    tmp = os.path.join(cache_dir, "tmp")
    os.makedirs(tmp, exist_ok=True)
    os.environ["TMPDIR"] = tmp
    import tempfile
    tempfile.tempdir = tmp
    os.environ.setdefault("HOME", files_dir)
    try:
        import certifi
        os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    except Exception:
        pass
    os.environ["ANIMAPROMPT_APP_TOKEN"] = _state.setdefault("token", secrets.token_urlsafe(18))


def start(files_dir: str, cache_dir: str, web_dir: str, workflows_dir: str, native_dir: str) -> str:
    """Arranca el servidor (si no estaba ya) y devuelve la dirección para abrir en la vista web."""
    with _lock:
        if _state.get("url") and _state["thread"].is_alive():
            return _state["url"]
        _setup_env(files_dir, cache_dir, web_dir, workflows_dir, native_dir)
        import uvicorn
        from app.server import app

        port = _free_port()
        config = uvicorn.Config(app, host="127.0.0.1", port=port, lifespan="off", log_level="warning",
                                access_log=False, proxy_headers=False, timeout_graceful_shutdown=2)
        server = uvicorn.Server(config)

        def run():
            try:
                server.run()
            except Exception:
                traceback.print_exc()

        th = threading.Thread(target=run, name="animaprompt-server", daemon=True)
        th.start()
        t0 = time.time()
        while not server.started:
            if not th.is_alive():
                raise RuntimeError("El servidor de AnimaPrompt no pudo arrancar")
            if time.time() - t0 > 90:
                raise RuntimeError("El servidor de AnimaPrompt tardó demasiado en arrancar")
            time.sleep(0.05)
        url = f"http://127.0.0.1:{port}/?k={_state['token']}"
        _state.update(url=url, thread=th, server=server, port=port)
        print(f"ANIMAPROMPT_URL {url}", flush=True)
        return url


def info() -> str:
    """Datos de diagnóstico (versión de Python, ffmpeg y paquetes) para el registro."""
    parts = [f"python {sys.version.split()[0]}"]
    for mod in ("numpy", "PIL", "starlette", "uvicorn", "httpx", "pydantic", "anthropic"):
        try:
            m = __import__(mod)
            parts.append(f"{mod} {getattr(m, '__version__', getattr(m, 'VERSION', '?'))}")
        except Exception as e:  # noqa: BLE001
            parts.append(f"{mod} ERROR {e}")
    return ", ".join(parts)


def busy() -> int:
    """Cuántos trabajos hay en cola o en marcha (para mantener vivo el servicio)."""
    if not _state.get("url"):
        return 0
    try:
        from app.server import jobs
        return sum(1 for j in jobs.list(None) if j.get("status") in ("en_cola", "en_curso"))
    except Exception:  # noqa: BLE001
        return 0
