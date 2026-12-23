"""Team A character parts, sculpted in the T-pose of mockup-001-player-team-A-t-pose.png.

Each Part has a signed-distance function `sdf(x, y, z, fine)` and a surface
function `paint(x, y, z, wear)` returning sRGB albedo, roughness and metalness.
`fine` adds stitching, weave, knit and creases that only the texture bake sees.
Both sides are modelled with the right arm's length; build.py stretches the left.
"""
from dataclasses import dataclass, field
from typing import Callable
import numpy as np
from sdf import *

SHOULDER, ELBOW, PALM = .215, .521, .841
ARM_Y = 1.47


@dataclass
class Part:
    name: str
    sdf: Callable
    paint: Callable
    lo: tuple
    hi: tuple
    tris: int
    voxel: float = .004
    density: float = 1.0           # relative texel density
    matrix: np.ndarray = field(default_factory=lambda: np.eye(4))  # local -> T-pose
    cull: float = .006             # drop faces buried deeper than this in other parts


def rgb(r, g, b):
    return np.array([r, g, b], F) / 255


def mix(a, b, t):
    t = np.asarray(t, F)[..., None]
    return a * (1 - t) + b * t


def cloth(x, y, z, base, wear, seed, dust=.35):
    """Weathered fabric: broad stains, fine fibre variation and worn edges."""
    broad = fbm(x * 9, y * 9, z * 9, seed, 4)
    fibre = noise(x * 420, y * 420, z * 420, seed + 5)
    mottled = fbm(x * 60, y * 60, z * 60, seed + 9, 3)
    tone = 1 + broad * .34 + mottled * .30 + fibre * .13
    c = base * tone[..., None]
    c = mix(c, base * 1.6 + rgb(8, 7, 6), np.clip(wear, 0, 1) * .55)
    c = mix(c, base * .42, np.clip(-wear, 0, 1) * .6)
    return mix(c, rgb(92, 82, 70), dust * smooth(.18, .62, broad + mottled * .5) * .35)


def leather(x, y, z, base, wear, seed, scuff):
    broad = fbm(x * 22, y * 22, z * 22, seed, 4)
    grain = noise(x * 330, y * 330, z * 330, seed + 3)
    c = base * (1 + broad * .5 + grain * .12)[..., None]
    c = mix(c, scuff, np.clip(wear * .8 + smooth(.30, .55, broad) * .4, 0, 1) * .6)
    return mix(c, base * .3, np.clip(-wear, 0, 1) * .75)


# --------------------------------------------------------------------- coat
OPEN = profile([(.40, .175), (.70, .160), (.90, .145), (1.08, .132), (1.18, .112), (1.32, .095), (1.45, .072), (1.56, .058)])
COAT_W = profile([(.44, .335), (.55, .315), (.70, .275), (.90, .222), (1.04, .188), (1.14, .180), (1.25, .190), (1.36, .204),
                  (1.44, .198), (1.50, .155), (1.56, .096), (1.62, .080)], .02)
COAT_F = profile([(.44, .225), (.70, .195), (.90, .172), (1.05, .158), (1.15, .156), (1.33, .164), (1.43, .150), (1.51, .116), (1.58, .085)], .02)
COAT_B = profile([(.44, .235), (.70, .205), (.90, .172), (1.05, .148), (1.15, .142), (1.33, .152), (1.43, .140), (1.51, .108), (1.58, .085)], .02)
LAPEL = [(.02, 1.10), (.128, 1.16), (.150, 1.27), (.196, 1.405), (.156, 1.432), (.168, 1.470), (.128, 1.540), (.04, 1.58)]
HEM = .465
BUTTONS = [(.170, 1.115), (.182, .985), (.196, .850)]
CUFF0, CUFF1 = .628, .716


def sleeve_folds(ax, y, z, sx):
    a = np.arctan2(z, y - ARM_Y)
    env = .55 * bump(ax, .27, .06) + 1.0 * bump(ax, ELBOW, .085) + .7 * bump(ax, .612, .035) + .22
    n = noise(ax * 21 + np.sin(a) * 1.3, np.cos(a) * 1.5 + sx * 7, np.sin(a) * 1.5, 11)
    m = noise(ax * 40 - np.cos(a) * 1.6, np.cos(a) * 2 + sx * 3, np.sin(a) * 2, 12)
    return (crease(n) * .0075 + crease(m) * .0022) * env * smooth(.20, .27, ax) * (1 - .8 * smooth(.62, .64, ax))


def coat_body(x, y, z, fine):
    ax, sx = np.abs(x), np.sign(x)
    d = loft(x, y, z, COAT_W, COAT_F, COAT_B)
    front = z < 0
    # Long drapes that open towards the hem, and tension folds above the half belt.
    th = np.arctan2(x, -z)
    low = smooth(1.02, .50, y)
    wob = noise(x * 5, y * 2.2, z * 5, 3)
    d = d - low * (.0105 * np.sin(th * 9 + wob * 1.8) + .0055 * np.sin(th * 17 + wob * 2.6 + 1))
    n = noise(x * 13 + sx * y * 7, y * 9, z * 9, 21)
    d = d - crease(n) * .0045 * smooth(1.0, 1.1, y) * smooth(1.50, 1.42, y)
    gather = np.sin(th * 24 + noise(x * 9, 0, z * 9, 5) * 2)
    d = d - gather * .0013 * bump(y, 1.10, .075) * ~front
    d = smin(d, capsule(ax, y, z, (.05, 1.512, .004), (SHOULDER, ARM_Y - .004, 0), .058, .070), .070)
    return d


def coat_layers(ax, y, z):
    """Signed distances (2D) of the garment details that sit on the surface."""
    lap = np.where(z < .01, polygon(ax, y, LAPEL), 1)
    belt = np.where(z > .02, rect(ax, y, 0, 1.180, .150, .021, .008), 1)
    flap = np.where(z < .06, rect(z * -.95, y + z * .22, .035, 1.000, .062, .021), 1) * 1.0
    flap = np.where(ax > .13, flap, 1)
    return lap, belt, flap


def coat(x, y, z, fine=False):
    ax, sx = np.abs(x), np.sign(x)
    body = coat_body(x, y, z, fine)
    outer = body
    slv = smin(capsule(ax, y, z, (SHOULDER - .02, ARM_Y, 0), (ELBOW, ARM_Y, 0), .077, .069),
               capsule(ax, y, z, (ELBOW, ARM_Y, 0), (CUFF1 + .06, ARM_Y, 0), .069, .065), .02)
    slv = slv - sleeve_folds(ax, y, z, sx)
    cuff = np.maximum(length(y - ARM_Y, z) - .0735 - .002 * noise(ax * 30, y * 20, z * 20 + sx, 8), np.abs(ax - (CUFF0 + CUFF1) / 2) - .044)
    slv = smax(slv, ax - CUFF1 + .003, .006)
    slv = smin(slv, cuff, .005)
    tab = np.maximum(length(y - ARM_Y, z) - .080, rect(ax, z, CUFF0 + .030, -.035, .0115, .05, .004))
    slv = np.minimum(slv, np.where(y < ARM_Y + .055, tab, 1))
    slv = smax(slv, -capsule(ax, y, z, (CUFF1 - .022, ARM_Y, 0), (CUFF1 + .1, ARM_Y, 0), .050), .004)
    d = smin(body, slv, .055)

    lap, belt, flap = coat_layers(ax, y, z)
    roll = .0125 + .010 * smooth(.05, .0, ax - OPEN(y))
    d = np.minimum(d, smax(outer - roll, lap, .004))
    d = np.minimum(d, smax(outer - .0085, belt, .004))
    d = np.minimum(d, smax(outer - .0075, flap, .004))

    # Skirt is a shell; the closed chest hides behind the waistcoat.
    d = smax(d, -np.maximum(outer + .013, y - 1.09), .004)
    d = smax(d, HEM + .006 * noise(x * 6, 0, z * 6, 4) - y, .006)
    d = smax(d, -smax(ax - OPEN(y), z + .030, .01), .008)
    vent = np.maximum(ax - .003 - .022 * np.clip(1.0 - y, 0, 1), np.maximum(y - 1.0, .05 - z))
    d = smax(d, -vent, .006)
    d = smax(d, y - 1.560, .008)

    # Turned-up storm collar.
    zz = z - .010
    r = length(ax, zz * .94)
    want = .088 + .30 * np.clip(y - 1.50, 0, .2) + .7 * np.clip(y - 1.55, 0, .2) ** 2 + .004 * noise(x * 14, y * 14, z * 14, 31)
    top = 1.640 - .018 * smooth(.02, -.10, z)
    col = smax(np.abs(r - want) - .0075, np.maximum(y - top, 1.49 - y), .006)
    col = smax(col, np.where(z < .02, .044 + .62 * np.clip(y - 1.515, 0, 1) - ax, -1), .006)
    d = smin(d, col, .014)

    if fine:
        d = d + coat_detail(x, y, z, ax, outer, lap, belt, flap, r)
        for bx, by in BUTTONS:
            d = np.minimum(d, np.where(z < 0, np.maximum(length(ax - bx, y - by) - .0125, outer - .0045), 1))
        d = np.minimum(d, np.where(z > 0, np.maximum(length(ax - .122, y - 1.180) - .0125, outer - .0125), 1))
    return d


def coat_seams(ax, y, z):
    """(seam distance, stitch coordinate) pairs that read as tailoring lines."""
    back = z > .02
    body = ax < .235
    return [
        (np.where(back & body & (y > 1.0) & (y < 1.52), ax, 1), y),                              # centre back
        (np.where(back & body, y - 1.405 - .10 * ax, 1), ax),                                   # yoke
        (np.where((y > 1.36) & (ax > .15) & (ax < .27), ax - .222 + .10 * (1.47 - y), 1), z + y),  # armhole
        (np.where((ax > .25) & (y < ARM_Y), z - .004, 1), ax),                                  # under sleeve
        (np.where((y < 1.30) & body | (y < 1.0), z - .015, 1), y),                              # side seam
    ]


def coat_detail(x, y, z, ax, outer, lap, belt, flap, r):
    e = 0
    skin = np.abs(outer) < .03
    for s, t in coat_seams(ax, y, z):
        e = e + .0022 * groove(s, .0016) - .0007 * stitches(t, s - .006, .007, .0011)
    for s in (lap, belt, flap):
        e = e - .0007 * stitches(x + y + z, s + .007, .007, .0011) * skin + .0012 * groove(s - .002, .002)
    edge = ax - OPEN(y)
    e = e - .0007 * stitches(y, np.where((z < 0) & (y < 1.12), edge - .010, 1), .007, .0011)
    e = e + .0014 * groove(np.where(ax > .3, ax - CUFF0 + .002, 1), .002)
    e = e - .0007 * stitches(np.arctan2(z, y - ARM_Y) * .07, np.where(ax > .3, ax - CUFF1 + .012, 1), .007, .0011)
    e = e - .0007 * stitches(x + z, y - HEM - .022, .007, .0011)
    # Crumpled, heavy wool: medium wrinkles, small creases and a twill nap.
    e = e - .0011 * crease(fbm(x * 26, y * 20, z * 26, 41, 2)) - .0004 * crease(noise(x * 85, y * 70, z * 85, 43))
    e = e - .00030 * noise(x * 330, y * 330, z * 330, 44) - .00025 * noise(x * 150 + y * 90, y * 60 - x * 40, z * 150, 45)
    return e


def coat_paint(x, y, z, wear):
    ax = np.abs(x)
    outer = coat_body(x, y, z, False)
    lap, belt, flap = coat_layers(ax, y, z)
    c = cloth(x, y, z, rgb(61, 60, 61), wear, 51, .14)
    c = mix(c, c * .78, smooth(.002, -.002, np.minimum(np.minimum(lap, belt), flap)) * .7)
    c = mix(c, rgb(71, 64, 57), smooth(.75, .46, y) * (.25 + .5 * fbm(x * 12, y * 12, z * 12, 53, 3).clip(0, 1)) * .6)
    c = mix(c, c * .45, ((outer < -.0085) & (y < 1.09) & (ax < .4)) * .8)           # lining
    rough = .86 + .08 * noise(x * 40, y * 40, z * 40, 55) - .16 * np.clip(wear, 0, 1)
    metal = np.zeros_like(x)
    but = 1.
    for bx, by in BUTTONS:
        but = np.minimum(but, np.where(z < 0, length(ax - bx, y - by), 1))
    but = np.minimum(but, np.where(z > 0, length(ax - .122, y - 1.180), 1))
    on = smooth(.0135, .0120, but) * (y < 1.3)
    ring = groove(but - .0085, .0016) + (but < .0028)
    c = mix(c, mix(rgb(96, 82, 64), rgb(28, 24, 20), np.clip(ring, 0, 1)), on)
    return c, rough * (1 - on) + .42 * on, metal + .7 * on


# ----------------------------------------------------------------- trousers
def leg_axis(y):
    return np.interp(y, [.15, .53, .95], [.150, .146, .100]).astype(F)


LEG_R = profile([(.13, .066), (.20, .076), (.30, .073), (.42, .074), (.53, .080), (.66, .085), (.80, .090), (.95, .084)], .03)


def trousers(x, y, z, fine=False):
    ax, sx = np.abs(x), np.sign(x)
    cx = leg_axis(y)
    leg = length(ax - cx, (z - .004) * .95) - LEG_R(y)
    a = np.arctan2(z, ax - cx)
    bunch = 1.0 * bump(y, .205, .055) + .55 * bump(y, .52, .07) + .5 * bump(y, .86, .07) + .18
    n = noise(np.cos(a) * 1.4 + sx * 5, y * 24 + np.sin(a) * 1.2, np.sin(a) * 1.4, 61)
    m = noise(np.cos(a) * 2 + sx * 9, y * 42 - np.sin(a) * 1.5, np.sin(a) * 2, 62)
    leg = leg - (crease(n) * .008 + crease(m) * .003) * bunch
    leg = smax(leg, .158 - y, .012)
    leg = np.maximum(leg, y - .97)
    pelvis = loft(x, y, z, PELVIS_W, PELVIS_F, PELVIS_B)
    pelvis = np.maximum(pelvis, np.maximum(.875 - y, y - 1.09))
    d = smin(leg, pelvis, .045)
    if fine:
        front = z < 0
        fly = np.where(front & (y > .90), x - .004, 1)
        pocket = np.where(front & (y > .93) & (y < 1.04), (ax - .118) - (1.04 - y) * .38, 1)
        side = np.where(ax > cx, z - .006, 1)
        d = d + .002 * groove(fly, .0016) + .002 * groove(pocket, .0016) + .0017 * groove(side, .0016)
        d = d - .0006 * (stitches(y, fly - .024, .006, .001) + stitches(y, pocket - .007, .006, .001) + stitches(y, side - .006, .006, .001))
        d = d - .0011 * np.where(front, groove(ax - cx, .004), 0) * smooth(.25, .5, y)
        d = d - .0013 * crease(fbm(x * 30, y * 26, z * 30, 65, 2)) - .0005 * crease(noise(x * 90, y * 80, z * 90, 66))
        d = d - .00030 * noise(x * 330, y * 330, z * 330, 67)
    return d


PELVIS_W = profile([(.86, .168), (.95, .170), (1.05, .160), (1.10, .158)])
PELVIS_F = profile([(.86, .098), (.95, .112), (1.05, .118), (1.10, .118)])
PELVIS_B = profile([(.86, .125), (.95, .130), (1.05, .115), (1.10, .112)])


def trousers_paint(x, y, z, wear):
    c = cloth(x, y, z, rgb(58, 55, 52), wear, 71, .16)
    c = mix(c, rgb(75, 66, 56), smooth(.45, .16, y) * .45)
    return c, .88 + .06 * noise(x * 40, y * 40, z * 40, 72), np.zeros_like(x)


# --------------------------------------------------- waistcoat, shirt and tie
TORSO_W = profile([(1.02, .160), (1.15, .160), (1.32, .172), (1.44, .150), (1.52, .092), (1.60, .070)])
TORSO_F = profile([(1.02, .130), (1.15, .134), (1.32, .143), (1.44, .122), (1.50, .096), (1.54, .078), (1.60, .070)])
TORSO_B = profile([(1.02, .06), (1.60, .06)])
COLLAR = [(.008, 1.552), (.022, 1.520), (.053, 1.468), (.080, 1.512), (.074, 1.570), (.045, 1.575)]
KNOT = [(-.03, 1.553), (.019, 1.551), (.0125, 1.505), (-.03, 1.503)]
BLADE = [(-.03, 1.512), (.0115, 1.512), (.026, 1.25), (-.03, 1.24)]


def knit(x, y):
    """Cable-knit relief: ribs, with a twisting cable every fourth column."""
    pitch = .0105
    col = np.floor(x / pitch + .5)
    u = x / pitch - col
    cable = (col % 4) == 0
    v = np.abs(np.mod(y / .0062 + np.abs(u) * 1.3, 1) - .5) * 2
    rib = np.sqrt(np.clip(1 - (u * 2) ** 2, 0, 1)) * (.65 + .35 * v)
    twist = np.sin(y * 2 * np.pi / .030)
    strand = np.maximum(bump(u, .24 * twist, .20), bump(u, -.24 * twist, .20) * .82)
    return np.where(cable, .45 + .9 * strand * (.8 + .2 * v), rib)


def vee(ax, y):
    return (ax - (y - 1.300) * .43) * .92


def waistcoat(x, y, z, fine=False):
    ax = np.abs(x)
    d = loft(x, y, z, TORSO_W, TORSO_F, TORSO_B)
    d = d - .003 * crease(noise(x * 11, y * 17, 0, 81)) * smooth(1.35, 1.15, y)
    hole = vee(ax, y)
    trim = smooth(.016, .013, hole)
    d = d - .0025 * trim
    if fine:
        d = d - np.where(trim > .5, .0014 * np.cos(hole * 2 * np.pi / .0065), .0024 * knit(x, y))
        d = d - .0002 * noise(x * 600, y * 600, z * 600, 83)
    d = smax(d, -hole, .004)
    return np.maximum(d, np.maximum(1.068 - y, np.maximum(y - 1.52, z - .0)))


def waistcoat_paint(x, y, z, wear):
    k = knit(x, y)
    c = cloth(x, y, z, rgb(64, 60, 57), wear * .6, 85, .15)
    c = c * (.55 + .55 * np.clip(k, 0, 1.2))[..., None]
    return c, np.full_like(x, .95), np.zeros_like(x)


def bib(x, y, z):
    return loft(x, y, z, TORSO_W, TORSO_F, TORSO_B) + .009


def shirt(x, y, z, fine=False):
    ax = np.abs(x)
    d = bib(x, y, z) - .0022 * crease(noise(x * 22, y * 15, 0, 91))
    d = np.maximum(np.maximum(d, z + .03), np.maximum(1.28 - y, np.maximum(y - 1.55, vee(ax, y) - .012)))
    if fine:
        d = d - .0006 * crease(noise(x * 60, y * 45, z * 60, 93)) - .00012 * noise(x * 330, y * 330, z * 330, 92)
    return d


def shirt_collar(x, y, z, fine=False):
    ax = np.abs(x)
    band = smax(np.abs(length(x, (z - .008) * .96) - .0665) - .0035, np.maximum(1.515 - y, y - 1.574 - .16 * np.clip(z, -.07, .05)), .003)
    wing = smax(np.abs(z + .8306 - .108 * ax - .4916 * y) / 1.12 - .0042, polygon(ax, y, COLLAR), .003)
    d = np.minimum(band, np.where(z < 0, wing, 1))
    if fine:
        d = d - .0006 * stitches(x + y, polygon(ax, y, COLLAR) + .005, .0055, .0011) * (z < 0)
        d = d - .0004 * crease(noise(x * 70, y * 50, z * 70, 94)) - .00012 * noise(x * 330, y * 330, z * 330, 92)
    return d


def tie(x, y, z, fine=False):
    ax = np.abs(x)
    base = bib(x, y, z)
    blade = smax(np.maximum(base - .0085 + 9 * ax * ax, -base - .012), polygon(ax, y, BLADE), .004)
    knot = smax(np.maximum(base - .021 + 30 * ax * ax, -base - .012), polygon(ax, y, KNOT), .006)
    d = np.minimum(blade, knot)
    if fine:
        d = d - .0005 * crease(noise(x * 60, y * 35, 0, 97)) - .00025 * np.sin((x + y) * 2 * np.pi / .007)
        d = d + .0010 * groove(y - 1.504, .0012)
    return d


def shirt_paint(x, y, z, wear):
    return cloth(x, y, z, rgb(170, 160, 142), wear * .3, 95, .25), np.full_like(x, .86), np.zeros_like(x)


def tie_paint(x, y, z, wear):
    c = cloth(x, y, z, rgb(38, 36, 38), wear, 96, .1) * (1 + .22 * np.sin((x + y) * 2 * np.pi / .012))[..., None]
    return c, np.full_like(x, .60), np.zeros_like(x)


# ------------------------------------------------------------ belt & pouches
BELT_Y = 1.050


def around(ax, extra):
    """Position and outward angle on the front of the belt line."""
    w, f = .160 + extra, .118 + extra
    z = -f * np.sqrt(1 - (ax / w) ** 2)
    return z, np.arctan2(ax / w ** 2, -z / f ** 2)


POUCHES = [(.076, .0215), (.126, .0205)]


def pouch(ax, y, z, cx, hw, fine):
    pz, a = around(cx, .024)
    c, s = np.cos(a), np.sin(a)
    u = (ax - cx) * c + (z - pz) * s
    w = -(z - pz) * c + (ax - cx) * s       # outward
    v = y - BELT_Y + .020
    body = box(u, v, w, (0, 0, 0), (hw, .046, .0145), .007)
    lid = smax(box(u, v, w, (0, .026, .002), (hw + .0025, .025, .0165), .006), .006 + np.abs(u) * .45 - v - .004, .003)
    strap = box(u, v, w, (0, .004, .0165), (.0055, .030, .0035), .002)
    stud = length(u, v + .006, (w - .0195) * 1.6) - .0052
    d = np.minimum(np.minimum(smin(body, lid, .002), strap), stud)
    if fine:
        d = d - .0006 * (stitches(v, np.abs(np.abs(u) - hw + .004), .005, .0009) + stitches(u, np.abs(v + .040), .005, .0009))
    return d, stud, u, v, w


def belt(x, y, z, fine=False):
    ax = np.abs(x)
    core = loft(x, y, z, PELVIS_W, PELVIS_F, PELVIS_B)
    strap = smax(np.abs(core - .008) - .0045, np.abs(y - BELT_Y) - .0215, .003)
    d = strap
    if fine:
        d = d - .0006 * stitches(np.arctan2(x, -z) * .14, np.abs(y - BELT_Y) - .0165, .006, .001)
        hole = length(np.abs(x - .055) - .009, y - BELT_Y)
        d = d + .003 * smooth(.003, .0015, hole) * (z < 0)
    for cx, hw in POUCHES:
        d = np.minimum(d, pouch(ax, y, z, cx, hw, fine)[0])
    d = np.minimum(d, buckle(x, y, z))
    if fine:
        d = d - .0007 * crease(fbm(x * 60, y * 60, z * 60, 101, 2)) - .0003 * noise(x * 360, y * 360, z * 360, 103)
    return d


def buckle(x, y, z):
    pz = -.118 - .0165
    frame = smax(rect(x, y, 0, BELT_Y, .034, .0295, .006), -rect(x, y, 0, BELT_Y, .0245, .0200, .004), .003)
    frame = smax(frame, np.abs(z - pz) - .0042, .003)
    prong = capsule(x, y, z, (-.029, BELT_Y, pz - .002), (.028, BELT_Y, pz - .004), .0032)
    return np.minimum(frame, prong)


def belt_paint(x, y, z, wear):
    c = leather(x, y, z, rgb(80, 51, 36), wear, 105, rgb(138, 96, 66))
    stud = np.min([pouch(np.abs(x), y, z, cx, hw, False)[1] for cx, hw in POUCHES], axis=0)
    m = np.maximum(smooth(.0012, .0, buckle(x, y, z)), smooth(.0012, 0, stud))
    steel = rgb(150, 138, 120) * (1 + .35 * fbm(x * 90, y * 90, z * 90, 107, 3))[..., None]
    return mix(c, mix(steel, rgb(70, 52, 38), np.clip(-wear, 0, 1)), m), .58 - .12 * np.clip(wear, 0, 1) - .22 * m, m * .9


# --------------------------------------------------------------------- head
def head(x, y, z, fine=False):
    ax = np.abs(x)
    skull = ellipsoid(ax, y, z, (0, 1.752, .014), (.077, .094, .097))
    d = smin(skull, ellipsoid(ax, y, z, (0, 1.692, -.024), (.0625, .082, .070)), .035)
    d = smin(d, ellipsoid(ax, y, z, (0, 1.646, -.036), (.052, .040, .056)), .030)
    d = smin(d, ellipsoid(ax, y, z, (0, 1.6135, -.076), (.024, .0165, .017)), .026)
    d = smin(d, sphere(ax, y, z, (.045, 1.648, -.012), .017), .030)
    d = smin(d, ellipsoid(ax, y, z, (.045, 1.699, -.064), (.019, .012, .020)), .034)
    d = smin(d, capsule(ax, y, z, (.010, 1.7335, -.0915), (.046, 1.7345, -.0745), .0085, .0075), .016)
    d = smax(d, -ellipsoid(ax, y, z, (.0315, 1.7155, -.106), (.0185, .0115, .017)), .014)
    d = smax(d, -ellipsoid(ax, y, z, (.052, 1.668, -.086), (.013, .022, .011)), .034)      # hollow cheeks
    nose = chain(ax, y, z, [(0, 1.735, -.0915, .0075), (0, 1.705, -.105, .0082), (0, 1.688, -.1165, .0098)], .010)
    nose = smin(nose, sphere(ax, y, z, (.0115, 1.6845, -.1035), .0075), .009)
    d = smin(d, nose, .012)
    d = smax(d, -sphere(ax, y, z, (.0065, 1.6775, -.108), .0034), .004)
    d = smin(d, chain(ax, y, z, [(0, 1.6585, -.1005, .0050), (.012, 1.6580, -.0975, .0042), (.0235, 1.6525, -.0865, .0022)], .004), .007)
    d = smin(d, chain(ax, y, z, [(0, 1.6485, -.0985, .0058), (.012, 1.6490, -.0955, .0046), (.0220, 1.6520, -.0870, .0022)], .004), .007)
    d = d + .0034 * groove(y - 1.6535 - 2.0 * ax * ax * -1.6, .0016) * smooth(.027, .020, ax) * (z < -.06)
    d = smax(d, -capsule(ax, y, z, (0, 1.6715, -.1055), (0, 1.6635, -.1045), .0022), .005)
    eye = sphere(ax, y, z, (.0315, 1.7150, -.0815), .0128)
    lid = np.maximum(sphere(ax, y, z, (.0315, 1.7155, -.0815), .0148), 1.7182 - y - .10 * (z + .095))
    low = np.maximum(sphere(ax, y, z, (.0315, 1.7145, -.0815), .0142), y - 1.7112)
    d = np.minimum(smin(smin(d, lid, .005), low, .005), eye)
    ear = ellipsoid(ax - .25 * (z - .01), y, z, (.0765, 1.7030, .012), (.0085, .0310, .0190))
    ear = smax(ear, -ellipsoid(ax - .25 * (z - .01), y, z, (.0850, 1.7060, .010), (.0070, .0200, .0110)), .006)
    d = smin(d, ear, .007)
    neck = capsule(x, y, z, (0, 1.47, .020), (0, 1.66, .014), .060, .054)
    neck = smin(neck, capsule(ax, y, z, (.014, 1.51, -.040), (.044, 1.66, .010), .010, .012), .02)
    d = smin(d, neck, .024)
    hair = hair_mask(ax, y, z)
    d = d - .0045 * hair
    if fine:
        strands = noise(x * 260 + y * 40, y * 45, z * 260, 111)
        brow = brow_mask(ax, y, z)
        d = d - hair * .0011 * strands - brow * (.0012 + .0010 * noise(ax * 330 + y * 300, y * 120, 0, 113))
        lines = groove(y - 1.752 - .002 * np.sin(x * 60), .0014) + groove(y - 1.764 - .002 * np.sin(x * 50 + 1), .0014)
        d = d + .0010 * lines * smooth(.045, .02, ax) * (z < -.05)
        d = d + .0011 * groove(ax - .0055 - (y - 1.737) * .25, .0013) * bump(y, 1.737, .007) * (z < -.07)
        fold = (ax - .018) - (1.684 - y) * .55
        d = d + .0014 * groove(fold, .0022) * bump(y, 1.668, .013) * (z < -.06)
        d = d + .0009 * groove(y - 1.7055 + (ax - .0315) ** 2 * 14 * -1, .0014) * smooth(.017, .010, np.abs(ax - .0315)) * (z < -.07)
        d = d - .00022 * noise(x * 420, y * 420, z * 420, 115) * (eye > .001)
    return d


def hair_mask(ax, y, z):
    line = np.interp(z, [-.075, -.045, -.030, -.010, .004, .030, .060, .11], [1.80, 1.765, 1.735, 1.668, 1.735, 1.725, 1.640, 1.625]).astype(F)
    return smooth(-.003, .005, y - line - .003 * noise(ax * 160, y * 160, z * 160, 117)) * smooth(-.075, -.05, z + .0 * ax)


def brow_mask(ax, y, z):
    arch = 1.7345 + .0035 * smooth(.012, .036, ax) - .006 * smooth(.038, .052, ax)
    return smooth(.0052, .0030, np.abs(y - arch)) * smooth(.009, .014, ax) * smooth(.054, .046, ax) * (z < -.05)


def head_paint(x, y, z, wear):
    ax = np.abs(x)
    f = z < -.045
    base = rgb(186, 132, 103) * (1 + .10 * fbm(x * 45, y * 45, z * 45, 121, 3) + .05 * noise(x * 500, y * 500, z * 500, 122))[..., None]
    ruddy = bump(ax, .044, .018) * bump(y, 1.690, .015) + bump(ax, 0, .014) * bump(y, 1.688, .012) + (ax > .072) * .6
    c = mix(base, rgb(176, 98, 78), np.clip(ruddy, 0, 1) * .38 * (f | (ax > .07)))
    c = mix(c, rgb(132, 86, 68), bump(ax, .0315, .018) * bump(y, 1.7090, .009) * f * .4)
    # Short beard along the jaw, moustache and chin.
    jaw = smooth(1.690, 1.668, y - .22 * np.clip(ax - .02, 0, 1) - .10 * np.clip(z + .02, -.03, .05)) * smooth(1.585, 1.606, y) * smooth(.022, -.012, z)
    clear = np.maximum(smooth(.0045, .0015, np.abs(y - 1.6530) - .0028) * smooth(.026, .021, ax), bump(ax, .043, .010) * bump(y, 1.676, .010) * .7)
    speck = .55 + .45 * noise(x * 620, y * 420, z * 620, 124)
    c = mix(c, rgb(64, 47, 39), np.clip(jaw * (1 - clear), 0, 1) * speck * .80)
    c = mix(c, rgb(150, 86, 74), smooth(.0058, .0036, np.abs(y - 1.6530)) * smooth(.024, .019, ax) * f * .75)
    c = mix(c, rgb(58, 28, 24), groove(y - 1.6535 + -3.2 * ax * ax, .0013) * smooth(.026, .021, ax) * f)
    hair = hair_mask(ax, y, z)
    strands = .75 + .45 * noise(x * 260 + y * 40, y * 45, z * 260, 111)
    c = mix(c, rgb(47, 35, 28) * strands[..., None], hair)
    c = mix(c, rgb(44, 32, 26), brow_mask(ax, y, z) * (.75 + .25 * strands))
    ex, ey = ax - .0315, y - 1.7150
    eye = (sphere(ax, y, z, (.0315, 1.7150, -.0815), .0128) < .0007) & (z < -.08) & (np.abs(ey) < .0052)
    r = length(np.abs(x) - .0310, ey)
    e = mix(np.broadcast_to(rgb(168, 156, 144), c.shape), rgb(70, 74, 70), smooth(.0060, .0054, r))
    e = mix(e, rgb(12, 12, 14), smooth(.0029, .0023, r))
    c = np.where(eye[..., None], e, c)
    c = mix(c, rgb(38, 24, 20), smooth(.0016, .0005, np.abs(y - 1.7186)) * smooth(.0165, .013, np.abs(ex)) * (z < -.085) * .9)
    c = mix(c, c * .75, np.clip(-wear, 0, 1) * .4)
    rough = .70 + .08 * noise(x * 80, y * 80, z * 80, 127)
    return c, np.where(eye, .18, rough * (1 - hair) + .72 * hair), np.zeros_like(x)


# ---------------------------------------------------------------------- hat
CROWN_W = profile([(1.76, .0930), (1.80, .0925), (1.86, .0865), (1.905, .0760), (1.95, .066)])
CROWN_D = profile([(1.76, .1120), (1.80, .1115), (1.86, .1050), (1.905, .0930), (1.95, .082)])
HAT = (0, 1.783, .012)


def hat(x, y, z, fine=False):
    # Worn low over the brow: pitch forward around the head.
    c, s = np.cos(-.075), np.sin(-.075)
    yy, zz = y - HAT[1], z - HAT[2]
    y, z = HAT[1] + yy * c - zz * s, yy * s + zz * c
    ax = np.abs(x)
    crown = loft(x, y, z, CROWN_W, CROWN_D, CROWN_D)
    t = length(ax / .085, (z - .010) / .10)
    # Teardrop crown: a raised ridge around a centre dent, higher at the front.
    top = 1.905 + .012 * smooth(.05, -.09, z) - .040 * np.exp(-(ax / .026) ** 2 - ((z - .012) / .066) ** 2) - .012 * t ** 4
    crown = smax(crown, y - top, .020)
    crown = smax(crown, -ellipsoid(ax, y, z, (.088, 1.900, -.066), (.042, .050, .050)), .030)  # front pinch
    crown = np.maximum(crown, 1.762 - y)
    rad = length(x / .166, z / .187)
    ys = HAT[1] + .020 * np.clip(ax / .166, 0, 1.1) ** 2.4 - .012 * np.clip(-z / .187, 0, 1.1) ** 2 + .003 * np.clip(z / .187, 0, 1) ** 2
    ys = ys + .0022 * noise(x * 11, 0, z * 11, 131)
    rim = (rad - 1) * .172
    brim = smax(np.abs(y - ys) - .0036, rim, .004)
    brim = smin(brim, length(np.maximum(np.abs(rim + .003) - .001, 0), y - ys) - .0050, .003)
    d = smin(crown, brim, .010)
    band = smax(crown - .0040, np.abs(y - 1.806) - .0165, .003)
    bow = np.maximum(box(x, y, z, (-.0950, 1.806, -.006), (.007, .0125, .026), .004), -(length(y - 1.806, z + .006) - .0) + .0)
    d = np.minimum(np.minimum(d, band), bow)
    if fine:
        d = d - .0010 * crease(fbm(x * 34, y * 34, z * 34, 133, 2)) - .00035 * noise(x * 420, y * 420, z * 420, 135)
        d = d - .0005 * stitches(np.arctan2(x, z) * .17, rim + .009, .006, .001)
        d = d - .00025 * np.sin(y * 2 * np.pi / .0065) * smooth(.002, .0, np.minimum(band, bow))
    return d


def hat_paint(x, y, z, wear):
    c, s = np.cos(-.075), np.sin(-.075)
    yy, zz = y - HAT[1], z - HAT[2]
    y2, z2 = HAT[1] + yy * c - zz * s, yy * s + zz * c
    col = cloth(x, y, z, rgb(49, 47, 47), wear, 137, .18)
    crown = loft(x, y2, z2, CROWN_W, CROWN_D, CROWN_D)
    b = smooth(.0175, .0160, np.abs(y2 - 1.806)) * smooth(.012, .008, crown)
    b = np.maximum(b, box(x, y2, z2, (-.0950, 1.806, -.006), (.007, .0125, .026), .004) < .0025)
    col = mix(col, rgb(27, 25, 25) * (1 + .3 * noise(x * 90, y * 300, z * 90, 139))[..., None], b)
    return col, .90 - .34 * b, np.zeros_like(x)


# -------------------------------------------------------------------- hands
# Hand space: +X back of the right hand / thumb-less side, +Y fingers, +Z thumb side up.
def finger(points):
    return [tuple(p) for p in points]


GRIP = dict(
    palm=[((.037, -.046, -.052), (.0140, .046, .0400), .013)],
    fingers=[
        finger([(.043, .000, -.0215, .0118), (.036, .036, -.0185, .0104), (.022, .062, -.0175, .0088)]),
        finger([(.045, .000, -.0430, .0122), (.025, .031, -.0430, .0110), (-.017, .029, -.0440, .0100), (-.032, .004, -.0440, .0090)]),
        finger([(.044, -.003, -.0640, .0117), (.025, .027, -.0640, .0106), (-.016, .025, -.0650, .0096), (-.031, .001, -.0650, .0087)]),
        finger([(.042, -.008, -.0835, .0108), (.024, .018, -.0840, .0096), (-.013, .017, -.0850, .0087), (-.027, -.003, -.0850, .0080)]),
    ],
    thumb=finger([(.022, -.082, -.030, .0165), (-.010, -.058, -.012, .0130), (-.030, -.022, -.013, .0105), (-.032, .006, -.018, .0088)]),
    wrist=[(.004, -.175, -.018, .0400), (.026, -.092, -.048, .0310)])
CRADLE = dict(
    palm=[((.002, -.014, -.012), (.0400, .046, .0125), .012)],
    fingers=[
        finger([(-.031, .030, -.0100, .0118), (-.032, .064, .0040, .0104), (-.030, .070, .0340, .0088)]),
        finger([(-.010, .034, -.0100, .0122), (-.010, .071, .0050, .0110), (-.009, .076, .0390, .0092)]),
        finger([(.012, .031, -.0100, .0117), (.013, .067, .0040, .0106), (.013, .072, .0370, .0088)]),
        finger([(.032, .022, -.0100, .0108), (.034, .052, .0030, .0096), (.034, .057, .0310, .0080)]),
    ],
    thumb=finger([(-.026, -.044, -.010, .0165), (-.052, -.016, .006, .0130), (-.058, .010, .028, .0105), (-.056, .020, .046, .0088)]),
    wrist=[(.0, -.170, -.006, .0400), (.0, -.066, -.012, .0300)])


def hand_sdf(H, outward):
    ox = np.array(outward, F)

    def pieces(x, y, z):
        palm = np.min([box(x, y, z, c, h, r) for c, h, r in H['palm']], axis=0)
        palm = smin(palm, chain(x, y, z, H['wrist']), .03)
        digits = [chain(x, y, z, f, .006) for f in H['fingers']] + [chain(x, y, z, H['thumb'], .008)]
        return palm, digits

    def cover(x, y, z):
        """Distance to the end of the glove; negative is leather, positive is bare finger."""
        d = np.full(x.shape, 1e3, F)
        best = np.full(x.shape, 1e3, F)
        for f in H['fingers'] + [H['thumb']]:
            a, b = np.array(f[1][:3], F), np.array(f[2][:3], F)
            n = (b - a) / np.linalg.norm(b - a)
            t = (x - a[0]) * n[0] + (y - a[1]) * n[1] + (z - a[2]) * n[2]
            q = capsule(x, y, z, f[1][:3], f[2][:3], .010)
            for i in range(2, len(f) - 1):
                q = np.minimum(q, capsule(x, y, z, f[i][:3], f[i + 1][:3], .010))
                t = np.where(capsule(x, y, z, f[i][:3], f[i + 1][:3], .010) < capsule(x, y, z, f[1][:3], f[2][:3], .010) - .001, .05, t)
            base = capsule(x, y, z, f[0][:3], f[1][:3], .010)
            t = np.where(base < q, -.05, t)
            q = np.minimum(q, base)
            d = np.where(q < best, t, d)
            best = np.minimum(best, q)
        palm, _ = pieces(x, y, z)
        return np.where(palm < best - .004, -.05, d - .008)

    def plates(x, y, z):
        """Padded knuckle guard and back plate, in distance along the back of the hand."""
        d = np.full(x.shape, 1., F)
        for f in H['fingers']:
            a, b = np.array(f[0][:3], F), np.array(f[1][:3], F)
            c = a + ox * f[0][3] * .75 + (b - a) * .05
            d = np.minimum(d, length(x - c[0], y - c[1], z - c[2]) - .0085)
            c = a * .45 + b * .55 + ox * f[1][3] * .80
            d = np.minimum(d, length(x - c[0], y - c[1], z - c[2]) - .0068)
        return d

    def sdf(x, y, z, fine=False):
        palm, digits = pieces(x, y, z)
        g = cover(x, y, z)
        glove = smooth(.0012, -.0012, g)
        d = np.min(digits, axis=0)
        d = smin(palm, d, .012)
        d = d - glove * .0024
        d = smin(d, plates(x, y, z), .004)
        if fine:
            d = d - .0009 * bump(g, -.0022, .0012)
            d = d - glove * (.0009 * crease(fbm(x * 75, y * 75, z * 75, 141, 2)) + .0002 * noise(x * 420, y * 420, z * 420, 143))
            for t in (-.050, -.062):
                d = d + .0018 * groove(y - t, .0014) * (np.abs(palm) < .01)
            d = d - (1 - glove) * .0003 * noise(x * 300, y * 300, z * 300, 144)
        return d

    def paint(x, y, z, wear):
        g = cover(x, y, z)
        glove = smooth(.0008, -.0008, g)
        skin = rgb(190, 136, 106) * (1 + .12 * fbm(x * 90, y * 90, z * 90, 145, 3))[..., None]
        skin = mix(skin, rgb(120, 74, 58), np.clip(-wear, 0, 1) * .7)
        tips = np.min([length(x - f[-1][0], y - f[-1][1], z - f[-1][2]) for f in H['fingers'] + [H['thumb']]], axis=0)
        skin = mix(skin, rgb(188, 112, 90), smooth(.020, .006, tips) * .4)
        lea = leather(x, y, z, rgb(54, 47, 43), wear, 146, rgb(112, 88, 70))
        lea = mix(lea, rgb(33, 29, 27), smooth(.002, -.001, plates(x, y, z)) * .6)
        return mix(skin, lea, glove), .60 * (1 - glove) + glove * (.56 - .14 * np.clip(wear, 0, 1)), np.zeros_like(x)
    return sdf, paint


# -------------------------------------------------------------------- boots
SOLE = [(.000, .098), (.030, .090), (.039, .055), (.034, .005), (.046, -.075), (.049, -.125), (.040, -.178), (.018, -.207), (-.010, -.209),
        (-.032, -.188), (-.043, -.140), (-.042, -.080), (-.033, .000), (-.038, .055), (-.029, .090)]
LACE_ROWS = [(.118, -.104), (.134, -.086), (.151, -.071), (.170, -.0605), (.189, -.0555), (.207, -.0535)]


def boot_upper(x, y, z):
    toe = ellipsoid(x, y, z, (.003, .050, -.140), (.0465, .0470, .0600))
    d = smin(toe, chain(x, y, z, [(.002, .055, -.105, .0440), (.0, .083, -.045, .0450), (0, .110, .005, .0470)]), .030)
    d = smin(d, ellipsoid(x, y, z, (0, .065, .047), (.0395, .0600, .0450)), .030)
    d = smin(d, chain(x, y, z, [(0, .100, .010, .0480), (0, .235, .006, .0530)]), .030)
    return d


def boot(x, y, z, fine=False):
    upper = boot_upper(x, y, z)
    upper = upper - .0028 * crease(noise(x * 14, y * 46 + z * 10, z * 30, 151)) * (bump(y, .125, .035) + .5 * bump(z, -.085, .025))
    ax = np.abs(x)
    cap = np.where(z < 0, z + .118 + 6 * x * x, 1)
    d = upper - .0022 * smooth(.002, -.001, cap) * (y < .11)
    rand = smax(np.abs(upper - .003) - .003, np.maximum(y - .062, .02 - y), .003)
    heel = smax(upper - .0024, np.maximum(y - .118 + .25 * ax, .040 - z), .003)
    d = np.minimum(d, np.where(z < -.03, 1, rand))
    if fine:
        d = np.minimum(d, heel)
    collar = smax(upper - .0050, np.abs(y - .218) - .010, .005)
    d = np.minimum(d, collar)
    d = smax(d, y - .230, .006)
    out = polygon(x, z, SOLE)
    welt = smax(out - .0035, np.abs(y - .0335) - .0050, .003)
    sole = smax(out - .0010, np.maximum(y - .032, -y), .003)
    lug = np.abs(np.mod(z / .019, 1) - .5) * 2
    sole = sole + (.0030 if fine else 0) * smooth(.35, .15, lug) * smooth(.020, .013, y) * smooth(-.012, .0, out)
    d = np.minimum(np.minimum(smax(d, .030 - y, .003), welt), sole)
    laces, eyelet = lacing(x, y, z, upper)
    d = np.minimum(d, laces)
    if fine:
        d = d - .0007 * stitches(x + y, np.where(y < .1, cap - .006, 1), .005, .0010) - .0007 * stitches(x + z, np.where(y > .06, y - .200, 1), .005, .001)
        d = d - .0007 * stitches(np.arctan2(x, z) * .06, np.where(z > .03, y - .110 + .25 * ax, 1), .005, .001)
        d = d + .0016 * groove(np.where((z < -.02) & (y > .10), ax - .021, 1), .0018)
        d = d - .0009 * stitches(np.arctan2(x, z + .05) * .11, np.where(np.abs(y - .0385) < .003, out - .0012, 1), .006, .0012)
        d = d - .0012 * crease(fbm(x * 45, y * 45, z * 45, 153, 2)) * (y > .04) - .0003 * noise(x * 380, y * 380, z * 380, 155)
        d = d + .0022 * smooth(.0035, .0020, eyelet)
    return d


def lacing(x, y, z, upper):
    ax = np.abs(x)
    d, e = np.full(x.shape, 1., F), np.full(x.shape, 1., F)
    front = z < .0
    for (y0, _), (y1, _) in zip(LACE_ROWS, LACE_ROWS[1:]):
        for s in (1, -1):
            t = np.clip((s * x + .021) / .042, 0, 1)
            line = np.abs(y - (y0 + (y1 - y0) * t)) * .95
            d = np.minimum(d, length(line, np.maximum(upper - .0025 - .0012 * s, .0) + np.minimum(upper - .0, 0), np.maximum(ax - .021, 0)) - .0030)
    for y0, _ in LACE_ROWS:
        e = np.minimum(e, length(ax - .0245, y - y0))
    # Bow at the top of the shaft.
    for s in (1, -1):
        loop = np.abs(length((s * x - .017) * .75, y - .200) - .0105)
        d = np.minimum(d, length(loop, np.maximum(upper - .007, 0) + np.minimum(upper - .003, 0)) - .0028)
    return np.where(front, d, 1), np.where(front, e, 1)


def boot_paint(x, y, z, wear):
    upper = boot_upper(x, y, z)
    c = leather(x, y, z, rgb(60, 47, 39), wear, 157, rgb(98, 76, 58))
    laces, eyelet = lacing(x, y, z, upper)
    c = mix(c, rgb(38, 32, 28), smooth(.0010, .0, laces))
    m = smooth(.0050, .0044, eyelet) * smooth(.0025, .0032, eyelet)
    c = mix(c, rgb(132, 112, 84), m)
    s = smooth(.040, .037, y)
    c = mix(c, rgb(44, 37, 32) * (1 + .4 * fbm(x * 60, y * 60, z * 60, 158, 3))[..., None], s)
    c = mix(c, rgb(86, 72, 58), smooth(.075, .0, y) * smooth(-.15, .35, fbm(x * 35, y * 35, z * 35, 159, 3)) * .55)
    return c, .62 + .22 * s - .12 * np.clip(wear, 0, 1) + .10 * noise(x * 50, y * 50, z * 50, 160), m * .8


# ------------------------------------------------------------------ catalogue
def frame(xa, ya, za, o):
    m = np.eye(4)
    m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = xa, ya, za, o
    return m


# Palms face down in the T-pose; these frames are also the Hand bone bind frames.
HAND_R = frame((0, 1, 0), (1, 0, 0), (0, 0, -1), (PALM, ARM_Y, 0))
HAND_L = frame((0, 0, 1), (-1, 0, 0), (0, -1, 0), (-PALM, ARM_Y, 0))


def splay(side):
    a = .10 * side
    return frame((np.cos(a), 0, np.sin(a)), (0, 1, 0), (-np.sin(a), 0, np.cos(a)), (.15 * side, 0, 0)) @ np.diag([side, 1, 1, 1])


def parts():
    rs, rp = hand_sdf(GRIP, (1, 0, 0))
    ls, lp = hand_sdf(CRADLE, (0, 0, -1))
    return [
        Part('coat', coat, coat_paint, (-.74, .44, -.27), (.74, 1.70, .28), 6200),
        Part('trousers', trousers, trousers_paint, (-.26, .13, -.16), (.26, 1.10, .17), 1600),
        Part('waistcoat', waistcoat, waistcoat_paint, (-.19, 1.05, -.17), (.19, 1.54, .01), 400, .004, 1.3),
Part('shirt', shirt, shirt_paint, (-.12, 1.26, -.16), (.12, 1.57, .0), 160, .003, 1.3),
        Part('shirt collar', shirt_collar, shirt_paint, (-.10, 1.45, -.13), (.10, 1.60, .09), 420, .002, 1.4),
        Part('tie', tie, tie_paint, (-.04, 1.22, -.17), (.04, 1.57, -.04), 220, .002, 1.4),
        Part('belt', belt, belt_paint, (-.19, .97, -.18), (.19, 1.12, .15), 1400, .0025, 1.35),
        Part('head', head, head_paint, (-.10, 1.49, -.14), (.10, 1.86, .13), 2300, .0025, 2.0),
        Part('hat', hat, hat_paint, (-.19, 1.74, -.21), (.19, 1.95, .23), 1200, .003, 1.2),
        Part('hand.R', rs, rp, (-.07, -.17, -.12), (.08, .09, .02), 1000, .0025, 1.3, HAND_R),
        Part('hand.L', ls, lp, (-.09, -.17, -.07), (.08, .10, .07), 1000, .0025, 1.3, HAND_L),
        Part('boot.R', boot, boot_paint, (-.07, -.01, -.23), (.07, .25, .12), 900, .0025, 1.1, splay(1)),
        Part('boot.L', boot, boot_paint, (-.07, -.01, -.23), (.07, .25, .12), 900, .0025, 1.1, splay(-1)),
    ]
