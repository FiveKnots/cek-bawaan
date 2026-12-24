import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeText,
  formatHsCode,
  buildSearchIndex,
  searchHsCodes,
  findLartasForHsCode,
  logUnmatchedKeyword,
  getUnmatchedKeywords,
} from '../js/hs-search.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, '..', 'data');

const hsList = JSON.parse(fs.readFileSync(path.join(dataDir, 'hs-code.json'), 'utf8'));
const synonyms = JSON.parse(fs.readFileSync(path.join(dataDir, 'synonyms.json'), 'utf8'));
const lartasList = JSON.parse(fs.readFileSync(path.join(dataDir, 'lartas.json'), 'utf8'));
const index = buildSearchIndex(hsList, synonyms, lartasList);

describe('Data integrity (BTKI 2022, synonyms, curated lartas)', () => {
  it('stores BTKI 2022 HS codes as 8-digit strings with contextId and name', () => {
    assert.ok(hsList.length > 10000, 'Expected full BTKI 2022 dataset (>10,000 entries)');
    for (const item of hsList.slice(0, 200)) {
      assert.match(item.code, /^\d{8}$/);
      assert.equal(typeof item.name, 'string');
      assert.equal(typeof item.contextId, 'string');
    }
  });

  it('validates every curated Lartas entry has legal basis, source URL, and verification date', () => {
    assert.ok(lartasList.length >= 20);
    for (const entry of lartasList) {
      assert.ok(entry.hs_prefix && /^\d{2,8}$/.test(entry.hs_prefix), `Invalid hs_prefix: ${entry.hs_prefix}`);
      assert.ok(['dilarang', 'dibatasi'].includes(entry.status), `Invalid status: ${entry.status}`);
      assert.ok(entry.instansi && entry.instansi.length > 2);
      assert.ok(entry.syarat && entry.syarat.length > 10);
      assert.ok(entry.pengecualian_penumpang && entry.pengecualian_penumpang.length > 5);
      assert.ok(entry.dasar_hukum && entry.dasar_hukum.length > 5);
      assert.ok(entry.sumber_url && entry.sumber_url.startsWith('https://'));
      assert.match(entry.diverifikasi_pada, /^\d{4}-\d{2}-\d{2}$/);
    }
  });
});

describe('Normalization & formatting', () => {
  it('normalizes case and punctuation', () => {
    assert.equal(normalizeText('  Obat Sakit-Mata!! (Tetes) '), 'obat sakit mata tetes');
  });

  it('formats 8-digit HS code with dots', () => {
    assert.equal(formatHsCode('30049099'), '3004.90.99');
  });

  it('requires at least 3 characters after normalization', () => {
    const res = searchHsCodes('ab!', index);
    assert.equal(res.status, 'too_short');
    assert.equal(res.results.length, 0);
  });
});

describe('Search accuracy, typo tolerance, and performance (< 1s)', () => {
  it('PRD Criterion: "obat sakit mata" returns options under heading 30.04 (max 5)', () => {
    const t0 = performance.now();
    const res = searchHsCodes('obat sakit mata', index);
    const elapsedMs = performance.now() - t0;

    assert.equal(res.status, 'ok');
    assert.ok(res.results.length >= 1 && res.results.length <= 5);
    assert.ok(
      res.results.some((r) => r.entry.code.startsWith('3004')),
      `Expected heading 3004 in results, got: ${res.results.map((r) => r.entry.code).join(', ')}`
    );
    assert.ok(elapsedMs < 1000, `Search took too long: ${elapsedMs.toFixed(1)}ms`);
  });

  it('handles typos in everyday terms ("obta sakit mta", "prafum", "parasetmol")', () => {
    const r1 = searchHsCodes('obta sakit mta', index);
    assert.equal(r1.status, 'ok');
    assert.ok(r1.results.some((r) => r.entry.code.startsWith('3004')));

    const r2 = searchHsCodes('prafum', index);
    assert.equal(r2.status, 'ok');
    assert.ok(r2.results.some((r) => r.entry.code.startsWith('3303')));

    const r3 = searchHsCodes('parasetmol', index);
    assert.equal(r3.status, 'ok');
    assert.ok(r3.results.some((r) => r.entry.code.startsWith('3004')));
  });

  it('finds BTKI entries directly even without synonyms (e.g. "sepeda motor" or "kopi")', () => {
    const t0 = performance.now();
    const res = searchHsCodes('sepeda motor', index);
    const elapsedMs = performance.now() - t0;

    assert.equal(res.status, 'ok');
    assert.ok(res.results.length <= 5);
    assert.ok(res.results.some((r) => r.entry.code.startsWith('8711')));
    assert.ok(elapsedMs < 1000, `BTKI search took ${elapsedMs.toFixed(1)}ms`);
  });

  it('supports direct numeric HS code prefix search (e.g. "3004.90")', () => {
    const res = searchHsCodes('3004.90', index);
    assert.equal(res.status, 'ok');
    assert.ok(res.results.every((r) => r.entry.code.startsWith('300490')));
  });

  it('returns no_results for nonsense query', () => {
    const res = searchHsCodes('xyzqwertyzzzz', index);
    assert.equal(res.status, 'no_results');
    assert.equal(res.results.length, 0);
  });

  it('maps all 7 quick-search traveler terms directly to exact BTKI 2022 headings', () => {
    const expectations = [
      ['baju', /^(6109|6205|6206)/],
      ['celana', /^(6203|6204)/],
      ['abaya', /^(62044|61044)/],
      ['obat2an', /^3004/],
      ['parfum', /^33030000$/],
      ['coklat', /^1806/],
      ['permen', /^1704/],
    ];
    for (const [term, pattern] of expectations) {
      const res = searchHsCodes(term, index);
      assert.equal(res.status, 'ok', `Expected ok for "${term}"`);
      assert.ok(res.results.length >= 1 && res.results.length <= 5);
      assert.match(
        res.results[0].entry.code,
        pattern,
        `Top result for "${term}" was ${res.results[0].entry.code}, expected ${pattern}`
      );
    }
  });

  it('maps Simplified Chinese traveler terms directly to exact BTKI 2022 headings', () => {
    const expectations = [
      ['衣服', /^(6109|6205|6206)/],
      ['裤子', /^(6203|6204)/],
      ['长袍', /^(62044|61044)/],
      ['药品', /^3004/],
      ['眼药水', /^3004/],
      ['香水', /^33030000$/],
      ['巧克力', /^1806/],
      ['糖果', /^1704/],
      ['手机', /^85171300$/],
    ];
    for (const [term, pattern] of expectations) {
      const res = searchHsCodes(term, index);
      assert.equal(res.status, 'ok', `Expected ok for "${term}"`);
      assert.ok(res.results.length >= 1 && res.results.length <= 5);
      assert.match(
        res.results[0].entry.code,
        pattern,
        `Top result for "${term}" was ${res.results[0].entry.code}, expected ${pattern}`
      );
    }
  });

  it('maps English quick-search traveler terms directly to exact BTKI 2022 headings', () => {
    const expectations = [
      ['clothes', /^(6109|6205|6206)/],
      ['pants', /^(6203|6204)/],
      ['abaya', /^(62044|61044)/],
      ['medicine', /^3004/],
      ['perfume', /^33030000$/],
      ['chocolate', /^1806/],
      ['candy', /^1704/],
    ];
    for (const [term, pattern] of expectations) {
      const res = searchHsCodes(term, index);
      assert.equal(res.status, 'ok', `Expected ok for "${term}"`);
      assert.ok(res.results.length >= 1 && res.results.length <= 5);
      assert.match(
        res.results[0].entry.code,
        pattern,
        `Top result for "${term}" was ${res.results[0].entry.code}, expected ${pattern}`
      );
    }
  });
});

describe('Lartas lookup & staleness rules', () => {
  it('matches longest HS prefix first (30049095 psychotropic vs general 3004)', () => {
    const psycho = findLartasForHsCode('30049095', index.lartas, new Date('2026-12-24T00:00:00Z'));
    assert.equal(psycho.found, true);
    assert.equal(psycho.rule.hs_prefix, '30049095');
    assert.match(psycho.rule.syarat, /psikotropika/i);

    const generalMed = findLartasForHsCode('30049099', index.lartas, new Date('2026-12-24T00:00:00Z'));
    assert.equal(generalMed.found, true);
    assert.equal(generalMed.rule.hs_prefix, '3004');
  });

  it('PRD Criterion: items without Lartas data return unknown (NEVER safe/aman)', () => {
    const res = findLartasForHsCode('91021100', index.lartas, new Date('2026-12-24T00:00:00Z'));
    assert.equal(res.found, false);
    assert.equal(res.status, 'unknown');
    assert.equal(res.rule, null);
  });

  it('flags Lartas verification older than 30 days as stale', () => {
    const fresh = findLartasForHsCode('30049099', index.lartas, new Date('2027-01-10T00:00:00Z'));
    assert.equal(fresh.isStale, false);

    const stale = findLartasForHsCode('30049099', index.lartas, new Date('2027-02-01T00:00:00Z'));
    assert.equal(stale.isStale, true);
    assert.ok(stale.daysSinceVerified > 30);
  });
});

describe('Anonymous unmatched keyword logging', () => {
  it('logs and increments unmatched queries anonymously without PII', () => {
    const mem = new Map();
    const mockStorage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
    };

    logUnmatchedKeyword('  Keripik Buah Naga! ', mockStorage);
    logUnmatchedKeyword('keripik buah naga', mockStorage);
    const logs = getUnmatchedKeywords(mockStorage);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].term, 'keripik buah naga');
    assert.equal(logs[0].count, 2);
    assert.match(logs[0].lastSeen, /^\d{4}-\d{2}-\d{2}$/);
  });
});
