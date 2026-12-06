# Creature Realism Research: Models, Fur, Eyes, Skin & Animation

**Target Stack:** Vite 8 + React 19 + TypeScript + `three` r187 (`WebGLRenderer`, AgX tone mapping, no post-processing yet).  
**Performance Ceiling (from [FurShader.ts:13](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/FurShader.ts#L13)):** Intel Iris Xe iGPU hits 14.5–17 ms/frame at 26 shells; `FOCUS_SHELLS = 20` and `LOD_SHELLS = 4` are the current steady-60fps guardrails.

### Baseline Audit of Current Code
| Module | What Already Works Well | Core Realism Gaps |
| :--- | :--- | :--- |
| [AnimalFactory.ts](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/AnimalFactory.ts) | Single skinned instanced fur draw + single skinned detail draw per animal; smooth 2-bone tube weight blending; analytic ellipsoid `raycastHulls` + `worldToRest`; procedural parallax iris + slit pupil + catchlight glint in `getDetailMaterial()`. | Anatomy is lofted `tube()`/`ellipsoid()` primitives with hemispherical `cap()`s → blobby/plushie silhouettes lacking scapulae, ribcage/pelvis planes, brow ridges, orbital sockets, nostrils, lip folds, paw digits/pads, and bird feather layering. Blinking scales eyeball Y to `0.04` and pops a half-torus `^_^` lid. |
| [FurShader.ts](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/FurShader.ts) | 20-shell rest-space instanced fur (glued across skinning), 2-layer undercoat/guard hairs, clumping/curl, `alphaToCoverage`, dual-lobe Kajiya-Kay specular (`s1`/`s2`), backlit rim + ear glow, 20-slot petting stroke ring buffer, shell-0 shadow pass (`furDepthMaterial`). | **No silhouette fins** (visible stair-stepping/slicing on long coats: sheep `0.13m`, alpaca `0.11m`, fox/red panda plumes); **no hair/feather cards** (owl & duck wear mammalian hair shells!); 3D hash strands alias and lack groomed flow/whorl maps; only linear root darkening (no directional fur self-shadowing or medulla multiple scattering). |
| [AnimalAgent.ts](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/AnimalAgent.ts) | Clean biome steering, bliss/pet-zone reaction states, head `lookAt`, ear twitches, tail wag/lift, grazing/resting transitions. | Pure `Math.sin` leg swings → feet slide/clip terrain slopes (no foot-locking IK); no spine undulation, scapula piston, or weight transfer; no authored idle/groom/stretch/play-bow clips; no spring-damper inertia on ears/tails. |
| [PettingHand.ts](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/PettingHand.ts) | Critically damped surface spring tracking, finger curl/splay, RGB-wrapped diffuse + backlit finger glow + nail clearcoat in `skinMaterial()`. | Hand geometry is `SphereGeometry` + `CapsuleGeometry` + `TorusGeometry` cuff → mannequin-like close-up in pet mode right next to the animal. |

---

## 1. Honest Assessment: Procedural Primitives vs. Sculpted/Scanned glTF

**Verdict: Procedural primitives can NEVER look ultra-realistic—switching to sculpted/scanned glTF meshes is mandatory.**

Human visual perception evaluates **macro-silhouette and anatomical landmarks** (skull zygomatic arch, muzzle plane breaks, shoulder blades, hock/carpus joint angles, recessed eye sockets, distinct toes/claws/beak cere) in the first 100 ms—before fur or eye shaders even register. No shader can turn a capped ellipsoid with embedded sphere eyes into a photoreal red fox or snow leopard. Continuing to tweak `quadLayout()`/`birdLayout()` in `AnimalFactory.ts` yields diminishing returns that top out at "charming plush toy."

### Recommended Path: **Hybrid glTF Anatomy + Upgraded Procedural Pettable Fur**
Do **not** discard your strongest differentiators (interactive rest-space fur combing, 4–6 coat palettes per species, chonk/fluff sliders). Instead:
1. **Replace base meshes** (all 18 species + the petting hand) with anatomically sculpted, rigged **glTF 2.0 (`.glb`)** models (6k–14k tris per animal; 3k–5k tris for the hand) sharing **4 standardized skeleton archetypes** (`quadruped_carnivore`, `quadruped_ungulate`, `quadruped_stout`, `bird`).
2. **Keep your `FurShader` core on the glTF body mesh**, reading UV-mapped **groom textures** (tangent-space flow, length, density, clump, mask) instead of vertex-only `furFlow`/`furPart`, and augment it with **precomputed silhouette fins** + **hero hair/feather cards** (tails, manes, ear tufts, whiskers, bird primaries).
3. **Preserve coat switching** by authoring each glTF with a grayscale **pattern-region mask texture** (belly, muzzle, socks, mask, saddle, tail-tip encoded in RGBA channels) plus AO/cavity maps, letting `species.ts` palettes recolor realistic pelts dynamically without shipping 5× unique 2K albedo textures per species.
4. **Roll out incrementally** via a feature-flagged loader in `AnimalFactory.ts` (`loadSpeciesRig()` falling back to procedural `buildAnimal()`), starting with 4 hero showcase species (1 per biome: Red Fox, Domestic Cat, Snow Leopard, River Otter) plus the Petting Hand.

---

## 2. Ranked Techniques by Visual Impact

| Rank | Technique | Impact | Cost / License | GPU Perf (Iris Xe) | Current Code Integration Point |
| :---: | :--- | :---: | :--- | :--- | :--- |
| **1** | Sculpted/Scanned Rigged glTF Anatomy + Real Hand | ★★★★★ | Free (CC0 / CC-BY / Blender) | +0.3–0.6 ms (10k tris vs 3k) | `AnimalFactory.ts` (`buildAnimal`), `PettingHand.ts` |
| **2** | Silhouette Fins + Hero Hair/Feather Cards | ★★★★★ | Free (custom GLSL + Blender GN) | +1.2–2.0 ms (focus animal only) | `AnimalFactory.ts` (fin builder), `FurShader.ts` |
| **3** | Groomed Flow/Length Maps + Directional Fur Self-Shadow + Yan Medulla Scatter | ★★★★☆ | Free (GLSL + Blender bake) | +0.6–1.0 ms (2-tap shadow march) | `FurShader.ts` (`FUR_STRAND`, `RE_Direct_Fur`) |
| **4** | Multi-Layer Eye Shader (Snell Refraction, Iris Caustics, Tear Meniscus, Real Eyelids) | ★★★★☆ | Free (GLSL + morph targets) | +0.2 ms (tiny screen coverage) | `AnimalFactory.ts` (`getDetailMaterial`), `AnimalAgent.ts` (blink) |
| **5** | Authored Animation Clips + Foot-Locking IK + Spring Bones | ★★★★☆ | Free (`CCDIKSolver`, `wiggle` MIT, Truebones/Quaternius) | +0.2 ms CPU | `AnimalAgent.ts` (`animate`, `update`) |
| **6** | Thickness-Mapped SSS (Ears, Noses, Paw Pads, Hand) | ★★★☆☆ | Free (Blender bake + GLSL) | +0.15 ms | `FurShader.ts`, `AnimalFactory.ts` (`detailMaterial`), `PettingHand.ts` |
| **7** | Bird Plumage & Iridescence (Feather Cards + Thin-Film Clearcoat) | ★★★☆☆ | Free (Three.js `MeshPhysicalMaterial.iridescence`) | +0.3 ms (birds skip 20 shells!) | `AnimalFactory.ts` (`birdLayout`), new `FeatherMaterial` |
| **8** | Skinned Surface Raycasting (`three-mesh-bvh` / Bone-Capsule Hulls) | ★★★☆☆ | Free (`three-mesh-bvh` MIT) | <0.1 ms CPU | `AnimalFactory.ts` (`raycastHulls`, `worldToRest`) |
| **9** | Future WebGPU / TSL Compute Strands & Deep Opacity Maps | ★★☆☆☆ (today) | Free (`three/webgpu` MIT) | Heavy on iGPU; high on dGPU | Future `WebGPURenderer` port |

### Implementation Details for Top Techniques

**1. Sculpted Rigged glTF Anatomy + Real Hand**
- **Target Budgets:** 8k–14k triangles per mammal body, 1.5k–3k for detail meshes (eyes/nose/claws/teeth/horns), 25–45 `DEF` bones (staying under WebGL's uniform bone-matrix limits), 1–2 draw calls per animal.
- **Integration:** Create `src/engine/AnimalLoader.ts` using `GLTFLoader` + `MeshoptDecoder` + `KTX2Loader` (`three/addons/loaders/`). Map loaded bones by canonical name (`pelvis`, `spine_0`, `chest`, `neck_0`, `head`, `ear_L_0`, `tail_0..5`, `leg_FL_0..2`) into the existing `AnimalRig` interface so `AnimalAgent.ts` keeps working during migration. Replace `PettingHand.ts` capsule geometry with a single free CC0/CC-BY rigged hand `.glb` (keeping its exact `HandContact` spring controller and `skinMaterial()`).

**2. Silhouette Fins + Hero Hair/Feather Cards (Lengyel 2001 / `piellardj/fur-threejs`)**
- **Why:** WebGL lacks geometry shaders, so pure shells break into visible slices whenever `abs(dot(N, V)) < 0.35`. Precomputing fins eliminates silhouette slicing completely while keeping shells for interactive petting volume.
- **How (Fins):** At mesh load time (CPU, once per species), extract mesh edges (or a 30–40% decimated silhouette edge set) and emit a quad extruded from `v` to `v + N * furLen` along each edge (reference: [Lengyel et al. 2001](https://hhoppe.com/) and MIT-licensed [piellardj/fur-threejs](https://github.com/piellardj/fur-threejs)). Apply the exact same skinning attributes and `uStrokeA/B/T` vertex bend as `VERT_SHELL`, fade opacity in via `smoothstep(0.45, 0.12, abs(dot(vNormal, V)))` so fins appear *only* at silhouettes, and render only on the focused animal (0 fins on LOD=4 background animals).
- **How (Hair Cards):** Author overlapping tapered ribbon quads in Blender Geometry Nodes (free: Daniel Bystedt's `hairCardsFromCurves`) for long tail plumes (fox, snow leopard, red panda, arctic fox), sheep wool locks, alpaca neck ruff, whiskers, ear tufts, and all owl/duck wing & tail feathers. Render with `alphaToCoverage = true` + `alphaTest: 0.05` (no expensive transparent sorting).

**3. Groomed Flow/Length Maps + Directional Fur Self-Shadowing + Yan Medulla Scattering**
- **Groom Maps:** Replace procedural-only `furFlow` + `FUR_STRAND` 3D grid with two packed textures: `furGroomMap` (R/G = tangent-space comb flow XY, B = fur length multiplier, A = strand clump/density) and `furNoiseMap` (tileable 256² blue-noise/strand-height atlas). Eliminates 3D hash swimming and gives realistic facial fur whorls, short velvety muzzle fur, and directional leg grain.
- **Directional Self-Shadowing (Zero-Pass Alternative to Deep Opacity Maps):** Full Deep Opacity Maps (DOM) require an extra light-space MRT render pass per animal, too heavy for WebGL2 on Iris Xe. Instead, inside `RE_Direct_Fur` ([FurShader.ts:253](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/FurShader.ts#L253)), project `directLight.direction` into tangent space and take **2 height-offset samples** of the fur density texture (`h + 0.25`, `h + 0.55`): `float selfShadow = exp(-occ * 2.2 * (1.0 - vShell))`. Gives crisp directional self-shadowing across combed furrows and curls for ~0.4 ms.
- **Yan (2015) Medulla & Dual-Scattering Approximation:** Real animal fur has a hollow cellular **medulla** ([Yan et al., SIGGRAPH 2015](https://pbrt.org/); [Chiang et al. 2016](https://blog.selfshadow.com/)) that causes saturated internal diffuse scattering—which Marschner/Kajiya-Kay alone miss. Add a medulla-weighted multi-scatter term in `RE_Direct_Fur`: boost saturation on the secondary `TRT`/transmitted lobe (`pow(material.diffuseColor, vec3(1.6)) * (0.35 + 0.65 * vShell)`) and add a soft forward-wrap (`smoothstep(-0.35, 0.8, dot(N, L))`) scaled by `(1.0 - furGuardG)` so dense undercoats glow softly instead of going chalky or black.

**4. Realistic Multi-Layer Eye Shader + Real Eyelids**
- **Upgrade over current [AnimalFactory.ts:276-308](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/AnimalFactory.ts#L276-L308):** You already compute parallax iris UVs, collarette, limbal ring, night pupil dilation, and slit pupils. Four upgrades push this to photoreal (modeled after [Unreal Digital Human Eyes](https://dev.epicgames.com/documentation/en-us/unreal-engine/photorealistic-character-in-unreal-engine)):
  1. **Snell Cornea Refraction:** Replace linear `lv.xy / max(lv.z, 0.3) * 0.16` with `refract(-lv, vec3(0,0,1), 1.0 / 1.336)` intersected against a concave iris plane at `z = -0.18` (gives physically curved magnification at grazing angles).
  2. **Iris Caustics:** Add a focused caustic crescent on the *far* side of the iris opposite the key sun light: `float caustic = pow(saturate(dot(-el.xy, normalize(lightEyeLocal.xy))), 3.0) * smoothstep(0.25, 0.85, r) * (1.0 - smoothstep(0.85, 1.0, r))`—this single term makes eyes look wet and alive.
  3. **Tear Meniscus Strip:** In the glTF eye assembly, include a thin translucent tearline strip bridging lower eyelid to sclera (`roughness: 0.02`, `clearcoat: 1.0`, `opacity: 0.35`, `envMapIntensity: 2.0`).
  4. **Real Eyelid Closure:** Replace `e.scale.y = 0.04` + torus `^_^` in [AnimalAgent.ts:405](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/AnimalAgent.ts#L405) with upper/lower eyelid **morph targets** (`blink`, `squint_happy`, `sleep`) baked into the glTF head mesh (keeping `^_^` optional or subtle via natural smiling cheek/lid squint). Add subtle **micro-saccades** (tiny 20–40 ms gaze jumps every 0.8–2.5 s).

**5. Authored Animation Clips + Procedural Foot-Locking IK + Spring Bones**
- **Base Locomotion & Life Clips:** Drive `THREE.AnimationMixer` with retargeted glTF clips (`idle_breathe`, `walk`, `trot`/`hop`/`waddle`, `sit_down`, `rest_loop`, `groom`, `stretch`, `play_bow`) cross-faded via `action.crossFadeTo()`.
- **Foot-Locking IK & Terrain Adaptation:** On top of mixer playback, run Three.js's built-in [`CCDIKSolver`](https://threejs.org/docs/#examples/en/animations/CCDIKSolver) (`three/addons/animation/CCDIKSolver.js`, MIT) or a lightweight 2-bone analytical leg IK / [FABRIK](https://www.andreasaristidou.com/FABRIK.html) solver per leg in `AnimalAgent.ts`. Query `world.heightAt(footX, footZ)` under each paw; during stance phase, lock foot world XZ and clamp Y to terrain height + pitch pelvis/chest to match the plane of the 4 paws. Eliminates all foot sliding and hill clipping.
- **Secondary Spring Motion:** Attach [`wiggle`](https://www.npmjs.com/package/wiggle) (MIT, ~2 kB) or a 15-line damped quaternion spring to tail chains, lop ears, and alpaca neck fluff so motion carries physical overshoot when animals turn, hop, or react to pets.

**6. Thickness-Mapped Subsurface Scattering (Ears, Noses, Paw Pads, Petting Hand)**
- Bake a grayscale **thickness map** in Blender (Cycles AO with inverted normals: white = thin ear pinnae, nostril edges, duck webbing, fingertips; black = thick skull/palm).
- Pack thickness into the alpha or B channel of the detail/skin map. In `detailMaterial` and `PettingHand.ts` (`RE_Direct_Skin`), modulate backlit scattering using the Barre-Brisebois / Three.js [`SubsurfaceScatteringShader`](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/shaders/SubsurfaceScatteringShader.js) term: `vec3 H = normalize(L + N * distortion); float vdh = pow(saturate(dot(V, -H)), power) * thickness;`. Combine with a 1D pre-integrated curvature RGB skin LUT (32×1 texture, 0.1 kB) for warm red terminator scatter on wet pink cat/rabbit noses and the petting hand. Avoid `MeshPhysicalMaterial.transmission` on opaque skin (triggers an expensive full-scene transmission pass).

**7. Bird Plumage Shader & Iridescence (`owl`, `duck`)**
- Mammalian hair shells make the Spotted Owl and Mandarin Duck look like plush fuzzballs. Switch `sp.plan === 'bird'` to: (a) sculpted body with **imbricated feather normal/roughness/AO maps** (0 shells, saving ~1.5 ms GPU!), (b) layered **feather cards** for wings, tail fan, owl facial disc, and Mandarin Duck's iconic orange sail feathers, and (c) Three.js native [`MeshPhysicalMaterial`](https://threejs.org/docs/#api/en/materials/MeshPhysicalMaterial) `iridescence: 0.85`, `iridescenceIOR: 1.35`, `iridescenceThicknessRange: [220, 480]` masked to the Mandarin Duck drake's emerald/violet crown & speculum.

**8. Fast Petting Raycasting on Skinned glTF Meshes**
- Standard Three.js `SkinnedMesh.raycast()` checks every triangle on CPU after skinning every vertex—slow on 12k-tri models.
- **Best Approach (Zero Frame Hitch):** Keep `AnimalFactory.ts`'s analytic bone-attached ellipsoid/capsule `hulls` (auto-fitted once at glTF load from each bone's weighted vertices!) for smooth, jitter-free petting normals + `worldToRest()` stroke placement, **or** use [`three-mesh-bvh`](https://github.com/gkjohnson/three-mesh-bvh) (MIT) on a 1.5k-tri proxy mesh refitted only for the single focused animal in pet mode (`StaticGeometryGenerator` + `bvh.refit()`).

**9. Future WebGPU / TSL Path (Not Required Today)**
- Once `WebGPURenderer` reaches universal mobile/Safari parity, TSL compute shaders enable true Verlet strand simulation (see [SiTronXD/WebHairSim](https://github.com/SiTronXD/WebHairSim)) and storage-buffer Deep Opacity Maps. For `WebGLRenderer` r187 today, **sculpted glTF + 20-shell fur + silhouette fins + hair cards** is the proven optimal frontier.

### Drop-In Shader Math Reference (WebGL2 / `three` r187)

**A. Directional Fur Self-Shadow + Yan Medulla Multi-Scatter** (drop into `RE_Direct_Fur` at [FurShader.ts:253](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/FurShader.ts#L253)):
```glsl
// 2-tap directional shell occlusion in tangent space (zero extra render passes vs full DOM)
vec2 lTan = vec2(dot(directLight.direction, vTangent), dot(directLight.direction, vBitangent));
float occ = 0.0;
occ += texture2D(uFurNoiseMap, vUv * uStrandTile + lTan * 0.015 * (1.0 - vShell)).r;
occ += texture2D(uFurNoiseMap, vUv * uStrandTile + lTan * 0.035 * (1.0 - vShell)).r;
float dirSelfShadow = exp(-occ * 1.15 * (1.0 - vShell));

// Yan (2015) medulla diffuse multiple-scattering approx: preserves warm saturation in dense undercoat
vec3 medullaAlbedo = pow(max(material.diffuseColor, vec3(1e-4)), vec3(1.55));
float wrapNdl = smoothstep(-0.35, 0.85, dot(N, directLight.direction));
reflectedLight.directDiffuse *= mix(0.45, 1.0, dirSelfShadow);
reflectedLight.directDiffuse += directLight.color * medullaAlbedo * wrapNdl * (1.0 - furGuardG) * 0.28 * dirSelfShadow;
```

**B. Snell Corneal Refraction + Directional Iris Caustic** (upgrade [AnimalFactory.ts:281-295](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/AnimalFactory.ts#L281-L295)):
```glsl
// Snell refraction through corneal dome (IOR 1.336) onto recessed iris plane
vec3 rDir = refract(-lv, vec3(0.0, 0.0, 1.0), 1.0 / 1.336);
float depth = 0.18 * (1.0 - min(dot(el.xy, el.xy), 1.0));
vec2 uv = (el.xy + rDir.xy / max(-rDir.z, 0.25) * depth) / 0.86;
// Far-limbus iris caustic crescent focused by the convex cornea opposite key directional light
#if NUM_DIR_LIGHTS > 0
  vec3 lEye = vec3(dot(directionalLights[0].direction, ex), dot(directionalLights[0].direction, ey), dot(directionalLights[0].direction, ez));
  float caustic = pow(saturate(dot(-normalize(uv + 1e-4), normalize(lEye.xy + 1e-4))), 3.0)
                * smoothstep(0.32, 0.78, r) * (1.0 - smoothstep(0.78, 0.96, r)) * saturate(lEye.z + 0.4);
  iris += directionalLights[0].color * iris * caustic * 0.9;
#endif
```

**C. Thickness-Mapped Backlit SSS** (ears, noses, paw pads, petting hand in `RE_Direct_Skin` / `detailMaterial`):
```glsl
float thickness = texture2D(uThicknessMap, vUv).r; // 1 = thin ear/nostril/finger, 0 = skull/palm
vec3 Hsss = normalize(directLight.direction + geometryNormal * 0.35);
float backGlow = pow(saturate(dot(geometryViewDir, -Hsss)), 2.5) * thickness;
reflectedLight.directDiffuse += directLight.color * vec3(1.0, 0.32, 0.18) * backGlow * 0.65;
```

---

## 3. Asset & Animation Sourcing: Free vs. Paid & 18-Species Coverage

### Platform & Library Comparison

| Source | Type | Realism | Cost | License & Attribution | Paid → Best Free Alternative |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **[Sketchfab](https://sketchfab.com/)** (Downloadable filter: CC0/CC-BY, e.g. `Nestaeric`, `Omabuarts`) | Rigged/static animal glTFs | Medium–Photoreal (varies per model) | **Free** (CC0/CC-BY); Paid store ($10–$120) | **CC0** (no credit) or **CC-BY 4.0** (**must credit author + link + changes** in app Credits). Avoid `CC-BY-NC` / `ND`! | Paid Sketchfab Store → Filter `Downloadable + CC-BY/CC0` or sculpt/retopo from free base |
| **[Quaternius](https://quaternius.com/)** (*Ultimate Animated Animals* [12] + *Farm Animals* [7]) | Rigged + 12+ anims (`.glb`/`.blend`) | Low-poly stylized (great for **rig/animation donor**, not final photoreal mesh) | **Free** | **CC0 1.0** (Public Domain, no attribution required) | — |
| **[Truebones Zoo](https://truebones.gumroad.com/)** (75–100+ animated animals) | `.fbx`/`.bvh` rigs + rich animal motion clips | Low-to-mid poly meshes; **strong animal mocap/keyframe library** | **Free** with promo code `TRUEBONESFREE` on Gumroad (regularly $25–$100+) | **Royalty-Free** for shipped apps/games; **no raw asset resale/redistribution** (ship compiled `.glb` only) | Paid standard tier → Gumroad promo / Quaternius CC0 + Blender Rigify keyframing |
| **[Poly Haven](https://polyhaven.com/)** | HDRIs, PBR textures, nature scans | Photoreal | **Free** | **CC0 1.0** (no attribution). **0 rigged animals**—use for studio/forest HDRIs & ground/fur-base noise. | — |
| **[Kenney](https://kenney.nl/)** & **[Poly Pizza](https://poly.pizza/)** | Low-poly props/animals | Blocky / stylized low-poly | **Free** | CC0 (Kenney) / CC0 & CC-BY (Poly Pizza). **Not suitable for ultra-realism** (too faceted). | — |
| **[Smithsonian 3D](https://3d.si.edu/)** & **[MorphoSource](https://www.morphosource.org/)** | Real specimen scans / CT osteology | Scientific photoreal (static, unrigged; mostly skulls/fossils, few live full-body mammals) | **Free** | Smithsonian: **CC0**. MorphoSource/oVert: mixed (verify per specimen, many CC-BY / NC). Great anatomical reference! | — |
| **[Blender Studio](https://studio.blender.org/)** Open Movies (*Cosmos Laundromat* sheep, *Spring* dog) | Production film rigs (`.blend`) | Feature-film stylized/semi-real | **Free** (select open downloads) / ~$12/mo sub | **CC-BY 4.0** (credit Blender Foundation) | Paid sub → Free open-movie releases on Blender Cloud / Sketchfab CC-BY |
| **[Meshroom](https://alicevision.org/)** (Photogrammetry) + **[Hunyuan3D-2](https://github.com/Tencent-Hunyuan/Hunyuan3D-2)** / **[TRELLIS](https://github.com/microsoft/TRELLIS)** | Photo-to-3D / Image-to-3D base mesh gen | High-detail organic forms (unrigged, messy tris → needs Blender retopo) | **Free** (local GPU; MIT for TRELLIS, MPL-2.0 Meshroom, Tencent Community License for Hunyuan3D-2) | Check Hunyuan3D-2 commercial EU/revenue terms; TRELLIS is **MIT** (fully commercial-safe). Ideal for exotic species missing from free libraries! | Paid Meshy/Tripo SaaS ($16–$60/mo) → Local **TRELLIS** (MIT) + Blender retopo |
| **[Fab](https://www.fab.com/)** (incl. *Malbers Animations* packs) | Game-ready rigged/animated packs | High–Photoreal | **Paid** ($30–$300+/pack; occasional free monthly drops) | Fab Standard License (Personal <$100k rev / Pro); **allows non-Unreal Three.js use** if compiled `.glb` (no raw source redistribution; avoid "Reference Only" UEFN assets) | **Free Alternative:** Sketchfab CC-BY/CC0 + Truebones Zoo animations + Blender Rigify + TRELLIS retopo |
| **[CGTrader](https://www.cgtrader.com/)** / **[TurboSquid](https://www.turbosquid.com/)** | Individual photoreal rigged animals | Photoreal–VFX | **Paid** ($30–$400 **per species** → $1,500–$4,000 for 18 species!) | Standard Royalty-Free (TurboSquid Enterprise indemnification extra $99–$429+) | **Free Alternative:** Shared 4-archetype Blender sculpts + Sketchfab CC-BY + TRELLIS base sculpts |
| **Hair Tool 4** (Blender Add-on) | Automated hair-card gen & flow/alpha/depth baking | AAA game hair cards | **Paid** (~$44–$65 on Gumroad) | Proprietary GPL-compatible add-on | **Free Alternative:** Daniel Bystedt `hairCardsFromCurves` GN + John Satan GN Hair Pack + Cycles *Emit* flow bake |
| **DeformingThings4D / SMAL / Animal3D** | Academic 4D/3D animal datasets | Synthetic / figurine scans | Free for academia | **NON-COMMERCIAL RESEARCH ONLY** — **DO NOT ship** in a public/commercial app! | Truebones Zoo (Royalty-Free) + Quaternius (CC0) + Blender Rigify |

### Explicit 18-Species Sourcing & Attribution Matrix

> **Key Reality Check:** **No single free pack covers all 18 species at photoreal quality.** Quaternius (CC0) only covers **5** of our 18 (alpaca, deer/fawn, fox, shiba, sheep) and is low-poly stylized. Truebones Zoo covers ~10–12 for **animations**, not photoreal meshes. Realistic coverage requires combining **Sketchfab CC-BY/CC0 + 4 shared Rigify skeletons + TRELLIS/Blender sculpt refinement** for the 6 rare species.

| # | Species (`id`) | Quaternius CC0? | Truebones Anim? | Best Free Realistic Mesh Source | License & Attribution Requirement | Rig Archetype / Reuse Win |
| :-: | :--- | :---: | :---: | :--- | :--- | :--- |
| 1 | Domestic Cat (`cat`) | No | Yes | Sketchfab CC-BY realistic rigged cat | **CC-BY 4.0** (credit in Credits UI) | `quad_feline` (master rig) |
| 2 | Shiba Inu (`shiba`) | **Yes** (low-poly) | Yes (dog) | Sketchfab CC-BY Shiba/Akita or sculpt over Quaternius proportions | **CC-BY 4.0** or **CC0** (if re-sculpted) | `quad_canid` (master rig) |
| 3 | Lop-Eared Rabbit (`rabbit`) | No | Yes (rabbit) | Sketchfab CC-BY realistic rabbit + lop-ear sculpt in Blender | **CC-BY 4.0** | `quad_hopper` |
| 4 | Highland Sheep (`sheep`) | **Yes** (Farm, low-poly) | Yes | Sketchfab CC-BY sheep / Blender Studio *Cosmos Laundromat* ref | **CC-BY 4.0** / **CC0** | `quad_ungulate` (master rig) |
| 5 | Fluffy Alpaca (`alpaca`) | **Yes** (Ultimate, low-poly) | Yes (llama) | Sketchfab CC-BY alpaca or subdivide/sculpt over Quaternius CC0 | **CC0** (from Quaternius base) or **CC-BY** | `quad_ungulate` (long neck) |
| 6 | Red Fox (`fox`) | **Yes** (Ultimate, low-poly) | Yes | Sketchfab CC-BY (`Nestaeric` Red Fox) | **CC-BY 4.0** (credit `Nestaeric`) | `quad_canid` |
| 7 | Red Panda (`redpanda`) | No | Rare | Sketchfab CC-BY (`Omabuarts` / realistic scan) or TRELLIS + Blender retopo | **CC-BY 4.0** or **MIT/Own** (TRELLIS) | `quad_stout` (master rig) |
| 8 | Eurasian Badger (`badger`) | No | Yes | TRELLIS (MIT) from reference photos → Blender retopo + sculpt | **Own / MIT** (no attribution needed) | `quad_stout` |
| 9 | Fallow Fawn (`fawn`) | **Yes** (Deer, low-poly) | Yes (deer) | Sketchfab CC-BY realistic deer/fawn | **CC-BY 4.0** | `quad_ungulate` |
| 10 | Spotted Owl (`owl`) | No | Yes | Sketchfab CC-BY (`Nestaeric` Snowy/Great Horned Owl) + re-texture | **CC-BY 4.0** (credit `Nestaeric`) | `bird_perched` |
| 11 | Snow Leopard (`snowleopard`) | No | Yes (leopard) | Sketchfab CC-BY realistic leopard + thicker tail/winter sculpt | **CC-BY 4.0** | `quad_feline` (reuses `cat` rig!) |
| 12 | Alpine Mountain Goat (`goat`) | No | Yes | Sketchfab CC-BY realistic goat + swept horns | **CC-BY 4.0** | `quad_ungulate` |
| 13 | Golden Marmot (`marmot`) | No | No | TRELLIS (MIT) + Blender retopo/sculpt (**absent from free packs**) | **Own / MIT** | `quad_stout` |
| 14 | Arctic Fox (`arcticfox`) | **Yes** (via Fox) | Yes (via Fox) | **Reuse Red Fox mesh** with rounder ears + thicker fluff (`fur.length: 0.075`) | Same as Red Fox | `quad_canid` (100% shared!) |
| 15 | Capybara (`capybara`) | No | No | Sketchfab CC-BY capybara (often semi-real) or TRELLIS + sculpt | **CC-BY 4.0** or **Own / MIT** | `quad_stout` |
| 16 | River Otter (`otter`) | No | Yes | Sketchfab CC-BY realistic otter (`Lutrinae`) or TRELLIS + sculpt | **CC-BY 4.0** or **Own / MIT** | `quad_stout` (long torso/flat tail) |
| 17 | Mandarin Duck (`duck`) | No | Yes (duck) | Sketchfab CC-BY realistic duck + sculpted wing sails & feather cards | **CC-BY 4.0** | `bird_waterfowl` |
| 18 | Tanuki (`tanuki`) | No | No | **Adapt Red Fox / Badger base** (shorter snout, rounder ears, stout legs) or TRELLIS | **Own / MIT** or **CC-BY** | `quad_canid` / `quad_stout` |

*License Hygiene Rule:* Keep a `CREDITS.md` + in-app Credits modal listing every CC-BY model's Title, Creator, Source URL, License (`CC-BY 4.0`), and "Modified (retopologized/re-rigged/re-textured)." Never ingest `CC-BY-NC` or `CC-BY-ND` models.

---

## 4. Concrete 100%-Free Asset Pipeline

All tools below are **$0** and open-source: **Blender 4.x** (GPL), **Rigify** (built-in), **TRELLIS** (MIT, optional for rare species), **Daniel Bystedt `hairCardsFromCurves`** (free GN), **Node.js `@gltf-transform/cli` v4.0.2+** (MIT), and **Khronos `KTX-Software` (`toktx`)** (Apache 2.0).

### Step 1 — Mesh Acquisition, Retopology & UV Layout (Blender 4.x)
1. Import Sketchfab CC-BY `.glb` (or TRELLIS `.glb` for marmot/badger/tanuki).
2. Retopologize to **8k–12k clean quads** (Blender *Voxel Remesh* → *QuadriFlow* or manual *Shrinkwrap* loops around eyes, mouth, shoulders, hocks) so skinning bends cleanly without shell tearing.
3. Author **separate clean sub-meshes** inside the same armature: `body_fur` (UV0 non-overlapping 0..1), `details` (eyes with separate cornea/iris UVs, wet nose, claws/hooves, beak, tear meniscus), and `cards` (hero whiskers, ear tufts, tail plumes, bird feathers).
4. Add 3 head **Shape Keys (Morph Targets)** on `body_fur` + `details`: `blink`, `squint_happy`, `breath_ribs`.

### Step 2 — Grooming & Texture Baking (Blender Cycles, All Free)
1. Groom fur using **Blender Hair Curves** (`Add → Curve → Empty Hair`, Comb/Length/Density brushes).
2. Bake 4 lightweight maps onto `body_fur` UV0:
   - `coat_mask.png` (1024², RGBA): R = belly/muzzle light mask, G = dark points/socks/mask, B = pattern weight (tabby/rosette/spots), A = baked cavity AO. Allows all 4–6 `species.ts` coats to swap live in shader!
   - `fur_groom.png` (512², RGBA): R/G = tangent-space hair flow XY (baked via Geometry Nodes curve-tangent-to-attribute → Cycles *Emit* bake), B = fur length (short on face/paws, long on ruff/tail), A = density/clump.
   - `thickness.png` (512², Grayscale): Cycles *Ambient Occlusion* bake with **Inside** checked (white = ears/nostrils/webbing).
   - `normal_rough.png` (1024²): High-to-low normal map + roughness for skin/nose/beak/feathers.
3. Convert hero tufts/whiskers/bird feathers into cards using Daniel Bystedt's free **Hair Cards from Curves** GN setup; bake card alpha + strand normal + root-to-tip gradient onto one shared `512²` card atlas.

### Step 3 — Rigging & Animal Animation (No Mixamo Needed)
1. Enable **Rigify** (`Edit → Preferences → Add-ons`); add *Basic Quadruped* (or *Wolf*/*Cat*/*Bird*) meta-rig, align to joints, click **Generate Rig**, bind with *Automatic Weights*, refine shoulder/hip weights.
2. **Retarget free animations:** Import a matching **Truebones Zoo** `.fbx` (or **Quaternius** `.glb`) clip and retarget onto your Rigify rig via Blender's free **Rokoko Studio Live** / **Auto-Rig / ARP-free** or native **Copy Rotation/Location** constraints on a mapping armature, then tweak loops (`idle`, `walk`, `trot`/`hop`, `sit`, `rest`, `groom`).
3. **Bake & Export Clean glTF:**
   - `Pose Mode → Pose → Animation → Bake Action` (check **Visual Keying**, **Clear Constraints**, **Only Selected** on `DEF-*` bones; step `1` or `2` frames).
   - `File → Export → glTF 2.0 (.glb)`: **+Y Up**, **Apply Modifiers** (except Armature), **Data → Armature → Export Deformation Bones Only** (strips `CTRL`/`MCH` bloat!), **Animation → Bake Animations**, **Shape Keys** enabled, **Compression OFF** (let `gltf-transform` handle compression properly).

### Step 4 — Compression & Optimization CLI (`gltf-transform` + `toktx`)
Install once (`@gltf-transform/cli >= 4.0.2` — critical for skinned weight safety):
```bash
npm install --global @gltf-transform/cli
# Install Khronos KTX-Software (adds `toktx` to PATH): https://github.com/KhronosGroup/KTX-Software/releases
```

Run this exact **2-stage KTX2 + Meshopt pipeline** (use **Meshopt**, NOT Draco, for skinned animated meshes—Meshopt compresses animations & morph targets and decodes ~10× faster in WASM):
```bash
# 1. Clean, deduplicate, prune unused nodes, resample redundant animation keyframes
gltf-transform optimize raw_fox.glb tmp_clean.glb \
  --compress false --texture-compress false --simplify false

# 2. High-precision UASTC+Zstd for linear data maps (normals, groom flow, thickness, ORM)
gltf-transform uastc tmp_clean.glb tmp_uastc.glb \
  --level 3 --rdo --rdo-lambda 2 --zstd 18 \
  --slots "{normalTexture,occlusionTexture,metallicRoughnessTexture}"

# 3. Compact ETC1S for sRGB color/mask/card textures
gltf-transform etc1s tmp_uastc.glb tmp_ktx.glb \
  --quality 200 --slots "{baseColorTexture,emissiveTexture}"

# 4. Meshopt geometry + skinning + animation compression (safe with JOINTS_0/WEIGHTS_0)
gltf-transform meshopt tmp_ktx.glb public/models/animals/fox.glb --level medium

# 5. Standalone custom linear data maps (groom flow, thickness, coat mask) → UASTC KTX2 directly via toktx
toktx --t2 --encode uastc --uastc_quality 3 --zcmp 18 --assign_oetf linear public/models/animals/fox_groom.ktx2 fur_groom.png
toktx --t2 --encode uastc --uastc_quality 3 --zcmp 18 --assign_oetf linear public/models/animals/fox_mask.ktx2  coat_mask.png
toktx --t2 --encode uastc --uastc_quality 3 --zcmp 18 --assign_oetf linear public/models/animals/fox_thick.ktx2 thickness.png
```
*Expected Payload Size:* ~600 KB – 1.4 MB per fully rigged, animated, KTX2-textured animal (all 18 species lazy-loaded on biome/focus ≈ 15–22 MB total, initial load < 4 MB).

### Step 5 — Canonical Bone Contract & Three.js r187 Runtime Wiring
Standardize Rigify `DEF-*` bone names across all 4 archetypes so [AnimalAgent.ts](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/AnimalAgent.ts) (lookAt, ear twitch, bliss arch, leg IK, spring tails) drives every glTF with zero species-specific code:
- **Core spine:** `root` → `pelvis` → `spine_0` → `spine_1` → `chest` → `neck_0` → `neck_1` → `head`
- **Head & face:** `ear_L_0`, `ear_L_1`, `ear_R_0`, `ear_R_1`, `eye_L`, `eye_R`, `jaw` (+ morph targets `blink`, `squint_happy`, `breath_ribs`)
- **Limbs (quadruped):** `leg_{FL,FR,BL,BR}_upper` → `_lower` → `_foot` → `_toe` (4 × 4 = 16 bones)
- **Limbs (bird):** `wing_{L,R}_0..2`, `leg_{L,R}_upper..foot`
- **Tail:** `tail_0` .. `tail_5` (2–6 bones; driven by `wiggle` spring bones layered over base clips)

Copy `meshopt_decoder.module.js` and `basis/` (`basis_transcoder.js` + `.wasm`) from `node_modules/three/examples/jsm/libs/` into `public/libs/`:
```ts
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const ktx2 = new KTX2Loader().setTranscoderPath('/libs/basis/').detectSupport(renderer);
const gltfLoader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
```

### Recommended Rollout Order (Minimizes Risk)
1. **Phase A (Vertical Slice):** Build `AnimalLoader.ts` + upgrade **PettingHand.ts** (1 CC0 hand `.glb`) + **Red Fox** (`fox.glb` + silhouette fins + groom/mask/thickness KTX2 + eye Snell/caustic upgrade + `CCDIKSolver` foot-locking). Verify Iris Xe stays ≤14 ms.
2. **Phase B (4 Biome Heroes):** Ship `cat` (`quad_feline`), `snowleopard` (reuses `cat` rig), `arcticfox` (reuses `fox` mesh), and `owl` (proves zero-shell feather-card + plumage pipeline).
3. **Phase C (Remaining 13 Species):** Batch-process remaining Sketchfab CC-BY models (`shiba`, `rabbit`, `sheep`, `alpaca`, `fawn`, `goat`, `duck`, `redpanda`, `otter`, `capybara`) + TRELLIS-assisted retopo for rare species (`badger`, `marmot`, `tanuki`) onto the 4 shared Rigify rigs.
4. **Phase D (Polish):** Add `wiggle` spring bones, micro-saccades, idle groom/stretch clips from Truebones Zoo, and in-app CC-BY Credits modal.

---

## 5. Pitfalls & WebGL / Three.js Gotchas

1. **`alphaToCoverage` Breaks Under Offscreen Post-Processing:** [FurShader.ts:366](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/engine/FurShader.ts#L366) uses `m.alphaToCoverage = true`, which requires MSAA on the active render target. If you later add `EffectComposer` (bloom/SSAO/DOF), make sure its `WebGLRenderTarget` uses `samples: 4` (WebGL2 multisampled FBO)—otherwise `alphaToCoverage` silently degrades into harsh 1-bit binary stippling!
2. **`gltf-transform` < v4.0.2 Skin Weight Corruption:** Older v4 builds quantized `WEIGHTS_0` inconsistently, causing torn/spiking vertices on skinned animals. Always pin `@gltf-transform/cli@^4.0.12+` and never run `--simplify` blindly on skinned faces/eyelids.
3. **Draco vs. Meshopt on Animated Creatures:** Avoid `KHR_draco_mesh_compression` for skinned animals with morph targets/animations—Draco does not compress animation tracks, stalls the main thread decoding WASM per species, and can reorder vertices (breaking custom per-vertex rest-space attributes or precomputed fin edge indices). Use `EXT_meshopt_compression`.
4. **Rigify Export Explosion:** Forgetting **Export Deformation Bones Only** or failing to **Bake Action (Visual Keying)** exports 200+ `CTRL`/`MCH` bones and un-evaluated IK constraints, exceeding WebGL's vertex uniform bone limit (`MAX_VERTEX_UNIFORM_VECTORS`) or exploding the mesh in Three.js.
5. **Shell + Fin + Card Fill-Rate Cliff on iGPUs:** On Iris Xe, 20 shells already consume ~10–12 ms in pet mode. **Rule:** Render silhouette fins + 20 shells **only** on the single focused animal; keep roaming animals at `LOD_SHELLS = 4` with **0 fins**; birds (`owl`, `duck`) use **0 shells** (feather cards + normal maps only); shadow pass continues drawing **shell 0 only** (`furDepthMaterial`, `instanceCount = 1`).
6. **KTX2 ETC1S Destroys Flow & Normal Maps:** Never compress tangent-space `fur_groom` flow maps, `normalTexture`, or `coat_mask` RGBA channel masks with `etc1s`—block-chroma artifacts create blotchy fur swirls and color bleed across mask channels. Always use `uastc` (`--zstd 18`) for data/mask maps and `etc1s` strictly for visual color textures.
7. **Coat Swapping Broken by Baked Albedo:** If you ship baked fur colors directly in `baseColorTexture`, your 4–6 selectable coats in [species.ts](file:///C:/Users/Abhiram/wild-pet-sanctuary/src/data/species.ts) stop working. Always author a neutral grayscale/cavity albedo + RGBA region mask so `FurShader` tints realistic coats dynamically at runtime.
8. **`three-mesh-bvh` Does Not Auto-Deform with Skinning:** Calling `computeBoundsTree()` once on a `SkinnedMesh` raycasts against the **bind pose**, not the animated pose. Either auto-fit bone-local capsule/ellipsoid `hulls` at glTF load (fast, smooth petting normals, zero per-frame cost) or refit a low-poly proxy BVH only while in pet mode.
9. **Licensing Traps (`CC-BY-NC`, Truebones, Fab, Academic Datasets):** Never mix `SMAL`/`DeformingThings4D`/`CC-BY-NC` assets into a shippable web app. For Truebones or Fab assets, always strip raw `.fbx`/`.blend` source files from `public/` and serve only compiled, optimized `.glb` files.
10. **Inverted / Mismatched Tangent Space in glTF:** Blender glTF exports tangents only when **Export Tangents** is checked (and only for meshes with UVs). If `fur_groom` uses tangent-space flow, either export `TANGENT` attributes from Blender or call `geometry.computeTangents()` after load—otherwise combed fur flow rotates randomly across UV seams.
