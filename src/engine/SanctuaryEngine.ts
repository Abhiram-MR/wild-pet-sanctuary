import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BIOMES, SPECIES, type BiomeId, type PetZone } from '../data/species';
import { AnimalAgent } from './AnimalAgent';
import { createContactShadows, raycastHulls, worldDirToRest, worldToRest, type HullHit } from './AnimalFactory';
import { FOCUS_SHELLS, LOD_SHELLS, furShared } from './FurShader';
import { PettingHand, type HandContact } from './PettingHand';
import type { PostPipeline } from './PostPipeline';
import { QualityManager } from './QualityManager';
import { SanctuaryWorld, mulberry32 } from './WorldBuilder';
import type {
  AnimalSummary, BodyParams, DiscoveryRecord, LightingMode, SanctuaryController, SanctuaryEvent, SanctuaryState, SelectedAnimal,
} from './types';

const DISCOVERY_KEY = 'wps.discovered.v1';
const BEFRIEND_AT = 60;
const UP = new THREE.Vector3(0, 1, 0);
const _m4 = new THREE.Matrix4();
const _side = new THREE.Vector3();

// AgX ships without a look (flat, greyish). Apply Blender's "Punchy" look (power 1.35, saturation 1.4): highlights still roll off to
// silky white instead of clipping, but midtones keep their saturation and contrast.
const AGX_LOOK_ANCHOR = 'color = AgXOutsetMatrix * color;';
if (!THREE.ShaderChunk.tonemapping_pars_fragment.includes(AGX_LOOK_ANCHOR)) throw new Error('AgX look anchor missing');
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(AGX_LOOK_ANCHOR, `{
    float agxLuma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
    color = pow( max( color, vec3( 0.0 ) ), vec3( 1.35 ) );
    color = agxLuma + 1.4 * ( color - agxLuma );
  }
  ${AGX_LOOK_ANCHOR}`);

interface Flight { fromPos: THREE.Vector3; fromTarget: THREE.Vector3; toPos: THREE.Vector3; toTarget: THREE.Vector3; t: number; dur: number; arc: boolean }

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp = THREE.MathUtils.clamp;
const prefersReducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function loadDiscovered(): Record<string, DiscoveryRecord> {
  try {
    const raw = localStorage.getItem(DISCOVERY_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Three.js sanctuary engine + the React bridge.
 * React subscribes with `useSyncExternalStore(engine.subscribe, engine.getState)`; snapshots are immutable and only
 * replaced on change (continuous values throttled), so getState() is referentially stable between changes.
 */
export class SanctuaryEngine implements SanctuaryController {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly world: SanctuaryWorld;
  readonly agents: AnimalAgent[] = [];

  private controls: OrbitControls;
  private hand: PettingHand;
  readonly quality: QualityManager;
  private stats: { update(): void; dom: HTMLElement; dispose(): void } | null = null;
  private post: PostPipeline | null = null;
  private contactShadows: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private occRay = new THREE.Raycaster();
  private timer = new THREE.Timer();
  private time = 0;
  private state: SanctuaryState;
  private listeners = new Set<() => void>();
  private eventListeners = new Set<(e: SanctuaryEvent) => void>();
  private ro: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private pointer = { inside: false, down: false, button: -1, downX: 0, downY: 0, downT: 0, moved: false, x: 0, y: 0, touches: 0 };
  private keys = new Set<string>();
  private focused: AnimalAgent | null = null;
  private hovered: AnimalAgent | null = null;
  private flight: Flight | null = null;
  private kbStroke: { kind: 'back' | 'tail'; t: number; dur: number } | null = null;
  private lastStroke = { pos: new THREE.Vector3(), time: -10 };
  private stroking = false;
  private strokeQuiet = 0;
  private petZone: PetZone | null = null;
  private blissPeaked = false;
  private emitHoverAcc = 0;
  private emitSelAcc = 0;
  private biomeAcc = 0;
  private saveAcc = 0;
  /** Working discovery records (mutated per frame); published to `state.discovered` as fresh copies. */
  private disc: Record<string, DiscoveryRecord> = loadDiscovered();
  private discChanged = false;
  private discUnsaved = false;
  private shadowFrame = 0;
  private disposed = false;

  constructor(private container: HTMLElement) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const canvas = renderer.domElement;
    // Alpha-to-coverage fur writes strand alpha (<1) into the drawing buffer, and three always creates an alpha context.
    // The browser composites premultiplied (rgb + (1 - a) * backdrop): an opaque black backdrop shows exactly the
    // MSAA-resolved colour; the page's cream showed through every fur pixel (grey wash, pale halos, blown-out white coats).
    canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab;background:#000';
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'Wild Pet Sanctuary 3D scene. Arrow keys pick an animal, Space pets its back, T strokes the tail, Escape returns to roaming.');
    container.appendChild(canvas);
    this.renderer = renderer;
    this.quality = new QualityManager(renderer, () => this.resize());
    if (new URLSearchParams(location.search).has('perf')) {
      void this.initStats();
      (window as unknown as { __wps: SanctuaryEngine }).__wps = this; // perf/screenshot harness hook
    }

    this.camera = new THREE.PerspectiveCamera(48, 1, 0.05, 1500);
    this.world = new SanctuaryWorld(this.scene, this.quality.tier, renderer);
    this.world.bakeEnvironment(renderer);
    void this.world.whenReady().then(() => { if (!this.disposed) { this.world.bakeProbes(); this.world.prewarmReflection(renderer, this.camera); } });
    // High tier only, loaded on demand so tier 0/1 never download postprocessing + N8AO.
    if (this.quality.tier === 2) void import('./PostPipeline').then(({ PostPipeline }) => {
      if (this.disposed) return;
      this.post = new PostPipeline(renderer, this.scene, this.camera);
      this.resize();
    });

    const rand = mulberry32(42);
    SPECIES.forEach((sp) => {
      const a = new AnimalAgent(`${sp.id}-1`, sp, Math.floor(rand() * sp.coats.length), rand, this.world);
      this.agents.push(a);
      this.scene.add(a.rig.root);
    });
    this.hand = new PettingHand(this.scene);
    this.contactShadows = createContactShadows(this.agents.length);
    this.scene.add(this.contactShadows);

    // Our pointer listeners go first so pet-mode strokes are decided before OrbitControls sees the event.
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.9;
    this.controls.screenSpacePanning = false;
    this.configureControls('roam');

    const view = this.world.biomeView('meadow');
    this.camera.position.copy(view.position);
    this.controls.target.copy(view.target);
    this.controls.update();

    this.state = {
      mode: 'roam',
      hoveredAnimal: null,
      selectedAnimal: null,
      activeBiome: 'meadow',
      lightingMode: 'daylight',
      discovered: this.discSnapshot(),
    };

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    renderer.setAnimationLoop(this.tick);
  }

  // ───────────────────────────── bridge ─────────────────────────────

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getState = () => this.state;

  onEvent = (listener: (event: SanctuaryEvent) => void) => {
    this.eventListeners.add(listener);
    return () => { this.eventListeners.delete(listener); };
  };

  private setState(patch: Partial<SanctuaryState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private emit(e: SanctuaryEvent) { this.eventListeners.forEach((l) => l(e)); }

  // ───────────────────────────── public API ─────────────────────────────

  selectAnimal(id: string) {
    const a = this.agents.find((x) => x.id === id);
    if (!a || this.disposed) return;
    if (this.focused && this.focused !== a) this.releaseFocus();
    this.setHovered(null);
    this.focused = a;
    a.focused = true;
    a.lookAt = this.camera.position;
    const bird = a.species.plan === 'bird';
    const focusShells = bird ? 1 : this.quality.tier === 0 ? 14 : FOCUS_SHELLS;
    (a.rig.fur.geometry as THREE.InstancedBufferGeometry).instanceCount = focusShells;
    a.rig.furSkin.setShells(focusShells);
    a.rig.fins.visible = this.quality.tier > 0 && a.species.plan !== 'bird'; // hair fins read as bristles on plumage

    // Present a comfortable 3/4 broadside toward the camera, from a bearing with a clear sightline.
    const { yaw: camYaw, elev } = this.clearYaw(a, Math.atan2(this.camera.position.x - a.pos.x, this.camera.position.z - a.pos.z));
    const options = [1, -1].map((s) => camYaw + s * (Math.PI / 2 - 0.45));
    const dist = (y: number) => Math.abs(Math.atan2(Math.sin(y - a.yaw), Math.cos(y - a.yaw)));
    a.focusYaw = dist(options[0]) < dist(options[1]) ? options[0] : options[1];

    const { target, position } = this.petFraming(a, camYaw, elev);
    this.configureControls('pet');
    this.flyTo(position, target, 1.5);
    this.hand.setAnimalScale(a.species.body.length * a.size);
    this.hand.show(true);

    const sid = a.species.id;
    const isNew = !this.disc[sid];
    if (isNew) {
      this.disc[sid] = { firstMetAt: Date.now(), totalStrokes: 0, bond: 0 };
      this.discUnsaved = true;
    }
    this.discChanged = false;
    this.setState({ mode: 'pet', selectedAnimal: this.selectedSnapshot(), discovered: this.discSnapshot(), activeBiome: a.species.biome, hoveredAnimal: null });
    if (isNew) this.emit({ type: 'discovered', speciesId: sid });
    this.saveDiscovered();
  }

  selectSpecies(speciesId: string) {
    const a = this.agents.find((x) => x.species.id === speciesId);
    if (a) this.selectAnimal(a.id);
  }

  selectNextAnimal(dir: 1 | -1) {
    const list = this.agents;
    let i = this.focused ? list.indexOf(this.focused) : -1;
    if (i < 0) {
      // Start from the animal nearest the view centre.
      let best = Infinity;
      list.forEach((a, k) => { const d = a.pos.distanceToSquared(this.controls.target); if (d < best) { best = d; i = k - dir; } });
    }
    this.selectAnimal(list[(i + dir + list.length) % list.length].id);
  }

  exitPetMode() {
    if (!this.focused) return;
    const a = this.focused;
    this.releaseFocus();
    const target = a.pos.clone().add(new THREE.Vector3(0, 0.6, 0));
    const dir = this.camera.position.clone().sub(this.controls.target).setY(0).normalize();
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    const position = target.clone().addScaledVector(dir, 12).add(new THREE.Vector3(0, 6.5, 0));
    this.configureControls('roam');
    this.flyTo(position, target, 1.3);
    this.setState({ mode: 'roam', selectedAnimal: null });
  }

  flyToBiome(biome: BiomeId) {
    if (!BIOMES[biome]) return;
    if (this.focused) { this.releaseFocus(); this.configureControls('roam'); }
    const v = this.world.biomeView(biome);
    this.flyTo(v.position, v.target, 2.2);
    this.setState({ mode: 'roam', selectedAnimal: null, activeBiome: biome });
  }

  setCoatVariant(index: number) {
    const a = this.focused;
    if (!a || !a.species.coats[index]) return;
    a.setCoat(index);
    this.setState({ selectedAnimal: this.selectedSnapshot() });
  }

  setBodyParams(p: BodyParams) {
    const a = this.focused;
    if (!a) return;
    a.setBody(
      clamp(p.size ?? a.size, 0.7, 1.4),
      clamp(p.chonk ?? a.chonk, 0.75, 1.45),
      clamp(p.fluff ?? a.fluff, 0.4, 1.8),
    );
    this.hand.setAnimalScale(a.species.body.length * a.size);
    this.setState({ selectedAnimal: this.selectedSnapshot() });
  }

  setLightingMode(mode: LightingMode) {
    this.world.setMood(mode, prefersReducedMotion());
    this.setState({ lightingMode: mode });
  }

  triggerKeyboardPet(kind: 'back' | 'tail') {
    if (!this.focused) return;
    this.kbStroke = { kind, t: 0, dur: kind === 'tail' ? 1.2 : 1.6 };
  }

  callNearbyAnimals() {
    const c = this.controls.target;
    for (const a of this.agents) if (a.pos.distanceTo(c) < 24) a.callTo(c);
  }

  getAnimalsSummary(): AnimalSummary[] {
    return this.agents.map((a) => ({ id: a.id, speciesId: a.species.id, name: a.name, biome: a.species.biome, state: a.state, coatIndex: a.coatIndex }));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.saveDiscovered();
    this.post?.dispose();
    this.renderer.setAnimationLoop(null);
    const c = this.renderer.domElement;
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('pointercancel', this.onPointerUp);
    c.removeEventListener('pointerleave', this.onPointerLeave);
    c.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.ro.disconnect();
    this.stats?.dom.remove();
    this.stats?.dispose();
    this.controls.dispose();
    this.timer.dispose();
    for (const a of this.agents) a.dispose();
    this.hand.dispose();
    this.contactShadows.removeFromParent();
    this.contactShadows.geometry.dispose();
    this.contactShadows.material.dispose();
    this.world.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    c.remove();
    this.listeners.clear();
    this.eventListeners.clear();
  }

  // ───────────────────────────── camera ─────────────────────────────

  private petFraming(a: AnimalAgent, camYaw: number, elev = 0.86) {
    const s = a.size;
    const target = a.pos.clone().add(new THREE.Vector3(0, a.rig.dims.height * 0.62 * s, 0));
    const d = Math.max(1.3, a.rig.dims.radius * 2.3) * s;
    const dir = new THREE.Vector3(Math.sin(camYaw), 0, Math.cos(camYaw));
    const position = target.clone().addScaledVector(dir, Math.cos(elev) * d).addScaledVector(UP, Math.sin(elev) * d);
    this.controls.minDistance = d * 0.45;
    this.controls.maxDistance = d * 2.4;
    return { target, position };
  }

  /** Bearing (nearest the current one first; low angle under canopies second) whose pet framing has the fewest occluders in view. */
  private clearYaw(a: AnimalAgent, yaw0: number) {
    let best = { yaw: yaw0, elev: 0.86 }, bestScore = Infinity;
    for (const elev of [0.86, 0.42]) {
      for (const off of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2.1, -2.1, 2.6, -2.6, Math.PI]) {
        const { target, position } = this.petFraming(a, yaw0 + off, elev);
        const score = this.framingScore(target, position);
        if (score < bestScore) { best = { yaw: yaw0 + off, elev }; bestScore = score; }
        if (score === 0) return best;
      }
    }
    return best;
  }

  /** 100 if the centre sightline is blocked, else how many of 8 frustum-edge rays hit an occluder before the target's depth. */
  private framingScore(target: THREE.Vector3, eye: THREE.Vector3) {
    if (this.sightBlocked(target, eye)) return 100;
    const f = target.clone().sub(eye);
    const dist = f.length();
    f.divideScalar(dist);
    const right = _side.crossVectors(f, UP).normalize();
    const up = new THREE.Vector3().crossVectors(right, f);
    const ty = Math.tan((this.camera.fov * Math.PI) / 360), tx = ty * this.camera.aspect;
    let n = 0;
    for (const [x, y] of [[-0.8, 0.8], [0, 0.8], [0.8, 0.8], [-0.8, 0], [0.8, 0], [-0.8, -0.6], [0, -0.6], [0.8, -0.6]]) {
      this.occRay.set(eye, f.clone().addScaledVector(right, x * tx).addScaledVector(up, y * ty).normalize());
      this.occRay.far = dist;
      if (this.occRay.intersectObjects(this.world.occluders, true).length) n++;
    }
    return n;
  }

  /** Distance along target->eye to the first occluder (Infinity when clear); terrain sampled along the line. */
  private occluderDistance(target: THREE.Vector3, eye: THREE.Vector3) {
    const dir = eye.clone().sub(target);
    const dist = dir.length();
    dir.divideScalar(dist);
    for (let i = 1; i <= 8; i++) {
      const p = target.clone().addScaledVector(dir, (dist * i) / 8);
      if (this.world.heightAt(p.x, p.z) > p.y - 0.05) return (dist * (i - 1)) / 8;
    }
    this.occRay.set(target, dir);
    this.occRay.far = dist + 0.3;
    const hit = this.occRay.intersectObjects(this.world.occluders, true)[0];
    return hit ? hit.distance : Infinity;
  }

  private sightBlocked(target: THREE.Vector3, eye: THREE.Vector3) { return this.occluderDistance(target, eye) < Infinity; }

  private configureControls(mode: 'roam' | 'pet') {
    const c = this.controls;
    if (mode === 'roam') {
      c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      c.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
      c.enablePan = true;
      c.minDistance = 3;
      c.maxDistance = 60;
      c.maxPolarAngle = 1.38;
    } else {
      // Plain left-drag is reserved for petting: PAN + enablePan=false makes it inert; Shift+left / right-drag orbit.
      c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
      c.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };
      c.enablePan = false;
      c.maxPolarAngle = 1.45;
    }
  }

  private flyTo(position: THREE.Vector3, target: THREE.Vector3, dur: number) {
    const span = this.camera.position.distanceTo(position);
    const reduce = prefersReducedMotion();
    this.flight = {
      fromPos: this.camera.position.clone(), fromTarget: this.controls.target.clone(),
      toPos: position.clone(), toTarget: target.clone(), t: 0,
      // Cross-map hops (journal -> another biome, pet -> pet) get more time so the swoop never whips;
      // reduced motion gets a brief, level glide with no upward arc.
      dur: reduce ? Math.min(0.6, 0.3 + span * 0.005) : dur * clamp(0.7 + span / 50, 1, 1.8),
      arc: !reduce,
    };
    this.controls.enabled = false;
  }

  private updateCamera(dt: number) {
    const f = this.flight;
    if (f) {
      f.t = Math.min(1, f.t + dt / f.dur);
      const e = easeInOut(f.t);
      this.camera.position.lerpVectors(f.fromPos, f.toPos, e);
      // Arc slightly upward mid-flight for a soft swoop.
      if (f.arc) this.camera.position.y += Math.sin(Math.PI * f.t) * Math.min(3, f.fromPos.distanceTo(f.toPos) * 0.12);
      this.controls.target.lerpVectors(f.fromTarget, f.toTarget, e);
      this.camera.lookAt(this.controls.target);
      if (f.t >= 1) { this.flight = null; this.controls.enabled = true; }
      return;
    }
    const t = this.controls.target;
    if (this.focused) {
      // Keep the pet framed while it settles into its pose.
      const a = this.focused;
      const want = a.pos.clone().add(new THREE.Vector3(0, a.rig.dims.height * 0.62 * a.size, 0));
      const delta = want.sub(t).multiplyScalar(1 - Math.exp(-dt * 4));
      t.add(delta);
      this.camera.position.add(delta);
    } else {
      // WASD pan along the ground.
      const fwd = new THREE.Vector3();
      this.camera.getWorldDirection(fwd).setY(0).normalize();
      const right = new THREE.Vector3().crossVectors(fwd, UP);
      const k = this.keys;
      const mv = new THREE.Vector3()
        .addScaledVector(fwd, (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0))
        .addScaledVector(right, (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0));
      if (mv.lengthSq() > 0) {
        mv.normalize().multiplyScalar(12 * dt);
        t.add(mv);
        this.camera.position.add(mv);
      }
      const r = Math.hypot(t.x, t.z);
      if (r > 54) { const s = 54 / r; const dx = t.x * s - t.x, dz = t.z * s - t.z; t.x += dx; t.z += dz; this.camera.position.x += dx; this.camera.position.z += dz; }
      const gy = Math.max(this.world.heightAt(t.x, t.z), this.world.waterLevel) + 0.5;
      const dy = (gy - t.y) * (1 - Math.exp(-dt * 3));
      t.y += dy;
      this.camera.position.y += dy;
    }
    this.controls.update(dt);
    const cp = this.camera.position;
    if (this.focused) {
      // Orbiting into a tree or boulder: pull the camera in front of it instead of looking at bark.
      const hit = this.occluderDistance(t, cp);
      if (hit < Infinity) cp.sub(t).setLength(Math.max(hit - 0.25, 0.3)).add(t);
    }
    const floor = Math.max(this.world.heightAt(cp.x, cp.z), this.world.waterLevel) + (this.focused ? 0.25 : 0.8);
    if (cp.y < floor) cp.y = floor;
  }

  // ───────────────────────────── interaction ─────────────────────────────

  private onPointerDown = (e: PointerEvent) => {
    this.renderer.domElement.focus({ preventScroll: true });
    this.pointer.down = true;
    this.pointer.button = e.button;
    this.pointer.downX = e.clientX; this.pointer.downY = e.clientY; this.pointer.downT = performance.now();
    this.pointer.moved = false;
    if (e.pointerType === 'touch') this.pointer.touches++;
    this.trackPointer(e);
    if (!this.focused) this.renderer.domElement.style.cursor = 'grabbing';
  };

  private onPointerMove = (e: PointerEvent) => {
    this.trackPointer(e);
    if (this.pointer.down && Math.hypot(e.clientX - this.pointer.downX, e.clientY - this.pointer.downY) > 6) this.pointer.moved = true;
  };

  private onPointerUp = (e: PointerEvent) => {
    const p = this.pointer;
    const click = p.down && !p.moved && e.button === 0 && performance.now() - p.downT < 600;
    p.down = false;
    p.button = -1;
    if (e.pointerType === 'touch') { p.touches = Math.max(0, p.touches - 1); if (p.touches === 0) p.inside = false; }
    if (click && !this.focused) {
      this.trackPointer(e);
      this.updateHover();
      if (this.hovered) this.selectAnimal(this.hovered.id);
    }
    if (!this.focused) this.renderer.domElement.style.cursor = this.hovered ? 'pointer' : 'grab';
  };

  private onPointerLeave = () => { this.pointer.inside = false; if (!this.pointer.down) this.setHovered(null); };
  private onContextMenu = (e: Event) => e.preventDefault();
  private onBlur = () => { this.keys.clear(); this.pointer.down = false; };

  private trackPointer(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = e.clientX - r.left;
    this.pointer.y = e.clientY - r.top;
    this.ndc.set((this.pointer.x / r.width) * 2 - 1, -(this.pointer.y / r.height) * 2 + 1);
    this.pointer.inside = true;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
      this.keys.clear();
      return;
    }
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    const onButton = !!el && /^(BUTTON|A)$/.test(el.tagName);
    this.keys.add(e.code);
    switch (e.code) {
      case 'Space':
        if (onButton) return;
        if (this.focused) { e.preventDefault(); if (!e.repeat && !this.kbStroke) this.triggerKeyboardPet('back'); }
        break;
      case 'KeyT':
        if (onButton) return;
        if (this.focused && !e.repeat) this.triggerKeyboardPet('tail');
        break;
      case 'Escape':
        this.exitPetMode();
        break;
      case 'ArrowRight':
      case 'ArrowLeft':
        if (onButton) return;
        e.preventDefault();
        this.selectNextAnimal(e.code === 'ArrowRight' ? 1 : -1);
        break;
    }
  };

  private onKeyUp = (e: KeyboardEvent) => { this.keys.delete(e.code); };

  private setHovered(a: AnimalAgent | null) {
    if (this.hovered === a) return;
    if (this.hovered) { this.hovered.hovered = false; if (!this.hovered.focused) this.hovered.lookAt = null; }
    this.hovered = a;
    if (a) { a.hovered = true; a.lookAt = this.camera.position; }
    this.renderer.domElement.style.cursor = this.focused ? 'none' : a ? 'pointer' : 'grab';
    this.setState({ hoveredAnimal: a ? this.hoverSnapshot(a) : null });
  }

  private updateHover() {
    if (this.focused || !this.pointer.inside || this.flight || (this.pointer.down && this.pointer.moved)) {
      if (!this.focused && !this.pointer.inside) this.setHovered(null);
      return;
    }
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const sphere = new THREE.Sphere();
    let best: AnimalAgent | null = null, bestD = Infinity;
    const hit = new THREE.Vector3();
    for (const a of this.agents) {
      if (!this.raycaster.ray.intersectSphere(a.pickSphere(sphere), hit)) continue;
      const d = hit.distanceTo(this.camera.position);
      if (d < bestD && d < 70) { bestD = d; best = a; }
    }
    this.setHovered(best);
  }

  private releaseFocus() {
    const a = this.focused;
    if (!a) return;
    a.focused = false;
    a.focusYaw = null;
    a.pet = null;
    a.lookAt = null;
    a.rig.furSkin.clearStrokes();
    const shells = a.species.plan === 'bird' ? 1 : LOD_SHELLS;
    a.rig.furSkin.setShells(shells);
    a.rig.fins.visible = false;
    (a.rig.fur.geometry as THREE.InstancedBufferGeometry).instanceCount = shells;
    this.focused = null;
    this.kbStroke = null;
    this.stroking = false;
    this.blissPeaked = false;
    this.petZone = null;
    this.hand.show(false);
    this.renderer.domElement.style.cursor = 'grab';
  }

  private zoneFor(a: AnimalAgent, hit: HullHit): PetZone {
    if (hit.hull.kind === 'head' || hit.hull.kind === 'neck') return 'head';
    if (hit.hull.kind === 'tail') return 'tail';
    const n = hit.normal.clone().transformDirection(new THREE.Matrix4().copy(a.rig.root.matrixWorld).invert());
    return n.y > 0.55 ? 'back' : n.y < -0.4 ? 'belly' : 'flank';
  }

  private updatePetting(dt: number) {
    const a = this.focused;
    if (!a) return;
    const pad = a.rig.furSkin.uniforms.uFurLength.value * 0.75;
    let hit: HullHit | null = null;
    let pressure = 0;

    if (this.kbStroke) {
      const s = this.kbStroke;
      s.t += dt / s.dur;
      const u = easeInOut(clamp(s.t, 0, 1));
      const origin = a.strokeOrigin(s.kind, 0.05 + u * 0.9, new THREE.Vector3());
      hit = raycastHulls(a.rig, new THREE.Ray(origin, new THREE.Vector3(0, -1, 0)), pad);
      pressure = 1;
      if (s.t >= 1) {
        const again = (s.kind === 'back' && this.keys.has('Space')) || (s.kind === 'tail' && this.keys.has('KeyT'));
        this.kbStroke = again ? { ...s, t: 0 } : null;
      }
    } else if (this.pointer.inside && !this.flight) {
      const orbiting = this.pointer.button === 2 || this.pointer.touches > 1 || (this.pointer.down && this.keys.has('ShiftLeft')) || (this.pointer.down && this.keys.has('ShiftRight'));
      if (!orbiting) {
        this.raycaster.setFromCamera(this.ndc, this.camera);
        hit = raycastHulls(a.rig, this.raycaster.ray, pad);
        pressure = this.pointer.down ? 1 : 0.4;
      }
    }

    const contact: HandContact | null = hit ? { point: hit.point, normal: hit.normal, pressure } : null;
    // Off the coat the hand hovers under the cursor on a plane just above the back (keyboard: over the back).
    const rest = a.strokeOrigin('back', 0.4, new THREE.Vector3()).addScaledVector(UP, -1.2 * a.size);
    if (!hit && this.pointer.inside && !this.kbStroke) {
      this.raycaster.setFromCamera(this.ndc, this.camera);
      const onPlane = this.raycaster.ray.intersectPlane(new THREE.Plane(UP, -rest.y), new THREE.Vector3());
      if (onPlane) {
        const off = onPlane.sub(a.pos).setY(0);
        off.clampLength(0, a.rig.dims.radius * 1.6 * a.size);
        rest.set(a.pos.x + off.x, rest.y, a.pos.z + off.z);
      }
    }
    this.renderer.domElement.style.cursor = hit ? 'none' : 'default';
    this.hand.update(dt, contact, rest, UP, a.bliss);

    if (hit && this.hand.contact) {
      const zone = this.zoneFor(a, hit);
      this.petZone = zone;
      a.pet = { zone, intensity: this.hand.intensity, local: a.rig.root.worldToLocal(hit.point.clone()) };
      // Inject stroke impulses into the fur ring buffer, spaced along the path (rest space of the hit bone).
      const restPos = worldToRest(hit.hull.bone, hit.point);
      const radius = (this.hand.palmRadius() / a.size) * 0.85;
      const moved = restPos.distanceTo(this.lastStroke.pos);
      if (this.hand.intensity > 0.03 && (moved > radius * 0.35 || this.time - this.lastStroke.time > 0.14)) {
        const dir = worldDirToRest(hit.hull.bone, this.hand.strokeDir(new THREE.Vector3()));
        const strength = clamp(0.3 + this.hand.intensity * 0.9 + pressure * 0.25, 0, 1);
        a.rig.furSkin.addStroke(restPos, dir, radius, strength, this.time);
        this.lastStroke.pos.copy(restPos);
        this.lastStroke.time = this.time;
      }
    } else {
      a.pet = null;
      this.petZone = null;
    }

    // Stroke gestures, bond and events.
    const active = !!a.pet && this.hand.intensity > 0.12;
    const sid = a.species.id;
    const rec = this.disc[sid];
    if (active && !this.stroking) {
      this.stroking = true;
      if (rec) { rec.totalStrokes++; this.discChanged = this.discUnsaved = true; }
      this.emit({ type: 'strokeStart', speciesId: sid, zone: a.pet!.zone });
    }
    if (this.stroking) {
      this.strokeQuiet = active ? 0 : this.strokeQuiet + dt;
      if (this.strokeQuiet > 0.3) { this.stroking = false; this.emit({ type: 'strokeEnd', speciesId: sid }); }
    }
    if (rec && a.pet && this.hand.intensity > 0.02) {
      const bond = Math.min(100, rec.bond + dt * (0.5 + a.bliss * 3.5) * Math.min(1, this.hand.intensity * 2));
      const crossed = rec.bond < BEFRIEND_AT && bond >= BEFRIEND_AT;
      rec.bond = bond;
      this.discChanged = this.discUnsaved = true;
      if (crossed) { this.publishDiscovered(); this.emit({ type: 'befriended', speciesId: sid }); }
    }
    if (a.bliss > 0.9 && !this.blissPeaked) { this.blissPeaked = true; this.emit({ type: 'blissPeak', speciesId: sid }); }
    if (a.bliss < 0.6) this.blissPeaked = false;
  }

  // ───────────────────────────── snapshots ─────────────────────────────

  private hoverSnapshot(a: AnimalAgent) {
    const p = a.headAnchor(new THREE.Vector3()).project(this.camera);
    const w = this.renderer.domElement.clientWidth, h = this.renderer.domElement.clientHeight;
    return { id: a.id, speciesId: a.species.id, name: a.name, biome: a.species.biome, screenX: Math.round((p.x + 1) / 2 * w), screenY: Math.round((1 - p.y) / 2 * h) };
  }

  private selectedSnapshot(): SelectedAnimal | null {
    const a = this.focused;
    if (!a) return null;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return {
      id: a.id, speciesId: a.species.id, coatIndex: a.coatIndex, size: a.size, chonk: a.chonk, fluff: a.fluff,
      bliss: r2(a.bliss), bond: Math.round(this.disc[a.species.id]?.bond ?? 0),
      isPetting: !!a.pet && this.hand.intensity > 0.05, strokeIntensity: r2(this.hand.intensity), petZone: this.petZone,
    };
  }

  private emitContinuous(dt: number) {
    this.emitHoverAcc += dt;
    this.emitSelAcc += dt;
    this.biomeAcc += dt;
    this.saveAcc += dt;
    const s = this.state;
    if (this.hovered && this.emitHoverAcc > 0.05) {
      this.emitHoverAcc = 0;
      const h = this.hoverSnapshot(this.hovered), o = s.hoveredAnimal;
      if (!o || Math.abs(o.screenX - h.screenX) > 1 || Math.abs(o.screenY - h.screenY) > 1) this.setState({ hoveredAnimal: h });
    }
    if (this.focused && this.emitSelAcc > 0.1) {
      this.emitSelAcc = 0;
      const n = this.selectedSnapshot()!, o = s.selectedAnimal;
      if (!o || (Object.keys(n) as (keyof SelectedAnimal)[]).some((k) => n[k] !== o[k])) this.setState({ selectedAnimal: n });
    }
    if (!this.focused && !this.flight && this.biomeAcc > 0.5) {
      this.biomeAcc = 0;
      const b = this.world.biomeAt(this.controls.target.x, this.controls.target.z);
      if (b !== s.activeBiome) this.setState({ activeBiome: b });
    }
    if (this.discChanged && this.biomeAcc > 0.5) this.publishDiscovered();
    if (this.saveAcc > 4) { this.saveAcc = 0; this.saveDiscovered(); }
  }

  private discSnapshot() {
    return Object.fromEntries(Object.entries(this.disc).map(([k, v]) => [k, { ...v }]));
  }

  private publishDiscovered() {
    this.discChanged = false;
    this.setState({ discovered: this.discSnapshot() });
  }

  private saveDiscovered() {
    if (!this.discUnsaved) return;
    this.discUnsaved = false;
    try { localStorage.setItem(DISCOVERY_KEY, JSON.stringify(this.disc)); } catch { /* storage unavailable: keep in memory */ }
  }

  // ───────────────────────────── loop ─────────────────────────────

  private resize() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** `?perf=1`: stats-gl FPS / CPU / GPU panels, loaded on demand. */
  private async initStats() {
    const { default: Stats } = await import('stats-gl');
    if (this.disposed) return;
    const stats = new Stats({ trackGPU: true });
    await stats.init(this.renderer);
    if (this.disposed) { stats.dispose(); return; }
    stats.dom.style.cssText += ';position:fixed;left:8px;top:80px;z-index:50';
    document.body.appendChild(stats.dom);
    this.stats = stats;
  }

  private tick = () => {
    this.timer.update();
    const raw = this.timer.getDelta();
    this.quality.update(raw);
    const dt = Math.min(raw, 1 / 20);
    this.time += dt;
    furShared.uTime.value = this.time;
    this.updateCamera(dt);
    this.updateHover();
    this.updatePetting(dt);
    if (this.focused) {
      // Keep the pet-mode stage clear: neighbours inside the camera's orbit circle wander out of frame.
      const f = this.focused.pos, c = this.camera.position;
      const clear = Math.max(4, Math.hypot(c.x - f.x, c.z - f.z) + 2);
      for (const a of this.agents) a.giveSpace(f, clear);
    }
    const cp = this.camera.position, tier = this.quality.tier;
    for (const a of this.agents) {
      a.update(dt, this.time, this.world, this.agents);
      if (a !== this.focused && a.species.plan !== 'bird') {
        // Distance-based fur shell LOD: far roam silhouettes read cleanly with 1 shell (skipping 3D strand noise).
        const dSq = a.pos.distanceToSquared(cp);
        const shells = tier === 0
          ? (dSq < 100 ? 2 : 1)
          : tier === 1
            ? (dSq < 144 ? LOD_SHELLS : dSq < 400 ? 2 : 1)
            : (dSq < 324 ? LOD_SHELLS : dSq < 1024 ? 2 : 1);
        const fg = a.rig.fur.geometry as THREE.InstancedBufferGeometry;
        if (fg.instanceCount !== shells) { fg.instanceCount = shells; a.rig.furSkin.setShells(shells); }
      }
    }
    const cs = this.contactShadows, op = cs.geometry.getAttribute('aOpacity') as THREE.InstancedBufferAttribute;
    this.agents.forEach((a, i) => { op.setX(i, a.groundShadow(_m4, this.world)); cs.setMatrixAt(i, _m4); });
    op.needsUpdate = true;
    cs.instanceMatrix.needsUpdate = true;
    this.world.update(dt, this.camera, this.controls.target, this.agents, this.focused ? { pos: this.focused.pos, camera: this.camera.position } : null);
    this.renderer.toneMappingExposure = this.world.exposure;
    this.camera.updateMatrixWorld();
    this.world.renderReflection(this.renderer, this.camera, this.focused ? [this.contactShadows, this.focused.rig.fins] : [this.contactShadows], this.agents);
    if (tier === 0 && !this.focused) {
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = (this.shadowFrame++ & 1) === 0;
    } else {
      this.renderer.shadowMap.autoUpdate = true;
    }
    if (this.post) this.post.render(dt, this.focused ? this.focused.pos : null);
    else this.renderer.render(this.scene, this.camera);
    this.stats?.update();
    this.emitContinuous(dt);
  };
}
