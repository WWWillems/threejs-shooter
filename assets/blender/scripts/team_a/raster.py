"""Atlas rasterisation and image output."""
import numpy as np
import bpy

F = np.float32


def rasterise(uv, size):
    """uv: (faces, 3, 2), V up. Returns per-texel face index and barycentrics (row 0 is the image top)."""
    face = np.full((size, size), -1, np.int32)
    bary = np.zeros((size, size, 3), F)
    best = np.full((size, size), -1e9, F)
    q = uv.astype(np.float64) * size
    q[..., 1] = size - q[..., 1]
    for i, (a, b, c) in enumerate(q):
        x0, y0 = np.floor(np.minimum(np.minimum(a, b), c) - 1).astype(int).clip(0, size - 1)
        x1, y1 = np.ceil(np.maximum(np.maximum(a, b), c) + 1).astype(int).clip(0, size)
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9 or x1 <= x0 or y1 <= y0:
            continue
        x, y = np.meshgrid(np.arange(x0, x1) + .5, np.arange(y0, y1) + .5)
        w0 = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / den
        w1 = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (y - c[1])) / den
        w = np.stack([w0, w1, 1 - w0 - w1], -1)
        # Conservative by about half a texel so thin triangles are not missed.
        edge = np.sqrt([((b - c) ** 2).sum(), ((c - a) ** 2).sum(), ((a - b) ** 2).sum()]) / abs(den)
        inside = (w / np.maximum(edge, 1e-9)).min(-1)          # texels inside the closest edge
        win = (slice(y0, y1), slice(x0, x1))
        m = (inside > -.6) & (np.minimum(inside, 0) > best[win])
        best[win][m] = np.minimum(inside, 0)[m]
        face[win][m] = i
        bary[win][m] = w[m]
    return face, bary


def dilate(img, mask, steps):
    """Bleed island colours outwards so mipmaps do not pick up the background."""
    img, mask = img.copy(), mask.copy()
    for _ in range(steps):
        total, count = np.zeros_like(img), np.zeros(mask.shape, F)
        for ax, s in ((0, 1), (0, -1), (1, 1), (1, -1)):
            m = np.roll(mask, s, ax)
            total += np.roll(img, s, ax) * m[..., None]
            count += m
        new = (~mask) & (count > 0)
        img[new] = total[new] / count[new][:, None]
        mask |= new
    return img


def save_image(path, rgb, quality):
    h, w, _ = rgb.shape
    im = bpy.data.images.new(path.split('/')[-1], w, h, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    px = np.ones((h, w, 4), F)
    px[..., :3] = np.clip(rgb[::-1], 0, 1)
    im.pixels.foreach_set(px.ravel())
    im.filepath_raw = path
    im.file_format = 'JPEG'
    im.save(filepath=path, quality=quality)
    bpy.data.images.remove(im)
