"""Flujo completo con el proveedor demo (sin red): generar, continuidad, dividir, editar región,
extender, transición IA, guion, música y render final."""
import importlib
import io
import os
import sys
import time

import pytest
from PIL import Image, ImageDraw


@pytest.fixture(scope="module")
def client(tmp_path_factory):
    os.environ["ANIMAPROMPT_DATA"] = str(tmp_path_factory.mktemp("datos"))
    for m in [m for m in sys.modules if m.startswith("app")]:
        del sys.modules[m]
    server = importlib.import_module("app.server")
    from starlette.testclient import TestClient
    return TestClient(server.app)


def wait(c, pid, job, timeout=180):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = next(x for x in c.get(f"/api/jobs?project={pid}").json() if x["id"] == job["id"])
        if j["status"] not in ("en_cola", "en_curso"):
            assert j["status"] == "listo", f"{j['label']}: {j['error']}\n" + "\n".join(j["logs"][-5:])
            return j
        time.sleep(0.3)
    raise TimeoutError(job["label"])


def mask_png():
    m = Image.new("L", (1280, 720), 0)
    ImageDraw.Draw(m).ellipse([300, 100, 900, 500], fill=255)
    buf = io.BytesIO()
    m.save(buf, "PNG")
    buf.seek(0)
    return buf


def test_flujo_completo(client):
    c = client
    p = c.post("/api/projects", json={"title": "Prueba"}).json()
    pid, s1 = p["id"], p["scenes"][0]["id"]
    c.put(f"/api/projects/{pid}/scenes/{s1}", json={"prompt": "una chica en una colina al atardecer con sakura",
                                                     "camera": "zoom_in", "duration": 3})
    wait(c, pid, c.post(f"/api/projects/{pid}/scenes/{s1}/generate").json())
    s = c.get(f"/api/projects/{pid}").json()["scenes"][0]
    assert s["keyframe"] and s["active_version"] and s["status"] == "done"

    s2 = c.post(f"/api/projects/{pid}/scenes", json={"prompt": "ciudad de noche con lluvia", "continuity_prev": True,
                                                      "duration": 3}).json()["id"]
    wait(c, pid, c.post(f"/api/projects/{pid}/scenes/{s2}/generate").json())

    # dividir y editar región "desde aquí"
    new = c.post(f"/api/projects/{pid}/scenes/{s1}/split", json={"time": 1.5}).json()["id"]
    assert new
    j = c.post(f"/api/projects/{pid}/scenes/{s2}/edit_region",
               data={"instruction": "cielo morado", "scope": "desde_aqui", "source": "video", "time": "1.2"},
               files={"mask": ("mask.png", mask_png(), "image/png")}).json()
    wait(c, pid, j)
    j = c.post(f"/api/projects/{pid}/scenes/{s2}/edit_region",
               data={"instruction": "todo rojo", "scope": "video", "source": "video", "time": "0"},
               files={"mask": ("mask.png", mask_png(), "image/png")}).json()
    wait(c, pid, j)

    r = c.post(f"/api/projects/{pid}/scenes/{s2}/extend", json={"prompt": "sigue lloviendo"}).json()
    wait(c, pid, r["job"])
    r = c.post(f"/api/projects/{pid}/scenes/{s1}/transition", json={"duration": 2}).json()
    wait(c, pid, r["job"])

    wait(c, pid, c.post(f"/api/projects/{pid}/storyboard",
                        json={"idea": "Un robot encuentra una flor. La cuida. Florece.", "n": 2, "duration": 2,
                              "use_claude": False}).json())
    wait(c, pid, c.post(f"/api/projects/{pid}/generate_all", json={}).json())

    c.put(f"/api/projects/{pid}/scenes/{s1}", json={"text": {"content": "¡Empieza!"}, "grade": "neon", "speed": 1.5})
    music = io.BytesIO()
    import wave
    with wave.open(music, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000); w.writeframes(b"\x00\x10" * 8000)
    music.seek(0)
    assert c.post(f"/api/projects/{pid}/music", files={"file": ("m.wav", music, "audio/wav")}).status_code == 200

    res = wait(c, pid, c.post(f"/api/projects/{pid}/render", json={"quality": "borrador"}).json())["result"]
    p = c.get(f"/api/projects/{pid}").json()
    assert res["scenes"] == len(p["scenes"]) >= 7
    assert res["duration"] > 5
    from app import video as vid
    from app.server import store
    info = vid.probe(store.abs(pid, res["file"]))
    assert info["has_audio"] and info["codec"] == "h264" and info["height"] == 480
    assert all(s["status"] in ("done", "idle") for s in p["scenes"])
    assert c.get(f"/media/{pid}/{res['file']}").status_code == 200
    with pytest.raises(ValueError):
        store.abs(pid, "../../ajustes.json")
