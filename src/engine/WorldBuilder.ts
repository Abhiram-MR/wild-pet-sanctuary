import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { LightProbeGridWebGL } from 'three/examples/jsm/lighting/LightProbeGridWebGL.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Tree, TreePreset } from '@dgreenheck/ez-tree';
import { InstancedMesh2 } from '@three.ez/instanced-mesh';
import type { BiomeId } from '../data/species';
import type { LightingMode } from './types';
import type { AgentWorld } from './AnimalAgent';
import type { QualityTier } from './QualityManager';
import { furShared, injectChunk } from './FurShader';

const ASSETS = `${import.meta.env.BASE_URL}assets/`;

// ───────────────────────────── exponential height fog ─────────────────────────────
// Every fogged program gets these through ShaderLib (plain {x,y,z} objects: three's uniform cloning copies Vector3s
// but keeps plain objects by reference, so one write here reaches every compiled material).
const fogShared = {
  fogSunDir: { value: { x: 0, y: 1, z: 0 } },
  fogSunColor: { value: { x: 0, y: 0, z: 0 } },
  /** x density at fogHeight.z, y height falloff (1/m), z base height. */
  fogHeight: { value: { x: 0.01, y: 0.1, z: 0 } },
  /** Scene-linear fog / sun-haze colours that tone-map to the display-space ones (scene-linear targets, see fog_fragment). */
  fogColorRT: { value: { x: 0, y: 0, z: 0 } },
  fogSunRT: { value: { x: 0, y: 0, z: 0 } },
};
for (const lib of Object.values(THREE.ShaderLib)) if ('fogColor' in lib.uniforms) Object.assign(lib.uniforms, fogShared);
// Evaluated per vertex (the fur draws 20 shells per pixel; terrain/fur/foliage are finely tessellated), mixed per pixel.
THREE.ShaderChunk.fog_pars_vertex += `
#ifdef USE_FOG
  varying vec2 vFogHaze;
  uniform vec3 fogSunDir, fogHeight;
  #ifndef FOG_EXP2
    uniform float fogNear, fogFar;
  #endif
#endif`;
THREE.ShaderChunk.fog_vertex += /* glsl */ `
#ifdef USE_FOG
  // World ray from the view-space position (the view matrix is rigid: world = R^T * mv + cameraPosition), then the
  // closed-form integral of density a*exp(-b*(y - base)) along it: pools in the pond basin, thins up the ridge.
  vec3 fogRay = transpose( mat3( viewMatrix ) ) * mvPosition.xyz;
  float fogLen = length( fogRay );
  float fogK = fogHeight.y * fogRay.y;
  float fogOptical = fogHeight.x * exp( -fogHeight.y * ( cameraPosition.y - fogHeight.z ) ) * fogLen * ( abs( fogK ) > 1e-3 ? ( 1.0 - exp( -fogK ) ) / fogK : 1.0 );
  vFogHaze.x = 1.0 - exp( -fogOptical );
  #ifndef FOG_EXP2
    vFogHaze.x = max( vFogHaze.x, smoothstep( fogNear, fogFar, -mvPosition.z ) ); // the far rim always dissolves into the sky
  #endif
  // Mie forward scattering: haze glows warm toward the sun.
  vFogHaze.y = pow( max( dot( fogRay / max( fogLen, 1e-4 ), fogSunDir ), 0.0 ), 6.0 );
#endif`;
THREE.ShaderChunk.fog_pars_fragment += '\n#ifdef USE_FOG\nvarying vec2 vFogHaze; uniform vec3 fogSunColor, fogColorRT, fogSunRT;\n#endif';
// three mixes fog after tone mapping + sRGB encoding, so the mood fog colours are display values. Scene-linear targets
// (no TONE_MAPPING: tier-2 composer, pond reflection) use the exact pre-image of those colours through the tone mapper
// (fogColorRT, solved on the CPU) and blend in log2, the domain AgX encodes in: a linear-light mix of the same haze
// fraction lifts every shadow into a murky orange veil once tone mapped.
THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  #ifndef TONE_MAPPING
    vec3 fogTarget = max( fogColorRT + fogSunRT * vFogHaze.y, 1e-4 );
    gl_FragColor.rgb = exp2( mix( log2( max( gl_FragColor.rgb, 1e-4 ) ), log2( fogTarget ), vFogHaze.x ) );
  #else
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor + fogSunColor * vFogHaze.y, vFogHaze.x );
  #endif
#endif`;

// three's AgX (column-major GLSL matrices) + the Punchy look patched in SanctuaryEngine, on the CPU.
const AGX_IN = new THREE.Matrix3().fromArray([0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859])
  .multiply(new THREE.Matrix3().fromArray([0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.088, 0.0433, 0.0113, 0.8956]));
const AGX_OUT = new THREE.Matrix3().fromArray([1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405]);
const REC2020_TO_SRGB = new THREE.Matrix3().fromArray([1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187]);
const _agx = new THREE.Vector3(), _fog = new THREE.Vector3(), _want = new THREE.Color(), _fogD = new THREE.Color();
function agx(v: THREE.Vector3, exposure: number) {
  const c = _agx.copy(v).multiplyScalar(exposure).applyMatrix3(AGX_IN);
  const s = (x: number) => {
    x = THREE.MathUtils.clamp((Math.log2(Math.max(x, 1e-10)) + 12.47393) / 16.500999, 0, 1);
    const x2 = x * x, x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  };
  c.set(s(c.x), s(c.y), s(c.z));
  const luma = c.x * 0.2126 + c.y * 0.7152 + c.z * 0.0722;
  c.set(luma + 1.4 * (Math.max(c.x, 0) ** 1.35 - luma), luma + 1.4 * (Math.max(c.y, 0) ** 1.35 - luma), luma + 1.4 * (Math.max(c.z, 0) ** 1.35 - luma));
  c.applyMatrix3(AGX_OUT);
  c.set(Math.max(c.x, 0) ** 2.2, Math.max(c.y, 0) ** 2.2, Math.max(c.z, 0) ** 2.2).applyMatrix3(REC2020_TO_SRGB);
  return c.clampScalar(0, 1);
}
/** Scene-linear colour whose tone-mapped, sRGB-encoded output is display (r, g, b); fixed point, AgX is ~L^2 locally. */
function untoneMap(r: number, g: number, b: number, exposure: number, out: { x: number; y: number; z: number }) {
  // AgX only reaches 1.0 asymptotically: targets at/above it (the on-screen path just clips) would run L off to infinity.
  const want = _want.setRGB(Math.min(r, 0.95), Math.min(g, 0.95), Math.min(b, 0.95)).convertSRGBToLinear();
  const L = _fog.set(want.r, want.g, want.b).addScalar(1e-3);
  for (let i = 0; i < 40; i++) {
    const o = agx(L, exposure);
    L.set(L.x * Math.sqrt((want.r + 1e-4) / (o.x + 1e-4)), L.y * Math.sqrt((want.g + 1e-4) / (o.y + 1e-4)), L.z * Math.sqrt((want.b + 1e-4) / (o.z + 1e-4))).clampScalar(1e-5, 64);
  }
  out.x = L.x; out.y = L.y; out.z = L.z;
  return out;
}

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
  /** Preetham sky: turbidity, rayleigh, cloud coverage, output gain (Sky.js is calibrated for exposure ~0.5). */
  turbidity: number; rayleigh: number; clouds: number; skyGain: number;
  /** Height-fog density at the waterline. */
  fogDensity: number;
};
const mood = (o: { sun: [number, number, number]; sc: string; si: number; hs: string; hg: string; hi: number; fog: string; zen: string; hor: string; cloud: string; rim: string; exp: number; night: number; env: number; turb: number; ray: number; clouds: number; gain: number; fd: number }): Mood => ({
  sunDir: new THREE.Vector3(...o.sun).normalize(), sunColor: new THREE.Color(o.sc), sunIntensity: o.si,
  hemiSky: new THREE.Color(o.hs), hemiGround: new THREE.Color(o.hg), hemiIntensity: o.hi,
  fog: new THREE.Color(o.fog), zenith: new THREE.Color(o.zen), horizon: new THREE.Color(o.hor), cloud: new THREE.Color(o.cloud),
  rim: new THREE.Color(o.rim), exposure: o.exp, night: o.night, env: o.env,
  turbidity: o.turb, rayleigh: o.ray, clouds: o.clouds, skyGain: o.gain, fogDensity: o.fd,
});
const MOODS: Record<LightingMode, Mood> = {
  // AgX tone mapping + HDRI IBL: the hemisphere light only tops up what the IBL lacks (it would double-count).
  // Sun azimuths match each HDRI's sun so the IBL's bright side agrees with the shadows.
  daylight: mood({ sun: [0.45, 0.82, 0.35], sc: '#fff3df', si: 3.1, hs: '#d4e9ff', hg: '#7d8c4c', hi: 0.25, fog: '#c9dbe3', zen: '#5fa8ea', hor: '#d9eef0', cloud: '#ffffff', rim: '#fff0d6', exp: 1.6, night: 0, env: 0.36, turb: 2.4, ray: 1.1, clouds: 0.38, gain: 0.32, fd: 0.006 }),
  golden: mood({ sun: [0.78, 0.2, 0.57], sc: '#ffb066', si: 2.9, hs: '#ffd7a6', hg: '#6e5636', hi: 0.25, fog: '#e9b98f', zen: '#7194d0', hor: '#ffc38a', cloud: '#ffd6b0', rim: '#ffb46a', exp: 1.6, night: 0, env: 0.42, turb: 5.5, ray: 2.2, clouds: 0.32, gain: 0.3, fd: 0.011 }),
  moonlight: mood({ sun: [-0.35, 0.7, -0.4], sc: '#bccbea', si: 0.95, hs: '#3b4862', hg: '#16191f', hi: 0.7, fog: '#1c2840', zen: '#0a1328', hor: '#2b3d5f', cloud: '#3a4a66', rim: '#8fb0ff', exp: 1.9, night: 1, env: 0.035, turb: 2, ray: 1, clouds: 0.3, gain: 0.3, fd: 0.012 }),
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
const GRASS_FADE: [number, number] = [22, 30];
const GRASS_FADE_LOW: [number, number] = [16, 24];
const GRASS_FADE_HIGH: [number, number] = [26, 36];

// ───────────────────────────── tree archetypes (@dgreenheck/ez-tree presets, MIT) ─────────────────────────────

type TreeKind = 'oak' | 'birch' | 'pine' | 'willow';
type TreeOpts = InstanceType<typeof Tree>['options'];
const WIND_TREE = 0.06;
const TREES: Record<TreeKind, { preset: keyof typeof TreePreset; bark: string; leaf: string; height: number; barkTint: string; leafTint: string; tweak?: (o: TreeOpts) => void }> = {
  // Tweaks trade ring segments / sections / leaf-card count for ~3-6k triangles per tree (they are drawn twice: colour + shadow).
  oak: { preset: 'Oak Medium', bark: 'oak', leaf: 'oak', height: 7.5, barkTint: '#d8cbb8', leafTint: '#c2d696', tweak: (o) => {
    o.seed = 4211; Object.assign(o.branch.sections, { 0: 6, 1: 4, 2: 3, 3: 1 }); Object.assign(o.branch.segments, { 0: 6, 1: 4, 2: 3, 3: 3 });
    o.leaves.count = 8; o.leaves.size *= 1.35;
  } },
  birch: { preset: 'Aspen Medium', bark: 'birch', leaf: 'aspen', height: 8.5, barkTint: '#ffffff', leafTint: '#c6dc8c', tweak: (o) => {
    o.seed = 913; Object.assign(o.branch.sections, { 0: 8, 1: 4, 2: 3 }); Object.assign(o.branch.segments, { 0: 6, 1: 4, 2: 3 });
    o.leaves.count = 9; o.leaves.size *= 1.2;
  } },
  pine: { preset: 'Pine Medium', bark: 'pine', leaf: 'pine', height: 9.5, barkTint: '#c9b8a6', leafTint: '#a8c090', tweak: (o) => {
    o.seed = 77; o.branch.children[0] = 46; Object.assign(o.branch.sections, { 0: 8, 1: 4 }); Object.assign(o.branch.segments, { 0: 6, 1: 3 });
    o.leaves.count = 16; o.leaves.size *= 1.5;
  } },
  // Weeping willow: an ash whose outer twigs are pulled down by a negative growth force.
  willow: { preset: 'Ash Large', bark: 'willow', leaf: 'ash', height: 7.5, barkTint: '#cfc2ad', leafTint: '#cfe08e', tweak: (o) => {
    o.seed = 5150; o.branch.force.direction = { x: 0, y: -1, z: 0 }; o.branch.force.strength = 0.035;
    Object.assign(o.branch.sections, { 0: 8, 1: 5, 2: 3, 3: 2 }); Object.assign(o.branch.segments, { 0: 7, 1: 4, 2: 3, 3: 3 }); o.leaves.count = 8;
  } },
};

const PROBE_SLICE = 4;
// Lets thin foliage cards opt out of the probe grid's 7 trilinear 3D taps per fragment (NO_PROBE_GRID define).
const PROBE_ANCHOR = '#if NUM_LIGHT_PROBE_GRIDS > 0';
if (!THREE.ShaderChunk.lights_fragment_begin.includes(PROBE_ANCHOR)) throw new Error('probe grid anchor missing');
THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(PROBE_ANCHOR, `${PROBE_ANCHOR} && !defined( NO_PROBE_GRID )`);

/** Wind sway for instanced foliage: displaces in world space, scaled by normalized vertex height. */
function windify(mat: THREE.Material, amp: number, heightRef: number, part = false, fade: [number, number] | false = false, outwardBackfaces = false) {
  (mat as THREE.ShaderMaterial).defines = { ...(mat as THREE.ShaderMaterial).defines, NO_PROBE_GRID: '' };
  mat.onBeforeCompile = (shader) => {
    // Double-sided cards with crown-radial normals: undo three's back-face normal flip so the crown shades as one volume.
    if (outwardBackfaces) shader.fragmentShader = injectChunk(shader.fragmentShader, 'normal_fragment_begin', 'normal = normalize(vNormal);');
    shader.uniforms.uTime = furShared.uTime;
    shader.uniforms.uAnimals = groundShared.uAnimals;
    shader.uniforms.uFocus = groundShared.uFocus;
    shader.uniforms.uSunView = groundShared.uSunView;
    shader.uniforms.uSunCol = groundShared.uSunCol;
    shader.vertexShader = injectChunk(shader.vertexShader, 'common', `uniform float uTime; uniform vec4 uAnimals[${MAX_PARTERS}]; uniform vec3 uFocus;`);
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'common', 'uniform vec3 uSunView; uniform vec3 uSunCol;');
    if (fade) {
      shader.vertexShader = injectChunk(shader.vertexShader, 'common', 'varying float vGust;');
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'common', 'varying float vGust;');
    }
    // Thin leaves/blades glow warm when the camera looks toward the sun through them (lit materials only, not shadow depth).
    if (shader.fragmentShader.includes('#include <opaque_fragment>')) shader.fragmentShader = injectChunk(shader.fragmentShader, 'opaque_fragment', /* glsl */ `
      float wBack = pow(clamp(dot(-normalize(vViewPosition), uSunView), 0.0, 1.0), 4.0);
      outgoingLight += diffuseColor.rgb * uSunCol * wBack * 0.55;${fade ? `
      outgoingLight *= 1.0 + 0.22 * vGust; // bent-over blades turn their glossier, paler faces up: gusts read as rolling sheen` : ''}`, 'before');
    shader.vertexShader = injectChunk(shader.vertexShader, 'project_vertex', /* glsl */ `
      vec4 mvPosition = vec4(transformed, 1.0);
      #if defined(USE_INSTANCING) || defined(USE_INSTANCING_INDIRECT)
        ${fade ? `
        // Distance taper before wind/parting: far blades & flowers clip-discard immediately without running the animal loop.
        vec3 instRoot = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
        float fd = min(distance(instRoot.xz, uFocus.xz), distance(instRoot.xz, cameraPosition.xz));
        float keep = 1.0 - smoothstep(${fade[0].toFixed(1)}, ${fade[1].toFixed(1)}, fd);
        if (keep <= 0.001) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }` : ''}
        mvPosition = instanceMatrix * mvPosition;
      #endif
      float wk = clamp(position.y / ${heightRef.toFixed(3)}, 0.0, 1.0);
      wk *= wk;
      vec4 wpos = modelMatrix * mvPosition;
      float gust = sin(uTime * 1.3 + wpos.x * 0.21 + wpos.z * 0.17) * 0.6 + sin(uTime * 2.7 + wpos.x * 0.9 + wpos.z * 1.1) * 0.4;
      // Gust fronts: broad bands rolling downwind (wavy crests), pressing everything they cross further over.
      float front = dot(wpos.xz, vec2(0.85, 0.5)) * 0.32 - uTime * 1.9 + sin(dot(wpos.xz, vec2(-0.5, 0.85)) * 0.13 + uTime * 0.2) * 1.8;
      float band = smoothstep(0.35, 1.0, sin(front)) * (0.6 + 0.4 * sin(front * 0.27 + 1.3));
      mvPosition.xz += vec2(0.85, 0.5) * (gust + band * 1.8) * ${amp.toFixed(3)} * wk;${fade ? `
      vGust = band * wk;` : ''}
      ${part ? `
      // Part around animals: tips lean away and blades squash under bodies.
      float squash = 1.0;
      for (int i = 0; i < ${MAX_PARTERS}; i++) {
        vec4 a = uAnimals[i];
        if (a.w <= 0.0) break;
        vec2 d = wpos.xz - vec2(a.x, a.y);
        float r = length(d);
        float k = 1.0 - smoothstep(a.w * 0.5, a.w * 1.25, r);
        mvPosition.xz += normalize(d + 1e-4) * k * a.w * 0.35 * wk;
        squash = min(squash, 1.0 - k * 0.75);
      }
      float baseY = instanceMatrix[3].y;
      mvPosition.y = baseY + (mvPosition.y - baseY) * squash;` : ''}
      ${fade ? `
      #if defined(USE_INSTANCING) || defined(USE_INSTANCING_INDIRECT)
        mvPosition.xyz = mix(instanceMatrix[3].xyz, mvPosition.xyz, keep);
      #endif` : ''}
      mvPosition = modelViewMatrix * mvPosition;
      gl_Position = projectionMatrix * mvPosition;
    `, 'replace');
  };
  const fKey = fade ? `${fade[0]}-${fade[1]}` : '0';
  mat.customProgramCacheKey = () => `wps-wind6-${amp}-${heightRef}-${part}-${fKey}-${outwardBackfaces}`;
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
function blob(radius: number, squash: number, seed: number, color: (p: THREE.Vector3, n: THREE.Vector3) => THREE.Color, detail = 2) {
  const g = new THREE.IcosahedronGeometry(1, detail);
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

/** Dequantize every attribute (meshopt GLBs ship int16/int8 normalized data) so transforms can be baked in. */
function toFloat(g: THREE.BufferGeometry) {
  for (const [name, a] of Object.entries(g.attributes)) {
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
  return g;
}
/** Fits for scanned props, matching the procedural shapes they replace (so placement code is unchanged). */
const fitTo = (b: THREE.Box3, k: number, bottom: number) => {
  const c = b.getCenter(new THREE.Vector3());
  return new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-c.x, -b.min.y + bottom / k, -c.z));
};
/** Rocks: widest horizontal extent 2 (like the radius-1 icosphere), base sunk 0.25. */
const fitRock = (b: THREE.Box3) => { const s = b.getSize(new THREE.Vector3()); return fitTo(b, 2 / Math.max(s.x, s.z), -0.25); };
/** Logs: 3.2 m long on x, resting with its underside just below the placement point - 0.25. */
const fitLog = (b: THREE.Box3) => fitTo(b, 3.2 / b.getSize(new THREE.Vector3()).x, -0.3);
/** Ferns: 0.75 m tall from the root. */
const fitFern = (b: THREE.Box3) => fitTo(b, 0.75 / b.getSize(new THREE.Vector3()).y, 0);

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
  private sky!: Sky;
  private water!: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private pollen!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private fireflies!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Small ground clutter / water / particles skipped during planar pond reflections. */
  private reflHide: THREE.Object3D[] = [];
  /** Spatial chunks toggled on CPU by XZ distance to focus/camera before frustum culling. */
  private distCulled: { mesh: THREE.Object3D; cx: number; cz: number; maxSq: number }[] = [];
  /** Planar pond reflection (tier >= 1): half-float target + mirrored camera. */
  private refl: { rt: THREE.WebGLRenderTarget; cam: THREE.PerspectiveCamera; frame: number } | null = null;
  private cur: Mood;
  private goal: Mood;
  private weights = [0, 0, 0, 0];
  /** Pre-baked sky+ground PMREMs, one per mood (never re-baked per frame). */
  private envMaps: Partial<Record<LightingMode, THREE.WebGLRenderTarget>> = {};
  private envMode: LightingMode = 'daylight';
  private goalMode: LightingMode = 'daylight';
  private envFade = 1;
  private shadowExtent = 26;
  private pmrem: THREE.PMREMGenerator | null = null;
  private hdriRequested = new Set<LightingMode>();
  private gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private disposed = false;
  /** Async asset loads in flight (HDRIs, terrain arrays, props); `ready` resolves when the boot set has landed. */
  private pending: Promise<unknown>[] = [];
  /** GPU resources living outside material properties (shader-only uniforms, loaded assets). */
  private disposables: { dispose(): void }[] = [];
  private probes?: LightProbeGridWebGL;
  /** Next probe of a sliced re-bake: [0, n) direct pass, [n, 2n) bounce pass; -1 idle. */
  private probeJob = -1;
  private propCache = new Map<string, Promise<{ geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }[]>>();

  constructor(private scene: THREE.Scene, readonly tier: QualityTier = 1, private renderer?: THREE.WebGLRenderer) {
    this.cur = cloneMood(MOODS.daylight);
    this.goal = MOODS.daylight;
    for (const path of PATHS) {
      const curve = new THREE.SplineCurve(path);
      this.pathPts.push(...curve.getSpacedPoints(Math.ceil(curve.getLength() * 1.5)));
    }

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar([512, 1024, 2048][tier]);
    const sc = this.sun.shadow.camera;
    const ext = tier === 1 ? 22 : 26;
    this.shadowExtent = ext;
    sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = 120;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = [1, 1.8, 2.5][tier];
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x445522, 1);
    scene.add(this.sun, this.sun.target, this.hemi);
    // Linear fog is only the far-rim floor; the exponential height fog (fog_fragment patch above) does the atmosphere.
    scene.fog = new THREE.Fog(this.cur.fog.clone(), 55, 150);
    fogShared.fogHeight.value.z = WATER_LEVEL;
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

  /** three's Preetham sky (Rayleigh/Mie scattering + animated Beer-powder clouds), extended with a moonlit night sky. */
  private buildSky() {
    const sky = new Sky();
    const m = sky.material;
    Object.assign(m.uniforms, {
      time: furShared.uTime, uNight: furShared.uNight,
      uSkyGain: { value: 0.3 }, uFogColor: { value: new THREE.Color() }, uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
    });
    m.uniforms.cloudScale.value = 0.00025;
    m.uniforms.cloudSpeed.value = 0.00004;
    m.uniforms.cloudDensity.value = 0.5;
    const replace = (from: string, to: string) => {
      if (!m.fragmentShader.includes(from)) throw new Error(`Sky shader anchor missing: ${from}`);
      m.fragmentShader = m.fragmentShader.replace(from, to);
    };
    replace('void main() {', /* glsl */ `
      uniform float uNight, uSkyGain; uniform vec3 uFogColor, uZenith, uHorizon;
      float h31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      void main() {`);
    replace('gl_FragColor = vec4( texColor, 1.0 );', /* glsl */ `
      texColor *= uSkyGain;
      if (uNight > 0.0) {
        // Moonlit gradient, moon disc + halo (the "sun" is the moon at night) and twinkling stars.
        vec3 nc = mix(uHorizon, uZenith, pow(smoothstep(-0.02, 1.0, direction.y), 0.55));
        float s = max(cosTheta, 0.0);
        nc += vec3(0.86, 0.9, 1.0) * (smoothstep(0.99935, 0.9996, s) * 1.6 + pow(s, 60.0) * 0.25);
        vec3 sp = floor(direction * 260.0);
        nc += step(0.9972, h31(sp)) * smoothstep(0.02, 0.3, direction.y) * (0.55 + 0.45 * sin(time * 2.5 + h31(sp + 3.0) * 40.0));
        texColor = mix(texColor, nc, uNight);
      }
      // The horizon band dissolves into the height-fog colour, so the far terrain rim meets the sky seamlessly.
      texColor = mix(texColor, uFogColor, smoothstep(0.14, -0.03, direction.y) * 0.85);
      gl_FragColor = vec4( texColor, 1.0 );`);
    // Dither after encoding: no 8-bit banding in the smooth gradient.
    replace('#include <colorspace_fragment>', '#include <colorspace_fragment>\ngl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy + fract(time) * 17.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;');
    sky.scale.setScalar(900);
    sky.frustumCulled = false;
    sky.renderOrder = 1000; // after the opaque pass: early-z skips every sky pixel hidden behind terrain/animals
    this.sky = sky;
    this.scene.add(sky);
  }

  // ── terrain ──

  private buildTerrain() {
    const size = 240, seg = [140, 180, 220][this.tier];
    const g = new THREE.PlaneGeometry(size, size, seg, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    // PBR layer weights: meadow grass, woodland leaf litter, ridge sandstone, gravel (paths + pond shore).
    const splat = new Float32Array(pos.count * 4);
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
      const gravel = Math.max(sstep(1.5, 0.5, pd) * 0.9, sstep(WATER_LEVEL + 0.9, WATER_LEVEL + 0.15, h)), keep = 1 - gravel;
      splat.set([(w[0] + w[3]) * keep, w[1] * keep, w[2] * keep, gravel], i * 4);
      c.lerp(far, sstep(55, 90, Math.hypot(x, z)) * 0.6);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4));
    g.computeVertexNormals();
    // Placeholders keep the sampler2DArray uniforms valid until the real layer strips land (uPBR 0 = vertex-colour look).
    const blank = () => new THREE.DataArrayTexture(new Uint8Array(4 * 4), 1, 1, 4);
    const tu = { tAlb: { value: blank() }, tNrm: { value: blank() }, tArm: { value: blank() }, uPBR: { value: 0 } };
    const tm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 });
    tm.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, tu);
      shader.vertexShader = injectChunk(shader.vertexShader, 'common', 'attribute vec4 aSplat; varying vec4 vSplat; varying vec3 vTWorld, vTN;');
      shader.vertexShader = injectChunk(shader.vertexShader, 'begin_vertex', 'vTWorld = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normal; vSplat = aSplat;');
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'common', /* glsl */ `
        uniform sampler2DArray tAlb, tNrm, tArm; uniform float uPBR;
        varying vec4 vSplat; varying vec3 vTWorld, vTN;
        float tHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        // Value noise with its analytic gradient (xy = d/dx, d/dz).
        vec3 tNoised(vec2 p) {
          vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
          float a = tHash(i), b = tHash(i + vec2(1, 0)), c = tHash(i + vec2(0, 1)), d = tHash(i + vec2(1, 1));
          return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx));
        }
        vec3 tDetail = vec3(0.0); float tFade = 0.0; float tWet = 0.0;
        vec3 tNW = vec3(0.0, 1.0, 0.0); float tAO = 1.0, tRough = 1.0;
        // Per-layer grade so the scans sit in one palette: lusher meadow, neutral litter, softer sandstone, cool grey gravel.
        const vec3 tLayerTint[4] = vec3[4](vec3(0.8, 1.02, 0.62), vec3(0.95, 0.95, 0.9), vec3(1.0, 0.93, 0.86), vec3(0.78, 0.84, 0.9));`);
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'color_fragment', /* glsl */ `
        float tDist = distance(vTWorld, cameraPosition);
        // Dual-octave procedural micro-detail, skipped completely beyond its fade radius.
        tFade = 1.0 - smoothstep(16.0, 42.0, tDist);
        float tMicro = 0.0;
        if (tFade > 0.001) {
          vec3 tA = tNoised(vTWorld.xz * 1.7), tB = tNoised(vTWorld.xz * 6.3 + 13.1);
          tDetail = vec3(tA.x * 0.6 + tB.x * 0.4, tA.yz * 1.7 * 0.6 + tB.yz * 6.3 * 0.4);
          tMicro = (tA.x - 0.5) * 0.22 + (tB.x - 0.5) * 0.14;
        }
        if (uPBR > 0.0) {
          // Two tilings (4.8 m, and 12 m rotated 37 deg) blended by macro noise kill visible repetition; far away the big one wins.
          vec2 uvA = vTWorld.xz * 0.21, uvB = mat2(0.8, 0.6, -0.6, 0.8) * vTWorld.xz * 0.083;
          vec2 dAx = dFdx(uvA), dAy = dFdy(uvA), dBx = dFdx(uvB), dBy = dFdy(uvB);
          #ifdef TERRAIN_SINGLE_TAP
            float tMix = 0.0;
          #else
            // Tighter transition band keeps most foreground pixels in the single-tap branch while still breaking tiling.
            float tMix = clamp(tNoised(vTWorld.xz * 0.07).x * 2.8 - 0.9 + smoothstep(14.0, 26.0, tDist), 0.0, 1.0);
          #endif
          vec3 N = normalize(vTN);
          vec3 alb = vec3(0.0), arm = vec3(0.0), pert = vec3(0.0); float wsum = 0.0;
          // Smoothly fade normal/ARM taps out over distance so skipping them on far hills never creates a visible ring.
          float tDet = 1.0 - smoothstep(${this.tier === 0 ? '14.0, 24.0' : this.tier === 1 ? '18.0, 30.0' : '28.0, 42.0'}, tDist);
          const vec3 tFarArm = vec3(0.76, 0.88, 0.0);
          for (int i = 0; i < 4; i++) {
            float w = vSplat[i];
            if (w < 0.06) continue; // gradients come from outside the branch, so skipping layers is mip-safe
            float L = float(i);
            vec3 a, m, p;
            if (tDet <= 0.001) {
              a = textureGrad(tAlb, vec3(tMix > 0.5 ? uvB : uvA, L), tMix > 0.5 ? dBx : dAx, tMix > 0.5 ? dBy : dAy).rgb * tLayerTint[i];
              m = tFarArm;
              p = vec3(0.0);
            } else if (tMix < 0.02) {
              a = textureGrad(tAlb, vec3(uvA, L), dAx, dAy).rgb * tLayerTint[i];
              m = mix(tFarArm, textureGrad(tArm, vec3(uvA, L), dAx, dAy).rgb, tDet);
              vec2 nA = textureGrad(tNrm, vec3(uvA, L), dAx, dAy).xy * 2.0 - 1.0;
              p = vec3(nA.x, 0.0, nA.y) * tDet;
            } else if (tMix > 0.98) {
              a = textureGrad(tAlb, vec3(uvB, L), dBx, dBy).rgb * tLayerTint[i];
              m = mix(tFarArm, textureGrad(tArm, vec3(uvB, L), dBx, dBy).rgb, tDet);
              vec2 nB = textureGrad(tNrm, vec3(uvB, L), dBx, dBy).xy * 2.0 - 1.0;
              p = vec3(0.8 * nB.x + 0.6 * nB.y, 0.0, -0.6 * nB.x + 0.8 * nB.y) * tDet;
            } else {
              a = mix(textureGrad(tAlb, vec3(uvA, L), dAx, dAy).rgb, textureGrad(tAlb, vec3(uvB, L), dBx, dBy).rgb, tMix) * tLayerTint[i];
              m = mix(tFarArm, mix(textureGrad(tArm, vec3(uvA, L), dAx, dAy).rgb, textureGrad(tArm, vec3(uvB, L), dBx, dBy).rgb, tMix), tDet);
              vec2 nA = textureGrad(tNrm, vec3(uvA, L), dAx, dAy).xy * 2.0 - 1.0, nB = textureGrad(tNrm, vec3(uvB, L), dBx, dBy).xy * 2.0 - 1.0;
              // World-aligned tangent frames: uvA's u/v run along +x/+z; uvB's are rotated with it.
              p = mix(vec3(nA.x, 0.0, nA.y), vec3(0.8 * nB.x + 0.6 * nB.y, 0.0, -0.6 * nB.x + 0.8 * nB.y), tMix) * tDet;
            }
            #ifdef TERRAIN_TRIPLANAR
            if (tDet > 0.001 && i == 2 && N.y < 0.8) {
              // Ridge ledges: project the sandstone onto the cliff faces instead of stretching the top-down tiling.
              vec3 bw = pow(abs(N), vec3(4.0)); bw /= bw.x + bw.y + bw.z;
              vec2 uvX = vTWorld.zy * 0.21, uvZ = vTWorld.xy * 0.21;
              vec2 dXx = dFdx(uvX), dXy = dFdy(uvX), dZx = dFdx(uvZ), dZy = dFdy(uvZ);
              a = a * bw.y + textureGrad(tAlb, vec3(uvX, L), dXx, dXy).rgb * bw.x + textureGrad(tAlb, vec3(uvZ, L), dZx, dZy).rgb * bw.z;
              m = m * bw.y + textureGrad(tArm, vec3(uvX, L), dXx, dXy).rgb * bw.x + textureGrad(tArm, vec3(uvZ, L), dZx, dZy).rgb * bw.z;
              vec2 nX = textureGrad(tNrm, vec3(uvX, L), dXx, dXy).xy * 2.0 - 1.0, nZ = textureGrad(tNrm, vec3(uvZ, L), dZx, dZy).xy * 2.0 - 1.0;
              p = p * bw.y + vec3(0.0, nX.y, nX.x) * bw.x + vec3(nZ.x, nZ.y, 0.0) * bw.z;
            }
            #endif
            // Height blend (AO as pseudo-height): where layers meet, pebbles and moss poke through instead of cross-fading.
            float hb = exp2(14.0 * (w + 0.7 * m.r));
            alb += a * hb; arm += m * hb; pert += p * hb; wsum += hb;
          }
          alb /= wsum; arm /= wsum; pert /= wsum;
          // Keep the art-directed biome hue from the vertex colours as a gentle tint over the scanned albedo.
          vec3 vc = diffuseColor.rgb;
          vec3 tint = clamp(vec3(1.0) + (vc - dot(vc, vec3(0.2126, 0.7152, 0.0722))) * 0.6, 0.75, 1.25);
          diffuseColor.rgb = mix(diffuseColor.rgb, alb * tint * mix(1.0, arm.r, 0.4), uPBR);
          tNW = normalize(N + pert * 1.1);
          tAO = mix(1.0, arm.r, uPBR); tRough = mix(0.55, 1.0, arm.g); // raw scan roughness reads wet at a grazing sun
        }
        diffuseColor.rgb *= 1.0 + tMicro * tFade * (1.0 - 0.6 * uPBR);
        // Damp shoreline band: darker soil that glistens with sky reflections.
        tWet = (1.0 - smoothstep(${(WATER_LEVEL + 0.05).toFixed(2)}, ${(WATER_LEVEL + 0.32).toFixed(2)}, vTWorld.y)) * (1.0 - smoothstep(16.0, 19.0, distance(vTWorld.xz, vec2(${POND.x.toFixed(1)}, ${POND.y.toFixed(1)}))));
        diffuseColor.rgb *= 1.0 - 0.38 * tWet;`);
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'roughnessmap_fragment', 'roughnessFactor = mix(mix(roughnessFactor, tRough, uPBR), 0.2, tWet);');
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'normal_fragment_maps', /* glsl */ `
        normal = uPBR > 0.0 ? normalize(mix(normal, (viewMatrix * vec4(tNW, 0.0)).xyz, uPBR))
                            : normalize(normal + (viewMatrix * vec4(-tDetail.y, 0.0, -tDetail.z, 0.0)).xyz * 0.05 * tFade);`);
      shader.fragmentShader = injectChunk(shader.fragmentShader, 'aomap_fragment', 'reflectedLight.indirectDiffuse *= tAO; reflectedLight.indirectSpecular *= tAO;', 'before');
      if (this.tier > 0) shader.fragmentShader = '#define TERRAIN_TRIPLANAR\n' + shader.fragmentShader;
      else shader.fragmentShader = '#define TERRAIN_SINGLE_TAP\n' + shader.fragmentShader;
    };
    tm.customProgramCacheKey = () => `wps-terrain-v4-${this.tier}`;
    this.track(this.loadTerrainLayers(tu));
    const mesh = new THREE.Mesh(g, tm);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  /** Poly Haven CC0 layer strips (4 tiles stacked vertically, see scripts/fetch-assets.mjs) -> texture arrays. */
  private async loadTerrainLayers(tu: { tAlb: { value: THREE.DataArrayTexture }; tNrm: { value: THREE.DataArrayTexture }; tArm: { value: THREE.DataArrayTexture }; uPBR: { value: number } }) {
    const load = async (name: string, srgb: boolean, size: number) => {
      const res = await fetch(`${ASSETS}terrain/terrain_${name}.webp`);
      if (!res.ok) throw new Error(`${res.status} terrain_${name}`);
      const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      const layers = Math.round(bmp.height / bmp.width);
      const ctx = new OffscreenCanvas(size, size * layers).getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0, size, size * layers);
      bmp.close();
      const tex = new THREE.DataArrayTexture(new Uint8Array(ctx.getImageData(0, 0, size, size * layers).data.buffer), size, size, layers);
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = [1, 2, 8][this.tier];
      tex.needsUpdate = true;
      return tex;
    };
    // Tier 1 keeps crisp 1024px albedo while halving normal/ARM working set (saves 12 MB VRAM bandwidth on integrated GPUs).
    const albSize = this.tier === 0 ? 512 : 1024;
    const auxSize = this.tier === 2 ? 1024 : 512;
    const [alb, nrm, arm] = await Promise.all([load('albedo', true, albSize), load('normal', false, auxSize), load('arm', false, auxSize)]);
    if (this.disposed) { [alb, nrm, arm].forEach((t) => t.dispose()); return; }
    for (const [k, t] of [['tAlb', alb], ['tNrm', nrm], ['tArm', arm]] as const) { tu[k].value.dispose(); tu[k].value = t; }
    tu.uPBR.value = 1;
    this.disposables.push(alb, nrm, arm);
  }

  // ── water ──

  private buildWater() {
    const m = new THREE.ShaderMaterial({
      transparent: true, fog: true, depthWrite: false,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        uDeep: { value: C('#204d52') }, uShallow: { value: C('#7fb8a4') }, uSky: { value: new THREE.Color() },
        uRefl: { value: null }, uReflMatrix: { value: new THREE.Matrix4() }, uHasRefl: { value: 0 },
        uSunDir: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() }, uCenter: { value: POND.clone() },
      }]),
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute float aDepth;
        uniform mat4 uReflMatrix; varying vec4 vReflUv;
        varying vec3 vWorld; varying float vDepth;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; vDepth = aDepth;
          vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
          vReflUv = uReflMatrix * wp;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform vec3 uDeep, uShallow, uSky, uSunDir, uSunColor; uniform vec2 uCenter; uniform float uTime, uNight, uHasRefl;
        uniform sampler2D uRefl; varying vec4 vReflUv;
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
          // Planar reflection (tier >= 1), rippled by the same wave/swim gradient; dark water reflects even at steep angles.
          vec4 ruv = vReflUv; ruv.xy += g * 0.9 * ruv.w;
          vec3 refl = uHasRefl > 0.5 ? texture2DProj(uRefl, ruv).rgb : uSky;
          col = mix(col, refl, clamp(fres * 0.85 + 0.16 * uHasRefl, 0.0, 1.0));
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
    Object.assign(m.uniforms, fogShared);
    // Subdivided disc with the real water depth per vertex (rotation baked in so depth samples the right xz).
    const wg = new THREE.RingGeometry(0.05, 16, 96, 36).rotateX(-Math.PI / 2).translate(POND.x, 0, POND.y);
    const wp = wg.getAttribute('position');
    const depth = new Float32Array(wp.count);
    for (let i = 0; i < wp.count; i++) depth[i] = WATER_LEVEL - this.heightAt(wp.getX(i), wp.getZ(i));
    wg.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
    this.water = new THREE.Mesh(wg, m);
    this.water.position.y = WATER_LEVEL;
    this.water.renderOrder = 2;
    if (this.tier > 0) {
      const size = this.tier === 2 ? 512 : 192;
      this.refl = { rt: new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType }), cam: new THREE.PerspectiveCamera(), frame: 0 };
      m.uniforms.uRefl.value = this.refl.rt.texture;
      wg.computeBoundingSphere();
    }
    this.group.add(this.water);
    this.reflHide.push(this.water);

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
    stones.computeBoundingSphere();
    stones.receiveShadow = true;
    this.group.add(stones);
    this.reflHide.push(stones);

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
      im.computeBoundingSphere();
      im.castShadow = true; im.receiveShadow = true;
      this.group.add(im);
      this.occluders.push(im);
      // Warm ridge/meadow boulders -> scanned granite; woodland & shore -> scanned mossy rocks.
      this.scanned(im, i === 2 ? 'rock_moss_set_01' : 'namaqualand_boulder_02', fitRock);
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
    peb.computeBoundingSphere();
    peb.receiveShadow = true;
    this.group.add(peb);
    this.reflHide.push(peb);
  }

  // ── trees ──

  /**
   * One branching tree from @dgreenheck/ez-tree, normalized to `height` metres: textured bark, alpha-to-coverage leaf
   * cards with crown-radial normals (canopies shade as soft volumes), wind-synced leaf shadows, and an occluder proxy.
   * Uses InstancedMesh2 for per-instance frustum culling (main, shadow, reflection) + distance/shadow LOD.
   */
  private treeArchetype(kind: TreeKind, mats: THREE.Matrix4[]) {
    const cfg = TREES[kind];
    const gen = (leafMul: number, sizeMul: number, lowBranch: boolean) => {
      const tree = new Tree();
      tree.options.copy(structuredClone(TreePreset[cfg.preset]) as unknown as TreeOpts);
      cfg.tweak?.(tree.options);
      if (lowBranch) {
        const sec = tree.options.branch.sections, seg = tree.options.branch.segments, ch = tree.options.branch.children;
        for (const lvl of [0, 1, 2, 3] as const) {
          if (sec[lvl] > 2) sec[lvl] = Math.max(2, Math.round(sec[lvl] * 0.55));
          if (seg[lvl] > 3) seg[lvl] = Math.max(3, Math.round(seg[lvl] * 0.55));
        }
        // Outer sub-twigs are buried inside leaf cards at LOD1/shadow distances.
        if (ch[2] > 2) ch[2] = Math.max(2, Math.round(ch[2] * 0.5));
        if (ch[1] > 4) ch[1] = Math.max(4, Math.round(ch[1] * 0.7));
      }
      tree.options.leaves.count = Math.max(2, Math.round(tree.options.leaves.count * leafMul));
      tree.options.leaves.size *= sizeMul;
      tree.generate();
      const barkGeo = tree.branchesMesh.geometry, leafGeo = tree.leavesMesh.geometry;
      for (const m of [tree.branchesMesh.material, tree.leavesMesh.material]) (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
      const box = new THREE.Box3().setFromBufferAttribute(barkGeo.getAttribute('position') as THREE.BufferAttribute)
        .union(new THREE.Box3().setFromBufferAttribute(leafGeo.getAttribute('position') as THREE.BufferAttribute));
      const k = cfg.height / box.max.y;
      barkGeo.scale(k, k, k);
      leafGeo.scale(k, k, k);

      // Crown-radial normals (kept on back faces too, see leafMat).
      const crown = new THREE.Box3().setFromBufferAttribute(leafGeo.getAttribute('position') as THREE.BufferAttribute);
      const centre = crown.getCenter(new THREE.Vector3()), size = crown.getSize(new THREE.Vector3());
      const lp = leafGeo.getAttribute('position'), ln = leafGeo.getAttribute('normal');
      const p = new THREE.Vector3(), n = new THREE.Vector3();
      for (let i = 0; i < lp.count; i++) {
        p.fromBufferAttribute(lp, i).sub(centre).divide(size);
        n.fromBufferAttribute(ln, i).lerp(p.normalize(), 0.8).normalize();
        ln.setXYZ(i, n.x, n.y, n.z);
      }
      barkGeo.computeBoundingSphere();
      leafGeo.computeBoundingSphere();
      tree.clear();
      return { barkGeo, leafGeo, crown, centre, size };
    };

    // Near LOD keeps lush canopies on tier 1/2 while trimming card overdraw on integrated GPUs; tier 0 trims further.
    const nearLeaf = [0.32, 0.4, 0.7][this.tier];
    const nearSize = [1.5, 1.44, 1.15][this.tier];
    const near = gen(nearLeaf, nearSize, this.tier === 0);
    // Far + shadow LOD: ~24% leaf cards at ~1.65x size preserves crown volume & dappled shadow coverage at far lower fill-rate.
    const low = gen(Math.min(nearLeaf * 0.6, 0.24), nearSize * 1.24, true);

    const barkColorTex = this.texture(`trees/bark_${cfg.bark}_color.webp`, true);
    // Matte bark (roughness 0.92): Lambert on tier 0/1 avoids per-fragment normal-map derivative ALU + PMREM across woodland.
    const barkMat = windify(
      this.tier < 2
        ? new THREE.MeshLambertMaterial({ map: barkColorTex, color: cfg.barkTint })
        : new THREE.MeshStandardMaterial({
            map: barkColorTex, normalMap: this.texture(`trees/bark_${cfg.bark}_normal.webp`, false),
            roughness: 0.92, color: cfg.barkTint,
          }),
      WIND_TREE, cfg.height,
    );
    const leafTex = this.texture(`trees/leaf_${cfg.leaf}.webp`, true);
    // Lambert on tier 0/1 avoids GGX + PMREM lookups across 6-10x overdrawn alpha-to-coverage leaf cards (matte roughness 0.72).
    const leafMat = windify(
      this.tier === 2
        ? new THREE.MeshStandardMaterial({ map: leafTex, color: cfg.leafTint, alphaTest: 0.5, alphaToCoverage: true, roughness: 0.72, side: THREE.DoubleSide })
        : new THREE.MeshLambertMaterial({ map: leafTex, color: cfg.leafTint, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide }),
      WIND_TREE, cfg.height, false, false, true,
    );
    const leafDepthMat = windify(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: 0.5, side: THREE.DoubleSide }), WIND_TREE, cfg.height);

    const params = { capacity: mats.length, renderer: this.renderer };
    const bark = new InstancedMesh2(near.barkGeo, barkMat, params);
    const leaves = new InstancedMesh2(near.leafGeo, leafMat, params);
    const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
    for (const im of [bark, leaves]) {
      im.addInstances(mats.length, (obj, i) => {
        mats[i].decompose(pos, quat, scl);
        obj.position.copy(pos); obj.quaternion.copy(quat); obj.scale.copy(scl);
        obj.updateMatrix();
      });
    }
    const lodDist = [15, 18, 34][this.tier];
    bark.addLOD(low.barkGeo, barkMat, lodDist, 0.1);
    bark.addShadowLOD(low.barkGeo, 0);
    for (const obj of bark.LODinfo.objects) { obj.castShadow = true; obj.receiveShadow = true; }

    leaves.addLOD(low.leafGeo, leafMat, lodDist, 0.1);
    const leafShadow = this.tier > 0;
    if (leafShadow) leaves.addShadowLOD(low.leafGeo, 0);
    // Crown-radial normals + backlit SSS shade canopies cleanly without costly PCF self-shadow lookups on overdrawn leaf cards.
    for (const obj of leaves.LODinfo.objects) {
      obj.castShadow = leafShadow;
      obj.receiveShadow = false;
      obj.customDepthMaterial = leafDepthMat;
    }
    bark.computeBVH();
    leaves.computeBVH();

    const trunkR = Math.max(0.12, cfg.height * 0.028);
    const proxyGeo = mergeGeometries([
      new THREE.CylinderGeometry(trunkR, trunkR * 1.3, near.crown.min.y + near.size.y * 0.3, 6).translate(0, (near.crown.min.y + near.size.y * 0.3) / 2, 0),
      new THREE.IcosahedronGeometry(1, 0).scale(near.size.x * 0.32, near.size.y * 0.32, near.size.z * 0.32).translate(near.centre.x, near.centre.y, near.centre.z),
    ].map((g) => { g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; }))!;
    const proxy = new THREE.InstancedMesh(proxyGeo, new THREE.MeshBasicMaterial(), mats.length);
    mats.forEach((m, i) => proxy.setMatrixAt(i, m));
    proxy.computeBoundingSphere();
    this.disposables.push(proxyGeo, proxy.material, leafDepthMat);
    return { bark, leaves, proxy };
  }

  /**
   * Swap a procedural InstancedMesh for scanned CC0 variants (one per glTF mesh node, dealt round-robin) at the same
   * instance matrices. The procedural mesh stays, hidden, as the cheap camera-collision proxy and as the fallback if
   * the download fails.
   */
  private scanned(
    proc: THREE.InstancedMesh,
    file: string,
    fit: (box: THREE.Box3) => THREE.Matrix4,
    setup?: (m: THREE.MeshStandardMaterial) => THREE.Material | void,
    opts?: { hideInRefl?: boolean; maxDist?: number; cellSize?: number; receiveShadow?: boolean },
  ) {
    this.track(this.loadProp(file, fit).then((variants) => {
      if (this.disposed || !variants.length) return;
      const m4 = new THREE.Matrix4();
      const recvSh = opts?.receiveShadow ?? true;
      variants.forEach(({ geometry, material }, v) => {
        const ids = Array.from({ length: proc.count }, (_, i) => i).filter((i) => i % variants.length === v);
        if (!ids.length) return;
        const mat = setup?.(material) ?? material;
        const mats = ids.map((id) => proc.getMatrixAt(id, m4).clone());
        if (opts?.cellSize) {
          this.chunkedInstances(geometry, mat, mats, null, opts.cellSize, {
            castShadow: proc.castShadow, receiveShadow: recvSh, hideInRefl: opts.hideInRefl, maxDist: opts.maxDist,
          });
        } else {
          const im = new THREE.InstancedMesh(geometry, mat, mats.length);
          mats.forEach((m, j) => im.setMatrixAt(j, m));
          im.computeBoundingSphere();
          im.castShadow = proc.castShadow;
          im.receiveShadow = recvSh;
          this.group.add(im);
          if (opts?.hideInRefl) this.reflHide.push(im);
        }
      });
      proc.visible = false;
    }));
  }

  /** Meshopt GLB -> float geometries with their node transform and `fit` baked in (shared between callers). */
  private loadProp(file: string, fit: (box: THREE.Box3) => THREE.Matrix4) {
    let p = this.propCache.get(file);
    if (!p) {
      p = this.gltf.loadAsync(`${ASSETS}props/${file}.glb`).then((gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const out: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }[] = [];
        gltf.scene.traverse((o) => {
          const mesh = o as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
          if (!mesh.isMesh) return;
          const g = toFloat(mesh.geometry).applyMatrix4(mesh.matrixWorld);
          g.computeBoundingBox();
          g.applyMatrix4(fit(g.boundingBox!));
          g.computeBoundingSphere();
          out.push({ geometry: g, material: mesh.material });
        });
        return out;
      });
      this.propCache.set(file, p);
    }
    return p;
  }

  /** Texture from public/assets, tracked so `whenReady()` waits for it. */
  private texture(path: string, srgb: boolean) {
    let done!: () => void, fail!: (e: unknown) => void;
    this.track(new Promise<void>((res, rej) => { done = res; fail = rej; }));
    const t = new THREE.TextureLoader().load(`${ASSETS}${path}`, () => done(), undefined, (e) => fail(e));
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  }

  private buildTrees() {
    const rnd = this.rng;
    type Spot = { x: number; z: number; s: number; ry: number };
    const spots: Record<TreeKind, Spot[]> = { oak: [], birch: [], pine: [], willow: [] };
    const tryPlace = (kind: TreeKind, x: number, z: number, s: number, gap: number) => {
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
      const s = 0.75 + rnd() * 0.5;
      // Tier 0 thins the dense woodland interior while keeping the RNG sequence consistent for later biomes.
      if (this.tier === 0 && i % 3 === 2) continue;
      tryPlace(k < 0.36 ? 'oak' : k < 0.66 ? 'birch' : 'pine', x, z, s, 2.6);
    }
    for (let i = 0; i < 26; i++) {
      const a = rnd() * 6.28, r = 46 + rnd() * 20;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const s = 0.9 + rnd() * 0.6;
      const pick = Math.abs(x - 30) < 25 && z < 10 ? 'pine' : rnd() < 0.5 ? 'oak' : 'pine';
      if (this.tier === 0 && i % 2 === 1) continue;
      tryPlace(pick, x, z, s, 4);
    }
    for (const [x, z] of [[-17, 22], [18, 24], [-16, 9]]) tryPlace('oak', x, z, 1.1, 2);
    for (const [x, z] of [[-9, -36], [9, -37.5], [-12, -24]]) tryPlace('willow', x, z, 1, 2);

    for (const kind of Object.keys(spots) as TreeKind[]) {
      const list = spots[kind];
      if (!list.length) continue;
      const m4 = new THREE.Matrix4();
      const mats = list.map((sp) => m4.compose(new THREE.Vector3(sp.x, this.heightAt(sp.x, sp.z) - 0.1, sp.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, sp.ry, 0)), new THREE.Vector3(sp.s, sp.s, sp.s)).clone());
      const { bark, leaves, proxy } = this.treeArchetype(kind, mats);
      this.group.add(bark, leaves);
      // Raycasting thousands of leaf cards per pet-mode frame would hitch: the camera collides with trunk + crown core proxies.
      this.occluders.push(proxy);
    }

    // Mossy logs (procedural stand-in until the scanned trunk loads; then the hidden proxy for camera collision).
    const bark = C('#6b4a32'), barkDark = C('#4e3524');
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
    logs.computeBoundingSphere();
    logs.castShadow = true; logs.receiveShadow = true;
    this.group.add(logs);
    this.occluders.push(logs);
    this.scanned(logs, 'dead_tree_trunk', fitLog);
  }

  /** Split static instances into a spatial XZ grid so built-in frustum culling & distance culling skip off-screen regions. */
  private chunkedInstances(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    matrices: THREE.Matrix4[],
    colors: THREE.Color[] | null,
    cellSize: number,
    opts: { castShadow?: boolean; receiveShadow?: boolean; hideInRefl?: boolean; maxDist?: number } = {},
  ) {
    const cells = new Map<string, { mats: THREE.Matrix4[]; cols: THREE.Color[] }>();
    for (let i = 0; i < matrices.length; i++) {
      const e = matrices[i].elements;
      const key = `${Math.floor(e[12] / cellSize)},${Math.floor(e[14] / cellSize)}`;
      let cell = cells.get(key);
      if (!cell) { cell = { mats: [], cols: [] }; cells.set(key, cell); }
      cell.mats.push(matrices[i]);
      if (colors) cell.cols.push(colors[i]);
    }
    const out: THREE.InstancedMesh[] = [];
    for (const { mats, cols } of cells.values()) {
      const im = new THREE.InstancedMesh(geometry, material, mats.length);
      for (let i = 0; i < mats.length; i++) {
        im.setMatrixAt(i, mats[i]);
        if (colors) im.setColorAt(i, cols[i]);
      }
      im.computeBoundingSphere();
      im.castShadow = !!opts.castShadow;
      im.receiveShadow = !!opts.receiveShadow;
      this.group.add(im);
      out.push(im);
      if (opts.hideInRefl) this.reflHide.push(im);
      if (opts.maxDist != null && im.boundingSphere) {
        const bs = im.boundingSphere;
        const limit = opts.maxDist + bs.radius;
        this.distCulled.push({ mesh: im, cx: bs.center.x, cz: bs.center.z, maxSq: limit * limit });
      }
    }
    return out;
  }

  // ── grass, flowers, ferns, reeds, shrubs ──

  private buildGroundCover() {
    const rnd = this.rng;
    const fadeRange = [GRASS_FADE_LOW, GRASS_FADE, GRASS_FADE_HIGH][this.tier];
    // Grass tuft: 3 curved blades (2 segments each = 9 tris/tuft), normalized height 1.
    const tuft = new THREE.BufferGeometry();
    const P: number[] = [], Cc: number[] = [], N: number[] = [], I: number[] = [];
    for (let b = 0; b < 3; b++) {
      const a = (b / 3) * Math.PI * 2 + 0.3, lean = 0.18 + b * 0.05;
      const dx = Math.cos(a), dz = Math.sin(a), px = -dz, pz = dx;
      const base = P.length / 3;
      const rows = [[0, 0.056], [0.5, 0.038], [1, 0]] as const;
      rows.forEach(([y, w]) => {
        const off = lean * y * y;
        for (const sgn of [-1, 1]) {
          if (w === 0 && sgn === 1) continue;
          P.push(dx * off + px * w * sgn, y, dz * off + pz * w * sgn);
          const roll = w === 0 ? 0 : sgn * 0.5, face = 0.35 + y * 0.4;
          const nx = dx * face + px * roll, nz = dz * face + pz * roll, ny = 1.2, nl = Math.hypot(nx, ny, nz);
          N.push(nx / nl, ny / nl, nz / nl);
          const c = 0.45 + y * 0.6;
          Cc.push(c, c, c);
        }
      });
      // Single winding + DoubleSide + outwardBackfaces keeps the up-facing normal on back faces at 3 tris/blade.
      I.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
    }
    tuft.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    tuft.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    tuft.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3));
    tuft.setIndex(I);
    // Matte grass (roughness 0.9) shades identically with Lambert on tier 0/1 while skipping GGX + PMREM per blade pixel.
    const grassMat = windify(
      this.tier === 2
        ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })
        : new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      0.1, 1, true, fadeRange, true,
    );
    const MAXG = [6500, 16000, 30000][this.tier];
    const grassMats: THREE.Matrix4[] = [], grassCols: THREE.Color[] = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler();
    const tints = [C('#7fae46'), C('#587f36'), C('#a6a65c'), C('#6f9c44')];
    const w = [0, 0, 0, 0];
    for (let i = 0; i < 200000 && grassMats.length < MAXG; i++) { // clumping rejects ~half the candidates
      const x = (rnd() - 0.5) * 130, z = (rnd() - 0.5) * 130;
      const r = Math.hypot(x, z);
      if (r > 64) continue;
      this.biomeWeights(x, z, w);
      const density = w[0] * 1.0 + w[1] * 0.5 + w[2] * 0.22 + w[3] * 0.7;
      if (rnd() > density * (r > 48 ? 0.5 : 1)) continue;
      const h = this.heightAt(x, z);
      if (h < WATER_LEVEL + 0.12 || this.pathDistance(x, z) < 0.75) continue;
      // Clumps: jittered 1.3 m Voronoi cells; tufts thin out toward cell edges, share a height/tint, and splay outward.
      const gx = Math.floor(x / 1.3), gz = Math.floor(z / 1.3);
      let cd = 9, ccx = 0, ccz = 0, cid = 0;
      for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
        const hx = (gx + ox + hash2(gx + ox, gz + oz)) * 1.3, hz = (gz + oz + hash2(gz + oz + 7, gx + ox)) * 1.3;
        const d = Math.hypot(x - hx, z - hz);
        if (d < cd) { cd = d; ccx = hx; ccz = hz; cid = hash2(gx + ox + 3.1, gz + oz - 5.7); }
      }
      if (rnd() > 1.15 - cd / 1.1) continue;
      const tall = (0.16 + rnd() * 0.16 + sstep(0.55, 0.8, noise2(x * 0.15, z * 0.15)) * 0.2) * (0.75 + 0.5 * cid);
      const splay = Math.min(cd, 0.9) * 0.35;
      q.setFromAxisAngle(v.set(z - ccz, 0, ccx - x).normalize(), splay).multiply(_q2.setFromEuler(e.set(0, rnd() * 6.28, 0)));
      m4.compose(v.set(x, h - 0.02, z), q, s.set(0.6 + rnd() * 0.4, tall, 0.6 + rnd() * 0.4));
      grassMats.push(m4.clone());
      let tint = tints[0].clone().multiplyScalar(w[0]).add(tints[1].clone().multiplyScalar(w[1])).add(tints[2].clone().multiplyScalar(w[2])).add(tints[3].clone().multiplyScalar(w[3]));
      tint = tint.multiplyScalar(0.8 + cid * 0.25 + rnd() * 0.12);
      grassCols.push(tint);
    }
    this.chunkedInstances(tuft, grassMat, grassMats, grassCols, 34, { receiveShadow: this.tier > 0, hideInRefl: true, maxDist: fadeRange[1] });

    // Daisies & buttercups (lean low-poly silhouettes, spatially chunked + distance-faded like grass).
    const stem = (h: number) => paint(new THREE.CylinderGeometry(0.008, 0.012, h, 3).translate(0, h / 2, 0), () => C('#5c8a34'));
    const daisy = mergeGeometries([
      stem(0.3),
      paint(new THREE.CylinderGeometry(0.075, 0.07, 0.012, 6).translate(0, 0.3, 0), () => C('#fbf8f0')),
      paint(new THREE.IcosahedronGeometry(0.03, 0).scale(1, 0.6, 1).translate(0, 0.31, 0), () => C('#f2c230')),
    ])!;
    const buttercup = mergeGeometries([
      stem(0.26),
      paint(new THREE.SphereGeometry(0.045, 6, 4, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55).translate(0, 0.3, 0), () => C('#ffd23f')),
    ])!;
    const flowerMat = windify(
      this.tier === 2
        ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide })
        : new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      0.06, 0.32, true, fadeRange,
    );
    const flowerCounts = this.tier === 0 ? [450, 300] : this.tier === 1 ? [1000, 700] : [1400, 900];
    for (const [geo, count] of [[daisy, flowerCounts[0]], [buttercup, flowerCounts[1]]] as const) {
      const fMats: THREE.Matrix4[] = [];
      for (let i = 0; i < count * 6 && fMats.length < count; i++) {
        const cx = (rnd() - 0.5) * 90, cz = (rnd() - 0.5) * 90;
        if (this.biomeWeights(cx, cz, w)[0] < 0.45 && rnd() > 0.1) continue;
        // clustered drifts
        if (noise2(cx * 0.12 + (geo === daisy ? 0 : 50), cz * 0.12) < 0.5) continue;
        const h = this.heightAt(cx, cz);
        if (h < WATER_LEVEL + 0.15 || this.pathDistance(cx, cz) < 0.8) continue;
        const sc = 0.6 + rnd() * 0.5;
        m4.compose(v.set(cx, h, cz), q.setFromEuler(e.set((rnd() - 0.5) * 0.2, rnd() * 6.28, (rnd() - 0.5) * 0.2)), s.set(sc, sc, sc));
        fMats.push(m4.clone());
      }
      this.chunkedInstances(geo, flowerMat, fMats, null, 34, { hideInRefl: true, maxDist: fadeRange[1] });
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
    const fernMax = [110, 140, 260][this.tier];
    const ferns = new THREE.InstancedMesh(fern, windify(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 0.05, 0.6, true), fernMax);
    let fk = 0;
    for (let i = 0; i < 3000 && fk < fernMax; i++) {
      const x = -30 + (rnd() - 0.5) * 40, z = -6 + (rnd() - 0.5) * 40;
      if (this.biomeWeights(x, z, w)[1] < 0.5 || this.pathDistance(x, z) < 1 || this.blocked(x, z, 0.1)) continue;
      const sc = 0.7 + rnd() * 0.8;
      m4.compose(v.set(x, this.heightAt(x, z) - 0.03, z), q.setFromEuler(e.set(0, rnd() * 6.28, 0)), s.set(sc, sc, sc));
      ferns.setMatrixAt(fk++, m4);
    }
    ferns.count = fk;
    ferns.computeBoundingSphere();
    ferns.receiveShadow = this.tier === 2;
    this.group.add(ferns);
    this.reflHide.push(ferns);
    // Tier 0 keeps the cheap procedural ferns (72 tris, no alpha-to-coverage); tier 1/2 swap in scanned botanical ferns.
    if (this.tier > 0) {
      this.scanned(ferns, 'fern_02', fitFern, (m) => {
        if (this.tier === 1) {
          // Lambert keeps the exact scanned fern texture + alpha-to-coverage while skipping GGX/PMREM overdraw on tier 1.
          const lm = windify(new THREE.MeshLambertMaterial({
            map: m.map, color: m.color, alphaTest: m.alphaTest || 0.5, alphaToCoverage: true, side: THREE.DoubleSide,
          }), 0.05, 0.75, true);
          m.dispose();
          return lm;
        }
        m.alphaToCoverage = true;
        windify(m, 0.05, 0.75, true);
      }, { hideInRefl: true, maxDist: 32, cellSize: 28, receiveShadow: this.tier === 2 });
    } else if (ferns.boundingSphere) {
      const bs = ferns.boundingSphere, lim = 32 + bs.radius;
      this.distCulled.push({ mesh: ferns, cx: bs.center.x, cz: bs.center.z, maxSq: lim * lim });
    }

    // Reeds & cattails on the shore.
    const reedParts: THREE.BufferGeometry[] = [];
    for (let b = 0; b < 4; b++) {
      const h = 1.1 + b * 0.18;
      reedParts.push(placeGeometry(paint(new THREE.CylinderGeometry(0.008, 0.02, h, 4).translate(0, h / 2, 0), (p) => mix(C('#5b7d34'), C('#a8b860'), p.y / h)), (b - 1.5) * 0.06, 0, (b % 2) * 0.05, 1, 0, (b - 1.5) * 0.08, 0));
    }
    reedParts.push(paint(new THREE.CylinderGeometry(0.035, 0.035, 0.22, 8).translate(0.02, 1.25, 0), () => C('#6b4a2e')));
    const reeds = new THREE.InstancedMesh(mergeGeometries(reedParts)!, windify(new THREE.MeshLambertMaterial({ vertexColors: true }), 0.1, 1.4, true), 220);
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
    reeds.computeBoundingSphere();
    this.group.add(reeds);

    // Alpine shrubs with heather on the ridge.
    const shrub = mergeGeometries([
      placeGeometry(blob(0.45, 0.7, 1, (_p, n) => mix(C('#5f7a4a'), C('#9cae6e'), n.y * 0.5 + 0.5), 1), 0, 0.25, 0),
      placeGeometry(blob(0.32, 0.7, 4, (p) => (noise2(p.x * 12, p.z * 12) > 0.7 ? C('#b07ab8') : C('#7d955a')), 1), 0.35, 0.2, 0.1),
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
    shrubs.computeBoundingSphere();
    shrubs.castShadow = this.tier === 2; shrubs.receiveShadow = true;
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
    this.reflHide.push(this.pollen, this.fireflies);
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
      // Same unit-mean normalization as the HDRIs (scripts/fetch-assets.mjs), so `env` means the same for both.
      const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      const norm = 2 / (lum(m.zenith) + lum(m.horizon));
      for (const k of ['uZenith', 'uHorizon', 'uGround', 'uSunColor'] as const) u[k].value.multiplyScalar(norm);
      this.envMaps[mode] = pmrem.fromScene(envScene, 0.02);
    }
    sphere.geometry.dispose();
    mat.dispose();
    this.pmrem = pmrem;
    this.envMode = this.goalMode;
    this.scene.environment = this.envMaps[this.envMode]!.texture;
    this.scene.environmentIntensity = this.cur.env;
    this.loadHdri(this.goalMode);
  }

  /** Swap a mood's synthetic bake for its real CC0 sky HDRI (sun clamped out at build time), lazily per mood. */
  private loadHdri(mode: LightingMode) {
    if (this.hdriRequested.has(mode) || !this.pmrem) return;
    this.hdriRequested.add(mode);
    this.track(new HDRLoader().loadAsync(`${ASSETS}hdri/${mode}.hdr`).then((tex) => {
      if (this.disposed || !this.pmrem) { tex.dispose(); return; }
      tex.mapping = THREE.EquirectangularReflectionMapping;
      const old = this.envMaps[mode];
      this.envMaps[mode] = this.pmrem.fromEquirectangular(tex);
      tex.dispose();
      if (this.envMode === mode) this.scene.environment = this.envMaps[mode]!.texture;
      old?.dispose();
    }));
  }

  /** Keep the synthetic fallback when an asset fails; log instead of breaking the scene. */
  private track<T>(p: Promise<T>) {
    const safe = p.catch((err) => { if (!this.disposed) console.warn('[sanctuary] asset load failed, keeping fallback:', err); });
    this.pending.push(safe);
    return safe;
  }

  /** Resolves once every asset requested so far has landed (or failed back to its fallback). */
  whenReady() { return Promise.all(this.pending).then(() => undefined); }

  // ── moods ──

  setMood(mode: LightingMode, instant = false) {
    this.goal = MOODS[mode];
    this.goalMode = mode;
    this.loadHdri(mode);
    if (instant) {
      this.cur = cloneMood(this.goal);
      this.envMode = mode;
      if (this.envMaps[mode]) this.scene.environment = this.envMaps[mode]!.texture;
      if (this.probes) this.probeJob = 0;
      this.applyMood();
    }
  }

  private applyMood() {
    const m = this.cur;
    this.sun.color.copy(m.sunColor);
    this.sun.intensity = m.sunIntensity;
    this.hemi.color.copy(m.hemiSky);
    this.hemi.groundColor.copy(m.hemiGround);
    this.hemi.intensity = m.hemiIntensity * (this.probes ? 0.6 : 1); // probes now carry the ground bounce
    // The env map swaps discretely while moods blend: dip its intensity through the swap so it never pops.
    this.scene.environmentIntensity = m.env * (0.55 + 0.45 * this.envFade);
    (this.scene.fog as THREE.Fog).color.copy(m.fog);
    const fh = fogShared.fogHeight.value, fsd = fogShared.fogSunDir.value, fsc = fogShared.fogSunColor.value;
    fh.x = m.fogDensity; fh.y = 0.11;
    fsd.x = m.sunDir.x; fsd.y = m.sunDir.y; fsd.z = m.sunDir.z;
    const haze = 0.45 * (1 - m.night) + 0.05;
    fsc.x = m.sunColor.r * haze; fsc.y = m.sunColor.g * haze; fsc.z = m.sunColor.b * haze;
    const su = this.sky.material.uniforms;
    su.uZenith.value.copy(m.zenith); su.uHorizon.value.copy(m.horizon); su.uFogColor.value.copy(m.fog);
    su.sunPosition.value.copy(m.sunDir); su.showSunDisc.value = 1 - m.night;
    su.turbidity.value = m.turbidity; su.rayleigh.value = m.rayleigh; su.cloudCoverage.value = m.clouds; su.uSkyGain.value = m.skyGain;
    const wu = this.water.material.uniforms;
    wu.uSky.value.copy(m.horizon).lerp(m.zenith, 0.35);
    wu.uSunDir.value.copy(m.sunDir); wu.uSunColor.value.copy(m.sunColor).multiplyScalar(m.night > 0.5 ? 0.5 : 1);
    furShared.uRimColor.value.copy(m.rim).multiplyScalar(0.18 + m.night * 0.2);
    furShared.uNight.value = m.night;
    groundShared.uSunCol.value.copy(m.sunColor).multiplyScalar(1 - m.night * 0.85);
    this.pollen.material.uniforms.uAlpha.value = (1 - m.night) * 0.75;
    this.fireflies.material.uniforms.uAlpha.value = m.night;
    this.exposure = m.exposure;
    // On screen three uploads fogColor sRGB-encoded and fogSunColor is added raw, both in the display domain.
    const d = _fogD.copy(m.fog).convertLinearToSRGB(), sun = fogShared.fogSunRT.value;
    const rt = untoneMap(d.r, d.g, d.b, m.exposure, fogShared.fogColorRT.value);
    untoneMap(d.r + fsc.x, d.g + fsc.y, d.b + fsc.z, m.exposure, sun);
    sun.x -= rt.x; sun.y -= rt.y; sun.z -= rt.z;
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
    for (const key of ['env', 'turbidity', 'rayleigh', 'clouds', 'skyGain', 'fogDensity'] as const) c[key] += (g[key] - c[key]) * k;
    if (this.envMode !== this.goalMode) {
      this.envFade = Math.max(0, this.envFade - dt * 3);
      if (this.envFade === 0 && this.envMaps[this.goalMode]) {
        this.envMode = this.goalMode; this.scene.environment = this.envMaps[this.envMode]!.texture;
        if (this.probes) this.probeJob = 0;
      }
    } else this.envFade = Math.min(1, this.envFade + dt * 3);
    this.applyMood();
    if (this.probeJob >= 0) this.bakeProbes(true);
    groundShared.uSunView.value.copy(c.sunDir).transformDirection(camera.matrixWorldInverse);
    this.sky.position.copy(camera.position);

    // Shadow frustum: ±22 m (tier 1, +40% texel density & tighter tree shadow culling) / ±26 m (tier 0/2) while roaming, tight in pet mode.
    const roamExt = this.tier === 1 ? 22 : 26;
    const goalExt = pet ? THREE.MathUtils.clamp(pet.camera.distanceTo(pet.pos) * 2, 4.5, roamExt) : roamExt;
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
    // Distance-cull spatial ground-cover chunks on CPU before Three.js even tests them or submits vertices.
    const camX = camera.position.x, camZ = camera.position.z, focX = focus.x, focZ = focus.z;
    for (let i = 0; i < this.distCulled.length; i++) {
      const c = this.distCulled[i];
      const df = (c.cx - focX) ** 2 + (c.cz - focZ) ** 2;
      const dc = (c.cx - camX) ** 2 + (c.cz - camZ) ** 2;
      c.mesh.visible = df <= c.maxSq || dc <= c.maxSq;
    }
  }

  /** Precompile reflection-target shader variants once after boot so flying to the pond never hitches. */
  /**
   * Bounce GI (tier 2 only: on Iris Xe the 7 trilinear 3D taps per lit fragment cost ~7% fps and a bake takes ~1.3 s).
   * One probe grid keeps every program's probe count constant (no recompiles): fully baked at load, then re-baked for
   * the goal mood at each env-map swap, PROBE_SLICE probes per frame. The bake hides sky, haze, water, ground-cover cards
   * and everything outside the world (animals, hand), so probes hold only terrain/tree/rock bounce; the IBL keeps the sky.
   */
  bakeProbes(slice = false) {
    const renderer = this.renderer;
    if (this.tier < 2 || this.disposed || !renderer) return;
    if (!this.probes) {
      this.probes = new LightProbeGridWebGL(120, 12, 120, 10, 3, 10);
      this.probes.position.set(0, 3, 0); // terrain spans y -2.1..6.8
      this.scene.add(this.probes);
    }
    const n = 300, j = this.probeJob, start = j % n, count = Math.min(PROBE_SLICE, n - start);
    this.probeJob = !slice || j + count >= 2 * n ? -1 : j + count;
    const cur = this.cur, fade = this.envFade, fog = this.scene.fog as THREE.Fog, fh = fogShared.fogHeight.value.x, near = fog.near;
    this.cur = cloneMood(this.goal); this.envFade = 1; this.applyMood();
    fogShared.fogHeight.value.x = 0; fog.near = 1e5; fog.far = 2e5;
    const hidden: THREE.Object3D[] = [];
    const hide = (o: THREE.Object3D) => { if (o.visible) { o.visible = false; hidden.push(o); } };
    for (const o of this.scene.children) if (o !== this.group && o !== this.probes && !(o as THREE.Light).isLight) hide(o);
    [this.sky, this.water, this.pollen, this.fireflies, ...this.reflHide].forEach(hide);
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    this.probes.bake(renderer, this.scene, slice ? { cubemapSize: 8, near: 0.1, far: 100, start, count, pass: j >= n ? 1 : 0 } : { cubemapSize: 8, near: 0.1, far: 100, bounces: 1 });
    renderer.shadowMap.autoUpdate = auto;
    for (const o of hidden) o.visible = true;
    fogShared.fogHeight.value.x = fh; fog.near = near; fog.far = 150;
    this.cur = cur; this.envFade = fade; this.applyMood();
  }

  prewarmReflection(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    const r = this.refl;
    if (!r || this.disposed) return;
    const prev = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate;
    r.cam.position.set(POND.x + 7, 2 * WATER_LEVEL - 9, POND.y + 16);
    r.cam.lookAt(POND.x, WATER_LEVEL + 2, POND.y);
    r.cam.updateMatrixWorld();
    r.cam.projectionMatrix.copy(camera.projectionMatrix);
    r.cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    const hidden: THREE.Object3D[] = [];
    for (const o of this.reflHide) if (o.visible) { o.visible = false; hidden.push(o); }
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(r.rt);
    renderer.render(this.scene, r.cam);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.autoUpdate = auto;
    for (const o of hidden) o.visible = true;
  }

  /**
   * Render the mirrored scene into the pond's reflection target. Only while the pond is in view & close enough;
   * small ground clutter (grass, flowers, ferns, pebbles, stones, motes, contact shadows) is skipped, animals draw
   * 1 shell, and shadows are reused.
   */
  renderReflection(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, extraHide?: THREE.Object3D[], animals?: { rig: { fur: THREE.SkinnedMesh } }[]) {
    const r = this.refl;
    if (!r || camera.position.y < WATER_LEVEL) return;
    _frustum.setFromProjectionMatrix(_m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!_frustum.intersectsSphere(_sphere.copy(this.water.geometry.boundingSphere!).applyMatrix4(this.water.matrixWorld))) return;
    // Skip reflection from across the map where the pond is off to the side or a tiny sliver; env sky fresnel suffices there.
    const farDist = this.tier === 2 ? 36 : 28;
    const far = Math.hypot(camera.position.x - POND.x, camera.position.z - POND.y) > farDist;
    this.water.material.uniforms.uHasRefl.value = far ? 0 : 1;
    const stride = this.tier === 2 ? 2 : 3;
    if (far || r.frame++ % stride) return;
    const h = WATER_LEVEL, c = r.cam;
    c.position.copy(camera.position).setY(2 * h - camera.position.y);
    camera.getWorldDirection(_snap).add(camera.position).setY(2 * h - _snap.y);
    c.up.set(0, 1, 0).applyQuaternion(camera.quaternion).multiply(_flipY);
    c.lookAt(_snap);
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);
    this.water.material.uniforms.uReflMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // Oblique near plane = the water plane, so nothing below the surface leaks into the reflection (Lengyel 2005).
    const pl = _plane.set(_up, -h).applyMatrix4(c.matrixWorldInverse), e = c.projectionMatrix.elements;
    _clip.set(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant);
    _q.set((Math.sign(_clip.x) + e[8]) / e[0], (Math.sign(_clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    _clip.multiplyScalar(2 / _clip.dot(_q));
    e[2] = _clip.x; e[6] = _clip.y; e[10] = _clip.z + 1 - 0.003; e[14] = _clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    const hidden: THREE.Object3D[] = [];
    for (const o of this.reflHide) if (o.visible) { o.visible = false; hidden.push(o); }
    if (extraHide) for (const o of extraHide) if (o.visible) { o.visible = false; hidden.push(o); }
    const savedShells: [THREE.InstancedBufferGeometry, number][] = [];
    if (animals) {
      for (const a of animals) {
        const g = a.rig.fur.geometry as THREE.InstancedBufferGeometry;
        if (g.instanceCount > 1) { savedShells.push([g, g.instanceCount]); g.instanceCount = 1; }
      }
    }
    const prev = renderer.getRenderTarget(), auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(r.rt);
    renderer.render(this.scene, c);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.autoUpdate = auto;
    for (const [g, cnt] of savedShells) g.instanceCount = cnt;
    for (const o of hidden) o.visible = true;
  }

  dispose() {
    this.disposed = true;
    this.refl?.rt.dispose();
    this.pmrem?.dispose();
    this.pmrem = null;
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
    const seen = new Set<unknown>();
    const free = (o: THREE.Object3D) => {
      const im2 = o as unknown as { isInstancedMesh2?: boolean; dispose?: () => void };
      if (im2.isInstancedMesh2 && typeof im2.dispose === 'function') im2.dispose();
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
    if (this.probes) { this.scene.remove(this.probes); this.probes.dispose(); }
    this.sun.dispose();
    Object.values(this.envMaps).forEach((t) => t.dispose());
    this.envMaps = {};
    this.scene.environment = null;
  }
}

const _q2 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0), _lx = new THREE.Vector3(), _ly = new THREE.Vector3(), _snap = new THREE.Vector3();
const _flipY = new THREE.Vector3(1, -1, 1), _frustum = new THREE.Frustum(), _m4 = new THREE.Matrix4(), _sphere = new THREE.Sphere();
const _plane = new THREE.Plane(), _clip = new THREE.Vector4(), _q = new THREE.Vector4();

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
