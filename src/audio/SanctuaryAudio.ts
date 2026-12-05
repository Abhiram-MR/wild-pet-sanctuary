import { SPECIES } from '../data/species';
import type { LightingMode, SanctuaryController, SanctuaryEvent, SanctuaryState } from '../engine/types';

/**
 * Zero-asset procedural soundscape, driven entirely by the engine bridge (state snapshots + one-shot events).
 * Starts muted; the AudioContext is created only inside an explicit `setEnabled(true)` (a user gesture).
 *
 * Graph: [breeze | pond | birds | crickets] -> ambience ─┐
 *        [fur brush | purr | vocal phrases]  -> tactile ─┼-> master -> soft compressor -> speakers
 *        [discovery / befriended plucks]     -> chimes  ─┘
 */

type VoiceKind = 'purr' | 'canid' | 'rodent' | 'hum' | 'bleat' | 'owl' | 'duck' | 'critter';

/** Comfort voice per catalog id; `pitch` scales each family's base frequencies. */
const VOICES: Record<string, { kind: VoiceKind; pitch: number }> = {
  cat: { kind: 'purr', pitch: 1 },
  snowleopard: { kind: 'purr', pitch: 0.78 },
  shiba: { kind: 'canid', pitch: 1 },
  fox: { kind: 'canid', pitch: 1.12 },
  arcticfox: { kind: 'canid', pitch: 1.22 },
  tanuki: { kind: 'canid', pitch: 0.9 },
  rabbit: { kind: 'rodent', pitch: 1 },
  marmot: { kind: 'rodent', pitch: 1.15 },
  sheep: { kind: 'bleat', pitch: 0.9 },
  goat: { kind: 'bleat', pitch: 1.1 },
  alpaca: { kind: 'hum', pitch: 1 },
  fawn: { kind: 'hum', pitch: 1.4 },
  owl: { kind: 'owl', pitch: 1 },
  duck: { kind: 'duck', pitch: 1 },
  capybara: { kind: 'critter', pitch: 0.8 },
  badger: { kind: 'critter', pitch: 0.7 },
  otter: { kind: 'critter', pitch: 1.3 },
  redpanda: { kind: 'critter', pitch: 1.15 },
};

if (import.meta.env.DEV) {
  const missing = SPECIES.filter((s) => !VOICES[s.id]).map((s) => s.id);
  console.assert(missing.length === 0, `SanctuaryAudio: no comfort voice for ${missing.join(', ')}`);
}

const MOOD: Record<LightingMode, { cutoff: number; breeze: number; birds: number; crickets: number }> = {
  daylight: { cutoff: 720, breeze: 0.3, birds: 1, crickets: 0 },
  golden: { cutoff: 560, breeze: 0.28, birds: 0.7, crickets: 0 },
  moonlight: { cutoff: 300, breeze: 0.24, birds: 0, crickets: 1 }, // deeper, hushed
};

const PENTATONIC = [1046.5, 1174.7, 1318.5, 1568, 1760, 2093]; // C6 major pentatonic (+C7)
const MASTER = 0.8;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];

interface ToneOpts {
  f: number; f2?: number; type?: OscillatorType; t: number; a: number; d: number; peak: number;
  vib?: [hz: number, cents: number]; am?: [hz: number, depth: number]; lp?: number; bp?: [f: number, q: number];
  pan?: number; bus: AudioNode;
}
interface NoiseOpts {
  t: number; a: number; d: number; peak: number; type: BiquadFilterType; f: number; f2?: number; q?: number;
  pan?: number; bus: AudioNode; brown?: boolean;
}

interface Graph {
  ctx: AudioContext;
  master: GainNode; ambience: GainNode; tactile: GainNode; chimes: GainNode;
  birds: GainNode; crickets: GainNode;
  pink: AudioBuffer; brown: AudioBuffer;
  breezeFilter: BiquadFilterNode; breezeGain: GainNode;
  pondGain: GainNode;
  brushFilter: BiquadFilterNode; brushGain: GainNode;
  purrOsc: OscillatorNode; purrFilter: BiquadFilterNode; purrLfo: OscillatorNode; purrGain: GainNode;
}

export class SanctuaryAudio {
  enabled = false;
  private g: Graph | null = null;
  private unsubs: (() => void)[] = [];
  private ticker: ReturnType<typeof setInterval> | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private applied: { lighting?: LightingMode; species?: string | null } = {};
  private next = { bird: 0, drop: 0, vocal: 0, cricket: [0, 0] };

  constructor(private engine: SanctuaryController) {
    this.unsubs.push(engine.subscribe(this.onState), engine.onEvent(this.onEvent));
  }

  /** Must be called from a user gesture the first time (browser autoplay policy). Returns the resulting state. */
  setEnabled(on: boolean): boolean {
    if (on === this.enabled) return on;
    if (on) {
      try {
        this.g ??= this.build();
      } catch {
        return false; // Web Audio unavailable: stay silent
      }
      const { ctx, master } = this.g;
      if (this.suspendTimer) { clearTimeout(this.suspendTimer); this.suspendTimer = null; }
      void ctx.resume().catch(() => {});
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(MASTER, ctx.currentTime, 0.35);
      this.enabled = true;
      this.applied = {};
      this.next = { bird: ctx.currentTime + rand(1, 3), drop: 0, vocal: 0, cricket: [0, 0] };
      this.apply(this.engine.getState());
      this.ticker = setInterval(this.tick, 250);
    } else {
      this.enabled = false;
      if (this.ticker) { clearInterval(this.ticker); this.ticker = null; }
      if (this.g) {
        const { ctx, master } = this.g;
        master.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
        this.suspendTimer = setTimeout(() => { void ctx.suspend().catch(() => {}); }, 500);
      }
    }
    return this.enabled;
  }

  dispose() {
    this.enabled = false;
    this.unsubs.forEach((u) => u());
    this.unsubs = [];
    if (this.ticker) clearInterval(this.ticker);
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    void this.g?.ctx.close().catch(() => {});
    this.g = null;
  }

  // ───────────────────────────── graph ─────────────────────────────

  private build(): Graph {
    const ctx = new AudioContext();
    const gain = (to: AudioNode | AudioParam, v: number) => {
      const n = ctx.createGain(); n.gain.value = v;
      if (to instanceof AudioParam) n.connect(to); else n.connect(to);
      return n;
    };
    const filter = (type: BiquadFilterType, f: number, q = 0.7) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    const lfo = (hz: number, depth: number, param: AudioParam, type: OscillatorType = 'sine') => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = hz;
      o.connect(gain(param, depth));
      o.start();
      return o;
    };
    const loop = (buf: AudioBuffer, to: AudioNode) => {
      const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.connect(to); s.start(0, rand(0, buf.duration));
      return s;
    };

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.3;
    comp.connect(ctx.destination);
    const master = gain(comp, 0);
    const ambience = gain(master, 1), tactile = gain(master, 0.9), chimes = gain(master, 0.75);
    const birds = gain(ambience, 0), crickets = gain(ambience, 0);
    const pink = noiseBuffer(ctx, 'pink'), brown = noiseBuffer(ctx, 'brown');

    // Warm breeze: brown noise through a lowpass whose cutoff drifts on a slow LFO, plus slow gusts.
    const breezeGain = gain(ambience, 0);
    const breezeFilter = filter('lowpass', 600, 0.4);
    breezeFilter.connect(breezeGain);
    loop(brown, breezeFilter);
    lfo(0.05, 220, breezeFilter.frequency);
    lfo(0.13, 0.06, breezeGain.gain);

    // Pond shimmer: airy band of pink noise with a lapping tremolo.
    const pondGain = gain(ambience, 0);
    const lap = gain(pondGain, 0.6);
    lfo(0.4, 0.4, lap.gain);
    const pondFilter = filter('bandpass', 3000, 0.8);
    pondFilter.connect(lap);
    loop(pink, pondFilter);

    // Fur brush: velocity-reactive band of pink noise.
    const brushGain = gain(tactile, 0);
    const brushHp = filter('highpass', 500);
    const brushFilter = filter('bandpass', 2000, 0.9);
    brushFilter.connect(brushHp).connect(brushGain);
    loop(pink, brushFilter);

    // Purr: low saw + brown rumble -> resonant lowpass -> pulse-shaped ~26 Hz amplitude gate -> slow breath swell.
    const purrGain = gain(tactile, 0);
    const breath = gain(purrGain, 0.75);
    lfo(0.42, 0.25, breath.gain);
    const gate = gain(breath, 0);
    const purrFilter = filter('lowpass', 380, 1.4);
    purrFilter.connect(gate);
    const purrOsc = ctx.createOscillator();
    purrOsc.type = 'sawtooth'; purrOsc.frequency.value = 48;
    purrOsc.connect(gain(purrFilter, 0.35));
    purrOsc.start();
    loop(brown, gain(purrFilter, 1.2));
    const shaper = ctx.createWaveShaper();
    shaper.curve = Float32Array.from({ length: 256 }, (_, i) => ((i / 255) ** 3)); // [-1,1] -> pulse-y [0,1]
    shaper.connect(gate.gain);
    const purrLfo = ctx.createOscillator();
    purrLfo.frequency.value = 26;
    purrLfo.connect(shaper);
    purrLfo.start();

    return {
      ctx, master, ambience, tactile, chimes, birds, crickets, pink, brown,
      breezeFilter, breezeGain, pondGain, brushFilter, brushGain, purrOsc, purrFilter, purrLfo, purrGain,
    };
  }

  // ───────────────────────────── state → sound ─────────────────────────────

  private onState = () => {
    if (this.enabled) this.apply(this.engine.getState());
  };

  private apply(s: SanctuaryState) {
    const g = this.g!;
    const now = g.ctx.currentTime;
    const set = (p: AudioParam, v: number, tau: number) => p.setTargetAtTime(v, now, tau);

    if (this.applied.lighting !== s.lightingMode) {
      this.applied.lighting = s.lightingMode;
      const m = MOOD[s.lightingMode];
      set(g.breezeFilter.frequency, m.cutoff, 1.2);
      set(g.breezeGain.gain, m.breeze, 1.2);
      set(g.birds.gain, m.birds, 1.2);
      set(g.crickets.gain, m.crickets, 1.2);
    }
    const night = s.lightingMode === 'moonlight';
    set(g.pondGain.gain, s.activeBiome === 'pond' ? (night ? 0.035 : 0.07) : 0, 1.0);
    set(g.ambience.gain, s.mode === 'pet' ? 0.6 : 1, 0.6); // duck the world so the coat is in focus

    const sel = s.mode === 'pet' ? s.selectedAnimal : null;
    const voice = sel ? VOICES[sel.speciesId] : undefined;
    if (sel && this.applied.species !== sel.speciesId && voice?.kind === 'purr') {
      // Snow leopard: slower, deeper chuff-purr.
      set(g.purrLfo.frequency, 26 * (voice.pitch > 0.9 ? 1 : 0.85), 0.05);
      set(g.purrOsc.frequency, 48 * voice.pitch, 0.05);
      set(g.purrFilter.frequency, 380 * voice.pitch, 0.05);
    }
    this.applied.species = sel?.speciesId ?? null;

    const intensity = sel?.strokeIntensity ?? 0;
    const petting = !!sel?.isPetting;
    set(g.brushGain.gain, petting ? 0.03 + intensity * 0.2 : 0, 0.07);
    set(g.brushFilter.frequency, 1400 + intensity * 2600, 0.08);

    const bliss = sel?.bliss ?? 0;
    const purr = voice?.kind === 'purr' ? Math.max(petting ? 0.12 : 0, smooth(0.08, 0.6, bliss)) * (0.55 + 0.45 * intensity) * 0.6 : 0;
    set(g.purrGain.gain, purr, 0.25);

    // Periodic comfort phrases for the non-purring families, faster as bliss rises.
    if (sel && voice && voice.kind !== 'purr' && petting && bliss > 0.2 && now >= this.next.vocal) {
      this.vocalize(voice.kind, voice.pitch, now + 0.02);
      this.next.vocal = now + 1.8 + (1 - bliss) * 2.8 + rand(0, 1.5);
    }
  }

  private onEvent = (e: SanctuaryEvent) => {
    if (!this.enabled || !this.g) return;
    const t = this.g.ctx.currentTime + 0.02;
    if (e.type === 'discovered') this.discoveryChime(t);
    else if (e.type === 'befriended') this.befriendBloom(t);
    else if (e.type === 'blissPeak') {
      const v = VOICES[e.speciesId];
      if (v && v.kind !== 'purr') { this.vocalize(v.kind, v.pitch, t); this.next.vocal = t + 2.5; }
    }
  };

  /** Ambient scheduler (4 Hz): birdsong, crickets, pond droplets, all a little ahead of ctx time. */
  private tick = () => {
    const g = this.g;
    if (!g || !this.enabled) return;
    const s = this.engine.getState();
    const now = g.ctx.currentTime;
    const n = this.next;
    if (s.lightingMode !== 'moonlight' && now >= n.bird) {
      this.birdPhrase(now + 0.05, s.lightingMode === 'golden');
      n.bird = now + (s.lightingMode === 'golden' ? rand(5, 11) : rand(2.5, 7));
    }
    if (s.lightingMode === 'moonlight') {
      n.cricket.forEach((at, i) => {
        if (now < at) return;
        this.cricket(now + 0.05, i === 0 ? 4300 : 4750, i === 0 ? -0.5 : 0.55);
        n.cricket[i] = now + rand(0.7, 1.3);
      });
    }
    if (s.activeBiome === 'pond' && now >= n.drop) {
      this.tone({ f: rand(700, 1100), f2: rand(1500, 2200), t: now + 0.05, a: 0.004, d: 0.07, peak: s.lightingMode === 'moonlight' ? 0.015 : 0.025, pan: rand(-0.6, 0.6), bus: g.ambience });
      n.drop = now + rand(1.2, 3.8);
    }
  };

  // ───────────────────────────── voices ─────────────────────────────

  private vocalize(kind: VoiceKind, p: number, t: number) {
    const bus = this.g!.tactile;
    switch (kind) {
      case 'canid': { // happy sighs, content huffs, soft trills
        const r = Math.random();
        if (r < 0.4) this.noise({ t, a: 0.22, d: 0.75, peak: 0.11, type: 'bandpass', f: 950 * p, f2: 420 * p, q: 1.4, bus });
        else if (r < 0.7) for (let i = 0; i < 2; i++) this.noise({ t: t + i * 0.22, a: 0.01, d: 0.14, peak: 0.09, type: 'bandpass', f: 720 * p, q: 1, bus });
        else this.tone({ f: 620 * p, f2: 880 * p, type: 'sine', t, a: 0.03, d: 0.34, peak: 0.045, vib: [16, 60], lp: 2400, bus });
        break;
      }
      case 'rodent': { // tooth-purr clicks; marmots add a tiny chirp
        const n = Math.round(rand(7, 11));
        for (let i = 0; i < n; i++) this.noise({ t: t + i / 16 + rand(0, 0.01), a: 0.002, d: 0.018, peak: 0.05, type: 'highpass', f: 2800 * p, bus });
        if (p > 1.05) this.tone({ f: 1900 * p, f2: 2300 * p, t: t + n / 16 + 0.08, a: 0.005, d: 0.08, peak: 0.035, bus });
        break;
      }
      case 'hum': // warm musical alpaca hum (fawn: a higher, shorter mew)
        this.tone({ f: 250 * p, f2: 292 * p, type: 'triangle', t, a: 0.12, d: 0.85 / Math.sqrt(p), peak: 0.07, vib: [5, 18], bp: [700 * p, 1.6], bus });
        break;
      case 'bleat': // low tremolo bleat rumble
        this.tone({ f: 165 * p, f2: 148 * p, type: 'sawtooth', t, a: 0.08, d: 0.6, peak: 0.045, am: [7, 0.5], lp: 900, bus });
        break;
      case 'owl': // velvety double hoot
        this.tone({ f: 380, f2: 350, t, a: 0.05, d: 0.38, peak: 0.09, lp: 900, bus });
        this.noise({ t, a: 0.05, d: 0.35, peak: 0.018, type: 'bandpass', f: 400, q: 2, bus });
        this.tone({ f: 362, f2: 330, t: t + 0.56, a: 0.06, d: 0.55, peak: 0.08, lp: 900, bus });
        break;
      case 'duck': // soft content trill
        for (let i = 0; i < 2; i++) this.tone({ f: 440, f2: 400, type: 'sawtooth', t: t + i * 0.27, a: 0.02, d: 0.22, peak: 0.03, am: [24, 0.7], bp: [1200, 4], bus });
        break;
      case 'critter':
        if (p < 1) { // capybara / badger: purr-clicks and a cozy sigh
          for (let i = 0; i < 6; i++) this.noise({ t: t + i / 11, a: 0.004, d: 0.035, peak: 0.06, type: 'bandpass', f: 520 * p, q: 2, bus });
          this.noise({ t: t + 0.65, a: 0.2, d: 0.6, peak: 0.08, type: 'lowpass', f: 650 * p, f2: 300 * p, bus, brown: true });
        } else { // otter / red panda: bright little chirps
          const n = Math.round(rand(2, 3));
          for (let i = 0; i < n; i++) this.tone({ f: 1700 * p, f2: 2300 * p, t: t + i * 0.11, a: 0.004, d: 0.07, peak: 0.035, bus });
        }
        break;
      case 'purr':
        break; // continuous, handled in apply()
    }
  }

  private birdPhrase(t: number, golden: boolean) {
    const bus = this.g!.birds;
    const pan = rand(-0.8, 0.8);
    const notes = Math.round(rand(2, 5));
    const shift = golden ? 0.75 : 1;
    for (let i = 0; i < notes; i++) {
      const f = pick(PENTATONIC) * shift;
      this.tone({ f, f2: f * rand(0.85, 1.25), t: t + i * rand(0.11, 0.17), a: 0.008, d: rand(0.06, 0.12), peak: 0.03, pan, bus });
    }
  }

  private cricket(t: number, f: number, pan: number) {
    const bus = this.g!.crickets;
    for (let i = 0; i < 3; i++) this.tone({ f, t: t + i * 0.045, a: 0.004, d: 0.025, peak: 0.012, pan, bus });
  }

  /** Wooden marimba/kalimba pluck: fundamental + 4x bar overtone + a soft mallet tick. */
  private pluck(f: number, t: number, peak: number) {
    const bus = this.g!.chimes;
    this.tone({ f, t, a: 0.004, d: 1.1, peak, bus });
    this.tone({ f: f * 4, t, a: 0.002, d: 0.18, peak: peak * 0.25, bus });
    this.noise({ t, a: 0.001, d: 0.02, peak: peak * 0.5, type: 'bandpass', f: 2500, q: 1.5, bus });
  }

  private discoveryChime(t: number) {
    this.pluck(784, t, 0.12); // G5
    this.pluck(1174.7, t + 0.13, 0.1); // D6
  }

  private befriendBloom(t: number) {
    const bus = this.g!.chimes;
    [349.2, 440, 523.3, 659.3].forEach((f, i) => { // F major add9 bloom, slow swell, long tail
      for (const det of [-4, 4]) this.tone({ f: f * 2 ** (det / 1200), type: 'triangle', t: t + i * 0.07, a: 0.35, d: 2.4, peak: 0.035, lp: 2200, pan: det / 8, bus });
    });
    this.pluck(1046.5, t + 0.34, 0.07);
  }

  // ───────────────────────────── primitives ─────────────────────────────

  private tone(o: ToneOpts) {
    const { ctx } = this.g!;
    const end = o.t + o.a + o.d;
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, o.t);
    if (o.f2) osc.frequency.exponentialRampToValueAtTime(o.f2, end);
    let node: AudioNode = osc;
    const extras: OscillatorNode[] = [];
    if (o.vib) {
      const v = ctx.createOscillator(); v.frequency.value = o.vib[0];
      const vg = ctx.createGain(); vg.gain.value = o.vib[1];
      v.connect(vg).connect(osc.detune);
      extras.push(v);
    }
    if (o.am) {
      const amp = ctx.createGain(); amp.gain.value = 1 - o.am[1];
      const v = ctx.createOscillator(); v.frequency.value = o.am[0];
      const vg = ctx.createGain(); vg.gain.value = o.am[1];
      v.connect(vg).connect(amp.gain);
      node = node.connect(amp);
      extras.push(v);
    }
    if (o.lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; node = node.connect(f); }
    if (o.bp) { const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = o.bp[0]; f.Q.value = o.bp[1]; node = node.connect(f); }
    this.out(node, o.t, o.a, o.d, o.peak, o.pan, o.bus);
    for (const s of [osc, ...extras]) { s.start(o.t); s.stop(end + 0.05); }
    osc.onended = () => osc.disconnect();
  }

  private noise(o: NoiseOpts) {
    const { ctx, pink, brown } = this.g!;
    const end = o.t + o.a + o.d;
    const src = ctx.createBufferSource();
    src.buffer = o.brown ? brown : pink;
    const f = ctx.createBiquadFilter();
    f.type = o.type; f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.f, o.t);
    if (o.f2) f.frequency.exponentialRampToValueAtTime(o.f2, end);
    this.out(src.connect(f), o.t, o.a, o.d, o.peak, o.pan, o.bus);
    src.start(o.t, rand(0, src.buffer.duration - 1));
    src.stop(end + 0.05);
    src.onended = () => src.disconnect();
  }

  /** Exponential attack/decay envelope + optional pan into a bus. */
  private out(node: AudioNode, t: number, a: number, d: number, peak: number, pan: number | undefined, bus: AudioNode) {
    const { ctx } = this.g!;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(peak, t + a);
    env.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    node.connect(env);
    if (pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; env.connect(p).connect(bus); } else env.connect(bus);
  }
}

function smooth(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** 3 s of pink (Paul Kellet filter) or brown (leaky-integrated) noise, built once per context. */
function noiseBuffer(ctx: AudioContext, kind: 'pink' | 'brown') {
  const len = ctx.sampleRate * 3;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'pink') {
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    } else {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
  }
  return buf;
}
