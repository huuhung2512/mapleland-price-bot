import { Bot } from 'grammy';
import { loadConfig, saveConfig } from './config.js';
import { fetchItemChartPrice, parseItemId, searchItemChart } from './scrapers/itemchart.js';
import { fetchMashopMapPrice } from './scrapers/mashop.js';
import { fetchGamebitMesoPrice } from './scrapers/gamebit.js';
import { escapeHtml, formatFullReport, formatNumber, formatPercent, formatVnTime } from './format.js';

const CACHE_TTL_MS = 15_000;

export const BOT_COMMANDS = [
  { command: 'check', description: 'Báo giá tổng hợp realtime' },
  { command: 'dam', description: 'chiến viên đa' },
  { command: 'lech', description: 'lếch đầu bếch' },
  { command: 'locloc', description: 'lắc đầu bắc premium' },
  { command: 'loc', description: 'lắc đầu bắc' },
  { command: 'hong', description: 'bink sờ ton' },
  { command: 'soso', description: 'Quy đổi 1,000,000 oo → VNĐ' },
  { command: 'map', description: 'Chỉ số trung bình khu vực' },
  { command: 'help', description: 'Hướng dẫn sử dụng' }
];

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

  async function getItemCached(id) {
    const hit = itemCache.get(id);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
    const value = await fetchItemChartPrice(id);
    itemCache.set(id, { value, at: Date.now() });
    return value;
  }

  async function getMapCached(mapName) {
    const hit = mapCache.get(mapName);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
    const value = await fetchMashopMapPrice(mapName);
    mapCache.set(mapName, { value, at: Date.now() });
    return value;
  }

  async function getMesoCached() {
    if (mesoCache.value && Date.now() - mesoCache.at < CACHE_TTL_MS) return mesoCache.value;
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

  async function fetchAllPrices(overrideMapName) {
    const targetMap = overrideMapName || config.mapName;
    const mapDisplayName = overrideMapName ? overrideMapName : config.mapDisplayName || targetMap;
    const aliasMap = getItemAliasMap();
    const itemPromises = config.itemIds.map(async id => {
      const alias = aliasMap.get(id) || null;
      const displayName = config.itemLabels?.[id] || null;
      try {
        const value = await getItemCached(id);
        return { status: 'fulfilled', id, alias, displayName, value };
      } catch (reason) {
        return { status: 'rejected', id, alias, displayName, reason };
      }
    });

    const [itemResults, [mapResult, mesoResult]] = await Promise.all([
      Promise.all(itemPromises),
      Promise.allSettled([getMapCached(targetMap), getMesoCached()])
    ]);

    return { itemResults, mapResult, mesoResult, mapName: targetMap, mapDisplayName };
  }

  const HELP_TEXT = [
    `📊 <b>Realtime Price Monitor</b>`,
    ``,
    `<b>Lệnh nhanh (có hoặc không có dấu /):</b>`,
    `• <code>dam</code> — chiến viên đa`,
    `• <code>lech</code> — lếch đầu bếch`,
    `• <code>locloc</code> — lắc đầu bắc premium`,
    `• <code>loc</code> — lắc đầu bắc`,
    `• <code>hong</code> — bink sờ ton`,
    `• <code>soso</code> — Quy đổi 1,000,000 oo → VNĐ`,
    ``,
    `<b>Lệnh tổng hợp &amp; Khu vực:</b>`,
    `• /check (hoặc /gia) — Báo giá tổng hợp realtime`,
    `• /map [tên] — Chỉ số trung bình khu vực`,
    `• /items — Xem danh sách mã đang theo dõi`
  ].join('\n');

  async function replyMesoPrice(ctx) {
    try {
      const g = await getMesoCached();
      const msg = [
        `💱 <b>Quy đổi tỷ giá (soso)</b>`,
        `• Mốc 100M oo: <b>${formatNumber(g.pricePer100MKrw)} KRW</b>${formatPercent(g.changeRate)}`,
        `• <b>1,000,000 oo</b> ≈ <b>${formatNumber(Math.round(g.pricePer1MVnd))} VNĐ</b> (${g.pricePer1MKrw.toFixed(2)} KRW)`,
        `• <i>Tỷ giá: 1 KRW ≈ ${g.krwToVnd.toFixed(2)} VNĐ</i>`
      ].join('\n');
      await ctx.reply(msg, { parse_mode: 'HTML' });
    } catch (err) {
      await ctx.reply(`❌ Lỗi: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  }

  async function replyAliasPrice(ctx, aliasKey) {
    const entry = config.aliases?.[aliasKey];
    if (!entry || !entry.itemIds?.length) {
      return ctx.reply(`❌ Chưa cấu hình dữ liệu cho lệnh <code>${escapeHtml(aliasKey)}</code>.`, {
        parse_mode: 'HTML'
      });
    }
    const results = await Promise.allSettled(entry.itemIds.map(id => getItemCached(id)));
    const lines = [`📦 <b>${escapeHtml(aliasKey)}</b> — ${escapeHtml(entry.label)}`];
    for (let i = 0; i < results.length; i++) {
      const res = results[i];
      const id = entry.itemIds[i];
      if (res.status === 'fulfilled') {
        const it = res.value;
        const label = config.itemLabels?.[id] || it.name;
        lines.push(
          `• <b>${escapeHtml(label)}</b>: <b>${formatNumber(it.price)}</b> oo${formatPercent(it.changePercent)}`
        );
      } else {
        lines.push(`• Mã <code>${escapeHtml(id)}</code>: ❌ ${escapeHtml(res.reason?.message || 'Lỗi tải dữ liệu')}`);
      }
    }
    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true }
    });
  }

  const bot = new Bot(token);

  bot.command(['start', 'help'], ctx => ctx.reply(HELP_TEXT, { parse_mode: 'HTML' }));

  bot.command(['check', 'gia'], async ctx => {
    const waitMsg = await ctx.reply('⏳ Đang lấy giá realtime...');
    try {
      const data = await fetchAllPrices();
      const report = formatFullReport(data);
      await ctx.api.editMessageText(ctx.chat.id, waitMsg.message_id, report, {
        parse_mode: 'HTML',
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
  });

  bot.command(['meso', 'soso'], replyMesoPrice);

  for (const aliasKey of Object.keys(config.aliases || {})) {
    bot.command(aliasKey, ctx => replyAliasPrice(ctx, aliasKey));
  }

  bot.command('map', async ctx => {
    const arg = ctx.match?.trim();
    const targetMap = arg || config.mapName;
    const shownMap = arg ? arg : config.mapDisplayName || targetMap;
    try {
      const m = await getMapCached(targetMap);
      const msg = [`📍 <b>Chỉ số khu vực</b>`, `• Khu vực: <b>${escapeHtml(arg ? m.mapName : shownMap)}</b>`];
      if (m.lastTrade) {
        const side = m.lastTrade.tradeType === 'BUY' ? 'Mua' : 'Bán';
        msg.push(
          `• Vừa giao dịch: <b>${formatNumber(m.lastTrade.price)}</b> oo (${side}, lúc ${escapeHtml(formatVnTime(m.lastTrade.time))})`
        );
      }
      if (m.latestPrice !== null) {
        msg.push(
          `• TB giờ gần nhất: <b>${formatNumber(m.latestPrice)}</b> oo (${m.latestTradeCount} GD)`
        );
        msg.push(`• TB ${m.sampleHours}h gần nhất: <b>${formatNumber(m.avg24hPrice)}</b> oo`);
      }
      await ctx.reply(msg.join('\n'), { parse_mode: 'HTML' });
    } catch (err) {
      await ctx.reply(`❌ Lỗi: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  });

  bot.command('items', async ctx => {
    if (config.itemIds.length === 0) {
      return ctx.reply('📭 Danh sách đang trống.');
    }
    const lines = ['📋 <b>Danh sách mã đang theo dõi:</b>'];
    for (const id of config.itemIds) {
      const label = config.itemLabels?.[id];
      lines.push(label ? `• <b>${escapeHtml(label)}</b> (<code>${escapeHtml(id)}</code>)` : `• <code>${escapeHtml(id)}</code>`);
    }
    await ctx.reply(lines.join('\n'), { parse_mode: 'HTML' });
  });

  bot.command('additem', async ctx => {
    if (serverless) {
      return ctx.reply('ℹ️ Chế độ Vercel Serverless không hỗ trợ sửa config trực tiếp. Hãy sửa trong GitHub `config.json`.');
    }
    if (!isAdmin(ctx)) {
      return ctx.reply('⛔ Chỉ Admin mới có quyền thêm/xóa item.');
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
      return ctx.reply('ℹ️ Chế độ Vercel Serverless không hỗ trợ sửa config trực tiếp.');
    }
    if (!isAdmin(ctx)) {
      return ctx.reply('⛔ Chỉ Admin mới có quyền thêm/xóa item.');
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

  bot.on('message:text', async ctx => {
    const text = ctx.message.text.trim().toLowerCase();
    if (text === 'soso' || text === 'meso') {
      return replyMesoPrice(ctx);
    }
    if (config.aliases?.[text]) {
      return replyAliasPrice(ctx, text);
    }
  });

  bot.catch(err => {
    console.error('Telegram bot error:', err.error || err);
  });

  return { bot, config, fetchAllPrices };
}
