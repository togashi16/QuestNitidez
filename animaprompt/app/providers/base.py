"""Interfaz común de los proveedores de IA y utilidades compartidas."""
from __future__ import annotations

import base64
import mimetypes
import re
from dataclasses import dataclass, field
from pathlib import Path

import httpx

from ..jobs import Job


@dataclass
class GenRequest:
    """Petición genérica. Cada proveedor usa lo que su modelo admita."""
    out: Path                       # dónde guardar el resultado
    prompt: str = ""
    negative_prompt: str = ""
    width: int = 1280
    height: int = 720
    aspect: str = "16:9"
    resolution: str = "720p"
    seed: int | None = None
    duration: float = 5.0
    fps: int = 24
    motion: float = 0.5
    camera: str = "static"
    style: str = "anime_moderno"
    image: Path | None = None       # imagen de inicio / imagen a editar
    end_image: Path | None = None   # imagen final (si el modelo lo admite)
    reference_images: list[Path] = field(default_factory=list)  # personajes
    video: Path | None = None       # vídeo a editar (vedit)
    mask: Path | None = None
    workdir: Path | None = None
    keep_aspect: bool = True        # edit: mantener el encuadre de la imagen de entrada


class ProviderError(RuntimeError):
    pass


class Provider:
    name = "base"
    label = "Base"

    def __init__(self, settings: dict):
        self.settings = settings

    def model_for(self, task: str) -> str:
        return ""

    def run(self, task: str, req: GenRequest, job: Job) -> Path:
        fn = getattr(self, task, None)
        if not fn:
            raise ProviderError(f"{self.label} no implementa la tarea {task}")
        return fn(req, job)

    # Tareas: t2i, edit, i2v, t2v, vedit -> cada una devuelve la ruta del archivo generado.


# ------------------------------------------------------------- utilidades HTTP
def download(url: str, out: Path, job: Job | None = None, headers: dict | None = None) -> Path:
    if url.startswith("data:"):
        _, b64 = url.split(",", 1)
        out.write_bytes(base64.b64decode(b64))
        return out
    with httpx.stream("GET", url, follow_redirects=True, timeout=300, headers=headers or {}) as r:
        r.raise_for_status()
        with open(out, "wb") as f:
            for chunk in r.iter_bytes(1 << 16):
                if job:
                    job.check()
                f.write(chunk)
    return out


def data_uri(path: Path) -> str:
    mime = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
    return f"data:{mime};base64," + base64.b64encode(Path(path).read_bytes()).decode()


def guess_ext(url: str, default: str) -> str:
    m = re.search(r"\.(mp4|webm|mov|gif|png|jpe?g|webp)(?:\?|$)", url.lower())
    return m.group(1) if m else default


def find_media_urls(obj, kinds=("video", "image")) -> list[str]:
    """Busca URLs de archivos dentro de una respuesta JSON cualquiera."""
    found: list[str] = []

    def walk(o, key=""):
        if isinstance(o, str):
            if o.startswith("http") or o.startswith("data:"):
                found.append(o)
        elif isinstance(o, dict):
            if isinstance(o.get("url"), str):
                found.append(o["url"])
            for k, v in o.items():
                if k != "url":
                    walk(v, k)
        elif isinstance(o, (list, tuple)):
            for v in o:
                walk(v, key)
    walk(obj)
    return found


# ------------------------------------------------------------- mapeo de parámetros
# Nombres equivalentes que usan distintos modelos para el mismo concepto.
ALIASES = {
    "prompt": ["prompt", "text", "caption", "instruction"],
    "negative_prompt": ["negative_prompt", "negative"],
    "image": ["image", "input_image", "image_url", "start_image", "start_image_url", "first_frame_image",
              "first_frame", "first_frame_url", "init_image", "img", "input_image_url"],
    "end_image": ["last_image", "end_image", "end_image_url", "last_frame_image", "last_frame", "last_frame_url",
                  "tail_image", "tail_image_url", "end_frame", "image_tail", "end_frame_url"],
    "reference_images": ["reference_images", "image_urls", "reference_image_urls", "input_images", "images"],
    "video": ["video", "video_url", "input_video", "video_path"],
    "mask": ["mask", "mask_url", "mask_image", "mask_image_url"],
    "seed": ["seed"],
    "duration": ["duration", "video_duration", "seconds", "duration_seconds"],
    "num_frames": ["num_frames", "frames", "video_length", "max_frames", "length", "frame_num"],
    "fps": ["frames_per_second", "fps", "frame_rate"],
    "aspect_ratio": ["aspect_ratio"],
    "resolution": ["resolution"],
    "width": ["width"],
    "height": ["height"],
    "image_size": ["image_size"],
}

FILE_FIELDS = {"image", "end_image", "video", "mask", "reference_images"}


def resolve_ref(schema: dict, root: dict) -> dict:
    """Resuelve $ref / allOf / anyOf simples de un esquema OpenAPI."""
    if not isinstance(schema, dict):
        return {}
    if "$ref" in schema:
        path = schema["$ref"].lstrip("#/").split("/")
        node = root
        for p in path:
            node = node.get(p, {}) if isinstance(node, dict) else {}
        merged = dict(resolve_ref(node, root))
        merged.update({k: v for k, v in schema.items() if k != "$ref"})
        return merged
    for key in ("allOf",):
        if key in schema and schema[key]:
            merged = {}
            for sub in schema[key]:
                merged.update(resolve_ref(sub, root))
            merged.update({k: v for k, v in schema.items() if k != key})
            return merged
    return schema


def _ratio(s: str) -> float | None:
    m = re.match(r"^\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$", str(s))
    if m:
        return float(m.group(1)) / float(m.group(2))
    return None


def _num_in(s) -> float | None:
    m = re.search(r"(\d+(?:\.\d+)?)", str(s))
    return float(m.group(1)) if m else None


def coerce(value, prop: dict, root: dict, canonical: str):
    """Adapta un valor al tipo / enum / rango que pide el modelo. None = omitir."""
    prop = resolve_ref(prop, root)
    options = prop.get("enum")
    if not options:
        for alt in prop.get("anyOf", []) + prop.get("oneOf", []):
            alt = resolve_ref(alt, root)
            if alt.get("enum"):
                options = alt["enum"]
                break
    if options:
        if value in options:
            return value
        if str(value) in [str(o) for o in options]:
            return next(o for o in options if str(o) == str(value))
        if canonical == "aspect_ratio":
            if value == "match_input_image":
                return None
            target = _ratio(value) or 16 / 9
            cands = [(abs((_ratio(o) or 99) - target), o) for o in options if _ratio(o)]
            return min(cands)[1] if cands else None
        if canonical == "image_size":
            return value if value in options else None
        target = _num_in(value)
        if target is not None:
            cands = [(abs(_num_in(o) - target), o) for o in options if _num_in(o) is not None]
            if cands:
                return min(cands)[1]
        return None
    typ = prop.get("type")
    if typ is None:
        for alt in prop.get("anyOf", []):
            alt = resolve_ref(alt, root)
            if alt.get("type") and alt.get("type") != "null":
                typ = alt["type"]
                prop = {**alt, **{k: v for k, v in prop.items() if k in ("minimum", "maximum")}}
                break
    if typ in ("integer", "number") and value is not None and not isinstance(value, (list, dict)):
        try:
            v = float(value)
        except (TypeError, ValueError):
            return None
        if "minimum" in prop:
            v = max(v, float(prop["minimum"]))
        if "maximum" in prop:
            v = min(v, float(prop["maximum"]))
        return int(round(v)) if typ == "integer" else v
    if typ == "string" and isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(int(value)) if float(value).is_integer() else str(value)
    if typ == "array" and not isinstance(value, list):
        return [value]
    return value


def map_inputs(canonical: dict, props: dict | None, root: dict, fallback_keys: dict, log) -> dict:
    """Convierte parámetros canónicos a los nombres del modelo usando su esquema.
    Si no hay esquema, usa fallback_keys (canónico -> nombre)."""
    out = {}
    for name, value in canonical.items():
        if value is None or value == "" or value == []:
            continue
        if props is None:
            key = fallback_keys.get(name)
            if key:
                out[key] = value
            continue
        key = next((a for a in ALIASES.get(name, [name]) if a in props), None)
        if not key:
            if name in ("end_image", "negative_prompt", "mask", "reference_images"):
                log(f"Aviso: el modelo no admite '{name}', se ignora.")
            continue
        if key in out:
            continue
        v = coerce(value, props[key], root, name)
        if v is not None:
            out[key] = v
        else:
            log(f"Aviso: valor {value!r} no válido para '{key}', se usa el del modelo.")
    return out
