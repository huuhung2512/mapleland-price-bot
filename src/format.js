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
 * Format a full realtime price report for Telegram.
 */
export function formatFullReport({ itemResults, mapResult, mesoResult, mapName }) {
  const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const lines = [`📊 <b>BÁO GIÁ REALTIME MAPLELAND</b>`, `🕒 <i>${escapeHtml(nowStr)}</i>`, ''];

  // 1. ItemChart
  lines.push(`🛒 <b>1. ItemChart (itemchart.net)</b>`);
  if (itemResults.length === 0) {
    lines.push(`• Chưa có item nào. Dùng <code>/additem &lt;ID hoặc link&gt;</code> để thêm.`);
  } else {
    for (const res of itemResults) {
      const tag = res.alias ? `[<b>${escapeHtml(res.alias)}</b>] ` : '';
      if (res.status === 'fulfilled') {
        const it = res.value;
        lines.push(
          `• ${tag}<a href="${escapeHtml(it.url)}">${escapeHtml(it.name)}</a>: <b>${formatNumber(it.price)}</b> oo${formatPercent(it.changePercent)}`
        );
      } else {
        lines.push(`• ${tag}Item <code>${escapeHtml(res.id)}</code>: ❌ ${escapeHtml(res.reason?.message || 'Lỗi tải dữ liệu')}`);
      }
    }
  }
  lines.push('');

  // 2. Mashop Map
  lines.push(`🗺 <b>2. Giá Map Trung Bình (mashop.kr)</b>`);
  if (mapResult.status === 'fulfilled') {
    const m = mapResult.value;
    lines.push(`• Map: <b>${escapeHtml(m.mapName)}</b>`);
    lines.push(`• Giờ gần nhất: <b>${formatNumber(m.latestPrice)}</b> oo (${m.latestTradeCount} GD, lúc ${escapeHtml(m.latestTime)})`);
    lines.push(`• Trung bình ${m.sampleHours}h gần nhất: <b>${formatNumber(m.avg24hPrice)}</b> oo`);
  } else {
    lines.push(`• Map <b>${escapeHtml(mapName)}</b>: ❌ ${escapeHtml(mapResult.reason?.message || 'Lỗi tải dữ liệu')}`);
  }
  lines.push('');

  // 3. Gamebit oo -> VND
  lines.push(`💰 <b>3. Giá oo (gamebit.co.kr)</b>`);
  if (mesoResult.status === 'fulfilled') {
    const g = mesoResult.value;
    lines.push(`• 100M oo (1억): <b>${formatNumber(g.pricePer100MKrw)} KRW</b>${formatPercent(g.changeRate)}`);
    lines.push(`• <b>1,000,000 oo</b> ≈ <b>${formatNumber(Math.round(g.pricePer1MVnd))} VNĐ</b> (${g.pricePer1MKrw.toFixed(2)} KRW)`);
    lines.push(`• <i>Tỷ giá: 1 KRW ≈ ${g.krwToVnd.toFixed(2)} VNĐ</i>`);
  } else {
    lines.push(`• ❌ ${escapeHtml(mesoResult.reason?.message || 'Lỗi tải dữ liệu')}`);
  }

  return lines.join('\n');
}
