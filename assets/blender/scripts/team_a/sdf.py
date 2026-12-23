"""Small vectorised signed-distance toolkit used to sculpt the Team A character.

Everything works on float32 arrays in game coordinates: X right, Y up, -Z forward.
"""
import numpy as np

F = np.float32


def length(*c):
    return np.sqrt(sum(v * v for v in c))


def smooth(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def bump(v, centre, width):
    return np.exp(-((v - centre) / width) ** 2)


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * .25


def smax(a, b, k):
    return -smin(-a, -b, k)


def profile(points, blur=.012):
    """Smoothed 1D profile through (coordinate, value) points."""
    points = sorted(points)
    xs, vs = np.array(points, dtype=float).T
    lo, hi = xs[0] - .1, xs[-1] + .1
    n = 2048
    grid = np.linspace(lo, hi, n)
    lut = np.interp(grid, xs, vs)
    r = max(1, int(blur / (hi - lo) * n))
    kernel = np.hanning(2 * r + 3)
    lut = np.convolve(np.pad(lut, r + 1, mode='edge'), kernel / kernel.sum(), 'valid').astype(F)
    scale = (n - 1) / (hi - lo)

    def sample(v):
        t = np.clip((v - lo) * scale, 0, n - 1.001)
        i = t.astype(np.int32)
        f = (t - i).astype(F)
        return lut[i] * (1 - f) + lut[i + 1] * f
    return sample


def ellipsoid(x, y, z, c, r):
    x, y, z = x - c[0], y - c[1], z - c[2]
    k0 = length(x / r[0], y / r[1], z / r[2])
    k1 = length(x / r[0] ** 2, y / r[1] ** 2, z / r[2] ** 2) + 1e-6
    return k0 * (k0 - 1) / k1


def sphere(x, y, z, c, r):
    return length(x - c[0], y - c[1], z - c[2]) - r


def capsule(x, y, z, a, b, ra, rb=None):
    rb = ra if rb is None else rb
    d = [b[i] - a[i] for i in range(3)]
    t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1] + (z - a[2]) * d[2]) / sum(v * v for v in d), 0, 1)
    return length(x - a[0] - d[0] * t, y - a[1] - d[1] * t, z - a[2] - d[2] * t) - (ra + (rb - ra) * t)


def chain(x, y, z, points, k=.008):
    """Smoothly joined tapered capsules: points are (x, y, z, radius)."""
    d = None
    for a, b in zip(points, points[1:]):
        c = capsule(x, y, z, a[:3], b[:3], a[3], b[3])
        d = c if d is None else smin(d, c, k)
    return d


def box(x, y, z, c, h, r=.004):
    qx, qy, qz = np.abs(x - c[0]) - h[0] + r, np.abs(y - c[1]) - h[1] + r, np.abs(z - c[2]) - h[2] + r
    return length(np.maximum(qx, 0), np.maximum(qy, 0), np.maximum(qz, 0)) \
        + np.minimum(np.maximum(qx, np.maximum(qy, qz)), 0) - r


def rect(u, v, cu, cv, hu, hv, r=.003):
    qu, qv = np.abs(u - cu) - hu + r, np.abs(v - cv) - hv + r
    return length(np.maximum(qu, 0), np.maximum(qv, 0)) + np.minimum(np.maximum(qu, qv), 0) - r


def polygon(u, v, pts):
    """Exact 2D polygon distance."""
    best = np.full(np.broadcast(u, v).shape, 1e9, F)
    inside = np.zeros(best.shape, bool)
    for (ax, ay), (bx, by) in zip(pts, pts[1:] + pts[:1]):
        ex, ey = bx - ax, by - ay
        t = np.clip(((u - ax) * ex + (v - ay) * ey) / (ex * ex + ey * ey), 0, 1)
        best = np.minimum(best, (u - ax - ex * t) ** 2 + (v - ay - ey * t) ** 2)
        if ay != by:
            inside ^= ((ay > v) != (by > v)) & (u < ex * (v - ay) / ey + ax)
    return np.where(inside, -1, 1) * np.sqrt(best)


def loft(x, y, z, w, front, back, zc=0):
    """Elliptical tube along Y; w/front/back are profiles of Y."""
    zz = z - zc
    a = w(y)
    b = np.where(zz < 0, front(y), back(y))
    k0 = length(x / a, zz / b)
    k1 = length(x / (a * a), zz / (b * b)) + 1e-6
    return k0 * (k0 - 1) / k1


def _hash(i, j, k, seed):
    h = (i.astype(np.uint32) * np.uint32(374761393)) ^ (j.astype(np.uint32) * np.uint32(668265263)) \
        ^ (k.astype(np.uint32) * np.uint32(2147483647)) ^ np.uint32(seed * 1013 + 7)
    h = (h ^ (h >> np.uint32(13))) * np.uint32(1274126177)
    h = (h ^ (h >> np.uint32(15))) * np.uint32(2246822519)
    return ((h ^ (h >> np.uint32(16))) & np.uint32(0xffff)).astype(F) / F(32767.5) - 1


def noise(x, y, z, seed=0):
    """Gradient noise in about -1..1, sampled on a rotated lattice so no axis shows through."""
    x, y, z = np.broadcast_arrays(np.asarray(x, F), np.asarray(y, F), np.asarray(z, F))
    x, y, z = (F(.36) * x + F(.48) * y - F(.80) * z + F(.37), F(-.80) * x + F(.60) * y + F(.61), F(.48) * x + F(.64) * y + F(.60) * z + F(.13))
    fi = [np.floor(v) for v in (x, y, z)]
    f = [v - q for v, q in zip((x, y, z), fi)]
    i, j, k = [q.astype(np.int32) for q in fi]
    u, v, w = [t * t * t * (t * (t * 6 - 15) + 10) for t in f]
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                h = (_hash(i + a, j + b, k + c, seed) * F(32767.5) + F(32767.5)).astype(np.int32)
                g = ((h & 15) - F(7.5)) * (f[0] - a) + ((h >> 4 & 15) - F(7.5)) * (f[1] - b) + ((h >> 8 & 15) - F(7.5)) * (f[2] - c)
                out = out + g * (u if a else 1 - u) * (v if b else 1 - v) * (w if c else 1 - w)
    return np.clip(out * F(.26), -1, 1)


def fbm(x, y, z, seed=0, octaves=4):
    out, amp = 0, .5
    for o in range(octaves):
        out = out + noise(x, y, z, seed + o * 17) * amp
        x, y, z, amp = x * 2.03, y * 2.03, z * 2.03, amp * .5
    return out


def crease(v):
    """Turns smooth noise into cloth folds: soft ridges with tight valleys."""
    return 1 - 2 * (v * v + .0016) ** .25


def groove(d, width):
    return np.exp(-(d / width) ** 2)


def stitches(along, across, pitch=.006, width=.0009):
    """Raised thread dashes running along a line (across = signed offset from it)."""
    return np.exp(-(across / width) ** 2) * smooth(-.2, .35, np.cos(along * 2 * np.pi / pitch))
