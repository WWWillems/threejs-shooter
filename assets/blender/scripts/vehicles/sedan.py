"""Worn four-door saloon of the nineties, after the parked car in the cash-grab mockup. 4.4 x 1.8 x 1.42 m."""
from kit import *

SIDE = Outline([(-2.08, .25), (-2.155, .36), (-2.175, .50), (-2.155, .62), (-2.13, .69), (-2.05, .775), (-1.75, .835), (-1.35, .882),
                (-.95, .925), (1.45, .985), (1.95, .99), (2.09, .97), (2.14, .90), (2.145, .66), (2.18, .60), (2.185, .42),
                (2.10, .28), (1.7, .22), (-1.75, .21)], .018)
CABIN = Outline([(-1.04, .88), (-.33, 1.34), (-.08, 1.405), (.35, 1.42), (.72, 1.385), (.93, 1.30), (1.50, .955), (1.5, .6), (-1.04, .6)], .05)
WIDTH = profile([(-2.19, .66), (-2.08, .785), (-1.75, .862), (-1.0, .892), (0, .90), (1.0, .895), (1.7, .868), (2.06, .80), (2.2, .69)], .12)
TUCK = profile([(.2, -.085), (.34, -.028), (.5, -.004), (.66, 0), (.80, -.010), (.95, -.045), (1.05, -.085)], .06)
AXLES, R, ARCH = (-1.335, 1.30), .32, .385

FRONT_GLASS = Outline([(-.78, .955), (-.605, 1.352), (.605, 1.352), (.78, .955)], .022, .006)
REAR_GLASS = Outline([(-.74, 1.02), (-.60, 1.33), (.60, 1.33), (.74, 1.02)], .024, .006)
DOOR_GLASS = [Outline([(-.755, .99), (-.27, 1.315), (-.08, 1.345), (.165, 1.352), (.165, .99)], .018, .006),
              Outline([(.245, .99), (.245, 1.352), (.60, 1.335), (.80, 1.255), (.86, 1.20), (.86, .99)], .018, .006),
              Outline([(.915, .99), (.915, 1.165), (1.20, .99)], .014, .006)]
HEADLAMP = Outline([(.40, .632), (.40, .742), (.95, .775), (.95, .632)], .010, .005)
TAIL = Outline([(.40, .715), (.40, .885), (.95, .885), (.95, .715)], .012, .005)

DOORS = [[(-.86, .30), (-.90, .60), (-.86, .955)], [(.205, .285), (.205, 1.375)],
         [(.80, .30), (.86, .56), (1.0, .72), (1.01, .955), (.89, 1.22), (.79, 1.31), (.60, 1.375)],
         [(-.84, .30), (.80, .295)], [(-.86, .955), (-.29, 1.352), (-.08, 1.383), (.60, 1.375)]]
BOOT = [(-.70, .985), (-.69, 1.52), (.69, 1.52), (.70, .985)]


def cabin_half(y, z):
    return .815 - (y - .92) * .47 - .028 * ((z - .2) / 1.1) ** 2


def arches(ax, y, z):
    return np.min([np.maximum(length(z - a, y - .345) - ARCH, .60 - ax) for a in AXLES], axis=0)


def shell(x, y, z):
    ax = np.abs(x)
    lower = smax(SIDE(z, y), ax - WIDTH(z) - TUCK(y), .10)
    lower -= .012 * smooth(.625, .600, y) * smooth(1.70, 1.76, np.abs(z))
    upper = smax(CABIN(z, y), ax - cabin_half(y, z), .085)
    return smin(lower, upper, .03)


def body(x, y, z, fine=False):
    ax, az = np.abs(x), np.abs(z)
    d = shell(x, y, z)
    rim = np.min([np.abs(length(z - a, y - .345) - ARCH - .012) for a in AXLES], axis=0)
    d = smax(d - .010 * np.exp(-(rim / .022) ** 2) * smooth(.6, .75, ax), -arches(ax, y, z), .010)
    if not fine:
        return d
    low, high = smooth(.965, .945, y), smooth(.955, .975, y)
    flank = smooth(.10, .06, WIDTH(z) - ax) * low + smooth(.09, .05, cabin_half(y, z) - ax) * high
    dent = 0
    for line in DOORS:
        dent = dent + .007 * gap(path(z, y, line))
    dent = np.minimum(dent, .007) * flank
    for glass in DOOR_GLASS:
        dent = dent + .008 * within(glass(z, y), .010) * flank
    dent = dent - .006 * gap(np.min([np.abs(g(z, y) - .008) for g in DOOR_GLASS], axis=0), .006) * flank
    dent = dent - .009 * within(rect(z, y, -.03, .545, .80, .022, .01), .004) * flank      # rubbing strip
    dent = dent - .007 * gap(y - .845 + .012 * z, .016) * flank                          # shoulder crease
    for at in (.06, .90):                                                                # handles
        dent = dent + .010 * within(rect(z, y, at, .80, .085, .024, .015), .006) * flank
        dent = dent - .018 * within(rect(z, y, at, .806, .070, .010, .008), .005) * flank
    dent = dent + .008 * within(FRONT_GLASS(x, y), .010) * smooth(-.15, -.3, z) * high
    dent = dent + .008 * within(REAR_GLASS(x, y), .010) * smooth(.7, .85, z) * smooth(.99, 1.01, y)
    top = smooth(.70, .75, y) * smooth(1.0, .97, y)
    bonnet = np.minimum(np.abs(ax - .735 - .02 * smooth(-2.0, -1.0, z)), 9) * 1.0
    dent = dent + .007 * gap(bonnet) * top * smooth(-.93, -.97, z)
    dent = dent + .007 * gap(z + .965 + .10 * ax * ax) * top * smooth(.76, .73, ax)
    dent = dent - .006 * gap(ax - .40 - .10 * smooth(-2.0, -1.0, z), .03) * top * smooth(-1.05, -1.15, z)
    dent = dent + .007 * gap(path(x, z, BOOT)) * smooth(.93, .96, y) * smooth(1.43, 1.5, z)
    nose, tail = smooth(-1.98, -2.02, z), smooth(2.02, 2.06, z)
    dent = dent + .008 * gap(ax - .70) * tail * smooth(.63, .66, y)
    dent = dent + .009 * gap(y - .612, .007) * smooth(1.72, 1.76, az)                    # bumper joint
    dent = dent + .010 * within(rect(y, 0, .50, 0, .020, 1, .008), .005) * smooth(1.76, 1.8, az)
    dent = dent + .022 * within(rect(x, y, 0, .692, .325, .048, .012), .006) * nose      # grille
    slats = within(rect(x, y, 0, .692, .31, .040, .010), .006) * nose
    dent = dent - .014 * slats * smooth(.1, .6, np.cos(y * 2 * np.pi / .022))
    dent = dent + .020 * within(rect(x, y, 0, .40, .50, .045, .015), .008) * nose
    dent = dent + .016 * within(rect(x, y, 0, .80, .30, .085, .02), .008) * tail         # plate recess
    dent = dent - .008 * within(rect(x, y, 0, .792, .155, .065, .008), .003) * tail
    # Less on the glass, where every drop would sparkle.
    glass = np.maximum(within(FRONT_GLASS(x, y)) * smooth(-.15, -.3, z), within(REAR_GLASS(x, y)) * smooth(.7, .85, z)) * high
    top = np.maximum(smooth(.93, .97, y) * (1 - .75 * glass), .25)
    return d + dent - beads(x, y, z, top)


def paint_body(x, y, z, normal, wear):
    ax, az = np.abs(x), np.abs(z)
    low, high = smooth(.965, .945, y), smooth(.955, .975, y)
    flank = smooth(.10, .06, WIDTH(z) - ax) * low + smooth(.09, .05, cabin_half(y, z) - ax) * high
    nose, tail = smooth(-1.98, -2.02, z), smooth(2.02, 2.06, z)
    s = Surface(x, y, z, rgb(33, 43, 56), .30, .25)
    # The left front wing and right rear door came off other cars.
    s.over(smooth(0, -.01, x) * smooth(-.88, -.89, z) * smooth(-2.0, -1.98, z) * flank * low, rgb(58, 57, 54), .62, 0)
    s.over(smooth(0, .01, x) * smooth(.21, .22, z) * smooth(.92, .90, z) * flank * low, rgb(47, 38, 36), .45, .1)
    enamel(s, 3)
    bumper = smooth(.612, .605, y) * smooth(1.72, 1.74, az)
    s.over(bumper, rgb(30, 32, 35), .55, 0)
    age(s, normal, wear, 5, .46)
    s.over(within(rect(z, y, -.03, .545, .80, .022, .01), .003) * flank, SEAL * 1.4, .7, 0)
    s.over(within(np.abs(y - .50) - .020, .004) * smooth(1.76, 1.8, az), SEAL * 1.5, .75, 0)
    joints = np.max([gap(path(z, y, line), .0055) for line in DOORS], axis=0) * flank
    lids = np.maximum(gap(path(x, z, BOOT), .0055) * smooth(.93, .96, y) * smooth(1.43, 1.5, z), gap(ax - .70, .0055) * tail * smooth(.63, .66, y))
    hood = smooth(.70, .75, y) * smooth(1.0, .97, y)
    lids = np.maximum(lids, gap(ax - .735 - .02 * smooth(-2.0, -1.0, z), .0055) * hood * smooth(-.93, -.97, z))
    lids = np.maximum(lids, gap(z + .965 + .10 * ax * ax, .008) * hood * smooth(.76, .73, ax))
    s.over(np.maximum(np.maximum(joints, lids), gap(y - .612, .006) * smooth(1.72, 1.76, az)) * .92, SEAL * .6, .9, 0)
    for at in (.06, .90):
        s.over(within(rect(z, y, at, .80, .085, .024, .015), .003) * flank, SEAL, .8, 0)
        s.over(within(rect(z, y, at, .806, .070, .010, .008), .003) * flank, CHROME * .7, .35, .7)
    # Glass and its rubber.
    sides = np.min([g(z, y) for g in DOOR_GLASS], axis=0)
    front, rear = smooth(-.15, -.3, z) * high, smooth(.7, .85, z) * smooth(.99, 1.01, y)
    s.over(within(sides - .017) * flank, SEAL, .6, 0)
    s.over(within(FRONT_GLASS(x, y) - .016) * front, SEAL, .6, 0)
    s.over(within(REAR_GLASS(x, y) - .016) * rear, SEAL, .6, 0)
    glazing = np.max([within(sides) * flank, within(FRONT_GLASS(x, y)) * front, within(REAR_GLASS(x, y)) * rear], axis=0)
    s.over(glazing, GLASS, .15, 0)
    s.over(glazing * smooth(.05, .5, fbm(x * 4, y * 4, z * 4, 31, 4)) * .35, MUD * .5, .45)
    # What shows through it: head rests, the wheel, a pale parcel shelf.
    seats = np.minimum(rect(ax, y, .36, 1.12, .135, .09, .05), rect(ax, y, .36, 1.0, .22, .09, .05))
    s.over(within(seats, .012) * glazing * np.maximum(front, rear) * .65, rgb(33, 31, 29))
    steer = np.abs(length(x + .36, (y - 1.03) * 1.25) - .15) - .011
    s.over(within(steer, .006) * glazing * front * .7, rgb(38, 37, 36))
    for foot, tip in (((-.52, .965), (.02, 1.02)), ((.10, .965), (.62, 1.03))):          # wipers
        s.over(within(path(x, y, [foot, tip]) - .007, .003) * front, SEAL * .5, .7, 0)
    # Face and tail.
    grille = within(rect(x, y, 0, .692, .325, .048, .012)) * nose
    s.over(within(rect(x, y, 0, .692, .345, .062, .014)) * nose, CHROME * .75, .35, .8)
    s.over(grille, SEAL * .7, .8, 0)
    s.over(grille * smooth(.1, .6, np.cos(y * 2 * np.pi / .022)) * .8, STEEL * .7, .45, .5)
    s.over(within(rect(x, y, 0, .40, .50, .045, .015)) * nose, SEAL * .6, .9, 0)
    for end, sign, height in ((nose, -1, .50), (tail, 1, .792)):
        plate = within(rect(x, y, 0, height, .155, .068, .008)) * end
        s.over(plate, rgb(158, 150, 124), .5, 0)
        s.over(within(lettering(x * sign, y, 'RVT 471', (0, height - .004), .062, 1.0, .82)) * end, rgb(28, 32, 48), .5)
        s.over(plate * smooth(-.1, .5, fbm(x * 14, y * 14, z * 14, 41, 4)) * .6, MUD, .8)
    well = smooth(.012, -.004, arches(ax, y, z))
    s.over(well, rgb(12, 12, 12), .95, 0)
    s.over(smooth(.262, .235, y), rgb(14, 13, 12), .95, 0)
    return s.done()


def lens(outline, front):
    def shape(x, y, z, fine=False):
        d = shell(x, y, z)
        d = smax(np.maximum(d - .007, -d - .03), np.maximum(outline(x, y), z + 1.80 if front else 1.90 - z), .006)
        return d + (.0012 * np.cos(x * 2 * np.pi / .018) if fine else 0)
    return shape


def paint_head(x, y, z, normal, wear):
    s = Surface(x, y, z, rgb(34, 33, 30), .15, .2)
    s.over(np.exp(-(length(x - .53, y - .69) / .05) ** 2), rgb(92, 78, 52))
    s.over(smooth(.70, .715, x), rgb(46, 23, 8))
    s.over(gap(x - .705, .006), SEAL)
    return s.done()


def paint_tail(x, y, z, normal, wear):
    s = Surface(x, y, z, rgb(74, 7, 5), .2, 0)
    s.over(np.exp(-(length((x - .69) * .8, y - .83) / .055) ** 2), rgb(255, 74, 40))
    s.over(within(rect(x, y, .54, .80, .075, .055, .01)), rgb(40, 36, 32))               # reversing lamp, off
    s.over(within(y - .755, .004) * smooth(.62, .63, x), rgb(52, 22, 6))
    s.over(np.maximum(gap(x - .622, .006), gap(y - .758, .005) * smooth(.62, .63, x)), SEAL)
    s.tone(1 + .25 * np.cos(x * 2 * np.pi / .018))
    return s.done()


def mirror(x, y, z, fine=False):
    # Rounded back towards the front of the car, flat glass towards the driver.
    pod = smax(box(x, y, z, (.945, 1.0, -.665), (.092, .058, .060), .045), z + .650, .010)
    return smin(pod, box(x, y, z, (.85, .965, -.685), (.06, .022, .030), .015), .02)


def paint_mirror(x, y, z, normal, wear):
    s = enamel(Surface(x, y, z, rgb(30, 34, 41), .4), 9)
    s.over(smooth(.8, .95, normal[:, 2]), rgb(60, 66, 70), .08, .9)
    return s.done()


def parts():
    w = wheel(R, .098, .205, .77, cap=True, seed=11)
    return [
        Part('body', body, paint_body, (-.95, .16, -2.24), (.95, 1.47, 2.24), 4600),
        Part('headlamp', lens(HEADLAMP, True), paint_head, (.36, .59, -2.2), (.95, .81, -1.76), 110, .008, 1.3, True, PAIR, .2),
        Part('tail lamp', lens(TAIL, False), paint_tail, (.36, .67, 1.86), (.95, .93, 2.2), 110, .008, 1.3, True, PAIR, .2),
        Part('mirror', mirror, paint_mirror, (.77, .91, -.76), (1.06, 1.09, -.61), 110, .008, 1, False, PAIR),
        Part('wheel', copies=axles(.775, R, *AXLES), density=1.1, **w),
    ]
