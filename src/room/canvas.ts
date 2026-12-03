import { CanvasTexture, SRGBColorSpace } from "three";

/** Canvas texture that lives on a screen in the room. */
export const canvas = (w: number, h: number, flipY = false, alpha = false) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  t.flipY = flipY;
  return { c: c.getContext("2d", { alpha, willReadFrequently: true })!, t, w, h };
};
export type Ctx = CanvasRenderingContext2D;
export type Screen = {
  t: CanvasTexture;
  draw: (t: number) => void;
};

export const F = "Inter, system-ui, sans-serif";
export const D = "'Space Grotesk', Inter, sans-serif";
export const MONO = "'JetBrains Mono', ui-monospace, monospace";

export const rr = (c: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient) => {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
};
export const text = (c: Ctx, s: string, x: number, y: number, font: string, fill: string, align: CanvasTextAlign = "left") => {
  c.font = font;
  c.fillStyle = fill;
  c.textAlign = align;
  c.fillText(s, x, y);
};
export const disc = (c: Ctx, x: number, y: number, r: number, fill: string) => {
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fillStyle = fill;
  c.fill();
};
export const ease = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t));
export const two = (n: number) => String(n).padStart(2, "0");
/** the owner's clock, not the visitor's: the house stands in Madinah */
export const madinah = () => {
  const d = new Date(Date.now() + 3 * 3600e3);
  return { h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds() + d.getUTCMilliseconds() / 1000 };
};
