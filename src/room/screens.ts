import { PROJECTS } from "../lib/content";
import { canvas, D, disc, ease, F, madinah, MONO, rr, text, two, type Screen } from "./canvas";
import { legends } from "./keyboard";
import { laptop } from "./laptop";
import { bands } from "./sound";
import { get } from "./store";
import { visitor } from "./visitor";

/* phone: a chat that notices what you do */
const OPENING: [0 | 1, string][] = [
  [1, "Hey, is the demo live?"],
  [0, "Yes. Typing indicators too."],
  [1, "Delivered and read?"],
  [0, "Both. Watch the ticks."],
];
const ANSWERS: Record<string, string> = {
  "visitor.connected": "Someone just came in",
  "door.open()": "Nice breeze, right?",
  "door.close()": "Keeping the bees out",
  "sky.set('night')": "Look at those stars",
  "sky.set('day')": "Good morning",
  "record.play()": "I love this one",
  "ukulele.strum()": "Is that C major?",
  "chimes.ring()": "I can hear the chimes",
  "pool.touch()": "Mind the fish",
  "plane.throw()": "It flies!",
  "telescope.look()": "Find the balloons",
  "fire.light()": "Save me a marshmallow",
  "jacaranda.shake()": "Petals in my hair",
  "buzzer.hit()": "You hit it. 24 seconds.",
  "pedestal.inspect('PLASHOE')": "Those are clean",
  "found.all()": "You found everything!",
};
const phone = (): Screen => {
  const s = canvas(512, 1088);
  type Line = { me: boolean; text: string; at: number };
  const lines: Line[] = [];
  let seen = 0;
  let busy = 0;
  let next = 0;
  let scroll = 0;
  const queue: [boolean, string][] = OPENING.map(([them, x]) => [!them, x]);
  let told = false;
  const draw = (t: number) => {
    const { c, w, h } = s;
    for (const l of visitor.log) if (l.at > seen) {
      seen = l.at;
      if (ANSWERS[l.text] && queue.length < 3) queue.push([false, ANSWERS[l.text]]);
    }
    const open = get().open === "chatify";
    if (open && !told) {
      told = true;
      queue.unshift([false, "You picked up!"], [true, "Tap the panel to try it live"]);
    }
    // everyone types before they send
    if (queue.length && !busy && t > next) busy = t + 0.9 + queue[0][1].length * 0.035;
    if (busy && t > busy) {
      const [me, x] = queue.shift()!;
      lines.push({ me, text: x, at: t });
      if (lines.length > 14) lines.shift();
      busy = 0;
      next = t + 1.1;
    }
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#06141c");
    g.addColorStop(1, "#0b2a38");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);

    c.save();
    c.beginPath();
    c.rect(0, 176, w, h - 176 - 130);
    c.clip();
    const tall = lines.reduce((n, l) => n + (l.me ? 122 : 96), 0) + (busy ? 90 : 0);
    scroll += (Math.max(0, tall - (h - 176 - 150)) - scroll) * 0.2;
    let y = 196 - scroll;
    lines.forEach((l, i) => {
      const a = ease((t - l.at) * 4);
      c.globalAlpha = a;
      c.font = `500 28px ${F}`;
      const tw = c.measureText(l.text).width + 48;
      const x = l.me ? w - 28 - tw : 28;
      const dy = (1 - a) * 24;
      rr(c, x, y + dy, tw, 76, 34, l.me ? "#0ea5c4" : "#123a49");
      text(c, l.text, x + 24, y + 47 + dy, `500 28px ${F}`, "#f3feff");
      if (l.me) text(c, i < lines.length - 1 || t - l.at > 1.2 ? "✓✓" : "✓", w - 36, y + 102, `700 22px ${F}`, t - l.at > 2 ? "#7df3ff" : "#5fb9cc", "right");
      c.globalAlpha = 1;
      y += l.me ? 122 : 96;
    });
    if (busy) {
      const me = queue[0][0];
      const x = me ? w - 28 - 120 : 28;
      rr(c, x, y, 120, 66, 33, me ? "#0b7f98" : "#123a49");
      for (let i = 0; i < 3; i++) disc(c, x + 34 + i * 26, y + 33 - Math.max(0, Math.sin(t * 7 - i * 0.9)) * 9, 7, "#bdeef7");
    }
    c.restore();

    rr(c, 0, 0, w, 176, 0, "#0e3342");
    const k = madinah();
    text(c, `${k.h}:${two(k.m)}`, 46, 46, `600 25px ${F}`, "#e8fbff");
    rr(c, w / 2 - 62, 18, 124, 36, 18, "#000");
    rr(c, w - 92, 26, 46, 22, 6, "#3c7384");
    rr(c, w - 89, 29, 32, 16, 4, "#a7f3d0");
    disc(c, 80, 120, 36, "#22d3ee");
    text(c, "C", 80, 134, `700 38px ${D}`, "#04222c", "center");
    text(c, "Chatify", 134, 114, `700 34px ${D}`, "#e8fbff");
    text(c, busy && !queue[0][0] ? "typing…" : "online", 134, 148, `500 23px ${F}`, "#67e8f9");
    rr(c, 28, h - 118, w - 56, 78, 39, "#0e3342");
    const mine = busy && queue[0][0] ? queue[0][1].slice(0, Math.floor((1 - (busy - t) / (0.9 + queue[0][1].length * 0.035)) * queue[0][1].length)) : "";
    text(c, mine || "Message", 62, h - 69, `400 26px ${F}`, mine ? "#e8fbff" : "#6fa3b1");
    rr(c, w / 2 - 90, h - 20, 180, 7, 4, "#e8fbff");
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};

/* monitor: a reel of the real project images; it holds still on the one being looked at */
const monitor = (): Screen => {
  const s = canvas(1600, 696);
  // decoded and shrunk ahead of time
  const shots = PROJECTS.map((p) => {
    const b = canvas(880, 550);
    const i = new Image();
    i.src = p.image;
    i.decode().then(
      () => b.c.drawImage(i, 0, 0, b.w, b.h),
      () => console.warn("project image unavailable", p.image),
    );
    return b.c.canvas;
  });
  // painted once: a full-screen gradient a frame would drop frames
  const backs = PROJECTS.map((p) => {
    const b = canvas(s.w, s.h);
    const g = b.c.createRadialGradient(s.w * 0.75, s.h * 0.4, 20, s.w * 0.75, s.h * 0.4, s.w * 0.6);
    g.addColorStop(0, p.accent + "66");
    g.addColorStop(1, p.accent + "00");
    b.c.fillStyle = "#07090f";
    b.c.fillRect(0, 0, s.w, s.h);
    b.c.fillStyle = g;
    b.c.fillRect(0, 0, s.w, s.h);
    return b.c.canvas;
  });
  const N = PROJECTS.length;
  const st = { u: 0, last: 0, music: 0 };
  const draw = (t: number) => {
    const { c, w, h } = s;
    const dt = Math.min(0.2, t - st.last);
    st.last = t;
    const held = { chatify: "Chatify", plashoe: "PLASHOE", clutch: "Clutch", linkedin: "LinkedIn Apply Assistant" }[get().open as string];
    const j = held ? PROJECTS.findIndex((p) => p.title === held) : -1;
    if (j >= 0) {
      // the short way round to the project on show
      const gap = ((((j + 0.4 - st.u) % N) + N * 1.5) % N) - N / 2;
      st.u = (st.u + gap * (1 - Math.exp(-dt * 3)) + N) % N;
    } else st.u = (st.u + dt / 6) % N;
    const i = Math.floor(st.u);
    const at = st.u - i;
    const k = ease((at - 0.84) / 0.16);
    const slide = (n: number, dx: number, age: number) => {
      const p = PROJECTS[n];
      c.save();
      c.translate(dx, 0);
      c.drawImage(backs[n], 0, 0);
      const im = shots[n];
      const bw = 800;
      const bh = 470;
      const x = w - bw - 70;
      const y = (h - bh) / 2;
      c.save();
      c.beginPath();
      c.roundRect(x, y, bw, bh, 22);
      c.clip();
      const r = Math.max(bw / im.width, bh / im.height) * (1.02 + age * 0.07);
      const iw = im.width * r;
      const ih = im.height * r;
      c.drawImage(im, x - (iw - bw) * (0.3 + age * 0.4), y - (ih - bh) * 0.3 * age, iw, ih);
      c.restore();
      const rise = (d: number) => (1 - ease((age + 0.16 - d) * 5)) * 26;
      text(c, `${p.index} / 0${N}  ${p.year}`, 80, 176, `500 26px ${MONO}`, p.accent);
      const words = p.title.length > 12 ? [p.title.split(" ").slice(0, 2).join(" "), p.title.split(" ").slice(2).join(" ")] : [p.title];
      words.forEach((l, q) => text(c, l, 76, 290 + q * 72 + rise(0), `700 ${p.title.length > 12 ? 62 : 96}px ${D}`, "#f4f6fb"));
      text(c, p.tagline, 80, 300 + words.length * 72 + rise(0.06), `400 30px ${F}`, "#a8b3c9");
      p.stack.slice(0, 3).reduce((sx, q) => {
        c.font = `500 22px ${F}`;
        const tw = c.measureText(q).width + 36;
        rr(c, sx, 340 + words.length * 72 + rise(0.1), tw, 44, 22, p.accent + "2e");
        text(c, q, sx + 18, 370 + words.length * 72 + rise(0.1), `500 22px ${F}`, "#e6ebf7");
        return sx + tw + 12;
      }, 80);
      c.restore();
    };
    slide(i, -k * w * 1.02, at);
    if (k > 0) slide((i + 1) % N, (1 - k) * w * 1.02, at - 1 + 0.16);
    for (let n = 0; n < N; n++) {
      const x = 80 + n * 74;
      rr(c, x, h - 84, 62, 5, 3, "rgba(255,255,255,.16)");
      const p = n === i ? (j >= 0 ? 1 : Math.min(1, at / 0.84)) : n < i ? 1 : 0;
      if (p > 0.02) rr(c, x, h - 84, 62 * p, 5, 3, PROJECTS[i].accent);
    }
    st.music += ((get().music ? 1 : 0) - st.music) * (1 - Math.exp(-dt * 3));
    if (st.music > 0.02) {
      const b = bands(48);
      c.globalAlpha = st.music * 0.9;
      b.forEach((v, q) => {
        const bh = 4 + v * 120;
        rr(c, q * (w / 48) + 4, h - bh, w / 48 - 8, bh + 8, 5, PROJECTS[i].accent + "b0");
      });
      c.globalAlpha = 1;
    }
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};

const intercom = (): Screen => {
  const s = canvas(392, 520);
  const draw = (t: number) => {
    const { c, w, h } = s;
    const ring = get().open === "contact";
    c.fillStyle = "#05070b";
    c.fillRect(0, 0, w, h);
    const k = madinah();
    text(c, `${two(k.h)}:${two(k.m)}`, w / 2, 148, `700 92px ${D}`, "#f4f6fb", "center");
    text(c, "Madinah · GMT+3", w / 2, 198, `400 28px ${F}`, "#93a4c4", "center");
    text(c, ring ? "Hello!" : "Say hello", w / 2, 270, `600 34px ${D}`, ring ? "#6ee7b7" : "#dbe4f3", "center");
    for (let i = 0; i < 25; i++) {
      const v = ring ? Math.abs(Math.sin(t * 9 + i * 1.7) * Math.sin(t * 3.1 + i * 0.6)) : 0.06 + 0.05 * Math.sin(t * 2 + i * 0.7);
      const bh = 8 + v * 96;
      rr(c, 46 + i * 12, 386 - bh / 2, 6, bh, 3, `rgba(52,211,153,${0.45 + v * 0.55})`);
    }
    disc(c, w / 2, 478, 8 + Math.sin(t * 3) * 1.5, "#34d399");
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};

/* three framed prints: the years as dunes of line. Look long enough and they move. */
const art = (i: number): Screen => {
  const s = canvas(580, 780);
  const ink = ["#b4532a", "#4c3a8f", "#1f5a46"][i];
  let beat = 0;
  const draw = (t: number) => {
    const { c, w, h } = s;
    c.fillStyle = ["#efe6d6", "#e7e2ee", "#e3ebe2"][i];
    c.fillRect(0, 0, w, h);
    beat += (bands(8)[1] - beat) * 0.5;
    c.strokeStyle = ink;
    c.lineWidth = 2.4;
    for (let k = 0; k < 26; k++) {
      c.beginPath();
      for (let x = 70; x <= w - 70; x += 8) {
        const u = (x - 70) / (w - 140);
        const y = 190 + k * 15 - Math.sin(u * Math.PI) * (46 + 34 * Math.sin(i * 2 + k * 0.23 + t * 0.16)) * (1 + beat * 0.9) * Math.sin(u * (5 + i) + k * 0.17 + i + t * 0.22);
        if (x === 70) c.moveTo(x, y);
        else c.lineTo(x, y);
      }
      c.globalAlpha = 0.25 + 0.7 * (k / 26);
      c.stroke();
    }
    c.globalAlpha = 1;
    text(c, ["2023", "2024", "2026"][i], 70, 120, `700 56px ${D}`, ink);
    text(c, ["B.Sc Computer Science, Madinah", "Chatify · PLASHOE", "Freelance Full-Stack Engineer"][i], 70, h - 70, `500 22px ${F}`, ink);
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};

/* book spines: 2 x 16 cells, each on the colour its cover was baked with (BOOKC in art/build_room.py) */
const BOOKC = [[0.16, 0.1, 0.08], [0.45, 0.36, 0.25], [0.07, 0.1, 0.14], [0.3, 0.11, 0.08], [0.55, 0.5, 0.42], [0.1, 0.14, 0.1], [0.22, 0.18, 0.28], [0.62, 0.42, 0.2], [0.05, 0.05, 0.055]];
const TITLES = [
  "Refactoring", "The Pragmatic Programmer", "Clean Architecture", "Designing Interfaces", "Designing Data-Intensive Applications", "Eloquent JavaScript", "You Don't Know JS", "The Design of Everyday Things",
  "Domain-Driven Design", "Grid Systems", "Thinking with Type", "Don't Make Me Think", "Structure and Interpretation", "The Mythical Man-Month", "Code Complete", "Introduction to Algorithms",
  "Working in Public", "Shape Up", "Inclusive Components", "Site Reliability", "Release It!", "Hooked", "Sprint", "Interaction of Color",
  "The Book of Shaders", "Physically Based Rendering", "Real-Time Rendering", "Laws of UX", "Refactoring UI", "The Elements of Style", "A Pattern Language", "Invisible Cities",
];
const spines = () => {
  const s = canvas(1024, 1536);
  const { c } = s;
  const srgb = (v: number) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  TITLES.forEach((title, n) => {
    const col = n % 2;
    const row = n >> 1;
    const b = BOOKC[(row * 2 + col) % 9];
    const x = col * 512;
    const y = row * 96;
    c.fillStyle = `rgb(${b.map(srgb).join()})`;
    c.fillRect(x, y, 512, 96);
    const light = b[0] + b[1] + b[2] > 0.75;
    const ink = light ? "#2a211a" : ["#e9d9b6", "#f0ece2", "#d9b36a"][n % 3];
    c.fillStyle = ink;
    if (n % 4 === 0) [26, 34, 474, 482].forEach((q) => c.fillRect(x + q, y, 3, 96));
    else if (n % 4 === 1) c.fillRect(x + 30, y, 10, 96);
    else if (n % 4 === 2) {
      c.globalAlpha = 0.16;
      c.fillRect(x + 360, y, 152, 96);
      c.globalAlpha = 1;
    } else disc(c, x + 456, y + 48, 17, ink);
    let size = 40;
    const family = [D, "Georgia, serif", F][n % 3];
    do c.font = `700 ${--size}px ${family}`;
    while (c.measureText(title).width > 360);
    text(c, title, x + 62, y + 48 + size * 0.34, c.font, ink);
  });
  s.t.needsUpdate = true;
  return s.t;
};

/* the record's label */
const label = () => {
  const s = canvas(512, 512);
  const { c } = s;
  c.fillStyle = "#c8652c";
  c.fillRect(0, 0, 512, 512);
  for (let r = 90; r < 250; r += 8) {
    c.beginPath();
    c.arc(256, 256, r, 0, 7);
    c.strokeStyle = "rgba(60,20,5,.10)";
    c.lineWidth = 1.5;
    c.stroke();
  }
  c.beginPath();
  c.arc(256, 256, 230, 0, 7);
  c.strokeStyle = "#f6e3c8";
  c.lineWidth = 6;
  c.stroke();
  text(c, "JACARANDA", 256, 150, `700 52px ${D}`, "#fbeed9", "center");
  text(c, "SIDE A · 33⅓", 256, 196, `500 24px ${MONO}`, "#fbe0bd", "center");
  text(c, "played by the house", 256, 372, `500 26px ${F}`, "#fbe0bd", "center");
  s.t.needsUpdate = true;
  return s.t;
};

export const makeScreens = () => ({
  legends: legends(),
  spines: spines(),
  label: label(),
  live: {
    screen_phone: phone(),
    screen_laptop: laptop(),
    screen_monitor: monitor(),
    screen_intercom: intercom(),
    art_0: art(0),
    art_1: art(1),
    art_2: art(2),
  } as Record<string, Screen>,
});
