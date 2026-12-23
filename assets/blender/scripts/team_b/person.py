"""Team B head, mohawk and hands."""
from sdf import *
from shapes import ARM_Y, CRADLE, GRIP, mix, rgb
from materials import hide

EYE = (.0315, 1.7150, -.0815)


# -------------------------------------------------------------------- head
def head(x, y, z, fine=False):
    ax = np.abs(x)
    d = ellipsoid(ax, y, z, (0, 1.752, .014), (.078, .093, .098))
    d = smin(d, ellipsoid(ax, y, z, (0, 1.692, -.024), (.0650, .082, .070)), .035)
    d = smin(d, ellipsoid(ax, y, z, (0, 1.643, -.036), (.057, .042, .057)), .028)
    d = smin(d, ellipsoid(ax, y, z, (0, 1.6090, -.077), (.029, .0185, .0190)), .024)            # square chin
    d = smin(d, sphere(ax, y, z, (.0510, 1.6430, -.014), .0190), .026)                          # jaw corners
    d = smin(d, ellipsoid(ax, y, z, (.0470, 1.697, -.063), (.020, .012, .021)), .030)
    d = smin(d, capsule(ax, y, z, (.006, 1.7265, -.0960), (.0480, 1.7345, -.0745), .0100, .0088), .014)  # heavy brow
    d = smax(d, -ellipsoid(ax, y, z, (.0315, 1.7140, -.108), (.0190, .0105, .0180)), .012)
    d = smax(d, -ellipsoid(ax, y, z, (.0530, 1.667, -.086), (.013, .024, .012)), .032)
    nose = chain(ax, y, z, [(0, 1.730, -.0930, .0082), (0, 1.710, -.1050, .0092), (0, 1.6885, -.1140, .0106)], .010)
    nose = smin(nose, sphere(ax, y, z, (.0130, 1.6850, -.1035), .0082), .009)
    d = smin(d, nose, .011)
    d = smax(d, -sphere(ax, y, z, (.0070, 1.6770, -.108), .0036), .004)
    d = smin(d, chain(ax, y, z, [(0, 1.6570, -.0985, .0044), (.012, 1.6560, -.0960, .0038), (.0250, 1.6505, -.0860, .0022)], .004), .007)
    d = smin(d, chain(ax, y, z, [(0, 1.6470, -.0965, .0060), (.012, 1.6470, -.0938, .0048), (.0235, 1.6500, -.0865, .0022)], .004), .007)
    d = d + .0036 * groove(y - mouth(ax), .0016) * smooth(.029, .021, ax) * (z < -.06)
    d = smax(d, -capsule(ax, y, z, (0, 1.6710, -.1060), (0, 1.6625, -.1050), .0022), .005)
    eye = sphere(ax, y, z, EYE, .0128)
    upper = np.maximum(sphere(ax, y, z, (.0315, 1.7155, -.0815), .0150), lid_line(ax) - y - .10 * (z + .095))
    lower = np.maximum(sphere(ax, y, z, (.0315, 1.7145, -.0815), .0144), y - 1.7116)
    d = np.minimum(smin(smin(d, upper, .005), lower, .005), eye)
    ear = ellipsoid(ax - .25 * (z - .01), y, z, (.0785, 1.7030, .012), (.0085, .0310, .0190))
    ear = smax(ear, -ellipsoid(ax - .25 * (z - .01), y, z, (.0880, 1.7070, .009), (.0100, .0215, .0125)), .004)
    d = smin(d, ear, .007)
    neck = capsule(x, y, z, (0, 1.46, .022), (0, 1.66, .014), .068, .060)
    neck = smin(neck, capsule(ax, y, z, (.014, 1.51, -.044), (.050, 1.66, .010), .012, .014), .02)
    d = smin(d, neck, .024)
    if fine:
        brow = brow_mask(ax, y, z)
        d = d - brow * (.0020 + .0004 * noise(ax * 330 + y * 300, y * 120, 0, 511))
        for k, amp in ((1.752, 1.), (1.763, .9), (1.774, .6)):
            d = d + .0014 * amp * groove(y - k - .0022 * np.sin(x * 60 + k * 90) + .10 * ax, .0015) * smooth(.050, .02, ax) * (z < -.05)
        d = d + .0020 * groove(ax - .0055 - (y - 1.735) * .30, .0015) * bump(y, 1.738, .010) * (z < -.07)     # scowl
        fold = (ax - .019) - (1.684 - y) * .55
        d = d + .0020 * groove(fold, .0024) * bump(y, 1.668, .015) * (z < -.06)
        d = d + .0013 * groove(y - 1.7050 - (ax - .0315) ** 2 * 14, .0016) * smooth(.017, .010, np.abs(ax - .0315)) * (z < -.07)
        d = d - .00013 * noise(x * 420, y * 420, z * 420, 515) * (eye > .001)
        d = d - .00025 * shaved(ax, y, z) * noise(x * 700, y * 700, z * 700, 516)
    return d


def mouth(ax):
    return 1.6518 - 2.6 * ax * ax


def lid_line(ax):
    """Upper lid pulled down by the frown, lowest at the nose."""
    return 1.7174 + .16 * (ax - .0315)


def brow_mask(ax, y, z):
    arch = 1.7232 + .27 * np.clip(ax - .010, 0, .034) - .35 * np.clip(ax - .046, 0, 1)
    return smooth(.0072, .0040, np.abs(y - arch)) * smooth(.006, .010, ax) * smooth(.058, .048, ax) * (z < -.045)


def shaved(ax, y, z):
    """Clipped hair on the sides, running into the beard in front of the ear."""
    line = np.interp(z, [-.075, -.055, -.040, -.022, -.006, .006, .030, .060, .11], [1.812, 1.790, 1.762, 1.735, 1.690, 1.738, 1.730, 1.660, 1.645]).astype(F)
    return smooth(-.004, .010, y - line - .003 * noise(ax * 130, y * 130, z * 130, 517)) * smooth(-.074, -.056, z)


def head_paint(x, y, z, wear):
    ax = np.abs(x)
    f = smooth(-.030, -.060, z)
    base = rgb(186, 131, 103) * (1 + .13 * fbm(x * 45, y * 45, z * 45, 521, 3) + .06 * noise(x * 500, y * 500, z * 500, 522))[..., None]
    ruddy = bump(ax, .046, .018) * bump(y, 1.692, .014) + bump(ax, 0, .015) * bump(y, 1.688, .012) + (ax > .073) * .6
    c = mix(base, rgb(168, 88, 68), np.clip(ruddy, 0, 1) * .26 * np.maximum(f, ax > .07))
    c = mix(c, rgb(98, 60, 46), bump(ax, .030, .019) * bump(y, 1.7130, .013) * f * .80)
    c = mix(c, rgb(112, 74, 58), smooth(.0, .5, fbm(x * 28, y * 28, z * 28, 523, 3)) * .30)                 # grime
    c = mix(c, rgb(104, 60, 46), bump(ax, .0, .004) * bump(y, 1.738, .010) * f * .35)
    jaw = smooth(1.692, 1.668, y - .30 * np.clip(ax - .02, 0, 1) - .10 * np.clip(z + .02, -.03, .05)) * smooth(1.575, 1.598, y) * smooth(.026, -.006, z)
    burn = bump(z, -.012, .012) * smooth(.055, .066, ax) * smooth(1.655, 1.67, y) * smooth(1.76, 1.72, y)
    clear = np.maximum(smooth(.0045, .0015, np.abs(y - mouth(ax)) - .0032) * smooth(.028, .022, ax), bump(ax, .046, .011) * bump(y, 1.680, .012) * .8)
    speck = .62 + .42 * noise(x * 620, y * 420, z * 620, 524)
    c = mix(c, rgb(58, 43, 36), np.clip(np.maximum(jaw * (1 - clear), burn), 0, 1) * np.clip(speck + .10, 0, 1) * .80)
    c = mix(c, rgb(140, 78, 66), smooth(.0062, .0036, np.abs(y - mouth(ax) + .001)) * smooth(.026, .020, ax) * f * .75)
    c = mix(c, rgb(48, 24, 20), groove(y - mouth(ax), .0014) * smooth(.028, .022, ax) * f)
    cut = shaved(ax, y, z)
    shell = ellipsoid(ax - .25 * (z - .01), y, z, (.0785, 1.7030, .012), (.0085, .0310, .0190))
    c = mix(c, rgb(96, 54, 42), smooth(-.0012, -.0045, shell) * (ax > .076) * .8)      # inside the ear
    patch = .78 + .30 * fbm(x * 40, y * 40, z * 40, 526, 3) + .22 * noise(x * 700, y * 700, z * 700, 516)
    cut = cut * (1 - smooth(.003, .0, shell))
    c = mix(c, rgb(82, 65, 56), cut * np.clip(patch, 0, 1) * .84)
    strands = .75 + .45 * noise(ax * 330 + y * 300, y * 120, 0, 511)
    c = mix(c, rgb(30, 23, 20), brow_mask(ax, y, z) * (.72 + .28 * strands))
    ex, ey = ax - EYE[0], y - EYE[1]
    eye = (sphere(ax, y, z, EYE, .0128) < .0007) & (z < -.08) & (np.abs(ey) < .0052)
    r = length(np.abs(x) - .0308, ey)
    e = mix(np.broadcast_to(rgb(112, 100, 90), c.shape), rgb(56, 38, 27), smooth(.0068, .0060, r))
    e = mix(e, rgb(10, 9, 9), smooth(.0030, .0024, r))
    c = np.where(eye[..., None], e, c)
    c = mix(c, rgb(28, 18, 15), smooth(.0018, .0005, np.abs(y - lid_line(ax) - .0003)) * smooth(.0170, .013, np.abs(ex)) * (z < -.085) * .95)
    c = mix(c, c * .70, np.clip(-wear, 0, 1) * .5)
    rough = .70 + .10 * noise(x * 80, y * 80, z * 80, 527) + .18 * cut
    return c, np.where(eye, .18, rough), np.zeros_like(x)


# ----------------------------------------------------------------- mohawk
def grow_locks():
    """Thick wavy locks: brow locks tumble forwards, the rest sweep up and back."""
    rng = np.random.default_rng(11)
    deg_ = [-60, -42, -15, 20, 60, 90, 120]
    out = []
    for i, deg in enumerate(np.arange(-60, 121, 10.)):
        half = np.interp(deg, deg_, [.024, .040, .042, .040, .031, .020, .003])
        rise = np.interp(deg, deg_, [.026, .046, .050, .044, .038, .032, .014])
        sweep = np.interp(deg, deg_, [-.034, -.024, .008, .026, .030, .030, .026])
        width = np.interp(deg, deg_, [.0125, .0145, .0145, .0140, .0130, .0115, .0085])
        for u in ((-1, -.36, .36, 1) if i % 2 == 0 else (-.90, -.45, 0, .45, .90)):
            a = np.radians(deg + rng.uniform(-4, 4))
            n, b = np.array([np.cos(a), np.sin(a)]), np.array([-np.sin(a), np.cos(a)])      # outwards, backwards in (y, z)
            x0 = u * half + rng.uniform(-.003, .003)
            root = np.array([1.752 + .093 * n[0], .014 + .098 * n[1]]) - n * (.008 + 5.5 * x0 * x0)
            r, s = rise * rng.uniform(.82, 1.12) * (1 - .18 * abs(u)), sweep * rng.uniform(.8, 1.25)
            bend = rng.uniform(-.007, .007)
            path = [(x0, root, 1.), (x0 * 1.06 + bend, root + n * (r * .62 + .006) - b * s * .10, 1.),
                    (x0 * 1.12 + bend * .4, root + n * (r + .004) + b * s * .45, .80), (x0 * 1.10 - bend, root + n * (r * .92) + b * s * 1.30, .22)]
            out.append([(x, *p, width * w) for x, p, w in path])
    return out


LOCKS = grow_locks()


def mohawk_field(x, y, z):
    """Distance to the hair plus a strand coordinate that runs along each lock."""
    d, best = np.full(x.shape, 1., F), np.full(x.shape, 1., F)
    grain = [np.zeros(x.shape, F) for _ in range(3)]
    for i, lock in enumerate(LOCKS):
        run = 0.
        for a, b in zip(lock, lock[1:]):
            a3, e = np.array(a[:3]), np.array(b[:3]) - np.array(a[:3])
            size = np.linalg.norm(e)
            q = capsule(x, y, z, a[:3], b[:3], a[3], b[3])
            near = q < best
            if near.any():
                e = e / size
                side = np.cross(e, [0, 0, 1.]) + 1e-6
                side /= np.linalg.norm(side)
                up = np.cross(e, side)
                px, py, pz = x[near] - F(a3[0]), y[near] - F(a3[1]), z[near] - F(a3[2])
                t = px * e[0] + py * e[1] + pz * e[2]
                g1, g2 = px * side[0] + py * side[1] + pz * side[2], px * up[0] + py * up[1] + pz * up[2]
                g = np.sqrt(g1 * g1 + g2 * g2) + 1e-5
                grain[0][near], grain[1][near], grain[2][near] = g1 / g * 3.6 + i * 3.1, g2 / g * 3.6, (run + t) * 16
            best = np.minimum(best, q)
            d = smin(d, q, .0105)
            run += size
    d = smax(d, -ellipsoid(x, y, z, (0, 1.752, .014), (.070, .085, .090)), .002)
    return d, noise(*grain, 531) * .65 + noise(grain[0] * 2.3, grain[1] * 2.3, grain[2] * 1.3, 532) * .45


def mohawk(x, y, z, fine=False):
    d, s = mohawk_field(x, y, z)
    return d - .0011 * s if fine else d


def mohawk_paint(x, y, z, wear):
    _, s = mohawk_field(x, y, z)
    c = rgb(25, 21, 19) * (1 + .60 * s)[..., None]
    c = mix(c, rgb(66, 53, 45), np.clip(wear * .4 + .25 * s, 0, 1) * .40)
    return mix(c, rgb(9, 8, 8), np.clip(-wear * 1.2, 0, 1) * .85), .70 + .10 * s, np.zeros_like(x)


# ------------------------------------------------------------------- hands
GLOVE_END = -.108          # hand-space Y of the glove's wrist edge
FOREARM = [(0, -.290, 0, .0500), (0, -.235, 0, .0490), (.002, -.165, -.006, .0420)]
FIST = dict(GRIP, wrist=FOREARM + [(.012, -.120, -.024, .0355), (.026, -.085, -.046, .0320)])
OPEN = dict(CRADLE, wrist=FOREARM + [(.0, -.115, -.008, .0355), (.0, -.066, -.012, .0320)])


def hand_sdf(H, outward):
    ox = np.array(outward, F)
    digits_of = H['fingers'] + [H['thumb']]

    def palm_of(x, y, z):
        palm = np.min([box(x, y, z, c, h, r) for c, h, r in H['palm']], axis=0)
        return smin(palm, chain(x, y, z, H['wrist'], .02), .03)

    def cover(x, y, z, palm):
        """Signed distance to the glove's edge: negative on leather, positive on skin."""
        d, best = np.full(x.shape, 1e3, F), np.full(x.shape, 1e3, F)
        for f in digits_of:
            along, near, run = np.zeros(x.shape, F), np.full(x.shape, 1e3, F), 0.
            for a, b in zip(f, f[1:]):
                a3, b3 = np.array(a[:3], F), np.array(b[:3], F)
                size = np.linalg.norm(b3 - a3)
                t = ((x - a3[0]) * (b3[0] - a3[0]) + (y - a3[1]) * (b3[1] - a3[1]) + (z - a3[2]) * (b3[2] - a3[2])) / size
                q = capsule(x, y, z, a[:3], b[:3], .010)
                along = np.where(q < near, run + np.clip(t, 0 if run else -1, size), along)
                near = np.minimum(near, q)
                run += size
            first = np.linalg.norm(np.array(f[1][:3]) - np.array(f[0][:3]))
            d = np.where(near < best, along - first - .008, d)
            best = np.minimum(best, near)
        d = np.where(palm < best - .004, -.05, d)
        return np.maximum(d, GLOVE_END - y + .0025 * noise(x * 60, 0, z * 60, 540))

    def studs(x, y, z):
        """Domed knuckle studs, with padded ribs behind the fingers."""
        k, p = np.full(x.shape, 1., F), np.full(x.shape, 1., F)
        for f in H['fingers']:
            a, b = np.array(f[0][:3], F), np.array(f[1][:3], F)
            c = a + ox * f[0][3] * .80 + (b - a) * .05
            k = np.minimum(k, length(x - c[0], y - c[1], z - c[2]) - .0086)
            c = a * .42 + b * .58 + ox * f[1][3] * .72
            p = np.minimum(p, length(x - c[0], y - c[1], z - c[2]) - .0076)
        return k, p

    def strap_of(y):
        return np.abs(y - GLOVE_END - .020) - .0125

    def sdf(x, y, z, fine=False):
        palm = palm_of(x, y, z)
        d = smin(palm, np.min([chain(x, y, z, f, .008 if f is H['thumb'] else .006) for f in digits_of], axis=0), .012)
        g = cover(x, y, z, palm)
        d = d - smooth(.0012, -.0012, g) * .0030
        d = d - .0034 * smooth(.0015, -.0010, strap_of(y))
        k, p = studs(x, y, z)
        d = smin(smin(d, k, .003), p, .004)
        if fine:
            glove = smooth(.0012, -.0012, g)
            d = d - .0011 * bump(g, -.0024, .0013) - .0006 * stitches(x + y + z, g + .0060, .005, .0010)
            d = d - glove * (.0011 * crease(fbm(x * 75, y * 75, z * 75, 541, 2)) + .00025 * noise(x * 420, y * 420, z * 420, 543))
            back = (x * ox[0] + y * ox[1] + z * ox[2]) > .010
            for t in (-.022, -.036, -.050, -.064):          # quilted back of the hand
                d = d + .0016 * groove(y - t, .0014) * back * glove
            d = d - .0008 * stitches(x + z, strap_of(y) + .003, .005, .0010)
            d = d - (1 - glove) * (.0003 * noise(x * 300, y * 300, z * 300, 544) + .0010 * crease(noise(x * 26, y * 9, z * 26, 545)) * smooth(-.11, -.14, y))
        return d

    def paint(x, y, z, wear):
        g = cover(x, y, z, palm_of(x, y, z))
        glove = smooth(.0008, -.0008, g)
        skin = rgb(186, 130, 102) * (1 + .15 * fbm(x * 60, y * 60, z * 60, 551, 3))[..., None]
        skin = mix(skin, rgb(108, 66, 50), np.clip(-wear, 0, 1) * .7)
        skin = mix(skin, rgb(112, 80, 62), smooth(.05, .45, fbm(x * 30, y * 24, z * 30, 552, 3)) * .35)
        skin = mix(skin, rgb(70, 50, 40), smooth(.45, .75, noise(x * 420, y * 90, z * 420, 553)) * smooth(-.12, -.15, y) * .35)
        tips = np.min([length(x - f[-1][0], y - f[-1][1], z - f[-1][2]) for f in digits_of], axis=0)
        skin = mix(skin, rgb(186, 108, 86), smooth(.020, .006, tips) * .4)
        lea = hide(x, y, z, rgb(38, 34, 32), wear, 556, rgb(112, 88, 68))
        k, p = studs(x, y, z)
        lea = mix(lea, rgb(27, 25, 24), smooth(.002, -.001, p) * .6)
        stud = smooth(.0015, .0, k)
        lea = mix(lea, rgb(92, 88, 82), stud * .8)
        return mix(skin, lea, glove), .58 * (1 - glove) + glove * (.54 - .14 * np.clip(wear, 0, 1) - .12 * stud), glove * stud * .7
    return sdf, paint
