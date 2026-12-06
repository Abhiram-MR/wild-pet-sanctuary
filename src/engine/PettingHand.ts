import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { furShared, injectChunk } from './FurShader';

/**
 * Sculpted articulated hand + rolled linen cuff that spring-tracks the coat surface.
 * Hand space: palm faces -Y, fingers point +Z, thumb on +X, contact point at the origin.
 */

export interface HandContact {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  /** 0..1, 1 = pressed (mouse down / touch / keyboard). */
  pressure: number;
}

interface Finger { joints: THREE.Bone[]; spread: number }

export class PettingHand {
  readonly group = new THREE.Group();
  readonly velocity = new THREE.Vector3();
  /** Smoothed 0..1 stroke speed * pressure. */
  intensity = 0;
  contact = false;

  private hand = new THREE.Bone();
  private fingers: Finger[] = [];
  private thumb: THREE.Bone[] = [];
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private target = new THREE.Vector3();
  private prev = new THREE.Vector3();
  private forward = new THREE.Vector3(0, 0, 1);
  private normal = new THREE.Vector3(0, 1, 0);
  private press = 0;
  private visible = 0;
  private scale = 0.3;
  private sparks: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private sparkLife: Float32Array;
  private sparkVel: Float32Array;
  private sparkCursor = 0;
  private sparkAcc = 0;
  private materials: THREE.Material[] = [];
  private geometries: THREE.BufferGeometry[] = [];

  constructor(scene: THREE.Scene) {
    const skin = skinMaterial();
    const weave = linenWeave();
    const linen = new THREE.MeshStandardMaterial({ color: '#efe4cf', roughness: 0.95, map: weave, bumpMap: weave, bumpScale: 0.02 });
    this.materials.push(skin, linen);
    // Every skin part is rigid to one joint; they merge into ONE skinned mesh (was 23 meshes = 46 draws with shadows).
    const parts: { g: THREE.BufferGeometry; bone: THREE.Bone; nail: boolean; warm: (p: THREE.Vector3) => number }[] = [];
    const part = (g: THREE.BufferGeometry, bone: THREE.Bone, warm: (p: THREE.Vector3) => number = () => 0, nail = false) => parts.push({ g, bone, nail, warm });

    // Palm: a softly tapered, slightly cupped pad; the underside is rosier.
    const palm = new THREE.SphereGeometry(1, 28, 18);
    const pp = palm.getAttribute('position');
    for (let i = 0; i < pp.count; i++) {
      let x = pp.getX(i), y = pp.getY(i), z = pp.getZ(i);
      const taper = 1 - 0.12 * z;
      x *= 0.43 * taper; z *= 0.47; y *= 0.15;
      if (y < 0) y *= 0.7 - 0.25 * (1 - Math.abs(x) / 0.43);
      pp.setXYZ(i, x, y + 0.13, z);
    }
    palm.computeVertexNormals();
    part(palm, this.hand, (p) => THREE.MathUtils.smoothstep(0.13 - p.y, 0, 0.08) * 0.8);

    // Wrist + rolled linen cuff + sleeve (uvs kept so the weave shows).
    part(new THREE.CapsuleGeometry(0.2, 0.45, 6, 16).rotateX(Math.PI / 2).scale(1.12, 0.78, 1).translate(0, 0.16, -0.62), this.hand);
    const cuff = new THREE.TorusGeometry(0.235, 0.065, 12, 28).translate(0, 0.17, -0.84);
    const sleeve = new THREE.CylinderGeometry(0.25, 0.28, 0.7, 24, 1, true).rotateX(Math.PI / 2).translate(0, 0.17, -1.2);
    const cloth = mergeGeometries([cuff.toNonIndexed(), sleeve.toNonIndexed()])!;
    cuff.dispose(); sleeve.dispose();
    const linenMesh = new THREE.Mesh(cloth, linen);
    this.geometries.push(cloth);

    // Fingers: index..pinky (thumb side = +X), 3 phalanges each with joint pivots; tips warm toward the pad.
    const specs = [
      { x: 0.29, len: 0.6, r: 0.082, spread: 0.09 },
      { x: 0.1, len: 0.66, r: 0.085, spread: 0.02 },
      { x: -0.1, len: 0.62, r: 0.08, spread: -0.04 },
      { x: -0.28, len: 0.48, r: 0.072, spread: -0.11 },
    ];
    for (const f of specs) {
      const joints: THREE.Bone[] = [];
      let parent: THREE.Object3D = this.hand;
      const segs = [0.45, 0.31, 0.24];
      segs.forEach((k, i) => {
        const j = new THREE.Bone();
        if (i === 0) j.position.set(f.x, 0.13, 0.4);
        else j.position.set(0, 0, f.len * segs[i - 1]);
        const L = f.len * k, r = f.r * (1 - i * 0.1);
        const seg = new THREE.CapsuleGeometry(r, Math.max(L - r, 0.01), 5, 12).rotateX(Math.PI / 2).scale(1, 0.85, 1).translate(0, 0, L / 2);
        taper(seg, L, i === 2 ? 0.2 : 0.1);
        // Knuckle creases flush at the joint ends; the fingertip pad warms up.
        part(seg, j, (p) => (i === 2 ? THREE.MathUtils.smoothstep(p.z / L, 0.3, 1) : 0) - 0.45 * crease(p.z / L));
        if (i === 2) part(new THREE.SphereGeometry(r * 0.72, 12, 8).scale(1, 0.35, 1.2).translate(0, r * 0.62, L * 0.62), j, () => 0, true);
        parent.add(j);
        joints.push(j);
        parent = j;
      });
      this.fingers.push({ joints, spread: f.spread });
    }
    // Thumb: metacarpal + two phalanges, angled outward.
    let parent: THREE.Object3D = this.hand;
    [0.3, 0.26, 0.2].forEach((L, i) => {
      const j = new THREE.Bone();
      if (i === 0) { j.position.set(0.36, 0.09, -0.12); j.rotation.set(0.25, 0.75, -0.35); }
      else j.position.set(0, 0, [0.3, 0.26][i - 1]);
      const r = 0.095 - i * 0.008;
      const seg = new THREE.CapsuleGeometry(r, L - r * 0.5, 5, 12).rotateX(Math.PI / 2).translate(0, 0, L / 2);
      taper(seg, L, i === 2 ? 0.18 : 0.08);
      part(seg, j, (p) => (i === 2 ? THREE.MathUtils.smoothstep(p.z / L, 0.3, 1) : 0) - 0.45 * crease(p.z / L));
      if (i === 2) part(new THREE.SphereGeometry(r * 0.7, 12, 8).scale(1, 0.35, 1.2).translate(0, r * 0.6, L * 0.6), j, () => 0, true);
      parent.add(j);
      this.thumb.push(j);
      parent = j;
    });

    // Bake each part into bind (hand) space with a rigid weight to its joint, plus warmth tint + gloss props.
    this.group.add(this.hand);
    this.group.updateMatrixWorld(true);
    const bones: THREE.Bone[] = [];
    this.hand.traverse((o) => { if (o instanceof THREE.Bone) bones.push(o); });
    const nailTint = new THREE.Color('#f3c9b4'), base = new THREE.Color('#e9b48f');
    nailTint.setRGB(nailTint.r / base.r, nailTint.g / base.g, nailTint.b / base.b);
    // warm > 0 blends toward rosy fingertip/palm tones, warm < 0 toward the redder, darker skin of knuckle creases.
    const rosy = new THREE.Color(1.02, 0.86, 0.82), crimp = new THREE.Color(0.84, 0.66, 0.6), lp = new THREE.Vector3();
    const baked = parts.map(({ g, bone, nail, warm }) => {
      const geo = g.index ? g.toNonIndexed() : g;
      geo.deleteAttribute('uv');
      const n = geo.getAttribute('position').count;
      const col = new Float32Array(n * 3), gloss = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      const bi = bones.indexOf(bone);
      for (let i = 0; i < n; i++) {
        lp.fromBufferAttribute(geo.getAttribute('position'), i);
        const wv = warm(lp);
        const c = nail ? nailTint : new THREE.Color(1, 1, 1).lerp(wv >= 0 ? rosy : crimp, Math.abs(wv));
        col.set([c.r, c.g, c.b], i * 3);
        gloss.set(nail ? [0.3, 0.6, 0.2] : [0.52, 0.3, 0.38], i * 3);
        si[i * 4] = bi; sw[i * 4] = 1;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aGloss', new THREE.BufferAttribute(gloss, 3));
      geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
      geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      geo.applyMatrix4(bone.matrixWorld);
      if (geo !== g) g.dispose();
      return geo;
    });
    const skinGeo = mergeGeometries(baked)!;
    baked.forEach((g) => g.dispose());
    this.geometries.push(skinGeo);
    const skinMesh = new THREE.SkinnedMesh(skinGeo, skin);
    skinMesh.frustumCulled = false;
    this.group.add(skinMesh);
    skinMesh.bind(new THREE.Skeleton(bones));
    this.hand.add(linenMesh);
    for (const o of [skinMesh, linenMesh]) { o.castShadow = true; o.receiveShadow = true; }

    this.group.visible = false;
    scene.add(this.group);

    // Warm golden bliss sparks.
    const N = 60;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(N), 1));
    this.sparkLife = new Float32Array(N);
    this.sparkVel = new Float32Array(N * 3);
    this.sparks = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: new THREE.Color('#ffcf6e') }, uTime: furShared.uTime },
      vertexShader: /* glsl */ `
        attribute float alpha; varying float vA;
        void main() { vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = (6.0 + 12.0 * alpha) * (2.0 / max(-mv.z, 0.1)); }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vA;
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float star = max(smoothstep(0.08, 0.0, abs(p.x)) * smoothstep(0.5, 0.0, abs(p.y)), smoothstep(0.08, 0.0, abs(p.y)) * smoothstep(0.5, 0.0, abs(p.x)));
          float a = max(smoothstep(0.5, 0.0, length(p)) * 0.6, star) * vA;
          gl_FragColor = vec4(uColor * 1.6, a);
        }
      `,
    }));
    this.sparks.frustumCulled = false;
    scene.add(this.sparks);
  }

  /** Scale the hand relative to the animal (real-world-ish, mildly adapted). */
  setAnimalScale(animalLength: number) {
    this.scale = 0.3 * THREE.MathUtils.clamp(Math.sqrt(animalLength / 0.8), 0.8, 1.3);
  }

  show(on: boolean) {
    if (on && !this.group.visible) this.visible = 0;
    this.group.visible = on;
    if (!on) { this.contact = false; this.intensity = 0; }
  }

  /**
   * contact: surface under pointer (null = hover above `rest`).
   * rest: fallback hover point when the pointer is off the animal.
   */
  update(dt: number, contact: HandContact | null, rest: THREE.Vector3, restNormal: THREE.Vector3, bliss: number) {
    if (!this.group.visible) return;
    this.visible = Math.min(1, this.visible + dt * 3);
    const press = contact ? contact.pressure : 0;
    this.press += (press - this.press) * (1 - Math.exp(-dt * 10));
    this.contact = !!contact;

    const n = contact ? contact.normal : restNormal;
    this.normal.lerp(n, 1 - Math.exp(-dt * 10)).normalize();
    const lift = contact ? THREE.MathUtils.lerp(0.06, -0.012, this.press) * this.scale / 0.3 : 0.28;
    this.target.copy(contact ? contact.point : rest).addScaledVector(this.normal, lift);

    // Critically damped spring toward the surface target.
    const k = 220, c = 2 * Math.sqrt(k);
    const ax = (this.target.x - this.pos.x) * k - this.vel.x * c;
    const ay = (this.target.y - this.pos.y) * k - this.vel.y * c;
    const az = (this.target.z - this.pos.z) * k - this.vel.z * c;
    if (this.visible < 0.05) { this.pos.copy(this.target); this.vel.set(0, 0, 0); }
    this.vel.x += ax * dt; this.vel.y += ay * dt; this.vel.z += az * dt;
    this.pos.addScaledVector(this.vel, dt);

    // Stroke velocity on the tangent plane drives orientation, finger splay and fur combing.
    this.velocity.copy(this.pos).sub(this.prev).divideScalar(Math.max(dt, 1e-3));
    this.prev.copy(this.pos);
    const tangential = this.velocity.clone().addScaledVector(this.normal, -this.velocity.dot(this.normal));
    const speed = tangential.length();
    if (speed > 0.05) this.forward.lerp(tangential.normalize(), 1 - Math.exp(-dt * 6));
    this.forward.addScaledVector(this.normal, -this.forward.dot(this.normal));
    if (this.forward.lengthSq() < 1e-6) this.forward.set(0, 0, 1).addScaledVector(this.normal, -this.normal.z);
    this.forward.normalize();
    const want = THREE.MathUtils.clamp(speed / 1.2, 0, 1) * (contact ? 0.35 + 0.65 * this.press : 0);
    this.intensity += (want - this.intensity) * (1 - Math.exp(-dt * 6));

    // Basis: Y = surface normal (back of hand up), Z = stroke direction.
    const x = new THREE.Vector3().crossVectors(this.normal, this.forward).normalize();
    const m = new THREE.Matrix4().makeBasis(x, this.normal, this.forward);
    const q = new THREE.Quaternion().setFromRotationMatrix(m);
    // Slight wrist tilt so fingertips lead the stroke.
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.08 + this.press * 0.06));
    this.group.quaternion.slerp(q, 1 - Math.exp(-dt * 9));
    this.group.position.copy(this.pos);
    this.group.scale.setScalar(this.scale * (0.85 + 0.15 * this.visible));

    // Fingers curl to wrap the coat; splay with stroke speed; idle breathing.
    const t = furShared.uTime.value;
    const curl = 0.08 + this.press * 0.2 + (contact ? 0.06 : 0.12);
    const splay = THREE.MathUtils.clamp(speed * 0.25, 0, 0.18);
    this.fingers.forEach((f, i) => {
      const wobble = Math.sin(t * 1.6 + i * 0.7) * 0.03;
      f.joints[0].rotation.set(curl + wobble, f.spread * (1 + splay * 6), 0);
      f.joints[1].rotation.set(curl * 1.25 + wobble, 0, 0);
      f.joints[2].rotation.set(curl * 0.9, 0, 0);
    });
    this.thumb[1].rotation.set(curl * 0.6, -0.1, 0);
    this.thumb[2].rotation.set(curl * 0.5, 0, 0);

    this.updateSparks(dt, bliss);
  }

  private updateSparks(dt: number, bliss: number) {
    const pos = this.sparks.geometry.getAttribute('position') as THREE.BufferAttribute;
    const alpha = this.sparks.geometry.getAttribute('alpha') as THREE.BufferAttribute;
    const N = this.sparkLife.length;
    if (this.contact && this.intensity > 0.08 && bliss > 0.25) {
      this.sparkAcc += dt * (4 + bliss * 18) * this.intensity * 2;
      while (this.sparkAcc > 1) {
        this.sparkAcc -= 1;
        const i = this.sparkCursor;
        this.sparkCursor = (i + 1) % N;
        this.sparkLife[i] = 1;
        const r = () => (Math.random() - 0.5) * 0.25;
        pos.setXYZ(i, this.pos.x + r(), this.pos.y + 0.05, this.pos.z + r());
        this.sparkVel.set([r() * 0.6, 0.35 + Math.random() * 0.35, r() * 0.6], i * 3);
      }
    }
    for (let i = 0; i < N; i++) {
      if (this.sparkLife[i] <= 0) { alpha.setX(i, 0); continue; }
      this.sparkLife[i] -= dt * 0.8;
      pos.setXYZ(i, pos.getX(i) + this.sparkVel[i * 3] * dt, pos.getY(i) + this.sparkVel[i * 3 + 1] * dt, pos.getZ(i) + this.sparkVel[i * 3 + 2] * dt);
      alpha.setX(i, Math.max(0, Math.sin(this.sparkLife[i] * Math.PI)) * 0.9);
    }
    pos.needsUpdate = true;
    alpha.needsUpdate = true;
  }

  /** Current palm contact point in world space. */
  palmPoint(out: THREE.Vector3) { return out.copy(this.pos); }
  palmRadius() { return this.scale * 0.5; }
  strokeDir(out: THREE.Vector3) { return out.copy(this.forward); }

  dispose() {
    this.group.removeFromParent();
    (this.group.children.find((o) => (o as THREE.SkinnedMesh).isSkinnedMesh) as THREE.SkinnedMesh | undefined)?.skeleton.dispose();
    this.sparks.removeFromParent();
    this.sparks.geometry.dispose();
    this.sparks.material.dispose();
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => { (m as THREE.MeshStandardMaterial).map?.dispose(); m.dispose(); });
  }
}

/** Skin: RGB-wrapped diffuse (red scatters furthest past the terminator), backlit finger glow, lipid clearcoat. */
function skinMaterial() {
  const m = new THREE.MeshPhysicalMaterial({
    // Less saturated, slightly olive-warm base than a peach toy tone; sebum layer = thin rough clearcoat; faint vellus sheen.
    color: '#d7a487', vertexColors: true, roughness: 0.52, sheen: 0.25, sheenColor: new THREE.Color('#e8c4b0'), sheenRoughness: 0.6,
    clearcoat: 0.3, clearcoatRoughness: 0.38,
  });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = injectChunk(shader.vertexShader, 'common', 'attribute vec3 aGloss; varying vec3 vGloss; varying vec3 vSkinP;');
    shader.vertexShader = injectChunk(shader.vertexShader, 'begin_vertex', 'vGloss = aGloss; vSkinP = position;');
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'common', /* glsl */ `
      varying vec3 vGloss; varying vec3 vSkinP;
      float skinHash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
      float skinNoise(vec3 p) {
        vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(skinHash(i), skinHash(i + vec3(1, 0, 0)), f.x), mix(skinHash(i + vec3(0, 1, 0)), skinHash(i + vec3(1, 1, 0)), f.x), f.y),
                   mix(mix(skinHash(i + vec3(0, 0, 1)), skinHash(i + vec3(1, 0, 1)), f.x), mix(skinHash(i + vec3(0, 1, 1)), skinHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }`);
    // Micro relief (pores + fine creases) as a screen-space bump, faded where it would alias; also mottles colour and gloss.
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'color_fragment', /* glsl */ `
      float skinMot = skinNoise(vSkinP * 9.0);
      diffuseColor.rgb *= mix(vec3(0.95, 0.97, 1.0), vec3(1.04, 0.98, 0.96), skinMot);`);
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'roughnessmap_fragment', 'roughnessFactor = vGloss.x + (skinMot - 0.5) * 0.16;');
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'normal_fragment_maps', /* glsl */ `
      {
        float pore = skinNoise(vSkinP * 160.0) * 0.6 + skinNoise(vSkinP * vec3(60.0, 60.0, 260.0)) * 0.4;
        float relief = pore * 0.0009 * (1.0 - smoothstep(0.4, 1.2, length(fwidth(vSkinP * 160.0))));
        vec3 sp = -vViewPosition, sx = dFdx(sp), sy = dFdy(sp), r1 = cross(sy, normal), r2 = cross(normal, sx);
        float det = dot(sx, r1);
        normal = normalize(abs(det) * normal - sign(det) * (dFdx(relief) * r1 + dFdy(relief) * r2));
      }`);
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'lights_physical_fragment',
      'material.clearcoat = vGloss.y; material.clearcoatRoughness = min(max(vGloss.z, 0.045) + geometryRoughness, 1.0);');
    shader.fragmentShader = injectChunk(shader.fragmentShader, 'lights_physical_pars_fragment', /* glsl */ `
      void RE_Direct_Skin(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
        RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
        float ndl = dot(geometryNormal, directLight.direction);
        vec3 w = vec3(0.62, 0.26, 0.13); // red light diffuses furthest under skin: soft, warm terminator
        vec3 wrapped = clamp((ndl + w) / (1.0 + w), 0.0, 1.0) - clamp(ndl, 0.0, 1.0);
        reflectedLight.directDiffuse += directLight.color * wrapped * BRDF_Lambert(material.diffuseColor);
        // Thin fingers glow warm red-orange when the light is behind them.
        float back = pow(clamp(dot(-geometryViewDir, directLight.direction), 0.0, 1.0), 2.0);
        float thin = 1.0 - abs(dot(geometryNormal, geometryViewDir));
        reflectedLight.directDiffuse += directLight.color * vec3(1.0, 0.35, 0.2) * back * (0.25 + 0.75 * thin) * 0.18;
      }
      #undef RE_Direct
      #define RE_Direct RE_Direct_Skin`);
  };
  m.customProgramCacheKey = () => 'wps-hand-skin-v2';
  return m;
}

/** Narrow a +Z capsule toward its tip (fingers taper; capsules read as toy rods). */
function taper(g: THREE.BufferGeometry, L: number, k: number) {
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const s = 1 - k * THREE.MathUtils.clamp(p.getZ(i) / L, 0, 1);
    p.setXY(i, p.getX(i) * s, p.getY(i) * s);
  }
  g.computeVertexNormals();
}

/** 1 at a phalanx's joint ends, 0 mid-segment. */
const crease = (u: number) => Math.max(1 - THREE.MathUtils.smoothstep(u, 0.02, 0.16), THREE.MathUtils.smoothstep(u, 0.86, 1.0)) * 0.6;

function linenWeave() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#efe4cf';
  g.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const v = ((x >> 1) + (y >> 1)) % 2 ? 0.06 : -0.05;
    g.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(90,70,50,${-v})`;
    g.fillRect(x, y, 1, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 2);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
