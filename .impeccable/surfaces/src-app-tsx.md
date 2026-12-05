---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: ["index.html"]
---

# Surface Brief — Wild Pet Sanctuary (Main 3D Sanctuary)

- **Scope:** Full-viewport interactive 3D animal sanctuary web app (`index.html`, `src/App.tsx`, `src/components/*`, `src/engine/*`).
- **Visitor Mode:** Experience
- **Audience & Job:** Curious web visitors and animal lovers exploring an open sunlit 3D sanctuary, discovering 18+ roaming animals, and petting them directly with a tactile 3D hand that moves and parts real-time fur.
- **Constraints:** Three.js primary 3D engine (60 FPS smooth), `motion/react` spring UI with `MotionConfig reducedMotion="user"`, keyboard petting (`Space`, `T`, arrows, `Esc`), self-contained procedural geometry/fur/audio, public GitHub repo `Abhiram-MR/wild-pet-sanctuary`.

## Direction contract

THESIS: A living, sunlit botanical sanctuary diorama where 18+ furry creatures roam freely across four micro-biomes and any creature can be drawn into an intimate, tactile hand-petting close-up whose real-time GPU shell fur physically parts, ripples, and springs back beneath every stroke — refusing the cluttered dark-mode sci-fi 3D demo HUD and flat pet-shop card grid.

OWN-WORLD: Sunlit Field Naturalist Herbarium & Conservatory. Warm vellum-linen tactile pills (`#F5EFE4` / `#EFE7D8`) with deep botanical moss ink (`#1F2B21`), warm cedar/terracotta active strokes (`#B95C33`), sun-bleached brass hairlines (`rgba(31,43,33,0.14)`), and nocturnal slate-moon shift (`#17202B` ground / `#E8E4D9` ink) in Moonlight mode. Display type in `Bricolage Grotesque`, body/UI in `Source Sans 3`, specimen coordinates & species tags in `JetBrains Mono`. Circular coat-swatch discs showing live procedural fur textures, brass-ticked proportion sliders, and an archival folded Field Journal drawer.

STORY: On arrival the visitor sees a warm sunlit meadow alive with roaming foxes, cats, bunnies, red pandas, capybaras, alpacas, and more; hovering reveals a creature's name and gentle curiosity; clicking swoops into Pet Mode where an articulated 3D hand follows their pointer across lush directional fur that visibly parts and shimmers while the animal leans in, squints happily, purrs/chirps, and stamps its entry in the Field Journal.

FIRST VIEWPORT: 100vw x 100vh full-bleed Three.js sunlit sanctuary canvas leading immediately with animals already roaming in mid-ground and a warm focal creature nearby. Top-left: whisper-quiet wordmark + biome compass pill; top-right: time-of-day (Sun / Golden Hour / Moon), sound toggle, Field Journal badge, fullscreen; bottom-center: slim contextual dock (in Roam Mode: biome quick-jumps + "Pick a friend to pet" prompt; in Pet Mode: circular fur-coat swatches, body size/chonk/fluff popover, and quick-switch arrows).

FORM: Candidate 5 ("Sunlit Field Herbarium & Conservatory"), raised by Salt-Stiffened Cartography (oblique lighting & biome compass bearings), Mesophotic Deep Dive (synchronized lighting + atmosphere + soundscape + creature mood shift across Sun / Golden Hour / Moonlight), Ikko Tanaka Plane Portrait (zero visual clutter, confident figure-ground restraint), and Provenance Ribbon (continuous Field Journal discovery thread). seed:1d779106415e54ff.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
