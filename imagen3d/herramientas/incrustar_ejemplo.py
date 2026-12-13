"""Incrusta las imágenes de ejemplo en ejemplo.js (data URLs) para que los
botones de ejemplo funcionen abriendo index.html sin servidor ni internet.

Uso:  python3 imagen3d/herramientas/incrustar_ejemplo.py
"""
import base64
from pathlib import Path

raiz = Path(__file__).resolve().parent.parent
carpeta = raiz / "ejemplo"


def bloque(variable, comentario, nombres, prefijo=""):
    lineas = [f"// {comentario}", f"const {variable} = {{"]
    for nombre in nombres:
        datos = base64.b64encode((carpeta / f"{prefijo}{nombre}.png").read_bytes()).decode()
        lineas.append(f"  {nombre}: 'data:image/png;base64,{datos}',")
    lineas.append("};")
    return lineas


lineas = ["// Generado por herramientas/incrustar_ejemplo.py: imágenes de muestra."]
lineas += bloque("EJEMPLO", "Pingüino de 17,4 cm de alto (herramientas/generar_ejemplo.py).",
                 ["frente", "atras", "derecha", "izquierda", "arriba", "hoja_turnaround"])
lineas += bloque("EJEMPLO_HUMANO", "Persona de 169,6 cm con los brazos pegados al cuerpo (herramientas/generar_humano.js).",
                 ["frente", "atras", "derecha", "izquierda"], prefijo="humano_")
(raiz / "ejemplo.js").write_text("\n".join(lineas) + "\n")
print("ejemplo.js:", (raiz / "ejemplo.js").stat().st_size, "bytes")
