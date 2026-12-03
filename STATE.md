# State

## The Room (`/`, the home page)
The classic scrolling site is at `/work`; browsers without WebGL 2, or where the room fails to load, are sent there.

First-person, walkable studio overlooking a meadow. React Three Fiber; all light is baked in Blender (Cycles).

- Runtime: `src/pages/Room.tsx` + `src/room/*`. Text and links: `src/lib/content.ts` (shared with the home page).
- Way in: the title shows the house at night; "Step inside" flies in for 11.5 s while the sun comes up (any key or tap skips it).
- 18 things to use. Finding all of them sets off fireworks (`Fireworks` in `Life.tsx`). The nav opens the eight panels.
- CV: a clipboard on the coffee table (`src/room/Resume.tsx`). Opening it lifts it into the hands; drag moves, wheel or pinch zooms. The PDF is `src/assets/Mohammed_Ghazal_Full_Stack_Engineer_Resume.pdf` (13 Nov 2026 version), linked from the panel and from `CHANNELS`. After replacing it run `powershell art/cv.ps1`, which prints page 1 onto the sheet. Titles, roles and skills on the site follow that CV; it also lists Sumaty, which the owner chose to leave off the site.
- Alive: laptop, monitor, phone and intercom screens (`laptop.ts`, `screens.ts`, `keyboard.ts`, `canvas.ts`; they show this visitor's own actions from `visitor.ts`), jacaranda (`Tree.tsx`), koi, fire, balloons, butterflies, paper plane, clock, record, telescope (`Life.tsx`, `Atmosphere.tsx`).
- Walking: 1.7 steps a second, Shift hurries.
- Sound: `src/room/sound.ts` plays `src/room/assets/sound` (3 MB, loaded after "Step inside"). M or the speaker button mutes; remembered in `localStorage["room-sound"]`. It listens to the store, so every way of opening something makes its sound.
- Assets: `src/room/assets` (23 MB), reached through `file()` in `files.ts`, which gives content-hashed URLs: `server.js` caches everything for a year. Never edit by hand; they come out of the art pipeline. `vite-imagetools` must keep skipping this folder or it re-encodes the baked light.
- Where things are and what can be used: `src/room/spot-points.ts`. Walls and furniture you bump into: `BOXES` in `src/room/world.ts`.

### Rebuild the art (Windows, bpy 5.2.5 in `.cache/bl`)
1. `.cache/bl/Scripts/python.exe art/build_room.py`
2. `SPP=2048 RES=2048 .cache/bl/Scripts/python.exe art/bake.py` (20 min on an RTX 4070)
3. `.cache/bl/Scripts/python.exe art/pack.py`

The jacaranda's crown alone: `art/trees.py bloom`.

Sounds: `.cache/bl/Scripts/python.exe art/sounds.py` (2 min, numpy + ffmpeg). All synthesised, so no licence to credit. ElevenLabs was the plan but its free quota (10,000) and Mirelo's (4 credits) ran out; to use recorded sounds instead, replace the mp3 with the same name (loops: whole seconds plus 0.2 s of overlap at each end; steps: 5 takes, 0.6 s apart).

Source models and textures live in `.cache/src` (not committed): Poly Haven CC0, sneaker from Shopify (CC BY 4.0, credited on the page).

### Checks
- `node scripts/verify-walk.mjs`: exhaustive proof over the real `blocked()`; run after touching `BOXES` or `POINTS`.
- `npx eslint src/room src/pages/Room.tsx src/App.tsx scripts`
- `npm run build`

### Good to know
- Axes: Blender (x, y, z) → three (x, z, −y).
- No material may use `transmission`: its extra pass breaks the reflection probe's cube capture (`baked.ts` zeroes it).
- The probe hides fireflies and lit grass through `U.uSkyMax`, or they stain the floor.
- The ground is cut away under `footprint()` in `world.ts` only. Cut more and black shows beside the house. The baked ground light stops at z = -2; behind that `groundLight` casts the house shadow itself.
- Camera: look follows the mouse 1:1. Any smoothing, or turning the view while the visitor has the mouse, feels like it moves by itself.
- `?capture` (dev only) stops the frame loop so a script can step it.

### Keeping it smooth
- `Compile` in `Room.tsx` links every shader on the driver's threads before the first frame, into the same kind of target the composer uses. The probe sets a black `scene.environment` first, or every room material compiles twice. Page freeze while loading: 8 s before, 1.4 s now.
- The pool's shader defines `MIRROR` to leave the moon's craters and fine Milky Way out of its sky: 4 s of compile became 1.6 s.
- While the picture is black (`warming()`) hidden things are drawn once, so nothing compiles or uploads mid-walk. The two heaviest panels are pre-painted under the loading cover for the same reason.
- Screen canvases are opaque and software-drawn (`canvas.ts`); GPU canvases cost 10 to 18 ms per upload. Only screens in view redraw.
- Panel images are webp: the two SVGs stalled the page 300 to 470 ms.
- Loaded models are shared and outlive a visit: clone before changing (`model.clone(true)`), or leaving and returning breaks them.
- In shaders guard `pow()` against negative bases: one NaN pixel spreads through bloom into black patches.
- Measured on an RTX 4070 at 1600x900: 130 to 165 fps, p95 under 15 ms.

## Open
- Live site: https://mghazal.dev (Heroku, `server.js`). Pushing `master` deploys it, plus a Vercel copy that uses `vercel.json`.
- `NavLink.tsx` type error (TS1484) predates this work.
- Demo video: `.cache/room-tour.mp4` shows the first version; `record.mjs` with `driver.js` and `story.js` films the current one (gitignored). Browser test tools are in `.cache/*.mjs` too: `hitch`, `load`, `snd3`, `remount`, `fall`, `live`, `mob`.
