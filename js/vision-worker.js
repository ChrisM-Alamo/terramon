/**
 * TerraMon On-Device Computer Vision Web Worker
 * Runs Xenova/clip-vit-base-patch32 (q8 quantized ONNX) via @huggingface/transformers v3
 * 100% locally in the browser — zero API keys, zero user accounts, cached for offline use.
 */

const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1';
const MODEL_ID = 'Xenova/clip-vit-base-patch32';

let classifierPromise = null;
const fileProgress = new Map();

const BIO_GROUP_PROMPTS = [
  { iconic: 'Aves', label: 'a nature photograph of a wild bird' },
  { iconic: 'Insecta', label: 'a close-up nature photograph of an insect, butterfly, bee, beetle, or dragonfly' },
  { iconic: 'Plantae', label: 'a nature photograph of a wild plant, tree, leaf, cactus, or flower' },
  { iconic: 'Fungi', label: 'a nature photograph of a mushroom or wild fungus' },
  { iconic: 'Reptilia', label: 'a nature photograph of a lizard, snake, or turtle' },
  { iconic: 'Arachnida', label: 'a close-up nature photograph of a spider or arachnid' },
  { iconic: 'Amphibia', label: 'a nature photograph of a frog, toad, or salamander' },
  { iconic: 'Mammalia', label: 'a nature photograph of a wild mammal like a squirrel, deer, fox, rabbit, or raccoon' }
];

const DECOY_PROMPTS = [
  { key: 'blank', friendly: 'a blank surface or solid wall', label: 'a blank wall, solid color, floor, or empty background' },
  { key: 'indoor', friendly: 'an indoor object or room', label: 'an indoor room, furniture, desk, or household object' },
  { key: 'screen', friendly: 'a screen or printed picture', label: 'a computer monitor, phone screen, or television display' },
  { key: 'human', friendly: 'a person or selfie', label: 'a human face, selfie, hand, or person indoors' },
  { key: 'toy', friendly: 'a toy or drawing', label: 'a plastic toy, plushie, cartoon, or drawing' }
];

const GROUP_FRIENDLY = {
  Aves: 'wild bird',
  Insecta: 'insect or butterfly',
  Plantae: 'plant, tree, leaf, or flower',
  Fungi: 'mushroom or fungus',
  Reptilia: 'reptile, lizard, snake, or turtle',
  Arachnida: 'spider or arachnid',
  Amphibia: 'frog, toad, or salamander',
  Actinopterygii: 'fish',
  Mollusca: 'snail, slug, or mollusk',
  Mammalia: 'wild mammal'
};

function emitAggregateProgress(info) {
  if (!info) return;
  if (info.file && Number.isFinite(info.loaded) && Number.isFinite(info.total) && info.total > 0) {
    fileProgress.set(info.file, { loaded: info.loaded, total: info.total });
  }
  let totalLoaded = 0;
  let totalSize = 0;
  for (const item of fileProgress.values()) {
    totalLoaded += item.loaded;
    totalSize += item.total;
  }
  const percent =
    totalSize > 0
      ? Math.min(99, Math.round((totalLoaded / totalSize) * 100))
      : Number.isFinite(info.progress)
        ? Math.round(info.progress)
        : null;

  self.postMessage({
    type: 'progress',
    status: info.status || 'loading',
    file: info.file || '',
    percent
  });
}

async function getClassifier() {
  if (!classifierPromise) {
    classifierPromise = (async () => {
      const { env, pipeline } = await import(TRANSFORMERS_CDN);
      env.allowLocalModels = false;
      env.useBrowserCache = true;
      if (env.backends?.onnx?.wasm) {
        // GitHub Pages has no COOP/COEP headers (no SharedArrayBuffer), so use single-threaded WASM.
        env.backends.onnx.wasm.numThreads = 1;
        env.backends.onnx.wasm.proxy = false;
      }
      return pipeline('zero-shot-image-classification', MODEL_ID, {
        dtype: 'q8',
        progress_callback: emitAggregateProgress
      });
    })().catch((err) => {
      classifierPromise = null;
      throw err;
    });
  }
  return classifierPromise;
}

async function classifyGroup(imageDataUrl) {
  const clf = await getClassifier();
  const allPrompts = [
    ...BIO_GROUP_PROMPTS.map((g) => g.label),
    ...DECOY_PROMPTS.map((d) => d.label)
  ];

  const scores = await clf(imageDataUrl, allPrompts, {
    hypothesis_template: '{}'
  });

  const bioByLabel = new Map(BIO_GROUP_PROMPTS.map((g) => [g.label, g]));
  const decoyByLabel = new Map(DECOY_PROMPTS.map((d) => [d.label, d]));

  let wildlifeScore = 0;
  let decoyScore = 0;
  const bioRanked = [];
  const decoyRanked = [];

  for (const item of scores) {
    const bio = bioByLabel.get(item.label);
    if (bio) {
      wildlifeScore += item.score;
      bioRanked.push({ iconic: bio.iconic, score: item.score });
    } else {
      const decoy = decoyByLabel.get(item.label);
      if (decoy) {
        decoyScore += item.score;
        decoyRanked.push({ key: decoy.key, friendly: decoy.friendly, score: item.score });
      }
    }
  }

  bioRanked.sort((a, b) => b.score - a.score);
  decoyRanked.sort((a, b) => b.score - a.score);

  const topBio = bioRanked[0] || { iconic: 'Plantae', score: 0 };
  const topDecoy = decoyRanked[0] || { key: 'blank', friendly: 'non-wildlife scene', score: 0 };
  const isWildlife = wildlifeScore >= 0.54 && topBio.score >= topDecoy.score * 0.85;

  return {
    isWildlife,
    wildlifeScore,
    decoyScore,
    topGroup: topBio.iconic,
    topGroupScore: topBio.score,
    rankedGroups: bioRanked.slice(0, 3),
    topDecoy
  };
}

async function rankSpecies(imageDataUrl, candidates) {
  const clf = await getClassifier();
  const safeList = (candidates || []).slice(0, 28);
  if (safeList.length === 0) return [];

  const labelToCandidate = new Map();
  const labels = [];

  for (const cand of safeList) {
    const common = cand.preferred_common_name || cand.name;
    const sci = cand.name;
    const prompt =
      common.toLowerCase() === sci.toLowerCase()
        ? `a nature photo of ${sci}`
        : `a nature photo of a ${common} (${sci})`;
    if (!labelToCandidate.has(prompt)) {
      labelToCandidate.set(prompt, cand);
      labels.push(prompt);
    }
  }

  const results = await clf(imageDataUrl, labels, {
    hypothesis_template: '{}'
  });

  return results
    .map((r) => ({
      taxon: labelToCandidate.get(r.label),
      score: r.score
    }))
    .filter((r) => Boolean(r.taxon))
    .sort((a, b) => b.score - a.score);
}

async function verifySpecies(imageDataUrl, taxon) {
  const clf = await getClassifier();
  const common = taxon.preferred_common_name || taxon.name;
  const sci = taxon.name;
  const groupName = GROUP_FRIENDLY[taxon.iconic_taxon_name] || 'wild organism';

  const targetPrompt = `a nature photograph of a ${common} (${sci})`;
  const groupPrompt = `a nature photograph of a ${groupName}`;
  const otherBioPrompt = 'a nature photograph of a completely different unrelated animal or plant';

  const labels = [
    targetPrompt,
    groupPrompt,
    otherBioPrompt,
    ...DECOY_PROMPTS.map((d) => d.label)
  ];

  const scores = await clf(imageDataUrl, labels, {
    hypothesis_template: '{}'
  });

  const byLabel = new Map(scores.map((s) => [s.label, s.score]));
  const targetScore = byLabel.get(targetPrompt) || 0;
  const groupScore = byLabel.get(groupPrompt) || 0;
  const otherBioScore = byLabel.get(otherBioPrompt) || 0;
  const matchMass = targetScore + groupScore;

  let topDecoy = { friendly: 'a non-wildlife object', score: 0 };
  let decoyTotal = 0;
  for (const d of DECOY_PROMPTS) {
    const s = byLabel.get(d.label) || 0;
    decoyTotal += s;
    if (s > topDecoy.score) topDecoy = { friendly: d.friendly, score: s };
  }

  const verified = decoyTotal < 0.42 && matchMass >= 0.48 && matchMass >= otherBioScore * 0.9;
  const confidence = Math.min(0.99, Math.max(targetScore, matchMass * 0.85));

  let reason = '';
  if (verified) {
    reason = `Photo matches ${common} (${Math.round(confidence * 100)}% visual match).`;
  } else if (decoyTotal >= 0.42) {
    reason = `Looks like ${topDecoy.friendly} rather than ${common} — saved as Unverified.`;
  } else {
    reason = `Photo doesn't strongly match a ${groupName} (${common}) — saved as Unverified.`;
  }

  return { verified, confidence, reason };
}

self.addEventListener('message', async (event) => {
  const { id, action, payload } = event.data || {};
  try {
    if (action === 'preload') {
      await getClassifier();
      self.postMessage({ id, ok: true, result: { ready: true } });
    } else if (action === 'classify_group') {
      const result = await classifyGroup(payload.imageDataUrl);
      self.postMessage({ id, ok: true, result });
    } else if (action === 'rank_species') {
      const result = await rankSpecies(payload.imageDataUrl, payload.candidates);
      self.postMessage({ id, ok: true, result });
    } else if (action === 'verify_species') {
      const result = await verifySpecies(payload.imageDataUrl, payload.taxon);
      self.postMessage({ id, ok: true, result });
    } else {
      throw new Error(`Unknown vision worker action: ${action}`);
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || 'On-device AI Vision failed to run.'
    });
  }
});
