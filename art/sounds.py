"""Synthesises every sound in the room with numpy and encodes it to src/room/assets/sound/*.mp3.
Run: .cache/bl/Scripts/python.exe art/sounds.py   (needs ffmpeg on PATH)

Loops are built on a circle (noise shaped in the frequency domain, events placed modulo the length) and saved with
PAD seconds of overlap at both ends, so src/room/sound.ts can loop inside the file whatever the decoder's delay is.
Footstep files hold VARIANTS takes, one every SLOT seconds; takes() files hold theirs one every given seconds."""
import os, subprocess, wave
import numpy as np

SR, PAD, SLOT, VARIANTS = 44100, 0.2, 0.6, 5
OUT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "src", "room", "assets", "sound"))
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(11)
N = lambda s: int(round(s * SR))


# ---------------------------------------------------------------- building blocks
def band(n, lo, hi, tilt=0.0, soft=0.35):
    """circular noise between lo and hi Hz, rms 1; tilt in dB per octave"""
    f = np.fft.rfftfreq(n, 1 / SR); f[0] = 1e-3
    o = lambda x: np.clip(x / soft, -8, 8)
    g = 1 / (1 + np.exp(-4 * o(np.log2(f / lo)))) / (1 + np.exp(4 * o(np.log2(f / hi)))) * 10 ** (tilt * np.log2(f / 1000) / 20)
    x = np.fft.irfft(np.fft.rfft(rng.standard_normal(n)) * g, n)
    return x / np.sqrt(np.mean(x * x))


def slow(n, cycles=(1, 9), lo=0.0, hi=1.0):
    """a smooth random envelope that meets itself at the loop point"""
    t = np.arange(n) / n * 2 * np.pi
    x = sum(np.sin(c * t + rng.uniform(0, 6.28)) / c ** 0.6 for c in range(*cycles))
    x = (x - x.min()) / (x.max() - x.min())
    return lo + (hi - lo) * x * x * (3 - 2 * x)


def decay(n, tau, attack=0.0008):
    t = np.arange(n) / SR
    return np.exp(-t / tau) * np.minimum(1, t / attack)


def tones(dur, parts):
    """struck object: (Hz, seconds to fall by e, level) per mode"""
    n = N(dur); t = np.arange(n) / SR
    return sum(a * np.sin(2 * np.pi * f * t + rng.uniform(-.3, .3)) * decay(n, tau) for f, tau, a in parts)


def burst(dur, lo, hi, tau, tilt=0.0, attack=0.0008):
    n = N(dur)
    return band(max(n, 4096), lo, hi, tilt)[:n] * decay(n, tau, attack)


def put(buf, at, x, g=1.0):
    """adds x into buf at a time, wrapping round the end"""
    i = (N(at) + np.arange(len(x))) % len(buf)
    buf[i] += x * g


def glide(points, dur, harmonics=(1.0, 0.06), shape=0.6):
    """a whistled note: frequency follows points, loudness swells and falls"""
    n = N(dur); u = np.linspace(0, 1, n)
    k = np.linspace(0, 1, len(points))
    f = np.interp(u, k, points)
    w = max(3, n // 12); f = np.convolve(np.pad(f, w, mode="edge"), np.hanning(2 * w + 1) / np.hanning(2 * w + 1).sum(), "valid")[:n]
    ph = 2 * np.pi * np.cumsum(f) / SR
    return sum(a * np.sin((i + 1) * ph) for i, a in enumerate(harmonics)) * np.sin(np.pi * u) ** shape * np.minimum(1, (1 - u) * 14)


def air(x, seconds, wet, lo=500, hi=5000):
    """circular open-air reverb"""
    n = len(x); m = min(n, N(seconds * 3)); ir = np.zeros(n)
    ir[:m] = band(max(m, 4096), lo, hi)[:m] * np.exp(-np.arange(m) / SR / seconds); ir /= np.sqrt((ir * ir).sum())
    return x + wet * np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(ir), n)


def room(x, seconds=0.11, wet=0.16, hi=3200):
    """short wooden-room tail for one-shots"""
    m = N(seconds * 4); ir = band(8192 * 4, 180, hi)[:m] * np.exp(-np.arange(m) / SR / seconds); ir /= np.sqrt((ir * ir).sum())
    y = np.convolve(x, ir) * wet; y[:len(x)] += x
    return y


def pan(x, p):
    a = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)])


def save(name, x, peak=None, rms=None, kbps=96):
    x = np.atleast_2d(x)
    if rms is not None: x = x * (10 ** (rms / 20) / np.sqrt(np.mean(x * x)))
    if peak is not None: x = x * (10 ** (peak / 20) / np.abs(x).max())
    assert np.abs(x).max() < 0.98, (name, np.abs(x).max())
    wav = os.path.join(OUT, name + ".wav")
    with wave.open(wav, "wb") as w:
        w.setnchannels(x.shape[0]); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x.T * 32767).astype("<i2").tobytes())
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-b:a", f"{kbps}k", os.path.join(OUT, name + ".mp3")], check=True)
    os.remove(wav)
    print(f"{name:12} {x.shape[1] / SR:5.2f}s  peak {20 * np.log10(np.abs(x).max()):6.1f}  rms {10 * np.log10(np.mean(x * x)):6.1f}", flush=True)


def loop(name, x, rms, kbps):
    x = np.atleast_2d(x); p = N(PAD)
    save(name, np.concatenate([x[:, -p:], x, x[:, :p]], axis=1), rms=rms, kbps=kbps)


def steps(name, make, peak):
    out = np.zeros(N(SLOT * VARIANTS))
    for i in range(VARIANTS):
        x = make()[:N(SLOT - .03)]; x[-N(.02):] *= np.linspace(1, 0, N(.02)); put(out, i * SLOT + .01, x / np.abs(x).max() * rng.uniform(.82, 1))
    save(name, out, peak=peak)


def takes(name, xs, slot, peak):
    """several takes in one file, the k-th starting at k * slot seconds"""
    out = np.zeros((2, N(slot) * len(xs)))
    for i, x in enumerate(xs):
        x = np.atleast_2d(x)[:, :N(slot - .03)].copy(); x[:, -N(.05):] *= np.linspace(1, 0, N(.05))
        out[:, i * N(slot):i * N(slot) + x.shape[1]] += x
    save(name, out if np.any(out[0] != out[1]) else out[:1], peak=peak)


# ---------------------------------------------------------------- nature
def breeze(n, body, hiss, spread=.35):
    gust = slow(n, (1, 8), .25, 1)
    flutter = slow(n, (9, 60), .75, 1)
    mid, side, sib = band(n, 150, 3200, -6, .8), band(n, 150, 3200, -6, .8), [band(n, 1700, 6500, -5) for _ in range(2)]
    return np.stack([(mid + s * spread * side) * gust * body + sib[k] * gust ** 2 * flutter * hiss for k, s in enumerate((1, -1))])


def great_tit():
    out = np.zeros(N(1.7)); hi, lo = rng.uniform(4600, 5200), rng.uniform(3300, 3800)
    for i in range(rng.integers(3, 6)):
        put(out, i * .30, glide([hi * .97, hi, hi * .99], .10, (1, .03)))
        put(out, i * .30 + .125, glide([lo, lo * 1.02, lo * .98], .14, (1, .03)), .9)
    return out


def blackbird():
    out = np.zeros(N(2.6)); t = 0.0
    for _ in range(rng.integers(4, 7)):
        d = rng.uniform(.13, .36); a = rng.uniform(1750, 2700)
        put(out, t, glide(a * rng.uniform(.86, 1.16, rng.integers(3, 6)), d, (1, .10, .02), .5), rng.uniform(.6, 1)); t += d + rng.uniform(.02, .09)
    for _ in range(rng.integers(2, 5)):  # squeaky ending
        a = rng.uniform(4200, 6400); put(out, t, glide([a, a * rng.uniform(.75, 1.3), a * .9], .06, (1, .05)), .28); t += .075
    return out


def warbler():
    out = np.zeros(N(2.4)); t = 0.0; a = rng.uniform(5200, 6000)
    for i in range(rng.integers(9, 14)):  # a falling ripple
        f = a * (1 - .032 * i); put(out, t, glide([f * .9, f * 1.1, f * .82], .085, (1, .03)), .5 + .5 * min(1, i / 4)); t += .115 + .004 * i
    return out


def lark():
    out = np.zeros(N(5.0)); t = 0.0
    while t < 4.6:
        a = rng.uniform(3000, 5600); bend = rng.uniform(.8, 1.25); d = rng.uniform(.035, .07)
        for _ in range(rng.integers(2, 7)):
            put(out, t, glide([a, a * bend, a * rng.uniform(.95, 1.05)], d, (1, .03)), rng.uniform(.5, 1)); t += d + .018
            if t > 4.6: break
        t += rng.uniform(.01, .05)
    return out * np.linspace(0, 1, len(out)) ** .3


def bee(n):
    d = 5.0; m = N(d); t = np.arange(m) / SR
    f = 196 + 9 * np.sin(2 * np.pi * .7 * t) + 5 * np.sin(2 * np.pi * 2.3 * t + 1); ph = 2 * np.pi * np.cumsum(f) / SR
    x = sum(np.sin(k * ph + k) / k ** 1.1 for k in range(1, 12)) * np.sin(np.pi * t / d) ** 3 * (1 + .25 * np.sin(2 * np.pi * 23 * t))
    p = np.linspace(-.9, .8, m); out = np.zeros((2, n)); s = pan(x, p)
    for k in (0, 1): put(out[k], 13.0, s[k])
    return out


def day():
    n = N(36); out = breeze(n, .40, .15)
    # (song, when, pan, loudness, how far away)
    for song, at, p, g, far in [(blackbird, 1.5, -.5, .85, .5), (great_tit, 6.0, .6, .55, .6), (warbler, 9.6, -.1, .42, .9), (lark, 12.2, .25, .22, 1.3),
                                (blackbird, 15.8, .45, .55, .9), (great_tit, 19.4, -.7, .34, 1.1), (warbler, 22.0, .75, .5, .7), (blackbird, 25.4, -.35, .75, .6),
                                (lark, 28.0, -.2, .20, 1.4), (great_tit, 30.5, .5, .48, .7), (warbler, 33.2, -.6, .36, 1.0), (blackbird, 34.6, .1, .3, 1.5)]:
        x = np.zeros(n); put(x, at + rng.uniform(-.3, .3), song(), g)
        x = air(x, .28 + .22 * far, .18 + .55 * far)
        out += pan(x, p * .8) * 1.15
    return out + bee(n) * .16


def cricket(n, f, rate, pulses, p, g):
    """field cricket: a few soft pulses per chirp, pulled slightly out of time"""
    x = np.zeros(n); count = int(round(n / SR * rate)); per = n / SR / count
    for i in range(count):
        if rng.random() < .05: continue
        a = rng.uniform(.75, 1)
        for k in range(pulses):
            put(x, i * per + k * .031 + rng.normal(0, .004), glide([f * .995, f, f * .985], .021, (1, .03), .8), a * (.65 + .35 * k / pulses))
    return pan(x * g, p)


def owl(n):
    x = np.zeros(n)
    for at, g in ((7.0, 1.0), (23.5, .7)):
        for dt, d, f in ((0, .55, 372), (1.9, .16, 380), (2.25, 1.15, 366)):
            h = glide([f * .97, f, f * 1.01, f * .95], d, (1, .16, .05), .7)
            h += band(max(len(h), 4096), 320, 460)[:len(h)] * np.sin(np.pi * np.linspace(0, 1, len(h))) * .06
            put(x, at + dt, h, g)
    return pan(air(x, 1.0, 1.1, 250, 1500), -.55)


def night():
    n = N(36); out = breeze(n, .20, .05)
    for f, rate, k, p, g in [(4520, 2.3, 3, -.55, .34), (4680, 2.05, 4, .5, .28), (4390, 2.55, 3, .05, .16), (4790, 1.85, 4, -.9, .12), (4610, 2.2, 3, .9, .10)]:
        out += cricket(n, f, rate, k, p, g)
    # the far field of trills, one soft shimmer
    t = np.arange(n) / SR
    for f, am, p, g in ((3920, 41, -.4, .045), (4060, 47, .4, .04), (5150, 33, .0, .018)):
        am, f = round(am * n / SR) * SR / n, round(f * n / SR) * SR / n
        out += pan(np.sin(2 * np.pi * f * t) * (.5 + .5 * np.sin(2 * np.pi * am * t)) ** 2 * slow(n, (2, 14), .3, 1) * g, p)
    return out + owl(n) * .12


def fire():
    n = N(18); out = np.zeros((2, n))
    core = band(n, 55, 260, -3) * slow(n, (8, 90), .45, 1) * .24 + band(n, 350, 3800, -5, .8) * slow(n, (12, 140), .15, 1) * .13
    out += core
    for _ in range(n // SR * 17):  # crackle
        a = min(1.0, .035 * rng.pareto(1.5)); d = rng.uniform(.0015, .009)
        x = burst(d * 7, rng.uniform(900, 2600), rng.uniform(3500, 9500), d, 0, .0002)
        s = pan(x, rng.uniform(-.5, .5)); at = rng.uniform(0, n / SR)
        for k in (0, 1): put(out[k], at, s[k], a * 1.5)
    for _ in range(n // SR):  # pops
        x = burst(.08, 350, 4200, rng.uniform(.006, .014), -2, .0003); x += tones(.08, [(rng.uniform(260, 520), .012, 1.2)])
        s = pan(x, rng.uniform(-.4, .4)); at = rng.uniform(0, n / SR)
        for k in (0, 1): put(out[k], at, s[k], rng.uniform(.25, .75))
    return out


def pool():
    n = N(18); out = np.zeros((2, n)); swell = slow(n, (3, 22), .08, 1)
    out += band(n, 260, 1100, -5) * swell ** 2 * .10
    for _ in range(n // SR * 34):  # bubbles ring at a pitch set by their size and rise as they close
        at = rng.uniform(0, n / SR); g = swell[N(at) % n] ** 2 * rng.uniform(.1, 1) ** 2
        f = 2 ** rng.uniform(np.log2(330), np.log2(1500)); d = rng.uniform(.02, .07) * (600 / f) ** .4; m = N(d * 4); t = np.arange(m) / SR
        x = np.sin(2 * np.pi * f * (t + rng.uniform(.4, 1.8) * t * t / d * .12)) * decay(m, d, .003)
        s = pan(x, rng.uniform(-.7, .7))
        for k in (0, 1): put(out[k], at, s[k], g * .34)
    return air(out[0], .05, .25, 300, 2500), air(out[1], .05, .25, 300, 2500)


# ---------------------------------------------------------------- footsteps: heel, then the rolling toe
def foot(heel, toe, gap):
    x = np.zeros(N(.7)); put(x, 0, heel); put(x, gap, toe); return x


def wood():
    k = rng.uniform(.93, 1.07)
    heel = tones(.3, [(92 * k, .030, 1.0), (158 * k, .022, .75), (263 * k, .015, .45), (455 * k, .010, .26), (810 * k, .006, .12)]) + burst(.3, 350, 2300, .0060, -3) * .24
    toe = tones(.2, [(128 * k, .018, .34), (236 * k, .013, .24), (520 * k, .007, .08)]) + burst(.2, 900, 4200, .010, -4, .003) * .055
    return room(foot(heel, toe, rng.uniform(.085, .115)), .12, .20)


def deck():
    k = rng.uniform(.92, 1.08)
    heel = tones(.4, [(71 * k, .055, 1.0), (112 * k, .046, .9), (187 * k, .028, .5), (330 * k, .017, .24), (610 * k, .008, .1)]) + burst(.4, 260, 1900, .007, -3) * .2
    toe = tones(.2, [(98 * k, .030, .4), (214 * k, .018, .2)]) + burst(.2, 700, 3600, .012, -4, .003) * .05
    x = foot(heel, toe, rng.uniform(.085, .115))
    if rng.random() < .5:  # a board answers
        f = rng.uniform(300, 420); put(x, .15, glide([f, f * 1.12, f * 1.05, f * 1.2], .16, (1, .5, .3, .2), 1) * (.6 + .4 * np.sign(np.sin(np.arange(N(.16)) / SR * 2 * np.pi * 46))), .035)
    return x


def stone():
    heel = burst(.2, 900, 5200, .0075, -3) * .9 + tones(.2, [(170, .010, .55), (410, .007, .3), (1250, .004, .2)])
    toe = burst(.2, 1400, 6500, .014, -3, .004) * .22
    x = foot(heel, toe, rng.uniform(.08, .11))
    for _ in range(26): put(x, rng.uniform(.0, .17), burst(.012, 2200, 9000, rng.uniform(.0008, .0025), -2, .0001), .25 * rng.random() ** 2)  # grit
    return x


def grass():
    n = N(.5); t = np.arange(n) / SR
    swish = band(n, 1500, 7200, -4) * np.interp(t, [0, .05, .12, .21, .34, .5], [0, .55, 1, .5, .12, 0])
    blades = np.zeros(n)
    for _ in range(70): put(blades, rng.beta(2, 2.6) * .36, burst(.02, rng.uniform(1600, 3500), rng.uniform(5000, 10000), rng.uniform(.0012, .005), -1, .0004), rng.random() ** 2)
    return swish * .34 + blades * .55 + np.pad(tones(.2, [(64, .035, .5), (118, .022, .3)]) + burst(.2, 90, 520, .03, -3, .006) * .25, (N(.03), n - N(.23)))


# ---------------------------------------------------------------- things you use
def door():
    d = 1.5; n = N(d); t = np.arange(n) / SR; u = t / d; v = np.sin(np.pi * np.clip(u / .92, 0, 1)) ** .7
    roll = band(n, 70, 420, -3) * (1 + .35 * np.sin(2 * np.pi * np.cumsum(9 + 13 * v) / SR)) * v * .55 + band(n, 900, 3800, -5) * v * .10 + band(n, 260, 900, -3) * v ** 2 * .16
    x = np.zeros(N(2.1)); put(x, 0, tones(.2, [(240, .012, .25), (900, .006, .18)]) + burst(.2, 800, 4000, .004) * .18)
    put(x, .05, roll); put(x, 1.42, tones(.4, [(58, .07, .9), (97, .05, .6), (205, .025, .3)]) + burst(.4, 200, 1500, .012, -3) * .25)
    return room(x, .13, .16)


def lamp():
    x = np.zeros(N(.4))
    for at, g in ((0, 1), (.085, .7)):
        put(x, at, tones(.1, [(1850, .006, .4), (3120, .009, .35), (4700, .007, .22), (410, .008, .5)]) + burst(.1, 1800, 8000, .0022, 0, .0002) * .6, g)
    return room(x, .09, .10)


def marimba(f, d=.9): return tones(d, [(f, .24, 1), (f * 3.93, .06, .22), (f * 9.2, .018, .07)]) + burst(d, 300, 2000, .004, -3) * .12


def chatify():
    x = np.zeros(N(1.3)); put(x, 0, marimba(783.99), .8); put(x, .13, marimba(1174.66)); return room(x, .16, .16)


def clutch():
    x = np.zeros(N(1.4)); put(x, 0, tones(.2, [(125, .03, 1), (310, .016, .6), (720, .008, .3)]) + burst(.2, 500, 3000, .005) * .4, .8)
    m = N(.9); t = np.arange(m) / SR
    for f, at in ((659.26, .10), (987.77, .22)):
        put(x, at, sum(np.sin(2 * np.pi * f * k * t) / k ** 1.7 for k in (1, 2, 3, 5)) * decay(m, .22, .006), .42)
    return room(x, .16, .18)


def linkedin():
    x = np.zeros(N(1.0)); t = 0.0
    for _ in range(6):
        k = rng.uniform(.9, 1.12); put(x, t, tones(.1, [(340 * k, .007, .4), (1150 * k, .005, .28), (2600 * k, .003, .16)]) + burst(.1, 1200, 6500, .0028) * .42, rng.uniform(.6, 1))
        put(x, t + .055, burst(.1, 1800, 7000, .002) * .2, .7); t += rng.uniform(.085, .16)
    return room(x, .08, .08)


def about():
    n = N(1.1); t = np.arange(n) / SR; e = np.interp(t, [0, .06, .2, .42, .58, .75, 1.1], [0, .25, .6, 1, .45, .12, 0])
    x = band(n, 900, 7500, -4) * e * (.55 + .45 * np.abs(band(n, 12, 60))) * .30
    for _ in range(40): put(x, rng.beta(3, 3) * .8, burst(.02, 1500, 8000, rng.uniform(.001, .003), -1), .5 * rng.random() ** 2)
    put(x, .72, tones(.2, [(150, .02, .35), (310, .012, .2)]) + burst(.2, 500, 3000, .012, -3) * .25); return room(x, .1, .1)


def plashoe():
    n = N(.8); t = np.arange(n) / SR
    x = band(n, 450, 3600, -4) * (np.interp(t, [0, .08, .2, .3, .45, .6, .8], [0, .7, .9, .25, .6, .15, 0])) * (.7 + .3 * np.abs(band(n, 20, 90))) * .34
    put(x, .16, glide([1150, 1420, 1330], .075, (1, .5, .22, .1), .9), .10)
    put(x, .60, tones(.18, [(105, .02, .5), (220, .014, .25)]) + burst(.18, 300, 1500, .01, -3) * .2); return room(x, .1, .12)


def contact():
    x = np.zeros(N(1.4)); put(x, 0, tones(.1, [(520, .006, .5), (1700, .004, .3)]) + burst(.1, 1200, 6000, .0025) * .4)
    m = N(1.0); t = np.arange(m) / SR
    for f, at, g in ((587.33, .10, 1), (440.0, .38, .9)):
        put(x, at, (np.sin(2 * np.pi * f * t) + .22 * np.sin(4 * np.pi * f * t) + .09 * np.sin(6 * np.pi * f * t)) * decay(m, .2, .008), .5 * g)
    return room(x, .14, .14)


def experience():
    x = np.zeros(N(.6))
    for at, g in ((0, .55), (.14, 1)): put(x, at, tones(.2, [(390, .014, 1), (845, .009, .5), (1630, .006, .25)]) + burst(.2, 900, 4500, .004) * .25, g)
    return room(x, .12, .16)


def close():
    n = N(.4); u = np.linspace(0, 1, n); x = np.zeros(n)
    for lo, hi, c in ((350, 800, .62), (700, 1700, .42), (1500, 3600, .25)): x += band(n, lo, hi, -2) * np.exp(-((u - c) / .17) ** 2) * .4
    return x * np.sin(np.pi * u)


# ---------------------------------------------------------------- the record: 16 bars at 80 bpm, 48 s
def pluck(f, dur, bright=.5, body=1.0, stiff=.996):
    """Karplus-Strong string"""
    n = N(dur); p = int(SR / f - .5); frac = SR / f - .5 - p
    b = rng.uniform(-1, 1, p); k = max(1, int(p * (1 - bright) * .25)); b = np.convolve(np.r_[b, b], np.ones(k) / k, "same")[:p]
    y = np.zeros(n + 2); y[:p] = b - b.mean(); c = (1 - frac) / (1 + frac); last = ap = 0.0
    for i in range(p, n):
        x = stiff * .5 * (y[i - p] + (y[i - p - 1] if i > p else 0)); ap = c * x + last - c * ap; last = x; y[i] = ap
    y = y[:n]; return (y + body * .5 * np.convolve(y, tones(.02, [(430, .006, .05), (260, .009, .05), (700, .004, .03)]), "full")[:n])


MIDI = lambda m: 440 * 2 ** ((m - 69) / 12)


def rhodes(m, dur, vel):
    n = N(dur); t = np.arange(n) / SR; f = MIDI(m) * (1 + rng.normal(0, .0006)); e = np.exp(-t / (1.9 * (60 / m) ** 1.5)) * np.minimum(1, t / .004) * np.minimum(1, (dur - t) / .12)
    tine = np.sin(2 * np.pi * f * 14 * t) * np.exp(-t / .05) * .10
    return (np.sin(2 * np.pi * f * t + vel * 1.1 * np.exp(-t / .6) * np.sin(2 * np.pi * f * t)) + .18 * np.sin(4 * np.pi * f * t) * np.exp(-t / .4) + tine) * e * vel


def record():
    beat, bars = .75, 16; n = N(48); out = np.zeros((2, n)); keys = np.zeros((2, n)); drums = np.zeros((2, n)); swing = lambda q: q * beat + (beat * .09 if q * 2 % 2 == 1 else 0)
    P = [(53, (57, 60, 64, 67)), (52, (55, 59, 62, 66)), (45, (55, 60, 64, 71)), (45, (55, 59, 60, 64)), (50, (53, 57, 60, 64)), (43, (53, 57, 59, 64)), (48, (55, 59, 62, 64)), (48, (52, 55, 59, 62))]
    def add(buf, at, x, p, g):
        s = pan(x, p)
        for k in (0, 1): put(buf[k], at, s[k], g)
    for b in range(bars):
        root, ch = P[b % 8]; t0 = b * 4 * beat
        for q, l, v in ((0, 1.7, .8), (1.5, 1.2, .5), (2.5, 1.4, .62)):
            for i, m in enumerate(ch): add(keys, t0 + swing(q) + i * .012 + rng.normal(0, .004), rhodes(m, l * beat + .5, v * rng.uniform(.85, 1)), (i - 1.5) * .22, .15)
        for q, m, l, v in ((0, root, 1.4, 1), (1.75, root, .5, .6), (2.5, root + (7 if b % 2 else 12), .9, .75), (3.5, root + (7 if b % 4 != 3 else -2 + 12), .45, .55)):
            m = m - 12 if m > 47 else m; d = l * beat; k = N(d); t = np.arange(k) / SR; f = MIDI(m)
            add(out, t0 + swing(q), (np.sin(2 * np.pi * f * t) + .30 * np.sin(4 * np.pi * f * t) * np.exp(-t / .15) + .1 * np.sin(6 * np.pi * f * t) * np.exp(-t / .08)) * np.minimum(1, t / .008) * np.minimum(1, (d - t) / .06) * np.exp(-t / 1.2), 0, .30 * v)
        if b >= 2 or True:
            for q in (0, 2.5) + ((1.75,) if b % 2 else ()):
                k = N(.3); t = np.arange(k) / SR; add(drums, t0 + swing(q), np.sin(2 * np.pi * (48 * t + 4.2 * (1 - np.exp(-t / .03)))) * decay(k, .10, .002), 0, .62 if q != 1.75 else .4)
            for q in (1, 3): add(drums, t0 + q * beat + .012, burst(.22, 700, 4200, .055, -2) * .16 + tones(.22, [(188, .05, .34), (331, .03, .15)]), .05, .55)
            for i in range(8): add(drums, t0 + swing(i / 2), burst(.07, 6500, 12500, .013 if i % 4 != 3 else .03, 0), .3, .045 * (1 if i % 2 == 0 else .6) * rng.uniform(.7, 1.1))
    # a nylon melody answers the chords in the second half of each phrase
    for at, m, g in ((4, 76, 1), (4.5, 79, .8), (5.5, 81, .9), (6.5, 79, .7), (7, 76, .9), (10, 72, .8), (10.5, 74, .8), (11, 76, 1), (12.5, 74, .7), (13, 71, .8), (14, 72, 1),
                     (20, 81, 1), (20.5, 83, .8), (21, 84, 1), (22, 81, .8), (22.5, 79, .8), (23, 76, .9), (25, 74, .8), (25.5, 76, .8), (26, 79, 1), (27.5, 76, .7), (28, 74, .8), (29, 72, .9), (30, 71, .7), (30.5, 67, .8)):
        for r in (0, 32): add(keys, swing(at + r) + rng.normal(0, .006), pluck(MIDI(m - 12), 1.8, .35), -.25 if at % 1 else .2, .20 * g)
    for k in (0, 1): keys[k] = air(keys[k], .5, .30, 300, 3500)
    t = np.arange(n) / SR; duck = 1 - .35 * np.exp(-((t % (beat * 4)) / .16)) - .2 * np.exp(-(((t - 2.5 * beat) % (beat * 4)) / .16))
    x = keys * duck * (1 + .10 * np.stack([np.sin(2 * np.pi * 4 * t), -np.sin(2 * np.pi * 4 * t)])) + out * duck + drums
    # tape: gentle saturation, no top end; vinyl: surface noise and ticks
    x = np.tanh(x * 1.5) / 1.5; f = np.fft.rfftfreq(n, 1 / SR); lp = 1 / np.sqrt(1 + (f / 7200) ** 6)
    x = np.stack([np.fft.irfft(np.fft.rfft(c) * lp, n) for c in x]) + np.stack([band(n, 1200, 9000, -3) for _ in (0, 1)]) * .0030
    for _ in range(48 * 9): x[rng.integers(2)][(lambda i: slice(i, i + 40))(rng.integers(n - 60))] += burst(.02, 1500, 9000, .0006, 0, .0001)[:40] * .05 * rng.random() ** 3
    return x


# ---------------------------------------------------------------- things that answer at once
def strum(frets, up=False):
    f = [MIDI(m + k) for m, k in zip((67, 60, 64, 69), frets)]; x = np.zeros(N(2.4)); order = list(enumerate(f)); order = order[::-1] if up else order
    for j, (i, q) in enumerate(order): put(x, j * .017 + rng.normal(0, .002), pluck(q, 2.2, .62, 1.0, .9955), rng.uniform(.8, 1))
    x[:N(.06)] += burst(.06, 1500, 6000, .008)[:N(.06)] * .10
    return room(x, .10, .12)


def chime(i):
    f = (523.25, 587.33, 659.26, 783.99, 880.0, 1046.5)[i] * 1.0
    return air(np.pad(tones(2.9, [(f, .95, 1), (f * 2.756, .42, .42), (f * 5.404, .18, .16), (f * 8.93, .07, .05)]) * 1.0, (0, N(.1))), .4, .12, 600, 5000)


def splash():
    x = np.zeros(N(1.4)); x[:N(.5)] += burst(.5, 400, 4200, .07, -4, .012)[:N(.5)] * .30
    for _ in range(70):
        at = rng.beta(1.2, 4) * .9; f = 2 ** rng.uniform(np.log2(420), np.log2(2100)); d = rng.uniform(.012, .05); m = N(d * 4); t = np.arange(m) / SR
        put(x, at, np.sin(2 * np.pi * f * (t + t * t / d * rng.uniform(.08, .25))) * decay(m, d, .002), .30 * rng.random() * (1 - at))
    return room(x, .06, .10)


def rustle():
    n = N(2.6); t = np.arange(n) / SR; e = np.interp(t, [0, .05, .25, .5, .7, 1.1, 1.6, 2.6], [0, 1, .5, .95, .45, .55, .2, 0])
    x = band(n, 1400, 8500, -3) * e * (.5 + .5 * np.abs(band(n, 10, 40))) * .30
    for _ in range(420): put(x, rng.beta(1.3, 2.4) * 2.2, burst(.02, rng.uniform(1500, 4000), rng.uniform(5000, 11000), rng.uniform(.001, .004), -1, .0003), .28 * rng.random() ** 2)
    x[:N(.4)] += (tones(.4, [(74, .06, .5), (131, .04, .3), (240, .02, .12)]) * .6)[:N(.4)]
    return x


def whoosh():
    n = N(1.0); u = np.linspace(0, 1, n); x = np.zeros(n)
    for lo, hi, c in ((500, 1300, .18), (900, 2600, .30), (1600, 4200, .46)): x += band(n, lo, hi, -2) * np.exp(-((u - c) / .20) ** 2) * .35
    x[:N(.05)] += burst(.05, 1500, 6000, .008)[:N(.05)] * .2
    return x * np.interp(u, [0, .05, .8, 1], [0, 1, .3, 0])


def flare():
    n = N(1.8); t = np.arange(n) / SR; e = np.interp(t, [0, .10, .30, .8, 1.8], [0, 1, .6, .25, 0])
    x = band(n, 60, 520, -4) * e * .5 + band(n, 400, 2600, -4) * e ** 2 * .16
    for _ in range(60): put(x, .05 + rng.beta(1.2, 3) * 1.4, burst(.02, 1200, 8000, rng.uniform(.001, .005), 0, .0002), .4 * rng.random() ** 2)
    return x


def firework(i):
    n = N(2.9); x = np.zeros(n); m = N(.7); u = np.linspace(0, 1, m)
    put(x, .0, glide([900, 1500, 2300, 2900], .62, (1, .15), .5), .05); x[:m] += band(m, 1500, 6000, -2) * u * (1 - u) * .10
    boom = tones(1.4, [(44, .30, 1), (71, .20, .8), (118, .10, .5), (197, .05, .25)]) + burst(1.4, 60, 900, .13, -4, .001) * .6; put(x, .74, boom[:n - N(.74)], .8)
    for _ in range(170 if i != 1 else 60): put(x, .95 + rng.beta(1.3, 2.2) * 1.5, burst(.015, 2000, 10000, rng.uniform(.0008, .003), 0, .0002), .22 * rng.random() ** 2)
    return pan(air(x, .9, .5, 80, 2500), (-.35, .4, 0)[i])


def tick(): return room(tones(.12, [(2900, .004, .4), (1650, .006, .5), (620, .010, .25)]) + burst(.12, 1500, 7000, .0015) * .3, .05, .08)


def scope(): return room(np.r_[glide([210, 300, 260, 330], .34, (1, .3, .2, .1), .6) * .10, tones(.2, [(1500, .008, .5), (2700, .006, .3), (520, .012, .4)])], .07, .08)


def needle():
    n = N(1.3); t = np.arange(n) / SR; x = band(n, 700, 7500, -3) * np.interp(t, [0, .45, .5, 1.3], [0, 0, .03, 0])
    put(x, 0, tones(.2, [(420, .012, .4), (1100, .006, .25)]) + burst(.2, 900, 4000, .004) * .2); put(x, .48, tones(.2, [(95, .03, .6), (210, .015, .25)]) + burst(.2, 600, 5000, .004) * .3)
    for _ in range(26): put(x, .5 + rng.random() * .7, burst(.01, 2000, 9000, .0006, 0, .0001), .25 * rng.random() ** 2)
    return x


def leaves():
    n = N(18); out = np.zeros((2, n)); g = slow(n, (1, 7), .12, 1)
    for k in (0, 1): out[k] = band(n, 1600, 8200, -4) * g * slow(n, (20, 160), .55, 1) * .30 + band(n, 350, 1500, -5) * g * .10
    for _ in range(18 * 60):
        at = rng.uniform(0, 18); s = pan(burst(.02, rng.uniform(1800, 4200), rng.uniform(5200, 11000), rng.uniform(.001, .004), -1, .0003), rng.uniform(-.8, .8))
        for k in (0, 1): put(out[k], at, s[k], g[N(at) % n] ** 2 * .22 * rng.random() ** 2)
    return out


loop("record", record(), -20, 128); loop("leaves", leaves(), -27, 80)
takes("ukulele", [strum(c, u) for c, u in (((0, 0, 0, 3), 0), ((2, 0, 0, 0), 0), ((2, 0, 1, 0), 1), ((0, 2, 3, 2), 0))], 2.4, -3)
takes("chime", [chime(i) for i in range(6)], 3.0, -6); takes("firework", [firework(i) for i in range(3)], 3.0, -2)
for name, f in (("pool-touch", splash), ("tree", rustle), ("plane", whoosh), ("flare", flare), ("tick", tick), ("scope", scope), ("needle", needle)): save(name, f(), peak=-3)
if __import__("sys").argv[1:] == ["new"]: raise SystemExit
loop("day", day(), -24, 112); loop("night", night(), -27, 96); loop("fire", fire(), -22, 80); loop("pool", np.stack(pool()), -27, 80)
for f in (wood, deck, stone, grass): steps("step-" + f.__name__, f, -3)
for f in (door, lamp, chatify, clutch, linkedin, about, plashoe, contact, experience, close): save(f.__name__, f(), peak=-3)
