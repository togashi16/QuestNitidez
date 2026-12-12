"""Usar AnimaPrompt desde el celular (misma red Wi‑Fi que la PC).

El servidor principal solo escucha en 127.0.0.1 (esta PC). Al activar el acceso desde el
celular se abre un segundo servidor en 0.0.0.0:<puerto> con la misma aplicación. Cualquier
petición que no venga de la propia PC necesita un código secreto, que va dentro del QR; el
celular lo guarda en una cookie y no tiene que volver a escanearlo.

En la app de Android (ANIMAPROMPT_APP_TOKEN) el servidor escucha en 127.0.0.1 del propio
teléfono y toda petición necesita ese código, para que otras apps del teléfono no puedan
entrar; la propia app lo pasa al abrir la interfaz.
"""
from __future__ import annotations

import hmac
import ipaddress
import os
import secrets
import socket
import threading
import time

from . import settings as cfg

COOKIE = "ap_k"
DEFAULT_PORT = 7861
APP_TOKEN = os.environ.get("ANIMAPROMPT_APP_TOKEN") or ""

_cache: dict = {}
_lock = threading.RLock()


# ------------------------------------------------------------------ quién puede entrar
def is_local(host: str | None) -> bool:
    """Peticiones de esta misma PC (o del cliente de pruebas)."""
    if not host or APP_TOKEN:
        return False
    if host in ("testclient", "localhost"):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return ip.is_loopback


def _conf() -> dict:
    with _lock:
        if not _cache:
            s = cfg.load()
            lan = s.get("lan", {})
            tok = lan.get("token") or ""
            if not tok:
                tok = secrets.token_urlsafe(12)
                s["lan"]["token"] = tok
                cfg.save(s)
            _cache.update(token=tok, enabled=bool(lan.get("enabled")), port=int(lan.get("port") or DEFAULT_PORT))
        return _cache


def _store(**changes):
    with _lock:
        s = cfg.load()
        s["lan"].update(changes)
        cfg.save(s)
        _cache.clear()


def token() -> str:
    return APP_TOKEN or _conf()["token"]


def enabled() -> bool:
    return bool(APP_TOKEN) or _conf()["enabled"]


def check(given: str | None) -> bool:
    return bool(given) and hmac.compare_digest(token().encode(), str(given).encode())


def set_enabled(on: bool):
    _store(enabled=bool(on))


def new_token():
    _store(token=secrets.token_urlsafe(12))


# ------------------------------------------------------------------ direcciones de la PC
def lan_ips() -> list[str]:
    found: list[str] = []

    def add(ip: str):
        try:
            a = ipaddress.ip_address(ip)
        except ValueError:
            return
        if a.version == 4 and not a.is_loopback and not a.is_link_local and ip not in found:
            found.append(ip)

    try:  # la interfaz que sale a la red (no envía nada)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.254.254.254", 1))
            add(s.getsockname()[0])
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            add(info[4][0])
    except OSError:
        pass
    return sorted(found, key=lambda ip: (not ipaddress.ip_address(ip).is_private, ip != found[0]))


def qr_svg(text: str) -> str:
    try:
        import segno
    except ImportError:
        return ""
    return segno.make(text, error="m").svg_inline(scale=6, border=2, dark="#000", light="#fff")


# ------------------------------------------------------------------ servidor de red local
class LanServer:
    def __init__(self):
        self.server = None
        self.thread: threading.Thread | None = None
        self.port: int | None = None
        self.error = ""
        self.preferred: int | None = None  # run.py pone el puerto principal + 1
        self._lock = threading.Lock()

    def running(self) -> bool:
        return bool(self.server and self.thread and self.thread.is_alive() and self.server.started)

    def start(self, app, port: int | None = None) -> bool:
        import uvicorn
        with self._lock:
            if self.running():
                return True
            self.error = ""
            first = port or self.preferred or _conf()["port"]
            for p in range(first, first + 10):
                config = uvicorn.Config(app, host="0.0.0.0", port=p, lifespan="off", proxy_headers=False,
                                        log_level="error", access_log=False, timeout_graceful_shutdown=2)
                server = uvicorn.Server(config)
                th = threading.Thread(target=server.run, name="animaprompt-lan", daemon=True)
                th.start()
                t0 = time.time()
                while time.time() - t0 < 6 and th.is_alive() and not server.started:
                    time.sleep(0.05)
                if server.started:
                    self.server, self.thread, self.port = server, th, p
                    return True
                server.should_exit = True
                th.join(timeout=2)
            self.error = f"No se pudo abrir ningún puerto entre {first} y {first + 9}."
            return False

    def stop(self):
        with self._lock:
            if self.server:
                self.server.should_exit = True
            if self.thread:
                self.thread.join(timeout=6)
            self.server = self.thread = None
            self.port = None

    def status(self) -> dict:
        run = self.running()
        urls = [f"http://{ip}:{self.port}/?k={token()}" for ip in lan_ips()] if run else []
        return {
            "enabled": enabled(),
            "running": run,
            "port": self.port or self.preferred or _conf()["port"],
            "urls": urls,
            "qr": qr_svg(urls[0]) if urls else "",
            "error": self.error,
        }


server = LanServer()


DENIED_HTML = """<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>AnimaPrompt</title>
<style>body{background:#0d0d15;color:#e8e8f2;font:16px/1.5 system-ui,sans-serif;display:flex;min-height:100vh;
align-items:center;justify-content:center;margin:0;padding:24px;box-sizing:border-box;text-align:center}
b{color:#ff4fa3}.big{font-size:54px}</style></head><body><div><div class="big">📱</div>
<h2>Falta el código de acceso</h2>
<p>En la PC abre AnimaPrompt, pulsa <b>📱 Celular</b> y escanea el código QR con la cámara de este teléfono.</p>
</div></body></html>"""
