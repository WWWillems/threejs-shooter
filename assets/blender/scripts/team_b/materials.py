"""Surface recipes and the layered-gear helper for the Team B character.

Gear (straps, pouches, buckles, pads) is described as a list of layers, each a
material name plus a signed distance. The nearest layer decides colour,
roughness, metalness and relief, so geometry and paint can never disagree.
"""
import numpy as np
from sdf import *
from shapes import mix, rgb


def fabric(x, y, z, base, wear, seed, dust=.2, fade=1.55):
    """Heavy, washed-out cloth: stains, fibre variation and bleached folds."""
    broad = fbm(x * 9, y * 9, z * 9, seed, 4)
    mottled = fbm(x * 55, y * 55, z * 55, seed + 9, 3)
    fibre = noise(x * 420, y * 420, z * 420, seed + 5)
    c = base * (1 + broad * .38 + mottled * .30 + fibre * .14)[..., None]
    c = mix(c, base * fade + rgb(9, 7, 5), np.clip(wear, 0, 1) * .60)
    c = mix(c, base * .38, np.clip(-wear, 0, 1) * .65)
    return mix(c, rgb(98, 84, 68), dust * smooth(.15, .60, broad + mottled * .5) * .4)


def hide(x, y, z, base, wear, seed, scuff):
    """Old leather: dark hollows, tan where the edges have rubbed through."""
    broad = fbm(x * 24, y * 24, z * 24, seed, 4)
    grain = noise(x * 330, y * 330, z * 330, seed + 3)
    scratch = smooth(.50, .75, noise(x * 40 + y * 25, y * 260, z * 40 - y * 25, seed + 7))
    c = base * (1 + broad * .55 + grain * .13)[..., None]
    c = mix(c, scuff, np.clip(wear * 1.15 + smooth(.26, .55, broad) * .28 + scratch * .18, 0, 1) * .72)
    return mix(c, base * .30, np.clip(-wear, 0, 1) * .8)


RED = rgb(132, 29, 29)


def surface(mat, x, y, z, wear):
    """(albedo, roughness, metalness) of one gear material."""
    one = np.ones_like(x)
    if mat == 'leather':
        return hide(x, y, z, rgb(66, 52, 42), wear, 205, rgb(146, 110, 80)), .62 - .14 * np.clip(wear, 0, 1), one * 0
    if mat == 'dark leather':
        return hide(x, y, z, rgb(49, 40, 34), wear, 215, rgb(120, 92, 68)), .60 - .12 * np.clip(wear, 0, 1), one * 0
    if mat == 'webbing':
        weave = .90 + .10 * np.sin(y * 2 * np.pi / .0032) * np.sin((x + z) * 2 * np.pi / .0032)
        return fabric(x, y, z, rgb(54, 47, 41), wear, 225, .25) * weave[..., None], .88 * one, one * 0
    if mat == 'steel':
        tint = 1 + .40 * fbm(x * 90, y * 90, z * 90, 235, 3)
        c = mix(rgb(158, 146, 128) * tint[..., None], rgb(72, 52, 38), np.clip(-wear * .5 + smooth(.25, .5, fbm(x * 60, y * 60, z * 60, 237, 3)) * .4, 0, 1))
        return c, .36 + .12 * noise(x * 80, y * 80, z * 80, 236), .9 * one
    if mat == 'plate':
        broad = fbm(x * 30, y * 30, z * 30, 245, 4)
        s = np.maximum(smooth(.55, .8, noise(x * 330 + y * 160, y * 34, z * 40, 246)), smooth(.55, .8, noise(x * 300 - y * 210, y * 30, z * 40, 247)))
        c = rgb(66, 63, 60) * (1 + broad * .55)[..., None]
        c = mix(c, rgb(138, 128, 116), np.clip(s * .22 + np.clip(wear, 0, 1) * .8, 0, 1))
        return mix(c, rgb(38, 34, 31), np.clip(-wear, 0, 1) * .8), .52 + .16 * broad - .06 * s, .35 * one
    if mat == 'rubber':
        c = rgb(38, 37, 37) * (1 + .3 * fbm(x * 50, y * 50, z * 50, 255, 3))[..., None]
        return mix(c, rgb(84, 78, 72), np.clip(wear, 0, 1) * .55), .66 * one, one * 0
    if mat == 'red':
        return fabric(x, y, z, RED, wear, 265, .10, 1.32), .86 * one, one * 0
    raise KeyError(mat)


GRAIN = {'leather': 1., 'dark leather': 1., 'webbing': .5, 'steel': .25, 'plate': .2, 'rubber': .5, 'red': .6}


class Gear:
    """`layers(x, y, z, fine)` returns [(material, distance, seam or None)]; seam = (along, across)."""

    def __init__(self, layers):
        self.layers = layers

    def pick(self, x, y, z, fine):
        ls = self.layers(x, y, z, fine)
        d = np.stack([np.broadcast_to(l[1], x.shape) for l in ls])
        return ls, d.argmin(0), d.min(0)

    def sdf(self, x, y, z, fine=False):
        if not fine:
            return np.min([np.broadcast_to(l[1], x.shape) for l in self.layers(x, y, z, False)], axis=0).astype(F)
        ls, k, d = self.pick(x, y, z, True)
        relief = .0004 * crease(fbm(x * 60, y * 60, z * 60, 271, 2)) + .0002 * noise(x * 360, y * 360, z * 360, 273)
        amount = np.array([GRAIN[l[0]] for l in ls], F)[k]
        d = d - relief * amount
        for i, l in enumerate(ls):
            if l[2] is not None:
                d = d - np.where(k == i, .0008 * stitches(l[2][0], l[2][1], .0065, .0011) - .0006 * groove(l[2][1] - .0024, .0012), 0)
        return d

    def paint(self, x, y, z, wear):
        ls, k, _ = self.pick(x, y, z, True)
        c, r, m = np.zeros(x.shape + (3,), F), np.zeros_like(x), np.zeros_like(x)
        for mat in {l[0] for l in ls}:
            on = np.isin(k, [i for i, l in enumerate(ls) if l[0] == mat])
            if on.any():
                c[on], r[on], m[on] = surface(mat, x[on], y[on], z[on], wear[on])
        for i, l in enumerate(ls):          # tan thread
            if l[2] is not None:
                t = np.where(k == i, stitches(l[2][0], l[2][1], .0065, .0010), 0)
                c = mix(c, rgb(138, 108, 78), t * .55)
        return c, r, m


def ring(u, v, w, hu, hv, r):
    """Rounded rectangular wire buckle in the (u, v) plane."""
    return length(rect(u, v, 0, 0, hu, hv, min(hu, hv) * .45), w) - r


def pouch(u, v, w, hw, hh, ht, fine, mat='leather', clasp=True, ribs=True):
    """Flap-top utility pouch; w points outwards, its back is at w = 0."""
    body = box(u, v, w - ht, (0, 0, 0), (hw, hh, ht), .009)
    drop = -.02 * hh - .22 * hh * smooth(1., .2, np.abs(u) / hw)       # curved flap edge
    lid = smax(box(u, v, w - ht, (0, .0, .0008), (hw + .0035, hh + .0035, ht + .0038), .010), drop - v, .003)
    edge = np.maximum(np.abs(u) - hw, drop - v)
    out = [(mat, body, (v, np.abs(np.abs(u) - hw + .006) - .0)), (mat, lid, (u + v, edge + .0055))]
    front = 2 * ht
    if ribs:
        for s in (-1, 1):
            out.append((mat, box(u - s * hw * .42, v, w, (0, 0, front + .0005), (.0035, hh * .96, .0042), .003), None))
    out.append(('dark leather', box(u, v, w, (0, -.42 * hh, front + .002), (hw * .22, hh * .50, .0042), .003), None))
    if clasp and fine:
        y0 = -.26 * hh
        out.append(('steel', ring(u, v - y0, w - front - .0068, hw * .30, hh * .115, .0017), None))
        out.append(('steel', box(u, v, w, (0, y0, front + .006), (.0015, hh * .10, .0022), .001), None))
    return out
