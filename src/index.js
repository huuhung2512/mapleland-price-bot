import 'dotenv/config';
import http from 'node:http';
import { BOT_COMMANDS, createPriceBot } from './bot.js';
import { saveConfig } from './config.js';
import { formatFullReport } from './format.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token || token === 'your_telegram_bot_token_here') {
  console.error('❌ Thiếu TELEGRAM_BOT_TOKEN trong file .env');
  process.exit(1);
}

const { bot, config, fetchAllPrices } = createPriceBot(token, { serverless: false });

if (process.env.TELEGRAM_CHAT_IDS) {
  const envIds = process.env.TELEGRAM_CHAT_IDS.split(',')
    .map(s => Number(s.trim()))
    .filter(n => Number.isFinite(n) && n !== 0);
  const merged = new Set([...(config.watch.chatIds || []), ...envIds]);
  config.watch.chatIds = [...merged];
  saveConfig(config);
}

function buildSnapshotKey(data) {
  const itemsKey = data.itemResults
    .map(r => (r.status === 'fulfilled' ? `${r.id}:${r.value.price}` : `${r.id}:err`))
    .join('|');
  const mapKey = data.mapResult.status === 'fulfilled' ? `${data.mapResult.value.latestPrice}` : 'err';
  const mesoKey = data.mesoResult.status === 'fulfilled' ? `${data.mesoResult.value.pricePer100MKrw}` : 'err';
  return `${itemsKey}__${mapKey}__${mesoKey}`;
}

let watchTimer = null;
let lastSnapshotKey = null;

async function runWatchTick() {
  if (!config.watch.enabled || config.watch.chatIds.length === 0) return;
  try {
    const data = await fetchAllPrices();
    const key = buildSnapshotKey(data);
    if (lastSnapshotKey !== null && key === lastSnapshotKey) return;
    const prefix = lastSnapshotKey === null ? '🔔 <b>Bắt đầu theo dõi giá realtime:</b>\n\n' : '🔔 <b>CẬP NHẬT GIÁ MỚI!</b>\n\n';
    lastSnapshotKey = key;
    const message = prefix + formatFullReport(data);
    for (const chatId of config.watch.chatIds) {
      await bot.api
        .sendMessage(chatId, message, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } })
        .catch(err => console.error(`Watch alert error (${chatId}):`, err.message));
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
    return ctx.reply(`✅ Đã bật theo dõi realtime (${config.watch.intervalSeconds}s/lần).`);
  }
  if (action === 'off') {
    config.watch.chatIds = config.watch.chatIds.filter(id => id !== ctx.chat.id);
    if (config.watch.chatIds.length === 0) config.watch.enabled = false;
    saveConfig(config);
    restartWatchLoop();
    return ctx.reply('⏹ Đã tắt theo dõi realtime.');
  }
  return ctx.reply('⚠️ Dùng <code>/watch on [giây]</code> hoặc <code>/watch off</code>.', { parse_mode: 'HTML' });
});

const port = Number(process.env.PORT || 3000);
http
  .createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('OK - Realtime Price Monitor is running');
  })
  .listen(port, () => {
    console.log(`🌐 Health check server listening on port ${port}`);
  });

if (process.env.ENABLE_POLLING !== 'true') {
  console.log('ℹ️ Bot đang chạy chế độ Webhook trên Vercel. Polling bị tắt (giữ HTTP health server để tránh rollback).');
} else {
  console.log('🚀 Realtime Price Monitor Bot đang khởi động (Polling mode)...');
  bot.api.setMyCommands(BOT_COMMANDS).catch(err => console.error('setMyCommands error:', err.message));
  restartWatchLoop();
  bot.start();
}
