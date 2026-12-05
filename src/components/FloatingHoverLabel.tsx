import { AnimatePresence, motion } from 'motion/react';
import { Hand, Heart } from 'lucide-react';
import { SPECIES_BY_ID } from '../data/species';
import type { SanctuaryController } from '../engine/types';
import { BEFRIEND_AT, SPRING, useSanctuary } from './shared';

/** Name card that floats smoothly above (or below near the top edge) whichever roaming animal is under the pointer. */
export function FloatingHoverLabel({ engine }: { engine: SanctuaryController }) {
  const mode = useSanctuary(engine, (s) => s.mode);
  const hovered = useSanctuary(engine, (s) => s.hoveredAnimal);
  const bond = useSanctuary(engine, (s) => (hovered ? s.discovered[hovered.speciesId]?.bond : undefined));
  const show = mode === 'roam' && hovered;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const clampedX = hovered ? Math.min(Math.max(hovered.screenX, 96), Math.max(96, vw - 96)) : 0;
  const flipBelow = hovered ? hovered.screenY < 132 : false;
  const clampedY = hovered ? Math.max(76, hovered.screenY) : 0;

  return (
    <AnimatePresence>
      {show && (
        <div
          key={hovered.id}
          className="pointer-events-none absolute top-0 left-0 z-10 transition-transform duration-75 ease-linear motion-reduce:transition-none"
          style={{
            transform: `translate3d(${clampedX}px, ${clampedY}px, 0) translate(${flipBelow ? '-50%, 16px' : '-50%, calc(-100% - 12px)'})`,
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.88, y: flipBelow ? -6 : 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: flipBelow ? -4 : 4 }}
            transition={SPRING}
            style={{ originY: flipBelow ? 0 : 1 }}
            className="chrome-panel rounded-2xl px-3.5 py-2 text-center whitespace-nowrap"
          >
            <p className="font-display text-[15px] leading-tight font-semibold">
              {hovered.name} <span className="font-sans text-[13px] font-normal text-ink/75">{SPECIES_BY_ID[hovered.speciesId]?.name}</span>
            </p>
            <p className="mt-0.5 flex items-center justify-center gap-1 text-xs text-ink/75">
              {bond === undefined ? (
                <><Hand className="size-3.5" strokeWidth={2} aria-hidden /> Click to pet</>
              ) : (
                <>
                  <Heart className={`size-3.5 ${bond >= BEFRIEND_AT ? 'fill-accent text-accent' : ''}`} strokeWidth={2} aria-hidden />
                  {bond >= BEFRIEND_AT ? 'Befriended' : 'Bond'} <span className="font-mono tabular-nums">{Math.round(bond)}%</span>
                </>
              )}
            </p>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
