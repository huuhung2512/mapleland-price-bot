import { loadConfig } from '../src/config.js';
import { redisCmd } from '../src/redis.js';
import { fetchItemChartPrice } from '../src/scrapers/itemchart.js';
import { fetchMashopMapPrice } from '../src/scrapers/mashop.js';
import { fetchGamebitMesoPrice } from '../src/scrapers/gamebit.js';

const CACHE_TTL_MS = 15_000;
const HIST_MIN_INTERVAL_MS = 5 * 60 * 1000; // Record Redis snapshot at most every 5 min
const MAX_HIST_POINTS = 48;

let cachedPayload = null;
let cachedAt = 0;

const ICON_MAP = {
  dam: '/icons/1_dam_4020009.png',
  lech: '/icons/2_lech_2040029.png',
  locloc: '/icons/3_locloc_2040321.png',
  loc: '/icons/4_loc_2043301.png',
  hong: '/icons/5_hong_4004003.png'
};

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  const force = req.query?.force === '1';
  if (!force && cachedPayload && Date.now() - cachedAt < CACHE_TTL_MS) {
    res.statusCode = 200;
    res.end(JSON.stringify(cachedPayload));
    return;
  }

  const config = loadConfig();
  const aliasMap = new Map();
  for (const [alias, info] of Object.entries(config.aliases || {})) {
    for (const id of info.itemIds || []) {
      if (!aliasMap.has(id)) aliasMap.set(id, alias);
    }
  }

  const itemPromises = (config.itemIds || []).map(async id => {
    const alias = aliasMap.get(id) || null;
    const label = config.itemLabels?.[id] || id;
    const icon = alias ? ICON_MAP[alias] || null : null;
    try {
      const data = await fetchItemChartPrice(id);
      return {
        id,
        alias,
        label,
        icon,
        ok: true,
        price: data.price,
        previousPrice: data.previousPrice,
        changePercent: data.changePercent,
        low: data.low,
        high: data.high,
        history: Array.isArray(data.history) ? data.history : []
      };
    } catch (err) {
      return {
        id,
        alias,
        label,
        icon,
        ok: false,
        error: err.message,
        history: []
      };
    }
  });

  const [items, [mapRes, mesoRes], settingsRaw, histRaw] = await Promise.all([
    Promise.all(itemPromises),
    Promise.allSettled([fetchMashopMapPrice(config.mapName), fetchGamebitMesoPrice()]),
    redisCmd('GET', 'mpl:settings').catch(() => null),
    redisCmd('GET', 'mpl:item_hist').catch(() => null)
  ]);

  let customRate1MVnd = null;
  if (settingsRaw) {
    try {
      const s = JSON.parse(settingsRaw);
      if (typeof s.customRate1MVnd === 'number' && s.customRate1MVnd > 0) {
        customRate1MVnd = s.customRate1MVnd;
      }
    } catch {}
  }

  // Merge rolling Redis price snapshots for items so charts always accumulate history
  let storedHist = {};
  if (histRaw) {
    try {
      storedHist = JSON.parse(histRaw) || {};
    } catch {}
  }
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  let histDirty = false;

  for (const it of items) {
    if (!it.ok || typeof it.price !== 'number') continue;
    const arr = Array.isArray(storedHist[it.id]) ? storedHist[it.id] : [];
    const lastPt = arr[arr.length - 1];
    const lastMs = lastPt ? Date.parse(lastPt.time) : 0;
    if (!lastPt || nowMs - lastMs >= HIST_MIN_INTERVAL_MS || lastPt.value !== it.price) {
      arr.push({ time: nowIso, value: it.price });
      if (arr.length > MAX_HIST_POINTS) arr.splice(0, arr.length - MAX_HIST_POINTS);
      storedHist[it.id] = arr;
      histDirty = true;
    }

    // Prefer scraped chart history if it has >= 3 points, otherwise use Redis rolling history (+ previousPrice anchor)
    if (it.history.length < 3) {
      const merged = [...arr];
      if (merged.length < 2 && typeof it.previousPrice === 'number' && it.previousPrice > 0) {
        merged.unshift({
          time: new Date(nowMs - 24 * 3600 * 1000).toISOString(),
          value: it.previousPrice
        });
      }
      it.history = merged;
    }
  }

  if (histDirty) {
    redisCmd('SET', 'mpl:item_hist', JSON.stringify(storedHist)).catch(() => {});
  }

  const payload = {
    updatedAt: nowIso,
    customRate1MVnd,
    items,
    area:
      mapRes.status === 'fulfilled'
        ? {
            ok: true,
            name: config.mapDisplayName || mapRes.value.mapName,
            icon: '/icons/6_cholon_8200001.png',
            lastTrade: mapRes.value.lastTrade,
            latestPrice: mapRes.value.latestPrice,
            latestTradeCount: mapRes.value.latestTradeCount,
            avg24hPrice: mapRes.value.avg24hPrice,
            sampleHours: mapRes.value.sampleHours,
            history: mapRes.value.history || []
          }
        : {
            ok: false,
            name: config.mapDisplayName || config.mapName,
            icon: '/icons/6_cholon_8200001.png',
            error: mapRes.reason?.message || 'Lỗi tải dữ liệu',
            history: []
          },
    fx:
      mesoRes.status === 'fulfilled'
        ? {
            ok: true,
            pricePer100MKrw: mesoRes.value.pricePer100MKrw,
            pricePer1MKrw: mesoRes.value.pricePer1MKrw,
            pricePer1MVnd: Math.round(mesoRes.value.pricePer1MVnd),
            krwToVnd: mesoRes.value.krwToVnd,
            changeRate: mesoRes.value.changeRate,
            history: mesoRes.value.history || []
          }
        : {
            ok: false,
            error: mesoRes.reason?.message || 'Lỗi tải dữ liệu',
            history: []
          }
  };

  cachedPayload = payload;
  cachedAt = nowMs;

  res.statusCode = 200;
  res.end(JSON.stringify(payload));
}
