/**
 * Cek Bawaan — Pure Calculation Engine
 * Verified against:
 * - PMK No. 203/PMK.04/2017 jo. PMK No. 34 Tahun 2025 (berlaku 6 Juni 2025)
 * - PMK No. 82 Tahun 2024 jo. PMK No. 34 Tahun 2026 (Pembebasan Cukai BKC)
 * - PMK No. 131 Tahun 2024 (PPN 12% x DPP 11/12 = efektif 11% non-mewah; 12% mewah)
 * - UU PPh Pasal 22 ayat (3) (PPh Non-Pribadi: 5% NPWP / 10% Tanpa NPWP)
 * - PER-13/BC/2021 jo. PER-7/BC/2023 & Permendag No. 16 Tahun 2025 (Registrasi IMEI HKT)
 *
 * Pure ES Module: zero DOM dependencies, runnable in browser & Node.js test runner.
 */

export function roundUpToThousand(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil((value - 1e-9) / 1000) * 1000;
}

export function roundDownToThousand(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor((value + 1e-9) / 1000) * 1000;
}

export function roundDownToRupiah(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value + 1e-9);
}

/**
 * Convert an amount in any supported currency to IDR using KMK NDPBM rates.
 * Respects per-100 units (e.g. JPY).
 */
export function convertToIdr(amount, currencyCode, currencies) {
  const numericAmount = Number(amount) || 0;
  if (numericAmount <= 0) return 0;
  const currency = currencies.find((c) => c.code === currencyCode);
  if (!currency) {
    throw new Error(`Unsupported currency: ${currencyCode}`);
  }
  return (numericAmount / currency.unit) * currency.rateIdr;
}

export function getUsdRate(currencies) {
  const usd = currencies.find((c) => c.code === 'USD');
  if (!usd) throw new Error('USD currency missing from rules');
  return usd.rateIdr / usd.unit;
}

/**
 * Evaluate BKC (Barang Kena Cukai / Excise) limits per PMK 82/2024.
 * Tobacco products are evaluated proportionally across all tobacco types.
 * Alcohol (MMEA) is evaluated independently (max 1 liter, age 21+).
 */
export function evaluateExcise(exciseInput = {}, rules) {
  const alcoholLiters = Math.max(0, Number(exciseInput.alcoholLiters) || 0);
  const alcoholMax = rules.excise.alcohol.max;
  const alcoholExceeds = alcoholLiters > alcoholMax;
  const alcoholExcess = alcoholExceeds ? Number((alcoholLiters - alcoholMax).toFixed(3)) : 0;

  const tobaccoItems = [];
  let tobaccoQuotaRatio = 0;

  for (const tRule of rules.excise.tobacco) {
    const qty = Math.max(0, Number(exciseInput[tRule.id]) || 0);
    if (qty > 0) {
      const ratio = qty / tRule.max;
      tobaccoQuotaRatio += ratio;
      tobaccoItems.push({
        id: tRule.id,
        qty,
        max: tRule.max,
        ratio,
        unitId: tRule.unitId,
        unitEn: tRule.unitEn,
        labelId: tRule.labelId,
        labelEn: tRule.labelEn,
      });
    }
  }

  // Avoid floating point false positive like 1.0000000000000002
  const tobaccoExceeds = tobaccoQuotaRatio > 1.000001;
  const hasAnyExcise = alcoholLiters > 0 || tobaccoItems.length > 0;

  return {
    hasAnyExcise,
    alcoholLiters,
    alcoholMax,
    alcoholExceeds,
    alcoholExcess,
    alcoholMinAge: rules.excise.alcohol.minAge,
    tobaccoItems,
    tobaccoQuotaRatio,
    tobaccoQuotaPercent: Math.round(tobaccoQuotaRatio * 100),
    tobaccoExceeds,
    tobaccoMinAge: rules.excise.tobaccoMinAge,
    hasAnyExcess: alcoholExceeds || tobaccoExceeds,
  };
}

/**
 * Main customs levy calculation.
 *
 * @param {Object} input
 * @param {string} input.passengerType - 'general' | 'hajj_regular' | 'hajj_special' | 'award_winner'
 * @param {string} input.tripPurpose - 'personal' | 'non_personal'
 * @param {boolean} input.hasNpwp - relevant when non-personal items exist (true = 5%, false = 10%)
 * @param {string} input.imeiTiming - 'arrival' | 'post_arrival' (if post_arrival, HKT loses USD 500 exemption)
 * @param {Array} input.items - [{ id, name, category, price, currency, qty, isNonPersonal, isLuxury }]
 *   category: 'general' | 'hkt' | 'luxury' | 'excise'
 * @param {Object} input.excise - { alcoholLiters, cigarette, cigar, sliced_tobacco, hptl, vape_solid_stick, vape_solid_capsule, vape_liquid_open, vape_liquid_closed }
 * @param {number} input.cashIdrEquivalent - optional cash carried in IDR equivalent
 * @param {Object} rules - loaded rules.json object
 */
export function calculateDuties(input, rules) {
  const currencies = rules.kurs.currencies;
  const usdRate = getUsdRate(currencies);
  const passengerRule =
    rules.passengerTypes.find((p) => p.id === input.passengerType) ||
    rules.passengerTypes[0];

  const tripPurpose = input.tripPurpose === 'non_personal' ? 'non_personal' : 'personal';
  const hasNpwp = input.hasNpwp !== false; // default true
  const imeiTiming = input.imeiTiming === 'post_arrival' ? 'post_arrival' : 'arrival';
  const rawItems = Array.isArray(input.items) ? input.items : [];

  let totalFobIdr = 0;
  let personalEligibleNonLuxuryIdr = 0;
  let personalEligibleLuxuryIdr = 0;
  let personalNoExemptNonLuxuryIdr = 0; // e.g. HKT registered post-arrival (<= 60 days)
  let personalNoExemptLuxuryIdr = 0;
  let nonPersonalNonLuxuryIdr = 0;
  let nonPersonalLuxuryIdr = 0;

  let hktUnitCount = 0;
  let hasLuxuryItem = false;
  let hasExciseCategoryItem = false;
  let hasNonPersonalItem = tripPurpose === 'non_personal';

  const normalizedItems = [];

  for (const item of rawItems) {
    const qty = Math.max(0, Number(item.qty) || 0);
    const unitPrice = Math.max(0, Number(item.price) || 0);
    if (qty <= 0 || unitPrice <= 0) continue;

    const currency = item.currency || 'USD';
    const lineOriginal = unitPrice * qty;
    const lineIdr = convertToIdr(lineOriginal, currency, currencies);
    const lineUsd = lineIdr / usdRate;

    const category = item.category || 'general';
    const isNonPersonal = tripPurpose === 'non_personal' || Boolean(item.isNonPersonal);
    const isLuxury = category === 'luxury' || Boolean(item.isLuxury);

    if (category === 'hkt') hktUnitCount += qty;
    if (category === 'excise') hasExciseCategoryItem = true;
    if (isLuxury) hasLuxuryItem = true;
    if (isNonPersonal) hasNonPersonalItem = true;

    totalFobIdr += lineIdr;

    if (isNonPersonal) {
      if (isLuxury) nonPersonalLuxuryIdr += lineIdr;
      else nonPersonalNonLuxuryIdr += lineIdr;
    } else if (category === 'hkt' && imeiTiming === 'post_arrival') {
      // PER-13/BC/2021 jo. PER-7/BC/2023: Post-arrival IMEI registration (<= 60 days) forfeits exemption
      if (isLuxury) personalNoExemptLuxuryIdr += lineIdr;
      else personalNoExemptNonLuxuryIdr += lineIdr;
    } else {
      if (isLuxury) personalEligibleLuxuryIdr += lineIdr;
      else personalEligibleNonLuxuryIdr += lineIdr;
    }

    normalizedItems.push({
      id: item.id,
      name: item.name || '',
      category,
      qty,
      unitPrice,
      currency,
      lineOriginal,
      lineIdr,
      lineUsd,
      isNonPersonal,
      isLuxury,
    });
  }

  // --- 1. PERSONAL GOODS (ELIGIBLE FOR PASSENGER EXEMPTION) ---
  const personalEligibleTotalIdr = personalEligibleNonLuxuryIdr + personalEligibleLuxuryIdr;
  let exemptionLimitUsd = 0;
  let exemptionLimitIdr = 0;
  let exemptionAppliedIdr = 0;

  if (passengerRule.fullExemption) {
    // Haji Reguler or WNI Award Winner: full exemption for personal goods
    exemptionLimitUsd = null; // unlimited
    exemptionLimitIdr = null;
    exemptionAppliedIdr = personalEligibleTotalIdr;
  } else {
    exemptionLimitUsd = passengerRule.exemptionUsd || 0;
    exemptionLimitIdr = exemptionLimitUsd * usdRate;
    exemptionAppliedIdr = Math.min(personalEligibleTotalIdr, exemptionLimitIdr);
  }

  const personalExcessTotalIdr = Math.max(0, personalEligibleTotalIdr - exemptionAppliedIdr);

  // Proportional split of personal excess between non-luxury (PPN 11% eff.) and luxury (PPN 12%)
  let personalExcessNonLuxuryIdr = 0;
  let personalExcessLuxuryIdr = 0;
  if (personalExcessTotalIdr > 0 && personalEligibleTotalIdr > 0) {
    const luxuryShare = personalEligibleLuxuryIdr / personalEligibleTotalIdr;
    personalExcessLuxuryIdr = personalExcessTotalIdr * luxuryShare;
    personalExcessNonLuxuryIdr = personalExcessTotalIdr - personalExcessLuxuryIdr;
  }

  // Add personal items without exemption (e.g. post-arrival IMEI HKT)
  const personalTaxableNonLuxuryIdr = personalExcessNonLuxuryIdr + personalNoExemptNonLuxuryIdr;
  const personalTaxableLuxuryIdr = personalExcessLuxuryIdr + personalNoExemptLuxuryIdr;
  const personalTaxableTotalIdr = personalTaxableNonLuxuryIdr + personalTaxableLuxuryIdr;

  const tPersonal = rules.tariffs.personal;
  const personalBmRawIdr = personalTaxableTotalIdr * tPersonal.bmRate;
  const personalBmIdr = roundUpToThousand(personalBmRawIdr);

  // Split BM proportionally for Nilai Impor (non-luxury vs luxury)
  const personalNilaiImporTotalIdr = personalTaxableTotalIdr + personalBmIdr;
  let personalNilaiImporLuxuryIdr = 0;
  let personalNilaiImporNonLuxuryIdr = 0;
  if (personalTaxableTotalIdr > 0) {
    const luxRatio = personalTaxableLuxuryIdr / personalTaxableTotalIdr;
    personalNilaiImporLuxuryIdr = personalNilaiImporTotalIdr * luxRatio;
    personalNilaiImporNonLuxuryIdr = personalNilaiImporTotalIdr - personalNilaiImporLuxuryIdr;
  }

  const ppnFactorNonLux =
    tPersonal.ppnDppNumeratorNonLuxury / tPersonal.ppnDppDenominatorNonLuxury;
  const personalPpnRawIdr =
    personalNilaiImporNonLuxuryIdr * ppnFactorNonLux * tPersonal.ppnStatutoryRate +
    personalNilaiImporLuxuryIdr * tPersonal.ppnEffectiveLuxury;
  const personalPpnIdr = roundDownToRupiah(personalPpnRawIdr);
  const personalPphIdr = 0; // Dikecualikan per PMK 34/2025

  // --- 2. NON-PERSONAL GOODS (JASTIP / COMMERCIAL — NO EXEMPTION) ---
  const nonPersonalTotalIdr = nonPersonalNonLuxuryIdr + nonPersonalLuxuryIdr;
  const tNonPersonal = rules.tariffs.non_personal;
  const nonPersonalBmRawIdr = nonPersonalTotalIdr * tNonPersonal.bmRate;
  const nonPersonalBmIdr = roundUpToThousand(nonPersonalBmRawIdr);

  const nonPersonalNilaiImporTotalIdr = nonPersonalTotalIdr + nonPersonalBmIdr;
  let nonPersonalNilaiImporLuxuryIdr = 0;
  let nonPersonalNilaiImporNonLuxuryIdr = 0;
  if (nonPersonalTotalIdr > 0) {
    const luxRatio = nonPersonalLuxuryIdr / nonPersonalTotalIdr;
    nonPersonalNilaiImporLuxuryIdr = nonPersonalNilaiImporTotalIdr * luxRatio;
    nonPersonalNilaiImporNonLuxuryIdr = nonPersonalNilaiImporTotalIdr - nonPersonalNilaiImporLuxuryIdr;
  }

  const npPpnFactorNonLux =
    tNonPersonal.ppnDppNumeratorNonLuxury / tNonPersonal.ppnDppDenominatorNonLuxury;
  const nonPersonalPpnRawIdr =
    nonPersonalNilaiImporNonLuxuryIdr * npPpnFactorNonLux * tNonPersonal.ppnStatutoryRate +
    nonPersonalNilaiImporLuxuryIdr * tNonPersonal.ppnEffectiveLuxury;
  const nonPersonalPpnIdr = roundDownToRupiah(nonPersonalPpnRawIdr);

  const pphRateApplied = hasNpwp ? tNonPersonal.pphRateWithNpwp : tNonPersonal.pphRateWithoutNpwp;
  const nonPersonalPphDppIdr = roundDownToThousand(nonPersonalNilaiImporTotalIdr);
  const nonPersonalPphRawIdr = nonPersonalPphDppIdr * pphRateApplied;
  const nonPersonalPphIdr = roundDownToRupiah(nonPersonalPphRawIdr);

  // --- 3. AGGREGATE TOTALS ---
  const taxableValueIdr = personalTaxableTotalIdr + nonPersonalTotalIdr;
  const bmIdr = personalBmIdr + nonPersonalBmIdr;
  const nilaiImporIdr = personalNilaiImporTotalIdr + nonPersonalNilaiImporTotalIdr;
  const ppnIdr = personalPpnIdr + nonPersonalPpnIdr;
  const pphIdr = personalPphIdr + nonPersonalPphIdr;
  const totalTaxIdr = bmIdr + ppnIdr + pphIdr;

  // Exact unrounded USD theoretical breakdown (for USD benchmark verification like PRD USD 44.20)
  const personalRawNiNonLux = personalTaxableNonLuxuryIdr * (1 + tPersonal.bmRate);
  const personalRawNiLux = personalTaxableLuxuryIdr * (1 + tPersonal.bmRate);
  const nonPersonalRawNiNonLux = nonPersonalNonLuxuryIdr * (1 + tNonPersonal.bmRate);
  const nonPersonalRawNiLux = nonPersonalLuxuryIdr * (1 + tNonPersonal.bmRate);
  const nonPersonalRawNiTotal = nonPersonalRawNiNonLux + nonPersonalRawNiLux;

  const totalFobUsd = totalFobIdr / usdRate;
  const exemptionAppliedUsd = exemptionAppliedIdr / usdRate;
  const taxableValueUsd = taxableValueIdr / usdRate;
  const bmUsdExact = (personalBmRawIdr + nonPersonalBmRawIdr) / usdRate;
  const ppnUsdExact =
    (personalRawNiNonLux * ppnFactorNonLux * tPersonal.ppnStatutoryRate +
      personalRawNiLux * tPersonal.ppnEffectiveLuxury +
      nonPersonalRawNiNonLux * npPpnFactorNonLux * tNonPersonal.ppnStatutoryRate +
      nonPersonalRawNiLux * tNonPersonal.ppnEffectiveLuxury) /
    usdRate;
  const pphUsdExact = (nonPersonalRawNiTotal * pphRateApplied) / usdRate;
  const totalTaxUsd = totalTaxIdr / usdRate;
  const totalTaxUsdExact = bmUsdExact + ppnUsdExact + pphUsdExact;

  // --- 4. EXCISE, IMEI, CASH & CHANNEL EVALUATION ---
  const excise = evaluateExcise(input.excise, rules);
  const cashIdr = Math.max(0, Number(input.cashIdrEquivalent) || 0);
  const cashMustDeclare = cashIdr >= rules.excise.cashDeclarationThresholdIdr;

  const hasHkt = hktUnitCount > 0;
  const hktExceedsQuota = hktUnitCount > rules.imei.maxUnitsPerArrival;

  const requiresRedChannel =
    totalTaxIdr > 0 ||
    nonPersonalTotalIdr > 0 ||
    excise.hasAnyExcess ||
    hasHkt ||
    cashMustDeclare;

  const isDutyFree = normalizedItems.length > 0 && totalTaxIdr === 0;

  return {
    passengerType: passengerRule.id,
    passengerRule,
    tripPurpose,
    hasNpwp,
    imeiTiming,
    usdRate,
    items: normalizedItems,
    totals: {
      totalFobIdr,
      totalFobUsd,
      exemptionLimitUsd,
      exemptionLimitIdr,
      exemptionAppliedIdr,
      exemptionAppliedUsd,
      taxableValueIdr,
      taxableValueUsd,
      bmIdr,
      bmRawIdr: personalBmRawIdr + nonPersonalBmRawIdr,
      bmUsdExact,
      nilaiImporIdr,
      ppnIdr,
      ppnRawIdr: personalPpnRawIdr + nonPersonalPpnRawIdr,
      ppnUsdExact,
      pphIdr,
      pphRateApplied: nonPersonalTotalIdr > 0 ? pphRateApplied : 0,
      pphUsdExact,
      totalTaxIdr,
      totalTaxUsd,
      totalTaxUsdExact,
    },
    breakdown: {
      personal: {
        eligibleFobIdr: personalEligibleTotalIdr,
        exemptionAppliedIdr,
        excessIdr: personalExcessTotalIdr,
        noExemptIdr: personalNoExemptNonLuxuryIdr + personalNoExemptLuxuryIdr,
        taxableIdr: personalTaxableTotalIdr,
        bmIdr: personalBmIdr,
        nilaiImporIdr: personalNilaiImporTotalIdr,
        ppnIdr: personalPpnIdr,
        pphIdr: 0,
      },
      nonPersonal: {
        fobIdr: nonPersonalTotalIdr,
        bmIdr: nonPersonalBmIdr,
        nilaiImporIdr: nonPersonalNilaiImporTotalIdr,
        ppnIdr: nonPersonalPpnIdr,
        pphDppIdr: nonPersonalPphDppIdr,
        pphRate: pphRateApplied,
        pphIdr: nonPersonalPphIdr,
      },
    },
    flags: {
      isEmpty: normalizedItems.length === 0 && !excise.hasAnyExcise && !cashMustDeclare,
      isDutyFree,
      hasHkt,
      hktUnitCount,
      hktExceedsQuota,
      hasLuxuryItem,
      hasNonPersonalItem: nonPersonalTotalIdr > 0,
      hasExciseCategoryItem,
      cashIdr,
      cashMustDeclare,
      requiresRedChannel,
      awardWithExciseWarning:
        passengerRule.id === 'award_winner' && (excise.hasAnyExcise || hasExciseCategoryItem),
    },
    excise,
  };
}
