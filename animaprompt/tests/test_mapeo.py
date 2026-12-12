"""Pruebas del adaptador de parámetros (sin red): esquemas tipo Replicate y fal.ai, y plantillas ComfyUI."""
from pathlib import Path

from app.jobs import Job
from app.providers.base import GenRequest, map_inputs
from app.providers.comfyui import ComfyUIProvider
from app.providers.remote import build_canonical

# Esquema simplificado al estilo de Replicate (wan-2.2-i2v-fast): enums vía $ref/allOf, rangos.
REPLICATE_API = {
    "components": {"schemas": {
        "resolution": {"type": "string", "enum": ["480p", "720p"]},
        "Input": {"type": "object", "properties": {
            "prompt": {"type": "string"},
            "image": {"type": "string", "format": "uri"},
            "last_image": {"type": "string", "format": "uri"},
            "num_frames": {"type": "integer", "minimum": 81, "maximum": 121, "default": 81},
            "frames_per_second": {"type": "integer", "minimum": 5, "maximum": 30, "default": 16},
            "resolution": {"allOf": [{"$ref": "#/components/schemas/resolution"}], "default": "480p"},
            "seed": {"type": "integer"},
            "go_fast": {"type": "boolean", "default": True},
        }},
    }}
}

# Esquema simplificado al estilo de fal.ai (Wan image-to-video): duración como texto enum, *_url.
FAL_API = {
    "components": {"schemas": {
        "Input": {"type": "object", "properties": {
            "prompt": {"type": "string"},
            "negative_prompt": {"type": "string"},
            "image_url": {"type": "string"},
            "end_image_url": {"type": "string"},
            "duration": {"type": "string", "enum": ["5", "10", "15"]},
            "resolution": {"type": "string", "enum": ["720p", "1080p"]},
            "aspect_ratio": {"type": "string", "enum": ["16:9", "9:16", "1:1"]},
            "seed": {"anyOf": [{"type": "integer"}, {"type": "null"}]},
        }},
    }}
}

KONTEXT_API = {"components": {"schemas": {
    "aspect_ratio": {"type": "string", "enum": ["match_input_image", "1:1", "16:9", "9:16", "4:3", "3:4", "21:9"]},
    "Input": {"type": "object", "properties": {
        "prompt": {"type": "string"},
        "input_image": {"type": "string"},
        "aspect_ratio": {"allOf": [{"$ref": "#/components/schemas/aspect_ratio"}]},
        "seed": {"type": "integer"},
    }},
}}}


def _req(**kw):
    base = dict(out=Path("/tmp/x.mp4"), prompt="a girl walking", negative_prompt="blurry", width=1280, height=720,
                aspect="16:9", resolution="720p", seed=42, duration=5.0, fps=24,
                image=Path("/tmp/a.png"), end_image=Path("/tmp/b.png"))
    base.update(kw)
    return GenRequest(**base)


def _map(task, req, api):
    props = api["components"]["schemas"]["Input"]["properties"]
    logs = []
    canonical = build_canonical(task, req, props, api)
    return map_inputs(canonical, props, api, {}, logs.append), logs


def test_replicate_wan_i2v():
    out, logs = _map("i2v", _req(), REPLICATE_API)
    assert out["image"] == Path("/tmp/a.png")
    assert out["last_image"] == Path("/tmp/b.png")
    assert out["resolution"] == "720p"
    assert out["frames_per_second"] == 24
    assert 81 <= out["num_frames"] <= 121
    assert out["seed"] == 42
    assert "negative_prompt" not in out
    assert any("negative_prompt" in l for l in logs)


def test_replicate_clamps_frames():
    out, _ = _map("i2v", _req(duration=10.0), REPLICATE_API)
    assert out["num_frames"] == 121  # limitado al máximo del modelo


def test_fal_wan_i2v():
    out, _ = _map("i2v", _req(duration=7.0, aspect="9:16", resolution="480p"), FAL_API)
    assert out["image_url"] == Path("/tmp/a.png")
    assert out["end_image_url"] == Path("/tmp/b.png")
    assert out["duration"] == "5"           # enum de texto: el valor más cercano
    assert out["resolution"] == "720p"      # 480p no existe -> el más cercano
    assert out["aspect_ratio"] == "9:16"
    assert out["negative_prompt"] == "blurry"
    assert out["seed"] == 42


def test_kontext_edit_keeps_input_aspect():
    out, _ = _map("edit", _req(end_image=None), KONTEXT_API)
    assert out["input_image"] == Path("/tmp/a.png")
    assert out["aspect_ratio"] == "match_input_image"
    out2, _ = _map("edit", _req(end_image=None, keep_aspect=False, aspect="9:16"), KONTEXT_API)
    assert out2["aspect_ratio"] == "9:16"


def test_comfyui_placeholders():
    prov = ComfyUIProvider({"comfyui": {}})
    wf = {"3": {"inputs": {"seed": "{{seed}}", "text": "{{prompt}}", "w": "{{width}}",
                           "name": "clip_{{seed}}", "image": "{{image}}"}}}
    out = prov._fill(wf, {"seed": 7, "prompt": "hola", "width": 1280, "image": "kf.png"})
    assert out["3"]["inputs"] == {"seed": 7, "text": "hola", "w": 1280, "name": "clip_7", "image": "kf.png"}


def test_job_progress_phase():
    from app.pipeline import Phase
    j = Job("x", "x", None, None)
    Phase(j, 0.5, 1.0).update(0.5, "mitad")
    assert abs(j.progress - 0.75) < 1e-9
