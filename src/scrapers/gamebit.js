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
 * Fetch MapleLand meso price from gamebit.co.kr (unit: 1억메소 / 100M meso in KRW)
 * and convert 1,000,000 meso to KRW and VND.
 */
export async function fetchGamebitMesoPrice() {
  const url = 'https://gamebit.co.kr/mapleland';
  const [res, krwToVnd] = await Promise.all([fetchWithTimeout(url), getKrwToVndRate()]);
  const html = await res.text();

  // Match the mapleland row attributes: data-slug="mapleland" ... data-price="177579" ... data-rate="-0.8"
  const rowMatch = html.match(
    /data-slug="mapleland"[^>]*data-price="(\d+(?:\.\d+)?)"[^>]*data-raw-price="(\d+(?:\.\d+)?)"[^>]*data-rate="(-?\d+(?:\.\d+)?)"/
  );

  if (!rowMatch) {
    throw new Error('Không tìm thấy giá MapleLand trên gamebit.co.kr');
  }

  // Unit on gamebit for MapleLand is "1억메소/W" (100,000,000 meso per KRW)
  const pricePer100MKrw = Number(rowMatch[1]);
  const changeRate = Number(rowMatch[3]);
  const pricePer1MKrw = pricePer100MKrw / 100;
  const pricePer1MVnd = pricePer1MKrw * krwToVnd;

  return {
    pricePer100MKrw,
    pricePer1MKrw,
    pricePer1MVnd,
    krwToVnd,
    changeRate
  };
}
