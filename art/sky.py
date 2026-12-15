"""Everything overhead: the air (computed), clouds and Milky Way (taken out of the HDRIs in .cache/src/hdri), the moon (modelled).
Run with plain CPython: sky.py [air clouds high milky moon]. Writes src/room/assets/sky_*, moon.webp."""
import math, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..")); OUT = os.environ.get("OUT", f"{ROOT}/src/room/assets")
LUM = np.array([.2126, .7152, .0722], np.float32)

def load(name):
    """upper half of an equirect HDRI, zenith first"""
    import bpy
    im = bpy.data.images.load(f"{ROOT}/.cache/src/hdri/{name}_puresky.hdr"); w, h = im.size
    a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); return a.reshape(h, w, 4)[::-1, :, :3][:h // 2].copy()

def size(path): print(os.path.basename(path), os.path.getsize(path) // 1024, "KB", flush=True)
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

# ---------------------------------------------------------------- air
RG, RT = 6360., 6460.                                                     # km
RAY, MIE, MIE_ABS, OZONE = np.array([5.802, 13.558, 33.1]) * 1e-3, 3.996e-3, .444e-3, np.array([.650, 1.881, .085]) * 1e-3
NX, NY, NZ = 32, 48, 25                                                   # away from the sun, height, night

def lift(el, n):
    """degrees in the scene -> degrees in the air: the mountains stand 4 to 10 high, so the low sun's colours are raised to clear them"""
    k = (.18 + .82 * np.exp(-((n - .58) / .26) ** 2)) * 8.5; return 4 * np.log1p(np.exp((el - k) / 4)) * 90 / (90 - k)
def sun_height(n):
    """where the light comes from, degrees; `applyNight` in world.ts moves `uSunSky` the same way"""
    return 25.47 + (8.6 - 25.47) * ss(0, .5, n) - 14 * ss(.46, 1, n)
def grade(a, n):
    """a camera's colours rather than a meter's: the low sun paints more than it measures"""
    g = np.exp(-((n - .5) / .17) ** 2)[:, None, None, None]; l = (a @ LUM)[..., None]; x = np.minimum(np.arange(NX + 2), NX - 1) * (np.arange(NX + 2) < NX) / (NX - 1)
    far = (ss(.35, .95, x) * ss(.36, .50, n)[:, None])[:, None, :, None] # opposite a low sun the sky is pastel
    a = np.maximum(l + (a - l) * (1.15 + .30 * g - .62 * far), l * .05) * (1 + far * np.array([.0, -.05, .22])); return a * (np.array([1.03, .955, 1.04]) + g * np.array([.08, -.05, .06]))

def densities(h):
    h = np.maximum(h, 0); return np.exp(-h / 8), np.exp(-h / 1.2), np.maximum(0, 1 - np.abs(h - 25) / 15)
def extinction(h):
    r, m, o = densities(h); return r[..., None] * RAY + (m * (MIE + MIE_ABS))[..., None] + o[..., None] * OZONE
def to_top(r, mu): return -r * mu + np.sqrt(np.maximum(0, r * r * (mu * mu - 1) + RT * RT))

def transmittance(r, mu, n=40):
    """from radius r towards the sky; the ground swallows what it hides, softly because the sun is a disc"""
    t = to_top(r, mu); tau = 0; prev = 0
    for i in range(n):
        x = t * ((i + 1) / n) ** 2; d = x - prev; m = (x + prev) / 2; prev = x
        tau = tau + extinction(np.sqrt(r * r + m * m + 2 * r * m * mu) - RG) * d[..., None]
    dip = -np.sqrt(np.maximum(0, 1 - (RG / r) ** 2))
    return np.exp(-tau) * ss(-.03, .03, mu - dip)[..., None]

def multiple():
    """light that bounced more than once, by height and sun height (Hillaire 2020)"""
    hs = np.linspace(0, 1, 32) ** 2 * (RT - RG - 1) + .05; mus = np.linspace(-.35, 1, 48); H, M = np.meshgrid(hs, mus, indexing="ij"); r = RG + H
    L = np.zeros(H.shape + (3,)); F = np.zeros(H.shape + (3,)); nd = 64
    for k in range(nd):
        ct = 1 - 2 * (k + .5) / nd; ph = k * 2.39996; st = math.sqrt(1 - ct * ct); cs = ct * M + st * math.cos(ph) * np.sqrt(1 - M * M)
        disc = r * r * (ct * ct - 1) + RG * RG; hit = (ct < 0) & (disc > 0); t = np.where(hit, -r * ct - np.sqrt(np.maximum(disc, 0)), to_top(r, ct))
        T = np.ones(H.shape + (3,)); n = 20
        for i in range(n):
            x = t * (i + .5) / n; d = t / n; q = np.sqrt(r * r + x * x + 2 * r * x * ct); e = extinction(q - RG); dr, dm, _ = densities(q - RG)
            s = dr[..., None] * RAY + (dm * MIE)[..., None]; step = np.exp(-e * d[..., None]); w = T * s * (1 - step) / np.maximum(e, 1e-9)
            L += w * transmittance(q, (r * M + x * cs) / q, 16) / (4 * math.pi); F += w; T = T * step
        g = np.sqrt(np.maximum(r * r + t * t + 2 * r * t * ct, 1)); mg = (r * M + t * cs) / g
        L += (hit * np.maximum(mg, 0))[..., None] * T * transmittance(np.maximum(g, RG + .01), mg, 16) * .25 / math.pi
    L /= nd; F /= nd; return hs, mus, L / (1 - F)

def air():
    """rgb half floats by (angle from the sun, height, night): scattered light without the glare around the sun, whose strength sits in the last two columns"""
    hs, mus, ms = multiple(); r0 = RG + .3
    n = np.linspace(0, 1, NZ)[:, None, None]; el = np.radians(lift(np.linspace(0, 1, NY)[None, :, None] ** 2 * 90, n)); ca = 1 - 2 * np.linspace(0, 1, NX)[None, None, :]
    su = np.radians(np.where(n < .5, lift(sun_height(n), n) - (lift(8.6, .5) - 2.6) * ss(0, .5, n), sun_height(n) - 8.6 + 2.6)); cs = np.sin(el) * np.sin(su) + np.cos(el) * np.cos(su) * ca; ct = np.broadcast_to(np.sin(el), cs.shape); ms0 = np.broadcast_to(np.sin(su), cs.shape)
    t = to_top(r0, ct); T = np.ones(cs.shape + (3,)); R = np.zeros_like(T); G = np.zeros_like(T); N = 48; prev = 0
    phase = (3 / (16 * math.pi) * (1 + cs * cs))[..., None]
    for i in range(N):
        x1 = t * ((i + 1) / N) ** 2; d = x1 - prev; x = (x1 + prev) / 2; prev = x1
        q = np.sqrt(r0 * r0 + x * x + 2 * r0 * x * ct); m = (r0 * ms0 + x * cs) / q; dr, dm, _ = densities(q - RG); e = extinction(q - RG); sun = transmittance(q, m, 24)
        u = np.clip(np.sqrt((q - RG - .05) / (RT - RG - 1)), 0, 1) * 31; v = np.clip((m + .35) / 1.35, 0, 1) * 47; i0, j0 = np.minimum(u.astype(int), 30), np.minimum(v.astype(int), 46); fu, fv = (u - i0)[..., None], (v - j0)[..., None]
        psi = (ms[i0, j0] * (1 - fu) + ms[i0 + 1, j0] * fu) * (1 - fv) + (ms[i0, j0 + 1] * (1 - fu) + ms[i0 + 1, j0 + 1] * fu) * fv
        step = np.exp(-e * d[..., None]); w = T * (1 - step) / np.maximum(e, 1e-9); sr, sm = dr[..., None] * RAY, (dm * MIE)[..., None]
        R += w * (sr * phase * sun + (sr + sm) * psi); G += w * sm * sun; T = T * step
    a = np.concatenate([R, np.repeat(G[:, :, :1], 2, 2)], 2)
    # the eye opens as the light goes: every moment is brought to the brightness the rest of the scene is lit for
    nn = np.linspace(0, 1, NZ); a = grade(a, nn); want = np.exp(np.interp(nn, [0, .25, .5, .62, .75, .88, .95, 1], np.log([.62, .56, .40, .23, .09, .022, .004, .0004])))
    have = (a[:, NY // 5:NY * 4 // 5, :NX] @ LUM).mean((1, 2)); gain = want / have
    a *= gain[:, None, None, None]
    # the earth's own shadow would stand as a dark blot between the mountains: keep it a breath
    for y in range(NY - 2, -1, -1): a[:, y] *= np.maximum(1, .97 * (a[:, y + 1] @ LUM) / np.maximum(a[:, y] @ LUM, 1e-9))[..., None]
    print("night  sun  gain   zenith                horizon, at the sun   across                away")
    for k in range(0, NZ, 4): print(f"{nn[k]:.2f} {float(sun_height(nn[k])):6.1f} {gain[k]:7.1f}", *(np.round(a[k, y, x], 3) for y, x in ((NY - 1, 0), (6, 0), (6, 16), (6, 31))))
    print("fog, for `applyNight`: the horizon away from the sun, and what the sun adds to it")
    for m in (0, .25, .5, .62, .8, 1):
        k = round(m * (NZ - 1)); y = round(math.sqrt(5 / 90) * (NY - 1)); f = a[k, y, 14:NX].mean(0); print(f"{m:.2f}", np.round(f / .9, 3), np.round((a[k, y, 0] + a[k, y, NX] * .9 - f) / .8, 3))
    out = np.ones(a.shape[:3] + (4,), np.float16); out[..., :3] = a; p = f"{OUT}/sky_air.bin"; out.tofile(p); size(p); return a

# ---------------------------------------------------------------- clouds
def blur(a, r):
    """gaussian on the sphere's strip: wraps sideways, holds the top and bottom rows"""
    x = np.arange(-int(3 * r), int(3 * r) + 1); k = np.exp(-.5 * (x / r) ** 2); k = (k / k.sum()).astype(np.float32); p = len(k) // 2
    for ax in (1, 0):
        b = np.concatenate([np.take(a, range(-p, 0), 1), a, np.take(a, range(p), 1)], 1) if ax else np.concatenate([np.repeat(a[:1], p, 0), a, np.repeat(a[-1:], p, 0)], 0)
        n = b.shape[ax] + len(k); sh = [1] * a.ndim; sh[ax] = -1
        f = np.fft.irfft(np.fft.rfft(b, n, axis=ax) * np.fft.rfft(k, n).reshape(sh), n, axis=ax); a = np.take(f, range(2 * p, 2 * p + a.shape[ax]), ax).astype(np.float32)
    return a

def dirs(h, w):
    el = np.radians(90 * (1 - (np.arange(h) + .5) / h))[:, None]; az = ((np.arange(w) + .5) / w * 2 * math.pi)[None]
    return np.stack(np.broadcast_arrays(np.cos(el) * np.cos(az), np.sin(el), np.cos(el) * np.sin(az)), -1).astype(np.float32)

def smooth_sky(a, d, sun, w, rounds=4, over=.06):
    """the sky behind the clouds: a low polynomial in height and angle from the sun, fitted to the bluest pixels"""
    y, s = d[..., 1], d @ sun; h = np.exp(-y * 6); B = np.stack([np.ones_like(y), y, y * y, h, h * h, s, s * s, s ** 3, y * s, np.exp((s - 1) * 12), np.exp((s - 1) * 60)], -1)
    q = (slice(4, None, 9), slice(0, None, 9)); X, Y, W = B[q].reshape(-1, B.shape[-1]), np.log(a[q].reshape(-1, 3)), w[q].ravel() * np.cos(np.arcsin(y[q])).ravel()
    for _ in range(rounds):
        c = np.linalg.lstsq(X * W[:, None], Y * W[:, None], rcond=None)[0]; r = Y - X @ c; r = r[:, 0] - r[:, 2]; W = W * (r < over)
    return np.exp(B @ c)

def clouds():
    """grey = how lit the cloud is (log scale, so the shader ramps it geometrically), alpha = how much sky it hides. Colour comes from the hour"""
    a = np.maximum(load("kloofendal_48d_partly_cloudy"), 1e-4); h, w = a.shape[:2]; d = dirs(h, w)
    i = np.unravel_index((a @ LUM).argmax(), (h, w)); sun = d[i]; print("sun of the photo", 90 * (1 - i[0] / h), i[1] / w)
    # what the red to blue ratio says of a pixel: how much of its light came from a cloud, which is nearly white
    r = a[..., 0] / a[..., 2]; clr = smooth_sky(a, d, sun, (r < .50).astype(np.float32)); k = .92
    y = d[..., 1]; s = d @ sun; raw = np.clip(1 - (k - r) / np.maximum(k - clr[..., 0] / clr[..., 2], .1), 0, 1); c = a @ LUM
    # a shaded belly is as blue as the sky, but nothing shows through it: the deeper inside a cloud, the more opaque
    al = ss(.14, .66, raw); inner = ss(.3, 1, blur(ss(.05, .30, al)[..., None].astype(np.float32), 18)[..., 0]); hold = np.maximum(al, ss(.40, .95, inner))
    # in front of the photo's sun even that fails: there the cloud is closed over the hole the sun burns
    m = Image.fromarray(((hold[::4, ::4] > .3) * 255).astype(np.uint8)); shut = np.asarray(m.filter(ImageFilter.MaxFilter(15)).filter(ImageFilter.MinFilter(15)).resize((w, h), Image.BILINEAR), np.float32) / 255
    near = ss(.993, .998, s); shut = blur(shut[..., None], 4)[..., 0] * near; hold = np.maximum(hold, shut)
    # the photo's own soft rim, so the outline stays as it was photographed; specks melt away
    al = np.maximum(ss(.07, .80, raw) ** (1 - .85 * inner), shut) * ss(.015, .10, y); al *= ss(.04, .22, blur(al[..., None].astype(np.float32), 5)[..., 0])
    # how bright the cloud itself is: the sky that shows through the rim taken out, the photo's sun flattened
    ae = np.maximum(raw, hold); cc = np.maximum((c - (1 - ae) * (clr @ LUM)) / np.maximum(ae, .3), .02)
    glare = np.exp(-np.degrees(np.arccos(np.clip(s, -1, 1))) / 9); cc = np.minimum(cc, 30) / (1 + 3.2 * glare * np.minimum(cc, 4))
    # some of the slow change across the sky stays, so a cloud keeps its lit top and shaded belly
    sure = hold > .5; base = blur(np.where(sure, cc, 0)[..., None].astype(np.float32), 160)[..., 0] / np.maximum(blur(sure[..., None].astype(np.float32), 160)[..., 0], 1e-3)
    v = np.log(cc / np.maximum(base, .05) ** .6); lo, hi = np.percentile(v[sure], (2, 99)); print("lit range", lo, hi, "cover", sure.mean()); v = np.clip((v - lo) / (hi - lo), 0, 1)
    v = v + (blur(v[..., None].astype(np.float32), 12)[..., 0] - v) * near # where the sun burnt through, nothing of the cloud is left to read
    # carry the shade out past the edge, so filtering never mixes in sky
    w1 = ss(.55, .9, ae)[..., None].astype(np.float32); fill = blur(v[..., None].astype(np.float32) * w1, 8)[..., 0] / np.maximum(blur(w1, 8)[..., 0], 1e-4); v = np.clip(fill + (v - fill) * w1[..., 0], 0, 1)
    g = (v * 255 + .5).astype(np.uint8); x = np.dstack([g, g, g, (al * 255 + .5).astype(np.uint8)]); p = f"{OUT}/sky_clouds.webp"
    Image.fromarray(x, "RGBA").save(p, quality=82, alpha_quality=80, method=6, exact=True); size(p); return v, al

def high():
    """the thin sheet of an evening sky, taken from its texture alone: 0.5 is bare sky, above it a cloud the light catches, below it one that stands in the way"""
    a = np.maximum(load("belfast_sunset"), 1e-4); h, w = a.shape[:2]; d = dirs(h, w); y = d[..., 1]; l = np.log(a @ LUM)[..., None].astype(np.float32)
    v = l - blur(l, 110); q = blur(np.abs(v), 70); v = v / (.45 * q + .55 * q.mean()); v = np.tanh(v[..., 0] * .42) * ss(0, .06, y)
    print("spread", np.percentile(v, (2, 25, 50, 75, 98)).round(2)); p = f"{OUT}/sky_high.webp"
    Image.fromarray(((v * .5 + .5) * 255 + .5).astype(np.uint8)).resize((w // 2, h // 2), Image.LANCZOS).save(p, quality=86, method=6); size(p)

# ---------------------------------------------------------------- night
def spread(a, r, f):
    for ax in (0, 1): a = f([np.roll(a, k, ax) for k in range(-r, r + 1)], axis=0)
    return a

def milky():
    """the galaxy laid out flat: along it sideways (190 degrees, its heart in the middle), 25 degrees to each side of it. The single stars are drawn by the shader"""
    a = np.maximum(load("qwantani_night"), 1e-4); h, w = a.shape[:2]
    # its great circle, through points read off the photo
    pts = np.array([(480, 760), (570, 470), (640, 385), (760, 262), (1040, 165), (1390, 150), (2030, 245), (2200, 330), (2290, 520)], float); el = np.radians(90 - 180 * pts[:, 1] / (2 * h)); az = pts[:, 0] / w * 2 * math.pi
    P = np.stack([np.cos(el) * np.cos(az), np.sin(el), np.cos(el) * np.sin(az)], 1); n = np.linalg.svd(P)[2][-1]; n = n * np.sign(n[1]); print("off the circle by", np.degrees(np.arcsin(P @ n)).round(1))
    u0 = P[4] - n * (P[4] @ n); u0 /= np.linalg.norm(u0); v0 = np.cross(n, u0)
    W, H = 2048, 540; lon = np.radians(190) * ((np.arange(W) + .5) / W - .5); lat = np.radians(50) * (.5 - (np.arange(H) + .5) / H)
    D = np.cos(lat)[:, None, None] * (np.cos(lon)[None, :, None] * u0 + np.sin(lon)[None, :, None] * v0) + np.sin(lat)[:, None, None] * n
    up = np.degrees(np.arcsin(np.clip(D[..., 1], -1, 1))); y = np.clip((90 - up) / 180 * 2 * h - .5, 0, h - 1.001); x = (np.arctan2(D[..., 2], D[..., 0]) / (2 * math.pi) % 1) * w - .5
    i, j = np.floor(y).astype(int), np.floor(x).astype(int); fy, fx = (y - i)[..., None], (x - j)[..., None]; g = lambda p, q: a[np.minimum(p, h - 1), q % w]
    s = ((g(i, j) * (1 - fx) + g(i, j + 1) * fx) * (1 - fy) + (g(i + 1, j) * (1 - fx) + g(i + 1, j + 1) * fx) * fy).astype(np.float32)
    # single stars out: what stands above the darkest of its neighbours. A little is left, the grain of the ones too faint to part
    raw = s
    for r in (1, 2, 4): low = spread(spread(s, r, np.min), r, np.max); s = np.minimum(s, low * 1.04)
    g = .13 * ss(62, 48, up)[..., None].astype(np.float32); s = blur(s, 1.2) * (1 - g) + np.minimum(raw, s * 1.5) * g # near the zenith the photo's stars are dashes
    # town glow and haze change slowly: take away the line between the dark sky above the band and below it
    deg = np.degrees(lat); hold = lambda v: blur(np.concatenate([np.repeat(v[:, :1], 300, 1), v, np.repeat(v[:, -1:], 300, 1)], 1).repeat(3, 0), 45)[1:2, 300:-300]
    top, bottom = (hold(np.median(s[m], 0)[None].astype(np.float32)) for m in (deg > 17, deg < -17)); t = np.clip((deg + 21) / 42, 0, 1)[:, None, None]
    x = np.degrees(lon); ends = ss(-66, -44, x) * (1 - ss(62, 82, x)); sides = np.where(deg > 0, 1 - ss(14, 24, deg), 1 - ss(7, 19, -deg))
    v = np.maximum(s / (bottom * (1 - t) + top * t) - .99, 0) * (ends * sides[:, None])[..., None]
    # the camera's noise is worst in its colours, and those change slowly
    l = (v @ LUM)[..., None]; hue = blur(v, 5) / np.maximum(blur(l, 5), 1e-4); v = np.maximum(l * (1 + (hue - 1) * 1.05), 0) * np.array([1.04, .94, 1.04]); print("brightest", np.percentile(v, (50, 90, 99, 99.9)).round(2))
    q = x > -70; q &= x < 86; p = f"{OUT}/sky_milky.webp"; im = np.clip(v[:, q] / .8, 0, 1) ** .5
    im[[0, -1]] = 0; im[:, [0, -1]] = 0; print("longitudes", x[q][[0, -1]]); Image.fromarray((im * 255 + .5).astype(np.uint8)).save(p, quality=84, method=6); size(p)

# ---------------------------------------------------------------- moon
GRAIN = np.random.default_rng(1).random(64 ** 3).astype(np.float32)
def noise3(p, seed=0):
    p = p + np.float32(seed * 5.37); i = np.floor(p); f = p - i; f = f * f * (3 - 2 * f); i = i.astype(np.int32); lo, hi = i & 63, (i + 1) & 63; out = 0
    for x, u in ((lo[..., 0] * 4096, 1 - f[..., 0]), (hi[..., 0] * 4096, f[..., 0])):
        for y, v in ((lo[..., 1] * 64, 1 - f[..., 1]), (hi[..., 1] * 64, f[..., 1])):
            xy, uv = x + y, u * v; out = out + (GRAIN[xy + lo[..., 2]] * (1 - f[..., 2]) + GRAIN[xy + hi[..., 2]] * f[..., 2]) * uv
    return out
def fbm(p, n, seed=0): return sum(noise3(p * np.float32(2.03 ** k), seed + k) * .5 ** k for k in range(n)) / (2 - .5 ** (n - 1)) - .5

# east longitude, latitude, radius in degrees
SEAS = [(-16, 33, 18), (18, 28, 11), (31, 8.5, 14), (59, 17, 8.5), (51, -8, 12), (35, -15, 6), (-17, -21, 12), (-39, -24, 7), (-57, 18, 16), (-48, 2, 13), (-62, 38, 10), (-23, -10, 8), (4, 13, 5), (1, 57, 4.5), (-18, 58, 4.5), (20, 56, 4.5), (-34, 58, 5), (-3, 2, 5), (-31, 45, 5), (86, 1, 6), (80, 13, 5), (23, 17, 6), (-2, -12, 4), (-31, 7, 10), (-37, 27, 10)]
# the same, then how bright its ejecta is and how far the rays reach, in crater radii
NAMED = [(-11, -43, 1.45, 1.0, 34), (-20, 9.6, 1.55, .75, 10), (-38, 8, .6, .75, 14), (-47.5, 23.7, .7, 1.0, 10), (47, 16, .5, .7, 14), (61, -9, 2.2, .35, 5), (54, -32, 1.2, .6, 9), (-63, -24, 1.3, .55, 8), (-9, 51.6, 1.7, 0, 0), (-2, -9, 2.6, 0, 0), (-3, -13.5, 1.9, 0, 0), (-2, -18, 1.6, .1, 3), (-14, -58, 3.7, 0, 0), (-22, -49.5, 2.4, 0, 0),
         (26, -11.4, 1.65, .3, 4), (24, -13, 1.6, 0, 0), (24, -18, 1.6, 0, 0), (30, 32, 1.6, 0, 0), (-40, -17.5, 1.8, 0, 0), (-68, -5, 2.8, 0, 0), (4, 30, 1.35, 0, 0), (-11, 14.5, 1., .1, 3), (17, 50, 1.4, .15, 3), (39, 46.5, 1.4, 0, 0), (6, -41.5, 2.0, 0, 0), (14, -41, 2.1, 0, 0), (0, -33, 2.0, 0, 0), (-21, -70, 1.8, 0, 0), (7.5, -30, 1.9, 0, 0), (-8, -30.5, 1.7, 0, 0), (-50, -44, 3.4, 0, 0), (16, 26.5, .35, .5, 8), (-23, -5, .4, .5, 8)]

def moon():
    """the near side with its seas and great craters where they are, thousands of small ones where they fall, under a low sun from the left"""
    N = 1536; R = N / 2 - 3; rng = np.random.default_rng(5)
    c = (np.arange(N) + .5 - N / 2) / R; X, Y = np.meshgrid(c, -c); rr = X * X + Y * Y; P = np.stack([X, Y, np.sqrt(np.maximum(1 - rr, 0))], -1).astype(np.float32)
    at = lambda lon, lat: np.array([math.cos(math.radians(lat)) * math.sin(math.radians(lon)), math.sin(math.radians(lat)), math.cos(math.radians(lat)) * math.cos(math.radians(lon))])
    wob = fbm(P * 2.6, 5, 11) * 1.5 + fbm(P * 13, 6, 12) * .75 + fbm(P * 50, 4, 13) * .22; sea = np.full((N, N), -1.); tone = np.zeros((N, N)); tw = np.full((N, N), 1e-6)
    for lon, lat, r in SEAS:
        d = np.arccos(np.clip(P @ at(lon, lat), -1, 1)) / math.radians(r); sea = np.maximum(sea, np.minimum(1 - d * .92, .6) * min(1, r / 9))
        k = np.exp(-(d * 1.1) ** 2); tone += k * rng.random(); tw += k # every sea was flooded by its own lava
    # some shores are cliffs, others fade into the plains
    soft = .03 + .34 * ss(-.05, .30, fbm(P * 4, 3, 14)); sea = ss(-soft, soft, sea - .04 + wob); tone = tone / tw
    h = (1 - sea) * (fbm(P * 9, 6, 3) * .0042 + fbm(P * 40, 4, 4) * .0016) + sea * (fbm(P * 14, 4, 6) * .0006 - .0012) + sea * .0006 * np.exp(-(fbm(P * 5, 3, 8) / .018) ** 2)
    alb = (.60 + .62 * fbm(P * 6, 6, 21) + .25 * fbm(P * 45, 4, 24)) * (1 - sea) + sea * (.15 + .15 * tone + .34 * fbm(P * 4, 6, 22) + .16 * fbm(P * 26, 4, 23)); fresh = np.zeros((N, N))

    def crater(q, r, age):
        """bowl, rim and ejecta; the wide ones have a flat floor and a peak"""
        u, v, reach = (q[0] * R + N / 2), (-q[1] * R + N / 2), r * R * 2.6 + 2; y0, y1, x0, x1 = (int(max(0, v - reach)), int(min(N, v + reach + 1)), int(max(0, u - reach)), int(min(N, u + reach + 1)))
        if y1 <= y0 or x1 <= x0: return
        w = (slice(y0, y1), slice(x0, x1)); e = P[w] - q; d = np.sqrt((e * e).sum(-1)) / r; d = d * (1 + (noise3(P[w] * 2.2 / r, int(r * 1e5)) - .5) * .16)
        deep = .20 * r * 2 if r < .009 else .0036 + .035 * r; rim = deep * (.22 if r < .009 else .26)
        bowl = np.where(d < 1, (d * d - 1) * (deep + 0) + rim, rim * np.maximum(d, 1) ** -3.5 * ss(2.6, 1.6, d)); floor = -deep * .78 + rim
        if r > .009: bowl = np.maximum(bowl, floor + (np.exp(-(d / .16) ** 2) * deep * .55 if r > .018 else 0))
        h[w] = h[w] * (1 - ss(1.02, .86, d) * .85) + bowl * age
    def scatter(n, lo, hi, power):
        u = rng.random(n); r = (lo ** -power + u * (hi ** -power - lo ** -power)) ** (-1 / power); z = rng.normal(size=(n, 3)); z /= np.linalg.norm(z, axis=1)[:, None]; z[:, 2] = np.abs(z[:, 2])
        for q, a, roll, keep in zip(z, r, rng.random(n), rng.random(n)):
            i, j = int(-q[1] * R + N / 2), int(q[0] * R + N / 2); wet = sea[min(i, N - 1), min(j, N - 1)]
            if keep > wet * .86: crater(q, a, .35 + .65 * roll)
    scatter(700, .014, .050, 1.9)
    for lon, lat, r, *_ in NAMED: crater(at(lon, lat), math.radians(r), 1)
    scatter(16000, .0026, .014, 2.1)
    for lon, lat, r, b, reach in NAMED:
        if not b: continue
        q = at(lon, lat); r = math.radians(r); a = np.cross([0, 1, 0], q); a /= np.linalg.norm(a); o = np.cross(q, a); d = np.arccos(np.clip(P @ q, -1, 1)) / r; th = np.arctan2(P @ o, P @ a); rays = np.zeros((N, N))
        for k in range(int(10 + reach * .7)):
            t, wd, ln = rng.random() * 2 * math.pi, .035 + .07 * rng.random() ** 2, reach * (.25 + .75 * rng.random() ** 1.5); da = np.abs((th - t + math.pi) % (2 * math.pi) - math.pi)
            rays += np.exp(-(da * np.maximum(d, 1) ** .45 / (wd * 2.2)) ** 2) * ss(ln, ln * .2, d) * (.35 + .65 * rng.random())
        patch = ss(.36, .62, noise3(P * 60, 41) * .6 + noise3(P * 130, 42) * .4)
        fresh = np.maximum(fresh, b * (np.minimum(rays, 1) * patch * .75 * ss(.9, 1.6, d) + ss(2.6, .7, d) * .9))
    alb = alb + fresh * (1.15 - alb) * .70
    for lon, lat, r in ((-9, 51.6, 1.6), (-68, -5, 2.7)): alb = alb + (.30 + .5 * fbm(P * 20, 3, 25) - alb) * ss(1, .72, np.arccos(np.clip(P @ at(lon, lat), -1, 1)) / math.radians(r) + .5 * fbm(P * 30, 3, 26)) # floors drowned in lava

    L = np.array([-.93 * math.sin(math.radians(58)), -.37 * math.sin(math.radians(58)), math.cos(math.radians(58))]); L /= np.linalg.norm(L)
    gy, gx = np.gradient(h * R * 1.7); g = np.stack([gx, -gy, np.zeros_like(gx)], -1); g -= P * (g * P).sum(-1, keepdims=True); nrm = P - g * np.maximum(P[..., 2:], .25); nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    # long shadows where the sun stands low
    lit = np.ones((N, N)); Q0 = P * (1 + h * 1.7)[..., None]
    for k in range(1, 70):
        Q = Q0 + L * (k * 1.6 / R); i, j = np.clip((-Q[..., 1] * R + N / 2).astype(int), 0, N - 1), np.clip((Q[..., 0] * R + N / 2).astype(int), 0, N - 1)
        lit = np.minimum(lit, ss(.0009, -.0002, 1 + h[i, j] * 1.7 - np.linalg.norm(Q, axis=-1) - .0001 * k))
    mu0, mu = np.maximum(nrm @ L, 0), np.maximum((nrm * np.array([0, 0, 1])).sum(-1), .05)
    flat = np.maximum(P @ L, 0); I = alb * (.72 * 2 * mu0 / (mu0 + mu) + .28 * mu0 * 1.6) * lit * ss(-.01, .10, flat + mu0 * .25) + alb * .010
    tint = np.array([1.02, .995, .95]) * (1 - sea[..., None]) + np.array([.97, 1.0, 1.02]) * sea[..., None]; im = np.clip(I[..., None] * tint * .92, 0, 1)
    # past the edge the rim's own colour goes on, so the outline can be cut sharp in the shader
    k = np.maximum(np.sqrt(rr), 1e-6); s = np.minimum(1, .978 / k); i, j = np.clip((-Y * s * R + N / 2).astype(int), 0, N - 1), np.clip((X * s * R + N / 2).astype(int), 0, N - 1); im = im[i, j]
    p = f"{OUT}/moon.webp"; im = np.asarray([np.asarray(Image.fromarray(im[..., q].astype(np.float32), "F").resize((1024, 1024), Image.LANCZOS)) for q in range(3)]).transpose(1, 2, 0)
    Image.fromarray((np.clip(im, 0, 1) ** (1 / 2.2) * 255 + .5).astype(np.uint8)).save(p, quality=90, method=6); size(p)

if __name__ == "__main__":
    for job in sys.argv[1:] or ("air", "clouds", "high", "milky", "moon"): globals()[job]()
