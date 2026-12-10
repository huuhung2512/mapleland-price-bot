const REST_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

/**
 * Execute a single Upstash Redis REST command.
 */
export async function redisCmd(...args) {
  if (!REST_URL || !REST_TOKEN) {
    throw new Error('Missing KV_REST_API_URL or KV_REST_API_TOKEN');
  }
  const res = await fetch(REST_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${REST_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(args)
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || `Redis HTTP ${res.status}`);
  }
  return data.result;
}

/**
 * Execute multiple Upstash Redis commands in one pipeline call.
 */
export async function redisPipeline(commands) {
  if (!REST_URL || !REST_TOKEN) {
    throw new Error('Missing KV_REST_API_URL or KV_REST_API_TOKEN');
  }
  const res = await fetch(`${REST_URL}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${REST_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(commands)
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Redis pipeline HTTP ${res.status}`);
  }
  return data.map(item => item.result);
}
