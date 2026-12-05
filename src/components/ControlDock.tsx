import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Bell, Check, ChevronLeft, ChevronRight, Heart, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react';
import { BIOMES, SPECIES_BY_ID, type BiomeId } from '../data/species';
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
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
  transition: { duration: 0.16 },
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

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] sm:pb-4">
      <div className="relative max-w-full">
        <AnimatePresence>
          {popoverOpen && <BodyPopover engine={engine} anchor={bodyBtn} onClose={closeBody} />}
        </AnimatePresence>
        <motion.div layout transition={SPRING} style={{ borderRadius: 28 }} className="chrome-panel chrome-fade pointer-events-auto max-w-full">
          <AnimatePresence mode="wait" initial={false}>
            {pet ? (
              <motion.div key="pet" {...fade}>
                <PetDock engine={engine} speciesId={pet} bodyOpen={popoverOpen} bodyBtn={bodyBtn} onToggleBody={() => setBodyOpen((o) => !o)} />
              </motion.div>
            ) : (
              <motion.div key="roam" {...fade}>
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
      <button onClick={() => engine.callNearbyAnimals()} className={softBtn} aria-label="Call nearby animals">
        <Bell className="size-4" strokeWidth={2} aria-hidden />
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
  return (
    <div className="flex w-[min(44rem,calc(100vw-1.5rem))] flex-col gap-1 p-1.5">
      <div className="flex items-center gap-1">
        <button className={iconBtn} aria-label="Previous animal" onClick={() => engine.selectNextAnimal(-1)}>
          <ChevronLeft className="size-5" strokeWidth={2} />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <p className="truncate font-display text-[17px] leading-tight font-semibold">
            {sp.petName} <span className="font-sans text-sm font-normal text-ink/75">· {sp.name}</span>
          </p>
          <p className="truncate text-xs text-ink/75">{lovesHint(sp.favorite)}</p>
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

      <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-t border-hairline pt-1 sm:flex-nowrap">
        <CoatSwatches engine={engine} speciesId={speciesId} />
        <div className="ml-auto flex items-center gap-1">
          <button
            ref={bodyBtn}
            aria-expanded={bodyOpen}
            aria-controls="body-popover"
            onClick={onToggleBody}
            className={`${softBtn} ${bodyOpen ? 'bg-surface-2' : ''}`}
          >
            <SlidersHorizontal className="size-4" strokeWidth={2} aria-hidden />
            <span>Body</span>
          </button>
          <button className={softBtn} onClick={() => engine.triggerKeyboardPet('back')} aria-label="Stroke back (Space)">
            <kbd className="rounded border border-hairline px-1 font-mono text-[11px] font-normal text-ink/75">Space</kbd>
            <span className="hidden sm:inline">Back</span>
          </button>
          <button className={softBtn} onClick={() => engine.triggerKeyboardPet('tail')} aria-label="Stroke tail (T)">
            <kbd className="rounded border border-hairline px-1.5 font-mono text-[11px] font-normal text-ink/75">T</kbd>
            <span className="hidden sm:inline">Tail</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** Live bliss bar + bond percentage: the only part of the dock that re-renders while petting. */
function BondMeter({ engine }: E) {
  const bliss = useSanctuary(engine, (s) => s.selectedAnimal?.bliss ?? 0);
  const bond = useSanctuary(engine, (s) => s.selectedAnimal?.bond ?? 0);
  const friend = bond >= BEFRIEND_AT;
  return (
    <div className="flex shrink-0 items-center gap-2 px-1">
      <span role="meter" aria-label="Bliss" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(bliss * 100)} className="relative hidden h-1.5 w-16 overflow-hidden rounded-full bg-ink/10 sm:block">
        <motion.span className="absolute inset-0 origin-left rounded-full bg-accent" initial={false} animate={{ scaleX: bliss }} transition={SPRING} />
      </span>
      <span className="flex items-center gap-1 text-xs" title={friend ? 'Befriended' : 'Bond'}>
        <Heart className={`size-3.5 ${friend ? 'fill-accent text-accent' : 'text-ink/75'}`} strokeWidth={2} aria-hidden />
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
    if (b && sc) setTip({ name: coats[i].name, x: b.offsetLeft - sc.scrollLeft + b.offsetWidth / 2 });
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
    <div className="relative min-w-0 basis-full sm:flex-1 sm:basis-auto">
      <AnimatePresence>
        {tip && (
          <motion.span
            key="tip"
            aria-hidden
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 2 }}
            transition={{ duration: 0.12 }}
            className="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 rounded-md bg-ink px-2 py-1 text-xs font-semibold whitespace-nowrap text-surface"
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
              onClick={() => engine.setCoatVariant(i)}
              onPointerEnter={() => showTip(i)}
              onPointerLeave={() => setTip(null)}
              onFocus={() => showTip(i)}
              onBlur={() => setTip(null)}
              className="relative grid size-12 shrink-0 place-items-center rounded-full"
            >
              {on && <motion.span layoutId="active-coat" transition={SPRING} className="absolute inset-0 rounded-full border-2 border-accent" />}
              <CoatDisc speciesId={speciesId} coatIndex={i} size={40} />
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

  useEffect(() => { ref.current?.querySelector('input')?.focus(); }, []);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [anchor, onClose]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation(); // close the popover without leaving Pet Mode
    onClose();
    anchor.current?.focus();
  };

  return (
    <motion.div
      ref={ref}
      id="body-popover"
      role="dialog"
      aria-labelledby="body-popover-title"
      onKeyDown={onKey}
      initial={{ opacity: 0, y: 10, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 6, scale: 0.97 }}
      transition={SPRING}
      style={{ originY: 1 }}
      className="chrome-panel chrome-fade pointer-events-auto absolute right-0 bottom-full mb-3 w-[min(19rem,calc(100vw-1.5rem))] rounded-3xl p-4"
    >
      <div className="mb-2 flex items-center justify-between">
        <h2 id="body-popover-title" className="font-display text-base font-semibold">Body &amp; fluff</h2>
        <button
          onClick={() => engine.setBodyParams({ size: 1, chonk: 1, fluff: 1 })}
          className="flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-semibold text-ink/75 transition-colors hover:bg-surface-2 hover:text-ink"
        >
          <RotateCcw className="size-3.5" strokeWidth={2} aria-hidden /> Reset
        </button>
      </div>
      {SLIDERS.map(({ key, label, min, max }) => {
        const v = values[key];
        const id = `body-${key}`;
        return (
          <div key={key} className="py-1.5">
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
              onChange={(e) => engine.setBodyParams({ [key]: Number(e.target.value) })}
              className="brass-slider"
              style={{ '--fill': `${((v - min) / (max - min)) * 100}%` } as CSSProperties}
            />
          </div>
        );
      })}
    </motion.div>
  );
}
