"""Proveedor DEMO: funciona sin internet ni GPU.

Genera ilustraciones procedurales de estilo anime a partir de palabras clave del
prompt (cielo, mar, ciudad, bosque, personaje, pétalos, lluvia...) y las anima con
movimientos de cámara y partículas. Sirve para probar todo el flujo del programa
(storyboard, edición por regiones, versiones, render) antes de gastar créditos.
"""
from __future__ import annotations

import colorsys
import hashlib
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

from .. import video as vid
from ..jobs import Job
from .base import GenRequest, Provider

KW = {
    "night": ["noche", "night", "luna", "moon", "estrell", "star", "nocturn", "midnight", "medianoche", "neon", "neón"],
    "sunset": ["atardecer", "sunset", "ocaso", "amanecer", "sunrise", "dawn", "golden hour", "crepúsculo", "dusk"],
    "city": ["ciudad", "city", "tokyo", "tokio", "calle", "street", "edificio", "building", "urbano", "rascacielos",
             "skyline", "cyberpunk", "neon", "neón"],
    "sea": ["mar", "ocean", "océano", "playa", "beach", "sea", "lago", "lake", "agua", "water", "río", "river",
            "costa", "olas", "waves"],
    "forest": ["bosque", "forest", "árbol", "arbol", "tree", "jungla", "jungle", "selva", "pino"],
    "mountain": ["montaña", "montana", "mountain", "colina", "hill", "volcán", "valle", "valley", "cumbre"],
    "person": ["chica", "girl", "chico", "boy", "personaje", "character", "samurai", "guerrer", "warrior", "ninja",
               "mago", "maga", "wizard", "witch", "bruja", "héroe", "heroe", "hero", "mujer", "woman", "hombre", "man ",
               "niña", "niño", "kid", "princesa", "princess", "caballero", "knight", "robot", "estudiante", "student"],
    "petals": ["sakura", "cerezo", "cherry", "pétalo", "petalo", "petal", "primavera", "spring", "flor", "flower"],
    "snow": ["nieve", "snow", "invierno", "winter", "nevando", "snowing", "copos"],
    "rain": ["lluvia", "rain", "lloviendo", "tormenta", "storm", "llovizna"],
    "magic": ["magia", "magic", "mágic", "luciérnaga", "firefly", "fireflies", "brillo", "sparkle", "hechizo", "spell",
              "estrellas fugaces"],
    "fire": ["fuego", "fire", "llama", "flame", "brasas", "ember", "explosión", "explosion", "volcán"],
}

COLORS = {
    "rojo": (225, 40, 50), "roja": (225, 40, 50), "red": (225, 40, 50),
    "azul": (40, 100, 230), "blue": (40, 100, 230),
    "verde": (40, 180, 80), "green": (40, 180, 80),
    "amarill": (245, 210, 40), "yellow": (245, 210, 40), "dorad": (230, 180, 50), "gold": (230, 180, 50),
    "morad": (140, 60, 200), "violeta": (140, 60, 200), "purple": (140, 60, 200), "lila": (180, 130, 230),
    "rosa": (245, 120, 180), "pink": (245, 120, 180),
    "naranja": (250, 140, 40), "orange": (250, 140, 40),
    "blanc": (245, 245, 245), "white": (245, 245, 245),
    "negr": (25, 25, 30), "black": (25, 25, 30),
    "plateado": (200, 205, 215), "silver": (200, 205, 215), "celeste": (120, 190, 245), "turquesa": (50, 200, 200),
    "cyan": (50, 210, 230), "magenta": (230, 40, 200), "marrón": (120, 75, 40), "brown": (120, 75, 40),
}


def has(text: str, key: str) -> bool:
    return any(w in text for w in KW[key])


def seeded(prompt: str, seed) -> random.Random:
    h = int(hashlib.sha1(f"{prompt}|{seed}".encode()).hexdigest()[:12], 16)
    return random.Random(h)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def vertical_gradient(w, h, stops):
    ys = np.linspace(0, 1, h)[:, None]
    out = np.zeros((h, 1, 3), dtype=np.float32)
    for (p0, c0), (p1, c1) in zip(stops, stops[1:]):
        m = (ys >= p0) & (ys <= p1)
        t = np.clip((ys - p0) / max(1e-6, p1 - p0), 0, 1)
        for i in range(3):
            out[..., i] = np.where(m, c0[i] + (c1[i] - c0[i]) * t, out[..., i])
    return Image.fromarray(np.repeat(out, w, axis=1).clip(0, 255).astype(np.uint8))


def find_color(text: str):
    for k, c in COLORS.items():
        if k in text:
            return c
    return None


class DemoProvider(Provider):
    name = "demo"
    label = "Demo (sin conexión)"

    def model_for(self, task: str) -> str:
        return "procedural"

    # ------------------------------------------------------------------ imagen
    def t2i(self, req: GenRequest, job: Job) -> Path:
        job.update(0.2, "Dibujando imagen (demo)…")
        img = self.paint(req.prompt, req.seed, req.width, req.height, req.style)
        out = req.out.with_suffix(".png")
        img.save(out)
        job.update(0.9, "Imagen lista")
        return out

    def paint(self, prompt: str, seed, W: int, H: int, style: str = "") -> Image.Image:
        text = (prompt or "").lower()
        rng = seeded(text, seed)
        night = has(text, "night") or style == "cyberpunk"
        sunset = has(text, "sunset") and not night
        if night:
            stops = [(0, (8, 10, 38)), (0.55, (40, 30, 90)), (0.75, (80, 50, 120))]
        elif sunset:
            stops = [(0, (55, 45, 120)), (0.4, (235, 110, 120)), (0.7, (255, 190, 120))]
        else:
            stops = [(0, (60, 130, 225)), (0.6, (150, 205, 250)), (0.75, (215, 235, 250))]
        img = vertical_gradient(W, H, stops + [(1.0, stops[-1][1])]).convert("RGBA")
        horizon = int(H * rng.uniform(0.58, 0.68))

        # estrellas
        if night:
            d = ImageDraw.Draw(img)
            for _ in range(int(W * H / 2500)):
                x, y = rng.randrange(W), rng.randrange(int(H * 0.6))
                r = rng.choice([1, 1, 1, 2])
                d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 230, rng.randrange(120, 255)))

        # sol / luna con halo
        glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        g = ImageDraw.Draw(glow)
        cx, cy = int(W * rng.uniform(0.15, 0.85)), int(H * rng.uniform(0.15, 0.4))
        R = int(H * (0.07 if night else 0.09))
        body = (250, 245, 220) if night else ((255, 220, 150) if sunset else (255, 250, 225))
        g.ellipse([cx - R * 3, cy - R * 3, cx + R * 3, cy + R * 3], fill=body + (70,))
        glow = glow.filter(ImageFilter.GaussianBlur(R * 1.2))
        img = Image.alpha_composite(img, glow)
        d = ImageDraw.Draw(img)
        d.ellipse([cx - R, cy - R, cx + R, cy + R], fill=body + (255,))
        if night:
            d.ellipse([cx - R + R // 2, cy - R - R // 5, cx + R + R // 2, cy + R - R // 5], fill=stops[0][1] + (255,))

        # nubes cel-shading
        cloud = (60, 60, 110) if night else ((255, 190, 190) if sunset else (255, 255, 255))
        shade = lerp(cloud, stops[1][1], 0.45)
        for _ in range(rng.randint(3, 6)):
            x0, y0 = rng.randrange(-W // 6, W), int(H * rng.uniform(0.08, 0.45))
            s = rng.uniform(0.6, 1.4) * H / 10
            layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            ld = ImageDraw.Draw(layer)
            puffs = []
            for k in range(rng.randint(4, 7)):
                ex, ey = x0 + k * s * 0.8, y0 + rng.uniform(-0.5, 0.1) * s
                puffs.append((ex, ey, s * rng.uniform(0.6, 1.1)))
            for ex, ey, rr in puffs:  # sombra inferior (cel-shading)
                ld.ellipse([ex - rr * 1.3, ey - rr + rr * 0.28, ex + rr * 1.3, ey + rr * 0.7 + rr * 0.28],
                           fill=shade + (235,))
            for ex, ey, rr in puffs:
                ld.ellipse([ex - rr * 1.3, ey - rr, ex + rr * 1.3, ey + rr * 0.7], fill=cloud + (240,))
            ld.rectangle([x0 - 2 * s, y0 + s * 0.55, x0 + 8 * s, y0 + s * 3], fill=(0, 0, 0, 0))
            img = Image.alpha_composite(img, layer)
        d = ImageDraw.Draw(img)

        far = lerp(stops[-1][1], (90, 90, 140) if night else (110, 140, 190), 0.5)
        near = (25, 25, 50) if night else ((90, 60, 100) if sunset else (60, 120, 80))

        # montañas (planos con perspectiva atmosférica)
        if has(text, "mountain") or not (has(text, "city") or has(text, "sea")):
            for layer_i, t in enumerate([0.2, 0.45, 0.7]):
                col = lerp(far, near, t)
                base_y = horizon + int(H * 0.05 * layer_i)
                pts = [(0, H)]
                x = 0
                while x <= W:
                    pts.append((x, base_y - int(H * rng.uniform(0.05, 0.22) * (1.2 - t))))
                    x += int(W * rng.uniform(0.08, 0.18))
                pts += [(W, base_y), (W, H)]
                d.polygon(pts, fill=col + (255,))
                if not night:  # nieve en picos lejanos
                    if layer_i == 0 and has(text, "snow"):
                        for p in pts[1:-2]:
                            d.polygon([(p[0] - 18, p[1] + 22), p, (p[0] + 18, p[1] + 22)], fill=(250, 250, 255, 255))

        # ciudad
        if has(text, "city"):
            for layer_i, t in enumerate([0.25, 0.6]):
                col = lerp(far, (20, 18, 40) if night else (70, 80, 110), t)
                x = -rng.randint(0, 40)
                while x < W:
                    bw = int(W * rng.uniform(0.04, 0.09))
                    bh = int(H * rng.uniform(0.12, 0.42) * (1.1 - 0.3 * layer_i))
                    top = horizon + int(H * 0.06 * layer_i) - bh
                    d.rectangle([x, top, x + bw, H], fill=col + (255,))
                    if layer_i == 1:
                        for wy in range(top + 8, H, 14):
                            for wx in range(x + 5, x + bw - 6, 11):
                                if rng.random() < (0.45 if night else 0.15):
                                    wc = rng.choice([(255, 230, 150), (120, 230, 255), (255, 110, 220)]) if night \
                                        else (200, 220, 240)
                                    d.rectangle([wx, wy, wx + 5, wy + 7], fill=wc + (255,))
                    x += bw + rng.randint(2, 12)

        # mar
        if has(text, "sea"):
            water_top = horizon + int(H * 0.04)
            sea = vertical_gradient(W, H - water_top, [(0, lerp(stops[-1][1], (30, 80, 150), 0.4)),
                                                       (1, (15, 40, 90) if not night else (8, 10, 35))])
            img.paste(sea, (0, water_top))
            d = ImageDraw.Draw(img)
            for _ in range(int(W / 6)):
                y = rng.randint(water_top + 4, H)
                x = rng.randrange(W)
                ln = rng.randint(10, 60)
                c = body if abs(x - cx) < W * 0.12 else (220, 235, 255)
                d.line([x, y, x + ln, y], fill=c + (rng.randint(60, 180),), width=2)

        # bosque
        if has(text, "forest"):
            for layer_i, t in enumerate([0.4, 0.75]):
                col = lerp(far, (15, 40, 30) if not night else (10, 15, 25), t)
                base = horizon + int(H * (0.05 + 0.1 * layer_i))
                x = -20
                while x < W + 20:
                    th = int(H * rng.uniform(0.12, 0.25) * (1 + 0.4 * layer_i))
                    tw = int(th * 0.45)
                    d.polygon([(x, base), (x + tw // 2, base - th), (x + tw, base)], fill=col + (255,))
                    x += int(tw * rng.uniform(0.5, 0.9))
                d.rectangle([0, base, W, H], fill=col + (255,))

        # colina en primer plano
        fg = lerp(near, (0, 0, 0), 0.3)
        pts = [(0, H)]
        for i in range(0, 11):
            x = int(W * i / 10)
            y = int(H * (0.86 - 0.08 * math.sin(i / 10 * math.pi + rng.uniform(0, 1))))
            pts.append((x, y))
        pts.append((W, H))
        d.polygon(pts, fill=fg + (255,))

        # personaje (silueta con luz de contorno)
        if has(text, "person"):
            self._figure(img, rng, W, H, body, night)

        # partículas estáticas
        d = ImageDraw.Draw(img)
        if has(text, "petals"):
            for _ in range(70):
                x, y, r = rng.randrange(W), rng.randrange(H), rng.randint(3, 7)
                d.ellipse([x - r, y - r // 2, x + r, y + r // 2], fill=(255, 170, 200, 230))
        if has(text, "snow"):
            for _ in range(160):
                x, y, r = rng.randrange(W), rng.randrange(H), rng.randint(1, 4)
                d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 220))
        if has(text, "magic"):
            for _ in range(60):
                x, y, r = rng.randrange(W), rng.randrange(H), rng.randint(2, 5)
                d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 250, 160, 220))

        img = img.convert("RGB")
        img = self._style(img, style, rng)
        return self._watermark(img)

    def _figure(self, img, rng, W, H, light, night):
        d = ImageDraw.Draw(img)
        fx = int(W * rng.choice([0.3, 0.62, 0.7]))
        ground = int(H * 0.82)
        h = int(H * 0.36)
        head = int(h * 0.13)
        sil = (12, 12, 24, 255)
        rim = light + (255,)
        top = ground - h
        # cabello al viento
        hair = [(fx - head, top + head), (fx - head * 3.2, top + head * 1.8), (fx - head * 2.5, top + head * 2.6),
                (fx - head * 1.2, top + head * 2.2), (fx + head * 0.4, top + head * 2.4), (fx + head, top + head)]
        d.polygon(hair, fill=sil)
        d.ellipse([fx - head, top, fx + head, top + head * 2], fill=sil)
        # cuerpo (abrigo/capa)
        body = [(fx - head * 0.8, top + head * 2), (fx + head * 0.8, top + head * 2), (fx + head * 1.6, ground - h * 0.35),
                (fx + head * 2.6, ground - h * 0.1), (fx + head * 0.6, ground - h * 0.05), (fx + head * 0.5, ground),
                (fx - head * 0.5, ground), (fx - head * 0.8, ground - h * 0.05), (fx - head * 1.4, ground - h * 0.35)]
        d.polygon(body, fill=sil)
        # luz de contorno
        d.line([(fx + head * 0.8, top + head * 2), (fx + head * 1.6, ground - h * 0.35), (fx + head * 2.6, ground - h * 0.1)],
               fill=rim, width=max(2, H // 240))
        d.arc([fx - head, top, fx + head, top + head * 2], -80, 60, fill=rim, width=max(2, H // 240))

    def _style(self, img: Image.Image, style: str, rng) -> Image.Image:
        if style == "manga_bn":
            g = ImageOps.grayscale(img)
            edges = g.filter(ImageFilter.FIND_EDGES).point(lambda v: 255 - min(255, v * 4))
            g = ImageOps.posterize(ImageOps.autocontrast(g).convert("RGB"), 2).convert("L")
            return Image.composite(g, Image.new("L", g.size, 0), edges.point(lambda v: 255 if v > 128 else 0)).convert("RGB")
        if style == "pixel_art":
            small = img.resize((img.width // 6, img.height // 6), Image.BILINEAR).quantize(32).convert("RGB")
            return small.resize(img.size, Image.NEAREST)
        if style == "anime_acuarela":
            soft = img.filter(ImageFilter.GaussianBlur(2))
            paper = Image.effect_noise(img.size, 18).convert("RGB")
            return Image.blend(ImageEnhance.Color(soft).enhance(0.9), paper, 0.06)
        if style == "anime_90s":
            noise = Image.effect_noise(img.size, 30).convert("RGB")
            return Image.blend(ImageEnhance.Color(img).enhance(0.8), noise, 0.07)
        if style == "chibi":
            return ImageEnhance.Brightness(ImageEnhance.Color(img).enhance(0.75)).enhance(1.12)
        if style == "cyberpunk":
            arr = np.asarray(img).astype(np.float32)
            arr[..., 0] *= 1.12
            arr[..., 2] *= 1.25
            return Image.fromarray(arr.clip(0, 255).astype(np.uint8))
        return ImageEnhance.Color(img).enhance(1.12)

    def _watermark(self, img: Image.Image) -> Image.Image:
        d = ImageDraw.Draw(img)
        font = vid.load_font(max(10, img.height // 40))
        text = "DEMO · sin IA"
        w = d.textlength(text, font=font)
        d.text((img.width - w - 12, img.height - img.height // 40 - 14), text, font=font, fill=(255, 255, 255),
               stroke_width=2, stroke_fill=(0, 0, 0))
        return img

    # ------------------------------------------------------------------ editar imagen
    def edit(self, req: GenRequest, job: Job) -> Path:
        job.update(0.3, "Editando imagen (demo)…")
        text = (req.prompt or "").lower()
        refs = list(req.reference_images or [])
        character_mode = bool(refs) and (not req.image or Path(req.image) == Path(refs[0]))
        if character_mode:
            # Escena nueva con el personaje de referencia
            img = self.paint(req.prompt, req.seed, req.width, req.height, req.style)
        else:
            img = self.recolor(Image.open(req.image).convert("RGB"), text) if req.image else \
                self.paint(req.prompt, req.seed, req.width, req.height, req.style)
            refs = []
        for ref in refs[:2]:  # "personaje": pega la referencia
            r = Image.open(ref).convert("RGB")
            th = int(img.height * 0.5)
            r = ImageOps.fit(r, (int(th * 0.75), th))
            mask = Image.new("L", r.size, 0)
            ImageDraw.Draw(mask).rounded_rectangle([0, 0, r.width, r.height], radius=th // 8, fill=255)
            mask = mask.filter(ImageFilter.GaussianBlur(6))
            img.paste(r, ((img.width - r.width) // 2, img.height - r.height - img.height // 20), mask)
        out = req.out.with_suffix(".png")
        img.save(out)
        return out

    def recolor(self, img: Image.Image, text: str) -> Image.Image:
        arr = np.asarray(img).astype(np.float32) / 255
        if has(text, "night"):
            arr = arr * np.array([0.45, 0.5, 0.85])
        elif has(text, "sunset") or has(text, "fire"):
            arr = arr * np.array([1.15, 0.85, 0.6]) + np.array([0.08, 0.02, 0])
        elif has(text, "snow"):
            arr = arr * 0.7 + 0.3
        else:
            target = find_color(text)
            hsv = np.asarray(img.convert("HSV")).astype(np.float32) / 255
            if target:
                th, ts, _ = colorsys.rgb_to_hsv(*(c / 255 for c in target))
                hsv[..., 0] = th
                hsv[..., 1] = np.maximum(hsv[..., 1], ts * 0.85)
            else:
                hsv[..., 0] = (hsv[..., 0] + 0.15) % 1.0
                hsv[..., 1] = np.clip(hsv[..., 1] * 1.2, 0, 1)
            return Image.fromarray((hsv * 255).astype(np.uint8), "HSV").convert("RGB")
        return Image.fromarray((arr.clip(0, 1) * 255).astype(np.uint8))

    # ------------------------------------------------------------------ vídeo
    def t2v(self, req: GenRequest, job: Job) -> Path:
        img = self.paint(req.prompt, req.seed, req.width, req.height, req.style)
        tmp = req.out.with_name(req.out.stem + "_kf.png")
        img.save(tmp)
        req.image = tmp
        out = self.i2v(req, job)
        tmp.unlink(missing_ok=True)
        return out

    def i2v(self, req: GenRequest, job: Job) -> Path:
        W, H = req.width, req.height
        fps = min(24, int(req.fps or 24))
        n = max(2, int(round(req.duration * fps)))
        text = (req.prompt or "").lower()
        rng = seeded(text, req.seed)
        start = ImageOps.fit(Image.open(req.image).convert("RGB"), (W, H), Image.LANCZOS)
        end = ImageOps.fit(Image.open(req.end_image).convert("RGB"), (W, H), Image.LANCZOS) if req.end_image else None
        cam = req.camera or "static"
        amp = 0.4 + float(req.motion or 0.5) * 1.2
        particles = self._particles(text, rng, W, H)
        job.update(0.05, f"Animando {n} fotogramas (demo)…")

        def frames():
            for i in range(n):
                if i % 12 == 0:
                    job.check()
                    job.update(0.05 + 0.9 * i / n, None)
                t = i / (n - 1)
                e = t * t * (3 - 2 * t)
                frame = self._camera(start, cam, e, t, amp, W, H, rng)
                if end is not None:
                    k = max(0.0, (t - 0.45) / 0.55)
                    if k > 0:
                        frame = Image.blend(frame, self._camera(end, cam, e, t, amp, W, H, rng), k * k * (3 - 2 * k))
                if particles:
                    frame = self._draw_particles(frame, particles, i / fps, W, H)
                yield np.asarray(frame)

        out = req.out.with_suffix(".mp4")
        vid.write_frames(frames(), out, W, H, fps)
        return out

    def _camera(self, img, cam, e, t, amp, W, H, rng):
        s, dx, dy, rot = 1.0, 0.0, 0.0, 0.0
        if cam == "zoom_in":
            s = 1 + 0.15 * amp * e
        elif cam == "zoom_out":
            s = 1 + 0.15 * amp * (1 - e)
        elif cam in ("pan_left", "pan_right"):
            s = 1 + 0.1 * amp
            dx = (W * (s - 1) / 2) * (1 - 2 * e) * (1 if cam == "pan_left" else -1)
        elif cam in ("tilt_up", "tilt_down"):
            s = 1 + 0.1 * amp
            dy = (H * (s - 1) / 2) * (1 - 2 * e) * (1 if cam == "tilt_up" else -1)
        elif cam == "orbit":
            s = 1.12 + 0.03 * amp
            rot = 3 * amp * math.sin(t * math.pi * 1.2)
            dx = W * 0.04 * amp * math.sin(t * math.pi)
        elif cam == "tracking":
            s = 1 + 0.08 * amp + 0.05 * e
            dx = -W * 0.03 * amp * (1 - 2 * e)
        elif cam == "handheld":
            s = 1.05
            dx = W * 0.006 * amp * math.sin(t * 23) + W * 0.004 * math.sin(t * 41)
            dy = H * 0.006 * amp * math.cos(t * 19)
            rot = 0.4 * math.sin(t * 13)
        elif cam == "crash_zoom":
            s = 1 + 0.35 * amp * (t ** 4)
        elif cam == "aerial":
            s = 1 + 0.12 * amp * (1 - e)
            dy = -H * 0.04 * amp * (1 - 2 * e)
        else:
            s = 1 + 0.02 * math.sin(t * math.pi)
        out = img
        if rot:
            out = out.rotate(rot, resample=Image.BICUBIC, expand=False)
        cw, ch = W / s, H / s
        x0 = (W - cw) / 2 - dx / s
        y0 = (H - ch) / 2 - dy / s
        x0 = min(max(0, x0), W - cw)
        y0 = min(max(0, y0), H - ch)
        return out.transform((W, H), Image.EXTENT, (x0, y0, x0 + cw, y0 + ch), Image.BICUBIC)

    def _particles(self, text, rng, W, H):
        kinds = []
        if has(text, "petals"):
            kinds.append(("petal", 60))
        if has(text, "snow"):
            kinds.append(("snow", 140))
        if has(text, "rain"):
            kinds.append(("rain", 180))
        if has(text, "magic"):
            kinds.append(("spark", 50))
        if has(text, "fire"):
            kinds.append(("ember", 60))
        parts = []
        for kind, count in kinds:
            for _ in range(count):
                parts.append({"k": kind, "x": rng.uniform(0, W), "y": rng.uniform(0, H), "p": rng.uniform(0, 6.28),
                              "v": rng.uniform(0.6, 1.4), "r": rng.uniform(2, 6)})
        return parts

    def _draw_particles(self, frame, parts, sec, W, H):
        layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        for p in parts:
            k, v, r = p["k"], p["v"], p["r"]
            if k == "petal":
                x = (p["x"] + sec * 60 * v + 25 * math.sin(sec * 2 + p["p"])) % W
                y = (p["y"] + sec * 45 * v) % H
                a = math.sin(sec * 3 + p["p"])
                d.ellipse([x - r, y - r * abs(a) * 0.6 - 1, x + r, y + r * abs(a) * 0.6 + 1], fill=(255, 175, 205, 230))
            elif k == "snow":
                x = (p["x"] + 15 * math.sin(sec + p["p"])) % W
                y = (p["y"] + sec * 50 * v) % H
                d.ellipse([x - r / 2, y - r / 2, x + r / 2, y + r / 2], fill=(255, 255, 255, 220))
            elif k == "rain":
                x = (p["x"] - sec * 120 * v) % W
                y = (p["y"] + sec * 900 * v) % H
                d.line([x, y, x - 6, y + 22], fill=(200, 215, 255, 140), width=1)
            elif k == "spark":
                x = (p["x"] + 10 * math.sin(sec * 1.3 + p["p"])) % W
                y = (p["y"] - sec * 20 * v) % H
                a = int(127 + 127 * math.sin(sec * 5 + p["p"]))
                d.ellipse([x - r / 2, y - r / 2, x + r / 2, y + r / 2], fill=(255, 250, 170, a))
            elif k == "ember":
                x = (p["x"] + 20 * math.sin(sec * 2 + p["p"])) % W
                y = (p["y"] - sec * 80 * v) % H
                d.ellipse([x - r / 2, y - r / 2, x + r / 2, y + r / 2], fill=(255, 150, 60, 210))
        return Image.alpha_composite(frame.convert("RGBA"), layer).convert("RGB")

    def vedit(self, req: GenRequest, job: Job) -> Path:
        text = (req.prompt or "").lower()
        meta, frames = vid.read_frames(req.video)
        w, h = meta["size"]
        fps = round(meta.get("fps") or 24)
        total = max(1, int((meta.get("duration") or 1) * fps))

        def gen():
            for i, f in enumerate(frames):
                if i % 12 == 0:
                    job.check()
                    job.update(0.1 + 0.8 * i / total, "Editando vídeo (demo)…")
                yield np.asarray(self.recolor(Image.fromarray(f), text))

        out = req.out.with_suffix(".mp4")
        vid.write_frames(gen(), out, w, h, fps)
        return out
