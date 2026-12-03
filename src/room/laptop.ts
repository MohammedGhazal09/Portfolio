import { canvas, D, disc, ease, F, madinah, MONO, rr, text, two, type Ctx, type Screen } from "./canvas";
import { press } from "./keyboard";
import { POINTS } from "./spot-points";
import { bands } from "./sound";
import { get, TOTAL } from "./store";
import { U } from "./world";
import { visitor } from "./visitor";

/* A desktop that is in use. It writes the house you are standing in, and shows you standing in it. */

const W = 1280;
const H = 820;

/* ------------------------------------------------------------------ editor */
/** `⟦name⟧` is replaced by a live value, shown the way an editor shows inline hints */
const FILES: [string, string][] = [
  [
    "visitor.ts",
    `// who just walked in?
export function watch(visitor: Visitor) {
  const here = floorUnder(visitor.position);⟦at⟧
  const pace = visitor.velocity.length();⟦pace⟧

  if (pace > 3) run(here);
  else if (pace > 0) step(here);⟦steps⟧

  house.light.follow(clock.sun);⟦sky⟧
  house.door.draft(wind.gust);⟦door⟧

  for (const thing of reach(visitor, 2.7)) {
    thing.glow(visitor.gaze);⟦hover⟧
    if (visitor.uses(thing)) remember(thing);⟦found⟧
  }
  return render(meadow, house, visitor);⟦fps⟧
}
`,
  ],
  [
    "wind.glsl",
    `// one wind for grass, petals and the jacaranda
float gustAt(vec2 p) {
  vec2 q = p * 0.06 - WIND * time * 0.85;⟦time⟧
  return smoothstep(0.25, 0.95, noise(q));
}

vec3 treeSway(vec3 p) {
  float h = height(p) / 10.5;
  float lean = 0.06 + 0.42 * gustAt(TRUNK);
  vec3 d = vec3(WIND.x, -0.25 * h, WIND.y) * lean * h * h;
  d += limb(p) * vec3(sin(time), cos(time), 0.0);
  return d + shake * jolt(p);⟦shake⟧
}
`,
  ],
  [
    "chatify.ts",
    `io.on("connection", (socket) => {
  const user = verify(socket.handshake.auth);

  socket.join(user.id);
  io.emit("online", [...rooms.keys()]);

  socket.on("typing", ({ to }) => {
    socket.to(to).emit("typing", user.id);
  });

  socket.on("message", async ({ to, body }) => {
    const message = await Message.create({ from: user.id, to, body });
    io.to(to).emit("message", message);
    socket.emit("delivered", message.id);
  });
});
`,
  ],
];
const live: Record<string, () => string> = {
  at: () => `"${visitor.on}"`,
  pace: () => `${visitor.speed.toFixed(1)} m/s`,
  steps: () => `${visitor.steps} steps`,
  sky: () => (U.uNight.value < 0.2 ? "day" : U.uNight.value > 0.8 ? "night" : "golden hour"),
  door: () => (get().door ? "open" : "shut"),
  hover: () => get().hover ?? "nothing",
  found: () => `${get().found.length} of ${TOTAL}`,
  fps: () => `${fps.toFixed(0)} fps`,
  time: () => `${U.uTime.value.toFixed(1)} s`,
  shake: () => U.uShake.value.toFixed(2),
};
const INK: Record<string, string> = { c: "#64748b", k: "#c4a7fa", s: "#8ddba4", n: "#f6b26b", f: "#7cc4ff", t: "#7fe3d4", p: "#8b9bb8", x: "#dbe4f3" };
const TOKEN = /(\/\/.*)|("[^"]*"?)|\b(export|function|const|if|else|for|of|return|async|await|float|vec2|vec3|void)\b|\b(\d+\.?\d*)\b|([A-Za-z_]\w*)(?=\()|\b([A-Z]\w*)\b|([{}()[\];,.:=<>+\-*/&|?]+)|(\w+|\s+|.)/g;
type Token = [string, string];
const lex = (line: string): Token[] =>
  [...line.matchAll(TOKEN)].map((m) => [m[0], INK[m[1] ? "c" : m[2] ? "s" : m[3] ? "k" : m[4] ? "n" : m[5] ? "f" : m[6] ? "t" : m[7] ? "p" : "x"]]);
const files = FILES.map(([name, src]) => ({
  name,
  lines: src
    .trimEnd()
    .split("\n")
    .map((l) => {
      const hint = /⟦(\w+)⟧/.exec(l)?.[1];
      const code = l.replace(/⟦\w+⟧/, "");
      return { code, hint, tokens: lex(code) };
    }),
}));

let fps = 60;
const frames = new Float32Array(120).fill(16.7);
let head = 0;
/** called once per frame with its real duration */
export const frame = (dt: number) => {
  frames[(head = (head + 1) % frames.length)] = dt * 1000;
  fps += (1 / Math.max(dt, 1e-3) - fps) * 0.03;
};

const caret = { file: 0, line: 0, col: 0, next: 1, hold: 0, x: 0, y: 0 };
/** types on: quick inside words, slower at line ends, a pause to think now and then */
const type = (t: number) => {
  const k = caret;
  while (t >= k.next) {
    const f = files[k.file];
    if (k.line >= f.lines.length) {
      if (k.hold === 0) k.hold = t + 7;
      if (t < k.hold) {
        k.next = t + 0.2;
        return;
      }
      Object.assign(k, { file: (k.file + 1) % files.length, line: 0, col: 0, hold: 0, next: t + 0.8 });
      return;
    }
    const l = f.lines[k.line].code;
    if (k.col < l.length) {
      // indentation arrives at once
      if (k.col === 0) k.col = l.length - l.trimStart().length;
      const ch = l[k.col++] ?? "\n";
      press(ch, t);
      k.next += 0.028 + Math.random() * 0.055 + (ch === " " ? 0.03 : 0) + (Math.random() < 0.012 ? 0.6 : 0);
    } else {
      press("\n", t);
      k.line++;
      k.col = 0;
      k.next += 0.12 + Math.random() * 0.22;
    }
    if (t - k.next > 1) k.next = t; // back from a pause: do not catch up all at once
  }
};

/* ----------------------------------------------------------------- windows */
const frameWindow = (c: Ctx, x: number, y: number, w: number, h: number, title: string, focus = false) => {
  rr(c, x, y, w, h, 14, focus ? "#0d1424" : "#0b1120");
  rr(c, x, y, w, 36, [14, 14, 0, 0] as unknown as number, focus ? "#17213a" : "#121a2e");
  ["#ff5f57", "#febc2e", "#28c840"].forEach((k, i) => disc(c, x + 22 + i * 21, y + 18, 6, focus ? k : "#33405e"));
  text(c, title, x + w / 2, y + 24, `500 15px ${F}`, focus ? "#c8d5ee" : "#7486a8", "center");
  c.strokeStyle = "rgba(148,170,215,.16)";
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, 14);
  c.stroke();
};

const editor = (c: Ctx, t: number, x: number, y: number, w: number, h: number) => {
  const f = files[caret.file];
  frameWindow(c, x, y, w, h, `${f.name} — portfolio`, true);
  files.forEach((g, i) => {
    const on = i === caret.file;
    rr(c, x + 12 + i * 142, y + 44, 134, 30, 8, on ? "#1b2744" : "#0f1729");
    text(c, g.name, x + 79 + i * 142, y + 64, `500 15px ${MONO}`, on ? "#e6eefc" : "#61738f", "center");
  });
  const lh = 24.6;
  const first = Math.max(0, caret.line - 16);
  c.save();
  c.beginPath();
  c.rect(x, y + 80, w, h - 84);
  c.clip();
  for (let i = first; i <= Math.min(caret.line, f.lines.length - 1); i++) {
    const l = f.lines[i];
    const yy = y + 104 + (i - first) * lh;
    const now = i === caret.line;
    if (now) rr(c, x + 6, yy - 17, w - 12, 24, 5, "rgba(120,160,255,.09)");
    text(c, String(i + 1), x + 44, yy, `400 15px ${MONO}`, now ? "#a7b7d6" : "#3f4e6d", "right");
    c.textAlign = "left";
    c.font = `400 17px ${MONO}`;
    let left = now ? caret.col : 1e9;
    let cx = x + 62;
    const cw = c.measureText("0").width;
    for (const [s, ink] of l.tokens) {
      const part = s.slice(0, Math.max(0, left));
      left -= s.length;
      if (!part) break;
      c.fillStyle = ink;
      c.fillText(part, cx, yy);
      cx += part.length * cw;
    }
    if (now) {
      caret.x = cx;
      caret.y = yy;
    } else if (l.hint) {
      const s = live[l.hint]();
      c.font = `500 15px ${MONO}`;
      const tw = c.measureText(s).width;
      rr(c, cx + 14, yy - 16, tw + 20, 22, 6, "rgba(110,231,183,.13)");
      text(c, s, cx + 24, yy - 0.5, `500 15px ${MONO}`, "#86efc0");
    }
  }
  if (caret.hold || t % 1 < 0.6) rr(c, caret.x + 1, caret.y - 15, 2.5, 21, 1, "#8fb7ff");
  c.restore();
};

/* ------------------------------------------------------------------ the map */
const FURNITURE = [
  [-4.1, 1.1, 2.1, 2.4], // bed
  [-4.0, -2.88, 2.28, 0.88], // desk
  [-4.5, -1.42, 0.57, 2.48],
  [4.12, -0.37, 0.38, 3.69],
  [2.62, -1.5, 0.88, 0.95],
  [1.92, -2.85, 0.86, 0.85],
] as const;
const map = (c: Ctx, t: number, x: number, y: number, w: number, h: number) => {
  const { found } = get();
  frameWindow(c, x, y, w, h, "floor plan · live");
  c.save();
  c.beginPath();
  c.roundRect(x + 10, y + 44, w - 20, h - 54, 8);
  c.clip();
  // the window opens up to the garden when the visitor walks out
  mapView.z += ((visitor.z < -3.5 ? 1 : 0) - mapView.z) * 0.05;
  const s = 29 - mapView.z * 16;
  const ox = x + w / 2 + (visitor.x * mapView.z * -s) / 2;
  const oy = y + 46 + (h - 56) / 2 - (mapView.z < 0.01 ? 0 : visitor.z * s * mapView.z) - 0.1 * s;
  const X = (v: number) => ox + v * s;
  const Y = (v: number) => oy + v * s;
  c.fillStyle = "#0a1a14";
  c.fillRect(x, y + 40, w, h);
  c.strokeStyle = "rgba(110,231,183,.10)";
  c.lineWidth = 1;
  for (let i = -46; i < 8; i += 2) {
    c.beginPath();
    c.moveTo(x, Y(i));
    c.lineTo(x + w, Y(i));
    c.stroke();
  }
  // path, terrace, pool, tree
  c.strokeStyle = "rgba(180,200,220,.28)";
  c.lineWidth = s * 0.5;
  c.setLineDash([s * 0.6, s * 0.35]);
  c.beginPath();
  [[0.4, -9.4], [-1.3, -14], [-4.8, -20], [-6.6, -26]].forEach(([px, pz], i) => (i ? c.lineTo(X(px), Y(pz)) : c.moveTo(X(px), Y(pz))));
  c.stroke();
  c.setLineDash([]);
  rr(c, X(-6.6), Y(-8.2), 13.2 * s, 4.7 * s, 3, "#2a1f1a");
  rr(c, X(2.3), Y(-7.8), 3.7 * s, 2.2 * s, 3, "#155e63");
  disc(c, X(-9), Y(-30), 5.5 * s, "rgba(167,120,250,.35)");
  disc(c, X(-5), Y(-12.4), 0.7 * s, "rgba(251,146,60,.6)");
  rr(c, X(-4.5), Y(-3.5), 9 * s, 7 * s, 3, "#18233d");
  for (const [fx, fz, fw, fh] of FURNITURE) rr(c, X(fx), Y(fz), fw * s, fh * s, 3, "#26365a");
  disc(c, X(2.75), Y(-1.75), 1.45 * s, "rgba(148,163,184,.12)");
  c.strokeStyle = "#8fa6cf";
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(X(0.1), Y(-3.5));
  c.lineTo(X(-4.5), Y(-3.5));
  c.lineTo(X(-4.5), Y(3.5));
  c.lineTo(X(4.5), Y(3.5));
  c.lineTo(X(4.5), Y(-3.5));
  c.lineTo(X(1.6), Y(-3.5));
  c.stroke();
  c.strokeStyle = get().door ? "#34d399" : "#f59e0b";
  c.beginPath();
  const d = get().door ? -1.43 : 0;
  c.moveTo(X(0.1 + d), Y(-3.6));
  c.lineTo(X(1.6 + d), Y(-3.6));
  c.stroke();
  // things to find
  for (const [id, p] of Object.entries(POINTS)) {
    const got = (found as string[]).includes(id);
    disc(c, X(p.at[0]), Y(p.at[2]), got ? 4 : 3, got ? "#fbbf24" : "rgba(226,232,240,.35)");
  }
  // the visitor
  if (visitor.trail.length > 1) {
    c.lineWidth = 2.5;
    for (let i = 1; i < visitor.trail.length; i++) {
      c.strokeStyle = `rgba(96,165,250,${(i / visitor.trail.length) * 0.7})`;
      c.beginPath();
      c.moveTo(X(visitor.trail[i - 1][0]), Y(visitor.trail[i - 1][1]));
      c.lineTo(X(visitor.trail[i][0]), Y(visitor.trail[i][1]));
      c.stroke();
    }
  }
  const vx = X(visitor.x);
  const vy = Y(visitor.z);
  const a = -visitor.yaw - Math.PI / 2;
  const g = c.createRadialGradient(vx, vy, 2, vx, vy, 74);
  g.addColorStop(0, "rgba(96,165,250,.55)");
  g.addColorStop(1, "rgba(96,165,250,0)");
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(vx, vy);
  c.arc(vx, vy, 74, a - 0.5, a + 0.5);
  c.fill();
  disc(c, vx, vy, 7 + Math.sin(t * 4) * 1.2, "rgba(147,197,253,.35)");
  disc(c, vx, vy, 5, "#dbeafe");
  c.restore();
  rr(c, x + w - 74, y + 52, 54, 26, 13, "rgba(10,16,30,.75)");
  text(c, "you", x + w - 47, y + 70, `600 15px ${F}`, "#93c5fd", "center");
  text(c, `${found.length}/${TOTAL} found`, x + 22, y + h - 20, `500 15px ${MONO}`, "#fbbf24");
};
const mapView = { z: 0 };

const terminal = (c: Ctx, t: number, x: number, y: number, w: number, h: number) => {
  frameWindow(c, x, y, w, h, "house — events");
  const rows = Math.floor((h - 84) / 23);
  const log = visitor.log.slice(-rows);
  log.forEach((l, i) => {
    const yy = y + 64 + i * 23;
    const age = visitor.clock - l.at;
    const s = Math.floor(l.at);
    text(c, `${two(Math.floor(s / 60))}:${two(s % 60)}`, x + 18, yy, `400 15px ${MONO}`, "#4b5d80");
    const n = Math.floor(age * 40);
    text(c, l.text.slice(0, n), x + 82, yy, `500 16px ${MONO}`, age < 2 ? "#bbf7d0" : "#8fd3ae");
  });
  text(c, "~/house", x + 18, y + h - 20, `500 16px ${MONO}`, "#7cc4ff");
  text(c, "❯", x + 92, y + h - 20, `500 16px ${MONO}`, "#c4a7fa");
  if (t % 1.1 < 0.6) rr(c, x + 112, y + h - 34, 9, 18, 1, "#8fa3c4");
};

const dock = (c: Ctx, t: number, x: number, y: number, w: number, h: number) => {
  frameWindow(c, x, y, w, h, get().music ? "now playing" : "performance");
  const music = get().music;
  if (music) {
    const b = bands(40);
    const cx = x + 92;
    const cy = y + 36 + (h - 36) / 2;
    disc(c, cx, cy, 52, "#05070d");
    for (let r = 24; r < 52; r += 5) {
      c.beginPath();
      c.arc(cx, cy, r, 0, 7);
      c.strokeStyle = "rgba(255,255,255,.06)";
      c.lineWidth = 1;
      c.stroke();
    }
    disc(c, cx, cy, 20, "#c8652c");
    disc(c, cx + Math.cos(t * 3.49) * 13, cy + Math.sin(t * 3.49) * 13, 3, "#fde7d3");
    text(c, "Side A", x + 168, y + 74, `700 24px ${D}`, "#eef4ff");
    text(c, "the record by the bed", x + 168, y + 100, `400 16px ${F}`, "#7f93b8");
    b.forEach((v, i) => rr(c, x + 168 + i * 14.2, y + h - 16 - 8 - v * 46, 9, 8 + v * 46, 3, `hsl(${24 + i * 4} 85% ${52 + v * 20}%)`));
  } else {
    const gx = x + 190;
    const gw = w - 212;
    text(c, fps.toFixed(0), x + 24, y + 104, `700 54px ${D}`, "#eaf2ff");
    text(c, "frames per second", x + 26, y + 132, `400 15px ${F}`, "#7f93b8");
    const base = y + h - 22;
    c.strokeStyle = "rgba(148,170,215,.14)";
    c.lineWidth = 1;
    for (const ms of [8.3, 16.7, 33.3]) {
      const yy = base - Math.min(1, ms / 36) * (h - 74);
      c.beginPath();
      c.moveTo(gx, yy);
      c.lineTo(gx + gw, yy);
      c.stroke();
    }
    c.beginPath();
    for (let i = 0; i < frames.length; i++) {
      const v = frames[(head + 1 + i) % frames.length];
      const yy = base - Math.min(1, v / 36) * (h - 74);
      if (i) c.lineTo(gx + (i / (frames.length - 1)) * gw, yy);
      else c.moveTo(gx, yy);
    }
    c.strokeStyle = "#60a5fa";
    c.lineWidth = 2.5;
    c.stroke();
    text(c, `${visitor.metres.toFixed(0)} m walked`, x + w - 24, y + 62, `500 15px ${MONO}`, "#86efc0", "right");
  }
};

/* -------------------------------------------- the assistant, when you ask for it */
const FIELDS: [string, string][] = [
  ["Full name", "Mohammed Ghazal"],
  ["Location", "Madinah, KSA"],
  ["Role", "Full-Stack Engineer"],
  ["Years with React", "2"],
];
const assistant = (c: Ctx, t: number, grow: number) => {
  c.globalAlpha = grow;
  c.fillStyle = "rgba(4,8,18,.72)";
  c.fillRect(0, 0, W, H);
  c.save();
  c.translate(W / 2, H / 2 + 12);
  c.scale(0.92 + 0.08 * grow, 0.92 + 0.08 * grow);
  c.translate(-W / 2, -H / 2);
  const x = 120;
  const y = 70;
  const w = W - 240;
  const h = H - 140;
  frameWindow(c, x, y, w, h, "linkedin-apply-assistant · assist mode", true);
  rr(c, x + 30, y + 62, w - 400, h - 92, 18, "#f6f8fb");
  text(c, "Apply", x + 66, y + 120, `700 34px ${D}`, "#0a66c2");
  const typed = (t * 13) % 150;
  let used = 0;
  let writing = 0;
  FIELDS.forEach(([k, v], i) => {
    const yy = y + 168 + i * 106;
    const n = Math.max(0, Math.min(v.length, Math.floor(typed - used)));
    used += v.length + 4;
    const now = n > 0 && n < v.length;
    if (now) writing = i;
    text(c, k, x + 66, yy, `500 20px ${F}`, "#51607a");
    rr(c, x + 66, yy + 12, w - 472, 56, 12, now ? "#dbeafe" : n > 0 ? "#e8f1fb" : "#eef1f5");
    text(c, v.slice(0, n) + (now && t % 0.5 < 0.3 ? "|" : ""), x + 86, yy + 48, `500 25px ${F}`, "#0f1b2d");
    if (n === v.length) text(c, "✓", x + w - 440, yy + 48, `700 24px ${F}`, "#16a34a");
  });
  const done = typed > used;
  ["search     ok", "report     ok", "dry-run    ok", `fill       ${done ? "ok" : `${writing + 1}/${FIELDS.length}`}`, "submit     yours"].forEach((l, i) =>
    text(c, l, x + w - 330, y + 122 + i * 52, `500 22px ${MONO}`, i === 4 ? "#fbbf24" : i === 3 && !done ? "#7dd3fc" : "#86efac"),
  );
  rr(c, x + w - 330, y + h - 108, 296, 66, 16, done && Math.sin(t * 4) > 0 ? "#0a66c2" : "#1a2a44");
  text(c, "Waiting for you", x + w - 182, y + h - 67, `500 23px ${MONO}`, "#dbeafe", "center");
  c.restore();
  c.globalAlpha = 1;
};

/* ----------------------------------------------------------------- desktop */
/** where the pointer likes to rest, in turn */
const REST = [
  [520, 330],
  [1010, 210],
  [1030, 560],
  [420, 690],
] as const;

export const laptop = (): Screen => {
  const s = canvas(W, H);
  const wall = document.createElement("canvas");
  wall.width = W;
  wall.height = H;
  {
    const c = wall.getContext("2d", { alpha: false, willReadFrequently: true })!;
    const g = c.createLinearGradient(0, 0, W, H);
    ["#1b2352", "#3c2a6b", "#8a4f7d", "#e08b63"].forEach((k, i) => g.addColorStop(i / 3, k));
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    // the meadow's ridges, again
    ["#2a2558", "#211d4a", "#17153a"].forEach((k, i) => {
      c.beginPath();
      c.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) c.lineTo(x, H * (0.55 + i * 0.13) - 60 * Math.sin(x * 0.004 + i * 2) - 26 * Math.abs(Math.sin(x * 0.011 + i * 5)));
      c.lineTo(W, H);
      c.fillStyle = k;
      c.fill();
    });
  }
  const st = { last: 0, grow: 0, px: 600, py: 400, trail: 0 };
  const draw = (t: number) => {
    const { c } = s;
    const dt = Math.min(0.2, t - st.last);
    st.last = t;
    type(t);
    if (t - st.trail > 0.25) {
      st.trail = t;
      visitor.trail.push([visitor.x, visitor.z]);
      if (visitor.trail.length > 60) visitor.trail.shift();
    }
    c.drawImage(wall, 0, 0);
    editor(c, t, 22, 52, 766, 540);
    dock(c, t, 22, 606, 766, 192);
    map(c, t, 804, 52, 454, 356);
    terminal(c, t, 804, 422, 454, 376);

    // menu bar
    c.fillStyle = "rgba(10,12,28,.62)";
    c.fillRect(0, 0, W, 38);
    disc(c, 26, 19, 7, "#f4f6fb");
    ["Portfolio", "File", "Edit", "Walk", "Window"].forEach((m, i) => text(c, m, 50 + [0, 92, 142, 194, 250][i], 25, `${i ? 400 : 700} 16px ${F}`, "#e6ebf7"));
    const k = madinah();
    text(c, `${two(k.h)}:${two(k.m)}:${two(Math.floor(k.s))}`, W - 22, 25, `600 16px ${MONO}`, "#f4f6fb", "right");
    text(c, "Madinah", W - 112, 25, `400 15px ${F}`, "#b8c3dc", "right");
    for (let i = 0; i < 3; i++) {
      c.beginPath();
      c.arc(W - 204, 27, 4 + i * 5, -2.3, -0.84);
      c.strokeStyle = "#e6ebf7";
      c.lineWidth = 2;
      c.stroke();
    }

    // toast
    const age = visitor.clock - visitor.toast.at;
    const show = ease(age * 3) * ease((5.5 - age) * 3);
    if (show > 0) {
      const x = W - 22 - 380 * show;
      c.globalAlpha = show;
      rr(c, x, 50, 380, 84, 18, "rgba(236,241,252,.96)");
      rr(c, x + 16, 66, 52, 52, 13, "#4f46e5");
      text(c, "M", x + 42, 102, `700 28px ${D}`, "#fff", "center");
      text(c, visitor.toast.title, x + 86, 88, `700 19px ${F}`, "#101828");
      text(c, visitor.toast.text, x + 86, 114, `400 16px ${MONO}`, "#475467");
      c.globalAlpha = 1;
    }

    // the pointer drifts from window to window, the way an idle hand does
    const r = REST[Math.floor(t / 6.5) % REST.length];
    const e = 1 - Math.exp(-dt * 2.6);
    st.px += (r[0] + Math.sin(t * 0.9) * 34 - st.px) * e;
    st.py += (r[1] + Math.cos(t * 1.3) * 22 - st.py) * e;

    const open = get().open === "linkedin";
    st.grow += ((open ? 1 : 0) - st.grow) * (1 - Math.exp(-dt * 6));
    if (st.grow > 0.01) assistant(c, t, st.grow);
    c.beginPath();
    [[0, 0], [0, 21], [5, 16.5], [8.6, 24.5], [12, 23], [8.6, 15.4], [15, 15]].forEach(([dx, dy], i) => (i ? c.lineTo(st.px + dx, st.py + dy) : c.moveTo(st.px + dx, st.py + dy)));
    c.closePath();
    c.fillStyle = "#0b0d12";
    c.fill();
    c.strokeStyle = "#fff";
    c.lineWidth = 1.8;
    c.stroke();
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};
