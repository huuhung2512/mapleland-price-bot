import { loadConfig } from '../src/config.js';
import { redisCmd } from '../src/redis.js';
import { fetchItemChartPrice } from '../src/scrapers/itemchart.js';
import { fetchMashopMapPrice } from '../src/scrapers/mashop.js';
import { fetchGamebitMesoPrice } from '../src/scrapers/gamebit.js';

const CACHE_TTL_MS = 15_000;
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
        changePercent: data.changePercent
      };
    } catch (err) {
      return {
        id,
        alias,
        label,
        icon,
        ok: false,
        error: err.message
      };
    }
  });

  const [items, [mapRes, mesoRes], settingsRaw] = await Promise.all([
    Promise.all(itemPromises),
    Promise.allSettled([fetchMashopMapPrice(config.mapName), fetchGamebitMesoPrice()]),
    redisCmd('GET', 'mpl:settings').catch(() => null)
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

  const payload = {
    updatedAt: new Date().toISOString(),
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
            sampleHours: mapRes.value.sampleHours
          }
        : {
            ok: false,
            name: config.mapDisplayName || config.mapName,
            icon: '/icons/6_cholon_8200001.png',
            error: mapRes.reason?.message || 'Lỗi tải dữ liệu'
          },
    fx:
      mesoRes.status === 'fulfilled'
        ? {
            ok: true,
            pricePer100MKrw: mesoRes.value.pricePer100MKrw,
            pricePer1MKrw: mesoRes.value.pricePer1MKrw,
            pricePer1MVnd: Math.round(mesoRes.value.pricePer1MVnd),
            krwToVnd: mesoRes.value.krwToVnd,
            changeRate: mesoRes.value.changeRate
          }
        : {
            ok: false,
            error: mesoRes.reason?.message || 'Lỗi tải dữ liệu'
          }
  };

  cachedPayload = payload;
  cachedAt = Date.now();

  res.statusCode = 200;
  res.end(JSON.stringify(payload));
}
