# Rendering Pipeline, Lighting, GI & Post-Processing Research

**Target Project:** Wild Pet Sanctuary (`three@^0.187.0`, Vite 8, React 19, TypeScript, 100% procedural).
**Current Baseline:** `THREE.WebGLRenderer({ antialias: true })`, DPR capped at `1.75`, single 2048px `PCFShadowMap` directional light with dynamic texel-snapped frustum (`±26m` roam → `±4.5m` pet mode), `AgXToneMapping` with a monkey-patched Blender "Punchy" look (`SanctuaryEngine.ts:21-28`), 3 pre-baked sky+ground PMREM env maps (`WorldBuilder.ts:1062-1097`), instanced radial blob contact shadows (`AnimalFactory.ts:867-883`), 20-shell/4-shell `alphaToCoverage` GPU fur (`FurShader.ts`), and **zero post-processing**.
**Hardware Constraint:** `FurShader.ts:13` notes 26 fur shells hit `14.5–17 ms` GPU on Intel Iris Xe in pet mode; any pipeline upgrade must fit a **3–5 ms** total post/lighting overhead budget on integrated GPUs (with quality tiers for discrete GPUs).

---

## 1. Ranked Techniques by Visual Impact for Wild Pet Sanctuary

Ranked by **visual realism gain per millisecond** specifically for a sunlit/golden-hour/moonlit outdoor sanctuary with procedural geometry and shell-fur animals.

### Rank 1 — Multisampled HDR Post-Processing Spine (Selective Bloom + Tone Mapping + Subtle Grading/Grain)
- **What it does:** Moves rendering into an HDR `HalfFloatType` MSAA framebuffer (`samples: 4`) so fireflies (`WorldBuilder.ts:1056`), sun glints on pond ripples (`WorldBuilder.ts:500`), pollen motes, and golden-hour rim light bloom softly above `1.0` luminance, followed by AgX tone mapping, subtle per-mood color grading, and micro film grain to eliminate 8-bit sky/fog banding.
- **Exact Library / API:** `postprocessing@^6.39.0` (Zlib license, **free/OSS** — [github.com/pmndrs/postprocessing](https://github.com/pmndrs/postprocessing)). Uses `EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 })`, `RenderPass`, `EffectPass(camera, bloomEffect, toneMappingEffect, vignetteEffect, noiseEffect)` where `BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.05, intensity: 0.35 })` and `ToneMappingEffect({ mode: ToneMappingMode.AGX })`.
- **Est. Perf Cost:** ~0.8–1.4 ms (1080p, discrete) / ~1.8–2.5 ms (Iris Xe) because `pmndrs/postprocessing` merges effects into a single uber-pass and mipmap-blur bloom runs on downsampled pyramids.
- **Engine Integration:**
  - `SanctuaryEngine.ts`: Replace `this.renderer.render(this.scene, this.camera)` (line 776) with `this.composer.render(dt)`; update `resize()` (line 748) to call `this.composer.setSize(w, h)`. Set `renderer.toneMapping = THREE.NoToneMapping` when `ToneMappingEffect` runs at the end of the chain (port the Punchy AgX look from lines 21–28 into a tiny custom `Effect` right before `ToneMappingEffect` or a 3D LUT).
  - `WorldBuilder.ts`: Remove manual `#include <tonemapping_fragment>` and `#include <colorspace_fragment>` from `buildSky()` (lines 368–369) and `buildWater()` (lines 513–514) so they output linear HDR into the composer without double tone-mapping.

### Rank 2 — Screen-Space Ambient Occlusion (N8AO / GTAO)
- **What it does:** Adds crisp micro-contact shadows under paws, rocks, stepping stones, bench legs, mossy logs, foliage clumps, and animal limb creases—instantly removing the "floating procedural mesh" look that single shadow maps miss.
- **Exact Library / API:**
  - *WebGL2 (recommended now):* `n8ao@^2.1.0` (MIT license, **free/OSS** — [github.com/N8python/n8ao](https://github.com/N8python/n8ao)), using `N8AOPostPass(scene, camera, w, h)` with `configuration.halfRes = true`, `configuration.aoRadius = 1.2`, `configuration.distanceFalloff = 0.8`, `configuration.denoiseSamples = 4`, `configuration.colorMultiply = true` (tints AO with albedo for natural soft bounce). Requires `v2.1.0+` for Three.js `r180+` depth-packing compatibility.
  - *WebGPU/TSL alternative:* Built-in `ao` (`three/addons/tsl/display/GTAONode.js`) + `denoise` (`DenoiseNode.js`) — MIT, **free/OSS** (ships in `three@0.187.0`).
- **Est. Perf Cost:** ~0.7–1.2 ms at `halfRes: true` (discrete) / ~1.5–2.2 ms (Iris Xe).
- **Engine Integration:**
  - `SanctuaryEngine.ts`: Insert `N8AOPostPass` into `EffectComposer` immediately after `RenderPass` and before `EffectPass`.
  - Keep `AnimalFactory.ts:createContactShadows` (line 867) at lower opacity for soft under-belly grounding from far roaming distances where screen-space AO fades out, and **exclude** `contactShadows`, `water`, `pollen`, and `fireflies` from depth writes (already `depthWrite: false`).

### Rank 3 — 3D Irradiance Volume / Baked Multi-Bounce GI (`LightProbeGridWebGL`)
- **What it does:** Replaces uniform global sky+hemi fill with spatially varying, **multi-bounce** indirect lighting across the 4 biomes: lush green ground bounce on meadow animal bellies, cool dappled canopy shade under woodland oaks, warm terracotta/sandstone bounce on the rocky ridge, and teal bounce near the pond.
- **Exact Library / API:** Built directly into `three@0.187.0` (MIT, **free/OSS** — [threejs.org](https://threejs.org/)):
  - *WebGL2:* `import { LightProbeGridWebGL } from 'three/addons/lighting/LightProbeGridWebGL.js'` (natively evaluated in r187 `lightprobes_pars_fragment.glsl.js` via `NUM_LIGHT_PROBE_GRIDS`, zero external packages).
  - *WebGPU/TSL:* `import { LightProbeGrid } from 'three/addons/lighting/LightProbeGrid.js'` + `LightProbeGridNode` (`three/addons/tsl/lighting/LightProbeGridNode.js`).
- **Est. Perf Cost:** **~0.15–0.3 ms/frame** runtime (7 trilinear `sampler3D` reads in `MeshStandardMaterial`—virtually free on Iris Xe!). One-time GPU-resident bake at startup (zero CPU readback): e.g. `12 × 3 × 12` probes covering `120 × 12 × 120 m` with `cubemapSize: 8, bounces: 1` takes ~80–150 ms once per mood (or bake lazily on first mood switch).
- **Engine Integration:**
  - `WorldBuilder.ts`: Alongside `bakeEnvironment()` (line 1062), hide dynamic animals, construct one `LightProbeGridWebGL(120, 12, 120, 12, 3, 12)` per mood, call `grid.bake(renderer, scene, { cubemapSize: 8, bounces: 1 })`, and swap/cross-fade `grid.intensity` in `applyMood()` (line 1112) while dialing `hemi.intensity` down to ~0.1–0.15 so indirect bounce isn't double-counted.

### Rank 4 — Physically-Based Sky, Aerial Perspective & Dynamic Pond Reflections
- **What it does:** Two tightly coupled atmosphere upgrades:
  1. **Physically-based sky & aerial perspective:** Replaces the 2-color power gradient sky (`WorldBuilder.ts:349-354`) and flat linear `THREE.Fog` (line 234) with Rayleigh + Mie atmospheric scattering and distance-based aerial perspective (golden hour sun-side warm haze vs cool opposite horizon, true twilight gradients).
  2. **Real pond reflections:** `buildWater()` (line 499) currently blends Fresnel toward a flat constant `uSky` color—so trees, clouds, and drinking animals don't reflect in the pond. A half-res planar `Reflector` (or sampling the pre-baked/sky cubemap + planar mirror for the pond disc) transforms the Pond biome immediately.
- **Exact Library / API:**
  - *Best physically accurate sky (Bruneton + Hillaire-style multi-scattering + aerial perspective):* `@takram/three-atmosphere@^0.19.1` (and optional `@takram/three-clouds`) — MIT license, **free/OSS** ([github.com/takram-design-engineering/three-geospatial](https://github.com/takram-design-engineering/three-geospatial)). Integrates directly with `pmndrs/postprocessing` via `AerialPerspectiveEffect` and provides `SkyMaterial` + `getSunLightIrradiance`.
  - *Lightweight built-in alternative (Preetham):* `three/addons/objects/Sky.js` (WebGL) / `SkyMesh.js` (WebGPU) — MIT, **free/OSS** (includes `showSunDisc` toggle for clean PMREM baking, though weaker at twilight than Bruneton/Hillaire).
  - *Pond reflections:* Built-in `Reflector` (`three/addons/objects/Reflector.js`, MIT, **free/OSS**) rendered at `512×512` (or quarter-res) and sampled in `buildWater()`'s fragment shader distorted by wave gradient `g`, ONLY when the pond bounding sphere is in the camera frustum.
- **Est. Perf Cost:** `@takram/three-atmosphere` sky + aerial perspective: ~0.6–1.1 ms; frustum-culled `512×512` planar reflection pass (rendered without grass/fur shells): ~0.5–1.0 ms when viewing the pond, `0 ms` elsewhere.
- **Engine Integration:**
  - `WorldBuilder.ts`: Replace `buildSky()` with `SkyMaterial` (keep procedural stars/moon layer blended by `uNight`), re-bake `envMaps` in `bakeEnvironment()` from the physical sky (`showSunDisc = false`), and replace `scene.fog` with `AerialPerspectiveEffect` in `SanctuaryEngine.ts`'s `EffectComposer` (or inject height + sun-inscattering fog into terrain/foliage). For water, pass a `uReflectMap` render target into `buildWater()` (line 450) and perturb UVs by `g * 0.15`.

### Rank 5 — Volumetric God Rays & Height Fog (Woodland & Golden Hour Hero Effect)
- **What it does:** Raymarches the sun's shadow map through screen depth to cast visible shafts of sunlight filtering through woodland oak/pine canopies and across the ridge during Golden Hour and Daylight (and subtle pale moonbeams at night).
- **Exact Library / API:**
  - *WebGL2:* `three-good-godrays` (latest `^0.7+` / r182+ compatible patch; MIT license, **free/OSS** — [github.com/Ameobea/three-good-godrays](https://github.com/Ameobea/three-good-godrays)), which plugs directly into `pmndrs/postprocessing` as `GodraysPass(sunLight, camera, { density: 1/128, maxDensity: 0.45, edgeStrength: 2, raymarchSteps: 40, blur: true })`.
  - *WebGPU/TSL:* Built-in `godrays` (`three/addons/tsl/display/GodraysNode.js`) + `bilateralBlur` + `depthAwareBlend` — MIT, **free/OSS** (ships in `three@0.187.0`).
- **Est. Perf Cost:** ~1.0–1.8 ms (40 steps at half-res + bilateral blur); disable or lower to 24 steps on Iris Xe / pet close-ups where rays are barely visible.
- **Engine Integration:**
  - `SanctuaryEngine.ts`: Add `GodraysPass` to `EffectComposer` before `EffectPass`; drive `color` and `maxDensity` from `world.cur` (strongest in `golden`, subtle in `daylight`, cool low-density mist in `moonlight`, faded down during pet close-ups).
  - Note: Requires a standard `DirectionalLight` shadow map (`this.world.sun`)—do not pair `three-good-godrays` directly with multi-cascade CSM unless sampling cascade 1.

### Rank 6 — Cascaded Shadow Maps (`SunLight` / `CSM`) & Soft Penumbra Shadows (PCSS)
- **What it does:** Keeps shadows razor-sharp near the camera (animals, bench, stepping stones) while extending crisp tree shadows across the entire 116m sanctuary during roaming—without the current `±26m` sudden shadow cutoff (`WorldBuilder.ts:228`). Adding PCSS (Percentage-Closer Soft Shadows) gives contact-hardening penumbras: tight dark shadows under paws/fingers, soft leafy shadows from tall oak canopies.
- **Exact Library / API:**
  - *Built-in r187 CSM (preferred over legacy `three-csm`):*
    - `SunLight` (`three/addons/lights/SunLight.js`, MIT, **free/OSS**): Native 2-cascade CSM in `three@0.187.0` for **both** `WebGLRenderer` and `WebGPURenderer` (`SunLight.registerNode(SunLightNode)`), and `LightProbeGridWebGL` automatically knows how to bake it!
    - `CSM` (`three/addons/csm/CSM.js` for WebGL) / `CSMShadowNode` (`three/addons/csm/CSMShadowNode.js` for WebGPU) — MIT, **free/OSS**, configurable 3–4 cascades. (Supersedes the older `three-csm` npm package.)
  - *Soft shadows:* Stay on `THREE.PCFShadowMap` + `shadow.radius` (note: `PCFSoftShadowMap` is **deprecated as of r186** in `three/src/constants.js:73`). For true contact-hardening PCSS in pet mode, patch `ShaderChunk.shadowmap_pars_fragment` with a 16-tap Poisson blocker-search PCSS shader (free, zero deps, ~0.8 ms — e.g. pmndrs/drei's MIT PCSS shader snippet) rather than `VSMShadowMap` (which suffers light-bleeding on thin legs/grass).
- **Est. Perf Cost:** 2-cascade `SunLight` at `2048px` adds 1 shadow pass (~0.7–1.2 ms); in pet mode, your existing dynamic frustum tightening (`WorldBuilder.ts:1173-1186`) ALREADY achieves `±4.5m` texel density on a single map—so `SunLight` primarily upgrades **roam mode**.
- **Engine Integration:**
  - `WorldBuilder.ts`: Replace `this.sun = new THREE.DirectionalLight(...)` (line 224) with `SunLight` (or keep `DirectionalLight` in pet mode / use 2-cascade `SunLight` with `maxFar: 65`).
  - `FurShader.ts:282`: Update `#if NUM_DIR_LIGHTS > 0` ear translucency fallback to also read `sunLights[0].color` under `#if NUM_SUN_LIGHTS > 0`.

### Rank 7 — Pet-Mode Cinematic Depth of Field (Bokeh DoF)
- **What it does:** Gently blurs distant trees, sky, and meadow when focused on petting an animal (`mode === 'pet'`), turning close-ups into wildlife macro photography and subtly hiding distant LOD4 fur/grass transitions. Off during `roam` mode to preserve crisp landscape vistas and save GPU.
- **Exact Library / API:**
  - *WebGL2:* `DepthOfFieldEffect` from `postprocessing@^6.39.0` (Zlib, **free/OSS**), configured with `bokehScale: 2.5–3.5`, `worldFocusDistance` synced to `camera.position.distanceTo(controls.target)`, `worldFocusRange: 3.5`.
  - *WebGPU/TSL:* Built-in `dof` (`three/addons/tsl/display/DepthOfFieldNode.js`, MIT, **free/OSS**).
- **Est. Perf Cost:** ~0.8–1.5 ms **only in pet mode** (0 ms in roam mode when disabled).
- **Engine Integration:**
  - `SanctuaryEngine.ts`: Toggle DoF on inside `selectAnimal()` (line 184), smoothly ramp `bokehScale` from `0 → 3.0` during `flight`, update `worldFocusDistance` per frame in `tick()`, and ramp back to `0` in `exitPetMode()` (line 235).

### Rank 8 — Color Grading (3D LUTs), Subtle Lens Optics & Tone-Mapping Polish
- **What it does:** Gives Daylight, Golden Hour, and Moonlight distinct photographic film stocks (e.g., Kodak Portra warm shadows for Golden Hour, cool teal-slate shadows for Moonlight) plus ultra-subtle vignette (`darkness: 0.35`), edge-only chromatic aberration (`offset: [0.0004, 0.0004]`, radial modulation on), and animated luma film grain (`opacity: 0.025`).
- **Exact Library / API:**
  - *WebGL2:* `LUT3DEffect`, `ChromaticAberrationEffect`, `VignetteEffect`, `NoiseEffect` in `postprocessing@^6.39.0` (Zlib, **free/OSS**), with `LUTCubeLoader` from `three/addons/loaders/LUTCubeLoader.js` (or procedurally generated 16³ `Data3DTexture` LUTs to stay 100% procedural with zero external `.cube` assets!).
  - *WebGPU/TSL:* `lut3D` (`Lut3DNode.js`), `chromaticAberration` (`ChromaticAberrationNode.js`), `film` (`FilmNode.js`) — MIT, **free/OSS**.
  - *AgX vs Neutral:* Keep `AgXToneMapping` + Punchy look (already superior to `NeutralToneMapping` for sunlit/golden-hour outdoor foliage and white animal coats—`Neutral` is meant for e-commerce product accuracy and clips sunset highlights harsher than AgX).
- **Est. Perf Cost:** ~0.2–0.35 ms total (merged into the single `EffectPass` uber-shader).
- **Engine Integration:**
  - `SanctuaryEngine.ts` + `WorldBuilder.ts`: Generate 3 small procedural 16³ `Data3DTexture` LUTs (one per mood) or blend 3-way lift/gamma/gain uniforms in a merged `Effect` driven by `world.cur`.
  - **Motion Blur note:** Both `three/addons/tsl/display/MotionBlur.js` (WebGPU) and `realism-effects` `MotionBlurEffect` (WebGL2) exist, but **skip motion blur** here—camera flights (`flyTo()`) are gentle arcs and petting close-ups are slow, so velocity blur adds 0.5–1.0 ms cost while smearing fine fur tips and triggering motion sickness.

### Rank 9 — Full `WebGPURenderer` + TSL Node Pipeline (SSGI, SSR, TRAA, Compute) *(Phase 2 / Major Migration)*
- **What it does:** Unlocks Three.js r187's native `THREE.RenderPipeline` (replaced `PostProcessing`), unified MRT pre-pass (`pass(scene, camera).setMRT(...)`), `SSGINode` (real-time multi-bounce screen-space GI via SSILVB), `SSRNode` (roughness-aware pond/wet-shore reflections), `TRAANode`/`TAAUNode`, `GodraysNode`, and GPU compute shaders for grass culling & fur physics—with automatic WebGL2 fallback.
- **Exact Library / API:** Built directly into `three@0.187.0` (`three/webgpu`, `three/tsl`, `three/addons/tsl/display/*`) — MIT, **free/OSS** ([threejs.org/examples/webgpu_postprocessing.html](https://threejs.org/examples/webgpu_postprocessing.html)).
- **Est. Perf Cost:** Lower CPU draw-call overhead than WebGL2, but `SSGINode` (`sliceCount: 2, stepCount: 8`) + `SSRNode` + `TRAANode` costs ~4–8 ms GPU—heavy on Iris Xe, shines on discrete GPUs & Apple Silicon.
- **Engine Integration:** **High effort**—`WebGPURenderer` does **not** run GLSL `onBeforeCompile` or `ShaderMaterial`. Requires rewriting `FurShader.ts`, `WorldBuilder.ts` (`windify`, terrain micro-detail, sky, water, particles), and `AnimalFactory.ts` (contact shadows, eye/nose clearcoat) into TSL `MeshStandardNodeMaterial` / `MeshPhysicalNodeMaterial`. Worth doing as a planned Phase 2, **not** a prerequisite for ultra-realism today.

### Honorable Mention (Not Recommended for Main Loop): `0beqz/realism-effects`
- **What it does:** Provides WebGL2 `SSGIEffect`, `SSREffect`, `TRAAEffect`, and `MotionBlurEffect` on top of `pmndrs/postprocessing` (MIT license, **free/OSS** — [github.com/0beqz/realism-effects](https://github.com/0beqz/realism-effects)).
- **Why skipped here:** Heavy GPU cost (4–7 ms, blows Iris Xe budget), fragile against Three.js `r182+` depth/MRT internals, and its TRAA severely ghosts alpha-tested/alphaToCoverage shell fur. Three.js r187's native `LightProbeGridWebGL` (for GI) + `n8ao` (for AO) + `Reflector` (for pond) deliver 90% of the realism at 25% of the GPU cost with zero ghosting.

---

## 2. How Award-Winning Sites & Peer Engines Achieve Ultra-Realism

### What Top Creative Studios Actually Ship
| Studio / Reference | Signature Look | Actual Pipeline Secrets |
|---|---|---|
| **Lusion** (Awwwards SOTY) | Hyper-tactile, movie-grade lighting & fluid motion | **Pre-compute everything possible:** bakes lighting/AO & Houdini sims into lightweight `ArrayBuffers`/data textures; runtime stays on lean PBR + PMREM IBL + selective bloom + tight LUT color grading ([Awwwards / Lusion breakdown](https://www.awwwards.com/)). |
| **Igloo Inc.** (Awwwards SOTY) | Crisp, moody stylized-photoreal snow/ice world | Heavy art-directed lighting contrast, custom atmospheric depth fog + chromatic dispersion, subtle bloom on emissive focal points, custom shader materials rather than brute-force raytracing. |
| **Bruno Simon** (2025/2026 WebGPU portfolio) | Vibrant, silky-smooth outdoor interactive world | Migrated to Three.js `WebGPURenderer` + TSL + Rapier WASM; massive `InstancedMesh` batching, dynamic sun shadows, custom stylized TSL ground/foliage shading, unified node post-processing ([bruno-simon.com](https://bruno-simon.com/)). |
| **Unseen Studio / Active Theory** | Cinematic storytelling, atmospheric depth | Strict pass budgeting: baked AO/lightmaps on static geo, aggressive distance fog/haze to create aerial depth, subtle DoF on focal shifts, micro film grain & custom color curves to kill the "CG plastic" look ([unseen.co](https://unseen.co/)). |

**Key takeaway for Wild Pet Sanctuary:** None of the best-looking browser 3D worlds rely on raw brute-force SSGI/path tracing at 60 fps. Their realism comes from **baked spatial bounce (irradiance probes/lightmaps) + crisp contact AO + atmospheric perspective/volumetric light + filmic AgX/LUT grading + disciplined restraint on lens effects**.

### Peer Engine Benchmarks & Licensing (Paid vs. Free Alternatives)

| Tool / Engine | Notable Rendering Features | License & Cost | Best Free / Open-Source Three.js Alternative |
|---|---|---|---|
| **Three.js `r187`** (core + addons + TSL) | `WebGPURenderer`, `RenderPipeline`, `LightProbeGridWebGL`, `SunLight` CSM, `GTAONode`, `SSGINode`, `GodraysNode`, `AgXToneMapping` | **MIT — Free** | *(Baseline)* |
| **pmndrs `postprocessing`** (`^6.39.0`) | Merged uber-shader `EffectComposer`, MSAA `HalfFloatType`, mipmap bloom, DoF, LUT3D, AgX | **Zlib — Free** | Native `three/addons/postprocessing` (slower multi-pass) or WebGPU `RenderPipeline` |
| **`n8ao`** (`^2.1.0`) | High-quality half-res AO + Poisson denoiser + color-bleed multiply | **MIT — Free** | `GTAONode` (WebGPU) or `GTAOPass` (Three.js WebGL addon, slower) |
| **`@takram/three-atmosphere`** (`^0.19.1`) | Bruneton/Hillaire-style physical sky, transmittance LUTs, aerial perspective | **MIT — Free** | `three/addons/objects/Sky.js` (Preetham, simpler) |
| **`three-good-godrays`** | Shadow-map raymarched volumetric light shafts for `postprocessing` | **MIT — Free** | `GodraysNode` (`three/addons/tsl/display/GodraysNode.js`, WebGPU) |
| **`0beqz/realism-effects`** | WebGL2 SSGI, SSR, TRAA, Motion Blur for `postprocessing` | **MIT — Free** | `LightProbeGridWebGL` + `n8ao` + `Reflector` (faster, r187-safe) |
| **Babylon.js** (v8/v9) | Built-in **IBL Voxel Shadows** (environment shadows via voxel raymarch), **SSAO2**, **Clustered Lighting**, native WebGPU + compute ([babylonjs.com](https://www.babylonjs.com/)) | **Apache-2.0 — Free** | In Three.js r187: `LightProbeGridWebGL` + `n8ao` + `ClusteredLightsNode` (`three/addons/tsl/lighting/ClusteredLightsNode.js`) |
| **PlayCanvas** (v2) | Ultra-lean WebGPU/WebGL2 PBR, CSM, clustered lighting, lightmap baker ([playcanvas.com](https://playcanvas.com/)) | Engine: **MIT (Free)**; Cloud Editor SaaS: **PAID** ($15/mo Personal, $50/seat/mo Org for private projects) | Three.js r187 + `LightProbeGridWebGL` + `SunLight` (100% free, local Vite workflow) |
| **Needle Engine** | Unity/Blender-to-Three.js lightmap baking & post-processing export ([needle.tools](https://needle.tools/)) | **PAID** for commercial (~€49/user/mo Pro; Hobby free) | Pure procedural Three.js + `LightProbeGridWebGL` (or free Blender glTF export if assets are ever added) |
| **Commercial LUT / HDRI Packs** (e.g. Dehancer, Poliigon) | Filmic color grades & 16K HDRIs | **PAID** ($20–$300+) | Procedural 16³ `Data3DTexture` LUTs + `@takram/three-atmosphere` + Poly Haven (CC0) |

---

## 3. Recommended Concrete Stack

### Track A — Immediate Ultra-Realism Stack (WebGL2, Zero Shader Rewrite, Shippable Now)
Keeps all existing GLSL (`FurShader.ts`, `windify`, terrain micro-detail, water) intact while adding ~85% of the visual leap to AAA browser quality:

```json
{
  "dependencies": {
    "three": "^0.187.0",
    "postprocessing": "^6.39.0",
    "n8ao": "^2.1.0",
    "@takram/three-atmosphere": "^0.19.1",
    "three-good-godrays": "^0.7.0"
  }
}
```
*(All 100% free, permissive MIT/Zlib open source. Zero external texture/model files required.)*

**Exact Pass Order in `SanctuaryEngine.ts`:**
1. **Lighting & Shadows (World):**
   - `SunLight` (`three/addons/lights/SunLight.js`) or existing dynamically tightened `DirectionalLight` (keep dynamic frustum in pet mode; use 2-cascade `SunLight` in roam mode; keep `PCFShadowMap`).
   - `LightProbeGridWebGL` (`three/addons/lighting/LightProbeGridWebGL.js`) baked per mood (`12×3×12`, `bounces: 1`) for biome-aware indirect color bounce.
   - `@takram/three-atmosphere` `SkyMaterial` driving `bakeEnvironment()` PMREM + dynamic sky dome.
   - Frustum-culled `512×512` `Reflector` feeding `buildWater()` in `WorldBuilder.ts`.
2. **Post-Processing (`pmndrs/postprocessing` `EffectComposer`, `HalfFloatType`, `multisampling: 4`):**
   - Pass 1: `RenderPass(scene, camera)` (linear HDR, 4x MSAA preserves `alphaToCoverage` fur!).
   - Pass 2: `N8AOPostPass(scene, camera)` (`halfRes: true`, `colorMultiply: true`).
   - Pass 3: `GodraysPass(sun, camera)` (Woodland / Golden Hour; toggleable via quality tier).
   - Pass 4 (single merged `EffectPass`):
     - `AerialPerspectiveEffect` (`@takram/three-atmosphere`) — distance haze & sun inscattering
     - `DepthOfFieldEffect` (active **only** in `pet` mode)
     - `BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.05, intensity: 0.35 })`
     - `ToneMappingEffect({ mode: ToneMappingMode.AGX })` + custom Punchy look / procedural 16³ `LUT3DEffect`
     - Subtle `VignetteEffect` + `ChromaticAberrationEffect` (`radialModulation: true`) + `NoiseEffect` (`opacity: 0.025`)

**Adaptive Quality Tiers (Essential for Iris Xe):**
- **Low / Integrated GPU (auto-detect via frame-time EMA > 18 ms or `WEBGL_debug_renderer_info`):** MSAA `4`, `LightProbeGridWebGL` (free!), `Bloom + AgX + Vignette/Grain`, `N8AO` off or `quarterRes`, `Godrays` off, `DoF` off. (~1.8 ms post overhead.)
- **High / Discrete GPU / Apple Silicon:** Full stack above (`N8AO` half-res, `Godrays`, `Reflector`, pet-mode `DoF`, `AerialPerspective`). (~3.5–4.5 ms post overhead.)

**Concrete Track A Integration Blueprint:**
```ts
// SanctuaryEngine.ts (constructor): HDR MSAA composer preserves alphaToCoverage shell fur
renderer.toneMapping = THREE.NoToneMapping; // ToneMappingEffect owns final AgX pass
const composer = new EffectComposer(renderer, {
  frameBufferType: THREE.HalfFloatType,
  multisampling: 4,
});
composer.addPass(new RenderPass(this.scene, this.camera));

const aoPass = new N8AOPostPass(this.scene, this.camera, w, h);
aoPass.configuration.halfRes = true;
aoPass.configuration.aoRadius = 1.2;
aoPass.configuration.colorMultiply = true;
composer.addPass(aoPass);

const godraysPass = new GodraysPass(this.world.sun, this.camera, {
  density: 1 / 128, maxDensity: 0.45, raymarchSteps: 40, blur: true,
});
composer.addPass(godraysPass);

const dof = new DepthOfFieldEffect(this.camera, { bokehScale: 0, worldFocusRange: 3.5 }); // ramp to 3.0 in pet mode
const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.05, intensity: 0.35 });
const tonemap = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
const vignette = new VignetteEffect({ darkness: 0.35, offset: 0.3 });
const grain = new NoiseEffect({ premultiply: true }); grain.blendMode.opacity.value = 0.025;
composer.addPass(new EffectPass(this.camera, dof, bloom, tonemap, vignette, grain));
```
```ts
// WorldBuilder.ts (bakeEnvironment): GPU-resident multi-bounce irradiance volume per mood
import { LightProbeGridWebGL } from 'three/addons/lighting/LightProbeGridWebGL.js';
const grid = new LightProbeGridWebGL(120, 12, 120, 12, 3, 12);
grid.position.set(0, 4, 0);
grid.bake(renderer, this.scene, { cubemapSize: 8, bounces: 1 }); // ~100ms once, ~0.2ms/frame runtime
```

### Track B — Future WebGPU + TSL Roadmap (Phase 2)
Once you are ready to port the ~5 custom GLSL shaders (`FurShader.ts`, `windify`, terrain, water, contact shadows) to TSL (`MeshStandardNodeMaterial`):
- Swap `WebGLRenderer` → `WebGPURenderer` (`three/webgpu`, auto-falls back to WebGL2).
- Drop `postprocessing`, `n8ao`, and `three-good-godrays` completely—replace with **zero-dependency built-in r187 `THREE.RenderPipeline`** + `GTAONode` + `GodraysNode` + `BloomNode` + `DepthOfFieldNode` + `Lut3DNode` + `LightProbeGrid` + optional `SSRNode` / `SSGINode` on high-tier GPUs.

---

## 4. Critical Pitfalls & Engine-Specific Mitigations

1. **Shell Fur (`alphaToCoverage`) + Post-Processing MSAA Loss & TAA/TRAA Ghosting:**
   - **Trap:** `FurShader.ts:366` relies on `m.alphaToCoverage = true`, which **requires hardware MSAA** on the active render target. Standard Three.js `EffectComposer` or `pmndrs/postprocessing` with `multisampling: 0` destroys MSAA, turning silky fur tips into harsh pixelated stipple. Conversely, adding `TRAANode` or `TAARenderPass` causes severe **smearing/ghosting** on wind-animated and stroked fur shells (and `TRAANode.js:23` explicitly forbids MSAA!).
   - **Fix:** Always create `EffectComposer` with `multisampling: 4` (WebGL2 MSAA renderbuffer) and **never use TAA/TRAA** on the shell-fur scene. Keep `canvas` CSS `background:#000` (`SanctuaryEngine.ts:102`) and ensure the final output pass writes `alpha = 1.0` so premultiplied page compositing never washes out fur edges.
2. **Double Tone-Mapping & Color-Space Corruption on Custom `ShaderMaterial`s:**
   - **Trap:** `WorldBuilder.ts` manually calls `#include <tonemapping_fragment>` and `#include <colorspace_fragment>` inside `buildSky()` (lines 368–369) and `buildWater()` (lines 513–514). Under `EffectComposer` with `ToneMappingEffect`, both sky and water will be **tone-mapped and gamma-encoded twice** (crushed, washed-out sky and dark muddled pond).
   - **Fix:** Strip both `#include`s from `sky` and `water` when migrating to HDR `EffectComposer`, set `renderer.toneMapping = THREE.NoToneMapping`, and let `ToneMappingEffect` own the single final HDR→sRGB conversion. Also check `pollen` / `fireflies` (`WorldBuilder.ts:1046`)—boost firefly RGB > `1.5` so selective bloom (`threshold: 1.05`) makes them glow organically!
3. **Transparency & Depth-Buffer Collisions (Water, Contact Shadows, Particles, Fur):**
   - **Trap:** Screen-space effects (`N8AO`, `GodraysPass`, `DepthOfFieldEffect`, `AerialPerspectiveEffect`) read the opaque depth buffer. Because `water` (`depthWrite: false`), `contactShadows`, and `pollen`/`fireflies` don't write depth, AO and DoF will evaluate on the **pond bed** beneath the water surface (darkening underwater pebbles through the water, or blurring the water surface at the wrong focal plane). Similarly, `FurShader` shells 1–19 write depth after `discard`, which can cause micro-AO self-darkening halos across outer fur tips.
   - **Fix:** Keep `water` `depthWrite: false` (already set) and render `N8AO` before transparents if using a split pass, OR reduce AO `intensity` on shallow water via `distanceFalloff` and accept subtle pond-bed AO (often looks natural!). For fur, tune `n8ao` `halfRes: true` + `aoRadius: 1.2` + `depthAwareUpsampling: true` so individual sub-pixel fur strands aren't over-occluded.
4. **WebGPU Migration Cliff & Browser Support Reality (2026):**
   - **Trap:** While WebGPU reaches ~88–90% global coverage in 2026 (Chrome 113+, Safari 26+ on macOS/iOS 26+, Firefox 141+ Windows / 145+ Apple Silicon — [caniuse.com/webgpu](https://caniuse.com/webgpu)), older macOS/iOS, Linux drivers, and blocklisted GPUs still return a `null` adapter and fall back to WebGL2. Crucially, `WebGPURenderer` **cannot** execute `onBeforeCompile` hooks (`FurShader.ts`, `WorldBuilder.ts` `windify`/terrain, `AnimalFactory.ts` eye shader, `SanctuaryEngine.ts` AgX chunk patch)—everything breaks until ported to TSL.
   - **Fix:** Do not switch to `WebGPURenderer` piecemeal. Ship Track A on `WebGLRenderer` first; if migrating later, port shaders to TSL behind a clean material abstraction and verify the `WebGPURenderer({ forceWebGL: true })` fallback path on every shader.
5. **`SunLight` / CSM vs. Existing `FurShader` & Pet-Mode Frustum:**
   - **Trap:** Switching `this.world.sun` from `DirectionalLight` to `SunLight` changes the shader macro from `NUM_DIR_LIGHTS` to `NUM_SUN_LIGHTS`, silently breaking `FurShader.ts:282`'s backlit ear translucency (`directionalLights[0].color`) and breaking `three-good-godrays` (which expects a single `DirectionalLight` / `PointLight` shadow map). Also, `SunLight.js:9` warns CSM wastes texels on close-up views.
   - **Fix:** Either keep a single `DirectionalLight` (already texel-snapped and tightened to `±4.5m` in pet mode!) when using `three-good-godrays`, OR use `SunLight` in roam mode and tighten cascade 0 / single frustum in pet mode while updating `FurShader.ts:282` for `NUM_SUN_LIGHTS`.
6. **Integrated GPU (Intel Iris Xe) Bandwidth Ceiling:**
   - **Trap:** `FurShader.ts:13` already measured `14.5–17 ms` GPU in pet mode at 26 shells (trimmed to 20 shells to hold 60 fps). Stacking full-res N8AO + 64-step Godrays + DoF + 4x MSAA at `DPR 1.75` will immediately drop Iris Xe to 25–35 fps.
   - **Fix:** Cap DPR at `1.25–1.5` when post-processing is active on integrated GPUs, run `N8AO` and `Godrays` at `halfRes`, disable `Godrays` in pet mode (and `DoF` in roam mode), and auto-step down quality if rolling frame GPU/frame time exceeds `18 ms`.

---

## 5. References

- **Three.js WebGPU & TSL Post-Processing / CSM / Sky:** [threejs.org/examples/webgpu_postprocessing.html](https://threejs.org/examples/webgpu_postprocessing.html), [webgpu_shadowmap_csm.html](https://threejs.org/examples/webgpu_shadowmap_csm.html), [webgpu_sky.html](https://threejs.org/examples/webgpu_sky.html), and installed `three@0.187.0` addons (`LightProbeGridWebGL.js`, `SunLight.js`, `tsl/display/*`).
- **pmndrs `postprocessing` (Zlib):** [github.com/pmndrs/postprocessing](https://github.com/pmndrs/postprocessing)
- **N8AO (MIT):** [github.com/N8python/n8ao](https://github.com/N8python/n8ao)
- **Takram `three-geospatial` / `@takram/three-atmosphere` (MIT):** [github.com/takram-design-engineering/three-geospatial](https://github.com/takram-design-engineering/three-geospatial)
- **`three-good-godrays` (MIT):** [github.com/Ameobea/three-good-godrays](https://github.com/Ameobea/three-good-godrays)
- **`0beqz/realism-effects` (MIT):** [github.com/0beqz/realism-effects](https://github.com/0beqz/realism-effects)
- **Atmospheric Scattering Models:** Sébastien Hillaire (EGSR 2020), *A Scalable and Production Ready Sky and Atmosphere Rendering Technique* ([github.com/sebh/UnrealEngineSkyAtmosphere](https://github.com/sebh/UnrealEngineSkyAtmosphere)); Eric Bruneton, *Precomputed Atmospheric Scattering* ([ebruneton.github.io/precomputed_atmospheric_scattering](https://ebruneton.github.io/precomputed_atmospheric_scattering/)).
- **WebGPU Browser Support (2026):** [caniuse.com/webgpu](https://caniuse.com/webgpu)
- **Peer Engines & Studio References:** [babylonjs.com](https://www.babylonjs.com/) (Apache-2.0, IBL Shadows & Clustered Lighting), [playcanvas.com](https://playcanvas.com/) (MIT engine / SaaS Editor pricing), [needle.tools](https://needle.tools/) (Pro pricing), [bruno-simon.com](https://bruno-simon.com/), [unseen.co](https://unseen.co/), [awwwards.com](https://www.awwwards.com/).
