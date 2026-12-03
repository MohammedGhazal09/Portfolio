import { useGLTF, useTexture } from "@react-three/drei";
import { useLoader } from "@react-three/fiber";
import { useMemo } from "react";
import { BufferAttribute, DoubleSide, FileLoader, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type MeshStandardMaterial, NoColorSpace, ShaderMaterial } from "three";
import { bake } from "./baked";
import { file } from "./files";
import { OUTDOOR_GLSL, rand, type Outdoor } from "./outdoor";
import { TERRAIN_GLSL, U } from "./world";

const quad = () => {
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

/** The crown: thousands of blossom clusters that know how much sun and sky reach them. Written by art/trees.py bloom. */
const Crown = ({ outdoor }: { outdoor: Outdoor }) => {
  const atlas = useTexture(file("bloom.webp"));
  const bin = useLoader(FileLoader, file("bloom.bin"), (l) => l.setResponseType("arraybuffer")) as ArrayBuffer;
  const [geo, mat] = useMemo(() => {
    atlas.colorSpace = NoColorSpace;
    atlas.flipY = false;
    atlas.anisotropy = 4;
    atlas.needsUpdate = true;
    const box = new Float32Array(bin, 0, 6);
    const n = (bin.byteLength - 24) / 16;
    const g = quad();
    g.setAttribute("aP", new InstancedBufferAttribute(new Uint16Array(bin, 24, n * 4), 4, true));
    g.setAttribute("aN", new InstancedBufferAttribute(new Int8Array(bin, 24 + n * 8, n * 4), 4, true));
    g.setAttribute("aL", new InstancedBufferAttribute(new Uint8Array(bin, 24 + n * 12, n * 4), 4));
    g.instanceCount = n;
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uAtlas: { value: atlas }, uLo: { value: box.slice(0, 3) }, uHi: { value: box.slice(3) } },
      side: DoubleSide,
      alphaToCoverage: true,
      vertexShader: `${OUTDOOR_GLSL}
      attribute vec4 aP, aN, aL; uniform vec3 uLo, uHi;
      varying vec2 vUv; varying vec3 vP, vN; varying vec3 vL; varying float vT;
      void main(){
        vec3 c = mix(uLo, uHi, aP.xyz); float r = aL.z / 255.0, r2 = aN.w * 0.5 + 0.5;
        c += treeSway(c);
        // faces whoever looks at it
        vec3 f = normalize(uCam - c), s = normalize(vec3(f.z, 0.0, -f.x)), u = cross(f, s);
        float roll = (r2 - 0.5) * 1.5 + (0.07 + 0.16*gustAt(c.xz)) * sin(uTime*(1.7+1.6*r) + r*40.0);
        vec2 q = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * position.xy;
        if (r > 0.5) q.x = -q.x;
        vP = c + (s*q.x + u*q.y) * aP.w * 1.28 + f * (r2 - 0.5) * 0.12;
        // round shading: the cluster bulges out of the crown
        vN = normalize(aN.xyz + (s*position.x + u*position.y) * 0.9 + f*0.25);
        vec2 cell = vec2(mod(aL.w, 2.0), floor(aL.w * 0.5));
        vUv = (cell + vec2(position.x + 0.5, 0.5 - position.y)) * 0.5;
        vL = vec3(aL.xy / 255.0, r); vT = r2;
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL}
      uniform sampler2D uAtlas; varying vec2 vUv; varying vec3 vP, vN, vL; varying float vT;
      void main(){
        vec4 t = texture2D(uAtlas, vUv);
        // keep coverage when the mip chain averages it away
        float a = t.a * (1.0 + 0.35 * max(0.0, log2(max(length(dFdx(vUv)), length(dFdy(vUv))) * 1024.0)));
        a = (a - 0.45) / max(fwidth(a), 0.05) + 0.5;
        if (a < 0.1) discard;
        vec3 alb = t.rgb * t.rgb * 1.45;
        alb *= mix(vec3(0.74, 0.72, 0.92), vec3(1.06, 0.90, 1.02), vL.z);
        vec3 n = normalize(vN), v = normalize(uCam - vP);
        float sun = vL.x * vL.x * 0.9 + vL.x * 0.25, sky = vL.y;
        float nl = max(dot(n, uSun) * 0.65 + 0.35, 0.0);
        float thru = pow(max(dot(-v, uSun), 0.0), 3.0);
        vec3 col = alb * (uAmb * (0.12 + 0.95*sky) * (0.72 + 0.28*n.y) + uSunCol * (sun * nl * 0.82 + thru * (0.06 + sun*0.55) * vec3(1.15, 0.80, 1.05)));
        // two spots in the grass light it from below at night
        vec3 A = vec3(-10.9, -0.2, -28.2) - vP, B = vec3(-6.9, -0.2, -28.6) - vP;
        float da = dot(A, A), db = dot(B, B);
        col += alb * vec3(1.0, 0.66, 0.46) * uLamp * 15.0 * (0.35 + 0.65*sky) * (max(dot(n, A)/sqrt(da)*0.5 + 0.5, 0.0)/(da + 2.0) + max(dot(n, B)/sqrt(db)*0.5 + 0.5, 0.0)/(db + 2.0));
        gl_FragColor = vec4(aerial(col, vP), clamp(a, 0.0, 1.0));
      }`,
    });
    return [g, m];
  }, [outdoor, atlas, bin]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
};

/** Petals always letting go of the tree, and a shower of them when someone shakes it. */
const Petals = ({ outdoor, count }: { outdoor: Outdoor; count: number }) => {
  const [geo, mat] = useMemo(() => {
    const g = quad();
    const r = rand(8);
    const a = new Float32Array(count * 8);
    const b = new Float32Array(count * 8);
    for (let i = 0; i < count * 2; i++) {
      const w = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * 6.2;
      a.set([-9.2 + Math.cos(w) * d, 1.6 + r() * 5.6 * (1 - d / 9), -30 + Math.sin(w) * d * 0.8, r()], i * 4);
      b.set([r(), r(), r(), i < count ? 0 : 1], i * 4);
    }
    g.setAttribute("aP", new InstancedBufferAttribute(a, 4));
    g.setAttribute("aR", new InstancedBufferAttribute(b, 4));
    g.instanceCount = count * 2;
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uShakeAt: U.uShakeAt },
      side: DoubleSide,
      vertexShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}
      attribute vec4 aP, aR; uniform float uShakeAt; varying vec3 vP, vN; varying float vR; varying vec2 vQ;
      void main(){
        float life = 9.0 + 7.0*aR.x, age = aR.w < 0.5 ? mod(uTime + aP.w*life, life) : uTime - uShakeAt - aR.y*1.3;
        if (age < 0.0 || age > life) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
        float fall = 0.42 + 0.35*aR.z, g = gustAt(aP.xz);
        vec3 c = aP.xyz;
        c.xz += WIND * age * (0.25 + 0.35*aR.x) + WIND * g * 0.4;
        float ph = age*(1.3+aR.y) + aR.z*40.0;
        c += vec3(sin(ph), 0.0, cos(ph*0.83)) * (0.22 + 0.25*aR.x) * min(age, 1.0);
        float ground = terrainH(c.xz) + 0.03 + 0.10*aR.y;
        c.y -= fall*age + 0.12*sin(ph*1.7); float down = step(c.y, ground); c.y = max(c.y, ground);
        // tumble until it lands
        float k = mix(age*(2.0+3.0*aR.z), aR.z*20.0, down) + aR.x*30.0;
        vec3 e1 = vec3(cos(k), down > 0.5 ? 0.0 : sin(k*1.3)*0.8, sin(k)), e2 = normalize(cross(e1, vec3(sin(k*0.7), 0.6, cos(k*0.9))));
        if (down > 0.5) e2 = normalize(cross(e1, vec3(0.0, 1.0, 0.0)));
        float s = (0.030 + 0.022*aR.y) * smoothstep(0.0, 0.5, age) * smoothstep(life, life - 1.5, age);
        vP = c + (e1*position.x + e2*position.y*0.75) * s; vN = cross(normalize(e1), e2); vR = aR.x; vQ = position.xy * 2.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL} varying vec3 vP, vN; varying float vR; varying vec2 vQ;
      void main(){
        if (length(vQ * vec2(1.0 + 0.45*vQ.y, 1.0)) > 0.96) discard;
        vec3 alb = mix(vec3(0.30,0.15,0.60), vec3(0.52,0.30,0.74), vR), v = normalize(uCam - vP);
        float nl = abs(dot(normalize(vN), uSun)), sun = mix(0.55, 1.0, smoothstep(5.0, 9.0, length(vP.xz - vec2(-9.0,-30.0))));
        vec3 col = alb * (uAmb*0.8 + uSunCol*sun*(0.25 + 0.5*nl + 0.8*pow(max(dot(-v,uSun),0.0),3.0)) + vec3(1.0,0.66,0.4)*uLamp*0.35);
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor, count]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} layers={1} />;
};

export const Jacaranda = ({ outdoor, petals }: { outdoor: Outdoor; petals: number }) => {
  const { scene: model } = useGLTF(file("tree.glb"));
  const scene = useMemo(() => {
    const s = model.clone(true);
    s.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const m = (o.material = (o.material as MeshStandardMaterial).clone());
      m.side = DoubleSide;
      m.roughness = 0.8;
      m.metalness = 0;
      bake(m, { bark: true, sway: "treeSway(p)", reflect: 0.15 });
    });
    return s;
  }, [model]);
  return (
    <>
      <primitive object={scene} />
      <Crown outdoor={outdoor} />
      <Petals outdoor={outdoor} count={petals} />
    </>
  );
};
