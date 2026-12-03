import type { Vector3 } from "three";

/** Three hot-air balloons, always somewhere over the valley. */
export const BALLOONS = 3;
export const balloonAt = (i: number, t: number, out: Vector3) => {
  const a = t * 0.006 + i * 2.4;
  const r = [150, 230, 330][i];
  return out.set(
    [-40, 70, -10][i] + Math.sin(a) * [26, 40, 60][i],
    [34, 62, 88][i] + Math.sin(t * 0.05 + i * 2) * [3, 4, 5][i],
    -r + Math.cos(a * 0.8) * 22,
  );
};
