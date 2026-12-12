/**
 * Deterministic TerraMon Card Generator & Canvas Image Compressor.
 * All base stats, rarity, elemental type, and moves are deterministically
 * derived from iNaturalist taxon_id, iconic_taxon_name, and observations_count.
 */

import { ELEMENT_TYPES, RARITY_TIERS, RARITY_BY_ID, MOVE_POOLS } from './constants.js';

/**
 * FNV-1a 32-bit hash for strings / numbers -> unsigned 32-bit seed
 */
export function hashTaxonId(taxonId) {
  const str = `terramon:${String(taxonId)}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Mulberry32 deterministic PRNG returning floats in [0, 1)
 */
export function createSeededRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Map iconic_taxon_name -> TerraMon Elemental Type
 */
export function mapIconicTaxonToElement(iconicTaxonName) {
  switch (iconicTaxonName) {
    case 'Aves':
    case 'Insecta':
      return 'Air';
    case 'Plantae':
    case 'Fungi':
      return 'Flora';
    case 'Reptilia':
    case 'Arachnida':
      return 'Venom';
    case 'Amphibia':
    case 'Actinopterygii':
    case 'Mollusca':
      return 'Aqua';
    case 'Mammalia':
      return 'Terra';
    default:
      return 'Wild';
  }
}

/**
 * Compute rarity tier inversely scaled to global observations_count
 */
export function computeRarityTier(observationsCount) {
  const count = Number.isFinite(Number(observationsCount)) ? Math.max(0, Number(observationsCount)) : 10000;
  for (const tier of RARITY_TIERS) {
    if (count <= tier.maxObs) {
      return tier;
    }
  }
  return RARITY_TIERS[RARITY_TIERS.length - 1];
}

/**
 * Compute deterministic base stats (Level 1) from taxon_id, element, and rarity
 */
export function computeDeterministicStats(taxonId, element, rarityId) {
  const rng = createSeededRng(hashTaxonId(taxonId));
  const elem = ELEMENT_TYPES[element] || ELEMENT_TYPES.Wild;
  const rarity = RARITY_BY_ID[rarityId] || RARITY_BY_ID.Common;

  const roll = (min, max) => min + rng() * (max - min);

  const hp = Math.round(roll(68, 96) * elem.statBias.hp * rarity.multiplier);
  const atk = Math.round(roll(42, 64) * elem.statBias.atk * rarity.multiplier);
  const def = Math.round(roll(38, 60) * elem.statBias.def * rarity.multiplier);
  const spd = Math.round(roll(40, 66) * elem.statBias.spd * rarity.multiplier);

  return { hp, atk, def, spd };
}

/**
 * Compute effective stats at a given level (level 1 = baseStats)
 */
export function computeStatsForLevel(baseStats, level = 1) {
  const lv = Math.max(1, Number(level) || 1);
  const scale = 1 + (lv - 1) * 0.11;
  return {
    hp: Math.round(baseStats.hp * (1 + (lv - 1) * 0.13)),
    atk: Math.round(baseStats.atk * scale),
    def: Math.round(baseStats.def * scale),
    spd: Math.round(baseStats.spd * (1 + (lv - 1) * 0.08))
  };
}

/**
 * XP required to reach the next level
 */
export function xpRequiredForLevel(level) {
  return Math.round(80 + (Math.max(1, level) - 1) * 45);
}

/**
 * Select 2 deterministic moves (1 primary elemental strike + 1 tactical/buff move)
 */
export function computeDeterministicMoves(taxonId, element, rarityId) {
  // Offset seed so move selection is independent of stat rolls
  const rng = createSeededRng(hashTaxonId(`${taxonId}:moves`));
  const pool = MOVE_POOLS[element] || MOVE_POOLS.Wild;
  const rarity = RARITY_BY_ID[rarityId] || RARITY_BY_ID.Common;

  const strikeTemplate = pool.strikes[Math.floor(rng() * pool.strikes.length)];
  const tacticalTemplate = pool.tactical[Math.floor(rng() * pool.tactical.length)];

  // Slight deterministic power refinement from taxon hash & rarity
  const powerJitter = Math.floor(rng() * 9) - 3;
  const rarityBonus = Math.round((rarity.multiplier - 1) * 28);

  return [
    {
      kind: 'attack',
      name: strikeTemplate.name,
      element,
      power: strikeTemplate.power + powerJitter + rarityBonus,
      desc: strikeTemplate.desc
    },
    {
      kind: 'tactical',
      name: tacticalTemplate.name,
      element,
      effect: tacticalTemplate.effect,
      desc: tacticalTemplate.desc
    }
  ];
}

/**
 * Generate a sleek local SVG data URL emblem for offline bosses or fallback specimens
 * so there are zero broken images when offline.
 */
export function generateSpecimenArtworkDataUrl(taxon, element, rarityId) {
  const elem = ELEMENT_TYPES[element] || ELEMENT_TYPES.Wild;
  const rarity = RARITY_BY_ID[rarityId] || RARITY_BY_ID.Common;
  const rng = createSeededRng(hashTaxonId(`${taxon.id}:art`));

  const cx = 300;
  const cy = 205;
  const rings = [52, 92, 134];
  const dots = Array.from({ length: 14 }, () => {
    const angle = rng() * Math.PI * 2;
    const dist = 65 + rng() * 115;
    const x = Math.round(cx + Math.cos(angle) * dist);
    const y = Math.round(cy + Math.sin(angle) * dist * 0.72);
    const r = (2 + rng() * 3.5).toFixed(1);
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${elem.color}" opacity="${(0.25 + rng() * 0.5).toFixed(2)}"/>`;
  }).join('');

  const iconPaths = {
    Air: 'M300 132 C345 148 375 186 384 222 C352 214 328 214 300 232 C272 214 248 214 216 222 C225 186 255 148 300 132 Z M300 154 L300 262',
    Flora: 'M300 128 C346 144 362 194 342 242 C328 272 308 282 300 284 C292 282 272 272 258 242 C238 194 254 144 300 128 Z M300 144 L300 286 M300 194 L330 176 M300 226 L270 208',
    Venom: 'M300 130 L348 205 L300 282 L252 205 Z M276 196 L300 234 L324 196',
    Aqua: 'M300 126 C338 176 356 206 356 232 C356 264 331 286 300 286 C269 286 244 264 244 232 C244 206 262 176 300 126 Z M272 234 C280 254 294 264 312 264',
    Terra: 'M216 268 L272 154 L306 210 L334 168 L384 268 Z',
    Wild: 'M300 130 L322 182 L378 186 L334 222 L348 278 L300 246 L252 278 L266 222 L222 186 L278 182 Z'
  };

  const silhouette = iconPaths[element] || iconPaths.Wild;
  const label = (taxon.preferred_common_name || taxon.name || 'Specimen')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .slice(0, 28);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 420" width="600" height="420">
    <defs>
      <radialGradient id="glow" cx="50%" cy="45%" r="54%">
        <stop offset="0%" stop-color="${elem.color}" stop-opacity="0.34"/>
        <stop offset="65%" stop-color="${elem.color}" stop-opacity="0.06"/>
        <stop offset="100%" stop-color="#0B1220" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#1E293B"/>
        <stop offset="100%" stop-color="#0B1220"/>
      </linearGradient>
    </defs>
    <rect width="600" height="420" fill="url(#bg)"/>
    <rect width="600" height="420" fill="url(#glow)"/>
    ${rings.map((r) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${elem.color}" stroke-opacity="0.18" stroke-width="1.5" stroke-dasharray="6 6"/>`).join('')}
    ${dots}
    <path d="M44 82 V44 H82 M518 44 H556 V82 M44 338 V376 H82 M518 376 H556 V338" fill="none" stroke="${elem.color}" stroke-width="2.5" stroke-opacity="0.55"/>
    <path d="${silhouette}" fill="${elem.color}" fill-opacity="0.2" stroke="${elem.color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="300" y="366" text-anchor="middle" fill="#E2E8F0" font-family="system-ui, sans-serif" font-size="22" font-weight="700" letter-spacing="0.5">${label}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Fast pixel-variance & edge-contrast check on compressed canvas pixels
 * to immediately catch blank images, covered lenses, or solid-color walls.
 */
export function analyzeCanvasImageQuality(ctx, width, height) {
  try {
    const sampleW = Math.min(width, 96);
    const sampleH = Math.min(height, 96);
    const off = document.createElement('canvas');
    off.width = sampleW;
    off.height = sampleH;
    const octx = off.getContext('2d', { willReadFrequently: true });
    octx.drawImage(ctx.canvas, 0, 0, sampleW, sampleH);
    const { data } = octx.getImageData(0, 0, sampleW, sampleH);

    const n = sampleW * sampleH;
    const lum = new Float32Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      const y = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      lum[i] = y;
      sum += y;
    }
    const mean = sum / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const d = lum[i] - mean;
      varSum += d * d;
    }
    const luminanceStd = Math.sqrt(varSum / n);

    // Average neighbor luminance gradient (edge energy)
    let edgeSum = 0;
    let edgeCount = 0;
    for (let y = 0; y < sampleH - 1; y++) {
      for (let x = 0; x < sampleW - 1; x++) {
        const i = y * sampleW + x;
        edgeSum += Math.abs(lum[i] - lum[i + 1]) + Math.abs(lum[i] - lum[i + sampleW]);
        edgeCount += 2;
      }
    }
    const edgeEnergy = edgeCount ? edgeSum / edgeCount : 0;

    const isBlankOrFlat = luminanceStd < 11 || edgeEnergy < 2.6;
    let reason = null;
    if (luminanceStd < 11) {
      reason = 'Blank, dark, or solid-color image detected — snap a real wild plant or animal!';
    } else if (edgeEnergy < 2.6) {
      reason = 'Image has almost no visual detail — try a clearer photo of wildlife.';
    }

    return {
      luminanceStd: Number(luminanceStd.toFixed(1)),
      edgeEnergy: Number(edgeEnergy.toFixed(2)),
      isBlankOrFlat,
      reason
    };
  } catch {
    return { luminanceStd: 50, edgeEnergy: 10, isBlankOrFlat: false, reason: null };
  }
}

/**
 * Resize and compress a user-uploaded photo file using HTML5 <canvas>
 * Constraints: max 600px wide, JPEG 0.8 quality.
 * Returns { dataUrl, width, height, sizeKB, quality }.
 */
export function compressImageFile(file, maxWidth = 600, quality = 0.8) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode the selected image.'));
      img.onload = () => {
        const origW = img.naturalWidth || img.width;
        const origH = img.naturalHeight || img.height;
        const scale = origW > maxWidth ? maxWidth / origW : 1;
        const width = Math.max(1, Math.round(origW * scale));
        const height = Math.max(1, Math.round(origH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, width, height);

        const imageQuality = analyzeCanvasImageQuality(ctx, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const approxBytes = Math.round((dataUrl.length * 3) / 4);
        const sizeKB = Math.max(1, Math.round(approxBytes / 1024));

        resolve({ dataUrl, width, height, sizeKB, quality: imageQuality });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Compress an existing remote/CORS image URL to canvas (used optionally when
 * generating a card without a camera photo, falling back to local SVG art).
 */
export function compressRemoteImageUrl(url, maxWidth = 600, quality = 0.8) {
  return new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 4500);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const origW = img.naturalWidth || img.width;
        const origH = img.naturalHeight || img.height;
        const scale = origW > maxWidth ? maxWidth / origW : 1;
        const width = Math.max(1, Math.round(origW * scale));
        const height = Math.max(1, Math.round(origH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Create a complete collectible TerraMon card object from an iNaturalist taxon
 */
export function generateTerraMonCard(taxon, options = {}) {
  const taxonId = Number(taxon.id);
  const scientificName = taxon.name || 'Unknown species';
  const commonName = taxon.preferred_common_name || scientificName;
  const iconicTaxonName = taxon.iconic_taxon_name || 'Unknown';
  const observationsCount = Number.isFinite(Number(taxon.observations_count))
    ? Number(taxon.observations_count)
    : 10000;

  const element = mapIconicTaxonToElement(iconicTaxonName);
  const rarity = computeRarityTier(observationsCount);
  const baseStats = computeDeterministicStats(taxonId, element, rarity.id);
  const moves = computeDeterministicMoves(taxonId, element, rarity.id);
  const level = Math.max(1, Number(options.level) || 1);
  const xp = Math.max(0, Number(options.xp) || 0);

  const photoDataUrl =
    options.photoDataUrl ||
    generateSpecimenArtworkDataUrl(
      { id: taxonId, name: scientificName, preferred_common_name: commonName },
      element,
      rarity.id
    );

  const uid =
    options.uid ||
    `tm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  return {
    uid,
    taxonId,
    scientificName,
    commonName,
    iconicTaxonName,
    observationsCount,
    element,
    rarity: rarity.id,
    baseStats,
    moves,
    level,
    xp,
    photoDataUrl,
    photoMeta: options.photoMeta || null,
    capturedAt: options.capturedAt || new Date().toISOString(),
    locationLabel: (options.locationLabel || 'Field Capture').trim() || 'Field Capture',
    isPlayerPhoto: Boolean(options.isPlayerPhoto),
    cvVerified: Boolean(options.cvVerified),
    cvConfidence: Number.isFinite(Number(options.cvConfidence)) ? Number(options.cvConfidence) : null,
    cvDetectedGroup: options.cvDetectedGroup || null
  };
}
