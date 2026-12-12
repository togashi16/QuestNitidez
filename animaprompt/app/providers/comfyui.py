"""Proveedor local: ComfyUI (usa tu propia GPU y cualquier modelo: Wan, AnimateDiff, Hunyuan, SDXL anime...).

Exporta tu workflow desde ComfyUI con «Export (API)» y guárdalo en la carpeta
workflows/ con el nombre de la tarea (t2i.json, edit.json, i2v.json, t2v.json, vedit.json).
Dentro del JSON escribe marcadores donde quieras que el programa ponga valores:

  "{{prompt}}"  "{{negative_prompt}}"  "{{seed}}"  "{{width}}"  "{{height}}"
  "{{num_frames}}"  "{{fps}}"  "{{duration}}"  "{{image}}"  "{{end_image}}"  "{{video}}"

Si el texto es exactamente el marcador, se sustituye con el tipo correcto (número o texto).
"""
from __future__ import annotations

import json
import random
import time
import uuid
from pathlib import Path

import httpx

from .. import video as vid
from ..jobs import Job
from ..settings import WORKFLOWS_DIR
from .base import GenRequest, Provider, ProviderError


class ComfyUIProvider(Provider):
    name = "comfyui"
    label = "ComfyUI (local)"

    @property
    def url(self) -> str:
        return (self.settings.get("comfyui", {}).get("url") or "http://127.0.0.1:8188").rstrip("/")

    def model_for(self, task: str) -> str:
        return self.settings.get("comfyui", {}).get("workflows", {}).get(task) or f"{task}.json"

    def _workflow(self, task: str) -> dict:
        name = self.model_for(task)
        path = Path(name)
        if not path.is_absolute():
            path = WORKFLOWS_DIR / name
        if not path.exists():
            raise ProviderError(f"No existe el workflow de ComfyUI para «{task}»: {path}. "
                                "Exporta tu workflow en formato API y guárdalo ahí.")
        wf = json.loads(path.read_text("utf-8"))
        if "nodes" in wf and "links" in wf:
            raise ProviderError(f"{path.name} está en formato de interfaz. En ComfyUI usa «Export (API)».")
        return wf

    def _upload(self, path: Path, job: Job) -> str:
        with open(path, "rb") as f:
            r = httpx.post(f"{self.url}/upload/image", files={"image": (path.name, f, "application/octet-stream")},
                           data={"overwrite": "true"}, timeout=300)
        r.raise_for_status()
        d = r.json()
        return f"{d['subfolder']}/{d['name']}" if d.get("subfolder") else d["name"]

    def _fill(self, node, values: dict):
        if isinstance(node, dict):
            return {k: self._fill(v, values) for k, v in node.items()}
        if isinstance(node, list):
            return [self._fill(v, values) for v in node]
        if isinstance(node, str) and "{{" in node:
            key = node.strip()
            if key.startswith("{{") and key.endswith("}}") and key[2:-2].strip() in values:
                return values[key[2:-2].strip()]
            for k, v in values.items():
                node = node.replace("{{" + k + "}}", str(v))
            return node
        return node

    def run(self, task: str, req: GenRequest, job: Job) -> Path:
        wf = self._workflow(task)
        fps = req.fps
        values = {
            "prompt": req.prompt, "negative_prompt": req.negative_prompt,
            "seed": req.seed if req.seed is not None else random.randint(0, 2**31 - 1),
            "width": req.width, "height": req.height, "fps": fps, "duration": req.duration,
            "num_frames": int(round(req.duration * fps)) + 1,
        }
        try:
            for key, p in (("image", req.image), ("end_image", req.end_image), ("video", req.video),
                           ("mask", req.mask)):
                if p:
                    values[key] = self._upload(Path(p), job)
            body = {"prompt": self._fill(wf, values), "client_id": uuid.uuid4().hex}
            r = httpx.post(f"{self.url}/prompt", json=body, timeout=60)
        except httpx.ConnectError as e:
            raise ProviderError(f"No se pudo conectar con ComfyUI en {self.url}. ¿Está abierto?") from e
        if r.status_code >= 400:
            raise ProviderError(f"ComfyUI rechazó el workflow: {r.text[:500]}")
        prompt_id = r.json()["prompt_id"]
        start = time.time()
        limit = float(self.settings.get("general", {}).get("max_poll_minutes", 20)) * 60
        outputs = None
        while outputs is None:
            job.sleep(2)
            h = httpx.get(f"{self.url}/history/{prompt_id}", timeout=30).json()
            entry = h.get(prompt_id)
            elapsed = time.time() - start
            if entry:
                status = entry.get("status", {})
                if status.get("status_str") == "error":
                    raise ProviderError(f"ComfyUI terminó con error: {status.get('messages', '')}"[:600])
                if entry.get("outputs") is not None and status.get("completed", True):
                    outputs = entry["outputs"]
                    break
            job.update(min(0.9, 0.05 + elapsed / 400), f"ComfyUI trabajando… {int(elapsed)} s")
            if elapsed > limit:
                try:
                    httpx.post(f"{self.url}/interrupt", timeout=10)
                except Exception:
                    pass
                raise ProviderError("Tiempo de espera agotado")
        return self._collect(outputs, task, req, job)

    def _collect(self, outputs: dict, task: str, req: GenRequest, job: Job) -> Path:
        files = []
        for node_out in outputs.values():
            for key in ("videos", "gifs", "images", "animated"):
                for f in node_out.get(key, []) or []:
                    if isinstance(f, dict) and f.get("filename"):
                        files.append(f)
        if not files:
            raise ProviderError("El workflow no produjo archivos (¿tiene un nodo de guardado?)")
        want_video = task in ("i2v", "t2v", "vedit")
        videos = [f for f in files if f["filename"].lower().endswith((".mp4", ".webm", ".gif", ".webp", ".mov"))]
        images = [f for f in files if f["filename"].lower().endswith((".png", ".jpg", ".jpeg"))]

        def fetch(f, out: Path) -> Path:
            r = httpx.get(f"{self.url}/view", params={"filename": f["filename"], "subfolder": f.get("subfolder", ""),
                                                      "type": f.get("type", "output")}, timeout=300)
            r.raise_for_status()
            out.write_bytes(r.content)
            return out

        if not want_video:
            f = (images or files)[-1]
            return fetch(f, req.out.with_suffix(Path(f["filename"]).suffix))
        if videos:
            f = videos[-1]
            raw = fetch(f, req.out.with_name(req.out.stem + "_raw" + Path(f["filename"]).suffix))
            if raw.suffix.lower() == ".mp4":
                return raw.rename(req.out.with_suffix(".mp4"))
            out = vid.to_mp4(raw, req.out.with_suffix(".mp4"), req.fps)
            raw.unlink(missing_ok=True)
            return out
        # Secuencia de imágenes -> vídeo
        job.update(None, f"Uniendo {len(images)} fotogramas…")
        tmpdir = req.out.parent / (req.out.stem + "_frames")
        tmpdir.mkdir(exist_ok=True)
        for i, f in enumerate(images):
            fetch(f, tmpdir / f"f_{i:05d}.png")
        out = req.out.with_suffix(".mp4")
        vid.run(["-framerate", req.fps, "-i", tmpdir / "f_%05d.png", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                 "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", out])
        for p in tmpdir.iterdir():
            p.unlink()
        tmpdir.rmdir()
        return out
