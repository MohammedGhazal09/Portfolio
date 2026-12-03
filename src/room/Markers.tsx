import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import { AdditiveBlending, BufferAttribute, BufferGeometry, ShaderMaterial } from "three";
import { SPOTS } from "./spots";
import { get } from "./store";
import { U } from "./world";

/** Quiet rings over the things that can be used. They brighten as you come close. */
export const Markers = () => {
  const [geo, mat, hot] = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(SPOTS.flatMap((s) => [s.at[0], s.at[1] + (s.id === "experience" || s.id === "door" ? 0 : 0.16), s.at[2]]));
    const h = new BufferAttribute(new Float32Array(SPOTS.length), 1);
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("aHot", h);
    const m = new ShaderMaterial({
      uniforms: { uTime: U.uTime, uCam: U.uCam, uPx: { value: 1 }, uOn: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: `attribute float aHot; uniform vec3 uCam; uniform float uPx, uOn; varying float vA, vH;
      void main(){ float d = length(position-uCam); vH = aHot; vA = uOn*(smoothstep(6.5,2.2,d)*0.75+aHot)*smoothstep(0.35,0.8,d);
        vec4 mv = viewMatrix*vec4(position,1.0); gl_PointSize = uPx*(11.0+9.0*aHot); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `uniform float uTime; varying float vA, vH; void main(){ float r = length(gl_PointCoord-0.5)*2.0;
        float ring = smoothstep(0.16,0.0,abs(r-0.78)); float dot_ = smoothstep(0.30,0.16,r); float p = 0.75+0.25*sin(uTime*2.4);
        gl_FragColor = vec4(vec3(1.0,0.93,0.82)*(ring*(0.35+0.65*vH)+dot_)*vA*p*1.6, 1.0); }`,
    });
    return [g, m, h];
  }, []);
  useFrame(({ size, gl }, dt) => {
    const s = get();
    mat.uniforms.uPx.value = (gl.getPixelRatio() * size.height) / 620;
    const e = 1 - Math.exp(-dt * 10);
    mat.uniforms.uOn.value += ((s.entered && !s.open ? 1 : 0) - mat.uniforms.uOn.value) * e;
    SPOTS.forEach((p, i) => hot.setX(i, hot.getX(i) + ((s.hover === p.id ? 1 : 0) - hot.getX(i)) * e));
    hot.needsUpdate = true;
  });
  return <points geometry={geo} material={mat} frustumCulled={false} renderOrder={20} />;
};
