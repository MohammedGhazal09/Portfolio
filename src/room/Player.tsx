import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { CatmullRomCurve3, Euler, Quaternion, Vector3 } from "three";
import { balloonAt } from "./balloons";
import { sameSide, START } from "./spot-points";
import { hear, step } from "./sound";
import { SPOTS, spot, type SpotId } from "./spots";
import { activate, get, grab, input, set, START_PITCH, START_YAW, toggleSound } from "./store";
import { visitor } from "./visitor";
import { applyNight, DOOR_BOX, EYE, floorAt, MAX_STEP, MOON, RADIUS, slide, standNear, surfaceAt, U } from "./world";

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

/* the title shot, under the tree, and the way in from there */
const TITLE = new Vector3(-6.0, 0.86, -24.2);
const TITLE_LOOK = { yaw: -2.62, pitch: 0.085 };
const WAY_IN = new CatmullRomCurve3(
  [TITLE, new Vector3(-3.9, 1.2, -19), new Vector3(-1.3, 1.15, -14), new Vector3(0.5, 1.45, -9.2), new Vector3(0.86, 1.7, -6), new Vector3(0.86, 1.66, -3.2), new Vector3(0.75, 1.64, -0.4), new Vector3(...START)],
  false,
  "centripetal",
);
const WAY_IN_SECS = 11;
/* in front of the telescope's lens; its own tube would only block the view */
const SCOPE = new Vector3(-1.75, 1.46, -7.8);

const WALK = 1.9;
const RUN = 4.0;
/** metres covered by one step */
const stride = (speed: number) => 0.55 + 0.3 * speed;

/** `turn` is absent on the way out of a close-up: the visitor already has the mouse back, so only their feet are moved */
type Travel = { curve: CatmullRomCurve3; t: number; dur: number; turn?: { yaw0: number; pitch0: number; yaw1: number; pitch1: number }; fov: number };

export const Player = () => {
  const { camera, gl } = useThree();
  const p = useRef({
    pos: new Vector3(...START),
    vx: 0,
    vz: 0,
    /** steps taken, with fractions; a foot lands at every whole number */
    gait: 0.5,
    bob: 0,
    foot: 0,
    fly: -1,
    yaw: input.yaw,
    pitch: input.pitch,
    fov: 62,
    shift: 0,
    hold: false,
    scoped: false,
    night: 1,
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
      if (e.code === "KeyM" && !e.repeat) return toggleSound();
      if (s.flying && !e.repeat && !/^(Shift|Control|Alt|Meta)/.test(e.key)) return set({ flying: false });
      if (s.open) return;
      if (s.scope && !e.repeat && /^(Key[EWASD]|Arrow|Escape)/.test(e.code)) return set({ scope: false });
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
    const coarse = matchMedia("(pointer: coarse)").matches;
    const look = (dx: number, dy: number, k0: number) => {
      if (get().flying) return;
      const k = k0 * (get().scope ? p.current.fov / 62 : 1);
      input.yaw -= dx * k;
      input.pitch = Math.max(-1.35, Math.min(1.35, input.pitch - dy * k));
    };
    const touch = new Map<number, { x: number; y: number; x0: number; y0: number; t: number; stick: boolean }>();
    const pd = (e: PointerEvent) => {
      const s = get();
      if (!s.entered || s.open) return;
      if (s.flying) {
        set({ flying: false });
        if (e.pointerType === "mouse") grab(el);
        return;
      }
      if (e.pointerType === "mouse") {
        if (document.pointerLockElement === el) {
          if (s.scope) set({ scope: false });
          else if (s.hover) activate(s.hover);
        } else grab(el);
        return;
      }
      el.setPointerCapture(e.pointerId);
      touch.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: e.timeStamp, stick: e.clientX < innerWidth * 0.42 });
    };
    const pm = (e: PointerEvent) => {
      const s = get();
      if (e.pointerType === "mouse") {
        if (document.pointerLockElement !== el || s.open) return;
        // Chrome on Windows now and then reports one huge jump while the pointer is locked. One event holds everything since the last frame, so look at its parts
        const parts = e.getCoalescedEvents?.() ?? [];
        for (const c of parts.length ? parts : [e]) if (Math.abs(c.movementX) + Math.abs(c.movementY) < 400) look(c.movementX, c.movementY, 0.0021);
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
      if (e.timeStamp - t.t > 260 || Math.hypot(e.clientX - t.x0, e.clientY - t.y0) > 12) return;
      if (s.scope) set({ scope: false });
      else if (s.hover) activate(s.hover);
    };
    const lock = () => {
      const locked = document.pointerLockElement === el;
      // Esc gives the mouse back, and steps away from the telescope
      set(locked || coarse ? { locked } : { locked, scope: false });
    };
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

  // layer 1 is what the reflection probe leaves out: grass, petals, flies
  useEffect(() => camera.layers.enable(1), [camera]);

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
          k.fly = -1;
          k.scoped = false;
          k.fov = 62;
          k.vx = k.vz = k.bob = 0;
          k.pos.set(x, y, z);
          k.yaw = input.yaw = yaw;
          k.pitch = input.pitch = pitch;
          k.night = night;
          k.hold = night !== 0 && night !== 1;
          applyNight(smoother(night));
          set({ entered: true, flying: false, scope: false, night: night > 0.5, door, open: null });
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
    const { x: x0, z: z0 } = k.pos;
    let pace = 0;

    // the light follows the switch over about seven seconds; the title waits in the dark for someone to come
    const goal = s.night || !s.entered ? 1 : 0;
    if (k.night !== goal && !(import.meta.env.DEV && k.hold)) {
      const by = reduced() ? 1 : dt / (s.flying ? 9 : 7);
      k.night = goal > k.night ? Math.min(goal, k.night + by) : Math.max(goal, k.night - by);
    }
    applyNight(smoother(k.night));

    /* the way in: along the path, through the opening door, and round to face the meadow as day breaks */
    if (s.flying && k.fly < 0) {
      k.fly = 0;
      if (reduced()) set({ flying: false });
    }
    if (k.fly >= 0 && !get().flying) {
      // cut short
      k.fly = -1;
      k.pos.set(...START);
      k.yaw = input.yaw = START_YAW;
      k.pitch = input.pitch = START_PITCH;
      U.uFade.value = 0.25;
      set({ door: true });
    }

    /* guided travel */
    const begin = (to: Vector3, fov: number, turn?: { yaw: number; pitch: number }) => {
      const pts = [k.pos.clone()];
      if (k.pos.z < -3.5 !== to.z < -3.5) {
        set({ door: true });
        const side = k.pos.z < -3.5 ? -1 : 1;
        pts.push(DOOR_MID.clone().add(new Vector3(0, 0, side * 1.1)), DOOR_MID.clone().add(new Vector3(0, 0, -side * 1.1)));
      }
      pts.push(to);
      const curve = new CatmullRomCurve3(pts, false, "centripetal");
      const len = curve.getLength();
      k.travel = { curve, t: 0, dur: reduced() ? 0 : turn ? Math.min(5, 1.1 + len * 0.26) : 0.6, turn: turn && { yaw0: k.yaw, pitch0: k.pitch, yaw1: turn.yaw, pitch1: turn.pitch }, fov };
      k.vx = k.vz = 0;
      input.f = input.s = 0;
    };
    if (s.scope !== k.scoped) {
      k.scoped = s.scope;
      if (s.scope) {
        const to = U.uNight.value > 0.5 ? MOON.clone().multiplyScalar(50).add(SCOPE) : balloonAt(1, U.uTime.value, new Vector3());
        begin(SCOPE.clone(), 8, aim(SCOPE, to));
      } else if (!s.travel) {
        const [x, z] = standNear(-1.75, -6.7);
        begin(new Vector3(x, floorAt(x, z) + EYE, z), 62);
      }
    }
    if (s.travel) {
      const sp = spot(s.travel);
      if (sp.eye) {
        const to = new Vector3(...sp.eye);
        begin(to, 46, aim(to, new Vector3(...sp.at)));
        k.at = sp.id;
      }
      set({ travel: null });
    } else if (k.at && !s.open) {
      const e = spot(k.at).eye!;
      const [x, z] = standNear(e[0], e[2]);
      begin(new Vector3(x, floorAt(x, z) + EYE, z), 62);
      k.at = null;
    }

    if (k.travel) {
      const t = k.travel;
      t.t = t.dur === 0 ? 1 : Math.min(1, t.t + dt / t.dur);
      const e = smoother(t.t);
      t.curve.getPointAt(e, k.pos);
      if (t.turn) {
        const r = smoother(Math.min(1, t.t * 1.15));
        input.yaw = t.turn.yaw0 + wrap(t.turn.yaw1 - t.turn.yaw0) * r;
        input.pitch = t.turn.pitch0 + (t.turn.pitch1 - t.turn.pitch0) * r;
      }
      k.yaw = input.yaw;
      k.pitch = input.pitch;
      k.fov += (t.fov - k.fov) * (1 - Math.exp(-dt * 3));
      if (t.t >= 1) k.travel = null;
    } else if (k.fly >= 0) {
      k.fly = Math.min(1, k.fly + dt / WAY_IN_SECS);
      const t = k.fly;
      // gathers speed, then settles
      const e = t < 0.22 ? (t * t) / 0.44 : t - 0.11;
      const u = Math.min(1, e / 0.89);
      const s1 = 1 - (1 - u) ** 1.7;
      const at = u + (s1 - u) * u;
      WAY_IN.getPointAt(at, k.pos);
      if (k.pos.z > -13 && !s.door) set({ door: true });
      const ahead = aim(k.pos, WAY_IN.getPointAt(Math.min(1, at + 0.16)).add(new Vector3(0, 0.15, 0)));
      const house = smoother(Math.min(1, t / 0.4));
      const turn = smoother(Math.min(1, Math.max(0, (t - 0.6) / 0.4)));
      const y0 = TITLE_LOOK.yaw + wrap(ahead.yaw - TITLE_LOOK.yaw) * house;
      // turn right, past the bed and the desk
      const right = Math.PI * 2 - (((START_YAW - y0) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      k.yaw = input.yaw = y0 - right * turn;
      k.pitch = input.pitch = (TITLE_LOOK.pitch + (ahead.pitch - TITLE_LOOK.pitch) * house) * (1 - turn) + START_PITCH * turn;
      k.fov = 62;
      if (t >= 1) {
        k.fly = -1;
        input.yaw = k.yaw = START_YAW;
        set({ flying: false });
      }
    } else if (s.scope) {
      k.yaw = input.yaw;
      k.pitch = input.pitch;
      k.fov += (8 - k.fov) * (1 - Math.exp(-dt * 4));
    } else if (s.entered && !s.open) {
      /* walking */
      const len = Math.hypot(input.f, input.s) || 1;
      const speed = input.run ? RUN : WALK;
      const f = (input.f / Math.max(1, len)) * speed;
      const r = (input.s / Math.max(1, len)) * speed;
      const tx = -Math.sin(k.yaw) * f + Math.cos(k.yaw) * r;
      const tz = -Math.cos(k.yaw) * f - Math.sin(k.yaw) * r;
      const ease = 1 - Math.exp(-dt * (input.f || input.s ? 7 : 9)); // weight: a soft start and a soft stop
      k.vx += (tx - k.vx) * ease;
      k.vz += (tz - k.vz) * ease;
      const n = Math.max(1, Math.ceil((Math.hypot(k.vx, k.vz) * dt) / MAX_STEP));
      for (let i = 0; i < n; i++) {
        const open = s.door || inDoorway(k.pos.x, k.pos.z);
        const nx = k.pos.x + (k.vx * dt) / n;
        const nz = k.pos.z + (k.vz * dt) / n;
        const to = slide(nx, nz, open);
        if (!to) {
          k.vx = k.vz = 0;
          break;
        }
        // keep the speed along the wall, lose the part that goes into it
        const px = to[0] - nx;
        const pz = to[1] - nz;
        const push = px * px + pz * pz;
        const into = push > 1e-12 ? Math.min(0, (k.vx * px + k.vz * pz) / push) : 0;
        k.vx -= into * px;
        k.vz -= into * pz;
        [k.pos.x, k.pos.z] = to;
      }
      k.pos.y += (floorAt(k.pos.x, k.pos.z) + EYE - k.pos.y) * (1 - Math.exp(-dt * 12));

      /* steps */
      const moved = Math.hypot(k.pos.x - x0, k.pos.z - z0);
      pace = dt > 0 ? moved / dt : 0;
      // standing: the first foot lands half a step after setting off
      if (pace < 0.2) k.gait += (Math.floor(k.gait) + 0.5 - k.gait) * (1 - Math.exp(-dt * 6));
      else {
        const before = Math.floor(k.gait);
        k.gait += moved / stride(pace);
        if (Math.floor(k.gait) > before) {
          step(k.pos.x, k.pos.z, pace > 3);
          visitor.steps++;
          const on = surfaceAt(k.pos.x, k.pos.z);
          if (on === "grass") {
            k.foot = (k.foot % 7) + 1;
            const side = (Math.floor(k.gait) % 2 ? 1 : -1) * 0.11;
            U.uFeet.value[k.foot].set(k.pos.x + Math.cos(k.yaw) * side, k.pos.z - Math.sin(k.yaw) * side, 0.9);
          }
        }
        visitor.metres += moved;
      }
      // exactly where the mouse points: any smoothing here reads as the camera drifting on its own
      k.yaw = input.yaw;
      k.pitch = input.pitch;
      k.fov += (62 - k.fov) * (1 - Math.exp(-dt * 4));

      /* what is under the reticle */
      const dir = new Vector3(0, 0, -1).applyEuler(new Euler(k.pitch, k.yaw, 0, "YXZ"));
      let best: SpotId | null = null;
      let bestA = 0.3;
      for (const sp of SPOTS) {
        const v = new Vector3(...sp.at).sub(k.pos);
        const d = v.length();
        if (d > sp.reach || !sameSide(sp.id, sp, k.pos.z)) continue;
        const a = v.angleTo(dir) - (sp.wide ?? 0);
        if (a < bestA) {
          bestA = a;
          best = sp.id;
        }
      }
      if (best !== s.hover) set({ hover: best });
    } else if (!s.entered) {
      /* title shot: a slow drift that never repeats quickly */
      const t = reduced() ? 0 : k.clock;
      k.pos.set(TITLE.x + Math.sin(t * 0.11) * 0.3, TITLE.y + Math.sin(t * 0.17) * 0.05, TITLE.z + Math.sin(t * 0.09) * 0.2);
      k.yaw = input.yaw = TITLE_LOOK.yaw + Math.sin(t * 0.1) * 0.025;
      k.pitch = input.pitch = TITLE_LOOK.pitch + Math.sin(t * 0.13) * 0.01;
    }
    if (s.hover && (s.scope || s.flying)) set({ hover: null });

    if (s.entered) hear(k.pos.x, k.pos.z, k.yaw, dt);
    Object.assign(visitor, { x: k.pos.x, z: k.pos.z, yaw: k.yaw, speed: pace, on: surfaceAt(k.pos.x, k.pos.z), clock: k.clock });
    U.uFeet.value[0].set(k.pos.x, k.pos.z, k.pos.z < -8.2 && k.travel === null && k.fly < 0 && s.entered ? 0.75 : 0);
    for (let i = 1; i < 8; i++) U.uFeet.value[i].z *= Math.exp(-dt * 0.3);

    // the head rises over each step and sways a little; only the position moves, never the view direction
    k.bob += ((reduced() ? 0 : Math.min(1.25, pace / WALK)) - k.bob) * (1 - Math.exp(-dt * 6));
    const up = -0.016 * k.bob * Math.cos(k.gait * Math.PI * 2);
    const sway = 0.006 * k.bob * Math.sin(k.gait * Math.PI);
    camera.position.set(k.pos.x + Math.cos(k.yaw) * sway, k.pos.y + up, k.pos.z - Math.sin(k.yaw) * sway);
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
