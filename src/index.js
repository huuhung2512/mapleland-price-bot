import 'dotenv/config';
import http from 'node:http';
import { Bot } from 'grammy';
import { loadConfig, saveConfig } from './config.js';
import { fetchItemChartPrice, parseItemId, searchItemChart } from './scrapers/itemchart.js';
import { fetchMashopMapPrice } from './scrapers/mashop.js';
import { fetchGamebitMesoPrice } from './scrapers/gamebit.js';
import { escapeHtml, formatFullReport, formatNumber, formatPercent } from './format.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token || token === 'your_telegram_bot_token_here') {
  console.error('❌ Thiếu TELEGRAM_BOT_TOKEN trong file .env');
  process.exit(1);
}

let config = loadConfig();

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

// 15-second in-memory cache to protect upstream sites under public traffic
const CACHE_TTL_MS = 15_000;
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

// Merge optional TELEGRAM_CHAT_IDS from .env
if (process.env.TELEGRAM_CHAT_IDS) {
  const envIds = process.env.TELEGRAM_CHAT_IDS.split(',')
    .map(s => Number(s.trim()))
    .filter(n => Number.isFinite(n) && n !== 0);
  const merged = new Set([...(config.watch.chatIds || []), ...envIds]);
  config.watch.chatIds = [...merged];
  saveConfig(config);
}

const bot = new Bot(token);

/**
 * Build a map of itemId -> alias name from config.aliases.
 */
function getItemAliasMap() {
  const map = new Map();
  for (const [alias, info] of Object.entries(config.aliases || {})) {
    for (const id of info.itemIds || []) {
      if (!map.has(id)) map.set(id, alias);
    }
  }
  return map;
}

/**
 * Fetch all 3 price sources concurrently.
 */
async function fetchAllPrices(overrideMapName) {
  const targetMap = overrideMapName || config.mapName;
  const aliasMap = getItemAliasMap();
  const itemPromises = config.itemIds.map(async id => {
    const alias = aliasMap.get(id) || null;
    try {
      const value = await getItemCached(id);
      return { status: 'fulfilled', id, alias, value };
    } catch (reason) {
      return { status: 'rejected', id, alias, reason };
    }
  });

  const [itemResults, [mapResult, mesoResult]] = await Promise.all([
    Promise.all(itemPromises),
    Promise.allSettled([getMapCached(targetMap), getMesoCached()])
  ]);

  return { itemResults, mapResult, mesoResult, mapName: targetMap };
}

function buildSnapshotKey(data) {
  const itemsKey = data.itemResults
    .map(r => (r.status === 'fulfilled' ? `${r.id}:${r.value.price}` : `${r.id}:err`))
    .join('|');
  const mapKey = data.mapResult.status === 'fulfilled' ? `${data.mapResult.value.latestPrice}` : 'err';
  const mesoKey = data.mesoResult.status === 'fulfilled' ? `${data.mesoResult.value.pricePer100MKrw}` : 'err';
  return `${itemsKey}__${mapKey}__${mesoKey}`;
}

const HELP_TEXT = [
  `🤖 <b>Bot Check Giá MapleLand Realtime</b>`,
  ``,
  `<b>Lệnh nhanh (gõ có hoặc không có dấu / đều được):</b>`,
  `• <code>dam</code> — 시간조각 (Thời Gian Phiến)`,
  `• <code>lech</code> — 투구민첩성주문서 (Scroll Nón DEX)`,
  `• <code>locloc</code> — 귀장식행운주문서 (Scroll Bông Tai LUK)`,
  `• <code>loc</code> — 단검공격력주문서 (Scroll Dao Găm ATK)`,
  `• <code>hong</code> — 행운의크리스탈원석 (Tinh Thạch LUK)`,
  `• <code>soso</code> — Giá 1 triệu oo → VNĐ (gamebit.co.kr)`,
  ``,
  `<b>Lệnh tổng hợp &amp; Map:</b>`,
  `• /check (hoặc /gia) — Check giá realtime cả 3 trang`,
  `• /map [tên map] — Check giá map trung bình (mặc định: <code>시간의 신전: 추억의 길1</code>)`,
  ``,
  `<b>Quản lý Item trên ItemChart:</b>`,
  `• /items — Xem danh sách item đang theo dõi`,
  `• /additem &lt;ID hoặc link&gt; — Thêm item`,
  `• /removeitem &lt;ID&gt; — Xóa item khỏi danh sách`,
  ``,
  `<b>Theo dõi tự động (Realtime Watch):</b>`,
  `• /watch on [giây] — Bật tự động báo khi giá thay đổi (mặc định 60s)`,
  `• /watch off — Tắt tự động báo`,
  `• /status — Xem cấu hình &amp; trạng thái hiện tại`
].join('\n');

async function replyMesoPrice(ctx) {
  try {
    const g = await getMesoCached();
    const msg = [
      `💰 <b>Giá oo MapleLand (soso)</b>`,
      `• 100M oo (1억): <b>${formatNumber(g.pricePer100MKrw)} KRW</b>${formatPercent(g.changeRate)}`,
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
    return ctx.reply(`❌ Chưa cấu hình item cho lệnh <code>${escapeHtml(aliasKey)}</code>.`, { parse_mode: 'HTML' });
  }
  const results = await Promise.allSettled(entry.itemIds.map(id => getItemCached(id)));
  const lines = [`🛒 <b>${escapeHtml(aliasKey)}</b> — ${escapeHtml(entry.label)}`];
  for (let i = 0; i < results.length; i++) {
    const res = results[i];
    const id = entry.itemIds[i];
    if (res.status === 'fulfilled') {
      const it = res.value;
      lines.push(
        `• <a href="${escapeHtml(it.url)}">${escapeHtml(it.name)}</a>: <b>${formatNumber(it.price)}</b> oo${formatPercent(it.changePercent)}`
      );
    } else {
      lines.push(`• ID <code>${escapeHtml(id)}</code>: ❌ ${escapeHtml(res.reason?.message || 'Lỗi tải dữ liệu')}`);
    }
  }
  await ctx.reply(lines.join('\n'), {
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true }
  });
}

bot.command(['start', 'help'], ctx => ctx.reply(HELP_TEXT, { parse_mode: 'HTML' }));

bot.command(['check', 'gia'], async ctx => {
  const waitMsg = await ctx.reply('⏳ Đang lấy giá realtime từ 3 trang...');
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

for (const aliasKey of ['dam', 'lech', 'locloc', 'loc', 'hong']) {
  bot.command(aliasKey, ctx => replyAliasPrice(ctx, aliasKey));
}

bot.command('map', async ctx => {
  const arg = ctx.match?.trim();
  const targetMap = arg || config.mapName;
  try {
    const m = await getMapCached(targetMap);
    const msg = [
      `🗺 <b>Giá Map Trung Bình (mashop.kr)</b>`,
      `• Map: <b>${escapeHtml(m.mapName)}</b>`,
      `• Giờ gần nhất: <b>${formatNumber(m.latestPrice)}</b> oo (${m.latestTradeCount} GD, lúc ${escapeHtml(m.latestTime)})`,
      `• Trung bình ${m.sampleHours}h gần nhất: <b>${formatNumber(m.avg24hPrice)}</b> oo`
    ].join('\n');
    await ctx.reply(msg, { parse_mode: 'HTML' });
  } catch (err) {
    await ctx.reply(`❌ Lỗi: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
  }
});

bot.command('items', async ctx => {
  if (config.itemIds.length === 0) {
    return ctx.reply('📭 Danh sách item đang trống. Dùng <code>/additem &lt;ID hoặc link&gt;</code> để thêm.', {
      parse_mode: 'HTML'
    });
  }
  const lines = ['📋 <b>Danh sách Item đang theo dõi:</b>'];
  for (const id of config.itemIds) {
    lines.push(`• <code>${escapeHtml(id)}</code> — https://itemchart.net/mapleland/catalog/items/${escapeHtml(id)}`);
  }
  await ctx.reply(lines.join('\n'), {
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true }
  });
});

bot.command('additem', async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.reply('⛔ Chỉ Admin mới có quyền thêm/xóa item.');
  }
  const input = ctx.match?.trim();
  if (!input) {
    return ctx.reply('⚠️ Nhập ID hoặc link itemchart.net. VD: <code>/additem 2049100</code>', {
      parse_mode: 'HTML'
    });
  }

  let itemId = parseItemId(input);
  if (!itemId) {
    // Try searching by keyword if user pasted item name
    try {
      const ids = await searchItemChart(input, 5);
      if (ids.length === 0) {
        return ctx.reply(`❌ Không tìm thấy item nào khớp với "${escapeHtml(input)}".`, { parse_mode: 'HTML' });
      }
      itemId = ids[0];
    } catch (err) {
      return ctx.reply(`❌ Lỗi tìm kiếm item: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
    }
  }

  try {
    const info = await fetchItemChartPrice(itemId);
    if (!config.itemIds.includes(itemId)) {
      config.itemIds.push(itemId);
      saveConfig(config);
    }
    await ctx.reply(
      `✅ Đã thêm <b>${escapeHtml(info.name)}</b> (<code>${itemId}</code>)\nGiá hiện tại: <b>${formatNumber(info.price)}</b> oo${formatPercent(info.changePercent)}`,
      { parse_mode: 'HTML' }
    );
  } catch (err) {
    await ctx.reply(`❌ Không thể lấy thông tin item <code>${escapeHtml(itemId)}</code>: ${escapeHtml(err.message)}`, {
      parse_mode: 'HTML'
    });
  }
});

bot.command('removeitem', async ctx => {
  if (!isAdmin(ctx)) {
    return ctx.reply('⛔ Chỉ Admin mới có quyền thêm/xóa item.');
  }
  const itemId = parseItemId(ctx.match?.trim());
  if (!itemId) {
    return ctx.reply('⚠️ Nhập ID item cần xóa. VD: <code>/removeitem 2049100</code>', { parse_mode: 'HTML' });
  }
  const before = config.itemIds.length;
  config.itemIds = config.itemIds.filter(id => id !== itemId);
  saveConfig(config);
  if (config.itemIds.length === before) {
    return ctx.reply(`ℹ️ Item <code>${escapeHtml(itemId)}</code> không có trong danh sách.`, { parse_mode: 'HTML' });
  }
  await ctx.reply(`🗑 Đã xóa item <code>${escapeHtml(itemId)}</code> khỏi danh sách.`, { parse_mode: 'HTML' });
});

let watchTimer = null;
let lastSnapshotKey = null;

async function runWatchTick() {
  if (!config.watch.enabled || config.watch.chatIds.length === 0) return;
  try {
    const data = await fetchAllPrices();
    const key = buildSnapshotKey(data);
    if (lastSnapshotKey !== null && key === lastSnapshotKey) {
      return; // No price change
    }
    const prefix = lastSnapshotKey === null ? '🔔 <b>Bắt đầu theo dõi giá realtime:</b>\n\n' : '🔔 <b>CẬP NHẬT GIÁ MỚI!</b>\n\n';
    lastSnapshotKey = key;
    const message = prefix + formatFullReport(data);

    for (const chatId of config.watch.chatIds) {
      try {
        await bot.api.sendMessage(chatId, message, {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true }
        });
      } catch (err) {
        console.error(`Failed to send watch alert to ${chatId}:`, err.message);
      }
    }
  } catch (err) {
    console.error('Watch tick error:', err.message);
  }
}

function restartWatchLoop() {
  if (watchTimer) {
    clearInterval(watchTimer);
    watchTimer = null;
  }
  if (!config.watch.enabled) return;
  const intervalMs = Math.max(15, config.watch.intervalSeconds) * 1000;
  watchTimer = setInterval(runWatchTick, intervalMs);
  runWatchTick();
}

bot.command('watch', async ctx => {
  const parts = (ctx.match || '').trim().split(/\s+/).filter(Boolean);
  const action = parts[0]?.toLowerCase();

  if (action === 'on') {
    const seconds = parts[1] ? Number(parts[1]) : config.watch.intervalSeconds;
    if (!Number.isFinite(seconds) || seconds < 15) {
      return ctx.reply('⚠️ Chu kỳ tối thiểu là 15 giây. VD: <code>/watch on 60</code>', { parse_mode: 'HTML' });
    }
    config.watch.enabled = true;
    config.watch.intervalSeconds = Math.round(seconds);
    if (!config.watch.chatIds.includes(ctx.chat.id)) {
      config.watch.chatIds.push(ctx.chat.id);
    }
    saveConfig(config);
    lastSnapshotKey = null;
    restartWatchLoop();
    return ctx.reply(
      `✅ Đã bật theo dõi realtime cho chat này (kiểm tra mỗi <b>${config.watch.intervalSeconds}s</b>, báo ngay khi có biến động giá).`,
      { parse_mode: 'HTML' }
    );
  }

  if (action === 'off') {
    config.watch.chatIds = config.watch.chatIds.filter(id => id !== ctx.chat.id);
    if (config.watch.chatIds.length === 0) {
      config.watch.enabled = false;
    }
    saveConfig(config);
    restartWatchLoop();
    return ctx.reply('⏹ Đã tắt theo dõi realtime cho chat này.');
  }

  return ctx.reply('⚠️ Dùng <code>/watch on [giây]</code> hoặc <code>/watch off</code>.', { parse_mode: 'HTML' });
});

bot.command('status', async ctx => {
  const statusLines = [
    `⚙️ <b>Trạng thái Bot</b>`,
    `• Chat ID hiện tại: <code>${ctx.chat.id}</code>`,
    `• Theo dõi tự động: <b>${config.watch.enabled ? 'BẬT' : 'TẮT'}</b> (${config.watch.intervalSeconds}s/lần)`,
    `• Map mặc định: <b>${escapeHtml(config.mapName)}</b>`,
    `• Số item theo dõi: <b>${config.itemIds.length}</b>`
  ];
  await ctx.reply(statusLines.join('\n'), { parse_mode: 'HTML' });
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

// Tiny HTTP server for Render/Koyeb/UptimeRobot health checks
const port = Number(process.env.PORT || 3000);
http
  .createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('OK - MapleLand Price Bot is running');
  })
  .listen(port, () => {
    console.log(`🌐 Health check server listening on port ${port}`);
  });

console.log('🚀 MapleLand Price Bot đang khởi động...');
bot.api
  .setMyCommands([
    { command: 'check', description: 'Check giá realtime cả 3 trang' },
    { command: 'dam', description: '시간조각 (Thời Gian Phiến)' },
    { command: 'lech', description: '투구민첩성주문서 (Scroll Nón DEX)' },
    { command: 'locloc', description: '귀장식행운주문서 (Scroll Bông Tai LUK)' },
    { command: 'loc', description: '단검공격력주문서 (Scroll Dao Găm ATK)' },
    { command: 'hong', description: '행운의크리스탈원석 (Tinh Thạch LUK)' },
    { command: 'soso', description: 'Giá 1,000,000 oo → VNĐ' },
    { command: 'map', description: 'Giá map trung bình (mashop.kr)' },
    { command: 'watch', description: 'Bật/tắt tự động báo giá (/watch on 60)' },
    { command: 'help', description: 'Hướng dẫn sử dụng' }
  ])
  .catch(err => console.error('setMyCommands error:', err.message));

restartWatchLoop();
bot.start();
