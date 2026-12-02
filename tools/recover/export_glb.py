"""Export the EarthXR Unity scene subtree to a GLB with skins, morph targets and animations.

Usage: python3 -I export_glb.py <data.unity3d> <out.glb> [root GameObject name]
"""
import sys, io, json, math, struct, zlib
import numpy as np
import UnityPy
from UnityPy.helpers.MeshHelper import MeshHandler

SRC, OUT = sys.argv[1], sys.argv[2]
ROOT = sys.argv[3] if len(sys.argv) > 3 else 'Content'
FPS = 30.0
H_ACTIVE = zlib.crc32(b'm_IsActive')
H_ENABLED = zlib.crc32(b'm_Enabled')

env = UnityPy.load(SRC)
level = [a for a in env.assets if a.name == 'level0'][0]

# ---------------------------------------------------------------- GLB builder
bin_chunks, buffer_views, accessors = [], [], []
bin_len = 0
def add_view(data: bytes, target=None):
    global bin_len
    pad = (-bin_len) % 4
    if pad:
        bin_chunks.append(b'\0' * pad); bin_len += pad
    bv = {'buffer': 0, 'byteOffset': bin_len, 'byteLength': len(data)}
    if target: bv['target'] = target
    bin_chunks.append(data); bin_len += len(data)
    buffer_views.append(bv)
    return len(buffer_views) - 1
CT = {np.dtype('float32'): 5126, np.dtype('uint16'): 5123, np.dtype('uint32'): 5125, np.dtype('uint8'): 5121}
TYPES = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4'}
def add_acc(arr, target=None, minmax=False, normalized=False):
    arr = np.ascontiguousarray(arr)
    n = 1 if arr.ndim == 1 else arr.shape[1]
    acc = {'bufferView': add_view(arr.tobytes(), target), 'componentType': CT[arr.dtype],
           'count': int(arr.shape[0]), 'type': TYPES[n]}
    if normalized: acc['normalized'] = True
    if minmax:
        a2 = arr.reshape(arr.shape[0], -1)
        acc['min'] = [float(x) for x in a2.min(axis=0)]; acc['max'] = [float(x) for x in a2.max(axis=0)]
    accessors.append(acc)
    return len(accessors) - 1

gltf = {'asset': {'version': '2.0', 'generator': 'earthxr-recover'}, 'scene': 0, 'scenes': [{'nodes': [0]}],
        'nodes': [], 'meshes': [], 'materials': [], 'textures': [], 'images': [],
        'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
        'skins': [], 'animations': []}

# ---------------------------------------------------------------- materials
tex_cache, mat_cache = {}, {}
def get_texture(pptr):
    key = (pptr.assetsfile.name if hasattr(pptr, 'assetsfile') else '', pptr.file_id, pptr.path_id)
    if key in tex_cache: return tex_cache[key]
    tex = pptr.deref().read()
    img = tex.image
    has_alpha = img.mode == 'RGBA' and img.getextrema()[3][0] < 250
    if not has_alpha: img = img.convert('RGB')
    bio = io.BytesIO(); img.save(bio, 'PNG', optimize=True)
    gltf['images'].append({'bufferView': add_view(bio.getvalue()), 'mimeType': 'image/png', 'name': tex.m_Name})
    gltf['textures'].append({'source': len(gltf['images']) - 1, 'sampler': 0, 'name': tex.m_Name})
    tex_cache[key] = (len(gltf['textures']) - 1, has_alpha)
    return tex_cache[key]

def get_material(pptr):
    if not pptr.path_id: return None
    key = (pptr.file_id, pptr.path_id)
    if key in mat_cache: return mat_cache[key]
    m = pptr.deref().read()
    sp = m.m_SavedProperties
    texs = {k: v for k, v in sp.m_TexEnvs}; cols = {k: v for k, v in sp.m_Colors}; fl = {k: v for k, v in sp.m_Floats}
    try: shader = m.m_Shader.deref().read().m_ParsedForm.m_Name
    except Exception: shader = 'Standard'
    c = cols.get('_Color') or cols.get('_BaseColor')
    base = [c.r, c.g, c.b, c.a] if c else [1, 1, 1, 1]
    g = {'name': m.m_Name, 'pbrMetallicRoughness': {'baseColorFactor': [float(x) for x in base],
         'metallicFactor': float(fl.get('_Metallic', 0)), 'roughnessFactor': float(1 - fl.get('_Glossiness', 0.5) * 0.6)},
         'extras': {'shader': shader}}
    has_alpha = False
    te = texs.get('_MainTex') or texs.get('_BaseMap')
    if te is not None and te.m_Texture.path_id:
        try:
            ti, has_alpha = get_texture(te.m_Texture)
            info = {'index': ti}
            sc, of = te.m_Scale, te.m_Offset
            if abs(sc.x - 1) > 1e-4 or abs(sc.y - 1) > 1e-4 or abs(of.x) > 1e-4 or abs(of.y) > 1e-4:
                info['extensions'] = {'KHR_texture_transform': {'scale': [sc.x, sc.y], 'offset': [of.x, 1 - sc.y - of.y]}}
            g['pbrMetallicRoughness']['baseColorTexture'] = info
        except Exception as e:
            print('texture fail', m.m_Name, e)
    mode = int(fl.get('_Mode', 0))
    if 'Cutout' in shader or mode == 1:
        g['alphaMode'] = 'MASK'; g['alphaCutoff'] = float(fl.get('_Cutoff', 0.5)); g['doubleSided'] = True
    elif 'Transparent' in shader or mode in (2, 3):
        if has_alpha and mode == 3 and base[3] > 0.99:
            # foliage-style cards authored as "Transparent": cutout renders more robustly on the web
            g['alphaMode'] = 'MASK'; g['alphaCutoff'] = 0.4
        else:
            g['alphaMode'] = 'BLEND'
        g['doubleSided'] = True
    if 'Unlit' in shader:
        g['extensions'] = {'KHR_materials_unlit': {}}
    if 'Shadow' in shader:
        g['extras']['shadowCatcher'] = True
    gltf['materials'].append(g)
    mat_cache[key] = len(gltf['materials']) - 1
    return mat_cache[key]

# ---------------------------------------------------------------- meshes
mesh_cache = {}
def build_mesh(mesh_pptr, mats, skinned):
    key = (mesh_pptr.file_id, mesh_pptr.path_id, tuple((m.file_id, m.path_id) for m in mats), skinned)
    if key in mesh_cache: return mesh_cache[key]
    mesh = mesh_pptr.deref().read()
    h = MeshHandler(mesh); h.process()
    V = np.array(h.m_Vertices, dtype=np.float32)[:, :3].copy(); V[:, 0] *= -1
    attrs = {'POSITION': add_acc(V, 34962, minmax=True)}
    def ok(a):
        try: return a is not None and np.array(a, dtype=np.float32).ndim == 2 and len(a) == len(V)
        except Exception: return False
    if ok(h.m_Normals):
        N = np.array(h.m_Normals, dtype=np.float32)[:, :3].copy(); N[:, 0] *= -1
        ln = np.linalg.norm(N, axis=1, keepdims=True); ln[ln == 0] = 1; N = (N / ln).astype(np.float32)
        attrs['NORMAL'] = add_acc(N, 34962)
    if ok(h.m_UV0):
        UV = np.array(h.m_UV0, dtype=np.float32)[:, :2].copy(); UV[:, 1] = 1 - UV[:, 1]
        attrs['TEXCOORD_0'] = add_acc(UV, 34962)
    nb = len(mesh.m_BindPose)
    if skinned and nb:
        if ok(h.m_BoneIndices) and ok(h.m_BoneWeights):
            J = np.array(h.m_BoneIndices, dtype=np.uint16)[:, :4]
            W = np.array(h.m_BoneWeights, dtype=np.float32)[:, :4]
            if J.shape[1] < 4:
                J = np.pad(J, ((0, 0), (0, 4 - J.shape[1]))); W = np.pad(W, ((0, 0), (0, 4 - W.shape[1])))
            J = np.where(W > 0, J, 0).astype(np.uint16)
            s = W.sum(axis=1, keepdims=True); s[s == 0] = 1; W = (W / s).astype(np.float32)
            W[W.sum(axis=1) == 0, 0] = 1
        else:
            J = np.zeros((len(V), 4), dtype=np.uint16); W = np.zeros((len(V), 4), dtype=np.float32); W[:, 0] = 1
        attrs['JOINTS_0'] = add_acc(J, 34962); attrs['WEIGHTS_0'] = add_acc(W, 34962)
    # blend shapes (first frame of each channel)
    targets, names = [], []
    sh = mesh.m_Shapes
    for ch in (sh.channels or []):
        s = sh.shapes[ch.frameIndex + ch.frameCount - 1]
        D = np.zeros_like(V)
        for bv in sh.vertices[s.firstVertex:s.firstVertex + s.vertexCount]:
            D[bv.index] = (-bv.vertex.x, bv.vertex.y, bv.vertex.z)
        targets.append({'POSITION': add_acc(D, 34962, minmax=True)}); names.append(ch.name)
    prims = []
    for i, tris in enumerate(h.get_triangles()):
        if not len(tris): continue
        T = np.array(tris, dtype=np.uint32).reshape(-1, 3)[:, ::-1].reshape(-1)
        T = T.astype(np.uint16) if len(V) < 65535 else T
        p = {'attributes': attrs, 'indices': add_acc(T, 34963), 'mode': 4}
        mi = get_material(mats[min(i, len(mats) - 1)]) if mats else None
        if mi is not None: p['material'] = mi
        if targets: p['targets'] = targets
        prims.append(p)
    if not prims: mesh_cache[key] = None; return None
    g = {'name': mesh.m_Name, 'primitives': prims}
    if targets: g['weights'] = [0.0] * len(targets); g['extras'] = {'targetNames': names}
    gltf['meshes'].append(g)
    mesh_cache[key] = (len(gltf['meshes']) - 1, mesh, [zlib.crc32(('blendShape.' + n).encode()) for n in names], [c.nameHash for c in (sh.channels or [])])
    return mesh_cache[key]

# ---------------------------------------------------------------- hierarchy
def find_root():
    for o in level.objects.values():
        if o.type.name == 'GameObject':
            g = o.read()
            if g.m_Name == ROOT:
                return g
root_go = find_root()
def comp(go, tname):
    for c in go.m_Component:
        r = c.component.deref()
        if r.type.name == tname: return r.read()
    return None
def comps(go):
    return [(c.component.deref().type.name, c.component.deref()) for c in go.m_Component]

tr2node = {}      # transform path_id -> node index
node_mesh = {}    # GO node index -> mesh-holder node index
node_info = {}    # node index -> dict
animators = []    # (node index, controller)
pending_skins = []
def conv_t(p): return [-p.x, p.y, p.z]
def conv_q(q): return [q.x, -q.y, -q.z, q.w]

def walk(tr_reader, parent, is_root=False):
    t = tr_reader.read(); go = t.m_GameObject.deref().read()
    idx = len(gltf['nodes'])
    node = {'name': go.m_Name, 'extras': {'uid': idx}}
    if not is_root:
        node['translation'] = conv_t(t.m_LocalPosition); node['rotation'] = conv_q(t.m_LocalRotation)
        s = t.m_LocalScale; node['scale'] = [s.x, s.y, s.z]
    if not go.m_IsActive: node['extras']['hidden'] = True
    gltf['nodes'].append(node); tr2node[tr_reader.path_id] = idx
    if parent is not None: gltf['nodes'][parent].setdefault('children', []).append(idx)
    for tn, r in comps(go):
        if tn in ('MeshRenderer', 'SkinnedMeshRenderer'):
            rd = r.read()
            if tn == 'MeshRenderer':
                mf = comp(go, 'MeshFilter')
                mp = mf.m_Mesh if mf else None
            else:
                mp = rd.m_Mesh
            if mp is None or not mp.path_id: continue
            try:
                res = build_mesh(mp, list(rd.m_Materials), tn == 'SkinnedMeshRenderer' and len(rd.m_Bones) > 0)
            except Exception as e:
                print('mesh fail', go.m_Name, repr(e)[:120]); continue
            if res is None: continue
            mi = len(gltf['nodes'])
            mnode = {'name': go.m_Name + '__mesh', 'mesh': res[0], 'extras': {'uid': mi}}
            if not rd.m_Enabled: mnode['extras']['hidden'] = True
            gltf['nodes'].append(mnode); node.setdefault('children', []).append(mi)
            node_mesh[idx] = mi; node_info[mi] = {'bs_hashes': res[2], 'bs_hashes2': res[3]}
            if tn == 'SkinnedMeshRenderer':
                if len(rd.m_Bones) > 0: pending_skins.append((mi, rd, res[1]))
                w = list(getattr(rd, 'm_BlendShapeWeights', []) or [])
                if w: mnode['weights'] = [x / 100.0 for x in w] + [0.0] * (len(res[2]) - len(w))
        elif tn == 'Animator':
            a = r.read()
            if a.m_Controller.path_id: animators.append((idx, a.m_Controller.deref().read()))
        elif tn in ('BoxCollider', 'SphereCollider'):
            node['extras']['collider'] = True
    for ch in t.m_Children: walk(ch.deref(), idx)
    return idx

root_tr = comp(root_go, 'Transform')
walk(root_go.m_Component[0].component.deref(), None, True)
print('nodes', len(gltf['nodes']), 'meshes', len(gltf['meshes']), 'animators', len(animators))

S = np.diag([-1, 1, 1, 1]).astype(np.float64)
for mi, rd, mesh in pending_skins:
    joints, ibms = [], []
    ok = True
    for b, bp in zip(rd.m_Bones, mesh.m_BindPose):
        if b.path_id not in tr2node: ok = False; break
        joints.append(tr2node[b.path_id])
        M = np.array([[bp.e00, bp.e01, bp.e02, bp.e03], [bp.e10, bp.e11, bp.e12, bp.e13],
                      [bp.e20, bp.e21, bp.e22, bp.e23], [bp.e30, bp.e31, bp.e32, bp.e33]], dtype=np.float64)
        ibms.append((S @ M @ S).T.reshape(-1))
    if not ok or not joints:
        print('skin skipped', gltf['nodes'][mi]['name']); continue
    gltf['skins'].append({'joints': joints, 'inverseBindMatrices': add_acc(np.array(ibms, dtype=np.float32))})
    gltf['nodes'][mi]['skin'] = len(gltf['skins']) - 1

# ---------------------------------------------------------------- animations
parent_of = {}
for i, n in enumerate(gltf['nodes']):
    for c in n.get('children', []): parent_of[c] = i
def path_map(anim_root):
    m = {zlib.crc32(b''): anim_root}
    def rec(i, path):
        for c in gltf['nodes'][i].get('children', []):
            nm = gltf['nodes'][c]['name']
            if nm.endswith('__mesh') and 'mesh' in gltf['nodes'][c]: continue
            p = nm if not path else path + '/' + nm
            m.setdefault(zlib.crc32(p.encode('utf-8')), c)
            rec(c, p)
    rec(anim_root, '')
    return m

def decode_clip(clip):
    mc = clip.m_MuscleClip; cl = mc.m_Clip.data
    st, dn, cn = cl.m_StreamedClip, cl.m_DenseClip, cl.m_ConstantClip
    n_st, n_dn, n_cn = st.curveCount, dn.m_CurveCount, len(cn.data)
    # parse streamed frames
    raw = np.array(st.data, dtype=np.uint32).tobytes()
    keys = [[] for _ in range(n_st)]
    pos = 0
    while pos < len(raw):
        t, nk = struct.unpack_from('<fi', raw, pos); pos += 8
        for _ in range(nk):
            ci, c0, c1, c2, v = struct.unpack_from('<iffff', raw, pos); pos += 20
            keys[ci].append((t, c0, c1, c2, v))
    start, stop = mc.m_StartTime, mc.m_StopTime
    dur = max(stop - start, 0.0)
    nfr = max(int(round(dur * FPS)) + 1, 1)
    times = np.array([min(start + i / FPS, stop) for i in range(nfr)], dtype=np.float64)
    def sample(ci):
        out = np.zeros(nfr)
        if ci < n_st:
            ks = keys[ci]
            kt = [k[0] for k in ks]
            j = 0
            for fi, t in enumerate(times):
                while j + 1 < len(ks) and kt[j + 1] <= t: j += 1
                k = ks[j]
                if math.isinf(k[0]) or k[0] < -1e30: out[fi] = k[4]
                else:
                    d = t - k[0]
                    out[fi] = ((k[1] * d + k[2]) * d + k[3]) * d + k[4]
        elif ci < n_st + n_dn:
            c = ci - n_st
            for fi, t in enumerate(times):
                f = (t - dn.m_BeginTime) * dn.m_SampleRate
                f0 = int(max(0, min(dn.m_FrameCount - 1, math.floor(f)))); f1 = min(f0 + 1, dn.m_FrameCount - 1); a = min(max(f - f0, 0), 1)
                out[fi] = dn.m_SampleArray[f0 * n_dn + c] * (1 - a) + dn.m_SampleArray[f1 * n_dn + c] * a
        else:
            out[:] = cn.data[ci - n_st - n_dn]
        return out
    return times - start, dur, sample

def euler_to_quat(x, y, z):
    x, y, z = np.radians(x) / 2, np.radians(y) / 2, np.radians(z) / 2
    cx, sx, cy, sy, cz, sz = np.cos(x), np.sin(x), np.cos(y), np.sin(y), np.cos(z), np.sin(z)
    # Unity order: q = qy * qx * qz
    qw = cy * cx * cz + sy * sx * sz
    qx = cy * sx * cz + sy * cx * sz
    qy = sy * cx * cz - cy * sx * sz
    qz = cy * cx * sz - sy * sx * cz
    return np.stack([qx, qy, qz, qw], axis=1)

def const(a): return np.allclose(a, a[0], atol=1e-6)
scene_extras = {'animations': {}}
stats = {}
for anim_node, ctrl in animators:
    pm = path_map(anim_node)
    aname = gltf['nodes'][anim_node]['name']
    for cp in ctrl.m_AnimationClips:
        clip = cp.deref().read()
        times, dur, sample = decode_clip(clip)
        tacc = {}
        def time_acc(n):
            if n not in tacc: tacc[n] = add_acc(times[:n].astype(np.float32), minmax=True)
            return tacc[n]
        samplers, channels, extra = [], [], []
        def add_channel(node, path, vals):
            vals = np.asarray(vals, dtype=np.float32)
            n = 1 if const(vals) else len(vals)
            samplers.append({'input': time_acc(n), 'output': add_acc(vals[:n]), 'interpolation': 'LINEAR'})
            channels.append({'sampler': len(samplers) - 1, 'target': {'node': node, 'path': path}})
        ci = 0; miss = 0
        for b in clip.m_ClipBindingConstant.genericBindings:
            node = pm.get(b.path)
            if b.typeID == 4:
                n = 4 if b.attribute == 2 else 3
                cur = np.stack([sample(ci + k) for k in range(n)], axis=1); ci += n
                if node is None: miss += 1; continue
                if b.attribute == 1:
                    cur[:, 0] *= -1; add_channel(node, 'translation', cur)
                elif b.attribute == 2:
                    ln = np.linalg.norm(cur, axis=1, keepdims=True); ln[ln == 0] = 1; cur = cur / ln
                    cur[:, 1] *= -1; cur[:, 2] *= -1; add_channel(node, 'rotation', cur)
                elif b.attribute == 3:
                    add_channel(node, 'scale', cur)
                elif b.attribute == 4:
                    q = euler_to_quat(cur[:, 0], cur[:, 1], cur[:, 2]); q[:, 1] *= -1; q[:, 2] *= -1
                    add_channel(node, 'rotation', q)
            else:
                v = sample(ci); ci += 1
                if node is None: miss += 1; continue
                if b.typeID == 1 and b.attribute == H_ACTIVE:
                    extra.append({'node': node, 'prop': 'visible', 'times': [float(x) for x in times], 'values': [bool(x > 0.5) for x in v]})
                elif b.attribute == H_ENABLED and b.typeID in (23, 25, 137):
                    mn = node_mesh.get(node)
                    if mn is not None:
                        extra.append({'node': mn, 'prop': 'visible', 'times': [float(x) for x in times], 'values': [bool(x > 0.5) for x in v]})
                elif b.typeID == 137 and b.customType == 20:
                    mn = node_mesh.get(node)
                    if mn is not None:
                        info = node_info[mn]
                        hs = info['bs_hashes'] if b.attribute in info['bs_hashes'] else info['bs_hashes2']
                        if b.attribute in hs:
                            extra.append({'node': mn, 'prop': 'morph', 'index': hs.index(b.attribute), 'times': [float(x) for x in times], 'values': [float(x) / 100.0 for x in v]})
                        else: stats.setdefault('bs_miss', []).append(clip.m_Name)
                elif b.typeID == 23 and b.customType == 22:
                    mn = node_mesh.get(node)
                    extra.append({'node': mn if mn is not None else node, 'prop': 'material', 'attr': int(b.attribute), 'times': [float(x) for x in times], 'values': [float(x) for x in v]})
        # compress constant extra tracks
        for e in extra:
            if all(x == e['values'][0] for x in e['values']): e['times'] = e['times'][:1]; e['values'] = e['values'][:1]
        name = aname + '/' + clip.m_Name
        events = [{'time': float(e.time), 'fn': e.functionName} for e in clip.m_Events]
        scene_extras['animations'][name] = {'duration': float(dur), 'loop': bool(clip.m_MuscleClip.m_LoopTime), 'extra': extra, 'events': events}
        if not channels:
            # keep an (empty-ish) animation so names line up: animate root with its own value
            pass
        if channels:
            gltf['animations'].append({'name': name, 'samplers': samplers, 'channels': channels})
        print(f'{name}: dur {dur:.2f} ch {len(channels)} extra {len(extra)} miss {miss}')
gltf['scenes'][0]['extras'] = scene_extras
print(stats)

# ---------------------------------------------------------------- write
for k in ('skins', 'animations', 'textures', 'images', 'materials', 'meshes'):
    if not gltf[k]: del gltf[k]
gltf['extensionsUsed'] = ['KHR_materials_unlit', 'KHR_texture_transform']
gltf['bufferViews'] = buffer_views; gltf['accessors'] = accessors
binb = b''.join(bin_chunks); binb += b'\0' * ((-len(binb)) % 4)
gltf['buffers'] = [{'byteLength': len(binb)}]
js = json.dumps(gltf, separators=(',', ':')).encode(); js += b' ' * ((-len(js)) % 4)
with open(OUT, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(binb)))
    f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack('<II', len(binb), 0x004E4942)); f.write(binb)
print('wrote', OUT, 12 + 16 + len(js) + len(binb))
