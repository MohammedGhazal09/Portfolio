export type Quality = {
  dpr: number;
  grassNear: number;
  grassMid: number;
  grassFar: number;
  flowers: number;
  trees: number;
  probe: number;
  msaa: number;
  bloom: boolean;
};

export const HIGH: Quality = { dpr: 1.75, grassNear: 90000, grassMid: 80000, grassFar: 70000, flowers: 14000, trees: 520, probe: 512, msaa: 4, bloom: true };
export const MEDIUM: Quality = { dpr: 1.25, grassNear: 46000, grassMid: 42000, grassFar: 36000, flowers: 7000, trees: 360, probe: 256, msaa: 2, bloom: true };
export const LOW: Quality = { dpr: 1, grassNear: 16000, grassMid: 16000, grassFar: 14000, flowers: 2500, trees: 200, probe: 128, msaa: 0, bloom: false };

/** Phones and small machines start low; the frame-rate monitor can only step down from here. */
export const initialQuality = (): Quality => {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const cores = navigator.hardwareConcurrency || 4;
  if (coarse || cores <= 4) return LOW;
  return cores >= 8 ? HIGH : MEDIUM;
};
export const lower = (q: Quality): Quality => (q === HIGH ? MEDIUM : LOW);
