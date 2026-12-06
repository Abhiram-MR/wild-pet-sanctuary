import * as THREE from 'three';
import type { BiomeId, Gait, PetZone, SpeciesDef } from '../data/species';
import { buildAnimal, disposeRig, type AnimalRig } from './AnimalFactory';
import type { AgentState } from './types';

/** What the agent needs from the world (implemented by WorldBuilder's SanctuaryWorld). */
export interface AgentWorld {
  heightAt(x: number, z: number): number;
  /** Positive where open water is deeper than `depth`. */
  isWater(x: number, z: number, depth?: number): boolean;
  waterLevel: number;
  pondCenter: THREE.Vector2;
  obstacles: { x: number; z: number; r: number }[];
  randomPoint(biome: BiomeId, rand: () => number, allowWater: boolean): THREE.Vector2;
  boundsRadius: number;
}

export interface PetInput {
  zone: PetZone;
  /** 0..1 stroke speed * pressure. */
  intensity: number;
  /** Hand contact in animal (root) space. */
  local: THREE.Vector3;
}

const BIOME_NEIGHBORS: Record<BiomeId, BiomeId[]> = {
  meadow: ['woodland', 'ridge', 'pond'],
  woodland: ['meadow', 'pond'],
  ridge: ['meadow', 'pond'],
  pond: ['meadow', 'woodland', 'ridge'],
};

function legPhase(gait: Gait, front: boolean, side: number) {
  switch (gait) {
    case 'walk': return front ? (side > 0 ? 0.25 : 0.75) : side > 0 ? 0 : 0.5;
    case 'trot': return front === side > 0 ? 0 : 0.5;
    case 'hop':
    case 'bound': return (front ? 0 : 0.5) + (side > 0 ? 0 : 0.06);
    case 'waddle': return side > 0 ? 0 : 0.5;
  }
}

const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt);
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _a = new THREE.Vector3();
const _X = new THREE.Vector3(1, 0, 0);
/** Angle of a bone offset in the leg's sagittal (y, z) plane; rotation.x adds to it. */
const sagAngle = (v: THREE.Vector3) => Math.atan2(v.z, v.y);

export class AnimalAgent {
  readonly rig: AnimalRig;
  readonly pos = new THREE.Vector3();
  state: AgentState = 'roaming';
  yaw = 0;
  speed = 0;
  size = 1;
  chonk = 1;
  fluff = 1;
  bliss = 0;
  hovered = false;
  focused = false;
  focusYaw: number | null = null;
  lookAt: THREE.Vector3 | null = null;
  pet: PetInput | null = null;
  swimming = false;

  private target = new THREE.Vector3();
  private timer = 0;
  private grazeT = 0;
  private gait = 0;
  private blinkT = 2;
  private blinkK = 0;
  private twitchT = 1.5;
  private twitch = [0, 0];
  private seed: number;
  private p = { sit: 0, graze: 0, squint: 0, earBack: 0, earPerk: 0, arch: 0, lean: 0, lookYaw: 0, lookPitch: 0, tailLift: 0, tailStretch: 0, move: 0, wag: 0, swim: 0, headRoll: 0 };

  constructor(
    readonly id: string,
    readonly species: SpeciesDef,
    public coatIndex: number,
    private rand: () => number,
    world: AgentWorld,
  ) {
    this.seed = rand() * 100;
    this.rig = buildAnimal(species, coatIndex, this.seed);
    const start = world.randomPoint(species.biome, rand, false);
    this.pos.set(start.x, world.heightAt(start.x, start.y), start.y);
    this.yaw = rand() * Math.PI * 2;
    this.pickTarget(world);
    this.timer = rand() * 6;
    this.rig.root.position.copy(this.pos);
  }

  get name() { return this.species.petName; }

  setCoat(index: number) {
    const coat = this.species.coats[index];
    if (!coat) return;
    this.coatIndex = index;
    this.rig.furSkin.setCoat(coat);
  }

  setBody(size: number, chonk: number, fluff: number) {
    this.size = size;
    this.chonk = chonk;
    this.fluff = fluff;
    this.rig.root.scale.setScalar(size);
    this.rig.furSkin.setFluff(fluff);
    for (const l of this.rig.legs) l.upper.position.x = l.baseX * (1 + (chonk - 1) * 0.75);
  }

  /** Bounding sphere for hover picking, in world space. */
  pickSphere(out: THREE.Sphere) {
    out.center.copy(this.rig.root.position).y += this.rig.dims.height * 0.5 * this.size;
    out.radius = this.rig.dims.radius * 0.62 * this.size;
    return out;
  }

  /** Screen anchor just above the head. */
  headAnchor(out: THREE.Vector3) {
    return this.rig.head.getWorldPosition(out).add(_w.set(0, this.species.head.size * 1.9 * this.size, 0));
  }

  /** World point for keyboard strokes: origin above the coat at path parameter u (0..1). */
  strokeOrigin(kind: 'back' | 'tail', u: number, out: THREE.Vector3) {
    const r = this.rig;
    if (kind === 'tail') {
      const n = r.tail.length;
      const f = Math.min(u * (n - 0.6), n - 1.001);
      const i = Math.floor(f);
      r.tail[i].getWorldPosition(out);
      r.tail[Math.min(i + 1, n - 1)].getWorldPosition(_v);
      out.lerp(_v, f - i);
    } else {
      const head = (r.head.userData.rest as THREE.Vector3).clone().add(_w.set(0, this.species.head.size * 0.6, -this.species.head.size * 0.2));
      const L = this.species.body.length;
      const rump = new THREE.Vector3(0, r.dims.height, -L * 0.4);
      out.copy(head).lerp(rump, u);
      r.root.localToWorld(out);
    }
    return out.add(_w.set(0, 1.2 * this.size, 0));
  }

  /**
   * Soft elliptical contact shadow under the body: writes its matrix, returns its opacity.
   * Fades out while swimming or mid-hop, deepens a little when resting.
   */
  groundShadow(out: THREE.Matrix4, world: AgentWorld) {
    const sp = this.species, G = sp.body.girth, s = this.size;
    const upright = sp.plan === 'bird' && sp.head.beak === 'owl';
    const sx = G * 2.3 * s * (1 + (this.chonk - 1) * 0.75);
    const sz = (upright ? G * 2.3 : sp.body.length * 1.25 + G) * s;
    const air = Math.max(0, this.rig.pelvis.position.y + this.p.sit * sp.body.legs * 0.85) / Math.max(sp.body.legs * 0.6, 0.05);
    _v.set(this.pos.x, world.heightAt(this.pos.x, this.pos.z) + 0.025, this.pos.z);
    out.compose(_v, this.rig.root.quaternion, _w.set(sx, 1, sz));
    return 0.5 * (1 - this.p.swim) * THREE.MathUtils.clamp(1 - air, 0, 1) * (1 + 0.3 * this.p.sit);
  }

  private pickTarget(world: AgentWorld) {
    const sp = this.species;
    const biome = this.rand() < 0.12 ? BIOME_NEIGHBORS[sp.biome][Math.floor(this.rand() * BIOME_NEIGHBORS[sp.biome].length)] : sp.biome;
    const p = world.randomPoint(biome, this.rand, !!sp.canSwim);
    this.target.set(p.x, 0, p.y);
    this.timer = 10 + this.rand() * 12;
  }

  /** Steer toward the player when called. */
  callTo(point: THREE.Vector3) {
    if (this.focused) return;
    const a = this.rand() * Math.PI * 2;
    this.target.set(point.x + Math.cos(a) * 2.2, 0, point.z + Math.sin(a) * 2.2);
    this.state = 'roaming';
    this.timer = 14;
    this.grazeT = 0;
  }

  /** Walk out of a circle (and never target into it) so the pet-mode camera has a clear view. */
  giveSpace(from: THREE.Vector3, radius: number) {
    if (this.focused) return;
    let dx = this.pos.x - from.x, dz = this.pos.z - from.z;
    const d = Math.hypot(dx, dz);
    const targetInside = Math.hypot(this.target.x - from.x, this.target.z - from.z) < radius;
    if (!targetInside && (d >= radius || this.state === 'roaming')) return;
    if (d < 1e-3) { dx = 1; dz = 0; }
    const k = (radius + 2) / Math.hypot(dx, dz);
    this.target.set(from.x + dx * k, 0, from.z + dz * k);
    this.state = 'roaming';
    this.timer = 12;
    this.grazeT = 0;
  }

  update(dt: number, t: number, world: AgentWorld, others: AnimalAgent[]) {
    const sp = this.species;
    if (this.focused) this.state = 'focused';
    else if (this.hovered && this.state !== 'resting') this.state = 'curious';
    else if (this.state === 'focused' || this.state === 'curious') { this.state = 'roaming'; this.pickTarget(world); }

    let want = 0;
    let heading = this.yaw;
    if (this.state === 'roaming') {
      this.timer -= dt;
      const dx = this.target.x - this.pos.x, dz = this.target.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      if (this.grazeT > 0) this.grazeT -= dt;
      else if (sp.grazes && this.rand() < dt * 0.06) this.grazeT = 2.5 + this.rand() * 3;
      if (dist < 0.7 || this.timer < 0) {
        if (this.rand() < 0.35) { this.state = 'resting'; this.timer = 7 + this.rand() * 12; }
        else this.pickTarget(world);
      }
      want = this.grazeT > 0 ? 0 : sp.speed * Math.min(1, dist / 1.5);
      heading = Math.atan2(dx, dz);
    } else if (this.state === 'resting') {
      this.timer -= dt;
      if (this.timer < 0) { this.state = 'roaming'; this.pickTarget(world); }
    } else if (this.state === 'focused' && this.focusYaw !== null) {
      heading = this.focusYaw;
    }

    if (want > 0) {
      // Steering: seek + separation + obstacle slide + water + bounds.
      let sx = Math.sin(heading), sz = Math.cos(heading);
      const myR = this.rig.dims.radius * 0.5 * this.size;
      for (const o of others) {
        if (o === this) continue;
        const ox = this.pos.x - o.pos.x, oz = this.pos.z - o.pos.z;
        const d = Math.hypot(ox, oz);
        const min = myR + o.rig.dims.radius * 0.5 * o.size + 0.4;
        if (d > 1e-3 && d < min) { const k = (min - d) / min * 2.5; sx += (ox / d) * k; sz += (oz / d) * k; }
      }
      for (const o of world.obstacles) {
        const ox = this.pos.x - o.x, oz = this.pos.z - o.z;
        const d = Math.hypot(ox, oz) - o.r - myR;
        if (d < 1.4) {
          const len = Math.hypot(ox, oz) || 1;
          const k = (1.4 - Math.max(d, 0)) / 1.4 * 2.2;
          sx += (ox / len) * k; sz += (oz / len) * k;
        }
      }
      if (!sp.canSwim) {
        const ax = this.pos.x + Math.sin(this.yaw) * 1.4, az = this.pos.z + Math.cos(this.yaw) * 1.4;
        if (world.isWater(ax, az, 0.05) || world.isWater(this.pos.x, this.pos.z, 0)) {
          const px = this.pos.x - world.pondCenter.x, pz = this.pos.z - world.pondCenter.y;
          const len = Math.hypot(px, pz) || 1;
          sx += (px / len) * 3; sz += (pz / len) * 3;
        }
      }
      const r = Math.hypot(this.pos.x, this.pos.z);
      if (r > world.boundsRadius) { sx -= (this.pos.x / r) * 2; sz -= (this.pos.z / r) * 2; }
      heading = Math.atan2(sx, sz);
    }

    let diff = Math.atan2(Math.sin(heading - this.yaw), Math.cos(heading - this.yaw));
    const turnRate = this.state === 'focused' ? 2.4 : 2.0;
    this.yaw += THREE.MathUtils.clamp(diff, -turnRate * dt, turnRate * dt);
    diff = Math.atan2(Math.sin(heading - this.yaw), Math.cos(heading - this.yaw));
    if (want > 0) want *= Math.max(0.15, Math.cos(diff));
    this.speed += (want - this.speed) * damp(3, dt);
    this.pos.x += Math.sin(this.yaw) * this.speed * dt;
    this.pos.z += Math.cos(this.yaw) * this.speed * dt;
    if (!sp.canSwim && world.isWater(this.pos.x, this.pos.z, 0.02)) {
      // Never wade in: nudge back toward shore.
      const px = this.pos.x - world.pondCenter.x, pz = this.pos.z - world.pondCenter.y;
      const len = Math.hypot(px, pz) || 1;
      this.pos.x += (px / len) * dt * 1.5; this.pos.z += (pz / len) * dt * 1.5;
    }

    // Ground / water following with gentle slope pitch.
    const ground = world.heightAt(this.pos.x, this.pos.z);
    const submerge = (sp.body.legs + sp.body.girth * (sp.plan === 'bird' ? 0.3 : 0.55)) * this.size;
    this.swimming = !!sp.canSwim && world.waterLevel - ground > submerge * 0.6;
    const y = this.swimming ? world.waterLevel - submerge + Math.sin(t * 1.3 + this.seed) * 0.015 : ground;
    this.pos.y += (y - this.pos.y) * damp(10, dt);
    const fx = Math.sin(this.yaw) * 0.5, fz = Math.cos(this.yaw) * 0.5;
    const slope = this.swimming ? 0 : (world.heightAt(this.pos.x + fx, this.pos.z + fz) - world.heightAt(this.pos.x - fx, this.pos.z - fz)) / 1.0;
    // Bank gently with the side slope too, so the body sits on the hill rather than hovering level over it.
    const side = this.swimming ? 0 : (world.heightAt(this.pos.x + fz * 0.6, this.pos.z - fx * 0.6) - world.heightAt(this.pos.x - fz * 0.6, this.pos.z + fx * 0.6)) / 0.6;
    const root = this.rig.root;
    root.position.copy(this.pos);
    root.rotation.set(-Math.atan(slope) * 0.6, this.yaw, Math.atan(side) * 0.35, 'YXZ');

    this.updateBliss(dt);
    this.animate(dt, t);
    if (sp.plan !== 'bird') this.plantFeet(world);
  }

  /**
   * Analytic 2-bone leg IK: each paw's ankle moves by the gap between the real terrain under it and the body's own
   * ground plane, so paws plant on slopes and steps (swinging paws keep their lift above the real ground).
   */
  private plantFeet(world: AgentWorld) {
    const w = (1 - this.p.sit) * (1 - this.p.swim);
    if (w < 0.01) return;
    const r = this.rig, root = r.root, H = this.species.body.legs;
    root.updateMatrixWorld(true);
    for (const leg of r.legs) {
      const { upper: up, lower: lo, foot: ft } = leg;
      const a = lo.position.length(), b = ft.position.length();
      const t1 = up.rotation.x, t2 = lo.rotation.x;
      // Current ankle in the hip bone's parent space (legs only rotate about local X, so the chain stays in y-z).
      const ank = _a.copy(ft.position).applyAxisAngle(_X, t1 + t2).add(_v.copy(lo.position).applyAxisAngle(_X, t1)).add(up.position);
      const parent = up.parent!;
      parent.localToWorld(ank);
      root.worldToLocal(_w.copy(ank)).setY(0);
      root.localToWorld(_w);
      const delta = THREE.MathUtils.clamp(world.heightAt(_w.x, _w.z) - _w.y, -H * 0.45 * this.size, H * 0.45 * this.size) * w;
      if (Math.abs(delta) < 1e-4) continue;
      ank.y += delta;
      parent.worldToLocal(ank).sub(up.position);
      const d = THREE.MathUtils.clamp(Math.hypot(ank.y, ank.z), Math.abs(a - b) + 1e-4, (a + b) * 0.999);
      const bend = Math.sign(Math.sin(sagAngle(ft.position) - sagAngle(lo.position) + t2)) || 1;
      const phi = bend * (Math.PI - Math.acos(THREE.MathUtils.clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1)));
      const n1 = sagAngle(ank) - Math.atan2(b * Math.sin(phi), a + b * Math.cos(phi)) - sagAngle(lo.position);
      const n2 = phi - (sagAngle(ft.position) - sagAngle(lo.position));
      up.rotation.x = n1;
      lo.rotation.x = n2;
      ft.rotation.x -= n1 - t1 + n2 - t2; // keep the paw's pitch, so it stays flat on the ground
    }
  }

  private updateBliss(dt: number) {
    const pet = this.pet;
    if (pet && pet.intensity > 0.02) {
      const fav = this.species.favorite.includes(pet.zone) ? 1.35 : pet.zone === 'belly' ? 0.45 : 0.9;
      this.bliss += dt * pet.intensity * 0.3 * fav * (1 - this.bliss * 0.55);
    } else {
      this.bliss -= dt * 0.045;
    }
    this.bliss = THREE.MathUtils.clamp(this.bliss, 0, 1);
  }

  private animate(dt: number, t: number) {
    const r = this.rig, sp = this.species, p = this.p;
    const H = sp.body.legs;
    const pet = this.pet;
    const petting = !!pet && pet.intensity > 0.02;
    const k = damp(5, dt);

    // ── pose targets ──
    const move = THREE.MathUtils.clamp(this.speed / Math.max(sp.speed, 0.1), 0, 1.3);
    p.move += (move - p.move) * k;
    p.sit += ((this.state === 'resting' ? 1 : 0) - p.sit) * damp(2, dt);
    p.graze += ((this.grazeT > 0 && this.speed < 0.15 ? 1 : 0) - p.graze) * damp(3, dt);
    p.swim += ((this.swimming ? 1 : 0) - p.swim) * damp(3, dt);
    const nap = this.state === 'resting' && this.timer > 2 && this.timer < 10 ? 1 : 0;
    p.squint += (Math.max(THREE.MathUtils.smoothstep(this.bliss, 0.22, 0.62), nap * 0.9) - p.squint) * damp(4, dt);
    p.earBack += (this.bliss * 0.85 - p.earBack) * k;
    p.earPerk += ((this.state === 'curious' || (this.state === 'focused' && !petting) ? 1 : 0) - p.earPerk) * k;
    p.arch += ((petting && (pet!.zone === 'back' || pet!.zone === 'flank') ? pet!.intensity : 0) - p.arch) * k;
    p.lean += ((petting ? THREE.MathUtils.clamp(pet!.local.x * 4, -1, 1) * (0.4 + this.bliss * 0.6) : 0) - p.lean) * damp(3, dt);
    p.headRoll += ((petting && pet!.zone === 'head' ? THREE.MathUtils.clamp(pet!.local.x * 6, -1, 1) * 0.25 : 0) - p.headRoll) * damp(3, dt);
    const tailPet = petting && pet!.zone === 'tail' ? 1 : 0;
    p.tailStretch += (tailPet - p.tailStretch) * damp(3, dt);
    p.tailLift += (Math.max(this.bliss * 0.8, tailPet, this.state === 'curious' ? 0.4 : 0) - p.tailLift) * damp(2.5, dt);
    p.wag += ((0.6 + this.bliss * 3.5 + p.move) - p.wag) * damp(2, dt);

    // Head look (camera / pointer), with idle glances.
    let ly = Math.sin(t * 0.37 + this.seed) * 0.25 + Math.sin(t * 0.11 + this.seed * 2) * 0.2, lp = 0;
    if (this.lookAt && (this.state === 'curious' || this.state === 'focused')) {
      const local = r.root.worldToLocal(_v.copy(this.lookAt));
      local.sub(r.head.userData.rest as THREE.Vector3);
      ly = THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -1.0, 1.0);
      lp = THREE.MathUtils.clamp(-Math.atan2(local.y, Math.hypot(local.x, local.z)), -0.5, 0.45);
      if (petting) { ly *= 0.3; lp *= 0.3; }
    }
    p.lookYaw += (ly * (1 - p.sit * 0.5) - p.lookYaw) * damp(3, dt);
    p.lookPitch += (lp - p.lookPitch) * damp(3, dt);

    // ── gait ──
    const stride = Math.max(0.22, H * 1.5 + sp.body.length * 0.25);
    this.gait += (this.speed * dt) / stride + (p.swim > 0.5 ? dt * 0.6 : 0);
    const hop = sp.gait === 'hop' || sp.gait === 'bound';
    const amp = (sp.gait === 'trot' ? 0.55 : hop ? 0.75 : sp.gait === 'waddle' ? 0.5 : 0.42) * Math.min(p.move, 1);
    const ph = this.gait * Math.PI * 2;
    const breathRate = lerpN(2.4, 1.3, this.bliss) * (p.sit > 0.5 ? 0.7 : 1);
    const breath = Math.sin(t * breathRate + this.seed) * lerpN(0.018, 0.04, Math.max(this.bliss, p.sit));

    // Pelvis: bob, hop arc, sit drop, lean into the hand, waddle roll.
    const bob = hop ? Math.max(0, Math.sin(ph)) * H * 0.55 * Math.min(p.move, 1) : Math.abs(Math.sin(ph * 2)) * 0.012 * p.move;
    const drop = p.sit * H * (sp.plan === 'bird' ? 0.7 : 0.85);
    r.pelvis.position.set(0, bob - drop + p.arch * 0.012, 0);
    r.pelvis.rotation.set(
      hop ? -Math.cos(ph) * 0.12 * Math.min(p.move, 1) : 0,
      0,
      -p.lean * 0.1 + (sp.gait === 'waddle' ? Math.sin(ph) * 0.12 * p.move : 0),
    );
    r.chest.rotation.set(-p.arch * 0.1 + (hop ? Math.sin(ph) * 0.12 * Math.min(p.move, 1) : 0), 0, 0);
    r.hips.rotation.set(p.arch * 0.04, 0, 0);
    const cx = 1 + (this.chonk - 1), cz = 1 + (this.chonk - 1) * 0.25;
    r.hipsGirth.scale.set(cx * (1 + breath * 0.6), cx * (1 + breath * 0.6 + p.arch * 0.03), cz);
    r.chestGirth.scale.set(cx * (1 + breath), cx * (1 + breath + p.arch * 0.04), cz);

    // Legs.
    for (const leg of r.legs) {
      const lph = ph + legPhase(sp.gait, leg.front, leg.side) * Math.PI * 2;
      const swing = Math.sin(lph) * amp;
      const lift = Math.max(0, -Math.cos(lph)) * Math.min(p.move, 1);
      const paddle = Math.sin(t * 3 + (leg.front ? 0 : 1.6) + (leg.side > 0 ? 0 : Math.PI)) * 0.5 * p.swim;
      let up = swing + paddle, lo: number, ft: number;
      if (leg.front) { lo = lift * 0.9; ft = -lift * 0.3; }
      else { lo = -lift * 0.7; ft = lift * 0.6; }
      // Resting: sphinx front paws, folded hind legs (birds just settle).
      if (sp.plan === 'bird') { up = up * (1 - p.sit) - p.sit * 0.6; lo = lo * (1 - p.sit) + p.sit * 1.2; ft = ft * (1 - p.sit) - p.sit * 0.6; }
      else if (leg.front) { up = up * (1 - p.sit) - p.sit * 1.25; lo = lo * (1 - p.sit) + p.sit * 0.2; ft = ft * (1 - p.sit) + p.sit * 0.9; }
      else { up = up * (1 - p.sit) - p.sit * 1.1; lo = lo * (1 - p.sit) + p.sit * 2.1; ft = ft * (1 - p.sit) - p.sit * 1.0; }
      leg.upper.rotation.set(up, 0, 0);
      leg.lower.rotation.set(lo, 0, 0);
      leg.foot.rotation.set(ft, 0, 0);
    }

    // Neck + head.
    const grazeN = p.graze * (sp.plan === 'bird' ? 0.4 : 0.9);
    const duckBob = sp.gait === 'waddle' ? Math.sin(ph * 2) * 0.08 * p.move : 0;
    r.neck[0].rotation.set(grazeN + p.lookPitch * 0.3 + p.sit * 0.25 - p.earPerk * 0.08 + duckBob, p.lookYaw * 0.4, 0);
    r.neck[1].rotation.set(grazeN * 0.4 + p.lookPitch * 0.2, p.lookYaw * 0.2, 0);
    r.head.rotation.set(
      p.lookPitch * 0.5 + p.graze * 0.35 + Math.sin(t * 0.9 + this.seed) * 0.03 - p.squint * 0.08,
      p.lookYaw * 0.4,
      p.headRoll + (this.state === 'curious' ? Math.sin(t * 0.8) * 0.12 : 0),
    );

    // Ears: perk when curious, flatten back in bliss, random twitches.
    this.twitchT -= dt;
    if (this.twitchT < 0) { this.twitch[Math.floor(this.rand() * 2)] = 1; this.twitchT = 1.5 + this.rand() * 4; }
    r.ears.forEach((chain, i) => {
      this.twitch[i] = Math.max(0, this.twitch[i] - dt * 4);
      const side = i === 0 ? 1 : -1;
      const tw = Math.sin(t * 40) * 0.25 * this.twitch[i];
      if (sp.head.ears === 'lop') {
        const sway = Math.sin(t * 2 + i) * 0.04 + (hop ? Math.sin(ph) * 0.2 * p.move : 0);
        chain[0].rotation.set(sway - p.earBack * 0.2, 0, side * (tw * 0.5 + p.earBack * 0.15));
        chain[1].rotation.set(sway * 1.5, 0, 0);
      } else {
        chain[0].rotation.set(p.earPerk * 0.2 - p.earBack * 0.75 + tw, side * p.earBack * 0.2, -side * p.earBack * 0.45);
        chain[1].rotation.set(-p.earBack * 0.25 + tw * 0.5, 0, 0);
      }
    });

    // Eyes: blinks, happy squint ^_^, naps.
    this.blinkT -= dt;
    if (this.blinkT < 0) { this.blinkK = 1; this.blinkT = 2 + this.rand() * 4.5; }
    this.blinkK = Math.max(0, this.blinkK - dt * 7);
    const blink = Math.sin(this.blinkK * Math.PI);
    const close = Math.max(THREE.MathUtils.smoothstep(p.squint, 0.2, 0.7), blink);
    for (const e of r.eyes) e.scale.set(1, Math.max(0.04, 1 - close * 0.96), 1);
    const lid = THREE.MathUtils.smoothstep(p.squint, 0.45, 0.8);
    for (const l of r.lids) l.scale.setScalar(Math.max(lid, 1e-4));

    // Tail.
    const n = r.tail.length;
    const kind = sp.tail.kind;
    const dog = sp.id === 'shiba' || sp.id === 'fox' || sp.id === 'arcticfox' || sp.id === 'tanuki';
    const wagF = dog ? 2 + this.bliss * 9 : 1.4 + this.bliss * 1.5;
    const wagA = dog ? 0.12 + this.bliss * 0.25 : 0.1 + p.move * 0.08;
    for (let i = 0; i < n; i++) {
      const f = (i + 1) / n;
      let curl = 0;
      if (kind === 'curl') curl = 0.62 * (1 - p.tailStretch * 0.8);
      else if (kind === 'thin') curl = i === 0 ? 0.35 + p.tailLift * 0.7 : (sp.id === 'cat' ? 0.12 * (i > n - 3 ? 2 : 0.4) : 0.05) * (1 - p.tailStretch);
      else if (kind === 'plume') curl = i === 0 ? -0.25 + p.tailLift * 0.55 : 0.06 + (sp.id === 'snowleopard' && i > n - 3 ? 0.25 : 0);
      else if (kind === 'flat') curl = i === 0 ? -0.08 : 0.02;
      else if (kind === 'fan') curl = p.tailLift * 0.2;
      if (p.sit > 0.5 && kind !== 'curl' && kind !== 'stub') curl -= 0.15 * p.sit;
      const sway = Math.sin(t * wagF * Math.PI - i * 0.7 + this.seed) * wagA * f * (kind === 'stub' ? 0.3 : 1);
      const stretchLift = i === 0 ? p.tailStretch * 0.35 : 0;
      r.tail[i].rotation.set(curl + stretchLift, sway * (1 - p.tailStretch * 0.6) + (p.sit > 0.5 && i > 0 ? 0.25 * p.sit : 0), 0);
    }

    // Wings: tucked, happy flutter.
    r.wings.forEach((w, i) => {
      const side = i === 0 ? 1 : -1;
      w.rotation.set(0, 0, side * (Math.sin(t * 22) * 0.04 * this.bliss + p.squint * 0.05));
    });
  }

  dispose() {
    this.rig.root.removeFromParent();
    disposeRig(this.rig);
  }
}

function lerpN(a: number, b: number, t: number) { return a + (b - a) * t; }
