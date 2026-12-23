# UMBRA — 3D Solar Observatory & Infinite Architect

A standalone, **true 3D (Three.js / WebGL)** sun-and-shadow puzzle-action game where rotating the sun sculpts shadow bridges across stone courtyards, freezes solar sentinels in shade, energizes Sun/Shade pressure plates to retract brass gates, and darkens or redirects mirror beams.

Zero backend, zero network calls, zero persistent storage (`localStorage`/`IndexedDB`/`cookies`) — 100% standalone in-memory execution.

## Features

- **True 3D Observatory (Three.js)**:
  - Procedural travertine, fluted limestone, and brushed brass PBR textures with `RoomEnvironment` metallic reflections and dynamic daylight tinting.
  - Analytical ground-shadow decals clipped to the courtyard slab so visual shadows agree 1:1 with gameplay hitboxes on both hardware GPUs and software WebGL.
  - Diegetic 3D feedback: travelling conduit pulses on active plates, floating beacons above rotatable mirrors, dash afterimage ghosts, plinth sliding dust puffs, subtle volumetric sunbeam shafts, and automatic tall-pillar occlusion fade in 3D Oblique view.
  - Toggleable camera perspective: **3D Oblique** diorama view and **Top-Down** tactical view (`V` / `C`), plus right-drag subtle yaw orbit (double-click or HUD button to re-center).
- **9 Handcrafted Courtyards** (Stages I–VI preserved + Stages VII, VIII & IX):
  - **Sun & Shade Pressure Plates** wired via inlaid floor conduits to **retractable brass gate barriers**, including dual-condition gates requiring both plates simultaneously.
  - **Chained Mirror Relays & Rotatable Brass Mirrors** (press `F` near a mirror, click rotatable 3D mirrors directly, or remote `Enter` for P2 in Coop).
  - **Variable-height architecture** (tall obelisks vs. low parapet walls), movable bronze plinths, solar sentinels, **Undo Last Turn/Move** (`Backspace` / `U` / HUD button), and **Sun Turn Budget** on Stages VIII–IX & Obsidian procedural courts.
- **2-Player Local Mode** (same device, zero network):
  - **2P Coop**: P1 explores (`ZQSD`/`WASD`, `Space` dash, `F` mirror) while P2 steers the sun (`←`/`→`, `J`/`L`, drag 3D sundial ring, scroll wheel) and flips rotatable mirrors remotely (`Enter` or direct click).
  - **2P Duel**: P1 escapes with chimes through the Eclipse Gate and can activate **Shade Cloak** (`Shift` / `F` away from mirrors) to shield against sunlight and Solar Flares; P2 hunts with the sun and **Solar Flare** (`Enter`/`U`, `1.8×` heat intensity). Selectable **Best-of-3 / Best-of-5** match format tracked in memory.
  - **Web Gamepad API** support (pad 0 → P1, pad 1 → P2).
- **Infinite Architect (Procedural Mode)**:
  - Deterministic PRNG seeding (`Dusk`, `Eclipse`, `Obsidian`) including the **`equinox_vault`** plate/barrier archetype. Seeds start with the generator version (`U2-…`); a seed from another version is refused instead of silently giving another courtyard.
  - **Courtyard of the day**: same seed and same difficulty for everyone, changes at midnight in Paris.
  - Turning the sun is always necessary: `src/game/architect/turns.ts` proves that the gate stays shut below 20° (Dusk), 50° (Eclipse) and 80° (Obsidian), whatever the player does. Generation runs in a Web Worker.
  - Real A* state-space solver and independent replay verifier covering shadows, mirrors, sentinels, movable plinths, plates, and retractable barriers.
  - Optional step-by-step **Witness Ghost** preview in Pause / bottom dock.
- **Procedural Web Audio**: Clockwork dial ticks, metallic chimes, mirror pivot tones, barrier toggles, Solar Flare burst, and thermal warning cues.

## Languages

English and French. The browser's language is used first, and the menu has a switch. Every text lives in `src/i18n.ts`; `npm run test:texts` fails if one is missing. Keys are read by position, so the labels shown follow the letters engraved on the player's keyboard (`src/keyboard.ts`).

## Controls

### Solo (`Standard`, `Solar Tide`, `Infinite Architect`)
- **Move**: `ZQSD` / `WASD` / `Arrow Keys` (or Gamepad 0 stick)
- **Dash**: `Space` or `Shift` (or Gamepad `A`)
- **Rotate Sun**: `Q` / `E`, `Z` / `X`, drag the 3D brass sundial ring, or mouse wheel
- **Rotate Mirror**: `F` near a mirror, or click a rotatable 3D mirror directly
- **Undo Last Turn / Move**: `Backspace` / `U` or HUD Undo button
- **Camera**: `V` / `C` (3D / Top-Down), right-drag to orbit yaw, double-click to re-center
- **Restart / Pause / Mute**: `R` / `Esc` or `P` / `M`

### 2-Player Local (`2P Coop` / `2P Duel`)
- **Player 1 (Runner)**: `ZQSD` / `WASD` to move, `Space` to dash, `F` to rotate a nearby mirror, `Shift` for **Shade Cloak** (Duel) — Gamepad 0 supported
- **Player 2 (Sun Keeper)**: `←` / `→` or `J` / `L` (or drag 3D sundial ring / scroll wheel) to rotate the sun; `Enter` / `U` (or direct click in Coop) to rotate a mirror (**Coop**) or trigger **Solar Flare** (**Duel**) — Gamepad 1 supported

## Development & Verification

```bash
npm install
npm run dev              # Launches Vite dev server on port 3000
npm run lint             # TypeScript strict type check (tsc --noEmit)
npm run build            # Production Vite bundle
npm test                 # All the checks below
npm run test:texts       # Every text exists in both languages, nothing hard-coded
npm run test:geometry    # Analytical shadow, mirror relay, plate/barrier & 9-stage checks
npm run test:sim         # Fixed-step simulation: same game at 30/60/165 fps, exact replay, input validation
npm run test:quality     # Automatic graphics level: goes down when slow, ignores hiccups and capped screens
npm run test:ghost       # The ghost follows a recorded run step for step
npm run test:editor      # Links round-trip, hostile links are refused, verdicts on known courtyards
npm run test:architect   # Determinism, daily seed, solver, plate/barrier & 600-seed stress benchmark
```

### Simulation

The game logic lives in `src/game/sim.ts` and advances by fixed steps of 1/120 s, without Three.js, sound or a clock. `src/game/clock.ts` feeds it with time-stamped inputs, so the same inputs give the same game at any frame rate, and the renderer interpolates between two steps. A recording (`Recording`) is the list of inputs; `replay()` plays it back exactly, in a browser or under Node. Nothing in that path uses `Math.sin`, `Math.atan2` or `Math.hypot`, whose last bit depends on the browser: use `src/game/detmath.ts`.

### Rendering

`src/game/renderer3d.ts` draws the state given by the engine; `src/game/renderFx.ts` holds the beams, the contact shadows, the anti-aliased scene pass and the quality governor. The shadows on the floor are the game's own polygons, drawn once per pixel with a stencil: the floor does not receive the shadow map, so what looks shaded is shaded. The crisp edge of a beam is the limit of its danger zone. Graphics have three settings (automatic, high, light) in the pause menu.

`vite build --mode banc` exposes the engine as `window.__umbra` for measurements; the normal build does not.

### Hosted version

`node tools/deployer.mjs --atlas <Atlas checkout>` builds the version served at plagnito.com/umbra, with a daily ranking. The browser sends the inputs of the run, never a time; the server replays them with `src/game/sim.ts` (bundled from `src/server/worker.ts`) and keeps the time it finds. The ranking lives in `src/hosted/` and is compiled out of the standalone build, which makes no network request and stores nothing.

### Ghost

`src/game/ghost.ts` replays an earlier run next to the current one, in its own simulation: it casts no shadow and touches nothing. Standalone, it is your best run of the visit; hosted, the leader of the day or any ranked player, offered only once you have finished the courtyard yourself. It turned its own sun, so it may walk where your sun shines.

### Editor and shared courtyards

`src/editor/`: `EditorView.tsx` (plan with live shadows, mouse, touch and keyboard), `format.ts` (the draft, its conversion to a playable level, and the link format), `verify.ts` (what can be proved or shown about a courtyard, run in a worker stopped after 30 seconds).

A link (`#cour=...`) holds the whole courtyard: version, title, sun, turns, start, gate and one row of integers per element. It is untrusted input: `decodeDraft` rejects the whole link if any size, count, type or bound is off, before anything is built. Change the format only with a new version number.
