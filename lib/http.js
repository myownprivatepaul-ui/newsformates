'use strict';

const axios = require('axios');
const { sleep } = require('./utils');

async function httpGet(url, retries = 2, timeoutMs = 15000) {
  let lastErr = null;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await axios.get(url, {
        timeout: timeoutMs,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; rss-telegram-bot/1.0)' }
      });
      return res;
    } catch (err) {
      lastErr = err;
      await sleep(500 * (i + 1));
    }
  }
  throw lastErr;
}

module.exports = { httpGet };
