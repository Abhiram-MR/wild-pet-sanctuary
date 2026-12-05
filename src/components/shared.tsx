import { useSyncExternalStore } from 'react';
import { SPECIES, SPECIES_BY_ID, type PetZone } from '../data/species';
import { generateCoatSwatchDataUrl } from '../engine/FurShader';
import type { SanctuaryController, SanctuaryState } from '../engine/types';

/** Interruptible UI spring used across the HUD. */
export const SPRING = { type: 'spring', stiffness: 420, damping: 32 } as const;
export const SOFT_SPRING = { type: 'spring', visualDuration: 0.32, bounce: 0.18 } as const;

export const BEFRIEND_AT = 60;
export const TOTAL_SPECIES = SPECIES.length;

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

/** Circular procedural fur disc rendered with the live coat shader. */
export function CoatDisc({ speciesId, coatIndex, size = 40, className = '' }: { speciesId: string; coatIndex: number; size?: number; className?: string }) {
  const src = generateCoatSwatchDataUrl(speciesId, coatIndex, 64);
  const coat = SPECIES_BY_ID[speciesId]?.coats[coatIndex];
  return (
    <span className={`block shrink-0 overflow-hidden rounded-full bg-surface-2 ${className}`} style={{ width: size, height: size }}>
      {src && <img src={src} alt="" draggable={false} className="size-full" />}
      {!src && coat && <span className="block size-full" style={{ background: coat.colors[0] }} />}
    </span>
  );
}
