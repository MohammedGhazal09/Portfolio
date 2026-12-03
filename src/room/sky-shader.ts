import { useTexture } from "@react-three/drei";
import { useMemo } from "react";
import { LinearFilter, NoColorSpace, RepeatWrapping, type Texture } from "three";
import { SUN, U } from "./world";

/** Sky radiance for any direction. Shared by the dome and the pool. */
export const SKY_GLSL = /* glsl */ `
uniform sampler2D uSkyDay, uSkyDusk;
uniform float uNight, uTime, uSkyMax;
uniform vec3 uSun, uMoon;
float h31(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float n31(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
vec3 dec(vec3 c){ c = pow(c, vec3(2.2)); return c / max(vec3(0.02), 1.0 - c); }
vec2 eq(vec3 d, float rot){
  float u = fract(atan(d.z, d.x) / 6.2831853 + rot);
  return vec2(u, clamp((asin(clamp(d.y,-1.0,1.0)) / 1.5707963 + 0.06) / 1.06, 0.0, 1.0));
}
vec3 nightSky(vec3 d){
  float up = max(d.y, 0.0);
  vec3 c = mix(vec3(0.0155,0.026,0.052), vec3(0.0020,0.0040,0.0125), pow(up, 0.42));
  // milky way band
  vec3 ax = normalize(vec3(0.745, -0.536, -0.225));
  float b = dot(d, ax);
  vec3 w = d + 0.22*vec3(n31(d*3.0+9.0), n31(d*3.0+31.0), n31(d*3.0+57.0));
  float f = n31(w*4.0)*0.42 + n31(w*9.0)*0.26 + n31(w*19.0)*0.17 + n31(w*41.0)*0.10 + n31(w*83.0)*0.05;
  float rift = smoothstep(0.42, 0.62, n31(w*6.0+3.0)*0.6 + n31(w*15.0)*0.4) * exp(-b*b*180.0);
  float band = exp(-b*b*14.0);
  c += band * (f*f*vec3(0.026,0.030,0.050) + pow(f,4.0)*vec3(0.30,0.23,0.26)) * (1.0 - 0.85*rift) * smoothstep(-0.02,0.25,d.y);
  // stars, four scales
  for (int i=0;i<4;i++){
    float s = 90.0 + 85.0*float(i);
    vec3 q = d*s, id = floor(q);
    float r = h31(id + float(i)*17.0);
    vec3 o = vec3(h31(id+3.1),h31(id+5.7),h31(id+9.2))*0.6+0.2;
    float dd = length(fract(q)-o);
    float tw = 0.75 + 0.25*sin(uTime*(1.0+3.0*r)+r*60.0);
    float st = smoothstep(0.16, 0.0, dd) * step(0.93 - band*0.07, r) * pow(fract(r*91.7), 3.0) * tw;
    c += st * mix(vec3(0.7,0.82,1.0), vec3(1.0,0.85,0.65), fract(r*37.0)) * (3.6 - 0.7*float(i)) * smoothstep(0.0, 0.2, d.y);
  }
  float m = dot(d, uMoon);
  float disc = smoothstep(0.99962, 0.99972, m);
  vec3 mq = (d - uMoon*m)*38.0;
  c += disc * vec3(2.0,1.95,1.8) * (0.72 + 0.4*n31(mq*2.4+4.0)) + vec3(0.30,0.36,0.5)*(pow(max(m,0.0),900.0)*0.35 + pow(max(m,0.0),60.0)*0.05);
  return c;
}
vec3 skyColor(vec3 d){
  float wd = 1.0 - smoothstep(0.0,0.5,uNight), wn = smoothstep(0.45,1.0,uNight), wk = max(0.0,1.0-wd-wn);
  vec3 c = vec3(0.0);
  float s = max(dot(d,uSun),0.0);
  if (wd > 0.001) {
    vec3 day = dec(texture2D(uSkyDay, eq(d, ROT_DAY)).rgb) * vec3(1.06,1.0,0.94) * 1.55;
    day += vec3(1.0,0.72,0.42) * (pow(s,10.0)*0.55 + pow(s,180.0)*2.2 + smoothstep(0.99955,0.9998,s)*60.0);
    day = mix(vec3(dot(day, vec3(0.2126,0.7152,0.0722))), day, 1.22);
    day = mix(day, vec3(1.0,0.95,0.88)*1.2, (1.0-smoothstep(0.0,0.16,d.y))*0.5);
    c += day*wd;
  }
  if (wk > 0.001) {
    vec3 ds = dec(texture2D(uSkyDusk, eq(d, ROT_DUSK)).rgb) * vec3(1.0,0.76,0.84) * 0.40;
    vec3 low = normalize(vec3(uSun.x, 0.06, uSun.z));
    float l = max(dot(d,low),0.0);
    ds += vec3(1.0,0.36,0.10)*(pow(l,5.0)*0.62 + pow(l,50.0)*1.8 + smoothstep(0.9993,0.9996,l)*14.0);
    c += ds*wk;
  }
  if (wn > 0.001) c += nightSky(d)*wn;
  return min(c, vec3(uSkyMax));
}
`;

// u of each HDRI's sun, rotated onto SUN's azimuth. See art/light.py.
const az = Math.atan2(SUN.z, SUN.x) / (2 * Math.PI);
const rot = (uSun: number) => (((uSun - az) % 1) + 1) % 1;
export const withSky = (glsl: string) =>
  glsl.replaceAll("ROT_DAY", rot(0.595).toFixed(5)).replaceAll("ROT_DUSK", rot(0.6047).toFixed(5));

const prep = (t: Texture) => {
  t.colorSpace = NoColorSpace;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  t.wrapS = RepeatWrapping;
  return t;
};
export const useSkyUniforms = () => {
  const [day, dusk] = useTexture(["/room/sky_day.webp", "/room/sky_dusk.webp"]);
  return useMemo(
    () => ({
      uSkyDay: { value: prep(day) },
      uSkyDusk: { value: prep(dusk) },
      uNight: U.uNight,
      uTime: U.uTime,
      uSun: U.uSun,
      uMoon: U.uMoon,
      uSkyMax: U.uSkyMax,
    }),
    [day, dusk],
  );
};
