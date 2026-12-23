"""Signed-distance part -> polygon mesh."""
import numpy as np
import openvdb

F = np.float32


def to_world(m, p):
    return p @ m[:3, :3].T + m[:3, 3]


def evaluate(fn, p, chunk=400_000, **kw):
    out = np.empty(len(p), F)
    for i in range(0, len(p), chunk):
        q = p[i:i + chunk].astype(F)
        out[i:i + chunk] = fn(q[:, 0], q[:, 1], q[:, 2], **kw)
    return out


def sample_grid(part, voxel):
    """Dense grid in local space; only cells near the surface are evaluated finely."""
    lo, hi = np.array(part.lo), np.array(part.hi)
    step = 4
    n = np.ceil((hi - lo) / (voxel * step)).astype(int) + 1
    axes = [lo[i] + (np.arange(n[i]) + .5) * voxel * step - voxel * .5 for i in range(3)]
    coarse = np.stack(np.meshgrid(*axes, indexing='ij'), -1).reshape(-1, 3)
    d = evaluate(part.sdf, coarse).reshape(n)
    near = np.abs(d) < voxel * step * 1.6 + .012
    grid = np.repeat(np.repeat(np.repeat(np.where(d > 0, 1, -1).astype(F) * voxel * 4, step, 0), step, 1), step, 2)
    cells = np.argwhere(near)
    off = np.stack(np.meshgrid(*[np.arange(step)] * 3, indexing='ij'), -1).reshape(-1, 3)
    idx = (cells[:, None] * step + off[None]).reshape(-1, 3)
    vals = evaluate(part.sdf, lo + idx * voxel)
    grid[idx[:, 0], idx[:, 1], idx[:, 2]] = np.clip(vals, -voxel * 4, voxel * 4)
    return grid, lo


def polygonise(part, voxel=None):
    voxel = voxel or part.voxel
    grid, lo = sample_grid(part, voxel)
    vdb = openvdb.FloatGrid(voxel * 4)
    vdb.copyFromArray(grid)
    points, tris, quads = vdb.convertToPolygons(isovalue=0.0, adaptivity=0.0)
    points = points * voxel + lo
    faces = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]], tris]) if len(tris) else np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    faces = faces.astype(np.int64)
    # Point the winding outwards (towards increasing distance).
    a, b, c = (points[faces[:, i]] for i in range(3))
    nrm = np.cross(b - a, c - a)
    k = np.random.default_rng(0).choice(len(faces), min(4000, len(faces)), False)
    mid = (a[k] + b[k] + c[k]) / 3
    u = nrm[k] / (np.linalg.norm(nrm[k], axis=1, keepdims=True) + 1e-12) * voxel * .5
    if (evaluate(part.sdf, mid + u) - evaluate(part.sdf, mid - u)).mean() < 0:
        faces = faces[:, ::-1]
    return points.astype(F), faces


def gradient(fn, p, h, **kw):
    g = np.empty_like(p, dtype=F)
    for i in range(3):
        e = np.zeros(3, F)
        e[i] = h
        g[:, i] = evaluate(fn, p + e, **kw) - evaluate(fn, p - e, **kw)
    return g / (2 * h)


def normalise(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
