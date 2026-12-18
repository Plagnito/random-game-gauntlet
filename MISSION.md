# The Random Game Gauntlet — Mission Brief

## 1. Your mission

Create one original, complete, genuinely fun video game from a blank slate.

You have broad creative freedom: choose the genre, premise, setting, mechanics, visual identity, sound direction, progression, and implementation. Surprise us. The game should feel like a deliberate creative work, not an assembly of familiar UI components.

The repository is intentionally empty of game code. Treat this as a greenfield project.

## 2. Creative ambition

Invent a concept with a clear identity and a reason to exist. Avoid obvious clones and shallow genre templates. In particular, do not default to a generic clicker, endless runner, basic platformer, menu-driven idle game, or superficial roguelike unless you have a genuinely distinctive mechanical twist that transforms the experience.

Aim for at least one memorable idea:
- a mechanic that creates interesting decisions;
- an unusual relationship between the player and the game world;
- an expressive interaction model;
- a surprising but coherent progression system;
- or a strong atmosphere that supports the mechanics.

Do not confuse complexity with quality. A small, exceptionally coherent game is better than a huge collection of unfinished systems.

## 3. Gameplay requirements

The result must be a real game, not a static mock-up.

It should include, where appropriate to the concept:
- a clear onboarding or discoverable introduction;
- an understandable objective and feedback;
- a repeatable gameplay loop;
- meaningful choices with consequences;
- challenge, tension, mastery, or another compelling source of engagement;
- progression, variation, or replayability;
- a satisfying ending, session conclusion, or deliberate endless structure;
- useful pause, restart, and settings behavior where relevant.

The player should understand what they can do, why it matters, and whether their actions succeeded. Avoid fake buttons and decorative mechanics that have no effect.

## 4. Art direction and presentation

Create a consistent visual language that belongs to this game.

Avoid the usual generated-app look:
- generic dashboard/card layouts;
- excessive gradients, glows, and glassmorphism;
- emoji used as a substitute for designed icons or art;
- arbitrary decorative panels;
- default typography and spacing with no visual hierarchy;
- placeholder art left in the final build.

Use composition, typography, motion, color, sound, and feedback intentionally. Art can be minimalist, but it must look deliberate. Every visual element should support readability, atmosphere, or interaction.

Audio is optional if it does not serve the experience, but if included it must have working controls and must not be intrusive.

## 5. Technical ownership

Choose the engine, language, libraries, and build setup yourself after inspecting the environment and comparing practical options.

Prioritize:
- reliable local setup;
- a short path from clone to playable game;
- maintainable structure;
- responsive input and rendering;
- sensible performance;
- accessible controls and readable text;
- no unnecessary services, credentials, or external accounts.

Do not overengineer. Do not introduce a backend unless the concept truly requires one. The game should work locally and should not depend on unavailable paid APIs.

## 6. Work plan — do not skip phases

### Phase A — Reconnaissance and concept
- Inspect repository contents, git state, and available runtime/tooling.
- Identify constraints and choose a suitable implementation stack.
- Write a short design note: premise, player fantasy, core loop, differentiator, visual direction, and technical rationale.
- Define a realistic scope that can be completed and polished.

### Phase B — Playable core
- Implement the central mechanic first.
- Make the game playable as early as possible.
- Ensure input, state transitions, feedback, failure/success conditions, and restart behavior work.

### Phase C — Complete experience
- Add the content, variations, progression, onboarding, and ending/session structure needed to make the concept feel complete.
- Replace temporary assets and placeholder UI.
- Add sound and animation only where they improve the experience.

### Phase D — Quality and polish
- Review the game as a demanding player, not as its author.
- Identify the three weakest aspects.
- Improve them rather than merely describing them.
- Polish responsiveness, pacing, clarity, visual hierarchy, transitions, and edge cases.
- Remove dead controls, debug leftovers, broken states, and unnecessary complexity.

### Phase E — Verification
- Run formatting, linting, type checks, unit tests, and build checks when available.
- Launch the actual game.
- Exercise the main gameplay loop from a fresh start through a meaningful outcome.
- Test restart, pause/settings, resizing, and input edge cases where applicable.
- Fix issues and rerun relevant tests.
- Verify setup instructions from a clean checkout if practical.

## 7. Time and effort discipline

The expected work session is substantial (approximately one hour), not a five-minute prototype.

Use the available time intelligently:
- Do not wait idly or pad the work with unnecessary documentation.
- Do not stop merely because the first version runs.
- If the core game is completed early, conduct a critical playtest, identify weaknesses, add meaningful depth, and polish.
- Prefer several real build–play–critique–improve cycles over one large untested implementation.
- If the environment imposes a hard limit, prioritize a complete polished vertical slice and disclose the constraint.

## 8. Quality gates

Score each dimension from 1 to 10 at the end of each major phase:

| Dimension | What a high score means |
|---|---|
| Fun | The core loop is engaging and makes the player want another attempt |
| Originality | The concept and mechanics have a recognizable identity |
| Game design | Choices, challenge, feedback, and progression work together |
| Visual direction | The presentation is coherent, distinctive, and polished |
| Usability | Controls and goals are understandable; the game feels responsive |
| Completeness | The experience has no critical missing pieces or fake interactions |
| Technical quality | The project runs reliably and is reasonably maintainable |
| Replay value | There is a meaningful reason to continue or play again |

Any score below 7 requires a concrete improvement attempt before completion. Do not inflate scores to avoid work. Explain scores briefly and support technical claims with actual checks.

## 9. Git and repository discipline

- Work on a dedicated branch named `helium/game-build` (or a similarly clear branch if that name is unavailable).
- Inspect the current branch and working tree before making changes.
- Commit meaningful milestones; avoid one giant opaque commit.
- Keep secrets, credentials, local caches, generated build output, and machine-specific files out of git.
- Do not force-push or rewrite history.
- Do not modify repository settings, visibility, collaborators, or secrets.
- Leave the default branch in a clean, understandable state. Prefer a pull request when the platform supports it and the result is ready.

## 10. Required deliverables

At completion, provide:

1. **Game identity:** title, one-sentence pitch, genre, and distinctive mechanic.
2. **How to play:** controls, objective, and core loop.
3. **How to run:** exact prerequisites and commands from a fresh clone.
4. **What is included:** major systems, content, progression, and presentation.
5. **Verification:** commands actually run and their real outcomes; describe manual playtesting performed.
6. **Git handoff:** branch name and commit identifiers.
7. **Limitations:** known bugs, incomplete features, and platform constraints.
8. **Self-assessment:** all eight quality scores with concise justification.
9. **Next improvements:** only the most valuable remaining work, not a generic wishlist.

## 11. Definition of done

The mission is complete only when:
- the game can be launched using documented instructions;
- a player can understand and complete or meaningfully repeat the intended experience;
- the central mechanic works in practice;
- the presentation is coherent and no longer feels like a rough template;
- important automated checks have been run;
- actual gameplay has been exercised;
- critical defects discovered during testing have been addressed or disclosed;
- the repository contains the complete source and required assets;
- the final handoff is honest and reproducible.

**Do not optimize for the appearance of progress. Optimize for the quality of the game.**
