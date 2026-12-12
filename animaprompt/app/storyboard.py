"""Guion por escenas a partir de una idea, y mejora de prompts.

Con Claude (API de Anthropic) si hay credenciales; si no, un divisor simple por frases.
"""
from __future__ import annotations

import json
import re

from . import settings as cfg
from .styles import CAMERAS, STYLES, TRANSITIONS

# Modelos que admiten el respaldo automático del servidor cuando rechazan una petición.
_FALLBACK_MODELS = {"claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"}

SYSTEM = (
    "Eres director de animación y guionista de storyboard. Conviertes ideas en escenas cortas para un "
    "generador de vídeo por IA. Cada escena dura entre 2 y 10 segundos y muestra UNA acción visual clara. "
    "El campo 'prompt' se escribe en inglés, muy visual y concreto (sujeto, acción, entorno, luz, encuadre), "
    "sin nombres de estudios ni artistas reales y sin mencionar el estilo artístico (se añade aparte). "
    "Mantén la continuidad: mismos personajes con la misma ropa y rasgos en todas las escenas. "
    "El título y el texto en pantalla van en español."
)


class StoryboardError(RuntimeError):
    pass


def _client(settings: dict):
    try:
        import anthropic
    except ImportError as e:
        raise StoryboardError("Falta el paquete 'anthropic' (pip install anthropic)") from e
    key = cfg.secret(settings, "claude", "api_key")
    return anthropic, (anthropic.Anthropic(api_key=key) if key else anthropic.Anthropic())


def _create(settings: dict, **kwargs):
    try:
        import anthropic
    except Exception as e:  # ImportError, o una dependencia que no carga en este sistema
        raise StoryboardError(f"No se pudo cargar el paquete 'anthropic' ({e}).") from e
    c = settings.get("claude", {})
    model = c.get("model") or "claude-opus-5-5"
    effort = c.get("effort") or "medium"
    params = dict(model=model, max_tokens=16000, **kwargs)
    output_config = dict(params.pop("output_config", {}) or {})
    output_config["effort"] = effort
    params["output_config"] = output_config
    try:
        _, client = _client(settings)
        if model in _FALLBACK_MODELS:
            resp = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default",
                                               **params)
        else:
            resp = client.messages.create(**params)
    except anthropic.AuthenticationError as e:
        raise StoryboardError("Clave de Anthropic no válida. Revísala en Ajustes → Claude.") from e
    except anthropic.PermissionDeniedError as e:
        raise StoryboardError("La clave de Anthropic no tiene permiso para este modelo.") from e
    except anthropic.NotFoundError as e:
        raise StoryboardError(f"Modelo de Claude no encontrado: {model}") from e
    except anthropic.RateLimitError as e:
        raise StoryboardError("Límite de uso de Claude alcanzado. Prueba en un momento.") from e
    except anthropic.BadRequestError as e:
        raise StoryboardError(f"Petición rechazada por Claude: {e.message}") from e
    except anthropic.APIStatusError as e:
        raise StoryboardError(f"Error de la API de Claude ({e.status_code}): {e.message}") from e
    except anthropic.APIConnectionError as e:
        raise StoryboardError("No hay conexión con la API de Claude.") from e
    except (TypeError, anthropic.AnthropicError) as e:  # credenciales ausentes u otros
        raise StoryboardError("No hay credenciales de Claude válidas. Pon tu clave en Ajustes → Claude "
                              f"o inicia sesión con «ant auth login». ({e})") from e
    if resp.stop_reason == "refusal":
        raise StoryboardError("Claude no quiso generar este contenido. Reformula la idea.")
    if resp.stop_reason == "max_tokens":
        raise StoryboardError("La respuesta de Claude quedó incompleta. Pide menos escenas.")
    text = next((b.text for b in resp.content if b.type == "text"), "")
    if not text:
        raise StoryboardError("Claude no devolvió texto")
    return text


def has_claude(settings: dict) -> bool:
    """¿Hay alguna credencial de Claude a la vista? (clave, variable de entorno o perfil de «ant auth login»)."""
    import os
    from pathlib import Path
    if cfg.secret(settings, "claude", "api_key") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        return True
    return (Path.home() / ".config" / "anthropic").exists()


def storyboard(settings: dict, idea: str, n_scenes: int, duration: float, style_key: str,
               characters: list[dict], use_claude: bool = True) -> dict:
    """Devuelve {"title": str, "scenes": [{title, prompt, duration, camera, text, transition, characters}]}."""
    n_scenes = max(1, min(40, int(n_scenes or 6)))
    if use_claude:
        return _storyboard_claude(settings, idea, n_scenes, duration, style_key, characters)
    return _storyboard_simple(idea, n_scenes, duration)


def _storyboard_claude(settings, idea, n, duration, style_key, characters):
    scene_props = {
        "title": {"type": "string", "description": "Título corto en español"},
        "prompt": {"type": "string", "description": "Prompt visual en inglés"},
        "duration": {"type": "number", "description": "Segundos (2-10)"},
        "camera": {"type": "string", "enum": list(CAMERAS.keys())},
        "text": {"type": "string", "description": "Subtítulo o diálogo en pantalla (español) o cadena vacía"},
        "transition": {"type": "string", "enum": list(TRANSITIONS.keys())},
    }
    required = list(scene_props.keys())
    names = [c["name"] for c in characters if c.get("name")]
    if names:
        scene_props["characters"] = {"type": "array", "items": {"type": "string", "enum": names}}
        required.append("characters")
    schema = {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "scenes": {"type": "array", "items": {"type": "object", "properties": scene_props,
                                                  "required": required, "additionalProperties": False}},
        },
        "required": ["title", "scenes"],
        "additionalProperties": False,
    }
    style = STYLES.get(style_key, {}).get("name", style_key)
    chars_txt = "\n".join(f"- {c['name']}: {c.get('description', '')}" for c in characters) or "(ninguno definido)"
    user = (
        f"Idea de la animación:\n{idea}\n\n"
        f"Estilo visual elegido: {style}.\n"
        f"Personajes definidos:\n{chars_txt}\n\n"
        f"Escribe exactamente {n} escenas, unos {duration:g} segundos cada una de media. "
        "Usa movimientos de cámara variados y transiciones con sentido narrativo ('corte' para acción continua)."
    )
    text = _create(settings, system=SYSTEM, messages=[{"role": "user", "content": user}],
                   output_config={"format": {"type": "json_schema", "schema": schema}})
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        raise StoryboardError("Claude devolvió un JSON no válido") from e
    for s in data.get("scenes", []):
        s["duration"] = max(1.0, min(15.0, float(s.get("duration") or duration)))
        if s.get("camera") not in CAMERAS:
            s["camera"] = "static"
        if s.get("transition") not in TRANSITIONS:
            s["transition"] = "fade"
    return data


def _storyboard_simple(idea: str, n: int, duration: float) -> dict:
    parts = [p.strip() for p in re.split(r"(?<=[.!?;])\s+|\n+", idea or "") if p.strip()]
    if not parts:
        parts = [idea.strip() or "Escena"]
    # agrupa o repite frases para llegar a n escenas
    if len(parts) > n:
        size = len(parts) / n
        parts = [" ".join(parts[int(i * size):int((i + 1) * size)]) for i in range(n)]
    cams = ["zoom_in", "pan_right", "static", "tracking", "zoom_out", "orbit", "tilt_up", "handheld"]
    scenes = []
    for i, p in enumerate(parts):
        scenes.append({"title": "", "prompt": p, "duration": float(duration),
                       "camera": cams[i % len(cams)], "text": "", "transition": "fade" if i else "corte"})
    return {"title": (idea or "Animación")[:40], "scenes": scenes}


def enhance_prompt(settings: dict, prompt: str, style_key: str, context: str = "") -> str:
    style = STYLES.get(style_key, {}).get("name", style_key)
    user = (
        "Reescribe esta descripción como un prompt para un generador de vídeo por IA: en inglés, "
        "una sola frase larga, visual y concreta (sujeto, acción, entorno, luz, encuadre, movimiento). "
        "No menciones el estilo artístico ni artistas reales. Responde solo con el prompt.\n\n"
        f"Estilo (no lo incluyas, solo como contexto): {style}\n"
        + (f"Contexto del proyecto: {context}\n" if context else "")
        + f"Descripción: {prompt}"
    )
    text = _create(settings, messages=[{"role": "user", "content": user}])
    return text.strip().strip('"')
