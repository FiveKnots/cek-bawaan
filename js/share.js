/**
 * Cek Bawaan — Shareable URL, Text Summary & Canvas PNG Card Export
 * Zero server required, zero personal data transmitted.
 */

export function formatIdr(value) {
  const num = Math.round(Number(value) || 0);
  return 'Rp ' + num.toLocaleString('id-ID');
}

export function formatUsd(value) {
  const num = Number(value) || 0;
  return (
    'USD ' +
    num.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

/**
 * Encode calculator state into a compact URL-safe base64 token.
 */
export function encodeStateToQuery(state) {
  const compact = {
    v: 1,
    p: state.passengerType,
    u: state.tripPurpose === 'non_personal' ? 1 : 0,
    n: state.hasNpwp ? 1 : 0,
    m: state.imeiTiming === 'post_arrival' ? 1 : 0,
    c: state.cashIdrEquivalent || 0,
    i: state.items.map((it) => [
      it.name || '',
      it.category || 'general',
      Number(it.price) || 0,
      it.currency || 'USD',
      Number(it.qty) || 1,
      it.isNonPersonal ? 1 : 0,
      it.isLuxury ? 1 : 0,
    ]),
    e: state.excise || {},
  };
  const json = JSON.stringify(compact);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeStateFromQuery(token) {
  if (!token) return null;
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const json = new TextDecoder().decode(bytes);
    const compact = JSON.parse(json);
    if (!compact || compact.v !== 1) return null;

    return {
      passengerType: compact.p || 'general',
      tripPurpose: compact.u === 1 ? 'non_personal' : 'personal',
      hasNpwp: compact.n !== 0,
      imeiTiming: compact.m === 1 ? 'post_arrival' : 'arrival',
      cashIdrEquivalent: Number(compact.c) || 0,
      items: Array.isArray(compact.i)
        ? compact.i.map((arr, idx) => ({
            id: `shared-${idx}-${Date.now()}`,
            name: String(arr[0] || ''),
            category: String(arr[1] || 'general'),
            price: Number(arr[2]) || 0,
            currency: String(arr[3] || 'USD'),
            qty: Number(arr[4]) || 1,
            isNonPersonal: arr[5] === 1,
            isLuxury: arr[6] === 1,
          }))
        : [],
      excise: compact.e && typeof compact.e === 'object' ? compact.e : {},
    };
  } catch {
    return null;
  }
}

export function buildShareUrl(state) {
  const url = new URL(window.location.href);
  url.searchParams.set('s', encodeStateToQuery(state));
  url.hash = '';
  return url.toString();
}

function pickLocale(obj, base, lang) {
  if (!obj) return '';
  if (lang === 'zh' && obj[`${base}Zh`]) return obj[`${base}Zh`];
  if (lang === 'en' && obj[`${base}En`]) return obj[`${base}En`];
  return obj[`${base}Id`] || obj[`${base}En`] || '';
}

export function buildTextSummary(calc, rules, lang, copy) {
  const profileLabel = pickLocale(calc.passengerRule, 'label', lang);
  const purposeLabel =
    calc.tripPurpose === 'non_personal' ? copy.purpose.nonPersonal : copy.purpose.personal;

  const profileKey = lang === 'zh' ? '旅客身份' : lang === 'en' ? 'Profile' : 'Profil';
  const purposeKey = lang === 'zh' ? '物品用途' : lang === 'en' ? 'Purpose' : 'Tujuan';
  const footerNote =
    lang === 'zh'
      ? '说明：仅供参考估算 (PMK 203/2017 jo. PMK 34/2025)。官方入境申报：https://allindonesia.imigrasi.go.id/'
      : lang === 'en'
      ? 'Note: Estimate only (PMK 203/2017 jo. PMK 34/2025). Official declaration: https://allindonesia.imigrasi.go.id/'
      : 'Catatan: Estimasi saja (PMK 203/2017 jo. PMK 34/2025). Deklarasi resmi: https://allindonesia.imigrasi.go.id/';

  const lines = [
    `*${copy.appName}* — ${copy.estimateBadge}`,
    `────────────────────`,
    `${profileKey}: ${profileLabel}`,
    `${purposeKey}: ${purposeLabel}`,
    `${copy.result.fobTotal}: ${formatIdr(calc.totals.totalFobIdr)} (${formatUsd(calc.totals.totalFobUsd)})`,
    `${copy.result.exemption}: ${
      calc.totals.exemptionLimitUsd === null && calc.tripPurpose === 'personal'
        ? copy.result.exemptionFull
        : formatIdr(calc.totals.exemptionAppliedIdr)
    }`,
    `${copy.result.bm}: ${formatIdr(calc.totals.bmIdr)}`,
    `${copy.result.ppn}: ${formatIdr(calc.totals.ppnIdr)}`,
    `${copy.result.pph}: ${calc.totals.pphIdr > 0 ? formatIdr(calc.totals.pphIdr) : copy.result.pphExempt}`,
    `────────────────────`,
    `*${copy.result.totalLabel}: ${formatIdr(calc.totals.totalTaxIdr)}* (${formatUsd(calc.totals.totalTaxUsd)})`,
    `${copy.disclaimer.kursUsed} ${rules.kurs.kmkNumber} (USD = ${formatIdr(calc.usdRate)})`,
    `${copy.disclaimer.updatedLabel} ${rules.updatedAt}`,
    ``,
    footerNote,
  ];
  return lines.join('\n');
}

/**
 * Render a clean, high-resolution summary card PNG on an offscreen HTML5 Canvas.
 */
export function downloadSummaryImage(calc, rules, lang, copy) {
  const width = 1080;
  const height = 1320;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Background paper
  ctx.fillStyle = '#F6F5F1';
  ctx.fillRect(0, 0, width, height);

  // Outer card
  const pad = 56;
  const cardX = pad;
  const cardY = pad;
  const cardW = width - pad * 2;
  const cardH = height - pad * 2;

  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, cardX, cardY, cardW, cardH, 32);
  ctx.fill();
  ctx.strokeStyle = '#E5E2D9';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Header band
  ctx.fillStyle = '#15222E';
  roundRectTop(ctx, cardX, cardY, cardW, 210, 32);
  ctx.fill();

  // Brand title
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 46px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText('Cek Bawaan', cardX + 52, cardY + 86);

  // Estimate pill inside header
  ctx.fillStyle = '#F59E0B';
  roundRect(ctx, cardX + 52, cardY + 114, 460, 44, 10);
  ctx.fill();
  ctx.fillStyle = '#15222E';
  ctx.font = '700 20px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(copy.estimateBadge, cardX + 70, cardY + 143);

  // Date right side
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 22px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(rules.kurs.kmkNumber, cardX + cardW - 52, cardY + 78);
  ctx.fillText(`USD = ${formatIdr(calc.usdRate)}`, cardX + cardW - 52, cardY + 114);
  ctx.textAlign = 'left';

  // Total Hero Block
  let y = cardY + 275;
  ctx.fillStyle = '#5B6773';
  ctx.font = '600 24px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(copy.result.totalLabel.toUpperCase(), cardX + 52, y);

  y += 74;
  ctx.fillStyle = calc.totals.totalTaxIdr === 0 ? '#15803D' : '#0F6E6E';
  ctx.font = '800 68px "JetBrains Mono", monospace';
  ctx.fillText(formatIdr(calc.totals.totalTaxIdr), cardX + 52, y);

  y += 42;
  ctx.fillStyle = '#5B6773';
  ctx.font = '500 26px "JetBrains Mono", monospace';
  ctx.fillText(
    `${copy.result.equivalentUsd} ${formatUsd(calc.totals.totalTaxUsd)}`,
    cardX + 52,
    y
  );

  // Profile & Channel chips
  y += 48;
  const profileLabel = pickLocale(calc.passengerRule, 'label', lang);
  const purposeLabel =
    calc.tripPurpose === 'non_personal' ? copy.purpose.nonPersonal : copy.purpose.personal;
  ctx.fillStyle = '#F1EFE9';
  roundRect(ctx, cardX + 52, y, cardW - 104, 68, 16);
  ctx.fill();
  ctx.fillStyle = '#15222E';
  ctx.font = '600 23px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(`${profileLabel}  ·  ${purposeLabel}`, cardX + 76, y + 42);

  // Divider
  y += 108;
  ctx.strokeStyle = '#E5E2D9';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cardX + 52, y);
  ctx.lineTo(cardX + cardW - 52, y);
  ctx.stroke();

  // Breakdown rows
  const rows = [
    [copy.result.fobTotal, formatIdr(calc.totals.totalFobIdr)],
    [
      copy.result.exemption,
      calc.totals.exemptionLimitUsd === null && calc.tripPurpose === 'personal'
        ? copy.result.exemptionFull
        : `- ${formatIdr(calc.totals.exemptionAppliedIdr)}`,
    ],
    [copy.result.taxableValue, formatIdr(calc.totals.taxableValueIdr)],
    [copy.result.bm, formatIdr(calc.totals.bmIdr)],
    [copy.result.nilaiImpor, formatIdr(calc.totals.nilaiImporIdr)],
    [copy.result.ppn, formatIdr(calc.totals.ppnIdr)],
    [
      copy.result.pph,
      calc.totals.pphIdr > 0 ? formatIdr(calc.totals.pphIdr) : copy.result.pphExempt,
    ],
  ];

  y += 52;
  for (const [label, val] of rows) {
    ctx.fillStyle = '#475569';
    ctx.font = '500 25px "Plus Jakarta Sans", -apple-system, sans-serif';
    ctx.fillText(label, cardX + 52, y);

    ctx.fillStyle = '#15222E';
    ctx.font = '600 25px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(val, cardX + cardW - 52, y);
    ctx.textAlign = 'left';
    y += 56;
  }

  // Alerts summary box if applicable
  const alertLines = [];
  if (calc.flags.hasHkt) {
    alertLines.push(
      lang === 'zh'
        ? `• 须办理 IMEI 注册（${calc.flags.hktUnitCount} 台移动设备，海关注册免费）`
        : lang === 'en'
        ? `• IMEI Registration required (${calc.flags.hktUnitCount} HKT device(s), free at Customs)`
        : `• Wajib Registrasi IMEI (${calc.flags.hktUnitCount} perangkat HKT, pendaftaran gratis)`
    );
  }
  if (calc.excise.hasAnyExcess) {
    alertLines.push(
      lang === 'zh'
        ? '• 消费税警告：超出免税限额 — 超额部分将被海关直接销毁！'
        : lang === 'en'
        ? '• EXCISE ALERT: Exceeds quota — excess will be destroyed by Customs!'
        : '• PERINGATAN CUKAI: Melebihi kuota — kelebihan akan dimusnahkan!'
    );
  }
  if (calc.flags.cashMustDeclare) {
    alertLines.push(
      lang === 'zh'
        ? '• 携带现金 ≥ 1 亿印尼盾必须在红色通道申报。'
        : lang === 'en'
        ? '• Cash ≥ IDR 100M must be declared at Red Channel.'
        : '• Uang tunai ≥ Rp 100 juta wajib dilaporkan di Jalur Merah.'
    );
  }

  if (alertLines.length > 0) {
    y += 10;
    const boxH = 38 + alertLines.length * 36;
    ctx.fillStyle = '#FEF3C7';
    roundRect(ctx, cardX + 52, y, cardW - 104, boxH, 16);
    ctx.fill();
    ctx.fillStyle = '#92400E';
    ctx.font = '600 21px "Plus Jakarta Sans", -apple-system, sans-serif';
    let ay = y + 40;
    for (const line of alertLines) {
      ctx.fillText(line, cardX + 74, ay);
      ay += 36;
    }
  }

  // Footer disclaimer
  const footY = cardY + cardH - 135;
  ctx.fillStyle = '#F6F5F1';
  roundRect(ctx, cardX + 40, footY, cardW - 80, 104, 16);
  ctx.fill();

  ctx.fillStyle = '#5B6773';
  ctx.font = '500 19px "Plus Jakarta Sans", -apple-system, sans-serif';
  ctx.fillText(
    lang === 'zh'
      ? '法规依据：PMK 203/2017 jo. PMK 34/2025、PMK 82/2024、PMK 131/2024。'
      : lang === 'en'
      ? 'Basis: PMK 203/2017 jo. PMK 34/2025, PMK 82/2024, PMK 131/2024.'
      : 'Dasar: PMK 203/2017 jo. PMK 34/2025, PMK 82/2024, PMK 131/2024.',
    cardX + 64,
    footY + 38
  );
  ctx.fillText(
    lang === 'zh'
      ? '仅供参考估算 — 最终以印尼海关抵达核定为准。申报：allindonesia.imigrasi.go.id'
      : lang === 'en'
      ? 'Estimate only — official customs assessment occurs upon arrival. Declare at allindonesia.imigrasi.go.id'
      : 'Hanya estimasi — penetapan resmi oleh Bea Cukai saat tiba. Deklarasi di allindonesia.imigrasi.go.id',
    cardX + 64,
    footY + 72
  );

  // Trigger PNG download
  const link = document.createElement('a');
  link.download = `cek-bawaan-estimasi-${rules.updatedAt}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function roundRectTop(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
