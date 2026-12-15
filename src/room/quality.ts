export type Quality = {
  /** most pixels per CSS pixel */
  dpr: number;
  /** fewest: above 1 the picture is drawn larger than the screen and scaled down */
  over: number;
  /** most pixels in all, so a 4K screen does not cost four times as much */
  pixels: number;
  grassNear: number;
  grassMid: number;
  grassFar: number;
  flowers: number;
  trees: number;
  petals: number;
  shells: number;
  probe: number;
  msaa: number;
  bloom: boolean;
  /** the floor reflects the real room instead of the probe */
  mirror: boolean;
  /** shader detail that only a real graphics card has time for */
  fine: boolean;
};

export const HIGH: Quality = { dpr: 1.75, over: 1, pixels: 5e6, grassNear: 90000, grassMid: 80000, grassFar: 70000, flowers: 14000, trees: 520, petals: 420, shells: 18, probe: 512, msaa: 4, bloom: true, mirror: true, fine: true };
export const MEDIUM: Quality = { dpr: 1.25, over: 1, pixels: 2.6e6, grassNear: 46000, grassMid: 42000, grassFar: 36000, flowers: 7000, trees: 360, petals: 220, shells: 12, probe: 256, msaa: 2, bloom: true, mirror: true, fine: true };
export const LOW: Quality = { dpr: 1, over: 1, pixels: 1.5e6, grassNear: 16000, grassMid: 16000, grassFar: 14000, flowers: 2500, trees: 200, petals: 90, shells: 6, probe: 128, msaa: 0, bloom: false, mirror: false, fine: false };
/** HIGH, smoother still. Same geometry, so stepping down from it costs nothing. */
export const ULTRA: Quality = { ...HIGH, over: 1.5, pixels: 8.4e6 };

const TIERS = [ULTRA, HIGH, MEDIUM, LOW];
/** Phones and small machines get smaller models and textures. */
export const SMALL = matchMedia("(pointer: coarse)").matches || (navigator.hardwareConcurrency || 4) <= 4;
/** A first guess. The title picture is timed under the loading cover, and the frame rate watched after that: both only step down. */
export const initialQuality = (): Quality => {
  const asked = import.meta.env.DEV && new URLSearchParams(location.search).get("tier");
  if (asked) return TIERS[+asked];
  return SMALL ? LOW : navigator.hardwareConcurrency >= 8 ? ULTRA : MEDIUM;
};
export const lower = (q: Quality, by = 1): Quality => TIERS[Math.min(TIERS.length - 1, TIERS.indexOf(q) + by)];
/** Pixels drawn per CSS pixel. `k` is how far a busy machine had to give way. */
export const density = (q: Quality, k: number) => k * Math.min(q.dpr, Math.max(devicePixelRatio, q.over), Math.sqrt(q.pixels / (innerWidth * innerHeight)));
