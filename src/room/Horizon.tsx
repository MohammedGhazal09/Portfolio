import { useGLTF, useTexture } from "@react-three/drei";
import { useMemo } from "react";
import { BufferAttribute, DataTexture, DoubleSide, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, NoColorSpace, RepeatWrapping, RGFormat, ShaderMaterial } from "three";
import { file } from "./files";
import { OUTDOOR_GLSL, rand, SHADE, SHADE_SIZE, type Outdoor } from "./outdoor";
import { SUN, terrain } from "./world";

/* ---------------------------------------------------------------- mountains */
/** The range round the valley, cut to what the meadow sees of it. Shape, skyline shadows, forest and snow come from art/mountains.mjs. */
export const Mountains = ({ outdoor }: { outdoor: Outdoor }) => {
  const { scene } = useGLTF(file("mountains.glb"));
  const [crag, forest] = useTexture([file("crag.webp"), file("forest.webp")]);
  const range = useMemo(() => {
    for (const t of [crag, forest]) {
      t.colorSpace = NoColorSpace;
      t.flipY = false;
      t.wrapS = t.wrapT = RepeatWrapping;
      t.anisotropy = 4;
      t.needsUpdate = true;
    }
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uCrag: { value: crag }, uForest: { value: forest } },
      // color: how open to the sky, how high the skyline towards the sun, forest, snow. color_1: moonlight, tone of the rock
      vertexShader: `attribute vec4 color, color_1; varying vec3 vP, vN; varying vec4 vC; varying vec2 vD;
      void main(){ vec4 w = modelMatrix*vec4(position, 1.0); vP = w.xyz; vN = normal; vC = color; vD = color_1.xy; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `${OUTDOOR_GLSL}
      uniform sampler2D uCrag, uForest; varying vec3 vP, vN; varying vec4 vC; varying vec2 vD;
      // the rock face, looked at along z or x, whichever it turns to: ribs run down it, beds across. xyz: its slope, w: light and dark
      vec4 face(float k, float side){
        vec3 a = texture2D(uCrag, vP.xy*k).rgb, b = texture2D(uCrag, vP.zy*k + 0.37).rgb;
        return vec4((a.r*2.0 - 1.0)*(1.0 - side), mix(a.b, b.b, side)*2.0 - 1.0, (b.r*2.0 - 1.0)*side, mix(a.g, b.g, side));
      }
      void main(){
        // multisampling reads the corners' values a little past the triangle's edge
        vec4 vA = clamp(vC, 0.0, 1.0); vec2 vB = clamp(vD, 0.0, 1.0);
        vec3 n = normalize(vN + vec3(0.0, 1e-4, 0.0));
        float side = smoothstep(0.35, 0.65, n.x*n.x/max(1.0 - n.y*n.y, 1e-3));
        vec4 g = face(1.0/220.0, side), f = face(1.0/31.0, side);
        float bare = smoothstep(0.94, 0.72, n.y), tone = g.w*0.65 + f.w*0.35;
        vec3 r = normalize(n - (g.xyz + 0.6*f.xyz)*1.1*mix(0.25, 1.0, bare) + vec3(0.0, 1e-4, 0.0));
        vec3 t = texture2D(uForest, vP.xz/84.0).rgb;
        // rock in two kinds, scree where it lies flatter, alpine grass below the snow
        vec3 alb = mix(vec3(0.105,0.10,0.10), vec3(0.235,0.215,0.19), smoothstep(0.30, 0.72, vB.y*0.6 + tone*0.5)) * (0.45 + 1.0*tone);
        float green = smoothstep(0.66, 0.82, n.y + (tone - 0.5)*0.35) * smoothstep(250.0, 170.0, vP.y + (tone - 0.5)*120.0);
        alb = mix(alb, vec3(0.075,0.115,0.030)*(0.7 + 0.6*tone), green);
        // snow lies on whatever faces up, and fills the gullies
        float snow = smoothstep(0.05, 0.30, vA.a) * smoothstep(0.62, 0.80, r.y + 0.10*vA.a + (tone - 0.5)*0.30);
        alb = mix(alb, vec3(0.80,0.85,0.92), snow);
        r = normalize(mix(r, n, snow*0.55));
        float wood = smoothstep(0.42, 0.58, vA.b + (t.g - 0.5)*0.45);
        alb = mix(alb, vec3(0.022,0.040,0.013)*(0.35 + 1.5*t.g), wood);
        r = normalize(mix(r, n - vec3(t.r - 0.5, -0.25, t.b - 0.5)*1.5, wood));
        // the sun goes down behind other peaks, and their shadow climbs; the moon stands still
        float night = smoothstep(0.55, 0.85, uNight), el = uSunSky.y/max(length(uSunSky.xz), 1e-3);
        float lit = mix(smoothstep(-0.025, 0.045, el - vA.g*0.8), vB.x, night);
        lit *= mix(1.0, 0.30 + 0.70*smoothstep(0.30, 0.52, n21(vP.xz*0.0016 + vec2(uTime*0.0045, uTime*0.002))), 1.0 - uNight);
        float open = vA.r*mix(1.0, 0.55 + 0.75*t.g, wood);
        vec3 col = alb*(uAmb*open*(0.62 + 0.38*r.y) + uSunCol*lit*max(dot(r, keyLight()), 0.0));
        gl_FragColor = vec4(aerial(col, vP), 1.0);
      }`,
    });
    const s = scene.clone(true);
    s.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.material = m;
      // after everything but the sky, the nearest band first: early depth then skips the ridges behind it
      o.renderOrder = 3 + Number(o.name[4]);
    });
    return s;
  }, [outdoor, scene, crag, forest]);
  return <primitive object={range} />;
};

/* ----------------------------------------------------------- distant trees */
/** Columns and rows of trees.webp. Written by art/trees.py impostors. */
const COLS = 5;
/** what a tree is: the cells that show it, how tall it grows */
const KINDS = { ash: [0, 1, 13], oak: [2, 3, 12], thorn: [4, 5, 9], spruce: [6, 7, 14], bush: [8, 8, 4.2], jacaranda: [9, 9, 11] } as const;
type Plant = { x: number; y: number; z: number; size: number; cell: number; r: number };

/** smooth noise, 0 to 1 */
const patch = (x: number, y: number) => {
  const h = (i: number, j: number) => {
    let v = Math.imul(i, 374761393) ^ Math.imul(j, 668265263);
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = x - i;
  const g = y - j;
  const u = f * f * (3 - 2 * f);
  const w = g * g * (3 - 2 * g);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - w) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * w;
};

/** Groves round the meadow, woods on the hills behind them, a few trees on their own. */
const plant = (count: number) => {
  const r = rand(1234);
  const out: Plant[] = [];
  const put = (x: number, z: number, kind: keyof typeof KINDS, grown = 1) => {
    const d = Math.hypot(x, z + 14);
    if (d < 62 || Math.max(Math.abs(x), Math.abs(z + 14)) > 735) return;
    const [a, b, tall] = KINDS[kind];
    out.push({ x, y: terrain(x, z) - 0.35, z, size: tall * (0.68 + 0.62 * r() ** 1.4) * grown, cell: r() < 0.5 ? a : b, r: r() });
  };
  // each grove is mostly of one kind, with bushes at its edge
  const groves = Array.from({ length: 46 }, (_, i) => {
    const a = ((i + r() * 0.9) / 46) * Math.PI * 2 * 5; // five times round, so that none of it stays empty
    const d = 76 + r() ** 1.3 * 250;
    return { x: Math.cos(a) * d, z: Math.sin(a) * d - 14, w: 9 + r() * 22, turn: r() * 3.14, kind: r() };
  });
  while (out.length < count * 0.26) {
    const g = groves[Math.floor(r() * groves.length)];
    const a = r() * 6.283;
    const q = Math.sqrt(r()) * g.w;
    const u = Math.cos(a) * q * 1.6;
    const v = Math.sin(a) * q * 0.62;
    const own = g.kind < 0.38 ? "ash" : g.kind < 0.66 ? "oak" : g.kind < 0.84 ? "thorn" : "spruce";
    const kind = q > g.w * 0.72 && r() < 0.6 ? "bush" : r() < 0.8 ? own : r() < 0.5 ? "ash" : "oak";
    put(g.x + u * Math.cos(g.turn) - v * Math.sin(g.turn), g.z + u * Math.sin(g.turn) + v * Math.cos(g.turn), kind);
  }
  while (out.length < count * 0.31) {
    const a = r() * Math.PI * 2;
    const d = 70 + r() * 380;
    put(Math.cos(a) * d, Math.sin(a) * d - 14, r() < 0.16 ? "jacaranda" : r() < 0.4 ? "bush" : r() < 0.5 ? "oak" : "ash");
  }
  // woods have an edge: they follow the folds of the hills and leave clearings
  for (let guard = 0; out.length < count && guard < count * 14; guard++) {
    const a = r() * Math.PI * 2;
    const d = 215 + r() ** 0.8 * 560;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d - 14;
    const n = patch(x * 0.0085 + 60, z * 0.0085) * 0.72 + patch(x * 0.031, z * 0.031 + 9) * 0.28;
    if (n < 0.54) continue;
    const high = patch(x * 0.006 - 8, z * 0.006 + 21) + (d - 400) / 900;
    put(x, z, r() < (high > 0.52 ? 0.82 : 0.12) ? "spruce" : n < 0.565 && r() < 0.5 ? "bush" : r() < 0.6 ? "oak" : "ash", 0.92);
  }
  return out;
};

/** The ground under them, seen from above. Red: shadow towards the house, green: shade at the foot. */
const shadeMap = (plants: Plant[]) => {
  const S = 1024;
  const px = new Uint8Array(S * S * 2);
  const k = S / SHADE_SIZE;
  const flat = Math.hypot(SUN.x, SUN.z);
  const ax = -SUN.x / flat;
  const az = -SUN.z / flat;
  const blot = (x: number, z: number, along: number, across: number, channel: number, dark: number) => {
    const reach = Math.max(along, across);
    const at = (v: number) => (v + SHADE_SIZE / 2) * k - 0.5;
    for (let j = Math.max(0, Math.ceil(at(z - reach))); j <= Math.min(S - 1, at(z + reach)); j++)
      for (let i = Math.max(0, Math.ceil(at(x - reach))); i <= Math.min(S - 1, at(x + reach)); i++) {
        const dx = (i + 0.5) / k - SHADE_SIZE / 2 - x;
        const dz = (j + 0.5) / k - SHADE_SIZE / 2 - z;
        const u = (dx * ax + dz * az) / along;
        const v = (dz * ax - dx * az) / across;
        const a = 1 - u * u - v * v;
        if (a <= 0) continue;
        const c = (j * S + i) * 2 + channel;
        px[c] = Math.max(px[c], Math.min(1, a * 2.2) * dark * 255);
      }
  };
  for (const p of plants) {
    const long = (p.size * flat) / SUN.y;
    blot(p.x + ax * long * 0.55, p.z + az * long * 0.55, long * 0.5, p.size * 0.36, 0, 1);
    blot(p.x, p.z, p.size * 0.55, p.size * 0.55, 1, 1);
  }
  const t = new DataTexture(px, S, S, RGFormat);
  t.magFilter = t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
};

/** The trees and their shade, made once: React builds the meadow again each time something in it is still loading. */
let planted: { count: number; plants: Plant[] } | undefined;
const grove = (count: number) => {
  if (planted?.count !== count) {
    const plants = plant(count * 5);
    SHADE.value = shadeMap(plants);
    // the near ones first: they hide the others
    plants.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    planted = { count, plants };
  }
  return planted.plants;
};

/** Pictures of trees that turn to the visitor. Each was lit from five sides, so the sun of the moment can light them again. */
export const FarTrees = ({ outdoor, count }: { outdoor: Outdoor; count: number }) => {
  const atlas = useTexture(file("trees.webp"));
  const [geo, mat] = useMemo(() => {
    atlas.colorSpace = NoColorSpace;
    atlas.flipY = false;
    atlas.anisotropy = 4;
    atlas.needsUpdate = true;
    const plants = grove(count);
    const g = new InstancedBufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute("aP", new InstancedBufferAttribute(new Float32Array(plants.flatMap((p) => [p.x, p.y, p.z, p.size])), 4));
    g.setAttribute("aK", new InstancedBufferAttribute(new Float32Array(plants.flatMap((p) => [p.cell, p.r])), 2));
    g.instanceCount = plants.length;
    const m = new ShaderMaterial({
      uniforms: { ...outdoor, uAtlas: { value: atlas } },
      side: DoubleSide,
      alphaToCoverage: true,
      vertexShader: `${OUTDOOR_GLSL}
      attribute vec4 aP; attribute vec2 aK; varying vec2 vUv; varying vec3 vP, vL; varying vec4 vK; varying float vG;
      void main(){
        vec2 f = normalize(uCam.xz - aP.xz); vec2 s = vec2(f.y, -f.x);
        float wide = 0.86 + 0.34*fract(aK.y*17.0), flip = aK.y > 0.5 ? -1.0 : 1.0;
        vec3 q = vec3(aP.x, aP.y + position.y*aP.w, aP.z); q.xz += s*position.x*aP.w*wide;
        // crowns lean as the gust passes, then swing back
        float g = gustAt(aP.xz*0.6), y2 = position.y*position.y;
        q.x += aP.w*y2*(WIND.x*(0.010+0.050*g) + 0.010*sin(uTime*(0.8+0.5*aK.y) + aK.y*30.0));
        vG = g;
        vec2 cell = vec2(mod(aK.x, ${COLS}.0), floor(aK.x/${COLS}.0));
        vUv = (cell + vec2(0.5 + position.x*flip*0.99, 1.0 - position.y*0.995)) * vec2(${(1 / COLS).toFixed(2)}, 0.5); vP = q;
        // the light as the picture sees it: to its right, up, towards the visitor
        vec3 L = keyLight(); vL = vec3(dot(L.xz, s)*flip, L.y, dot(L.xz, f));
        vK = vec4(aK, position.y, groundLight(aP.xz).x);
        gl_Position = projectionMatrix * viewMatrix * vec4(q,1.0);
      }`,
      fragmentShader: `${OUTDOOR_GLSL}
      uniform sampler2D uAtlas; varying vec2 vUv; varying vec3 vP, vL; varying vec4 vK; varying float vG;
      void main(){
        // foliage churns: leaves slide over one another, more so in a gust
        vec2 k = vUv*vec2(110.0, 48.0) + vK.y*40.0; float crown = smoothstep(0.18, 0.45, vK.z);
        vec2 j = vec2(sin(uTime*2.3 + k.y*1.3 + 2.0*sin(k.x*0.7)), cos(uTime*1.9 + k.x*1.1)) * vec2(0.00068, 0.0015) * crown * (0.35+vG);
        vec4 t = texture2D(uAtlas, vUv + j);
        // keep coverage when the mip chain averages it away
        float lod = max(0.0, log2(max(length(dFdx(vUv*vec2(2560.0,1024.0))), length(dFdy(vUv*vec2(2560.0,1024.0))))));
        float a = (t.a*(1.0 + 0.16*lod) - 0.40) / max(fwidth(t.a), 0.08) + 0.5;
        if (a < 0.1) discard;
        float cell = floor(vK.x + 0.5), r = fract(vK.y*7.3), bark = smoothstep(0.86, 0.96, t.a);
        vec3 leaf = cell < 1.5 ? vec3(0.092,0.125,0.028) : cell < 3.5 ? vec3(0.066,0.090,0.020) : cell < 5.5 ? vec3(0.085,0.100,0.026) : cell < 7.5 ? vec3(0.036,0.062,0.024) : cell < 8.5 ? vec3(0.070,0.100,0.026) : vec3(0.21,0.15,0.50);
        vec3 alb = mix(leaf * mix(vec3(0.78,0.92,0.95), vec3(1.30,1.12,0.85), r), vec3(0.15,0.12,0.095), bark);
        float sky = t.g*t.g, grown = mix(0.45, 1.0, smoothstep(0.0, 0.35, vK.z));
        // more light from the right than from the left, from above than from the side, from the front than from behind
        float sun = max(1.0 + vL.x*(t.r*2.0 - 1.0) + 2.0*vL.y*(t.b*2.0 - 1.0) + vL.z*0.72, 0.0);
        vec3 v = normalize(uCam - vP);
        float back = pow(max(dot(-v, keyLight()), 0.0), 4.0)*sky*(1.0 - bark);
        vec3 col = alb*grown*(uAmb*sky*0.95 + uSunCol*sky*mix(0.35, 1.0, vK.w)*(sun*0.62 + back*vec3(0.9,1.0,0.45)));
        gl_FragColor = vec4(aerial(col, vP), clamp(a, 0.0, 1.0));
      }`,
    });
    return [g, m];
  }, [outdoor, atlas, count]);
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={2} />;
};
