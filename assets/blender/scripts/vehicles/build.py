"""Build the parked vehicles: sculpt -> low poly -> one shared texture atlas -> GLBs.

    blender -b --python assets/blender/scripts/vehicles/build.py -- [--size 2048] [--out DIR]

`--out` writes the models and textures somewhere else, for a trial. Sizes stay inside the
collision boxes of `shared/src/sim/props.ts`; changing one means changing the other.
"""
import argparse, json, os, struct, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import bpy, bmesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '../team_a'))
sys.dont_write_bytecode = True
import meshing
from meshing import F, gradient, normalise, polygonise, to_world
from raster import dilate, rasterise
from kit import ROOT

ap = argparse.ArgumentParser()
ap.add_argument('--size', type=int, default=2048)
ap.add_argument('--only', default='sedan,minivan,minibus')
ap.add_argument('--out', default='')
args = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
SIZE, SLUG, LAMPS = args.size, 'noir-vehicles', 'noir-vehicle-lamps'
MODELS = args.out or f'{ROOT}/app/public/models'
TEXTURES = args.out or f'{ROOT}/app/public/textures/{SLUG}'
MODULES = {'sedan': 'sedan', 'minivan': 'van', 'minibus': 'bus'}      # prop type in the game -> sculpt
clock = time.time()
pool = ThreadPoolExecutor()


def log(*a):
    print(f'[vehicles {time.time() - clock:6.1f}s]', *a, flush=True)


def evaluate(fn, p, chunk=60_000, **kw):
    """As in the character build, but on every core: numpy lets go of the interpreter lock."""
    def one(i):
        q = p[i:i + chunk].astype(F)
        return fn(q[:, 0], q[:, 1], q[:, 2], **kw)
    return np.concatenate(list(pool.map(one, range(0, len(p), chunk)))).astype(F) if len(p) else np.empty(0, F)


meshing.evaluate = evaluate


def to_blender(p):
    return np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)


def from_blender(p):
    return np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1)


class Field:
    """A whole vehicle standing on the street, for hidden faces and ambient occlusion."""
    step = .018

    def __init__(self, plist):
        corners = [to_world(m, np.array([p.lo, p.hi])) for p in plist for m in p.copies]
        self.lo = np.min(corners, (0, 1)) - .5
        self.n = np.ceil((np.max(corners, (0, 1)) + .5 - self.lo) / self.step).astype(int) + 1
        axes = [(self.lo[i] + np.arange(self.n[i]) * self.step).astype(F) for i in range(3)]
        self.each = {}
        for part in plist:
            grid = np.full(self.n, .6, F)
            for m in part.copies:
                box = to_world(m, np.array([[x, y, z] for x in (part.lo[0], part.hi[0]) for y in (part.lo[1], part.hi[1]) for z in (part.lo[2], part.hi[2])]))
                a = np.clip(((box.min(0) - .45 - self.lo) / self.step).astype(int), 0, self.n)
                b = np.clip(((box.max(0) + .45 - self.lo) / self.step).astype(int) + 1, 0, self.n)
                p = np.stack(np.meshgrid(*[axes[i][a[i]:b[i]] for i in range(3)], indexing='ij'), -1)
                d = evaluate(part.sdf, to_world(np.linalg.inv(m), p.reshape(-1, 3))).reshape(p.shape[:3])
                window = tuple(slice(a[i], b[i]) for i in range(3))
                grid[window] = np.minimum(grid[window], d)
            self.each[part.name] = grid
        ground = np.broadcast_to(np.maximum(axes[1], .02)[None, :, None], self.n)
        self.all = np.minimum(np.min(list(self.each.values()), axis=0), ground).astype(F)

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
        dirs = normalise(np.random.default_rng(4).normal(size=(20, 3))).astype(F)
        total, weight = np.zeros(len(p), F), np.zeros(len(p), F)
        for d in dirs:
            c = n @ d
            v = normalise(np.where(c[:, None] < 0, -d, d) + n * .25)
            c = np.clip((v * n).sum(1), 0, 1)
            open_ = np.ones(len(p), F)
            for h in (.04, .09, .18, .34):
                open_ = np.minimum(open_, np.clip(self.look(self.all, p + n * .012 + v * h) / (h * .6) + .1, 0, 1))
            total += open_ * c
            weight += c
        return total / weight


def low_poly(name, part, field, index):
    v, f = polygonise(part)
    first = part.copies[0]
    w = to_world(first, v)
    others = [g for k, g in field.each.items() if k != part.name]
    if others:
        buried = field.look(np.min(others, axis=0), w) < -part.cull
        f = f[~buried[f].all(1)]
    if part.lamp:       # only the outside of a lens is ever seen
        nrm = np.cross(w[f[:, 1]] - w[f[:, 0]], w[f[:, 2]] - w[f[:, 0]])
        mid = w[f].mean(1)
        f = f[(field.look(field.each['body'], mid) > -.004) | (nrm @ np.array([0, 0, np.sign(mid[:, 2].mean())]) > 0) & (field.look(field.each['body'], mid) > -.006)]
    me = bpy.data.meshes.new(part.name)
    me.from_pydata(to_blender(w).tolist(), [], f.tolist())
    ob = bpy.data.objects.new(part.name, me)
    bpy.context.scene.collection.objects.link(ob)
    before = len(f)
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    mod = ob.modifiers.new('decimate', 'DECIMATE')
    mod.ratio = min(1, part.tris / before)
    bpy.ops.object.modifier_apply(modifier='decimate')
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.delete(bm, geom=[x for x in bm.verts if not x.link_faces], context='VERTS')
    layer = bm.faces.layers.int.new('under')
    # The underside only shows in puddles: its own islands, at a fraction of the texels.
    under = [q for q in bm.faces if q.normal.z < -.55 and q.calc_center_median().z < .5] if part.name == 'body' else []
    for q in under: q[layer] = 1
    bmesh.ops.split(bm, geom=under)
    bm.to_mesh(me); bm.free()
    me.attributes.new('part', 'INT', 'FACE').data.foreach_set('value', np.full(len(me.polygons), index, np.int32))
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=np.radians(60), island_margin=0, area_weight=.6)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(me.loops) * 2, F); me.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 3, 2)
    co = np.empty(len(me.vertices) * 3, F); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    li = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', li); t = co[li].reshape(-1, 3, 3)
    below = np.empty(len(me.polygons), np.int32); me.attributes['under'].data.foreach_get('value', below)
    a3 = np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1).sum()
    d1, d2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    a2 = np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]).sum()
    uv = uv * (np.sqrt(a3 / a2) * part.density * np.where(below == 1, .25, 1))[:, None, None]
    me.uv_layers.active.data.foreach_set('uv', uv.astype(F).ravel())
    ob.select_set(False)
    log(f'{name} {part.name}: {before} -> {len(me.polygons)} triangles x{len(part.copies)}')
    return ob


def join(objects):
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=.0014, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    ob.data.shade_smooth()
    ob.data.set_sharp_from_angle(angle=np.radians(50))
    return ob


def arrays(ob):
    me = ob.data
    get = lambda col, prop, n, t: (lambda a: (col.foreach_get(prop, a), a)[1])(np.empty(n, t))
    v = from_blender(get(me.vertices, 'co', len(me.vertices) * 3, F).reshape(-1, 3))
    li = get(me.loops, 'vertex_index', len(me.loops), np.int32)
    n = from_blender(get(me.corner_normals, 'vector', len(me.loops) * 3, F).reshape(-1, 3))
    uv = get(me.uv_layers.active.data, 'uv', len(me.loops) * 2, F).reshape(-1, 2)
    part = get(me.attributes['part'].data, 'value', len(me.polygons), np.int32)
    return v[li].reshape(-1, 3, 3), n.reshape(-1, 3, 3), uv.reshape(-1, 3, 2), part


def bake(entries, fields, tri, nrm, uv, pid):
    face, bary = rasterise(uv, SIZE)
    hit = np.flatnonzero(face.ravel() >= 0)
    fi, bc = face.ravel()[hit], bary.reshape(-1, 3)[hit]
    log(f'atlas coverage {len(hit) / SIZE ** 2:.0%}')
    pos = (tri[fi] * bc[..., None]).sum(1).astype(F)
    sn = normalise((nrm[fi] * bc[..., None]).sum(1)).astype(F)
    # The tangent frame three.js derives from UV gradients, with V up: an OpenGL normal map.
    e1, e2 = (tri[:, 1] - tri[:, 0])[fi], (tri[:, 2] - tri[:, 0])[fi]
    d1, d2 = (uv[:, 1] - uv[:, 0])[fi], (uv[:, 2] - uv[:, 0])[fi]
    pu, pv = np.cross(e2, sn), np.cross(sn, e1)
    T, B = pu * d1[:, :1] + pv * d2[:, :1], pu * d1[:, 1:] + pv * d2[:, 1:]
    s = 1 / np.sqrt(np.maximum(np.maximum((T ** 2).sum(1), (B ** 2).sum(1)), 1e-20))[:, None]
    T, B = T * s, B * s
    albedo, orm, normal = (np.zeros((len(hit), 3), F) for _ in range(3))
    for i, (name, part) in enumerate(entries):
        k = np.flatnonzero(pid[fi] == i)
        m = part.copies[0]
        p = to_world(np.linalg.inv(m), pos[k]).astype(F)
        for _ in range(2):      # settle onto the sculpt
            g = gradient(part.sdf, p, .001)
            p = p - np.clip(evaluate(part.sdf, p), -.02, .02)[:, None] * g / np.maximum((g * g).sum(1, keepdims=True), .25)
        g = normalise(gradient(part.sdf, p, .0007, fine=True))
        wear = np.zeros(len(p), F)
        for h, a in ((.008, .8), (.02, .6)):
            wear += sum(evaluate(part.sdf, p + s * h * np.eye(3, dtype=F)[ax]) for ax in range(3) for s in (1, -1)) / (6 * h) * a * 1.6
        smooth_n = normalise(gradient(part.sdf, p, .002))
        chunks = [slice(j, j + 60_000) for j in range(0, len(p), 60_000)]
        c, rough, metal = (np.concatenate(z) for z in zip(*pool.map(lambda j: part.paint(*p[j].T, smooth_n[j], np.clip(wear[j], -1, 1)), chunks)))
        wn = normalise(g @ m[:3, :3].T)
        bad = (wn * sn[k]).sum(1) < .15
        wn[bad] = sn[k][bad]
        ao = fields[name].occlusion(pos[k], sn[k])
        albedo[k] = np.clip(c, 0, 1) if part.lamp else np.clip(c, 0, 1) * (.75 + .25 * ao)[:, None]
        orm[k] = np.stack([ao, np.clip(rough, .06, 1), np.clip(metal, 0, 1)], 1)
        frame = np.stack([T[k], B[k], sn[k]], 2)
        tn = np.linalg.solve(frame + np.eye(3) * 1e-7, wn[..., None])[..., 0]
        tn[:, 2] = np.maximum(tn[:, 2], .1)
        normal[k] = normalise(tn) * .5 + .5
        log(f'baked {name} {part.name}: {len(k)} texels, {bad.mean():.1%} fallback')
    out = []
    for a, fill in ((albedo, .06), (normal, None), (orm, .8)):
        img = np.zeros((SIZE * SIZE, 3), F) + (fill if fill is not None else np.array([.5, .5, 1], F))
        img[hit] = a
        out.append(dilate(img.reshape(SIZE, SIZE, 3), face >= 0, 10))
    return out


def save_webp(path, rgb, quality):
    h, w, _ = rgb.shape
    im = bpy.data.images.new(os.path.basename(path), w, h, alpha=False)
    im.colorspace_settings.name = 'Non-Color'
    px = np.ones((h, w, 4), F)
    px[..., :3] = np.clip(rgb[::-1], 0, 1)
    im.pixels.foreach_set(px.ravel())
    im.file_format = 'WEBP'
    im.save(filepath=path, quality=quality)
    bpy.data.images.remove(im)


def export(path, name, groups):
    """groups: material -> (positions, normals, uvs) per triangle corner."""
    blob, views, accessors, primitives = b'', [], [], []

    def add(a, target, kind):
        nonlocal blob
        blob += b'\0' * (-len(blob) % 4)
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=a.nbytes, target=target))
        info = dict(bufferView=len(views) - 1, componentType={'f': 5126, 'H': 5123}[a.dtype.char], count=len(a), type=kind)
        if kind == 'VEC3': info.update(min=a.min(0).tolist(), max=a.max(0).tolist())
        accessors.append(info)
        blob += a.tobytes()
        return len(accessors) - 1

    for i, (p, n, t) in enumerate(groups.values()):
        corner = np.concatenate([p.reshape(-1, 3), n.reshape(-1, 3), t.reshape(-1, 2)], 1).astype(F)
        _, first, inverse = np.unique(np.round(corner, 5), axis=0, return_index=True, return_inverse=True)
        c = corner[first]
        assert len(c) < 65536
        flipped = np.stack([c[:, 6], 1 - c[:, 7]], 1)        # glTF counts V downwards
        primitives.append(dict(attributes=dict(POSITION=add(c[:, :3].copy(), 34962, 'VEC3'), NORMAL=add(c[:, 3:6].copy(), 34962, 'VEC3'),
                                               TEXCOORD_0=add(flipped, 34962, 'VEC2')), indices=add(inverse.ravel().astype(np.uint16), 34963, 'SCALAR'), material=i))
    doc = dict(asset=dict(version='2.0', generator='vehicles/build.py'), scene=0, scenes=[dict(nodes=[0])], nodes=[dict(mesh=0, name=name)],
               meshes=[dict(name=name, primitives=primitives)], materials=[dict(name=m, pbrMetallicRoughness=dict(metallicFactor=0)) for m in groups],
               accessors=accessors, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    blob += b'\0' * (-len(blob) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(blob)))
        f.write(struct.pack('<II', len(text), 0x4E4F534A) + text + struct.pack('<II', len(blob), 0x004E4942) + blob)


def workshop(names):
    """The finished models side by side in a .blend to open and look around in, and a picture of them."""
    from mathutils import Vector
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = 'Noir vehicles'
    for i, name in enumerate(names):
        bpy.ops.import_scene.gltf(filepath=f'{MODELS}/noir-{name}.glb')
        for ob in bpy.context.selected_objects:
            if ob.parent is None: ob.location.x += (i - 1) * 4.2
    for m in bpy.data.materials:
        slug = m.name.split('.')[0]
        if slug not in (SLUG, LAMPS): continue
        nt = m.node_tree
        bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')

        def image(kind, data=True):
            n = nt.nodes.new('ShaderNodeTexImage')
            n.image = bpy.data.images.load(f'{TEXTURES}/{SLUG}_{kind}.webp', check_existing=True)
            if data: n.image.colorspace_settings.name = 'Non-Color'
            return n.outputs[0]
        colour, split, bump = image('basecolor', False), nt.nodes.new('ShaderNodeSeparateColor'), nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(colour, bsdf.inputs['Base Color'])
        nt.links.new(image('orm'), split.inputs[0])
        nt.links.new(split.outputs[1], bsdf.inputs['Roughness']); nt.links.new(split.outputs[2], bsdf.inputs['Metallic'])
        nt.links.new(image('normal'), bump.inputs['Color']); nt.links.new(bump.outputs[0], bsdf.inputs['Normal'])
        if slug == LAMPS:
            nt.links.new(colour, bsdf.inputs['Emission Color'])
            bsdf.inputs['Emission Strength'].default_value = 2.5
    aim = lambda at: (Vector((0, 0, 1.4)) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.mesh.primitive_plane_add(size=80)
    ground = bpy.data.materials.new('street'); ground.use_nodes = True
    ground.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.05, .05, .05, 1)
    bpy.context.object.data.materials.append(ground)
    world = scene.world = bpy.data.worlds.new('night'); world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (.25, .3, .4, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = .7
    for at, energy, colour, size in (((9, 8, 7), 2200, (1, .72, .42), 2), ((-10, 5, 8), 1500, (1, .8, .6), 3), ((0, 0, 11), 700, (.8, .9, 1), 6)):
        bpy.ops.object.light_add(type='AREA', location=at, rotation=aim(at))
        bpy.context.object.data.energy, bpy.context.object.data.color, bpy.context.object.data.size = energy, colour, size
    bpy.ops.object.camera_add(location=(-18, 24, 20), rotation=aim((-18, 24, 20)))
    scene.camera = bpy.context.object
    scene.camera.data.type, scene.camera.data.ortho_scale = 'ORTHO', 16.5
    scene.render.engine, scene.cycles.samples, scene.cycles.use_denoising = 'CYCLES', 48, True
    scene.view_settings.view_transform = 'AgX'
    scene.render.resolution_x, scene.render.resolution_y = 1600, 900
    scene.render.filepath = f'{ROOT}/assets/blender/noir-vehicles-preview.png'
    bpy.ops.render.render(write_still=True)
    bpy.context.preferences.filepaths.save_version = 0
    blend = f'{ROOT}/assets/blender/noir-vehicles.blend'
    bpy.ops.wm.save_as_mainfile(filepath=blend, compress=True)
    bpy.ops.file.make_paths_relative()
    bpy.ops.wm.save_mainfile(compress=True)
    log('saved', blend)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.image_settings.file_format = 'WEBP'
    entries, fields, objects = [], {}, []
    for name in args.only.split(','):
        plist = __import__(MODULES[name]).parts()
        fields[name] = Field(plist)
        for part in plist:
            objects.append(low_poly(name, part, fields[name], len(entries)))
            entries.append((name, part))
    tri, nrm, uv, pid = arrays(join(objects))
    os.makedirs(TEXTURES, exist_ok=True)
    albedo, normal, orm = bake(entries, fields, tri, nrm, uv, pid)
    save_webp(f'{TEXTURES}/{SLUG}_basecolor.webp', albedo, 92)
    save_webp(f'{TEXTURES}/{SLUG}_normal.webp', normal, 90)
    save_webp(f'{TEXTURES}/{SLUG}_orm.webp', orm.reshape(SIZE // 2, 2, SIZE // 2, 2, 3).mean((1, 3)), 86)
    for name in fields:
        groups = {}
        for i, (owner, part) in enumerate(entries):
            if owner != name: continue
            k = pid == i
            for m in part.copies:
                move = m @ np.linalg.inv(part.copies[0])
                p, n, t = to_world(move, tri[k].reshape(-1, 3)).reshape(-1, 3, 3), (nrm[k].reshape(-1, 3) @ move[:3, :3].T).reshape(-1, 3, 3), uv[k]
                if np.linalg.det(move[:3, :3]) < 0:
                    p, n, t = p[:, ::-1], n[:, ::-1], t[:, ::-1]
                groups.setdefault(LAMPS if part.lamp else SLUG, []).append((p, n, t))
        groups = {k: [np.concatenate(a) for a in zip(*g)] for k, g in groups.items()}
        path = f'{MODELS}/noir-{name}.glb'
        export(path, f'noir-{name}', groups)
        every = np.concatenate([g[0].reshape(-1, 3) for g in groups.values()])
        log(f'{name}: {sum(len(g[0]) for g in groups.values())} triangles, {os.path.getsize(path) // 1024} KB, from {every.min(0).round(2)} to {every.max(0).round(2)}')
    if not args.out:
        workshop(list(fields))


if __name__ == '__main__':
    main()
