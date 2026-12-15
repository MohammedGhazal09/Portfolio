import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace, Vector2, type Texture, type WebGLRenderer } from "three";

const printed = <T extends Texture>(t: T, flipY = false) => {
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  t.flipY = flipY;
  return t;
};
const context = (w: number, h: number, alpha: boolean) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c.getContext("2d", { alpha, willReadFrequently: true })!;
};

/** Canvas texture for things that are printed once. */
export const canvas = (w: number, h: number, flipY = false, alpha = false) => {
  const c = context(w, h, alpha);
  return { c, t: printed(new CanvasTexture(c.canvas), flipY), w, h };
};
export type Ctx = CanvasRenderingContext2D;
export type Screen = {
  /** the finished picture; another texture after every redraw */
  readonly t: Texture;
  draw: (t: number) => void;
  /** sends part of the drawing to the GPU, true once all of it is there and `t` has changed */
  send: (gl: WebGLRenderer) => boolean;
};

const ROWS = 96;
/** milliseconds a frame may spend on sending */
const BUDGET = 2;
const at = new Vector2();
/**
 * A canvas that keeps changing. Reading one back and uploading it whole costs 5 to 12 ms, so it goes in strips,
 * as many as fit in a frame, to a texture nobody sees yet.
 */
export const liveCanvas = (w: number, h: number) => {
  const c = context(w, h, false);
  const pages = [0, 1].map(() => {
    const t = printed(new DataTexture(null, w, h));
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.source.dataReady = false;
    t.needsUpdate = true;
    return t;
  });
  const strip = new DataTexture(null, w, ROWS);
  let shown = 0;
  let row = 0;
  return {
    c,
    w,
    h,
    get t() {
      return pages[shown];
    },
    send: (gl: WebGLRenderer) => {
      const to = pages[1 - shown];
      if (row === 0) gl.initTexture(to);
      const until = performance.now() + BUDGET;
      do {
        strip.image = c.getImageData(0, row, w, Math.min(ROWS, h - row)) as unknown as typeof strip.image;
        to.generateMipmaps = row + ROWS >= h;
        gl.copyTextureToTexture(strip, to, null, at.set(0, row));
        row += ROWS;
      } while (row < h && performance.now() < until);
      if (row < h) return false;
      row = 0;
      shown = 1 - shown;
      return true;
    },
  };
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
