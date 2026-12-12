"""Orquestador: genera imágenes clave, anima escenas, edita regiones, divide,
extiende, crea transiciones con IA y renderiza la película final."""
from __future__ import annotations

import copy
import random
import shutil
from pathlib import Path

from PIL import Image, ImageOps

from . import settings as cfg
from . import storyboard as sb
from . import video as vid
from .jobs import Job, JobManager
from .providers import GenRequest, get_provider
from .settings import TASK_NAMES
from .store import (Store, active_version, find_scene, new_id, new_scene, new_version, scene_index,
                    version_range)
from .styles import GRADES, STYLES, build_prompt, frame_size


class StudioError(RuntimeError):
    pass


class Phase:
    """Reenvía el progreso de un sub-paso a una franja [a, b] del trabajo."""

    def __init__(self, job: Job, a: float, b: float):
        self.job, self.a, self.b = job, a, b

    def update(self, progress=None, message=None):
        p = None if progress is None else self.a + (self.b - self.a) * max(0.0, min(1.0, progress))
        self.job.update(p, message)

    def __getattr__(self, name):
        return getattr(self.job, name)


class Studio:
    def __init__(self, store: Store, jobs: JobManager):
        self.store = store
        self.jobs = jobs

    # ================================================================ utilidades
    def _req(self, p: dict, s: dict, out: Path, **kw) -> GenRequest:
        w, h = frame_size(p.get("aspect", "16:9"), p.get("resolution", "720p"))
        req = GenRequest(out=out, width=w, height=h, aspect=p.get("aspect", "16:9"),
                         resolution=p.get("resolution", "720p"), fps=int(p.get("fps", 24)),
                         duration=float(s.get("duration") or 5), motion=float(s.get("motion", 0.5)),
                         camera=s.get("camera") or "static", style=s.get("style") or p.get("style") or "anime_moderno",
                         seed=s.get("seed"), workdir=out.parent)
        for k, v in kw.items():
            setattr(req, k, v)
        return req

    def _call(self, task: str, req: GenRequest, job) -> tuple[Path, str, str]:
        settings = cfg.load()
        prov = get_provider(settings, task)
        model = prov.model_for(task)
        job.update(None, f"{TASK_NAMES[task]} · {prov.label} · {model}")
        path = Path(prov.run(task, req, job))
        if not path.exists():
            raise StudioError("El proveedor no generó ningún archivo")
        return path, prov.label, model

    def _rel(self, path: Path) -> str:
        return f"media/{Path(path).name}"

    def _abs(self, pid: str, rel: str | None) -> Path | None:
        return self.store.abs(pid, rel) if rel else None

    def _fit_image(self, path: Path, w: int, h: int) -> Path:
        img = Image.open(path).convert("RGB")
        if img.size != (w, h):
            img = ImageOps.fit(img, (w, h), Image.LANCZOS)
        out = path.with_suffix(".png")
        img.save(out)
        if out != path:
            path.unlink(missing_ok=True)
        return out

    def _ensure_mp4(self, path: Path, fps: int) -> Path:
        info = vid.probe(path)
        if path.suffix.lower() == ".mp4" and info.get("codec") in ("h264", ""):
            return path
        out = path.with_name(path.stem + "_h264.mp4")
        vid.to_mp4(path, out, fps)
        path.unlink(missing_ok=True)
        return out

    def _edge_frame(self, pid: str, s: dict, which: str) -> Path | None:
        """Primer/último fotograma visible de una escena (respeta recorte y reversa)."""
        v = active_version(s)
        if v:
            a, b = version_range(v)
            if s.get("reverse"):
                which = "first" if which == "last" else "last"
            out, _ = self.store.new_media(pid, "frame", "png")
            return vid.frame_in_range(self._abs(pid, v["video"]), a, b, which, out)
        if which == "first" and s.get("keyframe"):
            return self._abs(pid, s["keyframe"])
        if which == "last" and (s.get("end_frame") or s.get("keyframe")):
            return self._abs(pid, s.get("end_frame") or s["keyframe"])
        return None

    def _scene_job(self, kind: str, label: str, pid: str, sid: str, fn):
        if self.jobs.active_for_scene(sid):
            raise StudioError("Esta escena ya tiene un trabajo en marcha")

        def on_start(job):
            self.store.mutate_scene(pid, sid, lambda p, s: s.update(status="running", error="", job_id=job.id,
                                                                     message=label))

        def on_error(job, e):
            self.store.set_scene_status(pid, sid, "error", error=str(e))

        def on_cancel(job):
            self.store.set_scene_status(pid, sid, "idle", message="Cancelado")

        def wrapped(job):
            result = fn(job)
            self.store.set_scene_status(pid, sid, "done", message="")
            return result

        self.store.set_scene_status(pid, sid, "queued", message=label)
        return self.jobs.submit(kind, label, wrapped, pid, sid, on_start=on_start, on_error=on_error,
                                on_cancel=on_cancel)

    def _add_version(self, pid: str, sid: str, video_path: Path, **meta) -> dict:
        info = vid.probe(video_path)
        thumb_abs, thumb_rel = self.store.new_media(pid, "thumb", "jpg")
        vid.thumbnail(video_path, thumb_abs)
        version = new_version(self._rel(video_path), thumb=thumb_rel, duration=round(info["duration"], 3), **meta)

        def f(p, s):
            s["versions"].append(version)
            s["active_version"] = version["id"]
        self.store.mutate_scene(pid, sid, f)
        return version

    # ================================================================ pasos
    def make_keyframe(self, job, pid: str, sid: str) -> str:
        p = self.store.get(pid)
        s = find_scene(p, sid)
        prompt, neg = build_prompt(p, s, with_camera=False)
        out, _ = self.store.new_media(pid, "kf", "png")
        req = self._req(p, s, out, prompt=prompt, negative_prompt=neg)
        chars = {c["id"]: c for c in p.get("characters", [])}
        refs = [self._abs(pid, chars[c]["image"]) for c in s.get("characters", [])
                if c in chars and chars[c].get("image")]
        if refs:
            names = ", ".join(chars[c]["name"] for c in s.get("characters", []) if c in chars)
            req.image = refs[0]
            req.reference_images = refs
            req.keep_aspect = False
            req.prompt = (f"Create a new illustration featuring the character from the reference image ({names}), "
                          f"keeping the same face, hairstyle, outfit and colors. Scene: {prompt}")
            path, prov, model = self._call("edit", req, job)
        else:
            path, prov, model = self._call("t2i", req, job)
        path = self._fit_image(path, req.width, req.height)
        rel = self._rel(path)

        def f(p, s):
            s["keyframe"] = rel
            s["keyframes"] = (s.get("keyframes") or []) + [rel]
        self.store.mutate_scene(pid, sid, f)
        job.log(f"Imagen clave creada ({prov} · {model})")
        return rel

    def animate(self, job, pid: str, sid: str, kind: str = "generada") -> dict:
        p = self.store.get(pid)
        s = find_scene(p, sid)
        idx = scene_index(p, sid)
        scenes = p["scenes"]
        start_img = None
        if s.get("continuity_prev") and idx > 0:
            start_img = self._edge_frame(pid, scenes[idx - 1], "last")
            if start_img:
                job.log("Continuidad: empieza desde el último fotograma de la escena anterior")
        if not start_img and s.get("keyframe") and s.get("mode") != "texto":
            start_img = self._abs(pid, s["keyframe"])
        end_img = self._abs(pid, s.get("end_frame")) if s.get("end_frame") else None
        if not end_img and s.get("continuity_next") and idx < len(scenes) - 1:
            end_img = self._edge_frame(pid, scenes[idx + 1], "first")
            if end_img:
                job.log("Continuidad: termina en el primer fotograma de la escena siguiente")
        prompt, neg = build_prompt(p, s, with_camera=True)
        seed = s.get("seed")
        if seed in (None, ""):
            seed = random.randint(1, 2**31 - 1)
        out, _ = self.store.new_media(pid, "clip", "mp4")
        req = self._req(p, s, out, prompt=prompt, negative_prompt=neg, seed=int(seed), image=start_img,
                        end_image=end_img)
        task = "i2v" if start_img else "t2v"
        path, prov, model = self._call(task, req, job)
        path = self._ensure_mp4(path, int(p.get("fps", 24)))
        job.update(None, "Guardando versión…")
        return self._add_version(pid, sid, path, kind=kind, prompt=prompt, seed=int(seed), provider=prov,
                                 model=model, keyframe=self._rel(start_img) if start_img and
                                 start_img.parent == self.store.media_dir(pid) else None)

    def generate(self, job, pid: str, sid: str) -> dict:
        p = self.store.get(pid)
        s = find_scene(p, sid)
        idx = scene_index(p, sid)
        needs_kf = (s.get("mode") != "texto" and not s.get("keyframe")
                    and not (s.get("continuity_prev") and idx > 0
                             and (active_version(p["scenes"][idx - 1]) or p["scenes"][idx - 1].get("keyframe"))))
        if needs_kf:
            self.make_keyframe(Phase(job, 0.0, 0.3), pid, sid)
            return self.animate(Phase(job, 0.3, 1.0), pid, sid)
        return self.animate(job, pid, sid)

    # ================================================================ trabajos públicos
    def start_keyframe(self, pid, sid):
        return self._scene_job("imagen", "Generar imagen clave", pid, sid, lambda j: self.make_keyframe(j, pid, sid))

    def start_animate(self, pid, sid):
        return self._scene_job("animar", "Animar escena", pid, sid, lambda j: self.animate(j, pid, sid))

    def start_generate(self, pid, sid):
        return self._scene_job("generar", "Generar escena", pid, sid, lambda j: self.generate(j, pid, sid))

    def start_generate_all(self, pid: str, only_missing: bool = True):
        def fn(job):
            p = self.store.get(pid)
            ids = [s["id"] for s in p["scenes"] if not (only_missing and s.get("active_version"))]
            if not ids:
                return {"generadas": 0}
            done, errors = 0, []
            for i, sid in enumerate(ids):
                job.check()
                if self.jobs.active_for_scene(sid):
                    continue
                self.store.set_scene_status(pid, sid, "running", message="Generar todo")
                try:
                    self.generate(Phase(job, i / len(ids), (i + 1) / len(ids)), pid, sid)
                    self.store.set_scene_status(pid, sid, "done")
                    done += 1
                except Exception as e:  # noqa: BLE001
                    from .jobs import Cancelled
                    if isinstance(e, Cancelled):
                        self.store.set_scene_status(pid, sid, "idle", message="Cancelado")
                        raise
                    self.store.set_scene_status(pid, sid, "error", error=str(e))
                    errors.append(str(e))
                    job.log(f"Error en escena {i + 1}: {e}")
            if errors and not done:
                raise StudioError(errors[0])
            return {"generadas": done, "errores": len(errors)}
        return self.jobs.submit("generar_todo", "Generar todas las escenas", fn, pid)

    # ---------------------------------------------------------------- edición por regiones
    def start_edit_region(self, pid: str, sid: str, *, source: str, time: float, mask: Path | None,
                          instruction: str, scope: str):
        if not instruction.strip():
            raise StudioError("Escribe qué quieres cambiar")
        labels = {"imagen": "Editar región (imagen clave)", "reanimar": "Editar región y reanimar",
                  "desde_aqui": "Editar desde este momento", "video": "Editar región en todo el clip"}

        def fn(job):
            p = self.store.get(pid)
            s = find_scene(p, sid)
            style = STYLES.get(s.get("style") or p.get("style"), STYLES["anime_moderno"])
            if scope == "video":
                return self._edit_video_region(job, pid, sid, mask, instruction)
            # 1. imagen base
            if source == "keyframe":
                if not s.get("keyframe"):
                    raise StudioError("La escena no tiene imagen clave")
                base = self._abs(pid, s["keyframe"])
            else:
                v = active_version(s)
                if not v:
                    raise StudioError("La escena no tiene vídeo todavía")
                src_t = self.display_to_source(s, v, time)
                base, _ = self.store.new_media(pid, "frame", "png")
                vid.extract_frame(self._abs(pid, v["video"]), src_t, base)
            # 2. edición con IA de la imagen completa + 3. mezcla solo en la máscara
            phase = Phase(job, 0.0, 0.35 if scope != "imagen" else 0.95)
            out, _ = self.store.new_media(pid, "edit", "png")
            prompt = f"{instruction.strip()}. Keep everything else in the image unchanged, same art style."
            if style.get("prompt"):
                prompt += f" Style: {style['prompt']}"
            req = self._req(p, s, out, prompt=prompt, image=base, keep_aspect=True)
            edited, prov, model = self._call("edit", req, phase)
            final, _ = self.store.new_media(pid, "kf", "png")
            vid.composite_images(base, edited, mask, final)
            edited.unlink(missing_ok=True)
            rel = self._rel(final)
            job.log(f"Región editada con {prov} · {model}")
            if scope == "desde_aqui" and source != "keyframe":
                new_sid = self.split_scene(pid, sid, time, keyframe=rel)
                self.store.set_scene_status(pid, new_sid, "running", message="Animar desde la edición")
                try:
                    self.animate(Phase(job, 0.35, 1.0), pid, new_sid, kind="editada")
                    self.store.set_scene_status(pid, new_sid, "done")
                except Exception as e:
                    self.store.set_scene_status(pid, new_sid, "error", error=str(e))
                    raise
                return {"scene": new_sid}

            def f(p, s):
                s["keyframe"] = rel
                s["keyframes"] = (s.get("keyframes") or []) + [rel]
                if scope == "reanimar":
                    s["continuity_prev"] = False
            self.store.mutate_scene(pid, sid, f)
            if scope == "reanimar":
                self.animate(Phase(job, 0.35, 1.0), pid, sid, kind="editada")
            return {"keyframe": rel}

        return self._scene_job("editar", labels.get(scope, "Editar región"), pid, sid, fn)

    def _edit_video_region(self, job, pid, sid, mask, instruction):
        p = self.store.get(pid)
        s = find_scene(p, sid)
        v = active_version(s)
        if not v:
            raise StudioError("La escena no tiene vídeo todavía")
        a, b = version_range(v)
        src, _ = self.store.new_media(pid, "seg", "mp4")
        vid.run(["-ss", f"{a:.3f}", "-t", f"{b - a:.3f}", "-i", self._abs(pid, v["video"]), "-an",
                 "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", src])
        out, _ = self.store.new_media(pid, "vedit", "mp4")
        req = self._req(p, s, out, prompt=instruction.strip(), video=src, mask=mask, duration=b - a)
        edited, prov, model = self._call("vedit", req, Phase(job, 0.0, 0.75))
        edited = self._ensure_mp4(edited, int(p.get("fps", 24)))
        if vid.mask_is_empty(mask):
            final = edited
        else:
            job.update(0.78, "Mezclando la región editada con el original…")
            final, _ = self.store.new_media(pid, "clip", "mp4")
            vid.composite_videos(src, edited, mask, final, final.parent,
                                 progress=lambda x: job.update(0.78 + 0.2 * x, None))
            edited.unlink(missing_ok=True)
        src.unlink(missing_ok=True)
        return self._add_version(pid, sid, final, kind="edición vídeo", prompt=instruction, provider=prov,
                                 model=model, seed=v.get("seed"))

    @staticmethod
    def display_to_source(s: dict, v: dict, t: float) -> float:
        a, b = version_range(v)
        speed = max(0.05, float(s.get("speed") or 1.0))
        t = max(0.0, float(t or 0))
        src = b - t * speed if s.get("reverse") else a + t * speed
        return min(max(src, a), b)

    # ---------------------------------------------------------------- estructura
    def split_scene(self, pid: str, sid: str, t: float, keyframe: str | None = None) -> str:
        """Divide la escena en el segundo t (tiempo visible). Devuelve el id de la nueva escena."""
        def f(p):
            idx = scene_index(p, sid)
            s = p["scenes"][idx]
            v = active_version(s)
            if not v:
                raise StudioError("Solo se pueden dividir escenas con vídeo")
            a, b = version_range(v)
            cut = self.display_to_source(s, v, t)
            if cut - a < 0.2 or b - cut < 0.2:
                raise StudioError("Elige un punto más alejado del inicio o del final")
            first_part, second_part = ((a, cut), (cut, b)) if not s.get("reverse") else ((cut, b), (a, cut))
            nb = copy.deepcopy(s)
            nb["id"] = new_id("s")
            nb["title"] = (s.get("title") or "Escena") + " (b)"
            nv = copy.deepcopy(v)
            nv["id"] = new_id("v")
            nv["kind"] = "dividida"
            nv["trim_in"], nv["trim_out"] = second_part
            nb["versions"] = [nv]
            nb["active_version"] = nv["id"]
            nb["keyframe"] = keyframe
            nb["keyframes"] = [keyframe] if keyframe else []
            nb["continuity_prev"] = keyframe is None
            nb["continuity_next"] = s.get("continuity_next", False)
            nb["end_frame"] = s.get("end_frame")
            nb["duration"] = round(max(1.0, second_part[1] - second_part[0]), 2)
            nb["status"], nb["error"] = "idle", ""
            v["trim_in"], v["trim_out"] = first_part
            s["duration"] = round(max(1.0, first_part[1] - first_part[0]), 2)
            s["end_frame"] = None
            s["continuity_next"] = False
            nb["transition"] = copy.deepcopy(s.get("transition"))
            s["transition"] = {"type": "corte", "duration": 0}
            p["scenes"].insert(idx + 1, nb)
            return nb["id"]
        return self.store.mutate(pid, f)

    def insert_scene_after(self, pid: str, sid: str | None, **fields) -> str:
        def f(p):
            idx = scene_index(p, sid) if sid else len(p["scenes"]) - 1
            base = p["scenes"][idx] if sid else None
            s = new_scene(title=f"Escena {len(p['scenes']) + 1}")
            if base:
                for k in ("style", "characters", "camera", "motion", "negative_prompt", "grade", "fit"):
                    s[k] = copy.deepcopy(base.get(k))
            s.update(fields)
            p["scenes"].insert(idx + 1, s)
            return s["id"]
        return self.store.mutate(pid, f)

    def start_extend(self, pid: str, sid: str, prompt: str = "", duration: float | None = None):
        p = self.store.get(pid)
        s = find_scene(p, sid)
        if not active_version(s):
            raise StudioError("Genera primero el vídeo de esta escena")
        new_sid = self.insert_scene_after(pid, sid, prompt=prompt or s.get("prompt", ""),
                                          title=(s.get("title") or "Escena") + " (cont.)",
                                          duration=float(duration or s.get("duration") or 5),
                                          continuity_prev=True, transition=copy.deepcopy(s.get("transition")))
        self.store.mutate_scene(pid, sid, lambda p, s: s.update(transition={"type": "corte", "duration": 0}))
        job = self._scene_job("extender", "Extender escena", pid, new_sid,
                              lambda j: self.animate(j, pid, new_sid, kind="extensión"))
        return job, new_sid

    def start_ai_transition(self, pid: str, sid: str, prompt: str = "", duration: float = 3.0):
        p = self.store.get(pid)
        idx = scene_index(p, sid)
        if idx >= len(p["scenes"]) - 1:
            raise StudioError("No hay una escena siguiente con la que enlazar")
        a, b = p["scenes"][idx], p["scenes"][idx + 1]
        if not (active_version(a) or a.get("keyframe")) or not (active_version(b) or b.get("keyframe")):
            raise StudioError("Las dos escenas necesitan imagen o vídeo")
        text = prompt or (f"seamless smooth transition: {a.get('prompt', '')} transforming into "
                          f"{b.get('prompt', '')}")
        new_sid = self.insert_scene_after(pid, sid, prompt=text, title="Transición", duration=float(duration),
                                          continuity_prev=True, continuity_next=True,
                                          transition={"type": "corte", "duration": 0})
        self.store.mutate_scene(pid, sid, lambda p, s: s.update(transition={"type": "corte", "duration": 0}))
        job = self._scene_job("transicion", "Transición con IA", pid, new_sid,
                              lambda j: self.animate(j, pid, new_sid, kind="transición"))
        return job, new_sid

    def import_video(self, pid: str, sid: str, path: Path) -> dict:
        p = self.store.get(pid)
        path = self._ensure_mp4(path, int(p.get("fps", 24)))
        return self._add_version(pid, sid, path, kind="importada", provider="archivo")

    def set_keyframe_file(self, pid: str, sid: str, path: Path, target: str = "keyframe") -> str:
        p = self.store.get(pid)
        w, h = frame_size(p.get("aspect", "16:9"), p.get("resolution", "720p"))
        path = self._fit_image(path, w, h)
        rel = self._rel(path)

        def f(p, s):
            if target == "end_frame":
                s["end_frame"] = rel
            else:
                s["keyframe"] = rel
                s["keyframes"] = (s.get("keyframes") or []) + [rel]
        self.store.mutate_scene(pid, sid, f)
        return rel

    def delete_version(self, pid: str, sid: str, vid_id: str) -> None:
        def f(p):
            s = find_scene(p, sid)
            victim = next((v for v in s["versions"] if v["id"] == vid_id), None)
            if not victim:
                raise KeyError(vid_id)
            s["versions"] = [v for v in s["versions"] if v["id"] != vid_id]
            if s.get("active_version") == vid_id:
                s["active_version"] = s["versions"][-1]["id"] if s["versions"] else None
            still_used = any(v.get("video") == victim["video"] for sc in p["scenes"] for v in sc["versions"])
            return None if still_used else victim
        victim = self.store.mutate(pid, f)
        if victim:
            for key in ("video", "thumb"):
                path = self._abs(pid, victim.get(key))
                if path and path.exists():
                    path.unlink()

    # ---------------------------------------------------------------- render
    def _scene_segment(self, pid: str, p: dict, s: dict, out: Path, w: int, h: int, fps: int, tmp: Path) -> Path | None:
        style = STYLES.get(s.get("style") or p.get("style"), STYLES["anime_moderno"])
        grade_key = style.get("grade", "ninguno") if s.get("grade", "auto") == "auto" else s.get("grade")
        grade = GRADES.get(grade_key, ("", ""))[1]
        text = s.get("text") or {}
        text_png = None
        if (text.get("content") or "").strip():
            text_png = tmp / f"txt_{s['id']}.png"
            vid.text_overlay_png(text["content"], w, h, text_png, text.get("position", "bottom"),
                                 text.get("size", 5), text.get("color", "#ffffff"))
        common = dict(width=w, height=h, fps=fps, fit=s.get("fit", "cover"), grade=grade, text_png=text_png,
                      text_start=float(text.get("start") or 0), text_end=text.get("end"))
        v = active_version(s)
        if v:
            a, b = version_range(v)
            return vid.process_clip(self._abs(pid, v["video"]), out, start=a, end=b,
                                    speed=float(s.get("speed") or 1), reverse=bool(s.get("reverse")), **common)
        if s.get("keyframe"):
            return vid.process_clip(self._abs(pid, s["keyframe"]), out, still_duration=float(s.get("duration") or 4),
                                    **common)
        return None

    def start_render(self, pid: str, quality: str = "final", scene_ids: list[str] | None = None):
        def fn(job):
            p = self.store.get(pid)
            res = "480p" if quality == "borrador" else p.get("resolution", "720p")
            w, h = frame_size(p.get("aspect", "16:9"), res)
            fps = int(p.get("fps", 24))
            tmp = self.store.project_dir(pid) / "tmp" / job.id
            tmp.mkdir(parents=True, exist_ok=True)
            try:
                scenes = [s for s in p["scenes"] if not scene_ids or s["id"] in scene_ids]
                segments, joins, prev = [], [], None
                for i, s in enumerate(scenes):
                    job.check()
                    job.update(0.05 + 0.75 * i / max(1, len(scenes)), f"Procesando escena {i + 1}/{len(scenes)}…")
                    seg = self._scene_segment(pid, p, s, tmp / f"seg_{i:03d}.mp4", w, h, fps, tmp)
                    if not seg:
                        job.log(f"Escena {i + 1} sin imagen ni vídeo: se omite")
                        continue
                    if prev is not None:
                        tr = prev.get("transition") or {}
                        joins.append((tr.get("type", "corte"), float(tr.get("duration") or 0)))
                    segments.append((seg, vid.probe(seg)["duration"]))
                    prev = s
                if not segments:
                    raise StudioError("No hay escenas con imagen o vídeo para renderizar")
                job.update(0.85, "Uniendo escenas y transiciones…")
                music = None
                if p.get("music") and p["music"].get("file"):
                    music = dict(p["music"])
                    music["path"] = self._abs(pid, p["music"]["file"])
                out, rel = self.store.new_media(pid, "pelicula", "mp4")
                total = vid.concat_render(segments, joins, out, fps=fps, music=music,
                                          crf=23 if quality == "borrador" else 18)
                thumb, thumb_rel = self.store.new_media(pid, "thumb", "jpg")
                vid.thumbnail(out, thumb)
                render = {"id": new_id("r"), "file": rel, "thumb": thumb_rel, "duration": round(total, 2),
                          "quality": quality, "size": f"{w}x{h}", "created": __import__("time").time(),
                          "scenes": len(segments), "partial": bool(scene_ids)}
                self.store.mutate(pid, lambda p: p.setdefault("renders", []).insert(0, render))
                return render
            finally:
                shutil.rmtree(tmp, ignore_errors=True)
        label = "Vista previa de escena" if scene_ids else (
            "Render borrador" if quality == "borrador" else "Render final")
        return self.jobs.submit("render", label, fn, pid, scene_ids[0] if scene_ids and len(scene_ids) == 1 else None)

    # ---------------------------------------------------------------- guion
    def start_storyboard(self, pid: str, idea: str, n: int, duration: float, replace: bool, use_claude: bool):
        def fn(job):
            p = self.store.get(pid)
            job.update(0.1, "Escribiendo el guion con Claude…" if use_claude else "Dividiendo la idea en escenas…")
            data = sb.storyboard(cfg.load(), idea, n, duration, p.get("style", "anime_moderno"),
                                 p.get("characters", []), use_claude=use_claude)
            job.update(0.9, f"{len(data.get('scenes', []))} escenas creadas")
            by_name = {c["name"]: c["id"] for c in p.get("characters", [])}

            def f(p):
                if replace:
                    p["scenes"] = []
                if data.get("title") and (replace or not p["scenes"]) and p.get("title") in ("", "Mi animación"):
                    p["title"] = data["title"]
                for sc in data.get("scenes", []):
                    p["scenes"].append(new_scene(
                        title=sc.get("title") or f"Escena {len(p['scenes']) + 1}",
                        prompt=sc.get("prompt", ""), duration=float(sc.get("duration") or duration),
                        camera=sc.get("camera", "static"),
                        characters=[by_name[n] for n in sc.get("characters", []) if n in by_name],
                        text={"content": sc.get("text", ""), "position": "bottom", "size": 5, "color": "#ffffff",
                              "start": 0.0, "end": None},
                        transition={"type": sc.get("transition", "fade"),
                                    "duration": 0 if sc.get("transition") == "corte" else 0.6}))
            self.store.mutate(pid, f)
            return {"escenas": len(data.get("scenes", []))}
        return self.jobs.submit("guion", "Guion por escenas", fn, pid)

    def recover_interrupted(self) -> None:
        """Al arrancar: escenas que quedaron 'en curso' pasan a error."""
        for info in self.store.list():
            def f(p):
                for s in p.get("scenes", []):
                    if s.get("status") in ("running", "queued"):
                        s["status"] = "error"
                        s["error"] = "Interrumpido (se cerró el programa)"
            try:
                self.store.mutate(info["id"], f)
            except Exception:
                pass
