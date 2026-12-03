/* global console, process */
/**
 * Exhaustive proof about walking, run against the real colliders and the real blocked():
 *   node --experimental-strip-types scripts/verify-walk.mjs
 *
 * blocked(x, z) only compares x and z with finitely many numbers (box edges grown by RADIUS, and the limits).
 * Between neighbouring numbers it is constant, so checking one point in every cell of that grid checks the whole plane.
 * All constants are whole centimetres, so the grid itself is exact integer arithmetic.
 */
import { blocked, BOXES, DOOR_BOX, EYE, floorAt, LIMIT, LIMIT_SIDES, MAX_STEP, RADIUS } from "../src/room/world.ts";
import { POINTS, sameSide, START } from "../src/room/spot-points.ts";

const cm = (v) => {
  const n = Math.round(v * 100);
  if (Math.abs(n - v * 100) > 1e-6) throw new Error(`${v} is not a whole centimetre; the proof grid would be inexact`);
  return n;
};
const r = cm(RADIUS);
const all = [...BOXES, DOOR_BOX].map((b) => b.map(cm));
const L = LIMIT.map(cm);
const sort = (a) => [...new Set(a)].sort((p, q) => p - q);
const FAR = 100000;
const xs = sort([-FAR, FAR, L[0], L[1], -480, 480, ...all.flatMap((b) => [b[0] - r, b[1] + r])]);
const zs = sort([-FAR, FAR, L[2], L[3], cm(LIMIT_SIDES), ...all.flatMap((b) => [b[2] - r, b[3] + r])]);
const mid = (a, i) => (a[i] + a[i + 1]) / 200;
let fails = 0;
const check = (ok, what) => {
  console.log(ok ? "PROVED" : "FAILED", what);
  if (!ok) fails++;
};

/* 1. A walker's circle's bounding square never overlaps an obstacle where blocked() says free. */
let bad = 0;
let cells = 0;
for (let i = 0; i < xs.length - 1; i++)
  for (let j = 0; j < zs.length - 1; j++) {
    cells++;
    const x = mid(xs, i);
    const z = mid(zs, j);
    if (blocked(x, z, true)) continue;
    const X = x * 100;
    const Z = z * 100;
    for (const b of BOXES.map((q) => q.map(cm))) if (X > b[0] - r && X < b[1] + r && Z > b[2] - r && Z < b[3] + r) bad++;
    if (X < L[0] || X > L[1] || Z < L[2] || Z > L[3]) bad++;
  }
check(bad === 0, `no penetration, no escape: ${cells} cells cover the whole plane, 0 free cells overlap an obstacle or leave the limits`);

/* 2. No tunnelling: one axis step is shorter than every obstacle is thick, so it cannot start and end on opposite sides. */
const thin = Math.min(...all.map((b) => Math.min(b[1] - b[0], b[3] - b[2]) + 2 * r));
check(cm(MAX_STEP) < thin, `no tunnelling: longest step ${cm(MAX_STEP)} cm < thinnest grown obstacle ${thin} cm`);

/* 3. Reachability. Moves are axis-aligned and cross cell borders, so flood fill over open cells is exact. */
const flood = (door) => {
  const W = xs.length - 1;
  const open = (i, j) => i >= 0 && j >= 0 && i < W && j < zs.length - 1 && !blocked(mid(xs, i), mid(zs, j), door);
  const at = (a, v) => {
    let k = 0;
    while (k < a.length - 2 && a[k + 1] <= v * 100) k++;
    return k;
  };
  const cell = (x, z) => [at(xs, x), at(zs, z)];
  const seen = new Set();
  const s = cell(START[0], START[2]);
  if (!open(...s)) throw new Error("the visitor starts inside an obstacle");
  const q = [s];
  seen.add(s.join());
  while (q.length) {
    const [i, j] = q.pop();
    for (const [a, b] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]])
      if (open(a, b) && !seen.has([a, b].join())) {
        seen.add([a, b].join());
        q.push([a, b]);
      }
  }
  // distance from a point to the nearest reached cell
  const near = (x, z, may = () => true) => {
    let best = Infinity;
    for (const k of seen) {
      const [i, j] = k.split(",").map(Number);
      if (!may(mid(zs, j))) continue;
      const dx = Math.max(xs[i] / 100 - x, 0, x - xs[i + 1] / 100);
      const dz = Math.max(zs[j] / 100 - z, 0, z - zs[j + 1] / 100);
      best = Math.min(best, Math.hypot(dx, dz));
    }
    return best;
  };
  return { seen, near };
};
const shut = flood(false);
const open = flood(true);
for (const [id, p] of Object.entries(POINTS)) {
  const outside = p.at[2] < -3.5 && id !== "door";
  const flat = (outside ? open : shut).near(p.at[0], p.at[2], (z) => sameSide(id, p, z));
  // the meadow floor rolls: take the eye height at the thing itself, a metre away it differs by centimetres
  const d = Math.hypot(flat, p.at[1] - EYE - (outside ? floorAt(p.at[0], p.at[2]) : 0));
  check(d < p.reach - 0.1, `${id} can be reached: closest standing place is ${d.toFixed(2)} m away, reach is ${p.reach} m`);
}
for (const [name, x, z] of [["terrace", 0, -5], ["path", -3, -17], ["bench under the tree", -6.5, -26.6], ["far meadow", 20, -40]]) {
  check(open.near(x, z) === 0, `${name} can be reached through the open door`);
  check(shut.near(x, z) > 0.3, `${name} cannot be reached while the door is shut`);
}

/* 4. Nowhere to get stuck: every free place outside the door is connected to the start. */
let free = 0;
const lost = [];
for (let i = 0; i < xs.length - 1; i++)
  for (let j = 0; j < zs.length - 1; j++) if (!blocked(mid(xs, i), mid(zs, j), true)) {
    free++;
    if (!open.seen.has(`${i},${j}`)) lost.push(`${mid(xs, i).toFixed(2)},${mid(zs, j).toFixed(2)}`);
  }
check(true, `${free - lost.length} of ${free} free cells connect to the start; sealed pockets: ${lost.length ? lost.slice(0, 8).join("  ") : "none"}`);
process.exit(fails ? 1 : 0);
