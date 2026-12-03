import { useGLTF, useTexture } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AdditiveBlending,
  Color,
  CubeCamera,
  DoubleSide,
  Euler,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  Object3D,
  type PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  ShaderMaterial,
  SRGBColorSpace,
  type Texture,
  Vector3,
  WebGLCubeRenderTarget,
  type WebGLRenderTarget,
} from "three";
import { bake, PROBE } from "./baked";
import { madinah } from "./canvas";
import { file } from "./files";
import { KEYS, pressed, SHEET } from "./keyboard";
import { frame } from "./laptop";
import type { Quality } from "./quality";
import { makeScreens } from "./screens";
import { bands, windChime } from "./sound";
import { get } from "./store";
import { U } from "./world";

const lightmap = (t: Texture) => {
  t.flipY = false;
  t.colorSpace = NoColorSpace;
  t.anisotropy = 4;
  return t;
};

/**
 * Reflection probe: photographs the room once loaded, and again whenever the light settles.
 * One face of the cube per frame, then the blur, so a change of light never costs a frame.
 */
const useProbe = (q: Quality) => {
  const { gl, scene } = useThree();
  const st = useRef({ last: -1, step: -1, face: 0 });
  const rt = useRef<WebGLRenderTarget | null>(null);
  const kit = useMemo(() => {
    const cube = new WebGLCubeRenderTarget(q.probe, { type: HalfFloatType, generateMipmaps: true });
    const cam = new CubeCamera(0.05, 900, cube);
    cam.position.set(...(PROBE.uProbePos.value as [number, number, number]));
    cam.coordinateSystem = gl.coordinateSystem;
    cam.updateCoordinateSystem();
    cam.updateMatrixWorld();
    return { cube, cam, pmrem: new PMREMGenerator(gl) };
  }, [gl, q.probe]);
  useEffect(() => {
    const s = st.current;
    s.last = s.step = -1;
    // a black room to reflect until the first picture, so materials compile with reflections once and for all
    kit.cube.clear(gl, true, true, false);
    rt.current = kit.pmrem.fromCubemap(kit.cube.texture);
    scene.environment = rt.current.texture;
    return () => {
      kit.cube.dispose();
      kit.pmrem.dispose();
      rt.current?.dispose();
      rt.current = null;
    };
  }, [kit, gl, scene]);
  useFrame(() => {
    const s = st.current;
    if (s.step < 0) {
      // follow the light in coarse steps
      const step = Math.round(U.uNight.value * 14);
      if (step === s.last) return;
      s.step = step;
      s.face = 0;
    }
    const first = s.last < 0;
    const cam = U.uCam.value.clone();
    const target = gl.getRenderTarget();
    const clear = gl.autoClear; // the effect composer turns this off
    U.uCam.value.copy(kit.cam.position);
    U.uSkyMax.value = 5;
    gl.autoClear = true;
    // the very first picture is taken at once: there is nothing to reflect without it
    for (const end = first ? 6 : s.face + 1; s.face < Math.min(6, end); s.face++) {
      kit.cube.texture.generateMipmaps = s.face === 5;
      gl.setRenderTarget(kit.cube, s.face);
      gl.render(scene, kit.cam.children[s.face] as PerspectiveCamera);
      if (!first) {
        s.face++;
        break;
      }
    }
    gl.setRenderTarget(target);
    gl.autoClear = clear;
    U.uSkyMax.value = 40;
    U.uCam.value.copy(cam);
    if (first || s.face > 6) {
      rt.current = kit.pmrem.fromCubemap(kit.cube.texture, rt.current);
      scene.environment = rt.current.texture;
      s.last = s.step;
      s.step = -1;
    } else if (s.face === 6) s.face = 7; // blur on the next frame
  });
};

const LED = new Color(3.8, 2.1, 0.95);
const LAMP = new Color(1.25, 0.7, 0.31);

/** where each screen hangs, for deciding which ones deserve a redraw */
const PANELS: Record<string, [Vector3, number]> = {
  screen_phone: [new Vector3(-3.62, 0.86, -2.36), 30],
  screen_laptop: [new Vector3(-2.05, 0.87, -2.36), 30],
  screen_monitor: [new Vector3(-2.85, 1.1, -2.66), 30],
  screen_intercom: [new Vector3(0.36, 1.49, 3.47), 20],
  art_0: [new Vector3(-4.46, 1.49, -0.9), 12],
  art_1: [new Vector3(-4.46, 1.49, -0.18), 12],
  art_2: [new Vector3(-4.46, 1.49, 0.54), 12],
};

/* legends on both keyboards. The big one shimmers through the rainbow, the laptop's are white. */
const LAP = { y: 0.755, z: -0.04, s: 0.0002 };
const legendMaterial = (map: Texture, rgb: number) =>
  new ShaderMaterial({
    uniforms: { map: { value: map }, uTime: U.uTime, uNight: U.uNight, uExposure: U.uExposure, uRgb: { value: rgb } },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D map; uniform float uTime, uNight, uExposure, uRgb; varying vec2 vUv;
    void main(){
      float a = texture2D(map, vUv).a;
      vec3 hue = 0.5 + 0.5*cos(6.2832*(vUv.x*0.9 + vUv.y*0.25 - uTime*0.12 + vec3(0.0,0.33,0.67)));
      vec3 c = mix(vec3(0.82,0.88,1.0)*0.55, hue*hue*1.6, uRgb);
      gl_FragColor = vec4(c * (0.75 + 0.5*uNight) / max(0.6, uExposure), a);
    }`,
  });

/** a light under each key of the laptop as the editor types */
const makeGlow = () => {
  const m = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: `varying vec2 vUv; varying float vK; void main(){ vUv = uv*2.0-1.0; vK = instanceMatrix[1][1]; mat4 i = instanceMatrix; i[1][1] = 1.0; gl_Position = projectionMatrix*modelViewMatrix*i*vec4(position,1.0); }`,
    fragmentShader: `varying vec2 vUv; varying float vK; void main(){ float d = max(abs(vUv.x), abs(vUv.y)); float a = exp(-d*d*2.2)*smoothstep(1.0,0.7,d); gl_FragColor = vec4(vec3(0.30,0.55,1.0)*a*vK*1.1, 1.0); }`,
  });
  const g = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), m, 8);
  g.frustumCulled = false;
  g.renderOrder = 3;
  return g;
};

/** hangs a part on a pivot so it can turn about the right point */
const hinge = (scene: Object3D, name: string, x: number, y: number, z: number) => {
  const o = scene.getObjectByName(name);
  if (!o) throw new Error(`the room has no ${name}`);
  const p = new Object3D();
  p.position.set(x, y, z);
  scene.add(p);
  p.updateMatrixWorld();
  p.attach(o);
  return p;
};

export const RoomModel = ({ q }: { q: Quality }) => {
  const { scene: model } = useGLTF(file("room.glb"));
  const [d1, n1, d2, n2] = useTexture([
    file("lm1_day.webp"),
    file("lm1_night.webp"),
    file("lm2_day.webp"),
    file("lm2_night.webp"),
  ]);
  const screens = useMemo(makeScreens, []);
  const glow = useMemo(makeGlow, []);
  const keyMats = useMemo(() => [legendMaterial(screens.legends, 0), legendMaterial(screens.legends, 1)], [screens]);
  const gl = useThree((s) => s.gl);
  // a slower tier shows fewer shells of the same rug: rebuilding the room mid-walk would stall it
  const [shells] = useState(q.shells);

  const parts = useMemo(() => {
    // the loaded model is shared and outlives this component
    const scene = model.clone(true);
    [d1, n1, d2, n2].forEach(lightmap);
    const maxA = Math.min(8, gl.capabilities.getMaxAnisotropy());
    const done = new Map<string, Material>();
    const panels: MeshBasicMaterial[] = [];
    let rug: InstancedBufferGeometry | null = null;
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
        const m = new MeshBasicMaterial({ map: screens.live[name].t });
        panels.push(m);
        o.material = m;
        return;
      }
      const base = src.name.split(".")[0];
      const kind = name === "lm1" ? 1 : name === "lm2" ? 2 : 0;
      const art = name.startsWith("art");
      const pend = name.startsWith("i_pend") && base !== "black";
      const curtain = name === "i_curtain";
      const fur = kind === 2 && base === "teddy";
      const key = `${src.uuid}-${kind}-${art ? name : ""}-${pend}-${curtain}`;
      let m = done.get(key) as MeshStandardMaterial | undefined;
      if (!m) {
        m = src.clone();
        for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = maxA;
        if (m.map) m.map.colorSpace = SRGBColorSpace;
        const printed = art ? screens.live[name].t : base === "spines" ? screens.spines : base === "label" ? screens.label : null;
        if (printed) {
          m.map = printed;
          m.color.set(1, 1, 1);
          m.roughness = art ? 0.6 : 0.55;
          m.metalness = 0;
        }
        const leaf = m.transparent || m.alphaTest > 0;
        if (leaf) {
          m.transparent = false;
          m.depthWrite = true;
          m.alphaTest = 0.45;
          m.side = DoubleSide;
        }
        bake(m, {
          lmDay: kind === 1 ? d1 : kind === 2 ? d2 : undefined,
          lmNight: kind === 1 ? n1 : n2,
          emissive: base === "led" ? LED : pend ? LAMP : undefined,
          globes: pend,
          reflect: base === "floor" ? 0.9 : base === "plaster" ? 0.35 : 1,
          sway: leaf ? "leafSway(p)" : curtain ? "curtainSway(p)" : undefined,
          fur,
        });
        done.set(key, m);
      }
      o.material = m;
      if (fur) {
        rug = new InstancedBufferGeometry().copy(o.geometry as InstancedBufferGeometry);
        rug.setAttribute("aShell", new InstancedBufferAttribute(Float32Array.from({ length: shells }, (_, i) => i / (shells - 1)), 1));
        rug.instanceCount = shells;
        o.geometry = rug;
      }
    });
    scene.updateMatrixWorld(true);
    const part = (name: string, x: number, y: number, z: number) => hinge(scene, name, x, y, z);
    const door = ["door", "door_glass"].flatMap((n) => {
      const o = scene.getObjectByName(n);
      return o ? [{ o, x: o.position.x }] : [];
    });
    const buzz = scene.getObjectByName("i_buzzer_top")!;
    const cones = scene.getObjectByName("i_cones")!;
    return {
      scene,
      door,
      panels,
      rug: rug as InstancedBufferGeometry | null,
      buzz,
      buzzY: buzz.position.y,
      cones,
      conesX: cones.position.x,
      shoe: part("i_shoe", 3.92, 1.14, -0.92),
      platter: part("i_platter", -4.19, 0.76, -0.355),
      arm: part("i_arm", -4.3, 0.744, -0.565),
      hands: [part("i_hh", 4.499, 2.06, -0.92), part("i_mm", 4.499, 2.06, -0.92), part("i_ss", 4.499, 2.06, -0.92)],
      pend: [part("i_pend0", -1.62, 2.8, 3.1), part("i_pend1", 2.75, 3.3, -1.9)],
      uke: part("i_uke", 2.55, 1.75, 3.46),
      chimes: Array.from({ length: 6 }, (_, i) => part(`i_chime${i}`, 3.6 + 0.068 * Math.cos((i * Math.PI) / 3), 2.895, -4.75 - 0.068 * Math.sin((i * Math.PI) / 3))),
      clap: part("i_clap", 3.6, 2.89, -4.75),
    };
  }, [model, d1, n1, d2, n2, screens, gl, shells]);

  useProbe(q);

  const clock = useRef({ t: 0, turn: 0, door: 0, press: 0, spin: 0, arm: 0, side: 0, ring: 0, strum: 0, pulse: 0, due: 0, drawn: new Map<string, number>() });
  useFrame(({ camera }, dt) => {
    const k = clock.current;
    k.t += dt;
    frame(dt);
    const s = get();
    const toward = (v: number, goal: number, rate: number) => v + (goal - v) * (1 - Math.exp(-dt * rate));
    k.door = toward(k.door, s.door ? 1 : 0, 3.2);
    for (const d of parts.door) d.o.position.x = d.x - 1.43 * k.door;
    const gust = 0.5 + 0.5 * Math.sin(k.t * 0.37) * Math.sin(k.t * 0.23 + 1);
    U.uDraft.value = toward(U.uDraft.value, k.door * (0.35 + 0.65 * gust), 1.6);
    k.press = toward(k.press, s.open === "clutch" ? 1 : 0, 14);
    parts.buzz.position.y = parts.buzzY - 0.014 * k.press;
    parts.shoe.rotation.y += dt * (s.open === "plashoe" ? 1.1 : 0.35);
    parts.shoe.position.y = 1.14 + Math.sin(k.t * 1.3) * 0.012;

    /* the record player */
    k.arm = toward(k.arm, s.music ? 1 : 0, 2.6);
    k.spin = toward(k.spin, s.music && k.arm > 0.4 ? 1 : 0, s.music ? 2.5 : 1.1);
    k.side = s.music ? Math.min(1, k.side + dt / 400) : 0;
    parts.platter.rotation.y -= 3.49 * k.spin * dt;
    // lifts clear on the way over, rides the groove's warp once it is down
    const lift = Math.sin(Math.PI * Math.min(1, k.arm * 1.02)) * 0.07;
    parts.arm.rotation.set(0, (-(25 + 23 * k.side) * Math.PI * k.arm) / 180, lift + Math.sin(k.t * 3.49) * 0.0022 * k.spin, "YZX");
    parts.cones.position.x = parts.conesX + (s.music ? (bands(6)[0] ** 2) * 0.0035 : 0);

    /* the clock */
    const c = madinah();
    parts.hands[0].rotation.x = (((c.h % 12) + c.m / 60) / 12) * Math.PI * 2;
    parts.hands[1].rotation.x = ((c.m + c.s / 60) / 60) * Math.PI * 2;
    const tick = c.s % 1;
    parts.hands[2].rotation.x = ((Math.floor(c.s) + Math.min(1, tick * 9) - 1 + (tick < 0.25 ? Math.sin(tick * 50) * Math.exp(-tick * 18) * 0.25 : 0)) / 60) * Math.PI * 2;

    /* things that answer a touch, and the wind */
    if (s.pulse && s.pulse.n !== k.pulse) {
      k.pulse = s.pulse.n;
      if (s.pulse.id === "chime") k.ring = 1;
      if (s.pulse.id === "ukulele") k.strum = 1;
    }
    k.ring *= Math.exp(-dt * 0.55);
    k.strum *= Math.exp(-dt * 3.2);
    if (Math.random() < dt * 0.10 * gust) windChime();
    const breeze = 0.006 + 0.02 * gust;
    parts.chimes.forEach((p, i) => {
      const w = breeze + 0.11 * k.ring;
      p.rotation.set(Math.sin(k.t * (2.1 + i * 0.17) + i * 2) * w, 0, Math.cos(k.t * (1.9 + i * 0.13) + i) * w);
    });
    parts.clap.rotation.set(Math.sin(k.t * 1.7) * (breeze * 2 + 0.10 * k.ring), k.t * 0.2, Math.cos(k.t * 1.5) * (breeze * 2 + 0.10 * k.ring));
    parts.uke.rotation.set(Math.sin(k.t * 34) * 0.006 * k.strum, 0, Math.sin(k.t * 21) * 0.02 * k.strum);
    parts.pend.forEach((p, i) => {
      const w = 0.004 + 0.02 * U.uDraft.value;
      p.rotation.set(Math.sin(k.t * (1.5 - i * 0.3) + i) * w, 0, Math.cos(k.t * (1.3 - i * 0.2)) * w * 0.7);
    });

    /* what stands in the rug, thinner from far away */
    if (parts.rug) {
      const d = Math.hypot(camera.position.x - 2.75, camera.position.z + 1.75);
      parts.rug.instanceCount = Math.max(2, Math.round(q.shells * Math.min(1, Math.max(0.2, 1.5 - d / 4.5))));
    }

    /* canvas uploads are the costliest thing here: only what is in view, one a frame, the most overdue first */
    const dir = camera.getWorldDirection(new Vector3());
    let best = "";
    let late = 1;
    for (const [name, [at, hz]] of Object.entries(PANELS)) {
      const v = at.clone().sub(camera.position);
      const d = v.length();
      if (v.dot(dir) / d < 0.42 && d > 0.8) continue;
      const rate = hz * (d < 2 ? 1 : d < 4 ? 0.6 : d < 8 ? 0.35 : d < 14 ? 0.12 : 0);
      const over = (k.t - (k.drawn.get(name) ?? -9)) * rate;
      if (over > late) [late, best] = [over, name];
    }
    if (best) {
      k.drawn.set(best, k.t);
      screens.live[best].draw(k.t);
    }

    /* keys light up as they go down */
    const m = new Matrix4();
    for (let i = 0; i < 8; i++) {
      const p = pressed[i];
      const rect = p && KEYS.get(p.key);
      const a = p ? Math.exp(-Math.max(0, k.t - p.at) * 7) : 0;
      if (!rect || a < 0.02) m.makeScale(0, 0, 0);
      else {
        const [x, y, w, h] = rect;
        m.makeScale(w * LAP.s * 1.25, a, h * LAP.s * 1.25).setPosition((x - SHEET.w / 2) * LAP.s, 0.0168, (y - SHEET.h / 2) * LAP.s + LAP.z);
      }
      glow.setMatrixAt(i, m);
    }
    glow.instanceMatrix.needsUpdate = true;

    // keep panels at a believable brightness against the eye adaptation
    const b = 2.1 / Math.max(0.6, U.uExposure.value) ** 0.75;
    for (const p of parts.panels) p.color.setScalar(b);
  });
  return (
    <>
      <primitive object={parts.scene} />
      <group position={[-2.05, LAP.y, -2.36]} rotation={LAPTOP_TURN}>
        <mesh material={keyMats[0]} position={[0, 0.0164, LAP.z]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[0.28, 0.12]} />
        </mesh>
        <primitive object={glow} />
      </group>
      <mesh material={keyMats[1]} position={[-2.87, 0.7774, -2.265]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[0.336, 0.144]} />
      </mesh>
    </>
  );
};
const LAPTOP_TURN = new Euler(0, -0.22, 0);

useGLTF.preload(file("room.glb"));
