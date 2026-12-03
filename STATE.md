# State

## The Room (`/room`)
First-person, walkable studio overlooking a meadow. React Three Fiber; all light is baked in Blender (Cycles).

- Runtime: `src/pages/Room.tsx` + `src/room/*`. Text and links: `src/lib/content.ts` (shared with the home page).
- Assets: `public/room` (21 MB). Never edit by hand; they come out of the art pipeline.
- Where things are and what can be used: `src/room/spot-points.ts`. Walls and furniture you bump into: `BOXES` in `src/room/world.ts`.

### Rebuild the art (Windows, bpy 5.2.5 in `.cache/bl`)
1. `.cache/bl/Scripts/python.exe art/build_room.py`
2. `SPP=2048 RES=2048 .cache/bl/Scripts/python.exe art/bake.py` (20 min on an RTX 4070)
3. `.cache/bl/Scripts/python.exe art/pack.py`

Source models and textures live in `.cache/src` (not committed): Poly Haven CC0, sneaker from Shopify (CC BY 4.0, credited on the page).

### Checks
- `node scripts/verify-walk.mjs`: exhaustive proof over the real `blocked()`; run after touching `BOXES` or `POINTS`.
- `npx eslint src/room src/pages/Room.tsx src/App.tsx scripts`
- `npm run build`

### Good to know
- Axes: Blender (x, y, z) → three (x, z, −y).
- No material may use `transmission`: its extra pass breaks the reflection probe's cube capture (`baked.ts` zeroes it).
- The probe hides fireflies and lit grass through `U.uSkyMax`, or they stain the floor.
- `?capture` (dev only) stops the frame loop so a script can step it.

## Open
- `/room` opens directly on Vercel through `vercel.json`, but is not linked from the home page.
- `NavLink.tsx` type error (TS1484) predates this work.
- Demo video: `.cache/room-tour.mp4` (gitignored).
