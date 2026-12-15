import { AdditiveBlending, Color, type IUniform, Matrix4, MeshStandardMaterial, type Texture, type WebGLProgramParametersWithUniforms } from "three";
import { terrain, U, WIND_GLSL } from "./world";

/**
 * Cycles-baked lighting. Light lives in two lightmaps (day, night) or in vertex colours
 * (rgb = day, a = night luminance), cube-root encoded. No realtime lights exist in the scene;
 * the probe only contributes reflections, parallax-corrected to the room's box.
 */
const DAY_RANGE = 4;
const NIGHT_RANGE = 1.5;

/** The floor as a mirror, drawn by `mirror.ts`: the picture, how a point in the room lands on it, and whether it is current. */
export const MIRROR: Record<string, IUniform> = {
  uMirror: { value: null },
  uMirrorM: { value: new Matrix4() },
  uMirrorOn: { value: 0 },
};

export const PROBE: Record<string, IUniform> = {
  uProbeMin: { value: [-4.5, 0, -3.5] },
  uProbeMax: { value: [4.5, 3.15, 3.5] },
  uProbePos: { value: [0.2, 1.5, -0.6] },
};

/** How far a wool tuft stands up from the rug, and how it stays thinner towards its tip. */
const FUR = {
  sway: "vec3(0.0, aShell*0.026, 0.0) + aShell*aShell*0.010*vec3(n21(p.xz*23.0)-0.5, 0.0, n21(p.xz*23.0+7.0)-0.5)",
  vertex: "attribute float aShell; varying float vShell;",
  set: "vShell = aShell;",
  // the wool lies flat under the four feet of the table and the five of the chair
  pars: `varying float vShell;
  float foot(vec2 p, float n, float turn, float r){
    float s = 6.28318/n, a = mod(atan(-p.y, p.x) - turn + 0.5*s, s) - 0.5*s;
    vec2 q = length(p)*vec2(cos(a), sin(a));
    return smoothstep(0.03, 0.075, length(vec2(max(abs(q.x - r) - 0.05, 0.0), q.y)));
  }
  float trodden(vec2 p){ return foot(p - vec2(2.35, -2.42), 4.0, 0.349, 0.41) * foot(p - vec2(3.05, -1.02), 5.0, 0.541, 0.45); }`,
  map: `{
    float near = 1.0 - smoothstep(2.0, 6.0, length(vWPos - cameraPosition));
    vec2 q = vWPos.xz*210.0, c = floor(q); float len = (0.45 + 0.55*h21(c)) * trodden(vWPos.xz);
    vec2 o = fract(q) - 0.5 - 0.22*(vec2(h21(c+3.1), h21(c+9.7)) - 0.5);
    if (vShell > 0.0 && (vShell > len || length(o) > mix(0.72, 0.60*(1.0 - vShell/max(len, 1e-3)*0.75), near))) discard;
    diffuseColor.rgb *= mix(0.80, mix(0.42, 1.12, vShell), near) * (0.92 + 0.16*n21(vWPos.xz*5.0));
  }`,
};

/** the same bark again, seven times finer, for whoever stands next to it */
const BARK = `{
  vec3 fine = clamp(texture2D(map, vMapUv*7.0).rgb / vec3(0.066, 0.039, 0.017), 0.25, 2.5);
  diffuseColor.rgb *= mix(vec3(1.0), fine, 0.6*smoothstep(5.0, 1.0, length(vViewPosition)));
}`;

type Opts = {
  lmDay?: Texture;
  lmNight?: Texture;
  emissive?: Color;
  reflect?: number;
  bark?: boolean;
  globes?: boolean;
  /** world-space movement, as GLSL in p */
  sway?: string;
  fur?: boolean;
  /** cloth: its fuzz catches light at a glancing angle */
  fuzz?: boolean;
  /** thin enough for the sun to shine through */
  leaf?: boolean;
  /** shows the real room upside down instead of the probe */
  mirror?: boolean;
};

/** Which way most of the light comes from, so a normal map can lean the baked light. */
const TOWARDS_LIGHT = /* glsl */ `
const vec3 SUN = vec3(-0.548, 0.428, -0.717);
vec3 towardsLight(float day, float night){
  bool indoors = vWPos.z > -3.45;
  vec3 w = indoors ? vec3(clamp(vWPos.x, -4.0, 4.0), 1.9, -3.7) - vWPos : vec3(0.0, 1.0, -0.4);
  // the wall at the back faces the glass head-on: there the roof light rakes across it
  if (indoors) w = mix(normalize(w), vec3(0.0, 0.97, -0.24), smoothstep(2.2, 3.2, vWPos.z) * 0.7);
  w = mix(normalize(w), SUN, smoothstep(0.5, 1.4, day));
  vec3 a = vec3(2.75, 2.06, -1.9) - vWPos, b = vec3(-1.62, 1.34, 3.10) - vWPos;
  vec3 m = indoors ? a / pow(dot(a, a) + 0.05, 1.5) + b / pow(dot(b, b) + 0.05, 1.5) : vec3(0.0, 1.0, 0.3);
  return normalize(w * day + normalize(m) * night + vec3(0.0, 1e-3, 0.0));
}`;

/** Monitor, its light bar and the laptop: they are black while the light is baked. */
const DESK_GLOW = /* glsl */ `
vec3 deskGlow(vec3 n){
  if (vWPos.x > -0.8 || vWPos.z > -0.9 || vWPos.z < -3.4) return vec3(0.0);
  vec3 d = vec3(-2.85, 1.10, -2.64) - vWPos; float r = dot(d, d); d /= sqrt(r + 1e-5);
  vec3 c = vec3(0.10, 0.13, 0.26) * 0.55 * max(dot(n, d)*0.8 + 0.2, 0.0) * max(-d.z, 0.0) / (r + 0.05);
  d = vec3(clamp(vWPos.x, -3.06, -2.64), 1.285, -2.65) - vWPos; r = dot(d, d); d /= sqrt(r + 1e-5);
  c += vec3(1.0, 0.72, 0.42) * 0.10 * max(dot(n, d), 0.0) * smoothstep(0.35, 0.8, d.y) * smoothstep(-2.69, -2.6, vWPos.z) / (r + 0.05);
  d = vec3(-2.05, 0.88, -2.36) - vWPos; r = dot(d, d); d /= sqrt(r + 1e-5);
  c += vec3(0.10, 0.13, 0.26) * 0.16 * max(dot(n, d)*0.8 + 0.2, 0.0) * max(dot(-d, vec3(0.211, 0.251, 0.945)), 0.0) / (r + 0.03);
  return c * uLamp;
}`;

/** Further things blur more in a satin floor: the mirror's alpha holds the height of what it shows. */
const MIRROR_GLSL = /* glsl */ `
uniform sampler2D uMirror; uniform mat4 uMirrorM; uniform float uMirrorOn;
vec3 mirrored(vec3 n, float rough){
  vec4 q = uMirrorM * vec4(vWPos, 1.0);
  vec2 s = q.xy / q.w + n.xz * vec2(0.035, 0.09);
  float far = textureLod(uMirror, s, 4.0).a;
  float lod = clamp(1.0 + log2(1.0 + rough * 70.0 * far / max(distance(vWPos, cameraPosition), 1.0) * 2.4), 0.0, 5.5);
  vec2 o = exp2(lod) / vec2(textureSize(uMirror, 0)) * vec2(0.55, 1.1);
  // a tap whose floor point lies beyond the walls shows what is behind them: it gets no weight
  mat3 back = inverse(mat3(uMirrorM[0].xyw, uMirrorM[2].xyw, uMirrorM[3].xyw));
  vec4 c = vec4(min(textureLod(uMirror, s, lod).rgb, 6.0), 1.0) * 2.0;
  for (int i = 0; i < 4; i++) {
    vec2 t = s + o * (i < 2 ? vec2(0.9, 0.4) : vec2(-0.4, 0.9)) * (i % 2 == 0 ? 1.0 : -1.0);
    vec3 f = back * vec3(t, 1.0);
    vec2 xz = f.xy / f.z;
    if (all(greaterThan(xz, uProbeMin.xz)) && all(lessThan(xz, uProbeMax.xz))) c += vec4(min(textureLod(uMirror, t, lod).rgb, 6.0), 1.0);
  }
  return c.rgb / c.a;
}`;

/** bends a reflection to the walls of the room, so things appear where a mirror would put them */
const BOX = /* glsl */ `
vec3 boxProj(vec3 r){
  if (any(lessThan(vWPos, uProbeMin - 0.2)) || any(greaterThan(vWPos, uProbeMax + 0.2))) return r;
  r += step(abs(r), vec3(1e-4)) * 1e-4;
  vec3 a = (uProbeMax - vWPos) / r, b = (uProbeMin - vWPos) / r, t = max(a, b);
  return vWPos + r * min(min(t.x, t.y), t.z) - uProbePos;
}`;

/** Window glass: only what it reflects, added on top of the view. The lamps are drawn in sharp, the probe is too coarse for them. */
export const glaze = () => {
  const m = new MeshStandardMaterial({ color: 0, roughness: 0.02, metalness: 0, transparent: true, depthWrite: false, blending: AdditiveBlending });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, PROBE, { uLamp: U.uLamp, uReflect: { value: 0.75 } });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\n varying vec3 vWPos;")
      .replace("#include <project_vertex>", "#include <project_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vWPos; uniform vec3 uProbeMin, uProbeMax, uProbePos; uniform float uLamp, uReflect;
        ${BOX}
        // a lamp: a ball, flatter than wide
        float shade(vec3 r, vec3 c, vec2 size){
          vec3 k = 1.0/vec3(size.x, size.y, size.x), d = (c - vWPos)*k, e = normalize(r*k); float b = dot(d, e), h = dot(d, d) - b*b;
          return b > 0.0 ? smoothstep(1.0, 0.8, h) * mix(1.0, 0.5, h) : 0.0;
        }`)
      .replace("#include <envmap_physical_pars_fragment>", `#ifdef USE_ENVMAP
        vec3 getIBLRadiance(const in vec3 viewDir, const in vec3 normal, const in float roughness) {
          vec3 r = inverseTransformDirection(reflect(-viewDir, normal), viewMatrix);
          // from the terrace the glass shows the valley, which is as good as infinitely far away
          bool inward = dot(r, vec3(0.2, 1.5, 0.0) - vWPos) > 0.0 && dot(cameraPosition - vWPos, vec3(0.2, 1.5, 0.0) - vWPos) > 0.0;
          vec3 c = textureCubeUV(envMap, envMapRotation * (inward ? boxProj(r) : r), roughness).rgb;
          if (inward) c = min(c, 0.6) + vec3(3.2, 1.8, 0.8) * uLamp * max(shade(r, vec3(2.75, 2.035, -1.898), vec2(0.216, 0.154)), shade(r, vec3(-1.62, 1.332, 3.101), vec2(0.134, 0.095)));
          return c * uReflect;
        }
        vec3 getIBLIrradiance(const in vec3 normal) { return vec3(0.0); } // the pane itself is black
      #endif`);
  };
  m.customProgramCacheKey = () => "glaze";
  return m;
};

export const bake = (m: MeshStandardMaterial, { lmDay, lmNight, emissive, reflect = 1, bark, globes, sway, fur, fuzz, leaf, mirror }: Opts) => {
  const vertex = !lmDay;
  const move = fur ? FUR.sway : sway;
  m.vertexColors = false;
  // a refraction pass would redraw the scene every frame and breaks cube capture
  if ("transmission" in m) m.transmission = 0;
  if (lmDay) {
    m.lightMap = lmDay;
    lmDay.channel = 1;
  }
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    Object.assign(s.uniforms, PROBE, mirror && MIRROR, {
      // three overwrites envMapIntensity with scene.environmentIntensity whenever scene.environment is used
      uReflect: { value: reflect },
      uDayTint: U.uDayTint,
      uLamp: U.uLamp,
      uSkyAmb: U.uAmb,
      uTime: U.uTime,
      uFire: U.uFire,
      uShake: U.uShake,
      uDraft: U.uDraft,
      uLmNight: { value: lmNight ?? null },
      uGlow: { value: emissive ?? new Color(0, 0, 0) },
    });
    s.vertexShader = s.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vWPos;
        ${move ? WIND_GLSL : ""}
        ${fur ? FUR.vertex : ""}
        ${vertex ? "attribute vec4 color; centroid varying vec4 vBk;" : ""}`,
      )
      .replace(
        "#include <project_vertex>",
        `${
          move
            ? `vec3 p = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWPos = p + ${move};
        vec4 mvPosition = viewMatrix * vec4(vWPos, 1.0);
        gl_Position = projectionMatrix * mvPosition;`
            : `#include <project_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        }
        ${fur ? FUR.set : ""}
        ${vertex ? "vBk = color;" : ""}`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vWPos;
        uniform vec3 uSkyAmb, uDayTint, uProbeMin, uProbeMax, uProbePos, uGlow;
        uniform float uLamp, uFire, uReflect;
        ${fur ? WIND_GLSL + FUR.pars : "uniform float uTime;"}
        // the fire pit lights its own ring of stones, never quite steady
        vec3 firelight(vec3 n){
          vec3 a = vec3(-5.0, ${(terrain(-5, -12.4) + 0.3).toFixed(3)}, -12.4) - vWPos; float da = dot(a, a);
          float f = 0.85 + 0.15*sin(uTime*13.0)*sin(uTime*7.3 + 1.7);
          return vec3(1.0, 0.48, 0.16) * uFire * f * (1.0 - 0.7*uLamp) * smoothstep(1.4, 0.7, length(vWPos.xz - vec2(-5.0, -12.4))) * max(dot(n, a)*inversesqrt(da)*0.75 + 0.25, 0.0) / (da + 0.1);
        }
        ${vertex ? "centroid varying vec4 vBk;" : "uniform sampler2D uLmNight;"}
        // decode day light. A camera would fill these shadows: exponent 2.45 instead of 3 opens them up and calms highlights
        vec3 lift(vec3 x){ return pow(max(x, 0.0), vec3(2.45)) * ${(DAY_RANGE * 0.8).toFixed(2)}; }
        ${
          globes
            ? `// only the two glass shades light up, brightest where the bulb is
        float globe(){
          float a = length(vWPos - vec3(2.75, 2.06, -1.9)), b = length(vWPos - vec3(-1.62, 1.34, 3.10));
          return smoothstep(0.33, 0.24, a) * exp(-a * 1.4) * 1.5 + smoothstep(0.21, 0.15, b) * exp(-b * 2.0) * 1.5;
        }`
            : ""
        }
        vec3 dark(vec3 x){ return pow(max(x, 0.0), vec3(2.6)) * ${NIGHT_RANGE.toFixed(2)}; }
        // two spots in the grass light the jacaranda from below at night
        vec3 uplight(vec3 n, float wrap){
          vec3 a = vec3(-10.9, -0.2, -28.2) - vWPos, b = vec3(-6.9, -0.2, -28.6) - vWPos;
          float da = dot(a, a), db = dot(b, b);
          return vec3(1.0, 0.66, 0.40) * uLamp * smoothstep(14.0, 6.0, length(vWPos.xz - vec2(-9.0, -30.0))) * (max(dot(n, a) / sqrt(da) * (1.0 - wrap) + wrap, 0.0) / (da + 2.0) + max(dot(n, b) / sqrt(db) * (1.0 - wrap) + wrap, 0.0) / (db + 2.0));
        }
        ${TOWARDS_LIGHT}
        ${DESK_GLOW}
        ${mirror ? MIRROR_GLSL : ""}
        ${BOX}`,
      )
      .replace(
        "#include <envmap_physical_pars_fragment>",
        // three's chunk, with the reflection vector bent to the room's walls
        `#ifdef USE_ENVMAP
          vec3 getIBLRadiance(const in vec3 viewDir, const in vec3 normal, const in float roughness) {
            vec3 r = reflect(-viewDir, normal);
            r = normalize(mix(r, normal, roughness * roughness));
            r = inverseTransformDirection(r, viewMatrix);
            return textureCubeUV(envMap, envMapRotation * boxProj(r), roughness).rgb * uReflect;
          }
        #endif`,
      )
      .replace(
        "#include <lights_fragment_maps>",
        `vec3 nW = inverseTransformDirection(normal, viewMatrix), vW = normalize(cameraPosition - vWPos);
        // the light of the house ends at its walls in the picture, not in real life: outside it carries further
        float lamp = uLamp * (1.0 + 0.9*smoothstep(-3.5, -3.7, vWPos.z));
        ${
          vertex
            ? `vec4 vk = clamp(vBk, 0.0, 1.0); // MSAA extrapolates past triangle edges
                 vec3 vb = ${bark ? "vk.rgg" : "vk.rgb"};
                 vec3 day = lift(vb) * uDayTint, night = dark(vk.aaa) * vec3(1.42, 0.86, 0.46) * lamp;`
            : `vec3 day = lift(texture2D(lightMap, vLightMapUv).rgb) * uDayTint, night = vec3(0.0);
               if (uLamp > 0.0) night = dark(texture2D(uLmNight, vLightMapUv).rgb) * lamp; // the same for every pixel, so it costs nothing by day`
        }
        vec3 bk = day + night;
        #ifdef USE_NORMALMAP_TANGENTSPACE
        {
          // the bake saw smooth surfaces: lean its light by the grain, the weave and the creases
          vec3 L = towardsLight(day.g, night.g), gW = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
          bk *= clamp((0.30 + max(dot(nW, L), -0.2)) / (0.30 + max(dot(gW, L), -0.2)), 0.35, 2.0);
        }
        #endif
        ${fuzz ? "bk *= 1.0 + 0.9*pow(1.0 - min(abs(dot(nW, vW)), 1.0), 3.0);" : ""}
        ${leaf ? "bk += vec3(1.25, 1.5, 0.28) * uDayTint * (1.1*max(dot(-nW, SUN), 0.0) + 0.5*pow(max(dot(-vW, SUN), 0.0), 2.0)) * smoothstep(-1.2, -2.6, vWPos.z);" : ""}
        bk += uplight(nW, 0.25) * 12.0 + deskGlow(nW);
        if (uFire > 0.0) bk += firelight(nW) * 0.5;
        ${bark ? "bk += uSkyAmb*(0.40 + 0.35*nW.y) + vec3(0.62, 0.66, 0.22)*uDayTint*(0.6 - 0.35*nW.y)*(0.40 + 0.60*smoothstep(4.0, 0.0, vWPos.y)); // sky above, bright grass below" : ""}
        irradiance += bk * PI;
        #ifdef USE_ENVMAP
          // baked light doubles as reflection occlusion
          vec3 seen = getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * clamp(dot(bk, vec3(1.6)) + 0.12, 0.0, 1.0);
          ${mirror ? "if (uMirrorOn > 0.5) seen = mirrored(nW, material.roughness) * uReflect;" : ""}
          radiance += seen;
        #endif`,
      )
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n totalEmissiveRadiance += uGlow * uLamp${globes ? " * globe()" : ""};`);
    if (fur) s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>\n${FUR.map}`);
    if (bark) s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>\n${BARK}`);
    // how high this is above the floor, for the mirror
    if (!leaf) s.fragmentShader = s.fragmentShader.replace("#include <opaque_fragment>", "#include <opaque_fragment>\n gl_FragColor.a = clamp(vWPos.y / 3.0, 0.0, 1.0);");
  };
  m.customProgramCacheKey = () => `bake-${[vertex, bark, globes, fuzz, leaf, mirror, move].join()}`;
  m.needsUpdate = true;
  return m;
};
