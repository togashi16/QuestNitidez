"""Sustituto mínimo de `jiter` en Python puro.

Implementa `from_json`, lo único que usa el SDK de Anthropic. Con `partial_mode` intenta
completar un JSON cortado (cierra cadenas, listas y objetos abiertos) como hace jiter.
"""
from __future__ import annotations

import json
from typing import Any

__version__ = "0.19.0"
__all__ = ["from_json", "cache_clear", "cache_usage"]


def _complete(text: str, trailing_strings: bool) -> str:
    stack: list[str] = []
    in_str = False
    esc = False
    last_good = 0
    for i, ch in enumerate(text):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
                last_good = i + 1
            continue
        if ch == '"':
            in_str = True
        elif ch in "[{":
            stack.append("]" if ch == "[" else "}")
            last_good = i + 1
        elif ch in "]}":
            if stack:
                stack.pop()
            last_good = i + 1
        elif ch not in " \t\r\n,:":
            last_good = i + 1
    if in_str:
        if not trailing_strings:
            # Quita la cadena sin terminar (y su clave, si era un valor).
            cut = text.rfind('"', 0, len(text))
            text = text[:cut]
        else:
            if esc:
                text = text[:-1]
            text += '"'
    body = text.rstrip().rstrip(",")
    if body.endswith(":"):
        body = body[:-1].rstrip()
        cut = body.rfind('"', 0, len(body) - 1)
        body = body[:cut].rstrip().rstrip(",")
    return body + "".join(reversed(stack))


def from_json(json_data: bytes, /, *, allow_inf_nan: bool = True, cache_mode: Any = True,
              partial_mode: Any = False, catch_duplicate_keys: bool = False, float_mode: str = "float",
              **_: Any) -> Any:
    text = json_data.decode("utf-8") if isinstance(json_data, (bytes, bytearray, memoryview)) else str(json_data)
    try:
        return json.loads(text)
    except ValueError:
        if not partial_mode:
            raise
    trailing = partial_mode == "trailing-strings"
    for candidate in (_complete(text, trailing), _complete(text, False)):
        try:
            return json.loads(candidate) if candidate.strip() else None
        except ValueError:
            continue
    raise ValueError("JSON parcial no válido")


def cache_clear() -> None:
    return None


def cache_usage() -> int:
    return 0
