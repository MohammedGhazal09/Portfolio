import { useSyncExternalStore } from "react";
import type { SpotId } from "./spots";

/** Small external store: the 3D loop reads it every frame, React subscribes to it. */
type State = {
  entered: boolean;
  locked: boolean;
  hover: SpotId | null;
  open: SpotId | null;
  night: boolean;
  door: boolean;
  /** camera travel target set by the nav bar or by opening a spot */
  travel: SpotId | null;
};
let state: State = { entered: false, locked: false, hover: null, open: null, night: false, door: false, travel: null };
const subs = new Set<() => void>();

export const get = () => state;
export const set = (p: Partial<State>) => {
  if ((Object.keys(p) as (keyof State)[]).every((k) => state[k] === p[k])) return;
  state = { ...state, ...p };
  subs.forEach((f) => f());
};
export const reset = () => set({ entered: false, locked: false, hover: null, open: null, night: false, door: false, travel: null });
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => subs.delete(f);
};
export const useRoom = <T,>(pick: (s: State) => T) => useSyncExternalStore(subscribe, () => pick(state));

/** Every interaction goes through here, whether it came from E, a click, a tap or the nav bar. */
export const activate = (id: SpotId) => {
  if (id === "lamp") set({ night: !state.night });
  else if (id === "door") set({ door: !state.door });
  else set({ open: id, travel: id, hover: null });
};

/** Held keys and the touch stick, shared between DOM listeners and the player loop. */
export const input = { f: 0, s: 0, run: false, yaw: Math.atan2(0.75, 1) * 0.55, pitch: -0.03 };
