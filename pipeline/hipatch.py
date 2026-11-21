"""High-res residual detail patch over the 18x18 km Mount Etna summit + Valle del Bove core.
Stages: prep -> (node flowacc) -> carve -> (node erode) -> pack
"""
import sys, json, os
import numpy as np
from scipy import ndimage

W, stage = sys.argv[1], sys.argv[2]
g = json.load(open(f'{W}/grid4096.json'))
NP = 4096
cell = g['cell']
OUT_META = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'meta.json')
meta = json.load(open(OUT_META))
# Center the 18 km high-res patch between Summit and Valle del Bove
CX = meta['center'][0] + 1800.0
CZ = meta['center'][1] + 500.0
NH = 4096
EXT = 18000.0
hc = EXT / (NH - 1)
f32 = np.float32
Q_OFF = meta['q']['offset']
Q_SCALE = meta['q']['scale']

def coords():
    t = (np.arange(NH, dtype=np.float64) / (NH - 1) - 0.5) * EXT
    xs, zs = CX + t, CZ + t
    cc = xs / cell + (NP - 1) / 2.0
    rr = zs / cell + (NP - 1) / 2.0
    R, C = np.meshgrid(rr, cc, indexing='ij')
    return R, C

if stage == 'prep':
    P = np.load(f'{W}/P.npy').astype(np.float64)
    Pq = np.round((P - Q_OFF) * Q_SCALE) / Q_SCALE + Q_OFF
    R, C = coords()
    bil = ndimage.map_coordinates(Pq, [R, C], order=1).astype(f32)
    cub = ndimage.map_coordinates(P, [R, C], order=3).astype(f32)
    np.save(f'{W}/hi_bil.npy', bil)
    np.save(f'{W}/hi_cub.npy', cub)
    cub.astype('<f4').tofile(f'{W}/hi_cub.f32')
    print(f'prep ok cub=[{cub.min():.1f}, {cub.max():.1f}] cell={hc:.2f}m')

elif stage == 'carve':
    cub = np.load(f'{W}/hi_cub.npy')
    A = np.fromfile(f'{W}/hi_A.f32', '<f4').reshape(NH, NH)
    inc = np.where(A > 2000, np.minimum(7.5, 0.011 * np.sqrt(np.maximum(A - 2000, 0.0))), 0.0)
    v = np.maximum(ndimage.grey_dilation(inc, size=3) * 0.68, inc)
    v = ndimage.gaussian_filter(v, 0.9)
    (cub - v).astype('<f4').tofile(f'{W}/hi_c.f32')
    print(f'carve ok max={v.max():.2f}m')

elif stage == 'pack':
    from PIL import Image
    OUT = sys.argv[3]
    bil = np.load(f'{W}/hi_bil.npy')
    cub = np.load(f'{W}/hi_cub.npy')
    ero = np.fromfile(f'{W}/hi_e.f32', '<f4').reshape(NH, NH)
    gy, gx = np.gradient(ndimage.gaussian_filter(cub, 2), hc)
    slp = np.hypot(gx, gy)
    hi = cub + (ero - cub) * np.clip((slp - 0.04) / 0.06, 0.0, 1.0)
    res = hi - bil
    print(f'residual range=[{res.min():.2f}, {res.max():.2f}] p99.5={np.percentile(np.abs(res), 99.5):.2f}m')
    q = np.clip(np.round(res * 4.0) + 128.0, 0, 255).astype(np.uint8)
    for ty in range(2):
        for tx in range(2):
            p = f'{OUT}/hi_{ty}{tx}.png'
            Image.fromarray(q[ty * 2048:(ty + 1) * 2048, tx * 2048:(tx + 1) * 2048], 'L').save(p, optimize=True)
            print(p, os.path.getsize(p))
    m = json.load(open(OUT_META))
    m['hi'] = dict(N=NH, ext=EXT, cx=float(CX), cz=float(CZ), scale=0.25, offset=128)
    json.dump(m, open(OUT_META, 'w'))
    print('hi meta ok')
