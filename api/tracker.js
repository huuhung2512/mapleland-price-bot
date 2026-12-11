import { redisCmd } from '../src/redis.js';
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
    res.end(JSON.stringify({ error: 'Unauthorized: open inside Telegram Mini App' }));
    return;
  }

  const userKey = `mpl:user:${user.id}`;
  const nowIso = new Date().toISOString();

  try {
    const existingRaw = await redisCmd('GET', userKey);
    const existing = existingRaw ? JSON.parse(existingRaw) : null;

    const profile = {
      id: user.id,
      username: user.username || null,
      firstName: user.first_name || '',
      lastName: user.last_name || '',
      firstSeenAt: existing?.profile?.firstSeenAt || nowIso,
      lastSeenAt: nowIso
    };

    if (req.method === 'GET') {
      const record = {
        profile,
        characterName: existing?.characterName || '',
        kpiTarget: existing?.kpiTarget || 60_000_000,
        entries: Array.isArray(existing?.entries) ? existing.entries : [],
        updatedAt: existing?.updatedAt || null
      };
      await Promise.all([
        redisCmd('SADD', 'mpl:users', String(user.id)),
        redisCmd('SET', userKey, JSON.stringify(record))
      ]);
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          characterName: record.characterName,
          kpiTarget: record.kpiTarget,
          entries: record.entries,
          updatedAt: record.updatedAt,
          isAdmin: isAdminUser(user.id)
        })
      );
      return;
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const characterName =
        typeof body.characterName === 'string' ? body.characterName.trim().slice(0, 60) : existing?.characterName || '';
      const kpiTarget =
        Number.isFinite(Number(body.kpiTarget)) && Number(body.kpiTarget) >= 1_000_000
          ? Math.round(Number(body.kpiTarget))
          : existing?.kpiTarget || 60_000_000;
      const entries = Array.isArray(body.entries) ? body.entries.slice(-500) : existing?.entries || [];
      const updatedAt = typeof body.updatedAt === 'string' ? body.updatedAt : nowIso;

      const record = { profile, characterName, kpiTarget, entries, updatedAt };
      await Promise.all([
        redisCmd('SADD', 'mpl:users', String(user.id)),
        redisCmd('SET', userKey, JSON.stringify(record))
      ]);

      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, characterName, kpiTarget, entries, updatedAt }));
      return;
    }

    res.statusCode = 405;
    res.end(JSON.stringify({ error: 'Method not allowed' }));
  } catch (err) {
    console.error('Tracker API error:', err);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: err.message }));
  }
}
