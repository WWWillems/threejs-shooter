"""Build the Team B character: sculpt -> low poly -> texture atlas -> rigged GLB.

    blender -b --python assets/blender/scripts/team_b/build.py -- [--size 2048]

Shares the sculpting toolkit, bake and rig with ../team_a. Only the parts
(clothes, kit, person), their materials and their skin weights live here.
"""
import os, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, '../team_a'), HERE]      # `build` below is Team A's
sys.dont_write_bytecode = True
import build as core
import rig as R
from raster import save_image
from shapes import HAND_L, HAND_R, Part, frame
import clothes as C
import person as P
from kit import GEAR
from skinning import skin

SLUG = 'noir-team-b'
TEXTURES = f'{core.ROOT}/app/public/textures/{SLUG}'
MODEL = f'{core.ROOT}/app/public/models/noir-character-team-b.glb'
WORKSHOP = f'{core.ROOT}/assets/blender/noir-team-b.blend'


def splay(side):
    a = .17 * side
    return frame((np.cos(a), 0, np.sin(a)), (0, 1, 0), (-np.sin(a), 0, np.cos(a)), (.204 * side, 0, 0)) @ np.diag([side, 1, 1, 1])


def gear(name, lo, hi, tris, voxel=.0025, density=1.25):
    return Part(name, GEAR[name].sdf, GEAR[name].paint, lo, hi, tris, voxel, density)


def parts():
    fist, fist_paint = P.hand_sdf(P.FIST, (1, 0, 0))
    open_, open_paint = P.hand_sdf(P.OPEN, (0, 0, -1))
    return [
        Part('jacket', C.jacket, C.jacket_paint, (-.66, 1.03, -.21), (.66, 1.62, .22), 2600, .004, 1.1),
        Part('hoodie', C.hoodie, C.hoodie_paint, (-.23, .98, -.19), (.23, 1.55, .19), 300, .004),
        Part('hood', C.hood, C.hood_paint, (-.23, 1.40, -.20), (.23, 1.74, .26), 1050, .0035),
        Part('scarf', C.scarf, C.red_paint, (-.13, 1.39, -.21), (.13, 1.68, .11), 650, .003, 1.2),
        Part('trousers', C.trousers, C.trousers_paint, (-.34, .24, -.17), (.34, 1.09, .19), 1950, .004),
        gear('harness', (-.29, 1.13, -.21), (.29, 1.62, .23), 950),
        gear('chest_rig', (-.15, 1.16, -.22), (.15, 1.52, .03), 650, density=1.4),
        gear('pouches', (-.32, 1.11, -.22), (.32, 1.34, .18), 850),
        gear('belt', (-.24, 1.01, -.19), (.24, 1.15, .21), 450),
        gear('knee_pads', (-.33, .42, -.17), (.33, .68, .14), 760),
        gear('holster', (.02, .66, -.16), (.36, 1.10, .15), 680),
        gear('cargo', (-.36, .66, -.16), (-.02, 1.10, .15), 680),
        gear('hip_cloth', (.03, .74, .03), (.28, 1.14, .27), 400),
        gear('armband', (-.43, 1.24, -.13), (-.32, 1.60, .13), 320),
        Part('head', P.head, P.head_paint, (-.11, 1.47, -.14), (.11, 1.87, .13), 1750, .0025, 2.1),
        Part('mohawk', P.mohawk, P.mohawk_paint, (-.08, 1.64, -.18), (.08, 1.94, .18), 1000, .0025, 1.6),
        Part('hand.R', fist, fist_paint, (-.07, -.29, -.12), (.08, .09, .06), 740, .0025, 1.3, HAND_R),
        Part('hand.L', open_, open_paint, (-.09, -.29, -.07), (.08, .10, .07), 740, .0025, 1.3, HAND_L),
        Part('boot.R', C.boot, C.boot_paint, (-.08, -.01, -.24), (.08, .33, .13), 640, .0025, 1.1, splay(1)),
        Part('boot.L', C.boot, C.boot_paint, (-.08, -.01, -.24), (.08, .33, .13), 640, .0025, 1.1, splay(-1)),
    ]


def main():
    core.bpy.ops.wm.read_factory_settings(use_empty=True)
    plist = parts()
    field = core.Field(plist)
    core.log('combined field ready')
    ob = core.join([core.low_poly(p, field, i) for i, p in enumerate(plist)])
    v, tri, nrm, uv, pid = core.arrays(ob)
    core.log(f'{len(tri)} triangles')
    os.makedirs(TEXTURES, exist_ok=True)
    albedo, normal, orm = core.bake(plist, field, v, tri, nrm, uv, pid)
    half = core.SIZE // 2
    save_image(f'{TEXTURES}/{SLUG}_basecolor.jpg', albedo, 90)
    save_image(f'{TEXTURES}/{SLUG}_normal.jpg', normal, 92)
    save_image(f'{TEXTURES}/{SLUG}_orm.jpg', orm.reshape(half, 2, half, 2, 3).mean((1, 3)), 88)
    joints, weights = skin(v, tri, pid, [p.name for p in plist])
    R.export(MODEL, core.BASE_RIG, v, tri, nrm, uv, joints, weights, SLUG, 'Team B character')
    core.log('exported', MODEL, os.path.getsize(MODEL))
    R.save_workshop(WORKSHOP, MODEL, TEXTURES, SLUG, 'Noir team workshop B')
    core.log('saved workshop')


if __name__ == '__main__':
    main()
