"""Delivery van of the market, after the parked one in the bomb-site mockup. 4.6 x 1.9 x 2.1 m, ladder rack included."""
from kit import *

SIDE = Outline([(-2.16, .30), (-2.235, .42), (-2.25, .62), (-2.20, .68), (-2.185, .97), (-2.10, 1.055), (-1.60, 1.165), (-1.40, 1.215),
                (-.83, 1.84), (-.62, 1.935), (-.25, 1.965), (1.90, 1.975), (2.09, 1.945), (2.17, 1.85), (2.225, 1.1), (2.23, .62), (2.26, .58),
                (2.265, .42), (2.19, .32), (1.9, .28), (-1.9, .27)], .022)
WIDTH = profile([(-2.27, .74), (-2.15, .845), (-1.8, .915), (-1.2, .94), (1.9, .94), (2.12, .925), (2.28, .85)], .10)
TUCK = profile([(.25, -.06), (.42, -.012), (.55, 0), (1.12, 0), (1.22, -.012), (1.96, -.115), (2.1, -.14)], .06)
AXLES, R, ARCH = (-1.42, 1.33), .355, .425

FRONT_GLASS = Outline([(-.80, 1.262), (-.70, 1.815), (.70, 1.815), (.80, 1.262)], .035, .006)
DOOR_GLASS = Outline([(-1.13, 1.255), (-.725, 1.705), (-.62, 1.745), (-.31, 1.745), (-.31, 1.255)], .022, .006)
REAR_GLASS = Outline([(.13, 1.27), (.13, 1.76), (.66, 1.76), (.72, 1.27)], .03, .006)
PRESSED = [Outline([(a, 1.27), (a, 1.75), (b, 1.75), (b, 1.27)], .035, .008) for a, b in ((-.08, .92), (1.10, 2.02))]
HEADLAMP = Outline([(.545, .725), (.545, .925), (.81, .925), (.81, .725)], .010, .005)
MARKER = Outline([(.835, .725), (.835, .925), (1.0, .925), (1.0, .725)], .008, .005)
TAIL = Outline([(.785, .90), (.785, 1.20), (1.0, 1.20), (1.0, .90)], .010, .005)

DOOR = [(-1.02, .40), (-1.02, .62), (-1.20, .92), (-1.20, 1.20), (-.755, 1.755), (-.62, 1.80), (-.24, 1.80), (-.24, .40), (-1.02, .40)]
SLIDER = [(-.15, .40), (-.15, 1.83), (.98, 1.83), (.98, .80), (.90, .62), (.90, .40), (-.15, .40)]
SEAM = [(1.02, .85), (1.02, 1.86)]
ROOF_RIBS = (-.15, .35, .85, 1.35, 1.85)


def arches(ax, y, z):
    return np.min([np.maximum(length(z - a, y - .385) - ARCH, .60 - ax) for a in AXLES], axis=0)


def shell(x, y, z):
    ax = np.abs(x)
    d = smax(SIDE(z, y), ax - WIDTH(z) - TUCK(y), .12)
    return d - .016 * smooth(.625, .600, y) * smooth(1.86, 1.92, np.abs(z))


def body(x, y, z, fine=False):
    ax, az = np.abs(x), np.abs(z)
    d = shell(x, y, z)
    rim = np.min([np.abs(length(z - a, y - .385) - ARCH - .012) for a in AXLES], axis=0)
    d = smax(d - .010 * np.exp(-(rim / .024) ** 2) * smooth(.6, .8, ax), -arches(ax, y, z), .010)
    if not fine:
        return d
    flank = smooth(.09, .05, WIDTH(z) + TUCK(y) - ax) * smooth(1.93, 1.88, y)
    nose, tail = smooth(-2.05, -2.09, z), smooth(2.05, 2.09, z)
    screen = smooth(-.60, -.68, z) * smooth(1.20, 1.24, y)
    dent = .008 * gap(path(z, y, DOOR)) * flank
    dent = dent + .008 * gap(path(z, y, SLIDER)) * flank * smooth(-.01, .01, x)
    dent = dent + .005 * gap(path(z, y, SEAM)) * flank
    dent = dent + .008 * within(DOOR_GLASS(z, y), .010) * flank
    for panel in PRESSED:
        dent = dent + .012 * within(panel(z, y), .012) * flank
    dent = dent + .010 * within(rect(z, y, 1.52, 1.175, .56, .016, .008), .005) * flank * smooth(-.01, .01, x)   # slider rail
    dent = dent - .008 * gap(y - 1.06, .018) * flank * smooth(-1.9, -1.8, z)
    dent = dent - .006 * gap(y - .70, .014) * flank
    for at, right in ((-.36, 0), (.02, 1)):                                              # handles
        on = flank * (smooth(-.01, .01, x) if right else 1)
        dent = dent - .018 * within(rect(z, y, at, .965, .085, .016, .012), .006) * on
    dent = dent + .008 * within(FRONT_GLASS(x, y), .010) * screen
    lid = smooth(.98, 1.0, y) * smooth(1.24, 1.22, y) * smooth(-1.38, -1.42, z)
    dent = dent + .007 * gap(ax - .76) * lid + .007 * gap(z + 1.44, .008) * lid * smooth(.80, .78, ax)
    dent = dent - .008 * gap(ax - .36, .05) * lid * smooth(-1.42, -1.55, z)
    grille = within(rect(x, y, 0, .825, .50, .098, .015), .006) * nose
    dent = dent + .024 * grille - .016 * grille * smooth(.1, .6, np.cos(y * 2 * np.pi / .040))
    dent = dent + .010 * gap(y - .632, .008) * smooth(1.88, 1.92, az)
    dent = dent + .012 * within(np.abs(y - .505) - .022, .006) * smooth(1.92, 1.96, az)
    dent = dent - .008 * within(rect(x, y, 0, .455, .155, .068, .008), .003) * nose
    # Two rear doors.
    dent = dent + .010 * gap(ax, .007) * tail * smooth(.66, .68, y) * smooth(1.90, 1.87, y)
    dent = dent + .008 * gap(np.abs(rect(x, y, 0, 1.27, .775, .60, .05)), .007) * tail
    dent = dent + .008 * within(REAR_GLASS(ax, y), .010) * tail
    for h in (.82, 1.18, 1.72):
        dent = dent - .014 * within(rect(ax, y, .775, h, .035, .030, .008), .005) * tail
    dent = dent - .016 * within(rect(x, y, .09, 1.05, .016, .085, .010), .005) * tail
    dent = dent - .008 * within(rect(x, y, -.42, .80, .155, .068, .008), .003) * tail
    roof = smooth(1.90, 1.94, y)
    for at in ROOF_RIBS:
        dent = dent - .010 * gap(z - at, .022) * roof * smooth(.80, .74, ax)
    return d + dent - beads(x, y, z, np.maximum(roof, np.maximum(lid, .3)))


def paint_body(x, y, z, normal, wear):
    ax, az = np.abs(x), np.abs(z)
    flank = smooth(.09, .05, WIDTH(z) + TUCK(y) - ax) * smooth(1.93, 1.88, y)
    nose, tail = smooth(-2.05, -2.09, z), smooth(2.05, 2.09, z)
    screen = smooth(-.60, -.68, z) * smooth(1.20, 1.24, y)
    right = smooth(-.01, .01, x)
    s = Surface(x, y, z, rgb(58, 57, 52), .42, .1)
    s.over(smooth(.703, .697, y) * flank, rgb(41, 41, 40))
    enamel(s, 23)
    s.over(right * within(rect(z, y, .41, 1.1, .565, .71, .02)) * flank * .35, rgb(66, 62, 53), .55)
    # The market's name in worn paint, both sides.
    for side in (1, -1):
        on = flank * smooth(-.01, .01, x * side)
        text = lettering(-z * side, y, '47TH ST MARKET', (-1.00 * side, .925), .150, 1.1, 1.05)
        worn = smooth(-.42, -.08, fbm(x * 17, y * 17, z * 17, 61, 4))
        s.over(within(text, .004) * on * worn * .85, rgb(158, 150, 128), .6)
    s.over(smooth(.62, .61, y) * smooth(1.88, 1.90, az), STEEL * .60, .40, .6)          # bumpers
    age(s, normal, wear, 25, .44, 1.1)
    gaps = np.maximum(gap(path(z, y, DOOR), .006), np.maximum(gap(path(z, y, SLIDER), .006) * right, gap(path(z, y, SEAM), .004) * .6)) * flank
    lid = smooth(.98, 1.0, y) * smooth(1.24, 1.22, y) * smooth(-1.38, -1.42, z)
    gaps = np.maximum(gaps, np.maximum(gap(ax - .76, .006) * lid, gap(z + 1.44, .008) * lid * smooth(.80, .78, ax)))
    gaps = np.maximum(gaps, gap(y - .632, .007) * smooth(1.88, 1.92, az))
    gaps = np.maximum(gaps, tail * np.maximum(gap(ax, .007) * smooth(.66, .68, y) * smooth(1.90, 1.87, y), gap(np.abs(rect(x, y, 0, 1.27, .775, .60, .05)), .006)))
    s.over(gaps * .92, SEAL * .6, .9, 0)
    s.over(within(rect(z, y, 1.52, 1.175, .56, .016, .008)) * flank * right, SEAL * .8, .8, 0)
    for at, one in ((-.36, 0), (.02, 1)):
        s.over(within(rect(z, y, at, .965, .085, .016, .012)) * flank * (right if one else 1), SEAL * 1.3, .5, 0)
    s.over(within(DOOR_GLASS(z, y) - .016) * flank, SEAL, .6, 0)
    s.over(within(FRONT_GLASS(x, y) - .022) * screen, SEAL, .6, 0)
    s.over(within(REAR_GLASS(ax, y) - .016) * tail, SEAL, .6, 0)
    glazing = np.max([within(DOOR_GLASS(z, y)) * flank, within(FRONT_GLASS(x, y)) * screen, within(REAR_GLASS(ax, y)) * tail], axis=0)
    s.over(glazing, GLASS, .15, 0)
    s.over(glazing * smooth(.0, .5, fbm(x * 4, y * 4, z * 4, 33, 4)) * .4, MUD * .5, .45)
    seats = np.minimum(rect(ax, y, .42, 1.55, .13, .08, .05), rect(ax, y, .42, 1.36, .23, .13, .05))
    s.over(within(seats, .012) * within(FRONT_GLASS(x, y)) * screen * .6, rgb(34, 31, 28))
    s.over(within(np.abs(length(x + .42, (y - 1.35) * 1.3) - .19) - .012, .006) * within(FRONT_GLASS(x, y)) * screen * .7, rgb(40, 38, 36))
    for foot, tip in (((-.62, 1.275), (-.02, 1.37)), ((.06, 1.275), (.64, 1.38))):
        s.over(within(path(x, y, [foot, tip]) - .008, .003) * screen, SEAL * .5, .7, 0)
    grille = within(rect(x, y, 0, .825, .50, .098, .015)) * nose
    s.over(within(rect(x, y, 0, .825, .86, .118, .02)) * nose, SEAL * 1.6, .6, 0)
    s.over(within(rect(x, y, 0, .825, .52, .114, .02)) * nose, CHROME * .55, .4, .7)
    s.over(grille, SEAL * .6, .8, 0)
    s.over(grille * smooth(.1, .6, np.cos(y * 2 * np.pi / .040)) * .8, STEEL * .65, .45, .5)
    s.over(within(np.abs(y - .505) - .022, .004) * smooth(1.92, 1.96, az), SEAL * 1.3, .8, 0)
    for h in (.82, 1.18, 1.72):
        s.over(within(rect(ax, y, .775, h, .035, .030, .008)) * tail * .7, STEEL * .5, .5, .4)
    s.over(within(rect(x, y, .09, 1.05, .016, .085, .010)) * tail, SEAL * 1.4, .5, 0)
    for end, sign, cx, height in ((nose, -1, 0, .455), (tail, 1, -.42, .80)):
        plate = within(rect(x, y, cx, height, .155, .068, .008)) * end
        s.over(plate, rgb(158, 150, 124), .5, 0)
        s.over(within(lettering(x * sign, y, 'H 0935', (cx * sign, height - .004), .064, 1.0, .9)) * end, rgb(62, 22, 20), .5)
        s.over(plate * smooth(-.1, .5, fbm(x * 14, y * 14, z * 14, 43, 4)) * .6, MUD, .8)
    s.over(smooth(.012, -.004, arches(ax, y, z)), rgb(12, 12, 12), .95, 0)
    s.over(smooth(.312, .285, y), rgb(14, 13, 12), .95, 0)
    return s.done()


def lens(outline, front):
    def shape(x, y, z, fine=False):
        d = shell(x, y, z)
        d = smax(np.maximum(d - .008, -d - .03), np.maximum(outline(x, y), z + 1.98 if front else 2.04 - z), .006)
        return d + (.0016 * np.cos(x * 2 * np.pi / .026) if fine else 0)
    return shape


def paint_head(x, y, z, normal, wear):
    # Switched on: bright behind the glass, dimmer towards the rim.
    s = Surface(x, y, z, rgb(200, 138, 70), .15, 0)
    s.over(np.exp(-(length((x - .68) * .85, y - .825) / .085) ** 2), rgb(255, 226, 166))
    s.tone(.86 + .14 * np.cos(x * 2 * np.pi / .026))
    s.over(smooth(-.012, -.004, HEADLAMP(x, y)), SEAL)
    return s.done()


def paint_marker(x, y, z, normal, wear):
    s = Surface(x, y, z, rgb(66, 30, 9), .2, 0)
    s.tone(1 + .2 * np.cos(y * 2 * np.pi / .02))
    return s.done()


def paint_tail(x, y, z, normal, wear):
    s = Surface(x, y, z, rgb(70, 7, 5), .2, 0)
    s.over(np.exp(-(length((x - .85), (y - 1.13) * .8) / .05) ** 2), rgb(250, 66, 36))
    s.over(within(rect(y, 0, .985, 0, .035, 1, .004)), rgb(40, 36, 32))
    s.over(smooth(.945, .94, y), rgb(52, 22, 6))
    s.over(np.maximum(gap(y - 1.022, .005), gap(y - .948, .005)), SEAL)
    return s.done()


def mirror(x, y, z, fine=False):
    pod = smax(box(x, y, z, (1.035, 1.40, -1.10), (.072, .125, .055), .035), z + 1.085, .010)
    arm = np.minimum(capsule(x, y, z, (.90, 1.27, -1.12), (1.0, 1.30, -1.11), .014), capsule(x, y, z, (.87, 1.47, -.98), (1.0, 1.48, -1.10), .012))
    return smin(pod, arm, .012)


def paint_mirror(x, y, z, normal, wear):
    s = Surface(x, y, z, SEAL * 2.2, .6)
    s.tone(1 + fbm(x * 14, y * 14, z * 14, 7, 3) * .5)
    s.over(smooth(.8, .95, normal[:, 2]), rgb(60, 66, 70), .08, .9)
    return s.done()


def rack(x, y, z, fine=False):
    """Bars across the roof with an old ladder strapped to them."""
    ax = np.abs(x)
    d = np.min([capsule(ax, y, z, (0, 2.045, a), (.76, 2.045, a), .015) for a in (-.20, .75, 1.70)], axis=0)
    d = np.minimum(d, np.min([capsule(ax, y, z, (.76, 2.045, a), (.80, 1.90, a), .015) for a in (-.20, .75, 1.70)], axis=0))
    d = np.minimum(d, capsule(ax, y, z, (.76, 2.045, -.28), (.76, 2.045, 1.78), .015))
    u = x + .28
    d = np.minimum(d, box(np.abs(u), y, z, (.19, 2.075, .60), (.018, .028, 1.42), .006))
    rung = np.clip(np.round((z - .60) / .30), -4, 4) * .30 + .60
    return np.minimum(d, np.maximum(length(y - 2.075, z - rung) - .014, np.abs(u) - .19))


def paint_rack(x, y, z, normal, wear):
    s = Surface(x, y, z, STEEL * .45, .55, .5)
    wood = within(box(x + .28, y, z, (0, 2.082, .60), (.215, .036, 1.44), .004))
    grain = fbm(x * 60, y * 60, z * 4, 83, 3)
    s.over(wood, rgb(104, 82, 56) * (1 + grain * .7)[..., None], .85, 0)
    s.over(smooth(.05, .4, fbm(x * 12, y * 12, z * 12, 85, 4)) * .5, MUD * .7, .9, 0)
    return s.done()


def parts():
    w = wheel(R, .105, .215, .80, holes=8, seed=21)
    return [
        Part('body', body, paint_body, (-1.0, .2, -2.32), (1.0, 2.03, 2.32), 4200),
        Part('headlamp', lens(HEADLAMP, True), paint_head, (.50, .68, -2.3), (.86, .97, -1.94), 90, .008, 1.3, True, PAIR, .2),
        Part('marker', lens(MARKER, True), paint_marker, (.80, .68, -2.3), (1.0, .97, -1.94), 60, .008, 1.2, True, PAIR, .2),
        Part('tail lamp', lens(TAIL, False), paint_tail, (.75, .86, 2.0), (1.0, 1.24, 2.3), 90, .008, 1.3, True, PAIR, .2),
        Part('mirror', mirror, paint_mirror, (.84, 1.22, -1.18), (1.13, 1.55, -.95), 150, .008, 1, False, PAIR),
        Part('rack', rack, paint_rack, (-.84, 1.87, -.86), (.84, 2.12, 2.06), 1300, .008, .8),
        Part('wheel', copies=axles(.815, R, *AXLES), density=1.1, **w),
    ]
