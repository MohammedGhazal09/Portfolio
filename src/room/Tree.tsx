import { useGLTF, useTexture } from "@react-three/drei";
import { useLoader } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { BufferAttribute, DoubleSide, FileLoader, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, type MeshStandardMaterial, NoColorSpace, type Object3D, Ray, ShaderMaterial, Vector3 } from "three";
import { bake } from "./baked";
import { file } from "./files";
import { bench, OUTDOOR_GLSL, rand, type Outdoor } from "./outdoor";
import { SUN, TERRAIN_GLSL, U } from "./world";

const quad = () => {
  const g = new InstancedBufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};

/** Columns and rows of bloom.webp, and how much brighter a panicle is lit from the front than from behind. Both written by art/trees.py bloom. */
const CELLS = [4, 2];
const FRONT = 0.95;

/** The crown: thousands of panicles that know how much sun and sky reach them. Each picture was lit from five sides, so the sun of the moment can light it again. */
const Crown = ({ outdoor }: { outdoor: Outdoor }) => {
  const [atlas, lit] = useTexture([file("bloom.webp"), file("bloom_lit.webp")]);
  const bin = useLoader(FileLoader, file("bloom.bin"), (l) => l.setResponseType("arraybuffer")) as ArrayBuffer;
  const [geo, mat] = useMemo(() => {
    for (const t of [atlas, lit]) {
      t.colorSpace = NoColorSpace;
      t.flipY = false;
      t.anisotropy = 4;
      t.needsUpdate = true;
    }
    const box = new Float32Array(bin, 0, 6);
    const n = (bin.byteLength - 24) / 16;
    const g = quad();
    g.setAttribute("aP", new InstancedBufferAttribute(new Uint16Array(bin, 24, n * 4), 4, true));
    g.setAttribute("aN", new InstancedBufferAttribute(new Int8Array(bin, 24 + n * 8, n * 4), 4, true));
    g.setAttribute("aL", new InstancedBufferAttribute(new Uint8Array(bin, 24 + n * 12, n * 4), 4));
    g.instanceCount = n;
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uAtlas: { value: atlas }, uLit: { value: lit }, uLo: { value: box.slice(0, 3) }, uHi: { value: box.slice(3) } },
      side: DoubleSide,
      alphaToCoverage: true,
      vertexShader: `${OUTDOOR_GLSL}
      attribute vec4 aP, aN, aL; uniform vec3 uLo, uHi;
      varying vec2 vUv; varying vec3 vP, vN, vL, vK;
      void main(){
        vec3 c = mix(uLo, uHi, aP.xyz); float r = aL.z / 255.0, r2 = aN.w * 0.5 + 0.5;
        c += treeSway(c);
        // faces whoever looks at it
        vec3 f = normalize(uCam - c), s = vec3(f.z, 0.0, -f.x) / max(length(f.xz), 1e-4), u = cross(f, s);
        float roll = (r2 - 0.5) * 1.5 + (0.07 + 0.16*gustAt(c.xz)) * sin(uTime*(1.7+1.6*r) + r*40.0), flip = r > 0.5 ? -1.0 : 1.0;
        float co = cos(roll), si = sin(roll);
        vec2 q = mat2(co, si, -si, co) * position.xy; q.x *= flip;
        vP = c + (s*q.x + u*q.y) * aP.w * 1.28 + f * (r2 - 0.5) * 0.12;
        // the light as the picture sees it: turned and mirrored back
        vec3 L = keyLight(); vec2 l = mat2(co, -si, si, co) * vec2(dot(L, s)*flip, dot(L, u));
        vL = vec3(l, dot(L, f));
        vN = normalize(aN.xyz + (s*position.x + u*position.y) * 0.9 + f*0.25);
        vec2 cell = vec2(mod(aL.w, ${CELLS[0]}.0), floor(aL.w / ${CELLS[0]}.0));
        vUv = (cell + vec2(position.x + 0.5, 0.5 - position.y)) / vec2(${CELLS[0]}.0, ${CELLS[1]}.0);
        vK = vec3(aL.xy / 255.0, r);
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL}
      uniform sampler2D uAtlas, uLit; varying vec2 vUv; varying vec3 vP, vN, vL, vK;
      void main(){
        vec4 t = texture2D(uAtlas, vUv);
        // keep coverage when the mip chain averages it away
        float a = t.a * (1.0 + 0.3 * max(0.0, log2(max(length(dFdx(vUv*vec2(${CELLS[0] * 512}.0, ${CELLS[1] * 512}.0))), length(dFdy(vUv*vec2(${CELLS[0] * 512}.0, ${CELLS[1] * 512}.0)))))));
        a = (a - 0.42) / max(fwidth(a), 0.05) + 0.5;
        if (a < 0.1) discard;
        vec3 l = texture2D(uLit, vUv).rgb, v = normalize(uCam - vP), n = normalize(vN), L = keyLight();
        vec3 alb = t.rgb * t.rgb * mix(vec3(0.80, 0.78, 0.96), vec3(1.08, 0.92, 1.02), vK.z);
        // sky: how deep in its own panicle, then how deep in the crown. Sun: from which side, then through how much of the crown
        float sky = l.g * l.g * 1.2, side = 0.3 * sky;
        float sun = max(1.0 + vL.x*(l.r*2.0 - 1.0) + 2.0*vL.y*(l.b*2.0 - 1.0) + vL.z*${FRONT.toFixed(2)}, 0.0) * side;
        float thru = pow(max(dot(-v, L), 0.0), 3.0) * sky * 0.4;
        vec3 col = alb * (uAmb * sky * (0.18 + 0.9*vK.y) + uSunCol * vK.x * (sun * (0.75 + 0.5*max(dot(n, L), 0.0)) + thru * vec3(1.15, 0.85, 1.05)));
        // two spots in the grass light it from below at night
        vec3 A = vec3(-10.9, -0.2, -28.2) - vP, B = vec3(-6.9, -0.2, -28.6) - vP;
        float da = dot(A, A), db = dot(B, B);
        // what the sun lights from above, they light from below; the inside of the crown stays darker
        float below = max(1.0 - 2.0*(l.b*2.0 - 1.0), 0.15) * sky * (0.5 + 0.5*vK.y);
        col += alb * vec3(1.0, 0.66, 0.46) * uLamp * 13.0 * below * (max(dot(n, A)/sqrt(da)*0.5 + 0.5, 0.0)/(da + 2.0) + max(dot(n, B)/sqrt(db)*0.5 + 0.5, 0.0)/(db + 2.0));
        gl_FragColor = vec4(aerial(col, vP), clamp(a, 0.0, 1.0));
      }`,
    });
    return [g, m];
  }, [outdoor, atlas, lit, bin]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} />;
};

/** For points under the jacaranda, whether the sun of the bake reaches them past its wood: what the seat of the bench shows. */
const sunlit = (wood: Object3D, at: Vector3[]) => {
  const lit = at.map(() => 1), rays = at.map((p) => new Ray(p, SUN)), mid = new Vector3(), q = new Vector3(), v = [new Vector3(), new Vector3(), new Vector3()];
  at.forEach((p) => mid.addScaledVector(p, 1 / at.length));
  wood.updateMatrixWorld(true);
  wood.traverse((o) => {
    if (!(o instanceof Mesh) || !o.geometry.index || !at.length) return;
    const pos = o.geometry.attributes.position, ix = o.geometry.index.array, w = new Float32Array(pos.count * 3), near = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      q.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).toArray(w, i * 3);
      // only wood within 1.4 m of the way from the points to the sun can be in it
      q.sub(mid);
      near[i] = q.dot(SUN) > -0.5 && q.addScaledVector(SUN, -q.dot(SUN)).lengthSq() < 2 ? 1 : 0;
    }
    for (let t = 0; t < ix.length; t += 3) {
      if (!near[ix[t]] && !near[ix[t + 1]] && !near[ix[t + 2]]) continue;
      for (let k = 0; k < 3; k++) v[k].fromArray(w, ix[t + k] * 3);
      rays.forEach((r, k) => lit[k] && r.intersectTriangle(v[0], v[1], v[2], false, q) && (lit[k] = 0));
    }
  });
  return lit;
};

/** Petals always letting go of the tree, a shower of them when someone shakes it, and the carpet they have left on the grass. */
const Petals = ({ outdoor, count, wood }: { outdoor: Outdoor; count: number; wood: Object3D }) => {
  const [most] = useState(count);
  const [geo, mat] = useMemo(() => {
    const g = quad();
    const r = rand(8);
    const a = new Float32Array(most * 40);
    const b = new Float32Array(most * 40);
    const seat: number[] = [];
    for (let i = 0; i < most * 10; i++) {
      // of every ten, one falls, one waits for someone to shake the tree, the others lie in the grass
      const kind = Math.min(i % 10, 2);
      const w = r() * Math.PI * 2;
      const d = kind < 2 ? Math.sqrt(r()) * 6.2 : r() ** 0.7 * 8.5;
      a.set(kind < 2 ? [-9.2 + Math.cos(w) * d, 1.6 + r() * 5.6 * (1 - d / 9), -30 + Math.sin(w) * d * 0.8, r()] : [-8.6 + Math.cos(w) * d, 0, -29.2 + Math.sin(w) * d * 0.9, r()], i * 4);
      b.set([r(), r(), r(), kind], i * 4);
      if (kind === 2 && bench(a[i * 4], a[i * 4 + 2]) < -0.02) seat.push(i);
    }
    // those on the seat keep its baked light: sun unless a limb stands in the way
    sunlit(wood, seat.map((i) => new Vector3(a[i * 4], 0.03, a[i * 4 + 2]))).forEach((l, k) => (a[seat[k] * 4 + 3] = l));
    g.setAttribute("aP", new InstancedBufferAttribute(a, 4));
    g.setAttribute("aR", new InstancedBufferAttribute(b, 4));
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uShakeAt: U.uShakeAt },
      side: DoubleSide,
      vertexShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}
      attribute vec4 aP, aR; uniform float uShakeAt; varying vec3 vP, vN; varying float vR; varying vec2 vQ; varying vec4 vGL;
      void main(){
        float g = gustAt(aP.xz), down = 1.0, even = 0.0, s = 0.030 + 0.022*aR.y, k = aR.z*20.0 + aR.x*30.0;
        vec3 c = aP.xyz;
        if (aR.w > 1.5) {
          // caught somewhere between the soil and the tips of the grass, and stirring with it
          float y = aP.w*growMask(c.xz);
          c.y = terrainH(c.xz) + 0.02 + 0.24*y; c.xz += (WIND*(0.03 + 0.10*g) + 0.01*sin(uTime*2.3 + k))*y;
          // some lie on the bench
          if (bench(aP.xz) < -0.02) { c = vec3(aP.x, 0.026, aP.z); even = 1.0; }
        } else {
          float life = 9.0 + 7.0*aR.x, age = aR.w < 0.5 ? mod(uTime + aP.w*life, life) : uTime - uShakeAt - aR.y*1.3;
          if (age < 0.0 || age > life) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
          float fall = 0.42 + 0.35*aR.z;
          c.xz += WIND * age * (0.25 + 0.35*aR.x) + WIND * g * 0.4;
          float ph = age*(1.3+aR.y) + aR.z*40.0;
          c += vec3(sin(ph), 0.0, cos(ph*0.83)) * (0.22 + 0.25*aR.x) * min(age, 1.0);
          float ground = terrainH(c.xz) + 0.03 + 0.10*aR.y;
          c.y -= fall*age + 0.12*sin(ph*1.7); down = step(c.y, ground); c.y = max(c.y, ground);
          // tumble until it lands
          k = mix(age*(2.0+3.0*aR.z), aR.z*20.0, down) + aR.x*30.0;
          s *= smoothstep(0.0, 0.5, age) * smoothstep(life, life - 1.5, age);
        }
        s *= smoothstep(0.25, 0.7, distance(c, uCam)); // one right at the eye would fill the screen
        vec3 e1 = vec3(cos(k), down > 0.5 ? 0.35*sin(k*3.0)*(1.0-even) : sin(k*1.3)*0.8, sin(k)), e2 = normalize(cross(e1, vec3(sin(k*0.7), 0.6, cos(k*0.9))));
        if (down > 0.5) e2 = normalize(cross(e1, vec3(0.3*sin(k*5.0)*(1.0-even), 1.0, 0.0)));
        vGL = down > 0.5 ? groundLight(c.xz) : vec4(mix(0.55, 1.0, smoothstep(5.0, 9.0, length(c.xz - vec2(-9.0,-30.0)))), vec3(1.0,0.66,0.4)*uLamp*0.35);
        if (even > 0.5) vGL.x = aP.w; // on the seat: its sun, worked out once against the limbs
        vP = c + (e1*position.x*0.6 + e2*position.y) * s; vN = cross(normalize(e1), e2); vR = aR.x; vQ = position.xy * 2.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL} varying vec3 vP, vN; varying float vR; varying vec2 vQ; varying vec4 vGL;
      void main(){
        // a fallen trumpet: a narrow pale tube that opens into five violet lobes
        float w = 0.24 + 0.56*smoothstep(-0.9, 0.65, vQ.y), x = vQ.x / w;
        if (abs(x) > 1.0 || vQ.y > 0.84 + 0.12*cos(vQ.x*8.0 + vR*3.0) || vQ.y < -0.97) discard;
        vec3 alb = mix(vec3(0.62,0.52,0.70), mix(vec3(0.32,0.14,0.54), vec3(0.52,0.30,0.68), vR), smoothstep(-0.8, 0.1, vQ.y));
        alb *= (0.72 + 0.32*sqrt(max(1.0 - x*x, 0.0))) * (1.0 - 0.2*smoothstep(0.12, 0.0, abs(x))*step(0.0, vQ.y));
        vec3 v = normalize(uCam - vP);
        float nl = abs(dot(normalize(vN), uSun));
        vec3 col = alb * (uAmb*0.8 + uSunCol*vGL.x*(0.25 + 0.5*nl + 0.8*pow(max(dot(-v,uSun),0.0),3.0)) + vGL.yzw);
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor, most, wood]);
  useEffect(() => void (geo.instanceCount = Math.min(count, most) * 10), [geo, count, most]);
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
      for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = 8; // the trunk is mostly seen at a slant
      bake(m, { bark: true, sway: "treeSway(p)", reflect: 0.15 });
    });
    return s;
  }, [model]);
  return (
    <>
      <primitive object={scene} />
      <Crown outdoor={outdoor} />
      <Petals outdoor={outdoor} count={petals} wood={scene} />
    </>
  );
};
