import { PROJECTS, type Project } from "../lib/content";
import { POINTS, type Point } from "./spot-points";

export type SpotId = keyof typeof POINTS;
export type Spot = Point & { id: SpotId; project?: Project };

const TITLES: Partial<Record<SpotId, string>> = { chatify: "Chatify", plashoe: "PLASHOE", clutch: "Clutch", linkedin: "LinkedIn Apply Assistant" };
export const SPOTS: Spot[] = (Object.keys(POINTS) as SpotId[]).map((id) => ({ ...POINTS[id], id, project: PROJECTS.find((p) => p.title === TITLES[id]) }));
export const spot = (id: SpotId) => SPOTS.find((s) => s.id === id)!;

export const NAV: { id: SpotId; text: string }[] = [
  { id: "chatify", text: "Chatify" },
  { id: "plashoe", text: "PLASHOE" },
  { id: "clutch", text: "Clutch" },
  { id: "linkedin", text: "LinkedIn Assistant" },
  { id: "about", text: "About" },
  { id: "experience", text: "Experience" },
  { id: "cv", text: "CV" },
  { id: "contact", text: "Contact" },
];
