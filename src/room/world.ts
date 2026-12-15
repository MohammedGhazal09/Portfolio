import { Color, Vector3, Vector4 } from "three";

/** three.js space: +x right, +y up, -z towards the meadow. Units are metres. */

export const EYE = 1.64;
export const RADIUS = 0.24;
export const GROUND = -0.46;
export const SUN = new Vector3(-0.55, 0.43, -0.72).normalize();
export const MOON = new Vector3(0.5, 0.62, -0.55).normalize();

/** Axis-aligned obstacles: [minX, maxX, minZ, maxZ]. Proven by scripts/verify-walk.mjs. */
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
  // telescope
  [-2.55, -1.85, -7.65, -6.95],
  [-14.6, -6.7, -3.85, -3.35],
  [6.7, 14.6, -3.85, -3.35],
  [-9.6, -8.4, -30.6, -29.4],
  [-7.4, -5.6, -28.0, -27.2],
];
/** Everything walkable lies inside this rectangle. */
export const LIMIT: Box = [-26, 26, -46, 3.8];
export const LIMIT_SIDES = -3.6; // beyond the house front, only the meadow side is open

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const CLOSED: readonly Box[] = [...BOXES, DOOR_BOX];

/** A visitor is a disc of RADIUS. */
export const blocked = (x: number, z: number, doorOpen: boolean) => {
  if (x < LIMIT[0] || x > LIMIT[1] || z < LIMIT[2] || z > LIMIT[3]) return true;
  if (z > LIMIT_SIDES && (x < -4.8 || x > 4.8)) return true;
  return (doorOpen ? BOXES : CLOSED).some((b) => Math.hypot(x - clamp(x, b[0], b[1]), z - clamp(z, b[2], b[3])) < RADIUS);
};

/** Where a step to (x, z) ends: pushed out of whatever it touches, so one slides along walls and round corners. Null when there is no room. */
export const slide = (x: number, z: number, doorOpen: boolean): [number, number] | null => {
  for (let i = 0; i < 4; i++) {
    x = clamp(x, LIMIT[0], LIMIT[1]);
    z = clamp(z, LIMIT[2], Math.abs(x) > 4.8 ? LIMIT_SIDES : LIMIT[3]);
    let touched = false;
    for (const b of doorOpen ? BOXES : CLOSED) {
      const cx = clamp(x, b[0], b[1]);
      const cz = clamp(z, b[2], b[3]);
      const d = Math.hypot(x - cx, z - cz);
      if (d >= RADIUS || d === 0) continue;
      // a hair further than needed, so rounding cannot leave it inside
      x = cx + ((x - cx) / d) * (RADIUS + 1e-6);
      z = cz + ((z - cz) / d) * (RADIUS + 1e-6);
      touched = true;
    }
    if (!touched) break;
  }
  return blocked(x, z, doorOpen) ? null : [x, z];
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

/** Longest move applied between collision checks. Must stay below RADIUS, so a step never reaches the middle of an obstacle. */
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
/** Wind, shared by everything that moves in it: gusts roll over the meadow and reach grass, flowers and trees in turn. */
export const WIND_GLSL = /* glsl */ `
uniform float uTime, uShake, uDraft;
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float n21(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
const vec2 WIND = vec2(0.8645, 0.5026);
float gustAt(vec2 p){ return smoothstep(0.25, 0.95, n21(p*0.06 - WIND*uTime*0.85)); }
// the jacaranda: the trunk leans, limbs ride on it. Depends on position only, so bark and blossom stay together
vec3 treeSway(vec3 p){
  vec3 o = p - vec3(-9.0, -0.5, -30.0);
  float h = clamp(o.y/10.5, 0.0, 1.0), r = length(o.xz), g = gustAt(p.xz);
  float lean = (0.06 + 0.42*gustAt(vec2(-9.0,-30.0)) + 0.05*sin(uTime*1.1) + 0.02*sin(uTime*2.7)) * h*h;
  float ph = dot(o, vec3(0.55, 0.35, 0.75)), limb = smoothstep(0.6, 5.5, r) * smoothstep(0.1, 0.4, h);
  vec3 d = vec3(WIND.x, -0.25*h, WIND.y) * lean;
  d += limb * (0.30 + 0.95*g) * vec3(0.12*sin(uTime*1.35+ph), 0.17*sin(uTime*1.05+ph*1.3+1.0), 0.12*cos(uTime*1.2+ph*0.9));
  return d + uShake * h * (0.10*vec3(sin(uTime*19.0), 0.0, cos(uTime*17.0)) + limb*0.16*vec3(sin(uTime*23.0+ph*2.0), sin(uTime*21.0+ph*3.0), cos(uTime*22.0+ph*2.0)));
}
// leaves in pots: barely stirred indoors, unless the door lets the wind in
vec3 leafSway(vec3 p){
  float a = mix(0.10 + 0.8*uDraft, 1.0, smoothstep(-3.3, -3.8, p.z)), ph = dot(p, vec3(9.0, 7.0, 8.0));
  return a * (0.35 + gustAt(p.xz)) * vec3(0.013*sin(uTime*2.1+ph), 0.007*sin(uTime*2.7+ph*1.3), 0.013*cos(uTime*1.8+ph*0.8));
}
vec3 curtainSway(vec3 p){
  float h = clamp((3.2 - p.y)/3.2, 0.0, 1.0), s = sign(p.x), g = 0.5 + 0.5*sin(uTime*0.9 + s) ;
  float w = sin(uTime*1.7 + p.x*9.0 + h*2.5) + 0.5*sin(uTime*2.9 + p.x*21.0 - h*4.0);
  return pow(h, 1.4) * (0.02 + uDraft) * vec3(-s*(0.05*g + 0.012*w), 0.015*g*h, 0.10 + 0.10*g + 0.032*w);
}
`;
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
// distance to the plan of the house and its wider terrace, negative inside
float footprint(vec2 p){
  vec2 h = abs(p - vec2(0.0, 0.12)) - vec2(4.80, 3.70), t = abs(p - vec2(0.0, -5.85)) - vec2(6.72, 2.45);
  return min(max(h.x, h.y), max(t.x, t.y));
}
float growMask(vec2 p){
  float m = smoothstep(-0.02, 0.22, footprint(p));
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

/** What a foot lands on. */
export const surfaceAt = (x: number, z: number) => {
  if (z > -3.5) return "wood";
  if (z > -8.2 && Math.abs(x) < 6.7) return "deck";
  return z > -9.28 && x > -1.2 && x < 2 ? "stone" : "grass";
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
  /** where the sun stands in the sky: it sets and rises, while the baked light keeps the afternoon's `uSun` */
  uSunSky: { value: SUN.clone() },
  uMoon: { value: MOON.clone() },
  /** clouds: the side the light reaches, and the other */
  uCloud: { value: new Color() },
  uShade: { value: new Color() },
  uCam: { value: new Vector3() },
  uExposure: { value: 1 },
  /** 0 is black: the picture fades in from it */
  uFade: { value: 0 },
  /** the tree, 1 right after someone shakes it */
  uShake: { value: 0 },
  uShakeAt: { value: -100 },
  /** air coming through the open door, 0..1 */
  uDraft: { value: 0 },
  /** where feet pressed the grass down: x, z, how much is left of it */
  uFeet: { value: Array.from({ length: 8 }, () => new Vector3(0, 0, 0)) },
  /** rings on the pool: x, z, when, how strong */
  uRings: { value: Array.from({ length: 6 }, () => new Vector4(0, 0, -100, 0)) },
  uFireworksAt: { value: -100 },
  /** the fire pit: lit by the lamps at night or by hand, and how long ago it was fed */
  uFire: { value: 0 },
  uFedAt: { value: -100 },
  /** brightest sky radiance; lowered while the reflection probe is taken so the sun cannot sparkle */
  uSkyMax: { value: 40 },
};

const ss = smooth;
const SUN_UP = Math.asin(SUN.y);
const SUN_AT = Math.atan2(SUN.z, SUN.x);
/** The hours every light passes through, and its colour at each. The fog ones follow the horizon that art/sky.py prints. */
const HOURS = [0, 0.25, 0.5, 0.62, 0.8, 1];
type Rgb = [number, number, number];
const LIGHT: [Color, Rgb[]][] = [
  [U.uDayTint.value, [[1, 1, 1], [0.84, 0.68, 0.6], [0.62, 0.3, 0.2], [0.36, 0.16, 0.13], [0.07, 0.04, 0.05], [0, 0, 0]]],
  [U.uSunCol.value, [[4.6, 3.5, 2.25], [3.9, 2.4, 1.25], [2.5, 0.85, 0.3], [0.85, 0.27, 0.15], [0.1, 0.1, 0.16], [0.1, 0.14, 0.22]]],
  [U.uAmb.value, [[0.95, 1.12, 1.35], [0.72, 0.8, 1.02], [0.36, 0.28, 0.46], [0.22, 0.18, 0.33], [0.06, 0.075, 0.15], [0.035, 0.06, 0.115]]],
  [U.uFog.value, [[0.62, 0.8, 1.05], [0.6, 0.72, 0.9], [0.5, 0.32, 0.3], [0.26, 0.12, 0.13], [0.022, 0.018, 0.038], [0.012, 0.022, 0.05]]],
  [U.uFogSun.value, [[1.3, 1.15, 0.95], [1.5, 1.15, 0.75], [1.9, 0.75, 0.2], [1.1, 0.36, 0.07], [0.3, 0.1, 0.05], [0.02, 0.03, 0.06]]],
  [U.uCloud.value, [[2.3, 2.15, 1.95], [2.3, 1.7, 1.15], [2.1, 0.72, 0.34], [1.0, 0.27, 0.2], [0.06, 0.035, 0.055], [0.03, 0.042, 0.07]]],
  [U.uShade.value, [[0.4, 0.52, 0.74], [0.36, 0.41, 0.6], [0.24, 0.18, 0.28], [0.11, 0.08, 0.15], [0.01, 0.011, 0.024], [0.005, 0.009, 0.018]]],
];

/** While the picture is still black everything is drawn once, so no shader compiles in the middle of a walk. */
export const warming = () => U.uFade.value < 0.1;

/** Drives every light colour from one number: 0 = afternoon, 0.5 = sunset, 1 = night. */
export const applyNight = (n: number) => {
  U.uNight.value = n;
  U.uLamp.value = ss(0.34, 0.62, n);
  let i = 0;
  while (i < HOURS.length - 2 && n > HOURS[i + 1]) i++;
  const f = (n - HOURS[i]) / (HOURS[i + 1] - HOURS[i]);
  for (const [out, at] of LIGHT) out.setRGB(at[i][0] + (at[i + 1][0] - at[i][0]) * f, at[i][1] + (at[i + 1][1] - at[i][1]) * f, at[i][2] + (at[i + 1][2] - at[i][2]) * f);
  // keep in step with sun_height() in art/sky.py
  const el = SUN_UP + (0.15 - SUN_UP) * ss(0, 0.5, n) - 0.245 * ss(0.46, 1, n);
  U.uSunSky.value.set(Math.cos(el) * Math.cos(SUN_AT), Math.sin(el), Math.cos(el) * Math.sin(SUN_AT));
};
