"""Shared vocabulary of the vehicle sculpts: outlines, grooves, lettering, paint and dirt.

Game coordinates in metres: X right, Y up, -Z is the front of the vehicle.
"""
import ast, os, sys
from dataclasses import dataclass, field
from typing import Callable
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../../..'))
sys.path.insert(0, os.path.join(HERE, '../team_a'))
from sdf import F, box, capsule, chain, fbm, length, noise, polygon, profile, rect, smax, smin, smooth  # noqa: F401


@dataclass
class Part:
    name: str
    sdf: Callable                  # (x, y, z, fine=False): the shape; `fine` adds what only the normal map shows
    paint: Callable                # (x, y, z, normal, wear) -> colour, roughness, metalness
    lo: tuple
    hi: tuple
    tris: int
    voxel: float = .012
    density: float = 1.0           # relative texel density
    lamp: bool = False             # glows with its own colours
    copies: list = field(default_factory=lambda: [np.eye(4)])
    cull: float = .03              # drop faces buried deeper than this in other parts


MIRROR = np.diag([-1., 1, 1, 1])
PAIR = [np.eye(4), MIRROR]


def place(x, y, z, turned=False):
    m = np.eye(4)
    if turned:
        m[0, 0] = m[2, 2] = -1
    m[:3, 3] = x, y, z
    return m


def rgb(r, g, b):
    return np.array([r, g, b], F) / 255


def mix(a, b, t):
    t = np.asarray(t, F)[..., None]
    return a * (1 - t) + b * t


class Outline:
    """Signed distance to a polygon with every corner softened by about `soft` metres.

    Sampled with a cubic B-spline, so surfaces made from it have no facets.
    """

    def __init__(self, points, soft=.02, step=.008):
        pts = [tuple(map(float, p)) for p in points]
        self.lo = np.min(pts, 0) - .3
        self.n = np.ceil((np.max(pts, 0) + .3 - self.lo) / step).astype(int) + 1
        self.step = step
        axes = [self.lo[i] + np.arange(self.n[i]) * step for i in range(2)]
        grid = polygon(*np.meshgrid(*axes, indexing='ij'), pts).astype(np.float64)
        r = int(np.ceil(soft * 3 / step))
        if r:
            kernel = np.exp(-(np.arange(-r, r + 1) * step / soft) ** 2 / 2)
            kernel /= kernel.sum()
            for axis in (0, 1):
                padded = np.pad(grid, [(r, r) if a == axis else (0, 0) for a in (0, 1)], mode='edge')
                grid = np.apply_along_axis(np.convolve, axis, padded, kernel, 'valid')
        self.grid = grid.astype(F)

    def __call__(self, u, v):
        u, v = np.broadcast_arrays(np.asarray(u, F), np.asarray(v, F))
        q = [(c - F(self.lo[i])) / F(self.step) for i, c in enumerate((u, v))]
        t = [np.clip(q[i], 1.001, self.n[i] - 3.001) for i in range(2)]
        away = length(q[0] - t[0], q[1] - t[1]) * F(self.step)
        base = [c.astype(np.int32) for c in t]
        w = []
        for c, b in zip(t, base):
            f = c - b
            g = 1 - f
            w.append((g * g * g / 6, (3 * f * f * f - 6 * f * f + 4) / 6, (3 * g * g * g - 6 * g * g + 4) / 6, f * f * f / 6))
        flat, stride = self.grid.ravel(), int(self.n[1])
        at = (base[0] - 1) * stride + base[1] - 1
        out = 0
        for i in range(4):
            row = 0
            for j in range(4):
                row = row + flat[at + i * stride + j] * w[1][j]
            out = out + row * w[0][i]
        return out + away


def path(u, v, points):
    """Distance to an open line through the points."""
    best = np.full(np.broadcast(u, v).shape, 1e9, F)
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        ex, ey = bx - ax, by - ay
        t = np.clip(((u - ax) * ex + (v - ay) * ey) / (ex * ex + ey * ey), 0, 1)
        best = np.minimum(best, (u - ax - ex * t) ** 2 + (v - ay - ey * t) ** 2)
    return np.sqrt(best)


def gap(distance, width=.006):
    """1 in the middle of a panel gap, 0 beside it."""
    return np.exp(-(distance / width) ** 2)


def within(distance, edge=.003):
    """1 inside an outline, 0 outside, a soft edge between."""
    return smooth(edge, -edge, distance)


def _glyphs():
    """The stroke alphabet belongs to the street posters; signs on vehicles use the same hand."""
    source = open(f'{ROOT}/scripts/textures/paint-street-atlas.py').read()
    names = {}
    for node in ast.parse(source).body:
        if isinstance(node, ast.Assign) and getattr(node.targets[0], 'id', '') in ('O_SHAPE', 'GLYPHS'):
            names[node.targets[0].id] = eval(compile(ast.Expression(node.value), 'glyphs', 'eval'), {}, dict(names))
    return names['GLYPHS']


GLYPHS = _glyphs()


def lettering(u, v, text, centre, height, weight=1.0, stretch=1.0):
    """Distance to the edge of a line of text, u to the reader's right and v up; negative on the letters."""
    scale = height / (6 + weight)
    strokes, x = [], 0.
    for char in text:
        if char == ' ':
            x += 1.9
            continue
        for line in GLYPHS[char]:
            strokes += [((a[0] + x, a[1]), (b[0] + x, b[1])) for a, b in zip(line, line[1:])]
        x += max(p[0] for line in GLYPHS[char] for p in line) + weight + .8
    width = x - .8 - weight
    a = (u - centre[0]) / (scale * stretch) + width / 2
    b = 3 - (v - centre[1]) / scale
    out = np.full(np.broadcast(u, v).shape, 1., F)
    near = (a > -2) & (a < width + 2) & (b > -2) & (b < 8)
    if near.any():
        p, q = np.broadcast_to(a, out.shape)[near], np.broadcast_to(b, out.shape)[near]
        best = np.full(p.shape, 1e9, F)
        for (ax, ay), (bx, by) in strokes:
            ex, ey = bx - ax, by - ay
            t = np.clip(((p - ax) * ex + (q - ay) * ey) / (ex * ex + ey * ey), 0, 1)
            best = np.minimum(best, (p - ax - ex * t) ** 2 + (q - ay - ey * t) ** 2)
        out[near] = (np.sqrt(best) - weight / 2) * scale
    return out


# ------------------------------------------------------------------- surfaces
MUD, RUST = rgb(66, 57, 46), rgb(84, 45, 25)
RUBBER, SEAL, GLASS = rgb(19, 19, 20), rgb(11, 11, 12), rgb(9, 12, 14)
CHROME, STEEL = rgb(150, 150, 146), rgb(88, 88, 85)


class Surface:
    """Colour, roughness and metalness of a set of points, painted in layers."""

    def __init__(self, x, y, z, base, rough=.4, metal=0.):
        self.x, self.y, self.z = x, y, z
        shape = x.shape
        self.c = np.broadcast_to(np.asarray(base, F), (*shape, 3)).copy()
        self.r = np.full(shape, rough, F)
        self.m = np.full(shape, metal, F)

    def over(self, mask, colour, rough=None, metal=None):
        self.c = mix(self.c, colour, mask)
        if rough is not None:
            self.r = self.r * (1 - mask) + rough * mask
        if metal is not None:
            self.m = self.m * (1 - mask) + metal * mask
        return self

    def tone(self, factor):
        self.c = self.c * np.asarray(factor, F)[..., None]
        return self

    def done(self):
        return np.clip(self.c, 0, 1), np.clip(self.r, .06, 1), np.clip(self.m, 0, 1)


def enamel(s, seed):
    """Old car paint: faded in clouds, with a few panels a shade off."""
    x, y, z = s.x, s.y, s.z
    s.tone(1 + fbm(x * 1.7, y * 1.7, z * 1.7, seed, 3) * .30 + noise(x * 26, y * 26, z * 26, seed + 3) * .07)
    s.r += fbm(x * 5, y * 5, z * 5, seed + 5, 3) * .22
    return s


def age(s, normal, wear, seed, sill=.55, rust=1.0):
    """Road film on the flanks, runs under the edges, settled dirt on top, rust where paint chips."""
    x, y, z = s.x, s.y, s.z
    up = smooth(.55, .9, normal[:, 1])
    side = 1 - smooth(.35, .7, np.abs(normal[:, 1]))
    along = np.where(np.abs(normal[:, 0]) > np.abs(normal[:, 2]), z, x)
    # Rain runs: narrow along the panel, long down it.
    # Only below whatever drips, so they come in groups.
    runs = noise(along * 17, y * 1.3, 3, seed + 1) * .6 + noise(along * 47, y * 2.6, 5, seed + 2) * .4
    groups = smooth(-.12, .30, fbm(along * 1.9, y * .8, 7, seed + 3, 2))
    s.tone(1 - side * groups * (.30 * smooth(.02, .45, runs) - .14 * smooth(.05, .5, -runs)))
    # Spray off the road, thick on the sills and thinning upwards.
    height = y + fbm(x * 3.1, y * 5, z * 3.1, seed + 7, 4) * .38
    film = smooth(sill + .30, sill - .32, height) * (1 - up)
    s.over(film * .72, MUD * (1 + noise(x * 90, y * 90, z * 90, seed + 9) * .16)[..., None], .82, 0)
    # Dust that rain pushed into patches on roofs and lids.
    settled = smooth(.02, .42, fbm(x * 2.6, 0, z * 2.6, seed + 11, 5) + noise(x * 14, 0, z * 3, seed + 12) * .16) * up
    s.over(settled * .30, MUD * 1.05, .7)
    # Low down and along edges, and only in some places.
    where = smooth(-.05, .35, fbm(x * 1.9, y * 1.9, z * 1.9, seed + 16, 2)) * .20 + film * .16 + np.clip(wear, 0, 1) * .5
    chips = smooth(.24, .46, fbm(x * 13, y * 8, z * 13, seed + 13, 5) + where - .24 - up * .10)
    s.over(chips * rust * .85, RUST * (1 + noise(x * 55, y * 55, z * 55, seed + 15) * .35)[..., None], .9, 0)
    return s


def beads(x, y, z, top):
    """Rain standing on the panels: breaks lamplight into glints. `top` limits it to where water stays."""
    drops = smooth(.18, .5, noise(x * 34, y * 34, z * 34, 71)) + .5 * smooth(.2, .5, noise(x * 63, y * 63, z * 63, 72))
    return drops * .00055 * top


def wheel(r, half, rim, x, turned=False, holes=8, cap=False, seed=1, tris=380):
    """Tyre and rim around the X axle, outer face towards +X; `rim` is the rim's radius."""
    def shape(x, y, z, fine=False):
        q = length(y, z)
        tyre = rect(x, q, 0, (r + rim) / 2, half, (r - rim) / 2, .045)
        face = half * (.45 + .42 * smooth(rim * .72, rim * .97, q)) + half * .42 * np.exp(-(q / (rim * .30)) ** 2)
        if cap:
            face = half * .82 + .018 * (1 - (q / rim) ** 2)
        disc = np.maximum(np.maximum(q - rim - .004, x - face), -x - half * .7)
        d = np.minimum(tyre, disc)
        if fine:
            a = np.arctan2(y, z)
            if cap:
                d = d + .009 * smooth(.35, .75, np.cos(a * 14)) * smooth(rim * .36, rim * .44, q) * smooth(rim * .90, rim * .82, q) \
                    + .006 * gap(q - rim * .97, .006) + .004 * gap(q - rim * .33, .006)
            else:
                around = (a * holes / (2 * np.pi) + .5) % 1 - .5
                hole = length(around * 2 * np.pi / holes * q, q - rim * .66) - rim * .13
                d = d + .014 * within(hole, .006) + .006 * gap(q - rim * .97, .006)
                nuts = (a * 5 / (2 * np.pi) + .5) % 1 - .5
                d = d - .008 * within(length(nuts * 2 * np.pi / 5 * q, q - rim * .34) - rim * .06, .005)
            tread = smooth(r - .035, r - .012, q)
            d = d + tread * .006 * (smooth(.2, .6, np.cos(a * 46 + np.sign(x) * .8)) + gap(np.abs(x) - half * .38, .007))
            d = d + .002 * gap(q - (rim + (r - rim) * .55), .006)
        return d

    def paint(x, y, z, normal, wear):
        q, a = length(y, z), np.arctan2(y, z)
        s = Surface(x, y, z, RUBBER * 1.35, .88)
        s.tone(1 + fbm(x * 12, y * 12, z * 12, seed, 3) * .4)
        inside = within(q - rim, .003) * smooth(-.01, .01, x)
        s.over(inside, CHROME * .62 if cap else STEEL * .72, .42, .75)
        if cap:
            s.over(inside * smooth(.35, .75, np.cos(a * 14)) * smooth(rim * .36, rim * .44, q) * smooth(rim * .90, rim * .82, q), SEAL, .7, 0)
        else:
            around = (a * holes / (2 * np.pi) + .5) % 1 - .5
            s.over(inside * within(length(around * 2 * np.pi / holes * q, q - rim * .66) - rim * .13, .005), SEAL, .9, 0)
        grime = smooth(-.25, .5, fbm(x * 9, y * 9, z * 9, seed + 4, 4))
        s.over(grime * .55, MUD * .8, .85, 0)
        s.over(inside * smooth(.12, .4, fbm(x * 16, y * 16, z * 16, seed + 6, 4)) * .6, RUST, .9, 0)
        return s.done()

    e = .02
    return dict(sdf=shape, paint=paint, lo=(-half - e, -r - e, -r - e), hi=(half + e, r + e, r + e), tris=tris, voxel=.009)


def axles(track, r, *stations):
    """The four places a wheel stands; the left ones are turned to face out."""
    return [place(side * track, r, z, turned=side < 0) for z in stations for side in (1, -1)]
