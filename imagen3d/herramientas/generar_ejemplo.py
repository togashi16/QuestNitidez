"""Genera las imágenes de ejemplo (un pingüino) con geometría exactamente conocida.

Renderiza vistas ortográficas frente / atrás / derecha / izquierda / arriba de un
modelo definido por funciones de distancia, más una hoja de turnaround con las
cuatro vistas juntas. Como la forma real se conoce, sirve para medir el error de
la reconstrucción (ver pruebas/).

Uso:  python3 imagen3d/herramientas/generar_ejemplo.py [carpeta_salida]
Unidades del modelo: centímetros. Z arriba, el pingüino mira hacia -Y.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

NAVY = np.array([0.13, 0.18, 0.26])
BLANCO = np.array([0.96, 0.96, 0.93])
NARANJA = np.array([0.95, 0.60, 0.12])
ROJO = np.array([0.85, 0.20, 0.17])
NEGRO = np.array([0.07, 0.07, 0.08])


def elipsoide(p, c, r):
    q = (p - c) / r
    k0 = np.linalg.norm(q, axis=-1)
    k1 = np.linalg.norm((p - c) / (r * r), axis=-1)
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-9)


def rot_y(p, c, ang):
    q = p - c
    ca, sa = np.cos(ang), np.sin(ang)
    x = ca * q[..., 0] - sa * q[..., 2]
    z = sa * q[..., 0] + ca * q[..., 2]
    return np.stack([x, q[..., 1], z], axis=-1)


def caja_redondeada(p, c, b, r):
    q = np.abs(p - c) - b
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(axis=-1), 0) - r


def toro(p, c, R, r):
    q = p - c
    a = np.sqrt(q[..., 0] ** 2 + q[..., 1] ** 2) - R
    return np.sqrt(a * a + q[..., 2] ** 2) - r


def union_suave(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def partes(p):
    """Distancias de cada pieza del pingüino."""
    cuerpo = elipsoide(p, np.array([0, 0, 7.0]), np.array([4.2, 3.6, 6.2]))
    cabeza = elipsoide(p, np.array([0, -0.2, 14.2]), np.array([3.3, 3.2, 3.2]))
    pico = elipsoide(p, np.array([0, -3.55, 13.7]), np.array([0.9, 1.4, 0.55]))
    ale_d = elipsoide(rot_y(p, np.array([-4.25, 0.2, 8.0]), -0.35), np.zeros(3), np.array([0.7, 1.6, 4.0]))
    ale_i = elipsoide(rot_y(p, np.array([4.25, 0.2, 8.0]), 0.35), np.zeros(3), np.array([0.7, 1.6, 4.0]))
    pie_d = elipsoide(p, np.array([-1.6, -1.8, 0.45]), np.array([1.3, 2.0, 0.45]))
    pie_i = elipsoide(p, np.array([1.6, -1.8, 0.45]), np.array([1.3, 2.0, 0.45]))
    bufanda = toro(p, np.array([0, -0.1, 11.4]), 3.35, 0.6)
    cola_buf = caja_redondeada(p, np.array([1.5, 3.25, 9.3]), np.array([0.55, 0.15, 1.5]), 0.3)
    return {
        "cuerpo": union_suave(cuerpo, cabeza, 1.2),
        "pico": pico,
        "aletas": np.minimum(ale_d, ale_i),
        "pies": np.minimum(pie_d, pie_i),
        "bufanda": np.minimum(bufanda, cola_buf),
    }


def sdf(p):
    d = partes(p)
    return np.minimum.reduce(list(d.values()))


def color(p, n):
    d = partes(p)
    nombres = list(d.keys())
    cual = np.argmin(np.stack([d[k] for k in nombres], axis=-1), axis=-1)
    col = np.zeros(p.shape[:-1] + (3,))
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    # cuerpo: lomo azul oscuro, panza y cara blancas, ojos negros
    panza = (y < 0) & ((x / 3.1) ** 2 + ((z - 6.4) / 5.0) ** 2 < 1)
    cara = (y < -1.0) & (z > 12.2) & ((np.abs(x) - 1.1) ** 2 + ((z - 14.6) * 1.15) ** 2 < 1.35 ** 2)
    ojo = (y < -1.0) & ((np.abs(x) - 1.1) ** 2 + (z - 14.8) ** 2 < 0.42 ** 2)
    cuerpo = np.where((panza | cara)[..., None], BLANCO, NAVY)
    cuerpo = np.where(ojo[..., None], NEGRO, cuerpo)
    tabla = {"cuerpo": None, "pico": NARANJA, "aletas": NAVY, "pies": NARANJA, "bufanda": ROJO}
    for i, k in enumerate(nombres):
        m = cual == i
        col[m] = cuerpo[m] if tabla[k] is None else tabla[k]
    # raya blanca en la bufanda
    raya = (cual == nombres.index("bufanda")) & (np.abs(z - 11.4) < 0.18) & (y < 3.0)
    col[raya] = BLANCO
    return col


# Cámaras ortográficas: (dirección hacia la que mira, eje "derecha" de la imagen, eje "arriba")
VISTAS = {
    "frente": (np.array([0, 1.0, 0]), np.array([1.0, 0, 0]), np.array([0, 0, 1.0])),
    "atras": (np.array([0, -1.0, 0]), np.array([-1.0, 0, 0]), np.array([0, 0, 1.0])),
    "derecha": (np.array([1.0, 0, 0]), np.array([0, -1.0, 0]), np.array([0, 0, 1.0])),
    "izquierda": (np.array([-1.0, 0, 0]), np.array([0, 1.0, 0]), np.array([0, 0, 1.0])),
    "arriba": (np.array([0, 0, -1.0]), np.array([1.0, 0, 0]), np.array([0, 1.0, 0])),
}


def render(vista, ancho, alto, px_cm, centro, ss=2):
    adelante, der, arr = VISTAS[vista]
    W, H = ancho * ss, alto * ss
    u = (np.arange(W) + 0.5) / ss
    v = (np.arange(H) + 0.5) / ss
    uu, vv = np.meshgrid(u, v)
    a = (uu - ancho / 2) / px_cm
    b = (alto / 2 - vv) / px_cm
    o = centro + a[..., None] * der + b[..., None] * arr - 30.0 * adelante
    t = np.zeros(a.shape)
    golpe = np.zeros(a.shape, bool)
    for _ in range(160):
        p = o + t[..., None] * adelante
        d = sdf(p)
        golpe |= d < 2e-3
        t = np.where(golpe, t, t + np.maximum(d * 0.85, 1e-3))
        if (t[~golpe] > 60).all():
            break
    p = o + t[..., None] * adelante
    e = 1e-3
    n = np.stack([sdf(p + np.array(dx)) - sdf(p - np.array(dx)) for dx in ([e, 0, 0], [0, e, 0], [0, 0, e])], -1)
    n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)
    luz = -adelante * 0.75 + arr * 0.5 - der * 0.45
    luz /= np.linalg.norm(luz)
    lam = np.clip((n * luz).sum(-1), 0, 1)
    borde = 1 - np.clip(-(n * adelante).sum(-1), 0, 1)
    sombra = 0.42 + 0.58 * lam - 0.12 * borde ** 3
    rgb = color(p, n) * sombra[..., None]
    img = np.where(golpe[..., None], rgb, 1.0)
    img = img.reshape(alto, ss, ancho, ss, 3).mean(axis=(1, 3))
    return Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8))


def main():
    salida = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "ejemplo")
    salida.mkdir(parents=True, exist_ok=True)
    centro = np.array([0, 0, 8.6])
    # Cada vista a escala y encuadre distintos a propósito: el programa debe medirlas y alinearlas solo.
    conf = {
        "frente": (520, 720, 36.0, centro),
        "atras": (500, 700, 34.0, centro + np.array([0.6, 0, 0.3])),
        "derecha": (440, 640, 31.0, centro + np.array([0, -0.4, -0.2])),
        "izquierda": (460, 660, 32.5, centro),
        "arriba": (480, 480, 30.0, np.array([0, -0.3, 8.0])),
    }
    imgs = {}
    for vista, (an, al, px, c) in conf.items():
        im = render(vista, an, al, px, c)
        im.save(salida / f"{vista}.png", optimize=True)
        imgs[vista] = im
        print("ok", vista, im.size)
    # Hoja de turnaround: frente, derecha, atrás, izquierda a la misma escala, en una fila.
    piezas = [render(v, 420, 640, 32.0, centro) for v in ("frente", "derecha", "atras", "izquierda")]
    hoja = Image.new("RGB", (sum(p.width for p in piezas), 640), "white")
    x = 0
    for p in piezas:
        hoja.paste(p, (x, 0))
        x += p.width
    hoja.save(salida / "hoja_turnaround.png", optimize=True)
    print("ok hoja", hoja.size)


if __name__ == "__main__":
    main()
