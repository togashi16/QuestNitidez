from __future__ import annotations

from .base import GenRequest, Provider, ProviderError
from .comfyui import ComfyUIProvider
from .demo import DemoProvider
from .remote import FalProvider, ReplicateProvider

PROVIDERS = {
    "demo": DemoProvider,
    "replicate": ReplicateProvider,
    "fal": FalProvider,
    "comfyui": ComfyUIProvider,
}

PROVIDER_INFO = {
    "demo": {"label": "Demo (sin conexión)", "desc": "Imágenes y animaciones procedurales para probar el flujo gratis."},
    "replicate": {"label": "Replicate (nube)", "desc": "Wan, Kling, FLUX, Kontext… pago por uso. Necesita token."},
    "fal": {"label": "fal.ai (nube)", "desc": "Wan 2.7, Kling, FLUX Kontext… pago por uso. Necesita clave."},
    "comfyui": {"label": "ComfyUI (tu PC)", "desc": "Gratis con tu GPU. Usa tus workflows exportados en formato API."},
}


def get_provider(settings: dict, task: str) -> Provider:
    name = (settings.get("providers") or {}).get(task) or "demo"
    cls = PROVIDERS.get(name, DemoProvider)
    return cls(settings)


__all__ = ["GenRequest", "Provider", "ProviderError", "PROVIDERS", "PROVIDER_INFO", "get_provider"]
