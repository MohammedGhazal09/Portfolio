// The range round the valley: rock pushed up and worn down by rivers, then cut to what can be seen from the meadow.
// node art/mountains.mjs   writes src/room/assets/mountains.glb, crag.webp and forest.webp (about 70 s; FAST=1 erodes the finest level once). "preview" draws .cache/_range.png and _map.png only.
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { statSync } from "node:fs";
import { createRequire } from "node:module";

const sharp = createRequire(import.meta.resolve("ndarray-pixels"))("sharp");
const path = (p) => new URL(`../${p}`, import.meta.url).pathname.replace(/^\/(\w:)/, "$1");
const PREVIEW = process.argv.includes("preview");
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const step = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const D = Math.PI / 180;

/* ------------------------------------------------------------------- noise */
const hash = (i, j) => { let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** smooth noise, 0 to 1; repeats every `w` cells across and `v` up when asked to */
const noise = (x, y, w = 0, v = w) => {
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g);
  const at = (a, b) => (w ? hash(((a % w) + w) % w, ((b % v) + v) % v) : hash(a, b));
  return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), t);
};
const fbm = (x, y, o) => { let s = 0, a = 0.5, n = 0; for (let k = 0; k < o; k++) { s += a * noise(x + k * 37.7, y - k * 19.3); n += a; a *= 0.5; x *= 2.03; y *= 2.03; } return s / n; };

/* -------------------------------------------------------------- the meadow */
// terrain() of src/room/world.ts: its hills hide the feet of the mountains
const meadow = (x, z) => {
  const d = Math.hypot(x, z + 14);
  const hills = 3 + 6 * Math.sin(x * 0.018 + 1.3) * Math.cos(z * 0.015 + 0.4) + 2.5 * Math.sin(x * 0.045 + z * 0.03) + 1.2 * Math.sin(z * 0.07 - x * 0.02);
  return -0.46 + step(26, 130, d) * hills + step(170, 460, d) * (26 + 20 * Math.sin(x * 0.009 + 2) + 12 * Math.sin(x * 0.021 - z * 0.008));
};
const SUN = [-0.55, 0.43, -0.72], MOON = [0.5, 0.62, -0.55];

/* -------------------------------------------------------------- the design */
// how high the skyline stands, in degrees, at each bearing (0 is straight ahead of the house, 90 to the right).
// The great massif is right of the tree; the evening sun goes down through the gap at -37
const SKYLINE = [[-180, 9], [-158, 8], [-140, 10.5], [-118, 8], [-98, 8.5], [-80, 11], [-64, 13.5], [-50, 9.5], [-38, 4.4], [-28, 7.5], [-17, 10.5], [-5, 7.5], [8, 9], [20, 12], [31, 17.5], [43, 13], [57, 8], [72, 6.2], [86, 9.5], [103, 6.5], [122, 8.5], [140, 10.5], [160, 7.5], [180, 9]];
const skyline = (b) => {
  let k = 0; while (k < SKYLINE.length - 2 && b > SKYLINE[k + 1][0]) k++;
  const [b0, e0] = SKYLINE[k], [b1, e1] = SKYLINE[k + 1];
  return mix(e0, e1, step(b0, b1, b));
};
// valleys that run out between the massifs: bearing, how it swings
const VALLEYS = [[-38, 0.10, 3], [12, -0.2, 9], [67, 0.16, 5], [106, -0.12, 2], [167, 0.14, 7], [-108, -0.16, 4], [-152, 0.1, 6]];
const L = 6300, INNER = 640, OUTER = 3080;

/* -------------------------------------------------------- uplift and rivers */
const DX = [1, 1, 0, -1, -1, -1, 0, 1], DZ = [0, 1, 1, 1, 0, -1, -1, -1];
const SQ = DX.map((x, k) => Math.hypot(x, DZ[k]));
const erode = (h, N, iters, { K, up, bins, seed, creep }) => {
  const n = N * N, dx = L / N, rec = new Int32Array(n), dist = new Float32Array(n), area = new Float32Array(n), first = new Int32Array(n + 1), donors = new Int32Array(n), stack = new Int32Array(n);
  const U = new Float32Array(n), hard = new Float32Array(n), still = new Uint8Array(n), bearing = new Int16Array(n), floor = new Float32Array(n), lap = new Float32Array(n);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const c = j * N + i, x = (i + 0.5) * dx - L / 2, z = (j + 0.5) * dx - L / 2, r = Math.hypot(x, z), b = Math.atan2(x, -z) / D;
      bearing[c] = (Math.floor(b / 4) + 90) % 90;
      const inner = INNER + 90 * (fbm(x * 0.004 + 9, z * 0.004, 3) - 0.5);
      floor[c] = -30 + 0.012 * Math.max(0, r - INNER);
      let valley = 1e9;
      for (const [a, swing, s] of VALLEYS) {
        const w = (b - a - (swing * 60 * (r - INNER)) / 1400 - 9 * Math.sin(r * 0.0045 + s) + 540) % 360 - 180;
        valley = Math.min(valley, Math.abs(w) * D * r);
      }
      still[c] = r < inner || r > OUTER || valley < 34 - 0.006 * (r - INNER) ? 1 : 0;
      // a first range near the valley, a second behind it
      const ring = step(inner, inner + 420, r) * (1 - step(2300, OUTER, r)), mass = fbm(x * 0.0021 + 40, z * 0.0021 - 12, 3);
      U[c] = ring * (0.35 + 1.5 * step(0.28, 0.72, mass)) * up;
      hard[c] = clamp(0.15 + 1.7 * fbm(x * 0.007 - 7, z * 0.007 + 3, 5), 0.45, 1.6);
    }
  const lift = new Float32Array(90).fill(1);
  if (bins) lift.set(bins);
  const rnd = (c, t) => 0.82 + 0.36 * hash(c, t + seed);
  for (let t = 0; t < iters; t++) {
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const c = j * N + i; rec[c] = c; dist[c] = 1; area[c] = 1;
        if (still[c] || !i || !j || i === N - 1 || j === N - 1) continue;
        let best = 0;
        for (let k = 0; k < 8; k++) {
          // a little chance, or every river would follow the grid
          const d = c + DZ[k] * N + DX[k], s = ((h[c] - h[d]) / SQ[k]) * rnd(d, k);
          if (s > best) { best = s; rec[c] = d; dist[c] = SQ[k] * dx; }
        }
      }
    first.fill(0);
    for (let c = 0; c < n; c++) if (rec[c] !== c) first[rec[c] + 1]++;
    for (let c = 0; c < n; c++) first[c + 1] += first[c];
    const put = first.slice(0, n);
    for (let c = 0; c < n; c++) if (rec[c] !== c) donors[put[rec[c]]++] = c;
    let top = 0;
    for (let c = 0; c < n; c++) if (rec[c] === c) stack[top++] = c;
    for (let s = 0; s < top; s++) for (let k = first[stack[s]]; k < first[stack[s] + 1]; k++) stack[top++] = donors[k];
    for (let s = n - 1; s >= 0; s--) { const c = stack[s]; if (rec[c] !== c) area[rec[c]] += area[c]; }
    for (let s = 0; s < n; s++) {
      const c = stack[s];
      if (still[c]) { h[c] = floor[c]; continue; }
      const b = bearing[c], v = h[c] + U[c] * lift[b];
      if (rec[c] === c) { h[c] = v; continue; }
      const r = h[rec[c]], F = (K * Math.sqrt(area[c])) / (hard[c] * dist[c]);
      // beds of hard rock stand as cliffs, soft ones lie back as ledges
      const bed = v * 0.021 + hard[c] * 5, steep = (0.36 + 0.66 * hard[c]) * mix(0.72, 1.25, step(40, 330, v)) * (1 + 0.5 * (hard[c] - 0.6) * step(0.3, 0.7, Math.abs(2 * (bed - Math.floor(bed)) - 1)));
      h[c] = Math.min((v + F * r) / (1 + F), r + steep * dist[c]);
    }
    // frost and scree take the edge off
    for (let c = N; c < n - N; c++) lap[c] = still[c] ? 0 : (h[c - 1] + h[c + 1] + h[c - N] + h[c + N]) / 4 - h[c];
    for (let c = N; c < n - N; c++) h[c] += lap[c] * creep;
    if (bins && t > iters * 0.35 && t % 12 === 0) {
      const peak = new Float32Array(90);
      for (let c = 0; c < n; c++) if (!still[c]) { const x = ((c % N) + 0.5) * dx - L / 2, z = (Math.floor(c / N) + 0.5) * dx - L / 2; peak[bearing[c]] = Math.max(peak[bearing[c]], h[c] / Math.hypot(x, z + 14)); }
      const want = Float32Array.from({ length: 90 }, (_, k) => Math.tan(skyline((((k * 4 + 2 + 180) % 360) - 180)) * D) / Math.max(peak[k], 0.01));
      for (let k = 0; k < 90; k++) { let s = 0, w = 0; for (let q = -3; q <= 3; q++) { const g = Math.exp((-q * q) / 4); s += g * Math.log(want[(k + q + 90) % 90]); w += g; } lift[k] = clamp(lift[k] * Math.exp((s / w) * 0.35), 0.15, 6); }
    }
  }
  if (bins) bins.set(lift);
};
const enlarge = (h, N) => {
  const M = N * 2, o = new Float32Array(M * M), q = (i, j) => h[clamp(j, 0, N - 1) * N + clamp(i, 0, N - 1)];
  const w = (t) => [((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, (((-3 * t + 4) * t + 1) * t) / 2, ((t - 1) * t * t) / 2];
  const A = [w(0.75), w(0.25)], O = [-1, 0];
  for (let j = 0; j < M; j++)
    for (let i = 0; i < M; i++) {
      const a = A[i & 1], b = A[j & 1], x = (i >> 1) + O[i & 1], y = (j >> 1) + O[j & 1]; let s = 0;
      for (let k = 0; k < 4; k++) for (let l = 0; l < 4; l++) s += a[k] * b[l] * q(x + k - 1, y + l - 1);
      o[j * M + i] = s;
    }
  return o;
};

console.time("rivers");
let N = 512, h = new Float32Array(N * N);
for (let c = 0; c < N * N; c++) h[c] = 8 * hash(c, 5);
/** crags for the rivers to find their way round */
const rough = (c, f, a) => { const x = (c % N) * (L / N) * f, z = Math.floor(c / N) * (L / N) * f; return a * step(0, 80, h[c]) * (1 - Math.abs(2 * fbm(x + 3, z - 8, 4) - 1) * 2); };
const bins = new Float32Array(90).fill(1);
erode(h, N, 420, { K: 0.6, up: 2.2, bins, seed: 1, creep: 0.03 });
h = enlarge(h, N); N *= 2;
for (let c = 0; c < N * N; c++) h[c] += rough(c, 0.012, 26);
erode(h, N, 40, { K: 0.3, up: 2.2, bins, seed: 2, creep: 0.05 });
h = enlarge(h, N); N *= 2;
for (let c = 0; c < N * N; c++) h[c] += rough(c, 0.035, 8);
erode(h, N, process.env.FAST ? 1 : 16, { K: 0.15, up: 2.2, bins, seed: 3, creep: 0.14 });
console.timeEnd("rivers");

const dx = L / N;
const sample = (f, x, z) => {
  const u = (x + L / 2) / dx - 0.5, v = (z + L / 2) / dx - 0.5, i = clamp(Math.floor(u), 0, N - 2), j = clamp(Math.floor(v), 0, N - 2), a = clamp(u - i), b = clamp(v - j), c = j * N + i;
  return mix(mix(f[c], f[c + 1], a), mix(f[c + N], f[c + N + 1], a), b);
};
const slope = (c) => { const i = c % N, j = Math.floor(c / N); return i && j && i < N - 1 && j < N - 1 ? [(h[c + 1] - h[c - 1]) / 2 / dx, (h[c + N] - h[c - N]) / 2 / dx] : [0, 0]; };

if (PREVIEW) {
  // what stands on the horizon, all the way round: 4 pixels a degree, and the map
  const W = 2880, H = 320, K = 10.5, img = Buffer.alloc(W * H * 3, 190), s = Math.hypot(...SUN);
  for (let a = 0; a < W; a++) {
    const b = (a / W) * 2 * Math.PI - Math.PI, sx = Math.sin(b), sz = -Math.cos(b); let top = 0;
    for (let r = 60; r < OUTER; r += 2) {
      const x = sx * r, z = sz * r - 14, hill = r < 760 ? meadow(x, z) : -99, y = r > 600 ? Math.max(sample(h, x, z), hill) : hill, e = Math.round((Math.atan2(y - 2, r) / D) * K) + 30;
      if (e <= top) continue;
      const c = clamp(Math.floor((z + L / 2) / dx), 0, N - 1) * N + clamp(Math.floor((x + L / 2) / dx), 0, N - 1), [gx, gz] = y === hill ? [0, 0] : slope(c), q = 1 / Math.hypot(gx, 1, gz);
      const lit = clamp(((-gx * SUN[0] + SUN[1] - gz * SUN[2]) * q) / s), snow = y === hill ? 0 : step(0.5, 0.72, q) * step(190, 260, y), f = 1 - Math.exp(-r * 0.0003);
      const base = y === hill ? [70, 110, 40] : [mix(95, 235, snow), mix(90, 240, snow), mix(82, 250, snow)];
      for (; top < Math.min(e, H); top++) for (let k = 0; k < 3; k++) img[((H - 1 - top) * W + a) * 3 + k] = mix(base[k] * (0.35 + 0.8 * lit), [170, 195, 225][k], f);
    }
  }
  await sharp(img, { raw: { width: W, height: H, channels: 3 } }).png().toFile(path(".cache/_range.png"));
  const M = Buffer.alloc(N * N);
  for (let c = 0; c < N * N; c++) { const [gx, gz] = slope(c), q = 1 / Math.hypot(gx, 1, gz); M[c] = 255 * clamp(((-gx * SUN[0] + SUN[1] - gz * SUN[2]) * q) / s); }
  await sharp(M, { raw: { width: N, height: N, channels: 1 } }).resize(1400).png().toFile(path(".cache/_map.png"));
  process.exit(0);
}

/* ----------------------------------------- what can be seen from the meadow */
console.time("seen");
const seen = new Uint8Array(N * N);
for (const [vx, vz] of [[0, -14], [0, 3], [-26, -4], [26, -4], [-26, -46], [0, -46], [26, -46]]) {
  const eye = meadow(vx, vz) + 2.2;
  for (let a = 0; a < 7200; a++) {
    const sx = Math.cos((a / 7200) * 2 * Math.PI), sz = Math.sin((a / 7200) * 2 * Math.PI); let top = -1;
    for (let r = 40; r < 700; r += 8) { const x = vx + sx * r, z = vz + sz * r; if (Math.max(Math.abs(x), Math.abs(z + 14)) < 750) top = Math.max(top, (meadow(x, z) - eye) / r); }
    for (let r = 560; r < OUTER + 40; r += 2.4) {
      const x = vx + sx * r, z = vz + sz * r, t = (sample(h, x, z) - eye) / r;
      if (t < top - 0.0016) continue;
      top = Math.max(top, t);
      const i = Math.round((x + L / 2) / dx - 0.5), j = Math.round((z + L / 2) / dx - 0.5);
      if (i > 2 && j > 2 && i < N - 3 && j < N - 3 && Math.hypot(x, z) > 600) for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) seen[(j + q) * N + i + p] = 1;
    }
  }
}
console.timeEnd("seen");

/* ------------------------------------------------------------------- mesh */
// triangles are thrown away by how little they matter from the meadow: bearing, ln(distance) and slope of sight are what the eye measures
const SEAM = N / 2, id = new Map(), verts = [], tris = [];
// what the mesh stands on: a crest sharper than the grid can carry comes out as teeth two cells apart, so the corners lose that much
const top = h.slice();
for (let c = N + 1; c < N * N - N - 1; c++) top[c] = (4 * h[c] + 2 * (h[c - 1] + h[c + 1] + h[c - N] + h[c + N]) + h[c - N - 1] + h[c - N + 1] + h[c + N - 1] + h[c + N + 1]) / 16;
// height of the smooth (Catmull-Rom) surface in the middle of the cell east and south of c
const CR = [-1 / 16, 9 / 16, 9 / 16, -1 / 16];
const centre = (c) => { let s = 0; for (let q = -1; q <= 2; q++) for (let p = -1; p <= 2; p++) s += CR[p + 1] * CR[q + 1] * top[c + q * N + p]; return s; };
const vert = (c, left) => {
  const key = left ? c + N * N : c;
  let v = id.get(key);
  if (v === undefined) { v = verts.length; id.set(key, v); verts.push(key); }
  return v;
};
for (let j = 2; j < N - 3; j++)
  for (let i = 2; i < N - 3; i++) {
    const c = j * N + i;
    if (!seen[c] && !seen[c + 1] && !seen[c + N] && !seen[c + N + 1]) continue;
    const s = j > N / 2, at = (d, col) => vert(d, s && i < SEAM && col === SEAM), a = at(c, i), b = at(c + 1, i + 1), e = at(c + N, i), f = at(c + N + 1, i + 1);
    // the diagonal whose middle lies nearer that surface: the other one saws a crest that climbs across the grid into teeth
    const m = centre(c);
    if (Math.abs((top[c] + top[c + N + 1]) / 2 - m) < Math.abs((top[c + 1] + top[c + N]) / 2 - m)) tris.push(a, e, f, a, f, b);
    else tris.push(a, e, b, b, e, f);
  }
const soft = h.slice();
for (let c = N; c < N * N - N; c++) soft[c] = (4 * h[c] + h[c - 1] + h[c + 1] + h[c - N] + h[c + N]) / 8;
const X = (c) => ((c % N) + 0.5) * dx - L / 2, Z = (c) => (Math.floor(c / N) + 0.5) * dx - L / 2;
const normal = (c) => { const x = (soft[c - 1] - soft[c + 1]) / 2 / dx, z = (soft[c - N] - soft[c + N]) / 2 / dx, q = 1 / Math.hypot(x, 1, z); return [x * q, q, z * q]; };
const eyed = new Float32Array(verts.length * 3), facing = new Float32Array(verts.length * 3), lock = new Uint8Array(verts.length);
verts.forEach((key, v) => {
  const left = key >= N * N, c = left ? key - N * N : key, x = X(c), z = Z(c) + 14, r = Math.hypot(x, z);
  eyed.set([Math.atan2(x, -z) - (left ? 2 * Math.PI : 0), Math.log(r) * 0.5, top[c] / r], v * 3);
  facing.set(normal(c), v * 3);
  lock[v] = left || (c % N === SEAM && Z(c) > 0) ? 1 : 0;
});
await MeshoptSimplifier.ready;
const TRIS = 120000;
const [kept, error] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(tris), eyed, 3, facing, 3, [0.0007, 0.0007, 0.0007], lock, TRIS * 3, 1, ["Prune"]);
console.log("triangles", tris.length / 3, "->", kept.length / 3, "off by", (error * MeshoptSimplifier.getScale(eyed, 3) / D).toFixed(4), "degrees");

/* ------------------------------------------------- light and cover per corner */
const sunH = Math.hypot(SUN[0], SUN[2]), moonH = Math.hypot(MOON[0], MOON[2]);
/** tangent of the skyline seen from a corner, towards a side */
const horizon = (x, y, z, ax, az, far) => { let t = 0; for (let r = dx * 1.5; r < far; r *= 1.16) t = Math.max(t, (sample(h, x + ax * r, z + az * r) - y) / r); return t; };
const cover = new Map();
const corner = (c) => {
  let o = cover.get(c);
  if (o) return o;
  const x = X(c), z = Z(c), y = h[c], n = normal(c); let open = 0;
  for (let k = 0; k < 14; k++) { const a = (k / 14) * 2 * Math.PI, t = horizon(x, y + 0.6, z, Math.cos(a), Math.sin(a), 700); open += 1 - t / Math.hypot(1, t); }
  const hollow = clamp(((h[c - 4] + h[c + 4] + h[c - 4 * N] + h[c + 4 * N]) / 4 - y) / 5, -1, 1), patch = fbm(x * 0.011 + 5, z * 0.011, 4);
  const wood = step(0.55, 0.74, n[1] + 0.06 * hollow) * (1 - step(95, 215, y + 130 * (patch - 0.5) - 26 * hollow)) * step(0.30, 0.46, patch + 0.05 * hollow + 0.15 * (1 - step(0, 90, y)));
  const south = (n[0] * SUN[0] + n[2] * SUN[2]) / sunH; // the side the sun melts
  const snow = clamp((y - 205 - 45 * south + 55 * hollow - 90 * (fbm(x * 0.006 - 4, z * 0.006 + 9, 3) - 0.5)) / 170);
  const moon = step(0.06, -0.06, horizon(x, y + 1, z, MOON[0] / moonH, MOON[2] / moonH, 900) - MOON[1] / moonH);
  o = [open / 14, clamp(horizon(x, y + 0.6, z, SUN[0] / sunH, SUN[2] / sunH, 1900) / 0.8), wood, snow, moon, fbm(x * 0.0035, z * 0.0035 + 30, 3)];
  cover.set(c, o);
  return o;
};
// pieces by bearing, so that what is out of view is skipped, and by distance, so that the near ridges are drawn first and hide the far ones
const SECTORS = 10, BANDS = [1150, 1800, Infinity], parts = Array.from({ length: SECTORS * BANDS.length }, () => ({ map: new Map(), list: [], idx: [] }));
for (let t = 0; t < kept.length; t += 3) {
  const c = [0, 1, 2].map((k) => verts[kept[t + k]] % (N * N)), x = (X(c[0]) + X(c[1]) + X(c[2])) / 3, z = (Z(c[0]) + Z(c[1]) + Z(c[2])) / 3, b = Math.atan2(x, -z);
  const p = parts[Math.min(SECTORS - 1, Math.floor((b / (2 * Math.PI) + 0.5) * SECTORS)) * BANDS.length + BANDS.findIndex((d) => Math.hypot(x, z) < d)];
  for (const v of c) { let k = p.map.get(v); if (k === undefined) { k = p.list.length; p.map.set(v, k); p.list.push(v); } p.idx.push(k); }
}
const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene();
const attr = (type, array, normalized = false) => doc.createAccessor().setBuffer(buffer).setType(type).setArray(array).setNormalized(normalized);
parts.forEach((p, s) => {
  if (!p.list.length) return;
  const byte = (v) => Math.round(clamp(v) * 255), of = p.list.map(corner);
  const prim = doc.createPrimitive()
    .setIndices(attr("SCALAR", p.list.length > 65535 ? Uint32Array.from(p.idx) : Uint16Array.from(p.idx)))
    .setAttribute("POSITION", attr("VEC3", Float32Array.from(p.list.flatMap((c) => [X(c), top[c], Z(c)]))))
    .setAttribute("NORMAL", attr("VEC3", Float32Array.from(p.list.flatMap(normal))))
    // how open to the sky, how high the skyline towards the sun, forest, snow; then moonlight and the tone of the rock
    .setAttribute("COLOR_0", attr("VEC4", Uint8Array.from(of.flatMap((o) => o.slice(0, 4).map(byte))), true))
    .setAttribute("COLOR_1", attr("VEC4", Uint8Array.from(of.flatMap((o) => [byte(o[4]), byte(o[5]), 0, 255])), true));
  scene.addChild(doc.createNode(`band${s % BANDS.length}`).setMesh(doc.createMesh().addPrimitive(prim)));
});
await MeshoptEncoder.ready;
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: "high", quantizePosition: 16, quantizeNormal: 10, quantizeColor: 8, quantizationVolume: "scene" }));
const out = path("src/room/assets/mountains.glb");
await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder }).write(out, doc);
console.log(out, statSync(out).size >> 10, "KB, corners", parts.reduce((n, p) => n + p.list.length, 0));

/* ------------------------------------------------------------ rock and trees */
// two pictures that repeat. R, B: slope across and up (or along x and z), G: light and dark
const tile = async (name, S, metres, steepest, height, tone) => {
  const g = new Float32Array(S * S), o = Buffer.alloc(S * S * 3), at = (i, j) => g[((j + S) % S) * S + ((i + S) % S)];
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) g[j * S + i] = height(i / S, j / S);
  const blur = (r) => { const a = new Float32Array(S * S), b = new Float32Array(S * S); for (let c = 0; c < S * S; c++) for (let q = -r; q <= r; q++) a[c] += at((c % S) + q, Math.floor(c / S)) / (2 * r + 1); for (let c = 0; c < S * S; c++) for (let q = -r; q <= r; q++) b[c] += a[((Math.floor(c / S) + q + S) % S) * S + (c % S)] / (2 * r + 1); return b; };
  const wide = blur(S >> 6), m = metres / S;
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const c = j * S + i, k = (v) => clamp(0.5 + (0.5 * v) / steepest);
      o.set([k((at(i + 1, j) - at(i - 1, j)) / 2 / m), clamp(tone(g[c], g[c] - wide[c], i / S, j / S)), k((at(i, j + 1) - at(i, j - 1)) / 2 / m)].map((v) => Math.round(v * 255)), c * 3);
    }
  const file = path(`src/room/assets/${name}.webp`);
  await sharp(o, { raw: { width: S, height: S, channels: 3 } }).webp({ quality: 82, effort: 6, smartSubsample: true }).toFile(file);
  console.log(file, statSync(file).size >> 10, "KB");
};
// a rock face seen from the front, 220 m of it: ribs and gullies run down, beds run across
await tile("crag", 512, 220, 1.6, (u, v) => {
  const bend = noise(u * 5, v * 5, 5) - 0.5, x = u + bend * 0.05; let g = 0, a = 7;
  for (const [f, k] of [[7, 2], [15, 5], [31, 11], [63, 25], [127, 63]]) { g += a * (1 - Math.abs(2 * noise(x * f + 7, v * k, f, k) - 1)); a *= 0.52; }
  const s = v * 11 + 1.5 * noise(u * 4, v * 4 + 9, 4) + 0.35 * noise(u * 24, v * 24, 24), q = s - Math.floor(s);
  return g + 2.6 * step(0, 0.75, q) * (1 - step(0.8, 1, q)) * noise(u * 9, v * 9 + 4, 9) + 1.1 * noise(u * 90, v * 90, 90);
}, (g, d, u, v) => 0.56 + d * 0.16 + 0.34 * (noise(u * 3, v * 22, 3, 22) - 0.5) + 0.22 * (noise(u * 120, v * 120, 120) - 0.5));
// a forest from above, 84 m of it
const trees = [];
for (let j = 0; j < 22; j++) for (let i = 0; i < 22; i++) if (hash(i, j + 900) > 0.07) trees.push([(i + 0.15 + 0.7 * hash(i, j + 100) + (j % 2) / 2) / 22, (j + 0.15 + 0.7 * hash(i, j + 200)) / 22, (1.5 + 1.5 * hash(i, j + 300)) / 84, 4 + 5 * hash(i, j + 400), hash(i, j + 500) * 6]);
await tile("forest", 512, 84, 5, (u, v) => {
  let g = 0;
  for (const [x, y, r, t, k] of trees) {
    const a = u - x - Math.round(u - x), b = v - y - Math.round(v - y), d = Math.hypot(a, b) / r;
    if (d < 1.25) g = Math.max(g, t * (1 - d / (1 + 0.22 * Math.cos(Math.atan2(b, a) * 7 + k + d * 5))));
  }
  return g + 0.8 * noise(u * 100, v * 100, 100);
}, (g, d) => 0.18 + 0.085 * g + 0.05 * d);
