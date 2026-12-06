# Wild Pet Sanctuary

An interactive 3D animal sanctuary built with **Three.js**, **React 19**, **TypeScript**, **Tailwind CSS v4**, and **Motion** (`motion/react`). Eighteen distinct furry and feathered species roam freely across four sunlit micro-biomes; click any creature to swoop into Pet Mode and stroke its coat with an articulated 3D hand while GPU multi-layer shell fur visibly parts, combs, ripples, and springs back beneath every stroke.

## Highlights

- **Open Multi-Biome 3D Sanctuary (`WorldBuilder.ts`):** Rolling terrain with micro-detail shading, wind-swaying instanced grass & wildflowers, dappled woodland trees, sandstone ridge boulders, and a depth-graded lily pond with shore foam, caustics, and interactive swim ripples.
- **18 Free-Roaming Species (`species.ts`, `AnimalFactory.ts`, `AnimalAgent.ts`):** Domestic Cat, Shiba Inu, Lop-Eared Rabbit, Highland Sheep, Fluffy Alpaca, Red Fox, Red Panda, Eurasian Badger, Fallow Fawn, Spotted Owl, Snow Leopard, Alpine Mountain Goat, Golden Marmot, Arctic Fox, Capybara, River Otter, Mandarin Duck, and Tanuki — each with procedural articulated anatomy, distinct gaits, idle behaviors, and 4–6 shader-synthesized coat variants.
- **Real-Time GPU Shell Fur & Tactile 3D Hand (`FurShader.ts`, `PettingHand.ts`):** 20-shell interactive fur on the focused animal (4-shell LOD while roaming), undercoat/guard-hair stratification, Kajiya-Kay anisotropic sheen, backlit SSS & translucent ears, a 20-slot stroke-trail ring buffer with elastic spring-back & combing memory, wet-cornea parallax eyes, and a skinned 3D petting hand with warm skin SSS and linen cuff.
- **Creature Realism Pass (`FurShader.ts`, `AnimalFactory.ts`, `AnimalAgent.ts`, `PettingHand.ts`):** silhouette fur fins on the focused animal (faded by N·V), Beer-Lambert strand self-shadowing with multiple-scattering add-back, natural (less saturated) pigment, flow-aligned head fur, imbricated owl/duck plumage with a green-violet iridescent sheen on the mandarin drake, Snell-refracted corneas with iris caustics and almond lid apertures, analytic 2-bone foot-to-terrain IK, and a tapered, creased, mottled petting hand with wrap SSS.
- **Three Synchronized Lighting & Soundscape Moods (`SanctuaryAudio.ts`):** Daylight, Golden Hour, and Moonlight with pre-baked procedural PMREM environment maps, `AgXToneMapping`, and zero-asset Web Audio API synthesis (ambient breeze, birdsong/crickets, fur brushing friction, and 18 species comfort voices including 26 Hz cat purring).
- **Photoreal Environment Pass (`WorldBuilder.ts`, `QualityManager.ts`, `PostPipeline.ts`):** Preetham sky with drifting clouds and a starry moonlit night, Poly Haven CC0 HDRI lighting per mood, exponential height fog with sun in-scattering, 4-layer PBR terrain (height-blended, anti-tiled, triplanar ridges), branching `ez-tree` trees with wind-synced dappled leaf shadows, scanned CC0 rocks/logs/ferns, curved-normal clumped grass with rolling gust fronts, and a planar-reflective pond. GPU-tiered quality (`?tier=0|1|2`, adaptive resolution, `?perf=1` stats); the high tier adds N8AO ambient occlusion, bloom, vignette, pet-mode depth of field and a per-mood `LightProbeGridWebGL` bounce-light bake (its HDR path matches the on-screen fog grade via a CPU inverse of the AgX look). Assets are re-fetchable with `node scripts/fetch-assets.mjs`; credits in `public/assets/CREDITS.md`.
- **Sunlit Field Herbarium UI & Field Journal (`src/components/`):** Motion-driven contextual dock, live procedural coat-swatch discs, Body & Fluff proportion sliders, live favorite-zone feedback, Discovery Toasts, and a searchable Field Journal with keyboard accessibility (`Space`, `T`, `←`/`→`, `J`, `M`, `Esc`).

## Run Locally

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```
