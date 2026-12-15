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
  /** extra angle for big things, in radians */
  wide?: number;
};
export const START: P3 = [0.9, 1.64, 2.7];
export const GLASS = -3.5;
/** Glass lets you see a thing, not use it: both stand on the same side of the front, or it is the door itself. */
export const sameSide = (id: string, p: Point, z: number) => id === "door" || p.at[2] < GLASS === z < GLASS;
export const POINTS = {
  chatify: { label: "Answer the phone", at: [-3.62, 0.86, -2.36], eye: [-3.5, 1.03, -2.03], ev: 1.75, reach: 2.7 },
  plashoe: { label: "Look at the sneaker", at: [3.92, 1.16, -0.92], eye: [3.2, 1.42, -0.74], ev: 1.15, reach: 2.7 },
  clutch: { label: "Hit the buzzer", at: [2.42, 0.46, -2.3], eye: [1.92, 1.05, -1.62], reach: 2.7 },
  linkedin: { label: "Open the laptop", at: [-2.05, 0.87, -2.36], eye: [-1.96, 1.12, -1.75], ev: 1.6, reach: 2.7 },
  about: { label: "Read the notebook", at: [-2.36, 0.78, -2.18], eye: [-2.36, 1.24, -1.86], ev: 2.5, reach: 2.7 },
  experience: { label: "Look at the frames", at: [-4.46, 1.49, -0.18], eye: [-2.5, 1.52, -0.18], ev: 1.5, reach: 3.2, wide: 0.16 },
  cv: { label: "Pick up the CV", at: [2.18, 0.38, -2.335], eye: [1.72, 1.24, -1.62], reach: 2.7 },
  contact: { label: "Use the intercom", at: [0.36, 1.48, 3.47], eye: [0.36, 1.5, 2.84], ev: 1.6, reach: 2.7 },
  lamp: { label: "Pull the lamp", at: [-3.76, 1.44, -2.35], reach: 2.7 },
  door: { label: "Slide the door", at: [1.3, 1.15, -3.48], reach: 3.2, wide: 0.16 },
  record: { label: "Play the record", at: [-4.22, 0.84, -0.38], reach: 2.7 },
  ukulele: { label: "Strum the ukulele", at: [2.55, 1.46, 3.4], reach: 2.7, wide: 0.1 },
  chime: { label: "Ring the chimes", at: [3.6, 2.5, -4.75], reach: 3.2, wide: 0.12 },
  pool: { label: "Touch the water", at: [3.1, -0.05, -5.9], reach: 2.9, wide: 0.2 },
  plane: { label: "Throw the paper plane", at: [-3.9, 0.8, -6.0], reach: 2.7 },
  scope: { label: "Look through the telescope", at: [-2.45, 1.02, -7.0], reach: 2.9 },
  fire: { label: "Light the fire", at: [-5.0, -0.25, -12.4], reach: 3.4, wide: 0.2 },
  tree: { label: "Shake the tree", at: [-9.0, 1.3, -30.0], reach: 3.2, wide: 0.3 },
} satisfies Record<string, Point>;
