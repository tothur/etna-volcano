"""Mount Etna paleo-reconstruction & data packing pipeline.
Stages: base -> (node flowacc) -> carve -> (node erode) -> final -> pack

Reconstructs:
  - D: Real modern Copernicus GLO-30 DEM (0 m Ionian Sea .. 3,325 m summit)
  - P: Pre-collapse Ellittico stratocone (~3,620 m, restoring the ~10-13 km^3
       missing eastern flank that collapsed ~9.2 ka to carve the Valle del Bove)
  - aux1024.png (4 x 16-bit stacked):
       ch0 (R): Pre-Etna sedimentary basement + coastal Timpe basalt shield (m)
       ch1 (G): Valle del Bove collapse mask (0..1)
       ch2 (B): Real dark basalt lava-field & scoria mask (from Sentinel-2 + DEM)
       ch3 (A): Active summit crater complex & Valle del Bove cliff mask (0..1)
"""
import sys, json, math, os
import numpy as np
from scipy import ndimage

W, stage = sys.argv[1], sys.argv[2]
g = json.load(open(f'{W}/grid4096.json'))
N = 4096
cell = g['cell']
f32 = np.float32

# Real Mount Etna summit center (Voragine / NE Crater complex) and Ellittico center (slightly E)
SLAT, SLON = 37.7510, 14.9960
ELAT, ELON = 37.7460, 15.0120   # Pre-collapse Ellittico / Trifoglietto axis (Branca et al. 2011)
# Valle del Bove horseshoe center & bounding geometry
VDB_LAT, VDB_LON = 37.7350, 15.0460

def latlon_to_rc(lat, lon):
    r = (g['latc'] - lat) * g['mlat'] / cell + (N - 1) / 2.0
    c = (lon - g['lonc']) * g['mlon'] / cell + (N - 1) / 2.0
    return r, c

def latlon_to_xz(lat, lon):
    return (lon - g['lonc']) * g['mlon'], (g['latc'] - lat) * g['mlat']

sr, sc = latlon_to_rc(SLAT, SLON)
er, ec = latlon_to_rc(ELAT, ELON)
vr, vc = latlon_to_rc(VDB_LAT, VDB_LON)

def grids(cr=er, cc=ec):
    yy, xx = np.mgrid[0:N, 0:N].astype(f32)
    dx = (xx - cc) * cell
    dz = (yy - cr) * cell
    return np.hypot(dx, dz), np.arctan2(-dz, dx), dx, dz

def angnoise(th, seed, kmax=7, amp=1.0):
    rng = np.random.default_rng(seed)
    out = np.zeros_like(th)
    for k in range(1, kmax + 1):
        out += np.sin(k * th + rng.uniform(0, 6.283)) * rng.uniform(0.5, 1.0) / k
    return out * amp / 1.5

def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)

def noise2(scale_cells, seed, n=N):
    gsz = n // scale_cells + 3
    gr = np.random.default_rng(seed).random((gsz, gsz)).astype(f32)
    return ndimage.zoom(gr, scale_cells, order=3)[:n, :n]

D = np.load(f'{W}/D4096.npy').astype(f32)

if stage == 'base':
    r, th, dx, dz = grids(er, ec)
    rS, thS, dxS, dzS = grids(sr, sc)

    # 1. Measure Etna's real intact radial elevation profile from non-VdB sectors
    #    (Valle del Bove opens ESE roughly between -38 deg and +22 deg in math angle atan2(-dz, dx))
    intact = (th > math.radians(28)) | (th < math.radians(-46))
    rb = np.clip((r / 150.0).astype(int), 0, 179)
    prof_r = np.arange(180, dtype=f32) * 150.0 + 75.0
    env = np.zeros(180, f32)
    cnt = np.zeros(180, f32)
    # 85th-percentile-like envelope from intact flanks (approximated via max of smoothed D)
    D_sm = ndimage.gaussian_filter(D, 8)
    for b in range(180):
        m = (rb == b) & intact
        if np.any(m):
            env[b] = np.percentile(D_sm[m], 78)
            cnt[b] = 1
    valid = cnt > 0
    env = np.interp(prof_r, prof_r[valid], env[valid])
    env = ndimage.gaussian_filter1d(env, 2.5)
    # Ensure monotone decrease outward from summit
    env_mono = np.maximum.accumulate(env[::-1])[::-1]

    # Pre-collapse Ellittico cone (~3,610 m summit, intact eastern flank across Valle del Bove)
    # Add ~290 m above modern summit at Ellittico center, tapering smoothly to intact profile by r=8.5 km
    ell_peak_boost = 310.0 * np.exp(-((r / 4200.0) ** 1.6))
    # Also boost slightly along the eastern Valle del Bove corridor so the 1,000 m horseshoe is completely refilled
    vdb_ang = np.exp(-((np.angle(np.exp(1j * (th - math.radians(-10))))) / 0.52) ** 2)
    vdb_rad = smoothstep(700.0, 2200.0, r) * smoothstep(12500.0, 8200.0, r)
    ell_raw = np.interp(r, prof_r, env_mono).astype(f32) + ell_peak_boost

    # Subtle natural volcanic ridge roughness on reconstructed surface
    rough = (
        38.0 * (noise2(80, 31) - 0.5)
        + 18.0 * (noise2(22, 32) - 0.5)
        + 6.0 * (noise2(6, 33) - 0.5)
    )
    ell_cone = ell_raw * (1.0 + angnoise(th, 17, kmax=8, amp=0.025)) + rough * smoothstep(14000.0, 2500.0, r)

    # Blend restored Ellittico smoothly with real D: full replacement in summit & Valle del Bove,
    # preserving real Peloritani/Nebrodi mountains and Ionian Sea shoreline outside Etna
    sea_mask = smoothstep(0.5, 18.0, D)
    blend_w = np.clip(
        smoothstep(11500.0, 4800.0, r) * 0.92 + vdb_ang * vdb_rad * 0.95,
        0.0, 1.0,
    ) * sea_mask
    P0 = D * (1.0 - blend_w) + np.maximum(D, ell_cone) * blend_w
    P0 = np.where(D <= 0.5, 0.0, P0)

    # 2. Pre-Etna sedimentary basement + coastal Timpe shield (500-220 ka)
    #    Outside Etna (r > 18.5 km), keep real Sicilian mountains & Ionian Sea.
    #    Inside Etna, smoothly lower the edifice to a ~500->0 m NW-to-SE sloping foredeep + low Timpe coastal shield.
    #    Natural NW->SE regional slope of Sicily beneath Etna (Nebrodi hills ~750 m in NW -> Ionian Sea 0 m in SE)
    nw_se = (-dxS * 0.72 - dzS * 0.69) / 22000.0
    reg_base = np.clip(310.0 + 460.0 * nw_se, 0.0, 880.0)
    # Early coastal Timpe basaltic shield centered near SE coastal fault zone (Acireale / Zafferana)
    tr, tc = latlon_to_rc(37.675, 15.105)
    rT = np.hypot((np.mgrid[0:N, 0:N][1].astype(f32) - tc) * cell, (np.mgrid[0:N, 0:N][0].astype(f32) - tr) * cell)
    timpe_shield = 420.0 * np.exp(-((rT / 7200.0) ** 1.8)) * smoothstep(0.5, 35.0, D)
    basement_raw = reg_base + timpe_shield + 28.0 * (noise2(64, 41) - 0.5)
    edifice_w = smoothstep(19500.0, 13000.0, rS) * smoothstep(0.5, 12.0, D)
    Pbase = D * (1.0 - edifice_w) + np.minimum(D, basement_raw) * edifice_w
    Pbase = np.where(D <= 0.5, 0.0, np.maximum(0.0, Pbase)).astype(f32)

    np.save(f'{W}/Pbase.npy', Pbase)
    np.save(f'{W}/P0.npy', P0.astype(f32))
    P0.reshape(2048, 2, 2048, 2).mean((1, 3)).astype('<f4').tofile(f'{W}/P0_2048.f32')
    print(f'base ok P0=[{P0.min():.1f}, {P0.max():.1f}]m Pbase=[{Pbase.min():.1f}, {Pbase.max():.1f}]m max_fill={(P0 - D).max():.1f}m')

elif stage == 'carve':
    r, th, dx, dz = grids(er, ec)
    P0 = np.load(f'{W}/P0.npy')
    A = np.fromfile(f'{W}/A_P0_2048.f32', '<f4').reshape(2048, 2048)
    A = ndimage.zoom(A, 2, order=1).astype(f32)
    # Only carve subtle radial gullies where P0 sits significantly above D (reconstructed flank)
    recon_mask = smoothstep(20.0, 160.0, P0 - D)
    inc = np.where(A > 8e3, np.minimum(48.0, 0.036 * np.sqrt(np.maximum(A - 8e3, 0.0))), 0.0) * recon_mask
    inc *= smoothstep(600.0, 1800.0, r)
    v = np.maximum(ndimage.grey_dilation(inc, size=5) * 0.72, inc)
    v = ndimage.gaussian_filter(v, 1.5)
    P1 = np.maximum(D, P0 - v)
    P1 = np.where(D <= 0.5, 0.0, P1)
    P1.astype('<f4').tofile(f'{W}/P1.f32')
    print(f'carve ok max_valley={v.max():.1f}m')

elif stage == 'final':
    r, th, dx, dz = grids(er, ec)
    P2 = np.fromfile(f'{W}/P2.f32', '<f4').reshape(N, N)
    # Preserve real terrain wherever P2 didn't reconstruct above D, and sculpt a subtle Ellittico summit crater
    recon_w = smoothstep(15.0, 120.0, P2 - D)
    P = D * (1.0 - recon_w) + P2 * recon_w

    # Shallow prehistoric Ellittico summit vent depression (~650 m radius, ~110 m deep)
    rc_ell = 520.0 * (1.0 + angnoise(th, 53, kmax=12, amp=0.10))
    d_in = rc_ell - r
    crater_drop = 105.0 * smoothstep(-40.0, 260.0, d_in)
    Pf = np.maximum(D, P - crater_drop)
    Pf = np.where(D <= 0.5, 0.0, Pf).astype(f32)

    # Real 4 active summit craters (Voragine, Bocca Nuova, NE Crater, SE Crater) from Copernicus DEM coordinates
    craters_ll = [
        ('Voragine',         37.7510, 14.9935, 190.0),
        ('Bocca Nuova',      37.7493, 14.9918, 220.0),
        ('Northeast Crater', 37.7550, 14.9954, 185.0),
        ('Southeast Crater', 37.7468, 15.0020, 210.0),
    ]
    yy, xx = np.ogrid[0:N, 0:N]
    crater_mask = np.zeros((N, N), f32)
    craters_meta = []
    for name, la, lo, rad in craters_ll:
        cr_, cc_ = latlon_to_rc(la, lo)
        x_, z_ = latlon_to_xz(la, lo)
        dd = np.hypot((xx - cc_) * cell, (yy - cr_) * cell)
        crater_mask = np.maximum(crater_mask, smoothstep(rad * 1.45, rad * 0.55, dd))
        craters_meta.append(dict(
            name=name, x=float(x_), z=float(z_), r=float(rad),
            h=float(D[int(round(cr_)), int(round(cc_))]),
        ))

    # Valle del Bove collapse difference & mask
    diff = np.maximum(0.0, Pf - D)
    # Distinguish the huge Valle del Bove amphitheater cavity from minor summit adjustment
    vdb_diff = diff * smoothstep(25.0, 220.0, diff)
    vdb_mask = np.clip(vdb_diff / 480.0, 0.0, 1.0)
    # Steep exposed walls of Valle del Bove (great for basaltic dike & strata shading)
    gy, gx = np.gradient(D, cell)
    slp = np.hypot(gx, gy)
    vdb_rim = smoothstep(0.32, 0.62, slp) * smoothstep(8500.0, 2200.0, np.hypot((xx - vc) * cell, (yy - vr) * cell))
    crater_and_cliff = np.clip(np.maximum(crater_mask, vdb_rim * 0.65), 0.0, 1.0).astype(f32)

    np.save(f'{W}/P.npy', Pf)
    np.save(f'{W}/vdb_mask.npy', vdb_mask.astype(f32))
    np.save(f'{W}/summit_mask.npy', crater_and_cliff)

    # Summit metadata for eruption-model.mjs & shaders
    sx, sz = latlon_to_xz(SLAT, SLON)
    ex, ez = latlon_to_xz(ELAT, ELON)
    vx, vz = latlon_to_xz(VDB_LAT, VDB_LON)
    # Primary eruptive vent: Southeast Crater overlooking the Valle del Bove western headwall
    sec = craters_meta[3]
    vor = craters_meta[0]
    summit_info = dict(
        craters=craters_meta,
        vent=[sec['x'] - sx, sec['z'] - sz],
        voragine=[vor['x'] - sx, vor['z'] - sz],
        vdb=[vx - sx, vz - sz],
        ellittico=[ex - sx, ez - sz],
        floor=float(sec['h']),
    )
    json.dump(summit_info, open(f'{W}/summit.json', 'w'))
    print(f'final ok Pf=[{Pf.min():.1f}, {Pf.max():.1f}]m max_vdb_fill={diff.max():.1f}m SEC=({sec["x"]:.0f},{sec["z"]:.0f},{sec["h"]:.0f}m)')

elif stage == 'pack':
    from PIL import Image
    OUT = sys.argv[3]
    P = np.load(f'{W}/P.npy').astype(f32)
    Pbase = np.load(f'{W}/Pbase.npy').astype(f32)
    vdb_mask = np.load(f'{W}/vdb_mask.npy').astype(f32)
    summit_mask = np.load(f'{W}/summit_mask.npy').astype(f32)
    D2 = np.load(f'{W}/D2048.npy').astype(f32)
    D1 = np.load(f'{W}/D1024.npy').astype(f32)

    # Quantization: offset = -20 m, scale = 16 (6.25 cm steps covering -20 .. +4075 m)
    Q_OFF, Q_SCALE = -20.0, 16.0
    q = lambda a: np.clip(np.round((a - Q_OFF) * Q_SCALE), 0, 65535).astype(np.uint32)

    def png16(a, path):
        u = q(a) if a.dtype != np.uint32 else a
        rgb = np.stack([(u >> 8).astype(np.uint8), (u & 255).astype(np.uint8), np.zeros(u.shape, np.uint8)], -1)
        Image.fromarray(rgb).save(path, optimize=True)
        return os.path.getsize(path)

    print('D2048', png16(D2, f'{OUT}/d2048.png'))
    for ty in range(2):
        for tx in range(2):
            print(f'P4096_{ty}{tx}', png16(P[ty * 2048:(ty + 1) * 2048, tx * 2048:(tx + 1) * 2048], f'{OUT}/p4096_{ty}{tx}.png'))
    print('P2048', png16(P.reshape(2048, 2, 2048, 2).mean((1, 3)), f'{OUT}/p2048.png'))

    # Extract real dark basalt lava-field mask directly from Sentinel-2 sat.jpg!
    sat_img = np.asarray(Image.open(f'{OUT}/sat.jpg').resize((1024, 1024), Image.BILINEAR), dtype=np.float32) / 255.0
    lum = 0.299 * sat_img[:, :, 0] + 0.587 * sat_img[:, :, 1] + 0.114 * sat_img[:, :, 2]
    sat_g = sat_img[:, :, 1] - 0.5 * (sat_img[:, :, 0] + sat_img[:, :, 2])  # greenness
    # Dark neutral basalt flows on the edifice above 550 m (excluding sea & forests)
    lava_mask = (
        smoothstep(0.28, 0.14, lum)
        * smoothstep(0.03, -0.005, sat_g)
        * smoothstep(450.0, 950.0, D1)
    )
    lava_mask = ndimage.gaussian_filter(np.clip(lava_mask, 0.0, 1.0), 1.0).astype(f32)

    dn = lambda a: a.reshape(1024, 4, 1024, 4).mean((1, 3)).astype(f32)
    ch_base = dn(Pbase)
    ch_vdb = ndimage.gaussian_filter(dn(vdb_mask), 1.2)
    ch_lava = lava_mask
    ch_sum = dn(summit_mask)

    chans = [ch_base, ch_vdb, ch_lava, ch_sum]
    ranges = []
    blocks = []
    for a in chans:
        lo, hi = float(a.min()), float(a.max())
        hi = hi if hi > lo else lo + 1.0
        ranges.append([lo, hi])
        blocks.append(np.round((a - lo) / (hi - lo) * 65535.0).astype(np.uint32))
    print('aux1024', png16(np.concatenate(blocks, 0), f'{OUT}/aux1024.png'))

    # Key Sicilian & Mount Etna landmarks
    labels = []
    for text, la_, lo_, kind in [
        ('Voragine (3,403 m)', 37.7510, 14.9935, 'peak'),
        ('SE Crater (3,357 m)', 37.7468, 15.0020, 'peak'),
        ('Valle del Bove', 37.7340, 15.0480, 'caldera'),
        ('Rifugio Sapienza', 37.6997, 14.9997, 'town'),
        ('Piano Provenzana', 37.7985, 15.0355, 'town'),
        ('Zafferana Etnea', 37.6832, 15.1088, 'town'),
        ('Nicolosi', 37.6175, 15.0241, 'town'),
        ('Acireale', 37.6122, 15.1661, 'town'),
        ('Bronte', 37.7880, 14.8325, 'town'),
        ('Randazzo', 37.8775, 14.9488, 'town'),
        ('Ionian Sea', 37.6900, 15.2220, 'water'),
    ]:
        x, z = latlon_to_xz(la_, lo_)
        labels.append(dict(text=text, x=float(x), z=float(z), kind=kind))

    cx, cz = latlon_to_xz(SLAT, SLON)
    meta = dict(
        N=N, cell=cell, size=cell * (N - 1),
        center=[float(cx), float(cz)],
        R=16500.0, HS=3403.0, RC=600.0,
        auxRanges=ranges,
        labels=labels,
        q=dict(offset=Q_OFF, scale=Q_SCALE),
        grid=g,
        summit=json.load(open(f'{W}/summit.json')),
    )
    json.dump(meta, open(f'{OUT}/meta.json', 'w'))
    print('meta ok')
