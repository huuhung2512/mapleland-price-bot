import { redisPipeline } from './redis.js';

const MAX_EVENTS = 500;

/**
 * Append a realtime user activity event to the capped Redis list `mpl:events`.
 */
export async function logActivityEvent({
  uid,
  name = '',
  username = null,
  charName = '',
  source = 'bot',
  action = ''
}) {
  if (!uid || !action) return;
  const payload = JSON.stringify({
    ts: new Date().toISOString(),
    uid: Number(uid),
    name: String(name || '').slice(0, 60),
    username: username ? String(username).slice(0, 40) : null,
    charName: String(charName || '').slice(0, 60),
    source: source === 'app' ? 'app' : 'bot',
    action: String(action).trim().slice(0, 80)
  });

  try {
    await redisPipeline([
      ['LPUSH', 'mpl:events', payload],
      ['LTRIM', 'mpl:events', 0, MAX_EVENTS - 1]
    ]);
  } catch (err) {
    console.error('logActivityEvent error:', err.message);
  }
}
