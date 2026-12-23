import { fetchWithTimeout } from './http.js';

let fxCache = {
  rate: null,
  fetchedAt: 0
};

const FX_TTL_MS = 10 * 60 * 1000; // Cache KRW->VND rate for 10 minutes

/**
 * Fetch live KRW -> VND exchange rate with in-memory caching.
 */
export async function getKrwToVndRate() {
  const now = Date.now();
  if (fxCache.rate && now - fxCache.fetchedAt < FX_TTL_MS) {
    return fxCache.rate;
  }

  const endpoints = [
    'https://open.er-api.com/v6/latest/KRW',
    'https://api.exchangerate-api.com/v4/latest/KRW'
  ];

  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(url, {}, 10000);
      const data = await res.json();
      const vnd = data?.rates?.VND;
      if (typeof vnd === 'number' && vnd > 0) {
        fxCache = { rate: vnd, fetchedAt: now };
        return vnd;
      }
    } catch {
      // Try next FX endpoint
    }
  }

  if (fxCache.rate) return fxCache.rate;
  throw new Error('Không lấy được tỷ giá KRW -> VND');
}

/**
 * Fetch MapleLand meso average price (per 1,000,000 meso in KRW), % change,
 * and 7-day trend points from barotem.com (category 2382r1016) and convert to VND.
 */
export async function fetchGamebitMesoPrice() {
  const url = 'https://www.barotem.com/product/quote/2382r1016';
  const [res, krwToVnd] = await Promise.all([
    fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: 'https://www.barotem.com/product/lists/2382r1016'
      },
      body: 'page=1'
    }),
    getKrwToVndRate()
  ]);

  const json = await res.json();
  const view = json?.view || '';
  if (json?.code !== 200 || !view) {
    throw new Error('Không lấy được dữ liệu giá từ barotem.com');
  }

  // Parse price per 1M meso in KRW (prefer data-pay for precision, fallback to <strong>1,816</strong>)
  let pricePer1MKrw = null;
  const payMatch = view.match(/data-pay="([\d.]+)"/);
  if (payMatch) {
    const perMeso = Number(payMatch[1]);
    if (Number.isFinite(perMeso) && perMeso > 0) {
      pricePer1MKrw = Math.round(perMeso * 1_000_000 * 100) / 100;
    }
  }
  if (!pricePer1MKrw) {
    const strongMatch = view.match(/product_quote_price[\s\S]*?<div>\s*<strong>([\d,]+)<\/strong>/);
    if (strongMatch) {
      pricePer1MKrw = Number(strongMatch[1].replace(/,/g, ''));
    }
  }
  if (!pricePer1MKrw || !Number.isFinite(pricePer1MKrw)) {
    throw new Error('Không phân tích được giá 1M oo từ barotem.com');
  }

  // Parse % change rate and direction (up / down)
  let changeRate = 0;
  const rateMatch = view.match(/product_quote_price[\s\S]*?product_quote_rate\s+(up|down)[^>]*>[\s\S]*?([\d.]+)%/);
  if (rateMatch) {
    const val = Number(rateMatch[2]);
    if (Number.isFinite(val)) {
      changeRate = rateMatch[1] === 'down' ? -val : val;
    }
  }

  // Parse 7-day trend points (28 slots, ~6h each)
  let history = [];
  const pointsMatch = view.match(/data-points="(\[\[[\s\S]*?\]\])"/);
  if (pointsMatch) {
    try {
      const rawPoints = JSON.parse(pointsMatch[1]);
      if (Array.isArray(rawPoints)) {
        const total = rawPoints.length;
        const nowMs = Date.now();
        history = rawPoints
          .filter(p => Array.isArray(p) && typeof p[1] === 'number' && p[1] > 0)
          .map((p, idx) => {
            // Each slot is roughly 6 hours across 7 days
            const ts = new Date(nowMs - (total - 1 - idx) * 6 * 3600 * 1000).toISOString();
            const krw = Math.round(p[1] * 100) / 100;
            return {
              time: ts,
              value: Math.round(krw * krwToVnd),
              krw
            };
          });
      }
    } catch {
      history = [];
    }
  }

  const pricePer100MKrw = Math.round(pricePer1MKrw * 100);
  const pricePer1MVnd = pricePer1MKrw * krwToVnd;

  return {
    pricePer100MKrw,
    pricePer1MKrw,
    pricePer1MVnd,
    krwToVnd,
    changeRate,
    history
  };
}
