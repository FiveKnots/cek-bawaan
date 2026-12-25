import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  calculateDuties,
  convertToIdr,
  evaluateExcise,
  roundUpToThousand,
  roundDownToThousand,
  roundDownToRupiah,
} from '../js/calculator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rules = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'rules.json'), 'utf8')
);

describe('Rounding helpers (CEISA 4.0)', () => {
  it('rounds BM up to nearest IDR 1,000', () => {
    assert.equal(roundUpToThousand(0), 0);
    assert.equal(roundUpToThousand(368600), 369000);
    assert.equal(roundUpToThousand(100000), 100000);
    assert.equal(roundUpToThousand(100000.01), 101000);
  });

  it('rounds PPh DPP down to nearest IDR 1,000', () => {
    assert.equal(roundDownToThousand(218049602), 218049000);
    assert.equal(roundDownToThousand(999), 0);
  });

  it('rounds PPN down to whole Rupiah', () => {
    assert.equal(roundDownToRupiah(446006.99), 446006);
  });
});

const fixedRules = structuredClone(rules);
fixedRules.kurs.currencies = fixedRules.kurs.currencies.map((c) => {
  if (c.code === 'USD') return { ...c, rateIdr: 18430 };
  if (c.code === 'JPY') return { ...c, unit: 100, rateIdr: 11387.84 };
  if (c.code === 'CNY') return { ...c, unit: 1, rateIdr: 2746.63 };
  return c;
});

describe('Currency conversion & live rules.json kurs integrity', () => {
  it('contains valid positive live exchange rates in rules.json', () => {
    const usd = rules.kurs.currencies.find((c) => c.code === 'USD');
    const jpy = rules.kurs.currencies.find((c) => c.code === 'JPY');
    assert.ok(usd && usd.rateIdr > 5000 && usd.rateIdr < 50000);
    assert.ok(jpy && jpy.unit === 100 && jpy.rateIdr > 2000);
    assert.match(rules.kurs.validFrom, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(rules.kurs.validTo, /^\d{4}-\d{2}-\d{2}$/);
  });

  it('converts USD at 18,430 per 1 USD (fixed benchmark)', () => {
    assert.equal(convertToIdr(100, 'USD', fixedRules.kurs.currencies), 1843000);
  });

  it('converts JPY per 100 units (11,387.84 per 100 JPY benchmark)', () => {
    const idr = convertToIdr(10000, 'JPY', fixedRules.kurs.currencies);
    assert.ok(Math.abs(idr - 1138784) < 0.01);
  });
});

describe('Personal goods calculations (PMK 203/2017 jo. PMK 34/2025)', () => {
  it('matches PRD benchmark: General personal USD 700 -> exact USD 44.20', () => {
    const res = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'personal',
        items: [{ id: '1', name: 'Shopping', category: 'general', price: 700, currency: 'USD', qty: 1 }],
      },
      fixedRules
    );

    // Exact USD check (PRD example: excess $200, BM $20, PPN $24.20, total $44.20)
    assert.ok(Math.abs(res.totals.taxableValueUsd - 200) < 0.001);
    assert.ok(Math.abs(res.totals.bmUsdExact - 20) < 0.001);
    assert.ok(Math.abs(res.totals.ppnUsdExact - 24.2) < 0.001);
    assert.ok(Math.abs(res.totals.totalTaxUsdExact - 44.2) < 0.001);
    assert.equal(res.totals.pphIdr, 0);

    // IDR check with KMK 61/MK/EF.2/2026 fixture (USD = 18,430) & CEISA Rp 1.000 ceil rounding
    // Taxable = 200 * 18,430 = 3,686,000
    // BM raw = 368,600 -> rounded up to 1,000 = 369,000
    // Nilai Impor = 3,686,000 + 369,000 = 4,055,000
    // PPN raw = 4,055,000 * 11/12 * 12% = 446,050 -> rounded up to 1,000 = 447,000
    // Total = 369,000 + 447,000 = 816,000
    assert.equal(res.totals.taxableValueIdr, 3686000);
    assert.equal(res.totals.bmIdr, 369000);
    assert.equal(res.totals.nilaiImporIdr, 4055000);
    assert.equal(res.totals.ppnIdr, 447000);
    assert.equal(res.totals.totalTaxIdr, 816000);
    assert.equal(res.flags.requiresRedChannel, true);
  });

  it('matches real DJBC CEISA printout: Hand Strapping Machine CNY 1,430 (BM 10%, PPN 11%, PPh 10%)', () => {
    const res = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'non_personal',
        hasNpwp: false,
        items: [{ id: '1', name: 'HAND STRAPPING MACHINE', category: 'general', price: 1430, currency: 'CNY', qty: 1 }],
      },
      fixedRules
    );

    // CIF = CNY 1,430 * 2,746.63 = IDR 3,927,680.90
    // BM  = ceil(392,768.09 / 1000) * 1000 = 393,000
    // NI  = 3,927,680.90 + 393,000 = 4,320,680.90
    // PPN = ceil(4,320,680.90 * 11% / 1000) * 1000 = ceil(475,274.899) = 476,000
    // PPh = ceil(4,320,680.90 * 10% / 1000) * 1000 = ceil(432,068.09) = 433,000
    // Total = 393,000 + 476,000 + 433,000 = 1,302,000
    assert.ok(Math.abs(res.totals.totalFobIdr - 3927680.9) < 0.01);
    assert.equal(res.totals.bmIdr, 393000);
    assert.equal(res.totals.ppnIdr, 476000);
    assert.equal(res.totals.pphIdr, 433000);
    assert.equal(res.totals.totalTaxIdr, 1302000);
  });

  it('is duty-free for general personal goods <= USD 500', () => {
    const res = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'personal',
        items: [{ id: '1', category: 'general', price: 500, currency: 'USD', qty: 1 }],
      },
      rules
    );
    assert.equal(res.totals.totalTaxIdr, 0);
    assert.equal(res.flags.isDutyFree, true);
    assert.equal(res.flags.requiresRedChannel, false);
  });

  it('fully exempts Regular Hajj personal goods regardless of value', () => {
    const res = calculateDuties(
      {
        passengerType: 'hajj_regular',
        tripPurpose: 'personal',
        items: [{ id: '1', category: 'general', price: 5000, currency: 'USD', qty: 1 }],
      },
      rules
    );
    assert.equal(res.totals.totalTaxIdr, 0);
    assert.equal(res.totals.exemptionLimitUsd, null);
    assert.equal(res.flags.isDutyFree, true);
  });

  it('applies USD 2,500 exemption for Special Hajj pilgrims', () => {
    const res = calculateDuties(
      {
        passengerType: 'hajj_special',
        tripPurpose: 'personal',
        items: [{ id: '1', category: 'general', price: 3000, currency: 'USD', qty: 1 }],
      },
      rules
    );
    // Excess = USD 500 -> BM exact $50, PPN exact $60.50 -> Total exact $110.50
    assert.ok(Math.abs(res.totals.taxableValueUsd - 500) < 0.001);
    assert.ok(Math.abs(res.totals.totalTaxUsdExact - 110.5) < 0.001);
    assert.equal(res.totals.pphIdr, 0);
  });

  it('fully exempts WNI international competition awards', () => {
    const res = calculateDuties(
      {
        passengerType: 'award_winner',
        tripPurpose: 'personal',
        items: [{ id: '1', category: 'general', price: 4000, currency: 'USD', qty: 1 }],
      },
      rules
    );
    assert.equal(res.totals.totalTaxIdr, 0);
    assert.equal(res.flags.isDutyFree, true);
  });

  it('applies full 12% VAT on luxury PPnBM personal items above exemption', () => {
    const res = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'personal',
        items: [{ id: '1', category: 'luxury', price: 1500, currency: 'USD', qty: 1 }],
      },
      rules
    );
    // Excess = USD 1000, BM = $100, Nilai Impor = $1100, PPN 12% = $132 -> total exact $232
    assert.ok(Math.abs(res.totals.bmUsdExact - 100) < 0.001);
    assert.ok(Math.abs(res.totals.ppnUsdExact - 132) < 0.001);
    assert.ok(Math.abs(res.totals.totalTaxUsdExact - 232) < 0.001);
  });
});

describe('Non-personal / Jastip goods (PMK 34/2025 & UU PPh Ps. 22 ayat 3)', () => {
  it('charges flat 10% BM, 11% eff. PPN, and 5% PPh with NPWP (no exemption)', () => {
    const res = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'non_personal',
        hasNpwp: true,
        items: [{ id: '1', category: 'general', price: 400, currency: 'USD', qty: 1 }],
      },
      rules
    );
    // Even though USD 400 <= USD 500, non-personal gets ZERO exemption!
    assert.equal(res.totals.exemptionAppliedIdr, 0);
    // Exact USD: FOB 400, BM 40, NI 440, PPN 48.40, PPh(5%) 22.00 -> Total 110.40
    assert.ok(Math.abs(res.totals.bmUsdExact - 40) < 0.001);
    assert.ok(Math.abs(res.totals.ppnUsdExact - 48.4) < 0.001);
    assert.ok(Math.abs(res.totals.pphUsdExact - 22) < 0.001);
    assert.ok(Math.abs(res.totals.totalTaxUsdExact - 110.4) < 0.001);
    assert.equal(res.totals.pphRateApplied, 0.05);
  });

  it('charges 10% PPh (2x rate) for non-personal goods without NPWP', () => {
    const res = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'non_personal',
        hasNpwp: false,
        items: [{ id: '1', category: 'general', price: 400, currency: 'USD', qty: 1 }],
      },
      rules
    );
    // Exact USD: FOB 400, BM 40, NI 440, PPN 48.40, PPh(10%) 44.00 -> Total 132.40
    assert.equal(res.totals.pphRateApplied, 0.10);
    assert.ok(Math.abs(res.totals.pphUsdExact - 44) < 0.001);
    assert.ok(Math.abs(res.totals.totalTaxUsdExact - 132.4) < 0.001);
  });
});

describe('IMEI / HKT rules (PER-13/BC/2021 jo. PER-7/BC/2023)', () => {
  it('forfeits USD 500 exemption when HKT is registered after leaving airport (<= 60 days)', () => {
    const atAirport = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'personal',
        imeiTiming: 'arrival',
        items: [{ id: '1', category: 'hkt', price: 1000, currency: 'USD', qty: 1 }],
      },
      rules
    );
    const postArrival = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'personal',
        imeiTiming: 'post_arrival',
        items: [{ id: '1', category: 'hkt', price: 1000, currency: 'USD', qty: 1 }],
      },
      rules
    );
    assert.ok(Math.abs(atAirport.totals.taxableValueUsd - 500) < 0.001);
    assert.ok(Math.abs(postArrival.totals.taxableValueUsd - 1000) < 0.001);
    assert.equal(postArrival.totals.exemptionAppliedIdr, 0);
    assert.equal(atAirport.flags.hasHkt, true);
    assert.equal(atAirport.flags.requiresRedChannel, true);
  });

  it('flags when HKT quantity exceeds 2 units per arrival', () => {
    const res = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'personal',
        items: [{ id: '1', category: 'hkt', price: 300, currency: 'USD', qty: 3 }],
      },
      rules
    );
    assert.equal(res.flags.hktUnitCount, 3);
    assert.equal(res.flags.hktExceedsQuota, true);
  });
});

describe('Excise / BKC proportional rules (PMK 82/2024)', () => {
  it('allows exactly 1L alcohol and 100% proportional tobacco mix', () => {
    const ex = evaluateExcise(
      {
        alcoholLiters: 1,
        cigarette: 100, // 50%
        vape_liquid_open: 15, // 50% -> total 100%
      },
      rules
    );
    assert.equal(ex.alcoholExceeds, false);
    assert.equal(ex.tobaccoQuotaPercent, 100);
    assert.equal(ex.tobaccoExceeds, false);
    assert.equal(ex.hasAnyExcess, false);
  });

  it('flags excess when proportional tobacco exceeds 100% or alcohol > 1L', () => {
    const ex = evaluateExcise(
      {
        alcoholLiters: 1.5,
        cigarette: 100, // 50%
        cigar: 15, // 60% -> total 110%
      },
      rules
    );
    assert.equal(ex.alcoholExceeds, true);
    assert.equal(ex.alcoholExcess, 0.5);
    assert.equal(ex.tobaccoQuotaPercent, 110);
    assert.equal(ex.tobaccoExceeds, true);
    assert.equal(ex.hasAnyExcess, true);
  });
});

describe('Cash declaration >= IDR 100M', () => {
  it('triggers red channel and cash alert at IDR 100,000,000', () => {
    const res = calculateDuties(
      {
        passengerType: 'general',
        tripPurpose: 'personal',
        items: [],
        cashIdrEquivalent: 100000000,
      },
      rules
    );
    assert.equal(res.flags.cashMustDeclare, true);
    assert.equal(res.flags.requiresRedChannel, true);
    assert.equal(res.totals.totalTaxIdr, 0);
  });
});
