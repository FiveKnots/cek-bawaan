/**
 * Cek Bawaan — Google Apps Script Web App Endpoint
 *
 * Cara pakai:
 * 1. Buat Google Sheet dengan 4 tab:
 *    - `Meta`      : kolom [key, value] -> dataVersion, updatedAt, kmkNumber, validFrom, validTo, sourceName, sourceUrl
 *    - `Kurs`      : kolom [code, symbol, unit, rateIdr, nameId, nameEn]
 *    - `Tarif`     : kolom [group, key, value] -> mis. (personal, bmRate, 0.10), (non_personal, pphRateWithNpwp, 0.05), (non_personal, pphRateWithoutNpwp, 0.10)
 *    - `Changelog` : kolom [date, version, summaryId, summaryEn]
 * 2. Extensions -> Apps Script -> tempel kode ini.
 * 3. Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone).
 * 4. Tempel URL Web App ke `js/config.js` (`DEFAULT_SHEETS_ENDPOINT`) atau langsung di tab "Aturan & Kurs" pada aplikasi.
 */

const CACHE_KEY = 'CEK_BAWAAN_RULES_JSON_V1';
const CACHE_TTL_SECONDS = 600; // 10 menit

function doGet() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CACHE_KEY);
  if (cached) {
    return ContentService.createTextOutput(cached).setMimeType(
      ContentService.MimeType.JSON
    );
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const meta = readKeyValueSheet_(ss.getSheetByName('Meta'));
  const currencies = readTableSheet_(ss.getSheetByName('Kurs')).map((row) => ({
    code: String(row.code || '').trim().toUpperCase(),
    symbol: String(row.symbol || ''),
    unit: Number(row.unit) || 1,
    rateIdr: Number(row.rateIdr) || 0,
    nameId: String(row.nameId || ''),
    nameEn: String(row.nameEn || ''),
  })).filter((c) => c.code && c.rateIdr > 0);

  // Pastikan IDR selalu tersedia
  if (!currencies.some((c) => c.code === 'IDR')) {
    currencies.push({
      code: 'IDR',
      symbol: 'Rp',
      unit: 1,
      rateIdr: 1,
      nameId: 'Rupiah Indonesia',
      nameEn: 'Indonesian Rupiah',
    });
  }

  const tariffRows = readTableSheet_(ss.getSheetByName('Tarif'));
  const tariffs = { personal: {}, non_personal: {} };
  tariffRows.forEach((row) => {
    const group = String(row.group || '').trim();
    const key = String(row.key || '').trim();
    if (!group || !key || !tariffs[group]) return;
    const raw = row.value;
    tariffs[group][key] =
      raw === 'true' || raw === true
        ? true
        : raw === 'false' || raw === false
        ? false
        : Number(raw);
  });

  const changelog = readTableSheet_(ss.getSheetByName('Changelog'))
    .filter((row) => row.date && row.version)
    .map((row) => ({
      date: formatDateValue_(row.date),
      version: String(row.version),
      summaryId: String(row.summaryId || ''),
      summaryEn: String(row.summaryEn || ''),
    }));

  const payload = {
    schemaVersion: '1.0',
    dataVersion: String(meta.dataVersion || formatDateValue_(new Date())),
    updatedAt: formatDateValue_(meta.updatedAt || new Date()),
    kurs: {
      kmkNumber: String(meta.kmkNumber || ''),
      validFrom: formatDateValue_(meta.validFrom || ''),
      validTo: formatDateValue_(meta.validTo || ''),
      sourceName: String(meta.sourceName || 'DJSEF Kementerian Keuangan'),
      sourceUrl: String(meta.sourceUrl || 'https://fiskal.kemenkeu.go.id/peraturan/kmk-kurs-pajak'),
      currencies: currencies,
    },
    tariffs: tariffs,
    changelog: changelog,
  };

  const json = JSON.stringify(payload);
  cache.put(CACHE_KEY, json, CACHE_TTL_SECONDS);

  return ContentService.createTextOutput(json).setMimeType(
    ContentService.MimeType.JSON
  );
}

function readKeyValueSheet_(sheet) {
  if (!sheet) return {};
  const values = sheet.getDataRange().getValues();
  const obj = {};
  for (let i = 1; i < values.length; i++) {
    const k = String(values[i][0] || '').trim();
    if (k) obj[k] = values[i][1];
  }
  return obj;
}

function readTableSheet_(sheet) {
  if (!sheet) return [];
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map((h) => String(h || '').trim());
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const obj = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const v = values[i][idx];
      if (v !== '' && v !== null && v !== undefined) hasValue = true;
      obj[h] = v;
    });
    if (hasValue) rows.push(obj);
  }
  return rows;
}

function formatDateValue_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, 'Asia/Jakarta', 'yyyy-MM-dd');
  }
  return String(val || '').trim();
}
