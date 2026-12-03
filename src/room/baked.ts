import { Color, type IUniform, type MeshStandardMaterial, type Texture, type WebGLProgramParametersWithUniforms } from "three";
import { U, WIND_GLSL } from "./world";

/**
 * Cycles-baked lighting. Light lives in two lightmaps (day, night) or in vertex colours
 * (rgb = day, a = night luminance), cube-root encoded. No realtime lights exist in the scene;
 * the probe only contributes reflections, parallax-corrected to the room's box.
 */
const DAY_RANGE = 4;
const NIGHT_RANGE = 1.5;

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
  pars: "varying float vShell;",
  map: `{
    float near = 1.0 - smoothstep(2.0, 6.0, length(vWPos - cameraPosition));
    vec2 q = vWPos.xz*210.0, c = floor(q); float len = 0.45 + 0.55*h21(c);
    vec2 o = fract(q) - 0.5 - 0.22*(vec2(h21(c+3.1), h21(c+9.7)) - 0.5);
    if (vShell > 0.0 && (vShell > len || length(o) > mix(0.72, 0.60*(1.0 - vShell/len*0.75), near))) discard;
    diffuseColor.rgb *= mix(0.80, mix(0.42, 1.12, vShell), near) * (0.92 + 0.16*n21(vWPos.xz*5.0));
  }`,
};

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
};

export const bake = (m: MeshStandardMaterial, { lmDay, lmNight, emissive, reflect = 1, bark, globes, sway, fur }: Opts) => {
  const vertex = !lmDay;
  const move = fur ? FUR.sway : sway;
  m.vertexColors = false;
  m.envMapIntensity = reflect;
  // a refraction pass would redraw the scene every frame and breaks cube capture
  if ("transmission" in m) m.transmission = 0;
  if (lmDay) {
    m.lightMap = lmDay;
    lmDay.channel = 1;
  }
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    Object.assign(s.uniforms, PROBE, {
      uDayTint: U.uDayTint,
      uLamp: U.uLamp,
      uSkyAmb: U.uAmb,
      uTime: U.uTime,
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
        ${vertex ? "attribute vec4 color; varying vec4 vBk;" : ""}`,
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
        uniform float uLamp;
        ${fur ? WIND_GLSL + FUR.pars : ""}
        ${vertex ? "varying vec4 vBk;" : "uniform sampler2D uLmNight;"}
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
        vec3 boxProj(vec3 r){
          if (any(lessThan(vWPos, uProbeMin - 0.2)) || any(greaterThan(vWPos, uProbeMax + 0.2))) return r;
          r += step(abs(r), vec3(1e-4)) * 1e-4;
          vec3 a = (uProbeMax - vWPos) / r, b = (uProbeMin - vWPos) / r, t = max(a, b);
          return vWPos + r * min(min(t.x, t.y), t.z) - uProbePos;
        }`,
      )
      .replace(
        "#include <envmap_physical_pars_fragment>",
        // three's chunk, with the reflection vector bent to the room's walls
        `#ifdef USE_ENVMAP
          vec3 getIBLRadiance(const in vec3 viewDir, const in vec3 normal, const in float roughness) {
            vec3 r = reflect(-viewDir, normal);
            r = normalize(mix(r, normal, roughness * roughness));
            r = inverseTransformDirection(r, viewMatrix);
            return textureCubeUV(envMap, envMapRotation * boxProj(r), roughness).rgb * envMapIntensity;
          }
        #endif`,
      )
      .replace(
        "#include <lights_fragment_maps>",
        `${
          vertex
            ? `vec4 vk = clamp(vBk, 0.0, 1.0); // MSAA extrapolates past triangle edges
                 vec3 vb = ${bark ? "vk.rgg" : "vk.rgb"};
                 vec3 bk = lift(vb) * uDayTint
                 + dark(vk.aaa) * vec3(1.42, 0.86, 0.46) * uLamp;`
            : `vec3 ld = texture2D(lightMap, vLightMapUv).rgb, ln = texture2D(uLmNight, vLightMapUv).rgb;
               vec3 bk = lift(ld) * uDayTint + dark(ln) * uLamp;`
        }
        bk += uplight(inverseTransformDirection(normal, viewMatrix), 0.25) * 12.0;
        ${bark ? "bk += uSkyAmb * 0.34; // the bake leaves the trunk black against the bright meadow" : ""}
        irradiance += bk * PI;
        #ifdef USE_ENVMAP
          // baked light doubles as reflection occlusion
          radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * clamp(dot(bk, vec3(1.6)) + 0.12, 0.0, 1.0);
        #endif`,
      )
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n totalEmissiveRadiance += uGlow * uLamp${globes ? " * globe()" : ""};`);
    if (fur) s.fragmentShader = s.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>\n${FUR.map}`);
  };
  m.customProgramCacheKey = () => `bake-${vertex}-${!!bark}-${!!globes}-${move ?? ""}`;
  m.needsUpdate = true;
  return m;
};
