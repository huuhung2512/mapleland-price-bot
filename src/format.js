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

export function formatPercent(pct) {
  if (pct === null || pct === undefined || Number.isNaN(pct)) return '';
  const sign = pct > 0 ? '+' : '';
  return ` (${sign}${pct.toFixed(2)}%)`;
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

const CUSTOM_EMOJIS = {
  dam: { id: '6111389904137101932', fallback: '💎' },
  lech: { id: '6111467308037709820', fallback: '🧢' },
  locloc: { id: '6111453057336223376', fallback: '✨' },
  loc: { id: '6111500104407982196', fallback: '🗡' },
  hong: { id: '6111908465603519833', fallback: '🔮' },
  cholon: { id: '6111453057336223377', fallback: '📍' }
};

function tgEmoji(key) {
  const entry = CUSTOM_EMOJIS[key];
  if (!entry) return '🔹';
  return `<tg-emoji emoji-id="${entry.id}">${entry.fallback}</tg-emoji>`;
}

/**
 * Format a full realtime price report with Telegram blockquote cards.
 */
export function formatFullReport({ itemResults, mapResult, mesoResult, mapName, mapDisplayName, customRate1MVnd = null }) {
  const nowStr = new Date().toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit'
  });

  const itemLines = [];
  if (itemResults.length === 0) {
    itemLines.push(`Chưa có mục nào.`);
  } else {
    for (const res of itemResults) {
      const tag = res.alias ? `[<b>${escapeHtml(res.alias)}</b>] ` : '';
      const icon = res.alias ? tgEmoji(res.alias) : '🔹';
      if (res.status === 'fulfilled') {
        const it = res.value;
        const label = res.displayName || it.name;
        itemLines.push(
          `${icon} ${tag}<b>${escapeHtml(label)}</b>: <code>${formatNumber(it.price)}</code> oo${formatPercent(it.changePercent)}`
        );
      } else {
        itemLines.push(`${icon} ${tag}Mã <code>${escapeHtml(res.id)}</code>: ❌ ${escapeHtml(res.reason?.message || 'Lỗi')}`);
      }
    }
  }

  const shownMap = mapDisplayName || mapName;
  const mapLines = [];
  if (mapResult.status === 'fulfilled') {
    const m = mapResult.value;
    mapLines.push(`${tgEmoji('cholon')} <b>${escapeHtml(mapDisplayName || m.mapName)}</b>`);
    if (m.lastTrade) {
      const side = m.lastTrade.tradeType === 'BUY' ? 'Mua' : 'Bán';
      mapLines.push(
        `💵 Vừa GD: <code>${formatNumber(m.lastTrade.price)}</code> oo (${side}, ${escapeHtml(formatVnTime(m.lastTrade.time))})`
      );
    } else if (m.latestPrice !== null) {
      mapLines.push(
        `💵 Giờ gần nhất: <code>${formatNumber(m.latestPrice)}</code> oo (${m.latestTradeCount} GD)`
      );
    }
  } else {
    mapLines.push(`📍 <b>${escapeHtml(shownMap)}</b>: ❌ ${escapeHtml(mapResult.reason?.message || 'Lỗi')}`);
  }

  const fxLines = [];
  if (mesoResult.status === 'fulfilled') {
    const g = mesoResult.value;
    fxLines.push(`💱 Thị trường: <b>${formatNumber(Math.round(g.pricePer1MVnd))} VNĐ</b>/1M oo${formatPercent(g.changeRate)}`);
    if (customRate1MVnd && customRate1MVnd > 0) {
      fxLines.push(`📌 Rate cố định: <b>${formatNumber(customRate1MVnd)} VNĐ</b>/1M oo`);
    }
    fxLines.push(`🔹 Mốc 100M oo: <code>${formatNumber(g.pricePer100MKrw)} KRW</code> · <i>1 KRW ≈ ${g.krwToVnd.toFixed(2)} VNĐ</i>`);
  } else {
    if (customRate1MVnd && customRate1MVnd > 0) {
      fxLines.push(`📌 Rate cố định: <b>${formatNumber(customRate1MVnd)} VNĐ</b>/1M oo`);
    } else {
      fxLines.push(`❌ ${escapeHtml(mesoResult.reason?.message || 'Lỗi tải dữ liệu')}`);
    }
  }

  return [
    `📊 <b>BÁO GIÁ REALTIME</b>  •  <i>${escapeHtml(nowStr)}</i>`,
    '',
    `📦 <b>Danh mục theo dõi</b>`,
    `<blockquote>${itemLines.join('\n')}</blockquote>`,
    '',
    `📍 <b>Chỉ số khu vực</b>`,
    `<blockquote>${mapLines.join('\n')}</blockquote>`,
    '',
    `💱 <b>Quy đổi tỷ giá (soso)</b>`,
    `<blockquote>${fxLines.join('\n')}</blockquote>`
  ].join('\n');
}

export function formatMesoCard(g, customRate1MVnd = null, amountMillions = null) {
  const effectiveRate = customRate1MVnd && customRate1MVnd > 0 ? customRate1MVnd : Math.round(g.pricePer1MVnd);
  const lines = [
    `🔹 Thị trường (1M oo): <code>${formatNumber(Math.round(g.pricePer1MVnd))} VNĐ</code> (${formatNumber(g.pricePer100MKrw)} KRW/100M)${formatPercent(g.changeRate)}`
  ];
  if (customRate1MVnd && customRate1MVnd > 0) {
    lines.push(`📌 Rate cố định (1M oo): <b>${formatNumber(customRate1MVnd)} VNĐ</b>`);
  }
  if (amountMillions !== null && amountMillions > 0) {
    const totalOo = Math.round(amountMillions * 1_000_000);
    const totalVnd = Math.round(amountMillions * effectiveRate);
    lines.push(`━━━━━━━━━━━━━━`);
    lines.push(`🧮 <b>${formatNumber(totalOo)} oo</b> ≈ <b>${formatNumber(totalVnd)} VNĐ</b>`);
  } else {
    lines.push(`<i>Tỷ giá: 1 KRW ≈ ${g.krwToVnd.toFixed(2)} VNĐ</i>`);
  }
  return [`💱 <b>QUY ĐỔI TỶ GIÁ (soso)</b>`, `<blockquote>${lines.join('\n')}</blockquote>`].join('\n');
}

export function formatMapCard(m, shownMap) {
  const inner = [`${tgEmoji('cholon')} Khu vực: <b>${escapeHtml(shownMap)}</b>`];
  if (m.lastTrade) {
    const side = m.lastTrade.tradeType === 'BUY' ? 'Mua' : 'Bán';
    inner.push(
      `💵 Vừa giao dịch: <b>${formatNumber(m.lastTrade.price)}</b> oo (${side}, ${escapeHtml(formatVnTime(m.lastTrade.time))})`
    );
  }
  if (m.latestPrice !== null) {
    inner.push(`📊 TB giờ gần nhất: <code>${formatNumber(m.latestPrice)}</code> oo (${m.latestTradeCount} GD)`);
    inner.push(`📈 TB ${m.sampleHours}h gần nhất: <code>${formatNumber(m.avg24hPrice)}</code> oo`);
  }
  return [`📍 <b>CHỈ SỐ KHU VỰC</b>`, `<blockquote>${inner.join('\n')}</blockquote>`].join('\n');
}

export function formatAliasCard(aliasKey, label, results, itemIds, itemLabels, qty = 1, ratePer1MVnd = 0) {
  const icon = tgEmoji(aliasKey);
  const inner = [];
  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    const id = itemIds[i];
    if (res.status === 'fulfilled') {
      const it = res.value;
      const name = itemLabels?.[id] || it.name;
      inner.push(
        `${icon} <b>${escapeHtml(name)}</b>\n💵 Giá: <code>${formatNumber(it.price)}</code> oo${formatPercent(it.changePercent)}`
      );
      if (qty > 1) {
        const totalOo = Math.round(it.price * qty);
        const vndStr =
          ratePer1MVnd > 0 ? ` (≈ <b>${formatNumber(Math.round((totalOo / 1_000_000) * ratePer1MVnd))} VNĐ</b>)` : '';
        inner.push(`🧮 x${formatNumber(qty)} = <b>${formatNumber(totalOo)}</b> oo${vndStr}`);
      } else if (ratePer1MVnd > 0) {
        inner.push(`🇻🇳 ≈ <code>${formatNumber(Math.round((it.price / 1_000_000) * ratePer1MVnd))} VNĐ</code>`);
      }
    } else {
      inner.push(`${icon} Mã <code>${escapeHtml(id)}</code>: ❌ ${escapeHtml(res.reason?.message || 'Lỗi')}`);
    }
  }
  return [
    `📦 <b>${escapeHtml(aliasKey.toUpperCase())}</b> — ${escapeHtml(label)}`,
    `<blockquote>${inner.join('\n')}</blockquote>`
  ].join('\n');
}
