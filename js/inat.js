/**
 * Public iNaturalist v1 API Client + Browser Geolocation Helper.
 * Endpoints used:
 * - https://api.inaturalist.org/v1/taxa/autocomplete?q=...
 * - https://api.inaturalist.org/v1/taxa/{id}
 * - https://api.inaturalist.org/v1/observations/species_counts
 */

const INAT_BASE = 'https://api.inaturalist.org/v1';

/**
 * Normalize an iNaturalist taxon payload to the required fields
 */
export function normalizeTaxon(raw) {
  if (!raw) return null;
  return {
    id: Number(raw.id),
    name: raw.name || 'Unknown',
    preferred_common_name: raw.preferred_common_name || raw.english_common_name || raw.name || 'Unknown',
    iconic_taxon_name: raw.iconic_taxon_name || 'Unknown',
    observations_count: Number.isFinite(Number(raw.observations_count)) ? Number(raw.observations_count) : 10000,
    rank: raw.rank || 'species',
    default_photo_url:
      raw.default_photo?.medium_url ||
      raw.default_photo?.square_url ||
      raw.default_photo?.url ||
      null
  };
}

/**
 * Search iNaturalist taxa autocomplete
 */
export async function searchTaxaAutocomplete(query, { perPage = 10, signal } = {}) {
  const trimmed = (query || '').trim();
  if (trimmed.length < 2) return [];

  const params = new URLSearchParams({
    q: trimmed,
    per_page: String(perPage),
    is_active: 'true'
  });

  const response = await fetch(`${INAT_BASE}/taxa/autocomplete?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    signal
  });

  if (!response.ok) {
    throw new Error(`iNaturalist autocomplete error (${response.status})`);
  }

  const data = await response.json();
  return (data.results || []).map(normalizeTaxon).filter(Boolean);
}

/**
 * Fetch authoritative details for a single taxon ID
 */
export async function fetchTaxonById(taxonId) {
  const response = await fetch(`${INAT_BASE}/taxa/${encodeURIComponent(taxonId)}`, {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`iNaturalist taxon lookup error (${response.status})`);
  }

  const data = await response.json();
  const raw = data.results?.[0];
  return normalizeTaxon(raw);
}

/**
 * Query real local species counts near lat/lng using iNaturalist observations/species_counts
 */
export async function fetchNearbySpeciesCounts(lat, lng, { radiusKm = 15, perPage = 20 } = {}) {
  const params = new URLSearchParams({
    lat: Number(lat).toFixed(4),
    lng: Number(lng).toFixed(4),
    radius: String(radiusKm),
    verifiable: 'true',
    quality_grade: 'research',
    per_page: String(perPage)
  });

  const response = await fetch(`${INAT_BASE}/observations/species_counts?${params.toString()}`, {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`iNaturalist radar error (${response.status})`);
  }

  const data = await response.json();
  return (data.results || [])
    .map((entry) => {
      const taxon = normalizeTaxon(entry.taxon);
      if (!taxon) return null;
      return {
        ...taxon,
        local_count: Number(entry.count) || 0
      };
    })
    .filter(Boolean);
}

/**
 * Fetch top candidate species for a detected iconic_taxon_name (e.g. Aves, Plantae, Insecta)
 * optionally filtered to the player's GPS area for accurate local CV matching.
 */
export async function fetchSpeciesByIconicTaxon(
  iconicTaxon,
  { lat = null, lng = null, radiusKm = 25, perPage = 28 } = {}
) {
  const params = new URLSearchParams({
    verifiable: 'true',
    quality_grade: 'research',
    per_page: String(perPage)
  });

  if (iconicTaxon) {
    params.set('iconic_taxa', iconicTaxon);
  }
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    params.set('lat', Number(lat).toFixed(4));
    params.set('lng', Number(lng).toFixed(4));
    params.set('radius', String(radiusKm));
  }

  const response = await fetch(`${INAT_BASE}/observations/species_counts?${params.toString()}`, {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    throw new Error(`iNaturalist species candidates error (${response.status})`);
  }

  const data = await response.json();
  return (data.results || [])
    .map((entry) => {
      const taxon = normalizeTaxon(entry.taxon);
      if (!taxon) return null;
      return {
        ...taxon,
        local_count: Number(entry.count) || 0
      };
    })
    .filter(Boolean);
}

/**
 * Promisified browser geolocation with clean error messages
 */
export function getCurrentPosition(options = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Geolocation is not supported on this device.'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const latHem = lat >= 0 ? 'N' : 'S';
        const lngHem = lng >= 0 ? 'E' : 'W';
        const coordsLabel = `${Math.abs(lat).toFixed(3)}°${latHem}, ${Math.abs(lng).toFixed(3)}°${lngHem}`;
        resolve({ lat, lng, accuracy: pos.coords.accuracy, coordsLabel });
      },
      (err) => {
        const messages = {
          1: 'Location permission denied. Enable GPS to scan local wildlife.',
          2: 'GPS position unavailable. Check signal and try again.',
          3: 'Location request timed out. Try again outdoors.'
        };
        reject(new Error(messages[err.code] || 'Could not acquire GPS location.'));
      },
      {
        enableHighAccuracy: false,
        timeout: 9000,
        maximumAge: 300000,
        ...options
      }
    );
  });
}
