import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Bell, Check, ChevronLeft, ChevronRight, Hand, Heart, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react';
import { BIOMES, SPECIES_BY_ID, type BiomeId, type PetZone } from '../data/species';
import type { SanctuaryController } from '../engine/types';
import { BEFRIEND_AT, CoatDisc, SOFT_SPRING, SPRING, lovesHint, useSanctuary } from './shared';

type E = { engine: SanctuaryController };

const BIOME_ORDER: { id: BiomeId; short: string }[] = [
  { id: 'meadow', short: 'Meadow' },
  { id: 'woodland', short: 'Woodland' },
  { id: 'ridge', short: 'Ridge' },
  { id: 'pond', short: 'Pond' },
];
const fade = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 },
  transition: { duration: 0.15 },
};
const iconBtn = 'grid size-10 shrink-0 place-items-center rounded-full text-ink/75 transition-colors hover:bg-surface-2 hover:text-ink';
const softBtn = 'flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors hover:bg-surface-2';

/** Bottom-centre contextual dock: biome jumps in Roam Mode, coat/body/petting controls in Pet Mode. */
export function ControlDock({ engine }: E) {
  const mode = useSanctuary(engine, (s) => s.mode);
  const speciesId = useSanctuary(engine, (s) => s.selectedAnimal?.speciesId ?? null);
  const [bodyOpen, setBodyOpen] = useState(false);
  const closeBody = useCallback(() => setBodyOpen(false), []);
  const bodyBtn = useRef<HTMLButtonElement>(null);
  const pet = mode === 'pet' && speciesId ? speciesId : null;
  const popoverOpen = bodyOpen && !!pet;

  // Reset popover cleanly whenever leaving Pet Mode.
  useEffect(() => {
    if (!pet) setBodyOpen(false);
  }, [pet]);

  // First-use contextual gestures: quietly recedes once the visitor interacts.
  const [roamCue, setRoamCue] = useState(true);
  const [petCue, setPetCue] = useState(true);
  const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

  useEffect(() => {
    if (pet) setRoamCue(false);
  }, [pet]);
  useEffect(() => {
    if (!roamCue) return;
    const t = setTimeout(() => setRoamCue(false), 9000);
    return () => clearTimeout(t);
  }, [roamCue]);
  useEffect(() => engine.onEvent((e) => {
    if (e.type === 'strokeStart') setPetCue(false);
  }), [engine]);

  const cueText = popoverOpen
    ? null
    : pet
      ? petCue
        ? isTouch
          ? 'Drag across fur to pet · Two fingers to orbit'
          : 'Glide or drag across fur to pet · Right-drag to orbit'
        : null
      : roamCue
        ? isTouch
          ? 'Drag to explore · Tap any creature to pet'
          : 'Drag to explore · Click any creature to pet'
        : null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] sm:pb-4">
      <div className="relative max-w-full">
        <AnimatePresence>
          {cueText && (
            <motion.div
              key={pet ? 'pet-cue' : 'roam-cue'}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={SOFT_SPRING}
              className="pointer-events-none absolute bottom-full left-1/2 mb-2.5 flex -translate-x-1/2 items-center gap-2 rounded-full bg-surface px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap text-ink/80 shadow-elev"
            >
              {pet && (
                <motion.span
                  aria-hidden
                  animate={{ x: [-2, 3, -2] }}
                  transition={{ repeat: Infinity, duration: 1.8, ease: 'easeInOut' }}
                  className="inline-flex text-accent"
                >
                  <Hand className="size-3.5" strokeWidth={2} />
                </motion.span>
              )}
              <span>{cueText}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {popoverOpen && <BodyPopover engine={engine} anchor={bodyBtn} onClose={closeBody} />}
        </AnimatePresence>

        <motion.div layout transition={SOFT_SPRING} style={{ borderRadius: 28 }} className="chrome-panel chrome-fade pointer-events-auto max-w-full">
          <AnimatePresence mode="wait" initial={false}>
            {pet ? (
              <motion.div key="pet" layout="position" {...fade}>
                <PetDock engine={engine} speciesId={pet} bodyOpen={popoverOpen} bodyBtn={bodyBtn} onToggleBody={() => setBodyOpen((o) => !o)} />
              </motion.div>
            ) : (
              <motion.div key="roam" layout="position" {...fade}>
                <RoamDock engine={engine} />
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>
    </div>
  );
}

// ───────────────────────────── Roam ─────────────────────────────

function RoamDock({ engine }: E) {
  const active = useSanctuary(engine, (s) => s.activeBiome);
  const [ringKey, setRingKey] = useState(0);

  const meetFriend = () => {
    const s = engine.getState();
    const here = engine.getAnimalsSummary().filter((a) => a.biome === s.activeBiome);
    const fresh = here.find((a) => !s.discovered[a.speciesId]);
    if (fresh) engine.selectAnimal(fresh.id);
    else engine.selectNextAnimal(1); // nearest to the view centre
  };

  return (
    <div className="flex items-center gap-1.5 p-1.5">
      <div role="group" aria-label="Fly to biome" className="flex items-center gap-0.5 rounded-full bg-surface-2 p-1">
        {BIOME_ORDER.map(({ id, short }) => {
          const on = active === id;
          return (
            <button
              key={id}
              aria-pressed={on}
              aria-label={BIOMES[id].name}
              title={BIOMES[id].name}
              onClick={() => engine.flyToBiome(id)}
              className={`relative flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold transition-colors ${on ? 'text-surface' : 'text-ink/75 hover:text-ink'}`}
            >
              {on && <motion.span layoutId="active-biome" transition={SPRING} className="absolute inset-0 rounded-full bg-ink" />}
              <span className="relative font-mono text-xs tabular-nums">{BIOMES[id].bearing}</span>
              <span className="relative hidden sm:inline">{short}</span>
            </button>
          );
        })}
      </div>
      <button
        onClick={() => {
          setRingKey((k) => k + 1);
          engine.callNearbyAnimals();
        }}
        className={softBtn}
        aria-label="Call nearby animals"
        title="Call nearby animals"
      >
        <motion.span
          key={ringKey}
          animate={ringKey > 0 ? { rotate: [0, -18, 16, -10, 6, 0] } : undefined}
          transition={{ duration: 0.55 }}
          className="inline-flex"
        >
          <Bell className="size-4" strokeWidth={2} aria-hidden />
        </motion.span>
        <span className="hidden md:inline">Call nearby</span>
      </button>
      <motion.button
        whileHover={{ scale: 1.03 }}
        whileTap={{ scale: 0.96 }}
        transition={SPRING}
        onClick={meetFriend}
        className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent"
      >
        <Sparkles className="size-4" strokeWidth={2} aria-hidden />
        <span>Meet a friend</span>
      </motion.button>
    </div>
  );
}

// ───────────────────────────── Pet ─────────────────────────────

interface PetProps extends E {
  speciesId: string;
  bodyOpen: boolean;
  bodyBtn: RefObject<HTMLButtonElement | null>;
  onToggleBody: () => void;
}

function PetDock({ engine, speciesId, bodyOpen, bodyBtn, onToggleBody }: PetProps) {
  const sp = SPECIES_BY_ID[speciesId];
  const coatIndex = useSanctuary(engine, (s) => s.selectedAnimal?.coatIndex ?? 0);
  const bodyDirty = useSanctuary(engine, (s) => {
    const a = s.selectedAnimal;
    return !!a && (Math.abs(a.size - 1) > 0.005 || Math.abs(a.chonk - 1) > 0.005 || Math.abs(a.fluff - 1) > 0.005);
  });
  const activeCoat = sp.coats[coatIndex]?.name ?? '';

  return (
    <div className="flex w-[min(44rem,calc(100vw-1.5rem))] flex-col gap-1 p-1.5">
      <div className="flex items-center gap-1">
        <button className={iconBtn} aria-label="Previous animal" onClick={() => engine.selectNextAnimal(-1)}>
          <ChevronLeft className="size-5" strokeWidth={2} />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate font-display text-[17px] leading-tight font-semibold">
            {sp.petName} <span className="font-sans text-sm font-normal text-ink/75">· {sp.name}</span>
            {activeCoat && <span className="hidden font-sans text-xs font-normal text-ink/60 md:inline"> · {activeCoat}</span>}
          </p>
          <PetZoneHint engine={engine} favorite={sp.favorite} />
        </div>
        <BondMeter engine={engine} />
        <button className={iconBtn} aria-label="Next animal" onClick={() => engine.selectNextAnimal(1)}>
          <ChevronRight className="size-5" strokeWidth={2} />
        </button>
        <button className={`${softBtn} ml-0.5`} onClick={() => engine.exitPetMode()} aria-label="Back to sanctuary (Escape)">
          <ArrowLeft className="size-4" strokeWidth={2} aria-hidden />
          <span className="hidden sm:inline">Sanctuary</span>
          <kbd className="hidden rounded border border-hairline px-1 font-mono text-[11px] font-normal text-ink/75 md:inline">Esc</kbd>
        </button>
      </div>

      <div className="flex flex-nowrap items-center gap-x-1 border-t border-hairline pt-1">
        <CoatSwatches engine={engine} speciesId={speciesId} />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            ref={bodyBtn}
            aria-expanded={bodyOpen}
            aria-controls="body-popover"
            onClick={onToggleBody}
            className={`relative ${softBtn} ${bodyOpen ? 'bg-surface-2' : ''}`}
          >
            <SlidersHorizontal className="size-4" strokeWidth={2} aria-hidden />
            <span>Body</span>
            {bodyDirty && <span aria-hidden className="size-1.5 rounded-full bg-accent" />}
          </button>
          <button className={`hidden sm:flex ${softBtn}`} onClick={() => engine.triggerKeyboardPet('back')} aria-label="Stroke back (Space)">
            <kbd className="rounded border border-hairline px-1 font-mono text-[11px] font-normal text-ink/75">Space</kbd>
            <span>Back</span>
          </button>
          <button className={`hidden sm:flex ${softBtn}`} onClick={() => engine.triggerKeyboardPet('tail')} aria-label="Stroke tail (T)">
            <kbd className="rounded border border-hairline px-1.5 font-mono text-[11px] font-normal text-ink/75">T</kbd>
            <span>Tail</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** Live zone feedback: highlights when stroking one of the animal's favourite zones. */
function PetZoneHint({ engine, favorite }: E & { favorite: PetZone[] }) {
  const isPetting = useSanctuary(engine, (s) => !!s.selectedAnimal?.isPetting);
  const zone = useSanctuary(engine, (s) => s.selectedAnimal?.petZone ?? null);
  const sweet = isPetting && !!zone && favorite.includes(zone);
  const key = sweet ? `sweet-${zone}` : isPetting && zone ? `pet-${zone}` : 'idle';

  return (
    <div className="h-4 overflow-hidden">
      <AnimatePresence mode="wait" initial={false}>
        <motion.p
          key={key}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.14 }}
          className={`flex items-center gap-1 truncate text-xs ${sweet ? 'font-semibold text-accent' : 'text-ink/75'}`}
        >
          {sweet ? (
            <>
              <Sparkles className="size-3 shrink-0" strokeWidth={2.2} aria-hidden />
              <span>Sweet spot · {zone}</span>
            </>
          ) : isPetting && zone ? (
            <span>Stroking {zone} · {lovesHint(favorite).toLowerCase()}</span>
          ) : (
            <span>{lovesHint(favorite)}</span>
          )}
        </motion.p>
      </AnimatePresence>
    </div>
  );
}

/** Live bliss bar + bond percentage: pulses gently on bliss peaks and befriending. */
function BondMeter({ engine }: E) {
  const bliss = useSanctuary(engine, (s) => s.selectedAnimal?.bliss ?? 0);
  const bond = useSanctuary(engine, (s) => s.selectedAnimal?.bond ?? 0);
  const [pulseKey, setPulseKey] = useState(0);
  const friend = bond >= BEFRIEND_AT;
  const blissPct = Math.round(bliss * 100);
  const moodLabel = blissPct >= 80 ? 'blissful' : blissPct >= 45 ? 'content' : 'relaxed';

  useEffect(() => engine.onEvent((e) => {
    if (e.type === 'blissPeak' || e.type === 'befriended') setPulseKey((k) => k + 1);
  }), [engine]);

  return (
    <div className="flex shrink-0 items-center gap-2 px-1">
      <span
        role="meter"
        aria-label="Bliss"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={blissPct}
        aria-valuetext={`${blissPct}%, ${moodLabel}`}
        className="relative block h-1.5 w-10 overflow-hidden rounded-full bg-ink/10 sm:w-16"
      >
        <motion.span className="absolute inset-0 origin-left rounded-full bg-accent" initial={false} animate={{ scaleX: bliss }} transition={SPRING} />
      </span>
      <span className="flex items-center gap-1 text-xs" title={bond >= 95 ? 'Devoted' : friend ? 'Befriended' : 'Warming up'}>
        <motion.span
          key={pulseKey}
          animate={pulseKey > 0 ? { scale: [1, 1.32, 1] } : undefined}
          transition={SOFT_SPRING}
          className="inline-flex"
        >
          <Heart className={`size-3.5 ${friend ? 'fill-accent text-accent' : 'text-ink/75'}`} strokeWidth={2} aria-hidden />
        </motion.span>
        <span className="sr-only">{friend ? 'Befriended, bond' : 'Bond'}</span>
        <span className="font-mono tabular-nums">{bond}%</span>
      </span>
    </div>
  );
}

function CoatSwatches({ engine, speciesId }: E & { speciesId: string }) {
  const coatIndex = useSanctuary(engine, (s) => s.selectedAnimal?.coatIndex ?? 0);
  const coats = SPECIES_BY_ID[speciesId].coats;
  const btns = useRef<(HTMLButtonElement | null)[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ name: string; x: number } | null>(null);

  const showTip = (i: number) => {
    const b = btns.current[i], sc = scroller.current;
    if (b && sc) {
      const raw = b.offsetLeft - sc.scrollLeft + b.offsetWidth / 2;
      const clamped = Math.min(Math.max(raw, 44), Math.max(44, sc.clientWidth - 44));
      setTip({ name: coats[i].name, x: clamped });
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation(); // keep arrows from also cycling animals
    const i = (coatIndex + d + coats.length) % coats.length;
    engine.setCoatVariant(i);
    btns.current[i]?.focus();
  };

  return (
    <div className="relative min-w-0 flex-1">
      <AnimatePresence>
        {tip && (
          <motion.span
            key="tip"
            aria-hidden
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 2 }}
            transition={{ duration: 0.12 }}
            className="pointer-events-none absolute bottom-full z-20 mb-1 -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-xs font-semibold whitespace-nowrap text-surface"
            style={{ left: tip.x }}
          >
            {tip.name}
          </motion.span>
        )}
      </AnimatePresence>
      <div
        ref={scroller}
        role="radiogroup"
        aria-label="Coat"
        onKeyDown={onKey}
        onScroll={() => setTip(null)}
        className="swatch-scroll flex gap-1 overflow-x-auto p-1"
      >
        {coats.map((c, i) => {
          const on = i === coatIndex;
          return (
            <motion.button
              key={c.name}
              ref={(el) => { btns.current[i] = el; }}
              role="radio"
              aria-checked={on}
              aria-label={c.name}
              tabIndex={on ? 0 : -1}
              whileHover={{ scale: 1.07 }}
              whileTap={{ scale: 0.93 }}
              transition={SPRING}
              onClick={() => {
                engine.setCoatVariant(i);
                showTip(i);
              }}
              onPointerEnter={() => showTip(i)}
              onPointerLeave={() => setTip(null)}
              onFocus={() => showTip(i)}
              onBlur={() => setTip(null)}
              className="relative grid size-11 shrink-0 place-items-center rounded-full sm:size-12"
            >
              {on && <motion.span layoutId="active-coat" transition={SPRING} className="absolute inset-0 rounded-full border-2 border-accent" />}
              <CoatDisc speciesId={speciesId} coatIndex={i} size={38} />
              <AnimatePresence>
                {on && (
                  <motion.span
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    exit={{ scale: 0 }}
                    transition={SOFT_SPRING}
                    className="absolute -top-0.5 -right-0.5 grid size-[18px] place-items-center rounded-full bg-accent text-on-accent"
                  >
                    <Check className="size-3" strokeWidth={3} aria-hidden />
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────────── Body & fluff popover ─────────────────────────────

const SLIDERS = [
  { key: 'size', label: 'Size', min: 0.7, max: 1.4 },
  { key: 'chonk', label: 'Chonk', min: 0.75, max: 1.45 },
  { key: 'fluff', label: 'Fluff', min: 0.4, max: 1.8 },
] as const;

function BodyPopover({ engine, anchor, onClose }: E & { anchor: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const values = {
    size: useSanctuary(engine, (s) => s.selectedAnimal?.size ?? 1),
    chonk: useSanctuary(engine, (s) => s.selectedAnimal?.chonk ?? 1),
    fluff: useSanctuary(engine, (s) => s.selectedAnimal?.fluff ?? 1),
  };
  const isDefault = Math.abs(values.size - 1) < 0.005 && Math.abs(values.chonk - 1) < 0.005 && Math.abs(values.fluff - 1) < 0.005;

  useEffect(() => { ref.current?.querySelector('input')?.focus(); }, []);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
      anchor.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('keydown', onEsc, { capture: true });
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', onEsc, { capture: true });
    };
  }, [anchor, onClose]);

  return (
    <motion.div
      ref={ref}
      id="body-popover"
      role="dialog"
      aria-labelledby="body-popover-title"
      initial={{ opacity: 0, y: 10, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.97 }}
      transition={SPRING}
      style={{ originY: 1 }}
      className="chrome-panel chrome-fade pointer-events-auto absolute right-0 bottom-full z-30 mb-2 w-[min(18.5rem,calc(100vw-1.5rem))] rounded-3xl p-3.5 sm:mb-3 sm:p-4"
    >
      <div className="mb-1.5 flex items-center justify-between">
        <h2 id="body-popover-title" className="font-display text-base font-semibold">Body &amp; fluff</h2>
        <button
          disabled={isDefault}
          onClick={() => engine.setBodyParams({ size: 1, chonk: 1, fluff: 1 })}
          className="flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-ink/75 transition-colors hover:bg-surface-2 hover:text-ink disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
        >
          <RotateCcw className="size-3.5" strokeWidth={2} aria-hidden /> Reset
        </button>
      </div>
      {SLIDERS.map(({ key, label, min, max }) => {
        const v = values[key];
        const id = `body-${key}`;
        const home = ((1 - min) / (max - min)) * 100;
        return (
          <div key={key} className="py-1 sm:py-1.5">
            <div className="flex items-baseline justify-between text-sm">
              <label htmlFor={id} className="font-semibold">{label}</label>
              <output htmlFor={id} className="font-mono text-xs tabular-nums text-ink/75">{v.toFixed(2)}×</output>
            </div>
            <input
              id={id}
              type="range"
              min={min}
              max={max}
              step={0.01}
              value={v}
              title={`Double-click to reset ${label.toLowerCase()} to 1.00×`}
              onDoubleClick={() => engine.setBodyParams({ [key]: 1 })}
              onChange={(e) => engine.setBodyParams({ [key]: Number(e.target.value) })}
              className="brass-slider"
              style={{ '--fill': `${((v - min) / (max - min)) * 100}%`, '--home': `${home}%` } as CSSProperties}
            />
          </div>
        );
      })}
    </motion.div>
  );
}
