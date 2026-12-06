# Ultra-Realistic Browser 3D Stacks, Tools & Pipelines (Late 2026)

> **Context:** Wild Pet Sanctuary runs Vite 8 (`8.4.1`) + React 19 (`19.3.1`) + TypeScript 7 (`7.0.2`) + imperative `three@0.187.0` (`WebGLRenderer`, custom AgX "Punchy" `ShaderChunk` patch, procedural PMREM sky IBL, no post-processing, 18 procedural furry species with 20-shell rest-space stroke deformation and Kajiya-Kay shading, procedural terrain/grass/trees/pond). Current custom GLSL footprint in `src/engine/`: **5 `onBeforeCompile` hooks, 8 `ShaderMaterial`s, 1 `ShaderChunk` patch** (14 total shader sites).

---

## 1. Comparison Table: Engines, Frameworks, Authoring & Tooling

### A. Rendering Engines & Web 3D Frameworks

| Stack / Tool | License & Cost | Best Free / OSS Alt | Realism Ceiling | Migration Effort (from imperative Three r187) |
| :--- | :--- | :--- | :--- | :--- |
| **Three.js `WebGLRenderer` (current)** ([threejs.org](https://threejs.org/)) | MIT — **$0** | N/A (free) | High (PBR + custom GLSL + `postprocessing`/`n8ao`; no compute shaders) | **None** (baseline; add `postprocessing` + `n8ao` in 1–2 days) |
| **Three.js `WebGPURenderer` + TSL (`three/webgpu`, `three/tsl`)** ([docs](https://threejs.org/docs/)) | MIT — **$0** | N/A (free) | **Very High** (compute fur/grass, MRT, native `RenderPipeline`: GTAO/SSGI/SSR/Bloom/Godrays/TRAA, auto WebGL2 fallback) | **Medium (1–2 wks):** rewrite 14 GLSL sites to TSL + `PhysicalLightingModel` subclass; keep all game/rig/React bridge code |
| **React Three Fiber v9 (`9.8.2`) + `drei` (`10.7.9`) + `@react-three/postprocessing` (`3.2.2`)** ([pmnd.rs](https://r3f.docs.pmnd.rs/)) | MIT — **$0** | N/A (free) | High (same as Three WebGL; R3F v10 WebGPU still alpha) | **High (3–4 wks):** rewrite imperative `SanctuaryEngine`, `AnimalAgent`, `WorldBuilder`, pointer/petting loop into JSX; **worse** fit for tight 60fps imperative simulation |
| **Babylon.js `9.38.1`** ([babylonjs.com](https://www.babylonjs.com/)) | Apache 2.0 — **$0** | N/A (free) | **Very High** (mature WebGPU, Node Material Editor, built-in SSR/SSAO2/ibl shadows, Inspector) | **Very High (4–6 wks):** full engine rewrite, different math/handing (left-handed default), port fur/terrain/rigging |
| **PlayCanvas `2.24.3` (Engine / Cloud Editor)** ([playcanvas.com](https://playcanvas.com/plans)) | Engine: MIT (**$0**). Editor: Free (public, 1 GB), Personal **$15/mo** (private, 10 GB), Org **$50/seat/mo** | PlayCanvas Engine standalone (MIT) or Blender + Three.js | **Very High** (WebGPU, clustered lights, native 3DGS/4DGS, strong streaming/LOD) | **Very High (4–6 wks):** full rewrite to PlayCanvas ECS/asset pipeline |
| **Needle Engine** ([needle.tools](https://needle.tools/pricing/)) | Proprietary — Free (non-commercial, watermark); Pro **~€49/user/mo**; Enterprise custom | **Blender glTF + Three.js + `gltf-transform`** (MIT/GPLv3, $0) | High (exports Unity/Blender scenes onto Three.js runtime) | **High (3–4 wks):** forces Unity/Blender component authoring workflow over procedural TS code |
| **Spline** ([spline.design](https://spline.design/pricing)) | Proprietary — Free (watermark); Hobby **$15/mo** ($12/yr); Pro **$30/mo** ($25/yr); Max **$70/mo** ($60/yr) | **Blender** (GPLv3, $0) + Three.js | Low–Medium (stylized/marketing scenes; weak custom fur/compute/LOD) | **Unsuitable:** cannot express custom 20-shell deformable fur or 18-species AI simulation |
| **Unity 6 WebGPU** ([unity.com](https://unity.com/products)) | Proprietary — Personal **$0** (<$200k rev/funding); Pro **$2,000+/seat/yr**; static CDN hosting | **Three.js WebGPU / Babylon.js / Godot 4** ($0) | Very High (URP/HDRP-lite via Wasm+WebGPU, 30–80 MB payload) | **Complete Rewrite (2–3 mo):** C#/Unity rewrite, heavy Wasm cold start, poor React DOM integration |
| **Unreal Engine Pixel Streaming** ([unrealengine.com](https://www.unrealengine.com/en-US/license)) | UE EULA ($1,850/seat/yr >$1M rev + 5% royalty) + Cloud GPU: **$0.50–$2.00+/GPU-hr** (AWS/Azure) or **€10–€90/mo + $0.025–$0.15/min/user** (Arcware/Vagon) | **Client-side Three.js WebGPU + baked GI/AO + KTX2/Meshopt glTF** ($0 server GPU) | **Photoreal (Cinema/Nanite/Lumen)** | **Complete Rewrite + Ops:** prohibitive per-minute cloud GPU cost, 40–120 ms input latency breaks tactile petting feel |

### B. Gaussian Splatting, Authoring, Asset Pipeline, Baking & Tooling

| Tool / Package | Category | License & Cost | Best Free / OSS Alt | Fit for Wild Pet Sanctuary |
| :--- | :--- | :--- | :--- | :--- |
| **`@sparkjsdev/spark` (`2.4.0`)** ([sparkjs.dev](https://sparkjs.dev/)) | 3DGS renderer for Three.js | MIT — **$0** | Native Three.js splat / PlayCanvas SuperSplat (MIT) | **Low (niche):** WebGL2-only; optional distant static horizon only—unsuitable for relit/deformable animals |
| **`gsplat.js`** ([github.com/dylanebert/gsplat.js](https://github.com/dylanebert/gsplat.js)) | Standalone WebGL 3DGS/4DGS | MIT — **$0** | `@sparkjsdev/spark` (MIT) | **No:** standalone canvas, doesn't share Three.js depth/scene graph cleanly |
| **PlayCanvas SuperSplat** ([github.com/playcanvas/supersplat](https://github.com/playcanvas/supersplat)) | Browser 3DGS cleaner/compressor | MIT — **$0** | N/A (free) | Use only if adopting splat backdrops (`.sog`/compressed `.ply`) |
| **Luma AI / Polycam / Jawset Postshot** ([lumalabs.ai](https://lumalabs.ai/), [poly.cam](https://poly.cam/), [jawset.com](https://www.jawset.com/)) | 3DGS capture & training | Luma: freemium/paid API. Polycam: **$12.50–$33+/mo**. Postshot: free non-comm, Indie **~€17/mo**, Studio **~€39/mo** | **Nerfstudio `gsplat`** (Apache 2.0), **Brush** (Apache 2.0, WebGPU), **LichtFeld Studio** (GPLv3), **COLMAP** (BSD) | Skip paid capture tiers; only use OSS trainers if scanning real rocks/trees for backdrops |
| **Blender 4.x/5.x + glTF 2.0** ([blender.org](https://www.blender.org/)) | Authoring, sculpting, rigging, Cycles baking | GPLv3 — **$0** (exported assets are yours) | N/A (free) | **High:** ideal hybrid upgrade for hero foliage/rocks/landmarks and optional sculpted animal base meshes |
| **`@gltf-transform/cli` (`4.5.1`) + `gltfpack` (`1.3.0`) + `meshoptimizer` (`1.2.0`)** ([gltf-transform.dev](https://gltf-transform.dev/), [meshoptimizer.org](https://meshoptimizer.org/)) | glTF optimization, quantization, compression | MIT — **$0** | N/A (free) | **Essential** the moment any `.glb` hero assets (trees, rocks, flowers, sculpted species) enter the repo |
| **Khronos `KTX-Software` (`toktx`) / Basis Universal** ([github.com/KhronosGroup/KTX-Software](https://github.com/KhronosGroup/KTX-Software)) | GPU texture compression (KTX2 ETC1S & UASTC) | Apache 2.0 — **$0** | N/A (free) | **Essential** for any baked albedo, normal, roughness/AO, or lightmap textures (4–8× less VRAM) |
| **`three-gpu-pathtracer` (`0.0.28`) + `three-mesh-bvh` (`0.9.18`)** ([github.com/gkjohnson/three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer)) | GPU path-tracing renderer & BVH raycast | MIT — **$0** | Blender Cycles (GPLv3) | **Offline/Studio tool:** bake high-res sky/envmaps, AO/GI reference renders; `three-mesh-bvh` also speeds up petting raycasts! |
| **Lightmap baking: Blender Cycles / `three-gpu-baker` / `three-lightmap-baker`** ([three-gpu-baker](https://github.com/Hoodgail/three-gpu-baker), [@react-three/lightmap](https://github.com/pmndrs/react-three-lightmap)) | Static AO & bounce-light baking to UV2 | Blender: GPLv3 ($0). `three-gpu-baker` / `three-lightmap-baker`: MIT ($0) | N/A (free) | **Selective:** bake **sky/ambient occlusion (AO)** only (not direct sun shadows) so `daylight`/`golden`/`moonlight` stay dynamic |
| **`@three.ez/instanced-mesh` (`0.3.16`)** ([github.com/agargaro/three.ez](https://github.com/agargaro/three.ez)) | `InstancedMesh2`: per-instance frustum culling, BVH, LODs | MIT — **$0** | Custom Three `InstancedMesh` / `BatchedMesh` | **High:** drop-in win for grass, trees, rocks, wildflowers without leaving imperative Three.js |
| **`@theatre/core` (`0.7.2`) + `@theatre/studio`** ([theatrejs.com](https://www.theatrejs.com/)) | Timeline camera & keyframe choreography | `@theatre/core`: Apache 2.0 (**$0**). `@theatre/studio`: AGPL-3.0 (dev-only, stripped in prod) | Keep imperative `Flight` in `SanctuaryEngine.ts` or `camera-controls` (MIT) | **Optional:** use only if adding multi-shot scripted intro/showcase cinematics; overkill for simple focus flights |
| **`stats-gl` (`4.2.3`) + `Spector.js` + `WebGPU Inspector` + `@pmndrs/detect-gpu` (`6.0.33`)** | GPU/CPU profiling, frame capture, tier detection | All MIT — **$0** (`r3f-perf@7.2.3` is R3F-only, MIT) | N/A (free) | **Essential:** `stats-gl` works on both WebGL2 & WebGPU; `WebGPU Inspector` replaces `Spector.js` once on WebGPU |

### C. Case Studies: What Ultra-Realistic Awwwards / FWA Nature & Animal Sites Actually Use

| Production / Studio | Domain | Observed Stack | Why It Looks Real (Takeaways for Us) |
| :--- | :--- | :--- | :--- |
| **Slow Roads** ([slowroads.io](https://slowroads.io/)) | Endless procedural scenic forests & mountains | **Imperative Three.js** + WebGL + custom GLSL terrain/foliage/fog shaders | Proves pure procedural Three.js hits 60fps when geometry is chunked, instanced, and distance-culled with strong atmospheric perspective. |
| **Coastal World** (Merci-Michel, Awwwards SOTD) | Interactive coastal island, water & wildlife | **Imperative Three.js** + custom GLSL (water, terrain splatting, wind) + Vue HUD + GSAP + Draco `.glb` + `detect-gpu` | Imperative Three.js decoupled from DOM framework; GPU tiering via `detect-gpu` + baked/atlased textures keep mobile smooth. |
| **Nomadic Tribe** (makemepulse, Awwwards SOTM) | Stylized organic landscapes & migrating birds | **Custom WebGL / Three.js** + bespoke shaders + spatial Web Audio + custom timeline engine | Cohesive art direction, volumetric atmosphere, and reactive motion beat raw polycount. |
| **Oat the Goat** (Assembly, FWA/Awwwards) | Interactive 3D forest & furry characters | **Imperative TypeScript + Three.js** + Draco `.glb` + KTX2/atlased PBR + shell/stylized fur + spatial audio | Clean imperative TS engine (>10k LOC) with streamed `.glb` characters and tightly budgeted draw calls. |
| **Lusion** ([lusion.co](https://lusion.co/), multi-SOTY) & **Utsubo** ([utsubo.com](https://www.utsubo.com/)) | Cutting-edge WebGL & WebGPU showcases (fur, dense forests, particles, 3DGS) | **Imperative Three.js** (`WebGPURenderer` + TSL at Utsubo; custom GLSL/OGL at Lusion) + thin React/Astro shell | **Zero top-tier nature/animal WebGL studios use Spline, Needle, or Pixel Streaming.** Almost every winner runs **imperative Three.js** with a thin UI framework overlay—matching our exact current architecture! |

---

## 2. Firm Recommendation for Wild Pet Sanctuary

### Verdict: **KEEP Imperative Three.js (`r187`), DO NOT switch to R3F/Babylon/PlayCanvas, MIGRATE to `WebGPURenderer` + TSL in Phase 2, and DO NOT use Gaussian Splatting for animals or interactive biomes.**

#### 1. Keep Imperative Three.js — Skip React Three Fiber (R3F)
* **Our architecture is already the Awwwards gold standard:** `SanctuaryEngine` cleanly isolates the 60fps Three.js simulation behind `useSyncExternalStore` (`SanctuaryEngine.ts:48`), so React 19 only renders throttled HUD snapshots without touching the render loop.
* Migrating to R3F v9 (`@react-three/fiber@9.8.2`) would burn 3–4 weeks rewriting 180+ KB of imperative `src/engine/` code with **zero realism ceiling gain**, while losing direct control over our pointer-before-OrbitControls petting dispatch (`SanctuaryEngine.ts:122`) and delaying WebGPU adoption (R3F v10 WebGPU is still alpha).

#### 2. Two-Stage Rendering Upgrade: Immediate WebGL2 Polish → `WebGPURenderer` + TSL (`three@0.187.0`)
* **Why WebGPU + TSL is production-ready in late 2026:** WebGPU is cross-browser Baseline across Chrome/Edge (Windows/macOS/Android), Safari (macOS/iOS via Safari 26+), and desktop Firefox, and `three@0.187.0` `WebGPURenderer` automatically falls back to WebGL2 by compiling the exact same TSL graphs to GLSL when WebGPU is absent.
* **Why `WebGPURenderer` + TSL unlocks our next realism tier for furry petting:**
  1. **Zero-dependency native `RenderPipeline` (already in `node_modules/three/examples/jsm/tsl/display/`):** `GTAONode` (contact/crevice occlusion under paws, ears, grass roots), `BloomNode` (silky backlit fur rim & fireflies), `GodraysNode` (woodland sunbeams), `SSRNode` (pond reflections), `DepthOfFieldNode` (pet-mode macro bokeh), `Lut3DNode` (clean AgX "Punchy" grading replacing our fragile `THREE.ShaderChunk.tonemapping_pars_fragment` monkey-patch), and `TRAANode`/`FSR1Node` for crisp edges on lower DPR.
  2. **Compute-shader fur & foliage physics:** Today, `FurShader.ts` evaluates a 20-stroke loop (`MAX_STROKES = 20`) per vertex on every shell, capping us at 20 shells on Iris Xe (`FurShader.ts:13`). Under WebGPU compute shaders (`renderer.computeAsync()`), we can simulate a persistent per-vertex or per-texel **fur groom/spring-damper field** (unlimited stroke history, velocity-dependent hair inertia, realistic combing & ruffling recovery) at a fraction of the cost—plus GPU-driven grass parting & frustum culling.
  3. **Clean `PhysicalLightingModel` subclassing:** Verified in `node_modules/three/build/three.webgpu.js` (`PhysicalLightingModel` + `NodeMaterial.alphaToCoverage`), our Kajiya-Kay anisotropic highlight + backlit ear translucency (`RE_Direct_Fur` in `FurShader.ts:253`) migrates cleanly without brittle `#include` string injection, while preserving native `alphaToCoverage` under MSAA.
  4. **Manageable scope:** Only 14 GLSL sites across `src/engine/` need porting (~1–2 weeks).
* **Immediate Phase 1 option (if shipping visual gains before the TSL port):** Add `postprocessing@6.39.6` + `n8ao@2.1.0` + `@three.ez/instanced-mesh@0.3.16` + `stats-gl@4.2.3` on our existing `WebGLRenderer` in 2 days, then drop `postprocessing`/`n8ao` when cutting over to native `RenderPipeline` in Phase 2.

#### 3. Do NOT Use Gaussian Splatting for Animals or Foreground Nature
* **Why splats fail our core petting/nature loop:**
  1. **No physical relighting across moods:** 3DGS bakes view-dependent radiance into Spherical Harmonics from a single capture lighting state; switching between `daylight`, `golden`, and `moonlight` (`WorldBuilder.ts:73–77`) looks flat or broken.
  2. **Deformable fur & petting:** Real-time local combing/ruffling, skeletal breathing/arching, and Kajiya-Kay specular shifting along bent hair tangents require analytical rest-space deformation + dynamic shading normals. Deforming internal splat covariances per frame on CPU/JS causes stutter and tearing; 4DGS models are pre-baked clips, not arbitrary interactive hand strokes.
  3. **Sorting, occlusion & renderer mismatch:** Mixing alpha-sorted splats with alpha-to-coverage 20-shell fur and animal-parting grass produces depth-order halos. Worse, `@sparkjsdev/spark@2.4.0` targets `WebGLRenderer` (WebGL2), conflicting with our `WebGPURenderer` path.
  4. **Payload size:** Even compressed `.spz`/`.sog` scenes add 10–50+ MB vs. our sub-megabyte procedural + Meshopt `.glb` assets.
* **Only acceptable niche:** A static distant horizon/mountain panorama far outside `WORLD_RADIUS = 58` (and even there, a procedural/KTX2 skybox + low-poly Meshopt ridge is cheaper, relightable, and WebGPU-native).

#### 4. Adopt a Hybrid Procedural + Blender glTF Asset Pipeline
* Keep **procedural terrain, grass, fur shader, and coat genetics** in TypeScript/TSL (tiny bundle, infinite coat/species variation).
* Author **hero silhouettes** in **Blender (free)** where procedural primitives hit an uncanny ceiling: gnarly tree trunks/bark, mossy boulders, pond reeds/lily pads, and optionally clean base topology/UVs for hero species (keeping our GPU shell fur + coat pattern shader on top). Compress all exports with `gltf-transform` + `meshoptimizer` + `KTX2` (`toktx`).

---

## 3. Exact Packages, Pipeline Commands & Adaptive-Quality Strategy

### A. Exact Packages & Versions to Add

```bash
# Phase 1 (Immediate: profiling, culling, raycast BVH, GPU tiering — works on WebGL2 & WebGPU)
npm install @three.ez/instanced-mesh@^0.3.16 three-mesh-bvh@^0.9.18 @pmndrs/detect-gpu@^6.0.33
npm install -D stats-gl@^4.2.3

# Optional Phase 1-only WebGL2 post-processing (remove once migrated to Three r187 native RenderPipeline)
npm install postprocessing@^6.39.6 n8ao@^2.1.0

# Asset pipeline CLI (dev/build-time only; install KTX-Software/toktx natively via winget/GitHub releases)
npm install -D @gltf-transform/cli@^4.5.1 @gltf-transform/core@^4.5.1 @gltf-transform/extensions@^4.5.1 @gltf-transform/functions@^4.5.1 meshoptimizer@^1.2.0 gltfpack@^1.3.0

# Optional offline/studio baking & camera choreography (only if needed)
npm install -D three-gpu-pathtracer@^0.0.28 @theatre/studio@^0.7.2
npm install @theatre/core@^0.7.2
```
*Note: `WebGPURenderer`, `RenderPipeline`, TSL (`three/tsl`), `KTX2Loader`, `MeshoptDecoder`, `GLTFLoader`, and all TSL post-processing nodes (`BloomNode`, `GTAONode`, `GodraysNode`, `SSRNode`, `DepthOfFieldNode`, `Lut3DNode`, `TRAANode`) are **already bundled in `three@0.187.0`**—zero extra runtime packages needed for Phase 2!*

### B. Blender → glTF → KTX2 / Meshopt Asset Pipeline Commands

1. **Install Khronos `toktx`** (Windows): download `KTX-Software` from [github.com/KhronosGroup/KTX-Software/releases](https://github.com/KhronosGroup/KTX-Software/releases) so `toktx` is on `PATH`.
2. **Blender export:** Export `.glb` with *Apply Modifiers*, *+Y Up*, *Normals*, *Tangents* (if normal-mapped), *Skinning* (for animated species), **uncompressed** (let `gltf-transform` handle compression deterministically).
3. **Optimize static environment assets** (trees, rocks, reeds — UASTC for normal/ORM, ETC1S for albedo, Meshopt geometry):
   ```powershell
   # 1. Clean, deduplicate, quantize, weld, and apply Meshopt compression
   npx gltf-transform optimize raw/oak_tree.glb tmp/oak_mesh.glb --compress meshopt --texture-compress false

   # 2. Compress albedo/color textures to KTX2 ETC1S (tiny files, good for diffuse)
   npx gltf-transform etc1s tmp/oak_mesh.glb tmp/oak_albedo.glb --slots "{baseColorTexture,emissiveTexture}" --quality 192

   # 3. Compress normal/occlusion/roughness/lightmap to KTX2 UASTC + Zstd (no block artifacts on normals/AO)
   npx gltf-transform uastc tmp/oak_albedo.glb public/assets/oak_tree.glb --slots "{normalTexture,occlusionTexture,metallicRoughnessTexture}" --level 3 --zstd 18
   ```
4. **Alternative ultra-fast CLI for static batched foliage/props** (`gltfpack`):
   ```powershell
   npx gltfpack -i raw/boulders.glb -o public/assets/boulders.glb -cc -tc -tu -si 0.85 -kn
   # -cc = Meshopt compression, -tc = KTX2, -tu = UASTC for normals, -si = simplify to 85% tris, -kn = keep named nodes
   ```
5. **Runtime loader wiring** (serve `three/examples/jsm/libs/basis/` transcoder files from `public/basis/`):
   ```ts
   import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
   import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
   import { MeshoptDecoder } from 'meshoptimizer';
   // ktx2Loader.setTranscoderPath('/basis/').detectSupport(renderer);
   // gltfLoader.setKTX2Loader(ktx2Loader).setMeshoptDecoder(MeshoptDecoder);
   ```

### C. Adaptive-Quality & DPR Scaling Strategy

Today `SanctuaryEngine.ts:93` hard-caps `setPixelRatio(Math.min(dpr, 1.75))` and `FurShader.ts:14` hard-codes `FOCUS_SHELLS = 20` (tuned to Iris Xe's 14.5–17 ms cliff). Replace fixed settings with a **3-layer adaptive controller**:

1. **Cold-start tiering (`@pmndrs/detect-gpu`):** Classify into Tier `0` (mobile/low iGPU), Tier `1` (Iris Xe / mid laptop), Tier `2` (Apple M-series / discrete GPU) before the first frame so shadows, shell budget, and post-FX start in budget.
2. **Closed-loop GPU/frame-time governor (EMA over 30 frames, 1.5 s hysteresis to prevent oscillation):**
   * Measure `frameMs` (and GPU pass ms via `stats-gl` / WebGPU `timestamp-query` when available). Target budget: **14.5 ms** (60fps with 2 ms headroom; or **28 ms** on 30fps mobile tier).
   * **Step-down ladder** (degrade cheapest-visually-first when EMA > `16.2 ms` for 30 frames):
     1. Drop DPR in `0.15` steps from `1.75` → `1.0` (keep `0.85` floor on mobile; if on WebGPU, pair with `FSR1Node` / `TRAANode` upscaling).
     2. Disable expensive post passes: `SSRNode` / `GodraysNode` → half-res `GTAONode` → disable `GTAONode` (keep `BloomNode` + AgX LUT).
     3. Reduce shadow map resolution (`2048` → `1024`) and tighten `GRASS_FADE` (`[28, 38]` → `[18, 26]`).
     4. Reduce `FOCUS_SHELLS` (`20` → `16` → `12`) and `LOD_SHELLS` (`4` → `2`) only as last resort so tactile fur quality stays prioritized!
   * **Step-up recovery:** Only promote 1 rung when EMA < `11.5 ms` continuously for 5 seconds (and not mid-camera-flight or mid-stroke).
3. **Pet-mode dynamic reallocation:** When `mode === 'pet'` (close-up camera), shrink `GRASS_FADE` radius behind the animal and pause distant animal LOD updates, spending the saved 3–4 ms GPU budget on full 20–24 fur shells + macro `DepthOfFieldNode` + high-res shadow frustum tightened around the focused animal.

---

## 4. Pitfalls & Watch-Outs

1. **Breaking `alphaToCoverage` when adding post-processing (CRITICAL for our fur):**
   `FurShader.ts:366` relies on `alphaToCoverage = true`, which **requires hardware MSAA (`samples > 0`) on the active render target**. Standard `EffectComposer` or a 0-sample `RenderPipeline` scene pass silently kills MSAA and turns soft fur tips into harsh pixelated stipple!
   * *Fix:* On `WebGLRenderer` + `pmndrs/postprocessing`, pass `multisampling: 4` to `EffectComposer`. On `WebGPURenderer` + `RenderPipeline`, verify `renderer` has `antialias: true, samples: 4` and the `pass(scene, camera)` target preserves multisampling (`samples: 4`).
2. **Alpha backdrop washout (already hit once in `SanctuaryEngine.ts:99-102`):**
   Keep `canvas` opaque black (`background: #000`, `alpha: false` on renderer unless explicitly needed) so `alphaToCoverage` strand alpha never blends the page's cream background into white coats.
3. **Fragile `THREE.ShaderChunk` monkey-patch on WebGPU:**
   `SanctuaryEngine.ts:22-28` mutates `THREE.ShaderChunk.tonemapping_pars_fragment` for the AgX "Punchy" look. **`WebGPURenderer` ignores `THREE.ShaderChunk` completely**—your AgX look will silently vanish unless reimplemented via a TSL grading function or `Lut3DNode` in `RenderPipeline`.
4. **Dual renderer context limit (swatch generator in `FurShader.ts:451`):**
   `FurShader.ts` creates a second offscreen `WebGLRenderer` for coat swatches. Browsers cap active WebGL/WebGPU contexts (often 8–16, lower on Safari iOS). Migrate swatch rendering to a single shared offscreen render target or canvas copy on the main renderer, especially under `WebGPURenderer` (whose `await renderer.init()` is async).
5. **Async `WebGPURenderer.init()` lifecycle:**
   Unlike `WebGLRenderer`, `WebGPURenderer` requires `await renderer.init()` before `bakeEnvironment()`, `compileAsync()`, or first render. Guard React 19 StrictMode double-mount disposal (`if (this.disposed) return;` after every `await`) to avoid orphaned GPU devices.
6. **Shader compile hitching on first view:**
   Our 18 species + 14 custom shaders will stall frames on WebGPU pipeline creation (WGSL → DXC/Metal/SPIR-V) if compiled lazily. Call `await renderer.compileAsync(scene, camera)` during the loading overlay while keeping uniforms shared across species (as `furShared` already does) so all 18 animals share one compiled fur pipeline.
7. **Baking direct shadows into lightmaps breaks multi-mood lighting:**
   Wild Pet Sanctuary supports `daylight`, `golden`, and `moonlight` with moving sun directions (`WorldBuilder.ts:73–77`). Baking directional sun shadows into static lightmaps will look completely wrong when the user toggles lighting mood. Bake **sky/ambient occlusion (AO)** only, and keep sun shadows dynamic (cascaded/tightened frustum).
8. **KTX2 ETC1S on normal/ORM maps causes ugly blockiness:**
   Always split slots in `gltf-transform`: **ETC1S** for color/albedo maps, **UASTC + Zstd** for normal maps, roughness/metalness, and AO/lightmaps. Also keep `public/basis/` transcoder binaries in sync with `three@0.187.0`.
9. **Don't mix `@sparkjsdev/spark` with `WebGPURenderer`:**
   `@sparkjsdev/spark@2.4.0` hooks into `WebGLRenderer` (WebGL2); attempting to combine it with `WebGPURenderer` will fail. Commit to one renderer path.
10. **Spector.js does NOT inspect WebGPU:**
    Once on `WebGPURenderer`, switch from Spector.js to **`WebGPU Inspector`** (`brendan-duncan/webgpu_inspector`, MIT) and use `stats-gl@4.2.3` with `trackGPU: true` for cross-backend GPU timing.

---

## Sources & References
* Three.js (`r187`, `WebGPURenderer`, TSL, `RenderPipeline`): [threejs.org](https://threejs.org/) · [github.com/mrdoob/three.js](https://github.com/mrdoob/three.js)
* React Three Fiber / Drei / Postprocessing / Detect-GPU: [r3f.docs.pmnd.rs](https://r3f.docs.pmnd.rs/) · [github.com/pmndrs/postprocessing](https://github.com/pmndrs/postprocessing) · [github.com/N8python/n8ao](https://github.com/N8python/n8ao)
* Babylon.js & PlayCanvas: [babylonjs.com](https://www.babylonjs.com/) · [playcanvas.com/plans](https://playcanvas.com/plans) · [github.com/playcanvas/supersplat](https://github.com/playcanvas/supersplat)
* Commercial Engines & Platforms: [needle.tools/pricing](https://needle.tools/pricing/) · [spline.design/pricing](https://spline.design/pricing) · [unity.com](https://unity.com/products) · [unrealengine.com](https://www.unrealengine.com/en-US/license)
* Gaussian Splatting: [sparkjs.dev](https://sparkjs.dev/) · [github.com/dylanebert/gsplat.js](https://github.com/dylanebert/gsplat.js) · [github.com/nerfstudio-project/gsplat](https://github.com/nerfstudio-project/gsplat) · [jawset.com](https://www.jawset.com/) · [poly.cam](https://poly.cam/) · [lumalabs.ai](https://lumalabs.ai/)
* Asset Pipeline & Baking: [gltf-transform.dev](https://gltf-transform.dev/) · [meshoptimizer.org](https://meshoptimizer.org/) · [github.com/KhronosGroup/KTX-Software](https://github.com/KhronosGroup/KTX-Software) · [github.com/gkjohnson/three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) · [github.com/Hoodgail/three-gpu-baker](https://github.com/Hoodgail/three-gpu-baker) · [github.com/agargaro/three.ez](https://github.com/agargaro/three.ez)
* Choreography & Profiling: [theatrejs.com](https://www.theatrejs.com/) · [github.com/RenaudRohlinger/stats-gl](https://github.com/RenaudRohlinger/stats-gl) · [github.com/BabylonJS/Spector.js](https://github.com/BabylonJS/Spector.js) · [github.com/brendan-duncan/webgpu_inspector](https://github.com/brendan-duncan/webgpu_inspector)
* Case Studies: [slowroads.io](https://slowroads.io/) · [lusion.co](https://lusion.co/) · [utsubo.com](https://www.utsubo.com/) · [awwwards.com](https://www.awwwards.com/)
