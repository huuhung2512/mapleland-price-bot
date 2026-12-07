import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.resolve(__dirname, '../config.json');

const DEFAULT_CONFIG = {
  aliases: {},
  itemLabels: {},
  itemIds: [],
  mapName: '시간의 신전: 추억의 길1',
  mapDisplayName: 'Khu vực 1',
  watch: {
    enabled: false,
    intervalSeconds: 60,
    chatIds: []
  }
};

/**
 * Load bot configuration from config.json, creating defaults if missing.
 */
export function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    saveConfig(DEFAULT_CONFIG);
    return structuredClone(DEFAULT_CONFIG);
  }
  const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  const parsed = JSON.parse(raw);
  return {
    ...DEFAULT_CONFIG,
    ...parsed,
    watch: {
      ...DEFAULT_CONFIG.watch,
      ...(parsed.watch || {})
    }
  };
}

/**
 * Persist bot configuration to config.json.
 */
export function saveConfig(config) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2) + '\n', 'utf8');
}
