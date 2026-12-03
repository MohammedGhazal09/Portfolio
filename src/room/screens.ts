import { CanvasTexture, SRGBColorSpace } from "three";
import { PROJECTS } from "../lib/content";

/** Live canvases shown on the desk, the wall and the intercom. */
const canvas = (w: number, h: number) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  t.flipY = false;
  return { c: c.getContext("2d", { willReadFrequently: true })!, t, w, h };
};
const F = "Inter, system-ui, sans-serif";
const D = "'Space Grotesk', Inter, sans-serif";

const rr = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string) => {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
};
const ease = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));

/* phone: a chat that keeps happening */
const CHAT: [0 | 1, string][] = [
  [1, "Hey, is the demo live?"],
  [0, "Yes. Typing indicators too."],
  [1, "Delivered and read?"],
  [0, "Both. Watch the ticks."],
  [1, "Opening it now"],
  [0, "Tap to try it"],
];
const phone = () => {
  const s = canvas(512, 1084);
  const draw = (t: number) => {
    const { c, w, h } = s;
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#06141c");
    g.addColorStop(1, "#0b2a38");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    rr(c, 0, 0, w, 150, 0, "#0e3342");
    c.beginPath();
    c.arc(80, 88, 36, 0, 7);
    c.fillStyle = "#22d3ee";
    c.fill();
    c.fillStyle = "#04222c";
    c.font = `700 38px ${D}`;
    c.textAlign = "center";
    c.fillText("C", 80, 102);
    c.textAlign = "left";
    c.fillStyle = "#e8fbff";
    c.font = `700 34px ${D}`;
    c.fillText("Chatify", 134, 84);
    c.fillStyle = "#67e8f9";
    c.font = `500 22px ${F}`;
    c.fillText("online", 134, 116);
    const beat = (t * 0.62) % (CHAT.length + 2);
    let y = 196;
    CHAT.forEach(([me, text], i) => {
      const a = ease((beat - i) * 3);
      if (a <= 0) return;
      c.globalAlpha = a;
      c.font = `500 28px ${F}`;
      const tw = c.measureText(text).width + 48;
      const x = me ? 28 : w - 28 - tw;
      rr(c, x, y + (1 - a) * 24, tw, 78, 34, me ? "#123a49" : "#0ea5c4");
      c.fillStyle = "#f3feff";
      c.fillText(text, x + 24, y + 48 + (1 - a) * 24);
      if (!me) {
        c.fillStyle = beat - i > 1 ? "#bff6ff" : "#5fb9cc";
        c.font = `700 22px ${F}`;
        c.fillText("✓✓", w - 72, y + 104);
      }
      c.globalAlpha = 1;
      y += me ? 98 : 126;
    });
    rr(c, 28, h - 110, w - 56, 76, 38, "#0e3342");
    c.fillStyle = "#6fa3b1";
    c.font = `400 26px ${F}`;
    c.fillText("Message", 62, h - 63);
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};

/* laptop: the assistant fills a form, and stops before submitting */
const FIELDS: [string, string][] = [
  ["Full name", "Mohammed Ghazal"],
  ["Location", "Madinah, KSA"],
  ["Role", "Full-Stack Engineer"],
  ["Years with React", "2"],
];
const laptop = () => {
  const s = canvas(1024, 656);
  const draw = (t: number) => {
    const { c, w, h } = s;
    c.fillStyle = "#0b1220";
    c.fillRect(0, 0, w, h);
    rr(c, 0, 0, w, 54, 0, "#131c2e");
    ["#ff5f57", "#febc2e", "#28c840"].forEach((k, i) => {
      c.beginPath();
      c.arc(30 + i * 26, 27, 8, 0, 7);
      c.fillStyle = k;
      c.fill();
    });
    c.font = `500 20px ${F}`;
    c.fillStyle = "#8fa3c4";
    c.fillText("linkedin-apply-assistant · assist mode", 130, 34);
    rr(c, 40, 88, w - 400, h - 128, 18, "#f6f8fb");
    c.fillStyle = "#0a66c2";
    c.font = `700 30px ${D}`;
    c.fillText("Apply", 76, 146);
    const typed = (t * 13) % 130;
    let used = 0;
    FIELDS.forEach(([k, v], i) => {
      const y = 182 + i * 92;
      c.fillStyle = "#51607a";
      c.font = `500 18px ${F}`;
      c.fillText(k, 76, y);
      const n = Math.max(0, Math.min(v.length, Math.floor(typed - used)));
      used += v.length + 4;
      rr(c, 76, y + 10, w - 480, 48, 10, n > 0 ? "#e8f1fb" : "#eef1f5");
      c.fillStyle = "#0f1b2d";
      c.font = `500 22px ${F}`;
      c.fillText(v.slice(0, n) + (n > 0 && n < v.length && Math.sin(t * 9) > 0 ? "|" : ""), 92, y + 42);
    });
    const done = typed > used;
    c.font = `500 20px "JetBrains Mono", monospace`;
    ["search     ok", "report     ok", "dry-run    ok", "fill       " + (done ? "ok" : "…"), "submit     yours"].forEach((l, i) => {
      c.fillStyle = i === 4 ? "#fbbf24" : i === 3 && !done ? "#7dd3fc" : "#86efac";
      c.fillText(l, w - 320, 130 + i * 46);
    });
    rr(c, w - 320, h - 120, 270, 56, 14, done && Math.sin(t * 4) > 0 ? "#0a66c2" : "#1a2a44");
    c.fillStyle = "#dbeafe";
    c.fillText("Waiting for you", w - 290, h - 85);
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};

/* monitor: slow reel of the real project images */
const monitor = () => {
  const s = canvas(1600, 696);
  const imgs = PROJECTS.map((p) => {
    const i = new Image();
    i.src = p.image;
    return i;
  });
  const draw = (t: number) => {
    const { c, w, h } = s;
    const N = PROJECTS.length;
    const u = (t / 5.5) % N;
    const i = Math.floor(u);
    const k = ease((u - i - 0.82) / 0.18);
    c.fillStyle = "#07090f";
    c.fillRect(0, 0, w, h);
    const slide = (j: number, dx: number) => {
      const p = PROJECTS[j];
      c.save();
      c.translate(dx, 0);
      const g = c.createRadialGradient(w * 0.75, h * 0.4, 20, w * 0.75, h * 0.4, w * 0.6);
      g.addColorStop(0, p.accent + "66");
      g.addColorStop(1, "#07090f00");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      const im = imgs[j];
      const bw = 800;
      const bh = 470;
      c.save();
      c.beginPath();
      c.roundRect(w - bw - 70, (h - bh) / 2, bw, bh, 22);
      c.clip();
      if (im.complete && im.naturalWidth) {
        const r = Math.max(bw / im.naturalWidth, bh / im.naturalHeight);
        c.drawImage(im, w - bw - 70, (h - bh) / 2, im.naturalWidth * r, im.naturalHeight * r);
      }
      c.restore();
      c.fillStyle = p.accent;
      c.font = `500 26px "JetBrains Mono", monospace`;
      c.fillText(`${p.index} / 0${N}  ${p.year}`, 80, 200);
      c.fillStyle = "#f4f6fb";
      c.font = `700 ${p.title.length > 12 ? 62 : 96}px ${D}`;
      const words = p.title.length > 12 ? [p.title.split(" ").slice(0, 2).join(" "), p.title.split(" ").slice(2).join(" ")] : [p.title];
      words.forEach((l, q) => c.fillText(l, 76, 310 + q * 72));
      c.fillStyle = "#a8b3c9";
      c.font = `400 30px ${F}`;
      c.fillText(p.tagline, 80, 320 + words.length * 72);
      c.restore();
    };
    slide(i, -k * w);
    if (k > 0) slide((i + 1) % N, (1 - k) * w);
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};

const intercom = () => {
  const s = canvas(392, 520);
  const draw = (t: number) => {
    const { c, w, h } = s;
    c.fillStyle = "#05070b";
    c.fillRect(0, 0, w, h);
    c.textAlign = "center";
    c.fillStyle = "#f4f6fb";
    c.font = `700 52px ${D}`;
    c.fillText("Say hello", w / 2, 190);
    c.fillStyle = "#93a4c4";
    c.font = `400 28px ${F}`;
    c.fillText("Madinah · GMT+3", w / 2, 246);
    for (let i = 0; i < 3; i++) {
      const p = (t * 0.5 + i / 3) % 1;
      c.beginPath();
      c.arc(w / 2, 386, 22 + p * 60, 0, 7);
      c.strokeStyle = `rgba(52,211,153,${(1 - p) * 0.7})`;
      c.lineWidth = 4;
      c.stroke();
    }
    c.beginPath();
    c.arc(w / 2, 386, 20, 0, 7);
    c.fillStyle = "#34d399";
    c.fill();
    s.t.needsUpdate = true;
  };
  return { t: s.t, draw };
};

/* three framed prints: the years as abstract dunes of type */
const art = (i: number) => {
  const s = canvas(580, 780);
  const { c, w, h } = s;
  c.fillStyle = ["#efe6d6", "#e7e2ee", "#e3ebe2"][i];
  c.fillRect(0, 0, w, h);
  const ink = ["#b4532a", "#4c3a8f", "#1f5a46"][i];
  for (let k = 0; k < 26; k++) {
    c.beginPath();
    for (let x = 70; x <= w - 70; x += 6) {
      const u = (x - 70) / (w - 140);
      const env = Math.sin(u * Math.PI);
      const y = 190 + k * 15 - env * (46 + 34 * Math.sin(i * 2 + k * 0.23)) * Math.sin(u * (5 + i) + k * 0.17 + i);
      if (x === 70) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.strokeStyle = ink;
    c.globalAlpha = 0.25 + 0.7 * (k / 26);
    c.lineWidth = 2.4;
    c.stroke();
  }
  c.globalAlpha = 1;
  c.fillStyle = ink;
  c.font = `700 56px ${D}`;
  c.fillText(["2023", "2024", "2026"][i], 70, 120);
  c.font = `500 22px ${F}`;
  c.fillText(["B.Sc Computer Science, Madinah", "Chatify · PLASHOE", "Full-Stack Engineer, Alsaqefah"][i], 70, h - 70);
  return { t: s.t, draw: () => {} };
};

/* laptop keyboard: black caps on the aluminium deck, legends lit from below */
const ROWS = ["esc 1 2 3 4 5 6 7 8 9 0 - = del", "tab q w e r t y u i o p [ ] \\", "caps a s d f g h j k l ; ' return", "shift z x c v b n m , . / shift", "fn ctrl opt cmd _ cmd opt < v >"];
const WIDE: Record<string, number> = { del: 1.5, tab: 1.5, caps: 1.8, return: 1.75, shift: 2.2, _: 5.4, cmd: 1.25, "\\": 1.05 };
const keys = () => {
  const s = canvas(1400, 600);
  s.t.flipY = true;
  const { c, w, h } = s;
  c.textAlign = "center";
  c.textBaseline = "middle";
  ROWS.forEach((row, r) => {
    const ks = row.split(" ");
    const total = ks.reduce((n, k) => n + (WIDE[k] ?? 1), 0);
    let x = 12;
    const unit = (w - 24) / total;
    const kh = (h - 24) / ROWS.length;
    for (const k of ks) {
      const kw = unit * (WIDE[k] ?? 1);
      const y = 12 + r * kh;
      rr(c, x + 4, y + 4, kw - 8, kh - 8, 13, "#08090b");
      rr(c, x + 7, y + 6, kw - 14, kh - 15, 11, "#17191d");
      c.fillStyle = "#cfd6e2";
      c.font = `500 ${k.length > 1 ? 21 : 33}px ${F}`;
      if (k !== "_") c.fillText(k.length > 1 ? k : k.toUpperCase(), x + kw / 2, y + kh / 2 - 2);
      x += kw;
    }
  });
  s.t.needsUpdate = true;
  return s;
};

export const makeScreens = () => ({
  keys: keys(),
  screen_phone: phone(),
  screen_laptop: laptop(),
  screen_monitor: monitor(),
  screen_intercom: intercom(),
  art_0: art(0),
  art_1: art(1),
  art_2: art(2),
});
