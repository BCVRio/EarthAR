"""Shrink a generated GLB for the web: re-encode its embedded textures as JPEG
(or PNG when they carry alpha) at a capped resolution. Geometry is untouched.

Usage: python3 optimize_glb.py in.glb out.glb [max_size=1536] [quality=86]
"""
import io, json, struct, sys
from PIL import Image

src, dst = sys.argv[1], sys.argv[2]
max_size = int(sys.argv[3]) if len(sys.argv) > 3 else 1536
quality = int(sys.argv[4]) if len(sys.argv) > 4 else 86

d = open(src, 'rb').read()
jlen = struct.unpack_from('<I', d, 12)[0]
g = json.loads(d[20:20 + jlen])
bin0 = d[20 + jlen + 8:]
views = g['bufferViews']
img_view = {im['bufferView']: im for im in g.get('images', []) if 'bufferView' in im}

out, new_views = bytearray(), []
for i, v in enumerate(views):
    data = bin0[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']]
    if i in img_view:
        im = Image.open(io.BytesIO(data))
        if max(im.size) > max_size:
            im.thumbnail((max_size, max_size), Image.LANCZOS)
        has_alpha = im.mode in ('RGBA', 'LA') and im.getextrema()[-1][0] < 250
        bio = io.BytesIO()
        if has_alpha:
            im.save(bio, 'PNG', optimize=True); img_view[i]['mimeType'] = 'image/png'
        else:
            im.convert('RGB').save(bio, 'JPEG', quality=quality, optimize=True); img_view[i]['mimeType'] = 'image/jpeg'
        data = bio.getvalue()
    out += b'\0' * ((-len(out)) % 4)
    nv = dict(v); nv['byteOffset'] = len(out); nv['byteLength'] = len(data)
    new_views.append(nv); out += data
out += b'\0' * ((-len(out)) % 4)
g['bufferViews'] = new_views
g['buffers'] = [{'byteLength': len(out)}]
js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * ((-len(js)) % 4)
with open(dst, 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(out)))
    f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
    f.write(struct.pack('<II', len(out), 0x004E4942)); f.write(out)
print(f'{src}: {len(d) / 1e6:.1f} MB -> {dst}: {(28 + len(js) + len(out)) / 1e6:.1f} MB')
