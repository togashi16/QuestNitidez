"""Proveedores en la nube: Replicate y fal.ai.

Ambos leen el esquema del modelo (OpenAPI) para adaptar automáticamente los
parámetros (nombres, enums, rangos). Así puedes poner el ID de casi cualquier
modelo de imagen o vídeo en Ajustes sin tocar código.
"""
from __future__ import annotations

import time
from pathlib import Path

import httpx

from ..jobs import Job
from ..settings import secret
from .base import (FILE_FIELDS, ALIASES, GenRequest, Provider, ProviderError, data_uri, download, find_media_urls,
                   guess_ext, map_inputs, resolve_ref)

TASK_CANONICAL = {
    "t2i": ["prompt", "negative_prompt", "seed", "aspect_ratio", "image_size", "width", "height"],
    "edit": ["prompt", "image", "reference_images", "seed", "aspect_ratio"],
    "i2v": ["prompt", "negative_prompt", "image", "end_image", "seed", "duration", "num_frames", "fps",
            "resolution", "aspect_ratio"],
    "t2v": ["prompt", "negative_prompt", "seed", "duration", "num_frames", "fps", "resolution", "aspect_ratio",
            "width", "height"],
    "vedit": ["prompt", "video", "seed", "resolution"],
}

FAL_SIZES = {"16:9": "landscape_16_9", "9:16": "portrait_16_9", "4:3": "landscape_4_3", "3:4": "portrait_4_3",
             "1:1": "square_hd", "21:9": "landscape_16_9"}


def _find_key(props: dict | None, canonical: str) -> str | None:
    if not props:
        return None
    return next((a for a in ALIASES.get(canonical, [canonical]) if a in props), None)


def build_canonical(task: str, req: GenRequest, props: dict | None, root: dict) -> dict:
    vals: dict = {
        "prompt": req.prompt,
        "negative_prompt": req.negative_prompt,
        "seed": req.seed,
        "aspect_ratio": req.aspect,
        "width": req.width,
        "height": req.height,
        "resolution": req.resolution,
        "image": req.image,
        "end_image": req.end_image,
        "reference_images": [p for p in req.reference_images] or None,
        "video": req.video,
        "duration": req.duration,
    }
    if task == "edit" and req.keep_aspect:
        vals["aspect_ratio"] = "match_input_image"
    if task == "t2i":
        vals["image_size"] = FAL_SIZES.get(req.aspect, "landscape_16_9")
        fkey = _find_key(props, "image_size")
        if fkey:
            p = resolve_ref(props[fkey], root)
            alts = [resolve_ref(a, root) for a in p.get("anyOf", []) + p.get("oneOf", [])]
            if any(a.get("type") == "object" or "properties" in a for a in alts):
                vals["image_size"] = {"width": req.width, "height": req.height}
    # fotogramas / fps: respeta los límites del modelo
    fps = req.fps
    fkey = _find_key(props, "fps")
    if fkey:
        p = resolve_ref(props[fkey], root)
        lo, hi = p.get("minimum", 1), p.get("maximum", 60)
        fps = int(min(max(fps, lo), hi))
    elif _find_key(props, "num_frames"):
        fps = 16  # la mayoría de modelos Wan/Hunyuan trabajan a 16 fps si no se indica
    vals["fps"] = fps
    vals["num_frames"] = int(round(req.duration * fps)) + 1
    return {k: vals.get(k) for k in TASK_CANONICAL[task]}


class RemoteProvider(Provider):
    section = ""

    def model_for(self, task: str) -> str:
        return (self.settings.get(self.section, {}).get("models", {}).get(task) or "").strip()

    def extra_for(self, task: str) -> dict:
        extra = self.settings.get(self.section, {}).get("extra", {}).get(task) or {}
        return extra if isinstance(extra, dict) else {}

    def poll_limit(self) -> float:
        return float(self.settings.get("general", {}).get("max_poll_minutes", 20)) * 60

    def upload(self, path: Path, job: Job) -> str:
        return data_uri(path)

    def _prepare(self, task: str, req: GenRequest, job: Job) -> tuple[str, dict]:
        model = self.model_for(task)
        if not model:
            raise ProviderError(f"No hay modelo configurado en {self.label} para «{task}». Ponlo en Ajustes.")
        props, root = None, {}
        try:
            props, root = self.schema(model)
        except Exception as e:  # noqa: BLE001
            job.log(f"No se pudo leer el esquema de {model} ({e}); se usan nombres por defecto.")
        canonical = build_canonical(task, req, props, root)
        inputs = map_inputs(canonical, props, root, self.fallback_keys(task), job.log)
        # Subir archivos (solo los que el modelo usa)
        for k, v in list(inputs.items()):
            if isinstance(v, Path):
                inputs[k] = self.upload(v, job)
            elif isinstance(v, list) and v and isinstance(v[0], Path):
                inputs[k] = [self.upload(p, job) for p in v]
        inputs.update(self.extra_for(task))
        shown = {k: (v[:60] + "…" if isinstance(v, str) and len(v) > 60 else v) for k, v in inputs.items()
                 if not (isinstance(v, str) and v.startswith("data:"))}
        job.log(f"{self.label} · {model} · parámetros: {shown}")
        return model, inputs

    def _save(self, urls: list[str], task: str, req: GenRequest, job: Job, headers: dict | None = None) -> Path:
        if not urls:
            raise ProviderError("El modelo no devolvió ningún archivo")
        want_video = task in ("i2v", "t2v", "vedit")
        pick = None
        for u in urls:
            ext = guess_ext(u, "")
            if want_video and ext in ("mp4", "webm", "mov", "gif"):
                pick = u
                break
            if not want_video and ext in ("png", "jpg", "jpeg", "webp"):
                pick = u
                break
        pick = pick or urls[0]
        ext = guess_ext(pick, "mp4" if want_video else "png")
        out = req.out.with_suffix("." + ext)
        job.update(None, "Descargando resultado…")
        download(pick, out, job, headers=headers)
        return out

    def schema(self, model: str) -> tuple[dict, dict]:
        raise NotImplementedError

    def fallback_keys(self, task: str) -> dict:
        return {"prompt": "prompt", "image": "image", "seed": "seed"}

    def t2i(self, req, job):
        return self.generate("t2i", req, job)

    def edit(self, req, job):
        return self.generate("edit", req, job)

    def i2v(self, req, job):
        return self.generate("i2v", req, job)

    def t2v(self, req, job):
        return self.generate("t2v", req, job)

    def vedit(self, req, job):
        return self.generate("vedit", req, job)

    def generate(self, task, req, job):
        raise NotImplementedError


# =================================================================== Replicate
class ReplicateProvider(RemoteProvider):
    name = "replicate"
    label = "Replicate"
    section = "replicate"
    API = "https://api.replicate.com/v1"
    _schemas: dict = {}

    def _headers(self) -> dict:
        token = secret(self.settings, "replicate", "api_token")
        if not token:
            raise ProviderError("Falta el token de Replicate (Ajustes → Replicate).")
        return {"Authorization": f"Bearer {token}"}

    def schema(self, model: str):
        if model in self._schemas:
            return self._schemas[model]
        if ":" in model:
            name, version = model.split(":", 1)
            r = httpx.get(f"{self.API}/models/{name}/versions/{version}", headers=self._headers(), timeout=30)
            r.raise_for_status()
            api = r.json().get("openapi_schema") or {}
        else:
            r = httpx.get(f"{self.API}/models/{model}", headers=self._headers(), timeout=30)
            r.raise_for_status()
            api = (r.json().get("latest_version") or {}).get("openapi_schema") or {}
        inp = resolve_ref(api.get("components", {}).get("schemas", {}).get("Input", {}), api)
        props = inp.get("properties")
        if not props:
            raise ProviderError("esquema vacío")
        self._schemas[model] = (props, api)
        return props, api

    def fallback_keys(self, task):
        keys = {"prompt": "prompt", "seed": "seed"}
        if task == "edit":
            keys["image"] = "input_image"
        elif task == "i2v":
            keys.update({"image": "image", "end_image": "last_image"})
        elif task == "vedit":
            keys["video"] = "video"
        if task in ("t2i", "t2v"):
            keys["aspect_ratio"] = "aspect_ratio"
        return keys

    def upload(self, path: Path, job: Job) -> str:
        size = path.stat().st_size
        if size < 250_000:
            return data_uri(path)
        try:
            with open(path, "rb") as f:
                r = httpx.post(f"{self.API}/files", headers=self._headers(),
                               files={"content": (path.name, f, "application/octet-stream")}, timeout=300)
            r.raise_for_status()
            url = (r.json().get("urls") or {}).get("get")
            if url:
                return url
        except Exception as e:  # noqa: BLE001
            job.log(f"Subida a Replicate falló ({e}); se envía en línea.")
        return data_uri(path)

    def generate(self, task: str, req: GenRequest, job: Job) -> Path:
        model, inputs = self._prepare(task, req, job)
        headers = self._headers()
        if ":" in model:
            url = f"{self.API}/predictions"
            body = {"version": model.split(":", 1)[1], "input": inputs}
        else:
            url = f"{self.API}/models/{model}/predictions"
            body = {"input": inputs}
        r = httpx.post(url, headers=headers, json=body, timeout=120)
        if r.status_code >= 400:
            raise ProviderError(f"Replicate rechazó la petición ({r.status_code}): {r.text[:400]}")
        pred = r.json()
        get_url = pred["urls"]["get"]
        cancel_url = pred["urls"].get("cancel")
        start = time.time()
        job.update(None, "Generando en Replicate…")
        try:
            while pred.get("status") not in ("succeeded", "failed", "canceled"):
                job.sleep(2.5)
                pred = httpx.get(get_url, headers=headers, timeout=60).json()
                logs = (pred.get("logs") or "").strip().splitlines()
                pct = _pct_from_logs(logs)
                elapsed = time.time() - start
                job.update(pct if pct is not None else min(0.9, 0.1 + elapsed / 300),
                           f"Replicate: {pred.get('status')} ({int(elapsed)} s)")
                if elapsed > self.poll_limit():
                    raise ProviderError("Tiempo de espera agotado")
        except BaseException:
            if cancel_url and pred.get("status") not in ("succeeded", "failed", "canceled"):
                try:
                    httpx.post(cancel_url, headers=headers, timeout=20)
                except Exception:
                    pass
            raise
        if pred["status"] != "succeeded":
            raise ProviderError(f"Replicate: {pred.get('status')} — {pred.get('error')}")
        return self._save(find_media_urls(pred.get("output")), task, req, job)


def _pct_from_logs(lines: list[str]) -> float | None:
    import re
    for line in reversed(lines[-5:]):
        m = re.search(r"(\d{1,3})%\|", line)
        if m:
            return min(0.95, int(m.group(1)) / 100)
    return None


# =================================================================== fal.ai
class FalProvider(RemoteProvider):
    name = "fal"
    label = "fal.ai"
    section = "fal"
    QUEUE = "https://queue.fal.run"
    _schemas: dict = {}

    def _headers(self) -> dict:
        key = secret(self.settings, "fal", "api_key")
        if not key:
            raise ProviderError("Falta la clave de fal.ai (Ajustes → fal.ai).")
        return {"Authorization": f"Key {key}"}

    def schema(self, model: str):
        if model in self._schemas:
            return self._schemas[model]
        r = httpx.get("https://fal.ai/api/openapi/queue/openapi.json", params={"endpoint_id": model}, timeout=30)
        r.raise_for_status()
        api = r.json()
        props = None
        for path, ops in (api.get("paths") or {}).items():
            post = (ops or {}).get("post")
            if not post or "/requests/" in path:
                continue
            content = ((post.get("requestBody") or {}).get("content") or {}).get("application/json") or {}
            sch = resolve_ref(content.get("schema") or {}, api)
            if sch.get("properties"):
                props = sch["properties"]
                break
        if not props:
            raise ProviderError("esquema vacío")
        self._schemas[model] = (props, api)
        return props, api

    def fallback_keys(self, task):
        keys = {"prompt": "prompt", "seed": "seed"}
        if task in ("edit", "i2v"):
            keys["image"] = "image_url"
        if task == "i2v":
            keys["end_image"] = "end_image_url"
        if task == "t2i":
            keys["image_size"] = "image_size"
        if task == "vedit":
            keys["video"] = "video_url"
        return keys

    def generate(self, task: str, req: GenRequest, job: Job) -> Path:
        model, inputs = self._prepare(task, req, job)
        headers = self._headers()
        r = httpx.post(f"{self.QUEUE}/{model}", headers=headers, json=inputs, timeout=120)
        if r.status_code >= 400:
            raise ProviderError(f"fal.ai rechazó la petición ({r.status_code}): {r.text[:400]}")
        sub = r.json()
        status_url = sub.get("status_url") or f"{self.QUEUE}/{model}/requests/{sub['request_id']}/status"
        response_url = sub.get("response_url") or f"{self.QUEUE}/{model}/requests/{sub['request_id']}"
        cancel_url = sub.get("cancel_url")
        start = time.time()
        status = "IN_QUEUE"
        job.update(None, "En cola en fal.ai…")
        try:
            while status != "COMPLETED":
                job.sleep(2.5)
                st = httpx.get(status_url, headers=headers, params={"logs": 1}, timeout=60).json()
                status = st.get("status", status)
                elapsed = time.time() - start
                pos = st.get("queue_position")
                msg = f"fal.ai: {status.lower()}" + (f" (posición {pos})" if pos is not None else "")
                job.update(min(0.9, 0.1 + elapsed / 300), f"{msg} · {int(elapsed)} s")
                if status in ("FAILED", "ERROR"):
                    raise ProviderError(f"fal.ai falló: {st}")
                if elapsed > self.poll_limit():
                    raise ProviderError("Tiempo de espera agotado")
        except BaseException:
            if cancel_url and status != "COMPLETED":
                try:
                    httpx.put(cancel_url, headers=headers, timeout=20)
                except Exception:
                    pass
            raise
        res = httpx.get(response_url, headers=headers, timeout=120)
        if res.status_code >= 400:
            raise ProviderError(f"fal.ai devolvió un error ({res.status_code}): {res.text[:400]}")
        data = res.json()
        if isinstance(data, dict) and "response" in data and isinstance(data["response"], dict):
            data = data["response"]
        return self._save(find_media_urls(data), task, req, job)
