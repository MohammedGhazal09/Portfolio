import { useFrame } from "@react-three/fiber";
import { useMemo, useState } from "react";
import { AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, ShaderMaterial } from "three";
import { rand } from "./outdoor";
import type { Quality } from "./quality";
import { SKY_GLSL, useSkyUniforms, withSky } from "./sky-shader";
import { U, warming } from "./world";

type Uniforms = ReturnType<typeof useSkyUniforms>;

/** Single stars, as points: they stay sharp and the same size however far the telescope zooms in. Most are faint, and they crowd along the galaxy. */
const Stars = ({ uniforms, count }: { uniforms: Uniforms; count: number }) => {
  const [geo, mat] = useMemo(() => {
    const r = rand(7);
    const pos = new Float32Array(count * 3);
    const star = new Float32Array(count * 3);
    for (let i = 0; i < count; ) {
      let [x, y, z] = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1];
      const l = Math.hypot(x, y, z);
      if (l > 1 || l < 0.1) continue;
      // squeeze some of them towards the plane of the galaxy, whose pole this is
      if (r() < 0.5) {
        const off = (x * 0.78839 - y * 0.56722 - z * 0.23811) * (0.72 + 0.28 * r());
        [x, y, z] = [x - 0.78839 * off, y + 0.56722 * off, z + 0.23811 * off];
      }
      const k = Math.hypot(x, y, z);
      if (y / k < 0.03) continue;
      pos.set([x / k, y / k, z / k], i * 3);
      star.set([Math.min(6, 0.028 * r() ** -0.78), r(), r()], i * 3);
      i++;
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("aStar", new BufferAttribute(star, 3));
    const m = new ShaderMaterial({
      uniforms: { ...uniforms, uPx: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: withSky(`#define MIRROR
      ${SKY_GLSL} attribute vec3 aStar; uniform float uPx; varying vec3 vC;
      void main(){
        vec3 d = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * d, 1.0);
        // the telescope gathers more light; the bright ones come out first in the evening
        float f = aStar.x * clamp(pow(projectionMatrix[1][1]*0.6, 2.0), 1.0, 24.0), up = asin(d.y)*0.6366198;
        f /= 1.0 + f*0.06;
        f *= clamp(smoothstep(0.66, 1.0, uNight)*3.0 - 2.0 + min(aStar.x*2.0, 1.0), 0.0, 1.0) * smoothstep(0.02, 0.22, d.y) * step(10.0, uSkyMax) * step(dot(d,uMoon), cos(MOON_R*1.05));
        if (f > 0.0) f *= 1.0 - heaps(d, up).y;
        f *= 1.0 - (0.14 + 0.36*exp(-d.y*5.0))*(0.5 + 0.5*sin(uTime*(2.0 + 5.0*aStar.z) + aStar.z*90.0)); // thick air near the ground makes them flicker
        vC = mix(vec3(0.68,0.80,1.0), vec3(1.0,0.80,0.56), aStar.y*aStar.y) * f;
        gl_PointSize = uPx * clamp(2.0 + 1.5*sqrt(f), 2.0, 5.5);
        gl_Position = f > 0.002 ? p.xyww : vec4(2.0, 2.0, 2.0, 1.0);
      }`),
      fragmentShader: `varying vec3 vC; void main(){ vec2 q = gl_PointCoord - 0.5; gl_FragColor = vec4(vC * max(exp(-dot(q,q)*26.0) - 0.0015, 0.0), 1.0); }`,
    });
    return [g, m];
  }, [uniforms, count]);
  useFrame(({ gl }) => {
    mat.uniforms.uPx.value = gl.getPixelRatio();
    mat.visible = U.uNight.value > 0.6 || warming();
  });
  return <points geometry={geo} material={mat} frustumCulled={false} renderOrder={-9} />;
};

export const Sky = ({ q }: { q: Quality }) => {
  const uniforms = useSkyUniforms();
  const [fine] = useState(q.fine);
  const mat = useMemo(
    () =>
      new ShaderMaterial({
        uniforms,
        side: BackSide,
        depthWrite: false,
        vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
        fragmentShader: withSky(`${SKY_GLSL} varying vec3 vD; void main(){ gl_FragColor = vec4(skyColor(normalize(vD)), 1.0); }`),
      }),
    [uniforms],
  );
  return (
    <>
      {/* last of the solid things, so only the sky that shows is worked out */}
      <mesh material={mat} frustumCulled={false} renderOrder={100}>
        <sphereGeometry args={[1, 48, 32]} />
      </mesh>
      <Stars uniforms={uniforms} count={fine ? 12000 : 4000} />
    </>
  );
};
