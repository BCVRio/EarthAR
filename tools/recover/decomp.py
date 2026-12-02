import sys, brotli, gzip, os
src, dst = sys.argv[1], sys.argv[2]
d = open(src,'rb').read()
if d[:2] == b'\x1f\x8b': out = gzip.decompress(d)
else: out = brotli.decompress(d)
open(dst,'wb').write(out); print(dst, len(out), out[:32])
