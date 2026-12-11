/**
 * TerraMon Core Constants — Elemental Types, Rarity Tiers, Move Pools,
 * Type Effectiveness Chart, and Offline Fallback Wildlife Data.
 */

export const ELEMENT_TYPES = {
  Air: {
    id: 'Air',
    label: 'Air',
    color: '#38BDF8',
    bg: 'rgba(56, 189, 248, 0.16)',
    border: 'rgba(56, 189, 248, 0.45)',
    glyph: 'AIR',
    taxa: ['Aves', 'Insecta'],
    statBias: { hp: 0.94, atk: 1.02, def: 0.92, spd: 1.15 }
  },
  Flora: {
    id: 'Flora',
    label: 'Flora',
    color: '#10B981',
    bg: 'rgba(16, 185, 129, 0.16)',
    border: 'rgba(16, 185, 129, 0.45)',
    glyph: 'FLR',
    taxa: ['Plantae', 'Fungi'],
    statBias: { hp: 1.10, atk: 0.98, def: 1.06, spd: 0.90 }
  },
  Venom: {
    id: 'Venom',
    label: 'Venom',
    color: '#A855F7',
    bg: 'rgba(168, 85, 247, 0.16)',
    border: 'rgba(168, 85, 247, 0.45)',
    glyph: 'VNM',
    taxa: ['Reptilia', 'Arachnida'],
    statBias: { hp: 0.95, atk: 1.14, def: 0.94, spd: 1.04 }
  },
  Aqua: {
    id: 'Aqua',
    label: 'Aqua',
    color: '#14B8A6',
    bg: 'rgba(20, 184, 166, 0.16)',
    border: 'rgba(20, 184, 166, 0.45)',
    glyph: 'AQA',
    taxa: ['Amphibia', 'Actinopterygii', 'Mollusca'],
    statBias: { hp: 1.04, atk: 0.98, def: 1.06, spd: 0.98 }
  },
  Terra: {
    id: 'Terra',
    label: 'Terra',
    color: '#F59E0B',
    bg: 'rgba(245, 158, 11, 0.16)',
    border: 'rgba(245, 158, 11, 0.45)',
    glyph: 'TER',
    taxa: ['Mammalia'],
    statBias: { hp: 1.12, atk: 1.06, def: 1.10, spd: 0.88 }
  },
  Wild: {
    id: 'Wild',
    label: 'Wild',
    color: '#94A3B8',
    bg: 'rgba(148, 163, 184, 0.16)',
    border: 'rgba(148, 163, 184, 0.45)',
    glyph: 'WLD',
    taxa: [],
    statBias: { hp: 1.02, atk: 1.02, def: 1.02, spd: 1.02 }
  }
};

export const ELEMENT_ORDER = ['Air', 'Flora', 'Venom', 'Aqua', 'Terra', 'Wild'];

/**
 * Type Effectiveness Matrix:
 * Flora > Aqua > Terra > Air > Flora
 * Venom > Flora & Terra
 * Reciprocal matchups deal 0.75x (Resisted), neutral = 1.0x
 */
export const TYPE_CHART = {
  Flora: { Aqua: 1.5, Air: 0.75, Venom: 0.75 },
  Aqua:  { Terra: 1.5, Flora: 0.75 },
  Terra: { Air: 1.5, Aqua: 0.75, Venom: 0.75 },
  Air:   { Flora: 1.5, Terra: 0.75 },
  Venom: { Flora: 1.5, Terra: 1.5 },
  Wild:  {}
};

export function getTypeMultiplier(attackerElement, defenderElement) {
  const row = TYPE_CHART[attackerElement];
  if (!row) return 1.0;
  return row[defenderElement] ?? 1.0;
}

/**
 * Rarity tiers inversely scaled to global iNaturalist observations_count
 */
export const RARITY_TIERS = [
  {
    id: 'Mythic',
    label: 'Mythic',
    maxObs: 499,
    stars: 5,
    color: '#F43F5E',
    multiplier: 1.32,
    xpReward: 95
  },
  {
    id: 'Epic',
    label: 'Epic',
    maxObs: 4999,
    stars: 4,
    color: '#A855F7',
    multiplier: 1.22,
    xpReward: 72
  },
  {
    id: 'Rare',
    label: 'Rare',
    maxObs: 49999,
    stars: 3,
    color: '#38BDF8',
    multiplier: 1.13,
    xpReward: 55
  },
  {
    id: 'Uncommon',
    label: 'Uncommon',
    maxObs: 249999,
    stars: 2,
    color: '#10B981',
    multiplier: 1.05,
    xpReward: 42
  },
  {
    id: 'Common',
    label: 'Common',
    maxObs: Infinity,
    stars: 1,
    color: '#94A3B8',
    multiplier: 1.0,
    xpReward: 32
  }
];

export const RARITY_BY_ID = Object.fromEntries(RARITY_TIERS.map((r) => [r.id, r]));

/**
 * Thematic move pools per elemental type.
 * Each TerraMon deterministically receives 1 primary strike + 1 tactical/buff move.
 */
export const MOVE_POOLS = {
  Air: {
    strikes: [
      { name: 'Gale Dive', power: 58, desc: 'High-velocity aerial strike.' },
      { name: 'Thermal Slash', power: 54, desc: 'Cuts through foes on an updraft.' },
      { name: 'Sonic Wing', power: 62, desc: 'Concussive pulse of beating wings.' },
      { name: 'Sky Talons', power: 56, desc: 'Precise swooping strike from above.' }
    ],
    tactical: [
      { name: 'Tailwind Surge', effect: 'spd_atk_up', desc: '+25% SPD and +15% ATK.' },
      { name: 'Thermal Glide', effect: 'heal_spd', desc: 'Restores 22% HP and boosts SPD +20%.' },
      { name: 'Feather Guard', effect: 'def_up', desc: 'Raises DEF +30% and restores 12% HP.' }
    ]
  },
  Flora: {
    strikes: [
      { name: 'Canopy Lash', power: 56, desc: 'Sweeping strike of braided vines.' },
      { name: 'Spore Burst', power: 60, desc: 'Releases a pressurized cloud of spores.' },
      { name: 'Thorn Volley', power: 54, desc: 'Fires a sharp burst of briar spines.' },
      { name: 'Root Crush', power: 62, desc: 'Snaring strike anchored in soil.' }
    ],
    tactical: [
      { name: 'Photosynthesis', effect: 'heal_def', desc: 'Restores 30% HP and raises DEF +15%.' },
      { name: 'Bark Armor', effect: 'def_up', desc: 'Hardens outer bark: +30% DEF and +12% HP.' },
      { name: 'Pollen Haze', effect: 'debuff_atk', desc: 'Lowers foe ATK -22% and raises own DEF +15%.' }
    ]
  },
  Venom: {
    strikes: [
      { name: 'Neuro Fang', power: 62, desc: 'Potent venomous strike targeting weak points.' },
      { name: 'Acidic Spit', power: 58, desc: 'Corrosive blast that eats through defenses.' },
      { name: 'Silk Ambush', power: 56, desc: 'Sudden ensnaring lunge from cover.' },
      { name: 'Viper Lash', power: 60, desc: 'Coiled high-impact toxic strike.' }
    ],
    tactical: [
      { name: 'Venom Shroud', effect: 'atk_debuff_def', desc: '+20% ATK and erodes foe DEF -20%.' },
      { name: 'Coil Focus', effect: 'spd_atk_up', desc: '+25% SPD and +15% ATK.' },
      { name: 'Shed Scale', effect: 'heal_spd', desc: 'Restores 22% HP and boosts SPD +20%.' }
    ]
  },
  Aqua: {
    strikes: [
      { name: 'Tidal Surge', power: 60, desc: 'Crashing wave of pressurized water.' },
      { name: 'Current Whip', power: 56, desc: 'Snapping jet drawn from swift eddies.' },
      { name: 'Hydro Dart', power: 54, desc: 'Pinpoint aquatic lance at high speed.' },
      { name: 'Riptide Slam', power: 62, desc: 'Heavy undertow impact that drags foes.' }
    ],
    tactical: [
      { name: 'Tide Barrier', effect: 'heal_def', desc: 'Restores 30% HP and boosts DEF +15%.' },
      { name: 'Mist Veil', effect: 'debuff_atk', desc: 'Shrouds arena: foe ATK -22%, own DEF +15%.' },
      { name: 'Streamline', effect: 'spd_atk_up', desc: '+25% SPD and +15% ATK.' }
    ]
  },
  Terra: {
    strikes: [
      { name: 'Quake Stomp', power: 62, desc: 'Ground-shaking impact of raw mass.' },
      { name: 'Granite Charge', power: 58, desc: 'Full-body rush with unstoppable momentum.' },
      { name: 'Burrow Slam', power: 56, desc: 'Erupts from beneath to strike the foe.' },
      { name: 'Timber Horn', power: 60, desc: 'Heavy forward ramming strike.' }
    ],
    tactical: [
      { name: 'Iron Hide', effect: 'def_up', desc: 'Fortifies DEF +30% and restores 12% HP.' },
      { name: 'Alpha Roar', effect: 'atk_debuff_def', desc: '+20% ATK and shakes foe DEF -20%.' },
      { name: 'Den Recovery', effect: 'heal_def', desc: 'Restores 30% HP and raises DEF +15%.' }
    ]
  },
  Wild: {
    strikes: [
      { name: 'Primal Claw', power: 58, desc: 'Instinctive, unyielding natural strike.' },
      { name: 'Feral Lunge', power: 60, desc: 'Explosive leap driven by survival instinct.' },
      { name: 'Apex Pounce', power: 56, desc: 'Swift ambush strike from the brush.' }
    ],
    tactical: [
      { name: 'Wild Focus', effect: 'spd_atk_up', desc: '+25% SPD and +15% ATK.' },
      { name: 'Camouflage', effect: 'debuff_atk', desc: 'Lowers foe ATK -22% and raises DEF +15%.' },
      { name: 'Field Instinct', effect: 'heal_def', desc: 'Restores 30% HP and boosts DEF +15%.' }
    ]
  }
};

/**
 * Authentic offline fallback wild boss species (real iNaturalist taxon IDs & counts)
 * Used when offline or when geolocation is unavailable.
 */
export const FALLBACK_BOSS_SPECIES = [
  {
    id: 4956,
    name: 'Bubo virginianus',
    preferred_common_name: 'Great Horned Owl',
    iconic_taxon_name: 'Aves',
    observations_count: 86500
  },
  {
    id: 41663,
    name: 'Lynx rufus',
    preferred_common_name: 'Bobcat',
    iconic_taxon_name: 'Mammalia',
    observations_count: 54200
  },
  {
    id: 30754,
    name: 'Crotalus atrox',
    preferred_common_name: 'Western Diamondback Rattlesnake',
    iconic_taxon_name: 'Reptilia',
    observations_count: 28900
  },
  {
    id: 53862,
    name: 'Opuntia engelmannii',
    preferred_common_name: 'Engelmann Prickly Pear',
    iconic_taxon_name: 'Plantae',
    observations_count: 34600
  },
  {
    id: 26756,
    name: 'Ambystoma tigrinum',
    preferred_common_name: 'Eastern Tiger Salamander',
    iconic_taxon_name: 'Amphibia',
    observations_count: 14200
  },
  {
    id: 48662,
    name: 'Danaus plexippus',
    preferred_common_name: 'Monarch Butterfly',
    iconic_taxon_name: 'Insecta',
    observations_count: 410000
  },
  {
    id: 42051,
    name: 'Vulpes vulpes',
    preferred_common_name: 'Red Fox',
    iconic_taxon_name: 'Mammalia',
    observations_count: 192000
  },
  {
    id: 47792,
    name: 'Argiope aurantia',
    preferred_common_name: 'Yellow Garden Spider',
    iconic_taxon_name: 'Arachnida',
    observations_count: 98400
  },
  {
    id: 51760,
    name: 'Quercus virginiana',
    preferred_common_name: 'Southern Live Oak',
    iconic_taxon_name: 'Plantae',
    observations_count: 46100
  },
  {
    id: 4747,
    name: 'Falco peregrinus',
    preferred_common_name: 'Peregrine Falcon',
    iconic_taxon_name: 'Aves',
    observations_count: 91200
  },
  {
    id: 47052,
    name: 'Bassaris astutus',
    preferred_common_name: 'Ringtail',
    iconic_taxon_name: 'Mammalia',
    observations_count: 3800
  },
  {
    id: 37269,
    name: 'Eurycea rathbuni',
    preferred_common_name: 'Texas Blind Salamander',
    iconic_taxon_name: 'Amphibia',
    observations_count: 280
  }
];

/**
 * Optional 3-specimen starter pack for offline testing / new trainers
 * if they want to test Squad & Battle immediately from Settings or empty state.
 */
export const STARTER_FIELD_KIT = [
  {
    id: 9083,
    name: 'Cardinalis cardinalis',
    preferred_common_name: 'Northern Cardinal',
    iconic_taxon_name: 'Aves',
    observations_count: 385000
  },
  {
    id: 51760,
    name: 'Quercus virginiana',
    preferred_common_name: 'Southern Live Oak',
    iconic_taxon_name: 'Plantae',
    observations_count: 46100
  },
  {
    id: 32946,
    name: 'Anolis carolinensis',
    preferred_common_name: 'Green Anole',
    iconic_taxon_name: 'Reptilia',
    observations_count: 148000
  }
];
