import { useSyncExternalStore } from 'react';
import { SPECIES, SPECIES_BY_ID, type PetZone } from '../data/species';
import { generateCoatSwatchDataUrl } from '../engine/FurShader';
import type { SanctuaryController, SanctuaryState } from '../engine/types';

/** Interruptible UI spring used across the HUD. */
export const SPRING = { type: 'spring', stiffness: 420, damping: 32 } as const;
export const SOFT_SPRING = { type: 'spring', visualDuration: 0.34, bounce: 0.12 } as const;
export const COMPASS_SPRING = { type: 'spring', stiffness: 170, damping: 16 } as const;

export const BEFRIEND_AT = 60;
export const TOTAL_SPECIES = SPECIES.length;
export const SWATCH_PX = 96;

/**
 * Subscribe to one slice of engine state. The selector must return a primitive or a reference the engine only
 * replaces on change (e.g. `s.discovered`), so components re-render only when their slice moves.
 */
export function useSanctuary<T>(engine: SanctuaryController, select: (s: SanctuaryState) => T): T {
  return useSyncExternalStore(engine.subscribe, () => select(engine.getState()));
}

export function lovesHint(zones: PetZone[]) {
  return zones.length > 2 ? 'Loves pets anywhere' : `Loves ${zones.join(' & ')}`;
}

/** Pre-warm default coat discs during idle slices so opening the Field Journal never stalls. */
export function prewarmCoatSwatches(entries: { speciesId: string; coatIndex: number }[]): () => void {
  let idx = 0;
  let cancelled = false;
  let handle: number | null = null;
  const ric = typeof window !== 'undefined' && 'requestIdleCallback' in window
    ? (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
    : null;
  const cic = typeof window !== 'undefined' && 'cancelIdleCallback' in window
    ? (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback
    : null;

  const step = () => {
    if (cancelled || idx >= entries.length) return;
    const end = Math.min(idx + 3, entries.length);
    for (; idx < end; idx++) {
      generateCoatSwatchDataUrl(entries[idx].speciesId, entries[idx].coatIndex, SWATCH_PX);
    }
    if (idx < entries.length) schedule();
  };

  const schedule = () => {
    handle = ric ? ric(step, { timeout: 600 }) : window.setTimeout(step, 80);
  };
  schedule();

  return () => {
    cancelled = true;
    if (handle !== null) {
      if (cic) cic(handle);
      else clearTimeout(handle);
    }
  };
}

/** Circular procedural fur disc rendered with the live coat shader at retina resolution. */
export function CoatDisc({ speciesId, coatIndex, size = 40, className = '' }: { speciesId: string; coatIndex: number; size?: number; className?: string }) {
  const src = generateCoatSwatchDataUrl(speciesId, coatIndex, SWATCH_PX);
  const coat = SPECIES_BY_ID[speciesId]?.coats[coatIndex];
  return (
    <span className={`block shrink-0 overflow-hidden rounded-full bg-surface-2 ring-1 ring-ink/15 ring-inset ${className}`} style={{ width: size, height: size }}>
      {src && <img src={src} alt="" draggable={false} className="size-full" />}
      {!src && coat && <span className="block size-full" style={{ background: coat.colors[0] }} />}
    </span>
  );
}
