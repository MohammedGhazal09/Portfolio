import { canvas, F } from "./canvas";

/** One layout for both keyboards on the desk. Mirrors ROWS and WIDE in art/build_room.py, in a 1400 x 600 sheet. */
const ROWS = ["esc 1 2 3 4 5 6 7 8 9 0 - = del", "tab q w e r t y u i o p [ ] \\", "caps a s d f g h j k l ; ' return", "shift z x c v b n m , . / shift", "fn ctrl opt cmd _ cmd opt < v >"];
const WIDE: Record<string, number> = { del: 1.5, tab: 1.5, caps: 1.8, return: 1.75, shift: 2.2, _: 5.4, cmd: 1.25, "\\": 1.05 };
export const SHEET = { w: 1400, h: 600 };
const ROW = 115.2;

/** name -> centre and size on the sheet */
export const KEYS = new Map<string, [number, number, number, number]>();
export const legends = () => {
  const s = canvas(SHEET.w, SHEET.h, true, true);
  const { c } = s;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = "#fff";
  ROWS.forEach((row, r) => {
    const ks = row.split(" ");
    const u = 1376 / ks.reduce((n, k) => n + (WIDE[k] ?? 1), 0);
    let x = 12;
    for (const k of ks) {
      const w = u * (WIDE[k] ?? 1);
      const at = [x + w / 2, 12 + (r + 0.5) * ROW] as const;
      KEYS.set(k === "_" ? " " : k, [at[0], at[1], w, ROW]);
      c.font = `500 ${k.length > 1 ? 21 : 32}px ${F}`;
      if (k !== "_") c.fillText(k.length > 1 ? k : k.toUpperCase(), ...at);
      x += w;
    }
  });
  s.t.needsUpdate = true;
  return s.t;
};

const SHIFTED: Record<string, string> = { "(": "9", ")": "0", "{": "[", "}": "]", ":": ";", '"': "'", "<": ",", ">": ".", "?": "/", "+": "=", _: "-", "|": "\\", "&": "7", "*": "8", "!": "1", "`": "1", "$": "4", "\n": "return" };
/** which key makes this character */
export const keyFor = (ch: string) => {
  const k = SHIFTED[ch] ?? ch.toLowerCase();
  return KEYS.has(k) ? k : null;
};

/** what was pressed lately, for the light under the caps */
export const pressed: { key: string; at: number }[] = [];
export const press = (ch: string, at: number) => {
  const key = keyFor(ch);
  if (!key) return;
  pressed.push({ key, at });
  if (pressed.length > 8) pressed.shift();
};
