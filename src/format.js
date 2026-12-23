/**
 * Escape HTML special characters for Telegram HTML parse_mode.
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatNumber(num) {
  if (num === null || num === undefined || Number.isNaN(num)) return '—';
  return Number(num).toLocaleString('en-US');
}

export function formatTrend(pct) {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return '';
  if (Math.abs(pct) < 0.05) return `0.0%`;
  if (pct > 0) return `▲ ${pct.toFixed(1)}%`;
  return `▼ ${Math.abs(pct).toFixed(1)}%`;
}

export function formatPercent(pct) {
  const t = formatTrend(pct);
  return t ? `  ${t}` : '';
}

/**
 * Format an ISO timestamp (UTC if no timezone suffix) into VN local time.
 */
export function formatVnTime(isoStr) {
  if (!isoStr) return '—';
  const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(isoStr) ? isoStr : `${isoStr}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return isoStr;
  return d.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit'
  });
}

function padRight(str, len) {
  const s = String(str ?? '');
  return s.length >= len ? s.slice(0, len) : s + ' '.repeat(len - s.length);
}

function padLeft(str, len) {
  const s = String(str ?? '');
  return s.length >= len ? s : ' '.repeat(len - s.length) + s;
}

function formatShortVnd(vnd) {
  if (!Number.isFinite(vnd) || vnd <= 0) return '0đ';
  if (vnd >= 1_000_000) return `${(vnd / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}tr`;
  if (vnd >= 10_000) return `${Math.round(vnd / 1_000)}k`;
  if (vnd >= 1_000) return `${(vnd / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return `${Math.round(vnd)}đ`;
}

/**
 * Minimalist, aligned full realtime price report for Telegram chat.
 */
export function formatFullReport({ itemResults, mapResult, mesoResult, mapName, mapDisplayName, customRate1MVnd = null }) {
  const nowStr = new Date().toLocaleTimeString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit'
  });

  const marketRate1M = mesoResult.status === 'fulfilled' ? Math.round(mesoResult.value.pricePer1MVnd) : 0;
  const effectiveRate1M = customRate1MVnd && customRate1MVnd > 0 ? customRate1MVnd : marketRate1M;

  // 1. SOSO (FX)
  const fxLines = [];
  if (mesoResult.status === 'fulfilled') {
    const g = mesoResult.value;
    const trend = formatTrend(g.changeRate);
    fxLines.push(`Thị trường  <b>${formatNumber(Math.round(g.pricePer1MVnd))}đ</b>${trend ? `  ${trend}` : ''}`);
    if (customRate1MVnd && customRate1MVnd > 0) {
      fxLines.push(`Áp dụng     <b>${formatNumber(customRate1MVnd)}đ</b>  <i>(mức quy đổi VNĐ)</i>`);
    }
    fxLines.push(`<i>100M: ${formatNumber(g.pricePer100MKrw)} KRW · 1 KRW ≈ ${g.krwToVnd.toFixed(2)}đ</i>`);
  } else if (customRate1MVnd && customRate1MVnd > 0) {
    fxLines.push(`Áp dụng     <b>${formatNumber(customRate1MVnd)}đ</b>  <i>(mức quy đổi VNĐ)</i>`);
  } else {
    fxLines.push(`Lỗi: ${escapeHtml(mesoResult.reason?.message || 'không tải được')}`);
  }

  // 2. Area (chợ lớn)
  const shownMap = mapDisplayName || mapName;
  let areaLine = '';
  if (mapResult.status === 'fulfilled') {
    const m = mapResult.value;
    if (m.lastTrade) {
      const side = m.lastTrade.tradeType === 'BUY' ? 'Mua' : 'Bán';
      areaLine = `<b>${formatNumber(m.lastTrade.price)} oo</b>  <i>(${side} · ${escapeHtml(formatVnTime(m.lastTrade.time))})</i>`;
    } else if (m.latestPrice !== null) {
      areaLine = `<b>${formatNumber(m.latestPrice)} oo</b>  <i>(${m.latestTradeCount} GD)</i>`;
    }
  } else {
    areaLine = `Lỗi: ${escapeHtml(mapResult.reason?.message || 'không tải được')}`;
  }

  // 3. Clean 1-line blockquote list (Style 2: alias — full oo (compact VNĐ) trend)
  const rows = [];
  for (const res of itemResults) {
    const alias = res.alias || res.id;
    if (res.status === 'fulfilled') {
      const it = res.value;
      const trend = formatTrend(it.changePercent);
      const vndTag =
        effectiveRate1M > 0
          ? ` (${formatShortVnd((it.price / 1_000_000) * effectiveRate1M)})`
          : '';
      rows.push(
        `<b>${escapeHtml(alias)}</b> — <b>${formatNumber(it.price)} oo</b>${vndTag}${trend ? ` <i>${trend}</i>` : ''}`
      );
    } else {
      rows.push(`<b>${escapeHtml(alias)}</b> — Lỗi tải dữ liệu`);
    }
  }

  const rateHeaderNote = effectiveRate1M > 0 ? `  ·  <i>quy đổi ${formatNumber(effectiveRate1M)}đ/1M</i>` : '';

  return [
    `<b>BÁO GIÁ</b>  ·  <i>${escapeHtml(nowStr)}</i>`,
    '',
    `<b>SOSO</b> (1M oo)`,
    `<blockquote>${fxLines.join('\n')}</blockquote>`,
    '',
    `<b>${escapeHtml(shownMap.toUpperCase())}</b>`,
    `<blockquote>${areaLine}</blockquote>`,
    '',
    `<b>DANH MỤC</b>${rateHeaderNote}`,
    `<blockquote>${rows.join('\n')}</blockquote>`
  ].join('\n');
}

export function formatMesoCard(g, customRate1MVnd = null, amountMillions = null) {
  const effectiveRate = customRate1MVnd && customRate1MVnd > 0 ? customRate1MVnd : Math.round(g.pricePer1MVnd);
  const trend = formatTrend(g.changeRate);
  const lines = [
    `Thị trường   <b>${formatNumber(Math.round(g.pricePer1MVnd))}đ</b> / 1M${trend ? `  ${trend}` : ''}`
  ];
  if (customRate1MVnd && customRate1MVnd > 0) {
    lines.push(`Áp dụng      <b>${formatNumber(customRate1MVnd)}đ</b> / 1M  <i>(mức quy đổi VNĐ)</i>`);
  }
  lines.push(`<i>100M: ${formatNumber(g.pricePer100MKrw)} KRW · 1 KRW ≈ ${g.krwToVnd.toFixed(2)}đ</i>`);

  if (amountMillions !== null && amountMillions > 0) {
    const totalOo = Math.round(amountMillions * 1_000_000);
    const totalVnd = Math.round(amountMillions * effectiveRate);
    lines.push(`—`);
    lines.push(`<b>${formatNumber(totalOo)} oo</b>  ≈  <b>${formatNumber(totalVnd)}đ</b>  <i>(theo ${formatNumber(effectiveRate)}đ/1M)</i>`);
  }

  return [`<b>TỶ GIÁ SOSO</b>`, `<blockquote>${lines.join('\n')}</blockquote>`].join('\n');
}

export function formatMapCard(m, shownMap) {
  const inner = [];
  if (m.lastTrade) {
    const side = m.lastTrade.tradeType === 'BUY' ? 'Mua' : 'Bán';
    inner.push(`Vừa GD    <b>${formatNumber(m.lastTrade.price)} oo</b>  <i>(${side} · ${escapeHtml(formatVnTime(m.lastTrade.time))})</i>`);
  }
  if (m.latestPrice !== null) {
    inner.push(`TB giờ    <code>${formatNumber(m.latestPrice)} oo</code>  <i>(${m.latestTradeCount} GD)</i>`);
    inner.push(`TB ${m.sampleHours}h     <code>${formatNumber(m.avg24hPrice)} oo</code>`);
  }
  return [`<b>${escapeHtml(shownMap.toUpperCase())}</b>`, `<blockquote>${inner.join('\n')}</blockquote>`].join('\n');
}

export function formatAliasCard(aliasKey, label, results, itemIds, itemLabels, qty = 1, ratePer1MVnd = 0) {
  const inner = [];
  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    const id = itemIds[i];
    if (res.status === 'fulfilled') {
      const it = res.value;
      const name = itemLabels?.[id] || it.name;
      const trend = formatTrend(it.changePercent);
      inner.push(`<b>${escapeHtml(name)}</b>`);
      inner.push(`Giá    <b>${formatNumber(it.price)} oo</b>${trend ? `  ${trend}` : ''}`);
      if (qty > 1) {
        const totalOo = Math.round(it.price * qty);
        const vndStr =
          ratePer1MVnd > 0
            ? `  ≈  <b>${formatNumber(Math.round((totalOo / 1_000_000) * ratePer1MVnd))}đ</b>  <i>(theo ${formatNumber(ratePer1MVnd)}đ/1M)</i>`
            : '';
        inner.push(`x${formatNumber(qty)}    <b>${formatNumber(totalOo)} oo</b>${vndStr}`);
      } else if (ratePer1MVnd > 0) {
        inner.push(
          `VNĐ    <b>≈ ${formatNumber(Math.round((it.price / 1_000_000) * ratePer1MVnd))}đ</b>  <i>(theo ${formatNumber(ratePer1MVnd)}đ/1M)</i>`
        );
      }
    } else {
      inner.push(`Mã <code>${escapeHtml(id)}</code>: Lỗi ${escapeHtml(res.reason?.message || 'tải dữ liệu')}`);
    }
  }
  return [
    `<b>${escapeHtml(aliasKey.toUpperCase())}</b>  ·  <i>${escapeHtml(label)}</i>`,
    `<blockquote>${inner.join('\n')}</blockquote>`
  ].join('\n');
}
