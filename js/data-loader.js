/**
 * Cek Bawaan — Rules Data Loader
 * Strategy:
 * 1. If a Google Apps Script endpoint is configured, fetch live JSON with a short timeout.
 * 2. On success, validate schema, merge with bundled defaults for safety, and persist in localStorage cache.
 * 3. If network is slow/offline, immediately serve cached rules from localStorage (if available).
 * 4. Always fall back to verified bundled `data/rules.json`.
 */

import { CONFIG } from './config.js?v=20261224-6';

function isValidRulesPayload(data) {
  return (
    data &&
    typeof data === 'object' &&
    data.kurs &&
    Array.isArray(data.kurs.currencies) &&
    data.kurs.currencies.some((c) => c.code === 'USD') &&
    Array.isArray(data.passengerTypes) &&
    data.tariffs &&
    data.tariffs.personal &&
    data.tariffs.non_personal
  );
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function getSavedEndpoint() {
  try {
    const saved = localStorage.getItem(CONFIG.ENDPOINT_STORAGE_KEY);
    if (saved !== null) return saved.trim();
  } catch {
    // ignore storage restriction
  }
  return CONFIG.DEFAULT_SHEETS_ENDPOINT;
}

export function saveEndpoint(url) {
  try {
    localStorage.setItem(CONFIG.ENDPOINT_STORAGE_KEY, (url || '').trim());
  } catch {
    // ignore
  }
}

export function clearCachedRules() {
  try {
    localStorage.removeItem(CONFIG.CACHE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function readCache() {
  try {
    const raw = localStorage.getItem(CONFIG.CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && isValidRulesPayload(parsed.rules)) {
      return parsed;
    }
  } catch {
    // ignore corrupted cache
  }
  return null;
}

function writeCache(rules, endpoint) {
  try {
    localStorage.setItem(
      CONFIG.CACHE_STORAGE_KEY,
      JSON.stringify({
        cachedAt: new Date().toISOString(),
        endpoint,
        rules,
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

function mergeWithBundled(remote, bundled) {
  return {
    ...bundled,
    ...remote,
    kurs: { ...bundled.kurs, ...(remote.kurs || {}) },
    tariffs: {
      personal: { ...bundled.tariffs.personal, ...(remote.tariffs?.personal || {}) },
      non_personal: { ...bundled.tariffs.non_personal, ...(remote.tariffs?.non_personal || {}) },
    },
    excise: { ...bundled.excise, ...(remote.excise || {}) },
    imei: { ...bundled.imei, ...(remote.imei || {}) },
    officialLinks: { ...bundled.officialLinks, ...(remote.officialLinks || {}) },
    legalBasis: Array.isArray(remote.legalBasis) && remote.legalBasis.length ? remote.legalBasis : bundled.legalBasis,
    lartas: Array.isArray(remote.lartas) && remote.lartas.length ? remote.lartas : bundled.lartas,
    changelog: Array.isArray(remote.changelog) && remote.changelog.length ? remote.changelog : bundled.changelog,
  };
}

export async function loadRulesData() {
  const bundledRes = await fetch(CONFIG.BUNDLED_RULES_PATH, { cache: 'no-cache' });
  if (!bundledRes.ok) {
    throw new Error('Failed to load bundled rules.json');
  }
  const bundled = await bundledRes.json();
  const endpoint = getSavedEndpoint();

  if (!endpoint) {
    return { rules: bundled, source: 'bundled', endpoint: '' };
  }

  try {
    const remote = await fetchWithTimeout(endpoint, CONFIG.FETCH_TIMEOUT_MS);
    if (isValidRulesPayload(remote)) {
      const merged = mergeWithBundled(remote, bundled);
      writeCache(merged, endpoint);
      return { rules: merged, source: 'live', endpoint };
    }
  } catch (err) {
    console.warn('[Cek Bawaan] Live rules fetch fell back to cache/bundled:', err.message);
  }

  const cached = readCache();
  if (cached) {
    return {
      rules: mergeWithBundled(cached.rules, bundled),
      source: 'cache',
      cachedAt: cached.cachedAt,
      endpoint,
    };
  }

  return { rules: bundled, source: 'bundled', endpoint };
}
