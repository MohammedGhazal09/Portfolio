"""Plain weathered rock, tileable, 2 m across: .cache/src/tex/plain_rock (diff, nor_gl, arm).
Photographed grain scattered from the mortar-free parts of stone_tiles_02, on top of layers, pits and lichen grown from noise.
Run: .cache/bl/Scripts/python.exe art/rock.py"""
import os
import numpy as np
from PIL import Image, ImageFilter

C = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".cache")); SRC = f"{C}/src/tex/stone_tiles_02/stone_tiles_02"; OUT = f"{C}/src/tex/plain_rock"
N, TILE = 2048, 2.0
rng = np.random.default_rng(4)
fy, fx = np.meshgrid(np.fft.fftfreq(N, 1 / N), np.fft.rfftfreq(N, 1 / N), indexing="ij")  # cycles per tile

def blur(a, r):
    """periodic, so every layer keeps tiling"""
    return np.fft.irfft2(np.fft.rfft2(a) * np.exp(-2 * (np.pi * r / N) ** 2 * (fx ** 2 + fy ** 2)), s=(N, N)).astype(np.float32)
def noise(lo, hi, beta, stretch=1.0, turn=0.0):
    """unit-variance fractal noise between two frequencies; `stretch` draws it out along `turn`"""
    u, v = fx * np.cos(turn) + fy * np.sin(turn), fy * np.cos(turn) - fx * np.sin(turn)
    f = np.hypot(u * stretch, v); keep = np.exp(-(f / hi) ** 4) * (1 - np.exp(-(f / lo) ** 4)) * (f > 0)
    a = np.fft.irfft2(np.fft.rfft2(rng.normal(size=(N, N))) * keep / np.maximum(f, 1) ** beta, s=(N, N))
    return ((a - a.mean()) / a.std()).astype(np.float32)
def warp(a, dx, dy):
    y, x = np.mgrid[0:N, 0:N]; return a[(y + dy).astype(int) % N, (x + dx).astype(int) % N]
def step(a, lo, hi): t = np.clip((a - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t)

# ---- photographed grain: clean discs scattered over a torus, blended so contrast survives (after Heitz & Neyret)
def load(k): return np.asarray(Image.open(f"{SRC}_{k}_2k.jpg").convert("RGB"), np.float32) / 255
def soft(x, r): return np.asarray(Image.fromarray((np.clip(x, 0, 1) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), np.float32) / 255
st, sn = load("diff"), load("nor_gl"); l = st.mean(2); R = 56
far = lambda x: (x - np.median(x)) / x.std()  # how far from the ordinary: mortar is warm, pale and tilted
bad = far(soft(st[..., 0] - st[..., 2] + .5, 5)) + np.abs(far(soft(l, 5))) + far(soft(np.hypot(sn[..., 0] - .5, sn[..., 1] - .5), 5))
ok = soft((bad > 1.6).astype(np.float32), R * .45) < .06
ok[:R] = ok[-R:] = False; ok[:, :R] = ok[:, -R:] = False
ys, xs = np.where(ok); assert len(ys) > 1000, "no clean stone found"
yy, xx = np.mgrid[-R:R, -R:R]; w = np.clip(1 - np.hypot(yy, xx) / R, 0, 1)
grain, bump, w2 = np.zeros((N, N, 3), np.float32), np.zeros((N, N, 3), np.float32), np.zeros((N, N), np.float32)
mg, mb = st[ok].mean(0), sn[ok].mean(0); G = 62
for a in range(G):
    for b in range(G):
        cy, cx = ((np.array((a, b)) + rng.random(2)) * N / G).astype(int); k = rng.integers(len(ys)); y, x = ys[k], xs[k]
        at = np.ix_((cy + np.arange(-R, R)) % N, (cx + np.arange(-R, R)) % N); cut = np.s_[y - R:y + R, x - R:x + R]
        w2[at] += w * w; grain[at] += (st[cut] - mg) * w[..., None]; bump[at] += (sn[cut] - mb) * w[..., None]
n2 = np.sqrt(np.maximum(w2, 1e-4))[..., None]; grain /= n2; bump /= n2

# ---- shape of the surface, in metres
dx, dy = noise(2, 60, 1.7) * 17, noise(2, 60, 1.7) * 17
beds = warp(noise(6, 260, .95, 6, .35), dx, dy)  # rock splits along its beds
lumps = noise(4, 40, 1.7)
pits = step(noise(60, 220, .6), 1.75, 2.6) * step(noise(3, 14, 1.0), -.2, 1)
height = beds * .00038 + lumps * .0022 + noise(24, 500, 1.25) * .00075 - pits * .0020
patch = noise(4, 14, 1.3) + .42 * noise(30, 220, .8)
lichen = step(patch, 1.75, 1.95); gold = step(noise(5, 18, 1.2) + .42 * noise(40, 260, .7), 2.4, 2.6) * (1 - lichen)
height += lichen * .0007 + gold * .0006

px = TILE / N
gx, gy = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * px), (np.roll(height, -1, 0) - np.roll(height, 1, 0)) / (2 * px)
nx, ny = -gx + bump[..., 0] * 2.2, gy + bump[..., 1] * 2.2
nz = 1 / np.sqrt(1 + nx * nx + ny * ny); normal = np.stack([nx * nz, ny * nz, nz], 2) * .5 + .5
hollow = np.clip((blur(height, 14) - height) / .004, -1, 1)  # + in pits, - on ridges

# ---- colour: cool grey beds, rust where water stood, pale worn ridges
tone = noise(1.5, 5, 1.4); hue = noise(1.5, 7, 1.4); stain = step(noise(2, 40, 1.4), .9, 2.4)
col = mg * np.array((1.02, 1.0, .95)) + grain * 1.9
col = col * (1 + .10 * tone + .030 * beds - .30 * np.clip(hollow, 0, 1) + .20 * np.clip(-hollow, 0, 1))[..., None]
col = col * (1 + hue[..., None] * np.array((.032, .010, -.026)))
col = col * (1 - stain[..., None] * np.array((.14, .21, .30)))
speck = (.85 + .15 * noise(200, 700, .3))[..., None]
col = col * (1 - .62 * lichen[..., None]) + .62 * lichen[..., None] * np.array((.66, .68, .58)) * speck
col = col * (1 - .6 * gold[..., None]) + .6 * gold[..., None] * np.array((.58, .49, .28)) * speck
arm = np.stack([1 - .75 * np.clip(hollow, 0, 1), np.clip(.80 + .05 * lumps + .10 * np.maximum(lichen, gold) - .08 * np.clip(-hollow, 0, 1), .55, 1), np.zeros((N, N))], 2)

os.makedirs(OUT, exist_ok=True)
for k, a in (("diff", col), ("nor_gl", normal), ("arm", arm)): Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(f"{OUT}/plain_rock_{k}_2k.jpg", quality=95, subsampling=0)
print("plain_rock: mean", col.mean((0, 1)).round(3), "normal xy std", normal[..., :2].std().round(3))
