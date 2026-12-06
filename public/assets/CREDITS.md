# Asset credits

Everything here was fetched and repacked headlessly by `scripts/fetch-assets.mjs`; total ~5.6 MB.

## Poly Haven — CC0 1.0 (public domain, no attribution required; credited anyway)

| File | Source | Processing |
|---|---|---|
| `hdri/daylight.hdr` | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | 1k → 512×256, sun clamped, mean-normalized RGBE |
| `hdri/golden.hdr` | https://polyhaven.com/a/qwantani_sunset_puresky | same |
| `hdri/moonlight.hdr` | https://polyhaven.com/a/qwantani_night_puresky | same |
| `terrain/terrain_{albedo,normal,arm}.webp` layer 0 | https://polyhaven.com/a/aerial_grass_rock | 1k diffuse / nor_gl / arm, stacked into a 4-layer strip |
| layer 1 | https://polyhaven.com/a/forest_leaves_02 | same |
| layer 2 | https://polyhaven.com/a/sandstone_cracks | same |
| layer 3 | https://polyhaven.com/a/gravel_road | same |
| `props/rock_moss_set_01.glb` | https://polyhaven.com/a/rock_moss_set_01 | gltf-transform: simplified, meshopt, 512 px WebP |
| `props/namaqualand_boulder_02.glb` | https://polyhaven.com/a/namaqualand_boulder_02 | same |
| `props/dead_tree_trunk.glb` | https://polyhaven.com/a/dead_tree_trunk | same |
| `props/fern_02.glb` | https://polyhaven.com/a/fern_02 | same |

## @dgreenheck/ez-tree — MIT, © 2024 Daniel Greenheck

`trees/bark_{oak,pine,birch,willow}_{color,normal}.webp` and `trees/leaf_{ash,aspen,oak,pine}.webp` are resized copies of the
textures bundled in the npm package (https://github.com/dgreenheck/ez-tree, `src/lib/assets`). MIT license text:
https://github.com/dgreenheck/ez-tree/blob/main/LICENSE
