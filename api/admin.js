import { redisCmd, redisPipeline } from '../src/redis.js';
import { isAdminUser, verifyTelegramInitData } from '../src/telegram-auth.js';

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
    const userIds = await redisCmd('SMEMBERS', 'mpl:users');
    if (!Array.isArray(userIds) || userIds.length === 0) {
      res.statusCode = 200;
      res.end(JSON.stringify({ users: [] }));
      return;
    }

    const raws = await redisPipeline(userIds.map(id => ['GET', `mpl:user:${id}`]));
    const users = raws
      .filter(Boolean)
      .map(raw => JSON.parse(raw))
      .sort((a, b) => new Date(b.profile?.lastSeenAt || 0) - new Date(a.profile?.lastSeenAt || 0));

    res.statusCode = 200;
    res.end(JSON.stringify({ users }));
  } catch (err) {
    console.error('Admin API error:', err);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: err.message }));
  }
}
