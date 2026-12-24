/**
 * Cek Bawaan — HS Code (BTKI 2022) & Lartas Search Engine
 * Pure ES Module: zero DOM dependencies, runnable in browser & Node.js tests.
 *
 * Strictly follows prd-fitur-cek-lartas.md:
 * - Never calls/scrapes INTR/INSW internal endpoints.
 * - Uses verified BTKI 2022 8-digit string codes (`contextId` + `name`).
 * - Matches everyday synonyms first, then BTKI descriptions with typo tolerance.
 * - Returns max 5 options for user selection.
 * - Never marks items without Lartas data as "safe" / "bebas lartas".
 * - Flags Lartas entries verified > 30 days ago as stale.
 */

export const MIN_QUERY_LENGTH = 3;
export const MAX_RESULTS = 5;
export const STALE_VERIFICATION_DAYS = 30;
export const UNMATCHED_LOG_KEY = 'cek_bawaan_unmatched_lartas_v1';

/**
 * Normalize text: lowercase, remove punctuation (preserving Latin, digits, and CJK), collapse whitespace.
 */
export function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasCjkChars(str) {
  return /[\u4e00-\u9fff]/.test(String(str || ''));
}

/**
 * Format 8-digit HS code string as XXXX.XX.XX for readability.
 */
export function formatHsCode(code) {
  const digits = String(code || '').replace(/\D/g, '');
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
  }
  return String(code || '');
}

/**
 * Clean leading BTKI hierarchy dashes (e.g., "- - - Lain-lain" -> "Lain-lain")
 * and build a concise readable summary combining contextId + name.
 */
export function buildReadableDescription(hsEntry) {
  const cleanName = String(hsEntry.name || '')
    .replace(/^[\s\-–—]+/, '')
    .trim();
  const contextParts = String(hsEntry.contextId || '')
    .split('>')
    .map((s) => s.trim())
    .filter(Boolean);

  const isGeneric = /^lain[\s-]*lain$/i.test(cleanName) || /^other$/i.test(cleanName);

  if (contextParts.length === 0) {
    return cleanName;
  }

  if (contextParts.length === 1) {
    return contextParts[0];
  }

  const head = contextParts[0].length > 110 ? contextParts[0].slice(0, 107) + '…' : contextParts[0];
  const tail = contextParts[contextParts.length - 1];
  const parent = contextParts.length >= 3 ? contextParts[contextParts.length - 2] : '';

  if (isGeneric) {
    if (parent && !/^lain[\s-]*lain$/i.test(parent)) {
      return `${head} › ${parent} › ${tail}`;
    }
    return `${head} › ${tail}`;
  }

  if (cleanName.toLowerCase() === head.toLowerCase()) {
    return head;
  }

  return `${head} › ${cleanName}`;
}

/**
 * Fast bounded Damerau-Levenshtein (Optimal String Alignment) distance with early exit.
 * Treats adjacent character transpositions (e.g. "obta" <-> "obat", "prafum" <-> "parfum") as distance 1.
 */
export function boundedEditDistance(a, b, maxDist) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb <= maxDist ? lb : maxDist + 1;
  if (lb === 0) return la <= maxDist ? la : maxDist + 1;

  let prev2 = new Array(lb + 1).fill(maxDist + 1);
  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      // Adjacent transposition
      if (
        i > 1 &&
        j > 1 &&
        ca === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === cb
      ) {
        val = Math.min(val, prev2[j - 2] + 1);
      }
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev2;
    prev2 = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lb];
}

function maxTypoDistanceForToken(token) {
  if (token.length <= 2) return 0;
  if (token.length <= 6) return 1;
  return 2;
}

/**
 * Score how well a query token matches a list of candidate tokens (exact > prefix > fuzzy).
 */
function scoreTokenAgainstList(qToken, candidateTokens) {
  let best = 0;
  const maxDist = maxTypoDistanceForToken(qToken);

  for (let i = 0; i < candidateTokens.length; i++) {
    const cTok = candidateTokens[i];
    if (cTok === qToken) return 1.0;
    if (cTok.startsWith(qToken) && qToken.length >= 3) {
      if (0.85 > best) best = 0.85;
      continue;
    }
    if (qToken.length >= 5 && cTok.includes(qToken)) {
      if (0.75 > best) best = 0.75;
      continue;
    }
    // For 3-char tokens (e.g. "mta" -> "mata"), require candidate length >= 4 to prevent noisy short matches
    if (
      maxDist > 0 &&
      (qToken.length >= 4 || cTok.length >= 4) &&
      Math.abs(cTok.length - qToken.length) <= maxDist
    ) {
      const dist = boundedEditDistance(qToken, cTok, maxDist);
      if (dist <= maxDist) {
        const fuzzyScore = dist === 1 ? 0.68 : 0.55;
        if (fuzzyScore > best) best = fuzzyScore;
      }
    }
  }
  return best;
}

/**
 * Pre-index BTKI 2022 entries, synonyms, and Lartas rules once after fetch
 * so every user search completes in < 50ms.
 */
export function buildSearchIndex(hsList = [], synonyms = [], lartasList = []) {
  const byCode = new Map();
  const byPrefix4 = new Map();
  const byPrefix6 = new Map();
  const entries = [];

  for (let i = 0; i < hsList.length; i++) {
    const raw = hsList[i];
    const code = String(raw.code || '').trim();
    if (!code) continue;

    const searchText = normalizeText(`${raw.contextId || ''} ${raw.name || ''} ${raw.descriptionEn || ''}`);
    const headRaw = String(raw.contextId || '').split('>')[0] || '';
    const normHead = normalizeText(headRaw);
    const tokenSet = new Set(searchText.split(' ').filter((t) => t.length >= 2));
    const tokens = Array.from(tokenSet);

    const indexed = {
      code,
      formattedCode: formatHsCode(code),
      name: String(raw.name || '').trim(),
      contextId: String(raw.contextId || '').trim(),
      descriptionEn: String(raw.descriptionEn || '').trim(),
      readableDesc: buildReadableDescription(raw),
      searchText,
      normHead,
      tokens,
      tokenSet,
    };

    entries.push(indexed);
    byCode.set(code, indexed);

    const p4 = code.slice(0, 4);
    if (!byPrefix4.has(p4)) byPrefix4.set(p4, []);
    byPrefix4.get(p4).push(indexed);

    const p6 = code.slice(0, 6);
    if (!byPrefix6.has(p6)) byPrefix6.set(p6, []);
    byPrefix6.get(p6).push(indexed);
  }

  const indexedSynonyms = synonyms.map((syn) => {
    const phrases = [syn.istilah, ...(syn.kata_kunci || [])]
      .map(normalizeText)
      .filter(Boolean);
    const phraseTokens = phrases.map((p) => p.split(' ').filter(Boolean));
    const allTokens = Array.from(new Set(phraseTokens.flat()));
    return {
      istilah: syn.istilah,
      hs_prefix: Array.isArray(syn.hs_prefix) ? syn.hs_prefix.map(String) : [],
      phrases,
      phraseTokens,
      allTokens,
    };
  });

  // Sort lartas by longest hs_prefix first so most specific rule always wins
  const sortedLartas = [...lartasList]
    .filter((r) => r && r.hs_prefix)
    .sort((a, b) => String(b.hs_prefix).length - String(a.hs_prefix).length);

  return {
    entries,
    byCode,
    byPrefix4,
    byPrefix6,
    synonyms: indexedSynonyms,
    lartas: sortedLartas,
  };
}

function getEntriesByPrefix(prefix, index) {
  const clean = String(prefix).replace(/\D/g, '');
  if (clean.length === 8) {
    const exact = index.byCode.get(clean);
    return exact ? [exact] : [];
  }
  if (clean.length === 6) {
    return index.byPrefix6.get(clean) || [];
  }
  if (clean.length === 4) {
    return index.byPrefix4.get(clean) || [];
  }
  return index.entries.filter((e) => e.code.startsWith(clean));
}

function matchSynonyms(normQuery, queryTokens, index) {
  const hits = [];

  for (const syn of index.synonyms) {
    let bestScore = 0;

    for (const phrase of syn.phrases) {
      if (phrase === normQuery) {
        bestScore = Math.max(bestScore, 100);
      } else if (phrase.includes(normQuery) && (normQuery.length >= 4 || (hasCjkChars(normQuery) && normQuery.length >= 2))) {
        bestScore = Math.max(bestScore, 88);
      } else if (normQuery.includes(phrase) && (phrase.length >= 4 || (hasCjkChars(phrase) && phrase.length >= 2))) {
        bestScore = Math.max(bestScore, 84);
      }
    }

    // Token-level typo-tolerant matching against each synonym phrase
    if (bestScore < 85 && queryTokens.length > 0) {
      for (const pToks of syn.phraseTokens) {
        if (pToks.length === 0) continue;
        let qMatchedSum = 0;
        let qMatchedCount = 0;
        for (const qt of queryTokens) {
          const s = scoreTokenAgainstList(qt, pToks);
          if (s > 0) {
            qMatchedSum += s;
            qMatchedCount++;
          }
        }
        const coverage = qMatchedCount / queryTokens.length;
        const avgSim = qMatchedSum / queryTokens.length;
        if (coverage >= 0.6 && avgSim >= 0.55) {
          // Bonus when phrase tokens are also well covered
          const precision = qMatchedCount / Math.max(pToks.length, queryTokens.length);
          const candidateScore = 60 + avgSim * 22 + precision * 12;
          if (candidateScore > bestScore) bestScore = candidateScore;
        }
      }
    }

    if (bestScore >= 62) {
      hits.push({ syn, score: bestScore });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits;
}

/**
 * Main search function:
 * 1. Normalizes input (requires >= 3 chars).
 * 2. Supports direct HS digit prefix queries (e.g. "3004" or "3004.90").
 * 3. Matches everyday synonyms first, then searches BTKI 2022 contextId + name with typo tolerance.
 * 4. Returns up to `limit` (default 5) ranked options.
 */
export function searchHsCodes(rawQuery, index, options = {}) {
  const limit = options.limit || MAX_RESULTS;
  const normQuery = normalizeText(rawQuery);
  const digitsOnly = String(rawQuery || '').replace(/[^0-9]/g, '');

  const minLen = hasCjkChars(normQuery) ? 2 : MIN_QUERY_LENGTH;
  if (normQuery.length < minLen) {
    return { status: 'too_short', normQuery, results: [] };
  }

  // Case 1: Pure numeric HS code lookup (e.g., "3004", "3004.90", "85171300")
  if (/^[\d.\s]+$/.test(String(rawQuery || '').trim()) && digitsOnly.length >= 4) {
    const matches = getEntriesByPrefix(digitsOnly, index).slice(0, limit);
    return {
      status: matches.length ? 'ok' : 'no_results',
      normQuery,
      results: matches.map((entry) => ({
        entry,
        everydayName: null,
        matchType: 'hs_code',
        score: 100,
      })),
    };
  }

  const queryTokens = normQuery.split(' ').filter((t) => t.length >= 2);
  if (queryTokens.length === 0) {
    return { status: 'too_short', normQuery, results: [] };
  }

  const candidateMap = new Map(); // code -> { entry, everydayName, matchType, score }

  const upsertCandidate = (entry, score, everydayName, matchType) => {
    const existing = candidateMap.get(entry.code);
    if (!existing || score > existing.score) {
      candidateMap.set(entry.code, {
        entry,
        score,
        everydayName: everydayName || existing?.everydayName || null,
        matchType,
      });
    } else if (everydayName && !existing.everydayName) {
      existing.everydayName = everydayName;
    }
  };

  // Step 1: Synonym matches -> expand mapped HS prefixes
  const synHits = matchSynonyms(normQuery, queryTokens, index).slice(0, 3);
  for (const { syn, score: synScore } of synHits) {
    syn.hs_prefix.forEach((prefix, prefixIdx) => {
      const prefixEntries = getEntriesByPrefix(prefix, index);
      // Score entries inside this prefix: prefer those matching query tokens or general catch-all ("Lain-lain" at end of subheading)
      const rankedWithinPrefix = prefixEntries.map((entry) => {
        let bonus = 0;
        for (const qt of queryTokens) {
          bonus += scoreTokenAgainstList(qt, entry.tokens) * 10;
        }
        // Specific 8-digit or 6-digit prefix listed earlier gets priority
        const prefixPriority = Math.max(0, 12 - prefixIdx * 4) + (prefix.length >= 6 ? 6 : 0);
        // Prefer retail catch-all ("99" / "90" / "00") slightly when no specific chemical token matched
        const generalRetailBonus =
          bonus === 0 && (entry.code.endsWith('99') || entry.code.endsWith('90') || entry.code.endsWith('00'))
            ? 4
            : 0;
        return {
          entry,
          total: synScore + prefixPriority + bonus + generalRetailBonus,
        };
      });

      rankedWithinPrefix.sort((a, b) => b.total - a.total);
      // Take top 3 per prefix so multiple prefixes can still show variety
      for (const item of rankedWithinPrefix.slice(0, 4)) {
        upsertCandidate(item.entry, item.total, syn.istilah, 'synonym');
      }
    });
  }

  // Step 2: Direct BTKI 2022 search (exact + prefix + typo-tolerant)
  const btkiHits = [];
  for (let i = 0; i < index.entries.length; i++) {
    const entry = index.entries[i];

    // Fast exact/substring check first
    const phraseHit = entry.searchText.includes(normQuery);
    let tokenScoreSum = 0;
    let matchedCount = 0;

    for (let t = 0; t < queryTokens.length; t++) {
      const qt = queryTokens[t];
      let s = 0;
      if (entry.tokenSet.has(qt)) {
        s = 1.0;
      } else {
        s = scoreTokenAgainstList(qt, entry.tokens);
      }
      if (s > 0) {
        tokenScoreSum += s;
        matchedCount++;
      }
    }

    if (!phraseHit && matchedCount === 0) continue;

    const coverage = matchedCount / queryTokens.length;
    // Require strong coverage for multi-word queries to avoid noisy random matches
    if (!phraseHit && queryTokens.length >= 2 && coverage < 0.65) continue;
    if (!phraseHit && tokenScoreSum / queryTokens.length < 0.6) continue;

    let score = (tokenScoreSum / queryTokens.length) * 65 + (phraseHit ? 22 : 0);
    // Boost if the primary BTKI heading starts with the query (e.g. 8711 "Sepeda motor..." over 4011 "Ban... sepeda motor")
    if (entry.normHead.startsWith(normQuery)) {
      score += 18;
    } else if (entry.normHead.includes(normQuery)) {
      score += 6;
    }
    // Boost if match is in the leaf name rather than only top heading
    const normLeaf = normalizeText(entry.name);
    if (normLeaf && queryTokens.some((qt) => normLeaf.includes(qt))) {
      score += 8;
    }

    btkiHits.push({ entry, score });
  }

  btkiHits.sort((a, b) => b.score - a.score);
  for (const hit of btkiHits.slice(0, 12)) {
    upsertCandidate(hit.entry, hit.score, null, 'btki');
  }

  const finalResults = Array.from(candidateMap.values())
    .sort((a, b) => b.score - a.score || a.entry.code.localeCompare(b.entry.code))
    .slice(0, limit);

  return {
    status: finalResults.length > 0 ? 'ok' : 'no_results',
    normQuery,
    results: finalResults,
  };
}

/**
 * Look up curated Lartas rule for an 8-digit HS code.
 * Uses longest-prefix match. Never marks unknown items as "safe" or "bebas lartas".
 */
export function findLartasForHsCode(hsCode, sortedLartas, referenceDate = new Date()) {
  const cleanCode = String(hsCode || '').replace(/\D/g, '');
  const match = sortedLartas.find((rule) =>
    cleanCode.startsWith(String(rule.hs_prefix).replace(/\D/g, ''))
  );

  if (!match) {
    return {
      found: false,
      status: 'unknown',
      isStale: false,
      daysSinceVerified: null,
      rule: null,
    };
  }

  const daysSinceVerified = computeDaysSince(match.diverifikasi_pada, referenceDate);
  const isStale = daysSinceVerified !== null && daysSinceVerified > STALE_VERIFICATION_DAYS;

  return {
    found: true,
    status: match.status, // 'dilarang' | 'dibatasi'
    isStale,
    daysSinceVerified,
    rule: match,
  };
}

export function computeDaysSince(isoDateString, referenceDate = new Date()) {
  if (!isoDateString) return null;
  const parsed = new Date(`${isoDateString}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  const diffMs = refUtc - parsed.getTime();
  return Math.floor(diffMs / 86400000);
}

/**
 * Anonymously record unmatched keywords (or "None of these match") in localStorage
 * so maintainers can expand synonyms.json without collecting any personal data.
 */
export function logUnmatchedKeyword(rawQuery, storage = globalThis.localStorage) {
  const norm = normalizeText(rawQuery);
  if (norm.length < MIN_QUERY_LENGTH || !storage) return;
  try {
    const existing = JSON.parse(storage.getItem(UNMATCHED_LOG_KEY) || '[]');
    const list = Array.isArray(existing) ? existing : [];
    const today = new Date().toISOString().slice(0, 10);
    const found = list.find((item) => item.term === norm);
    if (found) {
      found.count = (Number(found.count) || 1) + 1;
      found.lastSeen = today;
    } else {
      list.unshift({ term: norm, count: 1, lastSeen: today });
    }
    // Cap log size to 100 entries
    storage.setItem(UNMATCHED_LOG_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    // Ignore storage quota/restriction errors
  }
}

export function getUnmatchedKeywords(storage = globalThis.localStorage) {
  if (!storage) return [];
  try {
    const parsed = JSON.parse(storage.getItem(UNMATCHED_LOG_KEY) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
