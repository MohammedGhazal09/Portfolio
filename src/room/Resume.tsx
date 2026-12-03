import { useTexture } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Quaternion, ShaderMaterial, SRGBColorSpace, Vector2, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { file } from "./files";
import { get } from "./store";
import { U } from "./world";

/* a US Letter page; what is printed ends PRINT metres below the top */
const W = 0.2159;
const H = 0.2794;
const PRINT = 0.195;
const ZOOM = 5;
/** where it lies: on the coffee table, beside the buzzer */
const REST = new Vector3(2.18, 0.38, -2.335);
const FLAT = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -0.3).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2));

const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** What the panel leaves free, in pixels: centre and size. Mirrors the classes on `Panel` in pages/Room.tsx. */
const free = (w: number, h: number) =>
  w >= 768 ? { x: (w - 456) / 2, y: 64 + (h - 160) / 2, w: w - 456 - 40, h: h - 160 } : { x: w / 2, y: 64 + (h - 460) / 2, w: w - 24, h: Math.max(160, h - 460) };

/** The CV on a clipboard. Opening it lifts it off the table into the visitor's hands: drag moves it, the wheel or two fingers zoom. */
export const Resume = () => {
  const { gl } = useThree();
  const page = useTexture(file("cv.webp"), (t) => {
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
  });

  const [board, paper, trim, shadow] = useMemo(() => {
    const sheet = new PlaneGeometry(W, H, 1, 20);
    const at = sheet.getAttribute("position");
    // the loose end lifts a little
    for (let i = 0; i < at.count; i++) at.setZ(i, 0.0032 + 0.005 * Math.max(0, 0.35 - (at.getY(i) / H + 0.5)) ** 2 / 0.1225);
    const paper = new MeshBasicMaterial({ map: page });
    const wood = new Mesh(new BoxGeometry(0.236, 0.33, 0.005).translate(0, 0.008, 0), new MeshStandardMaterial({ color: "#7a4a2a", roughness: 0.5, emissive: "#7a4a2a" }));
    const clip = new Mesh(
      mergeGeometries([
        new BoxGeometry(0.076, 0.02, 0.0025).translate(0, H / 2 + 0.008, 0.0055),
        new CylinderGeometry(0.0046, 0.0046, 0.076, 20).rotateZ(Math.PI / 2).translate(0, H / 2 + 0.017, 0.0075),
      ]),
      new MeshStandardMaterial({ color: "#d9b06a", metalness: 0.75, roughness: 0.34, emissive: "#8a6430" }),
    );
    const board = new Group();
    board.add(wood, new Mesh(sheet, paper), clip);
    const shadow = new Mesh(
      new PlaneGeometry(0.42, 0.52).rotateX(-Math.PI / 2).rotateY(-0.3),
      new ShaderMaterial({
        uniforms: { uOn: { value: 1 } },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        vertexShader: `varying vec2 vP; void main(){ vP = (uv-0.5)*vec2(0.42,0.52); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
        fragmentShader: `uniform float uOn; varying vec2 vP; void main(){ vec2 d = max(abs(vP)-vec2(0.112,0.160), 0.0); gl_FragColor = vec4(0.0,0.0,0.0,uOn*0.5*exp(-length(d)*42.0)); }`,
      }),
    );
    shadow.position.set(REST.x, 0.3765, REST.z - 0.006);
    // layer 1: the reflection probe never sees it
    for (const o of [board, shadow]) o.traverse((m) => m.layers.set(1));
    return [board, paper, [wood.material, clip.material], shadow] as const;
  }, [page]);

  const st = useRef({ lift: 0, zoom: 1, pan: new Vector2(), z: 1, p: new Vector2(), tilt: new Vector2(), hover: new Vector2(), d: 0.3, mine: false });

  useEffect(() => {
    const el = gl.domElement;
    const down = new Map<number, Vector2>();
    const open = () => get().open === "cv";
    const perPixel = () => (2 * st.current.d * Math.tan((46 * Math.PI) / 360)) / el.clientHeight;
    // keeps whatever is under (x, y) where it is
    const zoomAt = (x: number, y: number, by: number) => {
      const k = st.current;
      const z = clamp(k.zoom * by, 1, ZOOM);
      const f = free(el.clientWidth, el.clientHeight);
      const c = new Vector2(x - f.x, f.y - y).multiplyScalar(perPixel() * k.z);
      k.pan.addScaledVector(c, 1 / z - 1 / k.zoom);
      k.zoom = z;
      hold();
    };
    const hold = () => {
      const k = st.current;
      k.pan.x = clamp(k.pan.x, -W / 2, W / 2);
      k.pan.y = clamp(k.pan.y, -PRINT / 2, H - PRINT / 2);
    };
    const wheel = (e: WheelEvent) => {
      if (!open()) return;
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, Math.exp(-clamp(e.deltaY, -120, 120) * 0.0022));
    };
    const pd = (e: PointerEvent) => {
      if (!open()) return;
      el.setPointerCapture(e.pointerId);
      down.set(e.pointerId, new Vector2(e.clientX, e.clientY));
      el.style.cursor = "grabbing";
    };
    const pm = (e: PointerEvent) => {
      if (!open()) return;
      st.current.hover.set((e.clientX / el.clientWidth) * 2 - 1, (e.clientY / el.clientHeight) * 2 - 1);
      const from = down.get(e.pointerId);
      if (!from) return;
      const now = new Vector2(e.clientX, e.clientY);
      const other = [...down].find(([id]) => id !== e.pointerId)?.[1];
      if (other) zoomAt((now.x + other.x) / 2, (now.y + other.y) / 2, now.distanceTo(other) / Math.max(1, from.distanceTo(other)));
      const m = perPixel() / (other ? 2 : 1);
      st.current.pan.x += (now.x - from.x) * m;
      st.current.pan.y -= (now.y - from.y) * m;
      hold();
      down.set(e.pointerId, now);
    };
    const pu = (e: PointerEvent) => {
      down.delete(e.pointerId);
      if (!down.size) el.style.cursor = open() ? "grab" : "";
    };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("pointerdown", pd);
    el.addEventListener("pointermove", pm);
    el.addEventListener("pointerup", pu);
    el.addEventListener("pointercancel", pu);
    return () => {
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("pointerdown", pd);
      el.removeEventListener("pointermove", pm);
      el.removeEventListener("pointerup", pu);
      el.removeEventListener("pointercancel", pu);
      el.style.cursor = "";
    };
  }, [gl]);

  useFrame(({ camera, size }, dt) => {
    const k = st.current;
    const open = get().open === "cv";
    if (open !== k.mine) {
      k.mine = open;
      gl.domElement.style.cursor = open ? "grab" : "";
      if (open) {
        k.zoom = k.z = 1;
        k.pan.set(0, 0);
        k.p.set(0, 0);
        k.hover.set(0, 0);
      }
    }
    k.lift = reduced() ? Number(open) : clamp(k.lift + ((open ? 1 : -1) * dt) / 1.25, 0, 1);
    const e = smoother(k.lift);
    const ease = 1 - Math.exp(-dt * 16);
    k.z += (k.zoom - k.z) * ease;
    k.p.lerp(k.pan, ease);
    k.tilt.lerp(k.hover, 1 - Math.exp(-dt * 5));

    const cam = camera as PerspectiveCamera;
    const tan = Math.tan((46 * Math.PI) / 360);
    const { width: w, height: h } = size;
    const f = free(w, h);
    k.d = Math.max(((PRINT + 0.02) * h) / (2 * tan * f.h), ((W + 0.02) * h) / (2 * tan * f.w)) / k.z;
    // portrait screens widen the lens
    const far = (k.d * tan) / Math.tan((cam.fov * Math.PI) / 360);
    const m = (2 * k.d * tan) / h;
    // the picture itself is already slid aside for the panel
    const x = f.x - w / 2 + (w >= 768 ? w * 0.13 : 0);
    const y = h / 2 - f.y - (w >= 768 ? 0 : h * 0.24);
    const tilt = reduced() ? 0 : 0.09 / k.z;
    const hold = new Vector3(x * m + k.p.x, y * m + k.p.y - (H - PRINT) / 2, -far).applyMatrix4(cam.matrixWorld);
    const face = cam.quaternion.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), k.tilt.x * tilt)).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), k.tilt.y * tilt));
    board.position.lerpVectors(REST, hold, e);
    board.position.y += Math.sin(e * Math.PI) * 0.06;
    board.quaternion.slerpQuaternions(FLAT, face, e);

    // lit by the room on the table, evenly in the hand
    const day = U.uDayTint.value;
    const lamp = U.uLamp.value;
    const even = 1.4 / Math.max(0.3, U.uExposure.value);
    const on = (room: number) => room + (even - room) * e;
    paper.color.setRGB(on(day.r * 0.5 + lamp * 0.2), on(day.g * 0.47 + lamp * 0.15), on(day.b * 0.43 + lamp * 0.1));
    for (const m of trim) m.emissiveIntensity = on(day.r * 0.1 + lamp * 0.05) * (1 - 0.7 * e);
    (shadow.material as ShaderMaterial).uniforms.uOn.value = (1 - e) ** 2;
    shadow.visible = e < 1;
  });

  return (
    <>
      <primitive object={board} />
      <primitive object={shadow} />
    </>
  );
};
