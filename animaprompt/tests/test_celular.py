"""Acceso desde el celular: sin el código del QR no se entra; con él, sí (y queda en una cookie)."""
import importlib
import os
import sys

import pytest


@pytest.fixture(scope="module")
def mods(tmp_path_factory):
    os.environ["ANIMAPROMPT_DATA"] = str(tmp_path_factory.mktemp("datos_cel"))
    for m in [m for m in sys.modules if m.startswith("app")]:
        del sys.modules[m]
    server = importlib.import_module("app.server")
    lan = importlib.import_module("app.lan")
    return server, lan


def test_local_y_remoto(mods):
    server, lan = mods
    from starlette.testclient import TestClient

    pc = TestClient(server.app)
    assert pc.get("/api/meta").json()["local"] is True
    assert pc.get("/api/lan").json()["running"] is False
    assert "token" not in pc.get("/api/settings").json().get("lan", {})

    phone = TestClient(server.app, client=("192.168.1.50", 40000), follow_redirects=False)
    # desactivado: nada
    assert phone.get("/").status_code == 403
    lan.set_enabled(True)
    # sin código o con uno falso: no
    assert phone.get("/").status_code == 401
    assert phone.get("/api/projects").status_code == 401
    assert phone.get("/?k=falso").status_code == 401
    # con el código del QR: redirige a / y guarda la cookie
    r = phone.get(f"/?k={lan.token()}")
    assert r.status_code == 303 and lan.COOKIE in r.headers.get("set-cookie", "")
    assert phone.get("/").status_code == 200
    meta = phone.get("/api/meta").json()
    assert meta["local"] is False
    assert phone.get("/api/projects").status_code == 200
    # lo que solo se cambia desde la PC
    assert phone.get("/api/lan").status_code == 403
    assert phone.post("/api/lan", json={"action": "disable"}).status_code == 403
    # al cambiar el código, el celular tiene que volver a escanear
    old = lan.token()
    lan.new_token()
    assert lan.token() != old
    assert phone.get("/api/projects").status_code == 401
    # IPv6 de bucle local y mapeada
    assert lan.is_local("::1") and lan.is_local("::ffff:127.0.0.1") and not lan.is_local("10.0.0.2")
    lan.set_enabled(False)


def test_modo_app_android(mods, monkeypatch):
    """En la app de Android el servidor está en el propio teléfono: hasta desde 127.0.0.1 hace
    falta el código de la app (así otras apps del teléfono no pueden entrar)."""
    server, lan = mods
    from starlette.testclient import TestClient

    monkeypatch.setattr(lan, "APP_TOKEN", "codigo-de-la-app")
    app = TestClient(server.app, client=("127.0.0.1", 50000), follow_redirects=False)
    assert app.get("/api/meta").status_code == 401
    assert app.get("/").status_code == 401
    r = app.get("/?k=codigo-de-la-app")
    assert r.status_code == 303
    meta = app.get("/api/meta").json()
    assert meta["local"] is False  # sin el botón «Celular» dentro del teléfono
    assert app.get("/api/lan").status_code == 403
    assert app.get("/api/projects").status_code == 200
