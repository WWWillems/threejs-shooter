"""Which bone moves which part of Team B. Same skeleton and clips as Team A."""
import numpy as np
from sdf import smooth
from shapes import ARM_Y, ELBOW, SHOULDER
from rig import FORE_L, JOINTS, UPPER, UPPER_L, FORE
from person import GLOVE_END
from shapes import PALM

WRIST = PALM + GLOVE_END          # where the bare forearm meets the glove


def lengthen(s):
    """Left arm: the support side has longer bones, but the glove keeps its size."""
    reach = WRIST + .02 - ELBOW
    stretch = (reach + FORE_L - FORE) / reach
    return np.where(s < UPPER, s * UPPER_L / UPPER,
                    np.where(s < UPPER + reach, UPPER_L + (s - UPPER) * stretch, UPPER_L - UPPER + FORE_L - FORE + s))


def skin(v, tri, pid, names):
    part = np.zeros(len(v), np.int32)
    part[tri.ravel()] = np.repeat(pid, 3)
    x, y, z = v.T.astype(float)
    ax, hard = np.abs(x), (x > 0).astype(float)
    W = {j: np.zeros(len(v)) for j in JOINTS}

    def add(mask, bone, w):
        W[bone][mask] += np.broadcast_to(w, len(v))[mask]

    def sided(mask, bone, w, side):
        add(mask, bone + 'R', w * side); add(mask, bone + 'L', w * (1 - side))
    at = lambda *n: np.isin(part, [names.index(k) for k in n])

    # Hips and belt stay square while the chest twists above them.
    torso = lambda h: smooth(1.095, 1.215, h)
    arm = smooth(.195, .310, ax + .35 * (y - ARM_Y) * (y > ARM_Y)) * smooth(1.26, 1.40, y + .35 * np.clip(ax - .2, 0, .2)) \
        * (1 - smooth(1.535, 1.565, y) * smooth(.24, .20, ax))
    elbow = smooth(ELBOW - .060, ELBOW + .060, ax)
    m = at('jacket', 'harness')
    sided(m, 'UpperArm', arm * (1 - elbow), hard); sided(m, 'Forearm', arm * elbow, hard)
    add(m, 'Spine', (1 - arm) * torso(y)); add(m, 'Hips', (1 - arm) * (1 - torso(y)))
    m = at('hoodie', 'chest_rig')
    add(m, 'Spine', torso(y)); add(m, 'Hips', 1 - torso(y))
    m = at('pouches')
    add(m, 'Spine', torso(1.235)); add(m, 'Hips', 1 - torso(1.235))
    add(at('hood'), 'Spine', 1)
    m = at('scarf'); nod = .45 * smooth(1.57, 1.66, y)
    add(m, 'Head', nod); add(m, 'Spine', 1 - nod)
    add(at('belt'), 'Hips', 1)
    m = at('head'); nod = smooth(1.49, 1.60, y)
    add(m, 'Head', nod); add(m, 'Spine', 1 - nod)
    add(at('mohawk'), 'Head', 1)
    add(at('armband'), 'UpperArmL', 1)

    thigh, shin = smooth(1.00, .86, y), smooth(.60, .46, y)
    side = smooth(-.025, .025, x)
    m = at('trousers', 'holster', 'cargo')
    add(m, 'Hips', 1 - thigh)
    sided(m, 'Thigh', thigh * (1 - shin), side); sided(m, 'Shin', thigh * shin, side)
    m = at('knee_pads'); stiff = .5 + .45 * (shin - .5)
    sided(m, 'Thigh', 1 - stiff, side); sided(m, 'Shin', stiff, side)
    m = at('hip_cloth'); loose = smooth(1.05, .86, y)
    add(m, 'Hips', 1 - loose); add(m, 'TailR', loose * .55); add(m, 'ThighR', loose * .45)
    m = at('boot.R', 'boot.L'); shaft = smooth(.13, .24, y)
    sided(m, 'Foot', 1 - shaft, hard); sided(m, 'Shin', shaft, hard)
    m = at('hand.R', 'hand.L'); wrist = smooth(WRIST - .045, WRIST + .030, ax)
    sided(m, 'Hand', wrist, hard); sided(m, 'Forearm', 1 - wrist, hard)

    w = np.stack([W[j] for j in JOINTS], 1)
    order = np.argsort(-w, 1)[:, :4]
    top = np.take_along_axis(w, order, 1)
    top /= top.sum(1, keepdims=True)

    left = at('jacket', 'harness', 'hand.L', 'armband') & (x < -SHOULDER)
    v[left, 0] = -(SHOULDER + lengthen(ax[left] - SHOULDER))
    return order, top
