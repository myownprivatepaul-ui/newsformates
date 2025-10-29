'use strict';

const { sleep, hashString } = require('./utils');

function createSender({ bot, channelId, rate, postedIds, normalizeTitleForKey, translateTitleIfNeeded, saveStore }) {
  let lastSendAtMs = 0;

  async function sendToChannel(items) {
    const batchSeen = new Set();
    let sentCount = 0;
    for (const item of items) {
      if (rate.maxSendPerRun > 0 && sentCount >= rate.maxSendPerRun) break;
      if (!item.id && !item.canonicalUrl) continue;
      const urlKey = item.canonicalUrl ? `url:${item.canonicalUrl}` : null;
      
      // Dedupe by id
      if (item.id && postedIds.has(item.id)) continue;
      
      // Dedupe by canonical URL
      if (urlKey && postedIds.has(urlKey)) continue;
      if (urlKey && batchSeen.has(urlKey)) continue;

      // Age filter is handled before calling sendToChannel, or pass it in item filter

      try {
        // Title-window dedupe
        if (rate.titleDedupWindowMinutes > 0 && item.title) {
          const tkey = normalizeTitleForKey(item.title);
          if (tkey && (postedIds.has(`t:${tkey}`) || batchSeen.has(`t:${tkey}`))) {
            if (item.id) postedIds.add(item.id);
            if (urlKey) postedIds.add(urlKey);
            continue;
          }
        }

        // Translate
        if (item.title) {
          const ru = await translateTitleIfNeeded(item.title);
          if (ru && ru !== item.title) item.title = ru;
        }

        // Build message
        const parts = [];
        if (item.title) parts.push(`📰 ${item.title.trim()}`);
        if (item.url) parts.push(item.url.trim());
        const text = parts.join('\n');
        if (!text) continue;

        // De-dup by final text: normalize aggressively (remove emojis, collapse whitespace, lowercase)
        const textNorm = text
          .toLowerCase()
          .replace(/[\u{1F300}-\u{1F9FF}]/gu, '') // remove emojis
          .replace(/\s+/g, ' ')
          .trim();
        const textKey = `text:${hashString(textNorm)}`;
        
        // DEBUG: log keys for duplicate detection
        console.log(`[dedupe-check] id=${item.id}, urlKey=${urlKey}, textKey=${textKey}, title="${item.title?.substring(0,50)}"`);
        console.log(`[dedupe-check] textNorm="${textNorm.substring(0,80)}", postedIds.has(textKey)=${postedIds.has(textKey)}, batchSeen.has(textKey)=${batchSeen.has(textKey)}`);
        
        if (postedIds.has(textKey) || batchSeen.has(textKey)) {
          console.log(`[dedupe-skip] Skipping duplicate by text: ${textKey}`);
          if (item.id) postedIds.add(item.id);
          if (urlKey) postedIds.add(urlKey);
          continue;
        }

        // Throttle
        const now = Date.now();
        const elapsed = now - lastSendAtMs;
        if (elapsed < rate.sendThrottleMs) await sleep(rate.sendThrottleMs - elapsed);

        // Escape special characters for Telegram API
        const safeTe = text.replace(/[^\x00-\x7F]/g, ''); // remove non-ASCII if needed
        await bot.sendMessage(channelId, text, { 
          disable_web_page_preview: false,
          parse_mode: undefined // ensure no parse mode conflicts
        });
        lastSendAtMs = Date.now();
        console.log(`[dedupe-sent] Posted with textKey=${textKey}, urlKey=${urlKey}, id=${item.id}`);
        
        // Mark as posted by all keys
        if (item.id) {
          postedIds.add(item.id);
        }
        if (urlKey) {
          postedIds.add(urlKey);
          batchSeen.add(urlKey);
        }
        if (rate.titleDedupWindowMinutes > 0 && item.title) {
          const tkey = normalizeTitleForKey(item.title);
          if (tkey) {
            postedIds.add(`t:${tkey}`);
            batchSeen.add(`t:${tkey}`);
          }
        }
        postedIds.add(textKey);
        batchSeen.add(textKey);
        sentCount++;
        console.log(`[dedupe-added] Added to postedIds: textKey=${textKey}, urlKey=${urlKey}, id=${item.id}, postedIds.size=${postedIds.size}`);
        
        // Force save after each message to prevent duplicates across runs
        if (saveStore) {
          saveStore();
          console.log(`[dedupe-saved] Called saveStore() after posting textKey=${textKey}`);
        }
      } catch (err) {
        const msg = err?.message || String(err);
        const retryAfter = err?.response?.body?.parameters?.retry_after || err?.response?.parameters?.retry_after;
        if (/429/.test(msg) || typeof retryAfter === 'number') {
          const waitSec = Number(retryAfter) || 35;
          await sleep(waitSec * 1000);
          lastSendAtMs = Date.now();
          continue;
        }
        // Log and continue on errors
        // eslint-disable-next-line no-console
        console.error('Failed to send message:', msg);
      }
    }
  }

  return { sendToChannel };
}

module.exports = { createSender };
