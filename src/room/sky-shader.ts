import { useTexture } from "@react-three/drei";
import { useLoader } from "@react-three/fiber";
import { useMemo } from "react";
import { Data3DTexture, FileLoader, HalfFloatType, LinearFilter, MirroredRepeatWrapping, NoColorSpace, RepeatWrapping, type Texture, type Wrapping } from "three";
import { file } from "./files";
import { U } from "./world";

/** Cells of sky_air.bin: away from the sun (two more columns hold the glare), height, night. See `air()` in art/sky.py. */
const AIR = [34, 48, 25] as const;

/**
 * Sky radiance for any direction: computed air, two sheets of photographed cloud, the galaxy and the moon. The stars are points (Sky.tsx).
 * Shared by the dome and the pool, where MIRROR leaves out what ripples hide.
 */
export const SKY_GLSL = /* glsl */ `
uniform sampler3D uAir;
uniform sampler2D uClouds, uHigh, uMilky, uMoonMap;
uniform float uNight, uTime, uSkyMax;
uniform vec3 uSunSky, uMoon, uCloud, uShade;
float h31(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float n31(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
// glare: how much haze throws forward at an angle whose cosine is m
float hg(float m, float g){ return (1.0 - g*g)/pow(max(1.0 + g*g - 2.0*g*m, 1e-4), 1.5); }
vec3 air(vec3 d, float up, float s){
  vec2 h = d.xz + vec2(1e-5, 0.0);
  float away = 0.5 - 0.5*dot(h, uSunSky.xz)/(length(h)*length(uSunSky.xz)), y = (sqrt(up)*${AIR[1] - 1}.0 + 0.5)/${AIR[1]}.0, z = (uNight*${AIR[2] - 1}.0 + 0.5)/${AIR[2]}.0;
  return textureLod(uAir, vec3((away*${AIR[0] - 3}.0 + 0.5)/${AIR[0]}.0, y, z), 0.0).rgb
       + textureLod(uAir, vec3(${((AIR[0] - 1) / AIR[0]).toFixed(5)}, y, z), 0.0).rgb * (hg(s, 0.76)*0.14 + hg(s, 0.965)*0.004 + hg(s, 0.995)*0.003) * mix(vec3(0.95,0.62,0.30), vec3(1.0), smoothstep(0.14, 0.34, uSunSky.y)); // near the ground even the glare turns to gold
}
vec2 around(vec3 d, float up, float turn){ return vec2(atan(d.z, d.x)/6.2831853 + turn, up); }
// heaps of cloud: x how lit, y how much they hide, z how thin the rim is here. They slide round the zenith; finer noise frays their edges and makes them boil
vec3 heaps(vec3 d, float up){
  vec4 t = textureLod(uClouds, around(d, up, CLOUDS_AT + uTime*0.00022), 0.0); t.b = 1.0;
  // after sunset only those far off stay
  t.a *= 1.0 - smoothstep(0.55, 0.9, uNight)*smoothstep(0.10, 0.30, d.y);
#ifndef MIRROR
  if (t.a > 0.003) {
    // it moves the soft rim in and out, never so far out that a puff tears loose
    float n = n31(d*42.0 + vec3(uTime*0.010, 0.0, 0.0))*0.5 + n31(d*130.0 - vec3(0.0, uTime*0.016, uTime*0.02))*0.32 + n31(d*370.0 + vec3(uTime*0.03, 0.0, uTime*0.02))*0.18 - 0.5;
    t.a = clamp(t.a + n*(1.0 - t.a)*smoothstep(0.04, 0.4, t.a)*0.6, 0.0, 1.0);
    t.r += n*0.22;
    t.b = smoothstep(-0.15, 0.3, n)*2.0;
  }
#endif
  return vec3(clamp(t.r, 0.0, 1.0), t.a, t.b);
}
// the galaxy: its plane, its heart, and the strip of sky along it
vec3 galaxy(vec3 d){
  const vec3 pole = vec3(0.78839, -0.56722, -0.23811), heart = vec3(0.51020, 0.38666, 0.76824), along = vec3(-0.34369, -0.72716, 0.59424);
  vec2 q = vec2(atan(dot(d,along), dot(d,heart)), asin(clamp(dot(d,pole), -1.0, 1.0)))*57.29578/1.15;
  vec2 p = vec2((q.x + 70.0)/156.0, 0.5 + q.y/50.0);
  vec3 c = textureLod(uMilky, p, 0.0).rgb;
  return c*c*(p.x < 0.0 || p.x > 1.0 ? 0.55 : 1.0); // past its ends the strip runs back, fainter: nobody photographed that side
}
vec3 nightSky(vec3 d){
  float up = max(d.y, 0.0), m = dot(d, uMoon);
  vec3 c = galaxy(d)*0.09*smoothstep(0.02, 0.35, d.y)*(1.0 - 0.75*exp((m - 1.0)*14.0)); // moonlight drowns it
  // the disc, its north leaning a little. Its unlit side shows what lies behind: earthshine is lost in the sky's glow at this phase
  vec3 e = normalize(cross(uMoon, vec3(0.21,1.0,0.0)));
  vec2 p = vec2(dot(d,e), dot(d,cross(e,uMoon)))/MOON_R; float r = length(p), face = 0.0;
#ifdef MIRROR
  // ripples break it up, so a blurred face will do, lit as the sky's is
  if (m > 0.0 && r < 1.1) {
    vec3 f = pow(textureLod(uMoonMap, p*0.487 + 0.5, 5.0).rgb, vec3(2.2)); float k = smoothstep(1.1, 0.9, r);
    face = k*smoothstep(0.0, 0.12, dot(f, vec3(0.3,0.59,0.11))*1.5); c = mix(c, f*1.5, face);
  }
#else
  float w = clamp(fwidth(r), 0.002, 0.5);
  if (m > 0.0 && r < 1.5) {
    // moon.webp's last 2.5% of radius is the rim colour run outward, so the limb is cut where the face ends
    vec3 f = pow(textureLod(uMoonMap, p*0.487 + 0.5, log2(max(w*499.0, 1.0))).rgb, vec3(2.2)); float k = smoothstep(1.0 + w*0.5, 1.0 - w, r);
    face = k*smoothstep(0.0, 0.12, dot(f, vec3(0.3,0.59,0.11))*1.5); c = mix(c, f*1.5, face);
  }
#endif
  // the air in front glows faintly, and round the moon in its light, which comes from the lit part: measured from its middle the glow keeps falling across the dark side, so no disc or rim of it shows; the lit face outshines it
  float q = max(length(d - normalize(uMoon - (e*0.232 + cross(e,uMoon)*0.092)*MOON_R)), 0.75*MOON_R), ml = 1.0 - 0.5*q*q;
  return c + mix(vec3(0.0155,0.026,0.052), vec3(0.0020,0.0040,0.0125), pow(up, 0.42)) + vec3(0.30,0.36,0.50)*(hg(ml, 0.985)*0.00012 + hg(ml, 0.90)*0.0011)*(1.0 - face);
}
// now and then something burns up overhead
vec3 meteor(vec3 d){
  float k = floor(uTime/5.0), t = fract(uTime/5.0)*5.0, r = h31(vec3(k, 3.0, 7.0));
  if (r < 0.85 || t > 1.1) return vec3(0.0);
  float az = h31(vec3(k, 1.0, 2.0))*3.6 - 3.4, el = 0.35 + 0.5*h31(vec3(k, 5.0, 1.0));
  vec3 a = vec3(cos(az)*cos(el), sin(el), sin(az)*cos(el)), side = normalize(cross(a, vec3(0.0,1.0,0.0)));
  vec3 go = normalize(side*(h31(vec3(k, 2.0, 8.0)) > 0.5 ? 1.0 : -1.0) - cross(side, a)*(0.5 + 0.5*h31(vec3(k, 9.0, 4.0))));
  vec3 head = normalize(a + go*t*0.55), o = d - head;
  float along = dot(o, -go), off = length(o + go*along);
  float tail = exp(-max(along, 0.0)*7.0) * smoothstep(-0.0012, 0.0006, along) * smoothstep(0.0017, 0.0, off*(1.0 + along*2.0)) + 1.2*exp(-dot(o,o)*3.0e5);
  return vec3(0.85,0.93,1.0) * tail * 2.4 * smoothstep(0.0, 0.12, t) * smoothstep(1.1, 0.5, t) * step(0.5, dot(d, a));
}
vec3 skyColor(vec3 d){
  float up = asin(clamp(d.y, 0.0, 1.0))*0.6366198, s = dot(d, uSunSky), sp = max(s, 0.0);
  vec3 a = air(d, up, s), c = a;
  float night = smoothstep(0.66, 1.0, uNight);
  if (night > 0.0) {
    c += nightSky(d)*night;
#ifndef MIRROR
    c += meteor(d)*night;
#endif
  }
  // the sun itself goes from white to ember as it sinks
  float low = smoothstep(0.36, 0.14, uSunSky.y);
  c += mix(vec3(1.0,0.95,0.86)*55.0, vec3(1.0,0.42,0.10)*26.0, low) * smoothstep(0.0086, 0.0068 - 0.001*low, length(d - uSunSky)/(1.0 + 0.5*low)) * step(-0.02, uSunSky.y);
  // the high sheet lights up from below around sunset
  float eve = smoothstep(0.10, 0.48, uNight)*(1.0 - smoothstep(0.62, 0.90, uNight));
  float v = (textureLod(uHigh, around(d, up, HIGH_AT + uTime*0.00010), 0.0).r*2.0 - 1.0)*smoothstep(0.02, 0.14, d.y);
  vec3 glow = uCloud*(0.16 + 0.95*sp*sp*sp);
  c = mix(c, c*0.55 + uShade*0.35, max(-v, 0.0)*(0.25 + 0.6*eve)) + glow*max(v, 0.0)*(0.10 + 0.75*eve);
  vec3 t = heaps(d, up);
  if (t.y > 0.002) {
    vec3 h = uShade*pow(uCloud/uShade, vec3(t.x)) + uCloud*(1.0 - t.y)*t.z*(pow(sp, 10.0)*0.9 + pow(sp, 90.0)*4.0); // where the rim is thin it lights up round the sun
    c = mix(c, mix(h, a, exp(-max(d.y, 0.0)*11.0)*0.75), t.y);
  }
  return min(c, vec3(uSkyMax));
}
`;

/** which way the cloud photos are turned */
export const withSky = (glsl: string) => glsl.replaceAll("CLOUDS_AT", "0.035").replaceAll("HIGH_AT", "-0.041").replaceAll("MOON_R", "0.0245");

const prep = (t: Texture, wrapS: Wrapping) => {
  t.colorSpace = NoColorSpace;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  t.wrapS = wrapS;
  return t;
};
const unpack = (bin: ArrayBuffer) => {
  const t = new Data3DTexture(new Uint16Array(bin), ...AIR);
  t.type = HalfFloatType;
  t.minFilter = t.magFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
};
export const useSkyUniforms = () => {
  const bin = useLoader(FileLoader, file("sky_air.bin"), (l) => l.setResponseType("arraybuffer")) as ArrayBuffer;
  const [clouds, high, milky, moon] = useTexture([file("sky_clouds.webp"), file("sky_high.webp"), file("sky_milky.webp"), file("moon.webp")]);
  return useMemo(
    () => ({
      uAir: { value: unpack(bin) },
      uClouds: { value: prep(clouds, RepeatWrapping) },
      uHigh: { value: prep(high, RepeatWrapping) },
      uMilky: { value: prep(milky, MirroredRepeatWrapping) },
      uMoonMap: { value: moon },
      uNight: U.uNight,
      uTime: U.uTime,
      uSunSky: U.uSunSky,
      uMoon: U.uMoon,
      uCloud: U.uCloud,
      uShade: U.uShade,
      uSkyMax: U.uSkyMax,
    }),
    [bin, clouds, high, milky, moon],
  );
};
