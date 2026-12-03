import { Color, Vector3 } from "three";

/** three.js space: +x right, +y up, -z towards the meadow. Units are metres. */

export const EYE = 1.64;
export const RADIUS = 0.24;
export const GROUND = -0.46;
export const SUN = new Vector3(-0.55, 0.43, -0.72).normalize();
export const MOON = new Vector3(0.5, 0.62, -0.55).normalize();

/** Axis-aligned obstacles: [minX, maxX, minZ, maxZ]. Proven by scripts/verify-walk.py. */
export type Box = readonly [number, number, number, number];
export const DOOR_BOX: Box = [0.1, 1.6, -3.6, -3.4];
export const BOXES: readonly Box[] = [
  // shell
  [-4.8, 4.8, 3.44, 3.8],
  [-4.8, -4.44, -3.6, 3.8],
  [4.44, 4.8, -3.6, 3.8],
  [-4.8, 0.1, -3.6, -3.4],
  [1.6, 4.8, -3.6, -3.4],
  // bed + bedside
  [-4.1, -2.0, 1.1, 3.5],
  [-1.9, -1.35, 2.9, 3.5],
  [-1.3, -0.7, 2.75, 3.5],
  // desk + chair
  [-4.0, -1.72, -2.88, -2.0],
  [-3.2, -2.45, -1.8, -0.95],
  // cabinet, shelves, pedestal
  [-4.5, -3.93, -1.42, 1.06],
  [4.12, 4.5, -0.37, 3.32],
  [3.7, 4.14, -1.14, -0.7],
  // lounge chair, coffee table, plant
  [2.62, 3.5, -1.5, -0.55],
  [1.92, 2.78, -2.85, -2.0],
  [3.72, 4.5, -3.0, -2.45],
  // terrace: pool, table set, pots, rail edges
  [2.16, 6.14, -7.92, -5.48],
  [-4.55, -3.3, -6.75, -5.15],
  [-6.6, -5.2, -4.7, -3.6],
  [-6.7, -1.1, -8.3, -8.16],
  [1.9, 6.7, -8.3, -8.16],
  [-6.75, -6.55, -8.3, -3.5],
  [6.55, 6.75, -8.3, -3.5],
  // step cheeks
  [-1.2, -1.06, -9.28, -8.2],
  [1.86, 2.0, -9.28, -8.2],
  // garden: fire pit, rocks, dry-stone walls, tree, bench
  [-5.75, -4.25, -13.1, -11.65],
  [-8.1, -7.1, -9.4, -8.4],
  [6.2, 8.5, -9.8, -7.8],
  [-14.6, -6.7, -3.85, -3.35],
  [6.7, 14.6, -3.85, -3.35],
  [-9.6, -8.4, -30.6, -29.4],
  [-7.4, -5.6, -28.0, -27.2],
];
/** Everything walkable lies inside this rectangle. */
export const LIMIT: Box = [-26, 26, -46, 3.8];
export const LIMIT_SIDES = -3.6; // beyond the house front, only the meadow side is open

export const blocked = (x: number, z: number, doorOpen: boolean) => {
  const r = RADIUS;
  if (x < LIMIT[0] || x > LIMIT[1] || z < LIMIT[2] || z > LIMIT[3]) return true;
  if (z > LIMIT_SIDES && (x < -4.8 || x > 4.8)) return true;
  const hit = (b: Box) => x > b[0] - r && x < b[1] + r && z > b[2] - r && z < b[3] + r;
  return (!doorOpen && hit(DOOR_BOX)) || BOXES.some(hit);
};

/** Closest standing place to a point, so leaving a close-up never strands the visitor inside furniture. */
export const standNear = (x: number, z: number): [number, number] => {
  for (let r = 0; r < 3; r += 0.05)
    for (let a = 0; a < 32; a++) {
      const px = x + Math.cos((a / 32) * Math.PI * 2) * r;
      const pz = z + Math.sin((a / 32) * Math.PI * 2) * r;
      if (!blocked(px, pz, false)) return [px, pz];
    }
  throw new Error("nowhere to stand");
};

/** Longest move applied between collision checks. Must stay below the thinnest obstacle + 2 * RADIUS. */
export const MAX_STEP = 0.1;

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Rolling meadow. Mirrored in GLSL below; keep both in sync. */
export const terrain = (x: number, z: number) => {
  const d = Math.hypot(x, z + 14);
  const k = smooth(26, 130, d);
  const hills =
    3 +
    6 * Math.sin(x * 0.018 + 1.3) * Math.cos(z * 0.015 + 0.4) +
    2.5 * Math.sin(x * 0.045 + z * 0.03) +
    1.2 * Math.sin(z * 0.07 - x * 0.02);
  const far = smooth(170, 460, d) * (26 + 20 * Math.sin(x * 0.009 + 2) + 12 * Math.sin(x * 0.021 - z * 0.008));
  const bump = 0.07 * Math.sin(x * 0.55) * Math.sin(z * 0.48) * smooth(12, 22, d);
  return GROUND + k * hills + far + bump;
};
export const TERRAIN_GLSL = /* glsl */ `
float terrainH(vec2 p){
  float d = length(p + vec2(0.0, 14.0));
  float k = smoothstep(26.0, 130.0, d);
  float hills = 3.0 + 6.0*sin(p.x*0.018+1.3)*cos(p.y*0.015+0.4) + 2.5*sin(p.x*0.045+p.y*0.03) + 1.2*sin(p.y*0.07-p.x*0.02);
  float far = smoothstep(170.0, 460.0, d) * (26.0 + 20.0*sin(p.x*0.009+2.0) + 12.0*sin(p.x*0.021-p.y*0.008));
  float bump = 0.07*sin(p.x*0.55)*sin(p.y*0.48)*smoothstep(12.0, 22.0, d);
  return ${GROUND.toFixed(2)} + k*hills + far + bump;
}
// 0 where nothing grows: house, terrace, steps, pit. 0.3 on the path.
float segD(vec2 p, vec2 a, vec2 b){ vec2 q=p-a, e=b-a; return length(q - e*clamp(dot(q,e)/dot(e,e),0.0,1.0)); }
float growMask(vec2 p){
  vec2 h = abs(p - vec2(0.0, -2.1)) - vec2(6.72, 6.2);
  float m = smoothstep(-0.02, 0.22, max(h.x, h.y));
  vec2 s = abs(p - vec2(0.4, -8.7)) - vec2(1.56, 0.62);
  m *= smoothstep(-0.02, 0.18, max(s.x, s.y));
  m *= smoothstep(0.95, 1.25, length(p - vec2(-5.0, -12.4)));
  vec2 w = vec2(abs(abs(p.x) - 10.6) - 4.0, abs(p.y + 3.6) - 0.24);
  m *= smoothstep(-0.02, 0.1, max(w.x, w.y));
  float d = min(min(segD(p, vec2(0.4,-9.4), vec2(-1.3,-14.0)), segD(p, vec2(-1.3,-14.0), vec2(-4.8,-20.0))), segD(p, vec2(-4.8,-20.0), vec2(-6.6,-26.0)));
  m *= mix(0.16, 1.0, smoothstep(0.32, 0.95, d));
  m *= mix(0.35, 1.0, smoothstep(0.6, 2.2, length(p - vec2(-9.0,-30.0))));
  return m;
}
`;

const STEPS: readonly (readonly [number, number])[] = [
  [-8.2, 0],
  [-8.56, -0.15],
  [-8.92, -0.3],
  [-9.28, GROUND],
];
export const floorAt = (x: number, z: number) => {
  if (z > -8.2 && Math.abs(x) < 6.7) return 0;
  if (z > -9.28 && x > -1.2 && x < 2) {
    const i = STEPS.findIndex((s) => z > s[0]);
    const [z0, y0] = STEPS[i - 1];
    const [z1, y1] = STEPS[i];
    return y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
  }
  return terrain(x, z);
};

/** Shared uniforms: one object identity used by every material, updated once per frame. */
export const U = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  uDayTint: { value: new Color(1, 1, 1) },
  uLamp: { value: 0 },
  uSunCol: { value: new Color() },
  uAmb: { value: new Color() },
  uFog: { value: new Color() },
  uFogSun: { value: new Color() },
  uSun: { value: SUN.clone() },
  uMoon: { value: MOON.clone() },
  uCam: { value: new Vector3() },
  uExposure: { value: 1 },
  /** brightest sky radiance; lowered while the reflection probe is taken so the sun cannot sparkle */
  uSkyMax: { value: 40 },
};

const ss = smooth;
const mix3 = (out: Color, d: number[], k: number[], n: number[], wd: number, wk: number, wn: number) =>
  out.setRGB(d[0] * wd + k[0] * wk + n[0] * wn, d[1] * wd + k[1] * wk + n[1] * wn, d[2] * wd + k[2] * wk + n[2] * wn);

/** Drives every light colour from one number: 0 = afternoon, 0.5 = sunset, 1 = night. */
export const applyNight = (n: number) => {
  const wd = 1 - ss(0, 0.5, n);
  const wn = ss(0.45, 1, n);
  const wk = Math.max(0, 1 - wd - wn);
  U.uNight.value = n;
  mix3(U.uDayTint.value, [1, 1, 1], [0.62, 0.3, 0.2], [0, 0, 0], wd, wk, wn);
  U.uLamp.value = ss(0.34, 0.62, n);
  mix3(U.uSunCol.value, [4.6, 3.5, 2.25], [2.5, 0.85, 0.30], [0.10, 0.14, 0.22], wd, wk, wn);
  mix3(U.uAmb.value, [0.95, 1.12, 1.35], [0.36, 0.28, 0.46], [0.035, 0.06, 0.115], wd, wk, wn);
  mix3(U.uFog.value, [0.62, 0.76, 0.95], [0.34, 0.21, 0.29], [0.012, 0.022, 0.05], wd, wk, wn);
  mix3(U.uFogSun.value, [1.5, 1.25, 0.9], [1.7, 0.7, 0.28], [0.02, 0.03, 0.06], wd, wk, wn);
  return { wd, wk, wn };
};
