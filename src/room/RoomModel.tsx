import { useGLTF, useTexture } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  Color,
  CubeCamera,
  DoubleSide,
  HalfFloatType,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  Object3D,
  PlaneGeometry,
  PMREMGenerator,
  SRGBColorSpace,
  type Texture,
  Vector3,
  WebGLCubeRenderTarget,
  type WebGLRenderTarget,
} from "three";
import { bake, PROBE } from "./baked";
import type { Quality } from "./quality";
import { makeScreens } from "./screens";
import { get } from "./store";
import { U } from "./world";

const lightmap = (t: Texture) => {
  t.flipY = false;
  t.colorSpace = NoColorSpace;
  t.anisotropy = 4;
  return t;
};

/** Reflection probe: photographs the room once loaded, and again whenever the light settles. */
const useProbe = (q: Quality) => {
  const { gl, scene } = useThree();
  const last = useRef(-1);
  const rt = useRef<WebGLRenderTarget | null>(null);
  const kit = useMemo(() => {
    const cube = new WebGLCubeRenderTarget(q.probe, { type: HalfFloatType, generateMipmaps: true });
    const cam = new CubeCamera(0.05, 900, cube);
    cam.position.set(...(PROBE.uProbePos.value as [number, number, number]));
    return { cube, cam, pmrem: new PMREMGenerator(gl) };
  }, [gl, q.probe]);
  useEffect(
    () => () => {
      kit.cube.dispose();
      kit.pmrem.dispose();
      rt.current?.dispose();
    },
    [kit],
  );
  useFrame(() => {
    const n = U.uNight.value;
    // two bounces on load, then follow the light in coarse steps
    const step = Math.round(n * 20);
    if (step === last.current) return;
    last.current = step;
    const cam = U.uCam.value.clone();
    U.uCam.value.copy(kit.cam.position);
    U.uSkyMax.value = 5;
    const clear = gl.autoClear; // the effect composer turns this off
    gl.autoClear = true;
    kit.cam.update(gl, scene);
    gl.autoClear = clear;
    U.uSkyMax.value = 40;
    U.uCam.value.copy(cam);
    const next = kit.pmrem.fromCubemap(kit.cube.texture);
    scene.environment = next.texture;
    rt.current?.dispose();
    rt.current = next;
  });
};

const LED = new Color(3.8, 2.1, 0.95);
const LAMP = new Color(2.6, 1.45, 0.66);

/** backlit key caps, laid over the laptop's deck */
const keyPlane = new PlaneGeometry(0.28, 0.12).rotateX(-Math.PI / 2).translate(0, 0.0149, -0.04);

export const RoomModel = ({ q, onReady }: { q: Quality; onReady: () => void }) => {
  const { scene } = useGLTF("/room/room.glb");
  const [d1, n1, d2, n2] = useTexture([
    "/room/lm1_day.webp",
    "/room/lm1_night.webp",
    "/room/lm2_day.webp",
    "/room/lm2_night.webp",
  ]);
  const screens = useMemo(makeScreens, []);
  const gl = useThree((s) => s.gl);

  const parts = useMemo(() => {
    [d1, n1, d2, n2].forEach(lightmap);
    const maxA = Math.min(8, gl.capabilities.getMaxAnisotropy());
    const done = new Map<string, Material>();
    const panels: MeshBasicMaterial[] = [];
    scene.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      let root: Object3D = o;
      while (root.parent && root.parent !== scene) root = root.parent;
      const name = root.name;
      const src = o.material as MeshStandardMaterial;
      if (name === "glass" || name === "door_glass") {
        // reflection only, added on top of the view
        o.material = new MeshStandardMaterial({ color: 0, roughness: 0.02, metalness: 0, transparent: true, depthWrite: false, blending: AdditiveBlending, envMapIntensity: 0.75 });
        o.renderOrder = 5;
        return;
      }
      if (name.startsWith("screen")) {
        const m = new MeshBasicMaterial({ map: screens[name as keyof typeof screens].t });
        panels.push(m);
        o.material = m;
        return;
      }
      const kind = name === "lm1" ? 1 : name === "lm2" ? 2 : 0;
      const key = `${src.uuid}-${kind}-${name.startsWith("art") ? name : ""}`;
      let m = done.get(key) as MeshStandardMaterial | undefined;
      if (!m) {
        m = src.clone();
        for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = maxA;
        if (m.map) m.map.colorSpace = SRGBColorSpace;
        if (name.startsWith("art")) {
          m.map = screens[name as keyof typeof screens].t;
          m.color.set(1, 1, 1);
          m.roughness = 0.35;
          m.metalness = 0;
        }
        if (m.transparent || m.alphaTest > 0) {
          // foliage
          m.transparent = false;
          m.depthWrite = true;
          m.alphaTest = 0.45;
          m.side = DoubleSide;
        }
        const base = m.name.split(".")[0];
        const lamp = name === "vlamps";
        bake(m, {
          lmDay: kind === 1 ? d1 : kind === 2 ? d2 : undefined,
          lmNight: kind === 1 ? n1 : n2,
          emissive: base === "led" ? LED : lamp ? LAMP : undefined,
          globes: lamp,
          reflect: base === "floor" ? 1.15 : base === "plaster" ? 0.35 : 1,
        });
        done.set(key, m);
      }
      o.material = m;
    });
    const find = (n: string) => scene.getObjectByName(n);
    const shoe = find("i_shoe");
    let shoePivot: Object3D | null = null;
    if (shoe) {
      scene.updateMatrixWorld(true);
      const c = new Vector3(3.92, 1.14, -0.92);
      shoePivot = new Object3D();
      shoePivot.position.copy(c);
      scene.add(shoePivot);
      shoePivot.attach(shoe);
    }
    const door = [find("door"), find("door_glass")].flatMap((o) => (o ? [{ o, x: o.position.x }] : []));
    return { door, panels, buzz: find("i_buzzer_top"), shoe: shoePivot, buzzY: find("i_buzzer_top")?.position.y ?? 0 };
  }, [scene, d1, n1, d2, n2, screens, gl]);

  useEffect(onReady, [onReady]);
  useProbe(q);

  const clock = useRef({ t: 0, next: 0, turn: 0, door: 0, press: 0 });
  useFrame((_, dt) => {
    const k = clock.current;
    k.t += dt;
    const s = get();
    k.door += ((s.door ? 1 : 0) - k.door) * (1 - Math.exp(-dt * 3.2));
    for (const d of parts.door) d.o.position.x = d.x - 1.43 * k.door;
    k.press += ((s.open === "clutch" ? 1 : 0) - k.press) * (1 - Math.exp(-dt * 14));
    if (parts.buzz) parts.buzz.position.y = parts.buzzY - 0.014 * k.press;
    if (parts.shoe) {
      parts.shoe.rotation.y += dt * (s.open === "plashoe" ? 1.1 : 0.35);
      parts.shoe.position.y = 1.14 + Math.sin(k.t * 1.3) * 0.012;
    }
    // canvas uploads are the costliest thing here: one screen per turn, none from the garden
    if (k.t >= k.next && U.uCam.value.z > -9) {
      k.next = k.t + 1 / 45;
      const turn = ++k.turn;
      (turn % 12 === 0 ? screens.screen_intercom : [screens.screen_phone, screens.screen_laptop, screens.screen_monitor][turn % 3]).draw(k.t);
    }
    // keep panels at a believable brightness against the eye adaptation
    const b = 1.75 / Math.max(0.6, U.uExposure.value) ** 0.75;
    for (const m of parts.panels) m.color.setScalar(b);
  });
  return (
    <>
      <primitive object={scene} />
      <mesh position={[-2.05, 0.755, -2.36]} rotation-y={-0.22}>
        <primitive object={keyPlane} attach="geometry" />
        <meshBasicMaterial map={screens.keys.t} transparent polygonOffset polygonOffsetFactor={-2} depthWrite={false} />
      </mesh>
    </>
  );
};

useGLTF.preload("/room/room.glb");
