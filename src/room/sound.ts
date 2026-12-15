import { file } from "./files";
import { get, subscribe } from "./store";
import type { SpotId } from "./spots";
import { surfaceAt, U } from "./world";

/** Everything you hear. Files come from art/sounds.py; PAD, SLOT, VARIANTS and TAKES mirror it, and loops last whole seconds. */
const PAD = 0.2;
const SLOT = 0.6;
const VARIANTS = 5;
const LOOPS = ["day", "night", "fire", "pool", "leaves", "record"] as const;
type Loop = (typeof LOOPS)[number];
const SURFACES = ["wood", "deck", "stone", "grass"] as const;
const STEP = { wood: 0.3, deck: 0.32, stone: 0.26, grass: 0.2 };
/** loudness of every one-shot */
const SHOTS = {
  door: 0.4, lamp: 0.35, chatify: 0.22, clutch: 0.26, linkedin: 0.32, about: 0.3, plashoe: 0.3, contact: 0.22, experience: 0.3, close: 0.14,
  ukulele: 0.42, chime: 0.2, "pool-touch": 0.5, tree: 0.5, plane: 0.32, flare: 0.55, scope: 0.35, needle: 0.35, firework: 0.6, tick: 0.12,
};
type Shot = keyof typeof SHOTS;
/** [seconds per take, how many] */
const TAKES: Partial<Record<Shot, [number, number]>> = { ukulele: [2.4, 4], chime: [3, 6], firework: [3, 3] };
const FIRE = [-5, -12.4] as const;
const POOL = [4.15, -6.7] as const;
const TREE = [-9, -30] as const;
const RECORD = [-4.2, 0.1] as const;
const CLOCK = [4.5, -0.92] as const;

type Rig = {
  ctx: AudioContext;
  master: GainNode;
  /** everything outdoors passes through here, so walls and glass can muffle it */
  walls: BiquadFilterNode;
  level: GainNode;
  /** the record player, muffled when heard from the garden */
  hifi: BiquadFilterNode;
  meter: AnalyserNode;
  spectrum: Uint8Array<ArrayBuffer>;
  loops: Partial<Record<Loop, { gain: GainNode; pan: StereoPannerNode }>>;
  shots: Map<string, AudioBuffer>;
  clock: number;
  second: number;
  last: number;
  strum: number;
  ear: { x: number; z: number; yaw: number };
  off: () => void;
};
let rig: Rig | null = null;

const volume = () => (get().sound && !document.hidden ? 1 : 0);

let ctx: AudioContext | null = null;
/** Opening the sound device holds the page, so it happens under the loading cover. It stays silent until `startSound`. */
export const openSound = () => (ctx ??= new AudioContext());

/** Call from a click: browsers only let sound start from one. */
export const startSound = () => {
  if (rig) return;
  const ctx = openSound();
  const master = new GainNode(ctx, { gain: 0 });
  const walls = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 600, Q: 0.3 });
  const level = new GainNode(ctx, { gain: 0.3 });
  const hifi = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 16000, Q: 0.3 });
  const meter = new AnalyserNode(ctx, { fftSize: 512, smoothingTimeConstant: 0.72, minDecibels: -75, maxDecibels: -22 });
  walls.connect(level).connect(master).connect(ctx.destination);
  hifi.connect(master);
  const r: Rig = { ctx, master, walls, level, hifi, meter, spectrum: new Uint8Array(meter.frequencyBinCount), loops: {}, shots: new Map(), clock: 0, second: 0, last: -1, strum: 0, ear: { x: 0, z: 0, yaw: 0 }, off: () => {} };
  rig = r;

  const load = async (name: string) => ctx.decodeAudioData(await (await fetch(file(`sound/${name}.mp3`))).arrayBuffer());
  // a sound that fails to load stays silent; the room works without it
  const quiet = (name: string) => (e: unknown) => console.warn(`room sound "${name}" unavailable`, e);
  for (const name of LOOPS)
    load(name).then((buffer) => {
      if (rig !== r) return;
      const gain = new GainNode(ctx, { gain: 0 });
      const pan = new StereoPannerNode(ctx);
      const src = new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: PAD, loopEnd: PAD + Math.floor(buffer.duration - 2 * PAD + 0.01) });
      src.connect(gain).connect(pan).connect(name === "record" ? hifi : walls);
      if (name === "record") gain.connect(meter);
      src.start(0, PAD);
      r.loops[name] = { gain, pan };
    }, quiet(name));
  for (const name of [...Object.keys(SHOTS), ...SURFACES.map((s) => `step-${s}`)]) load(name).then((b) => r.shots.set(name, b), quiet(name));

  const fade = (secs: number) => {
    const v = volume();
    if (v) ctx.resume().catch(() => {}); // rejects if the room closes while the browser still holds sound back
    master.gain.setTargetAtTime(v, ctx.currentTime, secs);
  };
  let s = get();
  const unsub = subscribe(() => {
    const n = get();
    if (n.sound !== s.sound) fade(0.12);
    if (n.door !== s.door) shot("door");
    if (n.night !== s.night) shot("lamp");
    if (n.scope !== s.scope) shot("scope");
    if (n.music !== s.music) shot(n.music ? "needle" : "close");
    if (n.open !== s.open) shot(n.open === "cv" ? "about" : ((n.open as Shot | null) ?? "close"));
    if (n.pulse && n.pulse !== s.pulse) touch(n.pulse.id);
    s = n;
  });
  const hidden = () => fade(0.2);
  document.addEventListener("visibilitychange", hidden);
  r.off = () => {
    unsub();
    document.removeEventListener("visibilitychange", hidden);
  };
  fade(0.8);
};

export const stopSound = () => {
  rig?.off();
  rig = null;
  void ctx?.close();
  ctx = null;
};

const fire = (name: string, gain: number, rate = 1, offset = 0, dur?: number, pan = 0, wait = 0) => {
  const buffer = rig?.shots.get(name);
  if (!rig || !buffer) return;
  const src = new AudioBufferSourceNode(rig.ctx, { buffer, playbackRate: rate });
  src.connect(new GainNode(rig.ctx, { gain })).connect(new StereoPannerNode(rig.ctx, { pan })).connect(rig.master);
  src.start(rig.ctx.currentTime + wait, offset, dur);
};
/** one take of a one-shot */
export const shot = (name: Shot, take = 0, gain = 1, wait = 0, pan = 0, rate = 1) => {
  const t = TAKES[name];
  if (t) fire(name, SHOTS[name] * gain, rate, (take % t[1]) * t[0], t[0] - 0.02, pan, wait);
  else fire(name, SHOTS[name] * gain, rate, 0, undefined, pan, wait);
};
const touch = (id: SpotId) => {
  if (id === "ukulele") shot("ukulele", rig ? rig.strum++ : 0);
  else if (id === "chime") for (let i = 0, w = 0; i < 7; i++, w += 0.07 + Math.random() * 0.22) shot("chime", Math.floor(Math.random() * 6), 0.5 + Math.random() * 0.5, w, Math.random() - 0.5);
  else if (id === "pool") shot("pool-touch");
  else if (id === "fire") shot("flare");
  else if (id === "tree" || id === "plane") shot(id);
};

/** How a point sounds from where the visitor stands. */
const near = ([px, pz]: readonly [number, number], reach: number) => {
  const { x, z, yaw } = rig!.ear;
  const dx = px - x;
  const dz = pz - z;
  const d = Math.hypot(dx, dz);
  // how far to the right of the line of sight it lies
  return { d, g: 1 / (1 + (d / reach) ** 2), pan: ((dx * Math.cos(yaw) - dz * Math.sin(yaw)) / Math.max(d, 1)) * 0.8 };
};

/** A foot lands. */
export const step = (x: number, z: number, run: boolean) => {
  if (!rig) return;
  const on = surfaceAt(x, z);
  let v = Math.floor(Math.random() * VARIANTS);
  if (v === rig.last) v = (v + 1) % VARIANTS;
  rig.last = v;
  // a touch slower than recorded: an unhurried, heavier step
  fire(`step-${on}`, STEP[on] * (run ? 1.2 : 0.85) * (0.85 + Math.random() * 0.3), 0.89 + Math.random() * 0.08, v * SLOT, SLOT);
};

/** The wind rings the chimes, quietly, wherever the visitor is. */
export const windChime = () => {
  if (!rig) return;
  const n = near([3.6, -4.75], 2.6);
  shot("chime", Math.floor(Math.random() * 6), (rig.ear.z > -3.5 ? 0.35 : 0.7) * n.g, 0, n.pan);
};

/** How loud the record is in `n` bands from bass to treble, 0..1. */
export const bands = (n: number): number[] => {
  if (!rig || !get().music) return Array.from({ length: n }, () => 0);
  rig.meter.getByteFrequencyData(rig.spectrum);
  return Array.from({ length: n }, (_, i) => {
    const a = Math.floor(90 ** (i / n)) - 1;
    const b = Math.max(a + 1, Math.floor(90 ** ((i + 1) / n)) - 1);
    let s = 0;
    for (let k = a; k < b; k++) s += rig!.spectrum[k];
    return s / (b - a) / 255;
  });
};

/** Once per frame: where the visitor is and which way they look. */
export const hear = (x: number, z: number, yaw: number, dt: number) => {
  if (!rig) return;
  const r = rig;
  Object.assign(r.ear, { x, z, yaw });
  const now = Math.floor(Date.now() / 1000);
  if (now !== r.second) {
    r.second = now;
    const c = near(CLOCK, 0.9);
    if (z > -3.5 && c.d < 4) shot("tick", 0, c.g, 0, c.pan, now % 2 ? 1 : 0.94);
  }

  /* the rest, ten times a second */
  if ((r.clock += dt) < 0.1) return;
  r.clock = 0;
  const to = (p: AudioParam, v: number, secs = 0.25) => p.setTargetAtTime(v, r.ctx.currentTime, secs);
  const inside = z > -3.5;
  const gap = Math.hypot(x - 0.85, z + 3.5); // to the doorway
  const open = get().door;
  to(r.walls.frequency, !inside ? 18000 : open ? 2400 + 9000 * Math.exp(-gap / 1.6) : 1400);
  to(r.level.gain, !inside ? 1 : open ? 0.6 + 0.35 * Math.exp(-gap / 2) : 0.5);
  to(r.hifi.frequency, inside ? 16000 : open ? 1200 + 6000 * Math.exp(-gap / 3) : 420);
  const n = U.uNight.value;
  const mix = (name: Loop, gain: number, pan = 0) => {
    const l = r.loops[name];
    if (!l) return;
    to(l.gain.gain, gain, 0.4);
    to(l.pan.pan, pan);
  };
  const f = near(FIRE, 2.6);
  const p = near(POOL, 1.9);
  const t = near(TREE, 6);
  const m = near(RECORD, 3.2);
  mix("day", 0.62 * Math.max(0, 1 - n * 1.5));
  mix("night", 0.75 * Math.max(0, n * 1.7 - 0.7));
  mix("fire", U.uFire.value * f.g, f.pan);
  mix("pool", 0.8 * p.g, p.pan);
  mix("leaves", 0.9 * t.g, t.pan);
  mix("record", get().music ? (inside ? 0.16 + 0.5 * m.g : 0.5 * m.g + (open ? 0.1 : 0.03) * Math.exp(-gap / 12)) : 0, m.pan);
};
