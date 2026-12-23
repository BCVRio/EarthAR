"""Give the story animals real skeletons and animation, with Blender running headless.

    pip install bpy            # Blender 5 as a Python module, no window needed
    python tools/blender/rig_actors.py [name ...]

Reads the static models kept in tools/blender/source/, builds an armature and vertex weights for each kind of
animal, keys looping clips, and writes the rigged GLBs to public/assets/actors/.

Everything below is written in glTF space, the space the app sees: x across, y up, z nose to tail (nose at +z,
except the otter, which floats on its back with its head at -z). Models span -0.95..0.95 on their longest side.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'source')
OUT = os.path.join(HERE, '..', '..', 'public', 'assets', 'actors')
FPS = 24
TAU = math.tau


def to_blender(p):
    return Vector((p[0], -p[2], p[1]))


AXES = {'x': Vector((1, 0, 0)), 'y': Vector((0, 0, 1)), 'z': Vector((0, -1, 0))}  # glTF axes in Blender space


def smooth(x, a, b):
    t = np.clip((np.asarray(x, dtype=float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------ scene helpers
def load(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, f'{name}.glb'), merge_vertices=True)
    mesh = next(o for o in bpy.data.objects if o.type == 'MESH')
    mesh.name = mesh.data.name = name
    bpy.ops.object.select_all(action='DESELECT')
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in [o for o in bpy.data.objects if o is not mesh]:
        bpy.data.objects.remove(o)
    v = np.array([p.co[:] for p in mesh.data.vertices])
    return mesh, np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1)


def armature(bones):
    """bones: [(name, parent, head, tail)] in glTF space."""
    data = bpy.data.armatures.new('rig')
    rig = bpy.data.objects.new('rig', data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for name, parent, head, tail in bones:
        b = data.edit_bones.new(name)
        b.head, b.tail = to_blender(head), to_blender(tail)
        if parent:
            b.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    for b in rig.pose.bones:
        b.rotation_mode = 'QUATERNION'
    return rig


def bind(mesh, rig, weights):
    """weights: {bone: array of per-vertex weights}; normalised here."""
    total = np.maximum(sum(weights.values()), 1e-6)
    for name, w in weights.items():
        g = mesh.vertex_groups.new(name=name)
        for i, x in enumerate(w / total):
            if x > 0.004:
                g.add([i], float(x), 'REPLACE')
    mesh.parent = rig
    mesh.modifiers.new('rig', 'ARMATURE').object = rig


def chain(s, joints, blend):
    """Weights for bones laid end to end along `s`; joints are the inner boundaries, ascending."""
    steps = [np.ones_like(s)] + [smooth(s, j - blend, j + blend) for j in joints] + [np.zeros_like(s)]
    return [steps[i] - steps[i + 1] if i + 1 < len(steps) - 1 else steps[i] for i in range(len(steps) - 1)]


def turn(rig, bone, *rotations):
    """Rotate a bone about the model's own axes: (axis, degrees), applied in order."""
    rest = rig.data.bones[bone].matrix_local.to_quaternion()
    q = Quaternion()
    for axis, deg in rotations:
        q = Quaternion(AXES[axis], math.radians(deg)) @ q
    rig.pose.bones[bone].rotation_quaternion = rest.inverted() @ q @ rest


def shift(rig, bone, offset):
    rest = rig.data.bones[bone].matrix_local.to_quaternion()
    rig.pose.bones[bone].location = rest.inverted() @ to_blender(offset)


def clip(rig, name, seconds, pose, keys=16):
    """Key `pose(p)` for p = 0..1 round a loop."""
    rig.animation_data_create()
    action = bpy.data.actions.new(name)
    rig.animation_data.action = action
    frames = seconds * FPS
    for k in range(keys + 1):
        pose((k % keys) / keys)
        for b in rig.pose.bones:
            b.keyframe_insert('rotation_quaternion', frame=k * frames / keys)
            b.keyframe_insert('location', frame=k * frames / keys)
    track = rig.animation_data.nla_tracks.new()
    track.name = name
    track.strips.new(name, 0, action).name = name
    rig.animation_data.action = None
    for b in rig.pose.bones:
        b.rotation_quaternion = Quaternion()
        b.location = (0, 0, 0)


def export(name):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT, f'{name}.glb'), export_format='GLB', export_animation_mode='NLA_TRACKS',
        export_force_sampling=True, export_optimize_animation_size=True, export_image_format='AUTO',
        export_skins=True, export_influence_nb=4, export_yup=True)


# ------------------------------------------------------------------ birds
def bird(name, joints, body, tail_z, tail_x, head_z, wing_y, wing_z, flap, seconds):
    """joints: |x| of shoulder, elbow, wrist, tip. body: half-width of the body under the wings."""
    mesh, v = load(name)
    sh, el, wr, tip = joints
    bones = [('body', None, (0, 0, -0.1), (0, 0, 0.12)),
             ('head', 'body', (0.02, 0, head_z), (0.06, 0, head_z + 0.18)),
             ('tail', 'body', (0, 0, tail_z), (0, 0, tail_z - 0.22))]
    for side, s in (('L', 1), ('R', -1)):
        p = [(s * x, y, z) for x, y, z in zip(joints, wing_y, wing_z)]
        bones += [(f'arm.{side}', 'body', p[0], p[1]), (f'fore.{side}', f'arm.{side}', p[1], p[2]), (f'hand.{side}', f'fore.{side}', p[2], p[3])]
    rig = armature(bones)

    ax = np.abs(v[:, 0])
    wing = smooth(ax, sh - body, sh + body)
    # feathers of the tail and rump sit beside the wing roots: keep them with the body
    wing *= np.where(ax < tail_x, smooth(v[:, 2], tail_z - 0.04, tail_z + 0.04), 1)
    arm, fore, hand = chain(ax, [el, wr], 0.07)
    w = {}
    for side, s in (('L', 1), ('R', -1)):
        on = wing * (v[:, 0] * s > 0)
        w[f'arm.{side}'], w[f'fore.{side}'], w[f'hand.{side}'] = arm * on, fore * on, hand * on
    rest = 1 - wing
    w['head'] = rest * smooth(v[:, 2], head_z - 0.05, head_z + 0.07)
    w['tail'] = rest * (1 - smooth(v[:, 2], tail_z - 0.08, tail_z + 0.03))
    w['body'] = np.maximum(0, rest - w['head'] - w['tail'])
    bind(mesh, rig, w)

    def wings(arm_deg, fore_deg, hand_deg, sweep=0.0, twist=0.0):
        for side, s in (('L', 1), ('R', -1)):
            turn(rig, f'arm.{side}', ('x', twist), ('y', s * sweep * 0.5), ('z', s * arm_deg))
            turn(rig, f'fore.{side}', ('y', -s * sweep * 0.6), ('z', s * fore_deg))
            turn(rig, f'hand.{side}', ('y', s * sweep * 1.5), ('z', s * hand_deg))

    def flapping(p):
        # the shoulder leads; elbow and wrist follow late, and the wing folds in on the way up
        a = math.sin(TAU * p)
        up = max(0.0, math.cos(TAU * p))
        wings(flap * a + 6, -flap * 0.42 * math.cos(TAU * p) - 6, -flap * 0.62 * math.cos(TAU * (p - 0.06)), sweep=16 * up, twist=-9 * math.cos(TAU * p))
        shift(rig, 'body', (0, -0.035 * math.sin(TAU * (p - 0.04)), 0))
        turn(rig, 'body', ('x', 2.5 * math.cos(TAU * p)))
        turn(rig, 'head', ('x', -3 * math.cos(TAU * p)))
        turn(rig, 'tail', ('x', 5 * math.cos(TAU * (p - 0.1))))

    def gliding(p):
        # wings held out, tips feeling the air, tail and head making small corrections
        a = math.sin(TAU * p)
        wings(5 + 1.5 * a, 1.5 * math.sin(TAU * (p - 0.1)), 6 + 4 * math.sin(TAU * (p - 0.2)), sweep=2 * a)
        turn(rig, 'tail', ('z', 7 * a), ('x', 2 * math.cos(TAU * p)))
        turn(rig, 'head', ('y', 7 * math.sin(TAU * p + 1)), ('z', -3 * a))

    clip(rig, 'flap', seconds, flapping)
    clip(rig, 'glide', 4, gliding, 12)
    export(name)


# ------------------------------------------------------------------ fish
def fish(name, fin_x, fin_z, bend=1.0):
    """A travelling wave down the spine, small at the head and widest at the tail; the side fins scull."""
    mesh, v = load(name)
    joints = [0.35, 0.02, -0.3, -0.58]  # going back from the head
    zs = [0.9] + joints + [-0.95]
    names = ['head', 'spine1', 'spine2', 'spine3', 'tail']
    # the spine is rooted just behind the head so the head stays steady and the tail does the travelling
    bones = [(n, names[i - 1] if i else None, (0, 0, zs[i] if i else 0.35), (0, 0, zs[i + 1] if i else 0.9)) for i, n in enumerate(names)]
    for side, s in (('L', 1), ('R', -1)):
        bones.append((f'fin.{side}', 'head', (s * fin_x, -0.05, fin_z), (s * (fin_x + 0.15), -0.1, fin_z - 0.12)))
    rig = armature(bones)
    fin = smooth(np.abs(v[:, 0]), fin_x, fin_x + 0.07)
    body = chain(-v[:, 2], [-j for j in joints], 0.1)
    w = {n: b * (1 - fin) for n, b in zip(names, body)}
    for side, s in (('L', 1), ('R', -1)):
        w[f'fin.{side}'] = fin * (v[:, 0] * s > 0)
    bind(mesh, rig, w)

    def swim(p):
        for i, (n, amp) in enumerate(zip(names, (3.5, 7, 11, 15, 20))):
            turn(rig, n, ('y', bend * amp * math.sin(TAU * (p - i * 0.13))))
        for side, s in (('L', 1), ('R', -1)):
            turn(rig, f'fin.{side}', ('y', s * (10 + 14 * math.sin(TAU * p))), ('z', s * 12 * math.cos(TAU * p)))

    clip(rig, 'swim', 1, swim)
    export(name)


# ------------------------------------------------------------------ humpback
def whale():
    mesh, v = load('whale')
    joints = [0.45, 0.1, -0.25, -0.5, -0.74]
    zs = [0.9] + joints + [-0.95]
    ys = [0.02, 0.03, 0.03, 0.06, 0.1, 0.15, 0.2]
    names = ['head', 'chest', 'back', 'loin', 'stock', 'fluke']
    bones = [(n, names[i - 1] if i else None, (0, ys[i] if i else ys[1], zs[i] if i else zs[1]), (0, ys[i + 1] if i else ys[0], zs[i + 1] if i else zs[0])) for i, n in enumerate(names)]
    for side, s in (('L', 1), ('R', -1)):
        bones += [(f'arm.{side}', 'chest', (s * 0.16, -0.04, 0.27), (s * 0.5, -0.14, 0.25)), (f'hand.{side}', f'arm.{side}', (s * 0.5, -0.14, 0.25), (s * 0.85, -0.25, 0.24))]
    rig = armature(bones)
    ax = np.abs(v[:, 0])
    flipper = smooth(ax, 0.15, 0.27) * (v[:, 2] > 0) * (v[:, 2] < 0.6)
    hand = smooth(ax, 0.42, 0.58)
    w = {n: b * (1 - flipper) for n, b in zip(names, chain(-v[:, 2], [-j for j in joints], 0.12))}
    for side, s in (('L', 1), ('R', -1)):
        on = flipper * (v[:, 0] * s > 0)
        w[f'arm.{side}'], w[f'hand.{side}'] = on * (1 - hand), on * hand
    bind(mesh, rig, w)

    def swim(p):
        # whales beat their tails up and down; the wave starts behind the ribs and the flukes trail it
        for i, (n, amp) in enumerate(zip(names, (3, 3, 6, 9, 13, 24))):
            turn(rig, n, ('x', amp * math.sin(TAU * (p - i * 0.11))))
        for side, s in (('L', 1), ('R', -1)):
            turn(rig, f'arm.{side}', ('z', s * (5 + 9 * math.sin(TAU * (p - 0.1)))), ('y', s * 9 * math.cos(TAU * p)))
            turn(rig, f'hand.{side}', ('z', s * 13 * math.sin(TAU * (p - 0.28))))

    clip(rig, 'swim', 4, swim, 20)
    export('whale')


# ------------------------------------------------------------------ sea otter, floating on its back
def otter():
    mesh, v = load('otter')
    rig = armature([('body', None, (0, -0.15, 0.3), (0, -0.15, -0.3)), ('head', 'body', (0, -0.08, -0.62), (0, 0.2, -0.62)),
                    ('paws', 'body', (0, 0.0, -0.36), (0, 0.08, -0.2)), ('hips', 'body', (0, -0.15, 0.35), (0, -0.15, 0.7)),
                    ('foot.L', 'hips', (0.22, -0.1, 0.78), (0.3, 0.2, 0.85)), ('foot.R', 'hips', (-0.22, -0.1, 0.78), (-0.3, 0.2, 0.85))])
    x, y, z = v.T
    w = {}
    head = (1 - smooth(z, -0.66, -0.42)) * smooth(y, -0.16, 0.06)
    paws = smooth(y, 0.015, 0.06) * smooth(z, -0.4, -0.32) * (1 - smooth(z, -0.2, -0.12)) * (1 - smooth(np.abs(x), 0.2, 0.3))
    feet = smooth(z, 0.68, 0.8) * smooth(y, -0.16, 0.0)
    hips = smooth(z, 0.2, 0.55)
    w['head'] = head
    w['paws'] = paws * (1 - head)
    w['foot.L'], w['foot.R'] = feet * (x > 0), feet * (x <= 0)
    left = np.maximum(0, 1 - sum(w.values()))
    w['hips'] = left * hips
    w['body'] = left * (1 - hips)
    bind(mesh, rig, w)

    def drift(p, knock=0.0):
        a = math.sin(TAU * p)
        turn(rig, 'head', ('y', 9 * math.sin(TAU * p + 0.6)), ('x', 3 * a + knock * 4))
        turn(rig, 'hips', ('x', 3 * a), ('y', 4 * math.cos(TAU * p)))
        turn(rig, 'foot.L', ('x', 11 * math.sin(TAU * 2 * p)), ('z', 5 * a))
        turn(rig, 'foot.R', ('x', 11 * math.sin(TAU * 2 * p + 2)), ('z', 5 * a))

    def float_(p):
        drift(p)
        shift(rig, 'paws', (0.012 * math.sin(TAU * p), 0.008 * math.cos(TAU * p), 0))

    def crack(p):
        # knocking a shell against the stone on its chest: a quick lift, a hard drop
        hit = abs(math.sin(TAU * 2 * p)) ** 0.7
        drift(0, 1 - hit)
        shift(rig, 'paws', (0, 0.1 * hit, 0.015 * hit))

    clip(rig, 'float', 6, float_)
    clip(rig, 'crack', 0.8, crack)
    export('otter')


# ------------------------------------------------------------------ wolf
def wolf():
    mesh, v = load('wolf')
    x, y, z = v.T
    bones = [('hips', None, (0, 0.1, -0.12), (0, 0.1, -0.42)), ('chest', 'hips', (0, 0.1, -0.12), (0, 0.1, 0.36)),
             ('neck', 'chest', (0, 0.12, 0.4), (0, 0.17, 0.58)), ('head', 'neck', (0, 0.17, 0.58), (0, 0.08, 0.86)),
             ('tail1', 'hips', (0, 0.13, -0.46), (0, 0.12, -0.7)), ('tail2', 'tail1', (0, 0.12, -0.7), (0, 0.11, -0.94))]

    def centre(mask):
        return np.median(v[mask], 0)

    legs = {}
    for side, s in (('L', 1), ('R', -1)):
        on = x * s > 0.0
        # the paws sit at different heights on each side, so the lower joints are read off the mesh
        paw = centre(on & (z > 0.8) & (y < -0.14))
        wrist = centre(on & (np.abs(z - 0.72) < 0.03) & (y < -0.1))
        legs[f'F{side}'] = [(s * 0.09, 0.04, 0.34), (s * 0.09, -0.08, 0.47), tuple(wrist), tuple(paw)]
        paw = centre(on & (z < -0.82) & (y < -0.12))
        hock = centre(on & (np.abs(z + 0.7) < 0.03) & (y < -0.03))
        legs[f'H{side}'] = [(s * 0.08, 0.08, -0.36), (s * 0.09, -0.07, -0.44), tuple(hock), tuple(paw)]
    for k, p in legs.items():
        root = 'chest' if k[0] == 'F' else 'hips'
        bones += [(f'{k}1', root, p[0], p[1]), (f'{k}2', f'{k}1', p[1], p[2]), (f'{k}3', f'{k}2', p[2], p[3])]
    rig = armature(bones)

    # weights: legs peel away from the trunk below and beyond the chest / haunch, then split at each joint
    w = {}
    front = np.maximum(smooth(z, 0.47, 0.6) * (1 - np.where(z > 0.64, smooth(y, -0.11, -0.05), smooth(y, -0.06, -0.02))), smooth(z, 0.3, 0.42) * (1 - smooth(y, -0.13, 0.05)) * (z < 0.6))
    hind = np.maximum((1 - smooth(z, -0.62, -0.5)) * (1 - smooth(y, -0.03, 0.01)), (1 - smooth(z, -0.42, -0.24)) * (1 - smooth(y, -0.06, 0.1)) * (z > -0.6))
    for k, p in legs.items():
        s = 1 if k[1] == 'L' else -1
        side = smooth(x * s, -0.015, 0.03)
        limb = (front if k[0] == 'F' else hind) * side
        d = z if k[0] == 'F' else -z
        a, b, c = chain(d, [abs(p[1][2]) + 0.03, abs(p[2][2])], 0.05)
        w[f'{k}1'], w[f'{k}2'], w[f'{k}3'] = limb * a, limb * b, limb * c
    trunk = np.maximum(0, 1 - np.maximum(front, hind))
    head = smooth(z, 0.52, 0.64) * trunk
    neck = smooth(z, 0.34, 0.5) * trunk - head
    tail = (1 - smooth(z, -0.54, -0.42)) * smooth(y, 0.0, 0.06) * trunk
    tail2 = tail * (1 - smooth(z, -0.78, -0.62))
    w['head'], w['neck'], w['tail1'], w['tail2'] = head, np.maximum(0, neck), tail - tail2, tail2
    rest = np.maximum(0, trunk - head - np.maximum(0, neck) - tail)
    fore = smooth(z, -0.3, 0.12)
    w['chest'], w['hips'] = rest * fore, rest * (1 - fore)
    bind(mesh, rig, w)

    def leg_front(k, p):
        # stretched out ahead at p = 0; sweeps back under the body, then folds and reaches forward again
        back = 0.5 - 0.5 * math.cos(TAU * p)
        fold = max(0.0, -math.sin(TAU * p)) ** 0.8
        turn(rig, f'{k}1', ('x', 74 * back + 4))
        turn(rig, f'{k}2', ('x', 18 * back - 78 * fold * 0.9))
        turn(rig, f'{k}3', ('x', 26 * back + 70 * fold))

    def leg_hind(k, p):
        # stretched out behind at p = 0; tucks and swings forward under the belly, then drives back
        fore_ = 0.5 - 0.5 * math.cos(TAU * p)
        fold = max(0.0, math.sin(TAU * p)) ** 0.8
        turn(rig, f'{k}1', ('x', -76 * fore_ - 4))
        turn(rig, f'{k}2', ('x', -14 * fore_ + 62 * fold))
        turn(rig, f'{k}3', ('x', -18 * fore_ - 58 * fold))

    def run(p):
        gather = 0.5 - 0.5 * math.cos(TAU * p)  # 0 fully stretched, 1 bunched up
        shift(rig, 'hips', (0, 0.05 * math.cos(TAU * (p + 0.1)), 0))
        turn(rig, 'hips', ('x', -13 * gather + 5 * math.sin(TAU * p)))
        turn(rig, 'chest', ('x', 25 * gather - 7 * math.sin(TAU * p)))
        turn(rig, 'neck', ('x', -7 * gather + 4 * math.sin(TAU * p)))
        turn(rig, 'head', ('x', -6 * gather + 2 * math.sin(TAU * p)))
        turn(rig, 'tail1', ('x', 13 * math.sin(TAU * (p - 0.15)) + 6), ('y', 5 * math.sin(TAU * p)))
        turn(rig, 'tail2', ('x', 16 * math.sin(TAU * (p - 0.3))), ('y', 8 * math.sin(TAU * (p - 0.15))))
        leg_front('FL', p)
        leg_front('FR', (p + 0.1) % 1)
        leg_hind('HL', (p + 0.04) % 1)
        leg_hind('HR', (p - 0.06) % 1)

    clip(rig, 'run', 0.6, run, 20)
    export('wolf')


ACTORS = {
    'gull': lambda: bird('gull', (0.1, 0.36, 0.66, 0.94), 0.05, -0.14, 0.16, 0.24, (0.03, 0.1, 0.06, -0.05), (0.08, 0.1, 0.16, 0.12), 34, 0.8),
    'macaw': lambda: bird('macaw', (0.1, 0.34, 0.6, 0.94), 0.05, -0.05, 0.14, 0.32, (0.03, 0.08, 0.05, -0.02), (0.16, 0.18, 0.2, 0.17), 44, 0.6),
    'vulture': lambda: bird('vulture', (0.11, 0.38, 0.68, 0.94), 0.05, -0.22, 0.22, 0.16, (0.03, 0.05, 0.05, 0.1), (0.0, 0.02, 0.06, 0.1), 30, 1.2),
    'cod': lambda: fish('cod', 0.13, 0.35),
    'clownfish': lambda: fish('clownfish', 0.21, 0.3, 0.9),
    'bluetang': lambda: fish('bluetang', 0.13, 0.3, 0.75),
    'yellowtang': lambda: fish('yellowtang', 0.13, 0.3, 0.75),
    'whale': whale,
    'otter': otter,
    'wolf': wolf,
}

if __name__ == '__main__':
    for actor in sys.argv[1:] or ACTORS:
        ACTORS[actor]()
        print('rigged', actor)
