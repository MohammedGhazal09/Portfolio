import { useMemo } from "react";
import { BackSide, ShaderMaterial } from "three";
import { SKY_GLSL, useSkyUniforms, withSky } from "./sky-shader";
import { U } from "./world";

export const Sky = () => {
  const uniforms = useSkyUniforms();
  const mat = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: { ...uniforms, uFog: U.uFog, uFogSun: U.uFogSun },
        side: BackSide,
        depthWrite: false,
        vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
        fragmentShader: withSky(`${SKY_GLSL} varying vec3 vD; void main(){ vec3 d = normalize(vD); gl_FragColor = vec4(skyColor(vec3(d.x, max(d.y, -0.05), d.z)), 1.0); }`),
      }),
    [uniforms],
  );
  return (
    <mesh material={mat} frustumCulled={false} renderOrder={-10}>
      <sphereGeometry args={[1, 48, 32]} />
    </mesh>
  );
};
