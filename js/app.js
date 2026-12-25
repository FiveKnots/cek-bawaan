/**
 * Cek Bawaan — Main Interactive Application Controller
 */

import { calculateDuties } from './calculator.js?v=20261225-1';
import { COPY } from './i18n.js?v=20261225-1';
import {
  loadRulesData,
  saveEndpoint,
  clearCachedRules,
} from './data-loader.js?v=20261224-7';
import {
  formatIdr,
  formatUsd,
  buildShareUrl,
  buildTextSummary,
  decodeStateFromQuery,
  downloadSummaryImage,
} from './share.js?v=20261224-6';
import {
  MIN_QUERY_LENGTH,
  UNMATCHED_LOG_KEY,
  hasCjkChars,
  buildSearchIndex,
  searchHsCodes,
  findLartasForHsCode,
  logUnmatchedKeyword,
  getUnmatchedKeywords,
} from './hs-search.js?v=20261224-6';

const QUICK_HS_SAMPLES = {
  id: ['baju', 'celana', 'abaya', 'obat2an', 'parfum', 'coklat', 'permen'],
  en: ['clothes', 'pants', 'abaya', 'medicine', 'perfume', 'chocolate', 'candy'],
  zh: ['衣服', '裤子', '长袍', '药品', '香水', '巧克力', '糖果'],
};

const state = {
  lang: 'id',
  activeTab: 'calculator',
  rules: null,
  dataSource: 'bundled',
  sheetsEndpoint: '',
  passengerType: 'general',
  tripPurpose: 'personal',
  hasNpwp: true,
  imeiTiming: 'arrival',
  selectedCategory: 'general',
  items: [],
  excise: {},
  cashIdrEquivalent: 0,
  lartasQuery: '',
  lartasFilter: 'all',
  hsStatus: 'idle', // 'idle' | 'loading' | 'ready' | 'error'
  hsIndex: null,
  hsCandidates: [],
  hsSelected: null,
  hsRejectedNone: false,
  hsLastElapsedMs: 0,
  hsLastLoggedQuery: '',
  lastCalculation: null,
};

const $ = (id) => document.getElementById(id);

function getCopy() {
  return COPY[state.lang] || COPY.id;
}

function pickLocale(obj, base) {
  if (!obj) return '';
  if (state.lang === 'zh') return obj[`${base}Zh`] || obj[`${base}En`] || obj[`${base}Id`] || '';
  if (state.lang === 'en') return obj[`${base}En`] || obj[`${base}Id`] || '';
  return obj[`${base}Id`] || '';
}

function showToast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-visible');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('is-visible'), 2400);
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ==========================================================================
   Rendering: Static Copy & Tabs
   ========================================================================== */

function applyStaticCopy() {
  const c = getCopy();
  const isZh = state.lang === 'zh';
  const isEn = state.lang === 'en';
  document.documentElement.lang = isZh ? 'zh-CN' : state.lang;
  document.title = isZh
    ? 'Cek Bawaan — 印尼入境随身行李税费估算'
    : isEn
    ? 'Cek Bawaan — Indonesian Customs Baggage Duty Estimator'
    : 'Cek Bawaan — Estimasi Pungutan Barang Bawaan Luar Negeri';
  $('brand-sub').textContent = isZh
    ? '估算 · PMK 34/2025'
    : isEn
    ? 'ESTIMATE · PMK 34/2025'
    : 'ESTIMASI · PMK 34/2025';
  $('alcohol-max-badge').textContent = isZh
    ? '限 1 升 · 21+'
    : isEn
    ? 'max 1 L · 21+'
    : 'maks 1 L · 21+';
  $('hero-heading').textContent = c.tagline;
  $('independent-note').textContent = c.independentNote;
  $('estimate-stamp').textContent = c.estimateBadge;

  // Localize quick-search chips for HS Code finder
  const quickSamples = QUICK_HS_SAMPLES[state.lang] || QUICK_HS_SAMPLES.id;
  document.querySelectorAll('#hs-quick-examples [data-hs-sample]').forEach((btn, idx) => {
    const label = quickSamples[idx];
    if (label) {
      btn.dataset.hsSample = label;
      btn.textContent = label;
    }
  });

  // Nav tabs
  document.querySelector('[data-i18n="tabs.calculator"]').textContent = c.tabs.calculator;
  document.querySelector('[data-i18n="tabs.lartas"]').textContent = c.tabs.lartas;
  document.querySelector('[data-i18n="tabs.rules"]').textContent = c.tabs.rules;

  // Steps
  $('step1-title').textContent = c.steps.step1Title;
  $('step1-sub').textContent = c.steps.step1Sub;
  $('step2-title').textContent = c.steps.step2Title;
  $('step2-sub').textContent = c.steps.step2Sub;
  $('step3-title').textContent = c.steps.step3Title;
  $('step3-sub').textContent = c.steps.step3Sub;

  // Purpose & NPWP
  $('purpose-label').textContent = c.purpose.label;
  $('purpose-personal-title').textContent = c.purpose.personal;
  $('purpose-personal-hint').textContent = c.purpose.personalHint;
  $('purpose-nonpersonal-title').textContent = c.purpose.nonPersonal;
  $('purpose-nonpersonal-hint').textContent = c.purpose.nonPersonalHint;
  $('npwp-label').textContent = c.purpose.npwpLabel;
  $('npwp-yes').textContent = c.purpose.hasNpwp;
  $('npwp-no').textContent = c.purpose.noNpwp;

  // Item form
  $('preset-general').textContent = c.itemForm.presetGeneral;
  $('preset-hkt').textContent = c.itemForm.presetHkt;
  $('preset-luxury').textContent = c.itemForm.presetLuxury;
  $('preset-excise').textContent = c.itemForm.presetExcise;
  $('item-name').placeholder = c.itemForm.namePlaceholder;
  $('item-price').placeholder = c.itemForm.pricePlaceholder;
  $('item-nonpersonal-label').textContent = c.itemForm.markNonPersonal;
  $('item-luxury-label').textContent = c.itemForm.markLuxury;
  $('add-item-btn').textContent = c.itemForm.addBtn;
  $('empty-items-text').textContent = c.itemForm.emptyItems;
  $('load-example-btn').textContent = c.itemForm.tryExampleBtn;
  $('clear-items-btn').textContent = c.itemForm.clearAllBtn;

  // IMEI timing
  $('imei-control-title').textContent = c.imeiControl.title;
  $('imei-arrival').textContent = c.imeiControl.arrival;
  $('imei-post').textContent = c.imeiControl.postArrival;

  // Excise & Cash
  $('alcohol-label').textContent = c.exciseSection.alcoholLabel;
  $('alcohol-hint').textContent = c.exciseSection.alcoholHint;
  $('tobacco-title').textContent = c.exciseSection.tobaccoTitle;
  $('tobacco-hint').textContent = c.exciseSection.tobaccoHint;
  $('quota-meter-label').textContent = c.exciseSection.quotaUsed;
  $('cash-label').textContent = c.exciseSection.cashLabel;
  $('cash-hint').textContent = c.exciseSection.cashHint;

  // Result & Actions
  $('result-total-label').textContent = c.result.totalLabel;
  $('dock-label').textContent = c.result.totalLabel;
  $('dock-jump-btn').textContent = c.result.stickyBtn;
  $('result-empty-title').textContent = c.result.emptyTitle;
  $('result-empty-desc').textContent = c.result.emptyDesc;
  $('bmt-footnote').textContent = c.result.bmtNote;

  $('share-title').textContent = c.actions.shareTitle;
  $('btn-copy-link').textContent = c.actions.copyLink;
  $('btn-download-img').textContent = c.actions.downloadImg;
  $('btn-copy-text').textContent = c.actions.copyText;

  $('declare-title').textContent = c.actions.declareTitle;
  $('declare-desc').textContent = c.actions.declareDesc;
  $('btn-all-indonesia').textContent = c.actions.declareBtn;
  $('declare-land-note').textContent = c.actions.declareLandNote;
  $('ecd-link').textContent = c.actions.ecdLinkLabel;

  $('disclaimer-title').textContent = c.disclaimer.title;
  $('disclaimer-text').textContent = c.disclaimer.text;
  $('jump-to-rules').textContent = `${c.disclaimer.viewHistoryBtn} →`;

  // Lartas & HS Code Finder
  $('lartas-title').textContent = c.lartas.title;
  $('lartas-subtitle').textContent = c.lartas.subtitle;
  $('lartas-search').placeholder = c.lartas.searchPlaceholder;
  $('hs-quick-label').textContent = c.lartas.trySuggestions;
  $('hs-min-hint').textContent = c.lartas.minCharHint;
  $('hs-loading-text').textContent = c.lartas.loadingText;
  $('hs-error-text').textContent = c.lartas.errorText;
  $('hs-retry-btn').textContent = c.lartas.retryBtn;
  $('hs-options-title').textContent = c.lartas.optionsTitle;
  $('hs-none-match-btn').textContent = c.lartas.noneMatchBtn;
  $('hs-no-match-title').textContent = c.lartas.noMatchTitle;
  $('hs-no-match-text').textContent = c.lartas.noMatch;
  $('hs-logged-note').textContent = c.lartas.noneMatchLogged;
  $('insw-link').textContent = c.lartas.inswBtn;
  $('lartas-guide-title').textContent = c.lartas.guideTitle;
  $('lartas-guide-sub').textContent = c.lartas.guideSub;
  $('unmatched-title').textContent = c.lartas.unmatchedTitle;
  $('unmatched-desc').textContent = c.lartas.unmatchedDesc;
  $('unmatched-copy-btn').textContent = c.lartas.unmatchedCopyBtn;
  $('unmatched-clear-btn').textContent = c.lartas.unmatchedClearBtn;

  // Rules tab
  $('rules-compare-title').textContent = c.rulesTab.compareTitle;
  $('rules-subtitle').textContent = c.rulesTab.subtitle;
  $('col-comp').textContent = c.rulesTab.colComponent;
  $('col-pers').textContent = c.rulesTab.colPersonal;
  $('col-nonpers').textContent = c.rulesTab.colNonPersonal;
  $('excise-table-title').textContent = c.rulesTab.exciseTableTitle;
  $('excise-table-note').textContent = c.rulesTab.exciseNote;
  $('kurs-table-title').textContent = c.rulesTab.kursTitle;
  $('kurs-col-code').textContent = c.rulesTab.kursColCode;
  $('kurs-col-unit').textContent = c.rulesTab.kursColUnit;
  $('kurs-col-rate').textContent = c.rulesTab.kursColRate;
  $('legal-list-title').textContent = c.rulesTab.legalTitle;
  $('changelog-title').textContent = c.rulesTab.changelogTitle;
  $('sheets-title').textContent = c.rulesTab.sheetsTitle;
  $('sheets-desc').textContent = c.rulesTab.sheetsDesc;
  $('sheets-endpoint-input').placeholder = c.rulesTab.sheetsEndpointPlaceholder;
  $('sheets-save-btn').textContent = c.rulesTab.sheetsSaveBtn;
  $('sheets-reset-btn').textContent = c.rulesTab.sheetsResetBtn;

  // Footer
  $('footer-hotline').textContent = c.footer.hotline;
  $('footer-privacy').textContent = c.footer.privacy;
}

/* ==========================================================================
   Rendering: Dynamic Controls
   ========================================================================== */

function renderPassengerProfiles() {
  const wrap = $('passenger-profiles');
  wrap.innerHTML = state.rules.passengerTypes
    .map((p) => {
      const pressed = state.passengerType === p.id;
      const badge = p.fullExemption
        ? state.lang === 'zh'
          ? '全额免税'
          : state.lang === 'en'
          ? 'Full Exempt'
          : 'Bebas Penuh'
        : `FOB $${p.exemptionUsd.toLocaleString('en-US')}`;
      return `
        <button type="button" class="choice-card" data-passenger="${escapeHtml(p.id)}" aria-pressed="${pressed}">
          <div class="choice-card-head">
            <span class="choice-title">${escapeHtml(pickLocale(p, 'label'))}</span>
            <span class="choice-tag">${escapeHtml(badge)}</span>
          </div>
          <span class="choice-desc">${escapeHtml(pickLocale(p, 'desc'))}</span>
        </button>
      `;
    })
    .join('');

  wrap.querySelectorAll('[data-passenger]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.passengerType = btn.dataset.passenger;
      renderPassengerProfiles();
      recalculateAndRender();
    });
  });
}

function renderCurrencyOptions() {
  const select = $('item-currency');
  const current = select.value || 'USD';
  select.innerHTML = state.rules.kurs.currencies
    .map((c) => `<option value="${escapeHtml(c.code)}">${escapeHtml(c.code)}</option>`)
    .join('');
  select.value = state.rules.kurs.currencies.some((c) => c.code === current) ? current : 'USD';
}

function renderTobaccoInputs() {
  const wrap = $('tobacco-fields');
  const maxPrefix = state.lang === 'zh' ? '限' : state.lang === 'en' ? 'max' : 'maks';
  wrap.innerHTML = state.rules.excise.tobacco
    .map((t) => {
      const val = state.excise[t.id] || '';
      const unit = pickLocale(t, 'unit');
      const label = pickLocale(t, 'label');
      const maxStr = `${maxPrefix} ${t.max} ${unit}`;
      return `
        <div class="excise-field">
          <label for="excise-${escapeHtml(t.id)}">
            <span>${escapeHtml(label)}</span>
            <span class="excise-max">${escapeHtml(maxStr)}</span>
          </label>
          <input type="number" id="excise-${escapeHtml(t.id)}" data-tobacco="${escapeHtml(t.id)}" class="input input-mono" min="0" step="any" inputmode="decimal" value="${escapeHtml(val)}" placeholder="0">
        </div>
      `;
    })
    .join('');

  wrap.querySelectorAll('[data-tobacco]').forEach((input) => {
    input.addEventListener('input', () => {
      const key = input.dataset.tobacco;
      const num = Math.max(0, Number(input.value) || 0);
      if (num > 0) state.excise[key] = num;
      else delete state.excise[key];
      recalculateAndRender();
    });
  });
}

function syncPurposeControls() {
  const isNonPersonal = state.tripPurpose === 'non_personal';
  $('purpose-personal').setAttribute('aria-pressed', String(!isNonPersonal));
  $('purpose-nonpersonal').setAttribute('aria-pressed', String(isNonPersonal));

  // Show per-item non-personal checkbox only when trip default is personal
  $('item-nonpersonal-wrap').hidden = isNonPersonal;
  if (isNonPersonal) $('item-nonpersonal').checked = false;

  // Show NPWP selector whenever global non-personal OR any item is non-personal
  const anyNonPersonal = isNonPersonal || state.items.some((it) => it.isNonPersonal);
  $('npwp-box').hidden = !anyNonPersonal;
  $('npwp-yes').setAttribute('aria-pressed', String(state.hasNpwp));
  $('npwp-no').setAttribute('aria-pressed', String(!state.hasNpwp));
}

function syncCategoryPresets() {
  document.querySelectorAll('#category-presets [data-cat]').forEach((btn) => {
    btn.dataset.active = String(btn.dataset.cat === state.selectedCategory);
  });
  $('item-luxury').checked = state.selectedCategory === 'luxury';
}

function renderItemsList(calc) {
  const c = getCopy();
  const listEl = $('items-list');
  const emptyBox = $('empty-items-box');
  const headerEl = $('items-header');

  if (state.items.length === 0) {
    listEl.innerHTML = '';
    emptyBox.hidden = false;
    headerEl.hidden = true;
    return;
  }

  emptyBox.hidden = true;
  headerEl.hidden = false;
  $('items-count').textContent =
    state.lang === 'zh'
      ? `${state.items.length} 项物品`
      : state.lang === 'en'
      ? `${state.items.length} item line(s)`
      : `${state.items.length} baris barang`;

  const catDefaultName = {
    general: c.itemForm.presetGeneral,
    hkt: c.itemForm.presetHkt,
    luxury: c.itemForm.presetLuxury,
    excise: c.itemForm.presetExcise,
  };

  const numLocale = state.lang === 'zh' ? 'zh-CN' : state.lang === 'en' ? 'en-US' : 'id-ID';

  listEl.innerHTML = calc.items
    .map((item) => {
      const displayName = item.name.trim() || catDefaultName[item.category] || c.itemForm.presetGeneral;
      const badges = [];
      if (item.category === 'hkt') {
        badges.push(`<span class="badge badge-teal">${escapeHtml(c.itemForm.badgeHkt)}</span>`);
      }
      if (item.isNonPersonal) {
        badges.push(`<span class="badge badge-warn">${escapeHtml(c.itemForm.badgeNonPersonal)}</span>`);
      }
      if (item.isLuxury) {
        badges.push(`<span class="badge badge-danger">${escapeHtml(c.itemForm.badgeLuxury)}</span>`);
      }
      if (item.category === 'excise') {
        badges.push(`<span class="badge badge-neutral">${escapeHtml(c.itemForm.badgeExcise)}</span>`);
      }

      const unitPriceFormatted = Number(item.unitPrice).toLocaleString(
        numLocale,
        { maximumFractionDigits: 2 }
      );

      return `
        <li class="item-row">
          <div class="item-main">
            <div class="item-name">${escapeHtml(displayName)}</div>
            <div class="item-sub mono">${escapeHtml(item.qty)} × ${escapeHtml(item.currency)} ${escapeHtml(unitPriceFormatted)}</div>
            ${badges.length ? `<div class="item-badges">${badges.join('')}</div>` : ''}
          </div>
          <div class="item-price-col">
            <div>
              <div class="item-idr mono">${escapeHtml(formatIdr(item.lineIdr))}</div>
              <div class="item-usd mono">${escapeHtml(formatUsd(item.lineUsd))}</div>
            </div>
            <button type="button" class="icon-btn" data-remove="${escapeHtml(item.id)}" aria-label="${escapeHtml(c.itemForm.removeAria)}">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
        </li>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.remove;
      state.items = state.items.filter((it) => it.id !== id);
      syncPurposeControls();
      recalculateAndRender();
    });
  });
}

/* ==========================================================================
   Rendering: Result Receipt & Alerts
   ========================================================================== */

function recalculateAndRender() {
  const c = getCopy();
  const calc = calculateDuties(
    {
      passengerType: state.passengerType,
      tripPurpose: state.tripPurpose,
      hasNpwp: state.hasNpwp,
      imeiTiming: state.imeiTiming,
      items: state.items,
      excise: state.excise,
      cashIdrEquivalent: state.cashIdrEquivalent,
    },
    state.rules
  );
  state.lastCalculation = calc;

  syncPurposeControls();
  renderItemsList(calc);

  // Header kurs chip
  $('header-kurs-chip').textContent = `${state.rules.kurs.kmkNumber} · USD = ${formatIdr(calc.usdRate)}`;

  // IMEI timing control visibility
  const showImeiTiming = calc.flags.hasHkt && state.tripPurpose === 'personal';
  $('imei-strip').hidden = !showImeiTiming;
  $('imei-arrival').setAttribute('aria-pressed', String(state.imeiTiming === 'arrival'));
  $('imei-post').setAttribute('aria-pressed', String(state.imeiTiming === 'post_arrival'));

  // Tobacco proportional quota meter
  const meter = $('tobacco-quota-meter');
  if (calc.excise.tobaccoItems.length > 0) {
    meter.hidden = false;
    $('quota-meter-pct').textContent = `${calc.excise.tobaccoQuotaPercent}%`;
    const fill = $('quota-bar-fill');
    fill.style.width = `${Math.min(100, calc.excise.tobaccoQuotaPercent)}%`;
    fill.classList.toggle('is-over', calc.excise.tobaccoExceeds);
  } else {
    meter.hidden = true;
  }

  // Hero Total & Mobile Dock
  const totalIdrStr = formatIdr(calc.totals.totalTaxIdr);
  const totalEl = $('result-total-idr');
  totalEl.textContent = totalIdrStr;
  totalEl.classList.toggle('is-free', calc.flags.isDutyFree);
  $('result-total-usd').textContent = `${c.result.equivalentUsd} ${formatUsd(calc.totals.totalTaxUsd)}`;
  $('dock-total').textContent = totalIdrStr;

  // Channel indicator
  const channelBanner = $('channel-banner');
  if (calc.flags.isEmpty) {
    channelBanner.hidden = true;
  } else {
    channelBanner.hidden = false;
    channelBanner.className = `channel-banner ${calc.flags.requiresRedChannel ? 'channel-red' : 'channel-green'}`;
    $('channel-title').textContent = calc.flags.requiresRedChannel
      ? c.result.channelRed
      : c.result.channelGreen;
    $('channel-hint').textContent = calc.flags.requiresRedChannel
      ? c.result.channelRedHint
      : c.result.channelGreenHint;
  }

  // Empty vs Breakdown
  const hasItems = calc.items.length > 0;
  $('result-empty-state').hidden = hasItems || calc.excise.hasAnyExcise || calc.flags.cashMustDeclare;
  $('result-breakdown-wrap').hidden = !hasItems;
  $('share-section').hidden = !hasItems;

  if (hasItems) {
    const exemptionVal =
      calc.totals.exemptionLimitUsd === null && state.tripPurpose === 'personal' && calc.breakdown.personal.noExemptIdr === 0
        ? c.result.exemptionFull
        : `- ${formatIdr(calc.totals.exemptionAppliedIdr)}`;

    const ppnNote = calc.flags.hasLuxuryItem ? c.result.ppnNoteLux : c.result.ppnNoteNonLux;
    const pphNote =
      calc.totals.pphIdr > 0
        ? c.result.pphRate(Math.round(calc.totals.pphRateApplied * 100))
        : c.result.pphExempt;

    const rowsHtml = [
      `
      <div class="breakdown-row">
        <span class="breakdown-label">${escapeHtml(c.result.fobTotal)} <span class="breakdown-note mono">${escapeHtml(formatUsd(calc.totals.totalFobUsd))}</span></span>
        <span class="breakdown-val">${escapeHtml(formatIdr(calc.totals.totalFobIdr))}</span>
      </div>`,
      `
      <div class="breakdown-row">
        <span class="breakdown-label">${escapeHtml(c.result.exemption)}</span>
        <span class="breakdown-val is-minus">${escapeHtml(exemptionVal)}</span>
      </div>`,
      `
      <div class="breakdown-row is-subtotal">
        <span class="breakdown-label">${escapeHtml(c.result.taxableValue)} <span class="breakdown-note mono">${escapeHtml(formatUsd(calc.totals.taxableValueUsd))}</span></span>
        <span class="breakdown-val">${escapeHtml(formatIdr(calc.totals.taxableValueIdr))}</span>
      </div>`,
      `
      <div class="breakdown-row">
        <span class="breakdown-label">${escapeHtml(c.result.bm)} <span class="breakdown-note">${escapeHtml(c.result.bmRoundNote)}</span></span>
        <span class="breakdown-val">${escapeHtml(formatIdr(calc.totals.bmIdr))}</span>
      </div>`,
      `
      <div class="breakdown-row">
        <span class="breakdown-label">${escapeHtml(c.result.nilaiImpor)}</span>
        <span class="breakdown-val">${escapeHtml(formatIdr(calc.totals.nilaiImporIdr))}</span>
      </div>`,
      `
      <div class="breakdown-row">
        <span class="breakdown-label">${escapeHtml(c.result.ppn)} <span class="breakdown-note">${escapeHtml(ppnNote)}</span></span>
        <span class="breakdown-val">${escapeHtml(formatIdr(calc.totals.ppnIdr))}</span>
      </div>`,
      `
      <div class="breakdown-row">
        <span class="breakdown-label">${escapeHtml(c.result.pph)} <span class="breakdown-note">${escapeHtml(pphNote)}</span></span>
        <span class="breakdown-val">${escapeHtml(formatIdr(calc.totals.pphIdr))}</span>
      </div>`,
      `
      <div class="breakdown-row is-subtotal is-highlight">
        <span class="breakdown-label">${escapeHtml(c.result.totalLabel)}</span>
        <span class="breakdown-val">${escapeHtml(totalIdrStr)}</span>
      </div>`,
    ];

    $('breakdown-list').innerHTML = rowsHtml.join('');
  }

  renderAlerts(calc);
  renderDisclaimerMeta();
}

function renderAlerts(calc) {
  const c = getCopy();
  const alerts = [];

  if (calc.flags.isDutyFree && !calc.excise.hasAnyExcess && !calc.flags.hasNonPersonalItem) {
    alerts.push({
      type: 'success',
      title: c.result.dutyFreeTitle,
      lines: [c.result.dutyFreeDesc],
    });
  }

  // Excise Alerts (P0)
  if (calc.excise.hasAnyExcess) {
    const detailLines = [c.alerts.exciseOverBody];
    if (calc.excise.alcoholExceeds) {
      detailLines.push(
        state.lang === 'zh'
          ? `酒类饮品（MMEA）：已输入 ${calc.excise.alcoholLiters} 升（免税上限 1 升，超出 ${calc.excise.alcoholExcess} 升将予销毁）。`
          : state.lang === 'en'
          ? `Alcohol: ${calc.excise.alcoholLiters} L entered (limit 1 L, excess ${calc.excise.alcoholExcess} L destroyed).`
          : `Alkohol (MMEA): ${calc.excise.alcoholLiters} L diinput (batas 1 L, kelebihan ${calc.excise.alcoholExcess} L dimusnahkan).`
      );
    }
    if (calc.excise.tobaccoExceeds) {
      detailLines.push(
        state.lang === 'zh'
          ? `烟草/电子烟按比例合并限额：${calc.excise.tobaccoQuotaPercent}%（上限 100%）。`
          : state.lang === 'en'
          ? `Tobacco/vape proportional quota: ${calc.excise.tobaccoQuotaPercent}% (limit 100%).`
          : `Kuota proporsional tembakau/vape: ${calc.excise.tobaccoQuotaPercent}% (batas maks 100%).`
      );
    }
    alerts.push({ type: 'danger', title: c.alerts.exciseOverTitle, lines: detailLines });
  } else if (calc.excise.hasAnyExcise || calc.flags.hasExciseCategoryItem) {
    alerts.push({
      type: 'info',
      title: c.alerts.exciseOkTitle,
      lines: [c.alerts.exciseOkBody],
    });
  }

  // IMEI Reminder (P0)
  if (calc.flags.hasHkt) {
    const imeiLines = [c.alerts.imeiBody];
    if (calc.flags.hktExceedsQuota) imeiLines.push(c.alerts.imeiOverQuota);
    if (state.tripPurpose === 'personal') {
      imeiLines.push(
        state.imeiTiming === 'post_arrival' ? c.alerts.imeiPostArrivalNote : c.alerts.imeiAirportTip
      );
    }
    alerts.push({
      type: calc.flags.hktExceedsQuota ? 'danger' : 'warn',
      title: c.alerts.imeiTitle,
      lines: imeiLines,
    });
  }

  // Non-personal / Jastip warning (P0)
  if (calc.flags.hasNonPersonalItem) {
    alerts.push({
      type: 'warn',
      title: c.alerts.jastipTitle,
      lines: [c.alerts.jastipBody],
    });
  }

  // Cash >= 100M
  if (calc.flags.cashMustDeclare) {
    alerts.push({
      type: 'warn',
      title: c.alerts.cashTitle,
      lines: [c.alerts.cashBody],
    });
  }

  // Regular Hajj verbal declaration note
  if (calc.passengerRule.verbalDeclarationEligible) {
    alerts.push({
      type: 'info',
      title: c.alerts.verbalTitle,
      lines: [c.alerts.verbalBody],
    });
  }

  // Award winner conditions
  if (state.passengerType === 'award_winner') {
    const lines = [c.alerts.awardBody];
    if (calc.flags.awardWithExciseWarning) lines.push(c.alerts.awardExciseWarn);
    alerts.push({
      type: calc.flags.awardWithExciseWarning ? 'warn' : 'info',
      title: c.alerts.awardTitle,
      lines,
    });
  }

  $('alerts-stack').innerHTML = alerts
    .map(
      (a) => `
      <div class="alert alert-${a.type}">
        <div class="alert-title">${escapeHtml(a.title)}</div>
        ${a.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}
      </div>
    `
    )
    .join('');
}

function renderDisclaimerMeta() {
  const c = getCopy();
  const sourceLabel =
    state.dataSource === 'live'
      ? c.disclaimer.sourceLive
      : state.dataSource === 'cache'
      ? c.disclaimer.sourceCache
      : c.disclaimer.sourceBundled;

  $('disclaimer-meta').innerHTML = `
    <span>${escapeHtml(c.disclaimer.kursUsed)} ${escapeHtml(state.rules.kurs.kmkNumber)} (${escapeHtml(state.rules.kurs.validFrom)} – ${escapeHtml(state.rules.kurs.validTo)})</span>
    <span>${escapeHtml(c.disclaimer.updatedLabel)} ${escapeHtml(state.rules.updatedAt)}</span>
    <span>${escapeHtml(sourceLabel)}</span>
  `;
}

/* ==========================================================================
   Rendering: Cari HS Code & Cek Lartas Tab
   ========================================================================== */

async function ensureHsDataLoaded(forceRetry = false) {
  if (state.hsStatus === 'ready' && state.hsIndex && !forceRetry) return;
  if (state.hsStatus === 'loading') return;

  state.hsStatus = 'loading';
  renderHsSearchArea();

  try {
    const [hsRes, synRes, lartasRes] = await Promise.all([
      fetch('./data/hs-code.json?v=20261224-6'),
      fetch('./data/synonyms.json?v=20261224-6'),
      fetch('./data/lartas.json?v=20261224-6'),
    ]);
    if (!hsRes.ok || !synRes.ok || !lartasRes.ok) {
      throw new Error('HTTP error loading HS/Lartas dataset');
    }
    const [hsList, synonyms, lartasList] = await Promise.all([
      hsRes.json(),
      synRes.json(),
      lartasRes.json(),
    ]);
    state.hsIndex = buildSearchIndex(hsList, synonyms, lartasList);
    state.hsStatus = 'ready';
    runHsSearch(false);
  } catch (err) {
    console.error('[Cek Bawaan] HS/Lartas data load failed:', err);
    state.hsStatus = 'error';
    renderHsSearchArea();
  }
}

let unmatchedLogTimer = null;

function runHsSearch(scheduleUnmatchedLog = true) {
  state.hsSelected = null;
  state.hsRejectedNone = false;
  clearTimeout(unmatchedLogTimer);

  if (state.hsStatus !== 'ready' || !state.hsIndex) {
    renderHsSearchArea();
    return;
  }

  const rawQuery = state.lartasQuery;
  const t0 = performance.now();
  const res = searchHsCodes(rawQuery, state.hsIndex);
  state.hsLastElapsedMs = Math.max(1, Math.round(performance.now() - t0));

  if (res.status === 'ok') {
    state.hsCandidates = res.results;
  } else {
    state.hsCandidates = [];
    if (
      res.status === 'no_results' &&
      scheduleUnmatchedLog &&
      res.normQuery &&
      res.normQuery !== state.hsLastLoggedQuery
    ) {
      const queryToLog = res.normQuery;
      unmatchedLogTimer = setTimeout(() => {
        if (state.lartasQuery && state.hsCandidates.length === 0) {
          logUnmatchedKeyword(queryToLog);
          state.hsLastLoggedQuery = queryToLog;
          renderUnmatchedLog();
        }
      }, 650);
    }
  }

  renderHsSearchArea();
}

function renderHsSearchArea() {
  const c = getCopy();
  const loadingBox = $('hs-loading-box');
  const errorBox = $('hs-error-box');
  const optionsWrap = $('hs-options-wrap');
  const detailCard = $('hs-detail-card');
  const noResults = $('hs-no-results');
  const minHint = $('hs-min-hint');

  loadingBox.hidden = true;
  errorBox.hidden = true;
  optionsWrap.hidden = true;
  detailCard.hidden = true;
  noResults.hidden = true;

  const trimmed = state.lartasQuery.trim();
  const minLen = hasCjkChars(trimmed) ? 2 : MIN_QUERY_LENGTH;
  minHint.hidden = trimmed.length >= minLen;

  if (state.hsStatus === 'loading') {
    loadingBox.hidden = false;
    return;
  }
  if (state.hsStatus === 'error') {
    errorBox.hidden = false;
    return;
  }
  if (state.hsStatus !== 'ready') {
    return;
  }

  if (trimmed.length < minLen) {
    return;
  }

  // Detail view when user selected an option
  if (state.hsSelected) {
    renderHsDetail(state.hsSelected);
    detailCard.hidden = false;
    return;
  }

  // Fallback when no results OR user clicked "Tidak ada yang sesuai"
  if (state.hsRejectedNone || state.hsCandidates.length === 0) {
    noResults.hidden = false;
    return;
  }

  // Render max 5 options for user choice
  optionsWrap.hidden = false;
  $('hs-search-timing').textContent = `${state.hsLastElapsedMs} ms`;
  const listEl = $('hs-options-list');
  listEl.innerHTML = state.hsCandidates
    .map((item, idx) => {
      const titleLine = item.everydayName
        ? `<span class="hs-option-everyday">${escapeHtml(item.everydayName)}</span>`
        : `<span class="hs-option-everyday">${escapeHtml(item.entry.name.replace(/^[\s\-–—]+/, '') || item.entry.formattedCode)}</span>`;
      return `
        <button type="button" class="hs-option-btn" role="listitem" data-hs-idx="${idx}">
          <div class="hs-option-top">
            ${titleLine}
            <span class="hs-code-pill">HS ${escapeHtml(item.entry.formattedCode)}</span>
          </div>
          <span class="hs-option-desc">${escapeHtml(item.entry.readableDesc)}</span>
        </button>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-hs-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.hsIdx);
      const chosen = state.hsCandidates[idx];
      if (!chosen) return;
      state.hsSelected = chosen;
      renderHsSearchArea();
    });
  });
}

function renderHsDetail(selected) {
  const c = getCopy();
  const entry = selected.entry;
  const lartasResult = findLartasForHsCode(entry.code, state.hsIndex.lartas);
  const statusPillLabel = c.lartas.statusLabels[lartasResult.status] || lartasResult.status;

  let lartasBlockHtml = '';

  if (lartasResult.found && lartasResult.rule) {
    const r = lartasResult.rule;
    const staleHtml = lartasResult.isStale
      ? `<div class="alert alert-warn" style="margin:0;">${escapeHtml(c.lartas.staleWarning(lartasResult.daysSinceVerified))}</div>`
      : '';

    lartasBlockHtml = `
      <div class="hs-lartas-block is-${escapeHtml(r.status)}">
        <div class="hs-lartas-head">
          <strong>${escapeHtml(c.lartas.lartasStatusLabel)}</strong>
          <span class="status-pill status-${escapeHtml(r.status)}">${escapeHtml(statusPillLabel)}</span>
        </div>
        ${staleHtml}
        <dl class="hs-meta-grid">
          <div class="hs-meta-item">
            <dt>${escapeHtml(c.lartas.agencyLabel)}</dt>
            <dd>${escapeHtml(r.instansi)}</dd>
          </div>
          <div class="hs-meta-item">
            <dt>${escapeHtml(c.lartas.requirementLabel)}</dt>
            <dd>${escapeHtml(r.syarat)}</dd>
          </div>
          <div class="hs-meta-item">
            <dt>${escapeHtml(c.lartas.passengerExemptionLabel)}</dt>
            <dd>${escapeHtml(r.pengecualian_penumpang)}</dd>
          </div>
          <div class="hs-meta-item">
            <dt>${escapeHtml(c.lartas.legalBasisLabel)}</dt>
            <dd>${escapeHtml(r.dasar_hukum)}</dd>
          </div>
          <div class="hs-meta-item">
            <dt>${escapeHtml(c.lartas.sourceLabel)} &amp; ${escapeHtml(c.lartas.verifiedDateLabel)}</dt>
            <dd>
              <a href="${escapeHtml(r.sumber_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.lartas.openSourceLabel)} ↗</a>
              · <span class="mono">${escapeHtml(r.diverifikasi_pada)}</span>
            </dd>
          </div>
        </dl>
      </div>
    `;
  } else {
    // STRICT PRD RULE: Never mark items without Lartas data as safe/aman/bebas lartas!
    lartasBlockHtml = `
      <div class="hs-lartas-block is-unknown">
        <div class="hs-lartas-head">
          <strong>${escapeHtml(c.lartas.unknownTitle)}</strong>
          <span class="status-pill status-unknown">${escapeHtml(c.lartas.statusLabels.unknown)}</span>
        </div>
        <p class="hs-detail-desc" style="font-size:13.5px;color:var(--ink-secondary);">${escapeHtml(c.lartas.unknownDesc)}</p>
      </div>
    `;
  }

  const copyIconSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
  const checkIconSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;

  const card = $('hs-detail-card');
  card.innerHTML = `
    <div class="hs-detail-header">
      <div class="hs-detail-top-row">
        <span class="hs-prelim-badge">${escapeHtml(c.lartas.prelimBadge)}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="hs-back-btn">${escapeHtml(c.lartas.backToOptions)}</button>
      </div>
      <div class="hs-detail-code-row">
        <div class="hs-detail-code-group">
          <span class="hs-detail-code">${escapeHtml(entry.formattedCode)}</span>
          <button type="button" class="btn-copy-hs" id="hs-copy-btn" aria-label="${escapeHtml(c.lartas.copyHsBtn)} ${escapeHtml(entry.code)}">
            ${copyIconSvg}
            <span>${escapeHtml(c.lartas.copyHsBtn)}</span>
          </button>
        </div>
        <span class="hs-detail-raw">${escapeHtml(c.lartas.hsCodeLabel)}: ${escapeHtml(entry.code)}</span>
      </div>
      ${selected.everydayName ? `<div style="font-size:13.5px;font-weight:700;color:var(--accent-ink);">${escapeHtml(selected.everydayName)}</div>` : ''}
      <div>
        <div class="hs-meta-item">
          <dt>${escapeHtml(c.lartas.officialDescLabel)}</dt>
          <dd class="hs-detail-desc">${escapeHtml(entry.contextId || entry.name)}</dd>
        </div>
        <p class="field-hint">${escapeHtml(c.lartas.btkiNote)}</p>
      </div>
    </div>

    ${lartasBlockHtml}

    <div class="hs-detail-actions">
      <a class="btn btn-dark" id="hs-open-insw-btn" href="https://www.insw.go.id/intr" target="_blank" rel="noopener noreferrer">
        ${escapeHtml(c.lartas.inswBtn)}
      </a>
    </div>
    <p class="field-hint" style="margin-top:-6px;">${escapeHtml(c.lartas.inswAutoCopyHint)}</p>
  `;

  const copyHsCode = async () => {
    const rawCode = entry.code;
    try {
      await navigator.clipboard.writeText(rawCode);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = rawCode;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    }
  };

  const copyBtn = $('hs-copy-btn');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const ok = await copyHsCode();
      if (ok) {
        copyBtn.classList.add('is-copied');
        copyBtn.innerHTML = `${checkIconSvg}<span>${escapeHtml(c.lartas.hsCopiedBtn)}</span>`;
        showToast(c.lartas.hsCopiedToast(entry.code));
        setTimeout(() => {
          if (copyBtn.isConnected) {
            copyBtn.classList.remove('is-copied');
            copyBtn.innerHTML = `${copyIconSvg}<span>${escapeHtml(c.lartas.copyHsBtn)}</span>`;
          }
        }, 2000);
      } else {
        window.prompt(c.lartas.copyHsBtn, entry.code);
      }
    });
  }

  const openInswBtn = $('hs-open-insw-btn');
  if (openInswBtn) {
    openInswBtn.addEventListener('click', () => {
      copyHsCode().then((ok) => {
        if (ok) showToast(c.lartas.hsCopiedToast(entry.code));
      });
    });
  }

  const backBtn = $('hs-back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      state.hsSelected = null;
      renderHsSearchArea();
    });
  }
}

function renderLartasFilters() {
  const c = getCopy();
  const filters = [
    ['all', c.lartas.filterAll],
    ['prohibited', c.lartas.filterProhibited],
    ['restricted', c.lartas.filterRestricted],
    ['declare', c.lartas.filterDeclare],
    ['allowed_note', c.lartas.filterAllowed],
  ];

  const wrap = $('lartas-filters');
  wrap.innerHTML = filters
    .map(
      ([val, label]) => `
      <button type="button" class="filter-chip" data-filter="${val}" aria-pressed="${state.lartasFilter === val}">
        ${escapeHtml(label)}
      </button>
    `
    )
    .join('');

  wrap.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lartasFilter = btn.dataset.filter;
      renderLartasFilters();
      renderLartasResults();
    });
  });
}

function renderLartasResults() {
  const c = getCopy();

  const matches = state.rules.lartas.filter((item) => {
    if (state.lartasFilter !== 'all' && item.status !== state.lartasFilter) {
      return false;
    }
    return true;
  });

  const grid = $('lartas-results');
  grid.innerHTML = matches
    .map((item) => {
      const name = pickLocale(item, 'name');
      const summary = pickLocale(item, 'summary');
      const action = pickLocale(item, 'action');
      const statusText = c.lartas.statusLabels[item.status] || item.status;

      return `
        <article class="lartas-card">
          <div class="lartas-head">
            <h3 class="lartas-name">${escapeHtml(name)}</h3>
            <span class="status-pill status-${escapeHtml(item.status)}">${escapeHtml(statusText)}</span>
          </div>
          <p class="lartas-summary">${escapeHtml(summary)}</p>
          <p class="lartas-action"><strong>${escapeHtml(c.lartas.actionLabel)}</strong> ${escapeHtml(action)}</p>
          <div class="lartas-agency">${escapeHtml(c.lartas.agencyLabel)}: ${escapeHtml(item.agency)}</div>
        </article>
      `;
    })
    .join('');
}

function renderUnmatchedLog() {
  const c = getCopy();
  const container = $('unmatched-container');
  const actions = $('unmatched-actions');
  if (!container || !actions) return;

  const logs = getUnmatchedKeywords();
  if (logs.length === 0) {
    container.innerHTML = `<p class="field-hint" style="margin:0;">${escapeHtml(c.lartas.unmatchedEmpty)}</p>`;
    actions.hidden = true;
    return;
  }

  actions.hidden = false;
  container.innerHTML = `
    <div class="unmatched-list">
      ${logs
        .map(
          (item) =>
            `<span class="unmatched-chip">${escapeHtml(item.term)} ×${escapeHtml(item.count)}</span>`
        )
        .join('')}
    </div>
  `;
}

/* ==========================================================================
   Rendering: Rules, Kurs & Changelog Tab
   ========================================================================== */

function renderRulesTab() {
  const c = getCopy();
  const agePrefix = state.lang === 'zh' ? '年龄 ≥' : state.lang === 'en' ? 'Age ≥' : 'Usia ≥';
  const propLabel = state.lang === 'zh' ? '按比例合并' : state.lang === 'en' ? 'proportional' : 'proporsional';

  // Comparison table
  $('compare-tbody').innerHTML = c.rulesTab.rows
    .map(
      ([comp, pers, nonPers]) => `
      <tr>
        <td><strong>${escapeHtml(comp)}</strong></td>
        <td>${escapeHtml(pers)}</td>
        <td>${escapeHtml(nonPers)}</td>
      </tr>
    `
    )
    .join('');

  // Excise quota table
  const exRows = [
    [
      pickLocale(state.rules.excise.alcohol, 'label'),
      `${state.rules.excise.alcohol.max} ${pickLocale(state.rules.excise.alcohol, 'unit')}`,
      `${agePrefix} ${state.rules.excise.alcohol.minAge}`,
    ],
    ...state.rules.excise.tobacco.map((t) => [
      pickLocale(t, 'label'),
      `${t.max} ${pickLocale(t, 'unit')}`,
      `${agePrefix} ${state.rules.excise.tobaccoMinAge} (${propLabel})`,
    ]),
  ];

  $('excise-tbody').innerHTML = exRows
    .map(
      ([name, max, note]) => `
      <tr>
        <td><strong>${escapeHtml(name)}</strong></td>
        <td class="mono">${escapeHtml(max)}</td>
        <td>${escapeHtml(note)}</td>
      </tr>
    `
    )
    .join('');

  // Kurs table
  $('kurs-table-meta').textContent = `${state.rules.kurs.kmkNumber} · ${state.rules.kurs.validFrom} – ${state.rules.kurs.validTo} · ${state.rules.kurs.sourceName}`;
  $('kurs-tbody').innerHTML = state.rules.kurs.currencies
    .filter((cur) => cur.code !== 'IDR')
    .map(
      (cur) => `
      <tr>
        <td><strong class="mono">${escapeHtml(cur.code)}</strong> · ${escapeHtml(pickLocale(cur, 'name'))}</td>
        <td class="num mono">${escapeHtml(cur.unit)}</td>
        <td class="num mono">Rp ${cur.rateIdr.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>
    `
    )
    .join('');

  // Legal basis
  $('legal-list').innerHTML = state.rules.legalBasis
    .map(
      (l) => `
      <li class="legal-item">
        <div class="legal-code">
          <a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.code)}</a>
          <span class="mono" style="font-size:11.5px;color:var(--ink-muted);margin-left:6px;">(${escapeHtml(l.effectiveDate)})</span>
        </div>
        <p class="legal-desc">${escapeHtml(pickLocale(l, 'title'))}</p>
      </li>
    `
    )
    .join('');

  // Changelog
  $('changelog-list').innerHTML = state.rules.changelog
    .map(
      (entry) => `
      <li class="changelog-item">
        <div class="legal-code mono">${escapeHtml(entry.date)} · v${escapeHtml(entry.version)}</div>
        <p class="legal-desc">${escapeHtml(pickLocale(entry, 'summary'))}</p>
      </li>
    `
    )
    .join('');

  // Sheets endpoint input
  $('sheets-endpoint-input').value = state.sheetsEndpoint || '';
  $('sheets-status-note').textContent =
    state.dataSource === 'live'
      ? c.disclaimer.sourceLive
      : state.dataSource === 'cache'
      ? c.disclaimer.sourceCache
      : c.disclaimer.sourceBundled;
}

/* ==========================================================================
   Navigation & Event Wiring
   ========================================================================== */

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.setAttribute('aria-selected', String(btn.dataset.tab === tabName));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.hidden = panel.id !== `panel-${tabName}`;
  });
  $('mobile-dock').style.display = tabName === 'calculator' ? '' : 'none';

  if (tabName === 'lartas') {
    ensureHsDataLoaded();
  } else if (tabName === 'rules') {
    renderUnmatchedLog();
  }
}

function wireEvents() {
  // Language switch
  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.lang = btn.dataset.lang;
      document.querySelectorAll('.lang-btn').forEach((b) => {
        b.setAttribute('aria-pressed', String(b.dataset.lang === state.lang));
      });
      renderAll();
    });
  });

  // Tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  $('jump-to-rules').addEventListener('click', () => {
    switchTab('rules');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Purpose buttons
  $('purpose-personal').addEventListener('click', () => {
    state.tripPurpose = 'personal';
    recalculateAndRender();
  });
  $('purpose-nonpersonal').addEventListener('click', () => {
    state.tripPurpose = 'non_personal';
    recalculateAndRender();
  });

  // NPWP toggle
  $('npwp-yes').addEventListener('click', () => {
    state.hasNpwp = true;
    recalculateAndRender();
  });
  $('npwp-no').addEventListener('click', () => {
    state.hasNpwp = false;
    recalculateAndRender();
  });

  // Category presets
  document.querySelectorAll('#category-presets [data-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedCategory = btn.dataset.cat;
      syncCategoryPresets();
      $('item-price').focus();
    });
  });

  // Add item form
  $('add-item-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const price = Number($('item-price').value);
    const qty = Math.max(1, Math.floor(Number($('item-qty').value) || 1));
    if (!Number.isFinite(price) || price <= 0) {
      $('item-price').focus();
      showToast(
        state.lang === 'zh'
          ? '请输入有效的物品价格'
          : state.lang === 'en'
          ? 'Enter a valid item price'
          : 'Masukkan harga barang yang valid'
      );
      return;
    }

    const newItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: $('item-name').value.trim(),
      category: state.selectedCategory,
      price,
      currency: $('item-currency').value || 'USD',
      qty,
      isNonPersonal: state.tripPurpose === 'personal' && $('item-nonpersonal').checked,
      isLuxury: state.selectedCategory === 'luxury' || $('item-luxury').checked,
    };
    state.items.push(newItem);

    // Reset form inputs while keeping selected currency convenient
    $('item-name').value = '';
    $('item-price').value = '';
    $('item-qty').value = '1';
    $('item-nonpersonal').checked = false;
    $('item-luxury').checked = state.selectedCategory === 'luxury';

    // Open excise panel automatically if user adds an excise-category item
    if (newItem.category === 'excise') {
      $('excise-details').open = true;
    }

    recalculateAndRender();
  });

  // Sample & Clear
  $('load-example-btn').addEventListener('click', () => {
    state.passengerType = 'general';
    state.tripPurpose = 'personal';
    state.items = [
      {
        id: 'sample-1',
        name:
          state.lang === 'zh'
            ? '境外购物（示例）'
            : state.lang === 'en'
            ? 'Overseas Shopping (Sample)'
            : 'Belanjaan Luar Negeri (Contoh)',
        category: 'general',
        price: 700,
        currency: 'USD',
        qty: 1,
        isNonPersonal: false,
        isLuxury: false,
      },
    ];
    renderPassengerProfiles();
    recalculateAndRender();
  });

  $('clear-items-btn').addEventListener('click', () => {
    state.items = [];
    state.excise = {};
    state.cashIdrEquivalent = 0;
    $('excise-alcohol').value = '';
    $('cash-idr').value = '';
    renderTobaccoInputs();
    recalculateAndRender();
  });

  // IMEI timing buttons
  $('imei-arrival').addEventListener('click', () => {
    state.imeiTiming = 'arrival';
    recalculateAndRender();
  });
  $('imei-post').addEventListener('click', () => {
    state.imeiTiming = 'post_arrival';
    recalculateAndRender();
  });

  // Alcohol & Cash inputs
  $('excise-alcohol').addEventListener('input', (e) => {
    const val = Math.max(0, Number(e.target.value) || 0);
    if (val > 0) state.excise.alcoholLiters = val;
    else delete state.excise.alcoholLiters;
    recalculateAndRender();
  });

  $('cash-idr').addEventListener('input', (e) => {
    state.cashIdrEquivalent = Math.max(0, Number(e.target.value) || 0);
    recalculateAndRender();
  });

  // Share actions
  $('btn-copy-link').addEventListener('click', async () => {
    const url = buildShareUrl(state);
    try {
      await navigator.clipboard.writeText(url);
      showToast(getCopy().actions.linkCopied);
    } catch {
      window.prompt(getCopy().actions.copyLink, url);
    }
  });

  $('btn-copy-text').addEventListener('click', async () => {
    if (!state.lastCalculation) return;
    const text = buildTextSummary(state.lastCalculation, state.rules, state.lang, getCopy());
    try {
      await navigator.clipboard.writeText(text);
      showToast(getCopy().actions.textCopied);
    } catch {
      window.prompt(getCopy().actions.copyText, text);
    }
  });

  $('btn-download-img').addEventListener('click', () => {
    if (!state.lastCalculation) return;
    downloadSummaryImage(state.lastCalculation, state.rules, state.lang, getCopy());
  });

  // Mobile sticky dock scroll
  $('dock-jump-btn').addEventListener('click', () => {
    $('result-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // HS Code & Cek Lartas search
  $('lartas-search').addEventListener('input', (e) => {
    state.lartasQuery = e.target.value;
    if (state.hsStatus === 'idle') {
      ensureHsDataLoaded();
    } else {
      runHsSearch(true);
    }
  });

  // Quick example chips
  document.querySelectorAll('[data-hs-sample]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sample = btn.dataset.hsSample || '';
      $('lartas-search').value = sample;
      state.lartasQuery = sample;
      if (state.hsStatus === 'ready') {
        runHsSearch(true);
      } else {
        ensureHsDataLoaded();
      }
      $('lartas-search').focus();
    });
  });

  // "Tidak ada yang sesuai" button
  $('hs-none-match-btn').addEventListener('click', () => {
    state.hsRejectedNone = true;
    state.hsSelected = null;
    logUnmatchedKeyword(state.lartasQuery);
    renderUnmatchedLog();
    renderHsSearchArea();
  });

  // Retry button when HS/Lartas data fails to load
  $('hs-retry-btn').addEventListener('click', () => {
    ensureHsDataLoaded(true);
  });

  // Unmatched keywords maintainer actions (anonymous)
  $('unmatched-copy-btn').addEventListener('click', async () => {
    const logs = getUnmatchedKeywords();
    const json = JSON.stringify(logs, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      showToast(
        state.lang === 'zh'
          ? '已复制匿名关键词日志'
          : state.lang === 'en'
          ? 'Anonymous keyword log copied'
          : 'Log kata kunci anonim disalin'
      );
    } catch {
      window.prompt('JSON', json);
    }
  });

  $('unmatched-clear-btn').addEventListener('click', () => {
    try {
      localStorage.removeItem(UNMATCHED_LOG_KEY);
    } catch {
      // ignore
    }
    state.hsLastLoggedQuery = '';
    renderUnmatchedLog();
    showToast(
      state.lang === 'zh'
        ? '已清空日志'
        : state.lang === 'en'
        ? 'Log cleared'
        : 'Log dibersihkan'
    );
  });

  // Google Sheets endpoint controls
  $('sheets-save-btn').addEventListener('click', async () => {
    const url = $('sheets-endpoint-input').value.trim();
    saveEndpoint(url);
    await reloadRules();
    showToast(
      state.lang === 'zh'
        ? '已重新加载规则数据'
        : state.lang === 'en'
        ? 'Rules data reloaded'
        : 'Data aturan dimuat ulang'
    );
  });

  $('sheets-reset-btn').addEventListener('click', async () => {
    saveEndpoint('');
    clearCachedRules();
    $('sheets-endpoint-input').value = '';
    await reloadRules();
    showToast(
      state.lang === 'zh'
        ? '已切换回内置已核验数据'
        : state.lang === 'en'
        ? 'Switched to built-in verified rules'
        : 'Kembali ke data terverifikasi bawaan'
    );
  });
}

function renderAll() {
  applyStaticCopy();
  renderPassengerProfiles();
  renderCurrencyOptions();
  renderTobaccoInputs();
  syncCategoryPresets();
  renderHsSearchArea();
  renderLartasFilters();
  renderLartasResults();
  renderRulesTab();
  renderUnmatchedLog();
  recalculateAndRender();
}

async function reloadRules() {
  const loaded = await loadRulesData();
  state.rules = loaded.rules;
  state.dataSource = loaded.source;
  state.sheetsEndpoint = loaded.endpoint;
  renderAll();
}

function hydrateFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('s');
  if (!token) return;
  const decoded = decodeStateFromQuery(token);
  if (!decoded) return;

  state.passengerType = decoded.passengerType;
  state.tripPurpose = decoded.tripPurpose;
  state.hasNpwp = decoded.hasNpwp;
  state.imeiTiming = decoded.imeiTiming;
  state.items = decoded.items;
  state.excise = decoded.excise;
  state.cashIdrEquivalent = decoded.cashIdrEquivalent;

  if (state.excise.alcoholLiters) {
    $('excise-alcohol').value = state.excise.alcoholLiters;
  }
  if (state.cashIdrEquivalent) {
    $('cash-idr').value = state.cashIdrEquivalent;
  }
  if (Object.keys(state.excise).length > 0 || state.cashIdrEquivalent > 0) {
    $('excise-details').open = true;
  }
}

async function init() {
  try {
    const loaded = await loadRulesData();
    state.rules = loaded.rules;
    state.dataSource = loaded.source;
    state.sheetsEndpoint = loaded.endpoint;

    hydrateFromUrl();
    wireEvents();
    renderAll();
  } catch (err) {
    console.error('[Cek Bawaan] Init error:', err);
    document.body.innerHTML = `<main class="container"><div class="alert alert-danger">Gagal memuat data aturan. Pastikan situs dijalankan melalui server HTTP statis.</div></main>`;
  }
}

init();
