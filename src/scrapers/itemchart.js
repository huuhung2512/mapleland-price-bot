import { fetchWithTimeout } from './http.js';

/**
 * Extract numeric item ID from either a raw ID or an itemchart.net URL.
 */
export function parseItemId(input) {
  const trimmed = String(input || '').trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/\/items\/(\d+)/);
  return match ? match[1] : null;
}

function parseRscNumber(raw) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).replace(/^\$n/, '');
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

/**
 * Fetch realtime price, % change, and chart metadata for a single item from itemchart.net.
 */
export async function fetchItemChartPrice(itemId) {
  const id = parseItemId(itemId);
  if (!id) {
    throw new Error(`Invalid item ID: ${itemId}`);
  }

  const url = `https://itemchart.net/mapleland/catalog/items/${id}`;
  const res = await fetchWithTimeout(url);
  const html = await res.text();
  const unescaped = html.replace(/\\"/g, '"');

  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  const rawTitle = titleMatch ? titleMatch[1] : `Item ${id}`;
  const name = rawTitle.split(' · ')[0].trim();

  // Extract main price (prefer the item summary block near categoryKey/previous, fallback to first $n price)
  let price = null;
  const blockMatch = unescaped.match(/"price":"(\$n\d+|\d+)"[^}]{0,260}"previous":\{"unitPrice":"(\$n\d+|\d+)"/);
  const simplePriceMatch = unescaped.match(/"price":"(\$n\d+|\d+)"/);

  if (blockMatch) {
    price = parseRscNumber(blockMatch[1]);
  } else if (simplePriceMatch) {
    price = parseRscNumber(simplePriceMatch[1]);
  }

  if (price === null) {
    throw new Error(`Could not parse price for item ${id}`);
  }

  const prevMatch = unescaped.match(/"previous":\{"unitPrice":"(\$n\d+|\d+)"/);
  const previousPrice = prevMatch ? parseRscNumber(prevMatch[1]) : null;

  let changePercent = null;
  const changeMatch = unescaped.match(/"change":(-?\d+(?:\.\d+)?)/);
  if (changeMatch) {
    const c = Number(changeMatch[1]);
    if (Number.isFinite(c)) changePercent = c;
  } else if (previousPrice && previousPrice > 0) {
    changePercent = ((price - previousPrice) / previousPrice) * 100;
  }

  const lowMatch = unescaped.match(/"low":"(\$n\d+|\d+)"/);
  const highMatch = unescaped.match(/"high":"(\$n\d+|\d+)"/);
  const countMatch = unescaped.match(/"count":"(\$n\d+|\d+)"/);
  const collectedMatch = unescaped.match(/"collectedAt":"\$D([^"]+)"/);

  // Extract chart points if present in RSC payload (e.g. {"time":179...,"price":...} or {"t":...,"p":...})
  const history = [];
  const ptRegex = /"time":(\d{12,14})[^}]{0,80}"(?:price|unitPrice|value)":"?\$?n?(\d+)"?/g;
  let pt;
  while ((pt = ptRegex.exec(unescaped)) !== null) {
    const ts = Number(pt[1]);
    const val = Number(pt[2]);
    if (ts > 1_600_000_000_000 && val > 0) {
      history.push({ time: new Date(ts).toISOString(), value: val });
    }
  }
  history.sort((a, b) => Date.parse(a.time) - Date.parse(b.time));

  return {
    id,
    name,
    url,
    price,
    previousPrice,
    changePercent,
    low: lowMatch ? parseRscNumber(lowMatch[1]) : null,
    high: highMatch ? parseRscNumber(highMatch[1]) : null,
    count: countMatch ? parseRscNumber(countMatch[1]) : null,
    collectedAt: collectedMatch ? collectedMatch[1] : null,
    history
  };
}

/**
 * Search items on itemchart.net by keyword and return top matches.
 */
export async function searchItemChart(keyword, limit = 5) {
  const url = `https://itemchart.net/mapleland/catalog/items?q=${encodeURIComponent(keyword)}`;
  const res = await fetchWithTimeout(url);
  const html = await res.text();
  const ids = [...new Set([...html.matchAll(/\/mapleland\/catalog\/items\/(\d+)/g)].map(m => m[1]))];
  return ids.slice(0, limit);
}
