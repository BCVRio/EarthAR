"""Vertex-clustering decimation for single-mesh GLBs (as produced by image-to-3D
generators, whose fragmented UV islands defeat edge-collapse simplifiers).

Vertices are snapped to a grid; each occupied cell keeps the vertex nearest its
centre, and triangles that collapse are dropped. The grid is searched for the
resolution that lands closest to the target triangle count. Textures are untouched
(run optimize_glb.py afterwards).

Usage: python3 decimate_glb.py in.glb out.glb [target_triangles=9000]
"""
import json, struct, sys
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
target = int(sys.argv[3]) if len(sys.argv) > 3 else 9000
d = open(src, 'rb').read()
jlen = struct.unpack_from('<I', d, 12)[0]
g = json.loads(d[20:20 + jlen]); bin0 = d[20 + jlen + 8:]
CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}

def read(ai):
    a = g['accessors'][ai]; v = g['bufferViews'][a['bufferView']]
    dt = np.dtype(CT[a['componentType']]); n = NC[a['type']]
    off = v.get('byteOffset', 0) + a.get('byteOffset', 0); stride = v.get('byteStride') or dt.itemsize * n
    if stride == dt.itemsize * n:
        arr = np.frombuffer(bin0, dt, a['count'] * n, off)
    else:
        arr = np.concatenate([np.frombuffer(bin0, dt, n, off + i * stride) for i in range(a['count'])])
    return arr.reshape(a['count'], n) if n > 1 else arr.copy()

assert len(g['meshes']) == 1 and len(g['meshes'][0]['primitives']) == 1, 'expects a single-primitive mesh'
prim = g['meshes'][0]['primitives'][0]
attrs = {k: read(v) for k, v in prim['attributes'].items()}
idx = read(prim['indices']).astype(np.int64).reshape(-1, 3)
P = attrs['POSITION'].astype(np.float64)
lo, hi = P.min(0), P.max(0); span = (hi - lo).max()

def cluster(res):
    cell = span / res
    q = np.floor((P - lo) / cell).astype(np.int64)
    key = (q[:, 0] * (res + 2) + q[:, 1]) * (res + 2) + q[:, 2]
    uniq, inv = np.unique(key, return_inverse=True)
    dist = np.linalg.norm((P - lo) / cell - (q + 0.5), axis=1)
    order = np.lexsort((dist, inv))               # per cell, nearest-to-centre first
    first = np.r_[True, inv[order][1:] != inv[order][:-1]]
    rep = order[first]                            # representative vertex per cell
    tri = inv[idx]
    keep = (tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])
    tri = tri[keep]
    tri = tri[np.unique(np.sort(tri, axis=1), axis=0, return_index=True)[1]]  # drop duplicate faces
    return rep, tri

a, b = 4, 400
while b - a > 1:
    m = (a + b) // 2
    if len(cluster(m)[1]) > target: b = m
    else: a = m
rep, tri = cluster(a)
used = np.unique(tri); remap = -np.ones(len(rep), np.int64); remap[used] = np.arange(len(used))
tri = remap[tri]; rep = rep[used]

out = bytearray(); views = []; accs = []
def push(arr, target_=None, minmax=False, ctype=None, atype=None):
    arr = np.ascontiguousarray(arr)
    while len(out) % 4: out.append(0)
    v = {'buffer': 0, 'byteOffset': len(out), 'byteLength': arr.nbytes}
    if target_: v['target'] = target_
    views.append(v); out.extend(arr.tobytes())
    acc = {'bufferView': len(views) - 1, 'componentType': ctype, 'count': int(arr.shape[0] if arr.ndim > 1 else arr.size), 'type': atype}
    if minmax: acc['min'] = arr.min(0).tolist(); acc['max'] = arr.max(0).tolist()
    accs.append(acc); return len(accs) - 1

# carry over images first (bufferView-backed), then the new geometry
for im in g.get('images', []):
    v = g['bufferViews'][im['bufferView']]
    data = bin0[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']]
    while len(out) % 4: out.append(0)
    views.append({'buffer': 0, 'byteOffset': len(out), 'byteLength': len(data)}); out.extend(data)
    im['bufferView'] = len(views) - 1
new_attrs = {}
for k, arr in attrs.items():
    if k not in ('POSITION', 'NORMAL', 'TEXCOORD_0'): continue
    a_ = arr[rep].astype(np.float32)
    if k == 'NORMAL':
        n = np.linalg.norm(a_, axis=1, keepdims=True); n[n == 0] = 1; a_ = (a_ / n).astype(np.float32)
    new_attrs[k] = push(a_, 34962, k == 'POSITION', 5126, {2: 'VEC2', 3: 'VEC3'}[a_.shape[1]])
it = tri.reshape(-1)
ind = push(it.astype(np.uint16 if len(rep) < 65535 else np.uint32), 34963, False, 5123 if len(rep) < 65535 else 5125, 'SCALAR')
prim['attributes'] = new_attrs; prim['indices'] = ind
g['bufferViews'] = views; g['accessors'] = accs
while len(out) % 4: out.append(0)
g['buffers'] = [{'byteLength': len(out)}]
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((-len(js)) % 4)
with open(dst, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(out)))
    f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack('<II', len(out), 0x004E4942)); f.write(bytes(out))
print(f'{len(idx)} -> {len(tri)} triangles, {len(P)} -> {len(rep)} vertices')
