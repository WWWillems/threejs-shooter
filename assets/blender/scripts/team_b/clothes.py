"""Team B garments, sculpted in the T-pose of mockup-001-player-team-B-t-pose.png.

Measurements come from the mockup: its front view is 1.552 mm per third of a
pixel with the soles at zero, which lands eyes, chin and arms on the shared rig.
"""
from sdf import *
from shapes import ARM_Y, ELBOW, SHOULDER, mix, rgb
from materials import fabric, hide, surface, ring

TAN = rgb(128, 102, 76)


def boxloft(x, y, z, w, front, back, p=2.5):
    """Like `loft`, with a squarer (superelliptic) cross-section."""
    a, b = w(y), np.where(z < 0, front(y), back(y))
    u, v = np.abs(x) / a, np.abs(z) / b
    k = (u ** p + v ** p) ** (1 / p) + 1e-5
    return (k - 1) / length((u / k) ** (p - 1) / a, (v / k) ** (p - 1) / b)


# ------------------------------------------------------------------- jacket
JACKET_W = profile([(1.00, .228), (1.07, .226), (1.15, .217), (1.25, .220), (1.36, .226), (1.44, .212), (1.50, .165), (1.57, .100)], .02)
JACKET_F = profile([(1.00, .164), (1.07, .163), (1.20, .163), (1.32, .172), (1.42, .160), (1.50, .122), (1.57, .090)], .02)
JACKET_B = profile([(1.00, .172), (1.10, .168), (1.22, .166), (1.36, .176), (1.45, .160), (1.52, .120), (1.58, .090)], .02)
OPENING = profile([(1.00, .120), (1.07, .117), (1.20, .109), (1.35, .098), (1.46, .076), (1.56, .060)])
CUFF0, CUFF1 = .574, .634


def torso(x, y, z):
    return boxloft(x, y, z, JACKET_W, JACKET_F, JACKET_B)


def shoulders(ax, y, z):
    return capsule(ax, y, z, (.05, 1.502, .008), (SHOULDER, ARM_Y + .002, 0), .068, .090)


def sleeve(ax, y, z):
    return smin(capsule(ax, y, z, (SHOULDER - .02, ARM_Y, 0), (ELBOW - .03, ARM_Y, 0), .097, .080),
                capsule(ax, y, z, (ELBOW - .03, ARM_Y, 0), (CUFF1 + .05, ARM_Y, 0), .080, .060), .02)


def shell(x, y, z):
    """The jacket without folds: what straps and pouches sit on."""
    ax = np.abs(x)
    return smin(smin(torso(x, y, z), shoulders(ax, y, z), .07), sleeve(ax, y, z), .05)


def hem(z):
    return 1.062 + .082 * smooth(.02, .13, z)


def sleeve_folds(ax, y, z, sx):
    """Pushed-up sleeves: rings of cloth that stack towards the forearm."""
    a = np.arctan2(z, y - ARM_Y)
    env = .30 + .45 * bump(ax, .27, .06) + 1.0 * bump(ax, .485, .080) + .5 * bump(ax, .40, .05)
    n = noise(ax * 27 + np.sin(a) * .9, np.cos(a) * 1.1 + sx * 7, np.sin(a) * 1.1, 311)
    m = noise(ax * 48 - np.cos(a) * 1.4, np.cos(a) * 1.9 + sx * 3, np.sin(a) * 1.9, 312)
    return (crease(n) * .0095 + crease(m) * .0028) * env * smooth(.20, .27, ax) * smooth(CUFF0 + .012, CUFF0 - .012, ax)


def jacket(x, y, z, fine=False):
    ax, sx = np.abs(x), np.sign(x)
    body = torso(x, y, z)
    n = noise(x * 12 + sx * y * 6, y * 10, z * 9, 321)
    body = body - crease(n) * .0050 * smooth(1.06, 1.14, y) * smooth(1.52, 1.44, y)
    body = smin(body, shoulders(ax, y, z), .07)
    bottom = hem(z)
    slv = sleeve(ax, y, z) - sleeve_folds(ax, y, z, sx)
    r = length(y - ARM_Y, z)
    cuff = smax(r - .0685 - .0022 * noise(ax * 30, y * 22, z * 22 + sx, 323), np.abs(ax - (CUFF0 + CUFF1) / 2) - (CUFF1 - CUFF0) / 2, .007)
    slv = smax(slv, ax - CUFF1 + .010, .006)
    slv = smin(slv, cuff, .005)
    slv = smax(slv, -capsule(ax, y, z, (CUFF1 - .025, ARM_Y, 0), (CUFF1 + .1, ARM_Y, 0), .054), .004)
    d = smin(body, slv, .05)

    edge = ax - OPENING(y)
    front = z < -.02
    placket = np.where(front, smax(body - .0045, np.maximum(np.abs(edge - .013) - .015, y - 1.50), .004), 1)
    band = smax(body - .0040, np.maximum(y - bottom - .044, bottom - y), .004)
    d = np.minimum(np.minimum(d, placket), np.where(ax < .30, band, 1))
    d = smax(d, -np.maximum(body + .012, y - 1.30), .004)
    d = smax(d, np.where(ax < .32, bottom + .004 * noise(x * 7, 0, z * 7, 325) - y, -1), .006)
    d = smax(d, -smax(edge, z + .030, .01), .008)
    neck = 1.560 - .075 * smooth(.02, -.05, z) * smooth(.150, .100, ax)
    d = smax(d, y - neck - .5 * np.clip(ax - .13, 0, 1), .008)
    if fine:
        d = d + jacket_detail(x, y, z, ax, edge, bottom, r)
    return d


def jacket_seams(ax, y, z, edge, bottom):
    back, body = z > .02, ax < .24
    return [
        (np.where(back & body, y - 1.408 - .10 * ax, 1), ax),                                     # back yoke
        (np.where(~back & body, y - 1.418 - .06 * ax, 1), ax),                                    # front yoke
        (np.where((y > 1.36) & (ax > .15) & (ax < .28), ax - .226 + .10 * (1.47 - y), 1), z + y),  # armhole
        (np.where((ax > .25) & (y < ARM_Y), z - .004, 1), ax),                                    # under sleeve
        (np.where((ax > .25) & (y > ARM_Y), z - .012, 1), ax),                                    # over sleeve
        (np.where((y < 1.33) & body, z - .015, 1), y),                                            # side
        (np.where(back & body & (y < 1.41), np.abs(ax) - .118 - .10 * (y - 1.2), 1), y),          # back panels
        (np.where(~back & (y < 1.42) & body, ax - .155, 1), y),                                   # front panel
        (np.where(ax < .24, y - bottom - .046, 1), ax + z),                                       # hem band
    ]


def jacket_detail(x, y, z, ax, edge, bottom, r):
    e = 0
    for s, t in jacket_seams(ax, y, z, edge, bottom):
        e = e + .0024 * groove(s, .0017) - .0008 * (stitches(t, s - .006, .007, .0011) + stitches(t, s - .010, .007, .0011))
    front = z < -.02
    e = e - .0008 * stitches(y, np.where(front, edge - .024, 1), .007, .0011)
    # Zip teeth along the opening, and snaps at the hem.
    e = e - .0014 * np.where(front, bump(edge, .004, .0022), 0) * (.5 + .5 * np.sin(y * 2 * np.pi / .0052))
    e = e - .0022 * smooth(.0062, .0048, snaps(ax, y, z, edge))
    e = e - .0008 * stitches(ax + z, np.where(ax < .24, y - bottom - .008, 1), .007, .0011)
    e = e - .0008 * stitches(np.arctan2(z, y - ARM_Y) * .07, np.where(ax > .3, ax - CUFF1 + .012, 1), .007, .0011)
    e = e + .0014 * groove(np.where(ax > .3, ax - CUFF0 + .002, 1), .002)
    e = e - .0013 * crease(fbm(x * 26, y * 20, z * 26, 331, 2)) - .0006 * crease(noise(x * 80, y * 66, z * 80, 333))
    e = e - .00035 * noise(x * 330, y * 330, z * 330, 334) - .0003 * noise(x * 150 + y * 90, y * 60 - x * 40, z * 150, 335)
    return e


def snaps(ax, y, z, edge):
    return np.where(z < -.02, np.minimum(length(edge - .013, y - 1.084), length(edge - .013, y - 1.17)), 1)


# ------------------------------------------------- spray-painted back emblem
def segment(u, v, a, b):
    ex, ey = b[0] - a[0], b[1] - a[1]
    t = np.clip(((u - a[0]) * ex + (v - a[1]) * ey) / (ex * ex + ey * ey), 0, 1)
    return length(u - a[0] - ex * t, v - a[1] - ey * t)


CROWN = [(-.068, 1.402), (-.071, 1.474), (-.030, 1.424), (.000, 1.496), (.034, 1.424), (.072, 1.474), (.069, 1.402)]
SLASHES = [((-.088, 1.406), (.088, 1.286)), ((.092, 1.412), (-.080, 1.290))]
DRIPS = [(-.066, 1.41, 1.352, .0022), (-.070, 1.30, 1.268, .0020), (-.005, 1.34, 1.186, .0030), (.008, 1.33, 1.236, .0020),
         (.068, 1.41, 1.340, .0024), (.074, 1.30, 1.190, .0026), (.050, 1.31, 1.262, .0018), (-.030, 1.32, 1.275, .0017)]


def emblem(x, y, z):
    """0..1 paint coverage of the crown and crossed strokes."""
    wob = .0018 * noise(x * 90, y * 90, 0, 341) + .0008 * noise(x * 260, y * 260, 0, 342)
    d = np.min([segment(x, y, a, b) for a, b in zip(CROWN, CROWN[1:])], axis=0) - .0066
    d = np.minimum(d, np.min([segment(x, y, a, b) - .0132 for a, b in SLASHES], axis=0))
    d = d + wob
    for u, top, low, r in DRIPS:
        d = np.minimum(d, segment(x, y, (u, top), (u + .001, low)) - r)
    paint = smooth(.0012, -.0010, d)
    spray = smooth(.022, .0, d) * smooth(.52, .72, noise(x * 520, y * 520, 0, 343)) * .55
    worn = 1 - .75 * smooth(.16, .42, fbm(x * 70, y * 70, z * 70, 344, 3))
    return np.maximum(paint * worn, spray) * (z > .04) * (np.abs(x) < .14)


def jacket_paint(x, y, z, wear):
    ax = np.abs(x)
    edge, bottom = ax - OPENING(y), hem(z)
    c = fabric(x, y, z, rgb(51, 48, 46), wear, 351, .16)
    inside = (torso(x, y, z) < -.0085) & (y < 1.30) & (ax < .4)
    c = mix(c, c * .45, inside * .8)
    c = mix(c, rgb(74, 62, 51), smooth(1.20, 1.06, y) * np.clip(.2 + .8 * fbm(x * 14, y * 14, z * 14, 353, 3), 0, 1) * .5)
    for s, t in jacket_seams(ax, y, z, edge, bottom):
        c = mix(c, c * .55, groove(s, .0022) * .8)
        c = mix(c, TAN, (stitches(t, s - .006, .007, .0010) + stitches(t, s - .010, .007, .0010)) * .45)
    zipper = np.where(z < -.02, bump(edge, .004, .0024), 0) * (torso(x, y, z) > -.006)
    c = mix(c, rgb(126, 112, 92) * (.6 + .4 * np.sin(y * 2 * np.pi / .0052))[..., None], zipper * .85)
    snap = smooth(.0058, .0050, snaps(ax, y, z, edge))
    c = mix(c, rgb(146, 126, 98), snap)
    paint = emblem(x, y, z)
    c = mix(c, rgb(176, 172, 164) * (1 + .12 * fbm(x * 60, y * 60, z * 60, 355, 3))[..., None], paint * .94)
    metal = np.maximum(snap, zipper * .7)
    return c, .84 + .08 * noise(x * 40, y * 40, z * 40, 356) - .14 * np.clip(wear, 0, 1) - .35 * metal - .1 * paint, metal * .8


# ------------------------------------------------------------------- hoodie
HOODIE_W = profile([(.98, .200), (1.10, .194), (1.30, .198), (1.45, .165), (1.53, .095)], .02)
HOODIE_F = profile([(.98, .138), (1.10, .137), (1.20, .142), (1.32, .152), (1.42, .136), (1.50, .108), (1.57, .080)], .02)
HOODIE_B = profile([(.98, .160), (1.10, .152), (1.30, .140), (1.53, .090)], .02)


def under(x, y, z):
    return boxloft(x, y, z, HOODIE_W, HOODIE_F, HOODIE_B)


def hoodie(x, y, z, fine=False):
    ax = np.abs(x)
    d = under(x, y, z)
    n = noise(x * 7, y * 26 + 14 * x * x, z * 7, 361)
    d = d - crease(n) * .0050 * bump(y, 1.165, .045) - .0030 * crease(noise(x * 14, y * 12, z * 10, 362))
    low = 1.045 - .037 * smooth(-.02, .06, z)
    d = smax(d, low - y, .006)
    d = np.maximum(d, y - 1.53)
    d = np.maximum(d, np.where(y > 1.20, z + .01, -1))
    if fine:
        d = d - .0015 * np.where(z < 0, bump(x, .0, .0028), 0) * (.5 + .5 * np.sin(y * 2 * np.pi / .0055))
        d = d + .0012 * groove(np.where(z < 0, ax - .010, 1), .0016) - .0007 * stitches(y, np.where(z < 0, ax - .017, 1), .007, .0011)
        d = d - .0007 * stitches(ax + z, y - low - .016, .007, .0011)
        d = d - .0012 * crease(fbm(x * 30, y * 40, z * 30, 363, 2)) - .0003 * noise(x * 330, y * 330, z * 330, 364)
    return d


def hoodie_paint(x, y, z, wear):
    c = fabric(x, y, z, rgb(50, 48, 47), wear, 365, .10)
    c = mix(c, rgb(110, 100, 86), np.where(z < 0, bump(x, 0, .0030), 0) * (.5 + .5 * np.sin(y * 2 * np.pi / .0055)) * .7)
    return c, .74 + .08 * noise(x * 40, y * 40, z * 40, 366), np.zeros_like(x)


# --------------------------------------------------------------------- hood
RIM = [(.000, 1.692, .152, .021), (.075, 1.688, .132, .021), (.128, 1.664, .074, .021), (.146, 1.624, .002, .020),
       (.131, 1.566, -.066, .019), (.098, 1.500, -.116, .016), (.072, 1.436, -.142, .011)]
DRAPE = [(.000, 1.610, .165, .050), (.080, 1.612, .146, .048), (.140, 1.600, .080, .042), (.150, 1.576, .010, .034), (.126, 1.530, -.060, .024),
         (.092, 1.486, -.108, .015)]
BOWL = profile([(1.40, .080), (1.55, .086), (1.60, .100), (1.70, .140), (1.80, .160)], .02)
BAG = [(.0, 1.500), (.055, 1.522), (.120, 1.556), (.19, 1.585), (.19, 1.74), (-.05, 1.74), (-.05, 1.500)]


def hood(x, y, z, fine=False):
    ax = np.abs(x)
    turn = np.arctan2(x, z - .02)
    n = noise(turn * 1.7, y * 22 + 1.2 * np.cos(turn), length(x, z) * 16, 371)
    rim = chain(ax, y, z, RIM, .02)
    drape = chain(ax, y, z, DRAPE, .02)
    bag = ellipsoid(ax, y, z, (0, 1.605, .122), (.172, .102, .098))
    bag = smax(bag, np.where(z > .0, polygon(ax, y, BAG), .02), .018)
    d = smin(smin(drape, bag, .03), rim, .022)
    d = d - .0042 * crease(n) * smooth(-.004, .012, rim)
    d = smax(d, (BOWL(y) - length(x, (z - .012) * .94)) * .94, .010)          # open cowl around the neck
    d = smax(d, -chain(ax, y, z, [(0, 1.72, -.06, .110), (0, 1.56, -.115, .080), (0, 1.44, -.17, .062)]), .008)
    if fine:
        d = d + .0022 * groove(np.where(z > .03, x, 1), .0018) - .0008 * stitches(y + z, np.where(z > .03, ax - .007, 1), .007, .0011)
        d = d + .0020 * groove(rim - .0045, .0018)
        d = d - .0013 * crease(noise(x * 34, y * 44, z * 34, 372))
        d = d - .0009 * crease(fbm(x * 28, y * 28, z * 28, 373, 2)) - .0004 * noise(x * 330, y * 330, z * 330, 374)
    return d


def hood_paint(x, y, z, wear):
    c = fabric(x, y, z, rgb(60, 57, 54), wear, 375, .16)
    seam = np.where(z > .03, x, 1)
    c = mix(c, c * .55, groove(seam, .0022) * .8)
    c = mix(c, TAN, stitches(y + z, np.where(z > .03, np.abs(x) - .007, 1), .007, .0010) * .4)
    return c, .90 + .06 * noise(x * 40, y * 40, z * 40, 376), np.zeros_like(x)


# ----------------------------------------------------------------- bandana
SCARF_W = profile([(1.38, .100), (1.48, .100), (1.55, .096), (1.62, .086), (1.67, .081)])
SCARF_F = profile([(1.38, .172), (1.46, .164), (1.53, .142), (1.585, .118), (1.63, .096), (1.67, .078)])
SCARF_B = profile([(1.38, .080), (1.67, .078)])


def scarf(x, y, z, fine=False):
    ax = np.abs(x)
    base = boxloft(x, y, z - .004, SCARF_W, SCARF_F, SCARF_B, 2.1)
    # Drapes hang in catenaries from both sides of the neck towards the point.
    sag = y - 5.5 * ax * ax * smooth(.03, -.05, z) - .22 * np.clip(-z, 0, .1)
    phase = sag * 2 * np.pi / .037 + 2.4 * noise(x * 11, y * 9, z * 11, 381) + 6 * x
    d = base - .0060 * (np.abs(np.sin(phase * .5)) * 2 - 1.2) - .0025 * crease(noise(x * 24 + y * 20, y * 30, z * 24, 382))
    top = 1.592 + .052 * smooth(.012, .075, ax) + .012 * smooth(-.02, .05, z) + .004 * noise(x * 20, 0, z * 20, 383)
    point = 1.418 + 1.42 * np.clip(ax + .10 * np.clip(z, 0, 1), 0, 1) - .006 * noise(x * 22, y * 22, 0, 384)
    d = smax(d, y - top, .007)
    d = smax(d, np.minimum(point, 1.500) - y, .006)
    d = smax(d, -(base + .016), .004)
    if fine:
        d = d - .0009 * crease(fbm(x * 40, y * 50, z * 40, 385, 2)) - .0003 * noise(x * 330, y * 330, z * 330, 386)
        d = d - .0006 * stitches(x, y - point - .005, .006, .001) * (z < 0)
    return d


def red_paint(x, y, z, wear):
    return surface('red', x, y, z, wear)


# ----------------------------------------------------------------- trousers
LEG_X = profile([(.13, .206), (.28, .200), (.53, .178), (.74, .148), (.86, .124), (.96, .106)], .03)
LEG_R = profile([(.25, .080), (.29, .092), (.34, .105), (.40, .103), (.48, .092), (.55, .089), (.66, .099), (.76, .107), (.88, .108), (.97, .100)], .02)
PELVIS_W = profile([(.84, .196), (.95, .199), (1.05, .190), (1.10, .187)])
PELVIS_F = profile([(.84, .108), (.95, .124), (1.05, .130), (1.10, .130)])
PELVIS_B = profile([(.84, .150), (.94, .156), (1.05, .146), (1.10, .142)])
CUFF_Y = .272


def leg(ax, y, z):
    return (length(ax - LEG_X(y), (z - .006) * .96) - LEG_R(y)) * .985


def seat(x, y, z):
    """Trousers without folds: what belts, holsters and knee pads sit on."""
    ax = np.abs(x)
    pelvis = np.maximum(boxloft(x, y, z, PELVIS_W, PELVIS_F, PELVIS_B, 2.3), .885 - y)
    return smin(np.maximum(leg(ax, y, z), y - .985), pelvis, .050)


def leg_folds(ax, y, z, sx):
    cx = LEG_X(y)
    a = np.arctan2(z, ax - cx)
    calm = 1 - .75 * bump(y, .55, .055) * (z < .02)
    env = 1.25 * bump(y, .335, .065) + .85 * bump(y, .47, .05) + .75 * bump(y, .665, .05) + .60 * bump(y, .86, .06) + .28
    n = noise(np.cos(a) * 1.3 + sx * 5, y * 21 + np.sin(a) * 1.3 + 1.2 * np.cos(a), np.sin(a) * 1.3, 391)
    m = noise(np.cos(a) * 2 + sx * 9, y * 40 - np.sin(a) * 1.7, np.sin(a) * 2, 392)
    return (crease(n) * .0078 + crease(m) * .0017) * env * calm


def trousers(x, y, z, fine=False):
    ax, sx = np.abs(x), np.sign(x)
    d = seat(x, y, z) - leg_folds(ax, y, z, sx) * smooth(1.02, .90, y)
    d = smax(d, CUFF_Y + .006 * noise(x * 12, 0, z * 12, 393) - y, .022)
    d = np.maximum(d, y - 1.075)
    if fine:
        for s, t in trouser_seams(x, ax, y, z):
            d = d + .0022 * groove(s, .0017) - .0008 * (stitches(t, s - .006, .0065, .0011) + stitches(t, s - .011, .0065, .0010))
        d = d - .0010 * crease(fbm(x * 30, y * 26, z * 30, 395, 2)) - .0004 * crease(noise(x * 90, y * 80, z * 90, 396))
        d = d - .00035 * noise(x * 330, y * 330, z * 330, 397)
    return d


def trouser_seams(x, ax, y, z):
    front, cx = z < 0, LEG_X(y)
    patch = np.where(~front & (y > .80), rect(ax, y, .098, .945, .056, .066, .012), 1)
    return [
        (np.where(front & (y > .885), x - .003, 1), y),
        (np.where(front & (y > .905), length(x + .030, np.minimum(y - .955, 0)) - .062, 1) * np.where(x > 0, 1, 50), y),      # fly
        (np.where(front & (y > .93) & (y < 1.05), (ax - .128) - (1.05 - y) * .42, 1), y),
        (np.where(ax > cx, z - .008, 1), y),                                                       # side seam
        (np.where((ax < cx) & (y < .86), z - .008, 1), y),
        (np.where(front & (y < .74) & (y > .40), np.abs(y - .665) - .0, 1), ax),                    # knee darts
        (np.where(~front & (y > .86), x, 1), y),
        (np.where(~front, y - 1.012 + .10 * ax, 1), x),
        (patch, x + y),
    ]


def trousers_paint(x, y, z, wear):
    ax = np.abs(x)
    c = fabric(x, y, z, rgb(76, 66, 58), wear, 401, .20)
    c = mix(c, rgb(58, 46, 38), smooth(.12, .5, fbm(x * 16, y * 12, z * 16, 402, 4)) * .55)
    c = mix(c, rgb(106, 86, 66), smooth(.46, .28, y) * np.clip(.3 + fbm(x * 18, y * 18, z * 18, 403, 3), 0, 1) * .6)
    for s, t in trouser_seams(x, ax, y, z):
        c = mix(c, c * .5, groove(s, .0024) * .8)
        c = mix(c, rgb(140, 112, 82), stitches(t, s - .006, .0065, .0010) * .45)
    return c, .87 + .06 * noise(x * 40, y * 40, z * 40, 404), np.zeros_like(x)


# -------------------------------------------------------------------- boots
SOLE = [(.000, .108), (.034, .100), (.047, .062), (.044, .008), (.055, -.070), (.060, -.120), (.053, -.172), (.030, -.206), (-.006, -.212),
        (-.038, -.196), (-.054, -.146), (-.052, -.080), (-.042, .004), (-.046, .062), (-.032, .100)]
LACES = [.126, .147, .168, .190, .212, .234, .254]


def boot_upper(x, y, z):
    toe = ellipsoid(x, y, z, (.003, .070, -.138), (.0560, .0520, .0640))
    d = smin(toe, chain(x, y, z, [(.002, .076, -.100, .0520), (0, .104, -.040, .0520), (0, .134, .004, .0530)]), .030)
    d = smin(d, ellipsoid(x, y, z, (0, .084, .050), (.0480, .0660, .0500)), .030)
    return smin(d, chain(x, y, z, [(0, .130, .012, .0540), (0, .330, .010, .0630)]), .030)


def boot(x, y, z, fine=False):
    ax = np.abs(x)
    upper = boot_upper(x, y, z)
    upper = upper - .0034 * crease(noise(x * 14, y * 40 + z * 10, z * 26, 411)) * (bump(y, .165, .035) + .6 * bump(y, .235, .03) * (z > -.02))
    d = smax(upper, y - .315, .006)
    heel_cap = smax(upper - .0028, np.maximum(y - .150 + .45 * ax - .3 * np.clip(z - .03, 0, 1), .022 - z), .004)
    toe_cap = smax(upper - .0026, np.maximum(z + .098 + 5 * x * x, y - .16), .004)
    d = np.minimum(d, np.minimum(heel_cap, toe_cap))
    # Facing: the eyelet panels stand proud of the tongue.
    facing = smax(upper - .0030, np.maximum(np.maximum(.020 - ax, ax - .046), np.maximum(z + .012, .118 - y)), .003)
    d = np.minimum(d, smax(facing, y - .272, .004))
    out = polygon(x, z, SOLE)
    welt = smax(out - .0032, np.abs(y - .0530) - .0055, .003)
    arch = np.where((z > -.012) & (z < .030), .018, 0.) + .016 * smooth(-.150, -.215, z) + .006 * smooth(.085, .11, z)
    sole = smax(out - .0005 + .10 * np.clip(.030 - y, 0, 1), np.maximum(y - .050, arch - y), .005)
    if fine:
        lug = np.abs(np.mod(z / .021, 1) - .5) * 2
        sole = sole + .0050 * smooth(.34, .18, lug) * smooth(.026, .018, y) * smooth(-.012, .0, out)
    d = np.minimum(np.minimum(smax(d, .046 - y, .003), welt), sole)
    if not fine:            # laces are baked; the low poly only carries their bulk
        return np.minimum(d, smax(upper - .0052, np.maximum(ax - .030, np.maximum(np.maximum(LACES[0] - .004 - instep(y, z), y - .262), z + .010)), .004))
    lace, eyelet = lacing(x, y, z, upper)
    d = np.minimum(d, lace)
    if fine:
        for s, t in boot_seams(x, ax, y, z):
            d = d + .0014 * groove(s, .0016) - .0008 * stitches(t, s - .005, .0055, .0011)
        d = d - .0009 * stitches(np.arctan2(x, z + .05) * .12, np.where(np.abs(y - .0590) < .004, out - .0010, 1), .0065, .0013)
        d = d - .0007 * crease(fbm(x * 42, y * 42, z * 42, 413, 2)) * (y > .055) - .0003 * noise(x * 380, y * 380, z * 380, 415)
        d = d - .0016 * smooth(.0062, .0050, eyelet) + .0030 * smooth(.0034, .0022, eyelet)
    return d


def boot_seams(x, ax, y, z):
    turn = np.arctan2(x, z) * .06
    return [
        (np.where(z < 0, z + .098 + 5 * x * x, 1), x + y),
        (np.where(z > .0, y - .150 + .45 * ax - .3 * np.clip(z - .03, 0, 1), 1), turn),
        (np.where(y > .15, ax - .050 * (z < 0) - 9 * (z >= 0), 1), y),
        (np.where((z > .03) & (y > .15), ax - .008, 1), y),
        (np.where(y > .28, y - .302, 1), turn),
    ]


def instep(y, z):
    """Height up the lacing, stretched where the instep runs almost level."""
    return y + .85 * np.minimum(z + .060, 0)


def lacing(x, y, z, upper):
    ax, y = np.abs(x), instep(y, z)
    d, e = np.full(x.shape, 1., F), np.full(x.shape, 1., F)
    lift = np.maximum(upper - .0050, 0) + np.minimum(upper, 0)
    for y0, y1 in zip(LACES, LACES[1:]):
        for s in (1, -1):
            t = np.clip((s * x + .027) / .054, 0, 1)
            d = np.minimum(d, length(np.abs(y - (y0 + (y1 - y0) * t)) * .93, lift - .0010 * s, np.maximum(ax - .027, 0)) - .0036)
    for y0 in LACES:
        e = np.minimum(e, length(ax - .0325, y - y0))
    d = np.minimum(d, length(np.abs(y - LACES[0]), lift, np.maximum(ax - .027, 0)) - .0036)
    bow = np.maximum(upper - .0095, 0) + np.minimum(upper - .003, 0)
    for s in (1, -1):
        loop = np.abs(length((s * x - .021) * .72, y - .246 - .25 * (s * x)) - .0125)
        d = np.minimum(d, length(loop, bow) - .0034)
        d = np.minimum(d, length(segment(s * x, y, (.004, .246), (.020, .196)), bow) - .0032)
    front = z < -.01
    return np.where(front, d, 1), np.where(front, e, 1)


def boot_paint(x, y, z, wear):
    ax = np.abs(x)
    upper = boot_upper(x, y, z)
    c = hide(x, y, z, rgb(36, 31, 28), wear, 417, rgb(92, 71, 54))
    for s, t in boot_seams(x, ax, y, z):
        c = mix(c, rgb(122, 92, 66), stitches(t, s - .005, .0055, .0010) * .5)
    lace, eyelet = lacing(x, y, z, upper)
    on = smooth(.0012, .0002, lace)
    red, _, _ = surface('red', x, y, z, wear * .4)
    c = mix(c, red * 1.12 * (1 + .25 * np.sin((x + y) * 2 * np.pi / .0045))[..., None], on)
    m = smooth(.0066, .0056, eyelet) * smooth(.0024, .0034, eyelet) * (1 - on)
    c = mix(c, rgb(158, 122, 84), m)
    s = smooth(.0605, .0575, y)
    sole = rgb(56, 45, 37) * (1 + .5 * fbm(x * 50, y * 50, z * 50, 418, 3))[..., None]
    c = mix(c, mix(sole, rgb(122, 95, 70), np.clip(wear, 0, 1) * .6), s)
    c = mix(c, rgb(98, 79, 60), smooth(.10, .0, y) * smooth(-.15, .35, fbm(x * 35, y * 35, z * 35, 419, 3)) * .5)
    c = mix(c, rgb(132, 103, 76), smooth(.0035, .0010, np.abs(y - .0590)) * .5)
    rough = .56 + .26 * s - .10 * np.clip(wear, 0, 1) + .10 * noise(x * 50, y * 50, z * 50, 420) + .3 * on
    return c, rough, m * .8
