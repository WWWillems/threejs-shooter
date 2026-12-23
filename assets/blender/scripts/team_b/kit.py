"""Team B gear: harness, chest rig, pouches, belt, thigh rigs, knee pads, red cloths."""
from sdf import *
from shapes import ARM_Y
from materials import Gear, pouch, ring
from clothes import LEG_X, boxloft, leg, seat, shell, sleeve, torso, under

BELT_Y = 1.088


def local(x, y, z, c, turn):
    """Upright frame at c whose outward axis points `turn` radians away from straight ahead."""
    s, k = np.sin(turn), np.cos(turn)
    return (x - c[0]) * k + (z - c[2]) * s, y - c[1], (x - c[0]) * s - (z - c[2]) * k


def strap(base, across, half, lift=.0065, thick=.0050, r=.003):
    """A band of `half` width lying `lift` above the surface `base`."""
    return smax(np.abs(base - lift) - thick, np.abs(across) - half, r)


# ----------------------------------------------------------------- harness
FRONT_X = profile([(1.28, .172), (1.42, .174), (1.52, .170), (1.60, .164)])
BACK_X = profile([(1.14, .160), (1.30, .160), (1.45, .168), (1.60, .164)])


def harness(x, y, z, fine):
    ax = np.abs(x)
    base = shell(x, y, z)
    front = z < .0
    u = ax - np.where(front, FRONT_X(y), BACK_X(y))
    low = np.where(front, 1.300, 1.160)
    main = smax(strap(base, u, .0215), low - y, .003)
    pad = smax(strap(base, u, .0275, .0115, .0065, .005), np.where(front, 1.462, 1.420) - y, .005)
    tail = smax(strap(base, u, .0150, .0140, .0035), np.maximum(np.where(front, 1.335, 1.205) - y, y - np.where(front, 1.415, 1.300)), .003)
    ribs = np.maximum(ax - .30, .150 - ax)                         # webbing round the flanks only
    flank = torso(x, y, z)
    out = [
        ('leather', main, (y, np.abs(u) - .0170)),
        ('leather', pad, (y, np.abs(u) - .0225)),
        ('dark leather', tail, (y, np.abs(u) - .0110)),
        ('webbing', smax(strap(flank, y - 1.205, .0190), ribs, .003), (ax + z, np.abs(y - 1.205) - .0150)),
        ('webbing', smax(strap(flank, y - 1.292, .0120), ribs, .003), None),
        ('dark leather', smax(strap(flank, z - .012, .0190, .0120, .0040), np.maximum(np.abs(y - 1.245) - .068, .15 - ax), .003), (y, np.abs(z - .012) - .0145)),
    ]
    if fine:
        for face, y0 in ((front, 1.500), (front, 1.412), (~front, 1.440), (~front, 1.302)):
            lift = .0205 if y0 > 1.43 else .0165
            out.append(('steel', np.where(face, ring(u, y - y0, base - lift, .0185, .0125, .0026), 1), None))
            out.append(('dark leather', np.where(face, smax(strap(base, u, .020, lift - .002, .0030), np.abs(y - y0) - .0045, .002), 1), None))
        for y0 in (1.205, 1.292):
            out.append(('steel', np.where(ax > .15, ring(z - .012, y - y0, flank - .0165, .0130, .0125, .0020), 1), None))
        out.append(('steel', np.where(front, length(u, y - 1.555, (base - .018) * 1.5) - .0050, 1), None))
        out.append(('steel', np.where(~front, length(u, y - 1.505, (base - .018) * 1.5) - .0050, 1), None))
    return out


# --------------------------------------------------------------- chest rig
MAGS = (-.056, .0, .056)


def chest_rig(x, y, z, fine):
    ax = np.abs(x)
    base = np.where(z < .02, under(x, y, z), .3)
    out = [
        ('webbing', smax(np.abs(base - .0050) - .0055, rect(x, y, 0, 1.268, .118, .080, .012), .004), (x, np.abs(y - 1.268) - .074)),
        ('leather', smax(strap(base, y - 1.386, .0165, .0065, .0055), ax - .125, .003), (x, np.abs(y - 1.386) - .0125)),
        ('dark leather', smax(strap(base, ax - .064, .0110, .0080, .0050), np.maximum(1.335 - y, y - 1.500), .003), (y, np.abs(ax - .064) - .0075)),
        ('dark leather', smax(strap(base, x, .0120, .0125, .0040), np.abs(y - 1.386) - .0230, .003), None),
    ]
    for cx in MAGS:
        out += pouch(x - cx, y - 1.268, base - .010, .0225, .068, .0145, fine, ribs=False)
        out.append(('dark leather', smax(np.abs(base - .0400) - .0035, rect(x, y, cx, 1.228, .0140, .0150, .004), .002), None))
        if fine:
            out.append(('steel', length(x - cx, y - 1.216, (base - .0435) * 1.4) - .0036, None))
    if fine:
        out.append(('steel', ring(ax - .064, y - 1.418, base - .0140, .0125, .0085, .0018), None))
        out.append(('steel', length(x, y - 1.386, (base - .0170) * 1.5) - .0042, None))
    return out


# ---------------------------------------------------------------- pouches
def pouches(x, y, z, fine):
    ax = np.abs(x)
    out = []
    for c, turn, hw, hh, ht in (((.171, 1.228, -.122), .30, .0400, .084, .0255),
                                ((.213, 1.226, -.062), 1.22, .0340, .080, .0225),
                                ((.206, 1.216, .078), 2.05, .0330, .074, .0210)):
        u, v, w = local(ax, y, z, c, turn)
        out += pouch(u, v, w, hw, hh, ht, fine)
    return out


# ------------------------------------------------------------------- belt
def belt(x, y, z, fine):
    ax, v = np.abs(x), y - BELT_Y
    base = under(x, y, z)
    turn = np.arctan2(x, -z) * .16
    out = [('leather', strap(base, v, .0325, .0085, .0060), (turn, np.abs(v) - .0275))]
    front, back = np.where(z < 0, base, .3), np.where(z > 0, base, .3)
    out += [
        ('leather', smax(strap(front, x + .078, .0085, .0150, .0040), np.abs(v) - .0365, .003), None),
        ('dark leather', smax(strap(back, x, .0300, .0155, .0045), np.abs(v) - .0360, .003), (v, np.abs(x) - .0250)),
        ('dark leather', smax(strap(back, ax - .095, .0105, .0155, .0045), np.maximum(-.052 - v, v - .040), .003), None),
    ]
    frame = np.where(z < 0, length(rect(x, v, 0, 0, .0370, .0365, .009), base - .0170) - .0052, 1)
    out.append(('steel', frame, None))
    if fine:
        out.append(('steel', np.where(z < 0, capsule(x, v, base, (.036, 0, .0190), (-.034, 0, .0205), .0036), 1), None))
        for hx in (.060, .078, -.022, -.050):
            out.append(('steel', np.where(z < 0, length(length(x - hx, v) - .0042, base - .0150) - .0013, 1), None))
        out.append(('steel', np.where(z > 0, length(ax - .095, v + .038, (base - .021) * 1.5) - .0042, 1), None))
    return out


# --------------------------------------------------------------- knee pads
RIVETS = [(.036, .064), (.044, .028), (.046, -.022), (.034, -.056)]


def knee_pads(x, y, z, fine):
    ax = np.abs(x)
    base = leg(ax, y, z)
    a = np.arctan2(ax - LEG_X(y), -(z - .006))
    u, v = a * .100, y - .548
    pad = smax(np.abs(base - .0100) - .0125, rect(u, v, 0, 0, .074, .102, .056), .009)
    dome = np.clip(1 - (u / .060) ** 2 - (v / .090) ** 2, 0, 1)
    plate = smax(np.abs(base - .0240 - .0100 * dome) - .0050, rect(u, v, 0, .004, .054, .080, .042), .005)
    back = .062 - np.abs(u)
    out = [
        ('rubber', pad, (u + v, rect(u, v, 0, 0, .074, .102, .056) + .008)),
        ('plate', plate, None),
        ('rubber', smax(strap(base, v - .030, .0240, .0080, .0060), back, .003), (u, np.abs(v - .030) - .0195)),
        ('leather', smax(strap(base, u - .086, .0130, .0145, .0050), np.abs(v - .030) - .0290, .003), None),
    ]
    if fine:
        for ru, rv in RIVETS:
            out.append(('steel', length(np.abs(u) - ru, v - .004 - rv, (base - .0290 - .0100 * dome) * 1.3) - .0044, None))
        out.append(('steel', length(u, v - .072, (base - .0310) * 1.3) - .0040, None))
        out.append(('steel', ring(u - .086, v - .030, base - .0200, .0090, .0190, .0022), None))
    return out


# ------------------------------------------------------------- thigh rigs
LEAN = .17


def thigh_frame(ax, y, z, c):
    """(forwards, up, outwards) for gear on the outside of the leg, leaning with it."""
    s, k = np.sin(LEAN), np.cos(LEAN)
    dx, dy = ax - c[0], y - c[1]
    return -(z - c[2]), dy * k - dx * s, dx * k + dy * s


def drops(x, y, z, fine, spots):
    """Straps that hang the thigh rig off the belt."""
    base = seat(x, y, z)
    out = []
    for z0, half, low in spots:
        out.append(('dark leather', smax(strap(base, z - z0, half, .0080, .0045), np.maximum(low - y, np.maximum(y - 1.075, .10 - np.abs(x))), .003),
                    (y, np.abs(z - z0) - half + .004)))
        if fine:
            out.append(('steel', np.where(np.abs(x) > .1, ring(z - z0, y - .985, base - .0140, half + .002, .0100, .0019), 1), None))
    return base, out


def holster(x, y, z, fine):
    """Right thigh: drop-leg holster with a pistol, spare mags and a leg strap."""
    x = np.where(x > 0, x, -1.)
    ax = np.abs(x)
    base, out = drops(x, y, z, fine, ((.022, .0150, .870), (-.050, .0110, .930)))
    u, v, w = thigh_frame(ax, y, z, (.246, .826, .004))
    grip = capsule(u, v, w, (-.022, .080, .026), (-.052, .140, .026), .0165, .0150)
    slide = box(u, v, w, (.004, .092, .026), (.036, .022, .0140), .005)
    taper = .040 + .10 * np.clip(v, -.1, .1)
    body = smax(box(u, v, w, (0, -.005, .024), (.050, .100, .0205), .010), np.abs(u) - taper, .008)
    out += [
        ('dark leather', body, (v, np.abs(np.abs(u) - taper) - .006)),
        ('leather', box(u, v, w, (0, .030, .026), (.044, .0130, .0235), .004), (u, np.abs(v - .030) - .009)),
        ('leather', box(u, v, w, (0, -.050, .026), (.038, .0110, .0230), .004), None),
        ('rubber', np.minimum(grip, slide), None),
    ]
    out += pouch(*(lambda p: (p[0] - .072, p[1] - .010, p[2]))(thigh_frame(ax, y, z, (.226, .826, .004))), .0230, .066, .0150, fine, ribs=False)
    tilt = y - (.795 + .36 * (ax - .15))
    ring_ = np.where(x > 0, base, .3)
    out.append(('leather', smax(strap(ring_, tilt, .0165, .0085, .0055), y - .90, .003), (np.arctan2(ax - .14, -z) * .1, np.abs(tilt) - .0120)))
    out.append(('dark leather', np.where(z < 0, smax(strap(ring_, tilt, .0215, .0150, .0050), np.abs(ax - .175) - .0135, .003), 1), None))
    if fine:
        out.append(('steel', np.where(z < 0, ring(ax - .175, tilt, ring_ - .0205, .0130, .0165, .0022), 1), None))
        for su, sv in ((.030, .030), (-.030, .030), (.0, -.050)):
            out.append(('steel', length(u - su, v - sv, (w - .0500) * 1.4) - .0042, None))
    return out


def cargo(x, y, z, fine):
    """Left thigh: the big studded cargo pocket under two drop pouches."""
    x = np.where(x < 0, x, 1.)
    x = np.where(x < 0, x, 1.)
    ax = np.abs(x)
    base, out = drops(x, y, z, fine, ((.030, .0130, .880), (-.036, .0130, .880)))
    base = np.where(x < 0, base, .3)
    u, v, w = thigh_frame(ax, y, z, (.236, .790, -.004))
    body = box(u, v, w, (0, -.004, .020), (.062, .082, .0210), .010)
    flap = box(u, v, w, (0, .058, .024), (.067, .028, .0225), .008)
    out += [
        ('webbing', body, (v, np.abs(np.abs(u) - .056))),
        ('leather', flap, (u, np.abs(np.abs(v - .058) - .022))),
    ]
    for s in (-.028, .024):
        out.append(('leather', box(u, v, w, (s, .004, .0445), (.0095, .036, .0050), .003), (v, np.abs(np.abs(u - s) - .0065))))
        out.append(('webbing', box(u, v, w, (s, -.050, .041), (.0200, .030, .0060), .005), None))
    for s, t in ((-.034, .955), (.034, .950)):
        q = thigh_frame(ax, y, z, (.208, t, -.002))
        out += pouch(q[0] - s, q[1], q[2], .0245, .046, .0145, fine, ribs=False)
    tilt = y - (.770 + .30 * (ax - .15))
    out.append(('webbing', smax(strap(base, tilt, .0140, .0075, .0050), y - .90, .003), None))
    if fine:
        for su in (-.050, -.018, .014, .050):
            out.append(('steel', length(u - su, v - .050, (w - .0470) * 1.4) - .0040, None))
        for s in (-.028, .024):
            out.append(('steel', length(u - s, v + .024, (w - .0500) * 1.4) - .0034, None))
    return out


# ------------------------------------------------------------- red cloths
RAG = [(-.014, .004), (.014, .004), (.034, -.080), (.062, -.180), (.052, -.235), (.032, -.205), (.010, -.322), (-.010, -.246), (-.032, -.280),
       (-.062, -.190), (-.034, -.085)]


def hip_cloth(x, y, z, fine):
    """The rag knotted to the back right of the belt."""
    u, v, w = local(x, y, z, (.160, 1.064, .148), np.pi - .34)
    u = -u
    t = np.clip(-v / .30, 0, 1.1)
    # Pleats fan out from the knot and turn over near the ragged corners.
    fan = u / (.030 + .19 * np.clip(t, 0, 1.1))
    fold = .0130 * smooth(.0, .55, t) * np.sin(fan * 13 + .8 * noise(u * 14, v * 7, 0, 431) + .6)
    if fine:
        fold = fold + .0022 * np.sin(fan * 31 + 2)
    sheet = np.abs(w - .014 - .034 * t - fold) * .62 - .0042
    d = smax(sheet, polygon(u, v, RAG), .004)
    knot = smin(ellipsoid(u, v, w, (0, -.004, .014), (.0165, .0190, .0150)), ellipsoid(u, v, w, (.006, .020, .012), (.0120, .0140, .0110)), .008)
    knot = knot - .0022 * crease(noise(u * 70, v * 50, w * 70, 432))
    out = [('red', np.minimum(d, knot), None)]
    out.append(('dark leather', smax(np.abs(w - .004) - .0050, rect(u, v, 0, .030, .0140, .0260, .006), .003), None))
    if fine:
        out.append(('steel', length(u, v - .040, (w - .0100) * 1.4) - .0055, None))
    return out


def armband(x, y, z, fine):
    """Red rag tied round the left sleeve, ends hanging."""
    x = np.where(x < 0, x, 1.)
    ax = np.abs(x)
    a = np.arctan2(z, y - ARM_Y)
    s = ax - .374
    base = sleeve(ax, y, z)
    wrap = noise(ax * 60 + np.sin(a) * 1.6, np.cos(a) * 1.5, np.sin(a) * 1.5, 441)
    half = .0280 + .0050 * noise(np.cos(a) * 2, np.sin(a) * 2, 3, 442)
    pleat = np.sin(s * 2 * np.pi / .0165 + 2.6 * noise(np.cos(a) * 1.6, np.sin(a) * 1.6, 5, 444))
    band = smax(np.abs(base - .0085) - .0080 - .0022 * crease(wrap) - .0024 * pleat, np.abs(s) - half, .006)
    knot = ellipsoid(ax, y, z, (.374, 1.373, -.030), (.0200, .0170, .0190)) - .002 * crease(noise(x * 70, y * 60, z * 70, 443))
    out = band = smin(band, knot, .008)
    for sx, sz, low, lean in ((-.010, -.036, 1.256, .16), (.012, -.020, 1.288, -.22)):
        t = np.clip((1.375 - y) / .11, 0, 1.2)
        cu = s - sx - lean * (1.375 - y)
        ripple = .0080 * np.sin(cu * 190 + y * 40)
        tail = smax(np.abs(z - sz - ripple - .012 * t) * .8 - .0036, np.maximum(np.abs(cu) - .0100 - .0070 * t, np.maximum(low + 1.4 * np.abs(cu - .004) - y, y - 1.375)), .003)
        out = np.minimum(out, tail)
    return [('red', out, None)]


GEAR = {k: Gear(v) for k, v in dict(harness=harness, chest_rig=chest_rig, pouches=pouches, belt=belt, knee_pads=knee_pads,
                                   holster=holster, cargo=cargo, hip_cloth=hip_cloth, armband=armband).items()}
