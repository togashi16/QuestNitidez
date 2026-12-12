"""Operaciones de vídeo con ffmpeg (incluido vía imageio-ffmpeg, no hace falta instalarlo;
en Android va dentro de la app y se indica con ANIMAPROMPT_FFMPEG)."""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def ffmpeg() -> str:
    env = os.environ.get("ANIMAPROMPT_FFMPEG")
    if env:
        return env
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        pass
    found = shutil.which("ffmpeg")
    if found:
        return found
    raise RuntimeError("No se encontró ffmpeg. Instala las dependencias (pip install imageio-ffmpeg).")


def run(args: list, timeout: int = 3600) -> None:
    cmd = [ffmpeg(), "-hide_banner", "-loglevel", "error", "-y", *[str(a) for a in args]]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, creationflags=_NO_WINDOW)
    if proc.returncode != 0:
        tail = "\n".join((proc.stderr or "").strip().splitlines()[-6:])
        raise RuntimeError(f"ffmpeg falló: {tail}")


def is_image(path: str | Path) -> bool:
    return Path(path).suffix.lower() in IMAGE_EXT


def probe(path: str | Path) -> dict:
    """Duración, tamaño, fps y si tiene audio (leyendo la salida de ffmpeg -i)."""
    proc = subprocess.run([ffmpeg(), "-hide_banner", "-i", str(path)], capture_output=True, text=True,
                          creationflags=_NO_WINDOW)
    err = proc.stderr or ""
    info = {"duration": 0.0, "width": 0, "height": 0, "fps": 0.0, "has_audio": False, "codec": "", "rotation": 0}
    m = re.search(r"Duration:\s*(\d+):(\d+):([\d.]+)", err)
    if m:
        info["duration"] = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    for line in err.splitlines():
        if "Video:" in line and not info["width"]:
            m = re.search(r"Video:\s*([a-zA-Z0-9_]+)", line)
            if m:
                info["codec"] = m.group(1).lower()
            m = re.search(r"\b(\d{2,5})x(\d{2,5})\b", line)
            if m:
                info["width"], info["height"] = int(m.group(1)), int(m.group(2))
            m = re.search(r"([\d.]+)\s*fps", line) or re.search(r"([\d.]+)\s*tbr", line)
            if m:
                info["fps"] = float(m.group(1))
        if "Audio:" in line:
            info["has_audio"] = True
    # Vídeos grabados con el celular en vertical: ffmpeg los gira al leerlos, así que el tamaño
    # real es el girado.
    m = re.search(r"rotation of (-?[\d.]+) degrees", err) or re.search(r"rotate\s*:\s*(-?\d+)", err)
    if m:
        rot = int(round(float(m.group(1)))) % 360
        info["rotation"] = rot
        if rot in (90, 270):
            info["width"], info["height"] = info["height"], info["width"]
    return info


def extract_frame(video: str | Path, t: float, out: str | Path) -> Path:
    """Fotograma en el segundo t (se limita a la duración del vídeo)."""
    out = Path(out)
    info = probe(video)
    dur = info["duration"] or 0
    fps = info["fps"] or 24
    if dur and t >= dur - 1.0 / fps:
        return extract_last_frame(video, out)
    t = max(0.0, t)
    run(["-ss", f"{t:.3f}", "-i", video, "-frames:v", "1", out])
    if not out.exists():
        return extract_last_frame(video, out)
    return out


def extract_last_frame(video: str | Path, out: str | Path) -> Path:
    out = Path(out)
    run(["-sseof", "-0.6", "-i", video, "-update", "1", "-q:v", "1", out])
    if not out.exists():
        run(["-i", video, "-frames:v", "1", out])
    return out


def frame_in_range(video: str | Path, start: float, end: float, which: str, out: str | Path) -> Path:
    """Primer o último fotograma de un tramo [start, end] de un vídeo."""
    info = probe(video)
    dur = info["duration"] or end
    fps = info["fps"] or 24
    if which == "first":
        return extract_frame(video, start, out)
    if end >= dur - 0.5 / fps:
        return extract_last_frame(video, out)
    return extract_frame(video, max(start, end - 1.0 / fps), out)


def thumbnail(src: str | Path, out: str | Path, width: int = 360) -> Path:
    out = Path(out)
    src = Path(src)
    if is_image(src):
        img = Image.open(src).convert("RGB")
    else:
        tmp = out.with_suffix(".tmp.png")
        info = probe(src)
        t = min(1.0, (info["duration"] or 0) / 2)
        extract_frame(src, t, tmp)
        img = Image.open(tmp).convert("RGB")
        img.load()
        tmp.unlink(missing_ok=True)
    h = max(2, round(img.height * width / img.width))
    img.resize((width, h), Image.LANCZOS).save(out, quality=85)
    return out


# ---------------------------------------------------------------- texto
_FONT_CANDIDATES = [
    "DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
    "C:/Windows/Fonts/segoeuib.ttf",
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    # Android
    "/system/fonts/Roboto-Bold.ttf",
    "/system/fonts/NotoSans-Bold.ttf",
    "/system/fonts/DroidSans-Bold.ttf",
    "/system/fonts/Roboto-Regular.ttf",
    "/system/fonts/DroidSans.ttf",
]


def load_font(size: int) -> ImageFont.ImageFont:
    for f in _FONT_CANDIDATES:
        try:
            return ImageFont.truetype(f, size)
        except Exception:
            continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def _wrap(draw, text, font, max_w):
    lines = []
    for para in text.split("\n"):
        words, cur = para.split(), ""
        for w in words:
            test = (cur + " " + w).strip()
            if draw.textlength(test, font=font) <= max_w or not cur:
                cur = test
            else:
                lines.append(cur)
                cur = w
        lines.append(cur)
    return lines


def text_overlay_png(text: str, width: int, height: int, out: str | Path, position: str = "bottom",
                     size_pct: float = 5, color: str = "#ffffff") -> Path:
    """Subtítulo/rótulo con contorno (estilo anime) en un PNG transparente."""
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    size = max(12, int(height * float(size_pct or 5) / 100))
    font = load_font(size)
    lines = _wrap(draw, text, font, width * 0.88)
    line_h = int(size * 1.25)
    total = line_h * len(lines)
    if position == "top":
        y = int(height * 0.06)
    elif position == "center":
        y = (height - total) // 2
    else:
        y = height - total - int(height * 0.07)
    stroke = max(2, size // 12)
    for line in lines:
        w = draw.textlength(line, font=font)
        draw.text(((width - w) / 2, y), line, font=font, fill=color, stroke_width=stroke, stroke_fill="#000000")
        y += line_h
    img.save(out)
    return Path(out)


# ---------------------------------------------------------------- procesar escena
def scale_filter(w: int, h: int, fit: str) -> str:
    if fit == "contain":
        return (f"scale={w}:{h}:force_original_aspect_ratio=decrease,"
                f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black")
    return f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}"


def process_clip(src: str | Path, out: str | Path, *, start: float = 0.0, end: float | None = None,
                 speed: float = 1.0, reverse: bool = False, width: int = 1280, height: int = 720,
                 fps: int = 24, fit: str = "cover", grade: str = "", text_png: str | Path | None = None,
                 text_start: float = 0.0, text_end: float | None = None, still_duration: float = 5.0) -> Path:
    """Normaliza un clip (o imagen fija) al formato del proyecto aplicando recorte,
    velocidad, reversa, look de color y texto. Salida sin audio, H.264."""
    src = Path(src)
    speed = max(0.1, min(8.0, float(speed or 1.0)))
    inputs: list = []
    if is_image(src):
        length = float(still_duration)
        inputs += ["-loop", "1", "-framerate", fps, "-t", f"{length:.3f}", "-i", src]
        # Imagen fija: zoom suave para que no quede congelada.
        frames = max(2, int(length * fps))
        chain = [scale_filter(width * 2, height * 2, fit),
                 f"zoompan=z='min(1+0.08*on/{frames},1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
                 f":d=1:s={width}x{height}:fps={fps}"]
        out_len = length
    else:
        info = probe(src)
        dur = info["duration"] or 0
        end = dur if end is None or (dur and end > dur) else end
        length = max(0.1, (end or dur) - start)
        inputs += ["-ss", f"{start:.3f}", "-t", f"{length:.3f}", "-i", src]
        chain = []
        if reverse:
            chain.append("reverse")
        if abs(speed - 1.0) > 1e-3:
            chain.append(f"setpts=PTS/{speed:.4f}")
        chain += [scale_filter(width, height, fit)]
        out_len = length / speed
    chain += ["setsar=1", f"fps={fps}"]
    if grade:
        chain.append(grade)
    graph = f"[0:v]{','.join(chain)},format=yuv420p[base]"
    if text_png:
        inputs += ["-loop", "1", "-i", text_png]
        te = out_len if text_end in (None, "") else min(out_len, float(text_end))
        graph += (f";[1:v]format=rgba[txt];[base][txt]overlay=0:0:shortest=1:"
                  f"enable='between(t,{float(text_start or 0):.3f},{te:.3f})',format=yuv420p[out]")
        last = "[out]"
    else:
        last = "[base]"
    run([*inputs, "-filter_complex", graph, "-map", last, "-an", "-t", f"{out_len:.3f}",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", fps,
         "-movflags", "+faststart", out])
    return Path(out)


def concat_render(segments: list[tuple[Path, float]], joins: list[tuple[str, float]], out: str | Path, *,
                  fps: int = 24, music: dict | None = None, crf: int = 18) -> float:
    """Une los clips con transiciones (xfade) y añade música opcional. Devuelve la duración."""
    if not segments:
        raise ValueError("No hay escenas para renderizar")
    inputs: list = []
    for path, _ in segments:
        inputs += ["-i", path]
    parts = [f"[{i}:v]fps={fps},settb=AVTB,format=yuv420p[s{i}]" for i in range(len(segments))]
    cur, total = "s0", segments[0][1]
    for i in range(1, len(segments)):
        kind, d = joins[i - 1] if i - 1 < len(joins) else ("corte", 0)
        dur_i = segments[i][1]
        d = min(float(d or 0), total - 0.05, dur_i - 0.05)
        nxt = f"x{i}"
        if kind == "corte" or d < 0.05:
            parts.append(f"[{cur}][s{i}]concat=n=2:v=1:a=0[{nxt}]")
            total += dur_i
        else:
            parts.append(f"[{cur}][s{i}]xfade=transition={kind}:duration={d:.3f}:offset={total - d:.3f}[{nxt}]")
            total += dur_i - d
        cur = nxt
    maps = ["-map", f"[{cur}]"]
    audio_args: list = []
    if music and music.get("path") and Path(music["path"]).exists():
        idx = len(segments)
        if music.get("loop", True):
            inputs += ["-stream_loop", "-1"]
        inputs += ["-i", music["path"]]
        vol = float(music.get("volume", 0.8))
        fo = float(music.get("fade_out", 2.0))
        fi = float(music.get("fade_in", 0.0))
        a = f"[{idx}:a]atrim=0:{total:.3f},asetpts=PTS-STARTPTS,volume={vol:.3f}"
        if fi > 0:
            a += f",afade=t=in:st=0:d={fi:.2f}"
        if fo > 0:
            a += f",afade=t=out:st={max(0.0, total - fo):.3f}:d={fo:.2f}"
        parts.append(a + "[aout]")
        maps += ["-map", "[aout]"]
        audio_args = ["-c:a", "aac", "-b:a", "192k"]
    run([*inputs, "-filter_complex", ";".join(parts), *maps, "-t", f"{total:.3f}",
         "-c:v", "libx264", "-preset", os.environ.get("ANIMAPROMPT_X264_PRESET") or "medium", "-crf", crf,
         "-pix_fmt", "yuv420p", *audio_args,
         "-movflags", "+faststart", out])
    return total


# ---------------------------------------------------------------- escritura / lectura de fotogramas
def write_frames(frames, out: str | Path, width: int, height: int, fps: int) -> Path:
    """Escribe un iterable de arrays RGB (H, W, 3) uint8 como MP4 (por tubería a ffmpeg)."""
    width, height = int(width), int(height)
    cmd = [ffmpeg(), "-hide_banner", "-loglevel", "error", "-y",
           "-f", "rawvideo", "-vcodec", "rawvideo", "-s", f"{width}x{height}", "-pix_fmt", "rgb24",
           "-r", str(fps), "-i", "-", "-an", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
           "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
           "-movflags", "+faststart", str(out)]
    with tempfile.TemporaryFile() as log:
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log,
                                creationflags=_NO_WINDOW)
        try:
            for f in frames:
                arr = np.asarray(f, dtype=np.uint8)
                if arr.shape[:2] != (height, width):
                    arr = np.asarray(Image.fromarray(arr[..., :3]).resize((width, height), Image.BILINEAR))
                proc.stdin.write(np.ascontiguousarray(arr[..., :3]).tobytes())
            proc.stdin.close()
            code = proc.wait()
        except BrokenPipeError:
            code = proc.wait()
        except BaseException:
            proc.kill()
            proc.wait()
            raise
        finally:
            if not proc.stdin.closed:
                try:
                    proc.stdin.close()
                except OSError:
                    pass
        if code != 0:
            log.seek(0)
            tail = "\n".join(log.read().decode("utf-8", "replace").strip().splitlines()[-6:])
            raise RuntimeError(f"ffmpeg falló al escribir el vídeo: {tail}")
    return Path(out)


def read_frames(path: str | Path):
    """Generador de fotogramas RGB uint8 de un vídeo. Devuelve (meta, generador)."""
    info = probe(path)
    w, h = info["width"], info["height"]
    if not (w and h):
        raise RuntimeError(f"No se pudo leer el vídeo: {Path(path).name}")
    meta = {"size": (w, h), "fps": info["fps"] or 24, "duration": info["duration"]}
    cmd = [ffmpeg(), "-hide_banner", "-loglevel", "error", "-i", str(path), "-an",
           "-vf", f"scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    size = w * h * 3

    def it():
        proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                creationflags=_NO_WINDOW)
        try:
            while True:
                raw = proc.stdout.read(size)
                if not raw or len(raw) < size:
                    break
                yield np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 3)
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.stdout.close()
            proc.wait()
    return meta, it()


def conform(src: str | Path, out: str | Path, width: int, height: int, fps: float, duration: float) -> Path:
    """Ajusta un vídeo al tamaño, fps y duración exactos de otro (para mezclarlos)."""
    info = probe(src)
    factor = duration / info["duration"] if info["duration"] else 1.0
    run(["-i", src, "-vf", f"setpts=PTS*{factor:.5f},scale={width}:{height},fps={fps}", "-an",
         "-t", f"{duration:.3f}", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", out])
    return Path(out)


def feathered_mask(mask_path: str | Path, width: int, height: int) -> np.ndarray:
    """Máscara (blanco = editar) suavizada, como float32 (H, W, 1) en 0..1."""
    m = Image.open(mask_path).convert("L").resize((width, height), Image.BILINEAR)
    radius = max(2, int(min(width, height) * 0.012))
    m = m.filter(ImageFilter.GaussianBlur(radius))
    return (np.asarray(m, dtype=np.float32) / 255.0)[..., None]


def mask_is_empty(mask_path: str | Path | None) -> bool:
    if not mask_path or not Path(mask_path).exists():
        return True
    m = np.asarray(Image.open(mask_path).convert("L"))
    return float((m > 16).mean()) < 0.001


def composite_images(base: str | Path, edited: str | Path, mask: str | Path | None, out: str | Path) -> Path:
    """Pega la imagen editada solo dentro de la máscara (si no hay máscara, toda)."""
    b = Image.open(base).convert("RGB")
    e = Image.open(edited).convert("RGB").resize(b.size, Image.LANCZOS)
    if mask_is_empty(mask):
        e.save(out)
        return Path(out)
    m = feathered_mask(mask, *b.size)
    arr = np.asarray(b, dtype=np.float32) * (1 - m) + np.asarray(e, dtype=np.float32) * m
    Image.fromarray(arr.clip(0, 255).astype(np.uint8)).save(out)
    return Path(out)


def composite_videos(base: str | Path, edited: str | Path, mask: str | Path, out: str | Path,
                     workdir: Path, progress=None) -> Path:
    """Mezcla un vídeo editado sobre el original solo dentro de la máscara."""
    info = probe(base)
    w, h, fps, dur = info["width"], info["height"], info["fps"] or 24, info["duration"]
    conformed = workdir / (Path(out).stem + "_conf.mp4")
    conform(edited, conformed, w, h, fps, dur)
    m = feathered_mask(mask, w, h)
    _, base_frames = read_frames(base)
    _, edit_frames = read_frames(conformed)
    total = max(1, int(dur * fps))

    def frames():
        last_e = None
        for i, fb in enumerate(base_frames):
            fe = next(edit_frames, None)
            if fe is None:
                fe = last_e if last_e is not None else fb
            last_e = fe
            if progress and i % 10 == 0:
                progress(i / total)
            yield (fb.astype(np.float32) * (1 - m) + fe.astype(np.float32) * m).clip(0, 255).astype(np.uint8)

    write_frames(frames(), out, w, h, round(fps))
    conformed.unlink(missing_ok=True)
    return Path(out)


def to_mp4(src: str | Path, out: str | Path, fps: int = 24) -> Path:
    """Convierte gif/webm/webp animado u otro formato a MP4 H.264."""
    run(["-i", src, "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-an", "-c:v", "libx264", "-preset", "veryfast",
         "-crf", "18", "-pix_fmt", "yuv420p", "-r", fps, out])
    return Path(out)
