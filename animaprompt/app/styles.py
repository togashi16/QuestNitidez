"""Estilos visuales, movimientos de cámara, looks de color y transiciones."""

STYLES = {
    "anime_moderno": {
        "name": "Anime moderno",
        "prompt": "high quality modern anime style, cel shading, clean lineart, vibrant colors, "
                  "detailed painted background, anime key visual, beautiful lighting",
        "negative": "photorealistic, 3d render, blurry, low quality, deformed, bad anatomy, extra limbs, "
                    "watermark, text, jpeg artifacts",
        "grade": "anime_vivo",
    },
    "anime_90s": {
        "name": "Anime clásico 90s",
        "prompt": "1990s retro anime style, hand-painted cel animation, subtle film grain, muted warm palette, "
                  "vintage anime screencap, soft shadows",
        "negative": "3d render, photorealistic, modern digital gloss, blurry, deformed, watermark, text",
        "grade": "retro",
    },
    "anime_acuarela": {
        "name": "Anime acuarela pastoral",
        "prompt": "soft watercolor anime film style, painterly hand-drawn backgrounds, lush nature, "
                  "warm gentle sunlight, whimsical and peaceful atmosphere, delicate linework",
        "negative": "harsh lighting, 3d render, photorealistic, neon, low quality, deformed, watermark",
        "grade": "suave",
    },
    "shonen": {
        "name": "Shōnen de acción",
        "prompt": "dynamic shonen anime action scene, bold speed lines, dramatic rim lighting, intense expression, "
                  "impact frame energy, sharp cel shading, high contrast",
        "negative": "static, boring composition, blurry, low quality, deformed hands, watermark",
        "grade": "contraste",
    },
    "chibi": {
        "name": "Chibi / kawaii",
        "prompt": "cute chibi anime style, big head small body, pastel colors, rounded shapes, sparkles, "
                  "kawaii expression, clean outlines",
        "negative": "realistic proportions, dark, gritty, horror, low quality, watermark",
        "grade": "pastel",
    },
    "manga_bn": {
        "name": "Manga blanco y negro",
        "prompt": "black and white manga panel style, screentone shading, bold ink lines, dramatic hatching, "
                  "high contrast monochrome",
        "negative": "color, photorealistic, 3d, blurry, watermark",
        "grade": "manga",
    },
    "cyberpunk": {
        "name": "Anime cyberpunk neón",
        "prompt": "cyberpunk anime style, neon lights, rainy night city, holograms, magenta and cyan glow, "
                  "reflections on wet streets, cinematic",
        "negative": "daylight, pastoral, low quality, blurry, watermark",
        "grade": "neon",
    },
    "cartoon_3d": {
        "name": "Animación 3D cartoon",
        "prompt": "stylized 3D animated feature film look, soft global illumination, expressive cartoon characters, "
                  "subsurface scattering, vibrant and polished",
        "negative": "2d, flat, sketch, photorealistic human, uncanny, low poly, watermark",
        "grade": "anime_vivo",
    },
    "cartoon_2d": {
        "name": "Cartoon 2D clásico",
        "prompt": "classic 2D cartoon animation, thick outlines, flat bright colors, squash and stretch, "
                  "playful exaggerated poses",
        "negative": "photorealistic, 3d, muted, low quality, watermark",
        "grade": "anime_vivo",
    },
    "stop_motion": {
        "name": "Stop-motion plastilina",
        "prompt": "claymation stop-motion style, handmade plasticine characters, fingerprint texture, "
                  "miniature set, tactile materials, soft studio lighting",
        "negative": "2d, anime, photorealistic, cgi gloss, watermark",
        "grade": "calido",
    },
    "pixel_art": {
        "name": "Pixel art",
        "prompt": "detailed 16-bit pixel art, limited palette, crisp pixels, retro video game scene",
        "negative": "blurry, smooth gradients, photorealistic, 3d, watermark",
        "grade": "ninguno",
    },
    "cinematico": {
        "name": "Cinemático realista",
        "prompt": "cinematic film still, photorealistic, anamorphic lens, shallow depth of field, "
                  "volumetric light, 35mm film",
        "negative": "cartoon, anime, illustration, low quality, deformed, watermark",
        "grade": "cine",
    },
    "libre": {"name": "Sin estilo (solo mi prompt)", "prompt": "", "negative": "", "grade": "ninguno"},
}

CAMERAS = {
    "static": ("Cámara fija", "static locked-off camera"),
    "zoom_in": ("Acercamiento lento", "slow camera push in toward the subject"),
    "zoom_out": ("Alejamiento lento", "slow camera pull back revealing the scene"),
    "pan_left": ("Paneo a la izquierda", "camera pans slowly to the left"),
    "pan_right": ("Paneo a la derecha", "camera pans slowly to the right"),
    "tilt_up": ("Inclinar hacia arriba", "camera tilts up"),
    "tilt_down": ("Inclinar hacia abajo", "camera tilts down"),
    "orbit": ("Órbita alrededor", "camera orbits around the subject"),
    "tracking": ("Seguimiento", "tracking shot following the subject"),
    "handheld": ("Cámara en mano", "handheld camera with subtle natural shake"),
    "crash_zoom": ("Zoom dramático", "fast dramatic crash zoom onto the subject"),
    "aerial": ("Vista aérea", "sweeping aerial drone shot"),
}


def motion_text(level: float) -> str:
    level = float(level or 0.5)
    if level < 0.25:
        return "very subtle gentle motion"
    if level < 0.5:
        return "smooth calm motion"
    if level < 0.75:
        return "natural fluid animation"
    return "highly dynamic fast energetic motion"


# Looks de color aplicados con filtros de ffmpeg al renderizar.
GRADES = {
    "ninguno": ("Sin ajuste", ""),
    "anime_vivo": ("Anime vivo", "eq=saturation=1.3:contrast=1.06,unsharp=5:5:0.5"),
    "suave": ("Suave / acuarela", "eq=saturation=1.08:brightness=0.03:gamma=1.04,colorbalance=rs=0.04:bs=-0.03"),
    "contraste": ("Alto contraste", "eq=contrast=1.22:saturation=1.2,unsharp=5:5:0.9"),
    "pastel": ("Pastel", "eq=saturation=0.9:brightness=0.06:contrast=0.92"),
    "manga": ("Manga B/N", "hue=s=0,eq=contrast=1.5,unsharp=5:5:1.0"),
    "neon": ("Neón", "eq=saturation=1.45:contrast=1.12,colorbalance=rs=0.08:gs=-0.05:bs=0.14"),
    "retro": ("Retro 90s", "eq=saturation=0.85:contrast=0.95,curves=preset=vintage,noise=alls=10:allf=t"),
    "calido": ("Cálido", "colorbalance=rs=0.1:gs=0.03:bs=-0.08,eq=saturation=1.1"),
    "frio": ("Frío", "colorbalance=rs=-0.06:bs=0.12,eq=saturation=0.95"),
    "noche": ("Noche", "eq=brightness=-0.08:saturation=0.8,colorbalance=bs=0.18:bm=0.08"),
    "atardecer": ("Atardecer", "colorbalance=rs=0.15:gs=0.04:bs=-0.1,eq=saturation=1.2"),
    "cel": ("Cel-shading (posterizar)", "lutrgb=r='floor(val/36)*36+18':g='floor(val/36)*36+18':b='floor(val/36)*36+18'"),
    "cine": ("Cine", "eq=contrast=1.08:saturation=0.92,colorbalance=rs=0.04:bs=0.03:rh=0.05:bh=-0.04"),
}

# Transiciones disponibles (filtro xfade de ffmpeg). "corte" = sin transición.
TRANSITIONS = {
    "corte": "Corte directo",
    "fade": "Fundido cruzado",
    "fadeblack": "Fundido a negro",
    "fadewhite": "Fundido a blanco",
    "dissolve": "Disolver",
    "wipeleft": "Cortinilla izquierda",
    "wiperight": "Cortinilla derecha",
    "slideleft": "Deslizar izquierda",
    "slideright": "Deslizar derecha",
    "circleopen": "Círculo abriendo",
    "circleclose": "Círculo cerrando",
    "radial": "Radial",
    "pixelize": "Pixelar",
    "zoomin": "Zoom",
    "smoothleft": "Barrido suave",
    "hblur": "Desenfoque",
}

ASPECTS = {"16:9": (16, 9), "9:16": (9, 16), "1:1": (1, 1), "4:3": (4, 3), "3:4": (3, 4), "21:9": (21, 9)}
RESOLUTIONS = {"480p": 480, "720p": 720, "1080p": 1080}


def frame_size(aspect: str, resolution: str) -> tuple[int, int]:
    """Tamaño en píxeles (pares) para un aspecto y una resolución (lado corto)."""
    aw, ah = ASPECTS.get(aspect, (16, 9))
    short = RESOLUTIONS.get(resolution, 720)
    if aw >= ah:
        h = short
        w = round(short * aw / ah)
    else:
        w = short
        h = round(short * ah / aw)
    return w - w % 2, h - h % 2


def build_prompt(project: dict, scene: dict, with_camera: bool = True) -> tuple[str, str]:
    """Combina estilo + mundo del proyecto + personajes + prompt de la escena + cámara."""
    style_key = scene.get("style") or project.get("style") or "anime_moderno"
    style = STYLES.get(style_key, STYLES["anime_moderno"])
    parts = []
    if scene.get("prompt"):
        parts.append(scene["prompt"].strip())
    chars = {c["id"]: c for c in project.get("characters", [])}
    for cid in scene.get("characters") or []:
        c = chars.get(cid)
        if c and c.get("description"):
            parts.append(f"{c['name']}: {c['description'].strip()}")
    if project.get("global_prompt"):
        parts.append(project["global_prompt"].strip())
    if with_camera:
        cam = CAMERAS.get(scene.get("camera") or "static")
        if cam:
            parts.append(cam[1])
        parts.append(motion_text(scene.get("motion", 0.5)))
    if style["prompt"]:
        parts.append(style["prompt"])
    negative = ", ".join(x for x in [scene.get("negative_prompt", "").strip(),
                                       project.get("negative_prompt", "").strip(),
                                       style["negative"]] if x)
    return ", ".join(p for p in parts if p), negative
