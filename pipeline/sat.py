"""Fetch EOX Sentinel-2 cloudless 2020 WMTS tiles and stitch a 4096x4096 mosaic for Mount Etna."""
import sys, math, json, os, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy import ndimage
from PIL import Image

W, OUT, SW = sys.argv[1], sys.argv[2], int(sys.argv[3])
z = int(sys.argv[4]) if len(sys.argv) > 4 else 13
g = json.load(open(f'{W}/grid4096.json'))
n = 2 ** z

mx = lambda lo: (lo + 180.0) / 360.0 * n * 256.0
def my(la):
    r = math.radians(la)
    return (1.0 - math.log(math.tan(r) + 1.0 / math.cos(r)) / math.pi) / 2.0 * n * 256.0

x0, x1 = int(mx(g['lon_min']) // 256), int(mx(g['lon_max']) // 256)
y0, y1 = int(my(g['lat_max']) // 256), int(my(g['lat_min']) // 256)
os.makedirs(f'{W}/raw/sat_{z}', exist_ok=True)

tasks = []
for tx in range(x0, x1 + 1):
    for ty in range(y0, y1 + 1):
        p = f'{W}/raw/sat_{z}/{tx}_{ty}.jpg'
        if not os.path.exists(p) or os.path.getsize(p) < 500:
            url = f'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{ty}/{tx}.jpg'
            tasks.append((url, p))

if tasks:
    print(f'Downloading {len(tasks)} Sentinel-2 z={z} tiles ({x1-x0+1}x{y1-y0+1})...', flush=True)
    def fetch(item):
        url, p = item
        req = urllib.request.Request(url, headers={'User-Agent': 'EtnaVolcanoViz/1.0'})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = resp.read()
        with open(p, 'wb') as f:
            f.write(data)
    with ThreadPoolExecutor(max_workers=16) as ex:
        list(ex.map(fetch, tasks))

mos = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256, 3), np.uint8)
for tx in range(x0, x1 + 1):
    for ty in range(y0, y1 + 1):
        p = f'{W}/raw/sat_{z}/{tx}_{ty}.jpg'
        mos[(ty - y0) * 256:(ty - y0 + 1) * 256, (tx - x0) * 256:(tx - x0 + 1) * 256] = np.asarray(
            Image.open(p).convert('RGB')
        )

idx = np.arange(SW) / (SW - 1)
lon = g['lon_min'] + idx * (g['lon_max'] - g['lon_min'])
lat = g['lat_max'] - idx * (g['lat_max'] - g['lat_min'])
PX, PY = np.meshgrid(
    np.array([mx(v) for v in lon]) - x0 * 256.0 - 0.5,
    np.array([my(v) for v in lat]) - y0 * 256.0 - 0.5,
)
img = np.stack([ndimage.map_coordinates(mos[:, :, c].astype(np.float32), [PY, PX], order=1) for c in range(3)], -1)
Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(OUT, quality=85, optimize=True)
print('sat ok', OUT, os.path.getsize(OUT), 'bytes')
