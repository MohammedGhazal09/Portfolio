import { get, subscribe } from "./store";

/** What the house notices about whoever walks through it. The laptop writes it down. */
export const visitor = {
  x: 0,
  z: 0,
  yaw: 0,
  speed: 0,
  steps: 0,
  metres: 0,
  on: "wood",
  /** recent whereabouts, newest last */
  trail: [] as [number, number][],
  log: [] as { at: number; text: string }[],
  /** what the laptop's notification says, and when it appeared */
  toast: { at: -100, title: "", text: "" },
  clock: 0,
};

export const note = (text: string, title?: string) => {
  visitor.log.push({ at: visitor.clock, text });
  if (visitor.log.length > 40) visitor.log.shift();
  if (title) visitor.toast = { at: visitor.clock, title, text };
};

const SAID: Record<string, [string, string?]> = {
  chatify: ["phone.answer()", "Chatify"],
  plashoe: ["pedestal.inspect('PLASHOE')"],
  clutch: ["buzzer.hit()", "Clutch"],
  linkedin: ["assistant.run({ mode: 'assist' })"],
  about: ["notebook.open('about')"],
  experience: ["frames.read()"],
  cv: ["cv.read()", "Someone is reading the CV"],
  contact: ["intercom.ring()", "Someone is at the intercom"],
  lamp: ["lamp.pull()"],
  ukulele: ["ukulele.strum()"],
  chime: ["chimes.ring()"],
  pool: ["pool.touch()"],
  plane: ["plane.throw()", "Cleared for take-off"],
  scope: ["telescope.look()"],
  fire: ["fire.light()"],
  tree: ["jacaranda.shake()", "Petals everywhere"],
};

/** Follows the store for as long as the room is mounted. */
export const watch = () => {
  let s = get();
  return subscribe(() => {
    const n = get();
    if (n.entered && !s.entered) note("visitor.connected", "You came in");
    if (n.door !== s.door) note(n.door ? "door.open()" : "door.close()");
    if (n.night !== s.night) note(n.night ? "sky.set('night')" : "sky.set('day')", n.night ? "Good night" : "Good morning");
    if (n.music !== s.music) note(n.music ? "record.play()" : "record.stop()", n.music ? "Now playing: side A" : undefined);
    if (n.scope && !s.scope) note(SAID.scope[0]);
    if (n.open && n.open !== s.open) note(...SAID[n.open]);
    if (n.pulse && n.pulse !== s.pulse) note(...SAID[n.pulse.id]);
    if (n.finale && !s.finale) note("found.all()", "You found everything");
    s = n;
  });
};
