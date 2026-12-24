/**
 * Cek Bawaan — Runtime Configuration
 * Set `DEFAULT_SHEETS_ENDPOINT` to your deployed Google Apps Script Web App URL
 * to update tariffs, quotas, and weekly KMK tax exchange rates directly from Google Sheets.
 * Leave empty to use the verified bundled `data/rules.json`.
 */

export const CONFIG = {
  DEFAULT_SHEETS_ENDPOINT: '',
  BUNDLED_RULES_PATH: './data/rules.json',
  CACHE_STORAGE_KEY: 'cek_bawaan_rules_cache_v1',
  ENDPOINT_STORAGE_KEY: 'cek_bawaan_sheets_endpoint_v1',
  FETCH_TIMEOUT_MS: 3500,
};
