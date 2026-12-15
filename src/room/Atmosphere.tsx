import { useFrame, useThree } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import { AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CustomBlending, GreaterDepth, LatheGeometry, LessEqualDepth, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, RingGeometry, ShaderMaterial, Vector2, Vector3, Vector4 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { OUTDOOR_GLSL, rand, useOutdoor } from "./outdoor";
import type { Quality } from "./quality";
import { SKY_GLSL, useSkyUniforms, withSky } from "./sky-shader";
import { SUN, terrain, U, warming, WIND_GLSL } from "./world";

/* Is this interior point lit by the sun through the glass? Mirrors the architecture in art/build_room.py. */
const SUNLIT = /* glsl */ `
float sunlit(vec3 p){
  // walk back along the sun ray to the glass plane z = -3.5
  float t = (p.z + 3.5) / (-uSun.z);
  vec3 g = p + uSun * t;
  float a = step(0.0, t) * step(-4.45, g.x) * step(g.x, 4.45) * step(0.05, g.y) * step(g.y, 3.3);
  // the overhang edge at z = -5.4
  vec3 o = p + uSun * ((p.z + 5.4) / (-uSun.z));
  a *= step(o.y, 3.42);
  // mullions
  float m = min(min(abs(g.x+3.0), abs(g.x+1.45)), min(min(abs(g.x-0.1), abs(g.x-1.6)), abs(g.x-3.05)));
  return a * smoothstep(0.02, 0.06, m);
}`;

/* The sunlit air in the room, in closed form. Seen from the sun, every point maps to the glass plane z = -3.5 at
   g = p.xy + K*(p.z + 3.5), which is linear along a view ray, so the lit length of a ray is a sum of ramp integrals. */
const K = { x: SUN.x / -SUN.z, y: SUN.y / -SUN.z };
const TOP = Math.min(3.3, 3.42 - 1.9 * K.y); // the overhang edge at z = -5.4 cuts the top of the panes
// box that holds all the lit air, kept just inside walls, floor, rug and glass
const LIT_LO = [-4.46, 0.035, -3.36];
const LIT_HI = [4.46, TOP - K.y * 0.14 + 0.02, -3.5 + TOP / K.y + 0.03];
/** Light across the glass, as ramps: x in the glass plane, slope. Panes between the mullions, a soft penumbra, the folded curtains let some through. */
const glassRamps = () => {
  const r = new Map<number, number>();
  const add = (e: number, c: number) => r.set(+e.toFixed(4), (r.get(+e.toFixed(4)) ?? 0) + c);
  const band = (a: number, b: number, w: number, soft: number) => {
    add(a - soft / 2, w / soft);
    add(a + soft / 2, -w / soft);
    add(b - soft / 2, -w / soft);
    add(b + soft / 2, w / soft);
  };
  const M = [-4.5, -3.0, -1.45, 0.1, 1.6, 3.05, 4.5];
  for (let i = 0; i < 6; i++) band(M[i] + 0.04, M[i + 1] - 0.04, 1, 0.04);
  const at = (x: number) => x + K.x * 0.2; // the curtains hang 0.2 m inside the glass
  band(M[0] + 0.04, at(-3.82), -0.65, 0.04);
  band(at(3.82), at(4.43), -0.65, 0.08);
  return [...r].filter(([, c]) => Math.abs(c) > 1e-6);
};
/** Furniture that stands in the lit air, as boxes around it: where it hides the room, the glow stops at the box. */
const SOLID = [
  [-3.96, 0, -2.88, -1.75, 0.8, -2.02], // desk with what lies on it
  [-3.96, 0.8, -3.16, -2.45, 1.56, -2.58], // monitor, desk lamp
  [-2.24, 0.75, -2.79, -1.83, 0.99, -2.21], // laptop, plant
  [-3.34, 0, -1.88, -2.39, 1.02, -0.79], // desk chair
  [2.33, 0.02, -1.7, 3.72, 1.19, -0.22], // lounge chair
  [1.75, 0.02, -3.02, 2.95, 0.47, -1.82], // coffee table
  [3.71, 0, -1.12, 4.13, 1.25, -0.72], // pedestal, shoe
  [3.31, 0, -3.4, 4.47, 2.17, -2.04], // big plant
  [4.12, 0, -0.37, 4.5, 2.25, 3.32], // shelves
  [-4.5, 0, -1.4, -3.92, 1.29, 1.04], // cabinet
  [-4.44, 0, -3.39, -3.82, 3.32, -3.21], // curtains
  [3.81, 0, -3.39, 4.44, 3.32, -3.21],
  [2.53, 1.88, -2.11, 2.97, 3.22, -1.68], // pendant
  [-4.17, 0, 1.13, -1.2, 1.05, 3.5], // bed
];
// table tops whose shadow cuts the beams below them: height, x0, x1, z0, z1
const TABLES = [
  [0.755, -3.95, -1.75, -2.86, -2.02],
  [0.37, 1.8, 2.9, -2.97, -1.87],
];
const f = (v: number) => v.toFixed(4);
const BEAM = (occluded: boolean, fine: boolean) => /* glsl */ `
uniform vec3 uSun, uCam, uDayTint; uniform float uTime; varying vec3 vP;
float h31(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float n31(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
float dir(float d){ return d < 0.0 ? min(d, -1e-6) : max(d, 1e-6); }
// where o + d*s lies between lo and hi
vec2 slab(float o, float d, float lo, float hi){ d = dir(d); float a = (lo - o)/d, b = (hi - o)/d; return vec2(min(a, b), max(a, b)); }
// integral over s in [a,b] of max(u - e, 0), u = g0 + gd*s: the length where u > e times the mean of u - e there
float ramp(float e, float a, float b, float g0, float gd){
  float se = (e - g0)/gd, l = gd > 0.0 ? max(b - max(a, se), 0.0) : max(min(b, se) - a, 0.0);
  return l*(max(g0 + gd*a - e, 0.0) + max(g0 + gd*b - e, 0.0));
}
// lit length along the ray between a and b, as far as the glass goes
float glass(float a, float b, float g0, float gd){
  if (b <= a) return 0.0;
  float s = 0.0;
  ${glassRamps().map(([e, c]) => `s += ${f(c)}*ramp(${f(e)}, a, b, g0, gd);`).join("\n  ")}
  return 0.5*s;
}
void main(){
  vec3 v = vP - uCam; float far = length(v); v /= far;
  vec3 iv = vec3(1.0/dir(v.x), 1.0/dir(v.y), 1.0/dir(v.z));
  vec3 ta = (vec3(${LIT_LO.map(f)}) - uCam)*iv, tb = (vec3(${LIT_HI.map(f)}) - uCam)*iv, tn = min(ta, tb);
  float near = max(max(max(tn.x, tn.y), tn.z), 0.0);
${
  occluded
    ? `  // something stands in front of the far side: stop at the first piece of furniture, or draw nothing
  if (uCam.z < -3.4) discard;
  float hit = 1e9;
  ${SOLID.map((b) => `ta = (vec3(${f(b[0])},${f(b[1])},${f(b[2])}) - uCam)*iv; tb = (vec3(${f(b[3])},${f(b[4])},${f(b[5])}) - uCam)*iv; { vec3 n = min(ta, tb), x = max(ta, tb); float t0 = max(max(n.x, n.y), n.z), t1 = min(min(x.x, x.y), x.z); if (t0 < t1 && t1 > 0.0) hit = min(hit, max(t0, 0.0)); }`).join("\n  ")}
  if (hit > far) discard;
  far = hit;`
    : ""
}
  vec2 K = vec2(${f(K.x)}, ${f(K.y)}), g0 = uCam.xy + K*(uCam.z + 3.5), gd = v.xy + K*v.z;
  gd.x = dir(gd.x);
  vec2 y = slab(g0.y, gd.y, 0.05, ${f(TOP)});
  float a = max(near, y.x), b = min(far, y.y);
  float lit = glass(a, b, g0.x, gd.x);
  // table tops shade the air under them
  vec2 Ks = uSun.xz/uSun.y;
  ${TABLES.map(([h, x0, x1, z0, z1]) => `{ vec2 q0 = uCam.xz + Ks*(${f(h)} - uCam.y), qd = v.xz - Ks*v.y, sx = slab(q0.x, qd.x, ${f(x0)}, ${f(x1)}), sz = slab(q0.y, qd.y, ${f(z0)}, ${f(z1)}), sy = slab(uCam.y, v.y, -9.0, ${f(h)});
    lit -= glass(max(a, max(max(sx.x, sz.x), sy.x)), min(b, min(min(sx.y, sz.y), sy.y)), g0.x, gd.x); }`).join("\n  ")}
  if (lit < 1e-4) discard;
  float m = dot(v, uSun), phase = 0.14 + 0.086*(0.64/pow(1.36 - 1.2*m, 1.5)); // dust throws the light forward
  ${fine ? "lit *= 0.8 + 0.4*n31(uCam*1.2 + v*(1.2*mix(a, b, 0.5)) + vec3(uTime*0.03, uTime*0.012, 0.0)); // it drifts, thicker in places" : ""}
  gl_FragColor = vec4(vec3(1.0,0.84,0.62)*uDayTint*max(lit, 0.0)*phase*0.085, 1.0);
}`;

/** Visible sunbeams and the dust inside them. */
export const Sunbeams = ({ q }: { q: Quality }) => {
  const [fine] = useState(q.fine);
  const [beam, beamMat, hidMat, dust, dustMat] = useMemo(() => {
    const uniforms = { uTime: U.uTime, uNight: U.uNight, uSun: U.uSun, uCam: U.uCam, uDayTint: U.uDayTint };
    // drawn on the inside of the lit box: once where its far side shows, once where furniture hides it
    const g = new BoxGeometry(LIT_HI[0] - LIT_LO[0], LIT_HI[1] - LIT_LO[1], LIT_HI[2] - LIT_LO[2]).translate((LIT_HI[0] + LIT_LO[0]) / 2, (LIT_HI[1] + LIT_LO[1]) / 2, (LIT_HI[2] + LIT_LO[2]) / 2);
    const mat = (occluded: boolean) =>
      new ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        depthFunc: occluded ? GreaterDepth : LessEqualDepth,
        side: BackSide,
        blending: AdditiveBlending,
        vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: BEAM(occluded, fine),
      });
    const N = fine ? 1500 : 500;
    const dp = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) dp.set([0, 1, 2].map((k) => LIT_LO[k] + 0.1 + Math.random() * (LIT_HI[k] - LIT_LO[k] - 0.2)), i * 3);
    const dg = new BufferGeometry();
    dg.setAttribute("position", new BufferAttribute(dp, 3));
    const dm = new ShaderMaterial({
      uniforms: { ...uniforms, uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: `uniform float uTime, uPx; uniform vec3 uSun, uCam, uDayTint; varying float vA; ${SUNLIT}
      void main(){
        vec3 p = position; float r = fract(position.x*37.7+position.z*11.3), t = uTime*(0.10+0.14*r);
        p += 0.28*vec3(sin(t*1.3+r*40.0), sin(t+r*21.0), cos(t*1.1+r*33.0));
        vec3 v = normalize(p-uCam);
        // flakes turn as they drift and flash when one faces the sun
        float glint = pow(0.5 + 0.5*sin(uTime*(0.7 + 1.9*r) + r*97.0), 14.0);
        vA = sunlit(p) * (0.25 + 2.2*pow(max(dot(v,uSun),0.0),4.0)) * (0.25 + 0.4*r + 5.0*glint);
        vec4 mv = viewMatrix*vec4(p,1.0);
        gl_PointSize = clamp(uPx*(1.5+2.2*r)/max(0.4,-mv.z), 1.0, 7.0);
        gl_Position = projectionMatrix*mv;
      }`,
      fragmentShader: `uniform vec3 uDayTint; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor = vec4(vec3(1.0,0.86,0.62)*uDayTint*vA*pow(max(0.0,1.0-d),1.5)*0.75,1.0); }`,
    });
    return [g, mat(false), mat(true), dg, dm];
  }, [fine]);
  useFrame(({ size, gl }) => {
    dustMat.uniforms.uPx.value = (size.height * gl.getPixelRatio()) / 620;
    beamMat.visible = hidMat.visible = dustMat.visible = U.uNight.value < 0.6 || warming();
  });
  return (
    <>
      <mesh geometry={beam} material={beamMat} frustumCulled={false} renderOrder={6} />
      <mesh geometry={beam} material={hidMat} frustumCulled={false} renderOrder={6} />
      <points geometry={dust} material={dustMat} frustumCulled={false} renderOrder={7} />
    </>
  );
};

/** Dark void under the deck boards, where the terrain is cut away. */
export const Underfloor = () => (
  <mesh rotation-x={-Math.PI / 2} position={[0, -0.5, -2.1]}>
    <planeGeometry args={[13.1, 12.1]} />
    <meshBasicMaterial color="#020201" />
  </mesh>
);

/** Koi: they wander, keep off the walls and each other, and scatter when the water is touched. */
const KOI = 6;
const useKoi = () => {
  const fish = useMemo(
    () => Array.from({ length: KOI }, (_, i) => ({ x: 2.9 + (i % 3) * 0.95, z: -7.2 + (i % 2) * 1.0, a: i * 2.1, v: 0.16, turn: 0, beat: i * 2, fright: 0 })),
    [],
  );
  // x, z, heading, where the tail is in its beat; a second one holds size and how far it bends
  const uKoi = useMemo(() => ({ value: fish.map(() => new Vector4()) }), [fish]);
  const uKoi2 = useMemo(() => ({ value: fish.map((_, i) => new Vector4(0.85 + 0.3 * ((i * 0.37) % 1), 0, i, 0)) }), [fish]);
  const seen = useRef(-100);
  useFrame((_, raw) => {
    const dt = Math.min(raw, 0.05);
    const t = U.uTime.value;
    for (const r of U.uRings.value)
      if (r.w > 0.8 && r.z > seen.current) {
        seen.current = r.z;
        for (const f of fish) {
          const d = Math.hypot(f.x - r.x, f.z - r.y);
          if (d < 2.4) {
            f.fright = 1.2 - d * 0.35;
            f.a = Math.atan2(f.z - r.y, f.x - r.x) + (Math.random() - 0.5) * 0.8;
          }
        }
      }
    fish.forEach((f, i) => {
      f.fright *= Math.exp(-dt * 1.1);
      let want = Math.sin(t * 0.37 + i * 2.3) * 0.5 + Math.sin(t * 0.83 + i * 5.1) * 0.35;
      // turn along the walls
      const steer = (nx: number, nz: number, by: number) => {
        const side = Math.cos(f.a) * nz - Math.sin(f.a) * nx;
        want += Math.sign(side || 1) * by * 3.2;
      };
      const m = 0.5;
      if (f.x < 2.3 + m) steer(1, 0, (2.3 + m - f.x) / m);
      if (f.x > 6.0 - m) steer(-1, 0, (f.x - 6.0 + m) / m);
      if (f.z < -7.8 + m) steer(0, 1, (-7.8 + m - f.z) / m);
      if (f.z > -5.6 - m) steer(0, -1, (f.z + 5.6 + m) / m);
      for (const o of fish) {
        const dx = f.x - o.x;
        const dz = f.z - o.z;
        const d = Math.hypot(dx, dz);
        if (o !== f && d < 0.5) steer(dx / (d + 0.01), dz / (d + 0.01), (0.5 - d) * 0.9);
      }
      f.turn += (want - f.turn) * (1 - Math.exp(-dt * 3));
      f.a += f.turn * dt;
      const v = 0.13 + 0.05 * Math.sin(t * 0.5 + i) + 1.1 * f.fright;
      f.v += (v - f.v) * (1 - Math.exp(-dt * 4));
      // the whole fish stays in the water: how far its nose, tail or fins reach towards a wall that way
      const [c, sn] = [Math.cos(f.a), Math.sin(f.a)];
      const reach = (d: number) => Math.max(0.23 * d, -0.36 * d) + 0.1;
      f.x = Math.min(6.0 - reach(c), Math.max(2.3 + reach(-c), f.x + c * f.v * dt));
      f.z = Math.min(-5.6 - reach(sn), Math.max(-7.8 + reach(-sn), f.z + sn * f.v * dt));
      f.beat += dt * (2.2 + f.v * 16);
      uKoi.value[i].set(f.x, f.z, f.a, f.beat);
      uKoi2.value[i].y = f.turn * 0.5;
      uKoi2.value[i].w = 0.5 + f.v;
    });
  });
  return { uKoi, uKoi2 };
};

// wind swells, golden-angle apart so they never line up: the same field bends the view and focuses the sun
const SWELL = Array.from({ length: 6 }, (_, i) => {
  const a = i * 2.39996 + 0.5;
  const k = 7 * 1.38 ** i;
  const [x, z] = [Math.cos(a), Math.sin(a)];
  return `ph = dot(p, vec2(${f(x * k)}, ${f(z * k)})) - uTime*${f(0.8 * Math.sqrt(k))} + ${f(i * 1.7)}; g += vec2(${f(x)}, ${f(z)})*cos(ph); hs += vec3(${f(x * x)}, ${f(z * z)}, ${f(x * z)})*sin(ph);`;
}).join("\n        ");

/** Reflecting pool: mirrors the sky function exactly, with wind ripples, rings, koi and a lit basin at night. */
export const Pool = ({ q }: { q: Quality }) => {
  const [fine] = useState(q.fine);
  const sky = useSkyUniforms();
  const koi = useKoi();
  const [geo, mat] = useMemo(() => {
    const g = new PlaneGeometry(3.7, 2.2).rotateX(-Math.PI / 2).translate(4.15, -0.055, -6.7);
    const m = new ShaderMaterial({
      uniforms: { ...sky, ...koi, uSun: U.uSun, uRings: U.uRings, uCam: U.uCam, uLamp: U.uLamp, uAmb: U.uAmb, uSunCol: U.uSunCol },
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: withSky(`#define MIRROR
${SKY_GLSL} uniform vec3 uSun, uCam, uAmb, uSunCol; uniform float uLamp; uniform vec4 uKoi[${KOI}], uKoi2[${KOI}], uRings[6]; varying vec3 vP;
      const vec3 LO = vec3(2.3,-1.3,-7.8), HI = vec3(6.0,0.0,-5.6), SIG = vec3(0.62,0.17,0.15);
      const vec3 LA = vec3(2.36,-0.55,-6.7), LB = vec3(5.94,-0.55,-6.7);
      vec3 Lw; float AA; // the sun's way down under water; a pixel's width on the surface
      vec2 swell(vec2 p, out vec3 hs){ float ph; vec2 g = vec2(0.0); hs = vec3(0.0);
        ${SWELL}
        hs *= -0.30; return g*0.016; }
      // light through the swells, from where it entered: the curvature of the surface focuses it into lines
      float caustic(vec2 p, float D){
        vec3 hs; swell(p, hs); float k = D*2.2;
        float det = (1.0 + k*hs.x)*(1.0 + k*hs.y) - k*k*hs.z*hs.z;
        return 1.0/(abs(det) + 0.16 + AA*30.0);
      }
      // two lamps set in the end walls, each throwing a wide cone down the pool
      float lamps(vec3 h, vec3 nf, float wrap){
        vec3 a = LA - h, b = LB - h; float da = dot(a,a) + 1e-4, db = dot(b,b) + 1e-4;
        a *= inversesqrt(da); b *= inversesqrt(db);
        return mix(max(dot(nf,a),0.0), 1.0, wrap)*(0.25 + 0.75*max(-a.x,0.0))/(da + 0.15)
             + mix(max(dot(nf,b),0.0), 1.0, wrap)*(0.25 + 0.75*max(b.x,0.0))/(db + 0.15);
      }
      // a fish seen from above, in body lengths: x along it (head at +), returns colour and coverage
      vec4 fish(vec2 p, vec4 k, vec4 k2, float aa){
        vec2 q = p - k.xy; float c = cos(k.z), s = sin(k.z);
        q = vec2(c*q.x + s*q.y, -s*q.x + c*q.y) / (0.20*k2.x);
        if (dot(q,q) > 4.5) return vec4(0.0);
        float back = clamp(0.6 - q.x, 0.0, 2.6);
        q.y -= (0.10*sin(k.w - back*2.3)*k2.w + k2.y*0.16)*back*back*0.55;
        float u = clamp((q.x + 1.0)*0.5, 0.0, 1.0);                        // 0 tail root, 1 nose
        float w = 0.30*pow(u, 0.62)*pow(max(1.0 - u, 0.0), 0.36)*1.55, e = 0.012 + aa;
        float body = smoothstep(e, -e, abs(q.y) - w) * step(-1.0, q.x) * step(q.x, 1.0);
        float tu = clamp((-0.92 - q.x)/0.62, 0.0, 1.0);
        float tail = smoothstep(e*1.5, -e*1.5, abs(q.y) - (0.05 + 0.34*tu)) * step(q.x, -0.90) * smoothstep(1.0, 0.94, tu + 0.35*(1.0 - smoothstep(0.0, 0.22, abs(q.y)))*step(0.6, tu));
        vec2 f = vec2(q.x - 0.28, abs(q.y) - 0.26);
        float fin = smoothstep(1.0, 0.8, length(vec2((f.x + f.y*0.9)/0.17, (f.y - 0.06)/0.20)));
        // fins are clear skin over rays of bone
        float sh = smoothstep(0.08, 0.02, aa);
        float ray = 0.75 + 0.25*sh*sin(atan(q.y, 1e-4 - q.x - 0.75)*46.0), ray2 = 0.75 + 0.25*sh*sin(atan(f.y + 0.12, f.x - 0.12 + 1e-4)*30.0);
        float pat = n31(vec3(q*2.2 + k2.z*9.0, k2.z));
        vec3 white = vec3(0.86,0.82,0.76), red = mix(vec3(0.85,0.20,0.03), vec3(0.95,0.45,0.04), fract(k2.z*0.37));
        vec3 col = mix(white, red, smoothstep(0.42, 0.52, pat + (fract(k2.z*0.61) - 0.4)*0.3));
        col = mix(col, vec3(0.03), smoothstep(0.64, 0.70, n31(vec3(q*3.1 - k2.z*5.0, 2.0)))*step(0.4, fract(k2.z*0.73)));
        // a round body: the flanks turn from the light, the wet back shines
        float rim = clamp(abs(q.y)/max(w, 1e-3), 0.0, 1.0), dome = sqrt(1.0 - rim*rim);
        col *= 0.34 + 0.66*dome;
        col += vec3(0.18)*pow(dome, 16.0)*smoothstep(-0.9, 0.1, q.x)*smoothstep(0.95, 0.55, q.x);
        col = mix(col, vec3(0.02), smoothstep(0.045, 0.03, length(vec2(q.x - 0.80, abs(q.y) - 0.10))));
        float a = max(body, max(tail*ray, fin*ray2)*0.5);
        return vec4(mix(white*0.9, col, max(body, 0.35*step(0.5, tail))), a);
      }
      vec2 rings(vec2 p){
        vec2 g = vec2(0.0);
        for (int i = 0; i < 6; i++) {
          float age = uTime - uRings[i].z; if (age < 0.0 || age > 5.0) continue;
          vec2 d = p - uRings[i].xy; float r = length(d) + 1e-3, front = age*0.62;
          g += d/r * sin((r - front)*30.0) * exp(-abs(r - front)*5.0) * exp(-age*0.8) * uRings[i].w * 7.0;
        }
        return g;
      }
      // look through the surface into the tiled basin
      vec3 basin(vec3 rd){
        vec3 k = max((LO-vP)/rd, (HI-vP)/rd);
        float t = max(min(k.x, min(k.y, k.z)), 0.0); // the edge samples of MSAA start a hair outside the basin
        vec3 h = vP + rd*t;
        bool fl = t == k.y, wx = !fl && t == k.x;
        vec2 q = fl ? h.xz : wx ? h.zy : h.xy;
        vec3 nf = fl ? vec3(0.0,1.0,0.0) : wx ? vec3(-sign(rd.x),0.0,0.0) : vec3(0.0,0.0,-sign(rd.z));
        float D = -h.y;
        // pale mosaic with a dark row along the waterline; grout and tile shades filtered so they do not crawl far off
        float dc = length(vP - uCam), wf = max(AA*(dc + t)/(dc*max(abs(dot(rd, nf)), 0.15)*0.15), 1e-3); // a pixel, in tiles, where the ray lands
        vec2 cell = q/0.15, e = abs(fract(cell) - 0.5);
        float sharp = smoothstep(0.45, 0.12, wf);
        float grout = mix(0.11, smoothstep(0.47 - wf*0.5, 0.47 + wf*0.5, max(e.x, e.y)), sharp);
        float band = fl ? 0.0 : step(-1.5, floor(cell.y));
        vec3 alb = mix(vec3(0.46,0.66,0.68), vec3(0.08,0.20,0.32), band);
        // less sky reaches into the corners, which are grouted too
        vec3 dl = h - LO, dh = HI - h;
        float corner = fl ? min(min(dl.x,dh.x), min(dl.z,dh.z)) : min(wx ? min(dl.z,dh.z) : min(dl.x,dh.x), dl.y);
        grout = max(grout, 1.0 - smoothstep(0.004, 0.006 + wf*0.15, corner));
        alb *= (1.0 + (h31(vec3(floor(cell), fl ? 1.0 : 2.0)) - 0.5)*0.24*sharp) * (1.0 - 0.38*grout);
        float ao = 0.5 + 0.5*smoothstep(0.0, 0.45, corner);
        // the sun: bent at the surface, cut off by the stone lip, focused by the swells
        vec2 ent = h.xz + Lw.xz*(D/Lw.y), lip = ent + uSun.xz*(0.055/uSun.y), inn = min(lip - LO.xz, HI.xz - lip);
        float pen = 0.01 + 0.025*D;
        float sun = smoothstep(-pen, pen, min(inn.x, inn.y)) * max(dot(nf, Lw), 0.0);
        float c = caustic(ent, D);
        float lit = lamps(h, nf, 0.0);
        vec3 day = uAmb*0.34*ao*(1.0 - 0.25*D) + uSunCol*(0.035*ao + 0.30*sun*c);
        vec3 col = alb*(day*(1.0 - uLamp) + uLamp*vec3(0.55,0.95,1.0)*lit*(0.8 + 0.25*c)*0.32);
        // the lamps: a steel ring, the gap round the lens, a glass dome over a ribbed reflector
        if (wx) {
          vec2 lo = h.yz - LA.yz; float rl = length(lo), off = 1.0 - uLamp;
          col = mix(col, vec3(0.62,0.64,0.67)*(day*off*(0.7 + 0.6*smoothstep(0.112, 0.085, rl)) + uLamp*0.08), smoothstep(0.112 + AA, 0.106, rl));
          col *= 1.0 - 0.8*smoothstep(0.003 + AA, 0.0, abs(rl - 0.079));
          vec3 nd = normalize(nf + vec3(0.0, lo)*5.0);
          vec3 lens = vec3(0.40,0.47,0.48)*day*off*(0.85 + 0.15*cos(rl*520.0)*smoothstep(0.004, 0.001, AA))*(0.6 + 0.4*smoothstep(0.012, 0.03, rl))
                    + uSunCol*off*0.6*pow(max(dot(reflect(rd, nd), Lw), 0.0), 60.0);
          col = mix(col, lens, smoothstep(0.076 + AA, 0.072, rl));
          col += uLamp*vec3(1.0,0.97,0.9)*2.6*smoothstep(0.076 + AA, 0.068, rl);
        }
        // koi, between two depths of water
        float aa = AA/0.17;
        for (int i = 0; i < ${KOI}; i++) {
          float depth = 0.20 + 0.05*float(i);
          float tk = depth/max(-rd.y, 0.05); if (tk > t) continue;
          vec3 fp = vP + rd*tk;
          vec4 fk = fish(fp.xz, uKoi[i], uKoi2[i], aa/uKoi2[i].x);
          // its shadow on the floor, under the sun
          if (${fine} && fl) col *= 1.0 - 0.6*(1.0 - uLamp)*sun*fish(h.xz + Lw.xz*((D - depth)/Lw.y), uKoi[i], uKoi2[i], 0.06).a;
          if (fk.a < 1e-3) continue;
          float fc = ${fine} ? caustic(fp.xz + Lw.xz*(depth/Lw.y), depth) : 0.8;
          vec3 lk = fk.rgb*((uAmb*0.42 + uSunCol*(0.05 + 0.24*fc*Lw.y))*(1.0 - uLamp) + uLamp*vec3(0.75,1.0,0.95)*lamps(fp, nf, 1.0)*0.5);
          col = mix(col, lk*exp((t - tk)*SIG), fk.a); // less water in front of it than in front of the floor
        }
        vec3 tr = exp(-t*SIG);
        // the water scatters a little of the light it carries; round the lamps it glows
        vec3 a = LA - vP, b = LB - vP, oa = a - rd*clamp(dot(a, rd), 0.0, t), ob = b - rd*clamp(dot(b, rd), 0.0, t);
        float glow = 0.0016/(dot(oa,oa) + 0.004) + 0.0016/(dot(ob,ob) + 0.004);
        return col*tr + (uAmb*vec3(0.004,0.016,0.018)*(1.0 - uLamp) + uLamp*vec3(0.003,0.030,0.038)*(0.4 + lit*0.6))*(1.0 - tr.r) + uLamp*vec3(0.55,0.92,1.0)*glow;
      }
      void main(){
        AA = length(fwidth(vP.xz));
        Lw = -refract(-uSun, vec3(0.0,1.0,0.0), 0.75);
        float br = 0.35+0.65*n31(vec3(vP.xz*0.5, uTime*0.15));
        vec3 hs; vec2 slope = swell(vP.xz, hs)*(0.4 + 0.6*br);
        // the finest chop, a noise gradient that fades before it would sparkle
        vec3 c0 = vec3(vP.xz*13.0, uTime*1.1); float n0 = n31(c0);
        slope += (vec2(n31(c0 + vec3(0.2,0.0,0.0)), n31(c0 + vec3(0.0,0.2,0.0))) - n0)*0.15*br*smoothstep(0.02, 0.006, AA);
        slope += rings(vP.xz)*0.016;
        vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
        vec3 v = normalize(vP-uCam), r = reflect(v,n); r.y = abs(r.y);
        float F = 0.02+0.98*pow(1.0-clamp(dot(-v,n),0.0,1.0),5.0);
        vec3 sky = min(skyColor(r), vec3(6.0)) + uSunCol*pow(max(dot(r, uSunSky), 0.0), 2400.0)*8.0*step(0.0, uSunSky.y);
        // the far hills and meadow line, mirrored
        float hill = 1.0-smoothstep(0.035,0.06,r.y);
        sky = mix(sky, (uAmb*0.10+uSunCol*0.05)*vec3(0.55,0.9,0.35), hill*step(r.z,0.0)*0.85);
        // the house: dark facade, windows warm at night, the soffit above
        if (r.z > 0.02) {
          vec3 hw = vP + r*((-3.5 - vP.z)/r.z); float ax = abs(hw.x), y5 = vP.y + r.y*((-5.4 - vP.z)/r.z);
          float mu = min(min(abs(hw.x+3.0), abs(hw.x+1.45)), min(min(abs(hw.x-0.1), abs(hw.x-1.6)), abs(hw.x-3.05)));
          float win = smoothstep(4.46,4.40,ax)*smoothstep(3.15,3.05,hw.y)*smoothstep(0.03,0.07,mu);
          vec3 room = vec3(0.15,0.105,0.07)*(uAmb+0.1) + vec3(0.55,0.28,0.10)*uLamp*(0.10+0.42*smoothstep(0.3,2.6,hw.y));
          vec3 house = mix(vec3(0.02)*(uAmb+0.05), room, win);
          house = mix(house, vec3(0.20,0.13,0.08)*(uAmb*0.5 + 0.05) + vec3(0.30,0.16,0.06)*uLamp*0.25, step(3.42, hw.y));
          sky = mix(sky, house, smoothstep(5.5,5.4,ax)*smoothstep(3.72,3.62,y5));
        }
        // close to the far edge the water mirrors the stone lip
        vec2 rz = r.xz + mix(vec2(-1e-4), vec2(1e-4), step(0.0, r.xz)), ex = (mix(LO.xz, HI.xz, step(0.0, r.xz)) - vP.xz)/rz;
        sky = mix(sky, vec3(0.30,0.29,0.27)*(uAmb*0.4 + uSunCol*0.05) + uLamp*vec3(0.02,0.05,0.05), smoothstep(0.005 + AA, -0.005, vP.y + r.y*min(ex.x, ex.y)));
        vec3 wave = normalize(vec3(n.x*1.2, 1.0, n.z*1.2));
        vec3 col = mix(basin(refract(v, wave, 0.75)), sky, F);
        // the waterline: the meniscus catches the light, and right at the stone the water goes dark
        vec2 ed = min(vP.xz - LO.xz, HI.xz - vP.xz); float e = min(ed.x, ed.y);
        col = mix(col, sky*0.8, 0.4*smoothstep(0.012 + AA, 0.0, e));
        col *= 0.5 + 0.5*smoothstep(0.0, 0.003 + AA, e);
        gl_FragColor = vec4(col, 1.0);
      }`),
    });
    return [g, m];
  }, [sky, koi, fine]);
  return <mesh geometry={geo} material={mat} />;
};

// shared by the flame and everything it lights: value noise, how bright the fire is this instant, how much a fresh log lifts it
const FIRE_GLSL = /* glsl */ `
float fh(vec3 p){ p = fract(p*vec3(443.897,441.423,437.195)); p += dot(p, p.yzx+19.19); return fract((p.x+p.y)*p.z); }
float fn(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(fh(i),fh(i+vec3(1,0,0)),f.x),mix(fh(i+vec3(0,1,0)),fh(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(fh(i+vec3(0,0,1)),fh(i+vec3(1,0,1)),f.x),mix(fh(i+vec3(0,1,1)),fh(i+vec3(1,1,1)),f.x),f.y),f.z); }
float flicker(){ return 1.0 + 0.22*(n21(vec2(uTime*5.0, 1.0)) + 0.6*n21(vec2(uTime*11.0, 4.0)) - 0.8); } // in step with the glow on the grass
float flare(){ float fed = uTime - uFedAt; return 1.0 + 0.8*exp(-max(fed, 0.0)*0.7)*smoothstep(0.0, 0.25, fed); }
vec3 ember(float k){ return mix(vec3(0.9,0.10,0.015), vec3(1.0,0.42,0.08), k)*k*3.0; }
`;

/** Charred logs leaning together over a bed of ash and coals that glow while the fire burns. */
const useLogs = () => {
  const outdoor = useOutdoor();
  return useMemo(() => {
    const r = rand(21);
    // around the log (0 to 2 pi, so nothing wraps inside a triangle), along it from the top end, which log (+0.5 on the ends), distance from its axis there
    const log = (i: number, l: number, r0: number, r1: number) => {
      // turned on a lathe, so both ends come out burnt round, not sawn flat
      const e = Math.min(r0, r1) * 0.7;
      const end = (r: number, y: number, s: number) => [0, 0.35, 0.7, 1.1, 1.5708].map((t) => new Vector2(r * Math.sin(t), y + s * e * (1 - Math.cos(t))));
      const body = Array.from({ length: 5 }, (_, j) => new Vector2(r1 + ((r0 - r1) * (j + 1)) / 6, -e - ((l - 2 * e) * (j + 1)) / 6));
      const prof = [...end(r0, -l, 1), ...body.reverse(), ...end(r1, 0, -1).reverse()]; // upwards, or the faces turn inside out
      const g = new LatheGeometry(prof, 16);
      const p = g.attributes.position;
      const a = new Float32Array(p.count * 4);
      for (let v = 0; v < p.count; v++) {
        const [x, y, z] = [p.getX(v), p.getY(v), p.getZ(v)];
        const th = (Math.floor(v / prof.length) / 16) * Math.PI * 2;
        const cap = -y < e * 0.98 || -y > l - e * 0.98;
        // no log is round: knots, splits, a flat side
        const k = 1 + 0.07 * Math.sin(th * 3 + i * 1.7 + y * 4) + 0.04 * Math.sin(th * 7 - y * 9 + i);
        p.setXYZ(v, x * k, y, z * k);
        a.set([th, -y, i + (cap ? 0.5 : 0), cap ? Math.hypot(x, z) / (-y < l / 2 ? r1 : r0) : 1], v * 4);
      }
      return g.setAttribute("aL", new BufferAttribute(a, 4));
    };
    const lean = Array.from({ length: 6 }, (_, i) => {
      const l = 0.6 + r() * 0.12;
      const a = (i / 6) * Math.PI * 2 + r() * 0.5;
      return log(i, l, 0.058 + r() * 0.016, 0.034 + r() * 0.012)
        .rotateY(r() * 6)
        .rotateX(-0.78 - r() * 0.16)
        .rotateY(a)
        .translate(Math.sin(a + 0.6) * 0.04, 0.44 + r() * 0.04, Math.cos(a + 0.6) * 0.04);
    });
    // two burnt through and fallen in, mostly coal now
    const fallen = [0, 1].map((i) => log(6 + i, 0.46, 0.05, 0.04).rotateZ(Math.PI / 2).translate(0.2, 0.075, 0).rotateY(0.7 + i * 2.1).translate(i * 0.05 - 0.04, 0, 0.03 - i * 0.06));
    // the bed: a low mound of ash
    const bed = new RingGeometry(0.001, 0.56, 48, 10).rotateX(-Math.PI / 2);
    const bp = bed.attributes.position;
    for (let v = 0; v < bp.count; v++) {
      const d = Math.hypot(bp.getX(v), bp.getZ(v)) / 0.56;
      bp.setY(v, 0.03 + 0.05 * (1 - d * d) + 0.008 * Math.sin(bp.getX(v) * 37) * Math.sin(bp.getZ(v) * 29));
    }
    bed.computeVertexNormals();
    bed.setAttribute("aL", new BufferAttribute(new Float32Array(bp.count * 4).fill(-1), 4));
    const g = mergeGeometries([...lean, ...fallen, bed].map((x) => x.deleteAttribute("uv")));
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uFire: U.uFire, uFedAt: U.uFedAt },
      vertexShader: `attribute vec4 aL; varying vec3 vL, vP, vN; varying vec4 vA; void main(){ vL = position; vA = aL; vec4 w = modelMatrix*vec4(position,1.0); vP = w.xyz; vN = normal; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `${OUTDOOR_GLSL} uniform float uFire, uFedAt; varying vec3 vL, vP, vN; varying vec4 vA;
      ${FIRE_GLSL}
      // jittered cells: distance to the border, to the nearest point, and two randoms
      vec4 cells(vec2 p, float per){ vec2 i = floor(p), f = fract(p), id = vec2(0.0); float d1 = 8.0, d2 = 8.0;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 g = vec2(x, y), c = vec2(mod(i.x + g.x, per), i.y + g.y); float d = length(g + vec2(fh(vec3(c, 1.0)), fh(vec3(c, 2.0))) - f);
          if (d < d1) { d2 = d1; d1 = d; id = c; } else if (d < d2) d2 = d;
        }
        return vec4(d2 - d1, d1, fh(vec3(id, 3.0)), fh(vec3(id, 4.0))); }
      void main(){
        vec3 n = normalize(vN);
        float r = length(vL.xz), fire = uFire*flicker()*flare(), hot = smoothstep(0.36, 0.04, r); // the flames stand in the middle, and the logs meet there
        vec3 alb, glow; float sheen = 0.0;
        if (vA.z < 0.0) {
          // pale ash, charcoal crusts, coals glowing in the cracks near the middle
          float edge = 0.34 + 0.18*fn(vec3(vL.xz*6.0, 0.0)) + 0.06*fn(vec3(vL.xz*19.0, 1.0));
          if (r > edge) discard;
          // chunks of charcoal in the ash, sooted round, crazed with cracks that glow
          float pile = smoothstep(0.44, 0.05, r), nc = fn(vec3(vL.xz*16.0, 3.0))*0.65 + fn(vec3(vL.xz*41.0, 6.0))*0.35, k = nc + pile*0.22;
          float coal = smoothstep(0.62, 0.67, k), seam = 0.0, br = 0.75, emb = (1.0 - coal)*0.04;
          vec3 ash = vec3(0.0), lump = vec3(0.0);
          // each half is worked out only where it shows
          if (coal < 1.0) {
            ash = mix(vec3(0.20,0.19,0.18), vec3(0.07,0.065,0.06), clamp(pile*0.6 + (fn(vec3(vL.xz*7.0, 4.0)) - 0.5)*0.7, 0.0, 1.0))*(0.7 + 0.35*fn(vec3(vL.xz*60.0, 2.0)) + 0.3*fn(vec3(vL.xz*210.0, 3.0)));
            ash += vec3(0.09,0.088,0.085)*smoothstep(0.7, 0.85, fn(vec3(vL.xz*260.0, 12.0)))*(1.0 - pile); // flakes of white ash
            ash *= (1.0 - 0.45*smoothstep(0.5, 0.62, k)) * mix(0.55, 1.0, smoothstep(0.0, 0.08, edge - r));
          }
          if (k > 0.58) {
            // the cracks wander, open and close, and break off, so they never draw whole polygons
            vec2 wb = vL.xz*22.0 + (vec2(fn(vec3(vL.xz*9.0, 5.0)), fn(vec3(vL.xz*9.0, 8.0))) - 0.5)*1.3;
            vec4 cv = cells(wb, 1e4);
            float crk = (1.0 - smoothstep(0.0, 0.06 + 0.1*fn(vec3(vL.xz*30.0, 7.0)), cv.x))*smoothstep(0.38, 0.62, fn(vec3(vL.xz*14.0, 9.0)));
            // grey ash skins the coals; where it has flaked off they glow
            float skin = smoothstep(0.4, 0.65, fn(vec3(vL.xz*34.0, 11.0)));
            // each lump is raised: lighter on top, in shadow where it meets the ash, and glowing from below there
            float top = smoothstep(0.64, 0.8, k); seam = smoothstep(0.58, 0.64, k)*(1.0 - top);
            lump = mix(vec3(0.036,0.032,0.029), vec3(0.13,0.125,0.12), skin*0.7)*(0.55 + 0.6*top)*(0.7 + 0.6*fn(vec3(vL.xz*90.0, 1.0)))*(1.0 - 0.6*crk);
            br = 0.5 + 0.5*fn(vec3(cv.zw*40.0, uTime*(0.5 + cv.w)));
            emb = coal*(crk*0.8 + 0.3*(1.0 - skin)*top + 0.04) + seam*0.5 + (1.0 - coal)*0.04;
          }
          alb = mix(ash, lump, coal);
          glow = ember(0.4 + 0.5*br*hot)*fire*hot*br*emb;
        } else {
          // alligator char: blocks that bulge between deep cracks, bark left on the cooler outer ends, end grain where they were cut
          float id = floor(vA.z + 0.25), cap = step(0.5, fract(vA.z + 0.25)); // interpolation wobbles round the integers
          vec3 lp = vec3(cos(vA.x), sin(vA.x), vA.y*6.0)*1.1 + id*5.0; // round the log without a seam
          vec2 q = vec2(vA.x*2.546, vA.y/0.032);
          vec2 wq = q + (vec2(fn(lp*1.7), fn(lp*1.7 + 7.3)) - 0.5)*1.6 + (vec2(fn(lp*4.3 + 3.1), fn(lp*4.3 + 9.7)) - 0.5)*0.5;
          vec4 cb = cells(wq + id*7.0*vec2(0.0, 1.0), 16.0); // 16 blocks round, so no seam
          float fade = smoothstep(0.6, 0.2, length(fwidth(q))), wide = 0.05 + 0.16*fn(lp*3.3 + 2.0)*fn(lp*0.9 + 5.0)*2.0;
          float burnt = clamp(smoothstep(0.5, 0.16, r) + step(5.5, id) + (fn(vec3(q*0.4, id)) - 0.5)*0.6, 0.0, 1.0), c = smoothstep(0.3, 0.6, burnt);
          float crack = (1.0 - smoothstep(wide*0.3, wide, cb.x))*fade*c, dome = smoothstep(0.0, 0.5, cb.x), blk = mix(0.5, cb.z, fade);
          vec3 charc = vec3(0.028,0.025,0.023)*(0.75 + 0.5*blk)*mix(1.0, 0.6 + 0.4*dome, fade)*(1.0 - 0.92*crack);
          // bark in ridges that run along the log, torn every few centimetres
          float rid = fn(vec3(lp.xy*7.0, vA.y*1.3 + id*3.0))*0.6 + fn(vec3(lp.xy*19.0, vA.y*3.5 + id))*0.4;
          float tear = smoothstep(0.55, 0.75, fn(vec3(lp.xy*3.0, vA.y*9.0 + id*2.0)));
          vec3 bark = vec3(0.095,0.068,0.048)*(0.45 + 0.8*smoothstep(0.3, 0.75, rid))*(1.0 - 0.5*tear);
          alb = mix(bark, charc, c);
          // white ash clings in patches to the hottest char
          alb = mix(alb, vec3(0.17,0.165,0.16)*(0.75 + 0.4*blk)*dome, smoothstep(0.62, 0.8, fn(vec3(q*0.5, id + 9.0)))*burnt*0.55*(1.0 - crack));
          alb = mix(alb, mix(vec3(0.21,0.14,0.085)*(0.85 + 0.15*sin(vA.w*60.0)), charc, min(smoothstep(0.55, 0.95, vA.w)*0.9 + burnt*0.7, 1.0)), cap*step(0.1, vA.y)); // the inner ends burn in the fire
          sheen = c*dome*(1.0 - crack);
          // the blocks stand proud of the cracks: lean the normal by how the height changes across the pixel
          float hgt = (mix(0.5, dome, fade)*c + 0.6*rid*(1.0 - c))*0.0016 - crack*0.0008;
          vec3 dx = dFdx(vP), dy = dFdy(vP), r1 = cross(dy, n), r2 = cross(n, dx); float det = dot(dx, r1);
          vec3 nb = abs(det)*n - sign(det)*(dFdx(hgt)*r1 + dFdy(hgt)*r2); n = dot(nb, nb) > 1e-30 ? normalize(nb) : n;
          float br = 0.45 + 0.55*fn(vec3(cb.zw*30.0 + id, uTime*0.8));
          // deep in the fire, and on the side that faces it, the cracks glow in patches; the char between them smoulders
          float heart = hot*mix(0.3, 1.0, max(dot(n, normalize(vec3(-vL.x, 0.15, -vL.z))), 0.0))*smoothstep(0.3, 0.65, fn(lp*1.3 + vec3(0.0, 0.0, uTime*0.07)));
          glow = ember(0.3 + 0.6*heart*br)*fire*heart*br*burnt*(crack*(1.0 - smoothstep(0.0, wide*0.6, cb.x))*1.6 + 0.12*(1.0 - dome) + 0.02);
        }
        // daylight, and the fire's own light from the heart of the flames
        vec3 L = vec3(0.0, 0.3, 0.0) - vL; float d2 = dot(L, L) + 1e-3; L *= inversesqrt(d2);
        vec3 fl = vec3(1.0,0.5,0.18)*fire*0.3/(d2 + 0.04);
        vec3 lit = uAmb*0.5*(0.6 + 0.4*n.y) + uSunCol*max(dot(n, uSun), 0.0)*0.55 + fl*(0.3 + 0.7*max(dot(n, L), 0.0));
        // charcoal has a dull silver sheen on its blocks
        vec3 V = normalize(cameraPosition - vP);
        vec3 shine = (uSunCol*pow(max(dot(reflect(-uSun, n), V), 0.0), 8.0)*0.06 + fl*pow(max(dot(reflect(-L, n), V), 0.0), 8.0)*0.05)*sheen;
        gl_FragColor = vec4(aerial(alb*lit + shine + glow, vP), 1.0);
      }`,
    });
    return [g, m] as const;
  }, [outdoor]);
};

/** Fire pit: logs, a flame marched through as a volume, sparks. */
export const Fire = ({ q }: { q: Quality }) => {
  const [fine] = useState(q.fine);
  const camera = useThree((s) => s.camera);
  const [logs, char] = useLogs();
  const at = useMemo(() => new Vector3(-5, terrain(-5, -12.4), -12.4), []);
  const [geo, mat, sg, sm] = useMemo(() => {
    const g = new PlaneGeometry(1.0, 2.8).translate(0, 1.1, 0.12);
    const m = new ShaderMaterial({
      uniforms: { uTime: U.uTime, uFire: U.uFire, uFedAt: U.uFedAt, uAmb: U.uAmb, uNight: U.uNight, uO: { value: at } },
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `${WIND_GLSL} uniform float uFire, uFedAt, uNight; uniform vec3 uAmb, uO; varying vec3 vW;
      ${FIRE_GLSL}
      // its colour is its heat: dull red at the tips, orange through the body, yellow low down, near white only in the roots
      vec3 ramp(float k){ return vec3(1.0,0.14,0.02)*smoothstep(0.0,0.35,k) + vec3(0.0,0.30,0.04)*smoothstep(0.3,0.75,k) + vec3(0.0,0.20,0.14)*smoothstep(0.75,1.0,k); }
      void main(){
        float H = flare(), fl = flicker();
        vec3 ro = cameraPosition - uO, rd = normalize(vW - cameraPosition);
        // the column the flames can fill
        float a = max(dot(rd.xz, rd.xz), 1e-6), b = dot(ro.xz, rd.xz), c = dot(ro.xz, ro.xz) - 0.0784, disc = b*b - a*c;
        if (disc <= 0.0) discard;
        float s = sqrt(disc), iy = 1.0/(abs(rd.y) > 1e-5 ? rd.y : 1e-5), y0 = (0.03 - ro.y)*iy, y1 = (H*1.25 - ro.y)*iy;
        float t0 = max(max((-b - s)/a, min(y0, y1)), 0.0), t1 = min((-b + s)/a, max(y0, y1));
        if (t1 <= t0) discard;
        // samples at the middle of equal steps: every pixel alike, so no pattern shows in the flame
        float dt = (t1 - t0)/${fine ? "16.0" : "10.0"}, t = t0 + 0.5*dt;
        vec3 col = vec3(0.0); float T = 1.0;
        for (int i = 0; i < ${fine ? 16 : 10}; i++) {
          vec3 p = ro + rd*t; float y = p.y/(0.85*H); t += dt;
          // it sways, more the higher it gets
          vec2 sway = vec2(sin(p.y*3.3 - uTime*2.1) + 0.5*sin(p.y*7.1 - uTime*3.7), cos(p.y*2.7 - uTime*1.7) + 0.5*sin(p.y*6.3 - uTime*4.1))*0.05*y;
          vec3 q = vec3(p.x - sway.x, p.y, p.z - sway.y);
          float r = length(q.xz);
          // hot gas rising through noise stretched upwards: licks that tear apart into thin tongues higher up, and die before they float free
          float d = (0.22*pow(max(1.0 - y*0.76, 0.0), 1.1)*smoothstep(-0.05, 0.1, y) - r)/0.19 - y*0.3, dens = 0.0, heat = 0.0;
          if (d > -0.5 - 0.8*y && y < 1.1) { // past that no noise can bring the flame
            d += (fn(vec3(q.x*9.0, q.y*2.4 - uTime*3.4, q.z*9.0)) - 0.5)*(0.6 + 1.0*y);
            if (d > -0.2 - 0.3*y) d += (fn(vec3(q.x*20.0 + 3.0, q.y*5.5 - uTime*5.8, q.z*20.0)) - 0.5)*(0.4 + 0.6*y);
            dens = smoothstep(0.0, 0.08, d)*smoothstep(0.03, 0.12, p.y)*smoothstep(1.1, 0.7, y); heat = clamp(d*0.7 + 0.8 - 0.85*y, 0.25, 1.0);
          }
          // smoke: wisps that rise, fray and thin out long before the top of the column, faint by day
          float sm = y > 0.5 && r < 0.24 ? smoothstep(0.5, 0.95, y)*smoothstep(1.45, 1.05, y)*smoothstep(0.24 - 0.06*y, 0.03, r)*(1.0 - dens)
            *smoothstep(0.48, 0.8, fn(vec3(q.xz*5.0, q.y*3.0 - uTime*1.3))*0.6 + fn(vec3(q.xz*12.0, q.y*6.5 - uTime*1.9))*0.4)*(0.3 + 0.7*uNight) : 0.0;
          // it scatters more than it swallows: pale against the grass by day, lit from below at night
          col += T*(ramp(heat)*dens*(2.5 + 9.0*heat*heat)*fl + (uAmb*0.3 + vec3(1.0,0.45,0.15)*0.24*fl*smoothstep(1.4, 0.6, y))*sm)*dt;
          T *= exp(-(dens*0.7 + sm*0.8)*dt);
        }
        gl_FragColor = vec4(col, 1.0 - T)*uFire;
      }`,
    });
    const N = fine ? 140 : 60;
    const r = new Float32Array(N * 3);
    for (let i = 0; i < N * 3; i++) r[i] = Math.random();
    const s = new BufferGeometry();
    s.setAttribute("position", new BufferAttribute(r, 3));
    const p = new ShaderMaterial({
      uniforms: { uTime: U.uTime, uFire: U.uFire, uFedAt: U.uFedAt, uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: `uniform float uTime,uPx,uFedAt; varying float vA; void main(){ float fed=uTime-uFedAt, l=fract(uTime*(0.22+0.25*position.x)+position.y); vec3 p=vec3((position.x-0.5)*0.6+sin(uTime*2.0+position.z*30.0)*0.22*l, l*2.6*(0.5+position.z), (position.z-0.5)*0.6+cos(uTime*1.7+position.x*30.0)*0.22*l); vA=(1.0-l)*step(0.1,l);
        // a log thrown on sends up a shower of them
        if (position.z > 0.35 && fed > 0.0 && fed < 2.6) { float a=6.2832*position.x*7.0, b=fed*(0.5+position.y); p=vec3(cos(a)*b*(0.2+0.5*position.z), b*2.1-0.35*b*b+0.2, sin(a)*b*(0.2+0.5*position.z)); vA=(1.0-fed/2.6)*1.6; }
        vec4 mv=modelViewMatrix*vec4(p,1.0); gl_PointSize=uPx*3.0/max(0.5,-mv.z)*3.0; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform float uFire; varying float vA; void main(){ float d=length(gl_PointCoord-0.5)*2.0; gl_FragColor=vec4(vec3(1.0,0.4,0.1)*6.0*vA*pow(max(0.0,1.0-d),2.0)*uFire,1.0); }`,
    });
    return [g, m, s, p];
  }, [fine, at]);
  const ref = useMemo(() => ({ current: null as import("three").Group | null }), []);
  useFrame(({ size, gl }) => {
    const g = ref.current;
    if (!g) return;
    g.visible = U.uFire.value > 0.01 || warming();
    g.rotation.y = Math.atan2(camera.position.x - g.position.x, camera.position.z - g.position.z);
    sm.uniforms.uPx.value = (size.height * gl.getPixelRatio()) / 900;
  });
  return (
    <>
      <mesh geometry={logs} material={char} position={at} />
      <group ref={(g) => void (ref.current = g)} position={at}>
        <mesh geometry={geo} material={mat} renderOrder={8} frustumCulled={false} />
        <points geometry={sg} material={sm} renderOrder={9} frustumCulled={false} />
      </group>
    </>
  );
};
