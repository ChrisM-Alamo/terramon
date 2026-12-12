/**
 * IndexedDB Persistence Layer for TerraMon (TerraMonDB v1)
 * Stores captured TerraMon cards (with compressed photos), active 3-card squad,
 * battle statistics, and cached radar species for offline play.
 */

const DB_NAME = 'TerraMonDB';
const DB_VERSION = 1;
const STORE_CARDS = 'cards';
const STORE_META = 'meta';

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_CARDS)) {
        const cardStore = db.createObjectStore(STORE_CARDS, { keyPath: 'uid' });
        cardStore.createIndex('taxonId', 'taxonId', { unique: false });
        cardStore.createIndex('element', 'element', { unique: false });
        cardStore.createIndex('rarity', 'rarity', { unique: false });
        cardStore.createIndex('capturedAt', 'capturedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB'));
  });

  return dbPromise;
}

function runTx(storeName, mode, executor) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let result;
        try {
          result = executor(store, tx);
        } catch (err) {
          reject(err);
          return;
        }
        tx.oncomplete = () => resolve(result?._resolvedValue !== undefined ? result._resolvedValue : result);
        tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
      })
  );
}

function reqPromise(idbReq) {
  return new Promise((resolve, reject) => {
    idbReq.onsuccess = () => resolve(idbReq.result);
    idbReq.onerror = () => reject(idbReq.error);
  });
}

/* ---------- Card Operations ---------- */

export async function getAllCards() {
  const db = await openDB();
  const tx = db.transaction(STORE_CARDS, 'readonly');
  const cards = await reqPromise(tx.objectStore(STORE_CARDS).getAll());
  return cards.sort((a, b) => new Date(b.capturedAt) - new Date(a.capturedAt));
}

export async function saveCard(card) {
  const db = await openDB();
  const tx = db.transaction(STORE_CARDS, 'readwrite');
  tx.objectStore(STORE_CARDS).put(card);
  await new Promise((res, rej) => {
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
  return card;
}

export async function saveCardsBulk(cards) {
  const db = await openDB();
  const tx = db.transaction(STORE_CARDS, 'readwrite');
  const store = tx.objectStore(STORE_CARDS);
  for (const card of cards) {
    store.put(card);
  }
  await new Promise((res, rej) => {
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
}

export async function deleteCard(uid) {
  const db = await openDB();
  const tx = db.transaction(STORE_CARDS, 'readwrite');
  tx.objectStore(STORE_CARDS).delete(uid);
  await new Promise((res, rej) => {
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });

  // Ensure deleted card is removed from active squad
  const squad = await getSquad();
  const nextSquad = squad.filter((id) => id !== uid);
  if (nextSquad.length !== squad.length) {
    await saveSquad(nextSquad);
  }
}

/* ---------- Meta Operations (Squad, Stats, Radar Cache) ---------- */

export async function getMeta(key, fallback = null) {
  const db = await openDB();
  const tx = db.transaction(STORE_META, 'readonly');
  const row = await reqPromise(tx.objectStore(STORE_META).get(key));
  return row ? row.value : fallback;
}

export async function setMeta(key, value) {
  return runTx(STORE_META, 'readwrite', (store) => {
    store.put({ key, value });
  });
}

export async function getSquad() {
  const squad = await getMeta('squad', []);
  return Array.isArray(squad) ? squad.slice(0, 3) : [];
}

export async function saveSquad(uids) {
  const unique = [...new Set((uids || []).filter(Boolean))].slice(0, 3);
  await setMeta('squad', unique);
  return unique;
}

export async function getBattleStats() {
  const stats = await getMeta('stats', null);
  return {
    battleWins: 0,
    battleLosses: 0,
    totalBattles: 0,
    winStreak: 0,
    bestStreak: 0,
    totalXpEarned: 0,
    ...(stats || {})
  };
}

export async function saveBattleStats(stats) {
  await setMeta('stats', stats);
  return stats;
}

export async function getRadarCache() {
  return (
    (await getMeta('radarCache', null)) || {
      species: [],
      locationLabel: '',
      lat: null,
      lng: null,
      updatedAt: null
    }
  );
}

export async function saveRadarCache(species, locationLabel, coords = {}) {
  await setMeta('radarCache', {
    species: species.slice(0, 24),
    locationLabel: locationLabel || '',
    lat: Number.isFinite(coords.lat) ? coords.lat : null,
    lng: Number.isFinite(coords.lng) ? coords.lng : null,
    updatedAt: new Date().toISOString()
  });
}

/* ---------- Backup Export / Import & Clear ---------- */

export async function exportBackupData() {
  const [cards, squad, stats, radarCache] = await Promise.all([
    getAllCards(),
    getSquad(),
    getBattleStats(),
    getRadarCache()
  ]);

  return {
    app: 'TerraMon',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    cards,
    squad,
    stats,
    radarCache
  };
}

export async function importBackupData(payload, { replace = false } = {}) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.cards)) {
    throw new Error('Invalid TerraMon backup JSON format.');
  }

  // Validate basic card shape
  const validCards = payload.cards.filter(
    (c) =>
      c &&
      typeof c.uid === 'string' &&
      Number.isFinite(Number(c.taxonId)) &&
      typeof c.commonName === 'string' &&
      c.baseStats &&
      Array.isArray(c.moves)
  );

  if (validCards.length === 0 && payload.cards.length > 0) {
    throw new Error('No valid TerraMon cards found in backup file.');
  }

  const db = await openDB();
  if (replace) {
    const clearTx = db.transaction([STORE_CARDS, STORE_META], 'readwrite');
    clearTx.objectStore(STORE_CARDS).clear();
    clearTx.objectStore(STORE_META).clear();
    await new Promise((res, rej) => {
      clearTx.oncomplete = res;
      clearTx.onerror = () => rej(clearTx.error);
    });
  }

  await saveCardsBulk(validCards);

  const allCards = await getAllCards();
  const validUidSet = new Set(allCards.map((c) => c.uid));

  if (Array.isArray(payload.squad)) {
    const filteredSquad = payload.squad.filter((uid) => validUidSet.has(uid)).slice(0, 3);
    if (replace || filteredSquad.length > 0) {
      await saveSquad(filteredSquad);
    }
  }

  if (payload.stats && typeof payload.stats === 'object') {
    const existingStats = replace ? await getBattleStats() : await getBattleStats();
    const mergedStats = replace
      ? {
          battleWins: Number(payload.stats.battleWins) || 0,
          battleLosses: Number(payload.stats.battleLosses) || 0,
          totalBattles: Number(payload.stats.totalBattles) || 0,
          winStreak: Number(payload.stats.winStreak) || 0,
          bestStreak: Number(payload.stats.bestStreak) || 0,
          totalXpEarned: Number(payload.stats.totalXpEarned) || 0
        }
      : {
          battleWins: Math.max(existingStats.battleWins, Number(payload.stats.battleWins) || 0),
          battleLosses: Math.max(existingStats.battleLosses, Number(payload.stats.battleLosses) || 0),
          totalBattles: Math.max(existingStats.totalBattles, Number(payload.stats.totalBattles) || 0),
          winStreak: Math.max(existingStats.winStreak, Number(payload.stats.winStreak) || 0),
          bestStreak: Math.max(existingStats.bestStreak, Number(payload.stats.bestStreak) || 0),
          totalXpEarned: Math.max(existingStats.totalXpEarned, Number(payload.stats.totalXpEarned) || 0)
        };
    await saveBattleStats(mergedStats);
  }

  if (payload.radarCache && Array.isArray(payload.radarCache.species)) {
    await saveRadarCache(payload.radarCache.species, payload.radarCache.locationLabel || '');
  }

  return { importedCount: validCards.length, totalCards: allCards.length };
}

export async function clearAllData() {
  const db = await openDB();
  const tx = db.transaction([STORE_CARDS, STORE_META], 'readwrite');
  tx.objectStore(STORE_CARDS).clear();
  tx.objectStore(STORE_META).clear();
  await new Promise((res, rej) => {
    tx.oncomplete = res;
    tx.onerror = () => rej(tx.error);
  });
}

export async function estimateStorageUsage() {
  const cards = await getAllCards();
  const approxBytes = cards.reduce((acc, card) => acc + JSON.stringify(card).length, 0);
  return {
    cardCount: cards.length,
    approxKB: Math.round(approxBytes / 1024)
  };
}
