# UMBRA

An original architectural sun-and-shadow puzzle-action game built for the Random Game Gauntlet.

## Premise

Cross sun-drenched limestone observatories inside the shelter of moving shadows. Turn a giant antique brass sundial to swing every cast shadow across open plazas, **freeze solar-powered sentinels solid in the shade**, **push movable bronze plinths** to forge custom shadow corridors, and **shade brass mirrors** to extinguish concentrated sunbeams.

## Controls

| Action | Input |
|---|---|
| Move | `WASD` or `Arrow Keys` (touch directional pad on mobile) |
| Rotate Sun | `Q` / `E`, `Z` / `X`, mouse wheel, on-screen dial buttons, or **drag the brass Sun emblem** |
| Dash | `Space` or `Shift` (faster cooldown while shaded; dampens solar heat mid-dash) |
| Restart Stage | `R` |
| Pause / Settings | `Esc` or `P` |
| Mute Audio | `M` |

## What Is Included

- **Exact Parallel-Ray Shadow Engine**: Unified offscreen shadow compositing (no double-darkening overlaps) paired with exact analytical ray-to-sun hit detection so visuals and gameplay match 1:1.
- **6 Handcrafted Courtyards**:
  1. *First Meridian* — Learn shadow cover, dashing, and sundial control.
  2. *The Long Shadow* — Swing cast shadows to bridge open stone plazas.
  3. *Frozen Watch* — Shade patrolling Helios Sentinels to halt them solid.
  4. *The Sliding Plinth* — Push movable bronze blocks to sculpt custom shadows.
  5. *Mirror Court* — Extinguish reflected solar beams by shading collectors or blocking rays.
  6. *The Grand Orrery* — Full synthesis finale combining all mechanics.
- **Two Modes**: *Standard* (rotate freely) and *Solar Tide* (sun drifts continuously clockwise).
- **Mastery & Persistence**: Tracks best times, earned crowns (Cleared, Star Motes, Under Par), sun rotations, and audio/motion preferences in `localStorage`.
- **Procedural Audio**: Web Audio synthesizer for dial ratchets, pentatonic chimes, stone footsteps, dash bursts, sentinel freeze/wake cues, and bronze door chords.

## Requirements & Running Locally

- Node.js 20+ (verified on Node.js 22)
- npm

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (default port `3000`).

### Verification Commands

```bash
npm run lint           # TypeScript strict check
npm run test:geometry  # Shadow math, mirror raycasting, and all 6 level validations
npm run build          # Production Vite build
```

## Notes

- Built with React 19, TypeScript, Tailwind CSS v4, Lucide icons, and native HTML5 Canvas + Web Audio API.
- Zero external backend, API keys, or remote assets required.
