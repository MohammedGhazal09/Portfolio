import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import { Frustum, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, type Mesh, PerspectiveCamera, Plane, Vector3, Vector4, WebGLRenderTarget } from "three";
import { MIRROR } from "./baked";
import { U } from "./world";

/** from clip space to texture space */
const BIAS = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
const FLIP = new Matrix4().makeScale(1, -1, 1);
const UP = new Vector3(0, 1, 0);
/** further away the probe does */
const REACH = 12;

/**
 * Draws the house once more from below the floor, at a size a satin surface can hold, whenever the floor is in view.
 * `flat` is what lies in the plane itself, `unseen` what it would never show. Grass and everything else on layer 1 stays out of it.
 */
export const useMirror = (on: boolean, flat: Mesh[], unseen: Mesh[]) => {
  const { gl, scene } = useThree();
  const kit = useMemo(() => {
    const target = new WebGLRenderTarget(800, 450, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
    const cam = new PerspectiveCamera();
    cam.matrixWorldAutoUpdate = false;
    return { target, cam, view: new Matrix4(), frustum: new Frustum(), plane: new Plane(), clip: new Vector4(), q: new Vector4(), eye: new Vector3() };
  }, []);
  const hidden = useMemo(() => [...flat, ...unseen], [flat, unseen]);
  useEffect(() => {
    MIRROR.uMirror.value = kit.target.texture;
    return () => {
      MIRROR.uMirrorOn.value = 0;
      kit.target.dispose();
    };
  }, [kit]);
  useFrame(({ camera }) => {
    const { target, cam, view, frustum, plane, clip, q, eye } = kit;
    MIRROR.uMirrorOn.value = 0;
    if (!on || camera.position.y < 0.1 || Math.hypot(camera.position.x, camera.position.z) > REACH) return;
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!flat.some((m) => frustum.intersectsObject(m))) return;

    // the eye below the floor; its picture is mirrored too, so that triangles keep facing the right way
    cam.matrixWorld.multiplyMatrices(FLIP, camera.matrixWorld).multiply(FLIP);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    // an off-centre picture (an open panel) is off-centre the other way up
    const e = cam.projectionMatrix.elements;
    e[9] = -e[9];
    MIRROR.uMirrorM.value.copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);

    // lean the near plane onto the floor, so nothing under it gets into the picture (Lengyel)
    plane.set(UP, 0).applyMatrix4(cam.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = clip.z + 1;
    e[14] = clip.w;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    const before = gl.getRenderTarget();
    const clear = gl.autoClear; // the effect composer turns this off
    eye.copy(U.uCam.value);
    U.uCam.value.setFromMatrixPosition(cam.matrixWorld);
    U.uSkyMax.value = 5;
    for (const m of hidden) m.visible = false;
    gl.autoClear = true;
    gl.setRenderTarget(target);
    gl.render(scene, cam);
    gl.setRenderTarget(before);
    gl.autoClear = clear;
    for (const m of hidden) m.visible = true;
    U.uSkyMax.value = 40;
    U.uCam.value.copy(eye);
    MIRROR.uMirrorOn.value = 1;
  });
};
