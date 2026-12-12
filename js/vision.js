/**
 * TerraMon On-Device Computer Vision Controller
 * Coordinates the lazy-loaded CLIP Web Worker with iNaturalist local species
 * candidates and the offline wildlife catalog.
 */

import { OFFLINE_WILDLIFE_CATALOG } from './constants.js';
import { fetchSpeciesByIconicTaxon } from './inat.js';

const CACHE_FLAG_KEY = 'terramon_cv_model_cached_v1';

let worker = null;
let modelLoaded = false;
let reqSeq = 0;
const pending = new Map();
let progressListeners = new Set();

export function hasCachedVisionModel() {
  try {
    return localStorage.getItem(CACHE_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

export function isVisionModelLoaded() {
  return modelLoaded;
}

function markModelCached() {
  modelLoaded = true;
  try {
    localStorage.setItem(CACHE_FLAG_KEY, '1');
  } catch {
    // Ignore storage quota errors
  }
}

function ensureWorker() {
  if (worker) return worker;
  const workerUrl = new URL('./vision-worker.js', import.meta.url);
  worker = new Worker(workerUrl, { type: 'module' });
  worker.addEventListener('message', (event) => {
    const msg = event.data || {};
    if (msg.type === 'progress') {
      for (const listener of progressListeners) {
        try {
          listener(msg);
        } catch {
          // ignore listener errors
        }
      }
      return;
    }

    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);

    if (msg.ok) {
      entry.resolve(msg.result);
    } else {
      entry.reject(new Error(msg.error || 'Vision worker error'));
    }
  });

  worker.addEventListener('error', (err) => {
    const detail = err?.message || 'Could not start AI Vision worker';
    const error = new Error(detail.replace(/\.+$/, ''));
    for (const entry of pending.values()) {
      entry.reject(error);
    }
    pending.clear();
    worker = null;
    modelLoaded = false;
  });

  return worker;
}

function callWorker(action, payload = {}, onProgress = null) {
  const w = ensureWorker();
  const id = ++reqSeq;
  if (onProgress) progressListeners.add(onProgress);

  return new Promise((resolve, reject) => {
    pending.set(id, {
      resolve: (val) => {
        if (onProgress) progressListeners.delete(onProgress);
        resolve(val);
      },
      reject: (err) => {
        if (onProgress) progressListeners.delete(onProgress);
        reject(err);
      }
    });
    w.postMessage({ id, action, payload });
  });
}

/**
 * Pre-download and initialize the quantized CLIP model (great on home Wi-Fi!)
 */
export async function preloadVisionModel(onProgress) {
  await callWorker('preload', {}, onProgress);
  markModelCached();
  return true;
}

/**
 * Assemble candidate species for Stage 2 CLIP ranking:
 * 1. Matching local radar species already cached
 * 2. Live iNaturalist species_counts for the detected iconic_taxon (near GPS if available)
 * 3. Built-in offline wildlife catalog for the detected group(s)
 */
async function buildCandidateSpeciesPool(topGroups, { lat, lng, radarSpecies = [] }) {
  const primaryGroup = topGroups[0]?.iconic || 'Plantae';
  const secondaryGroup = topGroups[1]?.iconic || null;
  const targetGroups = new Set([primaryGroup, ...(secondaryGroup ? [secondaryGroup] : [])]);

  const byId = new Map();
  const addTaxon = (t) => {
    if (!t || !t.id || byId.has(t.id)) return;
    byId.set(t.id, t);
  };

  // 1. Pull matching local radar species first
  for (const sp of radarSpecies) {
    if (targetGroups.has(sp.iconic_taxon_name)) addTaxon(sp);
  }

  // 2. Fetch live iNaturalist candidates for the detected biological group
  if (navigator.onLine) {
    try {
      const liveCandidates = await fetchSpeciesByIconicTaxon(primaryGroup, {
        lat,
        lng,
        radiusKm: 25,
        perPage: 22
      });
      for (const sp of liveCandidates) addTaxon(sp);
    } catch {
      // Fall back gracefully to offline catalog
    }
  }

  // 3. Top up with curated offline wildlife catalog in the detected group(s)
  for (const sp of OFFLINE_WILDLIFE_CATALOG) {
    if (byId.size >= 26) break;
    if (sp.iconic_taxon_name === primaryGroup) addTaxon(sp);
  }
  if (byId.size < 12 && secondaryGroup) {
    for (const sp of OFFLINE_WILDLIFE_CATALOG) {
      if (byId.size >= 24) break;
      if (sp.iconic_taxon_name === secondaryGroup) addTaxon(sp);
    }
  }

  return [...byId.values()].slice(0, 26);
}

/**
 * Full 2-stage on-device Computer Vision identification:
 * - Instant blank/flat photo gate
 * - Stage 1: Wildlife vs non-wildlife anti-cheat + biological group classification
 * - Stage 2: Zero-shot species ranking against local iNaturalist + offline candidates
 */
export async function identifyPhotoWithAI({
  dataUrl,
  quality,
  lat = null,
  lng = null,
  radarSpecies = [],
  onProgress = null,
  onStage = null
}) {
  if (quality?.isBlankOrFlat) {
    return {
      status: 'rejected_blank',
      verified: false,
      message: quality.reason || 'Blank or low-detail photo detected — cannot verify.',
      matches: []
    };
  }

  onStage?.(modelLoaded ? 'ANALYZING PHOTO ON-DEVICE...' : 'LOADING ON-DEVICE AI VISION...');
  const groupResult = await callWorker('classify_group', { imageDataUrl: dataUrl }, onProgress);
  markModelCached();

  if (!groupResult.isWildlife) {
    const decoyPct = Math.round((groupResult.topDecoy?.score || groupResult.decoyScore || 0) * 100);
    const decoyName = groupResult.topDecoy?.friendly || 'a non-wildlife scene';
    return {
      status: 'rejected_non_wildlife',
      verified: false,
      groupResult,
      message: `Not verified: looks like ${decoyName} (${decoyPct}%). Snap real wildlife for the Verified badge & +20% XP!`,
      matches: []
    };
  }

  onStage?.(`DETECTED ${groupResult.topGroup.toUpperCase()} — MATCHING LOCAL SPECIES...`);
  const candidates = await buildCandidateSpeciesPool(groupResult.rankedGroups, {
    lat,
    lng,
    radarSpecies
  });

  const ranked = await callWorker(
    'rank_species',
    { imageDataUrl: dataUrl, candidates },
    onProgress
  );

  const topMatches = ranked.slice(0, 5);
  return {
    status: 'verified',
    verified: true,
    groupResult,
    detectedGroup: groupResult.topGroup,
    wildlifeScore: groupResult.wildlifeScore,
    matches: topMatches,
    message: `AI detected ${groupResult.topGroup} (${Math.round(groupResult.wildlifeScore * 100)}% wildlife confidence). Tap a match to mint a CV Verified card!`
  };
}

/**
 * Verify whether a manually searched species matches the player's current photo
 */
export async function verifyManualTaxonWithAI({ dataUrl, quality, taxon, onProgress = null }) {
  if (!dataUrl) {
    return {
      verified: false,
      confidence: 0,
      reason: 'No photo uploaded — snap a real wildlife photo to earn the Verified badge!'
    };
  }
  if (quality?.isBlankOrFlat) {
    return {
      verified: false,
      confidence: 0,
      reason: quality.reason || 'Blank or flat image detected — cannot verify.'
    };
  }

  const res = await callWorker(
    'verify_species',
    { imageDataUrl: dataUrl, taxon },
    onProgress
  );
  markModelCached();
  return res;
}
