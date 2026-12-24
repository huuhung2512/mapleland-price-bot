import crypto from 'node:crypto';
import { redisCmd, redisPipeline } from '../src/redis.js';
import { isAdminUser, verifyTelegramInitData } from '../src/telegram-auth.js';

function isAuthorizedDashboardRequest(req) {
  // 1. Check X-Admin-Key against ADMIN_DASHBOARD_KEY env var
  const expectedKey = process.env.ADMIN_DASHBOARD_KEY || '';
  const providedKey = String(req.headers['x-admin-key'] || '');
  if (expectedKey && providedKey) {
    const a = Buffer.from(expectedKey);
    const b = Buffer.from(providedKey);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }

  // 2. Fallback: Telegram WebApp initData for Admin user
  const initData = req.headers['x-telegram-init-data'];
  if (initData) {
    const user = verifyTelegramInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
    if (user?.id && isAdminUser(user.id)) return true;
  }

  return false;
}

function getVnHour(isoStr) {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return -1;
  // VN is UTC+7
  return (d.getUTCHours() + 7) % 24;
}

function getVnDateStr(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

function normalizeAction(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return 'unknown';
  if (s.startsWith('app:')) return s;
  if (s.startsWith('refresh:')) return s;
  if (s.startsWith('chart:')) return s;
  const first = s.split(/\s+/)[0];
  return first.slice(0, 24);
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (!isAuthorizedDashboardRequest(req)) {
    res.statusCode = 401;
    res.end(JSON.stringify({ error: 'Unauthorized: invalid admin key' }));
    return;
  }

  try {
    const [userIds, rawEvents, settingsRaw] = await Promise.all([
      redisCmd('SMEMBERS', 'mpl:users'),
      redisCmd('LRANGE', 'mpl:events', 0, 299),
      redisCmd('GET', 'mpl:settings')
    ]);

    let customRate1MVnd = null;
    if (settingsRaw) {
      try {
        customRate1MVnd = JSON.parse(settingsRaw)?.customRate1MVnd || null;
      } catch {}
    }

    let users = [];
    if (Array.isArray(userIds) && userIds.length > 0) {
      const raws = await redisPipeline(userIds.map(id => ['GET', `mpl:user:${id}`]));
      users = raws
        .filter(Boolean)
        .map(raw => JSON.parse(raw))
        .sort((a, b) => new Date(b.profile?.lastSeenAt || 0) - new Date(a.profile?.lastSeenAt || 0));
    }

    const events = (Array.isArray(rawEvents) ? rawEvents : [])
      .map(raw => {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    // 24-hour distribution (VN time)
    const hourly = Array(24).fill(0);
    const actionCounts = new Map();
    const todayVn = getVnDateStr();
    const activeTodayUids = new Set();

    for (const ev of events) {
      const h = getVnHour(ev.ts);
      if (h >= 0 && h < 24) hourly[h]++;
      const key = normalizeAction(ev.action);
      actionCounts.set(key, (actionCounts.get(key) || 0) + 1);
      if (ev.ts && getVnDateStr(new Date(ev.ts)) === todayVn) {
        activeTodayUids.add(ev.uid);
      }
    }

    // Also include users whose profile.lastSeenAt is today even before event logging started
    for (const u of users) {
      if (u.profile?.lastSeenAt && getVnDateStr(new Date(u.profile.lastSeenAt)) === todayVn) {
        activeTodayUids.add(u.profile.id);
      }
    }

    const topActions = [...actionCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([action, count]) => ({ action, count }));

    res.statusCode = 200;
    res.end(
      JSON.stringify({
        serverTime: new Date().toISOString(),
        customRate1MVnd,
        stats: {
          totalUsers: users.length,
          activeToday: activeTodayUids.size,
          totalEvents: events.length
        },
        hourly,
        topActions,
        users,
        events
      })
    );
  } catch (err) {
    console.error('Dashboard API error:', err);
    res.statusCode = 500;
    res.end(JSON.stringify({ error: err.message }));
  }
}
