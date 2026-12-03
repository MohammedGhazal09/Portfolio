/** Where things are. Import-free so scripts/verify-walk.mjs can prove every one of them can be reached. */
type P3 = [number, number, number];
export type Point = {
  /** what the reticle hint says */
  label: string;
  /** point the visitor looks at */
  at: P3;
  /** where the camera settles: eye position. Omitted for things you only switch. */
  eye?: P3;
  /** extra exposure for close-ups in shade */
  ev?: number;
  /** how far away it can be used from */
  reach: number;
};
export const START: P3 = [0.9, 1.64, 2.7];
export const POINTS = {
  chatify: { label: "Answer the phone", at: [-3.62, 0.86, -2.36], eye: [-3.5, 1.03, -2.03], ev: 1.75, reach: 2.7 },
  plashoe: { label: "Look at the sneaker", at: [3.92, 1.16, -0.92], eye: [3.2, 1.42, -0.74], ev: 1.15, reach: 2.7 },
  clutch: { label: "Hit the buzzer", at: [2.42, 0.46, -2.3], eye: [1.92, 1.05, -1.62], reach: 2.7 },
  linkedin: { label: "Open the laptop", at: [-2.05, 0.87, -2.36], eye: [-1.96, 1.12, -1.75], ev: 1.6, reach: 2.7 },
  about: { label: "Read the notebook", at: [-2.36, 0.78, -2.18], eye: [-2.36, 1.24, -1.86], ev: 2.5, reach: 2.7 },
  experience: { label: "Look at the frames", at: [-4.46, 1.49, -0.18], eye: [-2.5, 1.52, -0.18], ev: 1.5, reach: 3.2 },
  contact: { label: "Use the intercom", at: [0.36, 1.48, 3.47], eye: [0.36, 1.5, 2.84], ev: 1.6, reach: 2.7 },
  lamp: { label: "Pull the lamp", at: [-3.5, 1.5, -2.5], reach: 2.7 },
  door: { label: "Slide the door", at: [1.3, 1.15, -3.48], reach: 3.2 },
} satisfies Record<string, Point>;
