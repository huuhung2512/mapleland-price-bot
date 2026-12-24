import { redisCmd } from '../src/redis.js';
import { logActivityEvent } from '../src/logger.js';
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

    const prevProfile = existing?.profile || {};
    const profile = {
      id: user.id,
      username: user.username || prevProfile.username || null,
      firstName: user.first_name || prevProfile.firstName || '',
      lastName: user.last_name || prevProfile.lastName || '',
      firstSeenAt: prevProfile.firstSeenAt || nowIso,
      lastSeenAt: nowIso,
      usedBot: Boolean(prevProfile.usedBot),
      usedApp: true,
      botUses: prevProfile.botUses || 0,
      lastCommand: prevProfile.lastCommand || ''
    };

    if (req.method === 'GET') {
      const record = {
        profile,
        characterName: existing?.characterName || '',
        kpiTarget: existing?.kpiTarget || 60_000_000,
        dailyLogs: existing?.dailyLogs && typeof existing.dailyLogs === 'object' ? existing.dailyLogs : {},
        entries: Array.isArray(existing?.entries) ? existing.entries : [],
        updatedAt: existing?.updatedAt || null
      };
      await Promise.all([
        redisCmd('SADD', 'mpl:users', String(user.id)),
        redisCmd('SET', userKey, JSON.stringify(record)),
        !prevProfile.lastSeenAt || Date.now() - Date.parse(prevProfile.lastSeenAt) > 120_000
          ? logActivityEvent({
              uid: user.id,
              name: [user.first_name, user.last_name].filter(Boolean).join(' '),
              username: user.username || prevProfile.username || null,
              charName: record.characterName,
              source: 'app',
              action: 'app:open'
            })
          : Promise.resolve()
      ]);
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          characterName: record.characterName,
          kpiTarget: record.kpiTarget,
          dailyLogs: record.dailyLogs,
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
      const dailyLogs =
        body.dailyLogs && typeof body.dailyLogs === 'object' && !Array.isArray(body.dailyLogs)
          ? body.dailyLogs
          : existing?.dailyLogs || {};
      const entries = Array.isArray(body.entries) ? body.entries.slice(-500) : existing?.entries || [];
      const updatedAt = nowIso;

      const record = { profile, characterName, kpiTarget, dailyLogs, entries, updatedAt };
      await Promise.all([
        redisCmd('SADD', 'mpl:users', String(user.id)),
        redisCmd('SET', userKey, JSON.stringify(record)),
        logActivityEvent({
          uid: user.id,
          name: [user.first_name, user.last_name].filter(Boolean).join(' '),
          username: user.username || prevProfile.username || null,
          charName: record.characterName,
          source: 'app',
          action: 'app:save'
        })
      ]);

      res.statusCode = 200;
      res.end(JSON.stringify({ ok: true, characterName, kpiTarget, dailyLogs, entries, updatedAt }));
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
