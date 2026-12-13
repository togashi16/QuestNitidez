"""Incrusta las imágenes de ejemplo en ejemplo.js (data URLs) para que el
botón «Ejemplo» funcione abriendo index.html sin servidor ni internet.

Uso:  python3 imagen3d/herramientas/incrustar_ejemplo.py
"""
import base64
from pathlib import Path

raiz = Path(__file__).resolve().parent.parent
carpeta = raiz / "ejemplo"
lineas = ["// Generado por herramientas/incrustar_ejemplo.py: imágenes de muestra (pingüino de 17,4 cm de alto).",
          "const EJEMPLO = {"]
for nombre in ["frente", "atras", "derecha", "izquierda", "arriba", "hoja_turnaround"]:
    datos = base64.b64encode((carpeta / f"{nombre}.png").read_bytes()).decode()
    lineas.append(f"  {nombre}: 'data:image/png;base64,{datos}',")
lineas.append("};")
(raiz / "ejemplo.js").write_text("\n".join(lineas) + "\n")
print("ejemplo.js:", (raiz / "ejemplo.js").stat().st_size, "bytes")
