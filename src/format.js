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
export function formatFullReport({ itemResults, mapResult, mesoResult, mapName, mapDisplayName }) {
  const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const lines = [`📊 <b>BÁO GIÁ REALTIME</b>`, `🕒 <i>${escapeHtml(nowStr)}</i>`, ''];

  // 1. Tracked items
  lines.push(`📦 <b>1. Danh mục theo dõi</b>`);
  if (itemResults.length === 0) {
    lines.push(`• Chưa có mục nào. Dùng <code>/additem &lt;ID hoặc link&gt;</code> để thêm.`);
  } else {
    for (const res of itemResults) {
      const tag = res.alias ? `[<b>${escapeHtml(res.alias)}</b>] ` : '';
      if (res.status === 'fulfilled') {
        const it = res.value;
        const label = res.displayName || it.name;
        lines.push(
          `• ${tag}<b>${escapeHtml(label)}</b>: <b>${formatNumber(it.price)}</b> oo${formatPercent(it.changePercent)}`
        );
      } else {
        lines.push(`• ${tag}Mã <code>${escapeHtml(res.id)}</code>: ❌ ${escapeHtml(res.reason?.message || 'Lỗi tải dữ liệu')}`);
      }
    }
  }
  lines.push('');

  // 2. Area average
  const shownMap = mapDisplayName || mapName;
  lines.push(`📍 <b>2. Chỉ số khu vực</b>`);
  if (mapResult.status === 'fulfilled') {
    const m = mapResult.value;
    lines.push(`• Khu vực: <b>${escapeHtml(mapDisplayName || m.mapName)}</b>`);
    lines.push(`• Giờ gần nhất: <b>${formatNumber(m.latestPrice)}</b> oo (${m.latestTradeCount} GD, lúc ${escapeHtml(m.latestTime)})`);
    lines.push(`• Trung bình ${m.sampleHours}h gần nhất: <b>${formatNumber(m.avg24hPrice)}</b> oo`);
  } else {
    lines.push(`• Khu vực <b>${escapeHtml(shownMap)}</b>: ❌ ${escapeHtml(mapResult.reason?.message || 'Lỗi tải dữ liệu')}`);
  }
  lines.push('');

  // 3. FX conversion
  lines.push(`💱 <b>3. Quy đổi tỷ giá (soso)</b>`);
  if (mesoResult.status === 'fulfilled') {
    const g = mesoResult.value;
    lines.push(`• Mốc 100M oo: <b>${formatNumber(g.pricePer100MKrw)} KRW</b>${formatPercent(g.changeRate)}`);
    lines.push(`• <b>1,000,000 oo</b> ≈ <b>${formatNumber(Math.round(g.pricePer1MVnd))} VNĐ</b> (${g.pricePer1MKrw.toFixed(2)} KRW)`);
    lines.push(`• <i>Tỷ giá: 1 KRW ≈ ${g.krwToVnd.toFixed(2)} VNĐ</i>`);
  } else {
    lines.push(`• ❌ ${escapeHtml(mesoResult.reason?.message || 'Lỗi tải dữ liệu')}`);
  }

  return lines.join('\n');
}
