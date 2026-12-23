"""Build the Team A character: sculpt -> low poly -> texture atlas -> rigged GLB.

    blender -b --python assets/blender/scripts/team_a/build.py -- [--size 2048]

The skeleton names, hierarchy and nine clips are carried over from the previously
exported GLB (`noir-character.glb`, the base rig). Only the arms and the upper-body
stance are re-solved, and the right hand keeps its exact path because the weapon,
and therefore the muzzle, follows it.
"""
import argparse, os, sys, time
import numpy as np
import bpy, bmesh

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../../..'))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
from meshing import F, evaluate, gradient, normalise, polygonise, to_world
from shapes import ARM_Y, ELBOW, PALM, SHOULDER, parts, smooth
import rig as R
from raster import dilate, rasterise, save_image

SLUG = 'noir-team-a'
TEXTURES = f'{ROOT}/app/public/textures/{SLUG}'
MODEL = f'{ROOT}/app/public/models/noir-character-team-a.glb'
BASE_RIG = f'{ROOT}/app/public/models/noir-character.glb'
WORKSHOP = f'{ROOT}/assets/blender/noir-team-a.blend'

ap = argparse.ArgumentParser()
ap.add_argument('--size', type=int, default=2048)
args = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
SIZE = args.size
clock = time.time()


def log(*a):
    print(f'[team-a {time.time() - clock:6.1f}s]', *a, flush=True)


# ------------------------------------------------------------ combined field
class Field:
    """All parts on one 6 mm grid, for hidden-face culling and ambient occlusion."""
    step, lo, n = .006, np.array([-1.0, -.05, -.32]), np.array([334, 336, 108])

    def __init__(self, plist):
        axes = [self.lo[i] + np.arange(self.n[i]) * self.step for i in range(3)]
        self.each = {}
        for part in plist:
            inv = np.linalg.inv(part.matrix)
            corners = np.array([[x, y, z] for x in (part.lo[0], part.hi[0]) for y in (part.lo[1], part.hi[1]) for z in (part.lo[2], part.hi[2])])
            w = to_world(part.matrix, corners)
            a = np.clip(((w.min(0) - .06 - self.lo) / self.step).astype(int), 0, self.n)
            b = np.clip(((w.max(0) + .06 - self.lo) / self.step).astype(int) + 1, 0, self.n)
            p = np.stack(np.meshgrid(*[axes[i][a[i]:b[i]] for i in range(3)], indexing='ij'), -1)
            d = evaluate(part.sdf, to_world(inv, p.reshape(-1, 3))).reshape(p.shape[:3])
            g = np.full(self.n, .3, F)
            g[a[0]:b[0], a[1]:b[1], a[2]:b[2]] = d
            self.each[part.name] = g
        self.all = np.min(list(self.each.values()), axis=0)

    def look(self, grid, p):
        q = np.clip((p - self.lo) / self.step, 0, self.n - 1.001)
        i = q.astype(np.int32)
        f = (q - i).astype(F)
        out = 0
        for c in np.ndindex(2, 2, 2):
            w = np.prod([f[:, k] if c[k] else 1 - f[:, k] for k in range(3)], axis=0)
            out = out + grid[i[:, 0] + c[0], i[:, 1] + c[1], i[:, 2] + c[2]] * w
        return out

    def occlusion(self, p, n):
        """Cosine-weighted cone sampling of the field; 1 is fully open."""
        rng = np.random.default_rng(4)
        dirs = normalise(rng.normal(size=(14, 3))).astype(F)
        total, weight = np.zeros(len(p), F), np.zeros(len(p), F)
        for d in dirs:
            c = n @ d
            v = np.where(c[:, None] < 0, -d, d)
            v = normalise(v + n * .25)
            c = np.clip((v * n).sum(1), 0, 1)
            open_ = np.ones(len(p), F)
            for h in (.012, .028, .055, .10, .17):
                s = self.look(self.all, p + n * .004 + v * h)
                open_ = np.minimum(open_, np.clip(s / (h * .55) + .12, 0, 1))
            total += open_ * c
            weight += c
        return total / weight


# ----------------------------------------------------------------- low poly
def low_poly(part, field, index):
    v, f = polygonise(part)
    w = to_world(part.matrix, v)
    others = np.min([g for k, g in field.each.items() if k != part.name], axis=0)
    buried = field.look(others, w) < -part.cull
    f = f[~buried[f].all(1)]
    if np.linalg.det(part.matrix[:3, :3]) < 0:
        f = f[:, ::-1]
    me = bpy.data.meshes.new(part.name)
    me.from_pydata(R.to_blender(w).tolist(), [], f.tolist())
    ob = bpy.data.objects.new(part.name, me)
    bpy.context.scene.collection.objects.link(ob)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.delete(bm, geom=[x for x in bm.verts if not x.link_faces], context='VERTS')
    bm.to_mesh(me); bm.free()
    before = len(me.polygons)
    mod = ob.modifiers.new('decimate', 'DECIMATE')
    mod.ratio = part.tris / before
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.ops.object.modifier_apply(modifier='decimate')
    bm = bmesh.new(); bm.from_mesh(me)
    # Specks left behind by culling.
    seen, junk = set(), []
    for face in bm.faces:
        if face in seen: continue
        stack, island = [face], []
        seen.add(face)
        while stack:
            q = stack.pop(); island.append(q)
            for e in q.edges:
                for n in e.link_faces:
                    if n not in seen: seen.add(n); stack.append(n)
        if len(island) < 6: junk += island
    bmesh.ops.delete(bm, geom=junk, context='FACES')
    bm.to_mesh(me); bm.free()
    me.attributes.new('part', 'INT', 'FACE').data.foreach_set('value', np.full(len(me.polygons), index, np.int32))
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=np.radians(74), island_margin=0, area_weight=.6)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    # Equal texel density in metres, boosted for faces and trim.
    uv = np.empty(len(me.loops) * 2, F); me.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 3, 2)
    co = np.empty(len(me.vertices) * 3, F); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    li = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', li); t = co[li].reshape(-1, 3, 3)
    a3 = np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1).sum()
    d1, d2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    a2 = np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]).sum()
    uv *= np.sqrt(a3 / a2) * part.density
    me.uv_layers.active.data.foreach_set('uv', uv.ravel())
    ob.select_set(False)
    log(f'{part.name}: {before} -> {len(me.polygons)} triangles')
    return ob


def join(objects):
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = 'Team A character'
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=.0016, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    me = ob.data
    me.shade_smooth()
    me.set_sharp_from_angle(angle=np.radians(58))
    return ob


def arrays(ob):
    me = ob.data
    get = lambda col, prop, n, t: (lambda a: (col.foreach_get(prop, a), a)[1])(np.empty(n, t))
    v = R.from_blender(get(me.vertices, 'co', len(me.vertices) * 3, F).reshape(-1, 3))
    li = get(me.loops, 'vertex_index', len(me.loops), np.int32)
    n = R.from_blender(get(me.corner_normals, 'vector', len(me.loops) * 3, F).reshape(-1, 3))
    uv = get(me.uv_layers.active.data, 'uv', len(me.loops) * 2, F).reshape(-1, 2)
    part = get(me.attributes['part'].data, 'value', len(me.polygons), np.int32)
    return v, li.reshape(-1, 3), n.reshape(-1, 3, 3), uv.reshape(-1, 3, 2), part


# --------------------------------------------------------------------- bake
def bake(plist, field, v, tri, nrm, uv, pid):
    """Evaluate the detailed sculpt at every texel and encode it as PBR maps."""
    face, bary = rasterise(uv, SIZE)
    hit = np.flatnonzero(face.ravel() >= 0)
    fi, bc = face.ravel()[hit], bary.reshape(-1, 3)[hit]
    log(f'atlas coverage {len(hit) / SIZE ** 2:.0%}')
    pos = (v[tri[fi]] * bc[..., None]).sum(1).astype(F)
    sn = normalise((nrm[fi] * bc[..., None]).sum(1)).astype(F)
    # The tangent frame three.js derives from UV gradients (there is no tangent attribute),
    # with V up, so the map is an ordinary OpenGL/glTF normal map.
    t = v[tri]
    e1, e2 = (t[:, 1] - t[:, 0])[fi], (t[:, 2] - t[:, 0])[fi]
    d1, d2 = (uv[:, 1] - uv[:, 0])[fi], (uv[:, 2] - uv[:, 0])[fi]
    pu, pv = np.cross(e2, sn), np.cross(sn, e1)
    T = pu * d1[:, :1] + pv * d2[:, :1]
    B = pu * d1[:, 1:] + pv * d2[:, 1:]
    s = 1 / np.sqrt(np.maximum(np.maximum((T ** 2).sum(1), (B ** 2).sum(1)), 1e-20))[:, None]
    T, B, N = T * s, B * s, sn

    albedo, orm, normal = (np.zeros((len(hit), 3), F) for _ in range(3))
    for i, part in enumerate(plist):
        k = np.flatnonzero(pid[fi] == i)
        inv = np.linalg.inv(part.matrix)
        p = to_world(inv, pos[k]).astype(F)
        for _ in range(3):      # settle onto the detailed surface
            g = gradient(part.sdf, p, .0008)
            d = evaluate(part.sdf, p)
            p = p - np.clip(d, -.006, .006)[:, None] * g / np.maximum((g * g).sum(1, keepdims=True), .25)
        g = normalise(gradient(part.sdf, p, .0005, fine=True))
        wear = np.zeros(len(p), F)
        for h, a in ((.0035, .8), (.009, .6)):
            around = sum(evaluate(part.sdf, p + s * h * np.eye(3, dtype=F)[ax]) for ax in range(3) for s in (1, -1)) / (6 * h)
            wear += around * a * 1.6
        c, rough, metal = (np.concatenate(z) for z in zip(*[
            part.paint(*p[j:j + 400_000].T, np.clip(wear[j:j + 400_000], -1, 1)) for j in range(0, len(p), 400_000)]))
        m = part.matrix[:3, :3]
        wn = normalise(g @ m.T)
        # Where the projection slipped to another layer, trust the low poly.
        bad = (wn * sn[k]).sum(1) < .15
        wn[bad] = sn[k][bad]
        ao = field.occlusion(pos[k], sn[k])
        albedo[k] = np.clip(c, 0, 1) * (.82 + .18 * ao)[:, None]
        orm[k] = np.stack([ao, np.clip(rough, .08, 1), np.clip(metal, 0, 1)], 1)
        frame = np.stack([T[k], B[k], N[k]], 2)
        tn = np.linalg.solve(frame + np.eye(3) * 1e-7, wn[..., None])[..., 0]
        tn[:, 2] = np.maximum(tn[:, 2], .1)
        normal[k] = normalise(tn) * .5 + .5
        log(f'baked {part.name}: {len(k)} texels, {bad.mean():.1%} fallback')
    out = []
    for a, fill in ((albedo, .15), (normal, None), (orm, .8)):
        img = np.zeros((SIZE * SIZE, 3), F) + (fill if fill is not None else np.array([.5, .5, 1], F))
        img[hit] = a
        out.append(dilate(img.reshape(SIZE, SIZE, 3), face >= 0, 10))
    return out


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    plist = parts()
    field = Field(plist)
    log('combined field ready')
    ob = join([low_poly(p, field, i) for i, p in enumerate(plist)])
    v, tri, nrm, uv, pid = arrays(ob)
    log(f'{len(tri)} triangles')
    os.makedirs(TEXTURES, exist_ok=True)
    albedo, normal, orm = bake(plist, field, v, tri, nrm, uv, pid)
    save_image(f'{TEXTURES}/{SLUG}_basecolor.jpg', albedo, 90)
    save_image(f'{TEXTURES}/{SLUG}_normal.jpg', normal, 92)
    save_image(f'{TEXTURES}/{SLUG}_orm.jpg', orm.reshape(SIZE // 2, 2, SIZE // 2, 2, 3).mean((1, 3)), 88)
    names = [p.name for p in plist]
    joints, weights = R.skin(v, tri, pid, names)
    R.export(MODEL, BASE_RIG, v, tri, nrm, uv, joints, weights, SLUG)
    log('exported', MODEL, os.path.getsize(MODEL))
    R.save_workshop(WORKSHOP, MODEL, TEXTURES, SLUG)
    log('saved workshop')


if __name__ == '__main__':      # team_b/build.py imports this module
    main()
