"""Small city bus at the end of its shift. 5.95 x 2.26 x 2.6 m, roof unit included."""
from kit import *

SIDE = Outline([(-2.82, .33), (-2.90, .42), (-2.92, .66), (-2.90, 1.22), (-2.865, 1.32), (-2.71, 2.16), (-2.61, 2.38), (-2.40, 2.475),
                (-2.1, 2.50), (2.50, 2.50), (2.76, 2.43), (2.86, 2.22), (2.90, 1.2), (2.915, .70), (2.90, .42), (2.82, .33)], .035)
WIDTH = profile([(-2.93, .90), (-2.80, 1.02), (-2.5, 1.10), (-2.1, 1.12), (2.4, 1.12), (2.70, 1.095), (2.93, .98)], .10)
TUCK = profile([(.3, -.03), (.5, 0), (1.22, 0), (1.35, -.008), (2.15, -.055), (2.5, -.11)], .08)
AXLES, R, ARCH = (-1.50, 1.62), .405, .475
BELT = 1.175

BAYS = [(-1.92 + i * .745, -1.92 + i * .745 + .675) for i in range(6)]
WINDOWS = [Outline([(a, 1.27), (a, 2.03), (b, 2.03), (b, 1.27)], .035, .007) for a, b in BAYS]
DRIVER = Outline([(-2.60, 1.20), (-2.50, 2.03), (-2.02, 2.03), (-2.02, 1.20)], .035, .007)
FRONT_GLASS = Outline([(-.94, 1.33), (-.86, 2.05), (.86, 2.05), (.94, 1.33)], .045, .007)
REAR_GLASS = Outline([(-.78, 1.42), (-.72, 2.05), (.72, 2.05), (.78, 1.42)], .06, .007)
SIGN = Outline([(-.66, 2.145), (-.66, 2.345), (.66, 2.345), (.66, 2.145)], .012, .005)
HEADLAMP = Outline([(.58, .77), (.58, .93), (.96, .93), (.96, .77)], .022, .005)
TAIL = Outline([(.80, .82), (.80, 1.24), (.97, 1.24), (.97, .82)], .022, .005)


def arches(ax, y, z):
    return np.min([np.maximum(length(z - a, y - .43) - ARCH, .72 - ax) for a in AXLES], axis=0)


def shell(x, y, z):
    ax = np.abs(x)
    d = smax(SIDE(z, y), ax - WIDTH(z) - TUCK(y), .17)
    return d - .020 * smooth(.60, .57, y) * smooth(2.55, 2.62, np.abs(z))


def leaves(z, y):
    """The two leaves of the passenger door, front right."""
    return np.minimum(rect(z, y, -2.475, 1.21, .125, .82, .02), rect(z, y, -2.205, 1.21, .125, .82, .02))


def leaf_glass(z, y):
    d = 1.
    for at in (-2.475, -2.205):
        d = np.minimum(d, np.minimum(rect(z, y, at, 1.62, .080, .33, .03), rect(z, y, at, .83, .080, .30, .03)))
    return d


def body(x, y, z, fine=False):
    ax, az = np.abs(x), np.abs(z)
    d = shell(x, y, z)
    rim = np.min([np.abs(length(z - a, y - .43) - ARCH - .014) for a in AXLES], axis=0)
    d = smax(d - .012 * np.exp(-(rim / .026) ** 2) * smooth(.8, 1.0, ax), -arches(ax, y, z), .012)
    if not fine:
        return d
    flank = smooth(.10, .06, WIDTH(z) + TUCK(y) - ax) * smooth(2.36, 2.30, y)
    right, left = smooth(-.01, .01, x), smooth(.01, -.01, x)
    nose, tail = smooth(-2.62, -2.66, z), smooth(2.74, 2.78, z)
    dent = 0
    for w in WINDOWS:
        dent = dent + .009 * within(w(z, y), .010) * flank - .006 * gap(np.abs(w(z, y) - .014), .007) * flank
        dent = dent - .010 * gap(y - 1.80, .009) * within(w(z, y)) * flank                # sliding vent
    dent = dent + .009 * within(DRIVER(z, y), .010) * flank * left
    dent = dent + .012 * gap(np.abs(leaves(z, y)), .007) * flank * right + .012 * within(leaf_glass(z, y), .005) * flank * right
    dent = dent - .012 * gap(y - BELT, .016) * flank * (1 - right * smooth(-2.05, -2.08, z))      # rub rails
    dent = dent - .010 * gap(y - .74, .014) * flank * (1 - right * smooth(-2.05, -2.08, z))
    for at in (-.62, .13, .88, 2.25):                                                    # riveted skirt panels
        dent = dent + .005 * gap(z - at) * flank * smooth(1.15, 1.13, y)
    studs = smooth(.35, .75, np.cos(z * 2 * np.pi / .085)) * gap(np.minimum(np.abs(y - 1.115), np.abs(y - 2.13)), .009)
    dent = dent - .004 * studs * flank
    dent = dent + .008 * gap(np.abs(rect(z, y, 1.95, .98, .22, .11, .02)), .006) * flank * left
    dent = dent + .009 * within(FRONT_GLASS(x, y), .010) * nose - .012 * gap(x, .018) * within(FRONT_GLASS(x, y)) * nose
    dent = dent - .012 * gap(np.abs(rect(x, y, 0, 2.245, .72, .135, .03)), .010) * nose
    dent = dent - .008 * gap(y - 1.24, .014) * nose - .010 * gap(np.abs(rect(ax, y, .77, .85, .215, .105, .04)), .010) * nose
    intake = within(rect(x, y, 0, .86, .40, .075, .02), .006) * nose
    dent = dent + .016 * intake - .012 * intake * smooth(.1, .6, np.cos(y * 2 * np.pi / .036))
    dent = dent + .010 * gap(y - .585, .009) * smooth(2.55, 2.62, az)
    dent = dent - .008 * within(rect(x, y, 0, .46, .155, .068, .008), .003) * nose
    dent = dent + .009 * within(REAR_GLASS(x, y), .010) * tail
    engine = rect(x, y, 0, .95, .66, .26, .03)
    louvre = within(rect(x, y, 0, 1.02, .52, .14, .02), .006) * tail
    dent = dent + .010 * gap(np.abs(engine), .008) * tail + .014 * louvre * smooth(-.2, .6, np.cos(y * 2 * np.pi / .046))
    dent = dent - .008 * within(rect(x, y, 0, .775, .155, .068, .008), .003) * tail
    roof = smooth(2.40, 2.45, y)
    for i in range(7):
        dent = dent + .005 * gap(z + 2.1 - i * .745, .008) * roof
    dent = dent - .010 * smooth(.35, .75, np.cos(z * 2 * np.pi / .085)) * gap(ax - .86, .009) * roof * .4
    return d + dent - beads(x, y, z, np.maximum(roof, .3))


def paint_body(x, y, z, normal, wear):
    ax, az = np.abs(x), np.abs(z)
    flank = smooth(.10, .06, WIDTH(z) + TUCK(y) - ax) * smooth(2.36, 2.30, y)
    right, left = smooth(-.01, .01, x), smooth(.01, -.01, x)
    nose, tail = smooth(-2.62, -2.66, z), smooth(2.74, 2.78, z)
    door = right * smooth(-2.05, -2.08, z)
    cream, green = rgb(134, 126, 106), rgb(30, 47, 42)
    s = Surface(x, y, z, cream, .45, 0)
    s.over(smooth(BELT + .003, BELT - .003, y), green)
    s.over(gap(y - .74, .012) * flank, cream * .8)
    enamel(s, 43)
    for side in (1, -1):
        on = flank * smooth(-.01, .01, x * side)
        worn = smooth(-.42, -.06, fbm(x * 15, y * 15, z * 15, 63, 4))
        s.over(within(lettering(-z * side, y, 'RIVERTON TRANSIT', (-.32 * side, .945), .150, 1.1, 1.15), .004) * on * worn * .85, cream * .95)
        s.over(within(lettering(-z * side, y, '47', (2.12 * side if side < 0 else 1.76, .98), .20, 1.3), .004) * on * worn * (1 - door) * .85, cream * .95)
    age(s, normal, wear, 45, .50, 1.0)
    s.over(smooth(.585, .575, y) * smooth(2.55, 2.58, az), SEAL * 1.7, .75, 0)
    for rail in (BELT, .74):
        s.over(gap(y - rail, .013) * flank * (1 - door) * .7, STEEL * .6, .5, .4)
    # Everything set in black rubber: glass, door, panel joints.
    panes = np.min([w(z, y) for w in WINDOWS], axis=0)
    s.over(within(panes - .018) * flank, SEAL * 1.2, .6, 0)
    s.over(within(DRIVER(z, y) - .018) * flank * left, SEAL * 1.2, .6, 0)
    s.over(np.maximum(gap(np.abs(leaves(z, y)), .010), within(leaf_glass(z, y) - .014)) * flank * right, SEAL, .7, 0)
    s.over(within(FRONT_GLASS(x, y) - .024) * nose, SEAL, .6, 0)
    s.over(within(REAR_GLASS(x, y) - .022) * tail, SEAL, .6, 0)
    s.over(within(rect(x, y, 0, 2.245, .72, .135, .03)) * nose, SEAL, .5, 0)
    joints = np.max([gap(z - at, .0055) for at in (-.62, .13, .88, 2.25)], axis=0) * flank * smooth(1.15, 1.13, y)
    joints = np.maximum(joints, gap(np.abs(rect(z, y, 1.95, .98, .22, .11, .02)), .0055) * flank * left)
    joints = np.maximum(joints, gap(np.abs(rect(x, y, 0, .95, .66, .26, .03)), .007) * tail)
    joints = np.maximum(joints, gap(y - .585, .008) * smooth(2.55, 2.62, az))
    s.over(joints * .9, SEAL * .6, .9, 0)
    wind, back = within(FRONT_GLASS(x, y)) * nose, within(REAR_GLASS(x, y)) * tail
    lights = np.maximum(within(panes) * flank, np.maximum(within(DRIVER(z, y)) * left, within(leaf_glass(z, y)) * right) * flank)
    glazing = np.max([lights, wind, back], axis=0)
    s.over(glazing, GLASS, .15, 0)
    # Seat backs along the windows, the wheel and the two halves of the windscreen.
    bench = rect((z + 1.70) % .745 - .37, y, .0, 1.30, .13, .22, .07)
    s.over(within(bench, .012) * within(panes) * flank * .6, rgb(40, 32, 27))
    s.over(within(rect(ax, y, .48, 1.42, .30, .20, .07), .012) * back * .55, rgb(40, 32, 27))
    s.over(within(np.abs(length(x + .52, (y - 1.42) * 1.5) - .22) - .012, .006) * wind * .7, rgb(42, 40, 37))
    s.over(glazing * smooth(.0, .5, fbm(x * 3, y * 3, z * 3, 47, 4)) * .45, MUD * .55, .45)
    s.over(gap(x, .016) * wind, SEAL * 1.4, .6, 0)
    s.over(gap(y - 1.80, .008) * within(panes) * flank, STEEL * .5, .5, .5)
    for foot, tip in (((-.55, 1.335), (-.18, 1.80)), ((.50, 1.335), (.80, 1.80))):
        s.over(within(path(x, y, [foot, tip]) - .009, .003) * nose, SEAL * .5, .7, 0)
    intake = within(rect(x, y, 0, .86, .40, .075, .02)) * nose
    s.over(intake, SEAL * .7, .8, 0)
    s.over(intake * smooth(.1, .6, np.cos(y * 2 * np.pi / .036)) * .8, STEEL * .7, .45, .5)
    s.over(within(rect(ax, y, .77, .85, .205, .095, .04)) * nose, CHROME * .35, .5, .6)
    s.over(within(rect(x, y, 0, 1.02, .52, .14, .02)) * tail * smooth(-.2, .6, np.cos(y * 2 * np.pi / .046)) * .9, SEAL * .5, .9, 0)
    s.over(within(rect(ax, y, .885, 1.03, .105, .235, .03)) * tail, SEAL, .7, 0)
    # Exhaust soot over the engine lid.
    s.over(tail * np.exp(-(length(x + .35, (y - .62) * .8) / .42) ** 2) * .6, SEAL * .8, .9, 0)
    for end, sign, height in ((nose, -1, .46), (tail, 1, .775)):
        plate = within(rect(x, y, 0, height, .155, .068, .008)) * end
        s.over(plate, rgb(158, 150, 124), .5, 0)
        s.over(within(lettering(x * sign, y, 'T 4703', (0, height - .004), .064, 1.0, .9)) * end, rgb(26, 44, 34), .5)
        s.over(plate * smooth(-.1, .5, fbm(x * 14, y * 14, z * 14, 49, 4)) * .6, MUD, .8)
    s.over(smooth(.014, -.004, arches(ax, y, z)), rgb(12, 12, 12), .95, 0)
    s.over(smooth(.365, .335, y), rgb(14, 13, 12), .95, 0)
    return s.done()


def lens(outline, front, out=.008):
    def shape(x, y, z, fine=False):
        d = shell(x, y, z)
        d = smax(np.maximum(d - out, -d - .035), np.maximum(outline(x, y), z + 2.45 if front else 2.70 - z), .006)
        return d
    return shape


def paint_sign(x, y, z, normal, wear):
    # Rows of small bulbs behind a dusty pane.
    s = Surface(x, y, z, rgb(9, 8, 7), .25, 0)
    letters = np.minimum(lettering(-x, y, '47', (-.50, 2.245), .135, 1.2, 1.0), lettering(-x, y, 'QUAY ST', (.14, 2.245), .115, 1.0, 1.05))
    dots = .55 + .45 * np.cos(x * 2 * np.pi / .018) * np.cos(y * 2 * np.pi / .018)
    s.over(within(letters - .002, .005), rgb(255, 150, 48) * dots[..., None])
    s.over(np.exp(-np.maximum(letters, 0) / .02) * .10, rgb(255, 130, 40))
    return s.done()


def paint_head(x, y, z, normal, wear):
    s = Surface(x, y, z, rgb(26, 25, 23), .15, .2)
    for at, glow in ((.675, .32), (.865, .32)):
        q = length(x - at, y - .85)
        s.over(within(q - .078), rgb(48, 45, 40))
        s.over(gap(q - .078, .008), CHROME * .4)
        s.over(np.exp(-(q / .035) ** 2) * glow, rgb(150, 118, 74))
    return s.done()


def paint_tail(x, y, z, normal, wear):
    s = Surface(x, y, z, SEAL * .8, .4, 0)
    for at, colour, glow in ((1.165, rgb(84, 8, 6), 1.), (1.025, rgb(50, 21, 6), 0.), (.89, rgb(38, 35, 31), 0.)):
        q = length(x - .885, y - at)
        s.over(within(q - .060), colour, .2)
        s.over(within(q - .060) * np.exp(-(q / .042) ** 2) * glow, rgb(255, 70, 38))
    return s.done()


def mirror(x, y, z, fine=False):
    pod = smax(box(x, y, z, (1.185, 1.80, -2.66), (.085, .165, .050), .035), z + 2.640, .010)
    arm = chain(x, y, z, [(.93, 2.12, -2.60, .015), (1.12, 2.10, -2.70, .015), (1.185, 1.96, -2.685, .015)], .01)
    return smin(pod, arm, .012)


def paint_mirror(x, y, z, normal, wear):
    s = Surface(x, y, z, SEAL * 2.2, .6)
    s.tone(1 + fbm(x * 14, y * 14, z * 14, 7, 3) * .5)
    s.over(smooth(.8, .95, normal[:, 2]), rgb(60, 66, 70), .08, .9)
    return s.done()


def roof_unit(x, y, z, fine=False):
    """Air conditioner over the back seats and two hatches."""
    unit = box(x, y, z, (0, 2.52, 1.35), (.56, .085, .72), .05)
    d = np.minimum(unit, box(x, y, z, (0, 2.50, -.35), (.36, .045, .30), .02))
    d = np.minimum(d, box(x, y, z, (0, 2.50, -1.55), (.36, .045, .30), .02))
    if fine:
        d = d + .010 * within(rect(z, x, 1.35, 0, .56, .40, .03), .006) * smooth(2.57, 2.59, y) * smooth(-.2, .5, np.cos(z * 2 * np.pi / .055))
        d = d - .006 * gap(np.abs(length(z - 1.35, x) - .28), .012) * smooth(2.57, 2.59, y)
        d = d - beads(x, y, z, 1)
    return d


def paint_roof_unit(x, y, z, normal, wear):
    s = enamel(Surface(x, y, z, rgb(104, 99, 86), .55, .1), 51)
    louvres = within(rect(z, x, 1.35, 0, .56, .40, .03)) * smooth(2.57, 2.59, y)
    s.over(louvres * smooth(-.2, .5, np.cos(z * 2 * np.pi / .055)) * .85, SEAL * .8, .9, 0)
    age(s, normal, wear, 53, .4)
    return s.done()


def parts():
    w = wheel(R, .125, .255, .9, holes=10, seed=31)
    return [
        Part('body', body, paint_body, (-1.18, .26, -2.99), (1.18, 2.56, 2.99), 4600, .014, .9),
        Part('sign', lens(SIGN, True, .020), paint_sign, (-.72, 2.08, -2.86), (.72, 2.40, -2.5), 220, .009, 1.7, True, cull=.2),
        Part('headlamp', lens(HEADLAMP, True), paint_head, (.53, .72, -2.98), (1.0, .98, -2.4), 90, .008, 1.2, True, PAIR, .2),
        Part('tail lamp', lens(TAIL, False), paint_tail, (.75, .77, 2.66), (1.02, 1.29, 2.98), 90, .008, 1.2, True, PAIR, .2),
        Part('mirror', mirror, paint_mirror, (.88, 1.61, -2.78), (1.30, 2.16, -2.55), 170, .008, 1, False, PAIR),
        Part('roof unit', roof_unit, paint_roof_unit, (-.62, 2.42, -1.90), (.62, 2.64, 2.12), 260, .010, .9),
        Part('wheel', copies=axles(.945, R, *AXLES), density=1.1, **w),
    ]
