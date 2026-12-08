import { webhookCallback } from 'grammy';
import { createPriceBot } from '../src/bot.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
let handleUpdate = null;

function getHandler() {
  if (!token) {
    throw new Error('Missing TELEGRAM_BOT_TOKEN environment variable');
  }
  if (!handleUpdate) {
    const { bot } = createPriceBot(token, { serverless: true });
    handleUpdate = webhookCallback(bot, 'http');
  }
  return handleUpdate;
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('OK - Telegram Webhook Ready');
    return;
  }

  try {
    const fn = getHandler();
    await fn(req, res);
  } catch (err) {
    console.error('Webhook error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end('Internal Server Error');
    }
  }
}
