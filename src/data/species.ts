// Species catalog: pure data rows consumed by AnimalFactory (anatomy), AnimalAgent (behaviour)
// and FurShader (coats). All lengths are world units at size = 1.

export type BiomeId = 'meadow' | 'woodland' | 'ridge' | 'pond';
export type PetZone = 'head' | 'back' | 'flank' | 'belly' | 'tail';
export type PatternKind = 'solid' | 'tabby' | 'patches' | 'spots' | 'rosettes' | 'brindle' | 'wool';
export type EarKind = 'pointed' | 'round' | 'lop' | 'tall' | 'tiny' | 'none';
export type TailKind = 'plume' | 'thin' | 'curl' | 'stub' | 'flat' | 'fan';
export type Gait = 'walk' | 'trot' | 'hop' | 'waddle' | 'bound';

export const PATTERN_IDS: Record<PatternKind, number> = {
  solid: 0, tabby: 1, patches: 2, spots: 3, rosettes: 4, brindle: 5, wool: 6,
};

/**
 * Feature masks painted on top of the base pattern.
 * |value| = coverage/strength (0..1); sign picks the colour: + = coat `light`, - = coat `accent`.
 */
export interface CoatFeatures {
  belly?: number; points?: number; socks?: number; tailTip?: number;
  tailRings?: number; earTips?: number; mask?: number; faceStripes?: number;
  belt?: number; snowTips?: number; muzzle?: number; hood?: number;
  wing?: number; saddle?: number;
}

export interface Coat {
  name: string;
  pattern: PatternKind;
  /** [base, secondary, accent, light] sRGB hex. */
  colors: [string, string, string, string];
  features?: CoatFeatures;
  /** Pattern frequency multiplier (default 1). */
  scale?: number;
}

export interface SpeciesDef {
  id: string;
  name: string;
  petName: string;
  latin: string;
  biome: BiomeId;
  journal: string;
  plan: 'quadruped' | 'bird';
  gait: Gait;
  speed: number;
  canSwim?: boolean;
  grazes?: boolean;
  favorite: PetZone[];
  body: { length: number; girth: number; legs: number; legThick: number; neck: number; neckAngle: number; rise?: number };
  head: {
    size: number; snout: number; snoutWidth?: number; cheeks?: number;
    ears: EarKind; earSize: number; eyeSize?: number; eyeColor: string; lateralEyes?: boolean;
    slitPupil?: boolean; nose: string; beak?: 'duck' | 'owl'; horns?: boolean;
  };
  tail: { kind: TailKind; length: number; thick: number };
  fur: { length: number; density: number; lay?: number; curl?: number };
  hooves?: string;
  feet?: string;
  coats: Coat[];
}

export const SPECIES: SpeciesDef[] = [
  // ───────────────────────────── Sunlit Meadow ─────────────────────────────
  {
    id: 'cat', name: 'Domestic Cat', petName: 'Miso', latin: 'Felis catus', biome: 'meadow',
    journal: 'Slow-blinks at friends. Loves cheek and head strokes; tolerates exactly three belly pats.',
    plan: 'quadruped', gait: 'walk', speed: 0.8, favorite: ['head', 'back'],
    body: { length: 0.78, girth: 0.2, legs: 0.3, legThick: 0.048, neck: 0.12, neckAngle: 0.75 },
    head: { size: 0.19, snout: 0.05, snoutWidth: 0.75, cheeks: 0.6, ears: 'pointed', earSize: 0.11, eyeColor: '#7fae3c', slitPupil: true, nose: '#d98a8f' },
    tail: { kind: 'thin', length: 0.62, thick: 0.045 },
    fur: { length: 0.04, density: 95, lay: 0.55 },
    coats: [
      { name: 'Tabby', pattern: 'tabby', colors: ['#b98a52', '#5e4027', '#3a2a1c', '#f1e4cb'], features: { belly: 0.7, muzzle: 0.5 } },
      { name: 'Black', pattern: 'solid', colors: ['#272322', '#1a1817', '#121010', '#4a4442'], features: { snowTips: 0.15 } },
      { name: 'Calico', pattern: 'patches', colors: ['#f3ece0', '#d9873c', '#2b2622', '#ffffff'], features: { belly: 0.8, muzzle: 0.6, socks: 0.5 } },
      { name: 'White', pattern: 'solid', colors: ['#f4f1ea', '#e6e0d6', '#d8cfc4', '#ffffff'] },
      { name: 'Siamese', pattern: 'solid', colors: ['#efe2c9', '#d9c6a6', '#4a3427', '#fbf5ea'], features: { points: -1 } },
      { name: 'Ragdoll', pattern: 'solid', colors: ['#ede3d2', '#d8c9b2', '#7d6a5b', '#fffaf1'], features: { points: -0.75, belly: 0.8, socks: 0.35, muzzle: 0.6 } },
    ],
  },
  {
    id: 'shiba', name: 'Shiba Inu', petName: 'Kuri', latin: 'Canis familiaris', biome: 'meadow',
    journal: 'A spirited little hunter with a curled plume. Wags harder the longer you scratch along the back.',
    plan: 'quadruped', gait: 'trot', speed: 1.4, favorite: ['back', 'flank'],
    body: { length: 0.92, girth: 0.22, legs: 0.42, legThick: 0.05, neck: 0.16, neckAngle: 0.85, rise: 0.03 },
    head: { size: 0.2, snout: 0.13, snoutWidth: 0.8, cheeks: 0.7, ears: 'pointed', earSize: 0.1, eyeColor: '#3a2414', nose: '#1e1a18' },
    tail: { kind: 'curl', length: 0.4, thick: 0.08 },
    fur: { length: 0.045, density: 85, lay: 0.5 },
    coats: [
      { name: 'Red', pattern: 'solid', colors: ['#d4843f', '#c0702f', '#5a3a22', '#f6e6cc'], features: { belly: 0.95, muzzle: 0.9, socks: 0.3, tailTip: 0.2 } },
      { name: 'Black & Tan', pattern: 'solid', colors: ['#2a2420', '#c27a3a', '#1c1714', '#f3e7d2'], features: { belly: 0.9, muzzle: 0.8, socks: 0.25 } },
      { name: 'Sesame', pattern: 'brindle', colors: ['#c98a4a', '#5a3a22', '#3a2618', '#f4e3c8'], features: { belly: 0.9, muzzle: 0.8, saddle: -0.45 } },
      { name: 'Cream', pattern: 'solid', colors: ['#efdcbc', '#e2caa2', '#a88a68', '#fbf3e4'], features: { belly: 0.5, muzzle: 0.4 } },
    ],
  },
  {
    id: 'rabbit', name: 'Lop-Eared Rabbit', petName: 'Clover', latin: 'Oryctolagus cuniculus', biome: 'meadow',
    journal: 'Velvet lop ears and a twitchy nose. Tooth-purrs softly when you stroke from forehead to back.',
    plan: 'quadruped', gait: 'hop', speed: 0.9, grazes: true, favorite: ['head', 'back'],
    body: { length: 0.55, girth: 0.2, legs: 0.13, legThick: 0.05, neck: 0.04, neckAngle: 0.5, rise: 0.03 },
    head: { size: 0.15, snout: 0.05, snoutWidth: 0.9, cheeks: 0.8, ears: 'lop', earSize: 0.2, eyeColor: '#2a1a14', lateralEyes: true, nose: '#d48a8e' },
    tail: { kind: 'stub', length: 0.07, thick: 0.07 },
    fur: { length: 0.045, density: 110, lay: 0.45 },
    coats: [
      { name: 'Agouti', pattern: 'brindle', colors: ['#9b7b5a', '#6a5038', '#4a3828', '#efe3d0'], features: { belly: 0.8, tailTip: 0.9 }, scale: 1.6 },
      { name: 'Snow', pattern: 'solid', colors: ['#f6f3ee', '#ebe5dc', '#d6cdc2', '#ffffff'] },
      { name: 'Dutch', pattern: 'solid', colors: ['#4f423b', '#3b302a', '#2a221e', '#f7f3ec'], features: { belt: 1, muzzle: 0.9 } },
      { name: 'Broken', pattern: 'patches', colors: ['#f2ede6', '#c97a3c', '#3a3230', '#ffffff'], features: { belly: 0.6 } },
      { name: 'Lilac', pattern: 'solid', colors: ['#a69ba0', '#968b90', '#7a7075', '#d9d1d4'], features: { belly: 0.3 } },
    ],
  },
  {
    id: 'sheep', name: 'Highland Sheep', petName: 'Bramble', latin: 'Ovis aries', biome: 'meadow',
    journal: 'A cloud of crimped wool on tiny hooves. Leans its whole weight into a good back scratch.',
    plan: 'quadruped', gait: 'walk', speed: 0.7, grazes: true, favorite: ['back', 'head'],
    body: { length: 1.0, girth: 0.36, legs: 0.36, legThick: 0.05, neck: 0.14, neckAngle: 0.55 },
    head: { size: 0.17, snout: 0.14, snoutWidth: 0.75, ears: 'tall', earSize: 0.09, eyeColor: '#a9822e', lateralEyes: true, nose: '#3a302c' },
    tail: { kind: 'stub', length: 0.12, thick: 0.08 },
    fur: { length: 0.13, density: 42, lay: 0.15, curl: 1 },
    hooves: '#2b2420',
    coats: [
      { name: 'Cream Fleece', pattern: 'wool', colors: ['#efe6d0', '#d6c8ab', '#4a3d34', '#fbf7ee'] },
      { name: 'Blackface', pattern: 'wool', colors: ['#ece2cc', '#d0c2a6', '#2a2622', '#fbf7ee'], features: { hood: -1, socks: -0.75 } },
      { name: 'Jacob', pattern: 'patches', colors: ['#f2ecdf', '#5e4636', '#2e2420', '#ffffff'], scale: 0.8 },
      { name: 'Chocolate', pattern: 'wool', colors: ['#6b4a36', '#4e3526', '#2e2018', '#a88a70'] },
      { name: 'Herdwick', pattern: 'wool', colors: ['#8f8a84', '#6f6a65', '#3a3633', '#f3f0ea'], features: { hood: 1, socks: 0.6 } },
    ],
  },
  {
    id: 'alpaca', name: 'Fluffy Alpaca', petName: 'Pistachio', latin: 'Vicugna pacos', biome: 'meadow',
    journal: 'Hums when content. Prefers gentle strokes along the neck and shoulders over pats on the head.',
    plan: 'quadruped', gait: 'walk', speed: 0.9, grazes: true, favorite: ['back', 'flank'],
    body: { length: 0.97, girth: 0.31, legs: 0.66, legThick: 0.057, neck: 0.62, neckAngle: 1.36, rise: 0.05 },
    head: { size: 0.155, snout: 0.1, snoutWidth: 0.85, cheeks: 0.5, ears: 'tall', earSize: 0.14, eyeColor: '#1d1410', lateralEyes: true, nose: '#2a2220' },
    tail: { kind: 'stub', length: 0.14, thick: 0.08 },
    fur: { length: 0.11, density: 55, lay: 0.25, curl: 0.55 },
    hooves: '#3a3030',
    coats: [
      { name: 'Snow', pattern: 'wool', colors: ['#f6f1e6', '#e4dccb', '#b8ab96', '#ffffff'] },
      { name: 'Fawn', pattern: 'wool', colors: ['#d2a978', '#b88c5c', '#7a5a3a', '#f2dfc2'] },
      { name: 'Rose Grey', pattern: 'wool', colors: ['#a59692', '#8a7b77', '#5a4e4a', '#d8cdc9'] },
      { name: 'Cocoa', pattern: 'wool', colors: ['#6e4a33', '#563826', '#2e1e14', '#a8826a'] },
      { name: 'Appaloosa', pattern: 'spots', colors: ['#f4efe4', '#e0d6c4', '#3a2c24', '#5a4232'], features: { socks: 0.3 }, scale: 0.8 },
    ],
  },

  // ───────────────────────────── Woodland Edge ─────────────────────────────
  {
    id: 'fox', name: 'Red Fox', petName: 'Ember', latin: 'Vulpes vulpes', biome: 'woodland',
    journal: 'Dusk-coloured and curious. Melts into a grin when you comb along its back toward the brush.',
    plan: 'quadruped', gait: 'trot', speed: 1.5, favorite: ['back', 'head'],
    body: { length: 0.86, girth: 0.18, legs: 0.36, legThick: 0.042, neck: 0.14, neckAngle: 0.7 },
    head: { size: 0.17, snout: 0.17, snoutWidth: 0.6, cheeks: 0.9, ears: 'pointed', earSize: 0.15, eyeColor: '#c98a2a', slitPupil: true, nose: '#1a1514' },
    tail: { kind: 'plume', length: 0.72, thick: 0.11 },
    fur: { length: 0.05, density: 90, lay: 0.6 },
    coats: [
      { name: 'Red', pattern: 'solid', colors: ['#d2642a', '#b8521f', '#2a1f1c', '#f7efe4'], features: { belly: 1, muzzle: 0.9, socks: -0.6, tailTip: 1, earTips: -0.8 } },
      { name: 'Silver', pattern: 'solid', colors: ['#3a3a3e', '#2c2c30', '#18181a', '#d9d9dc'], features: { snowTips: 0.55, tailTip: 1, muzzle: 0.3 } },
      { name: 'Cross', pattern: 'solid', colors: ['#b5652f', '#94512a', '#2e2420', '#efe4d4'], features: { saddle: -0.8, socks: -0.8, tailTip: 1, belly: -0.6 } },
      { name: 'Amber', pattern: 'solid', colors: ['#e8c49a', '#d8ae80', '#8a6a4a', '#fbf5ec'], features: { belly: 1, muzzle: 0.9, tailTip: 1, socks: -0.3 } },
      { name: 'Marble', pattern: 'patches', colors: ['#f4efe9', '#c9bfb4', '#6b6660', '#ffffff'], features: { tailTip: 1, earTips: -0.6 } },
    ],
  },
  {
    id: 'redpanda', name: 'Red Panda', petName: 'Momo', latin: 'Ailurus fulgens', biome: 'woodland',
    journal: 'Firefox of the treetops. Chatters softly when you scratch behind its white-rimmed ears.',
    plan: 'quadruped', gait: 'walk', speed: 0.7, favorite: ['head', 'back'],
    body: { length: 0.62, girth: 0.19, legs: 0.2, legThick: 0.058, neck: 0.08, neckAngle: 0.6 },
    head: { size: 0.18, snout: 0.06, snoutWidth: 0.85, cheeks: 1, ears: 'round', earSize: 0.085, eyeColor: '#2a1810', nose: '#1a1414' },
    tail: { kind: 'plume', length: 0.55, thick: 0.095 },
    fur: { length: 0.06, density: 80, lay: 0.45 },
    coats: [
      { name: 'Himalayan', pattern: 'solid', colors: ['#c8552a', '#e08a4a', '#3a1e14', '#f6efe4'], features: { muzzle: 1, earTips: 1, socks: -1, belly: -0.9, tailRings: -0.7 } },
      { name: 'Chinese', pattern: 'solid', colors: ['#a8401f', '#c86a3a', '#2a140e', '#efe2d2'], features: { muzzle: 0.8, earTips: 1, socks: -1, belly: -1, tailRings: -0.9 } },
      { name: 'Amber', pattern: 'solid', colors: ['#d8843e', '#eaa860', '#5a3220', '#fbf2e4'], features: { muzzle: 1, earTips: 1, socks: -0.8, belly: -0.6, tailRings: -0.5 } },
      { name: 'Ash', pattern: 'solid', colors: ['#8a7a70', '#a89a90', '#2e2622', '#f2ece6'], features: { muzzle: 1, earTips: 1, socks: -1, belly: -0.9, tailRings: -0.7 } },
    ],
  },
  {
    id: 'badger', name: 'Eurasian Badger', petName: 'Bramwell', latin: 'Meles meles', biome: 'woodland',
    journal: 'A stocky, bristly gardener. Grunts happily when you stroke the silver back with the grain.',
    plan: 'quadruped', gait: 'walk', speed: 0.75, favorite: ['back', 'flank'],
    body: { length: 0.86, girth: 0.25, legs: 0.15, legThick: 0.068, neck: 0.08, neckAngle: 0.35 },
    head: { size: 0.16, snout: 0.15, snoutWidth: 0.65, ears: 'tiny', earSize: 0.045, eyeColor: '#1a1210', nose: '#1a1616' },
    tail: { kind: 'stub', length: 0.16, thick: 0.065 },
    fur: { length: 0.06, density: 70, lay: 0.65 },
    coats: [
      { name: 'Silverback', pattern: 'brindle', colors: ['#8d8a86', '#6e6b68', '#1c1b1b', '#f2efe9'], features: { hood: 1, faceStripes: -1, socks: -1, belly: -0.85, earTips: 1 }, scale: 1.8 },
      { name: 'Honey', pattern: 'solid', colors: ['#c9a27a', '#b08a62', '#7a4e30', '#f6eee2'], features: { hood: 1, faceStripes: -1, socks: -0.8, belly: -0.6, earTips: 1 } },
      { name: 'Albino', pattern: 'solid', colors: ['#f1ece2', '#e6ddd0', '#d9c8b8', '#ffffff'], features: { faceStripes: -0.5 } },
      { name: 'Melanistic', pattern: 'solid', colors: ['#3a3634', '#2c2826', '#121010', '#9a948e'], features: { faceStripes: -0.4, hood: 0.35 } },
    ],
  },
  {
    id: 'fawn', name: 'Fallow Fawn', petName: 'Hazel', latin: 'Dama dama', biome: 'woodland',
    journal: 'Dappled like sunlight through leaves. Shy at first; flicks its ears when you stroke the brow.',
    plan: 'quadruped', gait: 'trot', speed: 1.1, grazes: true, favorite: ['head', 'flank'],
    body: { length: 0.8, girth: 0.19, legs: 0.56, legThick: 0.036, neck: 0.32, neckAngle: 1.05, rise: 0.05 },
    head: { size: 0.14, snout: 0.15, snoutWidth: 0.6, ears: 'tall', earSize: 0.15, eyeSize: 1.3, eyeColor: '#1a1210', lateralEyes: true, nose: '#1e1816' },
    tail: { kind: 'thin', length: 0.15, thick: 0.04 },
    fur: { length: 0.025, density: 120, lay: 0.7 },
    hooves: '#2a2220',
    coats: [
      { name: 'Dappled', pattern: 'spots', colors: ['#b8763e', '#a0652f', '#3a2a1e', '#f6ead4'], features: { belly: 1, muzzle: 0.5, tailTip: -0.6 } },
      { name: 'Menil', pattern: 'spots', colors: ['#d9a86a', '#c89658', '#7a5a3a', '#fff6e6'], features: { belly: 1, muzzle: 0.6 } },
      { name: 'Dusky', pattern: 'spots', colors: ['#5a4030', '#4a3426', '#241812', '#9a8268'], features: { belly: 0.4 }, scale: 1.1 },
      { name: 'White', pattern: 'solid', colors: ['#f2ece0', '#e6dccb', '#b8a890', '#ffffff'] },
    ],
  },
  {
    id: 'owl', name: 'Spotted Owl', petName: 'Juniper', latin: 'Strix occidentalis', biome: 'woodland',
    journal: 'A soft-spoken forest elder. Fluffs up and half-closes its eyes for slow strokes on the crown.',
    plan: 'bird', gait: 'hop', speed: 0.6, favorite: ['head', 'back'],
    body: { length: 0.42, girth: 0.17, legs: 0.08, legThick: 0.05, neck: 0.02, neckAngle: 1.5 },
    head: { size: 0.16, snout: 0, ears: 'none', earSize: 0, eyeSize: 1.7, eyeColor: '#2a1c12', nose: '#c9b48a', beak: 'owl' },
    tail: { kind: 'fan', length: 0.14, thick: 0.07 },
    fur: { length: 0.03, density: 130, lay: 0.8 },
    feet: '#b8a070',
    coats: [
      { name: 'Spotted', pattern: 'spots', colors: ['#6b4a32', '#583c28', '#2e2018', '#f2e8d8'], features: { belly: 0.45, muzzle: 0.6 }, scale: 1.6 },
      { name: 'Snowy', pattern: 'spots', colors: ['#f4f2ee', '#e8e4dc', '#3a3430', '#2a2420'], features: {}, scale: 1.4 },
      { name: 'Tawny', pattern: 'brindle', colors: ['#a8683a', '#7a4a28', '#3a2418', '#e8d0b0'], features: { muzzle: 0.6, belly: 0.3 } },
      { name: 'Barred', pattern: 'tabby', colors: ['#8a7058', '#4e3a2a', '#2a1e16', '#efe4d2'], features: { muzzle: 0.7, belly: 0.4 } },
      { name: 'Barn', pattern: 'solid', colors: ['#d6a868', '#b88a52', '#7a6a5a', '#fbf6ee'], features: { belly: 1, muzzle: 1 } },
    ],
  },

  // ───────────────────────────── Rocky Ridge ─────────────────────────────
  {
    id: 'snowleopard', name: 'Snow Leopard', petName: 'Nimbus', latin: 'Panthera uncia', biome: 'ridge',
    journal: 'Ghost of the ledges with a tail like a scarf. Rumbles a deep chuff for long, slow back strokes.',
    plan: 'quadruped', gait: 'walk', speed: 0.9, favorite: ['head', 'back'],
    body: { length: 0.98, girth: 0.21, legs: 0.32, legThick: 0.064, neck: 0.14, neckAngle: 0.6 },
    head: { size: 0.19, snout: 0.07, snoutWidth: 0.8, cheeks: 0.7, ears: 'round', earSize: 0.07, eyeColor: '#a8b8a0', nose: '#c99b96' },
    tail: { kind: 'plume', length: 0.95, thick: 0.085 },
    fur: { length: 0.065, density: 85, lay: 0.5 },
    coats: [
      { name: 'Classic', pattern: 'rosettes', colors: ['#d8d4c9', '#c7c0b0', '#3b3a3c', '#f5f3ee'], features: { belly: 1, muzzle: 0.4 }, scale: 1.1 },
      { name: 'Golden', pattern: 'rosettes', colors: ['#d8b47c', '#c49a62', '#3a2c22', '#f6ecd8'], features: { belly: 1 }, scale: 1.1 },
      { name: 'Smoky', pattern: 'rosettes', colors: ['#9c9a98', '#8a8886', '#2a2828', '#e2e0dc'], features: { belly: 0.8 }, scale: 1.1 },
      { name: 'Snowy', pattern: 'rosettes', colors: ['#f0eeea', '#e6e2dc', '#8a8a8a', '#ffffff'], features: { belly: 1 }, scale: 1.1 },
      { name: 'Melanistic', pattern: 'rosettes', colors: ['#2b2a2c', '#242325', '#121112', '#4a4848'], scale: 1.1 },
    ],
  },
  {
    id: 'goat', name: 'Alpine Mountain Goat', petName: 'Edelweiss', latin: 'Capra hircus', biome: 'ridge',
    journal: 'Sure-footed and cheeky. Tilts its head into your palm for scratches between the horns.',
    plan: 'quadruped', gait: 'walk', speed: 1.0, grazes: true, favorite: ['head', 'back'],
    body: { length: 0.88, girth: 0.25, legs: 0.48, legThick: 0.045, neck: 0.22, neckAngle: 0.9, rise: 0.04 },
    head: { size: 0.15, snout: 0.16, snoutWidth: 0.65, cheeks: 0.4, ears: 'tall', earSize: 0.09, eyeColor: '#b89a3a', lateralEyes: true, nose: '#2a2420', horns: true },
    tail: { kind: 'stub', length: 0.09, thick: 0.05 },
    fur: { length: 0.07, density: 70, lay: 0.6 },
    hooves: '#2a2420',
    coats: [
      { name: 'Snow White', pattern: 'solid', colors: ['#f3f0e8', '#e6e0d4', '#b8ad9c', '#ffffff'] },
      { name: 'Cream', pattern: 'solid', colors: ['#e6d6b6', '#d8c6a2', '#9a8468', '#f8f0e0'], features: { belly: 0.4 } },
      { name: 'Chamois', pattern: 'solid', colors: ['#8a5a36', '#74482a', '#241a14', '#e6d4bc'], features: { saddle: -0.75, socks: -0.75, faceStripes: -0.7, belly: -0.6 } },
      { name: 'Toggenburg', pattern: 'solid', colors: ['#8a6a4a', '#74583c', '#3a2a1e', '#efe6d6'], features: { faceStripes: 1, socks: 0.7, tailTip: 1 } },
      { name: 'Cou Blanc', pattern: 'solid', colors: ['#3a2c26', '#2a201c', '#1a1412', '#f2ece2'], features: { hood: 0.9, belly: -0.4 } },
    ],
  },
  {
    id: 'marmot', name: 'Golden Marmot', petName: 'Pebble', latin: 'Marmota caudata', biome: 'ridge',
    journal: 'A sunbathing sentry who whistles hello. Goes boneless for chin and forehead scratches.',
    plan: 'quadruped', gait: 'bound', speed: 0.9, grazes: true, favorite: ['head'],
    body: { length: 0.6, girth: 0.22, legs: 0.12, legThick: 0.058, neck: 0.06, neckAngle: 0.7, rise: 0.04 },
    head: { size: 0.15, snout: 0.07, snoutWidth: 0.9, cheeks: 0.7, ears: 'tiny', earSize: 0.04, eyeColor: '#1a1210', nose: '#2b2220' },
    tail: { kind: 'thin', length: 0.28, thick: 0.06 },
    fur: { length: 0.055, density: 90, lay: 0.55 },
    coats: [
      { name: 'Golden', pattern: 'solid', colors: ['#c8933e', '#b07e30', '#5a3a22', '#f2e0bc'], features: { snowTips: 0.45, muzzle: 0.7, hood: -0.3 } },
      { name: 'Agouti', pattern: 'brindle', colors: ['#8b6a48', '#6a4e34', '#3a2a1e', '#e0cdb0'], features: { muzzle: 0.7, snowTips: 0.3 }, scale: 1.5 },
      { name: 'Melanistic', pattern: 'solid', colors: ['#2e2622', '#241e1a', '#100c0a', '#6a5a50'], features: { muzzle: 0.5 } },
      { name: 'Cinnamon', pattern: 'solid', colors: ['#a8643a', '#8e522e', '#4a2a18', '#ecd2b4'], features: { muzzle: 0.7, snowTips: 0.3 } },
    ],
  },
  {
    id: 'arcticfox', name: 'Arctic Fox', petName: 'Frost', latin: 'Vulpes lagopus', biome: 'ridge',
    journal: 'Wrapped in the densest coat on the ridge. Yips and play-bows after a good flank scratch.',
    plan: 'quadruped', gait: 'trot', speed: 1.3, favorite: ['back', 'flank'],
    body: { length: 0.7, girth: 0.2, legs: 0.24, legThick: 0.045, neck: 0.1, neckAngle: 0.65 },
    head: { size: 0.17, snout: 0.1, snoutWidth: 0.7, cheeks: 1, ears: 'round', earSize: 0.075, eyeColor: '#a87a3a', nose: '#1a1616' },
    tail: { kind: 'plume', length: 0.55, thick: 0.13 },
    fur: { length: 0.075, density: 95, lay: 0.45 },
    coats: [
      { name: 'Winter White', pattern: 'solid', colors: ['#f6f5f1', '#ebe8e2', '#c9c6c0', '#ffffff'] },
      { name: 'Blue Morph', pattern: 'solid', colors: ['#6a6c73', '#585a60', '#34363a', '#c9cbd2'], features: { snowTips: 0.5 } },
      { name: 'Summer', pattern: 'solid', colors: ['#7a5a40', '#644832', '#3a2a1e', '#e8dcc6'], features: { belly: 1, muzzle: 0.6 } },
      { name: 'Sapphire', pattern: 'solid', colors: ['#8a96a8', '#76829a', '#4a5262', '#e6eaf0'], features: { snowTips: 0.4, belly: 0.5 } },
      { name: 'Shadow', pattern: 'solid', colors: ['#f2f0ec', '#dcd8d2', '#7a7570', '#ffffff'], features: { saddle: -0.6, earTips: -0.6 } },
    ],
  },

  // ───────────────────────────── Lily Pond & Willow Shore ─────────────────────────────
  {
    id: 'capybara', name: 'Capybara', petName: 'Yuzu', latin: 'Hydrochoerus hydrochaeris', biome: 'pond',
    journal: 'The most relaxed creature alive. Accepts pets anywhere and sinks into a blissful trance.',
    plan: 'quadruped', gait: 'walk', speed: 0.6, canSwim: true, grazes: true, favorite: ['head', 'back', 'flank', 'belly'],
    body: { length: 1.05, girth: 0.32, legs: 0.24, legThick: 0.075, neck: 0.12, neckAngle: 0.45, rise: 0.02 },
    head: { size: 0.2, snout: 0.2, snoutWidth: 0.95, ears: 'tiny', earSize: 0.045, eyeSize: 0.8, eyeColor: '#1a1210', lateralEyes: true, nose: '#3a2a22' },
    tail: { kind: 'stub', length: 0.03, thick: 0.04 },
    fur: { length: 0.035, density: 60, lay: 0.75 },
    coats: [
      { name: 'Classic', pattern: 'brindle', colors: ['#9a6a42', '#86583a', '#4a3020', '#c8a27a'], scale: 1.3 },
      { name: 'Chestnut', pattern: 'solid', colors: ['#7a4a2e', '#663c24', '#3a2216', '#a8785a'] },
      { name: 'Golden', pattern: 'solid', colors: ['#c59456', '#b08048', '#6a4a2a', '#e8c89a'] },
      { name: 'Sandy', pattern: 'solid', colors: ['#d2b08a', '#c09e78', '#8a6e50', '#efdcc2'] },
      { name: 'Dusky', pattern: 'solid', colors: ['#5e4636', '#4e3a2c', '#2a1e16', '#8e7460'] },
    ],
  },
  {
    id: 'otter', name: 'River Otter', petName: 'Ripple', latin: 'Lutra lutra', biome: 'pond',
    journal: 'Sleek, playful and always damp. Rolls over to offer its pale belly to trusted friends.',
    plan: 'quadruped', gait: 'bound', speed: 1.2, canSwim: true, favorite: ['belly', 'head'],
    body: { length: 0.9, girth: 0.16, legs: 0.12, legThick: 0.05, neck: 0.16, neckAngle: 0.45 },
    head: { size: 0.14, snout: 0.06, snoutWidth: 1, cheeks: 0.9, ears: 'tiny', earSize: 0.03, eyeColor: '#1a1210', nose: '#1a1414' },
    tail: { kind: 'flat', length: 0.48, thick: 0.075 },
    fur: { length: 0.025, density: 140, lay: 0.85 },
    coats: [
      { name: 'River Brown', pattern: 'solid', colors: ['#5c4030', '#4c3426', '#2e1e16', '#c8b49a'], features: { muzzle: 0.9, belly: 0.6 } },
      { name: 'Chocolate', pattern: 'solid', colors: ['#3e2a20', '#322218', '#1a100c', '#8a7260'], features: { muzzle: 0.7, belly: 0.4 } },
      { name: 'Sandy', pattern: 'solid', colors: ['#8a6a4e', '#765a40', '#4a3624', '#e0cdb4'], features: { muzzle: 1, belly: 0.7 } },
      { name: 'Silver-throat', pattern: 'solid', colors: ['#4a3e36', '#3c322a', '#1e1814', '#dcd6ce'], features: { muzzle: 1, belly: 0.8, snowTips: 0.3 } },
    ],
  },
  {
    id: 'duck', name: 'Mandarin Duck', petName: 'Kumquat', latin: 'Aix galericulata', biome: 'pond',
    journal: 'A painted jewel of the pond. Ruffles and preens after gentle strokes down the back.',
    plan: 'bird', gait: 'waddle', speed: 0.6, canSwim: true, favorite: ['back'],
    body: { length: 0.44, girth: 0.14, legs: 0.08, legThick: 0.04, neck: 0.12, neckAngle: 1.2 },
    head: { size: 0.1, snout: 0, ears: 'none', earSize: 0, eyeColor: '#1a1010', nose: '#c8382a', beak: 'duck' },
    tail: { kind: 'fan', length: 0.1, thick: 0.05 },
    fur: { length: 0.02, density: 160, lay: 0.9 },
    feet: '#e8913a',
    coats: [
      { name: 'Drake', pattern: 'solid', colors: ['#c89a5a', '#e07a2a', '#2c4a3e', '#f7f2e8'], features: { hood: -0.85, mask: 1, wing: 1, belly: 1, muzzle: 0.2 } },
      { name: 'Hen', pattern: 'spots', colors: ['#8a8078', '#7a7068', '#4a4440', '#e8e2da'], features: { mask: 0.7, belly: 0.6 }, scale: 2.2 },
      { name: 'Leucistic', pattern: 'solid', colors: ['#f4f0ea', '#e6e0d6', '#c8c0b4', '#ffffff'] },
      { name: 'Eclipse', pattern: 'brindle', colors: ['#8a7060', '#6e5a4c', '#3a2e26', '#e4d8c8'], features: { mask: 0.5, belly: 0.5 } },
      { name: 'Golden', pattern: 'solid', colors: ['#d9a85a', '#e8913a', '#6a4a2a', '#fbf2e0'], features: { wing: 0.8, belly: 0.8, mask: 0.6 } },
    ],
  },
  {
    id: 'tanuki', name: 'Tanuki', petName: 'Tanu', latin: 'Nyctereutes viverrinus', biome: 'pond',
    journal: 'A round, masked trickster of the shore. Chirps and wriggles for scratches on its fluffy back.',
    plan: 'quadruped', gait: 'trot', speed: 0.9, favorite: ['back', 'head'],
    body: { length: 0.74, girth: 0.25, legs: 0.22, legThick: 0.052, neck: 0.08, neckAngle: 0.55 },
    head: { size: 0.18, snout: 0.11, snoutWidth: 0.7, cheeks: 1, ears: 'round', earSize: 0.065, eyeColor: '#2a1a12', nose: '#1a1414' },
    tail: { kind: 'plume', length: 0.35, thick: 0.1 },
    fur: { length: 0.08, density: 75, lay: 0.4 },
    coats: [
      { name: 'Classic', pattern: 'solid', colors: ['#8a7660', '#76624e', '#221c18', '#d8ccb8'], features: { snowTips: 0.4, mask: -1, socks: -0.9, saddle: -0.3, muzzle: 0.7 } },
      { name: 'Winter', pattern: 'solid', colors: ['#a89a86', '#968874', '#2a2420', '#ece4d6'], features: { snowTips: 0.5, mask: -1, socks: -0.8, muzzle: 0.8 } },
      { name: 'Russet', pattern: 'solid', colors: ['#9a6a46', '#845838', '#2a1c14', '#e2ceb4'], features: { snowTips: 0.3, mask: -1, socks: -0.9, muzzle: 0.6 } },
      { name: 'Pale', pattern: 'solid', colors: ['#ece6dc', '#ddd6ca', '#8a847a', '#ffffff'], features: { mask: -0.6, socks: -0.4 } },
    ],
  },
];

export const SPECIES_BY_ID: Record<string, SpeciesDef> = Object.fromEntries(SPECIES.map((s) => [s.id, s]));

export const BIOMES: Record<BiomeId, { name: string; bearing: string }> = {
  meadow: { name: 'Sunlit Meadow', bearing: 'S' },
  woodland: { name: 'Woodland Edge', bearing: 'W' },
  ridge: { name: 'Rocky Ridge', bearing: 'E' },
  pond: { name: 'Lily Pond & Willow Shore', bearing: 'N' },
};
