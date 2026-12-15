import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LatheGeometry,
  Matrix4,
  Mesh,
  type Object3D,
  PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BALLOONS, balloonAt } from "./balloons";
import { OUTDOOR_GLSL, rand, useOutdoor, type Outdoor } from "./outdoor";
import { shot } from "./sound";
import { get, set, TOTAL } from "./store";
import { TERRAIN_GLSL, terrain, U, warming } from "./world";

const instanced = (pos: number[], idx: number[], extra?: [string, number[], number]) => {
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  if (extra) g.setAttribute(extra[0], new BufferAttribute(new Float32Array(extra[1]), extra[2]));
  g.setIndex(idx);
  return g;
};

/* ------------------------------------------------------------------- birds */
const FLOCK = 34;
const STARTLED = 16;
const Birds = ({ outdoor }: { outdoor: Outdoor }) => {
  const [geo, mat] = useMemo(() => {
    // beak forward along -z; x beyond the body is wing
    const g = instanced(
      [0, 0, -0.24, 0.05, 0.01, 0, -0.05, 0.01, 0, 0, 0, 0.2, 0.09, 0, 0.32, -0.09, 0, 0.32, 0.05, 0.01, -0.09, 0.28, 0, -0.06, 0.05, 0.01, 0.1, 0.62, 0, 0.1, -0.05, 0.01, -0.09, -0.28, 0, -0.06, -0.05, 0.01, 0.1, -0.62, 0, 0.1],
      [0, 2, 1, 1, 2, 3, 3, 5, 4, 6, 8, 7, 7, 8, 9, 10, 11, 12, 11, 13, 12],
    );
    const r = rand(21);
    const a = new Float32Array((FLOCK + STARTLED) * 4);
    for (let i = 0; i < FLOCK + STARTLED; i++) a.set([r() * 2 - 1, r() * 2 - 1, r(), i < FLOCK ? 0 : 1], i * 4);
    g.setAttribute("aR", new InstancedBufferAttribute(a, 4));
    g.instanceCount = FLOCK + STARTLED;
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uShakeAt: U.uShakeAt },
      side: DoubleSide,
      vertexShader: `${OUTDOOR_GLSL}
      attribute vec4 aR; uniform float uShakeAt; varying vec3 vP, vN; varying float vX;
      vec3 way(float t){ float a = t*0.055; return vec3(78.0*cos(a) - 8.0*cos(a*2.7), 24.0 + 7.0*sin(a*1.9), -92.0 + 46.0*sin(a) + 9.0*sin(a*2.3)); }
      vec3 at(float t){
        if (aR.w < 0.5) return way(t - aR.z*2.4) + vec3(aR.x*6.0, aR.y*2.6, aR.x*aR.y*4.0) + 1.3*vec3(sin(t*0.7+aR.z*30.0), sin(t*0.9+aR.x*9.0), cos(t*0.6+aR.y*9.0));
        // out of the tree, away from whoever shook it
        float ang = aR.z*6.2832, q = max(t, 0.0);
        return vec3(-9.0, 5.5 + aR.y*1.6, -30.0) + vec3(cos(ang), 0.0, sin(ang)) * (1.5 + 5.6*q) + vec3(0.0, 1.9*q + 0.5*sin(q*3.0+aR.x*5.0), 0.0) + vec3(-sin(ang), 0.0, cos(ang)) * sin(q*0.8+aR.x*3.0)*2.0;
      }
      void main(){
        float t = aR.w < 0.5 ? uTime : uTime - uShakeAt - 0.25 - abs(aR.y)*0.35;
        float on = (1.0 - smoothstep(0.45, 0.75, uNight)) * step(10.0, uSkyMax) * (aR.w < 0.5 ? 1.0 : step(0.0, t) * (1.0 - smoothstep(8.0, 11.0, t)));
        if (on < 0.02) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
        vec3 p = at(t), f = normalize(at(t + 0.1) - p), s = normalize(cross(f, vec3(0.0,1.0,0.0))), u = cross(s, f);
        // a few beats, then a glide
        float beat = aR.w > 0.5 ? 1.0 : 0.25 + 0.75*smoothstep(-0.2, 0.5, sin(uTime*0.8 + aR.z*25.0));
        float lift = sin(uTime*(aR.w > 0.5 ? 19.0 : 11.0) + aR.z*40.0) * beat * 0.75 + 0.22*(1.0-beat);
        float w = max(abs(position.x) - 0.05, 0.0);
        vec3 q = position; q.y += w*lift; q.x *= 1.0 - 0.16*abs(lift);
        vP = p + (s*q.x + u*q.y - f*q.z) * on * (aR.w > 0.5 ? 0.42 : 0.85);
        vN = normalize(u - s*sign(position.x)*lift*step(0.01, w)); vX = w;
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL} varying vec3 vP, vN; varying float vX;
      void main(){
        vec3 alb = mix(vec3(0.10,0.09,0.09), vec3(0.035,0.033,0.036), smoothstep(0.2, 0.5, vX));
        gl_FragColor = vec4(aerial(alb * (uAmb*0.7 + uSunCol*(0.15+0.6*abs(dot(normalize(vN), uSun)))), vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
};

/* ------------------------------------------------------------- butterflies */
const Butterflies = ({ outdoor }: { outdoor: Outdoor }) => {
  const [geo, mat] = useMemo(() => {
    // one side: fore wing and hind wing, x away from the body, z along it
    const side = [[0, 0.01], [0.1, -0.1], [0.92, -0.78], [1.0, -0.5], [0.78, -0.02], [0.28, 0.1], [0.72, 0.34], [0.62, 0.7], [0.3, 0.74], [0.06, 0.3]];
    const pos: number[] = [];
    const idx: number[] = [];
    for (const s of [1, -1]) {
      const b = pos.length / 3;
      for (const [x, z] of side) pos.push(x * s, 0, z);
      for (let i = 1; i < 5; i++) idx.push(b, b + i, b + i + 1);
      for (let i = 5; i < 9; i++) idx.push(b, b + i, b + i + 1);
    }
    const b = pos.length / 3;
    pos.push(0.035, 0, -0.42, -0.035, 0, -0.42, 0.04, 0, 0.45, -0.04, 0, 0.45);
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    const g = instanced(pos, idx);
    const N = 30;
    const r = rand(33);
    const a = new Float32Array(N * 4);
    const h = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      a.set([r(), r(), r(), Math.floor(r() * 4)], i * 4);
      // along the path, over the flowers, a few up on the terrace
      h.set(i < 5 ? [-5 + r() * 10, 0.5, -4.6 - r() * 3] : [-9 + r() * 15, 0, -10 - r() * 22], i * 3);
    }
    g.setAttribute("aR", new InstancedBufferAttribute(a, 4));
    g.setAttribute("aH", new InstancedBufferAttribute(h, 3));
    g.instanceCount = N;
    const m = new ShaderMaterial({
      uniforms: outdoor,
      side: DoubleSide,
      vertexShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}
      attribute vec4 aR; attribute vec3 aH; varying vec3 vP, vN, vC; varying vec2 vW;
      vec3 at(float t){
        float k = t*(0.22 + 0.1*aR.x) + aR.y*50.0;
        vec3 p = aH + vec3(2.1*sin(k) + 0.8*sin(k*2.7+1.0), 0.0, 1.8*cos(k*0.83) + 0.7*cos(k*2.3));
        p.y = max(terrainH(p.xz), aH.y > 0.2 ? 0.05 : -9.0) + 0.75 + 0.45*sin(k*1.9+aR.z*6.0) + 0.10*sin(t*5.2+aR.x*20.0);
        return p;
      }
      void main(){
        float on = (1.0 - smoothstep(0.2, 0.5, uNight)) * step(10.0, uSkyMax);
        if (on < 0.02) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
        vec3 p = at(uTime); p.xz += normalize(p.xz - uCam.xz + 1e-3) * 0.7*smoothstep(0.9, 0.2, length(p - uCam)); // keeps out of your face
        vec3 f = normalize(at(uTime + 0.15) - at(uTime)), s = normalize(cross(f, vec3(0.0,1.0,0.0))), u = cross(s, f);
        float flap = 0.35 + 0.95*sin(uTime*(13.0 + 5.0*aR.x) + aR.z*40.0);
        vec3 q = position; float w = abs(q.x); q.y = w*sin(flap); q.x *= cos(flap);
        vP = p + (s*q.x + u*q.y + f*(-q.z)) * (0.042 + 0.022*aR.x);
        vN = normalize(u*cos(flap) - s*sign(position.x)*sin(flap)); vW = vec2(w, position.z);
        vC = aR.w < 0.5 ? vec3(0.95,0.36,0.04) : aR.w < 1.5 ? vec3(0.90,0.88,0.80) : aR.w < 2.5 ? vec3(0.14,0.34,0.90) : vec3(0.95,0.74,0.10);
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL} varying vec3 vP, vN, vC; varying vec2 vW;
      void main(){
        float edge = smoothstep(0.62, 0.86, length(vW*vec2(1.0,0.95))), vein = smoothstep(0.80, 0.95, abs(sin(atan(vW.y, vW.x)*7.0)));
        vec3 alb = mix(vC, vec3(0.03,0.02,0.02), max(max(edge, vein*0.35), 1.0 - smoothstep(0.03, 0.06, vW.x)));
        alb = mix(alb, vec3(0.9), step(0.55, sin(vW.x*34.0)*sin(vW.y*30.0)) * edge * 0.8);
        vec3 v = normalize(uCam - vP); float nl = dot(normalize(vN), uSun);
        gl_FragColor = vec4(aerial(alb * (uAmb*0.7 + uSunCol*(0.25 + 0.45*abs(nl) + 0.6*pow(max(dot(-v,uSun),0.0),2.0))), vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} layers={1} />;
};

/* ---------------------------------------------------------------- balloons */
const Balloons = ({ outdoor }: { outdoor: Outdoor }) => {
  const meshes = useMemo(() => {
    // envelope, skirt and basket in one lathe each
    const profile = Array.from({ length: 40 }, (_, i) => {
      const t = i / 39;
      const y = -8.2 + t * 18.2;
      const r = t < 0.5 ? 1.5 + 7.2 * Math.sin((t / 0.5) * Math.PI * 0.5) ** 1.25 : 8.7 * Math.sqrt(Math.max(0, 1 - ((t - 0.5) / 0.5) ** 2));
      return new Vector2(r, y);
    });
    const env = new LatheGeometry(profile, 96);
    const rope = new CylinderGeometry(0.03, 0.03, 2.85, 5).rotateZ(-0.25).translate(1.15, -9.6, 0);
    const basket = mergeGeometries([
      new CylinderGeometry(0.85, 0.72, 1.2, 28, 1, true).translate(0, -11.6, 0),
      new CylinderGeometry(0.72, 0.72, 0.05, 28).translate(0, -12.2, 0),
      new TorusGeometry(0.86, 0.06, 8, 28).rotateX(Math.PI / 2).translate(0, -11, 0),
      new CylinderGeometry(0.3, 0.22, 0.34, 12).translate(0, -9.5, 0), // the burner
      ...Array.from({ length: 8 }, (_, i) => rope.clone().rotateY((i / 8) * Math.PI * 2)),
    ]);
    const paints = [
      ["vec3(0.86,0.16,0.07)", "vec3(0.95,0.72,0.20)", "vec3(0.92,0.88,0.78)"],
      ["vec3(0.07,0.22,0.52)", "vec3(0.90,0.88,0.80)", "vec3(0.10,0.52,0.60)"],
      ["vec3(0.40,0.12,0.52)", "vec3(0.95,0.42,0.16)", "vec3(0.95,0.78,0.36)"],
    ];
    return Array.from({ length: BALLOONS }, (_, i) => {
      const cloth = new ShaderMaterial({
        uniforms: { ...outdoor, uI: { value: i } },
        side: DoubleSide,
        vertexShader: `varying vec3 vP, vN, vO; void main(){ vO = position; vec4 w = modelMatrix*vec4(position,1.0); vP = w.xyz; vN = normalize(mat3(modelMatrix)*normal); gl_Position = projectionMatrix*viewMatrix*w; }`,
        fragmentShader: `${OUTDOOR_GLSL} uniform float uI; varying vec3 vP, vN, vO;
        void main(){
          float a = atan(vO.z, vO.x) / 6.2832 * 24.0, g = fract(a), y = (vO.y + 8.2) / 18.2;
          // how much cloth one pixel covers, across and along: every edge is as soft as that
          float wa = length(fwidth(vO.xz)) / max(length(vO.xz), 0.05) * 3.82, wy = fwidth(y) + 1e-5;
          vec3 A = ${paints[i][0]}, B = ${paints[i][1]}, C = ${paints[i][2]};
          float zig = 0.10 + 0.05*(abs(fract(a*0.5)-0.5)*4.0-1.0) - abs(y - 0.52), wz = wy + wa*0.1;
          vec3 alb = mix(A, B, smoothstep(-wa, wa, abs(fract(a*0.5+0.25)-0.5)*4.0-1.0));
          alb = mix(alb, C, smoothstep(-wz, wz, zig));
          alb = mix(A*0.6, alb, smoothstep(0.06-wy, 0.06+wy, y)); alb = mix(alb, B, smoothstep(0.93-wy, 0.93+wy, y));
          // panels are sewn along and across, and puff out between the seams
          float row = y*22.0, h = fract(row), wr = fwidth(row);
          float seam = min(smoothstep(0.02, 0.05 + wa, min(g, 1.0-g)), mix(1.0, smoothstep(0.01, 0.04 + wr, min(h, 1.0-h)), 0.6*(1.0 - smoothstep(0.2, 0.6, wr))));
          alb *= 0.72 + 0.28*seam;
          vec3 side = normalize(vec3(-vO.z, 0.0, vO.x) + 1e-5), n = normalize(vN);
          n += 0.55*(g-0.5)*abs(g-0.5)*2.0*side*smoothstep(0.0, 0.2, y) + vec3(0.0, 0.14*(h-0.5), 0.0) + 0.05*(n21(vec2(a*0.9 + 40.0, y*38.0)) - 0.5)*side;
          n = normalize(n);
          vec3 v = normalize(uCam - vP); if (dot(n, v) < 0.0) n = -n;
          float nl = dot(n, uSun);
          vec3 col = alb*(uAmb*(0.6+0.25*n.y) + uSunCol*(max(nl,0.0)*0.62 + max(-nl,0.0)*0.22));
          // the burner, every few seconds, seen through the cloth
          float t = uTime*0.22 + uI*0.37, fire = smoothstep(0.0,0.06,fract(t))*smoothstep(0.42,0.2,fract(t)) * (0.85+0.15*sin(uTime*31.0));
          float dark = smoothstep(0.25, 0.7, uNight);
          col += alb*vec3(1.0,0.50,0.16)*(0.12 + fire*1.5)*dark*exp(-y*2.1)*(0.5 + 0.5*smoothstep(0.0,0.12,y));
          gl_FragColor = vec4(mix(col, aerial(col, vP), 0.6), 1.0); // full haze would drain the cloth
        }`,
      });
      const wicker = new ShaderMaterial({
        uniforms: outdoor,
        side: DoubleSide,
        vertexShader: `varying vec3 vP, vN, vO; void main(){ vO = position; vec4 w = modelMatrix*vec4(position,1.0); vP = w.xyz; vN = mat3(modelMatrix)*normal; gl_Position = projectionMatrix*viewMatrix*w; }`,
        fragmentShader: `${OUTDOOR_GLSL} varying vec3 vP, vN, vO;
        void main(){
          vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
          // willow canes woven round upright stakes
          float r = vO.y*17.0, u = atan(vO.z, vO.x)*9.0, own = step(vO.y, -11.06);
          float cane = 0.5 + 0.5*sin(u*2.0 + 3.1416*floor(r)), edge = smoothstep(0.0, 0.35, min(fract(r), 1.0-fract(r)));
          float k = mix(0.6, 0.3 + 0.75*cane*edge, 1.0 - smoothstep(0.25, 0.9, fwidth(r)));
          vec3 alb = mix(vec3(0.10,0.055,0.03), vec3(0.34,0.20,0.09)*k, own);
          vec3 c = alb*(uAmb*0.6 + uSunCol*(0.12+0.6*max(dot(n,uSun),0.0)) + vec3(1.0,0.5,0.2)*0.25*smoothstep(0.25,0.7,uNight));
          if (!gl_FrontFacing) c *= 0.35;
          gl_FragColor = vec4(mix(c, aerial(c, vP), 0.7), 1.0);
        }`,
      });
      const o = new Group();
      o.add(new Mesh(env, cloth), new Mesh(basket, wicker));
      o.traverse((m) => m.layers.set(1)); // too small for the probe: the floor would show a blot
      o.scale.setScalar([0.8, 0.9, 1][i]);
      return o;
    });
  }, [outdoor]);
  useFrame(() => {
    meshes.forEach((m, i) => {
      balloonAt(i, U.uTime.value, m.position);
      m.rotation.y = U.uTime.value * 0.03 + i;
      m.rotation.z = Math.sin(U.uTime.value * 0.3 + i) * 0.02;
    });
  });
  return (
    <>
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </>
  );
};

/* ------------------------------------------------------------- paper plane */
const HOME = new Vector3(-3.9, 0.755, -6.0);
const GLIDE = new CatmullRomCurve3([
  HOME, new Vector3(-3.4, 1.7, -7.8), new Vector3(-1.4, 2.7, -11.5), new Vector3(2.2, 2.6, -15.5), new Vector3(4.8, 1.7, -18.6), new Vector3(5.6, 1.9, -21.6), new Vector3(3.6, 1.3, -24.6), new Vector3(0.4, 0.5, -26.4), new Vector3(-1.6, terrain(-1.6, -27.4) + 0.24, -27.4),
]);
const PaperPlane = ({ outdoor }: { outdoor: Outdoor }) => {
  const ref = useRef<Mesh>(null);
  const [geo, mat] = useMemo(() => {
    const nose = [0, 0, -0.15], tail = [0, 0, 0.13], keel = [0, -0.045, 0.13];
    const L = [-0.095, 0.022, 0.13], R = [0.095, 0.022, 0.13], l = [-0.012, 0.006, 0.13], r = [0.012, 0.006, 0.13];
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([...nose, ...l, ...L, ...nose, ...R, ...r, ...nose, ...keel, ...l, ...nose, ...r, ...keel, ...tail]), 3));
    g.computeVertexNormals();
    const m = new ShaderMaterial({
      uniforms: outdoor,
      side: DoubleSide,
      vertexShader: `varying vec3 vP, vN; void main(){ vec4 w = modelMatrix*vec4(position,1.0); vP = w.xyz; vN = normalize(mat3(modelMatrix)*normal); gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `${OUTDOOR_GLSL} varying vec3 vP, vN;
      void main(){
        vec3 n = normalize(vN), v = normalize(uCam - vP); if (dot(n,v) < 0.0) n = -n;
        float open = smoothstep(-5.6, -8.4, vP.z) + 0.35; // the terrace table stands in the eaves' shade
        vec3 col = vec3(0.86,0.85,0.81)*(uAmb*(0.5+0.2*n.y) + uSunCol*min(open,1.0)*(0.5*max(dot(n,uSun),0.0)+0.22*max(dot(-n,uSun),0.0)) + vec3(1.0,0.66,0.4)*uLamp*0.16);
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor]);
  const k = useRef({ pulse: 0, at: -100 });
  const tmp = useMemo(() => ({ p: new Vector3(), a: new Vector3(), m: new Matrix4(), q: new Quaternion(), up: new Vector3(0, 1, 0) }), []);
  useFrame(({ clock }, dt) => {
    const o = ref.current;
    if (!o) return;
    const p = get().pulse;
    if (p && p.n !== k.current.pulse) {
      k.current.pulse = p.n;
      if (p.id === "plane" && U.uTime.value - k.current.at > 12.5) k.current.at = U.uTime.value;
    }
    const age = U.uTime.value - k.current.at;
    if (age > 12 || age < 0) {
      // back on the table, as if nobody had thrown it
      o.position.copy(HOME);
      o.quaternion.setFromAxisAngle(tmp.up, 0.5);
      o.scale.setScalar(Math.min(1, age < 0 ? 1 : (age - 12) * 4));
      return;
    }
    const u = Math.min(1, age / 8);
    const e = u < 0.1 ? (u * u) / 0.2 : u - 0.05;
    const s = Math.min(0.999, e / 0.95);
    GLIDE.getPointAt(s, tmp.p);
    GLIDE.getTangentAt(s, tmp.a);
    const b = GLIDE.getTangentAt(Math.min(1, s + 0.06)).sub(tmp.a);
    const bank = (b.x * -tmp.a.z + b.z * tmp.a.x) * 2.2;
    tmp.m.lookAt(tmp.p, tmp.a.add(tmp.p), tmp.up);
    tmp.q.setFromRotationMatrix(tmp.m);
    o.position.copy(tmp.p);
    o.position.y += Math.sin(age * 4.1) * 0.03 * (1 - u);
    o.quaternion.slerp(tmp.q, 1 - Math.exp(-dt * 9));
    if (u < 1) o.rotateZ(-bank * 0.2 + Math.sin(clock.elapsedTime * 5) * 0.012);
    o.scale.setScalar(age > 11 ? 12 - age : 1);
  });
  return <mesh ref={ref} geometry={geo} material={mat} />;
};

/* ------------------------------------------------------------------- steam */
const Steam = () => {
  const ref = useRef<Mesh>(null);
  const [geo, mat] = useMemo(
    () => [
      new PlaneGeometry(0.11, 0.24).translate(0, 0.12, 0),
      new ShaderMaterial({
        uniforms: { uTime: U.uTime, uDraft: U.uDraft, uDayTint: U.uDayTint, uLamp: U.uLamp },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `uniform float uTime, uDraft, uLamp; uniform vec3 uDayTint; varying vec2 vUv;
        float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){
          vec2 p = vec2(vUv.x*2.0-1.0, vUv.y);
          p.x += (n(vec2(p.y*2.2-uTime*0.35, 3.0))-0.5)*1.1*p.y + uDraft*p.y*p.y*1.2;
          float w = 0.16+0.42*p.y, s = n(vec2(p.x*2.6, p.y*3.0-uTime*0.55))*0.65 + n(vec2(p.x*6.0+7.0, p.y*6.0-uTime*0.9))*0.35;
          float a = smoothstep(w, 0.0, abs(p.x)) * smoothstep(0.35,0.75,s) * smoothstep(0.0,0.12,vUv.y) * pow(max(1.0-vUv.y, 0.0), 1.3);
          gl_FragColor = vec4((uDayTint*vec3(1.0,0.97,0.92)*0.34 + vec3(1.0,0.75,0.5)*uLamp*0.16)*a, 1.0);
        }`,
      }),
    ],
    [],
  );
  useFrame(({ camera }) => {
    const o = ref.current!;
    o.rotation.y = Math.atan2(camera.position.x - o.position.x, camera.position.z - o.position.z);
    o.visible = camera.position.z > -5 || warming();
  });
  return <mesh ref={ref} geometry={geo} material={mat} position={[-3.22, 0.832, -2.63]} renderOrder={7} layers={1} />;
};

/* --------------------------------------------------------------- fireworks */
const SHELLS = 24;
const HUES = [[1, 0.38, 0.05], [0.10, 0.34, 1], [1, 0.07, 0.28], [0.12, 0.9, 0.28], [0.6, 0.18, 1], [1, 0.66, 0.2]] as const;
/** kind: 0 peony, 1 two colours, 2 ring, 3 golden willow. One at a time, then the last nine together. */
const SHELL = (() => {
  const r = rand(91);
  return Array.from({ length: SHELLS }, (_, i) => ({
    at: i < 15 ? 0.3 + i * 0.95 + r() * 0.35 : 15.6 + (i - 15) * 0.2,
    x: i < 15 ? -60 + r() * 100 : -78 + (i - 15) * 17,
    y: 40 + r() * 26,
    z: -100 - r() * 36,
    kind: i < 15 ? i % 4 : 3 - (i % 2) * 3,
    hue: (i * 5 + 1) % 6,
    size: 24 + r() * 14,
  }));
})();
const LAST = SHELL[SHELLS - 1].at;
const Fireworks = () => {
  const [geo, mat] = useMemo(() => {
    const PER = 230;
    const TRAIL = 6;
    const n = SHELLS * PER * TRAIL;
    const g = new BufferGeometry();
    const p = new Float32Array(n * 3);
    const d = new Float32Array(n * 4);
    const a = new Float32Array(n * 4);
    const c = new Float32Array(n * 4);
    const r = rand(17);
    let k = 0;
    for (const s of SHELL)
      for (let j = 0; j < PER; j++) {
        // even over the sphere
        const y = 1 - (2 * (j + 0.5)) / PER;
        const t = j * 2.39996;
        const q = Math.sqrt(1 - y * y);
        const inner = s.kind === 1 && j % 2;
        const v = (inner ? 0.52 : 0.92 + r() * 0.14) * s.size;
        const seed = r();
        const hue = HUES[s.kind === 3 ? 5 : inner ? (s.hue + 2) % 6 : s.hue];
        for (let h = 0; h < TRAIL; h++, k++) {
          p.set([s.x, s.y, s.z], k * 3);
          d.set([Math.cos(t) * q * v, (s.kind === 2 ? y * 0.22 : y) * v, Math.sin(t) * q * v, h / (TRAIL - 1)], k * 4);
          a.set([s.at, seed, j < 5 ? (j * TRAIL + h) / (5 * TRAIL) : -1, s.kind], k * 4);
          c.set([...hue, 0], k * 4);
        }
      }
    g.setAttribute("position", new BufferAttribute(p, 3));
    g.setAttribute("aD", new BufferAttribute(d, 4));
    g.setAttribute("aA", new BufferAttribute(a, 4));
    g.setAttribute("aC", new BufferAttribute(c, 4));
    const m = new ShaderMaterial({
      uniforms: { uTime: U.uTime, uAt: U.uFireworksAt, uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: `attribute vec4 aD, aA, aC; uniform float uTime, uAt, uPx; varying vec4 vC;
      void main(){
        float t = uTime - uAt - aA.x, up = 0.8, will = step(2.5, aA.w), life = mix(3.4, 5.0, will);
        vec3 p = position; float a = 0.0, size = 1.0; vC = vec4(0.0);
        if (t > 0.0 && t < up && aA.z >= 0.0) { // the rocket and its tail
          float u = max(0.0, t/up - aA.z*0.16);
          p.y = mix(-2.0, position.y, 1.0-(1.0-u)*(1.0-u)); p.x += sin(u*9.0 + aA.x)*0.35;
          a = 2.2*(1.0-aA.z)*smoothstep(0.0, 0.05, u); size = 1.1 - 0.6*aA.z; vC = vec4(1.0,0.70,0.36,a);
        } else if (t >= up && t < up + life) {
          // each star drags five older copies of itself behind it
          float q = max(0.0, t - up - aD.w*mix(0.30, 0.62, will)), drag = mix(2.3, 1.7, will);
          p += aD.xyz*(1.0-exp(-q*drag))/(1.0-exp(-drag*1.6)) - vec3(0.0, mix(1.1, 2.0, will)*q*q, 0.0);
          float fade = exp(-q*mix(0.62, 0.42, will)) * smoothstep(life, life*0.5, t - up);
          float tw = mix(1.0, step(0.5, fract(sin(aA.y*91.0 + floor(uTime*20.0)*7.7)*43.7)) * 2.2, smoothstep(1.1, 2.2, q)*step(aD.w, 0.1));
          a = fade*tw*pow(1.0 - aD.w*0.86, 1.6)*mix(1.0, 0.75, will); size = (1.0 - 0.45*aD.w)*(1.0 + 1.5*exp(-q*9.0));
          vC = vec4(mix(vec3(1.0,0.93,0.80)*2.2, aC.rgb, smoothstep(0.0,0.35,q)), a);
        }
        if (a < 0.004) { gl_Position = vec4(2.0,2.0,2.0,1.0); gl_PointSize = 0.0; return; }
        vec4 mv = viewMatrix*vec4(p,1.0); gl_PointSize = max(1.6, uPx*size*620.0/-mv.z); gl_Position = projectionMatrix*mv;
      }`,
      fragmentShader: `varying vec4 vC; void main(){ float d = length(gl_PointCoord-0.5)*2.0; gl_FragColor = vec4(vC.rgb*vC.a*(exp(-d*d*6.0)*1.1 + smoothstep(0.4,0.0,d)*1.6), 1.0); }`,
    });
    return [g, m];
  }, []);
  const ref = useRef<Points>(null);
  useFrame(({ gl, size }) => {
    const age = U.uTime.value - U.uFireworksAt.value;
    ref.current!.visible = (age > 0 && age < LAST + 7) || warming();
    mat.uniforms.uPx.value = (size.height * gl.getPixelRatio()) / 700;
    // every burst lights the valley
    if (ref.current!.visible)
      for (const s of SHELL) {
        const q = age - s.at - 0.8;
        if (q < 0 || q > 3) continue;
        const [r, g, b] = HUES[s.kind === 3 ? 5 : s.hue];
        const k = 0.1 * Math.exp(-q * 2.2);
        U.uAmb.value.r += r * k;
        U.uAmb.value.g += g * k;
        U.uAmb.value.b += b * k;
      }
  });
  return <points ref={ref} geometry={geo} material={mat} frustumCulled={false} renderOrder={10} layers={1} />;
};

/** Everything that answers with more than a sound, and the few numbers the shaders share about it. */
const Pulse = () => {
  const k = useRef({ pulse: 0, ring: 0, fired: 0, splash: 0 });
  useFrame((_, dt) => {
    const s = get();
    const t = U.uTime.value;
    const st = k.current;
    const ring = (x: number, z: number, strength: number) => U.uRings.value[(st.ring = (st.ring + 1) % 6)].set(x, z, t, strength);
    if (s.pulse && s.pulse.n !== st.pulse) {
      st.pulse = s.pulse.n;
      if (s.pulse.id === "tree") U.uShakeAt.value = t;
      if (s.pulse.id === "fire") U.uFedAt.value = t;
      if (s.pulse.id === "pool") {
        ring(Math.min(5.7, Math.max(2.6, U.uCam.value.x)), U.uCam.value.z > -6.7 ? -5.95 : -7.45, 1);
        ring(Math.min(5.7, Math.max(2.6, U.uCam.value.x)), U.uCam.value.z > -6.7 ? -5.95 : -7.45, 0.6);
      }
    }
    // a fish comes up for something now and then
    if ((st.splash -= dt) < 0) {
      st.splash = 3 + Math.random() * 5;
      ring(2.6 + Math.random() * 3.1, -7.5 + Math.random() * 1.6, 0.3);
    }
    const shaken = t - U.uShakeAt.value;
    U.uShake.value = shaken > 0 && shaken < 8 ? Math.exp(-shaken * 1.1) : 0;
    U.uFire.value += (Math.max(U.uLamp.value, s.fire ? 1 : 0) - U.uFire.value) * (1 - Math.exp(-dt * 2));

    // the end: everything found, and nothing in the way of the view
    if (!s.finale && !s.open && !s.flying && !s.scope && s.found.length === TOTAL) {
      set({ finale: true, night: true });
      U.uFireworksAt.value = t + (U.uNight.value > 0.9 ? 2 : 6.5);
      st.fired = 0;
    }
    const age = t - U.uFireworksAt.value;
    while (age > 0 && st.fired < SHELLS && age > SHELL[st.fired].at) {
      const sh = SHELL[st.fired];
      shot("firework", sh.kind % 3, st.fired < 15 ? 0.75 : 0.5, 0.25, Math.max(-0.8, Math.min(0.8, sh.x / 70)));
      st.fired++;
    }
  });
  return null;
};

/** Behind the black of the opening fade everything is drawn once, wherever it is, so nothing has to be sent to the GPU mid-walk. */
const Warm = () => {
  const hidden = useRef<Object3D[] | null>(null);
  const done = useRef(false);
  useFrame(({ scene }) => {
    if (done.current) return;
    if (!hidden.current) {
      hidden.current = [];
      scene.traverse((o) => o.frustumCulled && hidden.current!.push(o));
      for (const o of hidden.current) o.frustumCulled = false;
    }
    if (warming()) return;
    for (const o of hidden.current) o.frustumCulled = true;
    done.current = true;
  });
  return null;
};

export const Life = () => {
  const outdoor = useOutdoor();
  return (
    <>
      <Warm />
      <Pulse />
      <Birds outdoor={outdoor} />
      <Butterflies outdoor={outdoor} />
      <Balloons outdoor={outdoor} />
      <PaperPlane outdoor={outdoor} />
      <Steam />
      <Fireworks />
    </>
  );
};
