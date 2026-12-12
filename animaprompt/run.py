"""Arranca AnimaPrompt y abre el navegador.

Uso:  python run.py            (puerto 7860)
      python run.py --port 8000 --no-browser
"""
from __future__ import annotations

import argparse
import sys
import threading
import webbrowser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))


def main():
    ap = argparse.ArgumentParser(description="AnimaPrompt - estudio de animación con IA")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=7860)
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()

    import uvicorn
    from app.server import app
    from app.settings import DATA_DIR
    url = f"http://{'127.0.0.1' if args.host in ('0.0.0.0', '') else args.host}:{args.port}"
    print(f"\n  AnimaPrompt en marcha → {url}")
    print(f"  Tus proyectos se guardan en: {DATA_DIR}")
    print("  No cierres esta ventana mientras uses el programa (Ctrl+C para salir).\n")
    if not args.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
