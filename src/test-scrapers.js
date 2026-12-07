import { loadConfig } from './config.js';
import { fetchItemChartPrice } from './scrapers/itemchart.js';
import { fetchMashopMapPrice } from './scrapers/mashop.js';
import { fetchGamebitMesoPrice } from './scrapers/gamebit.js';
import { formatFullReport } from './format.js';

async function main() {
  const config = loadConfig();
  const aliasMap = new Map();
  for (const [alias, info] of Object.entries(config.aliases || {})) {
    for (const id of info.itemIds || []) {
      if (!aliasMap.has(id)) aliasMap.set(id, alias);
    }
  }

  console.log(`Testing ${config.itemIds.length} configured items + Mashop + Gamebit...\n`);
  const itemPromises = config.itemIds.map(async id => {
    const alias = aliasMap.get(id) || null;
    const displayName = config.itemLabels?.[id] || null;
    try {
      const value = await fetchItemChartPrice(id);
      return { status: 'fulfilled', id, alias, displayName, value };
    } catch (reason) {
      return { status: 'rejected', id, alias, displayName, reason };
    }
  });

  const [itemResults, [mapResult, mesoResult]] = await Promise.all([
    Promise.all(itemPromises),
    Promise.allSettled([fetchMashopMapPrice(config.mapName), fetchGamebitMesoPrice()])
  ]);

  const report = formatFullReport({
    itemResults,
    mapResult,
    mesoResult,
    mapName: config.mapName,
    mapDisplayName: config.mapDisplayName
  });
  console.log(report);
}

main();
