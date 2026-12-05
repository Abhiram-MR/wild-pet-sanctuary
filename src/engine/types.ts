import type { BiomeId, PetZone } from '../data/species';

export type { BiomeId, PetZone };
export type SanctuaryMode = 'roam' | 'pet';
export type LightingMode = 'daylight' | 'golden' | 'moonlight';
export type AgentState = 'roaming' | 'resting' | 'curious' | 'focused';

export interface HoveredAnimal {
  id: string;
  speciesId: string;
  name: string;
  biome: BiomeId;
  /** CSS pixels relative to the canvas, anchored just above the head. */
  screenX: number;
  screenY: number;
}

export interface SelectedAnimal {
  id: string;
  speciesId: string;
  coatIndex: number;
  size: number;
  chonk: number;
  fluff: number;
  /** 0..1 momentary contentment. */
  bliss: number;
  /** 0..100 persistent affection for this species. */
  bond: number;
  isPetting: boolean;
  /** 0..1 smoothed stroke speed * pressure, handy for purr/hum audio volume. */
  strokeIntensity: number;
  petZone: PetZone | null;
}

export interface DiscoveryRecord {
  firstMetAt: number;
  totalStrokes: number;
  bond: number;
}

export interface SanctuaryState {
  mode: SanctuaryMode;
  hoveredAnimal: HoveredAnimal | null;
  selectedAnimal: SelectedAnimal | null;
  activeBiome: BiomeId;
  lightingMode: LightingMode;
  discovered: Record<string, DiscoveryRecord>;
}

export interface AnimalSummary {
  id: string;
  speciesId: string;
  name: string;
  biome: BiomeId;
  state: AgentState;
  coatIndex: number;
}

export type SanctuaryEvent =
  | { type: 'discovered'; speciesId: string }
  | { type: 'befriended'; speciesId: string }
  | { type: 'strokeStart'; speciesId: string; zone: PetZone }
  | { type: 'strokeEnd'; speciesId: string }
  | { type: 'blissPeak'; speciesId: string };

export interface BodyParams {
  size?: number;
  chonk?: number;
  fluff?: number;
}

export interface SanctuaryController {
  subscribe(listener: () => void): () => void;
  getState(): SanctuaryState;
  onEvent(listener: (event: SanctuaryEvent) => void): () => void;
  selectAnimal(id: string): void;
  selectSpecies(speciesId: string): void;
  selectNextAnimal(dir: 1 | -1): void;
  exitPetMode(): void;
  flyToBiome(biome: BiomeId): void;
  setCoatVariant(index: number): void;
  setBodyParams(params: BodyParams): void;
  setLightingMode(mode: LightingMode): void;
  triggerKeyboardPet(kind: 'back' | 'tail'): void;
  callNearbyAnimals(): void;
  getAnimalsSummary(): AnimalSummary[];
  dispose(): void;
}
