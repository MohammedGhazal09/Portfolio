import { useSyncExternalStore } from "react";
import { POINTS, type Point } from "./spot-points";
import type { SpotId } from "./spots";

/** Small external store: the 3D loop reads it every frame, React subscribes to it. */
type State = {
  entered: boolean;
  /** the way in from the meadow; any key or click ends it */
  flying: boolean;
  locked: boolean;
  hover: SpotId | null;
  open: SpotId | null;
  night: boolean;
  door: boolean;
  /** camera travel target set by the nav bar or by opening a spot */
  travel: SpotId | null;
  sound: boolean;
  /** the record player */
  music: boolean;
  /** someone lit the fire pit by hand */
  fire: boolean;
  /** looking through the telescope */
  scope: boolean;
  /** the last thing touched that answers at once: strings, chimes, water… */
  pulse: { id: SpotId; n: number } | null;
  found: readonly SpotId[];
  finale: boolean;
};
// storage throws when a browser blocks it; sound then simply starts on
const remembered = () => {
  try {
    return localStorage.getItem("room-sound");
  } catch {
    return null;
  }
};
const FRESH = { entered: false, flying: false, locked: false, hover: null, open: null, night: false, door: false, travel: null, music: false, fire: false, scope: false, pulse: null, found: [], finale: false };
let state: State = { ...FRESH, sound: remembered() !== "off" };
export const TOTAL = Object.keys(POINTS).length;
const subs = new Set<() => void>();

export const get = () => state;
export const set = (p: Partial<State>) => {
  if ((Object.keys(p) as (keyof State)[]).every((k) => state[k] === p[k])) return;
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
export const reset = () => set(FRESH);
export const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
export const useRoom = <T,>(pick: (s: State) => T) => useSyncExternalStore(subscribe, () => pick(state));

/** Every interaction goes through here, whether it came from E, a click, a tap or the nav bar. */
export const activate = (id: SpotId) => {
  if (!state.found.includes(id)) set({ found: [...state.found, id] });
  if (id === "lamp") set({ night: !state.night });
  else if (id === "door") set({ door: !state.door });
  else if (id === "record") set({ music: !state.music });
  else if (id === "scope") set({ scope: !state.scope, hover: null });
  else if ((POINTS[id] as Point).eye) set({ open: id, travel: id, hover: null, scope: false });
  else set({ pulse: { id, n: (state.pulse?.n ?? 0) + 1 }, fire: state.fire || id === "fire" });
};

export const toggleSound = () => {
  set({ sound: !state.sound });
  try {
    localStorage.setItem("room-sound", state.sound ? "on" : "off");
  } catch {
    // not remembered
  }
};

/** Held keys and the touch stick, shared between DOM listeners and the player loop. */
export const START_YAW = Math.atan2(0.75, 1) * 0.55;
export const START_PITCH = -0.03;
export const input = { f: 0, s: 0, run: false, yaw: START_YAW, pitch: START_PITCH };

/** Takes the mouse, raw where the browser can: Windows' pointer acceleration makes a first-person camera overshoot. */
export const grab = async (el: HTMLElement) => {
  try {
    await el.requestPointerLock({ unadjustedMovement: true });
  } catch (e) {
    // refused right after Esc; that click simply does nothing
    if (e instanceof DOMException && e.name === "NotSupportedError") await (el.requestPointerLock() as Promise<void> | undefined)?.catch(() => {});
  }
};
