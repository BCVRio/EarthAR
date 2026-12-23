"""Model the small props the stories plant, spin and scatter, with Blender running headless.

    pip install bpy
    python tools/blender/make_props.py

Writes acacia, willow, mangrove, turbine, butterfly and songbird GLBs to public/assets/actors/. All are coloured
by vertex (no textures), light enough to repeat dozens of times, and one unit tall or wide, standing at the origin.
Parts the app moves are separate named nodes with their pivot in the right place: `rotor`, `wingL`, `wingR`.
"""
import math
import os
import random


import bpy
import bmesh  # only available once bpy has been imported
from mathutils import Matrix, Quaternion, Vector, noise

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'assets', 'actors')
UP = Vector((0, 0, 1))


def lin(hexa):
    c = [int(hexa[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]


def mix(a, b, t):
    t = min(1, max(0, t))
    return [x + (y - x) * t for x, y in zip(a, b)]


class Part:
    """A mesh built up from pieces, each with its own colour rule."""

    def __init__(self, name, roughness=0.85, smooth=True):
        self.name, self.roughness, self.smooth = name, roughness, smooth
        self.bm = bmesh.new()
        self.lit = []  # (vertex, normal) for leaves, which are shaded as part of their clump
        self.col = self.bm.loops.layers.float_color.new('Color')

    def paint(self, verts, colour):
        faces = {f for v in verts for f in v.link_faces}
        for f in faces:
            for l in f.loops:
                l[self.col] = (*colour(l.vert.co), 1)

    def tube(self, points, radii, colour, sides=6):
        rings = []
        for i, (p, r) in enumerate(zip(points, radii)):
            d = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
            q = UP.rotation_difference(d)
            rings.append([self.bm.verts.new(p + q @ Vector((math.cos(a) * r, math.sin(a) * r, 0))) for a in (k * math.tau / sides for k in range(sides))])
        for a, b in zip(rings, rings[1:]):
            for k in range(sides):
                self.bm.faces.new((a[k], a[(k + 1) % sides], b[(k + 1) % sides], b[k]))
        self.bm.faces.new(rings[-1])
        self.paint([v for r in rings for v in r], colour)

    def blob(self, centre, size, colour, count=60, leaf=0.055, seed=0):
        """A leafy clump: small leaf sprays scattered through a ball, all lit as if the ball were solid."""
        rnd = random.Random(seed)
        for _ in range(count):
            d = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))).normalized()
            at = Vector([x * s for x, s in zip(d * rnd.uniform(0.55, 1.0), size)]) + centre
            facing = (d + Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-0.4, 1))) * 0.8).normalized()
            q = UP.rotation_difference(facing) @ Quaternion(UP, rnd.uniform(0, math.tau))
            r = leaf * rnd.uniform(0.7, 1.3)
            vs = [self.bm.verts.new(at + q @ Vector(c)) for c in ((-r, 0, 0), (0, -r * 0.55, r * 0.15), (r, 0, 0), (0, r * 0.55, r * 0.15))]
            self.bm.faces.new(vs)
            self.paint(vs, colour)
            for v in vs:
                self.lit.append((v, (d * 0.7 + UP * 0.5).normalized()))

    def solid(self, verts, faces, colour):
        vs = [self.bm.verts.new(v) for v in verts]
        for f in faces:
            self.bm.faces.new([vs[i] for i in f])
        self.paint(vs, colour)
        return vs

    def finish(self, location=(0, 0, 0), double=False):
        me = bpy.data.meshes.new(self.name)
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        self.bm.verts.index_update()
        lit = {v.index: n for v, n in self.lit}
        self.bm.to_mesh(me)
        me.color_attributes.active_color_index = 0
        for p in me.polygons:
            p.use_smooth = self.smooth
        if lit:
            me.normals_split_custom_set_from_vertices([lit.get(v.index, v.normal) for v in me.vertices])
        m = bpy.data.materials.new(self.name)
        m.use_nodes = True
        m.use_backface_culling = not double
        bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Roughness'].default_value = self.roughness
        attr = m.node_tree.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = 'Color'
        m.node_tree.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
        me.materials.append(m)
        o = bpy.data.objects.new(self.name, me)
        o.location = location
        bpy.context.scene.collection.objects.link(o)
        return o


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def export(name):
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, f'{name}.glb'), export_format='GLB', export_yup=True, export_vertex_color='MATERIAL', export_animations=False)
    print('made', name, sum(len(p.vertices) - 2 for o in bpy.data.objects for p in o.data.polygons), 'triangles')


def leaves(base, top, low, high):
    """Darker inside and underneath, sunlit on top, a little uneven: cheap shading baked into the colour."""
    base, top = lin(base), lin(top)
    return lambda p: mix(base, top, (p.z - low) / (high - low) + 0.45 * noise.noise(p * 9))


def bark(a='#5b4331', b='#8a6b4e'):
    a, b = lin(a), lin(b)
    return lambda p: mix(a, b, p.z * 1.6 + 0.4 * noise.noise(p * 14))


def acacia():
    # the flat umbrella tree of the Sahel
    fresh()
    rnd = random.Random(4)
    t = Part('acacia')
    fork = Vector((0.02, 0, 0.42))
    t.tube([Vector((0, 0, 0)), Vector((0.03, 0.01, 0.2)), fork], [0.05, 0.034, 0.03], bark())
    for k in range(5):
        a = k * math.tau / 5 + rnd.uniform(-0.3, 0.3)
        reach = rnd.uniform(0.2, 0.3)
        tip = Vector((math.cos(a) * reach, math.sin(a) * reach, rnd.uniform(0.78, 0.86)))
        t.tube([fork, fork.lerp(tip, 0.5) + Vector((0, 0, 0.03)), tip], [0.024, 0.015, 0.008], bark(), 5)
        t.blob(tip + Vector((0, 0, 0.04)), (rnd.uniform(0.2, 0.26), rnd.uniform(0.2, 0.26), 0.075), leaves('#2f5a22', '#7fa342', 0.76, 0.96), seed=int(k * 3.1 * 10))
    t.blob(Vector((0, 0, 0.9)), (0.27, 0.27, 0.09), leaves('#2f5a22', '#8ab04a', 0.8, 1.0), seed=int(31 * 10))
    t.finish(double=True)
    export('acacia')


def willow():
    # streamside willow: several stems from one root, feathery upright crown
    fresh()
    rnd = random.Random(9)
    t = Part('willow')
    for k in range(6):
        a = k * math.tau / 6 + rnd.uniform(-0.3, 0.3)
        lean = rnd.uniform(0.12, 0.27)
        h = rnd.uniform(0.62, 0.86)
        tip = Vector((math.cos(a) * lean, math.sin(a) * lean, h))
        t.tube([Vector((math.cos(a) * 0.02, math.sin(a) * 0.02, 0)), tip * 0.5 + Vector((0, 0, 0.05)), tip], [0.022, 0.015, 0.006], bark('#6a5a3a', '#a08a55'), 5)
        t.blob(tip + Vector((0, 0, -0.06)), (0.13, 0.13, 0.25), leaves('#4a6e2c', '#93ab55', 0.35, 1.0), seed=int(k * 2.3 * 10))
    t.finish(double=True)
    export('willow')


def mangrove():
    # a young mangrove up on its stilt roots
    fresh()
    rnd = random.Random(2)
    t = Part('mangrove')
    knee = Vector((0, 0, 0.36))
    t.tube([knee, Vector((0.015, 0, 0.55)), Vector((0, 0.01, 0.78))], [0.035, 0.028, 0.015], bark('#4e4034', '#85705a'))
    for k in range(7):
        a = k * math.tau / 7 + rnd.uniform(-0.2, 0.2)
        out = Vector((math.cos(a), math.sin(a), 0)) * rnd.uniform(0.2, 0.3)
        t.tube([knee + Vector((0, 0, rnd.uniform(0, 0.1))), out * 0.65 + Vector((0, 0, 0.27)), out], [0.018, 0.015, 0.01], bark('#4e4034', '#85705a'), 5)
    for k in range(5):
        a = k * math.tau / 5
        t.blob(Vector((math.cos(a) * 0.17, math.sin(a) * 0.17, rnd.uniform(0.7, 0.8))), (0.18, 0.18, 0.13), leaves('#24512a', '#6fa64a', 0.6, 0.95), seed=int(k * 1.9 * 10))
    t.blob(Vector((0, 0, 0.87)), (0.19, 0.19, 0.13), leaves('#24512a', '#7db352', 0.7, 1.0), seed=int(17 * 10))
    t.finish(double=True)
    export('mangrove')


def turbine():
    # hub height 1; the rotor is a separate node that turns about its own z (glTF) axis
    fresh()
    white, grey, red = lin('#f4f6f8'), lin('#c9d1d6'), lin('#d2452f')
    body = Part('turbine', roughness=0.4)
    n = 9
    body.tube([Vector((0, 0, i / (n - 1) * 0.985)) for i in range(n)], [0.027 - 0.013 * (i / (n - 1)) for i in range(n)], lambda p: mix(grey, white, p.z * 2.5), 20)
    # nacelle: a rounded box, longer behind the tower than in front
    made = bmesh.ops.create_uvsphere(body.bm, u_segments=20, v_segments=12, radius=1)['verts']
    for v in made:
        c = Vector([math.copysign(abs(x) ** 0.55, x) for x in v.co])
        v.co = Vector((c.x * 0.02, c.y * 0.058 + 0.018, c.z * 0.021 + 1.0))
    body.paint(made, lambda p: mix(white, grey, (1.0 - p.z) * 20))
    body.finish()
    rotor = Part('rotor', roughness=0.4)
    made = bmesh.ops.create_uvsphere(rotor.bm, u_segments=20, v_segments=10, radius=0.021)['verts']
    for v in made:
        v.co.y *= 1.5
    rotor.paint(made, lambda p: white)
    span, stations, around = 0.44, 14, 12
    for b in range(3):
        turn = Matrix.Rotation(b * math.tau / 3, 3, 'Y')
        rings = []
        for i in range(stations):
            u = i / (stations - 1)
            # round at the root, widest a fifth of the way out, tapering and untwisting to the tip
            chord = (0.017 + 0.03 * min(1, u / 0.2)) if u < 0.2 else 0.047 * (1 - (u - 0.2) / 0.8) ** 0.8 + 0.006
            thick = 0.0085 * (1 - u) ** 1.2 + 0.0012
            twist = math.radians(22 * (1 - u) ** 1.6 + 2)
            ring = []
            for k in range(around):
                a = k * math.tau / around
                x = (math.cos(a) * 0.5 + 0.22 * min(1, u / 0.2)) * chord
                y = math.sin(a) * thick * (1 if u < 0.05 else 0.6 + 0.4 * math.cos(a))
                p = Vector((x * math.cos(twist) - y * math.sin(twist), x * math.sin(twist) + y * math.cos(twist) - 0.012 * u * u, 0.012 + u * span))
                ring.append(rotor.bm.verts.new(turn @ p))
            rings.append(ring)
        for r, s in zip(rings, rings[1:]):
            for k in range(around):
                rotor.bm.faces.new((r[k], r[(k + 1) % around], s[(k + 1) % around], s[k]))
        rotor.bm.faces.new(rings[-1])
        rotor.paint([v for r in rings for v in r], lambda p: red if 0.385 < Vector((p.x, p.z)).length < 0.43 else white)
    rotor.finish((0, -0.062, 1.0))
    export('turbine')


def outline(part, points, colour, z=0.0, inner=(0.02, 0, 0)):
    """A flat wing as a fan from its root, with a darker rim."""
    centre = sum((Vector((*p, z)) for p in points), Vector()) / len(points)
    n = len(points)
    mid = [centre.lerp(Vector((*p, z)), 0.78) for p in points]
    rim = [Vector((*p, z)) for p in points]
    vs = [centre] + mid + rim
    faces = [(0, 1 + i, 1 + (i + 1) % n) for i in range(n)] + [(1 + i, 1 + n + i, 1 + n + (i + 1) % n, 1 + (i + 1) % n) for i in range(n)]
    made = part.solid(vs, faces, colour)
    dark = lin('#1c1410')
    edge = set(made[1 + n:])
    for f in {f for v in made for f in v.link_faces}:
        for l in f.loops:
            if l.vert in edge:
                l[part.col] = (*mix(list(l[part.col])[:3], dark, 0.85), 1)


def butterfly():
    # one unit across the wings; wings are white so the app can tint them
    fresh()
    body = Part('butterfly')
    dark = lin('#2a1e16')
    body.tube([Vector((0, 0.2, 0)), Vector((0, 0.05, 0.005)), Vector((0, -0.1, 0.01)), Vector((0, -0.2, 0.01))], [0.008, 0.022, 0.03, 0.012], lambda p: dark, 8)
    for s in (1, -1):
        body.tube([Vector((0, -0.19, 0.02)), Vector((s * 0.05, -0.28, 0.05)), Vector((s * 0.08, -0.33, 0.05))], [0.004, 0.003, 0.004], lambda p: dark, 4)
    body.finish()
    fore = [(0.0, 0.02), (0.02, -0.12), (0.2, -0.3), (0.38, -0.39), (0.49, -0.37), (0.5, -0.26), (0.43, -0.08), (0.34, 0.02), (0.16, 0.05)]
    hind = [(0.0, -0.02), (0.18, 0.0), (0.33, 0.04), (0.39, 0.14), (0.35, 0.27), (0.24, 0.34), (0.14, 0.31), (0.06, 0.18)]
    for s, name in ((1, 'wingL'), (-1, 'wingR')):
        w = Part(name, roughness=0.6)
        for shape, z in ((hind, -0.004), (fore, 0.0)):
            outline(w, [(s * x, y) for x, y in shape], lambda p: mix(lin('#d8d8d8'), lin('#ffffff'), abs(p.x) * 3), z)
        w.finish(double=True)
    export('butterfly')


def songbird():
    # one unit across the wings; back and wings white for tinting, pale belly, dark bill
    fresh()
    b = Part('songbird')
    prof = [(0.42, 0.012, 0.03), (0.3, 0.03, 0.03), (0.18, 0.06, 0.012), (0.04, 0.098, 0.0), (-0.1, 0.102, 0.0), (-0.2, 0.075, 0.022), (-0.27, 0.08, 0.04), (-0.34, 0.055, 0.045), (-0.385, 0.018, 0.036), (-0.45, 0.004, 0.026)]
    belly, back, bill = lin('#f7f0e2'), lin('#ffffff'), lin('#3a3230')
    b.tube([Vector((0, y, z)) for y, _, z in prof], [r for _, r, _ in prof], lambda p: bill if p.y < -0.38 else mix(belly, back, p.z * 20 + 0.6), 10)
    b.solid([(0.02, 0.28, 0.03), (-0.02, 0.28, 0.03), (-0.09, 0.6, 0.035), (0, 0.55, 0.035), (0.09, 0.6, 0.035)], [(0, 1, 2, 3), (0, 3, 4)], lambda p: mix(back, bill, (p.y - 0.4) * 3))
    b.finish(double=True)
    shape = [(0.03, 0.1), (0.05, -0.12), (0.2, -0.2), (0.34, -0.17), (0.5, 0.02), (0.44, 0.06), (0.32, 0.08), (0.18, 0.13)]
    for s, name in ((1, 'wingL'), (-1, 'wingR')):
        w = Part(name)
        outline(w, [(s * x, y) for x, y in shape], lambda p: back, 0.05)
        w.finish(double=True)
    export('songbird')


for make in (acacia, willow, mangrove, turbine, butterfly, songbird):
    make()
