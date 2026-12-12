/**
 * TerraMon — Main TerraDex PWA Application Controller
 */

import {
  ELEMENT_ORDER,
  ELEMENT_TYPES,
  RARITY_TIERS,
  STARTER_FIELD_KIT
} from './constants.js';
import {
  compressImageFile,
  computeStatsForLevel,
  generateTerraMonCard,
  mapIconicTaxonToElement
} from './generator.js';
import {
  clearAllData,
  deleteCard,
  estimateStorageUsage,
  exportBackupData,
  getAllCards,
  getBattleStats,
  getRadarCache,
  getSquad,
  importBackupData,
  saveBattleStats,
  saveCard,
  saveCardsBulk,
  saveRadarCache,
  saveSquad
} from './db.js';
import {
  fetchNearbySpeciesCounts,
  fetchTaxonById,
  getCurrentPosition,
  searchTaxaAutocomplete
} from './inat.js';
import {
  applyBattleVictoryRewards,
  createBattleState,
  doesPlayerActFirst,
  executeBattleStep
} from './battle.js';
import {
  hasCachedVisionModel,
  identifyPhotoWithAI,
  isVisionModelLoaded,
  preloadVisionModel,
  verifyManualTaxonWithAI
} from './vision.js';
import {
  escapeHtml,
  formatNumber,
  getCardPower,
  renderBattleActionDeck,
  renderCombatantHud,
  renderDexMiniCard,
  renderElementBadge,
  renderFullTerraMonCard,
  renderRarityBadge,
  renderTypeChartHtml
} from './ui.js';

/* ==================== Application State ==================== */
const appState = {
  activeTab: 'scan',
  cards: [],
  squad: [],
  stats: {
    battleWins: 0,
    battleLosses: 0,
    totalBattles: 0,
    winStreak: 0,
    bestStreak: 0,
    totalXpEarned: 0
  },
  radarCache: { species: [], locationLabel: '', lat: null, lng: null, updatedAt: null },

  // Scan & On-Device CV state
  capturedPhoto: null, // { dataUrl, width, height, sizeKB, quality }
  selectedTaxon: null,
  previewCard: null,
  cvScanning: false,
  cvVerified: false,
  cvConfidence: null,
  cvDetectedGroup: null,
  cvMatches: [],
  searchAbort: null,
  searchDebounce: null,

  // TerraDex filter state
  dexElementFilter: 'All',
  dexSearchText: '',
  dexSort: 'newest',

  // Battle state
  battle: null,
  battleBusy: false,
  battleRunId: 0,
  battleBanner: { text: 'CHOOSE YOUR MOVE', tone: '' },
  actingSide: null,
  switchDrawerOpen: false,
  lastBattleMode: 'wild',
  deferredInstallPrompt: null
};

const $ = (id) => document.getElementById(id);

let toastTimer = null;
function showToast(message, duration = 2600) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration);
}

/* ==================== Initialization ==================== */
async function init() {
  registerServiceWorker();
  setupInstallPrompt();
  setupNetworkIndicator();
  setupNavigation();
  setupScanHandlers();
  setupDexHandlers();
  setupBattleHandlers();
  setupModalHandlers();

  await refreshFromDB();

  // Populate cached radar species if available from previous session
  if (appState.radarCache.species.length > 0) {
    renderRadarResults(appState.radarCache.species, appState.radarCache.locationLabel, true);
  }

  // Render static type charts
  $('settingsTypeChart').innerHTML = renderTypeChartHtml();
  $('typeChartModalBody').innerHTML = renderTypeChartHtml();
}

async function refreshFromDB() {
  const [cards, squad, stats, radarCache] = await Promise.all([
    getAllCards(),
    getSquad(),
    getBattleStats(),
    getRadarCache()
  ]);

  const cardSet = new Set(cards.map((c) => c.uid));
  const cleanSquad = squad.filter((uid) => cardSet.has(uid));

  appState.cards = cards;
  appState.squad = cleanSquad;
  appState.stats = stats;
  appState.radarCache = radarCache;

  renderDexView();
  renderSquadView();
  renderBattleLobby();
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function setupInstallPrompt() {
  const btn = $('installBtn');
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    appState.deferredInstallPrompt = event;
    btn.classList.remove('hidden');
  });

  btn.addEventListener('click', async () => {
    if (!appState.deferredInstallPrompt) return;
    appState.deferredInstallPrompt.prompt();
    await appState.deferredInstallPrompt.userChoice;
    appState.deferredInstallPrompt = null;
    btn.classList.add('hidden');
  });
}

function setupNetworkIndicator() {
  const pill = $('networkStatus');
  const label = $('networkStatusLabel');
  const update = () => {
    const online = navigator.onLine;
    pill.classList.toggle('online', online);
    pill.classList.toggle('offline', !online);
    label.textContent = online ? 'ONLINE' : 'OFFLINE';
    renderBattleLobby();
  };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

/* ==================== Navigation ==================== */
function setupNavigation() {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
}

function switchTab(tabId) {
  appState.activeTab = tabId;
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabId}`);
  });
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

/* ==================== TAB 1: SCAN & IDENTIFY ==================== */
function setupScanHandlers() {
  const cameraInput = $('cameraInput');
  const uploadInput = $('uploadInput');
  const clearPhotoBtn = $('clearPhotoBtn');
  const searchInput = $('speciesSearchInput');
  const clearSearchBtn = $('clearSearchBtn');
  const nearbyRadarBtn = $('nearbyRadarBtn');
  const locationInput = $('locationLabelInput');
  const captureCardBtn = $('captureCardBtn');
  const resetScanBtn = $('resetScanBtn');

  // Photo upload / camera snap -> HTML5 Canvas resize & compress (max 600px, JPEG 0.8)
  const handlePhotoInputChange = async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      $('photoTelemetry').textContent = 'COMPRESSING...';
      const compressed = await compressImageFile(file, 600, 0.8);
      appState.capturedPhoto = compressed;
      resetCvVerificationState();

      $('photoPreviewImg').src = compressed.dataUrl;
      $('photoPreviewImg').classList.remove('hidden');
      $('viewfinderPlaceholder').classList.add('hidden');
      clearPhotoBtn.classList.remove('hidden');
      $('cameraBtnLabel').textContent = 'Retake';
      $('uploadBtnLabel').textContent = 'Replace';
      $('photoTelemetry').textContent = `${compressed.width}×${compressed.height} • ${compressed.sizeKB} KB • JPEG 0.8`;

      // Show On-Device AI Vision Scanner Box
      $('cvScannerBox').classList.remove('hidden');
      $('cvMatchesList').classList.add('hidden');
      $('cvProgressWrap').classList.add('hidden');

      if (compressed.quality?.isBlankOrFlat) {
        setCvStatus(compressed.quality.reason, 'warn');
        $('cvStateBadge').textContent = 'UNVERIFIED';
        $('runAiScanBtn').disabled = true;
        $('runAiScanLabel').textContent = 'Photo Too Flat / Blank to Verify';
        showToast('Blank or low-detail photo — snap real wildlife for Verified status!');
      } else {
        $('runAiScanBtn').disabled = false;
        const cached = isVisionModelLoaded() || hasCachedVisionModel();
        $('cvStateBadge').textContent = cached ? 'AI READY • OFFLINE' : 'FREE • ~150MB 1ST RUN';
        $('runAiScanLabel').textContent = cached
          ? 'Re-run AI Identify Photo'
          : 'AI Identify Photo (Earn Verified +20% XP)';
        setCvStatus('', '');
        showToast(`Photo compressed to ${compressed.sizeKB} KB`);

        // Auto-scan immediately if AI model is already cached on device
        if (cached) {
          runAiVisionScan();
        }
      }

      rebuildPreviewCard();
    } catch (err) {
      $('photoTelemetry').textContent = 'READY • MAX 600PX JPEG';
      showToast(err.message || 'Could not process image.');
    }
    input.value = '';
  };

  cameraInput.addEventListener('change', handlePhotoInputChange);
  uploadInput.addEventListener('change', handlePhotoInputChange);
  $('runAiScanBtn').addEventListener('click', runAiVisionScan);

  clearPhotoBtn.addEventListener('click', () => {
    appState.capturedPhoto = null;
    resetCvVerificationState();
    $('photoPreviewImg').src = '';
    $('photoPreviewImg').classList.add('hidden');
    $('viewfinderPlaceholder').classList.remove('hidden');
    clearPhotoBtn.classList.add('hidden');
    $('cvScannerBox').classList.add('hidden');
    $('cameraBtnLabel').textContent = 'Take Photo';
    $('uploadBtnLabel').textContent = 'Upload Photo';
    $('photoTelemetry').textContent = 'READY • MAX 600PX JPEG';
    rebuildPreviewCard();
  });

  // Fast debounced iNaturalist Taxa Autocomplete
  searchInput.addEventListener('input', () => {
    const q = searchInput.value.trim();
    clearSearchBtn.classList.toggle('hidden', q.length === 0);
    clearTimeout(appState.searchDebounce);

    if (q.length < 2) {
      $('searchResults').classList.add('hidden');
      $('searchStatus').classList.add('hidden');
      return;
    }

    appState.searchDebounce = setTimeout(() => runSpeciesSearch(q), 260);
  });

  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearSearchBtn.classList.add('hidden');
    $('searchResults').classList.add('hidden');
    $('searchStatus').classList.add('hidden');
    searchInput.focus();
  });

  // Nearby Wild Radar (Geolocation + iNat observations/species_counts)
  nearbyRadarBtn.addEventListener('click', runNearbyWildRadar);

  locationInput.addEventListener('input', () => {
    if (appState.selectedTaxon) rebuildPreviewCard();
  });

  captureCardBtn.addEventListener('click', handleCaptureAndSave);
  resetScanBtn.addEventListener('click', resetScanWorkspace);
}

async function runSpeciesSearch(query) {
  const statusEl = $('searchStatus');
  const resultsEl = $('searchResults');

  if (appState.searchAbort) appState.searchAbort.abort();
  appState.searchAbort = new AbortController();

  statusEl.classList.remove('hidden', 'error');
  statusEl.textContent = `QUERYING iNATURALIST FOR "${query.toUpperCase()}"...`;

  try {
    const taxa = await searchTaxaAutocomplete(query, {
      perPage: 10,
      signal: appState.searchAbort.signal
    });

    if (taxa.length === 0) {
      statusEl.textContent = 'NO MATCHING TAXA FOUND. TRY COMMON OR SCIENTIFIC NAME.';
      resultsEl.classList.add('hidden');
      return;
    }

    statusEl.classList.add('hidden');
    resultsEl.innerHTML = taxa
      .map((t) => {
        const element = mapIconicTaxonToElement(t.iconic_taxon_name);
        const thumb = t.default_photo_url || './icons/icon.svg';
        return `
          <button type="button" class="taxon-option" data-taxon-id="${t.id}">
            <img class="taxon-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" onerror="this.src='./icons/icon.svg'">
            <div class="taxon-meta">
              <div class="taxon-common">${escapeHtml(t.preferred_common_name)}</div>
              <div class="taxon-sci">${escapeHtml(t.name)}</div>
            </div>
            <div class="taxon-right">
              ${renderElementBadge(element)}
              <span class="mono-micro">${formatNumber(t.observations_count)} obs</span>
            </div>
          </button>
        `;
      })
      .join('');

    resultsEl.classList.remove('hidden');
    resultsEl.querySelectorAll('.taxon-option').forEach((btn, idx) => {
      btn.addEventListener('click', () => selectSpeciesTaxon(taxa[idx]));
    });
  } catch (err) {
    if (err.name === 'AbortError') return;
    statusEl.classList.remove('hidden');
    statusEl.classList.add('error');
    statusEl.textContent = navigator.onLine
      ? `API ERROR: ${err.message}`
      : 'OFFLINE — LIVE TAXA SEARCH REQUIRES SIGNAL. USE RADAR CACHE OR STARTER KIT.';
    resultsEl.classList.add('hidden');
  }
}

function resetCvVerificationState() {
  appState.cvVerified = false;
  appState.cvConfidence = null;
  appState.cvDetectedGroup = null;
  appState.cvMatches = [];
}

function setCvStatus(message, tone = '') {
  const el = $('cvStatusMsg');
  if (!el) return;
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
    el.className = 'mono-status hidden';
    return;
  }
  el.className = `mono-status${tone ? ` ${tone}` : ''}`;
  el.textContent = message;
}

async function runAiVisionScan() {
  if (!appState.capturedPhoto || appState.cvScanning) return;
  if (appState.capturedPhoto.quality?.isBlankOrFlat) {
    setCvStatus(appState.capturedPhoto.quality.reason, 'warn');
    return;
  }

  appState.cvScanning = true;
  const btn = $('runAiScanBtn');
  const progressWrap = $('cvProgressWrap');
  const progressLabel = $('cvProgressLabel');
  const progressPct = $('cvProgressPct');
  const progressFill = $('cvProgressFill');

  btn.disabled = true;
  $('runAiScanLabel').textContent = 'Scanning Photo On-Device...';
  $('cvMatchesList').classList.add('hidden');
  progressWrap.classList.remove('hidden');
  progressLabel.textContent = isVisionModelLoaded() ? 'RUNNING VISION AI...' : 'LOADING ON-DEVICE AI MODEL...';
  progressPct.textContent = isVisionModelLoaded() ? '100%' : '0%';
  progressFill.style.width = isVisionModelLoaded() ? '100%' : '5%';

  try {
    const result = await identifyPhotoWithAI({
      dataUrl: appState.capturedPhoto.dataUrl,
      quality: appState.capturedPhoto.quality,
      lat: appState.radarCache.lat,
      lng: appState.radarCache.lng,
      radarSpecies: appState.radarCache.species,
      onProgress: (info) => {
        if (Number.isFinite(info.percent)) {
          progressPct.textContent = `${info.percent}%`;
          progressFill.style.width = `${Math.max(4, info.percent)}%`;
          progressLabel.textContent =
            info.percent < 99 ? 'DOWNLOADING AI MODEL (1ST TIME)...' : 'INITIALIZING ON-DEVICE AI...';
        }
      },
      onStage: (stageMsg) => {
        progressLabel.textContent = stageMsg;
        setCvStatus(stageMsg, '');
      }
    });

    progressWrap.classList.add('hidden');
    $('cvStateBadge').textContent = result.verified ? 'CV VERIFIED ✓' : 'UNVERIFIED';

    if (!result.verified) {
      resetCvVerificationState();
      setCvStatus(result.message, 'warn');
      $('runAiScanLabel').textContent = 'Re-scan Photo with AI';
      await rebuildPreviewCard();
      return;
    }

    appState.cvMatches = result.matches || [];
    appState.cvDetectedGroup = result.detectedGroup;
    setCvStatus(result.message, 'success');
    $('runAiScanLabel').textContent = 'Re-run AI Identify Photo';
    renderCvMatches(appState.cvMatches);

    // Automatically select top AI match if user hasn't picked a species yet
    if (appState.cvMatches.length > 0) {
      const top = appState.cvMatches[0];
      await selectSpeciesTaxon(top.taxon, {
        fromAiMatch: true,
        confidence: top.score,
        detectedGroup: result.detectedGroup
      });
      showToast(`AI Verified: ${top.taxon.preferred_common_name} (+20% XP!)`);
    }
  } catch (err) {
    progressWrap.classList.add('hidden');
    setCvStatus(`AI Vision unavailable: ${err.message}. You can still search manually below.`, 'error');
    $('runAiScanLabel').textContent = 'Retry AI Identify Photo';
  } finally {
    appState.cvScanning = false;
    btn.disabled = Boolean(appState.capturedPhoto?.quality?.isBlankOrFlat);
  }
}

function renderCvMatches(matches) {
  const list = $('cvMatchesList');
  if (!matches || matches.length === 0) {
    list.classList.add('hidden');
    return;
  }

  list.innerHTML = matches
    .map((m, idx) => {
      const t = m.taxon;
      const element = mapIconicTaxonToElement(t.iconic_taxon_name);
      const pct = Math.max(1, Math.round((m.score || 0) * 100));
      const thumb = t.default_photo_url || './icons/icon.svg';
      const selected = appState.selectedTaxon?.id === t.id ? 'selected' : '';
      return `
        <button type="button" class="cv-match-btn ${selected}" data-cv-idx="${idx}">
          <img class="taxon-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" onerror="this.src='./icons/icon.svg'">
          <div class="taxon-meta">
            <div class="taxon-common">${escapeHtml(t.preferred_common_name)}</div>
            <div class="taxon-sci">${escapeHtml(t.name)}</div>
          </div>
          <div class="taxon-right">
            <span class="cv-conf-pill">${pct}% MATCH</span>
            ${renderElementBadge(element)}
          </div>
        </button>
      `;
    })
    .join('');

  list.classList.remove('hidden');
  list.querySelectorAll('.cv-match-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = matches[Number(btn.dataset.cvIdx)];
      if (!m) return;
      selectSpeciesTaxon(m.taxon, {
        fromAiMatch: true,
        confidence: m.score,
        detectedGroup: appState.cvDetectedGroup
      });
    });
  });
}

async function runNearbyWildRadar() {
  const btn = $('nearbyRadarBtn');
  const statusEl = $('radarStatus');
  btn.disabled = true;
  statusEl.classList.remove('hidden', 'error');
  statusEl.textContent = 'ACQUIRING GPS COORDINATES...';

  try {
    const pos = await getCurrentPosition();
    if (!$('locationLabelInput').value.trim()) {
      $('locationLabelInput').value = pos.coordsLabel;
    }
    statusEl.textContent = `SCANNING WILDLIFE WITHIN 15 KM OF ${pos.coordsLabel}...`;

    const species = await fetchNearbySpeciesCounts(pos.lat, pos.lng, {
      radiusKm: 15,
      perPage: 20
    });

    if (species.length === 0) {
      statusEl.textContent = 'NO RESEARCH-GRADE SPECIES FOUND NEARBY. TRY SEARCHING DIRECTLY.';
      return;
    }

    await saveRadarCache(species, pos.coordsLabel, { lat: pos.lat, lng: pos.lng });
    appState.radarCache = {
      species,
      locationLabel: pos.coordsLabel,
      lat: pos.lat,
      lng: pos.lng,
      updatedAt: new Date().toISOString()
    };

    renderRadarResults(species, pos.coordsLabel, false);
    renderBattleLobby();
    showToast(`Radar locked ${species.length} local species!`);
  } catch (err) {
    statusEl.classList.remove('hidden');
    statusEl.classList.add('error');
    statusEl.textContent = err.message || 'Nearby Wild Radar failed.';
    if (appState.radarCache.species.length > 0) {
      renderRadarResults(appState.radarCache.species, appState.radarCache.locationLabel, true);
    }
  } finally {
    btn.disabled = false;
  }
}

function renderRadarResults(species, locationLabel, isCached = false) {
  const statusEl = $('radarStatus');
  const grid = $('radarResults');
  statusEl.classList.remove('hidden', 'error');
  statusEl.textContent = isCached
    ? `CACHED RADAR (${species.length} SPECIES • ${locationLabel || 'LAST GPS'}) — TAP TO IDENTIFY`
    : `LIVE RADAR LOCKED (${species.length} LOCAL SPECIES • ${locationLabel}) — TAP TO IDENTIFY`;

  grid.innerHTML = species
    .map((sp) => {
      const element = mapIconicTaxonToElement(sp.iconic_taxon_name);
      const thumb = sp.default_photo_url || './icons/icon.svg';
      return `
        <button type="button" class="radar-item" data-radar-id="${sp.id}">
          <div class="radar-item-top">
            <img class="radar-item-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" onerror="this.src='./icons/icon.svg'">
            <div class="radar-item-name">${escapeHtml(sp.preferred_common_name)}</div>
          </div>
          <div class="radar-item-foot">
            ${renderElementBadge(element)}
            <span class="mono-micro">${sp.local_count ? `${formatNumber(sp.local_count)} local` : `${formatNumber(sp.observations_count)} obs`}</span>
          </div>
        </button>
      `;
    })
    .join('');

  grid.classList.remove('hidden');
  grid.querySelectorAll('.radar-item').forEach((btn, idx) => {
    btn.addEventListener('click', () => selectSpeciesTaxon(species[idx]));
  });
}

async function selectSpeciesTaxon(taxon, options = {}) {
  $('searchResults').classList.add('hidden');
  $('speciesSearchInput').value = taxon.preferred_common_name || taxon.name;
  $('clearSearchBtn').classList.remove('hidden');

  let enriched = taxon;
  // Fetch authoritative taxon record if observations_count or iconic_taxon_name is incomplete
  if (navigator.onLine && (!taxon.observations_count || !taxon.iconic_taxon_name)) {
    try {
      const fresh = await fetchTaxonById(taxon.id);
      if (fresh) enriched = { ...taxon, ...fresh };
    } catch {
      // Keep existing normalized data
    }
  }

  appState.selectedTaxon = enriched;

  if (options.fromAiMatch && appState.capturedPhoto && !appState.capturedPhoto.quality?.isBlankOrFlat) {
    appState.cvVerified = true;
    appState.cvConfidence = options.confidence ?? null;
    appState.cvDetectedGroup = options.detectedGroup || enriched.iconic_taxon_name;
    renderCvMatches(appState.cvMatches);
  } else if (appState.capturedPhoto) {
    // Soft Verified Mode: check blank gate or verify against loaded on-device AI model
    if (appState.capturedPhoto.quality?.isBlankOrFlat) {
      appState.cvVerified = false;
      appState.cvConfidence = null;
      setCvStatus(appState.capturedPhoto.quality.reason, 'warn');
    } else if (isVisionModelLoaded() && !appState.cvScanning) {
      setCvStatus(`Verifying photo against ${enriched.preferred_common_name}...`, '');
      try {
        const check = await verifyManualTaxonWithAI({
          dataUrl: appState.capturedPhoto.dataUrl,
          quality: appState.capturedPhoto.quality,
          taxon: enriched
        });
        appState.cvVerified = check.verified;
        appState.cvConfidence = check.confidence;
        $('cvStateBadge').textContent = check.verified ? 'CV VERIFIED ✓' : 'UNVERIFIED';
        setCvStatus(check.reason, check.verified ? 'success' : 'warn');
      } catch {
        appState.cvVerified = false;
      }
    } else {
      appState.cvVerified = false;
      appState.cvConfidence = null;
    }
  } else {
    appState.cvVerified = false;
    appState.cvConfidence = null;
  }

  await rebuildPreviewCard();

  const previewSec = $('previewSection');
  previewSec.classList.remove('hidden');
  previewSec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function rebuildPreviewCard() {
  if (!appState.selectedTaxon) {
    $('previewSection').classList.add('hidden');
    appState.previewCard = null;
    return;
  }

  const taxon = appState.selectedTaxon;
  const locationLabel = $('locationLabelInput').value.trim() || appState.radarCache.locationLabel || 'Field Capture';

  const photoDataUrl = appState.capturedPhoto?.dataUrl || null;
  const isPlayerPhoto = Boolean(appState.capturedPhoto);

  const card = generateTerraMonCard(taxon, {
    photoDataUrl,
    photoMeta: appState.capturedPhoto
      ? {
          width: appState.capturedPhoto.width,
          height: appState.capturedPhoto.height,
          sizeKB: appState.capturedPhoto.sizeKB
        }
      : null,
    locationLabel,
    isPlayerPhoto,
    cvVerified: appState.cvVerified,
    cvConfidence: appState.cvConfidence,
    cvDetectedGroup: appState.cvDetectedGroup
  });

  appState.previewCard = card;
  $('previewSeedTag').textContent = card.cvVerified
    ? `CV VERIFIED ✓ • #${String(card.taxonId).padStart(6, '0')}`
    : `MANUAL • #${String(card.taxonId).padStart(6, '0')}`;
  $('liveCardPreview').innerHTML = renderFullTerraMonCard(card);
  $('previewSection').classList.remove('hidden');
}

async function handleCaptureAndSave() {
  if (!appState.previewCard) return;

  const btn = $('captureCardBtn');
  btn.disabled = true;
  try {
    const cardToSave = {
      ...appState.previewCard,
      capturedAt: new Date().toISOString(),
      locationLabel: $('locationLabelInput').value.trim() || appState.previewCard.locationLabel
    };

    await saveCard(cardToSave);

    // Automatically add to active squad if squad has fewer than 3 members
    const currentSquad = await getSquad();
    if (currentSquad.length < 3) {
      await saveSquad([...currentSquad, cardToSave.uid]);
    }

    await refreshFromDB();
    const verifiedNote = cardToSave.cvVerified ? ' ✓ VERIFIED' : '';
    showToast(`Captured ${cardToSave.commonName} (${cardToSave.rarity} ${cardToSave.element}${verifiedNote})!`);
    resetScanWorkspace();
    switchTab('dex');
  } catch (err) {
    showToast(err.message || 'Failed to save TerraMon card.');
  } finally {
    btn.disabled = false;
  }
}

function resetScanWorkspace() {
  appState.capturedPhoto = null;
  appState.selectedTaxon = null;
  appState.previewCard = null;
  resetCvVerificationState();
  $('photoPreviewImg').src = '';
  $('photoPreviewImg').classList.add('hidden');
  $('viewfinderPlaceholder').classList.remove('hidden');
  $('clearPhotoBtn').classList.add('hidden');
  $('cvScannerBox').classList.add('hidden');
  $('cvMatchesList').classList.add('hidden');
  $('cvProgressWrap').classList.add('hidden');
  setCvStatus('', '');
  $('cameraBtnLabel').textContent = 'Take Photo';
  $('uploadBtnLabel').textContent = 'Upload Photo';
  $('photoTelemetry').textContent = 'READY • MAX 600PX JPEG';
  $('speciesSearchInput').value = '';
  $('clearSearchBtn').classList.add('hidden');
  $('searchResults').classList.add('hidden');
  $('searchStatus').classList.add('hidden');
  $('previewSection').classList.add('hidden');
}

/* ==================== TAB 2: TERRADEX ==================== */
function setupDexHandlers() {
  $('dexFilterInput').addEventListener('input', (e) => {
    appState.dexSearchText = e.target.value.trim().toLowerCase();
    renderDexView();
  });

  $('dexSortSelect').addEventListener('change', (e) => {
    appState.dexSort = e.target.value;
    renderDexView();
  });

  const filterRow = $('elementFilterRow');
  const chips = ['All', ...ELEMENT_ORDER];
  filterRow.innerHTML = chips
    .map(
      (el) =>
        `<button type="button" class="filter-chip ${el === 'All' ? 'active' : ''}" data-el="${el}">${el}</button>`
    )
    .join('');

  filterRow.querySelectorAll('.filter-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      appState.dexElementFilter = chip.dataset.el;
      filterRow.querySelectorAll('.filter-chip').forEach((c) => c.classList.toggle('active', c === chip));
      renderDexView();
    });
  });
}

function renderDexView() {
  const cards = appState.cards;
  const squadSet = new Set(appState.squad);

  $('dexTotalCount').textContent = String(cards.length);
  $('dexUniqueCount').textContent = String(new Set(cards.map((c) => c.taxonId)).size);
  $('dexRareCount').textContent = String(
    cards.filter((c) => ['Rare', 'Epic', 'Mythic'].includes(c.rarity)).length
  );
  $('dexWinsCount').textContent = String(appState.stats.battleWins || 0);

  const rarityRank = Object.fromEntries(RARITY_TIERS.map((r, i) => [r.id, RARITY_TIERS.length - i]));

  let filtered = cards.filter((c) => {
    if (appState.dexElementFilter !== 'All' && c.element !== appState.dexElementFilter) return false;
    if (appState.dexSearchText) {
      const hay = `${c.commonName} ${c.scientificName} ${c.locationLabel} ${c.taxonId}`.toLowerCase();
      if (!hay.includes(appState.dexSearchText)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    switch (appState.dexSort) {
      case 'rarity':
        return (rarityRank[b.rarity] || 0) - (rarityRank[a.rarity] || 0);
      case 'level':
        return (b.level || 1) - (a.level || 1);
      case 'power':
        return getCardPower(b) - getCardPower(a);
      default:
        return new Date(b.capturedAt) - new Date(a.capturedAt);
    }
  });

  const grid = $('dexGrid');
  if (filtered.length === 0) {
    if (cards.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <h3>Your TerraDex is Empty</h3>
          <p>Snap a photo of any plant, bird, insect, or wildlife specimen in the Scan tab to synthesize your first TerraMon trading card.</p>
          <div class="empty-actions">
            <button type="button" class="btn btn-primary" id="emptyGoScanBtn">Open Scanner</button>
            <button type="button" class="btn btn-secondary" id="emptyStarterKitBtn">Load 3 Starter Specimens</button>
          </div>
        </div>
      `;
      $('emptyGoScanBtn')?.addEventListener('click', () => switchTab('scan'));
      $('emptyStarterKitBtn')?.addEventListener('click', loadStarterFieldKit);
    } else {
      grid.innerHTML = `
        <div class="empty-state">
          <h3>No Matching Specimens</h3>
          <p>Try clearing your element filter or search query.</p>
        </div>
      `;
    }
    return;
  }

  grid.innerHTML = filtered
    .map((card) => renderDexMiniCard(card, { inSquad: squadSet.has(card.uid) }))
    .join('');

  grid.querySelectorAll('.dex-mini-card').forEach((el) => {
    el.addEventListener('click', () => {
      const card = appState.cards.find((c) => c.uid === el.dataset.cardUid);
      if (card) openCardDetailModal(card);
    });
  });
}

/* ==================== TAB 3: SQUAD ==================== */
function renderSquadView() {
  const cardByUid = new Map(appState.cards.map((c) => [c.uid, c]));
  const squadCards = appState.squad.map((uid) => cardByUid.get(uid)).filter(Boolean);
  const totalCP = squadCards.reduce((sum, c) => sum + getCardPower(c), 0);

  $('squadPowerBadge').textContent = `CP ${totalCP}`;
  $('rosterCountTag').textContent = `${appState.cards.length} CAPTURED`;

  const slotsEl = $('squadSlotsContainer');
  slotsEl.innerHTML = [0, 1, 2]
    .map((idx) => {
      const card = squadCards[idx];
      if (!card) {
        return `
          <div class="squad-slot empty">
            <span>SLOT 0${idx + 1} — TAP ANY TERRAMON BELOW TO ASSIGN</span>
          </div>
        `;
      }
      const stats = computeStatsForLevel(card.baseStats, card.level);
      return `
        <div class="squad-slot">
          <div class="squad-slot-idx">${idx === 0 ? 'LEAD' : `0${idx + 1}`}</div>
          <img class="squad-thumb" src="${escapeHtml(card.photoDataUrl)}" alt="${escapeHtml(card.commonName)}">
          <div class="squad-info">
            <div class="squad-name-row">
              <span class="squad-name">${escapeHtml(card.commonName)}</span>
              ${renderElementBadge(card.element)}
            </div>
            <div class="squad-meta-mono">LV.${card.level} • HP ${stats.hp} • ATK ${stats.atk} • SPD ${stats.spd}</div>
          </div>
          <div class="squad-slot-actions">
            ${idx > 0 ? `<button type="button" class="mini-action-btn" data-promote="${escapeHtml(card.uid)}">Lead</button>` : ''}
            <button type="button" class="mini-action-btn remove" data-remove="${escapeHtml(card.uid)}">Remove</button>
          </div>
        </div>
      `;
    })
    .join('');

  slotsEl.querySelectorAll('[data-promote]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const uid = btn.dataset.promote;
      const next = [uid, ...appState.squad.filter((id) => id !== uid)];
      await saveSquad(next);
      await refreshFromDB();
      showToast('Updated squad Lead!');
    });
  });

  slotsEl.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const uid = btn.dataset.remove;
      await saveSquad(appState.squad.filter((id) => id !== uid));
      await refreshFromDB();
    });
  });

  // Coverage bar
  const coverageEl = $('squadCoverageBar');
  if (squadCards.length === 0) {
    coverageEl.innerHTML = `<span class="mono-micro">NO ACTIVE ELEMENTS DEPLOYED</span>`;
  } else {
    const uniqueEls = [...new Set(squadCards.map((c) => c.element))];
    coverageEl.innerHTML = `<span class="mono-micro">COVERAGE:</span> ${uniqueEls
      .map((el) => renderElementBadge(el))
      .join('')}`;
  }

  // Roster list
  const rosterEl = $('squadRosterList');
  if (appState.cards.length === 0) {
    rosterEl.innerHTML = `
      <div class="empty-state">
        <h3>No Specimens in Roster</h3>
        <p>Scan wildlife or load the 3-specimen starter kit to assemble your battle squad.</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" id="squadGoScanBtn">Open Scanner</button>
          <button type="button" class="btn btn-secondary" id="squadStarterBtn">Load Starter Kit</button>
        </div>
      </div>
    `;
    $('squadGoScanBtn')?.addEventListener('click', () => switchTab('scan'));
    $('squadStarterBtn')?.addEventListener('click', loadStarterFieldKit);
    return;
  }

  const squadSet = new Set(appState.squad);
  rosterEl.innerHTML = appState.cards
    .map((card) => {
      const inSquad = squadSet.has(card.uid);
      const stats = computeStatsForLevel(card.baseStats, card.level);
      return `
        <div class="roster-row ${inSquad ? 'in-squad' : ''}">
          <img class="squad-thumb" src="${escapeHtml(card.photoDataUrl)}" alt="${escapeHtml(card.commonName)}">
          <div class="squad-info">
            <div class="squad-name-row">
              <span class="squad-name">${escapeHtml(card.commonName)}</span>
              ${renderElementBadge(card.element)}
            </div>
            <div class="squad-meta-mono">LV.${card.level} ${card.rarity} • HP ${stats.hp} ATK ${stats.atk} DEF ${stats.def} SPD ${stats.spd}</div>
          </div>
          <button type="button" class="btn ${inSquad ? 'btn-ghost' : 'btn-primary'}" style="min-height:36px;padding:6px 10px;font-size:0.78rem;" data-toggle-squad="${escapeHtml(card.uid)}">
            ${inSquad ? 'Bench' : 'Deploy'}
          </button>
        </div>
      `;
    })
    .join('');

  rosterEl.querySelectorAll('[data-toggle-squad]').forEach((btn) => {
    btn.addEventListener('click', () => toggleCardInSquad(btn.dataset.toggleSquad));
  });
}

async function toggleCardInSquad(uid) {
  const current = [...appState.squad];
  if (current.includes(uid)) {
    await saveSquad(current.filter((id) => id !== uid));
    await refreshFromDB();
    showToast('Moved TerraMon to bench.');
    return;
  }
  if (current.length >= 3) {
    showToast('Squad is full (3/3). Bench a member first.');
    return;
  }
  await saveSquad([...current, uid]);
  await refreshFromDB();
  showToast('Deployed to Active Squad!');
}

/* ==================== TAB 4: 3v3 BATTLE ARENA ==================== */
function setupBattleHandlers() {
  $('startWildBattleBtn').addEventListener('click', () => startWildBattle('wild'));
  $('startApexBattleBtn').addEventListener('click', () => startWildBattle('apex'));
  $('openTypeChartBtn').addEventListener('click', () => $('typeChartModal').classList.remove('hidden'));
  $('arenaTypeChartBtn').addEventListener('click', () => $('typeChartModal').classList.remove('hidden'));
}

function getActiveSquadCards() {
  const map = new Map(appState.cards.map((c) => [c.uid, c]));
  return appState.squad.map((uid) => map.get(uid)).filter(Boolean);
}

function renderBattleLobby() {
  const squadCards = getActiveSquadCards();
  const preview = $('battleSquadPreview');

  if (squadCards.length === 0) {
    preview.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;padding:16px;">
        <h3>No Active Squad</h3>
        <p>Capture wildlife in Scan or load the 3-specimen starter kit to battle wild bosses.</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-primary" id="battleGoScanBtn">Open Scanner</button>
          <button type="button" class="btn btn-secondary" id="battleStarterBtn">Load Starter Kit</button>
        </div>
      </div>
    `;
    $('battleGoScanBtn')?.addEventListener('click', () => switchTab('scan'));
    $('battleStarterBtn')?.addEventListener('click', loadStarterFieldKit);
  } else {
    preview.innerHTML = [0, 1, 2]
      .map((i) => {
        const c = squadCards[i];
        if (!c) {
          return `<div class="lobby-mon-chip" style="justify-content:center;opacity:0.45;"><span class="mono-micro">EMPTY SLOT</span></div>`;
        }
        return `
          <div class="lobby-mon-chip">
            <img src="${escapeHtml(c.photoDataUrl)}" alt="${escapeHtml(c.commonName)}">
            <span class="name">${escapeHtml(c.commonName)}</span>
            ${renderElementBadge(c.element)}
            <span class="mono-micro">LV.${c.level}</span>
          </div>
        `;
      })
      .join('');
  }

  const disabled = squadCards.length === 0;
  $('startWildBattleBtn').disabled = disabled;
  $('startApexBattleBtn').disabled = disabled;

  const hasLocal = appState.radarCache.species.length >= 3;
  $('battleSourceStatus').textContent = hasLocal
    ? `LOCAL WILD POOL READY: ${appState.radarCache.species.length} SPECIES FROM ${appState.radarCache.locationLabel || 'NEARBY RADAR'}.`
    : navigator.onLine
      ? 'TAP NEARBY WILD RADAR IN SCAN FOR LOCAL BOSSES, OR BATTLE OFFLINE RESERVE BOSSES NOW.'
      : 'OFFLINE MODE: BATTLES USE BUILT-IN WILD RESERVE BOSSES.';

  // Combat stats telemetry
  $('statWins').textContent = String(appState.stats.battleWins || 0);
  $('statTotalBattles').textContent = String(appState.stats.totalBattles || 0);
  $('statBestStreak').textContent = String(appState.stats.bestStreak || 0);
  $('statTotalXp').textContent = formatNumber(appState.stats.totalXpEarned || 0);
  $('battleStreakTag').textContent = `STREAK ${appState.stats.winStreak || 0}`;
}

const BATTLE_TIMING = {
  enemyLeadMs: 550,
  afterFirstActionMs: 900,
  enemyTelegraphMs: 650,
  afterSecondActionMs: 800,
  faintBeatMs: 1000
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setBattleBanner(text, tone = '') {
  appState.battleBanner = { text, tone };
  const bannerEl = $('battleActionBanner');
  if (bannerEl) {
    bannerEl.className = `battle-action-banner${tone ? ` ${tone}` : ''}`;
    bannerEl.textContent = text;
  }
}

function bannerFromEvents(events, fallbackText = '') {
  if (!events || events.length === 0) return { text: fallbackText, tone: '' };
  const primary = events[0];
  const faintEvt = events.find((e) => e.type === 'faint');
  const text = faintEvt ? `${primary.text} ${faintEvt.text}` : primary.text;
  return { text, tone: faintEvt ? 'faint' : primary.tone || '' };
}

function startWildBattle(mode = 'wild') {
  const squadCards = getActiveSquadCards();
  if (squadCards.length === 0) {
    showToast('Assign at least 1 TerraMon to your Squad first!');
    return;
  }

  appState.lastBattleMode = mode;
  appState.battleRunId += 1;
  appState.battleBusy = false;
  appState.actingSide = null;
  appState.battle = createBattleState(squadCards, appState.radarCache.species, mode);
  appState.switchDrawerOpen = false;
  const firstEnemy = appState.battle.enemyTeam[0];
  appState.battleBanner = {
    text: `Wild ${firstEnemy.commonName} appeared — choose your move!`,
    tone: ''
  };

  $('battleLobby').classList.add('hidden');
  $('battleStage').classList.remove('hidden');
  renderBattleStage();
}

function renderBattleStage() {
  const state = appState.battle;
  if (!state) return;

  $('arenaModeBadge').textContent = state.mode === 'apex' ? 'APEX BOSS RAID' : 'WILD 3v3';
  $('arenaTurnBadge').textContent = `TURN ${String(state.turn).padStart(2, '0')}`;

  const enemyHud = $('enemyHud');
  const playerHud = $('playerHud');
  enemyHud.innerHTML = renderCombatantHud(state.enemyTeam, state.enemyActiveIdx, 'enemy');
  playerHud.innerHTML = renderCombatantHud(state.playerTeam, state.playerActiveIdx, 'player');

  enemyHud.classList.toggle('acting', appState.actingSide === 'enemy');
  playerHud.classList.toggle('acting', appState.actingSide === 'player');

  // Trigger micro hit/heal animations based on latest step events
  enemyHud.classList.remove('hit-shake', 'heal-pulse');
  playerHud.classList.remove('hit-shake', 'heal-pulse');
  void enemyHud.offsetWidth;

  for (const ev of state.lastTurnEvents || []) {
    if (ev.type === 'attack') {
      if (ev.side === 'player') enemyHud.classList.add('hit-shake');
      else playerHud.classList.add('hit-shake');
    } else if (ev.type === 'tactical') {
      if (ev.side === 'player') playerHud.classList.add('heal-pulse');
      else enemyHud.classList.add('heal-pulse');
    }
  }

  // Live Action Banner
  const bannerEl = $('battleActionBanner');
  if (bannerEl) {
    const tone = appState.battleBanner.tone || '';
    bannerEl.className = `battle-action-banner${tone ? ` ${tone}` : ''}`;
    bannerEl.textContent = appState.battleBanner.text || 'CHOOSE YOUR MOVE';
  }

  // Battle Log
  const logEl = $('battleLog');
  logEl.innerHTML = state.log
    .map(
      (entry) =>
        `<div class="log-entry ${escapeHtml(entry.tone)}">${entry.turn > 0 ? `[T${String(entry.turn).padStart(2, '0')}] ` : ''}${escapeHtml(entry.text)}</div>`
    )
    .join('');
  logEl.scrollTop = logEl.scrollHeight;

  // Forced or manual switch drawer
  const drawer = $('switchDrawer');
  const mustSwitch = !appState.battleBusy && state.phase === 'needs_switch';
  if (mustSwitch || (!appState.battleBusy && appState.switchDrawerOpen)) {
    drawer.classList.remove('hidden');
    drawer.innerHTML = `
      <div class="panel-header-row">
        <span class="mono-label">${mustSwitch ? 'DEPLOY NEXT TERRAMON' : 'SWITCH ACTIVE TERRAMON'}</span>
        ${!mustSwitch ? '<button type="button" class="mini-action-btn" id="closeSwitchDrawerBtn">Cancel</button>' : ''}
      </div>
      ${state.playerTeam
        .map((mon, idx) => {
          const isCurrent = idx === state.playerActiveIdx;
          const disabled = mon.fainted || isCurrent;
          return `
            <button type="button" class="switch-option" data-switch-idx="${idx}" ${disabled ? 'disabled' : ''}>
              <div style="display:flex;align-items:center;gap:8px;">
                ${renderElementBadge(mon.element)}
                <strong>${escapeHtml(mon.commonName)}</strong>
                <span class="mono-micro">LV.${mon.level}</span>
              </div>
              <span class="mono-tag">${mon.fainted ? 'FAINTED' : isCurrent ? 'ACTIVE' : `HP ${mon.currentHp}/${mon.maxHp}`}</span>
            </button>
          `;
        })
        .join('')}
    `;

    $('closeSwitchDrawerBtn')?.addEventListener('click', () => {
      appState.switchDrawerOpen = false;
      renderBattleStage();
    });

    drawer.querySelectorAll('[data-switch-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        appState.switchDrawerOpen = false;
        handleBattleAction({ type: 'switch', targetIndex: Number(btn.dataset.switchIdx) });
      });
    });
  } else {
    drawer.classList.add('hidden');
  }

  // Action Deck
  const deck = $('battleActionDeck');
  deck.innerHTML = renderBattleActionDeck(state, { busy: appState.battleBusy });

  deck.querySelectorAll('[data-action="move"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (appState.battleBusy) return;
      appState.switchDrawerOpen = false;
      handleBattleAction({ type: 'move', moveIndex: Number(btn.dataset.moveIdx) });
    });
  });

  deck.querySelector('[data-action="toggle-switch"]')?.addEventListener('click', () => {
    if (appState.battleBusy) return;
    appState.switchDrawerOpen = !appState.switchDrawerOpen;
    renderBattleStage();
  });

  deck.querySelector('[data-action="retreat"]')?.addEventListener('click', () => {
    appState.battleRunId += 1;
    appState.battleBusy = false;
    appState.actingSide = null;
    appState.battle = null;
    appState.switchDrawerOpen = false;
    $('battleStage').classList.add('hidden');
    $('battleLobby').classList.remove('hidden');
    showToast('Retreated to Arena Lobby.');
  });
}

async function handleBattleAction(action) {
  const state = appState.battle;
  if (!state || appState.battleBusy) return;

  const runId = appState.battleRunId;
  const isStale = () => runId !== appState.battleRunId || appState.battle !== state;

  appState.battleBusy = true;

  try {
    // 1. Forced switch after faint (immediate, no opponent response)
    if (state.phase === 'needs_switch') {
      if (action.type !== 'switch') return;
      appState.actingSide = 'player';
      const evts = executeBattleStep(state, { kind: 'forced_switch', targetIndex: action.targetIndex });
      appState.battleBanner = bannerFromEvents(evts, 'Ready for next turn.');
      renderBattleStage();
      await sleep(550);
      if (isStale()) return;
      appState.actingSide = null;
      appState.battleBusy = false;
      state.lastTurnEvents = [];
      appState.battleBanner = { text: 'YOUR TURN — CHOOSE A MOVE', tone: '' };
      renderBattleStage();
      return;
    }

    const activePlayer = () => state.playerTeam[state.playerActiveIdx];
    const activeEnemy = () => state.enemyTeam[state.enemyActiveIdx];

    if (action.type === 'switch') {
      // Player switches in -> pause -> enemy responds
      appState.actingSide = 'player';
      const switchEvts = executeBattleStep(state, { kind: 'player_switch', targetIndex: action.targetIndex });
      appState.battleBanner = bannerFromEvents(switchEvts);
      renderBattleStage();

      await sleep(BATTLE_TIMING.afterFirstActionMs);
      if (isStale()) return;

      state.lastTurnEvents = [];
      appState.actingSide = 'enemy';
      setBattleBanner(`Wild ${activeEnemy().commonName} is preparing to strike...`, 'waiting');
      renderBattleStage();

      await sleep(BATTLE_TIMING.enemyTelegraphMs);
      if (isStale()) return;

      const enemyEvts = executeBattleStep(state, { kind: 'enemy_move' });
      appState.battleBanner = bannerFromEvents(enemyEvts);
      renderBattleStage();

      await sleep(BATTLE_TIMING.afterSecondActionMs);
      if (isStale()) return;
    } else if (action.type === 'move') {
      const playerFirst = doesPlayerActFirst(state);

      if (playerFirst) {
        // Player acts first
        appState.actingSide = 'player';
        const pEvts = executeBattleStep(state, { kind: 'player_move', moveIndex: action.moveIndex });
        appState.battleBanner = bannerFromEvents(pEvts);
        renderBattleStage();

        if (!activeEnemy().fainted) {
          await sleep(BATTLE_TIMING.afterFirstActionMs);
          if (isStale()) return;

          state.lastTurnEvents = [];
          appState.actingSide = 'enemy';
          setBattleBanner(`Wild ${activeEnemy().commonName} is preparing its move...`, 'waiting');
          renderBattleStage();

          await sleep(BATTLE_TIMING.enemyTelegraphMs);
          if (isStale()) return;

          const eEvts = executeBattleStep(state, { kind: 'enemy_move' });
          appState.battleBanner = bannerFromEvents(eEvts);
          renderBattleStage();

          await sleep(BATTLE_TIMING.afterSecondActionMs);
          if (isStale()) return;
        } else {
          await sleep(BATTLE_TIMING.faintBeatMs);
          if (isStale()) return;
        }
      } else {
        // Opponent has higher SPD and acts first
        appState.actingSide = 'enemy';
        state.lastTurnEvents = [];
        setBattleBanner(`Wild ${activeEnemy().commonName} is faster and moves first!`, 'waiting');
        renderBattleStage();

        await sleep(BATTLE_TIMING.enemyLeadMs);
        if (isStale()) return;

        const eEvts = executeBattleStep(state, { kind: 'enemy_move' });
        appState.battleBanner = bannerFromEvents(eEvts);
        renderBattleStage();

        if (!activePlayer().fainted) {
          await sleep(BATTLE_TIMING.afterFirstActionMs);
          if (isStale()) return;

          state.lastTurnEvents = [];
          appState.actingSide = 'player';
          setBattleBanner(`${activePlayer().commonName} counters!`, 'player');
          renderBattleStage();

          await sleep(450);
          if (isStale()) return;

          const pEvts = executeBattleStep(state, { kind: 'player_move', moveIndex: action.moveIndex });
          appState.battleBanner = bannerFromEvents(pEvts);
          renderBattleStage();

          await sleep(BATTLE_TIMING.afterSecondActionMs);
          if (isStale()) return;
        } else {
          await sleep(BATTLE_TIMING.faintBeatMs);
          if (isStale()) return;
        }
      }
    }

    // Resolve faints, next wild boss entry, victory, or defeat
    const resolveEvts = executeBattleStep(state, { kind: 'resolve_faints' });
    appState.actingSide = null;
    appState.battleBusy = false;

    if (resolveEvts.length > 0) {
      appState.battleBanner = bannerFromEvents(resolveEvts);
    } else {
      state.lastTurnEvents = [];
      appState.battleBanner = { text: `TURN ${String(state.turn).padStart(2, '0')} — CHOOSE YOUR MOVE`, tone: '' };
    }
    renderBattleStage();

    if (state.phase === 'victory' || state.phase === 'defeat') {
      await sleep(450);
      if (isStale()) return;
      await finalizeBattleOutcome(state);
    }
  } finally {
    if (!isStale() && appState.battleBusy) {
      appState.battleBusy = false;
      appState.actingSide = null;
      renderBattleStage();
    }
  }
}

async function finalizeBattleOutcome(state) {
  const isVictory = state.phase === 'victory';
  const nextStats = {
    ...appState.stats,
    totalBattles: (appState.stats.totalBattles || 0) + 1,
    battleWins: (appState.stats.battleWins || 0) + (isVictory ? 1 : 0),
    battleLosses: (appState.stats.battleLosses || 0) + (isVictory ? 0 : 1),
    winStreak: isVictory ? (appState.stats.winStreak || 0) + 1 : 0
  };
  nextStats.bestStreak = Math.max(appState.stats.bestStreak || 0, nextStats.winStreak);

  let rewardHtml = '';
  if (isVictory) {
    const squadCards = getActiveSquadCards();
    const rewards = applyBattleVictoryRewards(squadCards, state.enemyTeam, state.mode);
    nextStats.totalXpEarned = (nextStats.totalXpEarned || 0) + rewards.totalXpAwarded;

    await saveCardsBulk(rewards.updatedCards);
    await saveBattleStats(nextStats);
    await refreshFromDB();

    const anyVerified = rewards.results.some((r) => r.cvVerified);
    $('battleResultHeader').textContent = 'VICTORY TELEMETRY';
    rewardHtml = `
      <div class="mono-status success">
        WILD SQUAD DEFEATED • +${rewards.xpEach} BASE XP${anyVerified ? ' (+20% FOR CV VERIFIED!)' : ''}
      </div>
      <div class="xp-result-list">
        ${rewards.results
          .map(
            (r) => `
          <div class="xp-result-row ${r.leveledUp ? 'leveled' : ''}">
            <div class="xp-result-top">
              <div style="display:flex;align-items:center;gap:6px;">
                ${renderElementBadge(r.element)}
                <strong>${escapeHtml(r.commonName)}</strong>
              </div>
              <span class="mono-tag">${r.leveledUp ? `LV.${r.prevLevel} → LV.${r.newLevel} UP!` : `LV.${r.newLevel} (+${r.xpGained} XP)`}</span>
            </div>
            ${r.cvVerified ? `<div class="verified-xp-tag">✓ CV VERIFIED BONUS (+20% XP)</div>` : ''}
            ${
              r.leveledUp
                ? `<div class="xp-deltas">+${r.statDeltas.hp} HP • +${r.statDeltas.atk} ATK • +${r.statDeltas.def} DEF • +${r.statDeltas.spd} SPD</div>`
                : ''
            }
          </div>
        `
          )
          .join('')}
      </div>
    `;
  } else {
    await saveBattleStats(nextStats);
    await refreshFromDB();
    $('battleResultHeader').textContent = 'SQUAD RECALLED';
    rewardHtml = `
      <div class="mono-status error">
        YOUR SQUAD FAINTED. ADJUST YOUR ELEMENTAL MATCHUPS OR LEVEL UP IN WILD PATROL!
      </div>
    `;
  }

  $('battleResultBody').innerHTML = rewardHtml;
  $('battleResultModal').classList.remove('hidden');
}

/* ==================== MODALS & SETTINGS / BACKUP ==================== */
function refreshSettingsAiStatus() {
  const loaded = isVisionModelLoaded();
  const cached = hasCachedVisionModel();
  const tag = $('aiModelStatusTag');
  const btn = $('preloadAiModelBtn');
  if (!tag || !btn) return;
  if (loaded) {
    tag.textContent = 'LOADED & READY';
    btn.textContent = 'AI Vision Model Ready ✓';
  } else if (cached) {
    tag.textContent = 'CACHED OFFLINE';
    btn.textContent = 'Warm Up Cached AI Model';
  } else {
    tag.textContent = 'NOT CACHED';
    btn.textContent = 'Pre-download AI Model on Wi-Fi';
  }
}

function setupModalHandlers() {
  // Close backdrops on click outside
  ['cardModal', 'settingsModal', 'typeChartModal', 'battleResultModal'].forEach((id) => {
    const backdrop = $(id);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  $('closeCardModalBtn').addEventListener('click', () => $('cardModal').classList.add('hidden'));
  $('closeSettingsBtn').addEventListener('click', () => $('settingsModal').classList.add('hidden'));
  $('closeTypeChartBtn').addEventListener('click', () => $('typeChartModal').classList.add('hidden'));

  $('closeBattleResultBtn').addEventListener('click', returnToBattleLobby);
  $('battleReturnLobbyBtn').addEventListener('click', returnToBattleLobby);
  $('battleRematchBtn').addEventListener('click', () => {
    $('battleResultModal').classList.add('hidden');
    startWildBattle(appState.lastBattleMode);
  });

  $('openSettingsBtn').addEventListener('click', async () => {
    const usage = await estimateStorageUsage();
    $('storageStatsLabel').textContent = `${usage.cardCount} CARDS • ${usage.approxKB} KB`;
    refreshSettingsAiStatus();
    $('settingsModal').classList.remove('hidden');
  });

  // Pre-download On-Device AI Vision Model (ideal on home Wi-Fi before a nature walk)
  $('preloadAiModelBtn').addEventListener('click', async () => {
    const btn = $('preloadAiModelBtn');
    const wrap = $('settingsAiProgressWrap');
    const label = $('settingsAiProgressLabel');
    const pct = $('settingsAiProgressPct');
    const fill = $('settingsAiProgressFill');

    btn.disabled = true;
    wrap.classList.remove('hidden');
    label.textContent = 'DOWNLOADING ON-DEVICE AI MODEL...';
    pct.textContent = '0%';
    fill.style.width = '5%';

    try {
      await preloadVisionModel((info) => {
        if (Number.isFinite(info.percent)) {
          pct.textContent = `${info.percent}%`;
          fill.style.width = `${Math.max(4, info.percent)}%`;
          label.textContent = info.percent < 99 ? 'CACHING MODEL WEIGHTS...' : 'INITIALIZING AI...';
        }
      });
      pct.textContent = '100%';
      fill.style.width = '100%';
      label.textContent = 'AI VISION READY FOR OFFLINE TRAILS!';
      refreshSettingsAiStatus();
      showToast('On-device AI Vision model cached & ready!');
    } catch (err) {
      label.textContent = `FAILED: ${err.message}`;
      showToast(err.message || 'Could not download AI model.');
    } finally {
      btn.disabled = false;
    }
  });

  // Export JSON Backup
  $('exportJsonBtn').addEventListener('click', async () => {
    try {
      const data = await exportBackupData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `terramon-backup-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`Exported ${data.cards.length} TerraMon cards!`);
    } catch (err) {
      showToast(err.message || 'Backup export failed.');
    }
  });

  // Import JSON Backup
  $('importJsonInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const replace = $('importReplaceToggle').checked;
      const result = await importBackupData(parsed, { replace });
      await refreshFromDB();
      const usage = await estimateStorageUsage();
      $('storageStatsLabel').textContent = `${usage.cardCount} CARDS • ${usage.approxKB} KB`;
      showToast(`Imported ${result.importedCount} cards (${result.totalCards} total)!`);
    } catch (err) {
      showToast(err.message || 'Invalid JSON backup file.');
    }
    e.target.value = '';
  });

  $('loadStarterKitBtn').addEventListener('click', async () => {
    await loadStarterFieldKit();
    $('settingsModal').classList.add('hidden');
  });

  $('resetAllDataBtn').addEventListener('click', async () => {
    const confirmed = window.confirm(
      'Delete all captured TerraMon cards, squad assignments, and battle records from this device?'
    );
    if (!confirmed) return;
    await clearAllData();
    appState.battleRunId += 1;
    appState.battleBusy = false;
    appState.actingSide = null;
    appState.battle = null;
    $('battleStage').classList.add('hidden');
    $('battleLobby').classList.remove('hidden');
    await refreshFromDB();
    $('settingsModal').classList.add('hidden');
    showToast('Local TerraDex storage cleared.');
  });
}

function returnToBattleLobby() {
  $('battleResultModal').classList.add('hidden');
  appState.battleRunId += 1;
  appState.battleBusy = false;
  appState.actingSide = null;
  appState.battle = null;
  appState.switchDrawerOpen = false;
  $('battleStage').classList.add('hidden');
  $('battleLobby').classList.remove('hidden');
  renderBattleLobby();
}

function openCardDetailModal(card) {
  const inSquad = appState.squad.includes(card.uid);
  $('cardModalBody').innerHTML = renderFullTerraMonCard(card, { inSquad });

  const actions = $('cardModalActions');
  actions.innerHTML = `
    <button type="button" class="btn ${inSquad ? 'btn-secondary' : 'btn-emerald'}" id="modalToggleSquadBtn">
      ${inSquad ? 'Remove from Squad' : 'Add to Squad'}
    </button>
    <button type="button" class="btn btn-danger" id="modalReleaseBtn">Release</button>
  `;

  $('modalToggleSquadBtn').addEventListener('click', async () => {
    await toggleCardInSquad(card.uid);
    $('cardModal').classList.add('hidden');
  });

  $('modalReleaseBtn').addEventListener('click', async () => {
    if (!window.confirm(`Release ${card.commonName} from your TerraDex?`)) return;
    await deleteCard(card.uid);
    await refreshFromDB();
    $('cardModal').classList.add('hidden');
    showToast(`Released ${card.commonName}.`);
  });

  $('cardModal').classList.remove('hidden');
}

async function loadStarterFieldKit() {
  const starterCards = STARTER_FIELD_KIT.map((taxon, idx) =>
    generateTerraMonCard(taxon, {
      uid: `starter_${taxon.id}_${Date.now().toString(36)}_${idx}`,
      locationLabel: 'Field Training Reserve'
    })
  );

  await saveCardsBulk(starterCards);
  const currentSquad = await getSquad();
  if (currentSquad.length === 0) {
    await saveSquad(starterCards.map((c) => c.uid));
  }
  await refreshFromDB();
  showToast('Added 3 Starter TerraMon specimens to TerraDex & Squad!');
}

init();
