'use strict';

require('dotenv').config();

function boolEnv(name, def = false) {
  const v = String(process.env[name] || '').toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  return def;
}

function numEnv(name, def = 0) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) ? v : def;
}

const config = {
  botToken: process.env.BOT_TOKEN || '',
  channelId: process.env.CHANNEL_ID || '',

  translate: {
    enabled: boolEnv('TRANSLATE_ENABLED', false),
    apiUrl: process.env.TRANSLATE_API_URL || 'https://libretranslate.de',
    apiKey: process.env.TRANSLATE_API_KEY || ''
  },

  bootstrap: {
    skipHistoryOnFirstRun: boolEnv('SKIP_HISTORY_ON_FIRST_RUN', false),
    maxItemAgeHours: numEnv('MAX_ITEM_AGE_HOURS', 0)
  },

  rate: {
    titleDedupWindowMinutes: numEnv('TITLE_DEDUP_WINDOW_MINUTES', 120),
    maxSendPerRun: numEnv('MAX_SEND_PER_RUN', 20),
    sendThrottleMs: numEnv('SEND_THROTTLE_MS', 1200)
  },

  twitter: {
    nitterBase: (process.env.NITTER_BASE || 'https://nitter.net').replace(/\/$/, '')
  },

  storePath: process.env.POSTED_PATH || require('path').join(__dirname, '..', 'posted.json')
};

module.exports = { config, boolEnv, numEnv };
