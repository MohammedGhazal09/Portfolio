import { useGLTF, useTexture } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  PlaneGeometry,
  RepeatWrapping,
  ShaderMaterial,
  SRGBColorSpace,
} from "three";
import { bake } from "./baked";
import type { Quality } from "./quality";
import { TERRAIN_GLSL, terrain, U } from "./world";

const rand = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const OUTDOOR_GLSL = /* glsl */ `
uniform float uTime, uNight, uLamp, uSkyMax;
uniform vec3 uSunCol, uAmb, uFog, uFogSun, uSun, uMoon, uCam;
uniform sampler2D uGroundDay, uGroundNight;
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float n21(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
vec3 aerial(vec3 col, vec3 wp){
  vec3 v = wp - uCam; float d = length(v); v /= d;
  float f = 1.0 - exp(-max(d-18.0,0.0)*0.0026);
  float s = pow(max(dot(v,uSun),0.0), 5.0);
  return mix(col, uFog*0.9 + uFogSun*s*0.8, f*0.92);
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
  // spots under the jacaranda
  vec2 ta = p - vec2(-10.9,-28.2), tb = p - vec2(-6.9,-28.6);
  glow += vec3(1.0,0.66,0.36) * uLamp * 0.55 * (exp(-dot(ta,ta)*0.16) + exp(-dot(tb,tb)*0.16));
  glow *= step(10.0, uSkyMax); // lit grass would stain the floor in the reflection probe
  float cl = n21(p*0.011 + vec2(uTime*0.018, uTime*0.009));
  sun *= mix(1.0, smoothstep(0.28, 0.5, cl)*0.75+0.25, (1.0-uNight)*smoothstep(10.0, 40.0, length(p)));
  return vec4(sun, glow);
}
`;

const useOutdoor = () => {
  const [gd, gn] = useTexture(["/room/ground_day.webp", "/room/ground_night.webp"]);
  return useMemo(() => {
    for (const t of [gd, gn]) {
      t.colorSpace = NoColorSpace;
      t.flipY = true;
      t.needsUpdate = true;
    }
    return {
      uTime: U.uTime,
      uNight: U.uNight,
      uLamp: U.uLamp,
      uSkyMax: U.uSkyMax,
      uSunCol: U.uSunCol,
      uAmb: U.uAmb,
      uFog: U.uFog,
      uFogSun: U.uFogSun,
      uSun: U.uSun,
      uMoon: U.uMoon,
      uCam: U.uCam,
      uGroundDay: { value: gd },
      uGroundNight: { value: gn },
    };
  }, [gd, gn]);
};
type Outdoor = ReturnType<typeof useOutdoor>;

/** Albedo of the meadow seen as a whole. Ground, far tufts and near tips all agree on it, so layers melt into each other. */
const MEADOW_GLSL = /* glsl */ `
vec3 meadowColor(vec2 p){
  float big = n21(p*0.021+5.0), mid = n21(p*0.13), dry = smoothstep(0.50,0.82,n21(p*0.033+7.0));
  vec3 c = mix(vec3(0.085,0.185,0.022), vec3(0.180,0.275,0.038), big) * (0.78+0.44*mid);
  return mix(c, vec3(0.34,0.31,0.105), dry*0.42);
}
`;

/* ------------------------------------------------------------------ terrain */
const Terrain = ({ outdoor }: { outdoor: Outdoor }) => {
  const tex = useTexture("/room/grass.webp");
  const [geo, mat] = useMemo(() => {
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 8;
    const g = new PlaneGeometry(2, 2, 220, 220);
    const p = g.attributes.position as BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i);
      const v = p.getY(i);
      // dense near the house, kilometre-wide at the rim
      const x = Math.sign(u) * Math.pow(Math.abs(u), 2.6) * 760;
      const z = Math.sign(v) * Math.pow(Math.abs(v), 2.6) * 760 - 14;
      p.setXYZ(i, x, terrain(x, z), z);
    }
    g.computeVertexNormals();
    // plane was authored in XY; make sure faces point up
    const n = g.attributes.normal as BufferAttribute;
    for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uTex: { value: tex } },
      side: DoubleSide,
      vertexShader: `varying vec3 vP, vN; void main(){ vP = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}${MEADOW_GLSL}
      uniform sampler2D uTex; varying vec3 vP, vN;
      void main(){
        // hole under the house and terrace
        vec2 h = abs(vP.xz - vec2(0.0,-2.1)) - vec2(6.5, 6.0);
        if (max(h.x,h.y) < 0.0) discard;
        vec3 n = normalize(vN);
        vec3 t = texture2D(uTex, vP.xz*0.32).rgb;
        float l = dot(t, vec3(0.33));
        float d = length(vP.xz - uCam.xz);
        vec3 soil = mix(vec3(l), t, 0.6)*vec3(0.34,0.33,0.24);
        vec3 grassC = meadowColor(vP.xz);
        grassC *= mix(0.22+0.5*l, 1.0, smoothstep(14.0,70.0,d));
        float g = growMask(vP.xz);
        vec3 alb = mix(soil, grassC, smoothstep(0.1,0.8,g));
        // jacaranda petals on the ground
        float pr = length(vP.xz - vec2(-8.0,-28.6));
        float petals = step(0.80 + 0.17*smoothstep(1.0,9.0,pr), h21(floor(vP.xz*26.0))) * smoothstep(10.0,5.0,pr);
        alb = mix(alb, vec3(0.30,0.19,0.50), petals*0.8);
        vec4 gl = groundLight(vP.xz);
        float nl = max(dot(n, uSun), 0.0)*0.75+0.12;
        vec3 v = normalize(uCam - vP);
        float back = pow(max(dot(-v, uSun), 0.0), 3.0) * 0.6;
        vec3 col = alb * (uAmb*(0.55+0.45*n.y) + uSunCol*gl.x*(nl + back) + gl.yzw*2.2);
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor, tex]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
};

/* -------------------------------------------------------------------- grass */
const bladeGeometry = (seg: number, tuft: number) => {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let b = 0; b < tuft; b++) {
    const base = pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const w = 0.5 * (1 - t * t * 0.92);
      // x: side, y: height, z packs blade id; offsets go in uv2
      if (i < seg) pos.push(-w, t, b, w, t, b);
      else pos.push(0, 1, b);
    }
    for (let i = 0; i < seg - 1; i++) {
      const k = base + i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    const k = base + (seg - 1) * 2;
    idx.push(k, k + 1, k + 2);
  }
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  return g;
};

type LayerProps = {
  outdoor: Outdoor;
  count: number;
  size: number; // wrap tile in metres
  seg: number;
  tuft: number;
  height: number;
  width: number;
  inner: number; // layer fades in beyond this distance
  seed: number;
};
const GrassLayer = ({ outdoor, count, size, seg, tuft, height, width, inner, seed }: LayerProps) => {
  const [geo, mat] = useMemo(() => {
    const g = bladeGeometry(seg, tuft);
    const r = rand(seed);
    const a = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) a.set([r() * size, r() * size, r(), r()], i * 4);
    g.setAttribute("aI", new InstancedBufferAttribute(a, 4));
    g.instanceCount = count;
    const m = new ShaderMaterial({
      uniforms: { ...outdoor },
      side: DoubleSide,
      vertexShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}${MEADOW_GLSL}
      attribute vec4 aI;
      varying vec3 vP, vN, vTip; varying float vT, vR; varying vec4 vGL;
      void main(){
        vec2 c = uCam.xz;
        // blades live on a world-fixed wrap-around tile that sits mostly in front of the camera
        vec2 look = -vec2(viewMatrix[0][2], viewMatrix[2][2]);
        vec2 cc = c + look / max(length(look), 0.2) * ${(size * 0.36).toFixed(2)};
        vec2 p = mod(aI.xy - cc, ${size.toFixed(1)}) - ${(size / 2).toFixed(1)} + cc;
        vec2 e2 = abs(p - cc);
        float r = aI.z, r2 = aI.w;
        float ang = r*6.2831 + position.z*2.4;
        ${tuft > 1 ? `p += vec2(cos(ang*1.7), sin(ang*1.7)) * ${(width * 5).toFixed(3)} * (0.3+fract(r2*13.0+position.z*0.37));` : ""}
        float d = length(p - c);
        float edge = (1.0 - smoothstep(${(size * 0.42).toFixed(2)}, ${(size * 0.5).toFixed(2)}, max(e2.x, e2.y))) * (1.0 - smoothstep(${(size * 0.62).toFixed(2)}, ${(size * 0.8).toFixed(2)}, d));
        ${inner > 0 ? `edge *= smoothstep(${(inner * 0.55).toFixed(2)}, ${inner.toFixed(2)}, d);` : ""}
        float grow = growMask(p) * edge;
        float clump = n21(p*0.55), patchy = n21(p*0.07+3.0);
        float h = ${height.toFixed(3)} * (0.55+0.75*r2) * (0.6+0.75*clump) * (0.75+0.5*patchy) * grow;
        if (h < 0.01) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
        float t = position.y;
        // wind: slow rolling gusts plus flutter
        vec2 wd = normalize(vec2(0.86, 0.5));
        float gust = n21(p*0.06 - wd*uTime*0.85); gust = smoothstep(0.25, 0.95, gust);
        float fl = sin(uTime*(2.2+1.8*r) + r*40.0 + dot(p,wd)*1.2) * 0.12;
        float bend = (0.16 + 0.5*r2*0.5 + gust*0.62 + fl*(0.4+gust)) ;
        vec2 dir = normalize(mix(vec2(cos(ang),sin(ang)), wd, 0.25+0.55*gust));
        float cv = t*t;
        vec3 q;
        vec2 side = vec2(-sin(ang), cos(ang));
        float w = ${width.toFixed(4)} * (0.7+0.6*r) * mix(1.0, 1.0 + d*0.03, ${inner > 0 ? "1.0" : "0.0"});
        q.xz = p + side*position.x*w + dir*bend*cv*h;
        q.y = terrainH(p) + h*t*(1.0 - 0.22*bend*cv) - 0.02;
        vP = q; vT = t; vR = r;
        vTip = meadowColor(p) * mix(vec3(1.15), vec3(1.65,1.45,1.35), r) + vec3(0.16,0.12,0.04)*step(0.90, r2)*(1.0-smoothstep(10.0,40.0,d));
        vTip *= 1.0 + gust*0.22;
        vec3 nf = normalize(vec3(cos(ang), 0.35, sin(ang)));
        vN = normalize(mix(nf + vec3(side.x,0.0,side.y)*position.x*0.9, vec3(0.0,1.0,0.0), 0.35));
        vGL = groundLight(p); vR = r;
        gl_Position = projectionMatrix * viewMatrix * vec4(q,1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL}
      varying vec3 vP, vN, vTip; varying float vT, vR; varying vec4 vGL;
      void main(){
        float t = clamp(vT, 0.0, 1.0);
        float d = length(uCam - vP), far = smoothstep(12.0, 70.0, d);
        // from far away a tuft must read as meadow, not as a dot with a dark root
        vec3 alb = mix(vTip*mix(vec3(0.20,0.26,0.22), vec3(0.70,0.74,0.66), far), vTip*mix(1.0,0.82,far), pow(t, 0.8));
        vec3 v = normalize(uCam - vP), n = normalize(vN);
        if (dot(n,v) < 0.0) n = -n;
        float nl = max(dot(n,uSun)*0.6+0.4, 0.0);
        float trans = pow(max(dot(-v, uSun),0.0), 2.2) * t * 1.75 + max(dot(-n,uSun),0.0)*0.55*t;
        float ao = mix(mix(0.22, 0.7, far), 1.0, t);
        vec3 col = alb * (uAmb*ao*0.8 + uSunCol*vGL.x*ao*(nl*0.6 + trans*vec3(1.2,1.1,0.5)) + vGL.yzw*2.4*ao);
        vec3 hv = normalize(uSun + v);
        col += uSunCol*vGL.x*pow(max(dot(n,hv),0.0), 24.0)*0.04*t*exp(-d*0.03);
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor, count, size, seg, tuft, height, width, inner, seed]);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
};

/* ------------------------------------------------------------------ flowers */
const Flowers = ({ outdoor, count }: { outdoor: Outdoor; count: number }) => {
  const [geo, mat] = useMemo(() => {
    const pos: number[] = [];
    const idx: number[] = [];
    const col: number[] = []; // x: 0 stem, 1 petal, 2 centre
    const quad = (a: number[], b: number[], c: number[], d: number[], k: number) => {
      const s = pos.length / 3;
      pos.push(...a, ...b, ...c, ...d);
      col.push(k, k, k, k);
      idx.push(s, s + 1, s + 2, s, s + 2, s + 3);
    };
    quad([-0.006, 0, 0], [0.006, 0, 0], [0.004, 1, 0], [-0.004, 1, 0], 0);
    quad([0, 0, -0.006], [0, 0, 0.006], [0, 1, 0.004], [0, 1, -0.004], 0);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const b = a + 0.36;
      const c = a - 0.36;
      quad([0, 1, 0], [Math.cos(b) * 0.026, 1.012, Math.sin(b) * 0.026], [Math.cos(a) * 0.046, 1.02, Math.sin(a) * 0.046], [Math.cos(c) * 0.026, 1.012, Math.sin(c) * 0.026], 1);
    }
    const s = pos.length / 3;
    pos.push(0, 1.022, 0);
    col.push(2);
    for (let i = 0; i <= 8; i++) {
      pos.push(Math.cos((i / 8) * 6.2832) * 0.012, 1.014, Math.sin((i / 8) * 6.2832) * 0.012);
      col.push(2);
      if (i < 8) idx.push(s, s + 1 + i, s + 2 + i);
    }
    const g = new InstancedBufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("aK", new BufferAttribute(new Float32Array(col), 1));
    g.setIndex(idx);
    const r = rand(77);
    const a = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) a.set([r() * 56, r() * 56, r(), r()], i * 4);
    g.setAttribute("aI", new InstancedBufferAttribute(a, 4));
    g.instanceCount = count;
    const m = new ShaderMaterial({
      uniforms: { ...outdoor },
      side: DoubleSide,
      vertexShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}
      attribute vec4 aI; attribute float aK;
      varying vec3 vP, vC; varying vec4 vGL; varying float vK;
      void main(){
        vec2 c = uCam.xz;
        vec2 look = -vec2(viewMatrix[0][2], viewMatrix[2][2]);
        vec2 cc = c + look / max(length(look), 0.2) * 20.0;
        vec2 p = mod(aI.xy - cc, 56.0) - 28.0 + cc;
        float d = length(p-c);
        vec2 e2 = abs(p - cc);
        float clus = smoothstep(0.40, 0.70, n21(p*0.12+11.0));
        float on = step(aI.z, clus*0.95+0.03) * (1.0 - smoothstep(24.0,28.0,max(e2.x,e2.y))) * (1.0 - smoothstep(34.0,44.0,d)) * step(0.55, growMask(p));
        if (on < 0.02) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
        float h = (0.27+0.24*aI.w);
        vec2 wd = normalize(vec2(0.86, 0.5));
        float gust = smoothstep(0.25,0.95,n21(p*0.06 - wd*uTime*0.85));
        vec2 sw = wd*(0.05+0.16*gust) + 0.02*vec2(sin(uTime*2.6+aI.z*50.0), cos(uTime*2.1+aI.w*50.0));
        float sc = (0.5+0.5*fract(aI.w*7.0)) * (1.0 + d*0.022);
        float t = min(position.y,1.0);
        vec3 q = vec3(position.x*sc, position.y>0.5 ? h + (position.y-1.0)*sc : 0.0, position.z*sc);
        float ti = (fract(aI.z*19.0)-0.5)*0.9; // tilt the head
        if (aK > 0.5) { float yy=q.y-h; q.y = h + yy*cos(ti)+q.x*sin(ti); q.x = q.x*cos(ti)-yy*sin(ti); }
        q.xz += p + sw*t*t*on; q.y += terrainH(p);
        float k = n21(p*0.09+31.0)+ (aI.w-0.5)*0.22;
        vec3 petal = k<0.36 ? vec3(0.92,0.90,0.84) : k<0.52 ? vec3(0.46,0.24,0.80) : k<0.66 ? vec3(0.95,0.70,0.08) : vec3(0.86,0.20,0.14);
        vC = aK<0.5 ? vec3(0.06,0.13,0.02) : aK<1.5 ? petal : (k<0.36 ? vec3(0.95,0.62,0.05) : vec3(0.10,0.06,0.03));
        vP = q; vK = aK; vGL = groundLight(p);
        gl_Position = projectionMatrix * viewMatrix * vec4(q*1.0,1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL}
      varying vec3 vP, vC; varying vec4 vGL; varying float vK;
      void main(){
        vec3 v = normalize(uCam - vP);
        float tr = pow(max(dot(-v,uSun),0.0),2.0)*0.8*step(0.5,vK);
        vec3 col = vC * (uAmb*(0.75-0.4*uNight) + uSunCol*vGL.x*(0.42+tr*0.6) + vGL.yzw*2.2);
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor, count]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
};

/* ---------------------------------------------------------------- mountains */
const noise2 = (x: number, y: number) => {
  const h = (i: number, j: number) => {
    const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = x - i;
  const g = y - j;
  const u = f * f * (3 - 2 * f);
  const w = g * g * (3 - 2 * g);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - w) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * w;
};
const ridge = (x: number, z: number) => {
  let a = 1;
  let f = 0.0016;
  let s = 0;
  let w = 1;
  for (let o = 0; o < 6; o++) {
    const n = 1 - Math.abs(noise2(x * f + o * 17.3, z * f - o * 9.1) * 2 - 1);
    const r = n * n * w;
    s += r * a;
    w = Math.min(1, r * 1.8);
    a *= 0.5;
    f *= 2.07;
  }
  return s;
};
const Mountains = ({ outdoor }: { outdoor: Outdoor }) => {
  const [geo, mat] = useMemo(() => {
    const A = 720;
    const R = 72;
    const pos = new Float32Array((A + 1) * (R + 1) * 3);
    const idx: number[] = [];
    for (let i = 0; i <= A; i++) {
      const a = (i / A) * Math.PI * 2;
      for (let j = 0; j <= R; j++) {
        const u = j / R;
        const r = 640 + u * 2300;
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const rise = Math.min(1, u * 2.2) ** 1.6 * (1 - Math.max(0, u - 0.8) * 2);
        // tallest straight ahead of the house
        const front = 0.55 + 0.45 * Math.max(0, -Math.sin(a + 0.25));
        pos.set([x, -40 + rise * front * (ridge(x * 0.92 + 900, z * 0.92) * 360 + 30), z], (i * (R + 1) + j) * 3);
        if (i < A && j < R) {
          const k = i * (R + 1) + j;
          idx.push(k, k + 1, k + R + 1, k + 1, k + R + 2, k + R + 1);
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new ShaderMaterial({
      uniforms: { ...outdoor },
      side: DoubleSide,
      vertexShader: `varying vec3 vP, vN; void main(){ vP = position; vN = normal; gl_Position = projectionMatrix*viewMatrix*vec4(position,1.0); }`,
      fragmentShader: `${OUTDOOR_GLSL} varying vec3 vP, vN;
      void main(){
        vec3 n = normalize(vN); if (n.y < 0.0) n = -n;
        float nz = n21(vP.xz*0.02)*0.5 + n21(vP.xz*0.06)*0.3 + n21(vP.xz*0.17)*0.2;
        float steep = smoothstep(0.86, 0.62, n.y + (nz-0.5)*0.25);
        vec3 alb = mix(vec3(0.055,0.095,0.035), vec3(0.16,0.145,0.13), max(steep, smoothstep(110.0,220.0,vP.y+(nz-0.5)*120.0)));
        float snow = smoothstep(235.0, 300.0, vP.y + (nz-0.5)*130.0) * smoothstep(0.45,0.72,n.y+(nz-0.5)*0.3);
        alb = mix(alb, vec3(0.80,0.83,0.88), snow);
        float sh = max(dot(n,uSun), 0.0);
        vec3 col = alb*(uAmb*(0.5+0.5*n.y) + uSunCol*sh*0.85);
        vec3 v = vP - uCam; float d = length(v); v /= d;
        float s = pow(max(dot(v,uSun),0.0), 4.0);
        float f = 1.0 - exp(-d*0.00062*(0.35+0.65*exp(-max(vP.y,0.0)*0.004)));
        f = max(f, exp(-max(vP.y-5.0,0.0)*0.022)*0.95);
        gl_FragColor = vec4(mix(col, uFog*vec3(0.80,0.92,1.08) + uFogSun*s*0.65, f), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
};

/* ----------------------------------------------------------- distant trees */
const FarTrees = ({ outdoor, count }: { outdoor: Outdoor; count: number }) => {
  const atlas = useTexture("/room/trees.webp");
  const [geo, mat] = useMemo(() => {
    atlas.colorSpace = NoColorSpace;
    atlas.flipY = true;
    atlas.anisotropy = 4;
    const g = new InstancedBufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const r = rand(1234);
    const out: number[][] = [];
    let guard = 0;
    const groves = Array.from({ length: 26 }, () => {
      const a = -Math.PI * (r() * 1.16 - 0.08);
      const d = 75 + Math.pow(r(), 1.5) * 330;
      return [Math.cos(a) * d, Math.sin(a) * d - 14, 10 + r() * 26, r()];
    });
    while (out.length < count && guard++ < count * 30) {
      let x: number, z: number, kind: number;
      const gr = groves[Math.floor(r() * groves.length)];
      if (r() < 0.8) {
        const a = r() * 6.283;
        const q = Math.sqrt(r()) * gr[2];
        x = gr[0] + Math.cos(a) * q * 1.7;
        z = gr[1] + Math.sin(a) * q * 0.7;
        kind = r() < 0.7 ? (gr[3] < 0.55 ? 0 : gr[3] < 0.8 ? 1 : 2) : Math.floor(r() * 3);
      } else {
        const a = -Math.PI * (r() * 1.2 - 0.1);
        const d = 60 + r() * 380;
        x = Math.cos(a) * d;
        z = Math.sin(a) * d - 14;
        kind = r() < 0.1 ? 3 : Math.floor(r() * 3);
      }
      if (Math.hypot(x, z + 14) < 56) continue;
      const size = (kind === 3 ? 13 : kind === 0 ? 12 : 9) * (0.55 + Math.pow(r(), 1.6) * 1.05);
      out.push([x, terrain(x, z) - 0.35, z, size, kind, r()]);
    }
    out.sort((a, b) => Math.hypot(b[0], b[2]) - Math.hypot(a[0], a[2]));
    g.setAttribute("aP", new InstancedBufferAttribute(new Float32Array(out.flatMap((o) => o.slice(0, 4))), 4));
    g.setAttribute("aK", new InstancedBufferAttribute(new Float32Array(out.flatMap((o) => o.slice(4))), 2));
    g.instanceCount = out.length;
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uAtlas: { value: atlas } },
      side: DoubleSide,
      alphaToCoverage: true,
      vertexShader: `${OUTDOOR_GLSL}
      attribute vec4 aP; attribute vec2 aK; varying vec2 vUv; varying vec3 vP; varying float vR;
      void main(){
        vec2 f = normalize(uCam.xz - aP.xz); vec2 s = vec2(f.y, -f.x);
        vec3 q = vec3(aP.x, aP.y + position.y*aP.w, aP.z); q.xz += s*position.x*aP.w;
        q.x += sin(uTime*0.9 + aK.y*30.0 + position.y*2.0)*0.06*position.y;
        float u = position.x + 0.5; if (aK.y > 0.5) u = 1.0 - u;
        vUv = vec2((aK.x + 0.004 + u*0.992)/4.0, position.y); vP = q; vR = aK.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(q,1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL}
      uniform sampler2D uAtlas; varying vec2 vUv; varying vec3 vP; varying float vR;
      void main(){
        vec4 t = texture2D(uAtlas, vUv);
        float a = t.a; if (a < 0.35) discard;
        vec3 c = t.rgb*t.rgb * 2.3;                       // linear radiosity under the day sky
        float l = dot(c, vec3(0.333));
        vec3 v = normalize(vP - uCam);
        float back = pow(max(dot(v,uSun),0.0), 3.0);
        float green = step(vUv.x, 0.74);
        vec3 alb = c / 1.45 * mix(vec3(1.0), mix(vec3(0.72,1.06,0.45), vec3(1.08,1.12,0.5), vR), green*0.85);
        vec3 col = alb * (uAmb*0.8 + uSunCol*(0.40 + back*1.1));
        gl_FragColor = vec4(aerial(col, vP), smoothstep(0.35, 0.7, a));
      }`,
    });
    return [g, m];
  }, [outdoor, atlas, count]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
};

/* ------------------------------------------------------------ hero jacaranda */
const Jacaranda = ({ outdoor }: { outdoor: Outdoor }) => {
  const { scene } = useGLTF("/room/tree.glb");
  useMemo(() => {
    scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const m = o.material as MeshStandardMaterial;
      const leaves = m.name.includes("leaves");
      m.side = DoubleSide;
      m.roughness = 0.8;
      m.metalness = 0;
      if (leaves) {
        m.alphaTest = 0.4;
        m.transparent = false;
        m.depthWrite = true;
      }
      bake(m, { bloom: leaves ? outdoor : undefined, bark: !leaves, reflect: leaves ? 0 : 0.15 });
    });
  }, [scene, outdoor]);
  return <primitive object={scene} />;
};

/* ------------------------------------------------- fireflies and pollen */
const Motes = ({ outdoor }: { outdoor: Outdoor }) => {
  const [geo, mat] = useMemo(() => {
    const N = 1200;
    const r = rand(5);
    const g = new BufferGeometry();
    const a = new Float32Array(N * 3);
    const b = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      // half of them gather round the tree and the path
      const u = Math.sqrt(r()) * 13;
      const w = r() * Math.PI * 2;
      a.set(i % 2 ? [(r() - 0.5) * 60, 0.15 + r() * r() * 2.6, -9 - r() * 44] : [-5.5 + Math.cos(w) * u, 0.2 + r() * r() * 4, -23 + Math.sin(w) * u], i * 3);
      b.set([r(), r(), r()], i * 3);
    }
    g.setAttribute("position", new BufferAttribute(a, 3));
    g.setAttribute("aR", new BufferAttribute(b, 3));
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: 2,
      vertexShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL} attribute vec3 aR; uniform float uPx; varying float vA; varying vec3 vC;
      void main(){
        vec3 p = position; float t = uTime*(0.25+aR.x*0.3)+aR.y*60.0;
        p += vec3(sin(t)+0.5*sin(t*2.3+aR.z*9.0), 0.5*sin(t*1.7+aR.x*20.0), cos(t*0.8)+0.4*cos(t*2.0)) * 0.9;
        p.y += terrainH(p.xz);
        vec4 mv = viewMatrix*vec4(p,1.0);
        float fly = smoothstep(0.6,0.95,uNight);
        float blink = pow(max(0.0, sin(uTime*(0.7+aR.y)+aR.x*40.0)), 5.0);
        float day = (1.0-smoothstep(0.0,0.45,uNight))*step(0.45,aR.z);
        vA = fly*blink*1.7 + day*0.30*pow(max(dot(normalize(p-uCam),uSun),0.0),4.0);
        vA *= step(10.0, uSkyMax);
        vC = mix(vec3(1.0,0.9,0.7), vec3(0.85,1.0,0.28)*3.2, fly);
        gl_PointSize = uPx*(mix(2.2, 9.0, fly)*(0.6+aR.z*0.6))*(6.0/max(1.0,-mv.z)) + 0.8;
        gl_Position = projectionMatrix*mv;
      }`,
      fragmentShader: `varying float vA; varying vec3 vC; void main(){ float d = length(gl_PointCoord-0.5)*2.0; float a = exp(-d*d*9.0)*0.45*step(d,1.0) + smoothstep(0.28,0.0,d)*1.6; gl_FragColor = vec4(vC*vA*a, 1.0); }`,
    });
    return [g, m];
  }, [outdoor]);
  useFrame(({ gl, size }) => {
    mat.uniforms.uPx.value = (size.height * gl.getPixelRatio()) / 700;
  });
  return <points geometry={geo} material={mat} frustumCulled={false} />;
};

export const Meadow = ({ q }: { q: Quality }) => {
  const outdoor = useOutdoor();
  return (
    <>
      <Terrain outdoor={outdoor} />
      <GrassLayer outdoor={outdoor} count={q.grassNear} size={14} seg={4} tuft={1} height={0.33} width={0.0135} inner={0} seed={1} />
      <GrassLayer outdoor={outdoor} count={q.grassMid} size={52} seg={2} tuft={3} height={0.36} width={0.026} inner={4} seed={2} />
      <GrassLayer outdoor={outdoor} count={q.grassFar} size={170} seg={2} tuft={3} height={0.42} width={0.075} inner={20} seed={3} />
      <Flowers outdoor={outdoor} count={q.flowers} />
      <Mountains outdoor={outdoor} />
      <FarTrees outdoor={outdoor} count={q.trees} />
      <Jacaranda outdoor={outdoor} />
      <Motes outdoor={outdoor} />
    </>
  );
};
