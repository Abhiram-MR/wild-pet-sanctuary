// Downloads the CC0 Poly Haven assets used by the sanctuary and packs them for the web (public/assets/).
// Run once: `node scripts/fetch-assets.mjs` (needs network; re-running skips files that already exist).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { FloatType } from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'assets');
const ezTree = join(root, 'node_modules', '@dgreenheck', 'ez-tree', 'src', 'lib', 'assets');
const UA = { 'User-Agent': 'wild-pet-sanctuary-asset-fetch' };

async function get(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}
const api = async (id) => JSON.parse((await get(`https://api.polyhaven.com/files/${id}`)).toString());
const ensure = (p) => { mkdirSync(dirname(p), { recursive: true }); return p; };

// ── HDRIs (image-based lighting only; the visible sky is procedural) ──
// 1k -> 512x256, luminance clamped at 8x the sky mean so the sun disc is removed (the DirectionalLight supplies direct
// sun), then normalized to a cosine-weighted upper-hemisphere mean luminance of 1 (moods set brightness via `env`).
const HDRIS = { daylight: 'kloofendal_48d_partly_cloudy_puresky', golden: 'qwantani_sunset_puresky', moonlight: 'qwantani_night_puresky' };
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
for (const [mood, id] of Object.entries(HDRIS)) {
  const dst = ensure(join(out, 'hdri', `${mood}.hdr`));
  if (existsSync(dst)) continue;
  const buf = await get((await api(id)).hdri['1k'].hdr.url);
  const { width: w, height: h, data } = new HDRLoader().setDataType(FloatType).parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const W = w >> 1, H = h >> 1, px = [];
  const upperMean = () => {
    let s = 0, n = 0;
    for (let y = 0; y < H / 2; y++) { const c = Math.cos((0.5 - (y + 0.5) / H) * Math.PI); for (let x = 0; x < W; x++) { s += lum(px[y * W + x]) * c; n += c; } }
    return s / n;
  };
  let sun = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = [0, 0, 0];
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) for (let k = 0; k < 3; k++) c[k] += data[((2 * y + dy) * w + 2 * x + dx) * 4 + k] / 4;
    if (lum(c) > sun[0]) sun = [lum(c), x, y];
    px.push(c);
  }
  const cap = upperMean() * 8;
  for (const c of px) { const L = lum(c); if (L > cap) for (let k = 0; k < 3; k++) c[k] *= cap / L; }
  const norm = 1 / upperMean();
  const rgbe = Buffer.alloc(W * H * 4);
  px.forEach((c, i) => {
    const m = Math.max(...c) * norm;
    if (m < 1e-32) return;
    const e = Math.ceil(Math.log2(m) + 1e-9), f = (256 / 2 ** e) * norm; // RGBE: mantissas < 256
    rgbe[i * 4] = Math.min(255, c[0] * f); rgbe[i * 4 + 1] = Math.min(255, c[1] * f); rgbe[i * 4 + 2] = Math.min(255, c[2] * f); rgbe[i * 4 + 3] = e + 128;
  });
  writeFileSync(dst, Buffer.concat([Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`), rgbe]));
  console.log('hdri', mood, id, `sun u=${((sun[1] + 0.5) / W).toFixed(3)} elev=${((0.5 - (sun[2] + 0.5) / H) * 180).toFixed(1)}deg`);
}

// ── Terrain: 4 PBR sets stacked vertically into one 1024x4096 strip per map (loaded as a texture array). ──
// Each tile is flipped so array layer rows run bottom-up (GL convention: +v = +z, OpenGL normals stay correct).
const TERRAIN = ['aerial_grass_rock', 'forest_leaves_02', 'sandstone_cracks', 'gravel_road'];
const MAPS = { albedo: ['Diffuse', 82], normal: ['nor_gl', 78], arm: ['arm', 85] };
const TILE = 1024;
for (const [name, [key, quality]] of Object.entries(MAPS)) {
  const dst = ensure(join(out, 'terrain', `terrain_${name}.webp`));
  if (existsSync(dst)) continue;
  const tiles = [];
  for (const id of TERRAIN) {
    const files = await api(id);
    tiles.push(await sharp(await get(files[key]['1k'].jpg.url)).resize(TILE, TILE).flip().raw().toBuffer());
  }
  await sharp(Buffer.concat(tiles), { raw: { width: TILE, height: TILE * tiles.length, channels: 3 } })
    .webp({ quality }).toFile(dst);
  console.log('terrain', name);
}

// ── Tree bark & leaf cards from @dgreenheck/ez-tree (MIT), downsized to WebP. ──
for (const b of ['oak', 'pine', 'birch', 'willow']) {
  for (const [f, q] of [['color', 80], ['normal', 88]]) {
    const dst = ensure(join(out, 'trees', `bark_${b}_${f}.webp`));
    if (!existsSync(dst)) await sharp(join(ezTree, 'bark', `${b}_${f}_1k.jpg`)).resize(512, 512).webp({ quality: q }).toFile(dst);
  }
}
for (const l of ['ash', 'aspen', 'oak', 'pine']) {
  const dst = ensure(join(out, 'trees', `leaf_${l}.webp`));
  if (!existsSync(dst)) await sharp(join(ezTree, 'leaves', `${l}_color.png`)).resize(256, 256).webp({ quality: 85, alphaQuality: 90 }).toFile(dst);
}

// ── Scanned props: 1k glTF -> simplified meshopt GLB with 512px WebP textures. ──
const PROPS = { rock_moss_set_01: [0.025, 0.01], namaqualand_boulder_02: [0.008, 0.01], dead_tree_trunk: [0.04, 0.002], fern_02: [0.1, 0.01] };
for (const [id, [ratio, error]] of Object.entries(PROPS)) {
  const dst = ensure(join(out, 'props', `${id}.glb`));
  if (existsSync(dst)) continue;
  const tmp = mkdtempSync(join(tmpdir(), 'wps-'));
  const g = (await api(id)).gltf['1k'].gltf;
  writeFileSync(join(tmp, `${id}.gltf`), await get(g.url));
  for (const [rel, f] of Object.entries(g.include)) writeFileSync(ensure(join(tmp, rel)), await get(f.url));
  execFileSync(process.execPath, [join(root, 'node_modules', '@gltf-transform', 'cli', 'bin', 'cli.js'), 'optimize', join(tmp, `${id}.gltf`), dst,
    '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', '512', '--simplify-ratio', String(ratio), '--simplify-error', String(error),
    '--join', 'false', '--instance', 'false', '--palette', 'false'], { stdio: 'inherit' });
  rmSync(tmp, { recursive: true, force: true });
  console.log('prop', id);
}
console.log('done');
