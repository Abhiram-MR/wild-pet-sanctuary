# Nature & Environment Realism Research — Wild Pet Sanctuary

> **Target baseline**: Vite 8 + React 19 + TypeScript + `three@0.187.0` (`WebGLRenderer`, MSAA, `PCFShadowMap`, `AgXToneMapping` + Punchy look patch in `SanctuaryEngine.ts:21-28`, no post-processing). World scale: `WORLD_RADIUS = 58 m` (`240×240 m` terrain, `~14.5 m` pond, 4 micro-biomes, 3 moods).
> **Hard perf constraint**: `FurShader.ts:13` notes 20 alpha-to-coverage fur shells already take ~14.5 ms on Intel Iris Xe in pet mode. Every environment upgrade below respects a **~4–6 ms GPU budget** on integrated/mid-tier GPUs and preserves MSAA compatibility for shell fur.

---

## 1. Baseline Audit (`src/engine/WorldBuilder.ts`)

| System | Current Implementation (`WorldBuilder.ts`) | Primary Visual Bottleneck |
| :--- | :--- | :--- |
| **Trees** | Noise-displaced `IcosahedronGeometry` blobs (`blob()`, L163) & `ConeGeometry` pines (`buildTrees()`, L735–847), flat vertex colors, no bark/leaf textures. | Biggest "toy/stylized" giveaway: solid blobby silhouettes block light instead of dappled leaf cards. |
| **Terrain** | `PlaneGeometry(240, 240, 230, 230)` (`buildTerrain()`, L382–445), vertex colors + 2-octave value-noise normal bump, uniform `roughness: 0.96`. | Zero micro-surface PBR (albedo/normal/roughness/AO); muddy linear biome blends; stretching on ridge ledges. |
| **Rocks** | 3 displaced icospheres (`buildRocks()`, L638–731), vertex-colored, no normal/roughness/AO maps; sphere pebbles. | Soft, doughy silhouettes and flat specular response—reads as clay rather than stratified sandstone/granite. |
| **Grass** | 22k 3-blade tufts (`buildGroundCover()`, L851–908), flat `(0,1,0)` normal, uniform sine wind, distance collapse, animal parting. | Great parting & base architecture, but flat upward normals lack curved-blade specular, clumping, wind-gust waves, and ground-matched shadows. |
| **Water** | Subdivided ring with vertex depth, analytical sine waves, Beer-Lambert color, foam, caustics (`buildWater()`, L449–559). | Reflects flat uniform `uSky` color instead of trees/sky/animals; no refracted seabed distortion. |
| **Sky & IBL** | 2D FBM cloud dome (`buildSky()`, L329–378) + synthetic gradient PMREM (`bakeEnvironment()`, L1062–1097). | Flat 2D clouds without silver-lining/self-shadowing; synthetic PMREM lacks real sun-sky-foliage bounce richness. |
| **Fog & Shadows** | Linear `THREE.Fog(38, 135)` (L234) + single `2048²` shadow frustum (`±26 m`, L224–231, L1173–1186). | Linear fog washes out sky horizon without height falloff or sun in-scattering; trees beyond `26 m` lose shadows in roam view. |

---

## 2. Ranked Upgrades by Visual Impact

Ranked by **photorealism gain per millisecond of GPU cost** specifically for Wild Pet Sanctuary's compact `58 m` sanctuary scale and close-up pet camera.

### Rank 1 — Foliage & Trees: Real Branching Trunks + Alpha-to-Coverage Leaf Cards + Rim Impostors
* **Why #1**: Replacing `blob()` icospheres with branching trunks and layered leaf cards transforms silhouettes, dappled canopy shadows, and sky-through-leaves depth immediately.
* **Techniques**:
  * **Hero woodland trees (`~80–120` instances)**: Branching geometry with PBR bark maps + clustered leaf cards using `alphaTest: 0.5` + `alphaToCoverage = true` (eliminates harsh cutout aliasing on MSAA). Transfer **spherical/radial canopy normals** onto leaf cards (offsetting each vertex normal toward the canopy center) plus view-dependent **subsurface scattering (SSS)** backlighting (already partially started in `windify()` L106–108, upgrade with thickness/tip weight). Use **two-tier wind**: slow trunk sway (`y²`) + high-frequency leaf flutter (`sin(time + vertexHash)`).
  * **Perimeter rim forest (`r = 46..75 m`, ~60–150 trees)**: Bake **Octahedral Impostors** (hemisphere atlas of albedo + normal + depth, 2 triangles/tree) so the horizon looks densely forested at near-zero vertex cost.
  * **Instancing & LOD**: Group tree variants via `@three.ez/instanced-mesh` (`InstancedMesh2`) for per-instance frustum culling, BVH raycasting (replaces manual `occluders` checks), and automatic LOD (full mesh → simplified card mesh → octahedral impostor), or Three.js core `THREE.BatchedMesh` for multi-species draw-call merging.
* **Libraries / Assets (License & Cost)**:
  * **Free / MIT**: [`@dgreenheck/ez-tree`](https://github.com/dgreenheck/ez-tree) (`npm i @dgreenheck/ez-tree`, MIT, $0) — procedural Oak, Ash, Aspen, Pine presets, 50+ params, GLB export, built-in wind shader, compatible with Three.js r187 (verify GLB export pipeline if runtime generation peer-deps lag). Alternative procedural JS: [`proctree.js`](https://github.com/supereggbert/proctree.js) (zlib/free, older/simpler).
  * **Free / MIT Instancing & Impostors**: [`@three.ez/instanced-mesh`](https://www.npmjs.com/package/@three.ez/instanced-mesh) (MIT, $0, supports r170+ including r187), [`agargaro/octahedral-impostor`](https://github.com/agargaro/octahedral-impostor) (MIT, $0), core `THREE.BatchedMesh` (MIT, built into `three@0.187.0`), [`three-mesh-bvh`](https://github.com/gkjohnson/three-mesh-bvh) (MIT, $0). Note on [`three-gpu-pathtracer`](https://github.com/gkjohnson/three-gpu-pathtracer) (MIT, $0): best used offline/in a dev script to path-trace high-AO octahedral impostor atlases, not at runtime in this app.
  * **Paid option**: **SpeedTree** (Unity) — Indie ~$19/mo (~$199/yr, <$100k rev), Pro $499–$899/yr ([SpeedTree](https://store.speedtree.com/)). **Best Free Alternative**: `@dgreenheck/ez-tree` (procedural GLB/runtime) + **Blender** (GPL, $0) with **MTree** or built-in **Sapling Tree Gen** + **Poly Haven CC0** foliage/bark textures ([polyhaven.com/textures](https://polyhaven.com/textures)).
* **Perf Cost**: `~1.0–1.8 ms` GPU for ~100 instanced card trees (4–6 draw calls with `InstancedMesh2`, `~2k–4k` tris/hero tree, `2` tris/rim impostor); `~4–6 MB` VRAM (KTX2 bark + leaf atlas).
* **Integration Point**: Replace `oak/birch/pine/willow` builders in `WorldBuilder.ts:735–831` (`buildTrees()`). Split trunk material (opaque PBR bark) and leaf material (alpha-to-coverage + upgraded `windify()` + `customDepthMaterial` so shadows match wind sway & leaf alpha). Keep `this.obstacles` and `this.occluders` registration at L797, L829.

### Rank 2 — Terrain PBR: Height-Blended 4-Biome Splatting + Triplanar Cliffs + Anti-Tiling
* **Why #2**: Ground fills 40–60% of every frame and sits directly behind animals in pet close-ups. Real micro-normals, pebble/soil roughness breakup, and crisp height-blended transitions eliminate the "smooth painted clay" look.
* **Techniques**:
  * **4-Layer Splat + Height Blending**: Bake existing `biomeWeights()` + `pathDistance()` + `shore` elevation (`WorldBuilder.ts:394–411`) into a single `512×512` RGBA splat texture (`R=meadow grass/soil`, `G=woodland moss/litter`, `B=ridge sandstone`, `A=path gravel/shore sand`). Blend layers using **height-based blending**: `w_i = max(0, splat_i + height_i - maxH + contrast)` so rocks/pebbles poke cleanly through soil instead of linearly smearing.
  * **Triplanar Projection on Slopes**: Compute `triBlend = pow(abs(vWorldNormal), 4.0)` and apply triplanar UV projection **only** where `vWorldNormal.y < 0.78` (ridge stepped ledges at L277–279), avoiding 3× texture reads on flat meadow ground.
  * **Stochastic / Anti-Tiling (Hex-Tiling or Dual-Scale Macro/Micro)**: Blend a rotated/offset macro sample (`0.15×` UV) with micro detail (`1.0×` UV) or lightweight 2-tap **hash-offset stochastic tiling** (Deliot & Heitz / Inigo Quilez technique) to kill repeating patterns from roam altitude.
  * **Channel Packing**: Pack `Albedo (RGB) + Height (A)` in one KTX2 texture and `Normal (RG, reconstruct Z) + Roughness (B) + AO (A)` in a second—only **2 texture units per terrain layer** (8 total for 4 layers, well under WebGL2's 16-unit minimum). Keep existing damp shoreline darkening & `roughness = 0.2` (`L435–437`).
  * *Why NOT Virtual Texturing?* Virtual/clipmap texturing shines on multi-kilometer terrains; for a `240 m` terrain with 4 biomes, height-blended packed splat arrays/atlases are simpler, faster, and need zero page-table indirection.
* **Libraries / Assets (License & Cost)**:
  * Pure GLSL `onBeforeCompile` on `MeshStandardMaterial` (MIT, $0, zero deps, full `r187` PCF shadow & IBL compatibility).
  * **Free CC0 Textures**: **Poly Haven** (`CC0`, $0 — [polyhaven.com/textures](https://polyhaven.com/textures): `aerial_grass_rock`, `forest_leaves_02`, `sandstone_cracks`, `gravel_road`) & **ambientCG** (`CC0`, $0 — [ambientcg.com](https://ambientcg.com): `Grass004`, `Ground068`, `Moss002`, `Rock035`).
* **Perf Cost**: `~0.6–1.1 ms` GPU (branching triplanar only on steep slopes keeps flat fragments at 8–10 texture fetches); `~6–10 MB` VRAM for 4× `1024²` KTX2 PBR sets.
* **Integration Point**: `WorldBuilder.ts:382–445` (`buildTerrain()`). Replace the vertex-color + `tNoised` `onBeforeCompile` hook (L414–441) with a packed splat `DataTexture` generated from the exact same `biomeWeights()` / `pathDistance()` loop (L394–411), keeping `heightAt()` unchanged.

### Rank 3 — Realistic HDRI IBL + Upgraded Sky & Volumetric Cloud Layer
* **Why #3**: PBR materials (bark, rock, water, animal eyes/fur) are only as realistic as the environment map lighting them. Replacing the synthetic 2-color gradient PMREM (`L1062–1097`) with real captured HDRIs transforms metallic/roughness contrast and bounce light across all 3 moods immediately.
* **Techniques**:
  * **Real HDRI IBL (1 per mood)**: Load 3 lightweight `1K` `.hdr` or `.exr` (or ultra-fast `.ktx2` / RGBE) sky maps via `RGBELoader`/`EXRLoader` → `PMREMGenerator.fromEquirectangular()` once at init (lazy-load non-active moods to keep first paint fast). Keep `scene.environmentIntensity` fade on mood switch (`L1120, L1164–1167`).
  * **Physical Sky + Atmospheric Scattering**: Upgrade `buildSky()` using Three.js core [`Sky.js`](https://github.com/mrdoob/three.js/blob/master/examples/jsm/objects/Sky.js) (Preetham/Hosek-style Rayleigh + Mie scattering) for Daylight & Golden Hour + procedural starfield/moon layer for Moonlight.
  * **Volumetric Clouds (Two Tiers)**:
    * *Recommended for WebGL2 / Iris Xe*: **Half-resolution 3D-noise raymarched cloud slab** (`16–24` primary steps + 4 sun light-march steps + dual-lobe Henyey-Greenstein silver lining + blue-noise jitter + `Data3DTexture` Worley-Perlin noise) rendered into a `0.5×` render target (or directly in the sky dome fragment shader with `16` steps and early-out, no post-processing needed!).
    * *High-end / Future WebGPU option*: [`@takram/three-atmosphere`](https://www.npmjs.com/package/@takram/three-atmosphere) + [`@takram/three-clouds`](https://www.npmjs.com/package/@takram/three-clouds) (MIT, $0) — Bruneton atmospheric scattering, Beer Shadow Maps, temporal cloud upscaling, crepuscular rays. **Caution**: requires `postprocessing` (`EffectComposer`) on WebGL2 and has known peer/TSL churn across `r185–r187`; heavier than needed for a 58 m park unless migrating to WebGPU/TSL.
* **Libraries / Assets (License & Cost)**:
  * **Poly Haven HDRIs** (`CC0`, $0 — [polyhaven.com/hdris](https://polyhaven.com/hdris)): e.g. `kloofendal_48d_partly_cloudy_puresky` (Daylight), `sunflowers_puresky` or `golden_bay` (Golden Hour), `moonless_golf` or `dikhololo_night` (Moonlight). Free API at `https://api.polyhaven.com/assets?t=hdris`.
  * `three/examples/jsm/objects/Sky.js` & `RGBELoader.js` (MIT, built into `three@0.187.0`).
  * `@takram/three-atmosphere` / `@takram/three-clouds` (MIT, $0, [github.com/takram-design-engineering/three-geospatial](https://github.com/takram-design-engineering/three-geospatial)).
* **Perf Cost**: HDRI PMREM = `0.0 ms` per frame (one-time ~15 ms bake per mood, ~1–2 MB VRAM); 16-step `Data3DTexture` sky-dome clouds = `~0.4–0.9 ms` GPU (vs `~2–4 ms` for full `@takram/three-clouds`).
* **Integration Point**: `WorldBuilder.ts:329–378` (`buildSky()`) and `WorldBuilder.ts:1062–1097` (`bakeEnvironment()`). Swap `envMaps[mode]` population to `pmrem.fromEquirectangular(hdrTex)` while preserving the `envFade` swap logic at L1164–1167.

### Rank 4 — AAA GPU-Instanced Grass (SimonDev / Al-Ro / Nitash Techniques)
* **Why #4**: Wild Pet Sanctuary already has 22k instanced 3-blade tufts with animal parting (`L851–908`), which is a great start, but flat `(0,1,0)` normals and uniform sine sway make the meadow look matte and mechanical in close-up pet shots.
* **Techniques** (combining SimonDev's *Ghost of Tsushima* breakdown [`Quick_Grass`](https://github.com/simondevyoutube/Quick_Grass), [`al-ro` grass](https://al-ro.github.io/projects/grass/), and [`Nitash-Biswas/grass-shader-glsl`](https://github.com/Nitash-Biswas/grass-shader-glsl)):
  * **Curved-Blade Normal Trick**: Compute blade tangent/normal along the quadratic bend curve, then **tilt normals left/right across blade width** (`±0.35` along tangent) to simulate a rounded/V-shaped cross-section, and **blend 45% toward terrain normal** (`mix(bladeNormal, terrainNormal, 0.45)`). Result: silky anisotropic-like sun sheen across the meadow without harsh dark backfaces.
  * **View-Space Thickening**: Slightly widen grazing-angle blades (`abs(dot(bladeRight, viewDir))`) so blades seen edge-on don't vanish into noisy 1-pixel shimmer.
  * **2D World Wind Field Texture**: Replace 2-sine sway (`L117`) with a scrolling tileable noise texture (or 2-octave simplex curl) sampling wind direction + gust patches, creating visible rolling "waves" across the meadow, plus **cloud/gust tint darkening** where wind bends blades down.
  * **Clumping + Multi-LOD Density**: Store per-instance clump center (Voronoi cell) so neighboring blades lean coherently and share dry/lush tint; switch to **chunked `InstancedMesh2` patches** (e.g. `4×4` grid chunks with per-chunk frustum culling + 2 geometry LODs: 7-vert curved blade near camera/focus `<18 m`, 3-vert triangle blade `18–38 m`), scaling smoothly to **60k–100k blades** at the same or lower GPU cost than 22k unculled tufts.
  * **Root AO + Terrain Color Match**: Sample the terrain splat/macro color at each blade root and multiply root luminance by `smoothstep(0.0, 0.35, vHeight)` so grass seamlessly merges into the ground texture.
* **Libraries / Assets (License & Cost)**:
  * Reference implementations: [`simondevyoutube/Quick_Grass`](https://github.com/simondevyoutube/Quick_Grass) (MIT, $0), [`Nitash-Biswas/grass-shader-glsl`](https://github.com/Nitash-Biswas/grass-shader-glsl) (GitHub open source, $0), [`al-ro`](https://al-ro.github.io/projects/grass/) (educational reference, $0).
  * Chunk culling/LOD via `@three.ez/instanced-mesh` (MIT, $0) or 16 static `THREE.InstancedMesh` tiles (zero deps).
* **Perf Cost**: `~0.8–1.5 ms` GPU for 60k–80k chunk-culled blades (fewer off-screen vertices than current single unculled `MAXG = 22000` mesh).
* **Integration Point**: `WorldBuilder.ts:96–144` (`windify()`) and `WorldBuilder.ts:851–908` (`buildGroundCover()`). Preserve `groundShared.uAnimals` parting & pet sightline clearing (`L119–132, L1144–1154`) and `GRASS_FADE` (`L93, L133–137`).

### Rank 5 — Photogrammetry CC0 Rocks, Boulders & Mossy Logs
* **Why #5**: Ridge biome boulders and shore pebbles (`L638–731`) are hero foreground props; replacing displaced icospheres with decimated photogrammetry scans + triplanar moss lifts geological realism enormously.
* **Techniques**:
  * Import **3–4 CC0 scanned rock/boulder meshes** (decimated to `800–2,000` tris each via Blender/gltf-transform, Meshopt-compressed `.glb`, KTX2 normal+ORM+albedo) and **1 scanned mossy log**.
  * Inject a **world-space upward moss/lichen & dirt-skirt shader** (`onBeforeCompile`): blend moss PBR where `worldNormal.y > 0.55` modulated by world noise, and darken/blend base contact within `0.18 m` of `heightAt(x,z)` to ground boulders naturally into terrain.
  * Add **micro-detail normal map** tiled in world space so scaled-up ridge ledges (`big * 1.3`, L685) stay crisp in close-up without needing 4K textures per rock.
* **Libraries / Assets (License & Cost)**:
  * **Poly Haven 3D Models** (`CC0`, $0 — [polyhaven.com/models](https://polyhaven.com/models): `boulder_01`, `moss_covered_rock_01`, `namaqualand_boulder_02`, `tree_stump_01`, `dead_tree_trunk_01`).
  * **Quixel Megascans on Fab**: Now **100% free** under the **Fab Standard License** ([fab.com](https://www.fab.com/)). **Critical legal caveat**: Fab Standard *forbids committing raw/extractable assets to public/open-source repos*! Only use Megascans in closed/compiled web builds; for open repos, stick to **Poly Haven CC0** & **ambientCG CC0**.
* **Perf Cost**: `~0.2–0.4 ms` GPU (still 3–4 `InstancedMesh` draw calls, ~30–50 total boulder instances); `~3–5 MB` VRAM (shared KTX2 rock atlas/textures).
* **Integration Point**: `WorldBuilder.ts:638–731` (`rockGeometry()`, `buildRocks()`) and `L832–846` (mossy logs). Swap procedural `variants` array (L669) with loaded GLB geometries while keeping exact placement loops & `this.obstacles`/`this.occluders`.

### Rank 6 — Realistic Lily Pond: Planar Reflections + Dual Normal Maps + Depth Refraction
* **Why #6**: The pond (`r ≈ 14.5 m`) already has Beer-Lambert absorption, swim ripples, shoreline foam, and caustics (`L449–559`), which is strong—its glaring missing piece is **real reflections** of surrounding willows, sky clouds, and swimming animals, plus **refracted seabed distortion**.
* **Techniques**:
  * **Half-Resolution Planar Reflection** (only rendered when the pond is inside the camera frustum!): Use a mirrored camera (like Three.js [`Reflector.js`](https://github.com/mrdoob/three.js/blob/master/examples/jsm/objects/Reflector.js) / [`Water.js`](https://github.com/mrdoob/three.js/blob/master/examples/jsm/objects/Water.js)) at `512×512` (or `0.5×` viewport), culling grass/pollen layers (`camera.layers`) so reflection pass costs `<0.5 ms`. Sample with normal-perturbed projective UVs and blend via Schlick Fresnel (`L493`).
  * **Dual Scrolling Water Normal Maps** (like `Water2.js` flow-map concept): Replace the 3 sine waves (`L478–480`) with two scrolling tileable CC0 water normal maps at different scales/speeds, layered **on top of** the existing animal swim-ripple rings (`L484–490`).
  * **Refraction & Caustics**: Either copy the opaque scene before drawing water (single pre-water blit when pond is visible, ~0.3 ms) for true **screen-space refraction** of submerged pebbles & swimming feet + depth-buffer shoreline intersection, OR keep the zero-extra-pass vertex `aDepth` (`L525`) with a fake refracted bed lookup if GPU headroom is tight.
  * *Why NOT WebGPU FFT Ocean?* FFT ocean spectra target deep open oceans; a sheltered `15 m` lily pond looks far more convincing with crisp planar tree reflections, gentle capillary normal maps, and interactive swim ripples.
* **Libraries / Assets (License & Cost)**:
  * Reference/reusable core addons: [`Water.js`](https://github.com/mrdoob/three.js/blob/master/examples/jsm/objects/Water.js), [`Water2.js`](https://github.com/mrdoob/three.js/blob/master/examples/jsm/objects/Water2.js), [`Reflector.js`](https://github.com/mrdoob/three.js/blob/master/examples/jsm/objects/Reflector.js) (MIT, built into `three@0.187.0`).
  * Open-source references: [`achrefelouafi/WaterThreeJS`](https://github.com/achrefelouafi/WaterThreeJS) (SSR + Beer-Lambert refraction), [`VictorZakharov/beautiful-water`](https://github.com/VictorZakharov/beautiful-water) (projective reflection/refraction + GGX sun glitter).
* **Perf Cost**: `~0.5–0.9 ms` GPU **only when pond bounding sphere is in frustum** (`0.0 ms` when roaming meadow/ridge); `~1.5 MB` VRAM (`512²` reflection RT + `512²` normal map).
* **Integration Point**: `WorldBuilder.ts:449–531` (`buildWater()`) + frustum-gated pre-render hook in `SanctuaryEngine.ts` before main `renderer.render()`. Keep `aDepth`, swim ripples (`groundShared.uAnimals`), and lily pad/flower instancing (`L532–558`, upgrade lily pads with a CC0 leaf texture + subtle wave bobbing).

### Rank 7 — Exponential Height Fog & Aerial Perspective (Sun In-Scattering)
* **Why #7**: `THREE.Fog(color, 38, 135)` (`L234`) applies uniform flat color by linear distance, washing out nearby contrast while leaving a harsh seam at the horizon. Height fog + aerial perspective creates lush valley mist over the pond and golden-hour sun haze with almost zero GPU cost.
* **Techniques**:
  * Patch `THREE.ShaderChunk.fog_fragment` / `fog_pars_fragment` (just like `SanctuaryEngine.ts:23` patches AgX) or inject via a shared helper across terrain/foliage/water/rock materials:
    * **Analytical Exponential Height Fog**: Integrates density `exp(-heightFalloff * y)` along the camera-to-fragment ray (`Inigo Quilez` closed-form formula), creating ground-hugging morning/moonlight mist in the pond basin (`y < 0`) while keeping hilltops crisp.
    * **Directional Mie In-Scattering**: Blend fog color toward warm `uSunColor` via `pow(max(dot(viewDir, sunDir), 0.0), 8.0)`—huge realism leap in Golden Hour mood (`MOODS.golden`).
    * **Sky-Horizon Color Sync**: Sample the same horizon/zenith gradient as `buildSky()` so distant ridge silhouettes melt seamlessly into the sky with zero hard seam.
* **Libraries / Assets (License & Cost)**: Pure GLSL shader chunk (~25 lines, MIT / in-house, $0, zero post-processing pass required—100% MSAA & fur-safe).
* **Perf Cost**: `<0.15 ms` GPU, `0 MB` VRAM.
* **Integration Point**: Replace `scene.fog = new THREE.Fog(...)` (`WorldBuilder.ts:234`, `L1121`) with a shared `fogShared` uniform block updated in `applyMood()` (`L1112–1134`) and patched into `THREE.ShaderChunk.fog_fragment`.

### Rank 8 — Cascaded Shadow Maps (CSM) for Wide Roam + Crisp Pet Close-Up Shadows
* **Why #8**: Currently `WorldBuilder.ts:224–231, 1173–1186` uses one `2048²` shadow map snapped to `±26 m` in roam mode (cleverly tightening to `±4.5 m` in pet mode). While roaming, woodland/ridge trees beyond `26 m` suddenly pop out of shadow, and `±26 m` texels (`~2.5 cm`) blur fine leaf-card dappled shadows.
* **Techniques**:
  * Replace the single directional light shadow with 2–3 **Cascaded Shadow Maps** (`three/addons/csm/CSM.js`, `practical` split mode, `maxFar: 85`, `shadowMapSize: 1024` or `2048` on desktop / `2 cascades × 1024` on mobile, `csm.fade = true`).
  * In pet mode, clamp `csm.maxFar` down (or keep cascade 0 ultra-tight around the focused animal) so close-up finger/fur shadows stay razor sharp while background woodland trees still cast dappled shadows!
  * Add **`customDepthMaterial`** for alpha-tested leaf cards and wind-swaying foliage so shadows animate smoothly with the wind and cast lacy leaf patterns instead of solid blocks.
* **Libraries / Assets (License & Cost)**: Core addon [`three/examples/jsm/csm/CSM.js`](https://github.com/mrdoob/three.js/blob/master/examples/jsm/csm/CSM.js) (MIT, built into `three@0.187.0`, $0).
* **Perf Cost**: `~0.8–1.5 ms` GPU for 3 cascades (desktop) / `~0.5 ms` for 2 cascades (integrated/mobile); `~8–16 MB` VRAM.
* **Integration Point**: `WorldBuilder.ts:224–233` (`this.sun`), `WorldBuilder.ts:1172–1186` (update loop). Note: `csm.setupMaterial(mat)` uses `onBeforeCompile`, so chain it carefully with custom `windify()` / terrain `onBeforeCompile` hooks (or compose both inside a single `onBeforeCompile` wrapper).

### Rank 9 — Textured Wildflowers, Ferns, Reeds, & Landmarks (Bench, Blanket, Stepping Stones)
* **Why #9**: Daisies, buttercups, ferns, reeds, bench, and stepping stones (`L563–634, L909–1008`) are seen up close near animals. Swapping flat vertex colors for a single **1K KTX2 Botanical & Prop Atlas** (alpha-cutout fern frond, reed blade, daisy/buttercup petals, weathered wood planks, mossy stone) adds crisp botanical silhouettes at virtually zero extra draw calls.
* **Libraries / Assets (License & Cost)**: **Poly Haven** & **ambientCG** (`CC0`, $0 — wood planks, stone, leaf/fern atlases); **Quaternius** ([quaternius.com](https://quaternius.com/), `CC0`, $0 — lightweight botanical meshes if needed).
* **Perf Cost**: `<0.2 ms` GPU; `~1–2 MB` VRAM (1 shared KTX2 atlas).
* **Integration Point**: `WorldBuilder.ts:563–634` (`buildLandmarks()`) and `WorldBuilder.ts:909–1008` (`buildGroundCover()`).

### Rank 10 — Subtle Post-Processing / Atmospheric Polish (Optional, Gated by GPU Tier)
* **Why #10 (last)**: Award-winning nature WebGL sites (Lusion, Coastal World, Bruno Simon, Active Theory) unify scenes with subtle bloom (on water sun glints & fireflies), atmospheric vignette, and color grading—**but** Wild Pet Sanctuary already runs `AgXToneMapping` + Blender Punchy look (`SanctuaryEngine.ts:23–28`) + alpha-to-coverage MSAA fur. Adding `EffectComposer` carelessly either disables MSAA (ruining fur shells!) or doubles fill-rate cost via multisampled half-float FBOs.
* **Technique**: Only enable via `pmndrs` [`postprocessing`](https://github.com/pmndrs/postprocessing) (Zlib, $0, `multisampling: 4`, HalfFloat RT) on discrete desktop GPUs for selective mipmap bloom (fireflies, water specular glint, sun disc) and subtle sun-shaft screen-space god rays; keep **off by default on integrated/mobile GPUs**.

---

## 3. Actionable Shader Recipes (Drop-In for `three@0.187.0` WebGL2)

These three forward-rendered GLSL patterns deliver the highest visual jump per line of code while keeping MSAA alpha-to-coverage fur intact.

### A. Height-Blended 4-Layer Terrain + Slope-Gated Triplanar (`buildTerrain()`)
Pack each biome layer into `tAlbedoHeight` (`RGB = sRGB albedo, A = height`) and `tNormRoughAO` (`RG = normal XY, B = roughness, A = AO`). Only pay the 3× triplanar cost on steep ridge ledges (`vWorldNormal.y < 0.78`):

```glsl
vec4 sampleLayer(sampler2D tex, vec3 wp, vec3 wn, float scale) {
  if (wn.y > 0.78) return texture2D(tex, wp.xz * scale); // fast path: ~85% of sanctuary
  vec3 b = pow(abs(wn), vec3(4.0));
  b /= max(b.x + b.y + b.z, 1e-4);
  return texture2D(tex, wp.yz * scale) * b.x
       + texture2D(tex, wp.xz * scale) * b.y
       + texture2D(tex, wp.xy * scale) * b.z;
}
vec4 heightBlendWeights(vec4 splat, vec4 heights, float contrast) {
  vec4 h = heights + splat;
  float maxH = max(max(h.r, h.g), max(h.b, h.a)) - contrast;
  vec4 w = max(h - maxH, vec4(0.0)) * step(0.001, splat);
  return w / max(w.r + w.g + w.b + w.a, 1e-4);
}
```
*Tip*: Combine with a 2-tap macro/micro UV mix (`mix(sample(uv), sample(uv * 0.23 + 0.37), 0.35)`) to break up repetition from high roam camera angles without paying 4-tap stochastic cost.

### B. Curved-Blade Grass Normal & View-Space Thickening (`buildGroundCover()`)
Replace the flat `N.push(0, 1, 0)` (`WorldBuilder.ts:866`) with a local blade curve tangent + cross-width normal tilt, blended with the terrain normal so blades catch sunlight realistically without turning black when bent away:

```glsl
// Vertex shader: widen edge-on blades slightly so grazing blades never shimmer out
float edgeDot = abs(dot(bladeRightWorld, normalize(cameraPosition - wpos.xyz)));
float widen = mix(1.45, 1.0, smoothstep(0.0, 0.35, edgeDot));
localPos.x *= widen;

// Curve normal: tilt +-0.35 across blade width (vSide in [-1, 1]) for rounded ribbon sheen
vec3 curvedN = normalize(mix(bladeNormal, terrainNormal, 0.45) + bladeRightWorld * (vSide * 0.35));
// Fragment: ground-contact root AO + sun-through-blade SSS
diffuseColor.rgb *= mix(0.42, 1.0, smoothstep(0.0, 0.38, vHeight));
```

### C. Analytical Exponential Height Fog + Mie Sun Haze (`ShaderChunk.fog_fragment`)
Drop-in replacement for linear `THREE.Fog` (`WorldBuilder.ts:234`), zero extra render passes:

```glsl
// Reconstruct ray from cameraPosition to vFogWorldPos
vec3 ray = vFogWorldPos - cameraPosition;
float dist = length(ray);
vec3 rDir = ray / max(dist, 1e-4);
float b = uFogHeightFalloff; // e.g. 0.14 (pools gently in pond basin y < 0)
float optical = uFogDensity * exp(-(cameraPosition.y - uFogBaseY) * b)
              * (1.0 - exp(-dist * rDir.y * b)) / (abs(rDir.y * b) + 1e-4);
float fogAmt = 1.0 - exp(-clamp(optical, 0.0, 8.0));
float sunAmt = pow(max(dot(rDir, uSunDir), 0.0), 8.0);
vec3 fogCol = mix(uFogColor, uSunColor, sunAmt * uFogSunScatter * (1.0 - uNight));
gl_FragColor.rgb = mix(gl_FragColor.rgb, fogCol, clamp(fogAmt, 0.0, 0.92));
```

---

## 4. Recommended 100% Free Stack & CC0 Asset List

### A. Packages & Core Three.js r187 Addons (All Free / Permissive)

| Need | Package / Module | License & Cost | Three r187 Compat | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Procedural Trees** | [`@dgreenheck/ez-tree`](https://www.npmjs.com/package/@dgreenheck/ez-tree) | MIT · **$0** | Yes (or offline GLB export via [eztree.dev](https://www.eztree.dev/)) | Best free SpeedTree alternative; Oak, Pine, Aspen, Bush presets. |
| **Instancing + LOD + BVH** | [`@three.ez/instanced-mesh`](https://www.npmjs.com/package/@three.ez/instanced-mesh) | MIT · **$0** | Yes (`InstancedMesh2`) | Per-instance frustum culling, multi-LOD, BVH raycasting. |
| **Octahedral Impostors** | [`agargaro/octahedral-impostor`](https://github.com/agargaro/octahedral-impostor) | MIT · **$0** | Experimental (WebGL/TSL) | 2-tri distant rim trees; pairs with `InstancedMesh2`. |
| **Core Multi-Mesh Batching** | `THREE.BatchedMesh` (`three`) | MIT · **$0** | Native r187 | Merge rock/shrub/tree variants into 1 draw call. |
| **Physical Sky & Water** | `three/examples/jsm/objects/Sky.js`, `Reflector.js`, `Water2.js` | MIT · **$0** | Native r187 | Use `Sky` for atmosphere, `Reflector` pattern for pond planar reflections. |
| **Cascaded Shadows** | `three/examples/jsm/csm/CSM.js` | MIT · **$0** | Native r187 | 2–3 cascades for wide roam + tight pet shadows. |
| **Texture & Mesh Compression** | `KTX2Loader` + `MeshoptDecoder` (`three`) + [`@gltf-transform/cli`](https://gltf-transform.dev/) | MIT · **$0** | Native r187 | Build-time ETC1S/UASTC KTX2 + Meshopt GLB optimization. |
| **Volumetric Sky (Optional)** | [`@takram/three-atmosphere`](https://github.com/takram-design-engineering/three-geospatial) + `@takram/three-clouds` | MIT · **$0** | Caution on r187 WebGL/TSL | Pin `three` version or defer until WebGPU migration. |

### B. Free CC0 Asset Sources (Safe for Open-Source Repos & Commercial WebGL)

| Category | Source & URL | License & Cost | Recommended Specific Assets for This Project |
| :--- | :--- | :--- | :--- |
| **HDRIs (3 Moods)** | [Poly Haven HDRIs](https://polyhaven.com/hdris) (`api.polyhaven.com`) | **CC0** · $0 | 1K `.hdr` for Daylight (`kloofendal_48d_partly_cloudy_puresky`), Golden (`golden_bay` / `sunflowers_puresky`), Moonlight (`dikhololo_night`). |
| **Terrain PBR Maps** | [Poly Haven Textures](https://polyhaven.com/textures) & [ambientCG](https://ambientcg.com/) | **CC0** · $0 | 4 packed `1024²` KTX2 sets: Meadow (`Grass004`), Woodland (`forest_leaves_02` + `Moss002`), Ridge (`sandstone_cracks` / `Rock035`), Shore/Path (`Ground068` / `gravel_road`). |
| **Scanned Rocks & Logs** | [Poly Haven 3D Models](https://polyhaven.com/models) | **CC0** · $0 | 3–4 decimated boulders (`boulder_01`, `moss_covered_rock_01`, `namaqualand_boulder_02`) + 1 mossy log (`dead_tree_trunk_01`). |
| **Bark & Leaf Atlases** | [ambientCG Bark](https://ambientcg.com/list?q=bark), [ShareTextures](https://www.sharetextures.com/), [3DTextures](https://3dtextures.me/) | **CC0** · $0 | Oak/birch/pine bark PBR + leaf/fern alpha cards (or `@dgreenheck/ez-tree` built-in MIT leaf cards). |
| **Stylized/Lightweight 3D** | [Quaternius](https://quaternius.com/) | **CC0** · $0 | Ultimate Nature Pack (useful as low-poly LOD1/LOD2 templates or botanical reference). |
| **Megascans (Conditional)** | [Quixel Megascans on Fab](https://www.fab.com/) | **Fab Standard** · $0 | Entire ~23k library is now **permanently free** for any engine, **BUT** Fab Standard prohibits committing raw/extractable assets to public GitHub repos. Use Poly Haven/ambientCG CC0 instead if repo is public. |

### C. What Award-Winning Nature WebGL Sites Actually Do
Production breakdowns of studios like **Lusion**, **Active Theory**, **Coastal World**, and **Bruno Simon** converge on five pragmatic rules:
1. **Few draw calls, heavy instancing**: Merge/instance everything (`<60` total draw calls for the whole world); offload wind/sway/ripples 100% to vertex shaders.
2. **Baked lighting + smart fakes over brute force**: Real HDRI PMREM + baked AO in vertex colors/maps + fake canopy spherical normals beat expensive dynamic GI.
3. **Aggressive asset compression**: 100% KTX2 (Basis Universal) textures + Meshopt/Draco GLBs; initial load target `<5–8 MB`.
4. **Frustum-gated secondary passes**: Render water planar reflections only when water is visible, at `0.5×` res, with grass/particles culled from the reflection layer.
5. **Atmosphere unifies everything**: Matching terrain macro-color to grass roots, sky horizon color to height fog, and sun glare to water Fresnel makes medium-poly assets read as photorealistic.

---

## 5. Pitfalls, Target Budgets & WebGPU Forward Path

### Target Performance & Memory Budget (Wild Pet Sanctuary)

| Metric | Current Baseline | Upgraded Target (Desktop) | Upgraded Target (Iris Xe / Mobile) |
| :--- | :--- | :--- | :--- |
| **World Draw Calls** | ~20 | **35–55** (instanced/batched) | **30–45** |
| **Environment GPU Time** | ~1.5–2.5 ms | **3.5–5.5 ms** (leaves headroom for 20-shell fur) | **2.5–4.0 ms** (adaptive tier) |
| **Environment VRAM** | ~4 MB | **≤ 45 MB** (KTX2 + CSM + pond RT) | **≤ 28 MB** (`512²` KTX2, 2× CSM, `256²` pond RT) |
| **Initial Download (Brotli)** | ~0 KB assets | **≤ 4–6 MB** first paint (+ lazy non-active HDRIs) | **≤ 3–4 MB** first paint |
| **Grass Instances** | 22k tufts (unculled) | **60k–80k** chunk-culled blades (2 LODs) | **20k–30k** chunk-culled blades |

### 1. Texture & VRAM Budget (Mobile & Integrated GPU Killer)
* **The Uncompressed Trap**: A single `2048²` PNG/JPG decodes to **~21 MB VRAM** with mipmaps (`4` PBR maps = **~84 MB** for ONE material!). iOS Safari & budget Android tabs silently lose WebGL context around **250–350 MB** total GPU memory.
* **Fix — Mandatory KTX2 / Basis Universal Pipeline**:
  * Compress **albedo / AO / splat** with **ETC1S** (`~0.5 B/px`, tiny download); compress **normal / roughness / metallic** with **UASTC + Zstd** (`~1 B/px`—never use ETC1S on normal maps, it causes blocky lighting artifacts).
  * Build command: `gltf-transform uastc in.glb tmp.glb --slots "normalTexture,metallicRoughnessTexture" --zstd 18 && gltf-transform etc1s tmp.glb out.glb --quality 255`.
  * **Hard Target Budget for Wild Pet Sanctuary**: **≤ 45 MB VRAM** for all environment textures (`4× 1K` terrain layers ≈ `8 MB`, `4` tree bark+leaf atlases ≈ `6 MB`, `3` rock sets ≈ `4 MB`, `3× 1K` HDRIs ≈ `5 MB`, water RT + normal ≈ `2 MB`, shadow cascades ≈ `12 MB`, fur/animals ≈ `8 MB`).

### 2. Download Size & First-Paint Latency
* Currently `WorldBuilder.ts` is **0 KB** of external assets (instant boot). Adding raw 4K PBR assets would bloat load time to 40+ MB.
* **Fix**: Cap environment payload at **≤ 6–10 MB gzipped/Brotli total** using `1024²` (desktop) / `512²` (mobile) KTX2 textures and Meshopt-compressed GLBs. Boot immediately with Daylight HDRI + core terrain/rocks (~3–4 MB), and **lazy-load** Golden/Moonlight HDRIs and rim-forest details asynchronously.

### 3. Alpha-to-Coverage Shell Fur vs. Post-Processing & Depth Passes
* `SanctuaryEngine.ts:92–102` relies on WebGL2 default framebuffer **MSAA** so `FurShader.ts`'s alpha-to-coverage fur resolves cleanly (and explicitly sets `background:#000` to prevent premultiplied alpha bleed).
* **Trap**: Inserting a naive `EffectComposer` disables MSAA and makes fur shells look noisy/dithered; enabling 4× MSAA HalfFloat FBOs adds ~2–4 ms on Intel Iris Xe (pushing the 20-shell fur pet view below 60 FPS!).
* **Fix**: Keep **all top 9 upgrades 100% forward-rendered** (zero `EffectComposer` dependency). Reserve optional bloom/god-rays for a detected high-tier GPU setting.

### 4. Shader Compilation Stalls & `onBeforeCompile` Collisions (`three@0.187.0`)
* Combining `CSM.setupMaterial()`, `windify()`, and terrain height-blending via multiple `onBeforeCompile` assignments silently overwrites earlier hooks (each `mat.onBeforeCompile = ...` replaces the previous callback!).
* **Fix**: Compose shader injections in a single pipeline helper with deterministic `customProgramCacheKey()`, and call `renderer.compileAsync(scene, camera)` (supported in `r187`) during loading so the first frame doesn't freeze for 500–1200 ms compiling terrain/foliage shaders.

### 5. Mobile & Integrated GPU Scaling Guardrails
* **Overdraw**: Alpha-tested leaf cards & dense grass blades stack heavy overdraw on mobile TBDR GPUs (Apple/Adreno). Use tight leaf-card cutouts (trim transparent margins in mesh UVs), keep `alphaTest: 0.5` (no `transparent: true` sorting!), and drop grass blade count (`80k → 25k`), reflection RT (`512² → 256²`), and CSM cascades (`3 → 2 × 1024`) when `navigator.hardwareConcurrency <= 4` or mobile UA is detected.
* **WebGL2 Texture Unit Limit**: Many mobile GPUs cap `MAX_TEXTURE_IMAGE_UNITS` at **16**. Three.js reserves units for shadow map + envMap + IBL, leaving ~11–12 units for a single material. Packing terrain PBR into **2 textures per layer (8 units total for 4 biomes + 1 splat = 9 units)** guarantees zero shader-link crashes on mobile.

### 6. `three@0.187.0` WebGL2 vs. Future WebGPU / TSL Migration Note
* **Stay on `WebGLRenderer` for now**: Wild Pet Sanctuary's `FurShader.ts`, `WorldBuilder.ts`, and `SanctuaryEngine.ts` AgX look patch all rely on GLSL `onBeforeCompile` / `ShaderChunk` hooks, and WebGL2 reaches ~99% of mobile + desktop browsers without TSL rewrite overhead.
* **Keep upgrades portable**: All top-9 assets (KTX2 PBR textures, Poly Haven HDRIs, EZ-Tree GLBs, Poly Haven rock GLBs, splat maps) are **100% renderer-agnostic**. If the project later migrates to `WebGPURenderer` + TSL (`three/tsl`), you immediately unlock GPU compute grass culling, `CSMShadowNode`, TSL octahedral impostors, and `@takram/three-clouds/webgpu` without re-authoring any environment assets.

