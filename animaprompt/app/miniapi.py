"""Versión mínima de la parte de FastAPI que usa server.py, hecha solo con Starlette.

FastAPI necesita pydantic 2, que depende de un módulo compilado en Rust que no existe para
Android. En el teléfono (o con ANIMAPROMPT_MINIAPI=1) server.py usa esto en su lugar.
Cubre exactamente lo que usa la app: rutas get/post/put/delete con parámetros de ruta,
Request, Body(...), Form(...), File(...), parámetros de consulta, middleware "http",
manejadores de excepciones y mount de archivos estáticos.
"""
from __future__ import annotations

import inspect
import json
import typing
from pathlib import Path

from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException as _StarletteHTTPException
from starlette.middleware import Middleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Mount, Route

__all__ = ["FastAPI", "Body", "File", "Form", "HTTPException", "Request", "UploadFile"]


class HTTPException(_StarletteHTTPException):
    def __init__(self, status_code: int, detail=None, headers: dict | None = None):
        super().__init__(status_code=status_code, detail=detail, headers=headers)


class _Param:
    kind = ""

    def __init__(self, default=...):
        self.default = default

    @property
    def required(self) -> bool:
        return self.default is ...


class _Body(_Param):
    kind = "body"


class _Form(_Param):
    kind = "form"


class _File(_Param):
    kind = "file"


def Body(default=...):  # noqa: N802 (mismo nombre que en FastAPI)
    return _Body(default)


def Form(default=...):  # noqa: N802
    return _Form(default)


def File(default=...):  # noqa: N802
    return _File(default)


class _Invalid(Exception):
    def __init__(self, msg: str):
        super().__init__(msg)
        self.msg = msg


def _default(o):
    if isinstance(o, Path):
        return str(o)
    if isinstance(o, (set, frozenset, tuple)):
        return list(o)
    raise TypeError(f"No se puede convertir a JSON: {type(o).__name__}")


class _JSON(JSONResponse):
    def render(self, content) -> bytes:
        return json.dumps(content, ensure_ascii=False, allow_nan=False, separators=(",", ":"),
                          default=_default).encode("utf-8")


def _convert(value, hint, name: str):
    """Convierte un texto de formulario o de la URL al tipo anotado."""
    text = str(hint)
    if value is None:
        return None
    try:
        if hint is float or text == "float" or text.startswith("float"):
            return float(value)
        if hint is int or text == "int" or text.startswith("int"):
            return int(value)
        if hint is bool or text == "bool" or text.startswith("bool"):
            return str(value).lower() in ("1", "true", "on", "yes", "si", "sí")
    except (TypeError, ValueError):
        raise _Invalid(f"Valor no válido para '{name}'") from None
    return value


def _endpoint(func):
    sig = inspect.signature(func)
    try:
        hints = typing.get_type_hints(func)
    except Exception:
        hints = {}
    is_async = inspect.iscoroutinefunction(func)
    params = list(sig.parameters.values())
    needs_form = any(isinstance(p.default, (_Form, _File)) for p in params)

    async def endpoint(request: Request):
        kwargs = {}
        form = await request.form() if needs_form else None
        try:
            for p in params:
                hint = hints.get(p.name, p.annotation)
                marker = p.default if isinstance(p.default, _Param) else None
                if p.name == "request" or hint is Request:
                    kwargs[p.name] = request
                elif isinstance(marker, _Body):
                    raw = await request.body()
                    if not raw:
                        if marker.required:
                            raise _Invalid("Falta el cuerpo de la petición")
                        kwargs[p.name] = marker.default
                        continue
                    try:
                        kwargs[p.name] = json.loads(raw)
                    except ValueError:
                        raise _Invalid("JSON no válido") from None
                elif isinstance(marker, _File):
                    value = form.get(p.name) if form is not None else None
                    if not (isinstance(value, UploadFile) and value.filename):
                        value = None
                    if value is None and marker.required:
                        raise _Invalid(f"Falta el archivo '{p.name}'")
                    kwargs[p.name] = value if value is not None else marker.default
                elif isinstance(marker, _Form):
                    value = form.get(p.name) if form is not None else None
                    if isinstance(value, UploadFile):
                        value = None
                    if value is None:
                        if marker.required:
                            raise _Invalid(f"Falta el campo '{p.name}'")
                        kwargs[p.name] = marker.default
                    else:
                        kwargs[p.name] = _convert(value, hint, p.name)
                elif p.name in request.path_params:
                    kwargs[p.name] = _convert(request.path_params[p.name], hint, p.name)
                else:
                    value = request.query_params.get(p.name)
                    if value is None:
                        if p.default is inspect.Parameter.empty:
                            raise _Invalid(f"Falta el parámetro '{p.name}'")
                        kwargs[p.name] = p.default
                    else:
                        kwargs[p.name] = _convert(value, hint, p.name)
        except _Invalid as e:
            return _JSON({"detail": e.msg}, status_code=422)
        try:
            result = await func(**kwargs) if is_async else await run_in_threadpool(func, **kwargs)
        finally:
            if form is not None:
                await form.close()
        if isinstance(result, Response):
            return result
        return _JSON(result)

    endpoint.__name__ = func.__name__
    return endpoint


async def _http_error(request: Request, exc: _StarletteHTTPException):
    if exc.status_code in (204, 304):
        return Response(status_code=exc.status_code, headers=exc.headers)
    return _JSON({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)


class FastAPI:
    """Aplicación ASGI con la misma forma de uso que FastAPI (solo lo necesario)."""

    def __init__(self, title: str = "", **_):
        self.title = title
        self._routes: list = []
        self._middleware: list = []
        self._handlers: dict = {}
        self._app = None

    # --- registro
    def _route(self, method: str, path: str):
        def deco(func):
            self._routes.append(Route(path, _endpoint(func), methods=[method], name=func.__name__))
            self._app = None
            return func
        return deco

    def get(self, path: str, **_):
        return self._route("GET", path)

    def post(self, path: str, **_):
        return self._route("POST", path)

    def put(self, path: str, **_):
        return self._route("PUT", path)

    def delete(self, path: str, **_):
        return self._route("DELETE", path)

    def mount(self, path: str, app, name: str | None = None):
        self._routes.append(Mount(path, app=app, name=name))
        self._app = None

    def middleware(self, kind: str):
        if kind != "http":
            raise ValueError("Solo se admite middleware 'http'")

        def deco(func):
            # El último registrado queda por fuera, como en FastAPI.
            self._middleware.insert(0, Middleware(BaseHTTPMiddleware, dispatch=func))
            self._app = None
            return func
        return deco

    def exception_handler(self, exc_class):
        def deco(func):
            self._handlers[exc_class] = func
            self._app = None
            return func
        return deco

    # --- ASGI
    def _build(self):
        handlers = {_StarletteHTTPException: _http_error, **self._handlers}
        return Starlette(routes=list(self._routes), middleware=list(self._middleware), exception_handlers=handlers)

    async def __call__(self, scope, receive, send):
        if self._app is None:
            self._app = self._build()
        await self._app(scope, receive, send)
