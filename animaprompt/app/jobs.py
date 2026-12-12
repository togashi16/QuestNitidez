"""Cola de trabajos en segundo plano (generaciones, renders...)."""
from __future__ import annotations

import threading
import time
import traceback
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Callable


class Cancelled(Exception):
    pass


class Job:
    def __init__(self, kind: str, label: str, project_id: str | None, scene_id: str | None):
        self.id = "j_" + uuid.uuid4().hex[:10]
        self.kind = kind
        self.label = label
        self.project_id = project_id
        self.scene_id = scene_id
        self.status = "en_cola"
        self.progress = 0.0
        self.message = "En cola"
        self.logs: list[str] = []
        self.error = ""
        self.result = None
        self.created = time.time()
        self.finished: float | None = None
        self._cancel = threading.Event()
        self.on_progress: Callable[["Job"], None] | None = None

    # --- API usada por los trabajos ---
    def update(self, progress: float | None = None, message: str | None = None) -> None:
        if progress is not None:
            self.progress = max(0.0, min(1.0, float(progress)))
        if message:
            self.message = message
            self.log(message)
        if self.on_progress:
            try:
                self.on_progress(self)
            except Exception:
                pass

    def log(self, text: str) -> None:
        stamp = time.strftime("%H:%M:%S")
        self.logs.append(f"[{stamp}] {text}")
        self.logs = self.logs[-200:]

    def check(self) -> None:
        if self._cancel.is_set():
            raise Cancelled()

    def sleep(self, seconds: float) -> None:
        if self._cancel.wait(seconds):
            raise Cancelled()

    @property
    def cancelled(self) -> bool:
        return self._cancel.is_set()

    def cancel(self) -> None:
        self._cancel.set()

    def to_dict(self) -> dict:
        return {
            "id": self.id, "kind": self.kind, "label": self.label, "project_id": self.project_id,
            "scene_id": self.scene_id, "status": self.status, "progress": round(self.progress, 3),
            "message": self.message, "error": self.error, "logs": self.logs[-30:], "created": self.created,
            "finished": self.finished, "result": self.result,
        }


class JobManager:
    def __init__(self, workers: int = 2):
        self.pool = ThreadPoolExecutor(max_workers=max(1, workers), thread_name_prefix="trabajo")
        self.jobs: dict[str, Job] = {}
        self._lock = threading.Lock()

    def submit(self, kind: str, label: str, fn: Callable[[Job], object], project_id: str | None = None,
               scene_id: str | None = None, on_start=None, on_error=None, on_cancel=None) -> Job:
        job = Job(kind, label, project_id, scene_id)
        with self._lock:
            self.jobs[job.id] = job
            self._prune()

        def run():
            if job.cancelled:
                job.status = "cancelado"
                job.finished = time.time()
                if on_cancel:
                    on_cancel(job)
                return
            job.status = "en_curso"
            job.update(0.01, "Empezando…")
            try:
                if on_start:
                    on_start(job)
                job.result = fn(job)
                job.status = "listo"
                job.progress = 1.0
                job.message = "Terminado"
            except Cancelled:
                job.status = "cancelado"
                job.message = "Cancelado"
                if on_cancel:
                    on_cancel(job)
            except Exception as e:  # noqa: BLE001
                job.status = "error"
                job.error = str(e) or e.__class__.__name__
                job.message = "Error"
                job.log(traceback.format_exc(limit=6))
                if on_error:
                    try:
                        on_error(job, e)
                    except Exception:
                        pass
            finally:
                job.finished = time.time()

        self.pool.submit(run)
        return job

    def get(self, job_id: str) -> Job | None:
        return self.jobs.get(job_id)

    def list(self, project_id: str | None = None) -> list[dict]:
        with self._lock:
            jobs = list(self.jobs.values())
        if project_id:
            jobs = [j for j in jobs if j.project_id == project_id]
        return [j.to_dict() for j in sorted(jobs, key=lambda j: -j.created)]

    def active_for_scene(self, scene_id: str) -> Job | None:
        for j in self.jobs.values():
            if j.scene_id == scene_id and j.status in ("en_cola", "en_curso"):
                return j
        return None

    def _prune(self) -> None:
        done = [j for j in self.jobs.values() if j.finished and time.time() - j.finished > 3600]
        for j in done:
            self.jobs.pop(j.id, None)
