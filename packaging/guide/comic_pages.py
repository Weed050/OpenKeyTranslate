
# packaging/guide/comic_pages.py

"""
Made-up comic pages for the pictures of the start guide (make_screens.py) - drawn here with Pillow, never pages of a
real comic (the guide is public and goes out with every release).

What they have to show, so the pages are built for it:
  - speech bubbles with English text (Comic Sans, upper case - read by the OCR like lettering), one translated
    a little clumsily by the pretend translation service, so the guide can show a correction;
  - a narration box, a picture with a screentone (dot pattern) and a night sky;
  - a sound effect drawn over a brick wall (big tilted letters with an outline) that the automatic cleaning leaves -
    the job of "Redraw (AI)", which has to carry the bricks on under it;
  - a small word on a striped board, for "Erase text".
ai_samples() adds made-up backgrounds the AI add-on is good at (bricks, blurred planks, a screen grid, a halftone)
with lettering over them - the gradient sky of the first version only showed a smooth patch, not what the model does.
Each panel is drawn on its own canvas and pasted, so nothing spills over the panel borders.
"""

import math
import os
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONTS = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts")
W, H = 900, 1350
INK = (18, 18, 22)


def _font(name: str, size: int) -> ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype(os.path.join(FONTS, name), size)
    except OSError:
        return ImageFont.load_default(size)


def bubble(img: Image.Image, center: tuple[int, int], lines: list[str], tail: tuple[int, int] | None, size: int = 30,
           box: bool = False) -> None:
    """A speech bubble (ellipse + tail towards `tail`) or a narration box with centred upper-case lines."""
    d = ImageDraw.Draw(img)
    font = _font("comicbd.ttf", size)
    widths = [d.textlength(line, font=font) for line in lines]
    lh = int(size * 1.2)
    tw, th = max(widths), lh * len(lines)
    cx, cy = center
    if box:
        x0, y0, x1, y1 = cx - tw / 2 - 18, cy - th / 2 - 12, cx + tw / 2 + 18, cy + th / 2 + 14
        d.rectangle((x0 + 5, y0 + 5, x1 + 5, y1 + 5), fill=(10, 10, 10))
        d.rectangle((x0, y0, x1, y1), fill=(255, 248, 222), outline=INK, width=3)
    else:
        rx, ry = tw / 2 + 36, th / 2 + 28
        d.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), fill="white", outline=INK, width=3)
        if tail:
            angle = math.atan2((tail[1] - cy) / ry, (tail[0] - cx) / rx)
            base = [(cx + rx * 0.985 * math.cos(angle + s), cy + ry * 0.985 * math.sin(angle + s)) for s in (-0.2, 0.2)]
            d.polygon([base[0], tail, base[1]], fill="white")
            d.line([base[0], tail], fill=INK, width=3)
            d.line([base[1], tail], fill=INK, width=3)
    y = cy - th / 2 + 2
    for line, w in zip(lines, widths):
        d.text((cx - w / 2, y), line, font=font, fill=(8, 8, 8))
        y += lh


def person(d: ImageDraw.ImageDraw, x: float, y: float, s: float, hair: tuple, shirt: tuple, facing: int = 1) -> None:
    """A simple character: body, head, hair, eyes, smile (x, y = top of the head)."""
    d.rounded_rectangle((x - 46 * s, y + 92 * s, x + 46 * s, y + 260 * s), radius=int(30 * s), fill=shirt,
                        outline=INK, width=3)
    d.ellipse((x - 44 * s, y, x + 44 * s, y + 96 * s), fill=(250, 222, 196), outline=INK, width=3)
    d.chord((x - 48 * s, y - 8 * s, x + 48 * s, y + 70 * s), 180, 360, fill=hair, outline=INK, width=3)
    for ex in (-15, 15):
        cx = x + (ex + 8 * facing) * s
        d.ellipse((cx - 5 * s, y + 46 * s, cx + 5 * s, y + 60 * s), fill=INK)
    d.arc((x - 12 * s + 8 * facing * s, y + 62 * s, x + 12 * s + 8 * facing * s, y + 80 * s), 20, 160, fill=INK, width=2)


def screentone(d: ImageDraw.ImageDraw, w: int, h: int, step: int = 9, r: float = 2.2, colour=(150, 150, 160)) -> None:
    for j, yy in enumerate(range(0, h + step, step)):
        off = step // 2 if j % 2 else 0
        for xx in range(off, w + step, step):
            d.ellipse((xx - r, yy - r, xx + r, yy + r), fill=colour)


def gradient(d: ImageDraw.ImageDraw, w: int, h: int, top: tuple, bottom: tuple) -> None:
    for y in range(h):
        t = y / max(1, h - 1)
        d.line([(0, y), (w, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bottom)))


def brick_wall(d: ImageDraw.ImageDraw, x0: int, y0: int, x1: int, y1: int, seed: int = 11, top: bool = True) -> None:
    """A brick wall at night: bricks of slightly different colours, dark mortar, coping stones on top."""
    rnd = random.Random(seed)
    d.rectangle((x0, y0, x1, y1), fill=(46, 36, 44))
    bw, bh = 58, 24
    for j, y in enumerate(range(y0 + (14 if top else 0), y1, bh)):
        for x in range(x0 - (bw // 2) * (j % 2), x1, bw):
            base = (128, 62, 56) if rnd.random() > 0.2 else (104, 54, 58)
            c = tuple(max(0, min(255, v + rnd.randint(-14, 14))) for v in base)
            d.rectangle((max(x0, x + 2), y + 2, min(x1, x + bw - 2), y + bh - 2), fill=c)
            d.line([(max(x0, x + 3), y + 3), (min(x1, x + bw - 4), y + 3)], fill=tuple(min(255, v + 22) for v in c))
    if top:
        d.rectangle((x0, y0, x1, y0 + 14), fill=(92, 92, 104), outline=INK)


def panel(page: Image.Image, box: tuple[int, int, int, int], paint) -> None:
    """Draw one panel on its own canvas (local coordinates), paste it, frame it."""
    x0, y0, x1, y1 = box
    canvas = Image.new("RGB", (x1 - x0, y1 - y0), "white")
    paint(canvas, ImageDraw.Draw(canvas), x1 - x0, y1 - y0)
    page.paste(canvas, (x0, y0))
    ImageDraw.Draw(page).rectangle(box, outline=(8, 8, 8), width=5)


def page_one() -> Image.Image:
    page = Image.new("RGB", (W, H), "white")

    def sky(img, d, w, h):
        gradient(d, w, h, (150, 200, 250), (235, 244, 252))
        for cx, cy, r in ((560, 80, 46), (620, 70, 38), (665, 92, 34), (150, 120, 30), (190, 110, 28)):
            d.ellipse((cx - r * 1.4, cy - r, cx + r * 1.4, cy + r), fill="white")
        d.ellipse((60, 310, 560, 560), fill=(130, 175, 120), outline=(40, 70, 40), width=3)
        d.ellipse((420, 280, 960, 600), fill=(110, 160, 105), outline=(40, 70, 40), width=3)
        person(d, 670, 140, 1.0, (60, 40, 30), (220, 80, 70), facing=-1)
        bubble(img, (285, 150), ["HEY! WAIT", "FOR ME!"], (560, 215), size=36)

    def room(img, d, w, h):
        screentone(d, w, 290)
        d.rectangle((0, 290, w, h), fill=(205, 190, 165))
        person(d, 280, 150, 0.95, (240, 200, 70), (70, 120, 200), facing=-1)
        # a little higher than the bubble of the next panel: read first ("Order: top to bottom" is the default)
        bubble(img, (180, 76), ["WHERE ARE WE", "GOING NOW?"], (245, 168), size=26)

    def shop(img, d, w, h):
        d.rectangle((0, 0, w, h), fill=(235, 238, 245))
        d.rectangle((0, 300, w, h), fill=(214, 214, 224))
        d.rectangle((36, 236, 178, 318), fill=(160, 110, 70), outline=(40, 30, 20), width=3)
        for k in range(4):                          # the striped board with a word on it
            d.line([(38, 254 + 17 * k), (176, 254 + 17 * k)], fill=(120, 80, 50), width=3)
        d.text((62, 258), "MAPS", font=_font("arialbd.ttf", 32), fill=(252, 240, 205))
        person(d, 300, 178, 0.95, (60, 40, 30), (220, 80, 70), facing=-1)
        bubble(img, (200, 100), ["TO THE OLD", "LIGHTHOUSE.", "COME ON!"], (268, 182), size=25)

    def night(img, d, w, h):
        gradient(d, w, h, (22, 30, 76), (70, 90, 150))
        rnd = random.Random(7)
        for _ in range(80):
            sx, sy = rnd.randint(0, w), rnd.randint(0, 260)
            d.ellipse((sx - 1.5, sy - 1.5, sx + 1.5, sy + 1.5), fill=(240, 240, 255))
        d.polygon([(640, 85), (660, 70), (w, 0), (w, 175)], fill=(250, 240, 170))
        top, foot = 95, h + 10
        for k in range(8):                          # the tower: white and red rings
            ya, yb = top + (foot - top) * k / 8, top + (foot - top) * (k + 1) / 8
            wa, wb = 30 + 42 * k / 8, 30 + 42 * (k + 1) / 8
            d.polygon([(630 - wa, ya), (630 + wa, ya), (630 + wb, yb), (630 - wb, yb)],
                      fill=(200, 50, 50) if k % 2 else (240, 240, 240), outline=INK)
        d.rectangle((596, 65, 664, 95), fill=(250, 240, 170), outline=INK, width=3)
        d.polygon([(588, 66), (630, 32), (672, 66)], fill=(60, 60, 70), outline=INK)
        brick_wall(d, 0, 104, 592, h)               # the keeper's house: a regular pattern Redraw (AI) has to carry on
        sfx = Image.new("RGBA", (540, 180), (0, 0, 0, 0))
        ImageDraw.Draw(sfx).text((12, 8), "WHOOSH", font=_font("impact.ttf", 132), fill=(255, 255, 255),
                                 stroke_width=7, stroke_fill=(16, 16, 26))
        sfx = sfx.rotate(13, resample=Image.BICUBIC, expand=True)
        img.paste(sfx, (60, 96), sfx)
        # dots wide apart: the lighter OCR model (a computer without a graphics card) reads only the first one with the
        # text, so the cleaning leaves the other two - the leftover of the guide's "Clean area" step
        bubble(img, (190, 52), ["THAT NIGHT. . ."], None, size=24, box=True)

    panel(page, (24, 24, W - 24, 440), sky)
    panel(page, (24, 464, 440, 880), room)
    panel(page, (460, 464, W - 24, 880), shop)
    panel(page, (24, 904, W - 24, H - 24), night)
    return page


def page_two() -> Image.Image:
    page = Image.new("RGB", (W, H), "white")

    def cliff(img, d, w, h):
        gradient(d, w, h, (40, 50, 92), (78, 96, 150))
        d.polygon([(60, h), (360, 190), (720, h)], fill=(70, 70, 90), outline=INK)
        person(d, 640, 300, 0.9, (240, 200, 70), (70, 120, 200), facing=-1)
        bubble(img, (250, 140), ["IT'S SO DARK", "HERE..."], (560, 330), size=30)

    def lamp(img, d, w, h):
        screentone(d, w, h, step=11, r=2.8)
        d.ellipse((330, 260, 430, 360), fill=(255, 236, 150), outline=INK, width=3)
        person(d, 220, 170, 1.05, (60, 40, 30), (220, 80, 70), facing=1)
        person(d, 600, 190, 1.0, (240, 200, 70), (70, 120, 200), facing=-1)
        bubble(img, (230, 72), ["DON'T WORRY.", "I HAVE A LAMP."], (250, 160), size=27)
        bubble(img, (640, 520), ["THANKS!"], (610, 445), size=30)

    panel(page, (24, 24, W - 24, 640), cliff)
    panel(page, (24, 664, W - 24, H - 24), lamp)
    return page


def _letters(size: tuple[int, int], lines: list[str], font: ImageFont.FreeTypeFont, fill, stroke: int = 0,
             stroke_fill=None, angle: float = 0, glow=None) -> Image.Image:
    """Centred lines on a transparent layer (tilted by `angle`, with a soft `glow` colour around them)."""
    layer = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    boxes = [d.textbbox((0, 0), line, font=font, stroke_width=stroke) for line in lines]
    heights = [b[3] - b[1] + 6 for b in boxes]
    y = (size[1] - sum(heights)) // 2
    for line, b, lh in zip(lines, boxes, heights):
        d.text(((size[0] - d.textlength(line, font=font)) / 2, y - b[1]), line, font=font, fill=fill,
               stroke_width=stroke, stroke_fill=stroke_fill)
        y += lh
    if angle:
        layer = layer.rotate(angle, resample=Image.BICUBIC)
    if glow:
        halo = Image.new("RGBA", size, glow + (0,))
        halo.putalpha(layer.split()[3].filter(ImageFilter.GaussianBlur(4)).point(lambda v: min(255, v * 2)))
        layer = Image.alpha_composite(halo, layer)
    return layer


def _screen_grid(w: int, h: int) -> Image.Image:
    """A sci-fi screen: a fine grid with small crosses."""
    img = Image.new("RGB", (w, h), (28, 70, 72))
    d = ImageDraw.Draw(img)
    for x in range(0, w, 6):
        d.line([(x, 0), (x, h)], fill=(36, 84, 86))
    for y in range(0, h, 6):
        d.line([(0, y), (w, y)], fill=(36, 84, 86))
    for x in range(30, w, 120):
        for y in range(25, h, 105):
            d.line([(x - 9, y), (x + 9, y)], fill=(70, 150, 140), width=2)
            d.line([(x, y - 9), (x, y + 9)], fill=(70, 150, 140), width=2)
    return img


def _halftone_curtain(w: int, h: int) -> Image.Image:
    """Curtain folds printed as a halftone: dots on a 45 degree grid, bigger where the fold is darker."""
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dark = 0.5 + 0.35 * np.sin(xx / 23.0) + 0.15 * np.sin(xx / 7.0)
    step = 7
    u, v = (xx + yy) / math.sqrt(2), (xx - yy) / math.sqrt(2)
    dist = np.hypot(u % step - step / 2, v % step - step / 2)
    return Image.fromarray(np.where(dist < dark * step * 0.62, 25, 255).astype(np.uint8)).convert("RGB")


def _blurred_planks(w: int, h: int) -> Image.Image:
    """Diagonal wooden planks with a motion blur (a background drawn in a hurry, as in many webtoons)."""
    rnd = np.random.default_rng(5)
    noise = np.array(Image.fromarray((rnd.normal(128, 40, (h, w))).clip(0, 255).astype(np.uint8))
                     .filter(ImageFilter.GaussianBlur(1.2)), np.float32) - 128
    streak = sum(np.roll(np.roll(noise, k, 0), -k, 1) for k in range(-20, 21)) / 41 * 9
    yy, xx = np.mgrid[0:h, 0:w]
    grey = np.clip(95 + streak * 0.6 - ((xx + yy) % 90 < 3) * 45, 0, 255)
    return Image.fromarray(np.stack([grey * 0.9, grey * 0.95, grey * 0.85], -1).astype(np.uint8))


def ai_samples() -> list[dict]:
    """
    Made-up backgrounds with lettering over them for the "what the AI add-on can do" pictures of the guide:
    {name, image (RGB), letters (bool array: the lettering's pixels), box (the area the guide redraws), tools}.
    "redraw" = the whole box (Redraw (AI)), "text_ai" = only the letters (Erase text (AI)).
    """
    w, h = 600, 260
    out = []

    def add(name, background, layer, box, tools):
        image = Image.alpha_composite(background.convert("RGBA"), layer).convert("RGB")
        out.append({"name": name, "image": image, "letters": np.array(layer.split()[3]) > 20, "box": box,
                    "tools": tools})

    wall = Image.new("RGB", (w, h))
    brick_wall(ImageDraw.Draw(wall), 0, 0, w, h, seed=4, top=False)
    add("ai_mur", wall, _letters((w, h), ["CRASH!"], _font("impact.ttf", 120), (255, 226, 60), 8, (20, 20, 20),
                                 angle=-8), (80, 40, 525, 225), ["redraw"])
    add("ai_deski", _blurred_planks(w, h),
        _letters((w, h), ["READ MORE AT", "NOWHERE-SCANS.NET"], _font("arialbd.ttf", 34), (255, 255, 255), 3,
                 (180, 40, 200), angle=20), (60, 30, 560, 235), ["redraw"])
    add("ai_ekran", _screen_grid(w, h),
        _letters((w, h), ["WARNING", "ACCESS DENIED"], _font("impact.ttf", 58), (240, 250, 250),
                 glow=(120, 240, 230)), (105, 50, 495, 215), ["text_ai"])
    add("ai_raster", _halftone_curtain(w, h),
        _letters((w, h), ["EP. 07", "THE LAST SIGNAL"], _font("impact.ttf", 60), (255, 255, 255), 6, (10, 10, 10)),
        (95, 45, 505, 220), ["redraw", "text_ai"])
    return out


def write_series(folder: str) -> str:
    """<folder>/Lighthouse/Chapter_1/001.png, 002.png -> the series folder (what "Select folder..." picks)."""
    series = os.path.join(folder, "Lighthouse")
    chapter = os.path.join(series, "Chapter_1")
    os.makedirs(chapter, exist_ok=True)
    page_one().save(os.path.join(chapter, "001.png"))
    page_two().save(os.path.join(chapter, "002.png"))
    return series


if __name__ == "__main__":
    import sys
    print(write_series(sys.argv[1] if len(sys.argv) > 1 else "."))
