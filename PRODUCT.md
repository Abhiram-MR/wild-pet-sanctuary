# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: Three.js (main 3D WebGL engine with custom GLSL multi-layer shell fur & flow-map shaders), React 19 + TypeScript + Vite, Motion (`motion/react`) for spring-driven HUD/drawer motion graphics, Tailwind CSS v4, procedural Web Audio API soundscapes, and GitHub (`Abhiram-MR/wild-pet-sanctuary`).

## Users

Curious web visitors, animal lovers, and creative-web enthusiasts looking for a calm, joyful, tactile 3D playground in their browser where they can wander an open sanctuary, discover diverse animals, and physically pet them.

## Product Purpose

Deliver a playful, hyper-tactile interactive 3D animal sanctuary where a vast library of 18+ distinct animals roam freely across multiple sunlit biomes, and any animal can be focused and petted directly with an interactive 3D hand whose strokes visibly ripple, part, and displace real-time fur strands while eliciting lifelike physical and vocal responses.

## Positioning

Combines the open-world delight of a living multi-biome 3D animal sanctuary with the intimate, hyper-tactile hand-and-fur petting sensation popularized by single-subject petting toys (`pet-the-cat.pages.dev`), scaled across 18+ roaming 3D species with real-time GPU fur physics, breed/coat variants, body proportion controls, dynamic daylight/golden-hour/moonlight lighting, and a Species Field Journal.

## Operating Context

Full-viewport interactive WebGL canvas on desktop and touch devices. Visitors explore freely via smooth camera roam/orbit or biome quick-jumps, click or tap any roaming creature to swoop into Pet Mode with a 3D hand tracking pointer/touch/keyboard strokes across its coat, customize coat/size/fluffiness, toggle procedural comfort audio and time-of-day lighting, and log discoveries in the Field Journal.

## Capabilities and Constraints

- Main 3D engine: Three.js (`three`) optimized for smooth 60 FPS across 18+ simultaneously roaming animals using LOD fur shells (lightweight shells while roaming, rich 16-24 layer directional GPU shell fur with dynamic stroke-trail displacement on the focused animal).
- Reference petting feel: `https://pet-the-cat.pages.dev/` — smooth tracking hand resting on the animal's coat, visible directional fur displacement & elastic spring-back, coat/breed swatches, body size/chonk sliders, moonlight/daylight lighting toggle, toggleable purr/comfort audio, fullscreen mode, and keyboard accessibility (Space / T petting shortcuts).
- Self-contained procedural 3D assets & shaders (no fragile third-party model URLs that break offline).
- Motion graphics elevated with `motion/react` (`MotionConfig reducedMotion="user"`).
- Maintained in GitHub repository `https://github.com/Abhiram-MR/wild-pet-sanctuary`.

## Brand Commitments

- Name: Wild Pet Sanctuary (open to world-specific evocative display title during visual direction).
- Binding interaction reference: `https://pet-the-cat.pages.dev/` for the tactile petting craft bar (hand tracking, fur parting/ripple, coat swatches, size/chonk sliders, moonlight toggle, purr sound, keyboard petting).

## Evidence on Hand

- Reference interaction study captured from `https://pet-the-cat.pages.dev/` via `agent-browser`.
- All 3D animals, fur textures, biomes, and comfort audio are authored procedurally in-repo.

## Product Principles

- The living 3D sanctuary leads immediately on first viewport; chrome recedes until invited.
- Every stroke must feel physically felt: immediate fur parting/sheen shift, responsive 3D hand contact, subtle body lean/ear/tail reaction, and warm optional audio.
- Performance enables wonder: keep 18+ roaming species fluid on standard laptops through instancing, geometry reuse, and smart fur LOD.
- Discovery rewards curiosity: each species has distinct anatomy, biome preference, gait, coat variants, and Field Journal notes unlocked by petting.

## Accessibility & Inclusion

- Respect `prefers-reduced-motion` for all UI transitions and camera swoops.
- Support keyboard-driven petting (`Space` for back stroke, `T` for head/tail stroke, arrow keys / Tab to cycle animals, `Escape` to return to roam view) alongside mouse and touch.
- Audio starts muted or gently opt-in with a clear toggle.
