import { useTexture } from "@react-three/drei";
import { useMemo } from "react";
import { DataTexture, NoColorSpace, type Texture } from "three";
import { file } from "./files";
import { U, WIND_GLSL } from "./world";

export const rand = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** `bench()` of the shaders below: distance to the plan of the bench under the tree, negative below the seat. */
export const bench = (x: number, z: number) => {
  const u = x + 6.5, v = z + 27.6;
  return Math.max(Math.abs(0.97 * u - 0.242 * v) - 0.85, Math.abs(0.242 * u + 0.97 * v) - 0.23);
};

/** What the distant trees do to the light on the ground, over a square this many metres wide. `FarTrees` paints it once they stand. */
export const SHADE_SIZE = 1520;
export const SHADE: { value: Texture } = { value: new DataTexture(new Uint8Array(4), 1, 1) };

export const OUTDOOR_GLSL = /* glsl */ `${WIND_GLSL}
uniform float uNight, uLamp, uSkyMax;
uniform vec3 uSunCol, uAmb, uFog, uFogSun, uSun, uSunSky, uMoon, uCam;
uniform sampler2D uGroundDay, uGroundNight, uGrove;
const float SHADE_SIZE = ${SHADE_SIZE}.0;
// haze lies in the valley and thins out with height, so peaks stand clear of it. It takes blue first: far things turn blue before they turn pale
vec3 aerial(vec3 col, vec3 wp){
  vec3 v = wp - uCam; float d = length(v); v /= max(d, 1e-3);
  float h = max(v.y*d, 0.0)/95.0, t = max(d-18.0, 0.0)*0.0014*(h > 1e-3 ? (1.0 - exp(-h))/h : 1.0);
  float s = pow(max(dot(v,uSunSky),0.0), 5.0);
  return mix(col, uFog*0.9 + uFogSun*s*0.8, 1.0 - exp(-t*vec3(0.78, 1.0, 1.35)));
}
// where the light comes from now: the low sun at dusk, the moon at night. Shadows on the ground stay where they were baked
vec3 keyLight(){ return normalize(mix(uSunSky, uMoon, smoothstep(0.55, 0.85, uNight))); }
// distance to the plan of the bench under the tree, negative below the seat
float bench(vec2 p){ vec2 q = abs(mat2(0.970, 0.242, -0.242, 0.970) * (p - vec2(-6.5, -27.6))) - vec2(0.85, 0.23); return max(q.x, q.y); }
// how much of the ray from the ground at p to the sun runs through a box
float chord(vec2 p, vec3 lo, vec3 hi){
  vec3 o = vec3(p.x, -0.4, p.y), a = (lo-o)/uSun, b = (hi-o)/uSun, n = min(a,b), f = max(a,b);
  return min(min(f.x,f.y),f.z) - max(max(max(n.x,n.y),n.z), 0.0);
}
// x: how much sun reaches the ground here (baked house + tree shadows, drifting cloud shade); yzw: baked lamp glow
vec4 groundLight(vec2 p){
  vec2 uv = vec2((p.x+32.0)/64.0, (-p.y-2.0)/64.0);
  float sun = 1.0; vec3 glow = vec3(0.0);
  if (all(greaterThan(uv, vec2(0.002))) && all(lessThan(uv, vec2(0.998)))) {
    float g = texture2D(uGroundDay, uv).r; g = g*g*g*4.0;
    sun = clamp((g-0.45)/1.3, 0.0, 1.0);
    vec3 n = texture2D(uGroundNight, uv).rgb; glow = n*n*n*1.5 * uLamp;
  }
  // the bake stops at z = -2: beside and behind the house its shadow comes from the walls and the roof
  float c = max(chord(p, vec3(-4.75,-0.5,-3.5), vec3(4.75,3.0,3.75)), chord(p, vec3(-5.45,3.0,-5.4), vec3(5.45,3.4,3.95)));
  float baked = smoothstep(-2.3, -3.6, p.y);
  sun = mix(1.0 - smoothstep(0.0, 0.5, c), sun, baked); glow *= baked;
  // spots under the jacaranda
  vec2 ta = p - vec2(-10.9,-28.2), tb = p - vec2(-6.9,-28.6);
  glow += vec3(1.0,0.66,0.36) * uLamp * 0.55 * (exp(-dot(ta,ta)*0.16) + exp(-dot(tb,tb)*0.16));
  // firelight never holds still
  glow *= 1.0 + 0.22*(n21(vec2(uTime*5.0, 1.0)) + 0.6*n21(vec2(uTime*11.0, 4.0)) - 0.8)*smoothstep(9.0, 2.0, length(p - vec2(-5.0,-12.4)));
  // and the shadows of the groves
  if (dot(p, p) > 1600.0) sun *= 1.0 - 0.82*texture2D(uGrove, p/SHADE_SIZE + 0.5).r*(1.0 - 0.6*uNight);
  glow *= step(10.0, uSkyMax); // lit grass would stain the floor in the reflection probe
  float cl = n21(p*0.011 + vec2(uTime*0.018, uTime*0.009));
  sun *= mix(1.0, smoothstep(0.28, 0.5, cl)*0.75+0.25, (1.0-uNight)*smoothstep(10.0, 40.0, length(p)));
  // dapples under the jacaranda move as its branches do
  float td = smoothstep(9.0, 4.0, length(p - vec2(-4.6, -24.4))) * (1.0 - uNight);
  vec2 dq = p*1.5 + 0.35*vec2(sin(uTime*1.35), cos(uTime*1.1)) + WIND*gustAt(p)*0.8;
  sun *= mix(1.0, 0.45 + 1.1*smoothstep(0.30, 0.70, n21(dq)*0.65 + n21(dq*2.3+5.0)*0.35), td*0.75);
  return vec4(sun, glow);
}
`;

export const useOutdoor = () => {
  const [gd, gn] = useTexture([file("ground_day.webp"), file("ground_night.webp")]);
  return useMemo(() => {
    for (const t of [gd, gn]) {
      t.colorSpace = NoColorSpace;
      t.flipY = true;
      t.needsUpdate = true;
    }
    return {
      uTime: U.uTime,
      uShake: U.uShake,
      uDraft: U.uDraft,
      uNight: U.uNight,
      uLamp: U.uLamp,
      uSkyMax: U.uSkyMax,
      uSunCol: U.uSunCol,
      uAmb: U.uAmb,
      uFog: U.uFog,
      uFogSun: U.uFogSun,
      uSun: U.uSun,
      uSunSky: U.uSunSky,
      uMoon: U.uMoon,
      uCam: U.uCam,
      uGrove: SHADE,
      uGroundDay: { value: gd },
      uGroundNight: { value: gn },
    };
  }, [gd, gn]);
};
export type Outdoor = ReturnType<typeof useOutdoor>;
