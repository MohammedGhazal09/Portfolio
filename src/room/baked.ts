import { Color, type IUniform, type MeshStandardMaterial, type Texture, type WebGLProgramParametersWithUniforms } from "three";
import { U } from "./world";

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

type Opts = { lmDay?: Texture; lmNight?: Texture; /** outdoor uniforms: marks the flowering crown, which is lit by the live sun instead of the bake */
  bloom?: Record<string, IUniform>; emissive?: Color; reflect?: number; bark?: boolean; globes?: boolean };

export const bake = (m: MeshStandardMaterial, { lmDay, lmNight, bloom, emissive, reflect = 1, bark, globes }: Opts) => {
  const vertex = !lmDay;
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
      uLmNight: { value: lmNight ?? null },
      uGlow: { value: emissive ?? new Color(0, 0, 0) },
      ...bloom,
    });
    s.vertexShader = s.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vWPos;
        ${vertex ? "attribute vec4 color; varying vec4 vBk;" : ""}`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        ${vertex ? "vBk = color;" : ""}`,
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vWPos;
        uniform vec3 uSkyAmb, uDayTint, uProbeMin, uProbeMax, uProbePos, uGlow;
        uniform float uLamp;
        ${bloom ? "uniform vec3 uSun, uSunCol, uAmb;" : ""}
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
        ${
          bloom
            ? `{ // crown: one big soft volume, petals glow when the sun is behind them
          vec3 cn = normalize(vWPos - vec3(-9.0, 4.6, -30.0)), vd = normalize(vWPos - cameraPosition);
          float ao = 0.35 + 0.65 * smoothstep(0.0, 0.55, vk.r);
          float wrap = clamp(dot(cn, uSun) * 0.55 + 0.45, 0.0, 1.0);
          float through = pow(max(dot(vd, uSun), 0.0), 2.5) * 0.9 + 0.12;
          float night = vk.a * vk.a * vk.a;
          bk = uAmb * (0.30 + 0.25 * cn.y) * (1.0 + uLamp) * ao + uSunCol * ao * (wrap * 0.34 + through * 0.42) + night * vec3(2.1, 1.25, 0.62) * uLamp;
        }`
            : ""
        }
        ${bloom ? "bk += uplight(normalize(vWPos - vec3(-9.0, 4.6, -30.0)), 0.75) * 15.0 * (0.25 + 0.75 * smoothstep(0.0, 0.6, vBk.r));" : ""}
        ${bloom ? "" : "bk += uplight(inverseTransformDirection(normal, viewMatrix), 0.25) * 12.0;"}
        ${bark ? "bk += uSkyAmb * 0.34; // the bake leaves the trunk black against the bright meadow" : ""}
        irradiance += bk * PI;
        #ifdef USE_ENVMAP
          // baked light doubles as reflection occlusion
          radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * clamp(dot(bk, vec3(1.6)) + 0.12, 0.0, 1.0);
        #endif`,
      )
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n totalEmissiveRadiance += uGlow * uLamp;`);
    if (bloom)
      s.fragmentShader = s.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        { // jacaranda in flower: most leaves become petals
          float l = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.2));
          vec3 petal = min(l * 1.6, 0.34) * mix(vec3(1.35, 0.72, 2.5), vec3(1.9, 1.15, 2.75), fract(vBk.b * 7.0));
          diffuseColor.rgb = mix(diffuseColor.rgb * vec3(1.2, 1.35, 0.8), petal, step(vBk.b, 0.8));
        }`,
      );
  };
  m.customProgramCacheKey = () => `bake-${vertex}-${!!bloom}-${!!bark}-${!!globes}`;
  m.needsUpdate = true;
  return m;
};
