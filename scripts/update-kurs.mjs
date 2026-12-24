#!/usr/bin/env node
/**
 * Cek Bawaan — Weekly Kemenkeu Kurs Pajak (NDPBM) Auto-Updater
 *
 * Fetches the official Ministry of Finance (DJSEF Kemenkeu) weekly Kurs Pajak
 * page, parses the KMK number, validity dates (Wednesday–Tuesday), and currency
 * rates, validates all sanity invariants, and updates `data/rules.json` cleanly.
 *
 * Usage:
 *   node scripts/update-kurs.mjs [--dry-run] [--date=YYYY-MM-DD]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RULES_PATH = path.join(__dirname, '..', 'data', 'rules.json');

const MONTHS = {
  januari: '01',
  jan: '01',
  january: '01',
  februari: '02',
  feb: '02',
  february: '02',
  maret: '03',
  mar: '03',
  march: '03',
  april: '04',
  apr: '04',
  mei: '05',
  may: '05',
  juni: '06',
  jun: '06',
  june: '06',
  juli: '07',
  jul: '07',
  july: '07',
  agustus: '08',
  agu: '08',
  agt: '08',
  aug: '08',
  august: '08',
  september: '09',
  sep: '09',
  sept: '09',
  oktober: '10',
  okt: '10',
  oct: '10',
  october: '10',
  november: '11',
  nov: '11',
  desember: '12',
  des: '12',
  dec: '12',
  december: '12',
};

const REQUIRED_CODES = ['USD', 'SGD', 'JPY', 'MYR', 'EUR', 'AUD', 'GBP', 'CNY'];

/**
 * Returns YYYY-MM-DD in Asia/Jakarta (WIB, UTC+7).
 */
export function getJakartaDateIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

/**
 * Parses an Indonesian or standard decimal rate string into a JS Number.
 * Examples: "18.430,00" -> 18430, "11.387,84" -> 11387.84, "13,74" -> 13.74
 */
export function parseRateNumber(raw) {
  const cleaned = String(raw || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/Rp\.?/gi, '')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned) return NaN;

  // Indonesian format: 18.430,00 or 1.234.567,89 or 13,74
  if (/^\d{1,3}(\.\d{3})*(,\d+)?$/.test(cleaned)) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  if (/^\d+(,\d+)$/.test(cleaned)) {
    return Number(cleaned.replace(',', '.'));
  }
  // English/US format: 18,430.00 or 11387.84
  if (/^\d{1,3}(,\d{3})*(\.\d+)?$/.test(cleaned)) {
    return Number(cleaned.replace(/,/g, ''));
  }
  if (/^\d+(\.\d+)?$/.test(cleaned)) {
    return Number(cleaned);
  }
  return NaN;
}

/**
 * Parses Indonesian date like "23 Desember 2026" or "23 Des" (using fallbackYear).
 */
export function parseIndonesianDate(raw, fallbackYear = null) {
  const match = String(raw || '')
    .trim()
    .match(/^(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?$/);
  if (!match) return null;

  const day = match[1].padStart(2, '0');
  const monthKey = match[2].toLowerCase();
  const month = MONTHS[monthKey];
  const year = match[3] || (fallbackYear ? String(fallbackYear) : null);

  if (!month || !year) return null;
  const dayNum = Number(day);
  if (dayNum < 1 || dayNum > 31) return null;

  return `${year}-${month}-${day}`;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses HTML from fiskal.kemenkeu.go.id/informasi-publik/kurs-pajak
 * (or kemenkeu.go.id mirror).
 */
export function parseKemenkeuKursHtml(html) {
  if (!html || typeof html !== 'string') {
    throw new Error('Empty HTML payload');
  }

  const plainText = stripHtml(html);

  // 1. Extract KMK Number (e.g. "KMK Nomor 61/MK/EF.2/2026" or "KMK No. 61/MK/EF.2/2026")
  const kmkMatch = plainText.match(
    /KMK\s+(?:Nomor|No\.?)\s*([0-9A-Za-z]+(?:\/[0-9A-Za-z.-]+)+)/i
  );
  if (!kmkMatch) {
    throw new Error('Could not find KMK number in Kemenkeu HTML');
  }
  const kmkNumber = `KMK No. ${kmkMatch[1].trim()}`;

  // 2. Extract validity range ("Tanggal berlaku: 23 Desember 2026 - 29 Desember 2026")
  const periodMatch = plainText.match(
    /Tanggal\s+berlaku\s*:?\s*(\d{1,2}\s+[A-Za-z]+(?:\s+\d{4})?)\s*[-–—]\s*(\d{1,2}\s+[A-Za-z]+\s+\d{4})/i
  );
  if (!periodMatch) {
    throw new Error('Could not find validity period ("Tanggal berlaku") in Kemenkeu HTML');
  }

  const validTo = parseIndonesianDate(periodMatch[2]);
  const endYear = validTo ? validTo.slice(0, 4) : null;
  let validFrom = parseIndonesianDate(periodMatch[1], endYear);

  // Handle cross-year shorthand like "30 Des - 5 Jan 2027"
  if (validFrom && validTo && validFrom > validTo && endYear) {
    validFrom = parseIndonesianDate(periodMatch[1], String(Number(endYear) - 1));
  }

  if (!validFrom || !validTo || validFrom > validTo) {
    throw new Error(`Invalid validity date range parsed: "${periodMatch[0]}"`);
  }

  // 3. Parse table rows for currency codes and IDR rates
  const rates = {};
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const rowHtml = rowMatch[1];
    const cells = [];
    const cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cellMatch;
    while ((cellMatch = cellRegex.exec(rowHtml)) !== null) {
      cells.push(stripHtml(cellMatch[1]));
    }
    if (cells.length < 3) continue;

    // Look for ISO currency code in the row, preferring "(USD)" pattern
    let code = null;
    for (const cell of cells) {
      const parenMatch = cell.match(/\(([A-Z]{3})\)/);
      if (parenMatch) {
        code = parenMatch[1];
        break;
      }
    }
    if (!code) {
      // Fallback: standalone 3-letter uppercase code in a cell
      for (const cell of cells) {
        const bareMatch = cell.match(/\b([A-Z]{3})\b/);
        if (bareMatch && bareMatch[1] !== 'KMK' && bareMatch[1] !== 'IDR') {
          code = bareMatch[1];
          break;
        }
      }
    }
    if (!code) continue;

    // Find the first positive rate cell after the currency name cell
    const codeCellIdx = cells.findIndex((c) => c.includes(code));
    let rateVal = NaN;
    for (let i = Math.max(0, codeCellIdx + 1); i < cells.length; i++) {
      // Rate cell typically holds a single formatted number like "18.430,00"
      const tokenMatch = cells[i].match(/^\d[\d.,]*$/);
      if (!tokenMatch) continue;
      const parsed = parseRateNumber(tokenMatch[0]);
      if (Number.isFinite(parsed) && parsed > 0) {
        rateVal = parsed;
        break;
      }
    }

    if (Number.isFinite(rateVal) && rateVal > 0 && !(code in rates)) {
      rates[code] = rateVal;
    }
  }

  // 4. Validate parsed dataset invariants
  const parsedCodes = Object.keys(rates);
  if (parsedCodes.length < 18) {
    throw new Error(`Too few currencies parsed (${parsedCodes.length}); expected at least 18`);
  }
  for (const req of REQUIRED_CODES) {
    if (!(req in rates)) {
      throw new Error(`Missing required currency in parsed table: ${req}`);
    }
  }
  if (rates.USD < 5000 || rates.USD > 50000) {
    throw new Error(`USD rate failed sanity check: ${rates.USD}`);
  }
  if (rates.JPY < 2000 || rates.JPY > 50000) {
    // Kemenkeu publishes JPY per 100 yen (~10,000–15,000 IDR)
    throw new Error(`JPY (per 100) rate failed sanity check: ${rates.JPY}`);
  }

  return {
    kmkNumber,
    validFrom,
    validTo,
    rates,
    currencyCount: parsedCodes.length,
  };
}

/**
 * Applies a parsed Kemenkeu Kurs Pajak payload onto an existing `rules.json` object.
 * Returns `{ changed, reason, rules }`.
 */
export function applyKursUpdate(currentRules, parsed, todayIso = getJakartaDateIso()) {
  const prevKurs = currentRules.kurs || {};

  // Never downgrade to an older KMK period (e.g. if upstream serves cached previous week)
  if (prevKurs.validFrom && parsed.validFrom < prevKurs.validFrom) {
    return {
      changed: false,
      reason: `Skipped older period (${parsed.validFrom} < current ${prevKurs.validFrom})`,
      rules: currentRules,
    };
  }

  const nextCurrencies = prevKurs.currencies.map((cur) => {
    if (cur.code === 'IDR') return { ...cur, rateIdr: 1 };
    const nextRate = parsed.rates[cur.code];
    if (nextRate === undefined) {
      throw new Error(`Currency ${cur.code} from rules.json not found in parsed Kemenkeu data`);
    }
    return {
      ...cur,
      rateIdr: Number(nextRate.toFixed(2)),
    };
  });

  const ratesChanged = nextCurrencies.some(
    (cur, idx) => cur.rateIdr !== prevKurs.currencies[idx].rateIdr
  );
  const metaChanged =
    prevKurs.kmkNumber !== parsed.kmkNumber ||
    prevKurs.validFrom !== parsed.validFrom ||
    prevKurs.validTo !== parsed.validTo;

  if (!ratesChanged && !metaChanged) {
    return {
      changed: false,
      reason: `Already up to date (${parsed.kmkNumber}, ${parsed.validFrom} – ${parsed.validTo})`,
      rules: currentRules,
    };
  }

  const nextRules = structuredClone(currentRules);
  nextRules.dataVersion = todayIso.replace(/-/g, '.');
  nextRules.updatedAt = todayIso;
  nextRules.kurs = {
    ...prevKurs,
    kmkNumber: parsed.kmkNumber,
    validFrom: parsed.validFrom,
    validTo: parsed.validTo,
    currencies: nextCurrencies,
  };

  // Prepend changelog entry when a new KMK period takes effect
  if (prevKurs.kmkNumber !== parsed.kmkNumber) {
    const usdRate = nextCurrencies.find((c) => c.code === 'USD')?.rateIdr;
    const usdIdrId = Number(usdRate).toLocaleString('id-ID');
    const usdIdrEn = Number(usdRate).toLocaleString('en-US');

    const newEntry = {
      date: todayIso,
      version: nextRules.dataVersion,
      summaryId: `Pembaruan otomatis Kurs Pajak mingguan: ${parsed.kmkNumber} berlaku ${parsed.validFrom} s.d. ${parsed.validTo} (USD = Rp ${usdIdrId}).`,
      summaryEn: `Automated weekly Tax Exchange Rate update: ${parsed.kmkNumber} effective ${parsed.validFrom} to ${parsed.validTo} (USD = IDR ${usdIdrEn}).`,
      summaryZh: `每周税率汇率自动更新：${parsed.kmkNumber}，有效期 ${parsed.validFrom} 至 ${parsed.validTo}（美元 = Rp ${usdIdrId}）。`,
    };

    const existingLog = Array.isArray(nextRules.changelog) ? nextRules.changelog : [];
    // Keep up to 10 most recent auto-kurs entries plus all core regulatory entries
    const mergedLog = [newEntry, ...existingLog];
    const autoEntries = [];
    const regulatoryEntries = [];
    for (const item of mergedLog) {
      if (String(item.summaryId || '').startsWith('Pembaruan otomatis Kurs Pajak')) {
        if (autoEntries.length < 10) autoEntries.push(item);
      } else {
        regulatoryEntries.push(item);
      }
    }
    nextRules.changelog = [...autoEntries, ...regulatoryEntries];
  }

  return {
    changed: true,
    reason: `Updated to ${parsed.kmkNumber} (${parsed.validFrom} – ${parsed.validTo})`,
    rules: nextRules,
  };
}

async function fetchHtml(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'CekBawaan-KursUpdater/1.0 (+https://github.com/FiveKnots/cek-bawaan)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLatestKemenkeuKurs(targetDateIso) {
  const candidates = [
    `https://fiskal.kemenkeu.go.id/informasi-publik/kurs-pajak?date=${targetDateIso}`,
    'https://fiskal.kemenkeu.go.id/informasi-publik/kurs-pajak',
    `https://www.kemenkeu.go.id/informasi-publik/publikasi/kurs-pajak?date=${targetDateIso}`,
    'https://www.kemenkeu.go.id/informasi-publik/publikasi/kurs-pajak',
  ];

  let bestParsed = null;
  const errors = [];

  for (const url of candidates) {
    try {
      console.log(`[update-kurs] Fetching ${url} ...`);
      const html = await fetchHtml(url);
      const parsed = parseKemenkeuKursHtml(html);
      console.log(
        `[update-kurs] Parsed ${parsed.kmkNumber} (${parsed.validFrom} – ${parsed.validTo}, ${parsed.currencyCount} currencies, USD=${parsed.rates.USD})`
      );
      if (!bestParsed || parsed.validFrom > bestParsed.validFrom) {
        bestParsed = parsed;
      }
      // If we already got a KMK covering targetDateIso, no need to hit mirror URLs
      if (parsed.validFrom <= targetDateIso && targetDateIso <= parsed.validTo) {
        break;
      }
    } catch (err) {
      console.warn(`[update-kurs] Source failed (${url}): ${err.message}`);
      errors.push(`${url}: ${err.message}`);
    }
  }

  if (!bestParsed) {
    throw new Error(`All Kemenkeu Kurs Pajak sources failed:\n- ${errors.join('\n- ')}`);
  }

  return bestParsed;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dateArg = args.find((a) => a.startsWith('--date='));
  const targetDateIso = dateArg ? dateArg.slice('--date='.length) : getJakartaDateIso();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDateIso)) {
    throw new Error(`Invalid --date format: ${targetDateIso} (expected YYYY-MM-DD)`);
  }

  const currentRules = JSON.parse(fs.readFileSync(RULES_PATH, 'utf8'));
  const parsed = await fetchLatestKemenkeuKurs(targetDateIso);
  const result = applyKursUpdate(currentRules, parsed, targetDateIso);

  console.log(`[update-kurs] Result: ${result.reason}`);

  if (result.changed && !dryRun) {
    fs.writeFileSync(RULES_PATH, `${JSON.stringify(result.rules, null, 2)}\n`, 'utf8');
    console.log(`[update-kurs] Wrote updated ${RULES_PATH}`);
  } else if (dryRun) {
    console.log('[update-kurs] --dry-run enabled, no files modified.');
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error(`[update-kurs] ERROR: ${err.message}`);
    process.exit(1);
  });
}
