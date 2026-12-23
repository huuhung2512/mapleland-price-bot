import { Bot, InlineKeyboard } from 'grammy';
import { loadConfig, saveConfig } from './config.js';
import { redisCmd } from './redis.js';
import { buildCoinChartUrl } from './chart.js';
import { fetchItemChartPrice, parseItemId, searchItemChart } from './scrapers/itemchart.js';
import { fetchMashopMapPrice } from './scrapers/mashop.js';
import { fetchGamebitMesoPrice } from './scrapers/gamebit.js';
import {
  escapeHtml,
  formatAliasCard,
  formatFullReport,
  formatMapCard,
  formatMesoCard,
  formatNumber,
  formatPercent
} from './format.js';

const CACHE_TTL_MS = 15_000;

export const BOT_COMMANDS = [
  { command: 'check', description: 'Báo giá tổng hợp realtime' },
  { command: 'soso', description: 'Tỷ giá 1M oo → VNĐ (VD: /soso 25m)' },
  { command: 'bc', description: 'Tạo form báo cáo nhanh (VD: /bc 25m)' },
  { command: 'setname', description: 'Lưu tên nhân vật để báo cáo' },
  { command: 'chart', description: 'Xem biểu đồ giá (soso, map, dam...)' },
  { command: 'map', description: 'Chỉ số khu vực chợ lớn' },
  { command: 'dam', description: 'chiến viên đa (VD: dam 3)' },
  { command: 'lech', description: 'lếch đầu bếch' },
  { command: 'locloc', description: 'lắc đầu bắc premium' },
  { command: 'loc', description: 'lắc đầu bắc' },
  { command: 'hong', description: 'bink sờ ton (VD: hong 450)' },
  { command: 'huongdan', description: 'Hướng dẫn sử dụng (ghim)' }
];

const MINI_APP_URL = process.env.MINI_APP_URL || 'https://realtime-price-bot.vercel.app/?v=3';

const MAIN_KEYBOARD = {
  keyboard: [
    [{ text: '📊 Báo giá tổng hợp' }, { text: '💱 Tỷ giá (soso)' }],
    [{ text: '📈 Chart soso' }, { text: '📍 Chợ lớn' }],
    [{ text: '💎 Chiến viên đa' }, { text: '🧢 Lếch đầu bếch' }],
    [{ text: '✨ Lắc đầu bắc Pre' }, { text: '🗡 Lắc đầu bắc' }],
    [{ text: '🔮 Bink sờ ton' }, { text: '📖 Hướng dẫn' }]
  ],
  resize_keyboard: true,
  is_persistent: true
};

const TEXT_SHORTCUTS = {
  '📊 báo giá tổng hợp': { type: 'check' },
  'báo giá tổng hợp': { type: 'check' },
  '💱 tỷ giá (soso)': { type: 'soso' },
  'tỷ giá (soso)': { type: 'soso' },
  '📈 chart soso': { type: 'chart', key: 'soso' },
  '📍 chợ lớn': { type: 'map' },
  'chợ lớn': { type: 'map' },
  '💎 chiến viên đa': { type: 'alias', key: 'dam' },
  'chiến viên đa': { type: 'alias', key: 'dam' },
  '🧢 lếch đầu bếch': { type: 'alias', key: 'lech' },
  'lếch đầu bếch': { type: 'alias', key: 'lech' },
  '✨ lắc đầu bắc pre': { type: 'alias', key: 'locloc' },
  'lắc đầu bắc pre': { type: 'alias', key: 'locloc' },
  '🗡 lắc đầu bắc': { type: 'alias', key: 'loc' },
  'lắc đầu bắc': { type: 'alias', key: 'loc' },
  '🔮 bink sờ ton': { type: 'alias', key: 'hong' },
  'bink sờ ton': { type: 'alias', key: 'hong' },
  '📖 hướng dẫn': { type: 'tutorial' }
};

/**
 * Parse a user-entered meso amount string like "25m", "25.5", "25,000,000" into raw oo.
 * Numbers <= 10000 without suffix are treated as millions (e.g. "25" -> 25,000,000).
 */
function parseMesoInput(raw) {
  if (!raw) return null;
  const cleaned = String(raw).trim().toLowerCase().replace(/,/g, '').replace(/\s+/g, '');
  if (!cleaned) return null;
  const mMatch = cleaned.match(/^(\d+(?:\.\d+)?)m$/);
  if (mMatch) return Math.round(Number(mMatch[1]) * 1_000_000);
  const kMatch = cleaned.match(/^(\d+(?:\.\d+)?)k$/);
  if (kMatch) return Math.round(Number(kMatch[1]) * 1_000);
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num <= 10_000 ? Math.round(num * 1_000_000) : Math.round(num);
}

const MAP_ICON_URL = 'https://maplestory.io/api/gms/188/mob/8200001/icon?resize=3';

function getItemIconUrl(itemId) {
  return `https://maplestory.io/api/GMS/200/item/${itemId}/icon?resize=4`;
}

function makeRefreshKeyboard(refreshData, includeAllButton = true, chartData = null) {
  const kb = new InlineKeyboard().text('🔄 Làm mới', refreshData);
  if (chartData) {
    kb.text('📈 Chart', chartData);
  }
  if (includeAllButton) {
    kb.text('📊 Tất cả', 'refresh:check');
  }
  return kb;
}

/**
 * Create and configure a Grammy Bot instance with all price-check commands.
 */
export function createPriceBot(token, { serverless = false } = {}) {
  const config = loadConfig();

  const adminUserIds = new Set(
    (process.env.ADMIN_USER_IDS || '')
      .split(',')
      .map(s => Number(s.trim()))
      .filter(n => Number.isFinite(n) && n !== 0)
  );

  function isAdmin(ctx) {
    if (adminUserIds.size === 0) return true;
    return Boolean(ctx.from?.id && adminUserIds.has(ctx.from.id));
  }

  const itemCache = new Map();
  const mapCache = new Map();
  let mesoCache = { value: null, at: 0 };
  let customRateCache = { value: null, at: 0 };

  async function getCustomRateCached(bypassCache = false) {
    if (!bypassCache && customRateCache.at > 0 && Date.now() - customRateCache.at < CACHE_TTL_MS) {
      return customRateCache.value;
    }
    try {
      const raw = await redisCmd('GET', 'mpl:settings');
      const val = raw ? JSON.parse(raw)?.customRate1MVnd || null : null;
      const num = typeof val === 'number' && val > 0 ? val : null;
      customRateCache = { value: num, at: Date.now() };
      return num;
    } catch {
      return customRateCache.value;
    }
  }

  async function getItemCached(id, bypassCache = false) {
    const hit = itemCache.get(id);
    if (!bypassCache && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
    const value = await fetchItemChartPrice(id);
    itemCache.set(id, { value, at: Date.now() });
    return value;
  }

  async function getMapCached(mapName, bypassCache = false) {
    const hit = mapCache.get(mapName);
    if (!bypassCache && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
    const value = await fetchMashopMapPrice(mapName);
    mapCache.set(mapName, { value, at: Date.now() });
    return value;
  }

  async function getMesoCached(bypassCache = false) {
    if (!bypassCache && mesoCache.value && Date.now() - mesoCache.at < CACHE_TTL_MS) return mesoCache.value;
    const value = await fetchGamebitMesoPrice();
    mesoCache = { value, at: Date.now() };
    return value;
  }

  function getItemAliasMap() {
    const map = new Map();
    for (const [alias, info] of Object.entries(config.aliases || {})) {
      for (const id of info.itemIds || []) {
        if (!map.has(id)) map.set(id, alias);
      }
    }
    return map;
  }

  async function fetchAllPrices(overrideMapName, bypassCache = false) {
    const targetMap = overrideMapName || config.mapName;
    const mapDisplayName = overrideMapName ? overrideMapName : config.mapDisplayName || targetMap;
    const aliasMap = getItemAliasMap();
    const itemPromises = config.itemIds.map(async id => {
      const alias = aliasMap.get(id) || null;
      const displayName = config.itemLabels?.[id] || null;
      try {
        const value = await getItemCached(id, bypassCache);
        return { status: 'fulfilled', id, alias, displayName, value };
      } catch (reason) {
        return { status: 'rejected', id, alias, displayName, reason };
      }
    });

    const [itemResults, [mapResult, mesoResult], customRate1MVnd] = await Promise.all([
      Promise.all(itemPromises),
      Promise.allSettled([getMapCached(targetMap, bypassCache), getMesoCached(bypassCache)]),
      getCustomRateCached(bypassCache)
    ]);

    return { itemResults, mapResult, mesoResult, mapName: targetMap, mapDisplayName, customRate1MVnd };
  }

  const TUTORIAL_TEXT = [
    `📖 <b>HƯỚNG DẪN SỬ DỤNG BOT</b>`,
    ``,
    `<b>1. Check giá nhanh (gõ có hoặc không có /):</b>`,
    `<blockquote>` +
      `<tg-emoji emoji-id="6111389904137101932">💎</tg-emoji> <code>dam</code> — chiến viên đa\n` +
      `<tg-emoji emoji-id="6111467308037709820">🧢</tg-emoji> <code>lech</code> — lếch đầu bếch\n` +
      `<tg-emoji emoji-id="6111453057336223376">✨</tg-emoji> <code>locloc</code> — lắc đầu bắc premium\n` +
      `<tg-emoji emoji-id="6111500104407982196">🗡</tg-emoji> <code>loc</code> — lắc đầu bắc\n` +
      `<tg-emoji emoji-id="6111908465603519833">🔮</tg-emoji> <code>hong</code> — bink sờ ton\n` +
      `📍 <code>/map</code> — giá giao dịch gần nhất chợ lớn\n` +
      `📊 <code>/check</code> — xem báo giá tổng hợp tất cả` +
      `</blockquote>`,
    ``,
    `<b>2. Quy đổi tiền &amp; tính số lượng nhanh:</b>`,
    `<blockquote>` +
      `• <code>soso</code> — xem tỷ giá 1M oo → VNĐ\n` +
      `• <code>soso 25</code> hoặc <code>soso 25m</code> — quy đổi 25M oo ra VNĐ\n` +
      `• <code>dam 3</code> / <code>hong 450</code> — nhân giá theo số lượng → oo &amp; VNĐ` +
      `</blockquote>`,
    ``,
    `<b>3. Xem biểu đồ giá (Chart kiểu Coin):</b>`,
    `<blockquote>` +
      `• <code>/chart</code> (hoặc <code>/chart soso</code>) — biểu đồ 7 ngày soso\n` +
      `• <code>/chart map</code> — biểu đồ theo giờ chợ lớn\n` +
      `• <code>/chart dam</code> (hoặc <code>lech</code>, <code>locloc</code>, <code>loc</code>, <code>hong</code>)` +
      `</blockquote>`,
    ``,
    `<b>4. Tạo nhanh form Báo Cáo &amp; Mini App:</b>`,
    `<blockquote>` +
      `• <code>/setname 개독의삶</code> — lưu tên nhân vật (chỉ cần nhập 1 lần)\n` +
      `• <code>bc 25m</code> (hoặc <code>/bc 25000000</code>) — xuất form 3 dòng chạm 1 phát để copy\n` +
      `• Bấm nút <b>Open App</b> ở góc dưới bên trái để mở bảng giá trực quan, lưu tên nhân vật, xem chart tương tác &amp; theo dõi ngày/tuần.` +
      `</blockquote>`
  ].join('\n');

  async function replyCheck(ctx) {
    const waitMsg = await ctx.reply('⏳ Đang lấy giá realtime...');
    try {
      const data = await fetchAllPrices();
      const report = formatFullReport(data);
      await ctx.api.editMessageText(ctx.chat.id, waitMsg.message_id, report, {
        parse_mode: 'HTML',
        reply_markup: makeRefreshKeyboard('refresh:check', false),
        link_preview_options: { is_disabled: true }
      });
    } catch (err) {
      await ctx.api.editMessageText(
        ctx.chat.id,
        waitMsg.message_id,
        `❌ Lỗi khi lấy giá: ${escapeHtml(err.message)}`,
        { parse_mode: 'HTML' }
      );
    }
  }

  async function replyMesoPrice(ctx, amountArg = '') {
    try {
      const [g, customRate] = await Promise.all([getMesoCached(), getCustomRateCached()]);
      const rawOo = parseMesoInput(amountArg);
      const millions = rawOo ? rawOo / 1_000_000 : null;
      await ctx.reply(formatMesoCard(g, customRate, millions), {
        parse_mode: 'HTML',
        reply_markup: makeRefreshKeyboard('refresh:soso', true, 'chart:soso')
      });
    } catch (err) {
      await ctx.reply(`❌ Lỗi: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  }

  async function replyMapPrice(ctx, arg = '') {
    const targetMap = arg || config.mapName;
    const shownMap = arg ? arg : config.mapDisplayName || targetMap;
    try {
      const m = await getMapCached(targetMap);
      const caption = formatMapCard(m, arg ? m.mapName : shownMap);
      const reply_markup = makeRefreshKeyboard('refresh:map', true, arg ? null : 'chart:map');
      if (!arg) {
        try {
          await ctx.replyWithPhoto(MAP_ICON_URL, { caption, parse_mode: 'HTML', reply_markup });
          return;
        } catch {
          // Fallback to text if photo upload fails
        }
      }
      await ctx.reply(caption, { parse_mode: 'HTML', reply_markup });
    } catch (err) {
      await ctx.reply(`❌ Lỗi: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  }

  async function replyAliasPrice(ctx, aliasKey, qtyArg = '') {
    const entry = config.aliases?.[aliasKey];
    if (!entry || !entry.itemIds?.length) {
      return ctx.reply(`❌ Chưa cấu hình dữ liệu cho lệnh <code>${escapeHtml(aliasKey)}</code>.`, {
        parse_mode: 'HTML'
      });
    }
    const parsedQty = Number(String(qtyArg || '').replace(/,/g, '').trim());
    const qty = Number.isFinite(parsedQty) && parsedQty >= 1 ? Math.round(parsedQty) : 1;

    const [results, customRate, mesoRes] = await Promise.all([
      Promise.allSettled(entry.itemIds.map(id => getItemCached(id))),
      getCustomRateCached(),
      getMesoCached().catch(() => null)
    ]);
    const effectiveRate = customRate || (mesoRes ? Math.round(mesoRes.pricePer1MVnd) : 0);
    const caption = formatAliasCard(aliasKey, entry.label, results, entry.itemIds, config.itemLabels, qty, effectiveRate);
    const reply_markup = makeRefreshKeyboard(`refresh:alias:${aliasKey}`, true, `chart:alias:${aliasKey}`);
    const primaryId = entry.itemIds[0];
    try {
      await ctx.replyWithPhoto(getItemIconUrl(primaryId), {
        caption,
        parse_mode: 'HTML',
        reply_markup
      });
    } catch {
      await ctx.reply(caption, {
        parse_mode: 'HTML',
        reply_markup,
        link_preview_options: { is_disabled: true }
      });
    }
  }

  async function replySetName(ctx, nameArg = '') {
    const name = String(nameArg || '').trim().slice(0, 60);
    if (!name) {
      return ctx.reply('⚠️ Nhập tên nhân vật. VD: <code>/setname 개독의삶</code>', { parse_mode: 'HTML' });
    }
    const uid = ctx.from?.id;
    if (!uid) return;
    try {
      const userKey = `mpl:user:${uid}`;
      const existingRaw = await redisCmd('GET', userKey);
      const existing = existingRaw ? JSON.parse(existingRaw) : {};
      const nowIso = new Date().toISOString();
      const record = {
        ...existing,
        profile: {
          ...(existing.profile || {}),
          id: uid,
          username: ctx.from.username || existing.profile?.username || null,
          firstName: ctx.from.first_name || existing.profile?.firstName || '',
          lastName: ctx.from.last_name || existing.profile?.lastName || '',
          firstSeenAt: existing.profile?.firstSeenAt || nowIso,
          lastSeenAt: nowIso,
          usedBot: true
        },
        characterName: name,
        kpiTarget: existing.kpiTarget || 60_000_000,
        dailyLogs: existing.dailyLogs || {},
        entries: Array.isArray(existing.entries) ? existing.entries : [],
        updatedAt: nowIso
      };
      await Promise.all([
        redisCmd('SADD', 'mpl:users', String(uid)),
        redisCmd('SET', userKey, JSON.stringify(record))
      ]);
      await ctx.reply(
        `✅ Đã lưu tên nhân vật: <b>${escapeHtml(name)}</b>\nGiờ bạn có thể gõ <code>bc 25m</code> để tạo báo cáo ngay!`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      await ctx.reply(`❌ Lỗi lưu tên nhân vật: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  }

  async function replyQuickReport(ctx, amountArg = '') {
    const rawOo = parseMesoInput(amountArg);
    if (!rawOo) {
      return ctx.reply('⚠️ Nhập số tiền cần báo cáo. VD: <code>bc 25m</code> hoặc <code>/bc 25000000</code>', {
        parse_mode: 'HTML'
      });
    }
    let charName = '';
    if (ctx.from?.id) {
      try {
        const raw = await redisCmd('GET', `mpl:user:${ctx.from.id}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.characterName) charName = String(parsed.characterName).trim();
        }
      } catch {}
    }
    if (!charName) {
      return ctx.reply(
        `⚠️ Bạn chưa cấu hình <b>Tên nhân vật</b>!\nHãy gõ: <code>/setname TênNhânVật</code> (VD: <code>/setname 개독의삶</code>) rồi dùng lại lệnh <code>bc</code> nhé.`,
        { parse_mode: 'HTML' }
      );
    }
    const vnDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
    const [mm, dd] = vnDate.split('-');
    const reportText = [
      `Ngày tháng : ${mm}/${dd}`,
      `Nhân vật đã chơi : ${charName}`,
      `MESO : ${formatNumber(rawOo)}`
    ].join('\n');

    await ctx.reply(
      `📋 <b>BÁO CÁO NGÀY ${escapeHtml(mm)}/${escapeHtml(dd)}</b>\n<blockquote>${escapeHtml(reportText)}</blockquote>`,
      {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[{ text: '📋 Copy báo cáo', copy_text: { text: reportText } }]]
        }
      }
    );
  }

  async function replyTutorial(ctx, shouldPin = true) {
    const isPrivate = ctx.chat?.type === 'private';
    const sent = await ctx.reply(TUTORIAL_TEXT, {
      parse_mode: 'HTML',
      reply_markup: isPrivate
        ? MAIN_KEYBOARD
        : new InlineKeyboard().webApp('📱 Open App', MINI_APP_URL)
    });
    if (shouldPin && isPrivate && sent?.message_id) {
      await ctx.api.pinChatMessage(ctx.chat.id, sent.message_id, { disable_notification: true }).catch(() => {});
    }
  }

  async function replyChart(ctx, target) {
    const key = String(target || 'soso').trim().toLowerCase();
    try {
      if (key === 'soso' || key === 'meso') {
        const g = await getMesoCached();
        const chartUrl = buildCoinChartUrl({
          title: 'SOSO (1M oo -> VND) · 7D',
          points: g.history || [],
          unit: 'VND'
        });
        if (!chartUrl) {
          return ctx.reply('ℹ️ Chưa đủ dữ liệu để vẽ biểu đồ soso.');
        }
        return ctx.replyWithPhoto(chartUrl, {
          caption: formatMesoCard(g),
          parse_mode: 'HTML',
          reply_markup: makeRefreshKeyboard('refresh:soso', true)
        });
      }

      if (key === 'map' || key === 'cholon') {
        const m = await getMapCached(config.mapName);
        const shownMap = config.mapDisplayName || config.mapName;
        const chartUrl = buildCoinChartUrl({
          title: `${shownMap.toUpperCase()} · HOURLY`,
          points: m.history || [],
          unit: 'oo'
        });
        if (!chartUrl) {
          return ctx.reply('ℹ️ Chưa đủ dữ liệu theo giờ để vẽ biểu đồ khu vực.');
        }
        return ctx.replyWithPhoto(chartUrl, {
          caption: formatMapCard(m, shownMap),
          parse_mode: 'HTML',
          reply_markup: makeRefreshKeyboard('refresh:map', true)
        });
      }

      const aliasKey = key.startsWith('alias:') ? key.slice('alias:'.length) : key;
      const entry = config.aliases?.[aliasKey];
      if (!entry?.itemIds?.length) {
        return ctx.reply(
          '⚠️ Dùng: <code>/chart soso</code>, <code>/chart map</code>, hoặc <code>/chart dam</code> / <code>lech</code> / <code>locloc</code> / <code>loc</code> / <code>hong</code>',
          { parse_mode: 'HTML' }
        );
      }

      const primaryId = entry.itemIds[0];
      const [itemData, histRaw] = await Promise.all([
        getItemCached(primaryId),
        redisCmd('GET', 'mpl:item_hist').catch(() => null)
      ]);
      let points = Array.isArray(itemData.history) ? [...itemData.history] : [];
      if (points.length < 3 && histRaw) {
        try {
          const stored = JSON.parse(histRaw);
          if (Array.isArray(stored?.[primaryId]) && stored[primaryId].length > points.length) {
            points = stored[primaryId];
          }
        } catch {}
      }
      if (points.length < 2 && typeof itemData.previousPrice === 'number' && itemData.previousPrice > 0) {
        points = [
          { time: new Date(Date.now() - 24 * 3600 * 1000).toISOString(), value: itemData.previousPrice },
          { time: new Date().toISOString(), value: itemData.price }
        ];
      }

      const label = config.itemLabels?.[primaryId] || entry.label;
      const chartUrl = buildCoinChartUrl({
        title: `${aliasKey.toUpperCase()} · ${label}`,
        points,
        unit: 'oo'
      });
      if (!chartUrl) {
        return ctx.reply(`ℹ️ Đang tích lũy thêm mốc dữ liệu để vẽ chart cho <b>${escapeHtml(label)}</b>.`, {
          parse_mode: 'HTML'
        });
      }
      const caption = formatAliasCard(
        aliasKey,
        entry.label,
        [{ status: 'fulfilled', value: itemData }],
        [primaryId],
        config.itemLabels
      );
      return ctx.replyWithPhoto(chartUrl, {
        caption,
        parse_mode: 'HTML',
        reply_markup: makeRefreshKeyboard(`refresh:alias:${aliasKey}`, true)
      });
    } catch (err) {
      return ctx.reply(`❌ Lỗi vẽ biểu đồ: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  }

  const bot = new Bot(token);

  // Track every Telegram user in parallel with the handler so replies stay fast
  bot.use(async (ctx, next) => {
    const u = ctx.from;
    let trackPromise = null;
    if (u && !u.is_bot && u.id) {
      const cmdText = (ctx.message?.text || ctx.callbackQuery?.data || '').trim().slice(0, 40);
      const userKey = `mpl:user:${u.id}`;
      const nowIso = new Date().toISOString();
      trackPromise = (async () => {
        try {
          const existingRaw = await redisCmd('GET', userKey);
          const existing = existingRaw ? JSON.parse(existingRaw) : null;
          const prevProfile = existing?.profile || {};
          const record = {
            ...(existing || {}),
            profile: {
              id: u.id,
              username: u.username || prevProfile.username || null,
              firstName: u.first_name || prevProfile.firstName || '',
              lastName: u.last_name || prevProfile.lastName || '',
              firstSeenAt: prevProfile.firstSeenAt || nowIso,
              lastSeenAt: nowIso,
              usedBot: true,
              usedApp: Boolean(prevProfile.usedApp),
              botUses: (prevProfile.botUses || 0) + 1,
              lastCommand: cmdText || prevProfile.lastCommand || ''
            },
            characterName: existing?.characterName || '',
            kpiTarget: existing?.kpiTarget || 60_000_000,
            dailyLogs: existing?.dailyLogs || {},
            entries: Array.isArray(existing?.entries) ? existing.entries : [],
            updatedAt: existing?.updatedAt || null
          };
          await Promise.all([
            redisCmd('SADD', 'mpl:users', String(u.id)),
            redisCmd('SET', userKey, JSON.stringify(record))
          ]);
        } catch (err) {
          console.error('Bot user tracking error:', err.message);
        }
      })();
    }
    try {
      await next();
    } finally {
      if (trackPromise) await trackPromise;
    }
  });

  bot.command(['start', 'help', 'huongdan'], ctx => replyTutorial(ctx, true));

  bot.command(['check', 'gia'], replyCheck);
  bot.command(['meso', 'soso'], ctx => replyMesoPrice(ctx, ctx.match?.trim() || ''));
  bot.command('bc', ctx => replyQuickReport(ctx, ctx.match?.trim() || ''));
  bot.command('setname', ctx => replySetName(ctx, ctx.match?.trim() || ''));
  bot.command('map', ctx => replyMapPrice(ctx, ctx.match?.trim() || ''));
  bot.command('chart', ctx => replyChart(ctx, ctx.match?.trim() || 'soso'));

  bot.command('pinall', async ctx => {
    if (!isAdmin(ctx)) {
      return ctx.reply('⛔ Lệnh này chỉ dành cho quản trị viên.');
    }
    const statusMsg = await ctx.reply('⏳ Đang gửi & ghim hướng dẫn cho tất cả user...');
    try {
      const userIds = await redisCmd('SMEMBERS', 'mpl:users');
      if (!Array.isArray(userIds) || userIds.length === 0) {
        return ctx.api.editMessageText(ctx.chat.id, statusMsg.message_id, '📭 Chưa có user nào trong danh sách.');
      }
      let okCount = 0;
      let failCount = 0;
      for (const uid of userIds) {
        try {
          const sent = await ctx.api.sendMessage(Number(uid), TUTORIAL_TEXT, {
            parse_mode: 'HTML',
            reply_markup: MAIN_KEYBOARD
          });
          if (sent?.message_id) {
            await ctx.api.pinChatMessage(Number(uid), sent.message_id, { disable_notification: true }).catch(() => {});
          }
          okCount++;
        } catch {
          failCount++;
        }
      }
      await ctx.api.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        `✅ Đã gửi & ghim hướng dẫn cho <b>${okCount}/${userIds.length}</b> user${failCount ? ` (${failCount} user đã chặn bot hoặc chưa start)` : ''}.`,
        { parse_mode: 'HTML' }
      );
    } catch (err) {
      await ctx.api.editMessageText(
        ctx.chat.id,
        statusMsg.message_id,
        `❌ Lỗi: ${escapeHtml(err.message)}`,
        { parse_mode: 'HTML' }
      );
    }
  });

  for (const aliasKey of Object.keys(config.aliases || {})) {
    bot.command(aliasKey, ctx => replyAliasPrice(ctx, aliasKey, ctx.match?.trim() || ''));
  }

  bot.command('items', async ctx => {
    if (config.itemIds.length === 0) {
      return ctx.reply('📭 Danh sách đang trống.');
    }
    const lines = config.itemIds.map(id => {
      const label = config.itemLabels?.[id];
      return label ? `🔹 <b>${escapeHtml(label)}</b> (<code>${escapeHtml(id)}</code>)` : `🔹 <code>${escapeHtml(id)}</code>`;
    });
    await ctx.reply(`📋 <b>DANH MỤC THEO DÕI</b>\n<blockquote>${lines.join('\n')}</blockquote>`, {
      parse_mode: 'HTML'
    });
  });

  bot.command('additem', async ctx => {
    if (serverless) {
      return ctx.reply('ℹ️ Chế độ Serverless không hỗ trợ sửa config trực tiếp. Hãy sửa trong `config.json`.');
    }
    if (!isAdmin(ctx)) {
      return ctx.reply('⛔ Chỉ Admin mới có quyền thêm/xóa mục.');
    }
    const input = ctx.match?.trim();
    if (!input) {
      return ctx.reply('⚠️ Nhập ID hoặc link. VD: <code>/additem 2049100</code>', { parse_mode: 'HTML' });
    }
    let itemId = parseItemId(input);
    if (!itemId) {
      const ids = await searchItemChart(input, 5);
      if (ids.length === 0) {
        return ctx.reply(`❌ Không tìm thấy mã nào khớp với "${escapeHtml(input)}".`, { parse_mode: 'HTML' });
      }
      itemId = ids[0];
    }
    const info = await fetchItemChartPrice(itemId);
    if (!config.itemIds.includes(itemId)) {
      config.itemIds.push(itemId);
      saveConfig(config);
    }
    await ctx.reply(
      `✅ Đã thêm <b>${escapeHtml(info.name)}</b> (<code>${itemId}</code>)\nGiá hiện tại: <b>${formatNumber(info.price)}</b> oo${formatPercent(info.changePercent)}`,
      { parse_mode: 'HTML' }
    );
  });

  bot.command('removeitem', async ctx => {
    if (serverless) {
      return ctx.reply('ℹ️ Chế độ Serverless không hỗ trợ sửa config trực tiếp.');
    }
    if (!isAdmin(ctx)) {
      return ctx.reply('⛔ Chỉ Admin mới có quyền thêm/xóa mục.');
    }
    const itemId = parseItemId(ctx.match?.trim());
    if (!itemId) {
      return ctx.reply('⚠️ Nhập ID cần xóa. VD: <code>/removeitem 2049100</code>', { parse_mode: 'HTML' });
    }
    const before = config.itemIds.length;
    config.itemIds = config.itemIds.filter(id => id !== itemId);
    saveConfig(config);
    if (config.itemIds.length === before) {
      return ctx.reply(`ℹ️ Mã <code>${escapeHtml(itemId)}</code> không có trong danh sách.`, { parse_mode: 'HTML' });
    }
    await ctx.reply(`🗑 Đã xóa mã <code>${escapeHtml(itemId)}</code> khỏi danh sách.`, { parse_mode: 'HTML' });
  });

  async function editCardMessage(ctx, text, reply_markup) {
    const isPhoto = Boolean(ctx.callbackQuery?.message?.photo);
    if (isPhoto) {
      return ctx.editMessageCaption({
        caption: text,
        parse_mode: 'HTML',
        reply_markup
      });
    }
    return ctx.editMessageText(text, {
      parse_mode: 'HTML',
      reply_markup,
      link_preview_options: { is_disabled: true }
    });
  }

  bot.callbackQuery(/^refresh:(.+)$/, async ctx => {
    const action = ctx.match[1];
    try {
      if (action === 'check') {
        const data = await fetchAllPrices(undefined, true);
        const report = formatFullReport(data);
        const kb = makeRefreshKeyboard('refresh:check', false);
        if (ctx.callbackQuery?.message?.photo) {
          await ctx.reply(report, {
            parse_mode: 'HTML',
            reply_markup: kb,
            link_preview_options: { is_disabled: true }
          });
        } else {
          await editCardMessage(ctx, report, kb);
        }
      } else if (action === 'soso') {
        const [g, customRate] = await Promise.all([getMesoCached(true), getCustomRateCached(true)]);
        await editCardMessage(ctx, formatMesoCard(g, customRate), makeRefreshKeyboard('refresh:soso', true, 'chart:soso'));
      } else if (action === 'map') {
        const m = await getMapCached(config.mapName, true);
        const shownMap = config.mapDisplayName || config.mapName;
        await editCardMessage(ctx, formatMapCard(m, shownMap), makeRefreshKeyboard('refresh:map', true, 'chart:map'));
      } else if (action.startsWith('alias:')) {
        const aliasKey = action.slice('alias:'.length);
        const entry = config.aliases?.[aliasKey];
        if (entry?.itemIds?.length) {
          const [results, customRate, mesoRes] = await Promise.all([
            Promise.allSettled(entry.itemIds.map(id => getItemCached(id, true))),
            getCustomRateCached(true),
            getMesoCached().catch(() => null)
          ]);
          const effectiveRate = customRate || (mesoRes ? Math.round(mesoRes.pricePer1MVnd) : 0);
          await editCardMessage(
            ctx,
            formatAliasCard(aliasKey, entry.label, results, entry.itemIds, config.itemLabels, 1, effectiveRate),
            makeRefreshKeyboard(`refresh:alias:${aliasKey}`, true, `chart:alias:${aliasKey}`)
          );
        }
      }
      await ctx.answerCallbackQuery({ text: '✅ Đã cập nhật!' });
    } catch (err) {
      // Ignore "message is not modified" error when price hasn't changed
      if (String(err.message || '').includes('message is not modified')) {
        await ctx.answerCallbackQuery({ text: '👌 Giá chưa thay đổi' });
      } else {
        await ctx.answerCallbackQuery({ text: '❌ Lỗi cập nhật, thử lại sau', show_alert: false });
      }
    }
  });

  bot.callbackQuery(/^chart:(.+)$/, async ctx => {
    const target = ctx.match[1];
    await ctx.answerCallbackQuery({ text: '📈 Đang vẽ biểu đồ...' }).catch(() => {});
    await replyChart(ctx, target);
  });

  bot.on('message:text', async ctx => {
    const rawText = ctx.message.text.trim();
    const text = rawText.toLowerCase();
    const shortcut = TEXT_SHORTCUTS[text];
    if (shortcut) {
      if (shortcut.type === 'check') return replyCheck(ctx);
      if (shortcut.type === 'soso') return replyMesoPrice(ctx);
      if (shortcut.type === 'map') return replyMapPrice(ctx);
      if (shortcut.type === 'chart') return replyChart(ctx, shortcut.key);
      if (shortcut.type === 'tutorial') return replyTutorial(ctx, true);
      if (shortcut.type === 'alias') return replyAliasPrice(ctx, shortcut.key);
    }

    const parts = rawText.split(/\s+/);
    const cmd = parts[0]?.toLowerCase();
    const arg = parts.slice(1).join(' ');

    if (cmd === 'soso' || cmd === 'meso') {
      return replyMesoPrice(ctx, arg);
    }
    if (cmd === 'bc') {
      return replyQuickReport(ctx, arg);
    }
    if (cmd === 'setname') {
      return replySetName(ctx, arg);
    }
    if (cmd === 'chart') {
      return replyChart(ctx, arg || 'soso');
    }
    if (config.aliases?.[cmd]) {
      return replyAliasPrice(ctx, cmd, arg);
    }
  });

  bot.catch(err => {
    console.error('Telegram bot error:', err.error || err);
  });

  return { bot, config, fetchAllPrices };
}
