export type Quality = {
  /** most pixels per CSS pixel */
  dpr: number;
  /** fewest: above 1 the picture is drawn larger than the screen and scaled down */
  over: number;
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
};

export const HIGH: Quality = { dpr: 1.75, over: 1, grassNear: 90000, grassMid: 80000, grassFar: 70000, flowers: 14000, trees: 520, petals: 420, shells: 18, probe: 512, msaa: 4, bloom: true };
export const MEDIUM: Quality = { dpr: 1.25, over: 1, grassNear: 46000, grassMid: 42000, grassFar: 36000, flowers: 7000, trees: 360, petals: 220, shells: 12, probe: 256, msaa: 2, bloom: true };
export const LOW: Quality = { dpr: 1, over: 1, grassNear: 16000, grassMid: 16000, grassFar: 14000, flowers: 2500, trees: 200, petals: 90, shells: 6, probe: 128, msaa: 0, bloom: false };
/** HIGH, smoother still. Same geometry, so stepping down from it costs nothing. */
export const ULTRA: Quality = { ...HIGH, over: 1.5 };

/** Phones and small machines start low; the frame-rate monitor can only step down from here. */
export const initialQuality = (): Quality => {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const cores = navigator.hardwareConcurrency || 4;
  if (coarse || cores <= 4) return LOW;
  return cores >= 12 ? ULTRA : cores >= 8 ? HIGH : MEDIUM;
};
export const lower = (q: Quality): Quality => (q === ULTRA ? HIGH : q === HIGH ? MEDIUM : LOW);
