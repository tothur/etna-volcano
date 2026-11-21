"""Build square metric DEM grids (1024, 2048, 4096) for Mount Etna from Copernicus GLO-30 COGs."""
import sys, math, json
import numpy as np
import tifffile
from scipy import ndimage
from PIL import Image

W = sys.argv[1]
N = int(sys.argv[2])

# 43.3 km x 43.3 km square centered on Mount Etna & Valle del Bove + Ionian coastline
lat0, lat1, lon0, lon1 = 37.54, 37.93, 14.78, 15.22
latc = (lat0 + lat1) / 2
lonc = (lon0 + lon1) / 2
mlon = 111320 * math.cos(math.radians(latc))
mlat = 111132.0
wm, hm = (lon1 - lon0) * mlon, (lat1 - lat0) * mlat
size = max(wm, hm)
cell = size / (N - 1)

idx = np.arange(N) - (N - 1) / 2
lon = lonc + idx * cell / mlon
lat = latc - idx * cell / mlat

# Copernicus GLO-30 tiles N37_E014 (14..15E, 37..38N) and N37_E015 (15..16E, 37..38N)
t14 = tifffile.imread(f'{W}/raw/N37_E014.tif').astype(np.float64)
t15 = tifffile.imread(f'{W}/raw/N37_E015.tif').astype(np.float64)
mosaic = np.hstack([t14, t15])  # shape (3600, 7200), lon in [14, 16), lat in (37, 38]
mosaic = np.nan_to_num(mosaic, nan=0.0)

# Copernicus pixel-is-point / area center at 1/3600 deg spacing starting at (lon=14.0, lat=38.0)
px = (lon - 14.0) * 3600.0
py = (38.0 - lat) * 3600.0
PX, PY = np.meshgrid(px, py)
D = ndimage.map_coordinates(mosaic, [PY, PX], order=3, mode='nearest')
D = np.maximum(D, 0.0).astype(np.float32)

np.save(f'{W}/D{N}.npy', D)
grid = dict(
    N=N, cell=cell, lonc=lonc, latc=latc, mlon=mlon, mlat=mlat,
    lon_min=float(lon.min()), lon_max=float(lon.max()),
    lat_min=float(lat.min()), lat_max=float(lat.max()),
)
with open(f'{W}/grid{N}.json', 'w') as f:
    json.dump(grid, f)

# Report exact peak location from the real Copernicus DEM
r_max, c_max = np.unravel_index(np.argmax(D), D.shape)
print(
    f'N={N} cell={cell:.2f}m size={size/1000:.2f}km '
    f'min={D.min():.1f}m max={D.max():.1f}m '
    f'peak=({lat[r_max]:.5f}N, {lon[c_max]:.5f}E) idx=({r_max},{c_max})'
)

if N <= 1024:
    gy, gx = np.gradient(D * 2.0, cell)
    n = np.dstack([-gx, -gy, np.ones_like(D)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    l = np.array([-0.5, 0.6, 0.62])
    l /= np.linalg.norm(l)
    hs = np.clip(n @ l, 0, 1)
    img = (np.dstack([hs] * 3) * 255).astype(np.uint8)
    sea = D <= 0.5
    img[sea] = [28, 62, 108]
    Image.fromarray(img).save(f'{W}/hs.png')
