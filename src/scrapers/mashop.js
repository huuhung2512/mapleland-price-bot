import { fetchWithTimeout } from './http.js';

/**
 * Fetch hourly average map price stats from mashop.kr for a given map name.
 */
export async function fetchMashopMapPrice(mapName = '시간의 신전: 추억의 길1') {
  const url = `https://api.mashop.kr/api/maps/price-stat?keyword=${encodeURIComponent(mapName)}`;
  const res = await fetchWithTimeout(url, {
    headers: {
      Origin: 'https://mashop.kr',
      Referer: 'https://mashop.kr/'
    }
  });
  const rows = await res.json();

  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`Không có dữ liệu giá cho map "${mapName}" trên mashop.kr`);
  }

  // Filter MAIN server if present, otherwise use all rows
  const mainRows = rows.filter(r => r.serverType === 'MAIN');
  const data = mainRows.length > 0 ? mainRows : rows;

  // Sort chronologically so the last element is the most recent hour
  data.sort((a, b) => new Date(a.dateTime) - new Date(b.dateTime));

  const latest = data[data.length - 1];
  const validPrices = data.filter(r => typeof r.price === 'number' && r.price > 0);
  const avg24h =
    validPrices.length > 0
      ? Math.round(validPrices.reduce((sum, r) => sum + r.price, 0) / validPrices.length)
      : latest.price;

  return {
    mapName: latest.mapName || mapName,
    latestPrice: latest.price,
    latestTime: latest.dateTime,
    latestTradeCount: latest.tradeCount,
    avg24hPrice: avg24h,
    sampleHours: validPrices.length
  };
}
