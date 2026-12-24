import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseRateNumber,
  parseIndonesianDate,
  parseKemenkeuKursHtml,
  applyKursUpdate,
} from '../scripts/update-kurs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rules = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'rules.json'), 'utf8')
);

function buildSampleHtml({
  kmk = 'KMK Nomor 62/MK/EF.2/2026',
  period = '30 Desember 2026 - 5 Januari 2027',
  usd = '18.510,00',
} = {}) {
  const rows = [
    ['1', 'Dolar Amerika Serikat (USD) USD Amerika Serikat', usd, '80,00 up'],
    ['2', 'Dolar Australia (AUD) AUD Australia', '11.950,25', '87,61 up'],
    ['3', 'Dolar Kanada (CAD) CAD Kanada', '12.820,10', '58,24 up'],
    ['4', 'Kroner Denmark (DKK) DKK Denmark', '2.650,00', '-10,00 down'],
    ['5', 'Dolar Hongkong (HKD) HKD Hongkong', '2.360,50', '8,23 up'],
    ['6', 'Ringgit Malaysia (MYR) MYR Malaysia', '4.425,00', '16,64 up'],
    ['7', 'Dolar Selandia Baru (NZD) NZD Selandia Baru', '9.900,15', '47,42 up'],
    ['8', 'Kroner Norwegia (NOK) NOK Norwegia', '1.855,40', '-3,98 down'],
    ['9', 'Poundsterling Inggris (GBP) GBP Inggris', '23.710,00', '117,42 up'],
    ['10', 'Dolar Singapura (SGD) SGD Singapura', '14.220,45', '56,84 up'],
    ['11', 'Kroner Swedia (SEK) SEK Swedia', '1.765,00', '-6,23 down'],
    ['12', 'Franc Swiss (CHF) CHF Swiss', '21.305,80', '94,79 up'],
    ['13', 'Yen Jepang (JPY) JPY Jepang', '11.450,00', '62,16 up'],
    ['14', 'Kyat Myanmar (MMK) MMK Myanmar', '8,80', '0,04 up'],
    ['15', 'Rupee India (INR) INR India', '201,15', '1,22 up'],
    ['16', 'Dinar Kuwait (KWD) KWD Kuwait', '59.010,00', '207,16 up'],
    ['17', 'Rupee Pakistan (PKR) PKR Pakistan', '66,80', '0,24 up'],
    ['18', 'Peso Philipina (PHP) PHP Philipina', '289,10', '1,71 up'],
    ['19', 'Riyal Saudi Arabia (SAR) SAR Saudi Arabia', '4.930,40', '19,14 up'],
    ['20', 'Rupee Sri Lanka (LKR) LKR Sri Lanka', '55,45', '0,18 up'],
    ['21', 'Baht Thailand (THB) THB Thailand', '543,20', '2,69 up'],
    ['22', 'Dolar Brunei Darussalam (BND) BND Brunei Darussalam', '14.218,90', '64,32 up'],
    ['23', 'Euro (EUR) EUR Euro', '19.850,75', '108,44 up'],
    ['24', 'Yuan Renminbi Tiongkok (CNY) CNY Renminbi Tiongkok', '2.760,30', '13,67 up'],
    ['25', 'Won Korea (KRW) KRW Korea', '13,82', '0,08 up'],
  ];

  return `
    <html><body>
      <h2>Kurs Pajak</h2>
      <p>${kmk}</p>
      <p>Tanggal berlaku: ${period}</p>
      <table>
        <thead><tr><th>No</th><th>Mata Uang</th><th>Nilai</th><th>Perubahan</th></tr></thead>
        <tbody>
          ${rows
            .map(
              ([no, name, val, chg]) =>
                `<tr><td>${no}</td><td>${name}</td><td>${val}</td><td>${chg}</td></tr>`
            )
            .join('\n')}
        </tbody>
      </table>
    </body></html>
  `;
}

describe('Kemenkeu Kurs Pajak parser', () => {
  it('parses Indonesian and standard decimal formats accurately', () => {
    assert.equal(parseRateNumber('18.430,00'), 18430);
    assert.equal(parseRateNumber('11.387,84'), 11387.84);
    assert.equal(parseRateNumber('13,74'), 13.74);
    assert.equal(parseRateNumber('58.802,84'), 58802.84);
    assert.equal(parseRateNumber('18,430.00'), 18430);
    assert.ok(Number.isNaN(parseRateNumber('invalid')));
  });

  it('parses Indonesian full and short month dates', () => {
    assert.equal(parseIndonesianDate('23 Desember 2026'), '2026-12-23');
    assert.equal(parseIndonesianDate('5 Januari 2027'), '2027-01-05');
    assert.equal(parseIndonesianDate('23 Des', '2026'), '2026-12-23');
    assert.equal(parseIndonesianDate('14 Agu 2026'), '2026-08-14');
  });

  it('extracts KMK, cross-year validity period, and all 25 currencies from HTML', () => {
    const parsed = parseKemenkeuKursHtml(buildSampleHtml());
    assert.equal(parsed.kmkNumber, 'KMK No. 62/MK/EF.2/2026');
    assert.equal(parsed.validFrom, '2026-12-30');
    assert.equal(parsed.validTo, '2027-01-05');
    assert.equal(parsed.currencyCount, 25);
    assert.equal(parsed.rates.USD, 18510);
    assert.equal(parsed.rates.JPY, 11450);
    assert.equal(parsed.rates.KRW, 13.82);
    assert.equal(parsed.rates.CNY, 2760.3);
  });

  it('handles shorthand start date across year boundary ("30 Des - 5 Jan 2027")', () => {
    const parsed = parseKemenkeuKursHtml(
      buildSampleHtml({ period: '30 Des - 5 Jan 2027' })
    );
    assert.equal(parsed.validFrom, '2026-12-30');
    assert.equal(parsed.validTo, '2027-01-05');
  });

  it('rejects out-of-range USD rate as a sanity guard', () => {
    assert.throws(
      () => parseKemenkeuKursHtml(buildSampleHtml({ usd: '100,00' })),
      /USD rate failed sanity check/
    );
  });
});

describe('applyKursUpdate safety & idempotency', () => {
  it('updates rates, metadata, and prepends trilingual changelog on new KMK', () => {
    const parsed = parseKemenkeuKursHtml(buildSampleHtml());
    const res = applyKursUpdate(rules, parsed, '2026-12-30');

    assert.equal(res.changed, true);
    assert.equal(res.rules.kurs.kmkNumber, 'KMK No. 62/MK/EF.2/2026');
    assert.equal(res.rules.kurs.validFrom, '2026-12-30');
    assert.equal(res.rules.kurs.validTo, '2027-01-05');
    assert.equal(res.rules.kurs.currencies.find((c) => c.code === 'USD').rateIdr, 18510);
    assert.equal(res.rules.kurs.currencies.find((c) => c.code === 'IDR').rateIdr, 1);
    assert.ok(res.rules.changelog[0].summaryId.includes('KMK No. 62/MK/EF.2/2026'));
    assert.ok(res.rules.changelog[0].summaryEn.includes('KMK No. 62/MK/EF.2/2026'));
    assert.ok(res.rules.changelog[0].summaryZh.includes('KMK No. 62/MK/EF.2/2026'));

    // Running again with the same parsed data must be idempotent
    const second = applyKursUpdate(res.rules, parsed, '2026-12-30');
    assert.equal(second.changed, false);
  });

  it('refuses to downgrade to an older KMK period', () => {
    const older = parseKemenkeuKursHtml(
      buildSampleHtml({
        kmk: 'KMK Nomor 60/MK/EF.2/2026',
        period: '16 Desember 2026 - 22 Desember 2026',
        usd: '18.397,00',
      })
    );
    const res = applyKursUpdate(rules, older, '2026-12-24');
    assert.equal(res.changed, false);
    assert.match(res.reason, /Skipped older period/);
  });
});
