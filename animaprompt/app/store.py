"""Persistencia de proyectos en disco: datos/proyectos/<id>/proyecto.json + media/."""
from __future__ import annotations

import copy
import json
import os
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Callable

from .settings import DATA_DIR

PROJECTS_DIR = DATA_DIR / "proyectos"


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def now() -> float:
    return round(time.time(), 3)


def new_scene(**kw) -> dict:
    scene = {
        "id": new_id("s"),
        "title": "Escena",
        "prompt": "",
        "negative_prompt": "",
        "style": None,            # None = usa el estilo del proyecto
        "characters": [],
        "mode": "auto",           # auto (imagen clave -> animar) | texto (texto -> vídeo directo)
        "duration": 5.0,
        "camera": "static",
        "motion": 0.5,
        "seed": None,
        "keyframe": None,         # imagen de inicio (ruta relativa media/...)
        "keyframes": [],          # historial de imágenes clave
        "end_frame": None,        # imagen final opcional
        "continuity_prev": False,  # empezar desde el último fotograma de la escena anterior
        "continuity_next": False,  # terminar en el primer fotograma de la siguiente
        "versions": [],
        "active_version": None,
        "speed": 1.0,
        "reverse": False,
        "grade": "auto",          # auto = el del estilo
        "fit": "cover",           # cover (recorta) | contain (bandas)
        "text": {"content": "", "position": "bottom", "size": 5, "color": "#ffffff", "start": 0.0, "end": None},
        "transition": {"type": "fade", "duration": 0.5},
        "status": "idle",
        "progress": 0.0,
        "message": "",
        "error": "",
    }
    for k, v in kw.items():
        if k in scene and v is not None:
            scene[k] = v
    return scene


def new_version(video: str, **kw) -> dict:
    v = {
        "id": new_id("v"),
        "video": video,
        "thumb": None,
        "duration": None,
        "trim_in": 0.0,
        "trim_out": None,
        "kind": "generada",
        "prompt": "",
        "seed": None,
        "provider": "",
        "model": "",
        "keyframe": None,
        "created": now(),
    }
    v.update({k: val for k, val in kw.items() if val is not None})
    return v


def new_project(title: str = "Mi animación", **kw) -> dict:
    p = {
        "id": new_id("p"),
        "title": title,
        "created": now(),
        "updated": now(),
        "style": "anime_moderno",
        "aspect": "16:9",
        "resolution": "720p",
        "fps": 24,
        "global_prompt": "",
        "negative_prompt": "",
        "characters": [],
        "music": None,
        "scenes": [],
        "renders": [],
    }
    for k, v in kw.items():
        if k in p and v is not None:
            p[k] = v
    return p


class Store:
    def __init__(self, root: Path = PROJECTS_DIR):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self._locks: dict[str, threading.RLock] = {}
        self._global = threading.Lock()

    # ---------- rutas ----------
    def lock(self, pid: str) -> threading.RLock:
        with self._global:
            return self._locks.setdefault(pid, threading.RLock())

    def project_dir(self, pid: str) -> Path:
        if not pid or "/" in pid or "\\" in pid or ".." in pid:
            raise KeyError(pid)
        return self.root / pid

    def media_dir(self, pid: str) -> Path:
        d = self.project_dir(pid) / "media"
        d.mkdir(parents=True, exist_ok=True)
        return d

    def new_media(self, pid: str, prefix: str, ext: str) -> tuple[Path, str]:
        name = f"{prefix}_{uuid.uuid4().hex[:10]}.{ext.lstrip('.')}"
        return self.media_dir(pid) / name, f"media/{name}"

    def abs(self, pid: str, rel: str | None) -> Path | None:
        if not rel:
            return None
        base = self.project_dir(pid).resolve()
        p = (base / rel).resolve()
        if base not in p.parents and p != base:
            raise ValueError("ruta fuera del proyecto")
        return p

    # ---------- CRUD ----------
    def list(self) -> list[dict]:
        out = []
        for d in self.root.iterdir():
            f = d / "proyecto.json"
            if f.exists():
                try:
                    p = json.loads(f.read_text("utf-8"))
                    thumb = None
                    for s in p.get("scenes", []):
                        v = active_version(s)
                        if v and v.get("thumb"):
                            thumb = v["thumb"]
                            break
                        if s.get("keyframe"):
                            thumb = s["keyframe"]
                            break
                    out.append({"id": p["id"], "title": p.get("title", ""), "updated": p.get("updated", 0),
                                "scenes": len(p.get("scenes", [])), "thumb": thumb})
                except Exception:
                    continue
        return sorted(out, key=lambda x: -x["updated"])

    def create(self, project: dict) -> dict:
        d = self.project_dir(project["id"])
        (d / "media").mkdir(parents=True, exist_ok=True)
        self._write(project)
        return project

    def get(self, pid: str) -> dict:
        f = self.project_dir(pid) / "proyecto.json"
        if not f.exists():
            raise KeyError(pid)
        with self.lock(pid):
            return json.loads(f.read_text("utf-8"))

    def _write(self, project: dict) -> None:
        f = self.project_dir(project["id"]) / "proyecto.json"
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(project, indent=1, ensure_ascii=False), "utf-8")
        os.replace(tmp, f)

    def mutate(self, pid: str, fn: Callable[[dict], object]):
        """Carga, modifica y guarda el proyecto de forma atómica. Devuelve lo que devuelva fn."""
        with self.lock(pid):
            p = self.get(pid)
            result = fn(p)
            p["updated"] = now()
            self._write(p)
            return result

    def mutate_scene(self, pid: str, sid: str, fn: Callable[[dict, dict], object]):
        def _f(p):
            s = find_scene(p, sid)
            return fn(p, s)
        return self.mutate(pid, _f)

    def set_scene_status(self, pid: str, sid: str, status: str, message: str = "", progress: float | None = None,
                         error: str = "") -> None:
        def _f(p, s):
            s["status"] = status
            s["message"] = message
            s["error"] = error
            if progress is not None:
                s["progress"] = progress
        try:
            self.mutate_scene(pid, sid, _f)
        except KeyError:
            pass

    def delete(self, pid: str) -> None:
        d = self.project_dir(pid)
        if d.exists():
            shutil.rmtree(d)

    def duplicate(self, pid: str) -> dict:
        p = self.get(pid)
        q = copy.deepcopy(p)
        q["id"] = new_id("p")
        q["title"] = p["title"] + " (copia)"
        q["created"] = q["updated"] = now()
        shutil.copytree(self.project_dir(pid) / "media", self.project_dir(q["id"]) / "media")
        self._write(q)
        return q


# ---------- utilidades ----------
def find_scene(project: dict, sid: str) -> dict:
    for s in project.get("scenes", []):
        if s["id"] == sid:
            return s
    raise KeyError(sid)


def scene_index(project: dict, sid: str) -> int:
    for i, s in enumerate(project.get("scenes", [])):
        if s["id"] == sid:
            return i
    raise KeyError(sid)


def active_version(scene: dict) -> dict | None:
    vid = scene.get("active_version")
    for v in scene.get("versions", []):
        if v["id"] == vid:
            return v
    return None


def version_range(version: dict) -> tuple[float, float]:
    """(inicio, fin) en segundos dentro del vídeo fuente de una versión."""
    dur = float(version.get("duration") or 0)
    a = float(version.get("trim_in") or 0)
    b = version.get("trim_out")
    b = float(b) if b is not None else dur
    if dur:
        b = min(b, dur)
    return a, max(a, b)


def scene_play_duration(scene: dict) -> float:
    v = active_version(scene)
    if not v:
        return float(scene.get("duration") or 0)
    a, b = version_range(v)
    return (b - a) / max(0.05, float(scene.get("speed") or 1.0))
