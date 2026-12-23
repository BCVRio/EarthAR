"""Make the Lite (AR glasses) version of each diorama from the full-quality one.

The full models carry their colours in an atlas of thousands of tiny patches. Thinning the
mesh while keeping that atlas drags triangles across unrelated patches, which smears the
picture. So here the thinned mesh gets a fresh, simple atlas of its own, and colour, surface
detail and roughness are baked onto it from the full model.

    pip install bpy numpy fast-simplification
    python tools/blender/make_lite.py              # every diorama
    python tools/blender/make_lite.py trash whales # just these
"""
import json
import os
import struct
import sys
import tempfile

import bpy
import fast_simplification
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DIR = os.path.join(HERE, '..', '..', 'public', 'assets', 'dioramas')
TRIANGLES = 9900
SIZE = {'color': 1024, 'normal': 512, 'rough': 256}


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    parts = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    select(parts, parts[0])
    if len(parts) > 1:
        bpy.ops.object.join()
    full = bpy.context.view_layer.objects.active
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return full


def select(objects, active):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active


def thin(full, span):
    """A copy with the seams welded shut, reduced to the triangle budget and unwrapped afresh."""
    src = full.data
    src.calc_loop_triangles()
    points = np.empty(len(src.vertices) * 3, np.float32)
    src.vertices.foreach_get('co', points)
    faces = np.empty(len(src.loop_triangles) * 3, np.int32)
    src.loop_triangles.foreach_get('vertices', faces)
    step = span * 1e-5
    points, same = np.unique(np.round(points.reshape(-1, 3) / step).astype(np.int64), axis=0, return_inverse=True)
    faces = same.reshape(-1)[faces].reshape(-1, 3)
    faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
    # Blender's own Decimate stops short on models made of many loose pieces; this one does not
    points, faces = fast_simplification.simplify((points * step).astype(np.float32), faces.astype(np.int32), target_count=TRIANGLES, agg=5)
    mesh = bpy.data.meshes.new('lite')
    mesh.from_pydata(points.tolist(), [], faces.tolist())
    mesh.validate()
    lite = bpy.data.objects.new('lite', mesh)
    bpy.context.collection.objects.link(lite)
    select([lite], lite)
    bpy.ops.object.shade_smooth()  # the baked normals bring the hard edges back
    lite.data.uv_layers.new(name='UVMap')
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.0015, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    return lite


def image_behind(socket):
    """The picture feeding a material input, however many nodes sit in between."""
    todo = [link.from_node for link in socket.links]
    while todo:
        n = todo.pop()
        if n.type == 'TEX_IMAGE':
            return n
        todo += [link.from_node for i in n.inputs for link in i.links]
    return None


def bake(full, lite, span):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 1
    scene.cycles.use_denoising = False
    b = scene.render.bake
    b.use_selected_to_active = True
    b.cage_extrusion = span * 0.012
    b.max_ray_distance = span * 0.04
    b.margin = 6

    mat = bpy.data.materials.new('lite')
    mat.use_nodes = True
    lite.data.materials.clear()
    lite.data.materials.append(mat)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    out = {}
    for key, size in SIZE.items():
        img = bpy.data.images.new(key, size, size)
        img.colorspace_settings.name = 'sRGB' if key == 'color' else 'Non-Color'
        out[key] = nodes.new('ShaderNodeTexImage')
        out[key].image = img

    def run(key, kind):
        nodes.active = out[key]
        select([full, lite], lite)
        bpy.ops.object.bake(type=kind)

    run('normal', 'NORMAL')
    # colour and roughness are copied as light the full model gives off, so no lighting gets baked in
    for key, socket in (('color', 'Base Color'), ('rough', 'Roughness')):
        for slot in full.material_slots:
            t = slot.material.node_tree
            bsdf = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED')
            surface = next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL').inputs['Surface']
            glow = t.nodes.new('ShaderNodeEmission')
            source = image_behind(bsdf.inputs[socket])
            if source:
                t.links.new(source.outputs['Color'], glow.inputs['Color'])
            else:
                v = bsdf.inputs[socket].default_value
                glow.inputs['Color'].default_value = v if key == 'color' else (1, v, 0, 1)
            t.links.new(glow.outputs[0], surface)
        run(key, 'EMIT')

    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    links.new(out['color'].outputs['Color'], bsdf.inputs['Base Color'])
    split = nodes.new('ShaderNodeSeparateColor')
    links.new(out['rough'].outputs['Color'], split.inputs[0])
    links.new(split.outputs['Green'], bsdf.inputs['Roughness'])
    links.new(split.outputs['Blue'], bsdf.inputs['Metallic'])
    bump = nodes.new('ShaderNodeNormalMap')
    links.new(out['normal'].outputs['Color'], bump.inputs['Color'])
    links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    with tempfile.TemporaryDirectory() as tmp:
        for key, node in out.items():
            node.image.filepath_raw = os.path.join(tmp, key + '.png')
            node.image.file_format = 'PNG'
            node.image.save()
            node.image.pack()


def pack(path):
    """Store normals in bytes and texture coordinates in shorts, which saves a third of the geometry."""
    with open(path, 'rb') as f:
        data = f.read()
    size = struct.unpack_from('<I', data, 12)[0]
    doc, blob = json.loads(data[20:20 + size]), data[28 + size:]
    small = {}
    for prim in (p for m in doc['meshes'] for p in m['primitives']):
        for key, kind, width, scale, code in (('NORMAL', np.int8, 3, 127, 5120), ('TEXCOORD_0', np.uint16, 2, 65535, 5123)):
            acc = doc['accessors'][prim['attributes'][key]]
            view = doc['bufferViews'][acc['bufferView']]
            v = np.frombuffer(blob, np.float32, acc['count'] * width, view.get('byteOffset', 0) + acc.get('byteOffset', 0))
            v = np.round(v.reshape(-1, width).clip(-1 if key == 'NORMAL' else 0, 1) * scale).astype(kind)
            if key == 'NORMAL':  # every vertex has to start on a multiple of four bytes
                v = np.hstack([v, np.zeros((len(v), 1), kind)])
            view['byteStride'] = 4
            small[acc['bufferView']] = v.tobytes()
            acc.update(componentType=code, normalized=True)
            acc.pop('min', None), acc.pop('max', None)
    out = bytearray()
    for i, view in enumerate(doc['bufferViews']):
        start = view.get('byteOffset', 0)
        part = small.get(i, blob[start:start + view['byteLength']])
        view.update(byteOffset=len(out), byteLength=len(part))
        out += part + b'\0' * (-len(part) % 4)
    doc['buffers'] = [{'byteLength': len(out)}]
    for key in ('extensionsUsed', 'extensionsRequired'):
        doc[key] = sorted({*doc.get(key, []), 'KHR_mesh_quantization'})
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sIIII', b'glTF', 2, 28 + len(text) + len(out), len(text), 0x4E4F534A) + text)
        f.write(struct.pack('<II', len(out), 0x004E4942) + out)


def make(name, out_dir):
    full = load(os.path.join(DIR, name + '.glb'))
    span = max(full.dimensions)
    lite = thin(full, span)
    bake(full, lite, span)
    select([lite], lite)
    path = os.path.join(out_dir, name + '-lite.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_image_format='JPEG',
                              export_jpeg_quality=75, export_animations=False)
    pack(path)
    print(f'{name}: {len(lite.data.polygons)} triangles, {os.path.getsize(path) // 1024} KB', flush=True)


if __name__ == '__main__':
    names = sys.argv[1:] or sorted(f[:-4] for f in os.listdir(DIR) if f.endswith('.glb') and not f.endswith('-lite.glb'))
    for n in names:
        make(n, os.environ.get('LITE_OUT', DIR))
