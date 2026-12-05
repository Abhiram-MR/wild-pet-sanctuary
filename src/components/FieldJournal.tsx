import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Award, Check, Compass, Hand, Heart, X } from 'lucide-react';
import { BIOMES, SPECIES, type BiomeId, type SpeciesDef } from '../data/species';
import type { DiscoveryRecord, SanctuaryController } from '../engine/types';
import { BEFRIEND_AT, CoatDisc, SOFT_SPRING, SPRING, TOTAL_SPECIES, lovesHint, useSanctuary } from './shared';

type Filter = 'all' | BiomeId;
const TABS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'meadow', label: 'Meadow' },
  { id: 'woodland', label: 'Woodland' },
  { id: 'ridge', label: 'Ridge' },
  { id: 'pond', label: 'Pond' },
];
const BIOME_IDS = Object.keys(BIOMES) as BiomeId[];

const listVariants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.025 } },
};
const itemVariants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: SOFT_SPRING },
};

interface Props {
  engine: SanctuaryController;
  open: boolean;
  focusSpeciesId?: string | null;
  onClose: () => void;
}

/** Archival right-hand drawer: discovery progress plus one entry per species. */
export function FieldJournal({ engine, open, focusSpeciesId, onClose }: Props) {
  return (
    <AnimatePresence>
      {open && <Drawer key="journal" engine={engine} focusSpeciesId={focusSpeciesId} onClose={onClose} />}
    </AnimatePresence>
  );
}

function Drawer({ engine, focusSpeciesId, onClose }: Omit<Props, 'open'>) {
  const discovered = useSanctuary(engine, (s) => s.discovered);
  const [filter, setFilter] = useState<Filter>('all');
  const panel = useRef<HTMLElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(true);
  // Coat each species currently wears (read once per opening).
  const coats = useMemo(() => Object.fromEntries(engine.getAnimalsSummary().map((a) => [a.speciesId, a.coatIndex])), [engine]);

  const met = Object.keys(discovered).length;
  const friends = Object.values(discovered).filter((d) => d.bond >= BEFRIEND_AT).length;
  const allBefriended = friends === TOTAL_SPECIES;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeBtn.current?.focus();
    return () => { if (restoreFocus.current) previous?.focus?.(); };
  }, []);

  // Capture-phase Escape handler ensures closing the Journal never leaks to SanctuaryEngine's window listener.
  useEffect(() => {
    const onEsc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', onEsc, { capture: true });
    return () => window.removeEventListener('keydown', onEsc, { capture: true });
  }, [onClose]);

  // If opened from a DiscoveryToast, scroll cleanly to that specimen card.
  useEffect(() => {
    if (!focusSpeciesId) return;
    setFilter('all');
    const raf = requestAnimationFrame(() => {
      document.getElementById(`journal-entry-${focusSpeciesId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    return () => cancelAnimationFrame(raf);
  }, [focusSpeciesId]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !panel.current) return;
    const f = panel.current.querySelectorAll<HTMLElement>('button:not([disabled]):not([tabindex="-1"])');
    const first = f[0], last = f[f.length - 1];
    if (!first || !last) return;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  // Jumping to an animal hands focus to the scene so Space / T pet right away (on the Journal button they wouldn't).
  const go = (speciesId: string) => {
    restoreFocus.current = false;
    document.querySelector<HTMLElement>('main canvas')?.focus({ preventScroll: true });
    onClose();
    engine.selectSpecies(speciesId);
  };

  const scrollToSpecies = (speciesId: string) => {
    setFilter('all');
    requestAnimationFrame(() => {
      document.getElementById(`journal-entry-${speciesId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const groups = BIOME_IDS.filter((b) => filter === 'all' || filter === b);

  return (
    <div className="pointer-events-auto absolute inset-0 z-40">
      <motion.div
        aria-hidden
        className="absolute inset-0 bg-scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={onClose}
      />
      <motion.aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="journal-title"
        onKeyDown={onKey}
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={SPRING}
        className="chrome-panel chrome-fade absolute inset-y-0 right-0 flex w-full max-w-[26rem] flex-col"
      >
        <div className="px-5 pt-[max(env(safe-area-inset-top),1.25rem)]">
          <div className="flex items-center justify-between">
            <h2 id="journal-title" className="font-display text-2xl font-semibold tracking-tight">Field Journal</h2>
            <button ref={closeBtn} onClick={onClose} aria-label="Close Field Journal" className="grid size-10 place-items-center rounded-full text-ink/75 transition-colors hover:bg-surface-2 hover:text-ink">
              <X className="size-5" strokeWidth={2} />
            </button>
          </div>

          {/* Interactive Provenance ribbon: one stitch per species, in catalog order. */}
          <div className="mt-3 flex gap-[3px]" role="group" aria-label="Species discovery ribbon">
            {SPECIES.map((sp) => {
              const d = discovered[sp.id];
              const status = !d ? 'Unmet' : d.bond >= BEFRIEND_AT ? `Befriended (${Math.round(d.bond)}%)` : `Met (${Math.round(d.bond)}%)`;
              return (
                <button
                  key={sp.id}
                  type="button"
                  title={`${sp.petName} (${sp.name}) — ${status}`}
                  aria-label={`${sp.petName} (${sp.name}): ${status}`}
                  onClick={() => scrollToSpecies(sp.id)}
                  className={`h-2 flex-1 rounded-full transition-transform hover:scale-y-125 ${!d ? 'bg-ink/10' : d.bond >= BEFRIEND_AT ? 'bg-accent' : 'bg-ink/55'}`}
                />
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between gap-2 text-sm text-ink/75">
            <p>
              <span className="font-mono tabular-nums">{met}</span> of <span className="font-mono tabular-nums">{TOTAL_SPECIES}</span> met ·{' '}
              <span className="font-mono tabular-nums">{friends}</span> befriended
            </p>
            {allBefriended && (
              <span className="flex items-center gap-1 rounded-full border border-accent px-2 py-0.5 text-xs font-semibold text-accent">
                <Award className="size-3" strokeWidth={2.2} aria-hidden /> Complete Ledger
              </span>
            )}
          </div>
          {met === 0 && (
            <p className="mt-2 rounded-2xl bg-surface-2 px-3 py-2 text-xs leading-relaxed text-ink/75">
              Wander the meadow and click any creature—or press Find below—to log your first specimen.
            </p>
          )}

          <div role="tablist" aria-label="Biome" className="mt-4 flex gap-1 border-b border-hairline">
            {TABS.map(({ id, label }) => {
              const on = filter === id;
              return (
                <button
                  key={id}
                  role="tab"
                  id={`journal-tab-${id}`}
                  aria-selected={on}
                  aria-controls="journal-panel"
                  tabIndex={on ? 0 : -1}
                  onClick={() => setFilter(id)}
                  onKeyDown={(e) => {
                    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                    if (!d) return;
                    const i = (TABS.findIndex((t) => t.id === filter) + d + TABS.length) % TABS.length;
                    setFilter(TABS[i].id);
                    (e.currentTarget.parentElement?.children[i] as HTMLElement | undefined)?.focus();
                  }}
                  className={`relative h-10 px-2.5 text-sm font-semibold transition-colors ${on ? 'text-ink' : 'text-ink/75 hover:text-ink'}`}
                >
                  {label}
                  {on && <motion.span layoutId="journal-tab" transition={SPRING} className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-accent" />}
                </button>
              );
            })}
          </div>
        </div>

        <div id="journal-panel" role="tabpanel" aria-labelledby={`journal-tab-${filter}`} className="journal-scroll flex-1 overflow-y-auto px-5 pt-4 pb-[max(env(safe-area-inset-bottom),1.5rem)]">
          <motion.div key={filter} variants={listVariants} initial="hidden" animate="show">
            {groups.map((b) => (
              <section key={b} aria-labelledby={`journal-${b}`} className="mb-6">
                <h3 id={`journal-${b}`} className="mb-2 flex items-baseline gap-2 font-display text-base font-semibold">
                  {BIOMES[b].name}
                  <span className="font-mono text-xs font-normal tabular-nums text-ink/75">{BIOMES[b].bearing}</span>
                </h3>
                <ul className="flex flex-col gap-2">
                  {SPECIES.filter((sp) => sp.biome === b).map((sp) => (
                    <motion.li key={sp.id} id={`journal-entry-${sp.id}`} variants={itemVariants}>
                      {discovered[sp.id]
                        ? <MetEntry sp={sp} rec={discovered[sp.id]} coatIndex={coats[sp.id] ?? 0} highlighted={focusSpeciesId === sp.id} onPet={() => go(sp.id)} />
                        : <UnmetEntry sp={sp} onFind={() => go(sp.id)} />}
                    </motion.li>
                  ))}
                </ul>
              </section>
            ))}
          </motion.div>
        </div>
      </motion.aside>
    </div>
  );
}

const entryBtn = 'flex h-9 items-center gap-1.5 rounded-full border border-hairline px-3 text-sm font-semibold transition-colors hover:bg-surface';

function MetEntry({ sp, rec, coatIndex, highlighted, onPet }: { sp: SpeciesDef; rec: DiscoveryRecord; coatIndex: number; highlighted: boolean; onPet: () => void }) {
  const bond = Math.round(rec.bond);
  const friend = bond >= BEFRIEND_AT;
  return (
    <article className={`rounded-2xl bg-surface-2 p-3.5 select-text ${highlighted ? 'ring-2 ring-accent' : ''}`}>
      <div className="flex items-start gap-3">
        <CoatDisc speciesId={sp.id} coatIndex={coatIndex} size={48} />
        <div className="min-w-0 flex-1">
          <h4 className="font-display text-[17px] leading-tight font-semibold">
            {sp.petName} <span className="font-sans text-sm font-normal text-ink/75">· {sp.name}</span>
          </h4>
          <p className="text-sm text-ink/75 italic">{sp.latin}</p>
        </div>
        {friend && (
          <span className="flex shrink-0 -rotate-3 items-center gap-1 rounded-full border-[1.5px] border-accent px-2 py-0.5 text-xs font-semibold">
            <Check className="size-3 text-accent" strokeWidth={3} aria-hidden /> Befriended
          </span>
        )}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Heart className={`size-3.5 shrink-0 ${friend ? 'fill-accent text-accent' : 'text-ink/75'}`} strokeWidth={2} aria-hidden />
        <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-ink/10" role="meter" aria-label="Bond" aria-valuemin={0} aria-valuemax={100} aria-valuenow={bond}>
          <motion.span
            className="absolute inset-0 origin-left rounded-full bg-accent"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: bond / 100 }}
            transition={SOFT_SPRING}
          />
          <span className="absolute inset-y-0 w-px bg-ink/40" style={{ left: `${BEFRIEND_AT}%` }} />
        </span>
        <span className="w-10 text-right font-mono text-xs tabular-nums">{bond}%</span>
      </div>
      <p className="mt-2.5 flex items-center gap-1.5 text-sm text-ink/75">
        <Hand className="size-3.5" strokeWidth={2} aria-hidden /> {lovesHint(sp.favorite)}
      </p>
      <p className="mt-1.5 text-sm leading-relaxed">{sp.journal}</p>
      <button onClick={onPet} className={`${entryBtn} mt-3`}>
        <Hand className="size-4" strokeWidth={2} aria-hidden /> Pet now
      </button>
    </article>
  );
}

function UnmetEntry({ sp, onFind }: { sp: SpeciesDef; onFind: () => void }) {
  return (
    <article className="flex items-center gap-3 rounded-2xl border border-dashed border-hairline p-3.5">
      <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-full bg-ink/[0.07] text-ink/55">
        <Compass className="size-5" strokeWidth={1.75} />
      </span>
      <div className="min-w-0 flex-1">
        <h4 className="font-display text-[15px] leading-tight font-semibold text-ink/75">{sp.name}</h4>
        <p className="text-sm text-ink/75">
          Roaming in {BIOMES[sp.biome].name} <span className="font-mono text-xs tabular-nums">{BIOMES[sp.biome].bearing}</span>
        </p>
      </div>
      <button onClick={onFind} className={entryBtn} aria-label={`Find the ${sp.name} in the sanctuary`}>
        <Compass className="size-4" strokeWidth={2} aria-hidden /> Find
      </button>
    </article>
  );
}
