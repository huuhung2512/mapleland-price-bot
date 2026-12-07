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
 * Fetch realtime price and metadata for a single item from itemchart.net.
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

  // Extract the main item price block from Next.js RSC payload
  const priceMatch = unescaped.match(
    /"categoryKey":"[^"]*","price":"([^"]+)","previous":\{"unitPrice":"([^"]+)","soldAt":"\$D([^"]+)"\},"change":(-?\d+(?:\.\d+)?)/
  );

  if (!priceMatch) {
    // Fallback if previous/change fields are absent for low-volume items
    const simplePrice = unescaped.match(/"price":"(\$n\d+|\d+)"/);
    if (!simplePrice) {
      throw new Error(`Could not parse price for item ${id}`);
    }
    return {
      id,
      name,
      url,
      price: parseRscNumber(simplePrice[1]),
      previousPrice: null,
      changePercent: null,
      low: null,
      high: null,
      count: null,
      collectedAt: null
    };
  }

  const lowMatch = unescaped.match(/"low":"([^"]+)"/);
  const highMatch = unescaped.match(/"high":"([^"]+)"/);
  const countMatch = unescaped.match(/"count":"([^"]+)"/);
  const collectedMatch = unescaped.match(/"collectedAt":"\$D([^"]+)"/);

  return {
    id,
    name,
    url,
    price: parseRscNumber(priceMatch[1]),
    previousPrice: parseRscNumber(priceMatch[2]),
    changePercent: Number(priceMatch[4]),
    low: lowMatch ? parseRscNumber(lowMatch[1]) : null,
    high: highMatch ? parseRscNumber(highMatch[1]) : null,
    count: countMatch ? parseRscNumber(countMatch[1]) : null,
    collectedAt: collectedMatch ? collectedMatch[1] : null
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
