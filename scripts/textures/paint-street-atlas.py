"""Paints the street dressing: wall ads, graffiti, posters, litter, lit windows.

    python3 -m pip install pillow numpy
    python3 scripts/textures/paint-street-atlas.py

Writes two atlases to app/public/textures/street-dressing/ and the place and
real-world size of every picture in them to app/src/environment/street-atlas.json.
The lettering is drawn from the strokes below, so no font is needed. The same
script always paints the same pictures.
"""

import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../.."))
OUT = os.path.join(ROOT, "app/public/textures/street-dressing")
INDEX = os.path.join(ROOT, "app/src/environment/street-atlas.json")
SS = 3  # supersampling while drawing
rng = np.random.default_rng(1947)

CREAM, SOOT, RED, BLUE = (226, 212, 178), (22, 21, 20), (150, 38, 28), (44, 74, 96)

# ---------------------------------------------------------------- lettering

# Strokes on a grid four wide and six high, y down.
O_SHAPE = [(1, 0), (3, 0), (4, 1), (4, 5), (3, 6), (1, 6), (0, 5), (0, 1), (1, 0)]
GLYPHS = {
    "A": [[(0, 6), (0, 1), (1, 0), (3, 0), (4, 1), (4, 6)], [(0, 3.5), (4, 3.5)]],
    "B": [[(0, 0), (3, 0), (4, .9), (4, 2), (3.1, 2.9), (0, 2.9)], [(3.1, 2.9), (4, 3.8), (4, 5.1), (3, 6), (0, 6), (0, 0)]],
    "C": [[(4, 1.7), (4, 1), (3, 0), (1, 0), (0, 1), (0, 5), (1, 6), (3, 6), (4, 5), (4, 4.3)]],
    "D": [[(0, 0), (2.8, 0), (4, 1.2), (4, 4.8), (2.8, 6), (0, 6), (0, 0)]],
    "E": [[(3.8, 0), (0, 0), (0, 6), (3.8, 6)], [(0, 3), (3, 3)]],
    "F": [[(3.8, 0), (0, 0), (0, 6)], [(0, 3), (3, 3)]],
    "G": [[(4, 1.7), (4, 1), (3, 0), (1, 0), (0, 1), (0, 5), (1, 6), (3, 6), (4, 5), (4, 3.3), (2.4, 3.3)]],
    "H": [[(0, 0), (0, 6)], [(4, 0), (4, 6)], [(0, 3), (4, 3)]],
    "I": [[(0, 0), (0, 6)]],
    "J": [[(3, 0), (3, 5), (2.2, 6), (1, 6), (0, 5), (0, 4.2)]],
    "K": [[(0, 0), (0, 6)], [(4, 0), (0, 3.6)], [(1.3, 2.5), (4, 6)]],
    "L": [[(0, 0), (0, 6), (3.6, 6)]],
    "M": [[(0, 6), (0, 0), (2.5, 3.6), (5, 0), (5, 6)]],
    "N": [[(0, 6), (0, 0), (4, 6), (4, 0)]],
    "O": [O_SHAPE],
    "P": [[(0, 6), (0, 0), (3, 0), (4, 1), (4, 2.5), (3, 3.4), (0, 3.4)]],
    "Q": [O_SHAPE, [(2.5, 4.4), (4.3, 6.4)]],
    "R": [[(0, 6), (0, 0), (3, 0), (4, 1), (4, 2.4), (3, 3.3), (0, 3.3)], [(2, 3.3), (4, 6)]],
    "S": [[(4, 1.5), (4, 1), (3, 0), (1, 0), (0, 1), (0, 2), (1, 2.9), (3, 3.1), (4, 4), (4, 5), (3, 6), (1, 6), (0, 5), (0, 4.5)]],
    "T": [[(0, 0), (4, 0)], [(2, 0), (2, 6)]],
    "U": [[(0, 0), (0, 5), (1, 6), (3, 6), (4, 5), (4, 0)]],
    "V": [[(0, 0), (2, 6), (4, 0)]],
    "W": [[(0, 0), (1.3, 6), (2.7, 1.8), (4.1, 6), (5.4, 0)]],
    "X": [[(0, 0), (4, 6)], [(4, 0), (0, 6)]],
    "Y": [[(0, 0), (2, 3.2), (4, 0)], [(2, 3.2), (2, 6)]],
    "Z": [[(0, 0), (4, 0), (0, 6), (4, 6)]],
    "0": [O_SHAPE],
    "1": [[(0, 1.2), (1.4, 0), (1.4, 6)]],
    "2": [[(0, 1.4), (0, 1), (1, 0), (3, 0), (4, 1), (4, 2.2), (0, 6), (4, 6)]],
    "3": [[(0, 0), (4, 0), (2, 2.6), (3, 2.6), (4, 3.6), (4, 5), (3, 6), (1, 6), (0, 5)]],
    "4": [[(3, 6), (3, 0), (0, 4.2), (4, 4.2)]],
    "5": [[(3.8, 0), (0, 0), (0, 2.6), (3, 2.6), (4, 3.6), (4, 5), (3, 6), (1, 6), (0, 5)]],
    "7": [[(0, 0), (4, 0), (1.4, 6)]],
    "9": [[(4, 2.8), (1, 2.8), (0, 2), (0, 1), (1, 0), (3, 0), (4, 1), (4, 5), (3, 6), (1, 6), (0, 5.2)]],
    "$": [[(4, 1.5), (4, 1), (3, .4), (1, .4), (0, 1), (0, 2), (1, 2.9), (3, 3.1), (4, 4), (4, 5), (3, 5.6), (1, 5.6), (0, 5), (0, 4.5)], [(2, -.5), (2, 6.5)]],
    "&": [[(4, 6), (.6, 1.8), (.6, .8), (1.3, 0), (2.4, 0), (3, .8), (3, 1.6), (0, 4), (0, 5.2), (.9, 6), (2.6, 6), (4, 4)]],
    ".": [[(0, 5.9), (0, 6)]],
    "-": [[(0, 3), (2, 3)]],
}


def text_width(text, weight):
    width = 0
    for char in text:
        width += 1.6 if char == " " else max(p[0] for line in GLYPHS[char] for p in line) + weight + .75
    return width - .75


def draw_text(draw, text, box, weight=1.0, fill=255, hand=0.0, slant=0.0):
    """Fits a line of text into `box` (pixels). `hand` > 0 wobbles it like a spray can."""
    x0, y0, x1, y1 = box
    sy = (y1 - y0) / (6 + weight)
    sx = (x1 - x0) / (text_width(text, weight) + slant * 6)
    x = x0
    for char in text:
        if char == " ":
            x += 1.6 * sx
            continue
        advance = max(p[0] for line in GLYPHS[char] for p in line) + weight + .75
        lift, grow = (rng.normal(0, hand), 1 + rng.normal(0, hand * .5)) if hand else (0, 1)
        for line in GLYPHS[char]:
            points = [((px * grow + weight / 2 + slant * (6 - py)) * sx + x + rng.normal(0, hand) * sx * .5,
                       (py * grow + weight / 2 + lift) * sy + y0 + rng.normal(0, hand) * sy * .5) for px, py in line]
            thick_line(draw, points, weight * min(sx, sy) if hand else (weight * sx, weight * sy), fill, round_=bool(hand))
        x += advance * sx


def thick_line(draw, points, width, fill, round_=False):
    if round_:
        r = width / 2
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            steps = max(2, int(math.hypot(bx - ax, by - ay) / max(1, r * .4)))
            for i in range(steps + 1):
                t = i / steps
                cx, cy = ax + (bx - ax) * t, ay + (by - ay) * t
                draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=fill)
        return
    hx, hy = width[0] / 2, width[1] / 2
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        # The hull of a square nib dragged along the stroke: crisp sign-painter's corners.
        corners = [(ax + sx * hx, ay + sy * hy) for sx in (-1, 1) for sy in (-1, 1)]
        corners += [(bx + sx * hx, by + sy * hy) for sx in (-1, 1) for sy in (-1, 1)]
        draw.polygon(hull(corners), fill=fill)


def hull(points):
    points = sorted(set(points))
    def half(items):
        chain = []
        for p in items:
            while len(chain) > 1 and ((chain[-1][0] - chain[-2][0]) * (p[1] - chain[-2][1])
                                      - (chain[-1][1] - chain[-2][1]) * (p[0] - chain[-2][0])) <= 0:
                chain.pop()
            chain.append(p)
        return chain[:-1]
    return half(points) + half(points[::-1]) if len(points) > 2 else points


# ------------------------------------------------------------------- helpers

def noise(w, h, cell, octaves=4, stretch=(1, 1)):
    """Smooth 0..1 noise with features about `cell` pixels across."""
    total, weight = np.zeros((h, w)), 0
    for octave in range(octaves):
        size = cell / 2 ** octave
        gw, gh = max(2, int(w / size / stretch[0]) + 2), max(2, int(h / size / stretch[1]) + 2)
        grid = Image.fromarray((rng.random((gh, gw)) * 255).astype(np.uint8))
        layer = np.asarray(grid.resize((w, h), Image.BICUBIC)).astype(float) / 255
        total += layer * .5 ** octave
        weight += .5 ** octave
    return total / weight


def step(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def mask(w, h, paint):
    image = Image.new("L", (w * SS, h * SS), 0)
    paint(ImageDraw.Draw(image), w * SS, h * SS)
    return np.asarray(image.resize((w, h), Image.LANCZOS)).astype(float) / 255


def rgba(color, alpha):
    h, w = alpha.shape
    color = np.asarray(color, float)
    out = np.empty((h, w, 4))
    out[..., :3] = color if color.ndim == 3 else color[None, None, :]
    out[..., 3] = np.clip(alpha, 0, 1) * 255
    return np.clip(out, 0, 255)


def over(base, color, alpha):
    """Paints `color` over an RGB image."""
    alpha = np.clip(alpha, 0, 1)[..., None]
    return base * (1 - alpha) + np.asarray(color, float) * alpha


def worn(alpha, w, h, amount=.5):
    """Old paint: flaked in patches, thinned by rain running down it."""
    flakes = step(.33 + .16 * amount, .25 + .16 * amount, noise(w, h, 26, 5) * .7 + noise(w, h, 7, 3) * .3)
    runs = step(.62, .35, noise(w, h, 16, 3, (1, 9)))
    return alpha * (1 - .8 * flakes) * (1 - .5 * amount * (1 - runs)) * (.72 + .28 * noise(w, h, 5, 2))


# --------------------------------------------------------------- wall paint

def painted(lines, colour=CREAM, wear=.5, frame=False, ground=None):
    """Lettering painted on a wall. `lines`: (text, left, top, right, bottom, weight) in 0..1."""
    def paint(w, h):
        def letters(draw, W, H):
            if frame:
                for inset, width in ((.012, .012), (.034, .004)):
                    x, y, t = inset * W, inset * W, width * W
                    draw.rectangle((x, y, W - x, H - y), outline=255, width=max(1, int(t)))
            for text, x0, y0, x1, y1, weight in lines:
                draw_text(draw, text, (x0 * W, y0 * H, x1 * W, y1 * H), weight)
        alpha = mask(w, h, letters)
        if ground is None:
            return rgba(colour, worn(alpha, w, h, wear) * .92)
        field = worn(np.ones((h, w)), w, h, wear) * .8
        return rgba(over(np.ones((h, w, 3)) * np.asarray(ground, float), colour, alpha), field)
    return paint


def sprayed(lines, colour, crown=False):
    def paint(w, h):
        def letters(draw, W, H):
            for text, x0, y0, x1, y1, weight in lines:
                draw_text(draw, text, (x0 * W, y0 * H, x1 * W, y1 * H), weight, hand=.16, slant=.12)
            if crown:
                points = [(.36, .27), (.33, .05), (.43, .16), (.5, .02), (.57, .16), (.67, .05), (.64, .27), (.36, .27)]
                thick_line(draw, [(x * W, y * H) for x, y in points], .022 * W, 255, True)
            for _ in range(11):  # drips
                text, x0, y0, x1, y1, weight = lines[rng.integers(len(lines))]
                x, y = rng.uniform(x0, x1) * W, rng.uniform((y0 + y1) / 2, y1) * H
                thick_line(draw, [(x, y), (x + rng.normal(0, 2), y + rng.uniform(.05, .16) * H)], .0045 * W, 200, True)
        sharp = mask(w, h, letters)
        haze = np.asarray(Image.fromarray((sharp * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(w * .008))).astype(float) / 255
        speck = (noise(w, h, 2, 1) > .8) * step(.02, .5, haze) * .35
        return rgba(colour, np.maximum(np.maximum(sharp * .9, haze * .4), speck))
    return paint


def runs(colour, strength):
    """Something leaking down a wall from a point near the top."""
    def paint(w, h):
        y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
        alpha = np.zeros((h, w))
        for _ in range(14):
            centre, width, length = rng.normal(.5, .13), rng.uniform(.02, .07), rng.uniform(.35, .98)
            wobble = (noise(w, h, 60, 2) - .5) * .06
            alpha += np.exp(-((x + wobble - centre) / (width * (.6 + y))) ** 2) * step(length, length * .3, y) * rng.uniform(.3, .7)
        alpha *= step(0, .03, y) * (.55 + .45 * noise(w, h, 9, 3))
        return rgba(colour, np.clip(alpha, 0, 1) * strength)
    return paint


# ------------------------------------------------------------------- posters

def poster(paper, art):
    def paint(w, h):
        base = np.ones((h, w, 3)) * np.asarray(paper, float)
        for colour, shape in art:
            base = over(base, colour, mask(w, h, shape))
        base *= (.72 + .4 * noise(w, h, 40, 4))[..., None]  # damp, uneven paper
        crease = np.abs(noise(w, h, 50, 2) - .5) < .012
        base = over(base, (235, 226, 200), crease * .35)
        y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
        edge = np.minimum(np.minimum(x, 1 - x) * w, np.minimum(y, 1 - y) * h)
        torn = step(1, 3, edge - noise(w, h, 22, 4) ** 3 * 26)
        corner = np.hypot(x - rng.integers(2), (y - rng.integers(2)) * h / w)
        torn *= step(.12, .16, corner - (noise(w, h, 14, 3) - .5) * .2)
        return rgba(base, torn)
    return paint


def words(*lines):
    return lambda d, W, H: [draw_text(d, t, (x0 * W, y0 * H, x1 * W, y1 * H), wt) for t, x0, y0, x1, y1, wt in lines]


def bust(hat, cx=.5, cy=.5, size=1.0):
    def shape(d, W, H):
        def e(x, y, rx, ry):
            d.ellipse(((cx + (x - rx) * size) * W, cy * H + (y - ry) * size * W, (cx + (x + rx) * size) * W, cy * H + (y + ry) * size * W), fill=255)
        e(0, 0, .125, .165)
        d.polygon([((cx + x * size) * W, cy * H + y * size * W) for x, y in [(-.07, .1), (.07, .1), (.1, .2), (.33, .28), (.37, .46), (-.37, .46), (-.33, .28), (-.1, .2)]], fill=255)
        if hat:
            e(0, -.09, .26, .035)
            d.polygon([((cx + x * size) * W, cy * H + y * size * W) for x, y in [(-.14, -.09), (-.12, -.25), (0, -.22), (.12, -.25), (.14, -.09)]], fill=255)
    return shape


def shapes(*items):
    def shape(d, W, H):
        for kind, *values in items:
            box = [v * (W if i % 2 == 0 else H) for i, v in enumerate(values)]
            getattr(d, kind)(box, fill=255) if kind != "polygon" else d.polygon(list(zip(box[::2], box[1::2])), fill=255)
    return shape


POSTERS = {
    "poster-mayor": poster((206, 190, 150), [(BLUE, shapes(("rectangle", 0, 0, 1, .2), ("rectangle", 0, .78, 1, 1))), ((40, 38, 36), bust(False, .5, .47, .95)), (CREAM, words(("MORETTI", .08, .05, .92, .155, 1.1), ("FOR MAYOR", .1, .83, .9, .94, 1)))]),
    "poster-fight": poster((196, 172, 120), [(RED, shapes(("rectangle", 0, .3, 1, .7))), (SOOT, bust(False, .27, .47, .55)), (SOOT, bust(False, .73, .47, .55)), (SOOT, words(("FIGHT", .1, .05, .9, .27, 1.2), ("FRI 9 PM", .12, .75, .88, .85, 1), ("PIER 7 HALL", .16, .89, .84, .95, .9)))]),
    "poster-wanted": poster((190, 172, 132), [(SOOT, words(("WANTED", .08, .05, .92, .2, 1.2), ("$5000", .2, .82, .8, .95, 1.1))), ((92, 80, 62), shapes(("rectangle", .16, .25, .84, .77))), (SOOT, bust(True, .5, .55, .8))]),
    "poster-jazz": poster((28, 52, 66), [((196, 140, 48), shapes(("ellipse", .22, .24, .78, .64))), (SOOT, shapes(("polygon", .3, .72, .34, .4, .42, .36, .46, .7, .62, .74, .74, .56, .8, .6, .66, .82, .4, .82))), (CREAM, words(("BLUE ROOM", .08, .06, .92, .18, 1), ("JAZZ", .14, .84, .6, .95, 1.2)))]),
    "poster-film": poster((168, 44, 30), [((226, 178, 92), shapes(("ellipse", .3, .16, .95, .6))), (SOOT, bust(True, .42, .55, 1.05)), (SOOT, shapes(("rectangle", 0, .78, 1, 1))), (CREAM, words(("LAST TRAIN", .08, .82, .92, .93, 1.1)))]),
    "poster-missing": poster((212, 206, 186), [(SOOT, words(("MISSING", .1, .06, .9, .18, 1.1), ("CALL 555 0142", .14, .87, .86, .94, .9))), ((120, 116, 104), shapes(("rectangle", .2, .24, .8, .7))), ((44, 42, 40), bust(False, .5, .46, .7)), ((110, 104, 92), shapes(("rectangle", .16, .75, .84, .77), ("rectangle", .16, .8, .7, .82)))]),
}


# -------------------------------------------------------------------- ground

def manhole(w, h):
    y, x = (np.mgrid[0:h, 0:w] + .5) / np.array([h, w])[:, None, None] * 2 - 1
    r = np.hypot(x, y)
    tread = np.maximum(np.abs(((x + y) * 4.2) % 1 - .5), np.abs(((x - y) * 4.2) % 1 - .5))
    tone = 58 + 46 * step(.36, .44, tread) * (r < .7) + 60 * step(.05, .0, np.abs(r - .76)) - 46 * step(.05, .015, np.abs(r - .84))
    tone += 34 * step(.06, .0, np.abs(r - .93)) + 26 * (noise(w, h, 12, 3) - .5)
    tone = np.where(np.hypot(np.abs(x) - .5, y) < .07, 14, tone)
    return rgba(np.stack([tone * 1.04, tone, tone * .92], -1), step(.985, .955, r))


def drain(w, h):
    y, x = (np.mgrid[0:h, 0:w] + .5) / np.array([h, w])[:, None, None]
    bars = np.abs((x * 9) % 1 - .5) < .24
    inside = (x > .06) & (x < .94) & (y > .1) & (y < .9)
    tone = np.where(inside & bars & (np.abs(y - .5) > .03), 5, 84) + 24 * (noise(w, h, 10, 3) - .5)
    return rgba(np.stack([tone, tone * .97, tone * .9], -1), np.ones((h, w)))


def crossing(w, h):
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    edge = np.minimum(np.minimum(x, 1 - x) * w, np.minimum(y, 1 - y) * h)
    alpha = step(0, 5, edge - noise(w, h, 12, 3) * 6)
    # Tyres wear it through to the stones, most of all across the middle.
    alpha *= .3 + .7 * step(.36, .5, noise(w, h, 9, 3) * .6 + noise(w, h, 46, 3) * .4 + .1 * np.abs(y - .5))
    return rgba(np.asarray((178, 172, 156)) * (.75 + .4 * noise(w, h, 30, 3))[..., None], alpha * .85)


def blot(colour, size, rough, strength):
    def paint(w, h):
        y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None] * 2 - 1
        r = np.hypot(x, y) + (noise(w, h, w * .3, 5) - .5) * rough
        return rgba(colour, step(size, size * .35, r) * strength * step(1, .8, np.hypot(x, y)))
    return paint


def patch(w, h):
    """A square of newer asphalt with a tarred edge."""
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    edge = np.minimum(np.minimum(x, 1 - x) * w, np.minimum(y, 1 - y) * h) - noise(w, h, 40, 3) * 12
    inside = step(0, 4, edge)
    tone = 48 + 30 * noise(w, h, 4, 2)
    tone = tone * (1 - .75 * step(16, 6, edge))
    return rgba(np.repeat(tone[..., None], 3, -1), inside * .8)


def tar(w, h):
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    alpha = np.zeros((h, w))
    for centre, sway in ((.35, .5), (.68, .35)):
        path = centre + (noise(w, 1, 90, 4)[0] - .5) * sway
        alpha = np.maximum(alpha, step(.055, .035, np.abs(y - path[None, :])) * step(0, .06, x) * step(1, .9, x))
    return rgba((9, 9, 10), alpha * .9)


def scorch(w, h):
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None] * 2 - 1
    r, turn = np.hypot(x, y), np.arctan2(y, x)
    rays = np.interp(turn, np.linspace(-math.pi, math.pi, 90), rng.random(90), period=2 * math.pi)
    alpha = step(.62 + .36 * rays, .12, r + (noise(w, h, 26, 4) - .5) * .25) * step(1, .86, r)
    return rgba((5, 4, 4), alpha)


def litter(kinds, count, spread=.42):
    """Flat rubbish: paper, tins, butts, banknotes or leaves, each with a soft shadow."""
    def paint(w, h):
        canvas = Image.new("RGBA", (w * SS, h * SS), (0, 0, 0, 0))
        W = w * SS
        for _ in range(count):
            kind = kinds[rng.integers(len(kinds))]
            px, py = np.clip(rng.normal(.5, spread * .5, 2), .07, .93) * W
            s = W * {"paper": .05, "page": .085, "butt": .012, "tin": .028, "note": .034, "leaf": .02, "glass": .012}[kind] * rng.uniform(.7, 1.3)
            turn = rng.uniform(0, 2 * math.pi)
            outline = {"paper": [(-1, -.7), (.2, -.9), (1, -.5), (.8, .6), (-.1, .8), (-.9, .5)], "page": [(-1, -.72), (1, -.7), (1.02, .7), (-.98, .74)],
                       "butt": [(-1.6, -.4), (1.6, -.4), (1.6, .4), (-1.6, .4)], "tin": [(-1, -.55), (1, -.55), (1, .55), (-1, .55)],
                       "note": [(-1, -.45), (1, -.45), (1, .45), (-1, .45)], "leaf": [(-1, 0), (-.3, -.6), (.7, -.4), (1, 0), (.6, .5), (-.4, .6)],
                       "glass": [(-1, -.6), (.8, -.8), (.4, .9)]}[kind]
            colour = {"paper": (176, 166, 140), "page": (164, 156, 134), "butt": (184, 168, 128), "tin": (120, 116, 108), "note": (104, 122, 88),
                      "leaf": (88, 58, 26), "glass": (92, 116, 104)}[kind]
            shade = rng.uniform(.55, 1.05)
            colour = tuple(int(c * shade) for c in colour)
            if kind in ("paper", "leaf", "glass"):  # crumpled: no two alike
                outline = [(x * rng.uniform(.6, 1.15), y * rng.uniform(.6, 1.15)) for x, y in outline]
            place = lambda pts, dx=0, dy=0: [(px + dx + (x * math.cos(turn) - y * math.sin(turn)) * s, py + dy + (x * math.sin(turn) + y * math.cos(turn)) * s) for x, y in pts]
            draw = ImageDraw.Draw(canvas)
            draw.polygon(place(outline, s * .1 + 2, s * .1 + 2), fill=(4, 4, 4, 210))
            draw.polygon(place(outline), fill=(*colour, 255))
            dark = tuple(int(c * .55) for c in colour)
            if kind == "page":
                draw.line(place([(0, -.7), (0, .7)]), fill=(*dark, 255), width=3)
                for i in range(6):
                    for a, b in ((-.88, -.12), (.12, .88)):
                        draw.line(place([(a, -.5 + i * .2), (b, -.5 + i * .2)]), fill=(*dark, 255), width=3)
            elif kind == "paper":
                draw.line(place([(-.7, -.4), (.1, .1), (.6, -.2)]), fill=(*dark, 255), width=4)
            elif kind == "note":
                draw.ellipse([*map(min, *place([(-.3, -.3), (.3, .3)])), *map(max, *place([(-.3, -.3), (.3, .3)]))], fill=(*dark, 255))
            elif kind == "tin":
                draw.line(place([(-.5, -.5), (-.5, .5)]), fill=(150, 40, 30, 255), width=int(s * .3))
        return np.asarray(canvas.resize((w, h), Image.LANCZOS)).astype(float)
    return paint


def newspaper(w, h):
    base = np.ones((h, w, 3)) * np.asarray((172, 164, 142), float)
    def ink(draw, W, H):
        draw_text(draw, "RIVERTON POST", (.06 * W, .06 * H, .94 * W, .2 * H), 1.1)
        draw.rectangle((.56 * W, .3 * H, .92 * W, .62 * H), fill=170)
        for column in range(2):
            for row in range(9 if column == 0 else 4):
                y = (.3 if column == 0 else .68) + row * .065
                draw.rectangle(((.07 + column * .49) * W, y * H, (.5 + column * .42) * W, (y + .025) * H), fill=170)
        draw.rectangle((.525 * W, .25 * H, .533 * W, .95 * H), fill=120)
    base = over(base, (34, 32, 30), mask(w, h, ink) * .85) * (.7 + .45 * noise(w, h, 40, 4))[..., None]
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    edge = np.minimum(np.minimum(x, 1 - x) * w, np.minimum(y, 1 - y) * h) - noise(w, h, 18, 3) * 5
    return rgba(base, step(0, 2, edge))


def cardboard(w, h):
    base = np.ones((h, w, 3)) * np.asarray((122, 92, 58), float) * (.6 + .55 * noise(w, h, 60, 4))[..., None]
    lines = mask(w, h, shapes(("rectangle", .32, 0, .33, 1), ("rectangle", .7, 0, .71, 1), ("rectangle", 0, .24, 1, .255)))
    base = over(base, (50, 36, 22), lines * .8)
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    edge = np.minimum(np.minimum(x, 1 - x) * w, np.minimum(y, 1 - y) * h) - noise(w, h, 16, 3) * 9
    flaps = 1 - mask(w, h, shapes(("rectangle", .31, 0, .34, .2), ("rectangle", .69, 0, .72, .2)))
    return rgba(base, step(0, 2, edge) * flaps)


# ------------------------------------------------------------- lit windows

RAMP = np.array([(0, 0, 0), (30, 13, 6), (92, 44, 17), (176, 92, 36), (232, 146, 66), (255, 200, 122), (255, 232, 180)], float)


def warm(level):
    level = np.clip(level, 0, 1) * (len(RAMP) - 1)
    low = np.minimum(level.astype(int), len(RAMP) - 2)
    return RAMP[low] + (RAMP[low + 1] - RAMP[low]) * (level - low)[..., None]


def room(w, h, lamp=(.5, .45), reach=.7, low=.3, high=.8):
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    return low + (high - low) * np.exp(-(((x - lamp[0]) ** 2 + ((y - lamp[1]) * h / w) ** 2) / (reach * .5) ** 2)), x, y


def folds(x, y, count):
    phase = np.cumsum(rng.uniform(.5, 1.5, 400))
    bend = np.interp(x * count + .12 * np.sin(y * 5), np.arange(400), phase)
    return .5 + .5 * np.sin(bend * math.pi * 1.1)


def blur(field, radius):
    return np.asarray(Image.fromarray((np.clip(field, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius))).astype(float) / 255


def with_bars(level, w, h, columns, rows):
    """Glazing bars and a grubby edge."""
    y, x = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    bars = np.zeros((h, w))
    for i in range(1, columns):
        bars = np.maximum(bars, step(4, 2.4, np.abs(x - i / columns) * w))
    for i in range(1, rows):
        bars = np.maximum(bars, step(4, 2.4, np.abs(y - i / rows) * h))
    edge = np.minimum(np.minimum(x, 1 - x) * w, np.minimum(y, 1 - y) * h)
    level = level * (.5 + .5 * step(0, 34, edge)) * (.8 + .3 * noise(w, h, 60, 4))
    return warm(level * (1 - .93 * np.maximum(bars, step(5, 2, edge))))


def window_curtains(w, h):
    level, x, y = room(w, h, (.5, .7), .9, .3, .62)
    return with_bars(level * (.62 + .5 * folds(x, y, 9)), w, h, 2, 3)


def window_parted(w, h):
    level, x, y = room(w, h, (.62, .55), .7, .4, .95)
    lamp = mask(w, h, shapes(("polygon", .52, .62, .57, .48, .69, .48, .74, .62)))
    stand = mask(w, h, shapes(("rectangle", .615, .62, .645, .86), ("rectangle", .5, .84, .78, 1)))
    level = np.maximum(level, lamp) * (1 - .8 * stand)
    drape = np.maximum(step(.30, .25, x + .1 * np.sin(y * 3)), step(.80, .85, x - .06 * np.sin(y * 3)))
    level = level * (1 - drape) + drape * (.16 + .26 * folds(x, y, 14))
    return with_bars(level, w, h, 2, 3)


def window_blinds(w, h):
    level, x, y = room(w, h, (.4, .5), .9, .42, .85)
    slats = np.abs((y * 19 + .05 * np.sin(x * 9)) % 1 - .5) * 2
    level *= .2 + .8 * step(.25, .75, slats)
    level = np.where(y > .86 + .06 * x, room(w, h, (.4, .8), .8, .5, .9)[0], level)
    return with_bars(level, w, h, 2, 1)


def window_shade(w, h):
    level, x, y = room(w, h, (.35, .8), .7, .45, 1)
    level *= 1 - .85 * mask(w, h, shapes(("polygon", .62, 1, .6, .86, .8, .86, .78, 1), ("ellipse", .55, .68, .7, .84), ("ellipse", .68, .64, .86, .82), ("ellipse", .62, .6, .76, .78)))
    shade = step(.58, .575, y)
    level = level * (1 - shade) + shade * (.42 + .16 * y) * (.9 + .2 * noise(w, h, 80, 2))
    level *= 1 - .7 * step(.012, .004, np.abs(y - .578))
    return with_bars(level, w, h, 2, 2)


def window_figure(w, h):
    level, x, y = room(w, h, (.55, .45), .9, .36, .82)
    level *= .8 + .22 * folds(x, y, 11)
    level *= 1 - .86 * blur(mask(w, h, bust(True, .5, .5, 1.05)), 3) * step(0, .1, y)
    body = blur(mask(w, h, shapes(("polygon", .11, 1, .11, .84, .89, .84, .89, 1))), 3)
    return with_bars(level * (1 - .86 * body), w, h, 1, 2)


def window_shelves(w, h):
    level, x, y = room(w, h, (.5, .12), .9, .3, .9)
    items = [("rectangle", .08, .46, .92, .475), ("rectangle", .08, .74, .92, .755), ("rectangle", .485, 0, .5, .07)]
    for base in (.46, .74):
        at = .12
        while at < .86:
            width, height = rng.uniform(.04, .09), rng.uniform(.08, .19)
            items.append(("rectangle", at, base - height, at + width, base))
            items.append(("rectangle", at + width * .3, base - height - .04, at + width * .7, base))
            at += width + rng.uniform(.01, .06)
    level *= 1 - .82 * mask(w, h, shapes(*items))
    return with_bars(np.maximum(level, blur(mask(w, h, shapes(("ellipse", .45, .06, .54, .13))), 2)), w, h, 2, 3)


def window_dim(w, h):
    level, x, y = room(w, h, (.7, .7), .5, .1, .42)
    door = mask(w, h, shapes(("rectangle", .56, .3, .84, 1)))
    return with_bars(level * .8 + door * .24, w, h, 2, 3)


def window_nearly_dark(w, h):
    level, x, y = room(w, h, (.3, .9), .6, .05, .24)
    return with_bars(level * (.6 + .5 * folds(x, y, 8)), w, h, 2, 2)


def skylight(w, h):
    """Wired factory glass with work going on somewhere below."""
    level, x, y = room(w, h, (.35, 1), .6, .16, .62)
    return with_bars(level * (.7 + .5 * noise(w, h, 90, 3)), w, h, 7, 2)


def display_bank(w, h):
    level, x, y = room(w, h, (.5, .35), .8, .34, .86)
    level *= 1 - .8 * mask(w, h, lambda d, W, H: (bust(True, .27, .5, .36)(d, W, H), bust(False, .74, .5, .34)(d, W, H)))
    level *= 1 - .75 * mask(w, h, shapes(("rectangle", 0, .72, 1, 1)))
    level = np.maximum(level, .95 * blur(mask(w, h, shapes(("polygon", .46, .56, .49, .48, .57, .48, .6, .56))), 1.5))
    level = np.where(y < .26, level * (.3 + .7 * step(.3, .7, np.abs((y * 34) % 1 - .5) * 2)), level)
    return with_bars(level, w, h, 1, 1)


def display_pawn(w, h):
    level, x, y = room(w, h, (.5, .1), .95, .36, .95)
    items = [("rectangle", 0, .36, 1, .375), ("rectangle", 0, .68, 1, .695),
             ("ellipse", .06, .16, .15, .34), ("rectangle", .2, .22, .33, .36), ("ellipse", .4, .18, .5, .36), ("rectangle", .44, .1, .46, .2),
             ("polygon", .56, .36, .6, .14, .66, .14, .7, .36), ("rectangle", .76, .2, .92, .36),
             ("rectangle", .05, .5, .2, .68), ("ellipse", .27, .52, .4, .69), ("rectangle", .31, .4, .345, .56), ("rectangle", .47, .56, .62, .68),
             ("polygon", .68, .68, .71, .46, .77, .46, .8, .68), ("ellipse", .84, .52, .95, .68), ("rectangle", 0, .92, 1, 1)]
    level *= 1 - .84 * mask(w, h, shapes(*items))
    level = np.maximum(level, .9 * mask(w, h, lambda d, W, H: draw_text(d, "LOANS", (.3 * W, .75 * H, .7 * W, .88 * H), 1)))
    glints = (rng.random((h, w)) > .9985) & (y > .36)
    return with_bars(np.maximum(level, blur(glints * 1.0, 1) * 4), w, h, 1, 1)


def neon(lines, colour, upright=False):
    """Glass tube lettering on a dark sign box."""
    def paint(w, h):
        def tubes(draw, W, H):
            if upright:
                for i, char in enumerate(lines[0][0]):
                    size = .9 / len(lines[0][0])
                    draw_text(draw, char, (.24 * W, (.05 + i * size + .012) * H, .76 * W, (.05 + (i + 1) * size - .012) * H), .75)
            else:
                words(*lines)(draw, W, H)
        tube = mask(w, h, tubes)
        core = blur(tube, 1.1)
        glow = blur(tube, 9) * .8 + blur(tube, 26) * .7
        colour_ = np.asarray(colour, float)
        base = np.ones((h, w, 3)) * np.asarray((10, 9, 9), float)
        base = base + glow[..., None] * colour_ * .55
        base = over(base, colour_ * .72 + 255 * .28, core)
        y, x = np.mgrid[0:h, 0:w]
        edge = np.minimum(np.minimum(x, w - 1 - x), np.minimum(y, h - 1 - y))
        return np.clip(base * step(1, 5, edge)[..., None], 0, 255)
    return paint


# ------------------------------------------------------------------- layout

# name: (metres wide, metres high, pixels per metre, painter)
STREET = {
    "ad-trust": (6.4, 2.7, 112, painted([("RIVERTON CAPITAL", .06, .1, .94, .25, 1.0), ("TRUST BUILDS", .06, .33, .94, .60, 1.35), ("WEALTH", .22, .67, .78, .91, 1.35)], frame=True, wear=.45)),
    "ad-safe": (6.6, 4.6, 104, painted([("SAFE PEOPLE", .07, .09, .93, .30, 1.35), ("STRONGER", .07, .36, .93, .57, 1.35), ("CITIES", .23, .63, .77, .82, 1.35), ("RIVERTON SAVINGS & LOAN", .1, .88, .9, .94, .95)], frame=True, wear=.55)),
    "ad-logistics": (9.6, 1.7, 100, painted([("RIVERSIDE LOGISTICS", .02, .06, .98, .66, 1.3), ("DOCKS 1 - 5     NO WAITING", .2, .78, .8, .94, 1)], wear=.4)),
    "ad-harbor": (5.2, 1.0, 110, painted([("HARBOR OFFICE", .03, .1, .97, .9, 1.25)], wear=.35)),
    "ad-smoke": (5.4, 2.4, 110, painted([("SMOKE", .06, .1, .62, .4, 1.3), ("LUCKY 9", .06, .48, .94, .9, 1.4)], (222, 196, 130), .6, True, (92, 26, 20))),
    "tag-cash": (4.4, 2.3, 120, sprayed([("CASH RULES", .05, .34, .95, .62, .8), ("EVERYTHING", .1, .69, .92, .93, .8)], (214, 206, 180), True)),
    "tag-cops": (4.2, 1.7, 120, sprayed([("NO COPS", .05, .06, .86, .46, .8), ("NO MASTERS", .1, .55, .95, .92, .8)], (170, 40, 30))),
    "tag-kings": (1.9, 1.0, 130, sprayed([("RAZOR", .05, .1, .95, .82, .75)], (62, 116, 132))),
    "tag-loves": (1.8, 1.0, 130, sprayed([("47TH ST", .05, .14, .95, .8, .75)], (206, 198, 172))),
    "stencil-keepout": (1.9, .62, 140, painted([("KEEP OUT", .03, .1, .97, .9, 1.3)], (176, 44, 32), .4)),
    "stencil-parking": (1.8, 1.0, 140, painted([("NO", .3, .05, .7, .44, 1.3), ("PARKING", .03, .54, .97, .93, 1.3)], CREAM, .4)),
    "stencil-dock": (1.5, 1.3, 130, painted([("3", .3, .05, .7, .95, 1.5)], (206, 160, 60), .4)),
    "run-rust": (1.1, 2.4, 110, runs((74, 34, 14), .85)),
    "run-damp": (1.8, 3.0, 90, runs((20, 19, 17), .8)),
    "run-lime": (1.3, 2.2, 100, runs((176, 170, 150), .4)),
    **{name: (.72, 1.04, 190, paint) for name, paint in POSTERS.items()},
    "manhole": (1.0, 1.0, 190, manhole),
    "drain": (.95, .55, 190, drain),
    "crossing": (.6, 3.2, 120, crossing),
    "oil": (1.9, 1.9, 90, blot((7, 7, 8), .8, 1.1, .85)),
    "patch": (2.8, 1.9, 100, patch),
    "tar": (3.4, 1.5, 90, tar),
    "scorch": (3.4, 3.4, 76, scorch),
    "litter-paper": (2.2, 2.2, 150, litter(["paper", "page", "butt", "butt", "glass", "tin"], 26)),
    "litter-street": (2.2, 2.2, 150, litter(["butt", "butt", "tin", "paper", "glass", "glass"], 30)),
    "litter-notes": (1.8, 1.8, 170, litter(["note", "note", "note", "paper"], 18)),
    "litter-leaves": (2.4, 2.4, 140, litter(["leaf"], 90, .5)),
    "newspaper": (.62, .46, 240, newspaper),
    "cardboard": (1.15, .85, 160, cardboard),
}
WINDOWS = {
    "window-curtains": (256, 340, window_curtains), "window-parted": (256, 340, window_parted), "window-blinds": (256, 340, window_blinds),
    "window-shade": (256, 340, window_shade), "window-figure": (256, 340, window_figure), "window-shelves": (256, 340, window_shelves),
    "window-dim": (256, 340, window_dim), "window-dark": (256, 340, window_nearly_dark),
    "skylight": (560, 90, skylight), "display-bank": (400, 380, display_bank), "display-pawn": (400, 380, display_pawn),
    "neon-bar": (150, 380, neon([("BAR", 0, 0, 0, 0, 1)], (255, 44, 24), True)),
    "neon-hotel": (150, 540, neon([("HOTEL", 0, 0, 0, 0, 1)], (255, 120, 40), True)),
    "neon-guns": (560, 180, neon([("CASH FOR GUNS", .06, .16, .94, .5, .8), ("GOLD - WATCHES - TOOLS", .06, .66, .94, .84, .8)], (255, 60, 28))),
    "neon-market": (560, 110, neon([("47TH ST MARKET", .06, .2, .94, .8, .75)], (255, 176, 84))),
}


def pack(sizes, width, gap):
    """Shelf packing, tallest first. Returns the places and the height used."""
    places, x, y, shelf = {}, gap, gap, 0
    for name, (w, h) in sorted(sizes.items(), key=lambda item: (-item[1][1], item[0])):
        if x + w + gap > width:
            x, y, shelf = gap, y + shelf + gap, 0
        places[name] = (x, y)
        x, shelf = x + w + gap, max(shelf, h)
    return places, y + shelf + gap


def bleed(pixels):
    """Spreads colour into the transparent parts, so shrunken copies keep clean edges."""
    colour, weight = pixels[..., :3] * (pixels[..., 3:] / 255), pixels[..., 3] / 255
    result = pixels.copy()
    blurred = lambda a, r: np.asarray(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(float)
    near = blurred(weight * 255, 6) / 255
    spread = np.stack([blurred(colour[..., c], 6) for c in range(3)], -1) / np.maximum(near, .02)[..., None]
    alpha = pixels[..., 3:] / 255
    result[..., :3] = pixels[..., :3] * np.minimum(1, alpha * 4) + spread * (1 - np.minimum(1, alpha * 4))
    return np.clip(result, 0, 255)


def main():
    os.makedirs(OUT, exist_ok=True)
    index = {"street": {}, "windows": {}}

    sizes = {name: (round(w * density), round(h * density)) for name, (w, h, density, _) in STREET.items()}
    places, used = pack(sizes, 2048, 8)
    height = 2048 if used <= 2048 else used
    atlas = np.zeros((height, 2048, 4))
    for name, (metres_w, metres_h, _, paint) in STREET.items():
        (w, h), (x, y) = sizes[name], places[name]
        atlas[y:y + h, x:x + w] = bleed(paint(w, h))
        index["street"][name] = {"uv": [x / 2048, 1 - (y + h) / height, (x + w) / 2048, 1 - y / height], "size": [metres_w, metres_h]}
    Image.fromarray(atlas.astype(np.uint8), "RGBA").save(os.path.join(OUT, "street.webp"), quality=88, method=6, exact=True)

    places, used = pack({name: (w, h) for name, (w, h, _) in WINDOWS.items()}, 1080, 4)
    atlas = np.zeros((used, 1080, 3))
    for name, (w, h, paint) in WINDOWS.items():
        x, y = places[name]
        atlas[y:y + h, x:x + w] = paint(w, h)
        index["windows"][name] = {"uv": [x / 1080, 1 - (y + h) / used, (x + w) / 1080, 1 - y / used], "aspect": round(w / h, 4)}
    Image.fromarray(atlas.astype(np.uint8), "RGB").save(os.path.join(OUT, "windows.webp"), quality=90, method=6)

    for group in index.values():
        for entry in group.values():
            entry["uv"] = [round(v, 5) for v in entry["uv"]]
    with open(INDEX, "w") as file:
        file.write("{\n" + ",\n".join(
            f'  "{group}": {{\n' + ",\n".join(f'    "{name}": {json.dumps(entry)}' for name, entry in entries.items()) + "\n  }"
            for group, entries in index.items()) + "\n}\n")
    print("street", (2048, height), "windows", (1080, used))


if __name__ == "__main__":
    main()
