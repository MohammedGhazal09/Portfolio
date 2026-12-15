/* global console, process */
/**
 * Exhaustive proof about walking, run against the real colliders, the real blocked() and the real slide():
 *   node --experimental-strip-types scripts/verify-walk.mjs
 *
 * The visitor is a disc, so the edge of the free space is round at corners and no grid fits it exactly. Two square visitors do:
 *   a square of half-side RADIUS contains the disc: wherever it fits, the disc fits. It proves what CAN be reached.
 *   a square of half-side RADIUS/sqrt(2) lies inside the disc: wherever it is stuck, the disc is stuck. It proves what CANNOT.
 * For a square the plane falls apart into finitely many cells that are free or blocked as a whole, so one point per cell checks them all.
 * The smaller square is rounded down to a whole centimetre, which only makes the second proof stricter: the grid is exact integers.
 */
import { blocked, BOXES, DOOR_BOX, EYE, floorAt, LIMIT, LIMIT_SIDES, MAX_STEP, RADIUS, slide } from "../src/room/world.ts";
import { POINTS, sameSide, START } from "../src/room/spot-points.ts";

const cm = (v) => {
  const n = Math.round(v * 100);
  if (Math.abs(n - v * 100) > 1e-6) throw new Error(`${v} is not a whole centimetre; the proof grid would be inexact`);
  return n;
};
const R = cm(RADIUS);
const INNER = Math.floor(R / Math.SQRT2);
const all = [...BOXES, DOOR_BOX].map((b) => b.map(cm));
const L = LIMIT.map(cm);
const sort = (a) => [...new Set(a)].sort((p, q) => p - q);
const FAR = 100000;
const mid = (a, i) => (a[i] + a[i + 1]) / 200;
/** a square visitor of half-side r (cm): its cells, and whether it fits at a point given in metres */
const square = (r) => ({
  xs: sort([-FAR, FAR, L[0], L[1], -480, 480, ...all.flatMap((b) => [b[0] - r, b[1] + r])]),
  zs: sort([-FAR, FAR, L[2], L[3], cm(LIMIT_SIDES), ...all.flatMap((b) => [b[2] - r, b[3] + r])]),
  fits: (x, z, door) => {
    const X = x * 100;
    const Z = z * 100;
    if (X < L[0] || X > L[1] || Z < L[2] || Z > L[3] || (Z > cm(LIMIT_SIDES) && Math.abs(X) > 480)) return false;
    return !(door ? all.slice(0, -1) : all).some((b) => X > b[0] - r && X < b[1] + r && Z > b[2] - r && Z < b[3] + r);
  },
});
const outer = square(R);
const inner = square(INNER);
let fails = 0;
const check = (ok, what) => {
  console.log(ok ? "PROVED" : "FAILED", what);
  if (!ok) fails++;
};

/* 1. The real blocked() lies between the two squares, in every cell of both. slide() only ever returns a place blocked() calls free
      (its last line), so wherever it puts the visitor, the disc overlaps nothing and is inside the limits. */
let bad = 0;
let cells = 0;
for (const door of [true, false])
  for (const g of [outer, inner])
    for (let i = 0; i < g.xs.length - 1; i++)
      for (let j = 0; j < g.zs.length - 1; j++) {
        cells++;
        const at = [mid(g.xs, i), mid(g.zs, j), door];
        if (g === outer ? g.fits(...at) && blocked(...at) : !g.fits(...at) && !blocked(...at)) bad++;
      }
check(bad === 0, `blocked() lies between the two squares: ${cells} cells of both agree with it`);

/* 1b. And it is the disc: just inside RADIUS of each face and each corner of every obstacle it blocks, just outside it lets through
       (unless something else is that close). The squares differ from the disc exactly there: along a face (inner) and a diagonal (outer). */
const disc = (x, z, door) =>
  x < LIMIT[0] || x > LIMIT[1] || z < LIMIT[2] || z > LIMIT[3] || (z > LIMIT_SIDES && Math.abs(x) > 4.8) ||
  (door ? BOXES : [...BOXES, DOOR_BOX]).some((b) => Math.hypot(x - Math.min(Math.max(x, b[0]), b[1]), z - Math.min(Math.max(z, b[2]), b[3])) < RADIUS);
let edge = 0;
let probes = 0;
const D = Math.SQRT1_2;
for (const door of [true, false])
  for (const b of door ? BOXES : [...BOXES, DOOR_BOX]) {
    const cx = (b[0] + b[1]) / 2, cz = (b[2] + b[3]) / 2;
    const spots = [[b[0], cz, -1, 0], [b[1], cz, 1, 0], [cx, b[2], 0, -1], [cx, b[3], 0, 1], [b[0], b[2], -D, -D], [b[1], b[2], D, -D], [b[0], b[3], -D, D], [b[1], b[3], D, D]];
    for (const [x, z, dx, dz] of spots)
      for (const d of [RADIUS - 0.001, RADIUS + 0.001]) {
        probes++;
        const at = [x + dx * d, z + dz * d, door];
        if (blocked(...at) !== (d < RADIUS || disc(...at))) edge++;
      }
  }
check(edge === 0, `blocked() is the disc: ${probes} probes 1 mm either side of RADIUS round every face and corner`);

/* 2. No tunnelling. A step is shorter than RADIUS, so from a free place it never crosses the edge of an obstacle itself:
      the nearest edge point stays on the visitor's side and slide() pushes back the way they came.
      A grown obstacle is also thicker than one step and the push after it. */
const thin = Math.min(...all.map((b) => Math.min(b[1] - b[0], b[3] - b[2]) + 2 * R));
check(cm(MAX_STEP) < R && cm(MAX_STEP) + R < thin, `no tunnelling: longest step ${cm(MAX_STEP)} cm < radius ${R} cm, and step + push < ${thin} cm, the thinnest grown obstacle`);

/* 3. Reachability. A step through free space is never bent, so the disc can follow every path of the larger square;
      and every path of the disc is also one of the smaller square. Flood fill over whole cells is exact for both. */
const flood = ({ xs, zs, fits }, door) => {
  const W = xs.length - 1;
  const open = (i, j) => i >= 0 && j >= 0 && i < W && j < zs.length - 1 && fits(mid(xs, i), mid(zs, j), door);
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
const shut = flood(outer, false);
const open = flood(outer, true);
const never = flood(inner, false);
const most = flood(inner, true);
for (const [id, p] of Object.entries(POINTS)) {
  const outside = p.at[2] < -3.5 && id !== "door";
  const flat = (outside ? open : shut).near(p.at[0], p.at[2], (z) => sameSide(id, p, z));
  // the meadow floor rolls: take the eye height at the thing itself, a metre away it differs by centimetres
  const d = Math.hypot(flat, p.at[1] - EYE - (outside ? floorAt(p.at[0], p.at[2]) : 0));
  check(d < p.reach - 0.1, `${id} can be reached: closest standing place is ${d.toFixed(2)} m away, reach is ${p.reach} m`);
}
for (const [name, x, z] of [["terrace", 0, -5], ["path", -3, -17], ["bench under the tree", -6.5, -26.6], ["far meadow", 20, -40]]) {
  check(open.near(x, z) === 0, `${name} can be reached through the open door`);
  check(never.near(x, z) > 0.3, `${name} cannot be reached while the door is shut`);
}

/* 4. Nowhere to get stuck: from a place the disc can stand in, the start can be reached.
      Sealed pockets are places even the smaller square cannot leave; the disc can never get into them either. */
let free = 0;
const lost = [];
for (let i = 0; i < inner.xs.length - 1; i++)
  for (let j = 0; j < inner.zs.length - 1; j++) if (inner.fits(mid(inner.xs, i), mid(inner.zs, j), true)) {
    free++;
    if (!most.seen.has(`${i},${j}`)) lost.push(`${mid(inner.xs, i).toFixed(2)},${mid(inner.zs, j).toFixed(2)}`);
  }
console.log("note  ", `${free - lost.length} of ${free} cells connect to the start; sealed pockets: ${lost.length ? lost.slice(0, 8).join("  ") : "none"}`);

/* 5. The doorway is as wide as it looks: straight through it, slide() lets the disc pass everywhere but the last few centimetres.
      Its edges are the only obstacles there, so x is the only number that matters; every millimetre is tried. */
const through = (x0) => {
  let p = [x0, -2.9];
  for (let n = 0; n < 40 && p && p[1] > -4; n++) p = slide(p[0], p[1] - MAX_STEP / 2, true);
  return !!p && p[1] <= -4;
};
let from = Infinity;
let to = -Infinity;
let gaps = 0;
for (let mm = 1000 * DOOR_BOX[0] - 300; mm <= 1000 * DOOR_BOX[1] + 300; mm++)
  if (through(mm / 1000)) {
    if (to > -Infinity && mm - to > 1) gaps++;
    from = Math.min(from, mm);
    to = mm;
  }
check(gaps === 0 && to - from > 1300, `the open door lets you through from x ${from / 1000} to ${to / 1000} m without stopping`);
process.exit(fails ? 1 : 0);
