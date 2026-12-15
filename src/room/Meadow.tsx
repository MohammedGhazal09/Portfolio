import { useTexture } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  NoColorSpace,
  PlaneGeometry,
  RepeatWrapping,
  ShaderMaterial,
  SRGBColorSpace,
} from "three";
import { file } from "./files";
import { FarTrees, Mountains } from "./Horizon";
import { Jacaranda } from "./Tree";
import { OUTDOOR_GLSL, rand, useOutdoor, type Outdoor } from "./outdoor";
import { HIGH, type Quality } from "./quality";
import { TERRAIN_GLSL, terrain, U } from "./world";

/** Albedo of the meadow seen as a whole. Ground, far tufts and near tips all agree on it, so layers melt into each other. */
const MEADOW_GLSL = /* glsl */ `
vec3 meadowColor(vec2 p){
  float big = n21(p*0.021+5.0), mid = n21(p*0.13), dry = smoothstep(0.50,0.82,n21(p*0.033+7.0));
  vec3 c = mix(vec3(0.070,0.165,0.028), vec3(0.165,0.265,0.045), big) * (0.78+0.44*mid);
  return mix(c, vec3(0.33,0.29,0.115), dry*0.42);
}
// where flowers grow and which kind: the drawn flowers and the far blade tips read the same fields, so a patch stays put as you walk
float bloomPatch(vec2 p){ return smoothstep(0.40, 0.70, n21(p*0.12+11.0)); }
float bloomKind(vec2 p, float r){ float k = n21(p*0.09+31.0) + (r-0.5)*0.24; return k < 0.38 ? 0.0 : k < 0.52 ? 1.0 : k < 0.64 ? 2.0 : 3.0; }
// a head seen from afar: petals and heart in one colour
vec3 bloomFar(float kind){ return kind < 0.5 ? vec3(0.86,0.82,0.66) : kind < 1.5 ? vec3(0.36,0.17,0.60) : kind < 2.5 ? vec3(0.92,0.62,0.04) : vec3(0.70,0.07,0.03); }
// gives growMask a ragged rim: tufts lean into the path, bare spots bite into the grass
float ragged(vec2 p, float g){
  return clamp(g + (n21(p*2.9)*0.6 + n21(p*8.3)*0.4 - 0.5) * 3.2*g*(1.0-g), 0.0, 1.0);
}
`;

/* ------------------------------------------------------------------ terrain */
const Terrain = ({ outdoor }: { outdoor: Outdoor }) => {
  const [tex, sward] = useTexture([file("grass.webp"), file("sward.webp")]);
  const [geo, mat] = useMemo(() => {
    for (const t of [tex, sward]) {
      t.wrapS = t.wrapT = RepeatWrapping;
      t.anisotropy = 8;
    }
    tex.colorSpace = SRGBColorSpace;
    sward.colorSpace = NoColorSpace;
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
      uniforms: { ...outdoor, uTex: { value: tex }, uSward: { value: sward } },
      side: DoubleSide,
      vertexShader: `varying vec3 vP, vN; void main(){ vP = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}${MEADOW_GLSL}
      uniform sampler2D uTex, uSward; varying vec3 vP, vN;
      void main(){
        float fp = footprint(vP.xz);
        if (fp < -0.17) discard; // hole under the house and terrace
        vec3 n = normalize(vN), v = uCam - vP;
        float d = length(v), eye = 1.0 - smoothstep(6.0, 16.0, d); v /= d;
        // litter on bare soil; a second look a little towards the sun gives each leaf a lit and a shaded edge
        vec2 uv = vP.xz*0.42, to = normalize(uSun.xz);
        vec3 t = texture2D(uTex, uv).rgb;
        float l = dot(t, vec3(0.33)), bump = (l - dot(texture2D(uTex, uv + to*0.0022).rgb, vec3(0.33))) * eye;
        vec3 soil = mix(vec3(l), t, 0.55)*vec3(0.36,0.34,0.26) * clamp(1.0 + 3.5*bump, 0.5, 1.6);
        // what lies between the blades: a picture of short grass whose gaps are dark, and from afar only its colour
        vec3 u = texture2D(uSward, vP.xz/1.5).rgb; u *= u;
        float g = ragged(vP.xz, growMask(vP.xz)), under = smoothstep(0.10,0.55,g)*(1.0-smoothstep(9.0,40.0,d));
        vec3 grassC = meadowColor(vP.xz) * vec3(0.86,0.90,0.95) * mix(u/vec3(0.201,0.331,0.067), vec3(1.0), smoothstep(8.0,40.0,d));
        // grass wins over soil blade by blade
        vec3 alb = mix(soil, grassC, smoothstep(0.30, 0.50, g + (u.g-0.33)*0.9*eye));
        // jacaranda petals: one per cell, turned and shifted
        float pr = length(vP.xz - vec2(-8.0,-28.6)), w = clamp(4.0*length(fwidth(vP.xz*24.0)), 0.01, 1.0);
        if (pr < 10.0) {
          vec2 pq = vP.xz*24.0, id = floor(pq), o = fract(pq) - 0.5 - 0.4*(vec2(h21(id+3.1), h21(id+7.7)) - 0.5);
          float a = 6.2832*h21(id+11.3); o = mat2(cos(a), sin(a), -sin(a), cos(a))*o;
          float e = length(o*vec2(2.5, 4.2 + 3.0*o.x));
          float petal = step(0.42 + 0.5*smoothstep(1.0,9.0,pr), h21(id)) * (1.0 - smoothstep(1.0-w, 1.0+w, e)) * smoothstep(10.0,5.0,pr);
          alb = mix(alb, mix(vec3(0.33,0.15,0.44), vec3(0.56,0.36,0.62), h21(id+19.0)) * (0.75 + 0.5*smoothstep(-0.5,0.5,o.x)), petal);
        }
        vec4 gl = groundLight(vP.xz);
        float nl = max(dot(n, uSun), 0.0)*0.75+0.12;
        float back = pow(max(dot(-v, uSun), 0.0), 3.0) * 0.6;
        vec3 col = alb * (uAmb*(0.55+0.45*n.y)*mix(0.4, 1.0, smoothstep(-0.1,1.1,fp)) + uSunCol*gl.x*(nl + back) + gl.yzw*2.2);
        col *= (1.0 - 0.6*under) * (1.0 - 0.45*texture2D(uGrove, vP.xz/SHADE_SIZE + 0.5).g); // shade of the blades above, and of the trees
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor, tex, sward]);
  // after the grass, which hides most of it
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={1} />;
};

/** Stone ledge under the side windows, on top of the open plinth. */
const Ledges = ({ outdoor }: { outdoor: Outdoor }) => {
  const [geo, mat] = useMemo(
    () => [
      new BoxGeometry(0.27, 0.05, 2.02),
      new ShaderMaterial({
        uniforms: { ...outdoor },
        vertexShader: `varying vec3 vP; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: `${OUTDOOR_GLSL} varying vec3 vP;
        void main(){
          vec3 alb = vec3(0.28,0.24,0.19) * (0.7 + 0.3*n21(vP.xz*9.0) + 0.3*n21(vP.xz*37.0));
          vec4 gl = groundLight(vP.xz);
          gl_FragColor = vec4(alb * (uAmb*0.45 + uSunCol*gl.x*0.4 + gl.yzw), 1.0);
        }`,
      }),
    ],
    [outdoor],
  );
  return [-4.635, 4.635].map((x) => <mesh key={x} geometry={geo} material={mat} position={[x, -0.15, -2.49]} />);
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
  thick?: number; // wider blades, where fewer of them cover the same ground
  inner: number; // layer fades in beyond this distance
  seed: number;
};
const GrassLayer = ({ outdoor, count, size, seg, tuft, height, width, thick = 1, inner, seed }: LayerProps) => {
  // a slower tier draws fewer of the same blades: building them again in mid-walk would stall it
  const [most] = useState(count);
  const [geo, mat] = useMemo(() => {
    const tips = inner >= 20;
    const g = bladeGeometry(seg, tuft);
    const r = rand(seed);
    const a = new Float32Array(most * 4);
    for (let i = 0; i < most; i++) a.set([r() * size, r() * size, r(), r()], i * 4);
    g.setAttribute("aI", new InstancedBufferAttribute(a, 4));
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uFeet: U.uFeet, uThick: { value: 1 } },
      side: DoubleSide,
      vertexShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}${MEADOW_GLSL}
      attribute vec4 aI; uniform vec3 uFeet[8]; uniform float uThick;
      varying vec3 vP, vN, vTip; varying vec4 vGL, vB${tips ? ", vF" : ""};
      void main(){
        gl_Position = vec4(2.0,2.0,2.0,1.0);
        vec2 c = uCam.xz;
        // blades live on a world-fixed wrap-around tile that sits mostly in front of the camera
        vec2 look = -vec2(viewMatrix[0][2], viewMatrix[2][2]);
        vec2 cc = c + look / max(length(look), 0.2) * ${(size * 0.36).toFixed(2)};
        vec2 p = mod(aI.xy - cc, ${size.toFixed(1)}) - ${(size / 2).toFixed(1)} + cc;
        vec2 e2 = abs(p - cc);
        float r = aI.z, r2 = aI.w;
        float ang = r*6.2831 + position.z*2.4;
        ${tuft > 1 ? `p += vec2(cos(ang*1.7), sin(ang*1.7)) * ${(width * 5).toFixed(3)}*uThick * (0.3+fract(r2*13.0+position.z*0.37));` : ""}
        float d = length(p - c);
        // every blade has its own reach: the layer thins out into the next one instead of ending in a line
        float rank = fract(r*71.3 + position.z*0.31), reach = ${size.toFixed(1)}*mix(0.22, 0.70, rank);
        float edge = (1.0 - smoothstep(reach*0.86, reach, d)) * (1.0 - smoothstep(0.0, ${(size * 0.04).toFixed(2)}, max(e2.x, e2.y) - ${size.toFixed(1)}*mix(0.39, 0.46, rank)));
        ${inner > 0 ? `float from = ${inner.toFixed(1)}*mix(0.5, 1.5, fract(r2*53.7 + position.z*0.43)); edge *= smoothstep(from*0.75, from, d);` : ""}
        if (edge < 0.02) return;
        // out of the picture: done before the costly part
        float y0 = terrainH(p);
        vec4 at = projectionMatrix * viewMatrix * vec4(p.x, y0 + 0.2, p.y, 1.0);
        if (abs(at.x) > at.w + 0.7*projectionMatrix[0][0] || abs(at.y) > at.w + 0.7*projectionMatrix[1][1]) return;
        // the rim of the meadow loses blades first, height second
        float bare = growMask(p), g = ragged(p, bare), grow = mix(0.35, 1.0, smoothstep(0.25, 0.95, g)) * smoothstep(0.17, 0.50, bare) * step(fract(r2*37.7 + position.z*0.23)*0.9 + 0.04, g*1.5) * edge;
        float clump = n21(p*0.55), patchy = n21(p*0.07+3.0);
        float top = ${height.toFixed(3)} * 1.32 * (0.6+0.75*clump) * (0.75+0.5*patchy) * grow;
        float h = top * (0.30 + 0.70*r2);
        if (h < 0.01) return;
        float t = position.y;
        // wind: slow rolling gusts plus flutter
        vec2 wd = WIND;
        float gust = gustAt(p);
        float fl = sin(uTime*(2.2+1.8*r) + r*40.0 + dot(p,wd)*1.2) * 0.12;
        // feet press blades down and part them; they stand up again slowly
        vec2 part = vec2(0.0); float pressed = 0.0;
        ${inner < 20 ? `if (d < 9.0) for (int i = 0; i < 8; i++) {
          vec2 f = p - uFeet[i].xy; float q = uFeet[i].z * smoothstep(0.62, 0.10, length(f));
          part += f / (length(f) + 0.02) * q; pressed = max(pressed, q);
        }` : ""}
        h *= 1.0 - 0.5*pressed;
        // short blades lie lower, long ones nod
        float bend = 0.14 + 0.26*(1.0-r2) + 0.40*fract(r2*17.3)*r2 + gust*0.55 + fl*(0.4+gust);
        vec2 dir = normalize(mix(vec2(cos(ang),sin(ang)), wd, 0.25+0.55*gust));
        // nothing grows through the seat of the bench, nor leans in over it from beside it
        vec2 lean = dir*bend*h;
        float seat = bench(p);
        if (seat < 1.6) seat = min(seat, min(bench(p + lean*0.36), bench(p + lean)));
        h = min(h, 0.30 + 3.0*max(seat, 0.0));
        float cv = t*t;
        vec3 q;
        vec2 side = vec2(-sin(ang), cos(ang));
        float straw = step(0.94 - 0.10*patchy, fract(r*313.7 + position.z*0.57));
        float w = ${width.toFixed(4)}*uThick * (0.62+0.76*fract(r*29.3)) * (1.0 - 0.35*straw) * (1.0 + d*${inner > 0 ? "0.04" : "0.06"});
        q.xz = p + side*position.x*w + (dir*bend + part*1.1)*cv*h;
        q.y = y0 + h*t*(1.0 - 0.22*bend*cv) - 0.02;
        // fresh, bluish and straw blades side by side; far away they blend into one colour
        float mixed = 1.0 - smoothstep(12.0, 60.0, d);
        vec3 tint = mix(vec3(1.36,1.28,1.22), mix(vec3(0.95,1.08,1.45), vec3(1.62,1.46,1.10), r), mixed);
        vTip = meadowColor(p) * tint;
        vTip = mix(vTip, vec3(0.40,0.31,0.14), straw*0.8*mixed) * (1.06 + gust*0.16);
        ${tips ? `// past the drawn flowers a blade here and there wears one at its tip, so their patches go on into the distance; only the top half shows it
        float pick = fract(r*97.13 + position.z*0.61); vF = vec4(0.0);
        if (t > 0.4 && pick < 0.25 && d > 24.0 && pick < 0.25*bloomPatch(p)*smoothstep(24.0, 44.0, d))
          vF = vec4(bloomFar(bloomKind(p, fract(r*7.31))), 0.75 - 0.45*smoothstep(0.55, 0.9, uNight)); // most close for the night` : ""}
        vP = q; vB = vec4(t, (0.30 + 0.70*r2)*t, position.x*2.0/max(1.0 - t*t*0.92, 0.2), gust);
        vec3 nf = normalize(vec3(cos(ang), 0.35, sin(ang)));
        vN = normalize(mix(nf + vec3(side.x,0.0,side.y)*position.x*0.9, vec3(0.0,1.0,0.0), 0.35));
        vGL = groundLight(p);
        gl_Position = projectionMatrix * viewMatrix * vec4(q,1.0);
      }`,
      // vB: how far up the blade, how far up the sward (0 in the thick of it, 1 above its neighbours), across the blade, gust
      fragmentShader: `${OUTDOOR_GLSL}
      varying vec3 vP, vN, vTip; varying vec4 vGL, vB${tips ? ", vF" : ""};
      void main(){
        float t = clamp(vB.x, 0.0, 1.0), lid = clamp(vB.y, 0.0, 1.0);
        vec3 v = uCam - vP; float d = length(v), far = smoothstep(5.0, 45.0, d); v /= d;
        // from far away a tuft must read as meadow, not as a dot with a dark root
        vec3 alb = vTip * mix(mix(vec3(0.34,0.38,0.28), vec3(0.70,0.74,0.66), far), vec3(mix(1.0,0.82,far)), pow(t, 0.8));
        ${tips ? "alb = mix(alb, vF.rgb, vF.a*smoothstep(0.55, 0.72, t));" : ""}
        // folded along the rib: one half turns away from the light
        float eye = 1.0 - smoothstep(2.0, 6.0, d);
        alb *= 1.0 + eye*(0.22*smoothstep(-0.12,0.12,vB.z) - 0.12);
        vec3 n = normalize(vN), L = keyLight();
        if (dot(n,v) < 0.0) n = -n;
        float ao = mix(mix(0.22, 0.75, far), 1.0, smoothstep(0.0, 0.85, lid)), sun = vGL.x*ao;
        float nl = max(dot(n,L)*0.6+0.4, 0.0);
        float thru = pow(max(dot(-v,L), 0.0), 2.2)*t*1.75 + max(dot(-n,L), 0.0)*0.55*t;
        vec3 col = alb * (uAmb*ao*0.8 + uSunCol*sun*(nl*0.6 + thru*vec3(1.3,1.2,0.5)) + vGL.yzw*3.0*ao);
        // wax on the blades: the sky at a glancing angle, the sun where they bend over
        float gloss = lid*lid*exp(-d*0.03)*(0.7+0.9*vB.w);
        col += (uAmb*0.10*pow(1.0 - abs(dot(n,v)), 3.0) + uSunCol*vGL.x*pow(max(dot(n,normalize(L+v)), 0.0), 24.0)*(0.06+0.5*uNight)) * gloss;
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    return [g, m];
  }, [outdoor, most, size, seg, tuft, height, width, inner, seed]);
  useEffect(() => {
    geo.instanceCount = Math.min(count, most);
    mat.uniforms.uThick.value = thick;
  }, [geo, mat, count, most, thick]);
  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} layers={1} />;
};

/* ------------------------------------------------------------------ flowers */
/** Daisies, cranesbills, buttercups and poppies, and grass gone to seed where none of them grow. */
const Flowers = ({ outdoor, count }: { outdoor: Outdoor; count: number }) => {
  const [most] = useState(count);
  const [geo, mat] = useMemo(() => {
    const pos: number[] = [];
    const idx: number[] = [];
    // two crossed ribbons for the stem (y 0 to 1), then a disc for the head (y 2, centre and two rings)
    for (const [x, z] of [[1, 0], [0, 1]])
      for (let i = 0; i < 3; i++) {
        const s = pos.length / 3;
        pos.push(-x, i / 2, -z, x, i / 2, z);
        if (i < 2) idx.push(s, s + 1, s + 2, s + 1, s + 3, s + 2);
      }
    const S = 14;
    const c = pos.length / 3;
    pos.push(0, 2, 0);
    for (const r of [0.5, 1]) for (let i = 0; i < S; i++) pos.push(Math.cos((i / S) * Math.PI * 2) * r, 2, Math.sin((i / S) * Math.PI * 2) * r);
    for (let i = 0; i < S; i++) {
      const a = c + 1 + i;
      const b = c + 1 + ((i + 1) % S);
      idx.push(c, a, b, a, a + S, b + S, a, b + S, b);
    }
    const g = new InstancedBufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    const r = rand(77);
    const a = new Float32Array(most * 4);
    for (let i = 0; i < most; i++) a.set([r() * 56, r() * 56, r(), r()], i * 4);
    g.setAttribute("aI", new InstancedBufferAttribute(a, 4));
    const m = new ShaderMaterial({
      uniforms: { ...outdoor },
      side: DoubleSide,
      alphaToCoverage: true,
      vertexShader: `${OUTDOOR_GLSL}${TERRAIN_GLSL}${MEADOW_GLSL}
      attribute vec4 aI;
      varying vec3 vP, vSun, vEye; varying vec2 vH; varying vec4 vGL, vC; varying float vCup;
      void main(){
        gl_Position = vec4(2.0,2.0,2.0,1.0);
        vec2 c = uCam.xz;
        vec2 look = -vec2(viewMatrix[0][2], viewMatrix[2][2]);
        vec2 cc = c + look / max(length(look), 0.2) * 20.0;
        vec2 p = mod(aI.xy - cc, 56.0) - 28.0 + cc;
        float d = length(p-c), a = aI.z, b = aI.w, b2 = fract(b*7.0), b3 = fract(b*61.0);
        vec2 e2 = abs(p - cc);
        // each has its own reach, unrelated to its height, so they thin out into the far blade tips that carry their colour
        float reach = mix(20.0, 46.0, fract(a*83.0)), on = (1.0 - smoothstep(reach*0.8, reach, d)) * (1.0 - smoothstep(25.0, 28.0, max(e2.x,e2.y)));
        if (on < 0.02) return;
        float y0 = terrainH(p);
        vec4 at = projectionMatrix * viewMatrix * vec4(p.x, y0 + 0.3, p.y, 1.0);
        if (abs(at.x) > at.w + 0.6*projectionMatrix[0][0] || abs(at.y) > at.w + 0.6*projectionMatrix[1][1]) return;
        if (growMask(p) < 0.7 || bench(p) < 0.12) return;
        bool ear = a > bloomPatch(p)*0.95 + 0.03;
        if (ear && b2 > 0.06 + 0.50*smoothstep(0.42, 0.75, n21(p*0.06+23.0))) return;
        float kind = ear ? 4.0 : bloomKind(p, b);
        // x: radius of the head, y: depth of the cup, z: height
        vec3 form = kind < 0.5 ? vec3(0.027, -0.10, 0.39) : kind < 1.5 ? vec3(0.024, 0.20, 0.37) : kind < 2.5 ? vec3(0.0175, 0.50, 0.41) : kind < 3.5 ? vec3(0.034, 0.40, 0.44) : vec3(0.062, 0.0, 0.52);
        float shut = kind < 3.5 ? smoothstep(0.55, 0.9, uNight)*(0.35 + 0.5*a) : 0.0; // most of them close for the night
        // grown a little with distance so they do not break up into pixels, and their colour thinned a little with it, so a far patch does not grow louder
        float grow = 1.0 + d*0.025;
        float R = form.x * (0.72 + 0.56*fract(b*13.0)) * grow * on * (1.0 - 0.35*shut), cup = mix(form.y, 1.15, shut);
        float h = form.z * (0.75 + 0.5*b3) * on, t = min(position.y, 1.0);
        float gust = gustAt(p);
        vec2 lean = WIND*(0.04+0.16*gust) + 0.02*vec2(sin(uTime*2.6+a*50.0), cos(uTime*2.1+b*50.0)) + 0.09*(vec2(fract(a*23.0), fract(a*41.0)) - 0.5);
        vec3 q = vec3(p.x, y0 + h*t, p.y); q.xz += lean*t*t;
        vec3 v = normalize(uCam - q), n, s, u;
        vH = position.xz; vCup = cup; vC = vec4(0.07,0.14,0.03, -1.0);
        if (kind > 3.5) {
          // a plume that stands on its stalk and turns its width to whoever looks
          u = normalize(vec3(lean.x*2.0, h, lean.y*2.0)); vec3 sx = cross(u, v); s = sx / max(length(sx), 1e-4); n = cross(s, u);
          vC.rgb = vec3(0.24,0.23,0.09);
          if (position.y > 1.5) { q += (s*position.x*mix(0.17, 0.25, b2) + u*(position.z + 0.8))*R; vC = vec4(mix(vec3(0.46,0.41,0.20), vec3(0.42,0.29,0.19), b3), 4.0); }
        } else {
          // the face looks up, a little to the sun, and each its own way
          n = normalize(vec3(fract(a*19.0)-0.5, 0.85, fract(a*37.0)-0.5) + uSun*0.25 + vec3(lean.x, 0.0, lean.y)*1.2);
          s = normalize(cross(n, vec3(sin(b*40.0), 0.0, cos(b*40.0)))); u = cross(s, n);
          if (position.y > 1.5) {
            q += (s*position.x + u*position.z + n*cup*dot(vH,vH))*R;
            vec3 petal = kind < 0.5 ? vec3(0.90,0.89,0.85) : kind < 1.5 ? mix(vec3(0.27,0.12,0.66), vec3(0.42,0.17,0.58), b3) : kind < 2.5 ? vec3(0.95,0.66,0.03) : mix(vec3(0.72,0.045,0.022), vec3(0.82,0.13,0.03), b3);
            vC = vec4(mix(petal, meadowColor(p), 0.25 - 0.25/(grow*grow)), kind);
          }
        }
        if (position.y < 1.5) q += (abs(position.x) > 0.5 ? s*position.x : n*position.z) * 0.0021*(1.0 + d*0.04)*(1.3 - 0.5*t);
        // light and eye as the flower sees them
        vec3 L = keyLight();
        vSun = vec3(dot(L,s), dot(L,n), dot(L,u)); vEye = vec3(dot(v,s), dot(v,n), dot(v,u));
        vP = q; vGL = groundLight(p);
        gl_Position = projectionMatrix * viewMatrix * vec4(q,1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL}
      varying vec3 vP, vSun, vEye; varying vec2 vH; varying vec4 vGL, vC; varying float vCup;
      void main(){
        float al = 1.0, shade = 1.0, thin = 0.0, kind = vC.a; vec3 c = vC.rgb, n = vec3(0.0, 1.0, 0.0);
        float r = length(vH);
        if (kind > 3.5) {
          // spikelets up both sides of the plume
          float row = vH.y*9.0 - abs(vH.x)*1.6 + step(0.0, vH.x)*0.5, up = clamp(vH.y*0.5 + 0.5, 0.0, 1.0), tip = 1.0 - abs(fract(row)*2.0 - 1.0);
          float w = smoothstep(0.0, 0.30, up)*(1.15 - up)*(0.30 + 0.75*tip*(0.6 + 0.4*h21(vec2(floor(row), vC.r*90.0))));
          float e = w - abs(vH.x); al = clamp(e/max(fwidth(e), 1e-3) + 0.5, 0.0, 1.0);
          shade = 0.55 + 0.5*tip; thin = 1.0; n = normalize(vec3(vH.x*1.6, 0.8, 0.5));
        } else if (kind > -0.5) {
          // petals are cut out of the disc by angle: w is 1 along the middle of a petal and 0 between two
          float a = atan(vH.y, vH.x), N = kind < 0.5 ? 17.0 : kind < 2.5 ? 5.0 : 4.0, w = abs(cos(a*N*0.5));
          float len = 0.90 + 0.10*sin(a*3.0 + kind*2.0 + vC.r*40.0);
          float R = len*(kind < 0.5 ? mix(0.62, 1.0, smoothstep(0.0, 0.60, w)) : kind < 1.5 ? mix(0.30, 1.0, pow(w, 0.6)) : kind < 2.5 ? mix(0.66, 1.0, pow(w, 0.6)) : mix(0.78, 1.0, pow(w, 0.5)));
          float e = R - r, eye = kind < 0.5 ? 0.29 : kind < 1.5 ? 0.14 : kind < 2.5 ? 0.26 : 0.22;
          al = clamp(e/max(fwidth(e), 1e-3) + 0.5, 0.0, 1.0);
          float heart = smoothstep(eye + 0.03, eye - 0.03, r), fold = sin(a*N)*(kind < 0.5 ? 0.45 : 0.30);
          // the cup, each petal's own hollow, and the dome in the middle
          vec2 out2 = vH/max(r, 1e-3);
          n = normalize(vec3(-out2.x*2.0*vCup*r, 1.0, -out2.y*2.0*vCup*r) + (1.0-heart)*fold*vec3(out2.y, 0.0, -out2.x) + heart*0.9*r/eye*vec3(out2.x, 0.0, out2.y));
          float veins = 0.5 + 0.5*sin(a*N*(kind < 0.5 ? 3.0 : 7.0));
          if (kind < 0.5) c *= 0.93 + 0.07*veins;
          else if (kind < 1.5) c = mix(mix(c*1.2, vec3(0.74,0.66,0.84), smoothstep(0.40, 0.12, r)), c*0.55, veins*0.5*smoothstep(0.95, 0.2, r));
          else if (kind < 2.5) c *= mix(vec3(0.80,0.66,0.6), vec3(1.0), smoothstep(0.2, 0.6, r));
          else c = mix(c, vec3(0.035,0.015,0.03), smoothstep(0.50, 0.28, r + 0.10*(1.0-w))*0.92) * (0.88 + 0.12*veins);
          vec3 mid = kind < 0.5 ? vec3(0.82,0.46,0.02) : kind < 1.5 ? vec3(0.62,0.60,0.34) : kind < 2.5 ? vec3(0.72,0.50,0.03) : vec3(0.05,0.07,0.04);
          c = mix(c, mid*(0.55 + 0.75*h21(floor(vH*(kind < 0.5 ? 30.0 : 22.0)))), heart);
          shade = mix(mix(0.60, 1.0, smoothstep(eye, eye + 0.30, r)) * mix(kind < 0.5 ? 0.62 : 0.82, 1.0, smoothstep(0.0, 0.5, w)), 1.0, heart);
          thin = 0.8*(1.0-heart);
        }
        if (al < 0.1) discard;
        // lit on the side we see, or shining through from the other
        float side = dot(n, vEye) < 0.0 ? -1.0 : 1.0, nl = dot(n, normalize(vSun))*side;
        if (side < 0.0 && kind > -0.5 && kind < 3.5) c = mix(c, vec3(0.10,0.17,0.05), smoothstep(0.45, 0.2, r)) * 0.9;
        if (kind < -0.5) nl = 0.45;
        vec3 through = c*(0.55 + 0.6*c)*thin*(max(-nl, 0.0)*0.75 + 0.5*pow(max(-dot(normalize(vEye), normalize(vSun)), 0.0), 3.0));
        vec3 col = c*shade*(uAmb*(0.60 + 0.18*n.y*side - 0.30*uNight) + vGL.yzw*2.2) + uSunCol*vGL.x*(c*shade*max(nl*0.85 + 0.15, 0.0)*0.62 + through);
        gl_FragColor = vec4(aerial(col, vP), al);
      }`,
    });
    return [g, m];
  }, [outdoor, most]);
  useEffect(() => void (geo.instanceCount = Math.min(count, most)), [geo, count, most]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} layers={1} />;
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
  return <points geometry={geo} material={mat} frustumCulled={false} layers={1} />;
};

export const Meadow = ({ q }: { q: Quality }) => {
  const outdoor = useOutdoor();
  const [born] = useState(q);
  const thick = (HIGH.grassNear / q.grassNear) ** 0.3; // fewer blades have to cover the same ground
  return (
    <>
      <Terrain outdoor={outdoor} />
      <Ledges outdoor={outdoor} />
      <GrassLayer outdoor={outdoor} count={q.grassNear} size={12} seg={4} tuft={1} height={0.36} width={0.0112} thick={thick} inner={0} seed={1} />
      <GrassLayer outdoor={outdoor} count={q.grassMid} size={52} seg={2} tuft={3} height={0.36} width={0.021} thick={thick} inner={6} seed={2} />
      <GrassLayer outdoor={outdoor} count={q.grassFar} size={170} seg={2} tuft={3} height={0.42} width={0.075} inner={20} seed={3} />
      <Flowers outdoor={outdoor} count={q.flowers} />
      <Mountains outdoor={outdoor} />
      <FarTrees outdoor={outdoor} count={born.trees} />
      <Jacaranda outdoor={outdoor} petals={q.petals} />
      <Motes outdoor={outdoor} />
    </>
  );
};
