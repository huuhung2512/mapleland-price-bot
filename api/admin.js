import { redisCmd, redisPipeline } from '../src/redis.js';
import { isAdminUser, verifyTelegramInitData } from '../src/telegram-auth.js';

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  const initData = req.headers['x-telegram-init-data'];
  const user = verifyTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  if (!user?.id) {
    res.statusCode = 401;
    res.end(JSON.stringify({ error: 'Unauthorized' }));
    return;
  }

  if (!isAdminUser(user.id)) {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: 'Forbidden: admin only' }));
    return;
  }

  try {
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const rawRate = body.customRate1MVnd;
      const customRate1MVnd =
        rawRate === null || rawRate === '' || rawRate === undefined
          ? null
          : Number.isFinite(Number(rawRate)) && Number(rawRate) > 0
            ? Math.round(Number(rawRate))
            : null;
      await redisCmd('SET', 'mpl:settings', JSON.stringify({ customRate1MVnd }));
      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, customRate1MVnd }));
      return;
    }

    const [userIds, settingsRaw] = await Promise.all([
      redisCmd('SMEMBERS', 'mpl:users'),
      redisCmd('GET', 'mpl:settings')
    ]);

    let customRate1MVnd = null;
    if (settingsRaw) {
      try {
        customRate1MVnd = JSON.parse(settingsRaw)?.customRate1MVnd || null;
      } catch {}
    }

    if (!Array.isArray(userIds) || userIds.length === 0) {
      res.statusCode = 200;
      res.end(JSON.stringify({ users: [], customRate1MVnd }));
      return;
    }

    const raws = await redisPipeline(userIds.map(id => ['GET', `mpl:user:${id}`]));
    const users = raws
      .filter(Boolean)
      .map(raw => JSON.parse(raw))
      .sort((a, b) => new Date(b.profile?.lastSeenAt || 0) - new Date(a.profile?.lastSeenAt || 0));

    res.statusCode = 200;
    res.end(JSON.stringify({ users, customRate1MVnd }));
  } catch (err) {
    console.error('Admin API error:', err);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: err.message }));
  }
}
