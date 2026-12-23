import { fetchWithTimeout } from './http.js';

const MASHOP_HEADERS = {
  Origin: 'https://mashop.kr',
  Referer: 'https://mashop.kr/'
};

/**
 * Fetch latest completed trade and hourly average stats from mashop.kr for a map.
 */
export async function fetchMashopMapPrice(mapName = '시간의 신전: 추억의 길1') {
  const listUrl = `https://api.mashop.kr/api/maps?keyword=${encodeURIComponent(mapName)}&serverType=MAIN`;
  const statUrl = `https://api.mashop.kr/api/maps/price-stat?keyword=${encodeURIComponent(mapName)}`;

  const [listRes, statRes] = await Promise.allSettled([
    fetchWithTimeout(listUrl, { headers: MASHOP_HEADERS }),
    fetchWithTimeout(statUrl, { headers: MASHOP_HEADERS })
  ]);

  let lastTrade = null;
  if (listRes.status === 'fulfilled') {
    const listings = await listRes.value.json();
    if (Array.isArray(listings)) {
      const completed = listings
        .filter(x => x.isCompleted && !x.deleted && typeof x.price === 'number' && x.price > 0)
        .sort((a, b) => new Date(b.updateTime || b.createTime) - new Date(a.updateTime || a.createTime));
      if (completed.length > 0) {
        const latest = completed[0];
        lastTrade = {
          price: latest.price,
          tradeType: latest.tradeType, // 'SELL' or 'BUY'
          time: latest.updateTime || latest.createTime
        };
      }
    }
  }

  let latestHourlyPrice = null;
  let latestHourlyTime = null;
  let latestTradeCount = null;
  let avg24hPrice = null;
  let sampleHours = 0;
  let resolvedMapName = mapName;
  let history = [];

  if (statRes.status === 'fulfilled') {
    const rows = await statRes.value.json();
    if (Array.isArray(rows) && rows.length > 0) {
      const mainRows = rows.filter(r => r.serverType === 'MAIN');
      const data = (mainRows.length > 0 ? mainRows : rows).sort(
        (a, b) => new Date(a.dateTime) - new Date(b.dateTime)
      );
      const latest = data[data.length - 1];
      const validPrices = data.filter(r => typeof r.price === 'number' && r.price > 0);
      resolvedMapName = latest.mapName || mapName;
      latestHourlyPrice = latest.price;
      latestHourlyTime = latest.dateTime;
      latestTradeCount = latest.tradeCount;
      sampleHours = validPrices.length;
      avg24hPrice =
        validPrices.length > 0
          ? Math.round(validPrices.reduce((sum, r) => sum + r.price, 0) / validPrices.length)
          : latest.price;
      history = validPrices.map(r => ({
        time: r.dateTime,
        value: r.price,
        count: r.tradeCount
      }));
    }
  }

  if (!lastTrade && latestHourlyPrice === null) {
    throw new Error(`Không có dữ liệu giá cho "${mapName}"`);
  }

  return {
    mapName: resolvedMapName,
    lastTrade,
    latestPrice: latestHourlyPrice,
    latestTime: latestHourlyTime,
    latestTradeCount,
    avg24hPrice,
    sampleHours,
    history
  };
}
