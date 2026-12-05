import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { BiomeId } from '../data/species';
import type { LightingMode } from './types';
import type { AgentWorld } from './AnimalAgent';
import { furShared, injectChunk } from './FurShader';

// ───────────────────────────── deterministic noise ─────────────────────────────

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x: number, y: number) {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}
export function noise2(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
export function fbm2(x: number, y: number, oct = 4) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise2(x, y); n += a; x = x * 2.03 + 11.7; y = y * 2.03 + 5.3; a *= 0.5; }
  return s / n;
}
const sstep = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

// ───────────────────────────── layout constants ─────────────────────────────

export const WORLD_RADIUS = 58;
export const WATER_LEVEL = -0.35;
const POND = new THREE.Vector2(0, -27);
const BIOME_ORDER: BiomeId[] = ['meadow', 'woodland', 'ridge', 'pond'];
const CENTERS: Record<BiomeId, [number, number, number]> = {
  meadow: [0, 12, 19],
  woodland: [-30, -6, 16],
  ridge: [30, -8, 15],
  pond: [0, -27, 12],
};

const PATHS: THREE.Vector2[][] = [
  [[0, 24], [2, 14], [-1, 4], [1.5, -6], [0, -13]],
  [[-1, 4], [-9, 1], [-17, -3], [-23, -5]],
  [[0.5, 2], [9, 0], [17, -3], [22, -6]],
].map((pts) => pts.map(([x, z]) => new THREE.Vector2(x, z)));

type Mood = {
  sunDir: THREE.Vector3; sunColor: THREE.Color; sunIntensity: number;
  hemiSky: THREE.Color; hemiGround: THREE.Color; hemiIntensity: number;
  fog: THREE.Color; zenith: THREE.Color; horizon: THREE.Color; cloud: THREE.Color;
  rim: THREE.Color; exposure: number; night: number;
  /** scene.environmentIntensity for the baked sky IBL. */
  env: number;
};
const mood = (o: { sun: [number, number, number]; sc: string; si: number; hs: string; hg: string; hi: number; fog: string; zen: string; hor: string; cloud: string; rim: string; exp: number; night: number; env: number }): Mood => ({
  sunDir: new THREE.Vector3(...o.sun).normalize(), sunColor: new THREE.Color(o.sc), sunIntensity: o.si,
  hemiSky: new THREE.Color(o.hs), hemiGround: new THREE.Color(o.hg), hemiIntensity: o.hi,
  fog: new THREE.Color(o.fog), zenith: new THREE.Color(o.zen), horizon: new THREE.Color(o.hor), cloud: new THREE.Color(o.cloud),
  rim: new THREE.Color(o.rim), exposure: o.exp, night: o.night, env: o.env,
});
const MOODS: Record<LightingMode, Mood> = {
  // AgX tone mapping + baked sky IBL: the hemisphere light only tops up what the IBL lacks (it would double-count).
  daylight: mood({ sun: [0.45, 0.82, 0.35], sc: '#fff3df', si: 3.1, hs: '#d4e9ff', hg: '#7d8c4c', hi: 0.4, fog: '#d3e6e6', zen: '#5fa8ea', hor: '#d9eef0', cloud: '#ffffff', rim: '#fff0d6', exp: 1.6, night: 0, env: 0.75 }),
  golden: mood({ sun: [0.8, 0.2, 0.32], sc: '#ffb066', si: 2.9, hs: '#ffd7a6', hg: '#6e5636', hi: 0.35, fog: '#f0c79c', zen: '#7194d0', hor: '#ffc38a', cloud: '#ffd6b0', rim: '#ffb46a', exp: 1.6, night: 0, env: 0.85 }),
  moonlight: mood({ sun: [-0.35, 0.7, -0.4], sc: '#bccbea', si: 0.95, hs: '#3b4862', hg: '#16191f', hi: 0.9, fog: '#1c2840', zen: '#0a1328', hor: '#2b3d5f', cloud: '#3a4a66', rim: '#8fb0ff', exp: 1.9, night: 1, env: 0.8 }),
};

// ───────────────────────────── shader helpers ─────────────────────────────

/** Animal footprints (xz, radius) so grass & flowers part around every creature. */
const MAX_PARTERS = 24;
const groundShared = {
  uAnimals: { value: Array.from({ length: MAX_PARTERS }, () => new THREE.Vector4(0, 0, -999, 0)) },
  /** Camera focus point (controls target): grass stays lush within GRASS_FADE of it or of the camera. */
  uFocus: { value: new THREE.Vector3() },
  /** View-space sun direction + sun colour (0 at night) for backlit leaf/grass translucency. */
  uSunView: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color() },
};
/** Grass tufts shrink to zero-area points between these xz distances, so far blades skip rasterization. */
const GRASS_FADE: [number, number] = [28, 38];

/** Wind sway for instanced foliage: displaces in world space, scaled by normalized vertex height. */
function windify(mat: THREE.Material, amp: number, heightRef: number, part = false, fade = false) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = furShared.uTime;
    shader.uniforms.uAnimals = groundShared.uAnimals;
    shader.uniforms.uFocus = groundShared.uFocus;
    shader.uniforms.uSunView = groundShared.uSunView;
    shader.uniforms.uSunCol = groundShared.uSunCol;
    shader.vertexShader = injectChunk(shader.vertexShader, 'common', `uniform float uTime; uniform vec4 uAnimals[${MAX_PARTERS}]; uniform vec3 uFocus;`);
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'common', 'uniform vec3 uSunView; uniform vec3 uSunCol;');
    // Thin leaves/blades glow warm when the camera looks toward the sun through them.
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'opaque_fragment', /* glsl */ `
      float wBack = pow(clamp(dot(-normalize(vViewPosition), uSunView), 0.0, 1.0), 4.0);
      outgoingLight += diffuseColor.rgb * uSunCol * wBack * 0.55;`, 'before');
    shader.vertexShader = injectChunk(shader.vertexShader, 'project_vertex', /* glsl */ `
      vec4 mvPosition = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        mvPosition = instanceMatrix * mvPosition;
      #endif
      float wk = clamp(position.y / ${heightRef.toFixed(3)}, 0.0, 1.0);
      wk *= wk;
      vec4 wpos = modelMatrix * mvPosition;
      float gust = sin(uTime * 1.3 + wpos.x * 0.21 + wpos.z * 0.17) * 0.6 + sin(uTime * 2.7 + wpos.x * 0.9 + wpos.z * 1.1) * 0.4;
      mvPosition.xz += vec2(0.85, 0.5) * gust * ${amp.toFixed(3)} * wk;
      ${part ? `
      // Part around animals: tips lean away and blades squash under bodies.
      float squash = 1.0;
      for (int i = 0; i < ${MAX_PARTERS}; i++) {
        vec4 a = uAnimals[i];
        if (a.w <= 0.0) continue;
        vec2 d = wpos.xz - vec2(a.x, a.y);
        float r = length(d);
        float k = 1.0 - smoothstep(a.w * 0.5, a.w * 1.25, r);
        mvPosition.xz += normalize(d + 1e-4) * k * a.w * 0.35 * wk;
        squash = min(squash, 1.0 - k * 0.75);
      }
      float baseY = instanceMatrix[3].y;
      mvPosition.y = baseY + (mvPosition.y - baseY) * squash;` : ''}
      ${fade ? `
      // Distance taper: keep blades near the focus or the camera, collapse the rest to their root point.
      float fd = min(distance(wpos.xz, uFocus.xz), distance(wpos.xz, cameraPosition.xz));
      float keep = 1.0 - smoothstep(${GRASS_FADE[0].toFixed(1)}, ${GRASS_FADE[1].toFixed(1)}, fd);
      mvPosition.xyz = mix(instanceMatrix[3].xyz, mvPosition.xyz, keep);` : ''}
      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;
    `, 'replace');
  };
  mat.customProgramCacheKey = () => `wps-wind2-${amp}-${heightRef}-${part}-${fade}`;
  return mat;
}

/** Give a geometry a flat/var vertex colour attribute and drop uvs so heterogeneous parts merge. */
function paint(g: THREE.BufferGeometry, color: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color) {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  const pos = geo.getAttribute('position'), nor = geo.getAttribute('normal');
  const col = new Float32Array(pos.count * 3);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i); n.fromBufferAttribute(nor, i);
    const c = color(p, n);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Soft organic foliage blob: noise-displaced icosphere with radial (soft) normals. */
function blob(radius: number, squash: number, seed: number, color: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const k = 1 + (noise2(p.x * 2.2 + seed, p.y * 2.2 + p.z * 1.7) - 0.5) * 0.45;
    nor.setXYZ(i, p.x, p.y, p.z);
    pos.setXYZ(i, p.x * radius * k, p.y * radius * k * squash, p.z * radius * k);
  }
  return paint(g, color);
}

function placeGeometry(g: THREE.BufferGeometry, x: number, y: number, z: number, s = 1, ry = 0, rx = 0, rz = 0) {
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, s, s)));
  return g;
}

const C = (hex: string) => new THREE.Color(hex);
const mix = (a: THREE.Color, b: THREE.Color, t: number) => a.clone().lerp(b, Math.min(1, Math.max(0, t)));

// ───────────────────────────── the world ─────────────────────────────

export interface BiomeView { target: THREE.Vector3; position: THREE.Vector3 }

export class SanctuaryWorld implements AgentWorld {
  readonly group = new THREE.Group();
  readonly waterLevel = WATER_LEVEL;
  readonly pondCenter = POND.clone();
  readonly boundsRadius = WORLD_RADIUS - 6;
  readonly obstacles: { x: number; z: number; r: number }[] = [];
  /** Solid meshes that can block a close-up camera (trees, logs, rocks, bench, shrubs); grass/ferns/reeds part instead. */
  readonly occluders: THREE.Object3D[] = [];
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  exposure = 1;

  private rng = mulberry32(20261205);
  private pathPts: THREE.Vector2[] = [];
  private sky!: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private water!: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private pollen!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private fireflies!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private cur: Mood;
  private goal: Mood;
  private weights = [0, 0, 0, 0];
  /** Pre-baked sky+ground PMREMs, one per mood (never re-baked per frame). */
  private envMaps: Partial<Record<LightingMode, THREE.WebGLRenderTarget>> = {};
  private envMode: LightingMode = 'daylight';
  private goalMode: LightingMode = 'daylight';
  private envFade = 1;
  private shadowExtent = 26;

  constructor(private scene: THREE.Scene) {
    this.cur = cloneMood(MOODS.daylight);
    this.goal = MOODS.daylight;
    for (const path of PATHS) {
      const curve = new THREE.SplineCurve(path);
      this.pathPts.push(...curve.getSpacedPoints(Math.ceil(curve.getLength() * 1.5)));
    }

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -26; sc.right = 26; sc.top = 26; sc.bottom = -26; sc.near = 1; sc.far = 120;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2.5;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x445522, 1);
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = new THREE.Fog(this.cur.fog.clone(), 38, 135);
    scene.add(this.group);

    this.buildSky();
    this.buildTerrain();
    this.buildWater();
    this.buildLandmarks();
    this.buildRocks();
    this.buildTrees();
    this.buildGroundCover();
    this.buildParticles();
    this.applyMood();
  }

  // ── queries ──

  biomeWeights(x: number, z: number, out = this.weights) {
    const wx = x + (noise2(x * 0.045, z * 0.045) - 0.5) * 16;
    const wz = z + (noise2(x * 0.045 + 31, z * 0.045 + 17) - 0.5) * 16;
    let sum = 0;
    BIOME_ORDER.forEach((b, i) => {
      const [cx, cz, s] = CENTERS[b];
      const w = Math.exp(-((wx - cx) ** 2 + (wz - cz) ** 2) / (2 * s * s));
      out[i] = w * w + (b === 'meadow' ? 1e-3 : 0);
      sum += out[i];
    });
    for (let i = 0; i < 4; i++) out[i] /= sum;
    return out;
  }

  biomeAt(x: number, z: number): BiomeId {
    const w = this.biomeWeights(x, z);
    let best = 0;
    for (let i = 1; i < 4; i++) if (w[i] > w[best]) best = i;
    return BIOME_ORDER[best];
  }

  heightAt(x: number, z: number) {
    const w = this.biomeWeights(x, z, [0, 0, 0, 0]);
    const n = fbm2(x * 0.03, z * 0.03, 3);
    const meadow = n * 1.6 + Math.sin(x * 0.09) * 0.3 + Math.cos(z * 0.07) * 0.35 + 0.4;
    const wood = n * 2.2 + fbm2(x * 0.08, z * 0.08, 2) * 0.9 + 0.5;
    const rd = Math.hypot(x - 30, z + 8);
    let ridge = 1 + 5.2 * (1 - sstep(4, 17, rd)) + fbm2(x * 0.1, z * 0.1, 2) * 1.2;
    const k = ridge / 1.15, f = Math.floor(k);
    ridge = (f + sstep(0.3, 0.7, k - f)) * 1.15;
    const pond = 0.5 + n * 0.6;
    let h = w[0] * meadow + w[1] * wood + w[2] * ridge + w[3] * pond;
    const dp = Math.hypot(x - POND.x, z - POND.y);
    h = THREE.MathUtils.lerp(h, -2.1, 1 - sstep(6.5, 14.5, dp));
    const r = Math.hypot(x, z);
    h += sstep(48, 90, r) * (3 + fbm2(x * 0.05 + 9, z * 0.05, 3) * 8);
    return h;
  }

  isWater(x: number, z: number, depth = 0) {
    return Math.hypot(x - POND.x, z - POND.y) < 15 && this.heightAt(x, z) < WATER_LEVEL - depth;
  }

  pathDistance(x: number, z: number) {
    let d = Infinity;
    for (const p of this.pathPts) d = Math.min(d, (p.x - x) ** 2 + (p.y - z) ** 2);
    return Math.sqrt(d);
  }

  private blocked(x: number, z: number, pad: number) {
    return this.obstacles.some((o) => (o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + pad) ** 2);
  }

  randomPoint(biome: BiomeId, rand: () => number, allowWater: boolean) {
    const [cx, cz, s] = CENTERS[biome];
    for (let i = 0; i < 60; i++) {
      const a = rand() * Math.PI * 2, r = Math.sqrt(rand()) * s * 0.95;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      if (Math.hypot(x, z) > this.boundsRadius) continue;
      if (this.biomeWeights(x, z)[BIOME_ORDER.indexOf(biome)] < 0.3) continue;
      const h = this.heightAt(x, z);
      if (!allowWater && h < WATER_LEVEL + 0.15) continue;
      if (allowWater && h < WATER_LEVEL - 1.2 && rand() < 0.5) continue;
      if (this.blocked(x, z, 0.6)) continue;
      return new THREE.Vector2(x, z);
    }
    return new THREE.Vector2(cx * 0.6, cz * 0.6 + (biome === 'pond' ? -4 : 0));
  }

  biomeView(b: BiomeId): BiomeView {
    const [cx, cz] = CENTERS[b];
    const tx = b === 'pond' ? cx : cx * 0.85, tz = b === 'pond' ? cz + 3 : cz;
    const target = new THREE.Vector3(tx, Math.max(this.heightAt(tx, tz), WATER_LEVEL) + 0.8, tz);
    const off = { meadow: [5, 8.5, 16], woodland: [13, 7.5, 9], ridge: [-13, 8.5, 10], pond: [7, 9, 16] }[b];
    return { target, position: target.clone().add(new THREE.Vector3(...off)) };
  }

  // ── sky ──

  private buildSky() {
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uCloud: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() }, uNight: { value: 0 }, uTime: furShared.uTime,
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() { vDir = position; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith, uHorizon, uCloud, uSunDir, uSunColor; uniform float uNight, uTime;
        varying vec3 vDir;
        float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
        float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.02 + 7.1; a *= 0.5; } return s; }
        void main() {
          vec3 d = normalize(vDir);
          float y = d.y;
          vec3 col = mix(uHorizon, uZenith, pow(smoothstep(-0.02, 1.0, y), 0.55));
          col = mix(col, uHorizon * 0.92, smoothstep(0.0, -0.3, y));
          float s = max(dot(d, uSunDir), 0.0);
          col += uSunColor * (smoothstep(0.9993, 0.9997, s) * 6.0 + pow(s, 14.0) * 0.32 + pow(s, 3.0) * 0.08) * (1.0 - uNight);
          // Moon disc + halo + stars.
          col += vec3(0.86, 0.9, 1.0) * (smoothstep(0.99935, 0.9996, s) * 1.6 + pow(s, 60.0) * 0.25) * uNight;
          if (y > 0.0) {
            vec3 sp = floor(d * 260.0);
            float st = step(0.9972, h31(sp)) * smoothstep(0.02, 0.3, y);
            col += st * uNight * (0.55 + 0.45 * sin(uTime * 2.5 + h31(sp + 3.0) * 40.0));
            vec2 uv = d.xz / (y + 0.18);
            float c = fbm(uv * 1.1 + vec2(uTime * 0.012, uTime * 0.005));
            c = smoothstep(0.52, 0.78, c) * smoothstep(0.0, 0.22, y);
            vec3 cc = uCloud * (0.85 + 0.25 * fbm(uv * 2.3 + 3.0)) + uSunColor * pow(s, 6.0) * 0.25 * (1.0 - uNight);
            col = mix(col, cc, c * 0.85);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb += (h21(gl_FragCoord.xy + fract(uTime) * 17.0) - 0.5) / 255.0; // dither: no 8-bit banding
        }
      `,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), m);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
  }

  // ── terrain ──

  private buildTerrain() {
    const size = 240, seg = 230;
    const g = new THREE.PlaneGeometry(size, size, seg, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const meadowA = C('#78a843'), meadowB = C('#a6c75b'), meadowWarm = C('#b9c766');
    const woodA = C('#4f7433'), woodB = C('#6e8a3c'), litter = C('#7d6a3f'), dapple = C('#9bbd5c');
    const ridgeA = C('#c9a676'), ridgeB = C('#d9bb8a'), alpine = C('#9aa363');
    const sand = C('#d2bd8f'), wet = C('#8a7a55'), mud = C('#4f5036');
    const pathC = C('#b99d6e'), far = C('#8fae6a');
    const w = [0, 0, 0, 0];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = this.heightAt(x, z);
      pos.setY(i, h);
      this.biomeWeights(x, z, w);
      const n1 = fbm2(x * 0.11, z * 0.11, 3), n2 = noise2(x * 0.6, z * 0.6);
      const meadow = mix(mix(meadowA, meadowB, n1), meadowWarm, sstep(0.55, 0.8, n2) * 0.5);
      const wood = mix(mix(woodA, woodB, n1), litter, sstep(0.58, 0.75, fbm2(x * 0.25, z * 0.25, 2)) * 0.7).lerp(dapple, sstep(0.66, 0.8, noise2(x * 0.35 + 7, z * 0.35)) * 0.35);
      const hy = h - Math.floor(h / 1.15) * 1.15;
      const ridge = mix(mix(ridgeA, ridgeB, n1), alpine, sstep(0.45, 0.2, hy / 1.15) * 0.75 * sstep(0.35, 0.6, n2 + 0.2));
      const shore = h < WATER_LEVEL - 0.3 ? mix(wet, mud, sstep(WATER_LEVEL - 0.3, WATER_LEVEL - 1.4, h)) : mix(sand, mix(meadowA, meadowB, n1), sstep(WATER_LEVEL + 0.2, WATER_LEVEL + 1.0, h));
      const c = meadow.multiplyScalar(w[0]).add(wood.multiplyScalar(w[1])).add(ridge.multiplyScalar(w[2])).add(shore.multiplyScalar(w[3]));
      if (h < WATER_LEVEL + 0.5) c.lerp(shore, sstep(WATER_LEVEL + 0.5, WATER_LEVEL - 0.1, h));
      const pd = Math.abs(x) < 30 && z > -16 && z < 28 ? this.pathDistance(x, z) : 99;
      c.lerp(pathC, sstep(1.3, 0.4, pd) * 0.75);
      c.lerp(far, sstep(55, 90, Math.hypot(x, z)) * 0.6);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    const tm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
    tm.onBeforeCompile = (shader) => {
      shader.vertexShader = injectChunk(shader.vertexShader, 'common', 'varying vec3 vTWorld;');
      shader.vertexShader = injectChunk(shader.vertexShader, 'begin_vertex', 'vTWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'common', /* glsl */ `
        varying vec3 vTWorld;
        float tHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        // Value noise with its analytic gradient (xy = d/dx, d/dz).
        vec3 tNoised(vec2 p) {
          vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
          float a = tHash(i), b = tHash(i + vec2(1, 0)), c = tHash(i + vec2(0, 1)), d = tHash(i + vec2(1, 1));
          return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx));
        }
        vec3 tDetail = vec3(0.0); float tFade = 0.0; float tWet = 0.0;`);
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'color_fragment', /* glsl */ `
        // Dual-octave micro-detail, faded with distance (no texture fetches, no far-field shimmer).
        tFade = 1.0 - smoothstep(16.0, 42.0, distance(vTWorld, cameraPosition));
        vec3 tA = tNoised(vTWorld.xz * 1.7), tB = tNoised(vTWorld.xz * 6.3 + 13.1);
        tDetail = vec3(tA.x * 0.6 + tB.x * 0.4, tA.yz * 1.7 * 0.6 + tB.yz * 6.3 * 0.4);
        diffuseColor.rgb *= 1.0 + ((tA.x - 0.5) * 0.22 + (tB.x - 0.5) * 0.14) * tFade;
        // Damp shoreline band: darker soil that glistens with sky reflections.
        tWet = 1.0 - smoothstep(${(WATER_LEVEL + 0.05).toFixed(2)}, ${(WATER_LEVEL + 0.32).toFixed(2)}, vTWorld.y);
        diffuseColor.rgb *= 1.0 - 0.38 * tWet;`);
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'roughnessmap_fragment', 'roughnessFactor = mix(roughnessFactor, 0.2, tWet);');
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'normal_fragment_maps',
        'normal = normalize(normal + (viewMatrix * vec4(-tDetail.y, 0.0, -tDetail.z, 0.0)).xyz * 0.05 * tFade);');
    };
    tm.customProgramCacheKey = () => 'wps-terrain-v1';
    const mesh = new THREE.Mesh(g, tm);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // ── water ──

  private buildWater() {
    const m = new THREE.ShaderMaterial({
      transparent: true, fog: true, depthWrite: false,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uDeep: { value: C('#2f6a6e') }, uShallow: { value: C('#7fb8a4') }, uSky: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() }, uCenter: { value: POND.clone() },
      }]),
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute float aDepth;
        varying vec3 vWorld; varying float vDepth;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; vDepth = aDepth;
          vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform vec3 uDeep, uShallow, uSky, uSunDir, uSunColor; uniform vec2 uCenter; uniform float uTime, uNight;
        uniform vec4 uAnimals[${MAX_PARTERS}];
        varying vec3 vWorld; varying float vDepth;
        float wHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float wNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 p = vWorld.xz;
          float t = uTime;
          vec2 g = vec2(0.0);
          g += vec2(0.8, 0.6) * cos(dot(p, vec2(0.8, 0.6)) * 1.7 + t * 1.1) * 0.05;
          g += vec2(-0.5, 0.86) * cos(dot(p, vec2(-0.5, 0.86)) * 2.6 + t * 1.6) * 0.035;
          g += vec2(0.2, -0.98) * cos(dot(p, vec2(0.2, -0.98)) * 4.3 + t * 2.3) * 0.02;
          float rr = length(p - uCenter - vec2(2.0, -1.5));
          g += normalize(p - uCenter - vec2(2.0, -1.5) + 1e-4) * cos(rr * 5.0 - t * 2.2) * 0.02 * exp(-rr * 0.18);
          // Swim ripples: concentric rings around every swimming animal (uAnimals.z = swim amount, w = body radius).
          for (int i = 0; i < ${MAX_PARTERS}; i++) {
            vec4 a = uAnimals[i];
            if (a.z <= 0.01) continue;
            vec2 d = p - a.xy;
            float r = length(d);
            g += d / max(r, 1e-3) * cos(r * 10.0 - t * 4.5) * 0.07 * a.z * exp(-(r - a.w) * 1.2) * smoothstep(a.w * 0.5, a.w * 1.1, r);
          }
          vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
          vec3 v = normalize(cameraPosition - vWorld);
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
          float depth = max(vDepth, 0.0);
          // Beer-Lambert: light travels down and back up, red is absorbed first -> clear gold shallows, teal depths.
          vec3 trans = exp(-depth * 2.0 * vec3(0.75, 0.32, 0.26));
          float opacity = 1.0 - exp(-depth * 1.5);
          vec3 col = mix(uDeep, uShallow * trans + uDeep * (1.0 - trans), trans.g);
          col = mix(col, uSky, fres * 0.85);
          col += uSunColor * pow(max(dot(n, normalize(uSunDir + v)), 0.0), 220.0) * 2.5;
          // Animated shore foam along the waterline.
          float foam = (1.0 - smoothstep(0.0, 0.16, depth))
                     * smoothstep(0.5, 0.8, wNoise(p * 3.0 + vec2(t * 0.3, -t * 0.2)) * 0.55 + wNoise(p * 8.0 - t * 0.6) * 0.3 + 0.3 * sin(depth * 55.0 - t * 2.2));
          col = mix(col, vec3(0.93, 0.95, 0.93) * mix(1.0, 0.35, uNight), foam * 0.75);
          float alpha = mix(0.22 + 0.73 * opacity, 0.96, fres);
          alpha = max(alpha, foam * 0.75) * smoothstep(0.0, 0.07, vDepth); // soft shoreline feather
          // Shallow caustics on the visible bed (scaled by 1/alpha so they read through the transparency).
          vec2 cp = p * 1.6 + g * 3.0;
          float caus = pow(abs(sin(cp.x + t * 0.9 + sin(cp.y * 1.3 + t * 0.7))) * abs(sin(cp.y * 1.1 - t * 0.8 + sin(cp.x * 1.2))), 6.0);
          col += uSunColor * caus * exp(-depth * 2.2) * (1.0 - opacity) * 0.5 * (1.0 - uNight) / max(alpha, 0.3);
          gl_FragColor = vec4(col, alpha);
          #include <fog_fragment>
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    m.uniforms.uTime = furShared.uTime;
    m.uniforms.uNight = furShared.uNight;
    m.uniforms.uAnimals = groundShared.uAnimals; // after merge(), which clones: keep the live shared array
    // Subdivided disc with the real water depth per vertex (rotation baked in so depth samples the right xz).
    const wg = new THREE.RingGeometry(0.05, 16, 96, 36).rotateX(-Math.PI / 2).translate(POND.x, 0, POND.y);
    const wp = wg.getAttribute('position');
    const depth = new Float32Array(wp.count);
    for (let i = 0; i < wp.count; i++) depth[i] = WATER_LEVEL - this.heightAt(wp.getX(i), wp.getZ(i));
    wg.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
    this.water = new THREE.Mesh(wg, m);
    this.water.position.y = WATER_LEVEL;
    this.water.renderOrder = 2;
    this.group.add(this.water);

    // Lily pads + flowers.
    const rnd = this.rng;
    const padGeo = new THREE.CircleGeometry(0.45, 18, 0.3, Math.PI * 2 - 0.6);
    padGeo.rotateX(-Math.PI / 2);
    const pads = new THREE.InstancedMesh(padGeo, new THREE.MeshStandardMaterial({ roughness: 0.38, side: THREE.DoubleSide }), 40);
    const flowerGeo = mergeGeometries([
      paint(new THREE.ConeGeometry(0.16, 0.16, 8, 1, true).rotateX(Math.PI).translate(0, 0.1, 0), () => C('#f4bfd0')),
      paint(new THREE.SphereGeometry(0.05, 8, 6).translate(0, 0.07, 0), () => C('#f2d24a')),
    ])!;
    const flowers = new THREE.InstancedMesh(flowerGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), 12);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    let pi = 0, fi = 0;
    for (let tries = 0; tries < 400 && pi < 40; tries++) {
      const a = rnd() * Math.PI * 2, r = 2.5 + rnd() * 9;
      const x = POND.x + Math.cos(a) * r, z = POND.y + Math.sin(a) * r;
      if (this.heightAt(x, z) > WATER_LEVEL - 0.25) continue;
      const sc = 0.7 + rnd() * 0.7;
      q.setFromEuler(new THREE.Euler(0, rnd() * 6.28, 0));
      m4.compose(new THREE.Vector3(x, WATER_LEVEL + 0.015, z), q, s.set(sc, 1, sc));
      pads.setMatrixAt(pi, m4);
      pads.setColorAt(pi, mix(C('#5d8f3a'), C('#86b04a'), rnd()));
      pi++;
      if (fi < 12 && rnd() < 0.3) { m4.compose(new THREE.Vector3(x, WATER_LEVEL + 0.02, z), q, s.set(1, 1, 1)); flowers.setMatrixAt(fi++, m4); }
    }
    pads.count = pi; flowers.count = fi;
    pads.receiveShadow = true;
    this.group.add(pads, flowers);
  }

  // ── landmarks: stepping stones, linen blanket, bench ──

  private buildLandmarks() {
    const rnd = this.rng;
    const stoneGeo = new THREE.CylinderGeometry(0.44, 0.5, 0.16, 14, 1);
    const sp = stoneGeo.getAttribute('position');
    for (let i = 0; i < sp.count; i++) {
      const x = sp.getX(i), z = sp.getZ(i);
      const k = 1 + (noise2(x * 3 + 2, z * 3) - 0.5) * 0.3;
      sp.setXYZ(i, x * k, sp.getY(i) + (sp.getY(i) > 0 ? (noise2(x * 5, z * 5) - 0.5) * 0.04 : 0), z * k);
    }
    stoneGeo.computeVertexNormals();
    const stones = new THREE.InstancedMesh(stoneGeo, new THREE.MeshStandardMaterial({ roughness: 0.85 }), 140);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    let n = 0;
    for (const path of PATHS) {
      const curve = new THREE.SplineCurve(path);
      const count = Math.floor(curve.getLength() / 1.25);
      for (let i = 0; i <= count && n < 140; i++) {
        const t = i / count;
        const p = curve.getPointAt(t), tan = curve.getTangentAt(t);
        const off = (i % 2 ? 1 : -1) * 0.28;
        const x = p.x - tan.y * off, z = p.y + tan.x * off;
        if (this.heightAt(x, z) < WATER_LEVEL + 0.1) continue;
        q.setFromEuler(new THREE.Euler(0, rnd() * 6.28, 0));
        const sc = 0.8 + rnd() * 0.45;
        m4.compose(v.set(x, this.heightAt(x, z) + 0.03, z), q, s.set(sc, 1, sc));
        stones.setMatrixAt(n, m4);
        stones.setColorAt(n, mix(C('#d6c3a2'), C('#b9a283'), rnd()));
        n++;
      }
    }
    stones.count = n;
    stones.receiveShadow = true;
    this.group.add(stones);

    // Woven linen blanket draped on the meadow.
    const bx = 6.5, bz = 17.5, bRot = 0.35;
    const blanket = new THREE.PlaneGeometry(2.8, 2.0, 28, 20);
    blanket.rotateX(-Math.PI / 2);
    blanket.rotateY(bRot);
    const bp = blanket.getAttribute('position');
    for (let i = 0; i < bp.count; i++) {
      const x = bp.getX(i) + bx, z = bp.getZ(i) + bz;
      bp.setY(i, this.heightAt(x, z) + 0.035 + (noise2(x * 2.5, z * 2.5) - 0.5) * 0.04);
      bp.setX(i, x); bp.setZ(i, z);
    }
    blanket.computeVertexNormals();
    const tex = new THREE.CanvasTexture(linenCanvas());
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const bm = new THREE.Mesh(blanket, new THREE.MeshStandardMaterial({ map: tex, roughness: 1, side: THREE.DoubleSide }));
    bm.receiveShadow = true;
    this.group.add(bm);

    // Wooden bench.
    const wood = new THREE.MeshStandardMaterial({ color: '#9a6a42', roughness: 0.75 });
    const bench = new THREE.Group();
    for (let i = 0; i < 3; i++) bench.add(new THREE.Mesh(new RoundedBoxGeometry(2.3, 0.07, 0.17, 2, 0.03), wood).translateY(0.52).translateZ(-0.2 + i * 0.2));
    for (let i = 0; i < 2; i++) {
      const slat = new THREE.Mesh(new RoundedBoxGeometry(2.3, 0.15, 0.06, 2, 0.025), wood);
      slat.position.set(0, 0.78 + i * 0.22, -0.36);
      slat.rotation.x = -0.15;
      bench.add(slat);
    }
    for (const x of [-0.95, 0.95]) for (const z of [-0.25, 0.22]) bench.add(new THREE.Mesh(new RoundedBoxGeometry(0.1, z < 0 ? 1.15 : 0.52, 0.1, 2, 0.03), wood).translateX(x).translateY(z < 0 ? 0.57 : 0.26).translateZ(z));
    bench.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
    const benchX = 10, benchZ = 13.5;
    bench.position.set(benchX, this.heightAt(benchX, benchZ), benchZ);
    bench.rotation.y = -0.9;
    this.group.add(bench);
    this.occluders.push(bench);
    this.obstacles.push({ x: benchX, z: benchZ, r: 1.3 });
  }

  // ── rocks ──

  private rockGeometry(seed: number, palette: 'sand' | 'granite') {
    let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 3);
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    g = mergeVertices(g);
    const pos = g.getAttribute('position');
    const p = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const k = 1 + (fbm2(p.x * 1.6 + seed, p.z * 1.6 + p.y * 1.3, 3) - 0.5) * 0.55;
      p.multiplyScalar(k);
      if (p.y < -0.2) p.y = -0.2 + (p.y + 0.2) * 0.3;
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    g.computeVertexNormals();
    const col = new Float32Array(pos.count * 3);
    const a = palette === 'sand' ? C('#c99f68') : C('#a39d95'), b = palette === 'sand' ? C('#e0c18e') : C('#8a857f'), lichen = C('#b7b46a');
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const band = palette === 'sand' ? 0.5 + 0.5 * Math.sin(p.y * 9 + noise2(p.x * 2, p.z * 2) * 2) : noise2(p.x * 9 + p.y * 7, p.z * 9);
      const c = mix(a, b, band);
      if (g.getAttribute('normal').getY(i) > 0.6) c.lerp(lichen, sstep(0.6, 0.8, noise2(p.x * 4 + seed, p.z * 4)) * 0.5);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  }

  private buildRocks() {
    const rnd = this.rng;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
    const variants = [this.rockGeometry(1.3, 'sand'), this.rockGeometry(7.7, 'sand'), this.rockGeometry(4.2, 'granite')];
    const lists: THREE.Matrix4[][] = [[], [], []];
    const add = (vi: number, x: number, z: number, sx: number, sy: number, sz: number, y?: number) => {
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y ?? this.heightAt(x, z) - sy * 0.15, z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 0.15, rnd() * 6.28, (rnd() - 0.5) * 0.15)),
        new THREE.Vector3(sx, sy, sz));
      lists[vi].push(m);
      return m;
    };
    // Rocky ridge: stepped warm ledges.
    for (let k = 0; k < 13; k++) {
      const a = (k / 13) * Math.PI * 2 + rnd() * 0.4, r = 4 + rnd() * 10;
      const x = 30 + Math.cos(a) * r, z = -8 + Math.sin(a) * r;
      const big = 1.4 + rnd() * 1.4;
      const h = this.heightAt(x, z);
      add(k % 3 === 2 ? 2 : k % 2, x, z, big * 1.3, big * 0.55, big, h - 0.2);
      if (rnd() < 0.7) add(rnd() < 0.5 ? 0 : 1, x + (rnd() - 0.5) * big, z + (rnd() - 0.5) * big, big * 0.7, big * 0.45, big * 0.65, h + big * 0.35);
      this.obstacles.push({ x, z, r: big * 1.15 });
    }
    // Scattered boulders: woodland (granite), shore and meadow.
    const scatter = (n: number, cx: number, cz: number, rad: number, vi: number, sMin: number, sMax: number) => {
      for (let i = 0; i < n; i++) {
        const a = rnd() * 6.28, r = Math.sqrt(rnd()) * rad;
        const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
        if (this.heightAt(x, z) < WATER_LEVEL + 0.1 || this.pathDistance(x, z) < 1.5) continue;
        const s = sMin + rnd() * (sMax - sMin);
        add(vi, x, z, s * 1.2, s * 0.7, s);
        if (s > 0.6) this.obstacles.push({ x, z, r: s * 1.1 });
      }
    };
    scatter(8, -28, -6, 15, 2, 0.4, 1.0);
    scatter(6, 0, -27, 15, 2, 0.35, 0.8);
    scatter(4, 0, 12, 18, 0, 0.3, 0.7);
    lists.forEach((l, i) => {
      if (!l.length) return;
      const im = new THREE.InstancedMesh(variants[i], mat, l.length);
      l.forEach((m, j) => im.setMatrixAt(j, m));
      im.castShadow = true; im.receiveShadow = true;
      this.group.add(im);
      this.occluders.push(im);
    });

    // River pebbles around the shore.
    const peb = new THREE.InstancedMesh(new THREE.SphereGeometry(0.12, 8, 6), new THREE.MeshStandardMaterial({ roughness: 0.6 }), 240);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < 1200 && n < 240; i++) {
      const a = rnd() * 6.28, r = 10 + rnd() * 6;
      const x = POND.x + Math.cos(a) * r, z = POND.y + Math.sin(a) * r;
      const h = this.heightAt(x, z);
      if (h < WATER_LEVEL - 0.35 || h > WATER_LEVEL + 0.6) continue;
      const sc = 0.5 + rnd() * 1.3;
      q.setFromEuler(new THREE.Euler(0, rnd() * 6.28, 0));
      m4.compose(v.set(x, h + 0.02, z), q, s.set(sc * 1.3, sc * 0.45, sc));
      peb.setMatrixAt(n, m4);
      peb.setColorAt(n, mix(C('#9c968d'), C('#d4cbbb'), rnd()));
      n++;
    }
    peb.count = n;
    peb.receiveShadow = true;
    this.group.add(peb);
  }

  // ── trees ──

  private buildTrees() {
    const rnd = this.rng;
    const bark = C('#6b4a32'), barkDark = C('#4e3524');
    const leafShade = C('#3f6a2a'), leafSun = C('#93bd4d');
    const trunk = (r0: number, r1: number, h: number, col: (p: THREE.Vector3) => THREE.Color) => {
      const g = new THREE.CylinderGeometry(r1, r0, h, 9, 6, false).translate(0, h / 2, 0);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + Math.sin(p.getY(i) * 0.8) * 0.06);
      g.computeVertexNormals();
      return paint(g, (pp) => col(pp));
    };
    const leafCol = (top: number, sun = leafSun, shade = leafShade) => (p: THREE.Vector3, n: THREE.Vector3) =>
      mix(shade, sun, 0.25 + n.y * 0.4 + (p.y / top) * 0.2 + (noise2(p.x * 3, p.z * 3) - 0.5) * 0.3);

    const oak = () => {
      const parts = [trunk(0.48, 0.3, 3.6, (p) => mix(barkDark, bark, noise2(p.y * 6, p.x * 6)))];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * 6.28 + rnd() * 0.5, r = i === 0 ? 0 : 1.1 + rnd() * 0.6;
        const y = 4.3 + (i === 0 ? 1.4 : rnd() * 1.2);
        parts.push(placeGeometry(blob(1.35 + rnd() * 0.6, 0.85, i * 3.1, leafCol(6.5)), Math.cos(a) * r, y, Math.sin(a) * r));
      }
      return mergeGeometries(parts)!;
    };
    const birch = () => {
      const white = C('#ece6da'), mark = C('#3a3430');
      const parts = [trunk(0.2, 0.13, 6, (p) => (noise2(p.y * 4.5, p.x * 20) > 0.72 ? mark : white))];
      for (let i = 0; i < 6; i++) {
        const a = rnd() * 6.28, r = 0.4 + rnd() * 0.7;
        parts.push(placeGeometry(blob(0.85 + rnd() * 0.45, 1.15, i * 5.3, leafCol(7, C('#c3d86a'), C('#6f9a3a'))), Math.cos(a) * r, 3.8 + rnd() * 2.6, Math.sin(a) * r));
      }
      return mergeGeometries(parts)!;
    };
    const pine = () => {
      const parts = [trunk(0.32, 0.18, 2.4, () => bark)];
      for (let i = 0; i < 5; i++) {
        const r = 2.1 - i * 0.36, y = 1.6 + i * 1.15;
        const cone = new THREE.ConeGeometry(r, 2.0, 11, 2).translate(0, y + 1, 0);
        const cp = cone.getAttribute('position');
        for (let j = 0; j < cp.count; j++) if (cp.getY(j) < y + 0.2) cp.setY(j, cp.getY(j) - 0.25 * Math.abs(Math.sin(Math.atan2(cp.getZ(j), cp.getX(j)) * 5.5)));
        cone.computeVertexNormals();
        parts.push(paint(cone, leafCol(8, C('#5f8f4f'), C('#24472c'))));
      }
      return mergeGeometries(parts)!;
    };
    const willow = () => {
      const parts = [trunk(0.6, 0.4, 4.2, (p) => mix(barkDark, bark, noise2(p.y * 5, p.z * 5)))];
      parts.push(placeGeometry(blob(2.8, 0.55, 2.2, leafCol(6, C('#a9c463'), C('#56803a'))), 0, 5.2, 0));
      for (let i = 0; i < 90; i++) {
        const a = rnd() * 6.28, r = 1.6 + rnd() * 1.3, len = 2.4 + rnd() * 1.8;
        const strand = new THREE.CylinderGeometry(0.07, 0.025, len, 4, 3).translate(0, -len / 2, 0);
        parts.push(placeGeometry(paint(strand, (p) => mix(C('#bcd27a'), C('#6f9443'), -p.y / len + rnd() * 0.2)), Math.cos(a) * r, 5.4 - r * 0.25, Math.sin(a) * r, 1, 0, (rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.1));
      }
      return mergeGeometries(parts)!;
    };

    type Spot = { x: number; z: number; s: number; ry: number };
    const spots: Record<string, Spot[]> = { oak: [], birch: [], pine: [], willow: [] };
    const tryPlace = (kind: string, x: number, z: number, s: number, gap: number) => {
      if (Math.hypot(x, z) > WORLD_RADIUS + 18) return;
      if (this.heightAt(x, z) < WATER_LEVEL + 0.3 || this.pathDistance(x, z) < 2.2) return;
      if (this.blocked(x, z, gap)) return;
      spots[kind].push({ x, z, s, ry: rnd() * 6.28 });
      this.obstacles.push({ x, z, r: (kind === 'willow' ? 0.7 : 0.45) * s + 0.2 });
    };
    for (let i = 0; i < 260; i++) {
      const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 19;
      const x = -30 + Math.cos(a) * r, z = -6 + Math.sin(a) * r * 1.2;
      if (this.biomeWeights(x, z)[1] < 0.45) continue;
      const k = rnd();
      tryPlace(k < 0.36 ? 'oak' : k < 0.66 ? 'birch' : 'pine', x, z, 0.75 + rnd() * 0.5, 2.6);
    }
    for (let i = 0; i < 26; i++) {
      const a = rnd() * 6.28, r = 46 + rnd() * 20;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      tryPlace(Math.abs(x - 30) < 25 && z < 10 ? 'pine' : rnd() < 0.5 ? 'oak' : 'pine', x, z, 0.9 + rnd() * 0.6, 4);
    }
    for (const [x, z] of [[-17, 22], [18, 24], [-16, 9]]) tryPlace('oak', x, z, 1.1, 2);
    for (const [x, z] of [[-9, -36], [9, -37.5], [-12, -24]]) tryPlace('willow', x, z, 1, 2);

    const leafMat = windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.66 }), 0.07, 7);
    const willowMat = windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, side: THREE.DoubleSide }), 0.16, 6);
    const build: Record<string, () => THREE.BufferGeometry> = { oak, birch, pine, willow };
    for (const kind of Object.keys(spots)) {
      const list = spots[kind];
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(build[kind](), kind === 'willow' ? willowMat : leafMat, list.length);
      const m4 = new THREE.Matrix4();
      list.forEach((sp, i) => {
        m4.compose(new THREE.Vector3(sp.x, this.heightAt(sp.x, sp.z) - 0.1, sp.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sp.ry, 0)), new THREE.Vector3(sp.s, sp.s, sp.s));
        im.setMatrixAt(i, m4);
      });
      im.castShadow = true;
      im.receiveShadow = true;
      this.group.add(im);
      this.occluders.push(im);
    }

    // Mossy logs.
    const log = paint(new THREE.CylinderGeometry(0.34, 0.4, 3.2, 12, 4).rotateZ(Math.PI / 2), (p, n) =>
      mix(mix(barkDark, bark, noise2(p.x * 3, p.z * 8)), C('#6f9a3a'), sstep(0.25, 0.7, n.y) * sstep(0.35, 0.6, noise2(p.x * 2.5, p.y * 4 + 3))));
    const logs = new THREE.InstancedMesh(log, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), 6);
    let n = 0;
    for (let i = 0; i < 80 && n < 6; i++) {
      const x = -30 + (rnd() - 0.5) * 26, z = -6 + (rnd() - 0.5) * 26;
      if (this.blocked(x, z, 1.8) || this.pathDistance(x, z) < 2.5 || this.biomeWeights(x, z)[1] < 0.5) continue;
      logs.setMatrixAt(n++, new THREE.Matrix4().compose(new THREE.Vector3(x, this.heightAt(x, z) + 0.25, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rnd() * 6.28, 0)), new THREE.Vector3(1, 1, 1)));
      this.obstacles.push({ x, z, r: 1.7 });
    }
    logs.count = n;
    logs.castShadow = true; logs.receiveShadow = true;
    this.group.add(logs);
    this.occluders.push(logs);
  }

  // ── grass, flowers, ferns, reeds, shrubs ──

  private buildGroundCover() {
    const rnd = this.rng;
    // Grass tuft: 3 curved blades, normalized height 1, normals pointing up so it shades like the ground.
    const tuft = new THREE.BufferGeometry();
    const P: number[] = [], Cc: number[] = [], N: number[] = [], I: number[] = [];
    for (let b = 0; b < 3; b++) {
      const a = (b / 3) * Math.PI * 2 + 0.3, lean = 0.18 + b * 0.05;
      const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
      const base = P.length / 3;
      const rows = [[0, 0.05], [0.4, 0.04], [0.75, 0.025], [1, 0]] as const;
      rows.forEach(([y, w]) => {
        const off = lean * y * y;
        for (const sgn of [-1, 1]) {
          if (w === 0 && sgn === 1) continue;
          P.push(dx * off + px * w * sgn, y, dz * off + pz * w * sgn);
          N.push(0, 1, 0);
          const c = 0.45 + y * 0.6;
          Cc.push(c, c, c);
        }
      });
      const tris = [base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4, base + 3, base + 5, base + 4, base + 4, base + 5, base + 6];
      // Both windings instead of DoubleSide: keeps the up-facing normal on back faces (no black blades).
      I.push(...tris);
      for (let t = 0; t < tris.length; t += 3) I.push(tris[t], tris[t + 2], tris[t + 1]);
    }
    tuft.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    tuft.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    tuft.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3));
    tuft.setIndex(I);
    const grassMat = windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), 0.1, 1, true, true);
    const MAXG = 22000;
    const grass = new THREE.InstancedMesh(tuft, grassMat, MAXG);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler();
    const tints = [C('#8cc04c'), C('#5e8c3a'), C('#b5b864'), C('#79ad4a')];
    const w = [0, 0, 0, 0];
    let g = 0;
    for (let i = 0; i < 60000 && g < MAXG; i++) {
      const x = (rnd() - 0.5) * 130, z = (rnd() - 0.5) * 130;
      const r = Math.hypot(x, z);
      if (r > 64) continue;
      this.biomeWeights(x, z, w);
      const density = w[0] * 1.0 + w[1] * 0.5 + w[2] * 0.22 + w[3] * 0.7;
      if (rnd() > density * (r > 48 ? 0.5 : 1)) continue;
      const h = this.heightAt(x, z);
      if (h < WATER_LEVEL + 0.12 || this.pathDistance(x, z) < 0.75) continue;
      const tall = 0.16 + rnd() * 0.16 + sstep(0.55, 0.8, noise2(x * 0.15, z * 0.15)) * 0.2;
      q.setFromEuler(e.set(0, rnd() * 6.28, 0));
      m4.compose(v.set(x, h - 0.02, z), q, s.set(0.6 + rnd() * 0.4, tall, 0.6 + rnd() * 0.4));
      grass.setMatrixAt(g, m4);
      let tint = tints[0].clone().multiplyScalar(w[0]).add(tints[1].clone().multiplyScalar(w[1])).add(tints[2].clone().multiplyScalar(w[2])).add(tints[3].clone().multiplyScalar(w[3]));
      tint = tint.multiplyScalar(0.85 + rnd() * 0.3);
      grass.setColorAt(g, tint);
      g++;
    }
    grass.count = g;
    grass.receiveShadow = true;
    this.group.add(grass);

    // Daisies & buttercups.
    const stem = (h: number) => paint(new THREE.CylinderGeometry(0.008, 0.012, h, 4).translate(0, h / 2, 0), () => C('#5c8a34'));
    const daisy = mergeGeometries([
      stem(0.3),
      paint(new THREE.CylinderGeometry(0.075, 0.07, 0.012, 12).translate(0, 0.3, 0), () => C('#fbf8f0')),
      paint(new THREE.SphereGeometry(0.03, 8, 6).scale(1, 0.6, 1).translate(0, 0.31, 0), () => C('#f2c230')),
    ])!;
    const buttercup = mergeGeometries([
      stem(0.26),
      paint(new THREE.SphereGeometry(0.045, 10, 6, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55).translate(0, 0.3, 0), () => C('#ffd23f')),
    ])!;
    const flowerMat = windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), 0.06, 0.32, true);
    for (const [geo, count, tint] of [[daisy, 1500, '#ffffff'], [buttercup, 1000, '#ffffff']] as const) {
      const im = new THREE.InstancedMesh(geo, flowerMat, count);
      let k = 0;
      for (let i = 0; i < count * 6 && k < count; i++) {
        const cx = (rnd() - 0.5) * 90, cz = (rnd() - 0.5) * 90;
        if (this.biomeWeights(cx, cz, w)[0] < 0.45 && rnd() > 0.1) continue;
        // clustered drifts
        if (noise2(cx * 0.12 + (geo === daisy ? 0 : 50), cz * 0.12) < 0.5) continue;
        const h = this.heightAt(cx, cz);
        if (h < WATER_LEVEL + 0.15 || this.pathDistance(cx, cz) < 0.8) continue;
        const sc = 0.6 + rnd() * 0.5;
        m4.compose(v.set(cx, h, cz), q.setFromEuler(e.set((rnd() - 0.5) * 0.2, rnd() * 6.28, (rnd() - 0.5) * 0.2)), s.set(sc, sc, sc));
        im.setMatrixAt(k, m4);
        im.setColorAt(k, C(tint));
        k++;
      }
      im.count = k;
      this.group.add(im);
    }

    // Woodland ferns.
    const fronds: THREE.BufferGeometry[] = [];
    for (let f = 0; f < 6; f++) {
      const leaf = new THREE.PlaneGeometry(0.16, 0.9, 1, 6).translate(0, 0.45, 0);
      const lp = leaf.getAttribute('position');
      for (let i = 0; i < lp.count; i++) {
        const y = lp.getY(i), t = y / 0.9;
        lp.setX(i, lp.getX(i) * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.05)));
        lp.setY(i, Math.sin(t * 1.4) * 0.55);
        lp.setZ(i, (1 - Math.cos(t * 1.4)) * 0.6);
      }
      leaf.computeVertexNormals();
      fronds.push(placeGeometry(paint(leaf, (p) => mix(C('#3f6e2c'), C('#86b34f'), p.z * 1.2)), 0, 0, 0, 1, (f / 6) * 6.28));
    }
    const fern = mergeGeometries(fronds)!;
    const ferns = new THREE.InstancedMesh(fern, windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }), 0.05, 0.6, true), 300);
    let fk = 0;
    for (let i = 0; i < 3000 && fk < 300; i++) {
      const x = -30 + (rnd() - 0.5) * 40, z = -6 + (rnd() - 0.5) * 40;
      if (this.biomeWeights(x, z, w)[1] < 0.5 || this.pathDistance(x, z) < 1 || this.blocked(x, z, 0.1)) continue;
      const sc = 0.7 + rnd() * 0.8;
      m4.compose(v.set(x, this.heightAt(x, z) - 0.03, z), q.setFromEuler(e.set(0, rnd() * 6.28, 0)), s.set(sc, sc, sc));
      ferns.setMatrixAt(fk++, m4);
    }
    ferns.count = fk;
    ferns.receiveShadow = true;
    this.group.add(ferns);

    // Reeds & cattails on the shore.
    const reedParts: THREE.BufferGeometry[] = [];
    for (let b = 0; b < 4; b++) {
      const h = 1.1 + b * 0.18;
      reedParts.push(placeGeometry(paint(new THREE.CylinderGeometry(0.008, 0.02, h, 4).translate(0, h / 2, 0), (p) => mix(C('#5b7d34'), C('#a8b860'), p.y / h)), (b - 1.5) * 0.06, 0, (b % 2) * 0.05, 1, 0, (b - 1.5) * 0.08, 0));
    }
    reedParts.push(paint(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 8).translate(0.02, 1.25, 0), () => C('#6b4a2e')));
    const reeds = new THREE.InstancedMesh(mergeGeometries(reedParts)!, windify(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), 0.1, 1.4, true), 220);
    let rk = 0;
    for (let i = 0; i < 4000 && rk < 220; i++) {
      const a = rnd() * 6.28, r = 9 + rnd() * 6;
      const x = POND.x + Math.cos(a) * r, z = POND.y + Math.sin(a) * r;
      const h = this.heightAt(x, z);
      if (h < WATER_LEVEL - 0.45 || h > WATER_LEVEL + 0.35 || noise2(x * 0.4, z * 0.4) < 0.45) continue;
      const sc = 0.75 + rnd() * 0.5;
      m4.compose(v.set(x, h - 0.05, z), q.setFromEuler(e.set(0, rnd() * 6.28, 0)), s.set(sc, sc, sc));
      reeds.setMatrixAt(rk++, m4);
    }
    reeds.count = rk;
    this.group.add(reeds);

    // Alpine shrubs with heather on the ridge.
    const shrub = mergeGeometries([
      placeGeometry(blob(0.45, 0.7, 1, (_p, n) => mix(C('#5f7a4a'), C('#9cae6e'), n.y * 0.5 + 0.5)), 0, 0.25, 0),
      placeGeometry(blob(0.32, 0.7, 4, (p) => (noise2(p.x * 12, p.z * 12) > 0.7 ? C('#b07ab8') : C('#7d955a'))), 0.35, 0.2, 0.1),
    ])!;
    const shrubs = new THREE.InstancedMesh(shrub, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), 110);
    let sk = 0;
    for (let i = 0; i < 2000 && sk < 110; i++) {
      const x = 30 + (rnd() - 0.5) * 34, z = -8 + (rnd() - 0.5) * 34;
      if (this.biomeWeights(x, z, w)[2] < 0.45 || this.blocked(x, z, 0.3) || this.pathDistance(x, z) < 1.2) continue;
      const sc = 0.6 + rnd() * 0.9;
      m4.compose(v.set(x, this.heightAt(x, z) - 0.05, z), q.setFromEuler(e.set(0, rnd() * 6.28, 0)), s.set(sc, sc, sc));
      shrubs.setMatrixAt(sk++, m4);
    }
    shrubs.count = sk;
    shrubs.castShadow = true; shrubs.receiveShadow = true;
    this.group.add(shrubs);
    this.occluders.push(shrubs);
  }

  // ── pollen motes (day) & fireflies (night) ──

  private buildParticles() {
    const make = (count: number, spread: [number, number, number], color: string, size: number, firefly: boolean) => {
      const rnd = this.rng;
      const pos = new Float32Array(count * 3), seed = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        pos.set([(rnd() - 0.5) * spread[0], rnd() * spread[1], (rnd() - 0.5) * spread[2]], i * 3);
        seed.set([rnd(), rnd(), rnd(), 0.5 + rnd()], i * 4);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
      const m = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uTime: furShared.uTime, uCenter: { value: new THREE.Vector3() }, uAlpha: { value: 0 }, uColor: { value: C(color) }, uSize: { value: size }, uSpread: { value: new THREE.Vector3(...spread) } },
        vertexShader: /* glsl */ `
          attribute vec4 seed; uniform float uTime, uSize; uniform vec3 uCenter, uSpread; varying float vA;
          void main() {
            vec3 p = position;
            float t = uTime * (0.35 + seed.w * 0.25);
            p += vec3(sin(t + seed.x * 6.28) * 1.6, sin(t * 0.7 + seed.y * 6.28) * ${firefly ? '0.6' : '0.9'}, cos(t * 0.8 + seed.z * 6.28) * 1.6);
            p.x += uTime * ${firefly ? '0.0' : '0.25'};
            vec3 rel = mod(p - uCenter + uSpread * 0.5 * vec3(1.0, 0.0, 1.0), uSpread * vec3(1.0, 100.0, 1.0)) - uSpread * 0.5 * vec3(1.0, 0.0, 1.0);
            vec3 wp = vec3(uCenter.x + rel.x, uCenter.y - 0.6 + p.y, uCenter.z + rel.z);
            vec4 mv = modelViewMatrix * vec4(wp, 1.0);
            gl_Position = projectionMatrix * mv;
            vA = ${firefly ? 'smoothstep(0.45, 1.0, sin(uTime * (1.2 + seed.w) + seed.x * 30.0))' : '0.55 + 0.45 * sin(uTime * 2.0 + seed.y * 20.0)'};
            gl_PointSize = uSize * seed.w * (220.0 / -mv.z);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor; uniform float uAlpha; varying float vA;
          void main() {
            float d = length(gl_PointCoord - 0.5);
            float a = smoothstep(0.5, 0.0, d);
            gl_FragColor = vec4(uColor * (a * a * 1.6 + smoothstep(0.18, 0.0, d)), a * vA * uAlpha);
          }
        `,
      });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      this.scene.add(pts);
      return pts;
    };
    this.pollen = make(320, [40, 7, 40], '#ffe7a8', 0.6, false);
    this.fireflies = make(220, [44, 3, 44], '#d8ff7a', 2.4, true);
  }

  // ── image-based lighting ──

  /** Bake one small sky + warm-ground-bounce PMREM per mood, once. The sun disc is left out: the directional light supplies it. */
  bakeEnvironment(renderer: THREE.WebGLRenderer) {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() } },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith, uHorizon, uGround, uSunDir, uSunColor; varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 col = mix(uHorizon, uZenith, pow(smoothstep(0.0, 1.0, d.y), 0.55));
          col = mix(col, uGround, smoothstep(0.02, -0.25, d.y));
          float s = max(dot(d, uSunDir), 0.0);
          col += uSunColor * (pow(s, 8.0) * 0.5 + pow(s, 2.0) * 0.1);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const envScene = new THREE.Scene();
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mat);
    envScene.add(sphere);
    const pmrem = new THREE.PMREMGenerator(renderer);
    const u = mat.uniforms;
    for (const mode of Object.keys(MOODS) as LightingMode[]) {
      const m = MOODS[mode];
      u.uZenith.value.copy(m.zenith); u.uHorizon.value.copy(m.horizon);
      // Ground bounce: the mood's ground tint lit by the sun.
      u.uGround.value.copy(m.hemiGround).multiplyScalar(0.35 + 0.25 * m.sunIntensity * Math.max(m.sunDir.y, 0));
      u.uSunDir.value.copy(m.sunDir); u.uSunColor.value.copy(m.sunColor).multiplyScalar(m.night > 0.5 ? 0.3 : 1);
      this.envMaps[mode] = pmrem.fromScene(envScene, 0.02);
    }
    pmrem.dispose();
    sphere.geometry.dispose();
    mat.dispose();
    this.envMode = this.goalMode;
    this.scene.environment = this.envMaps[this.envMode]!.texture;
    this.scene.environmentIntensity = this.cur.env;
  }

  // ── moods ──

  setMood(mode: LightingMode, instant = false) {
    this.goal = MOODS[mode];
    this.goalMode = mode;
    if (instant) {
      this.cur = cloneMood(this.goal);
      this.envMode = mode;
      if (this.envMaps[mode]) this.scene.environment = this.envMaps[mode]!.texture;
      this.applyMood();
    }
  }

  private applyMood() {
    const m = this.cur;
    this.sun.color.copy(m.sunColor);
    this.sun.intensity = m.sunIntensity;
    this.hemi.color.copy(m.hemiSky);
    this.hemi.groundColor.copy(m.hemiGround);
    this.hemi.intensity = m.hemiIntensity;
    // The env map swaps discretely while moods blend: dip its intensity through the swap so it never pops.
    this.scene.environmentIntensity = m.env * (0.55 + 0.45 * this.envFade);
    (this.scene.fog as THREE.Fog).color.copy(m.fog);
    const su = this.sky.material.uniforms;
    su.uZenith.value.copy(m.zenith); su.uHorizon.value.copy(m.horizon); su.uCloud.value.copy(m.cloud);
    su.uSunDir.value.copy(m.sunDir); su.uSunColor.value.copy(m.sunColor); su.uNight.value = m.night;
    const wu = this.water.material.uniforms;
    wu.uSky.value.copy(m.horizon).lerp(m.zenith, 0.35);
    wu.uSunDir.value.copy(m.sunDir); wu.uSunColor.value.copy(m.sunColor).multiplyScalar(m.night > 0.5 ? 0.5 : 1);
    furShared.uRimColor.value.copy(m.rim).multiplyScalar(0.18 + m.night * 0.2);
    furShared.uNight.value = m.night;
    groundShared.uSunCol.value.copy(m.sunColor).multiplyScalar(1 - m.night * 0.85);
    this.pollen.material.uniforms.uAlpha.value = (1 - m.night) * 0.75;
    this.fireflies.material.uniforms.uAlpha.value = m.night;
    this.exposure = m.exposure;
  }

  /**
   * pet: the focused animal + camera, so the sun's shadow frustum tightens around the close-up and grass/ferns/reeds
   * on the camera-to-animal sightline bend out of the way.
   */
  update(dt: number, camera: THREE.Camera, focus: THREE.Vector3,
    animals: { pos: THREE.Vector3; size: number; swimming: boolean; rig: { dims: { radius: number } } }[],
    pet: { pos: THREE.Vector3; camera: THREE.Vector3 } | null = null) {
    groundShared.uFocus.value.copy(focus);
    const slots = groundShared.uAnimals.value;
    const spare = MAX_PARTERS - animals.length;
    slots.forEach((v, i) => {
      const a = animals[i];
      if (a) { v.set(a.pos.x, a.pos.z, a.swimming ? 1 : 0, a.rig.dims.radius * 0.55 * a.size); return; }
      v.set(0, 0, 0, 0);
      if (!pet) return;
      // Spare slots: parting discs spaced along the sightline from just outside the animal to the camera.
      const t = 0.3 + (0.7 * (i - animals.length)) / Math.max(spare - 1, 1);
      v.set(THREE.MathUtils.lerp(pet.pos.x, pet.camera.x, t), THREE.MathUtils.lerp(pet.pos.z, pet.camera.z, t), 0, 0.75);
    });
    const k = 1 - Math.exp(-dt * 1.8);
    const c = this.cur, g = this.goal;
    c.sunDir.lerp(g.sunDir, k).normalize();
    for (const key of ['sunColor', 'hemiSky', 'hemiGround', 'fog', 'zenith', 'horizon', 'cloud', 'rim'] as const) c[key].lerp(g[key], k);
    c.sunIntensity += (g.sunIntensity - c.sunIntensity) * k;
    c.hemiIntensity += (g.hemiIntensity - c.hemiIntensity) * k;
    c.exposure += (g.exposure - c.exposure) * k;
    c.night += (g.night - c.night) * k;
    c.env += (g.env - c.env) * k;
    if (this.envMode !== this.goalMode) {
      this.envFade = Math.max(0, this.envFade - dt * 3);
      if (this.envFade === 0 && this.envMaps[this.goalMode]) { this.envMode = this.goalMode; this.scene.environment = this.envMaps[this.envMode]!.texture; }
    } else this.envFade = Math.min(1, this.envFade + dt * 3);
    this.applyMood();
    groundShared.uSunView.value.copy(c.sunDir).transformDirection(camera.matrixWorldInverse);
    this.sky.position.copy(camera.position);

    // Shadow frustum: ±26 m while roaming, tight around the close-up in pet mode (texels ~33x smaller).
    const goalExt = pet ? THREE.MathUtils.clamp(pet.camera.distanceTo(pet.pos) * 2, 4.5, 26) : 26;
    this.shadowExtent += (goalExt - this.shadowExtent) * (1 - Math.exp(-dt * 3));
    const ext = this.shadowExtent, sh = this.sun.shadow, sc = sh.camera;
    if (sc.right !== ext) { sc.left = sc.bottom = -ext; sc.right = sc.top = ext; sc.updateProjectionMatrix(); }
    // Acne needs less bias as texels shrink; a large normalBias would detach the finger shadows.
    sh.bias = -0.0004 * (ext / 26);
    sh.normalBias = 0.03 * (ext / 26);
    // Snap the light to whole shadow texels in light space so orbiting never shimmers shadow edges.
    const texel = (2 * ext) / sh.mapSize.x;
    const lx = _lx.crossVectors(_up, c.sunDir).normalize(), ly = _ly.crossVectors(c.sunDir, lx);
    const fx = focus.dot(lx), fy = focus.dot(ly);
    _snap.copy(focus).addScaledVector(lx, Math.round(fx / texel) * texel - fx).addScaledVector(ly, Math.round(fy / texel) * texel - fy);
    this.sun.position.copy(_snap).addScaledVector(c.sunDir, 50);
    this.sun.target.position.copy(_snap);
    this.pollen.material.uniforms.uCenter.value.copy(focus);
    this.fireflies.material.uniforms.uCenter.value.copy(focus);
  }

  dispose() {
    const seen = new Set<unknown>();
    const free = (o: THREE.Object3D) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !seen.has(m.geometry)) { seen.add(m.geometry); m.geometry.dispose(); }
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        if (seen.has(mat)) continue;
        seen.add(mat);
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
        mat.dispose();
      }
    };
    this.group.traverse(free);
    [this.sky, this.pollen, this.fireflies].forEach((o) => { free(o); o.removeFromParent(); });
    this.group.removeFromParent();
    this.scene.remove(this.sun, this.sun.target, this.hemi);
    this.sun.dispose();
    Object.values(this.envMaps).forEach((t) => t.dispose());
    this.envMaps = {};
    this.scene.environment = null;
  }
}

const _up = new THREE.Vector3(0, 1, 0), _lx = new THREE.Vector3(), _ly = new THREE.Vector3(), _snap = new THREE.Vector3();

function cloneMood(m: Mood): Mood {
  return {
    ...m,
    sunDir: m.sunDir.clone(), sunColor: m.sunColor.clone(), hemiSky: m.hemiSky.clone(), hemiGround: m.hemiGround.clone(),
    fog: m.fog.clone(), zenith: m.zenith.clone(), horizon: m.horizon.clone(), cloud: m.cloud.clone(), rim: m.rim.clone(),
  };
}

function linenCanvas() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#efe4cf';
  g.fillRect(0, 0, 256, 256);
  // Plaid bands: terracotta + moss on vellum.
  const band = (pos: number, w: number, color: string, vertical: boolean) => {
    g.fillStyle = color;
    if (vertical) g.fillRect(pos, 0, w, 256); else g.fillRect(0, pos, 256, w);
  };
  g.globalAlpha = 0.55;
  for (const v of [true, false]) {
    band(30, 26, '#b95c33', v); band(62, 6, '#b95c33', v); band(150, 18, '#5c7a4a', v); band(176, 4, '#5c7a4a', v); band(218, 10, '#b95c33', v);
  }
  // Weave texture.
  g.globalAlpha = 0.12;
  for (let y = 0; y < 256; y += 2) for (let x = 0; x < 256; x += 2) {
    g.fillStyle = (x + y) % 4 === 0 ? '#ffffff' : '#6b5a44';
    g.fillRect(x, y, 1, 1);
  }
  g.globalAlpha = 1;
  return c;
}
