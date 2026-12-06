import * as THREE from 'three';
import type { SpeciesDef } from '../data/species';
import { FurSkin, furDepthMaterial, furShared, injectChunk } from './FurShader';

/**
 * Procedural articulated animals.
 * Each animal = bone hierarchy + ONE skinned fur mesh (shells via instancing) + ONE skinned vertex-coloured
 * detail mesh (eyes, nose, horns, beak, hooves, happy ^_^ lids). Continuous tubes (spine, neck, legs, tail, ears)
 * blend two bone weights across joints so shells bend smoothly instead of kinking.
 * Animal space: +Z forward, +Y up, feet on y = 0. Bones have identity rest rotation, so rest space = bind space.
 */

export const PART = { torso: 0, head: 1, muzzle: 2, ear: 3, leg: 4, tail: 5, neck: 6, wing: 7, cheek: 8 } as const;

export type HullKind = 'body' | 'neck' | 'head' | 'tail';
export interface Hull { bone: THREE.Bone; center: THREE.Vector3; radii: THREE.Vector3; kind: HullKind }
export interface LegRig { upper: THREE.Bone; lower: THREE.Bone; foot: THREE.Bone; front: boolean; side: 1 | -1; baseX: number }

export interface AnimalRig {
  species: SpeciesDef;
  root: THREE.Group;
  pelvis: THREE.Bone;
  hips: THREE.Bone;
  chest: THREE.Bone;
  hipsGirth: THREE.Bone;
  chestGirth: THREE.Bone;
  neck: THREE.Bone[];
  head: THREE.Bone;
  ears: THREE.Bone[][];
  eyes: THREE.Bone[];
  lids: THREE.Bone[];
  tail: THREE.Bone[];
  wings: THREE.Bone[];
  legs: LegRig[];
  fur: THREE.SkinnedMesh;
  /** Silhouette fins, shown only on the focused animal. */
  fins: THREE.SkinnedMesh;
  details: THREE.SkinnedMesh;
  furSkin: FurSkin;
  hulls: Hull[];
  dims: { length: number; height: number; legs: number; radius: number; headHeight: number; headForward: number };
}

type V3 = THREE.Vector3;
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const ZERO = v3();
const WHITE = new THREE.Color(1, 1, 1);
const smooth = THREE.MathUtils.smoothstep;
const lerp = THREE.MathUtils.lerp;

/** Hemispherical end-cap factor: 1 in the middle, ->0 at a capped end. */
function cap(u: number, len: number, start: boolean, end: boolean) {
  let k = 1;
  if (start && u < len) k *= Math.sqrt(Math.max(0, 1 - ((len - u) / len) ** 2));
  if (end && u > 1 - len) k *= Math.sqrt(Math.max(0, 1 - ((u - (1 - len)) / len) ** 2));
  return k;
}

// ───────────────────────────── geometry accumulation ─────────────────────────────

type MatProps = [roughness: number, clearcoat: number, clearcoatRoughness: number, eye: number];
/** Per-feature surface props for the shared detail material. */
const MAT: Record<'base' | 'eye' | 'nose' | 'matte' | 'beak' | 'keratin' | 'scales', MatProps> = {
  base: [0.45, 0, 0.3, 0],
  eye: [0.3, 1, 0.03, 1],      // wet cornea over a softer iris
  nose: [0.2, 0.85, 0.12, 0],  // damp leathery rhinarium
  matte: [0.88, 0, 0.3, 0],    // eyelids, mouth line
  beak: [0.42, 0.28, 0.3, 0],  // waxy keratin
  keratin: [0.65, 0.12, 0.4, 0], // horns, hooves
  scales: [0.6, 0.1, 0.4, 0],  // bird feet
};
/** slit: |value| = lid aperture half-height (eye-local), sign < 0 = vertical slit pupil. */
interface EyeFrame { x: V3; z: V3; slit: number }
interface VertexExtra { flow?: V3; part?: [number, number, number, number]; loc?: V3; color?: THREE.Color; mat?: MatProps; eye?: EyeFrame & { local: V3 } }
interface Sample extends VertexExtra { p: V3; core: V3; b0: number; b1: number; w1: number }

class Geo {
  pos: number[] = []; nor: number[] = []; si: number[] = []; sw: number[] = [];
  flow: number[] = []; part: number[] = []; loc: number[] = []; col: number[] = []; idx: number[] = [];
  mat: number[] = []; eyeL: number[] = []; eyeX: number[] = []; eyeZ: number[] = [];
  /** Grid edges (vertex index pairs), for silhouette fins. */
  edges: number[] = [];
  get count() { return this.pos.length / 3; }

  vert(s: Sample, n: V3) {
    this.pos.push(s.p.x, s.p.y, s.p.z);
    this.nor.push(n.x, n.y, n.z);
    this.si.push(s.b0, s.b1, 0, 0);
    this.sw.push(1 - s.w1, s.w1, 0, 0);
    const f = s.flow ?? ZERO; this.flow.push(f.x, f.y, f.z);
    this.part.push(...(s.part ?? [0, 0, 1, 0]));
    const l = s.loc ?? ZERO; this.loc.push(l.x, l.y, l.z);
    const c = s.color ?? WHITE; this.col.push(c.r, c.g, c.b);
    this.mat.push(...(s.mat ?? MAT.base));
    const e = s.eye;
    this.eyeL.push(e ? e.local.x : 0, e ? e.local.y : 0, e ? e.local.z : 0, e ? e.slit : 0);
    this.eyeX.push(e ? e.x.x : 1, e ? e.x.y : 0, e ? e.x.z : 0);
    this.eyeZ.push(e ? e.z.x : 0, e ? e.z.y : 0, e ? e.z.z : 1);
  }

  /** Triangle with winding chosen to agree with the vertex normals (front faces outward). */
  tri(a: number, b: number, c: number) {
    const P = this.pos, N = this.nor;
    const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
    const e1x = P[b * 3] - ax, e1y = P[b * 3 + 1] - ay, e1z = P[b * 3 + 2] - az;
    const e2x = P[c * 3] - ax, e2y = P[c * 3 + 1] - ay, e2z = P[c * 3 + 2] - az;
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    const nx = N[a * 3] + N[b * 3] + N[c * 3], ny = N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1], nz = N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2];
    if (cx * nx + cy * ny + cz * nz < 0) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }

  /** Parametric grid surface (u rows, v wraps) with finite-difference normals oriented away from `core`. */
  surface(rows: number, cols: number, sample: (u: number, v: number) => Sample) {
    const base = this.count;
    const e = 1e-3;
    for (let i = 0; i <= rows; i++) {
      for (let j = 0; j <= cols; j++) {
        const u = i / rows, v = j / cols;
        const s = sample(u, v);
        const du = sample(Math.min(u + e, 1), v).p.sub(sample(Math.max(u - e, 0), v).p);
        const dv = sample(u, (v + e) % 1).p.sub(sample(u, (v + 1 - e) % 1).p);
        const out = s.p.clone().sub(s.core);
        const n = du.cross(dv);
        if (n.lengthSq() < 1e-16) n.copy(out);
        if (n.lengthSq() < 1e-16) n.set(0, 1, 0);
        n.normalize();
        if (n.dot(out) < 0) n.negate();
        this.vert(s, n);
      }
    }
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const a = base + i * (cols + 1) + j, b = a + cols + 1;
        this.tri(a, b, a + 1);
        this.tri(b, b + 1, a + 1);
        this.edges.push(a, a + 1, a, b);
      }
    }
  }

  /**
   * One root->tip quad per coat edge (the shader extrudes tips like a top shell and collapses non-silhouette fins).
   * Root/tip vertices are shared per edge direction (fins are vertex-bound: skinning + the stroke loop), carrying the
   * running arc length along their grid line so hair spacing stays continuous from quad to quad.
   */
  fins() {
    const src: [number[], number][] = [[this.pos, 3], [this.nor, 3], [this.si, 4], [this.sw, 4], [this.flow, 3], [this.part, 4], [this.loc, 3]];
    const out = src.map(() => [] as number[]), fin: number[] = [], idx: number[] = [];
    const P = this.pos;
    const arc = [new Map<number, number>(), new Map<number, number>()], slot = new Map<number, number>();
    const vtx = (v: number, f: number, h: number) => {
      const key = (v * 2 + f) * 2 + h;
      let i = slot.get(key);
      if (i === undefined) {
        slot.set(key, i = fin.length / 2);
        src.forEach(([arr, n], k) => { for (let c = 0; c < n; c++) out[k].push(arr[v * n + c]); });
        fin.push(arc[f].get(v)!, h);
      }
      return i;
    };
    // surface() pushes (along v, along u) pairs in grid order, so every line's arc length accumulates root-first.
    for (let e = 0; e < this.edges.length; e += 2) {
      const a = this.edges[e], b = this.edges[e + 1], f = (e >> 1) & 1;
      const len = Math.hypot(P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]);
      if (!arc[f].has(a)) arc[f].set(a, ((a * 0.6180339) % 1) * 10);
      arc[f].set(b, arc[f].get(a)! + len);
      // Collapsed ellipsoid poles; thin ear flaps are all edge, so fins would comb them into spiky fringes.
      if (len < 1e-4 || this.part[a * 4] === PART.ear) continue;
      const r0 = vtx(a, f, 0), r1 = vtx(b, f, 0), t0 = vtx(a, f, 1), t1 = vtx(b, f, 1);
      idx.push(r0, r1, t0, r1, t1, t0);
    }
    const g = new THREE.BufferGeometry();
    g.setIndex(idx);
    ['position', 'normal', 'skinIndex', 'skinWeight', 'furFlow', 'furPart', 'furLocal'].forEach((name, k) => {
      const n = src[k][1];
      g.setAttribute(name, k === 2 ? new THREE.Uint16BufferAttribute(out[k], n) : new THREE.Float32BufferAttribute(out[k], n));
    });
    g.setAttribute('furFin', new THREE.Float32BufferAttribute(fin, 2));
    return g;
  }

  attributes(g: THREE.BufferGeometry, fur: boolean) {
    g.setIndex(this.idx);
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.sw, 4));
    if (fur) {
      g.setAttribute('furFlow', new THREE.Float32BufferAttribute(this.flow, 3));
      g.setAttribute('furPart', new THREE.Float32BufferAttribute(this.part, 4));
      g.setAttribute('furLocal', new THREE.Float32BufferAttribute(this.loc, 3));
    } else {
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
      g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 4));
      g.setAttribute('aEyeL', new THREE.Float32BufferAttribute(this.eyeL, 4));
      g.setAttribute('aEyeX', new THREE.Float32BufferAttribute(this.eyeX, 3));
      g.setAttribute('aEyeZ', new THREE.Float32BufferAttribute(this.eyeZ, 3));
    }
    return g;
  }
}

/** Weight for a point at arc fraction u along a chain whose knots sit at `knots[k]` owned by `bones[k]`. */
function chainWeight(u: number, knots: number[], bones: number[]): [number, number, number] {
  let k = 0;
  while (k < knots.length - 2 && u >= knots[k + 1]) k++;
  const span = Math.max(knots[k + 1] - knots[k], 1e-6);
  const t = THREE.MathUtils.clamp((u - knots[k]) / span, 0, 1);
  if (t > 0.5 && bones[k + 1] !== undefined && bones[k + 1] !== bones[k]) return [bones[k], bones[k + 1], 0.5 * smooth(t, 0.5, 1)];
  if (t <= 0.5 && k > 0 && bones[k - 1] !== bones[k]) return [bones[k], bones[k - 1], 0.5 * (1 - smooth(t, 0, 0.5))];
  return [bones[k], bones[k], 0];
}

interface TubeOpts {
  points: V3[];
  bones: number[];
  up: V3;
  radius: (u: number) => [number, number];
  rows: number;
  cols: number;
  part?: number;
  lenMul?: (u: number) => number;
  side?: number;
  flowSign?: number;
  loc?: (p: V3, u: number) => V3;
  color?: (u: number) => THREE.Color;
  mat?: MatProps;
}

function tube(geo: Geo, o: TubeOpts) {
  const curve = new THREE.CatmullRomCurve3(o.points, false, 'centripetal');
  const seg: number[] = [0];
  for (let i = 1; i < o.points.length; i++) seg.push(seg[i - 1] + o.points[i].distanceTo(o.points[i - 1]));
  const knots = seg.map((d) => d / seg[seg.length - 1]);
  const N = v3(), B = v3();
  geo.surface(o.rows, o.cols, (u, v) => {
    const C = curve.getPointAt(u);
    const T = curve.getTangentAt(u);
    N.copy(o.up).addScaledVector(T, -o.up.dot(T));
    if (N.lengthSq() < 1e-8) N.set(1, 0, 0).addScaledVector(T, -T.x);
    N.normalize();
    B.crossVectors(T, N);
    const [rx, ry] = o.radius(u);
    const a = v * Math.PI * 2;
    const p = C.clone().addScaledVector(N, Math.cos(a) * ry).addScaledVector(B, Math.sin(a) * rx);
    const [b0, b1, w1] = chainWeight(u, knots, o.bones);
    return {
      p, core: C.clone().addScaledVector(T, (0.5 - u) * 0.01), b0, b1, w1,
      flow: T.clone().multiplyScalar(o.flowSign ?? 1),
      part: [o.part ?? 0, u, o.lenMul ? o.lenMul(u) : 1, o.side ?? 0],
      loc: o.loc ? o.loc(p, u) : v3(0, 0, u),
      color: o.color?.(u),
      mat: o.mat,
    };
  });
}

interface EllOpts {
  center: V3;
  radii: V3;
  bone: number;
  rows: number;
  cols: number;
  rotation?: THREE.Quaternion;
  deform?: (d: V3, local: V3) => void;
  part?: number;
  lenMul?: number;
  /** Coat flow; a function gets the unit direction `d` (before `rotation`). */
  flow?: V3 | ((d: V3) => V3);
  loc?: (p: V3) => V3;
  color?: THREE.Color;
  mat?: MatProps;
  /** Eyeball: `d` (unit direction, +z = gaze before `rotation`) becomes the eye-local shading coordinate. */
  eye?: EyeFrame;
}

function ellipsoid(geo: Geo, o: EllOpts) {
  geo.surface(o.rows, o.cols, (u, v) => {
    const th = u * Math.PI, ph = v * Math.PI * 2;
    const d = v3(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph));
    const local = d.clone().multiply(o.radii);
    o.deform?.(d, local);
    if (o.rotation) local.applyQuaternion(o.rotation);
    const p = local.add(o.center);
    return {
      p, core: o.center, b0: o.bone, b1: o.bone, w1: 0,
      flow: typeof o.flow === 'function' ? o.flow(d) : o.flow, part: [o.part ?? 0, u, o.lenMul ?? 1, 0], loc: o.loc ? o.loc(p) : ZERO, color: o.color,
      mat: o.mat, eye: o.eye && { ...o.eye, local: d.clone() },
    };
  });
}

// ───────────────────────────── shared detail material ─────────────────────────────

let detailMaterial: THREE.MeshPhysicalMaterial | null = null;
/**
 * One shared physical material for every animal's details (one draw per animal). Per-vertex `aMat` picks
 * roughness/clearcoat per feature; eye vertices (aMat.w = 1) shade a wet cornea over a concave procedural iris.
 */
function getDetailMaterial() {
  if (detailMaterial) return detailMaterial;
  const m = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.45, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.1, ior: 1.38 });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = furShared.uNight;
    shader.uniforms.uTime = furShared.uTime;
    shader.vertexShader = injectChunk(shader.vertexShader, 'common', /* glsl */ `
      attribute vec4 aMat; attribute vec4 aEyeL; attribute vec3 aEyeX; attribute vec3 aEyeZ;
      varying vec4 vMat; varying vec4 vEyeL; varying vec3 vEyeX; varying vec3 vEyeZ;`);
    shader.vertexShader = injectChunk(shader.vertexShader, 'defaultnormal_vertex', /* glsl */ `
      vMat = aMat; vEyeL = aEyeL;
      vec3 eyeAxX = aEyeX, eyeAxZ = aEyeZ;
      #ifdef USE_SKINNING
        eyeAxX = (skinMatrix * vec4(eyeAxX, 0.0)).xyz; eyeAxZ = (skinMatrix * vec4(eyeAxZ, 0.0)).xyz;
      #endif
      vEyeX = normalMatrix * eyeAxX; vEyeZ = normalMatrix * eyeAxZ;`);
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'common', /* glsl */ `
      uniform float uNight; uniform float uTime;
      varying vec4 vMat; varying vec4 vEyeL; varying vec3 vEyeX; varying vec3 vEyeZ;
      float eyeLid = 0.0; // 1 on the eyeball outside the lid aperture: rendered as dry, dark lid margin
      float eyeHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float eyeNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(eyeHash(i), eyeHash(i + vec2(1, 0)), f.x), mix(eyeHash(i + vec2(0, 1)), eyeHash(i + vec2(1, 1)), f.x), f.y); }`);
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'color_fragment', /* glsl */ `
      if (vMat.w > 0.5) {
        vec3 eV = normalize(vViewPosition);
        vec3 ex = normalize(vEyeX), ez = normalize(vEyeZ), ey = normalize(cross(ez, ex));
        vec3 lv = vec3(dot(eV, ex), dot(eV, ey), dot(eV, ez));
        vec3 el = normalize(vEyeL.xyz);
        // Snell refraction through the aqueous cornea (IOR 1.336) onto the flat iris plane (z = 0.5, radius 0.86): the iris
        // magnifies and slides correctly with the view instead of being painted on the bulge.
        vec3 rd = refract(-lv, el, 1.0 / 1.336);
        vec2 uv = el.z > 0.5 && rd.z < -0.05 ? (el.xy + rd.xy * (0.5 - el.z) / rd.z) / 0.86 : el.xy / 0.86;
        float r = length(uv), ang = atan(uv.y, uv.x);
        vec3 iris = diffuseColor.rgb;
        float fib = eyeNoise(vec2(ang * 7.0, r * 2.5)) * 0.6 + eyeNoise(vec2(ang * 23.0, r * 6.0)) * 0.4;
        iris *= mix(0.62, 1.3, fib);                                             // radial fibre streaks
        iris = mix(iris * vec3(1.35, 1.1, 0.7), iris, smoothstep(0.32, 0.6, r)); // warm collarette round the pupil
        iris *= mix(1.0, 0.22, smoothstep(0.74, 0.98, r));                       // dark limbal ring
        #if NUM_DIR_LIGHTS > 0
          // The cornea focuses the key light into a bright crescent on the far side of the iris.
          vec3 eL = directionalLights[0].direction, ll = vec3(dot(eL, ex), dot(eL, ey), dot(eL, ez));
          iris *= 1.0 + 1.8 * (1.0 - uNight) * smoothstep(0.1, 0.85, -dot(uv / max(r, 1e-3), normalize(ll.xy + 1e-4)))
                * smoothstep(0.35, 0.8, r) * (1.0 - smoothstep(0.85, 0.98, r)) * clamp(ll.z + 0.4, 0.0, 1.0);
        #endif
        // Pupils dilate at night; felines get a crisp vertical slit.
        float pd = vEyeL.w < 0.0 ? length(vec2(uv.x / mix(0.1, 0.42, uNight), uv.y / 0.88)) : r / mix(0.36, 0.6, uNight);
        float aa = fwidth(pd) * 1.2;
        vec3 ecol = mix(iris, vec3(0.01, 0.008, 0.008), 1.0 - smoothstep(1.0 - aa, 1.0 + aa, pd));
        ecol = mix(ecol, vec3(0.3, 0.24, 0.19), smoothstep(1.0, 1.06, r));       // sliver of sclera
        diffuseColor.rgb = ecol * smoothstep(-0.2, 0.3, el.z);
        // Lid aperture (almond for mammals, round for birds): the eyeball outside it reads as the dark lid margin.
        float ap = abs(vEyeL.w);
        float lidY = ap * sqrt(max(1.0 - el.x * el.x / 0.92, 0.0));
        eyeLid = smoothstep(-0.02, 0.04, abs(el.y) - lidY);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.03, 0.022, 0.018), eyeLid);
      }`);
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'roughnessmap_fragment', 'roughnessFactor = mix(vMat.x, 0.75, eyeLid);');
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'lights_physical_fragment', /* glsl */ `
      material.clearcoat = vMat.y * (1.0 - eyeLid);
      material.clearcoatRoughness = min(max(vMat.z, 0.045) + geometryRoughness, 1.0);`);
    // scene.environmentIntensity overrides material.envMapIntensity, so the eyes' stronger env reflection is applied here.
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'lights_fragment_maps', 'if (vMat.w > 0.5) { clearcoatRadiance *= 1.8; radiance *= 1.8; }');
    // A soft key-light glint keeps eyes alive in any light; it twinkles faintly at night.
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'emissivemap_fragment', /* glsl */ `
      if (vMat.w > 0.5 && eyeLid < 0.5) {
        float glint = smoothstep(0.97, 0.992, dot(reflect(-normalize(vViewPosition), normal), normalize(vec3(-0.35, 0.55, 0.76))));
        totalEmissiveRadiance += vec3(0.9, 0.95, 1.0) * glint * mix(0.45, 0.8 * (0.75 + 0.25 * sin(uTime * 2.3 + vEyeL.x * 40.0)), uNight);
      }`);
  };
  m.customProgramCacheKey = () => 'wps-detail-v3';
  detailMaterial = m;
  return m;
}

// ───────────────────────────── layout ─────────────────────────────

interface LegLayout { pts: V3[]; front: boolean; side: 1 | -1 }
interface Layout {
  yc: number;
  torsoPts: V3[];
  torsoUp: V3;
  torsoR: (u: number) => [number, number];
  hips: V3;
  chest: V3;
  neckPts: V3[];
  neckR: [number, number];
  head: V3;
  headR: V3;
  legs: LegLayout[];
  furLegs: boolean;
  tailBase: V3;
  tailDir: V3;
  wings: { bone: V3; center: V3; radii: V3; tilt: number; side: 1 | -1 }[];
  top: number;
}

function quadLayout(sp: SpeciesDef): Layout {
  const { length: L, girth: G, legs: H, neck: NL, neckAngle } = sp.body;
  const rise = sp.body.rise ?? 0.02;
  const S = sp.head.size;
  const yc = H + G * 0.78;
  const capLen = Math.min(0.42, (G * 0.95) / L);
  const torsoR = (u: number): [number, number] => {
    const swell = lerp(0.93, 1.06, smooth(u, 0.3, 0.85)) * (1 - 0.07 * Math.exp(-(((u - 0.5) / 0.14) ** 2)));
    const k = cap(u, capLen, true, true) * swell;
    return [G * 0.93 * k, G * k * (1 + 0.06 * u)];
  };
  const nb = v3(0, yc + rise + G * 0.32, L * 0.36);
  const dir = v3(0, Math.sin(neckAngle), Math.cos(neckAngle));
  const head = nb.clone().addScaledVector(dir, NL + S * 0.3).add(v3(0, S * 0.1, S * 0.15));
  const legs: LegLayout[] = [];
  const hop = sp.gait === 'hop';
  for (const side of [1, -1] as const) {
    const xf = G * 0.5 * side, zf = L * 0.3;
    legs.push({
      front: true, side,
      pts: [v3(xf * 0.7, yc + rise + G * 0.2, zf), v3(xf, yc + rise - G * 0.2, zf), v3(xf, H * 0.6, zf - 0.01),
        v3(xf, H * 0.14, zf + 0.01), v3(xf, sp.body.legThick * 0.85, zf + sp.body.legThick * (hop ? 1.2 : 1.7))],
    });
    const xb = G * 0.52 * side, zb = -L * 0.3;
    const foot = hop ? H * 1.3 : sp.body.legThick * 2.2;
    legs.push({
      front: false, side,
      pts: [v3(xb * 0.7, yc + G * 0.2, zb), v3(xb, yc - G * 0.1, zb), v3(xb, H * 0.68, zb + H * 0.14),
        v3(xb, H * 0.3, zb - H * 0.12), v3(xb, sp.body.legThick * 0.85, zb - H * 0.12 + foot)],
    });
  }
  const tailAngle = { plume: -0.35, thin: 0.25, curl: 0.55, stub: 0.1, flat: -0.12, fan: 0.3 }[sp.tail.kind];
  return {
    yc,
    torsoPts: [v3(0, yc + 0.01, -L / 2), v3(0, yc, -L * 0.27), v3(0, yc + rise * 0.5, 0), v3(0, yc + rise, L * 0.25), v3(0, yc + rise - G * 0.06, L / 2)],
    torsoUp: v3(0, 1, 0),
    torsoR,
    hips: v3(0, yc, -L * 0.24),
    chest: v3(0, yc + rise, L * 0.22),
    neckPts: [nb.clone().addScaledVector(dir, -G * 0.45).add(v3(0, -G * 0.1, 0)), nb, nb.clone().addScaledVector(dir, NL * 0.5), head.clone()],
    neckR: [Math.min(G * 0.66, S * 1.05), S * 0.62],
    head,
    headR: v3(S * 0.98, S * 0.9, S * 1.0),
    legs,
    furLegs: true,
    tailBase: v3(0, yc + G * 0.35, -L / 2 + G * 0.3),
    tailDir: v3(0, Math.sin(tailAngle), -Math.cos(tailAngle)),
    wings: [],
    top: yc + rise + G,
  };
}

function birdLayout(sp: SpeciesDef): Layout {
  const { length: L, girth: G, legs: H } = sp.body;
  const S = sp.head.size;
  const owl = sp.head.beak === 'owl';
  if (owl) {
    const y0 = H + 0.01;
    const head = v3(0, y0 + L + S * 0.45, 0.02);
    const legs: LegLayout[] = ([1, -1] as const).map((side) => ({
      front: false, side,
      pts: [v3(G * 0.25 * side, y0 + L * 0.25, 0), v3(G * 0.35 * side, y0 + L * 0.08, 0.02), v3(G * 0.35 * side, H * 0.55, 0.04), v3(G * 0.35 * side, 0.02, 0.06), v3(G * 0.35 * side, 0.015, 0.1)],
    }));
    return {
      yc: y0 + L * 0.5,
      torsoPts: [v3(0, y0, -0.02), v3(0, y0 + L * 0.35, 0), v3(0, y0 + L * 0.72, 0.015), v3(0, y0 + L, 0)],
      torsoUp: v3(0, 0, 1),
      torsoR: (u) => {
        const k = cap(u, 0.3, true, true) * lerp(1.04, 0.86, smooth(u, 0.4, 1));
        return [G * k, G * 0.92 * k];
      },
      hips: v3(0, y0 + L * 0.3, 0),
      chest: v3(0, y0 + L * 0.72, 0.01),
      neckPts: [v3(0, y0 + L * 0.7, 0), v3(0, y0 + L * 0.85, 0.01), v3(0, y0 + L * 0.95, 0.015), head.clone()],
      neckR: [G * 0.8, S * 0.8],
      head,
      headR: v3(S * 1.05, S * 0.95, S * 0.88),
      legs,
      furLegs: true,
      tailBase: v3(0, y0 + L * 0.12, -G * 0.6),
      tailDir: v3(0, -0.85, -0.5).normalize(),
      wings: ([1, -1] as const).map((side) => ({
        side, tilt: 0.12,
        bone: v3(G * 0.78 * side, y0 + L * 0.82, 0),
        center: v3(G * 0.86 * side, y0 + L * 0.5, -0.015),
        radii: v3(G * 0.26, L * 0.38, G * 0.7),
      })),
      top: y0 + L + S * 1.3,
    };
  }
  // Duck: boat-shaped horizontal body.
  const yc = H + G * 0.85;
  const nb = v3(0, yc + G * 0.45, L * 0.3);
  const dir = v3(0, Math.sin(sp.body.neckAngle), Math.cos(sp.body.neckAngle));
  const head = nb.clone().addScaledVector(dir, sp.body.neck + S * 0.4).add(v3(0, 0, S * 0.2));
  const legs: LegLayout[] = ([1, -1] as const).map((side) => ({
    front: false, side,
    pts: [v3(G * 0.3 * side, yc - G * 0.3, -L * 0.04), v3(G * 0.4 * side, yc - G * 0.6, -L * 0.04), v3(G * 0.4 * side, H * 0.6, -L * 0.02), v3(G * 0.4 * side, 0.012, 0), v3(G * 0.4 * side, 0.01, G * 0.45)],
  }));
  return {
    yc,
    torsoPts: [v3(0, yc + G * 0.25, -L / 2), v3(0, yc, -L * 0.25), v3(0, yc - G * 0.05, 0.02), v3(0, yc + G * 0.05, L * 0.3), v3(0, yc + G * 0.12, L / 2)],
    torsoUp: v3(0, 1, 0),
    torsoR: (u) => {
      const k = cap(u, 0.32, true, true) * lerp(0.85, 1.04, smooth(u, 0.0, 0.6));
      return [G * k, G * 0.86 * k];
    },
    hips: v3(0, yc, -L * 0.22),
    chest: v3(0, yc, L * 0.2),
    neckPts: [nb.clone().addScaledVector(dir, -G * 0.5), nb, nb.clone().addScaledVector(dir, sp.body.neck * 0.5), head.clone()],
    neckR: [G * 0.7, S * 0.75],
    head,
    headR: v3(S * 0.95, S * 1.0, S * 1.15),
    legs,
    furLegs: false,
    tailBase: v3(0, yc + G * 0.35, -L * 0.42),
    tailDir: v3(0, 0.55, -0.83).normalize(),
    wings: ([1, -1] as const).map((side) => ({
      side, tilt: -0.25,
      bone: v3(G * 0.6 * side, yc + G * 0.45, L * 0.18),
      center: v3(G * 0.72 * side, yc + G * 0.32, -L * 0.06),
      radii: v3(G * 0.3, G * 0.4, L * 0.38),
    })),
    top: yc + G,
  };
}

// ───────────────────────────── builder ─────────────────────────────

export function buildAnimal(sp: SpeciesDef, coatIndex: number, seed: number): AnimalRig {
  const lay = sp.plan === 'bird' ? birdLayout(sp) : quadLayout(sp);
  const S = sp.head.size;
  const G = sp.body.girth;

  const bones: THREE.Bone[] = [];
  const rest = new Map<THREE.Bone, V3>();
  const index = new Map<THREE.Bone, number>();
  const bone = (name: string, parent: THREE.Bone | null, abs: V3) => {
    const b = new THREE.Bone();
    b.name = name;
    const pAbs = parent ? rest.get(parent)! : ZERO;
    b.position.copy(abs).sub(pAbs);
    parent?.add(b);
    rest.set(b, abs.clone());
    b.userData.rest = abs.clone();
    index.set(b, bones.length);
    bones.push(b);
    return b;
  };
  const bi = (b: THREE.Bone) => index.get(b)!;

  const pelvis = bone('pelvis', null, v3(0, 0, 0));
  const hips = bone('hips', pelvis, lay.hips);
  const chest = bone('chest', hips, lay.chest);
  const hipsGirth = bone('hipsGirth', hips, lay.hips);
  const chestGirth = bone('chestGirth', chest, lay.chest);
  const neck0 = bone('neck0', chest, lay.neckPts[1]);
  const neck1 = bone('neck1', neck0, lay.neckPts[2]);
  const head = bone('head', neck1, lay.head);

  const fur = new Geo();
  const det = new Geo();

  // Torso: one lofted tube blended hips -> chest girth bones (chonk scales only these leaves).
  const torsoCenterZ = (lay.torsoPts[0].z + lay.torsoPts[lay.torsoPts.length - 1].z) / 2;
  const torsoHalf = Math.max(Math.abs(lay.torsoPts[lay.torsoPts.length - 1].z - lay.torsoPts[0].z) / 2, 1e-3);
  tube(fur, {
    points: lay.torsoPts,
    bones: lay.torsoPts.map((_, i) => (i < 2 ? bi(hipsGirth) : i > 2 ? bi(chestGirth) : bi(hipsGirth))),
    up: lay.torsoUp, radius: lay.torsoR, rows: 30, cols: 26,
    part: PART.torso, flowSign: -1,
    loc: (p) => v3(p.x / G, (p.y - lay.yc) / G, sp.plan === 'bird' && lay.torsoUp.z > 0 ? (p.y - lay.yc) / (sp.body.length / 2) : (p.z - torsoCenterZ) / torsoHalf),
  });

  // Neck.
  tube(fur, {
    points: lay.neckPts,
    bones: [bi(chest), bi(neck0), bi(neck1), bi(head)],
    up: v3(0, 0, -1), rows: 12, cols: 18,
    radius: (u) => { const r = lerp(lay.neckR[0], lay.neckR[1], smooth(u, 0, 1)); return [r, r * 0.95]; },
    part: PART.neck, flowSign: -1, lenMul: () => (sp.id === 'alpaca' ? 1.25 : 1.05),
  });

  // Head (+ facial disc for the owl, cheek fluff, muzzle).
  const headLoc = (p: V3) => p.clone().sub(lay.head).divideScalar(S);
  const owl = sp.head.beak === 'owl';
  ellipsoid(fur, {
    center: lay.head, radii: lay.headR, bone: bi(head), rows: 22, cols: 26,
    // Face hair radiates back from the muzzle; a constant backward flow would stand straight up on the face front.
    part: PART.head, lenMul: owl ? 0.9 : 0.38, flow: (d) => v3(d.x * 1.5, d.y * 1.5 - 0.3, -1),
    loc: headLoc,
    deform: (d, local) => {
      if (owl && d.z > 0) local.z *= 1 - 0.3 * d.z;
      if (!owl) local.y *= d.y > 0 ? 0.96 : 1.0;
      local.x *= 1 + 0.08 * Math.max(0, -d.y) * Math.abs(d.x);
    },
  });
  const cheeks = sp.head.cheeks ?? 0;
  if (cheeks > 0) {
    for (const side of [1, -1]) {
      ellipsoid(fur, {
        center: lay.head.clone().add(v3(side * S * 0.52, -S * 0.28, S * 0.12)),
        radii: v3(S * 0.42, S * 0.33, S * 0.42).multiplyScalar(0.75 + cheeks * 0.25), bone: bi(head), rows: 10, cols: 12,
        part: PART.cheek, lenMul: 1 + cheeks * 0.45, flow: v3(side * 0.8, -0.6, -0.5), loc: headLoc,
      });
    }
  }
  let noseTip = lay.head.clone().add(v3(0, -S * 0.12, lay.headR.z * 0.95));
  if (sp.head.snout > 0.001) {
    const sw = sp.head.snoutWidth ?? 0.8;
    const m0 = lay.head.clone().add(v3(0, -S * 0.2, S * 0.35));
    const m1 = lay.head.clone().add(v3(0, -S * 0.24, S * 0.8 + sp.head.snout * 0.5));
    const m2 = lay.head.clone().add(v3(0, -S * 0.28, S * 0.82 + sp.head.snout));
    const r0 = S * 0.5 * sw, r1 = S * 0.36 * sw;
    tube(fur, {
      points: [m0, m1, m2], bones: [bi(head), bi(head), bi(head)], up: v3(0, 1, 0), rows: 12, cols: 18,
      radius: (u) => { const r = lerp(r0, r1, u) * cap(u, 0.32, false, true); return [r, r * 0.82]; },
      part: PART.muzzle, lenMul: () => 0.28, flowSign: -1, loc: headLoc,
    });
    noseTip = m2.clone().add(v3(0, r1 * 0.35, -r1 * 0.12));
  }

  // Ears.
  const ears: THREE.Bone[][] = [];
  const ek = sp.head.ears;
  if (ek !== 'none') {
    const E = sp.head.earSize;
    for (const side of [1, -1] as const) {
      const lateral = ek === 'tall' && sp.head.lateralEyes;
      const baseDir = (ek === 'lop' ? v3(0.62 * side, 0.72, -0.1) : lateral ? v3(0.72 * side, 0.6, -0.2) : v3(0.5 * side, 0.82, -0.08)).normalize();
      const base = lay.head.clone().add(baseDir.clone().multiply(lay.headR).multiplyScalar(0.88));
      let pts: V3[];
      let radius: (u: number) => [number, number];
      if (ek === 'lop') {
        pts = [base.clone().addScaledVector(baseDir, -E * 0.15), base, base.clone().add(v3(side * E * 0.28, E * 0.06, -E * 0.05)),
          base.clone().add(v3(side * E * 0.42, -E * 0.45, 0)), base.clone().add(v3(side * E * 0.45, -E * 1.05, E * 0.08))];
        radius = (u) => { const k = cap(u, 0.18, false, true) * lerp(0.7, 1, smooth(u, 0, 0.5)); return [E * 0.32 * k, E * 0.1 * k]; };
      } else {
        const len = { pointed: 1.25, round: 0.85, tall: 1.55, tiny: 0.7 }[ek] * E;
        const tipDir = lateral ? v3(side * 1, 0.25, -0.25).normalize()
          : v3(side * (ek === 'round' ? 0.42 : 0.3), 1, ek === 'tall' ? -0.1 : -0.02).normalize();
        pts = [base.clone().addScaledVector(tipDir, -E * 0.25), base, base.clone().addScaledVector(tipDir, len * 0.5), base.clone().addScaledVector(tipDir, len)];
        const w = { pointed: 0.55, round: 0.62, tall: 0.42, tiny: 0.6 }[ek] * E;
        radius = (u) => {
          const shape = ek === 'pointed' ? Math.pow(1 - smooth(u, 0.15, 1), 0.8) + 0.04
            : ek === 'tall' ? Math.sin(Math.PI * Math.min(1, 0.18 + u * 0.85)) : 1;
          const k = cap(u, ek === 'pointed' ? 0.12 : 0.42, false, true) * shape;
          return [w * k, w * 0.32 * k];
        };
      }
      const e0 = bone(`ear0_${side}`, head, pts[1]);
      const e1 = bone(`ear1_${side}`, e0, pts[2]);
      ears.push([e0, e1]);
      tube(fur, {
        points: pts, bones: pts.map((_, i) => (i < 2 ? bi(e0) : bi(e1))), up: v3(0, 0, 1), rows: 12, cols: 14,
        radius, part: PART.ear, lenMul: () => 0.5, side, flowSign: 1,
      });
    }
  }

  // Eyes, catchlights, happy-squint lids (lid bones rest at scale 0).
  const eyes: THREE.Bone[] = [];
  const lids: THREE.Bone[] = [];
  const eyeR = S * 0.16 * (sp.head.eyeSize ?? 1);
  const iris = new THREE.Color(sp.head.eyeColor);
  const lidC = new THREE.Color('#2a1c16');
  for (const side of [1, -1] as const) {
    const ed = (owl ? v3(0.36 * side, 0.14, 0.92) : sp.head.lateralEyes ? v3(0.74 * side, 0.26, 0.62) : v3(0.44 * side, 0.22, 0.87)).normalize();
    const surf = lay.head.clone().add(ed.clone().multiply(lay.headR).multiplyScalar(owl ? 0.82 : 1));
    const nrm = ed.clone().divide(lay.headR).normalize();
    const center = surf.clone().addScaledVector(nrm, -eyeR * (sp.plan === 'bird' ? 0.35 : 0.45));
    const eb = bone(`eye_${side}`, head, center);
    const lb = bone(`lid_${side}`, head, center.clone().addScaledVector(nrm, eyeR * 0.72));
    eyes.push(eb); lids.push(lb);
    const q = new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), nrm);
    ellipsoid(det, {
      center, radii: v3(eyeR, eyeR, eyeR), rotation: q, bone: bi(eb), rows: 14, cols: 18, color: iris, mat: MAT.eye,
      eye: { x: v3(1, 0, 0).applyQuaternion(q), z: nrm.clone(), slit: (sp.head.slitPupil ? -1 : 1) * (owl ? 0.86 : sp.plan === 'bird' ? 0.95 : sp.head.slitPupil ? 0.64 : 0.72) },
    });
    // ^_^ arc: a half torus facing outward along the eye normal.
    const arc = new THREE.TorusGeometry(eyeR * 0.78, eyeR * 0.17, 6, 14, Math.PI);
    arc.applyQuaternion(q);
    arc.translate(center.x + nrm.x * eyeR * 0.72, center.y + nrm.y * eyeR * 0.72 - eyeR * 0.3, center.z + nrm.z * eyeR * 0.72);
    appendGeometry(det, arc, bi(lb), lidC, MAT.matte);
    arc.dispose();
  }

  // Nose / beak + mouth.
  const noseC = new THREE.Color(sp.head.nose);
  if (sp.head.beak === 'duck') {
    const b0 = lay.head.clone().add(v3(0, -S * 0.1, S * 0.7));
    tube(det, {
      points: [b0, b0.clone().add(v3(0, -S * 0.08, S * 0.55)), b0.clone().add(v3(0, -S * 0.14, S * 1.0))],
      bones: [bi(head), bi(head), bi(head)], up: v3(0, 1, 0), rows: 8, cols: 14,
      radius: (u) => { const k = cap(u, 0.25, false, true); return [S * lerp(0.36, 0.3, u) * k, S * lerp(0.22, 0.09, u) * k]; },
      color: (u) => (u > 0.86 ? new THREE.Color('#f2e3c2') : noseC), mat: MAT.beak,
    });
  } else if (owl) {
    // Sturdier hooked raptor beak: broad cere at the root, arched culmen, tip curling back under.
    const b0 = lay.head.clone().add(v3(0, -S * 0.06, S * 0.6));
    tube(det, {
      points: [b0, b0.clone().add(v3(0, -S * 0.08, S * 0.2)), b0.clone().add(v3(0, -S * 0.26, S * 0.27)), b0.clone().add(v3(0, -S * 0.4, S * 0.17))],
      bones: [bi(head), bi(head), bi(head), bi(head)], up: v3(0, 0, 1), rows: 12, cols: 12,
      radius: (u) => { const r = S * 0.17 * (1 - u * 0.8) * cap(u, 0.12, false, true); return [r * 1.05, r * 0.85]; },
      color: (u) => noseC.clone().multiplyScalar(lerp(1, 0.78, u)), mat: MAT.beak,
    });
  } else {
    const nr = S * 0.14 * (sp.head.snoutWidth ?? 0.8);
    ellipsoid(det, { center: noseTip, radii: v3(nr, nr * 0.62, nr * 0.55), bone: bi(head), rows: 8, cols: 12, color: noseC, mat: MAT.nose });
    const mouthC = new THREE.Color('#1c1412');
    for (const side of [1, -1]) {
      // A thin, shallow lip line set back under the nose (a round "w" reads as a cartoon smile).
      const m = new THREE.TorusGeometry(nr * 0.7, nr * 0.05, 4, 10, Math.PI);
      m.rotateZ(Math.PI);
      m.scale(1, 0.45, 1);
      m.translate(noseTip.x + side * nr * 0.66, noseTip.y - nr * 1.25, noseTip.z - nr * 0.4);
      appendGeometry(det, m, bi(head), mouthC, MAT.matte);
      m.dispose();
    }
  }

  // Goat horns.
  if (sp.head.horns) {
    for (const side of [1, -1]) {
      const h0 = lay.head.clone().add(v3(side * S * 0.32, S * 0.72, S * 0.18));
      tube(det, {
        points: [h0.clone().add(v3(0, -S * 0.15, 0)), h0, h0.clone().add(v3(side * S * 0.1, S * 0.5, -S * 0.35)), h0.clone().add(v3(side * S * 0.2, S * 0.62, -S * 0.95))],
        bones: [bi(head), bi(head), bi(head), bi(head)], up: v3(1, 0, 0), rows: 14, cols: 10,
        radius: (u) => { const r = S * 0.15 * (1 - u * 0.82) * cap(u, 0.08, false, true); return [r, r * 0.85]; },
        color: (u) => new THREE.Color('#8f806c').lerp(new THREE.Color('#4a3e32'), u * 0.8).multiplyScalar(0.85 + 0.15 * Math.sin(u * 40)), mat: MAT.keratin,
      });
    }
  }

  // Wings (birds).
  const wings: THREE.Bone[] = [];
  for (const w of lay.wings) {
    const wb = bone(`wing_${w.side}`, chest, w.bone);
    wings.push(wb);
    ellipsoid(fur, {
      center: w.center, radii: w.radii, bone: bi(wb), rows: 12, cols: 16,
      rotation: new THREE.Quaternion().setFromEuler(new THREE.Euler(w.tilt, 0, 0)),
      part: PART.wing, lenMul: 0.75, flow: v3(0, -0.6, -1),
      loc: (p) => p.clone().sub(w.center),
    });
  }

  // Legs.
  const legs: LegRig[] = [];
  const LT = sp.body.legThick;
  for (const l of lay.legs) {
    const up = bone(`leg_${l.front ? 'f' : 'b'}_${l.side}_0`, l.front ? chest : hips, l.pts[1]);
    const lo = bone(`leg_${l.front ? 'f' : 'b'}_${l.side}_1`, up, l.pts[2]);
    const ft = bone(`leg_${l.front ? 'f' : 'b'}_${l.side}_2`, lo, l.pts[3]);
    legs.push({ upper: up, lower: lo, foot: ft, front: l.front, side: l.side, baseX: l.pts[1].x });
    const chain = [bi(up), bi(up), bi(lo), bi(ft), bi(ft)];
    const bird = sp.plan === 'bird';
    if (lay.furLegs) {
      tube(fur, {
        points: l.pts, bones: chain, up: v3(0, 0, 1), rows: 18, cols: 14, part: PART.leg, side: l.side, flowSign: 1,
        radius: (u) => {
          const thigh = lerp(bird ? 1.6 : 1.55, 1, smooth(u, 0.1, 0.45));
          const paw = 1 + 0.2 * smooth(u, 0.75, 0.92);
          const r = LT * thigh * lerp(1, 0.82, smooth(u, 0.45, 0.75)) * paw * cap(u, 0.1, false, true);
          return [r, r * 0.95];
        },
        lenMul: (u) => lerp(1, sp.hooves ? 0.45 : 0.65, smooth(u, 0.25, 0.6)),
      });
    }
    if (sp.hooves) {
      const hc = new THREE.Color(sp.hooves);
      const toe = l.pts[4];
      ellipsoid(det, { center: toe.clone().add(v3(0, -LT * 0.35, 0)), radii: v3(LT * 0.95, LT * 0.6, LT * 1.05), bone: bi(ft), rows: 8, cols: 12, color: hc, mat: MAT.keratin });
    }
    if (sp.feet) {
      const fc = new THREE.Color(sp.feet);
      if (!lay.furLegs) {
        tube(det, { points: l.pts.slice(1, 4), bones: [bi(up), bi(lo), bi(ft)], up: v3(0, 0, 1), rows: 8, cols: 8, radius: () => [LT * 0.35, LT * 0.35], color: () => fc, mat: MAT.scales });
      }
      const fb = l.pts[3];
      for (const a of owl ? [-0.5, 0, 0.5, Math.PI] : [-0.45, 0, 0.45]) {
        const d = v3(Math.sin(a), 0, Math.cos(a));
        tube(det, {
          points: [fb.clone().add(v3(0, 0.012, 0)), fb.clone().addScaledVector(d, LT * 1.2).add(v3(0, 0.008, 0)), fb.clone().addScaledVector(d, LT * (owl ? 1.9 : 2.2)).add(v3(0, 0.004, 0))],
          bones: [bi(ft), bi(ft), bi(ft)], up: v3(0, 1, 0), rows: 5, cols: 6,
          radius: (u) => (owl ? [LT * 0.22 * (1 - u * 0.7), LT * 0.22 * (1 - u * 0.7)] : [LT * 0.42 * (0.6 + u * 0.4), LT * 0.06]),
          color: () => fc, mat: MAT.scales,
        });
      }
    }
  }

  // Tail.
  const tail: THREE.Bone[] = [];
  const TK = sp.tail.kind;
  const tn = TK === 'stub' ? 2 : TK === 'fan' ? 2 : 6;
  const TL = sp.tail.length, TT = sp.tail.thick;
  for (let i = 0; i < tn; i++) tail.push(bone(`tail${i}`, i === 0 ? hips : tail[i - 1], lay.tailBase.clone().addScaledVector(lay.tailDir, (TL * i) / tn)));
  const tailPts = [lay.tailBase.clone().addScaledVector(lay.tailDir, -TT * 0.9), ...tail.map((b) => rest.get(b)!.clone()), lay.tailBase.clone().addScaledVector(lay.tailDir, TL)];
  const tailBones = [bi(tail[0]), ...tail.map(bi), bi(tail[tn - 1])];
  const tailR = (u: number): [number, number] => {
    switch (TK) {
      case 'plume': { const r = TT * (0.5 + 0.62 * Math.sin(Math.PI * Math.min(u * 1.1, 1))) * cap(u, 0.22, false, true); return [r, r]; }
      case 'curl': { const r = TT * lerp(0.9, 0.7, u) * cap(u, 0.2, false, true); return [r, r]; }
      case 'stub': { const r = TT * Math.sin(Math.PI * (0.15 + 0.85 * u)) * cap(u, 0.3, false, true); return [r, r]; }
      case 'flat': { const k = (1 - u * 0.82) * cap(u, 0.12, false, true); return [TT * 1.25 * k, TT * 0.6 * k]; }
      case 'fan': { const k = cap(u, 0.25, false, true); return [TT * (0.7 + 0.9 * u) * k, TT * 0.25 * k]; }
      default: { const r = TT * (1 - u * 0.45) * cap(u, 0.08, false, true); return [r, r]; }
    }
  };
  tube(fur, {
    points: tailPts, bones: tailBones, up: v3(0, 1, 0), rows: TK === 'stub' ? 8 : 22, cols: 14,
    radius: tailR, part: PART.tail, flowSign: 1,
    lenMul: () => ({ plume: 1.7, curl: 1.5, stub: 1.3, flat: 0.6, fan: 0.8, thin: 1.0 }[TK]),
  });

  // ── meshes ──
  // Birds wear plumage shaded on the single base shell instead of mammal hair shells.
  const furSkin = new FurSkin(sp.fur, sp.coats[coatIndex] ?? sp.coats[0], seed, sp.plan !== 'bird' ? 0 : owl ? 0.85 : 0.55);
  const furGeo = fur.attributes(new THREE.InstancedBufferGeometry(), true) as THREE.InstancedBufferGeometry;
  furGeo.instanceCount = furSkin.uniforms.uShellCount.value;
  const detGeo = det.attributes(new THREE.BufferGeometry(), false);

  const root = new THREE.Group();
  root.add(pelvis);
  const furMesh = new THREE.SkinnedMesh(furGeo, furSkin.material);
  const finMesh = new THREE.SkinnedMesh(fur.fins(), furSkin.finMaterial);
  finMesh.visible = false;
  const detMesh = new THREE.SkinnedMesh(detGeo, getDetailMaterial());
  root.add(furMesh, finMesh, detMesh);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  furMesh.bind(skeleton);
  finMesh.bind(skeleton);
  detMesh.bind(skeleton);
  const height = lay.top + (sp.plan === 'bird' ? 0 : S * 0.2);
  const radius = Math.max(sp.body.length * 0.75, height * 0.75, lay.head.length() * 1.1) + 0.2;
  for (const m of [furMesh, finMesh, detMesh]) {
    m.receiveShadow = true;
    m.boundingSphere = new THREE.Sphere(v3(0, height * 0.5, 0), radius);
  }
  furMesh.castShadow = true;
  detMesh.castShadow = false; // fur hull already casts the full silhouette; skips 18 extra skinned shadow draws
  // Shadows come from the opaque skin shell only: shells 1..N-1 add strands, not silhouette, so the shadow
  // pass draws 1 instance instead of 4/20 and the depth material skips the alpha-to-coverage clone per animal.
  furMesh.customDepthMaterial = furDepthMaterial;
  furMesh.onBeforeShadow = () => { furGeo.instanceCount = 1; };
  furMesh.onAfterShadow = () => { furGeo.instanceCount = furSkin.uniforms.uShellCount.value; };

  // ── collision hulls (bone-local ellipsoids; padded by fur at query time) ──
  const hulls: Hull[] = [];
  const hull = (b: THREE.Bone, centerAbs: V3, radii: V3, kind: HullKind) =>
    hulls.push({ bone: b, center: centerAbs.clone().sub(rest.get(b)!), radii, kind });
  const L = sp.body.length;
  if (sp.plan === 'bird' && owl) {
    hull(hipsGirth, lay.hips, v3(G, sp.body.length * 0.32, G * 0.92), 'body');
    hull(chestGirth, lay.chest, v3(G * 0.92, sp.body.length * 0.3, G * 0.86), 'body');
  } else {
    hull(hipsGirth, v3(0, lay.yc, lay.hips.z - L * 0.02), v3(G * 0.93, G * 0.98, L * 0.3), 'body');
    hull(chestGirth, v3(0, lay.chest.y, lay.chest.z), v3(G * 0.93, G * 1.02, L * 0.3), 'body');
  }
  const nm = lay.neckPts[1].clone().lerp(lay.neckPts[2], 0.5);
  hull(neck0, nm, v3(lay.neckR[0], lay.neckR[0], lay.neckR[0]).multiplyScalar(0.9), 'neck');
  hull(head, lay.head.clone().add(v3(0, -S * 0.05, sp.head.snout * 0.3)), lay.headR.clone().add(v3(0, 0, sp.head.snout * 0.45)), 'head');
  for (let i = 0; i < tn; i++) {
    const a = rest.get(tail[i])!, b = i + 1 < tn ? rest.get(tail[i + 1])! : lay.tailBase.clone().addScaledVector(lay.tailDir, TL);
    const r = Math.max(tailR((i + 1.5) / (tn + 1))[0], TT * 0.5);
    hull(tail[i], a.clone().lerp(b, 0.5), v3(r, r, a.distanceTo(b) * 0.6 + r * 0.5), 'tail');
  }

  return {
    species: sp, root, pelvis, hips, chest, hipsGirth, chestGirth, neck: [neck0, neck1], head, ears, eyes, lids, tail, wings, legs,
    fur: furMesh, fins: finMesh, details: detMesh, furSkin, hulls,
    dims: { length: L, height, legs: sp.body.legs, radius, headHeight: lay.head.y + S, headForward: lay.head.z },
  };
}

/** Append a regular (indexed or not) geometry rigidly to one bone with a flat colour. */
function appendGeometry(geo: Geo, g: THREE.BufferGeometry, boneIndex: number, color: THREE.Color, mat: MatProps) {
  const base = geo.count;
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    geo.vert({ p: v3(p.getX(i), p.getY(i), p.getZ(i)), core: ZERO, b0: boneIndex, b1: boneIndex, w1: 0, color, mat }, v3(n.getX(i), n.getY(i), n.getZ(i)));
  }
  const idx = g.getIndex();
  if (idx) for (let i = 0; i < idx.count; i++) geo.idx.push(base + idx.getX(i));
  else for (let i = 0; i < p.count; i++) geo.idx.push(base + i);
}

// ───────────────────────────── hull ray casting ─────────────────────────────

export interface HullHit { point: THREE.Vector3; normal: THREE.Vector3; distance: number; hull: Hull }

const _inv = new THREE.Matrix4();
const _ro = new THREE.Vector3();
const _rd = new THREE.Vector3();
const _nm = new THREE.Matrix3();

/** Closest ray hit against the rig's analytic ellipsoid hull (smooth normals, no triangle jitter). */
export function raycastHulls(rig: AnimalRig, ray: THREE.Ray, pad: number): HullHit | null {
  let best: HullHit | null = null;
  for (const h of rig.hulls) {
    _inv.copy(h.bone.matrixWorld).invert();
    _ro.copy(ray.origin).applyMatrix4(_inv).sub(h.center);
    _rd.copy(ray.direction).transformDirection(_inv);
    // Distances in bone-local units differ from world units only by uniform-ish scale; compare in world later.
    const rx = h.radii.x + pad, ry = h.radii.y + pad, rz = h.radii.z + pad;
    const ox = _ro.x / rx, oy = _ro.y / ry, oz = _ro.z / rz;
    const dx = _rd.x / rx, dy = _rd.y / ry, dz = _rd.z / rz;
    const a = dx * dx + dy * dy + dz * dz;
    const b = 2 * (ox * dx + oy * dy + oz * dz);
    const c = ox * ox + oy * oy + oz * oz - 1;
    const disc = b * b - 4 * a * c;
    if (disc < 0) continue;
    const t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t < 0) continue;
    const local = new THREE.Vector3(_ro.x + _rd.x * t, _ro.y + _rd.y * t, _ro.z + _rd.z * t);
    const normal = new THREE.Vector3(local.x / (rx * rx), local.y / (ry * ry), local.z / (rz * rz));
    local.add(h.center);
    const point = local.applyMatrix4(h.bone.matrixWorld);
    normal.applyMatrix3(_nm.getNormalMatrix(h.bone.matrixWorld)).normalize();
    const distance = point.distanceTo(ray.origin);
    if (!best || distance < best.distance) best = { point, normal, distance, hull: h };
  }
  return best;
}

const _m = new THREE.Matrix4();
/** World point -> rest (bind) space of the animal, through the bone that owns it. */
export function worldToRest(bone: THREE.Bone, world: THREE.Vector3, out = new THREE.Vector3()) {
  return out.copy(world).applyMatrix4(_m.copy(bone.matrixWorld).invert()).add(bone.userData.rest as THREE.Vector3);
}
/** World direction -> rest-space direction (normalized). */
export function worldDirToRest(bone: THREE.Bone, dir: THREE.Vector3, out = new THREE.Vector3()) {
  return out.copy(dir).transformDirection(_m.copy(bone.matrixWorld).invert());
}

/** One instanced draw for every animal's soft contact shadow; per-instance opacity in `aOpacity`. */
export function createContactShadows(count: number) {
  const g = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  g.setAttribute('aOpacity', new THREE.InstancedBufferAttribute(new Float32Array(count), 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
      attribute float aOpacity; varying vec2 vUv; varying float vO;
      void main() { vUv = uv; vO = aOpacity; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vO;
      void main() { float a = 1.0 - smoothstep(0.0, 1.0, length(vUv - 0.5) * 2.0); gl_FragColor = vec4(0.0, 0.0, 0.0, a * a * vO); }`,
  });
  const mesh = new THREE.InstancedMesh(g, m, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

export function disposeRig(rig: AnimalRig) {
  rig.fur.geometry.dispose();
  rig.fins.geometry.dispose();
  rig.details.geometry.dispose();
  rig.furSkin.dispose();
  rig.fur.skeleton.dispose();
}
