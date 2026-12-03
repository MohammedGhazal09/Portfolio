import { useTexture } from "@react-three/drei";
import { useMemo } from "react";
import { LinearFilter, NoColorSpace, RepeatWrapping, type Texture } from "three";
import { file } from "./files";
import { SUN, U } from "./world";

/** Sky radiance for any direction. Shared by the dome and the pool, where MIRROR leaves out what ripples hide (it quarters the compile time). */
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
// seas, craters and the bright rays thrown out of the biggest ones
float moonFace(vec3 s){
  float f = n31(s*1.8+4.0)*0.6 + n31(s*4.1+9.0)*0.28 + n31(s*9.5)*0.14;
  float a = mix(1.0, 0.46, smoothstep(0.47, 0.60, f)) * (0.84 + 0.30*n31(s*16.0)) ;
  for (int i = 0; i < 26; i++) {
    float k = float(i);
    vec3 c = normalize(vec3(h31(vec3(k,1.0,5.0)), h31(vec3(k,7.0,2.0)), h31(vec3(k,3.0,8.0))) - 0.5);
    c *= sign(dot(c, uMoon));
    float r = 0.022 + 0.13*pow(h31(vec3(k,2.0,9.0)), 3.5), e = length(s - c)/r;
    a *= 1.0 - 0.28*smoothstep(1.0, 0.55, e);
    a += 0.34*exp(-pow((e - 1.0)*4.5, 2.0));
    vec3 w = (s - c)/max(length(s - c), 1e-4);
    a += 0.15*step(0.075, r)*smoothstep(7.0, 1.0, e)*smoothstep(0.55, 0.75, n31(w*7.0 + k));
  }
  return a;
}
vec3 nightSky(vec3 d){
  float up = max(d.y, 0.0);
  vec3 c = mix(vec3(0.0155,0.026,0.052), vec3(0.0020,0.0040,0.0125), pow(up, 0.42));
  // milky way band
  vec3 ax = normalize(vec3(0.745, -0.536, -0.225));
  float b = dot(d, ax);
#ifdef MIRROR
  float f = n31(d*4.0)*0.6 + n31(d*9.0)*0.4, rift = smoothstep(0.42, 0.62, n31(d*6.0+3.0)) * exp(-b*b*180.0);
#else
  vec3 w = d + 0.22*vec3(n31(d*3.0+9.0), n31(d*3.0+31.0), n31(d*3.0+57.0));
  float f = n31(w*4.0)*0.42 + n31(w*9.0)*0.26 + n31(w*19.0)*0.17 + n31(w*41.0)*0.10 + n31(w*83.0)*0.05;
  float rift = smoothstep(0.42, 0.62, n31(w*6.0+3.0)*0.6 + n31(w*15.0)*0.4) * exp(-b*b*180.0);
#endif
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
#ifdef MIRROR
  c += disc * vec3(1.02,1.0,0.94) * 0.8;
#else
  vec3 mq = (d - uMoon*m)*38.0;
  if (disc > 0.0) c += disc * vec3(1.02,1.0,0.94) * moonFace(normalize(mq + uMoon*sqrt(max(0.02, 1.0 - dot(mq,mq)))));
#endif
  c += vec3(0.30,0.36,0.5)*(pow(max(m,0.0),900.0)*0.35 + pow(max(m,0.0),60.0)*0.05);
  return c;
}
// clouds drift: two copies of the sky slide the same way out of step, and each fades out before it jumps back
vec3 drift(sampler2D t, vec2 q){
  float a = fract(uTime/70.0), b = fract(a + 0.5), w = abs(a*2.0 - 1.0);
  return mix(dec(textureLod(t, q + vec2((a - 0.5)*0.022, 0.0), 0.0).rgb), dec(textureLod(t, q + vec2((b - 0.5)*0.022, 0.0), 0.0).rgb), w);
}
// now and then something burns up overhead
vec3 meteor(vec3 d){
  float k = floor(uTime/5.0), t = fract(uTime/5.0)*5.0, r = h31(vec3(k, 3.0, 7.0));
  if (r < 0.45 || t > 1.1) return vec3(0.0);
  float az = h31(vec3(k, 1.0, 2.0))*3.6 - 3.4, el = 0.35 + 0.5*h31(vec3(k, 5.0, 1.0));
  vec3 a = vec3(cos(az)*cos(el), sin(el), sin(az)*cos(el)), side = normalize(cross(a, vec3(0.0,1.0,0.0)));
  vec3 go = normalize(side*(r > 0.72 ? 1.0 : -1.0) - cross(side, a)*(0.5 + 0.5*h31(vec3(k, 9.0, 4.0))));
  vec3 head = normalize(a + go*t*0.55);
  float along = dot(d - head, -go), off = length(d - head + go*along);
  float tail = exp(-max(along, 0.0)*11.0) * smoothstep(-0.004, 0.0, along) * smoothstep(0.0045, 0.0, off*(1.0 + along*3.0));
  return vec3(0.85,0.93,1.0) * tail * 3.2 * smoothstep(0.0, 0.12, t) * smoothstep(1.1, 0.5, t) * step(0.5, dot(d, a));
}
vec3 skyColor(vec3 d){
  float wd = 1.0 - smoothstep(0.0,0.5,uNight), wn = smoothstep(0.45,1.0,uNight), wk = max(0.0,1.0-wd-wn);
  vec3 c = vec3(0.0);
  float s = max(dot(d,uSun),0.0);
  if (wd > 0.001) {
    vec3 day = drift(uSkyDay, eq(d, ROT_DAY)) * vec3(1.06,1.0,0.94) * 1.55;
    day += vec3(1.0,0.72,0.42) * (pow(s,10.0)*0.55 + pow(s,180.0)*2.2 + smoothstep(0.99955,0.9998,s)*60.0);
    day = mix(vec3(dot(day, vec3(0.2126,0.7152,0.0722))), day, 1.22);
    day = mix(day, vec3(1.0,0.95,0.88)*1.2, (1.0-smoothstep(0.0,0.16,d.y))*0.5);
    c += day*wd;
  }
  if (wk > 0.001) {
    vec3 ds = drift(uSkyDusk, eq(d, ROT_DUSK)) * vec3(1.0,0.76,0.84) * 0.40;
    vec3 low = normalize(vec3(uSun.x, 0.06, uSun.z));
    float l = max(dot(d,low),0.0);
    ds += vec3(1.0,0.36,0.10)*(pow(l,5.0)*0.62 + pow(l,50.0)*1.8 + smoothstep(0.9993,0.9996,l)*14.0);
    c += ds*wk;
  }
  if (wn > 0.001) c += (nightSky(d) + meteor(d))*wn;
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
  const [day, dusk] = useTexture([file("sky_day.webp"), file("sky_dusk.webp")]);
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
