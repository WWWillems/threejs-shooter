"""Skeleton, skin weights, animation re-solve and GLB writing for Team A."""
import json, struct
import numpy as np
import bpy
from sdf import smooth
from shapes import ARM_Y, ELBOW, HAND_L, HAND_R, PALM, SHOULDER

F = np.float32
UPPER, FORE = ELBOW - SHOULDER, PALM - ELBOW
UPPER_L, FORE_L = .360, .365       # the support arm reaches further, to the fore-end
TWIST = np.radians(26)             # bladed stance: left shoulder leads, head stays on target
FPS = 30
SUPPORT = np.array([0, -.065, -.28])   # grip point on a long gun, matches ArmIK.ts


def to_blender(p): return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)
def from_blender(p): return np.stack([p[..., 0], p[..., 2], -p[..., 1]], -1)


# ----------------------------------------------------------------- matrices
def quat_to_mat(q):
    x, y, z, w = np.asarray(q, float) / np.linalg.norm(q)
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def mat_to_quat(m):
    k = np.array([[m[0, 0] - m[1, 1] - m[2, 2], 0, 0, 0],
                  [m[0, 1] + m[1, 0], m[1, 1] - m[0, 0] - m[2, 2], 0, 0],
                  [m[0, 2] + m[2, 0], m[1, 2] + m[2, 1], m[2, 2] - m[0, 0] - m[1, 1], 0],
                  [m[2, 1] - m[1, 2], m[0, 2] - m[2, 0], m[1, 0] - m[0, 1], m[0, 0] + m[1, 1] + m[2, 2]]]) / 3
    w, v = np.linalg.eigh(k)
    q = v[:, -1]
    return q if q[3] >= 0 else -q


def trs(t, r):
    m = np.eye(4)
    m[:3, :3], m[:3, 3] = r, t
    return m


def yaw(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def unit(v): return v / np.linalg.norm(v)


def limb(hinge, along):
    y = unit(along)
    x = unit(hinge - y * (hinge @ y))
    return np.stack([x, y, np.cross(x, y)], 1)


# ------------------------------------------------------------------ base GLB
class Glb:
    def __init__(self, path):
        b = open(path, 'rb').read()
        n = struct.unpack('<I', b[12:16])[0]
        self.json, self.bin = json.loads(b[20:20 + n]), b[28 + n:]
        self.nodes = self.json['nodes']
        for x in self.nodes:
            x['name'] = x['name'].split('.')[0]
        self.parent = {c: i for i, x in enumerate(self.nodes) for c in x.get('children', [])}
        self.index = {x['name']: i for i, x in enumerate(self.nodes)}

    def accessor(self, i):
        a = self.json['accessors'][i]
        v = self.json['bufferViews'][a['bufferView']]
        c = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
        assert a['componentType'] == 5126
        return np.frombuffer(self.bin, '<f4', a['count'] * c, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, c).astype(float)

    def rest(self):
        return {x['name']: (np.array(x.get('translation', [0, 0, 0]), float), quat_to_mat(x.get('rotation', [0, 0, 0, 1]))) for x in self.nodes}

    def clip(self, anim):
        """Local transforms per frame at 30 fps."""
        ch = [(self.nodes[c['target']['node']]['name'], c['target']['path'],
               self.accessor(anim['samplers'][c['sampler']]['input'])[:, 0],
               self.accessor(anim['samplers'][c['sampler']]['output'])) for c in anim['channels']]
        end = max(t[-1] for _, _, t, _ in ch)
        times = np.arange(int(round(end * FPS)) + 1) / FPS
        frames = []
        for t in times:
            pose = self.rest()
            for name, path, ts, vs in ch:
                j = int(np.clip(np.searchsorted(ts, t + 1e-6) - 1, 0, len(ts) - 1))
                k = min(j + 1, len(ts) - 1)
                u = 0 if k == j else np.clip((t - ts[j]) / (ts[k] - ts[j]), 0, 1)
                a, b = vs[j], vs[k]
                if path == 'rotation' and a @ b < 0: b = -b
                val = a * (1 - u) + b * u
                if path == 'translation': pose[name] = (val, pose[name][1])
                elif path == 'rotation': pose[name] = (pose[name][0], quat_to_mat(val))
            frames.append(pose)
        return times, frames

    def world(self, pose):
        out = {}

        def go(i):
            n = self.nodes[i]['name']
            if n not in out:
                p = self.parent.get(i)
                out[n] = (go(p) if p is not None else np.eye(4)) @ trs(*pose[n])
            return out[n]
        for i in range(len(self.nodes)): go(i)
        return out


# ---------------------------------------------------------------- arm solve
def solve(shoulder, target, a, b, hint):
    d = target - shoulder
    dist = np.clip(np.linalg.norm(d), abs(a - b) + .001, a + b - .004)
    u = unit(d)
    bend = unit(hint - u * (hint @ u))
    along = (a * a + dist * dist - b * b) / (2 * dist)
    elbow = shoulder + u * along + bend * np.sqrt(max(0, a * a - along * along))
    hand = shoulder + u * dist
    return elbow, hand, -np.cross(u, bend)


def restance(glb, old, dead):
    """Re-solve one frame's upper body for the new shoulders and stance."""
    was = glb.world(old)
    new = dict(old)
    t, r = old['Spine']; new['Spine'] = (t, r @ yaw(-TWIST))
    t, r = old['Head']; new['Head'] = (t, yaw(TWIST) @ r)
    new['UpperArmL'] = (np.array([-SHOULDER, .39, 0]), np.eye(3))
    new['UpperArmR'] = (np.array([SHOULDER, .39, 0]), np.eye(3))
    spine = glb.world(new)['Spine']
    chest = was['Spine'][:3, :3]
    sock, hr = was['WeaponSocket'], was['HandR']

    s = (spine @ [SHOULDER, .39, 0, 1])[:3]
    e, h, hinge = solve(s, hr[:3, 3], UPPER, FORE, chest @ [.62, -1, .25])
    up, fo = limb(hinge, e - s), limb(hinge, h - e)
    new['UpperArmR'] = (new['UpperArmR'][0], spine[:3, :3].T @ up)
    new['ForearmR'] = (np.array([0, UPPER, 0]), up.T @ fo)
    new['HandR'] = (np.array([0, FORE, 0]), fo.T @ hr[:3, :3])
    slip = np.linalg.norm(h - hr[:3, 3])

    s = (spine @ [-SHOULDER, .39, 0, 1])[:3]
    hold = (sock @ [*SUPPORT, 1])[:3]
    target = hold * (1 - dead) + was['HandL'][:3, 3] * dead
    e, h, hinge = solve(s, target, UPPER_L, FORE_L, chest @ [-.75, -1, .15])
    up, fo = limb(hinge, e - s), limb(hinge, h - e)
    # Palm up under the fore-end, fingers wrapping towards the right.
    y = unit(unit(h - e) + sock[:3, :3] @ [0, 0, -.9])
    z = sock[:3, 1]; z = unit(z - y * (z @ y))
    palm = np.stack([np.cross(y, z), y, z], 1)
    new['UpperArmL'] = (new['UpperArmL'][0], spine[:3, :3].T @ up)
    new['ForearmL'] = (np.array([0, UPPER_L, 0]), up.T @ fo)
    new['HandL'] = (np.array([0, FORE_L, 0]), fo.T @ palm)
    return new, slip


def t_pose(glb):
    pose = glb.rest()
    for n in ('Head', 'Spine', 'Hips'):
        pose[n] = (pose[n][0], np.eye(3))
    right, left = limb(np.array([0, 1., 0]), np.array([1., 0, 0])), limb(np.array([0, -1., 0]), np.array([-1., 0, 0]))
    pose['UpperArmR'] = (np.array([SHOULDER, .39, 0]), right)
    pose['ForearmR'] = (np.array([0, UPPER, 0]), np.eye(3))
    pose['HandR'] = (np.array([0, FORE, 0]), right.T @ HAND_R[:3, :3])
    pose['UpperArmL'] = (np.array([-SHOULDER, .39, 0]), left)
    pose['ForearmL'] = (np.array([0, UPPER_L, 0]), np.eye(3))
    pose['HandL'] = (np.array([0, FORE_L, 0]), left.T @ HAND_L[:3, :3])
    return pose


# ------------------------------------------------------------------ weights
JOINTS = ['Head', 'HandL', 'ForearmL', 'UpperArmL', 'WeaponSocket', 'HandR', 'ForearmR', 'UpperArmR', 'Spine', 'TailL', 'TailR',
          'FootL', 'ShinL', 'ThighL', 'FootR', 'ShinR', 'ThighR', 'Hips', 'Root']


def skin(v, tri, pid, names):
    part = np.zeros(len(v), np.int32)
    part[tri.ravel()] = np.repeat(pid, 3)
    x, y, z = v.T.astype(float)
    ax, right = np.abs(x), x > 0
    W = {j: np.zeros(len(v)) for j in JOINTS}

    def add(mask, bone, w):
        W[bone][mask] += np.broadcast_to(w, len(v))[mask]

    def sided(mask, bone, w, side):
        add(mask, bone + 'R', w * side); add(mask, bone + 'L', w * (1 - side))
    at = lambda *n: np.isin(part, [names.index(k) for k in n])
    side = smooth(-.025, .025, x)
    torso = smooth(1.02, 1.17, y)

    m = at('coat')
    # The sleeve takes over around the shoulder joint, but never the ribs below it.
    arm = smooth(.120, .285, ax + .35 * (y - ARM_Y) * (y > ARM_Y)) * smooth(1.27, 1.42, y + .35 * np.clip(ax - .2, 0, .2)) \
        * (1 - smooth(1.535, 1.565, y) * smooth(.24, .20, ax))
    elbow = smooth(ELBOW - .060, ELBOW + .060, ax)
    hard = right.astype(float)
    sided(m, 'UpperArm', arm * (1 - elbow), hard); sided(m, 'Forearm', arm * elbow, hard)
    rest = 1 - arm
    loose = smooth(1.05, .82, y)
    back = smooth(.0, .13, z)
    leg, tail = loose * (1 - back) * .9, loose * back
    add(m, 'Spine', rest * torso)
    add(m, 'Hips', rest * (1 - torso) * (1 - leg - tail))
    sided(m, 'Thigh', rest * (1 - torso) * leg, side); sided(m, 'Tail', rest * (1 - torso) * tail, smooth(-.012, .012, x))

    m = at('trousers')
    thigh, shin = smooth(1.00, .86, y), smooth(.60, .46, y)
    add(m, 'Hips', 1 - thigh)
    sided(m, 'Thigh', thigh * (1 - shin), side); sided(m, 'Shin', thigh * shin, side)

    m = at('waistcoat', 'shirt', 'shirt collar', 'tie')
    add(m, 'Spine', torso); add(m, 'Hips', 1 - torso)
    add(at('belt'), 'Hips', 1)
    m = at('head'); nod = smooth(1.49, 1.60, y)
    add(m, 'Head', nod); add(m, 'Spine', 1 - nod)
    add(at('hat'), 'Head', 1)
    add(at('hand.R'), 'HandR', 1); add(at('hand.L'), 'HandL', 1)
    m = at('boot.R', 'boot.L'); shaft = smooth(.13, .22, y)
    sided(m, 'Foot', 1 - shaft, hard); sided(m, 'Shin', shaft, hard)

    w = np.stack([W[j] for j in JOINTS], 1)
    order = np.argsort(-w, 1)[:, :4]
    top = np.take_along_axis(w, order, 1)
    top /= top.sum(1, keepdims=True)

    # Lengthen the left arm to its bones now that everything else is symmetric.
    hand = at('hand.L')
    s = ax - SHOULDER
    longer = np.where(s < UPPER, s * UPPER_L / UPPER, UPPER_L + (s - UPPER) * FORE_L / FORE)
    sleeve = at('coat') & (x < -SHOULDER)
    v[sleeve, 0] = -(SHOULDER + longer[sleeve])
    v[hand, 0] -= UPPER_L + FORE_L - UPPER - FORE
    return order, top


# -------------------------------------------------------------------- export
def export(path, base, v, tri, nrm, uv, joints, weights, material, title='Team A character'):
    glb = Glb(base)
    bones = [glb.nodes[j]['name'] for j in glb.json['skins'][0]['joints']]
    lookup = np.array([bones.index(j) if j in bones else 255 for j in JOINTS])
    corner = np.concatenate([v[tri].reshape(-1, 3), nrm.reshape(-1, 3), uv.reshape(-1, 2), tri.reshape(-1, 1)], 1)
    _, first, inverse = np.unique(np.round(corner, 5), axis=0, return_index=True, return_inverse=True)
    corner, idx = corner[first], inverse.ravel()
    vi = corner[:, 8].astype(int)
    j4 = lookup[joints[vi]]; w8 = np.round(weights[vi] * 255).astype(int)
    w8[:, 0] += 255 - w8.sum(1)
    assert (j4[w8 > 0] != 255).all()
    j4[w8 == 0] = 0

    blob, views, accessors = bytearray(), [], []

    def put(a, ctype, kind, target=None, norm=False, bounds=False):
        while len(blob) % 4: blob.append(0)
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': a.nbytes, **({'target': target} if target else {})})
        blob.extend(a.tobytes())
        acc = {'bufferView': len(views) - 1, 'componentType': ctype, 'count': len(a), 'type': kind}
        if norm: acc['normalized'] = True
        if bounds:
            f = a.reshape(len(a), -1)
            acc['min'], acc['max'] = f.min(0).tolist(), f.max(0).tolist()
        accessors.append(acc)
        return len(accessors) - 1

    st = corner[:, 6:8].astype('<f4').copy(); st[:, 1] = 1 - st[:, 1]
    prim = {'attributes': {
        'POSITION': put(corner[:, :3].astype('<f4'), 5126, 'VEC3', 34962, bounds=True),
        'NORMAL': put(corner[:, 3:6].astype('<f4'), 5126, 'VEC3', 34962),
        'TEXCOORD_0': put(st, 5126, 'VEC2', 34962),
        'JOINTS_0': put(j4.astype('u1'), 5121, 'VEC4', 34962),
        'WEIGHTS_0': put(w8.astype('u1'), 5121, 'VEC4', 34962, norm=True)},
        'indices': put(idx.astype('<u2' if len(corner) < 65535 else '<u4'), 5123 if len(corner) < 65535 else 5125, 'SCALAR', 34963), 'material': 0}

    pose = t_pose(glb)
    bind = glb.world(pose)
    ibm = np.stack([np.linalg.inv(bind[b]).T for b in bones]).astype('<f4').reshape(-1, 16)
    nodes, mesh_node = [], None
    for i, n in enumerate(glb.nodes):
        t, r = pose[n['name']]
        q = {'name': n['name'], 'translation': [round(float(c), 6) for c in t], 'rotation': [round(float(c), 7) for c in mat_to_quat(r)]}
        if 'children' in n: q['children'] = n['children']
        if 'mesh' in n:
            q = {'name': title, 'mesh': 0, 'skin': 0}
            mesh_node = mesh_node if mesh_node is not None else i
        nodes.append(q)
    assert sum('mesh' in n for n in nodes) == 1, 'base rig should have a single skinned mesh'

    clips, worst = [], 0
    for anim in glb.json['animations']:
        times, frames = glb.clip(anim)
        out = []
        for k, f in enumerate(frames):
            dead = smooth(0., .35, k / max(1, len(frames) - 1)) if anim['name'] == 'Death' else 0.
            p, slip = restance(glb, f, dead)
            worst = max(worst, slip)
            out.append(p)
        ti = put(times.astype('<f4'), 5126, 'SCALAR', bounds=True)
        channels, samplers = [], []
        for b in bones:
            q = np.array([mat_to_quat(p[b][1]) for p in out])
            for k in range(1, len(q)):
                if q[k] @ q[k - 1] < 0: q[k] *= -1
            t = np.array([p[b][0] for p in out])
            for path_, vals, kind in (('rotation', q, 'VEC4'), ('translation', t, 'VEC3')):
                if path_ == 'translation' and np.ptp(t, axis=0).max() < 1e-5 and np.allclose(t[0], pose[b][0], atol=1e-5): continue
                still = np.ptp(vals, axis=0).max() < 1e-6
                samplers.append({'input': put(times[:1].astype('<f4'), 5126, 'SCALAR', bounds=True) if still else ti,
                                 'output': put((vals[:1] if still else vals).astype('<f4'), 5126, kind)})
                channels.append({'sampler': len(samplers) - 1, 'target': {'node': glb.index[b], 'path': path_}})
        clips.append({'name': anim['name'], 'channels': channels, 'samplers': samplers})
    print(f'right hand drift {worst * 1000:.2f} mm; {len(corner)} vertices, {len(tri)} triangles', flush=True)

    doc = {'asset': {'version': '2.0', 'generator': 'team_a/build.py'}, 'scene': 0, 'scenes': [{'nodes': glb.json['scenes'][0]['nodes']}],
           'nodes': nodes, 'meshes': [{'name': title, 'primitives': [prim]}],
           'materials': [{'name': material, 'pbrMetallicRoughness': {'baseColorFactor': [.05, .045, .04, 1], 'metallicFactor': 0, 'roughnessFactor': .85}}],
           'skins': [{'joints': glb.json['skins'][0]['joints'], 'inverseBindMatrices': put(ibm, 5126, 'MAT4')}],
           'animations': clips, 'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}
    while len(blob) % 4: blob.append(0)
    doc['buffers'][0]['byteLength'] = len(blob)
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(text) + len(blob)))
        f.write(struct.pack('<I4s', len(text), b'JSON') + text + struct.pack('<I4s', len(blob), b'BIN\0') + blob)


def textured(material, folder, slug):
    """Wire the external maps into a Blender material."""
    material.use_nodes = True
    nt = material.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')

    def image(kind, data):
        n = nt.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(f'{folder}/{slug}_{kind}.jpg', check_existing=True)
        if data: n.image.colorspace_settings.name = 'Non-Color'
        return n
    nt.links.new(image('basecolor', False).outputs[0], bsdf.inputs['Base Color'])
    split = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(image('orm', True).outputs[0], split.inputs[0])
    nt.links.new(split.outputs[1], bsdf.inputs['Roughness']); nt.links.new(split.outputs[2], bsdf.inputs['Metallic'])
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(image('normal', True).outputs[0], nm.inputs['Color']); nt.links.new(nm.outputs[0], bsdf.inputs['Normal'])


def save_workshop(blend, model, folder, slug, scene='Noir team workshop A'):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.name = scene
    bpy.context.scene.render.fps = FPS
    bpy.ops.import_scene.gltf(filepath=model)
    for m in bpy.data.materials:
        if m.name.startswith(slug): textured(m, folder, slug)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=blend, compress=True)
    bpy.ops.file.make_paths_relative()
    bpy.ops.wm.save_mainfile(compress=True)
