"""Ajustes globales del programa (proveedores de IA, claves, modelos).

Se guardan en datos/ajustes.json. Las claves también pueden venir de variables
de entorno: REPLICATE_API_TOKEN, FAL_KEY, ANTHROPIC_API_KEY.
"""
from __future__ import annotations

import copy
import json
import os
import sys
import threading
from pathlib import Path

# En el ejecutable empaquetado (PyInstaller) los archivos de la app van dentro del paquete
# y los datos del usuario junto al .exe.
FROZEN = bool(getattr(sys, "frozen", False))
BUNDLE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
ROOT = Path(sys.executable).resolve().parent if FROZEN else Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("ANIMAPROMPT_DATA") or ROOT / "datos").resolve()
SETTINGS_FILE = DATA_DIR / "ajustes.json"
WORKFLOWS_DIR = Path(os.environ.get("ANIMAPROMPT_WORKFLOWS") or ROOT / "workflows")

# Tareas que puede hacer un proveedor:
#   t2i   texto -> imagen (imagen clave)
#   edit  imagen + instrucción -> imagen editada (edición por región, personajes)
#   i2v   imagen(es) -> vídeo (animar desde imagen clave, con imagen final opcional)
#   t2v   texto -> vídeo directo
#   vedit vídeo + instrucción -> vídeo editado (edición de región en todo el clip)
TASKS = ["t2i", "edit", "i2v", "t2v", "vedit"]

TASK_NAMES = {
    "t2i": "Texto → imagen (imagen clave)",
    "edit": "Editar imagen (regiones / personajes)",
    "i2v": "Imagen → vídeo (animar)",
    "t2v": "Texto → vídeo directo",
    "vedit": "Vídeo → vídeo (editar clip completo)",
}

DEFAULTS: dict = {
    "providers": {"t2i": "demo", "edit": "demo", "i2v": "demo", "t2v": "demo", "vedit": "demo"},
    "replicate": {
        "api_token": "",
        "models": {
            "t2i": "black-forest-labs/flux-schnell",
            "edit": "black-forest-labs/flux-kontext-pro",
            "i2v": "wan-video/wan-2.2-i2v-fast",
            "t2v": "wan-video/wan-2.2-t2v-fast",
            "vedit": "",
        },
        "extra": {t: {} for t in TASKS},
    },
    "fal": {
        "api_key": "",
        "models": {
            "t2i": "fal-ai/flux/schnell",
            "edit": "fal-ai/flux-pro/kontext",
            "i2v": "fal-ai/wan/v2.7/image-to-video",
            "t2v": "fal-ai/wan/v2.7/text-to-video",
            "vedit": "",
        },
        "extra": {t: {} for t in TASKS},
    },
    "comfyui": {
        "url": "http://127.0.0.1:8188",
        "workflows": {t: f"{t}.json" for t in TASKS},
    },
    "claude": {"api_key": "", "model": "claude-opus-5-5", "effort": "medium"},
    "general": {"parallel_jobs": 2, "max_poll_minutes": 20},
    # acceso desde el celular (ver app/lan.py)
    "lan": {"enabled": False, "token": "", "port": 7861},
}

SECRET_PATHS = [("replicate", "api_token"), ("fal", "api_key"), ("claude", "api_key")]
ENV_KEYS = {
    ("replicate", "api_token"): "REPLICATE_API_TOKEN",
    ("fal", "api_key"): "FAL_KEY",
    ("claude", "api_key"): "ANTHROPIC_API_KEY",
}

_lock = threading.RLock()


def _deep_merge(base: dict, extra: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (extra or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def load() -> dict:
    with _lock:
        data = {}
        if SETTINGS_FILE.exists():
            try:
                data = json.loads(SETTINGS_FILE.read_text("utf-8"))
            except Exception:
                data = {}
        return _deep_merge(DEFAULTS, data)


def save(data: dict) -> dict:
    with _lock:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        merged = _deep_merge(DEFAULTS, data)
        tmp = SETTINGS_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(merged, indent=2, ensure_ascii=False), "utf-8")
        os.replace(tmp, SETTINGS_FILE)
        return merged


def secret(settings: dict, section: str, key: str) -> str:
    """Devuelve la clave guardada o, si está vacía, la de la variable de entorno."""
    val = (settings.get(section) or {}).get(key) or ""
    if not val:
        env = ENV_KEYS.get((section, key))
        if env:
            val = os.environ.get(env, "")
    return val.strip()


def public_view(settings: dict) -> dict:
    """Copia de los ajustes sin exponer las claves (solo si están puestas)."""
    out = copy.deepcopy(settings)
    for section, key in SECRET_PATHS:
        val = secret(settings, section, key)
        out[section][key] = ""
        out[section][key + "_set"] = bool(val)
        out[section][key + "_from_env"] = bool(val) and not (settings.get(section) or {}).get(key)
    out.pop("lan", None)
    return out


def apply_update(current: dict, update: dict) -> dict:
    """Aplica cambios del formulario. Una clave vacía no borra la existente salvo
    que se envíe explícitamente "__borrar__"."""
    update = copy.deepcopy(update or {})
    update.pop("lan", None)  # solo se cambia desde app/lan.py
    for section, key in SECRET_PATHS:
        sec = update.get(section)
        if not isinstance(sec, dict):
            continue
        for suffix in ("_set", "_from_env"):
            sec.pop(key + suffix, None)
        val = sec.get(key)
        if val == "__borrar__":
            sec[key] = ""
        elif not val:
            sec.pop(key, None)
    return save(_deep_merge(current, update))
