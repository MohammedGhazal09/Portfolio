import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { CubeCamera, CubeUVReflectionMapping, HalfFloatType, PMREMGenerator, ShaderMaterial, WebGLCubeRenderTarget, WebGLRenderTarget } from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { PROBE } from "./baked";
import { applyNight, U } from "./world";

const SHOTS = [
  { name: "tDay", night: 0, lamp: 0 },
  { name: "tDusk", night: 0.5, lamp: 0 },
  { name: "tNight", night: 1, lamp: 0 },
  { name: "tLamps", night: 1, lamp: 1 },
];

/**
 * What the room reflects. It is photographed once, under the loading cover. The light adds up,
 * so any hour is a sum of the four pictures: reflections fade with the light and nothing is drawn twice.
 */
export const useProbe = (wanted: number) => {
  const { gl, scene } = useThree();
  // its size is part of every material's program: changing it in the middle of a walk would freeze the page
  const [size] = useState(wanted);
  const at = useRef(-1);
  const kit = useMemo(() => {
    const atlas = new WebGLRenderTarget(3 * size, 4 * size, { type: HalfFloatType, depthBuffer: false });
    atlas.texture.mapping = CubeUVReflectionMapping;
    const blend = new ShaderMaterial({
      uniforms: { tDay: { value: null }, tDusk: { value: null }, tNight: { value: null }, tLamps: { value: null }, uW: { value: [0, 0, 0] }, uLamp: U.uLamp },
      depthTest: false,
      depthWrite: false,
      vertexShader: "void main(){ gl_Position = vec4(position.xy, 1.0, 1.0); }",
      fragmentShader: /* glsl */ `
        uniform sampler2D tDay, tDusk, tNight, tLamps; uniform vec3 uW; uniform float uLamp;
        void main(){
          ivec2 p = ivec2(gl_FragCoord.xy);
          vec4 night = texelFetch(tNight, p, 0);
          gl_FragColor = texelFetch(tDay, p, 0)*uW.x + texelFetch(tDusk, p, 0)*uW.y + night*uW.z + (texelFetch(tLamps, p, 0) - night)*uLamp;
        }`,
    });
    return { atlas, blend, quad: new FullScreenQuad(blend), shots: [] as WebGLRenderTarget[] };
  }, [size]);
  useEffect(() => {
    const { atlas, blend, quad, shots } = kit;
    at.current = -1;
    // black until the pictures are taken, so materials compile with reflections once and for all
    gl.setRenderTarget(atlas);
    gl.clear();
    gl.setRenderTarget(null);
    scene.environment = atlas.texture;
    return () => {
      for (const t of shots.splice(0)) t.dispose();
      atlas.dispose();
      blend.dispose();
      quad.dispose();
    };
  }, [kit, gl, scene]);
  useFrame(() => {
    const { atlas, blend, quad, shots } = kit;
    const n = U.uNight.value;
    if (n === at.current) return;
    const target = gl.getRenderTarget();
    if (at.current < 0) {
      const clear = gl.autoClear; // the effect composer turns this off
      const eye = U.uCam.value.clone();
      const cube = new WebGLCubeRenderTarget(size, { type: HalfFloatType, generateMipmaps: true });
      const cam = new CubeCamera(0.05, 900, cube);
      const pmrem = new PMREMGenerator(gl);
      cam.position.set(...(PROBE.uProbePos.value as [number, number, number]));
      U.uCam.value.copy(cam.position);
      U.uSkyMax.value = 5;
      gl.autoClear = true;
      for (const { name, night, lamp } of SHOTS) {
        applyNight(night);
        U.uLamp.value = lamp;
        cam.update(gl, scene);
        const shot = pmrem.fromCubemap(cube.texture);
        shots.push(shot);
        blend.uniforms[name].value = shot.texture;
      }
      gl.autoClear = clear;
      U.uSkyMax.value = 40;
      U.uCam.value.copy(eye);
      cube.dispose();
      pmrem.dispose();
    }
    // between two of its pictures, in proportion
    blend.uniforms.uW.value = [Math.max(0, 1 - 2 * n), 1 - Math.abs(2 * n - 1), Math.max(0, 2 * n - 1)];
    gl.setRenderTarget(atlas);
    quad.render(gl);
    gl.setRenderTarget(target);
    at.current = n;
  });
};
