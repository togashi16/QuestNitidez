"""Prueba de humo del motor de AnimaPrompt corriendo DENTRO del emulador de Android.

Uso: python smoke_api.py http://127.0.0.1:<puerto reenviado> <código> <carpeta de salida>
Solo usa la biblioteca estándar. Recorre el flujo del proveedor demo: generar una escena,
editar una región (lee y escribe fotogramas con ffmpeg), guion, generar todo, música, texto,
look de color y render borrador; y comprueba que sin el código no se puede entrar.
"""
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
import wave
import zlib
import struct

BASE, TOKEN, OUT = sys.argv[1].rstrip("/"), sys.argv[2], sys.argv[3]
os.makedirs(OUT, exist_ok=True)


def req(method, path, data=None, *, files=None, fields=None, token=True, raw=False, timeout=120):
    headers = {}
    body = None
    if token:
        headers["Cookie"] = f"ap_k={TOKEN}"
    if files is not None or fields is not None:
        boundary = uuid.uuid4().hex
        parts = []
        for k, v in (fields or {}).items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
        for k, (name, content, ctype) in (files or {}).items():
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\n'
                         f"Content-Type: {ctype}\r\n\r\n".encode() + content + b"\r\n")
        parts.append(f"--{boundary}--\r\n".encode())
        body = b"".join(parts)
        headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    elif data is not None:
        body = json.dumps(data).encode()
        headers["Content-Type"] = "application/json"
    r = urllib.request.Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            content = resp.read()
            return resp.status, (content if raw else json.loads(content or b"null"))
    except urllib.error.HTTPError as e:
        content = e.read()
        try:
            return e.code, json.loads(content)
        except ValueError:
            return e.code, content[:200]


def ok(method, path, data=None, **kw):
    code, res = req(method, path, data, **kw)
    assert code == 200, f"{method} {path} -> {code}: {res}"
    return res


def wait(pid, job, timeout=900):
    t0 = time.time()
    while time.time() - t0 < timeout:
        jobs = ok("GET", f"/api/jobs?project={pid}")
        j = next(x for x in jobs if x["id"] == job["id"])
        if j["status"] not in ("en_cola", "en_curso"):
            assert j["status"] == "listo", f"{j['label']}: {j['error']}\n" + "\n".join(j["logs"][-8:])
            print(f"  ✓ {j['label']} ({time.time() - t0:.1f} s)", flush=True)
            return j
        time.sleep(1)
    raise TimeoutError(job["label"])


def png_mask(w=1280, h=720):
    """Máscara PNG en blanco y negro (un rectángulo central blanco) sin depender de Pillow."""
    rows = []
    for y in range(h):
        inside = h // 5 < y < h * 4 // 5
        row = bytes(255 if inside and w // 4 < x < w * 3 // 4 else 0 for x in range(w))
        rows.append(b"\x00" + row)
    raw = zlib.compress(b"".join(rows), 6)

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0))
            + chunk(b"IDAT", raw) + chunk(b"IEND", b""))


def main():
    t0 = time.time()
    code, _ = req("GET", "/api/meta", token=False)
    assert code == 401, f"sin código debería ser 401 y fue {code}"
    code, _ = req("GET", "/api/lan")
    assert code == 403, f"/api/lan debería estar cerrado en el teléfono ({code})"
    meta = ok("GET", "/api/meta")
    print("meta:", {k: meta.get(k) for k in ("version", "local", "claude")}, flush=True)

    p = ok("POST", "/api/projects", {"title": "Prueba en Android"})
    pid, s1 = p["id"], p["scenes"][0]["id"]
    ok("PUT", f"/api/projects/{pid}/scenes/{s1}", {"prompt": "una chica en una colina al atardecer con sakura",
                                                   "camera": "zoom_in", "duration": 2})
    wait(pid, ok("POST", f"/api/projects/{pid}/scenes/{s1}/generate"))
    s2 = ok("POST", f"/api/projects/{pid}/scenes", {"prompt": "ciudad de noche con lluvia",
                                                    "continuity_prev": True, "duration": 2})["id"]
    wait(pid, ok("POST", f"/api/projects/{pid}/scenes/{s2}/generate"))
    mask = png_mask()
    wait(pid, ok("POST", f"/api/projects/{pid}/scenes/{s2}/edit_region",
                 fields={"instruction": "cielo morado", "scope": "video", "source": "video", "time": "0"},
                 files={"mask": ("mask.png", mask, "image/png")}))
    wait(pid, ok("POST", f"/api/projects/{pid}/storyboard",
                 {"idea": "Un robot encuentra una flor. La cuida.", "n": 2, "duration": 2, "use_claude": False}))
    wait(pid, ok("POST", f"/api/projects/{pid}/generate_all", {}))
    ok("PUT", f"/api/projects/{pid}/scenes/{s1}", {"text": {"content": "¡Empieza!"}, "grade": "neon", "speed": 1.5})

    music = io.BytesIO()
    with wave.open(music, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(8000)
        w.writeframes(b"\x00\x10" * 8000)
    ok("POST", f"/api/projects/{pid}/music", files={"file": ("m.wav", music.getvalue(), "audio/wav")})

    res = wait(pid, ok("POST", f"/api/projects/{pid}/render", {"quality": "borrador"}))["result"]
    assert res["duration"] > 3, res
    code, video = req("GET", f"/media/{pid}/{res['file']}", raw=True)
    assert code == 200 and video[4:8] == b"ftyp", f"el vídeo final no es MP4 ({code}, {video[:16]!r})"
    with open(os.path.join(OUT, "render-android.mp4"), "wb") as f:
        f.write(video)
    print(f"✓ Render final: {res['duration']:.1f} s, {len(video) // 1024} KB, {res['scenes']} escenas "
          f"(total {time.time() - t0:.0f} s)", flush=True)


if __name__ == "__main__":
    main()
