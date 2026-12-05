# Wild Pet Sanctuary — Engineering Plan

A cozy 3D sanctuary to wander and pet 18 plush, procedurally built animals. Everything (terrain, foliage, animals, fur, hand) is generated in code — no model or texture files.

## 1. Stack & layout

Vite 8 · React 19 · TypeScript (strict) · Tailwind v4 (`@tailwindcss/vite`) · three 0.187 · motion · lucide-react. Fonts: Bricolage Grotesque (display), Source Sans 3 (UI), JetBrains Mono (data).

```
src/
  engine/       imperative three.js — React never touches the scene graph
    SanctuaryEngine.ts   renderer, cameras, modes, input, state store (SanctuaryController)
    WorldBuilder.ts      terrain, sky, water, biomes, foliage, particles, moods (SanctuaryWorld)
    AnimalFactory.ts     procedural skinned anatomy + skeleton + hit hulls (buildAnimal)
    AnimalAgent.ts       per-animal AI, steering, gaits, idles, reactions
    FurShader.ts         shell fur material, stroke buffer, coat swatches
    PettingHand.ts       articulated hand + spring physics + bliss sparks
    types.ts             public state/event/controller types (the bridge contract)
  data/species.ts        18-species catalog, coats, biomes
  audio/                 Stage 2 (purr, ambience, chimes driven by onEvent)
  components/            Stage 2 (Motion HUD, journal, coat picker)
  App.tsx                Stage 1 temporary HUD proving the bridge
```

## 2. 60 FPS budget

| Item | Budget / technique |
|---|---|
| Draw calls | **Measured ~102 calls / ~2.1 M triangles per frame** (incl. shadow pass, 1280×800, roam & pet alike). All foliage is `InstancedMesh` (grass ≤22k tufts in 1 call, flowers, ferns, reeds, shrubs, rocks, 4 tree species); non-casting foliage ≈1.07 M tris, fur shells ≈0.6 M (+ same again in the shadow pass). |
| Fur | 1 draw call per animal: `SkinnedMesh` + `InstancedBufferGeometry`, `gl_InstanceID` = shell. **4 shells** LOD for roaming animals, **20 shells** only for the focused one → 17×4 + 20 = 88 shell instances of a low-poly hull. |
| Terrain | One 230×230-segment plane with baked vertex colours (biome blend, path, pond shore); radius ~58 playable, outer hills + per-mood fog fade the horizon into the sky dome. |
| Wind & parting | Vertex-shader only (`project_vertex` replacement); grass, flowers, ferns, reeds lean/squash around up to 24 animals via one `vec4[24]` uniform. |
| Shadows | One 2048 `PCFShadowMap` directional light whose frustum follows the camera focus; only trees, rocks, logs, shrubs, bench and animals cast — grass/flowers only receive. |
| Particles | Pollen (320) / fireflies (220) / bliss sparks — additive `Points`, 1 call each. |
| Pixel ratio | `min(devicePixelRatio, 1.75)`; alpha-to-coverage instead of sorted transparency for fur. |
| Allocation | Reused scratch vectors in per-frame loops, throttled React emits (hover 50 ms, selected 100 ms). |

## 3. Shell fur & stroke trails (`FurShader.ts`)

Material = `MeshStandardMaterial` patched via `onBeforeCompile` (lighting, shadows, fog and skinning stay three's):

- **Shell height** `h = (shell+1)/N`. Vertex pushed in **rest space before skinning**: `p += n·len·h·lift + tip·len·h²`, where `tip` = coat flow (`furFlow`, nose→tail lay) projected to the tangent plane + gravity droop + breeze, so strands curve.
- **Strands**: two jittered cell lattices in rest space; each strand gets a random length (55–100 % of the coat); with `t = h/len`, a fragment survives if its tangent-plane distance to the strand centre `< thickness·(1−t)` (linear taper to a point), with curl/ruffle offset growing with `h`. Antialias width from `fwidth` computed in uniform control flow.
- **Coat**: `furCoat(p, n, part, local, h)` synthesises tabby/patches/spots/rosettes/brindle/wool patterns + features (belly, points, socks, masks, tail rings, ear tips…). Root darkening (AO) `mix(rootShade, 1, h)`.
- **Lighting**: wrap-diffuse + **Kajiya-Kay** dual-lobe specular on the strand tangent (white primary, tinted shifted secondary), faded at grazing angles, plus fur-tinted rim.
- **Stroke ring buffer** (20 × `{pos, dir, radius, strength, age}`, stored in rest space so trails ride the animal):
  - fall-off `w = exp(-d²/r²)·strength`
  - spring-back `s(age) = exp(-2.1·age)·cos(3.6·age)` (≈2 s settle, slight overshoot)
  - **bend**: `tip += 1.7·Σ dirₜ·w·s` (dir projected to the tangent plane — strands comb along the hand)
  - **press**: `lift *= 1 − 0.6·clamp(Σ w·max(s,0))` (fur flattens under the palm)
  - **grain memory** `m = exp(−0.6·age)`: with-grain strokes add *comb* (`lay ×(1+0.9·comb)`, sleeker + shinier), against-grain strokes add *ruffle* (strands lift ×1.4 and scatter randomly) — a visible trail that outlives the ~2 s spring-back.
- `generateCoatSwatchDataUrl(speciesId, coatIndex, 64)` renders the same GLSL on a shared tiny renderer → cached PNG data-URL for UI swatches.

## 4. Petting hand (`PettingHand.ts`)

- Palm + wrist + linen cuff/sleeve, four 3-joint fingers with nails, 3-segment thumb (sheen skin).
- **Raycast** against analytic ellipsoid hulls on bones (smooth normals, zone lookup: head, back, flank, belly, tail), not the shell mesh.
- **Spring tracking**: critically damped spring (k=220) toward the contact point; hover floats 0.28 above a plane near the animal when off-coat.
- **Normal alignment**: basis from surface normal (up) and smoothed stroke direction (forward); wrist tilts with velocity; finger curl/splay respond to pressure and speed; palm sinks slightly on press.
- Strokes injected every 0.35·radius of travel or 0.14 s. Space = keyboard back-stroke along the spine, T = tail stroke.
- Reactions (in `AnimalAgent`): ^_^ squint lids, ears flatten back, back arch / lean into hand, tail wag/curl per species, slower breathing, bliss → bond (befriended at 60), journal discovery.

## 5. Species catalog (`data/species.ts`)

| Biome | Species (pet name) |
|---|---|
| Meadow (S, centre) | Domestic Cat (Miso), Shiba Inu (Kuri), Lop-Eared Rabbit (Clover), Highland Sheep (Bramble), Fluffy Alpaca (Pistachio) |
| Woodland (W) | Red Fox (Ember), Red Panda (Momo), Eurasian Badger (Bramwell), Fallow Fawn (Hazel), Spotted Owl (Juniper) |
| Rocky Ridge (E) | Snow Leopard (Nimbus), Alpine Mountain Goat (Edelweiss), Golden Marmot (Pebble), Arctic Fox (Frost) |
| Pond (N) | Capybara (Yuzu), River Otter (Ripple), Mandarin Duck (Kumquat), Tanuki (Tanu) |

Each row: body/head/tail/ear proportions, quadruped or bird plan, gait (walk/trot/hop/bound/waddle), speed, swim/graze flags, favourite pet zones, fur length/density/curl, 4–6 coats (pattern + 4 colours + features).
AI states: `roaming` (wander targets in home biome, separation, obstacle & water steering, swimmers enter the pond), `resting` (sit/sphinx/fold), `curious` (approach camera/call), `focused` (turns 3/4 to camera, holds still, reacts). Body sliders: size 0.7–1.4, chonk 0.75–1.45 (girth bones + stance), fluff 0.4–1.8 (shell length).

## 6. React ↔ Three bridge

The engine owns a tiny external store with **immutable snapshots**; React reads it with
`useSyncExternalStore(engine.subscribe, engine.getState)`. One-shot moments go through `engine.onEvent`.

```ts
interface SanctuaryState {
  mode: 'roam' | 'pet';
  hoveredAnimal: { id; speciesId; name; biome; screenX; screenY } | null;
  selectedAnimal: { id; speciesId; coatIndex; size; chonk; fluff; bliss /*0..1*/; bond /*0..100*/;
                    isPetting; petZone; strokeIntensity /*0..1*/ } | null;
  activeBiome: 'meadow' | 'woodland' | 'ridge' | 'pond';
  lightingMode: 'daylight' | 'golden' | 'moonlight';
  discovered: Record<speciesId, { firstMetAt; totalStrokes; bond }>;   // persisted: localStorage wps.discovered.v1
}
type SanctuaryEvent = discovered | befriended | strokeStart(zone) | strokeEnd | blissPeak;

interface SanctuaryController {
  subscribe(cb): () => void;  getState(): SanctuaryState;  onEvent(cb): () => void;
  selectAnimal(id); selectSpecies(speciesId); selectNextAnimal(dir: 1 | -1); exitPetMode();
  flyToBiome(biome); setCoatVariant(i); setBodyParams({size?, chonk?, fluff?});
  setLightingMode(mode); triggerKeyboardPet(kind: 'back' | 'tail');
  callNearbyAnimals(); getAnimalsSummary(): AnimalSummary[]; dispose();
}
```

Controls — **Roam**: left-drag orbit, right-drag/WASD pan, wheel/pinch zoom, hover tooltip, click to focus. **Pet**: swoop to a 3/4 view; left-drag pets; right-drag, Shift-drag or two-finger orbits; Esc exits; ←/→ cycle animals. `prefers-reduced-motion` shortens flights and makes mood changes instant.
