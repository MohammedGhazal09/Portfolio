import { EffectComposer } from "@react-three/postprocessing";
import { useFrame, useThree } from "@react-three/fiber";
import { BloomEffect, Effect } from "postprocessing";
import { useMemo, useRef } from "react";
import { HalfFloatType, Uniform, Vector3 } from "three";
import type { Quality } from "./quality";
import { spot } from "./spots";
import { get } from "./store";
import { U } from "./world";

/** Lens and film: exposure, AgX with a little punch, vignette, fine grain. */
const FRAG = /* glsl */ `
uniform float uEv, uT, uFade, uMoonlit;
vec3 agx(vec3 c){
  const mat3 inM = mat3(0.856627153315983,0.137318972929847,0.11189821299995, 0.0951212405381588,0.761241990602591,0.0767994186031903, 0.0482516061458583,0.101439036467562,0.811302368396859);
  const mat3 outM = mat3(1.1271005818144368,-0.1413297634984383,-0.14132976349843826, -0.11060664309660323,1.157823702216272,-0.11060664309660294, -0.016493938717834573,-0.016493938717834257,1.2519364065950405);
  const mat3 to2020 = mat3(0.6274,0.0691,0.0164, 0.3293,0.9195,0.0880, 0.0433,0.0113,0.8956);
  const mat3 from2020 = mat3(1.6605,-0.1246,-0.0182, -0.5876,1.1329,-0.1006, -0.0728,-0.0083,1.1187);
  c = inM * (to2020 * c);
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0);
  vec3 x2 = c*c, x4 = x2*x2;
  c = 15.5*x4*x2 - 40.14*x4*c + 31.96*x4 - 6.868*x2*c + 0.4298*x2 + 0.1191*c - 0.00232;
  // medium-high contrast look
  float l = dot(c, vec3(0.2126,0.7152,0.0722));
  c = pow(max(c, 0.0), vec3(1.16));
  c = l + (c - l) * mix(0.86, 1.2, smoothstep(0.12, 0.55, l)); // deep shade stays neutral
  c = outM * c;
  c = pow(max(c, 0.0), vec3(2.2));
  return clamp(from2020 * c, 0.0, 1.0);
}
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx)*0.1031); q += dot(q, q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void mainImage(const in vec4 i, const in vec2 uv, out vec4 o){
  vec2 q = uv - 0.5;
  float v = 1.0 - smoothstep(0.35, 1.05, length(q*vec2(1.0, 0.82))) * 0.42;
  vec3 hdr = i.rgb;
  // in the dark the eye loses colour and leans blue
  float lum = dot(hdr, vec3(0.2126,0.7152,0.0722));
  hdr = mix(hdr, lum*vec3(0.62,0.86,1.45), uMoonlit*0.72*(1.0-smoothstep(0.004,0.06,lum)));
  vec3 c = agx(hdr * uEv * v * uFade);
  float g = hash(uv*resolution + fract(uT*7.3)*400.0) - 0.5;
  c += g * 0.010 * (1.0 - 0.6*dot(c, vec3(0.33)));
  o = vec4(c, 1.0);
}`;
class FilmEffect extends Effect {
  constructor() {
    super("Film", FRAG, {
      uniforms: new Map<string, Uniform>([
        ["uEv", new Uniform(1)],
        ["uT", new Uniform(0)],
        ["uFade", new Uniform(0)],
        ["uMoonlit", new Uniform(0)],
      ]),
    });
  }
}

export const Post = ({ q }: { q: Quality }) => {
  const [bloom, film] = useMemo(
    () => [new BloomEffect({ mipmapBlur: true, intensity: 0.6, luminanceThreshold: 1.6, luminanceSmoothing: 1.2, radius: 0.78, levels: 7 }), new FilmEffect()],
    [],
  );
  const camera = useThree((s) => s.camera);
  const ev = useRef({ v: 0 });
  useFrame((_, dt) => {
    // the eye adapts: brighter settings indoors and when looking away from the window
    const d = camera.getWorldDirection(new Vector3());
    const z = camera.position.z;
    const inside = Math.min(1, Math.max(0, (z + 4.4) / 2.2));
    const facing = Math.max(0, -d.z) * Math.min(1, Math.max(0, 1 - (z + 3.5) / 7));
    const n = U.uNight.value;
    const day = 0.86 + inside * (0.85 - 0.55 * facing);
    const dusk = 1.25 + inside * 0.35;
    const night = 2.1 + inside * 0.5;
    const open = get().open;
    const at = open ? spot(open) : null;
    const goal = (n < 0.5 ? day + (dusk - day) * n * 2 : dusk + (night - dusk) * (n * 2 - 1)) * (at?.ev && n < 0.4 ? at.ev : 1) * (get().scope ? 0.7 - 0.35 * n : 1);
    const k = ev.current;
    k.v = k.v === 0 ? goal : k.v + (goal - k.v) * (1 - Math.exp(-dt * 1.8));
    U.uFade.value = Math.min(1, U.uFade.value + dt / 1.6);
    U.uExposure.value = k.v;
    // glow starts at the same brightness on screen, however wide the eye is open
    bloom.luminanceMaterial.threshold = 1.45 / k.v;
    film.uniforms.get("uEv")!.value = k.v;
    film.uniforms.get("uMoonlit")!.value = n;
    film.uniforms.get("uT")!.value = U.uTime.value;
    film.uniforms.get("uFade")!.value = U.uFade.value ** 2;
  });
  return (
    <EffectComposer multisampling={q.msaa} frameBufferType={HalfFloatType} enableNormalPass={false}>
      {q.bloom ? <primitive object={bloom} /> : <></>}
      <primitive object={film} />
    </EffectComposer>
  );
};
