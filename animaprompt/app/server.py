"""API web de AnimaPrompt (FastAPI, o su versión mínima en Android) + interfaz en /."""
from __future__ import annotations

import json
import os
from pathlib import Path

from starlette.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse
from starlette.staticfiles import StaticFiles

try:
    if os.environ.get("ANIMAPROMPT_MINIAPI"):
        raise ImportError("forzado")
    from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile
except ImportError:  # Android: sin pydantic 2
    from .miniapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile

from . import lan
from . import settings as cfg
from . import storyboard as sb
from .jobs import JobManager
from .pipeline import Studio, StudioError
from .providers import PROVIDER_INFO, ProviderError
from .store import Store, find_scene, new_id, new_project, new_scene
from .styles import ASPECTS, CAMERAS, GRADES, RESOLUTIONS, STYLES, TRANSITIONS

WEB_DIR = Path(os.environ.get("ANIMAPROMPT_WEB") or cfg.BUNDLE / "web")
IMG_EXT = {"png", "jpg", "jpeg", "webp", "bmp"}
VIDEO_EXT = {"mp4", "webm", "mov", "mkv", "gif", "avi", "m4v"}
AUDIO_EXT = {"mp3", "wav", "ogg", "m4a", "aac", "flac"}

app = FastAPI(title="AnimaPrompt")
store = Store()
jobs = JobManager(workers=int(cfg.load().get("general", {}).get("parallel_jobs", 2)))
studio = Studio(store, jobs)
studio.recover_interrupted()


@app.middleware("http")
async def lan_guard(request: Request, call_next):
    """Desde la PC se entra sin más; desde el celular hace falta el código del QR."""
    if lan.is_local(request.client.host if request.client else None):
        return await call_next(request)
    if not lan.enabled():
        return PlainTextResponse("El acceso desde el celular está desactivado en la PC.", status_code=403)
    given = request.query_params.get("k")
    if given and lan.check(given):
        if request.method == "GET" and request.url.path == "/":
            resp = RedirectResponse("/", status_code=303)
        else:
            resp = await call_next(request)
        resp.set_cookie(lan.COOKIE, given, max_age=365 * 24 * 3600, httponly=True, samesite="lax")
        return resp
    if lan.check(request.cookies.get(lan.COOKIE)):
        if request.url.path.startswith("/api/lan"):
            return JSONResponse({"detail": "Esto solo se puede cambiar desde la PC."}, status_code=403)
        return await call_next(request)
    if request.url.path.startswith(("/api/", "/media/")):
        return JSONResponse({"detail": "Falta el código de acceso. Escanea el QR de la PC."}, status_code=401)
    return HTMLResponse(lan.DENIED_HTML, status_code=401)


def _local_only(request: Request):
    if not lan.is_local(request.client.host if request.client else None):
        raise HTTPException(403, "Esto solo se puede cambiar desde la PC.")


@app.exception_handler(StudioError)
@app.exception_handler(sb.StoryboardError)
@app.exception_handler(ProviderError)
async def _user_error(request: Request, exc: Exception):
    return JSONResponse({"detail": str(exc)}, status_code=400)


@app.exception_handler(KeyError)
async def _not_found(request: Request, exc: KeyError):
    return JSONResponse({"detail": f"No encontrado: {exc}"}, status_code=404)


def _ext(upload: UploadFile, allowed: set[str]) -> str:
    ext = Path(upload.filename or "").suffix.lower().lstrip(".")
    if ext not in allowed:
        raise HTTPException(400, f"Formato no admitido (.{ext}). Usa: {', '.join(sorted(allowed))}")
    return ext


def _save_upload(pid: str, upload: UploadFile, prefix: str, allowed: set[str]) -> Path:
    ext = _ext(upload, allowed)
    path, _ = store.new_media(pid, prefix, ext)
    with open(path, "wb") as f:
        while chunk := upload.file.read(1 << 20):
            f.write(chunk)
    return path


# ------------------------------------------------------------------ interfaz
@app.get("/")
def index():
    return FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-cache"})


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")


@app.get("/media/{pid}/{path:path}")
def media(pid: str, path: str):
    try:
        f = store.abs(pid, path)
    except (ValueError, KeyError):
        raise HTTPException(404)
    if not f or not f.exists():
        raise HTTPException(404)
    return FileResponse(f)


# ------------------------------------------------------------------ meta y ajustes
@app.get("/api/meta")
def meta(request: Request):
    s = cfg.load()
    return {
        "local": lan.is_local(request.client.host if request.client else None),
        "styles": {k: {"name": v["name"], "grade": v["grade"]} for k, v in STYLES.items()},
        "cameras": {k: v[0] for k, v in CAMERAS.items()},
        "grades": {k: v[0] for k, v in GRADES.items()},
        "transitions": TRANSITIONS,
        "aspects": list(ASPECTS.keys()),
        "resolutions": list(RESOLUTIONS.keys()),
        "tasks": cfg.TASK_NAMES,
        "providers": PROVIDER_INFO,
        "active_providers": s.get("providers", {}),
        "claude": sb.has_claude(s),
    }


@app.get("/api/lan")
def lan_status(request: Request):
    _local_only(request)
    return lan.server.status()


@app.post("/api/lan")
def lan_action(request: Request, body: dict = Body(...)):
    """action: enable | disable | regenerate"""
    _local_only(request)
    action = body.get("action")
    if action == "enable":
        lan.set_enabled(True)
        lan.server.start(app)
    elif action == "disable":
        lan.set_enabled(False)
        lan.server.stop()
    elif action == "regenerate":
        lan.new_token()
    else:
        raise HTTPException(400, "Acción no válida")
    return lan.server.status()


@app.get("/api/settings")
def get_settings():
    return cfg.public_view(cfg.load())


@app.put("/api/settings")
async def put_settings(request: Request):
    body = await request.json()
    for section in ("replicate", "fal"):
        extra = (body.get(section) or {}).get("extra")
        if isinstance(extra, dict):
            for task, val in list(extra.items()):
                if isinstance(val, str):
                    try:
                        extra[task] = json.loads(val) if val.strip() else {}
                    except json.JSONDecodeError:
                        raise HTTPException(400, f"Parámetros extra de {section}/{task}: JSON no válido")
    return cfg.public_view(cfg.apply_update(cfg.load(), body))


# ------------------------------------------------------------------ proyectos
@app.get("/api/projects")
def list_projects():
    return store.list()


@app.post("/api/projects")
async def create_project(request: Request):
    body = await request.json() if (await request.body()) else {}
    p = new_project(body.get("title") or "Mi animación", style=body.get("style"), aspect=body.get("aspect"),
                    resolution=body.get("resolution"))
    p["scenes"].append(new_scene(title="Escena 1"))
    return store.create(p)


@app.get("/api/projects/{pid}")
def get_project(pid: str):
    return store.get(pid)


PROJECT_FIELDS = {"title", "style", "aspect", "resolution", "fps", "global_prompt", "negative_prompt"}


@app.put("/api/projects/{pid}")
async def update_project(pid: str, request: Request):
    body = await request.json()

    def f(p):
        for k, v in body.items():
            if k in PROJECT_FIELDS:
                if k == "fps":
                    v = int(max(8, min(60, int(v))))
                if k == "style" and v not in STYLES:
                    continue
                if k == "aspect" and v not in ASPECTS:
                    continue
                if k == "resolution" and v not in RESOLUTIONS:
                    continue
                p[k] = v
        if "music" in body and p.get("music") and isinstance(body["music"], dict):
            for k in ("volume", "fade_in", "fade_out", "loop"):
                if k in body["music"]:
                    p["music"][k] = body["music"][k]
        return p
    return store.mutate(pid, f)


@app.delete("/api/projects/{pid}")
def delete_project(pid: str):
    store.delete(pid)
    return {"ok": True}


@app.post("/api/projects/{pid}/duplicate")
def duplicate_project(pid: str):
    return store.duplicate(pid)


# ------------------------------------------------------------------ escenas
SCENE_FIELDS = {"title", "prompt", "negative_prompt", "style", "characters", "mode", "duration", "camera", "motion",
                "seed", "continuity_prev", "continuity_next", "speed", "reverse", "grade", "fit", "text",
                "transition", "keyframe", "end_frame"}


def _clean_scene_value(k, v, s):
    if k == "duration":
        return round(max(1.0, min(20.0, float(v))), 2)
    if k == "speed":
        return max(0.1, min(8.0, float(v)))
    if k == "motion":
        return max(0.0, min(1.0, float(v)))
    if k == "seed":
        return None if v in (None, "") else int(v)
    if k == "style":
        return v if v in STYLES else None
    if k == "camera" and v not in CAMERAS:
        return "static"
    if k == "grade" and v != "auto" and v not in GRADES:
        return "auto"
    if k == "transition":
        t = v.get("type", "fade") if isinstance(v, dict) else "fade"
        return {"type": t if t in TRANSITIONS else "fade", "duration": max(0.0, min(3.0, float(v.get("duration", 0.5))))}
    if k == "text":
        base = dict(s.get("text") or {})
        base.update(v or {})
        return base
    if k == "keyframe" and v and v not in (s.get("keyframes") or []):
        raise HTTPException(400, "Imagen clave desconocida")
    return v


@app.post("/api/projects/{pid}/scenes")
async def add_scene(pid: str, request: Request):
    body = await request.json() if (await request.body()) else {}
    after = body.pop("after", None)
    fields = {k: v for k, v in body.items() if k in SCENE_FIELDS}
    if after:
        sid = studio.insert_scene_after(pid, after, **fields)
    else:
        def f(p):
            last = p["scenes"][-1] if p["scenes"] else None
            s = new_scene(title=f"Escena {len(p['scenes']) + 1}")
            if last:
                s["characters"] = list(last.get("characters") or [])
            s.update(fields)
            p["scenes"].append(s)
            return s["id"]
        sid = store.mutate(pid, f)
    return {"id": sid, "project": store.get(pid)}


@app.put("/api/projects/{pid}/scenes/{sid}")
async def update_scene(pid: str, sid: str, request: Request):
    body = await request.json()

    def f(p, s):
        for k, v in body.items():
            if k in SCENE_FIELDS:
                s[k] = _clean_scene_value(k, v, s)
        return s
    return store.mutate_scene(pid, sid, f)


@app.delete("/api/projects/{pid}/scenes/{sid}")
def delete_scene(pid: str, sid: str):
    if jobs.active_for_scene(sid):
        raise HTTPException(400, "La escena tiene un trabajo en marcha; cancélalo primero")
    store.mutate(pid, lambda p: p.update(scenes=[s for s in p["scenes"] if s["id"] != sid]))
    return {"ok": True}


@app.post("/api/projects/{pid}/scenes/{sid}/duplicate")
def duplicate_scene(pid: str, sid: str):
    import copy

    def f(p):
        idx = next(i for i, s in enumerate(p["scenes"]) if s["id"] == sid)
        s = copy.deepcopy(p["scenes"][idx])
        s["id"] = new_id("s")
        s["title"] = (s.get("title") or "Escena") + " (copia)"
        s["status"], s["error"] = "idle", ""
        for v in s["versions"]:
            old = v["id"]
            v["id"] = new_id("v")
            if s.get("active_version") == old:
                s["active_version"] = v["id"]
        p["scenes"].insert(idx + 1, s)
        return s["id"]
    return {"id": store.mutate(pid, f)}


@app.post("/api/projects/{pid}/scenes/reorder")
async def reorder_scenes(pid: str, request: Request):
    order = (await request.json()).get("order", [])

    def f(p):
        by_id = {s["id"]: s for s in p["scenes"]}
        new = [by_id[i] for i in order if i in by_id]
        new += [s for s in p["scenes"] if s["id"] not in order]
        p["scenes"] = new
    store.mutate(pid, f)
    return {"ok": True}


@app.post("/api/projects/{pid}/scenes/{sid}/upload")
def upload_scene_media(pid: str, sid: str, file: UploadFile = File(...), target: str = Form("keyframe")):
    find_scene(store.get(pid), sid)
    if target == "video":
        path = _save_upload(pid, file, "import", VIDEO_EXT)
        return studio.import_video(pid, sid, path)
    path = _save_upload(pid, file, "upload", IMG_EXT)
    return {"file": studio.set_keyframe_file(pid, sid, path, target)}


@app.post("/api/projects/{pid}/scenes/{sid}/frame_to_image")
async def frame_to_image(pid: str, sid: str, request: Request):
    """Usa el fotograma visible en el segundo t como imagen clave o imagen final."""
    from . import video as vid
    from .store import active_version
    body = await request.json()
    target = body.get("target", "keyframe")
    s = find_scene(store.get(pid), sid)
    v = active_version(s)
    if not v:
        raise HTTPException(400, "La escena no tiene vídeo")
    t = studio.display_to_source(s, v, float(body.get("time", 0)))
    out, _ = store.new_media(pid, "frame", "png")
    vid.extract_frame(store.abs(pid, v["video"]), t, out)
    return {"file": studio.set_keyframe_file(pid, sid, out, "end_frame" if target == "end_frame" else "keyframe")}


@app.put("/api/projects/{pid}/scenes/{sid}/versions/{vid_id}")
async def update_version(pid: str, sid: str, vid_id: str, request: Request):
    body = await request.json()

    def f(p, s):
        v = next(x for x in s["versions"] if x["id"] == vid_id)
        dur = float(v.get("duration") or 0)
        if body.get("activate"):
            s["active_version"] = vid_id
        if "trim_in" in body:
            v["trim_in"] = round(max(0.0, min(float(body["trim_in"]), dur - 0.1 if dur else 9e9)), 3)
        if "trim_out" in body:
            out = body["trim_out"]
            v["trim_out"] = None if out in (None, "") else round(max(v["trim_in"] + 0.1, min(float(out), dur or 9e9)), 3)
        return s
    return store.mutate_scene(pid, sid, f)


@app.delete("/api/projects/{pid}/scenes/{sid}/versions/{vid_id}")
def delete_version(pid: str, sid: str, vid_id: str):
    studio.delete_version(pid, sid, vid_id)
    return {"ok": True}


# ---- trabajos de IA por escena
def _job(j):
    return j.to_dict()


@app.post("/api/projects/{pid}/scenes/{sid}/keyframe")
def gen_keyframe(pid: str, sid: str):
    return _job(studio.start_keyframe(pid, sid))


@app.post("/api/projects/{pid}/scenes/{sid}/animate")
def gen_animate(pid: str, sid: str):
    return _job(studio.start_animate(pid, sid))


@app.post("/api/projects/{pid}/scenes/{sid}/generate")
def gen_scene(pid: str, sid: str):
    return _job(studio.start_generate(pid, sid))


@app.post("/api/projects/{pid}/generate_all")
async def gen_all(pid: str, request: Request):
    body = await request.json() if (await request.body()) else {}
    return _job(studio.start_generate_all(pid, only_missing=body.get("only_missing", True)))


@app.post("/api/projects/{pid}/scenes/{sid}/edit_region")
def edit_region(pid: str, sid: str, instruction: str = Form(...), scope: str = Form("reanimar"),
                source: str = Form("video"), time: float = Form(0.0), mask: UploadFile | None = File(None)):
    if scope not in ("imagen", "reanimar", "desde_aqui", "video"):
        raise HTTPException(400, "Alcance no válido")
    mask_path = _save_upload(pid, mask, "mask", {"png"}) if mask is not None else None
    return _job(studio.start_edit_region(pid, sid, source=source, time=time, mask=mask_path,
                                         instruction=instruction, scope=scope))


@app.post("/api/projects/{pid}/scenes/{sid}/split")
async def split(pid: str, sid: str, request: Request):
    t = float((await request.json()).get("time", 0))
    new_sid = studio.split_scene(pid, sid, t)
    return {"id": new_sid}


@app.post("/api/projects/{pid}/scenes/{sid}/extend")
async def extend(pid: str, sid: str, request: Request):
    body = await request.json() if (await request.body()) else {}
    job, new_sid = studio.start_extend(pid, sid, body.get("prompt", ""), body.get("duration"))
    return {"job": _job(job), "id": new_sid}


@app.post("/api/projects/{pid}/scenes/{sid}/transition")
async def ai_transition(pid: str, sid: str, request: Request):
    body = await request.json() if (await request.body()) else {}
    job, new_sid = studio.start_ai_transition(pid, sid, body.get("prompt", ""), float(body.get("duration", 3)))
    return {"job": _job(job), "id": new_sid}


@app.post("/api/projects/{pid}/scenes/{sid}/preview")
def preview_scene(pid: str, sid: str):
    return _job(studio.start_render(pid, "borrador", scene_ids=[sid]))


@app.post("/api/projects/{pid}/scenes/{sid}/enhance")
async def enhance(pid: str, sid: str, request: Request):
    body = await request.json() if (await request.body()) else {}
    p = store.get(pid)
    s = find_scene(p, sid)
    prompt = body.get("prompt") or s.get("prompt") or ""
    if not prompt.strip():
        raise HTTPException(400, "Escribe primero una descripción")
    from starlette.concurrency import run_in_threadpool
    new = await run_in_threadpool(sb.enhance_prompt, cfg.load(), prompt, s.get("style") or p.get("style"),
                                  p.get("global_prompt", ""))
    return {"prompt": new}


# ------------------------------------------------------------------ personajes y música
@app.post("/api/projects/{pid}/characters")
def add_character(pid: str, name: str = Form(...), description: str = Form(""),
                  image: UploadFile | None = File(None), cid: str = Form("")):
    rel = None
    if image is not None and image.filename:
        rel = f"media/{_save_upload(pid, image, 'char', IMG_EXT).name}"

    def f(p):
        chars = p.setdefault("characters", [])
        if cid:
            c = next(c for c in chars if c["id"] == cid)
            c["name"], c["description"] = name, description
            if rel:
                c["image"] = rel
            return c
        c = {"id": new_id("c"), "name": name, "description": description, "image": rel}
        chars.append(c)
        return c
    return store.mutate(pid, f)


@app.delete("/api/projects/{pid}/characters/{cid}")
def delete_character(pid: str, cid: str):
    def f(p):
        p["characters"] = [c for c in p.get("characters", []) if c["id"] != cid]
        for s in p["scenes"]:
            s["characters"] = [x for x in s.get("characters", []) if x != cid]
    store.mutate(pid, f)
    return {"ok": True}


@app.post("/api/projects/{pid}/music")
def upload_music(pid: str, file: UploadFile = File(...)):
    path = _save_upload(pid, file, "music", AUDIO_EXT)

    def f(p):
        prev = p.get("music") or {}
        p["music"] = {"file": f"media/{path.name}", "name": file.filename, "volume": prev.get("volume", 0.8),
                      "fade_in": prev.get("fade_in", 0.0), "fade_out": prev.get("fade_out", 2.0),
                      "loop": prev.get("loop", True)}
        return p["music"]
    return store.mutate(pid, f)


@app.delete("/api/projects/{pid}/music")
def delete_music(pid: str):
    store.mutate(pid, lambda p: p.update(music=None))
    return {"ok": True}


# ------------------------------------------------------------------ guion, render y trabajos
@app.post("/api/projects/{pid}/storyboard")
async def make_storyboard(pid: str, request: Request):
    b = await request.json()
    if not (b.get("idea") or "").strip():
        raise HTTPException(400, "Escribe la idea de tu animación")
    return _job(studio.start_storyboard(pid, b["idea"], int(b.get("n", 6)), float(b.get("duration", 5)),
                                        bool(b.get("replace", False)), bool(b.get("use_claude", True))))


@app.post("/api/projects/{pid}/render")
async def render(pid: str, request: Request):
    b = await request.json() if (await request.body()) else {}
    return _job(studio.start_render(pid, b.get("quality", "final")))


@app.delete("/api/projects/{pid}/renders/{rid}")
def delete_render(pid: str, rid: str):
    def f(p):
        r = next((r for r in p.get("renders", []) if r["id"] == rid), None)
        p["renders"] = [x for x in p.get("renders", []) if x["id"] != rid]
        return r
    r = store.mutate(pid, f)
    if r:
        for key in ("file", "thumb"):
            path = store.abs(pid, r.get(key))
            if path and path.exists():
                path.unlink()
    return {"ok": True}


@app.get("/api/jobs")
def list_jobs(project: str | None = None):
    return jobs.list(project)


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    j = jobs.get(job_id)
    if not j:
        raise HTTPException(404, "Trabajo no encontrado")
    j.cancel()
    return j.to_dict()
