import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Heart, Sparkles } from 'lucide-react';
import { SPECIES_BY_ID } from '../data/species';
import type { SanctuaryController } from '../engine/types';
import { CoatDisc, SOFT_SPRING } from './shared';

interface Toast { id: number; kind: 'discovered' | 'befriended'; speciesId: string; coatIndex: number }
let seq = 0;

/** Archival stamp queue that drops in below the header when a species is first met or befriended. */
export function DiscoveryToast({ engine, onOpenJournal }: { engine: SanctuaryController; onOpenJournal: (speciesId: string) => void }) {
  const [queue, setQueue] = useState<Toast[]>([]);
  const toast = queue[0] ?? null;

  useEffect(() => engine.onEvent((e) => {
    if (e.type !== 'discovered' && e.type !== 'befriended') return;
    const sel = engine.getState().selectedAnimal;
    const coatIndex = sel?.speciesId === e.speciesId ? sel.coatIndex : engine.getAnimalsSummary().find((a) => a.speciesId === e.speciesId)?.coatIndex ?? 0;
    setQueue((q) => [...q.slice(-2), { id: ++seq, kind: e.type, speciesId: e.speciesId, coatIndex }]);
  }), [engine]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setQueue((q) => q.slice(1)), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const sp = toast ? SPECIES_BY_ID[toast.speciesId] : null;
  return (
    <div role="status" aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[max(calc(env(safe-area-inset-top)+4rem),4.25rem)] z-20 flex justify-center px-3 sm:top-20">
      <AnimatePresence mode="wait">
        {toast && sp && (
          <motion.button
            key={toast.id}
            type="button"
            onClick={() => {
              const id = toast.speciesId;
              setQueue((q) => q.slice(1));
              onOpenJournal(id);
            }}
            aria-label={`${toast.kind === 'befriended' ? 'Befriended' : 'New Field Journal entry'}: ${sp.petName} the ${sp.name}. Click to open journal.`}
            initial={{ opacity: 0, y: -14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            transition={SOFT_SPRING}
            className="chrome-panel pointer-events-auto flex max-w-full cursor-pointer items-center gap-3 rounded-2xl py-2.5 pr-4 pl-2.5 text-left"
          >
            <CoatDisc speciesId={sp.id} coatIndex={toast.coatIndex} size={44} />
            <div className="min-w-0">
              <p className="truncate font-display text-base leading-tight font-semibold">
                {sp.petName} <span className="font-sans text-sm font-normal text-ink/75">· {sp.name}</span>
              </p>
              <p className="truncate text-sm text-ink/75 italic">{sp.latin}</p>
            </div>
            <motion.span
              initial={{ scale: 1.35, rotate: -14, opacity: 0 }}
              animate={{ scale: 1, rotate: -4, opacity: 1 }}
              transition={{ ...SOFT_SPRING, delay: 0.14 }}
              className="ml-1 flex shrink-0 items-center gap-1 rounded-full border-[1.5px] border-accent px-2 py-0.5 text-xs font-semibold"
            >
              {toast.kind === 'befriended'
                ? <><Heart className="size-3 fill-accent text-accent" strokeWidth={2} aria-hidden /> Befriended</>
                : <><Sparkles className="size-3 text-accent" strokeWidth={2} aria-hidden /> New entry</>}
            </motion.span>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
