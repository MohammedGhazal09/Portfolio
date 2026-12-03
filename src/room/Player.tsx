import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { CatmullRomCurve3, Euler, Quaternion, Vector3 } from "three";
import { START } from "./spot-points";
import { SPOTS, spot, type SpotId } from "./spots";
import { activate, get, input, set } from "./store";
import { applyNight, blocked, DOOR_BOX, EYE, floorAt, MAX_STEP, RADIUS, standNear, U } from "./world";

const DOOR_MID = new Vector3((DOOR_BOX[0] + DOOR_BOX[1]) / 2, EYE, -3.5);
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const inDoorway = (x: number, z: number) =>
  x > DOOR_BOX[0] - RADIUS && x < DOOR_BOX[1] + RADIUS && z > DOOR_BOX[2] - RADIUS && z < DOOR_BOX[3] + RADIUS;

const aim = (from: Vector3, to: Vector3) => {
  const d = to.clone().sub(from);
  return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
};
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

type Travel = { curve: CatmullRomCurve3; t: number; dur: number; yaw0: number; pitch0: number; yaw1: number; pitch1: number; fov: number };

export const Player = () => {
  const { camera, gl } = useThree();
  const p = useRef({
    pos: new Vector3(...START),
    vx: 0,
    vz: 0,
    yaw: input.yaw,
    pitch: input.pitch,
    fov: 62,
    shift: 0,
    hold: false,
    night: 0,
    clock: 0,
    at: null as SpotId | null,
    travel: null as Travel | null,
  });

  useEffect(() => {
    const keys = new Set<string>();
    const sync = () => {
      const on = (...k: string[]) => (k.some((x) => keys.has(x)) ? 1 : 0);
      input.f = on("KeyW", "ArrowUp") - on("KeyS", "ArrowDown");
      input.s = on("KeyD", "ArrowRight") - on("KeyA", "ArrowLeft");
      input.run = keys.has("ShiftLeft") || keys.has("ShiftRight");
    };
    const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName);
    const down = (e: KeyboardEvent) => {
      const s = get();
      if (!s.entered || typing(e)) return;
      if (e.code === "Escape" && s.open) return set({ open: null });
      if (s.open) return;
      if (e.code === "KeyE" && !e.repeat && s.hover) return activate(s.hover);
      if (/^(Key[WASD]|Arrow)/.test(e.code)) e.preventDefault();
      keys.add(e.code);
      sync();
    };
    const up = (e: KeyboardEvent) => {
      keys.delete(e.code);
      sync();
    };
    const clear = () => {
      keys.clear();
      sync();
    };
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", clear);

    /* mouse: pointer lock. touch: left thumb walks, right thumb looks, a tap uses what is in view */
    const el = gl.domElement;
    const look = (dx: number, dy: number, k: number) => {
      input.yaw -= dx * k;
      input.pitch = Math.max(-1.35, Math.min(1.35, input.pitch - dy * k));
    };
    const touch = new Map<number, { x: number; y: number; x0: number; y0: number; t: number; stick: boolean }>();
    const pd = (e: PointerEvent) => {
      const s = get();
      if (!s.entered || s.open) return;
      if (e.pointerType === "mouse") {
        if (document.pointerLockElement === el) {
          if (s.hover) activate(s.hover);
        } else el.requestPointerLock?.();
        return;
      }
      el.setPointerCapture(e.pointerId);
      touch.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: e.timeStamp, stick: e.clientX < innerWidth * 0.42 });
    };
    const pm = (e: PointerEvent) => {
      const s = get();
      if (e.pointerType === "mouse") {
        if (document.pointerLockElement === el && !s.open) look(e.movementX, e.movementY, 0.0021);
        return;
      }
      const t = touch.get(e.pointerId);
      if (!t || s.open) return;
      if (t.stick) {
        input.s = Math.max(-1, Math.min(1, (e.clientX - t.x0) / 52));
        input.f = Math.max(-1, Math.min(1, (t.y0 - e.clientY) / 52));
      } else look(e.clientX - t.x, e.clientY - t.y, 0.0052);
      t.x = e.clientX;
      t.y = e.clientY;
    };
    const pu = (e: PointerEvent) => {
      const t = touch.get(e.pointerId);
      if (!t) return;
      touch.delete(e.pointerId);
      if (t.stick) input.f = input.s = 0;
      const s = get();
      if (e.timeStamp - t.t < 260 && Math.hypot(e.clientX - t.x0, e.clientY - t.y0) < 12 && s.hover) activate(s.hover);
    };
    const lock = () => set({ locked: document.pointerLockElement === el });
    el.addEventListener("pointerdown", pd);
    el.addEventListener("pointermove", pm);
    el.addEventListener("pointerup", pu);
    el.addEventListener("pointercancel", pu);
    document.addEventListener("pointerlockchange", lock);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", clear);
      el.removeEventListener("pointerdown", pd);
      el.removeEventListener("pointermove", pm);
      el.removeEventListener("pointerup", pu);
      el.removeEventListener("pointercancel", pu);
      document.removeEventListener("pointerlockchange", lock);
      if (document.pointerLockElement === el) document.exitPointerLock();
    };
  }, [gl]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    // recorder hooks, absent from production builds
    Object.assign(window, {
      __dbg: {
        ready: () => !!document.querySelector("[data-ready]"),
        store: { get, set, activate, input },
        pose: (x: number, y: number, z: number, yaw: number, pitch: number, night: number, door: boolean, open: SpotId | null) => {
          const k = p.current;
          k.travel = null;
          k.at = null;
          k.pos.set(x, y, z);
          k.yaw = input.yaw = yaw;
          k.pitch = input.pitch = pitch;
          k.night = night;
          k.hold = night !== 0 && night !== 1;
          applyNight(smoother(night));
          set({ entered: true, night: night > 0.5, door, open: null });
          if (open) activate(open);
        },
      },
    });
  }, []);

  useFrame((_, raw) => {
    const k = p.current;
    const s = get();
    const dt = Math.min(raw, 0.1);
    U.uTime.value += dt;
    k.clock += dt;

    // the light follows the switch over about seven seconds
    const goal = s.night ? 1 : 0;
    if (k.night !== goal && !(import.meta.env.DEV && k.hold)) {
      const step = reduced() ? 1 : dt / 7;
      k.night = goal > k.night ? Math.min(goal, k.night + step) : Math.max(goal, k.night - step);
      applyNight(smoother(k.night));
    } else if (k.clock < 0.5) applyNight(k.night);

    /* guided travel */
    const begin = (to: Vector3, yaw: number, pitch: number, fov: number) => {
      const pts = [k.pos.clone()];
      if (k.pos.z < -3.5 !== to.z < -3.5) {
        set({ door: true });
        const side = k.pos.z < -3.5 ? -1 : 1;
        pts.push(DOOR_MID.clone().add(new Vector3(0, 0, side * 1.1)), DOOR_MID.clone().add(new Vector3(0, 0, -side * 1.1)));
      }
      pts.push(to);
      const curve = new CatmullRomCurve3(pts, false, "centripetal");
      const len = curve.getLength();
      k.travel = { curve, t: 0, dur: reduced() ? 0 : Math.min(5, 1.1 + len * 0.26), yaw0: k.yaw, pitch0: k.pitch, yaw1: yaw, pitch1: pitch, fov };
      k.vx = k.vz = 0;
      input.f = input.s = 0;
    };
    if (s.travel) {
      const sp = spot(s.travel);
      if (sp.eye) {
        const to = new Vector3(...sp.eye);
        const a = aim(to, new Vector3(...sp.at));
        begin(to, a.yaw, a.pitch, 46);
        k.at = sp.id;
      }
      set({ travel: null });
    } else if (k.at && !s.open) {
      const e = spot(k.at).eye!;
      const [x, z] = standNear(e[0], e[2]);
      const to = new Vector3(x, floorAt(x, z) + EYE, z);
      const a = aim(to, new Vector3(...spot(k.at).at));
      begin(to, a.yaw, a.pitch * 0.5, 62);
      k.at = null;
    }

    if (k.travel) {
      const t = k.travel;
      t.t = t.dur === 0 ? 1 : Math.min(1, t.t + dt / t.dur);
      const e = smoother(t.t);
      t.curve.getPointAt(e, k.pos);
      const r = smoother(Math.min(1, t.t * 1.15));
      k.yaw = t.yaw0 + wrap(t.yaw1 - t.yaw0) * r;
      k.pitch = t.pitch0 + (t.pitch1 - t.pitch0) * r;
      k.fov += (t.fov - k.fov) * (1 - Math.exp(-dt * 3));
      input.yaw = k.yaw;
      input.pitch = k.pitch;
      if (t.t >= 1) k.travel = null;
    } else if (s.entered && !s.open) {
      /* walking */
      const len = Math.hypot(input.f, input.s) || 1;
      const speed = input.run ? 4.4 : 2.1;
      const f = (input.f / Math.max(1, len)) * speed;
      const r = (input.s / Math.max(1, len)) * speed;
      const tx = -Math.sin(k.yaw) * f + Math.cos(k.yaw) * r;
      const tz = -Math.cos(k.yaw) * f - Math.sin(k.yaw) * r;
      const ease = 1 - Math.exp(-dt * 9);
      k.vx += (tx - k.vx) * ease;
      k.vz += (tz - k.vz) * ease;
      const n = Math.max(1, Math.ceil((Math.hypot(k.vx, k.vz) * dt) / MAX_STEP));
      for (let i = 0; i < n; i++) {
        const open = s.door || inDoorway(k.pos.x, k.pos.z);
        const nx = k.pos.x + (k.vx * dt) / n;
        if (!blocked(nx, k.pos.z, open)) k.pos.x = nx;
        else k.vx = 0;
        const nz = k.pos.z + (k.vz * dt) / n;
        if (!blocked(k.pos.x, nz, open)) k.pos.z = nz;
        else k.vz = 0;
      }
      k.pos.y += (floorAt(k.pos.x, k.pos.z) + EYE - k.pos.y) * (1 - Math.exp(-dt * 12));
      const l = reduced() ? 1 : 1 - Math.exp(-dt * 22);
      k.yaw += wrap(input.yaw - k.yaw) * l;
      k.pitch += (input.pitch - k.pitch) * l;
      k.fov += (62 - k.fov) * (1 - Math.exp(-dt * 4));

      /* what is under the reticle */
      const dir = new Vector3(0, 0, -1).applyEuler(new Euler(k.pitch, k.yaw, 0, "YXZ"));
      let best: SpotId | null = null;
      let bestA = 0.3;
      for (const sp of SPOTS) {
        const v = new Vector3(...sp.at).sub(k.pos);
        const d = v.length();
        if (d > sp.reach) continue;
        const a = v.angleTo(dir) - (sp.id === "experience" || sp.id === "door" ? 0.16 : 0);
        if (a < bestA) {
          bestA = a;
          best = sp.id;
        }
      }
      if (best !== s.hover) set({ hover: best });
    } else if (!s.entered) {
      /* title shot: a slow drift that never repeats quickly */
      const t = reduced() ? 0 : k.clock;
      k.pos.set(START[0] + Math.sin(t * 0.11) * 0.35, EYE + Math.sin(t * 0.17) * 0.03, START[2] - 0.15 + Math.cos(t * 0.09) * 0.15);
      k.yaw = input.yaw + Math.sin(t * 0.1) * 0.05;
      k.pitch = input.pitch + Math.sin(t * 0.13) * 0.012;
    }

    camera.position.copy(k.pos);
    camera.quaternion.copy(new Quaternion().setFromEuler(new Euler(k.pitch, k.yaw, 0, "YXZ")));
    if ("fov" in camera) {
      const { clientWidth: w, clientHeight: h } = gl.domElement;
      // widen on portrait screens so the room still reads
      camera.fov = k.fov + Math.max(0, 1 - w / h) * 18;
      // slide the picture aside for the panel, so the object stays in view
      k.shift += ((s.open ? 1 : 0) - k.shift) * (reduced() ? 1 : 1 - Math.exp(-dt * 2.6));
      if (k.shift > 0.001) camera.setViewOffset(w, h, w >= 768 ? w * 0.13 * k.shift : 0, w >= 768 ? 0 : h * 0.24 * k.shift, w, h);
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    U.uCam.value.copy(camera.position);
  }, -2);
  return null;
};
