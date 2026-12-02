import sys, struct, os
d = open(sys.argv[1],'rb').read(); out = sys.argv[2]
assert d[:16] == b'UnityWebData1.0\x00'
hdr = struct.unpack_from('<I', d, 16)[0]; pos = 20
while pos < hdr:
    off, size, nlen = struct.unpack_from('<III', d, pos); pos += 12
    name = d[pos:pos+nlen].decode(); pos += nlen
    p = os.path.join(out, name); os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p,'wb').write(d[off:off+size]); print(size, name)
