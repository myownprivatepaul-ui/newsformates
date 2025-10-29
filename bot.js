require('dotenv').config();
const Parser = require('rss-parser');
const axios = require('axios');
const cron = require('node-cron');
const TelegramBot = require('node-telegram-bot-api');
const { config } = require('./lib/config');
const { sleep, hashString } = require('./lib/utils');
const { containsCyrillic, normalizeTitleForKey, mapNitterToX, canonicalizeUrl } = require('./lib/normalize');
const { htmlScrapers } = require('./lib/scrapers');
const { createSender } = require('./lib/sender');
const { loadPostedStore } = require('./lib/store');

// Config
const BOT_TOKEN = config.botToken;
const CHANNEL_ID = config.channelId; // e.g. @my_channel or numeric id
if (!BOT_TOKEN || !CHANNEL_ID) {
  console.error('Missing BOT_TOKEN or CHANNEL_ID. Create a .env with BOT_TOKEN=... and CHANNEL_ID=...');
  process.exit(1);
}

// Translation config (optional)
const TRANSLATE_ENABLED = config.translate.enabled;
const TRANSLATE_API_URL = config.translate.apiUrl;
const TRANSLATE_API_KEY = config.translate.apiKey;

// Bootstrapping and age filters (optional)
const SKIP_HISTORY_ON_FIRST_RUN = config.bootstrap.skipHistoryOnFirstRun;
const MAX_ITEM_AGE_HOURS = config.bootstrap.maxItemAgeHours; // 0 = disabled
const TITLE_DEDUP_WINDOW_MINUTES = config.rate.titleDedupWindowMinutes;
const MAX_SEND_PER_RUN = config.rate.maxSendPerRun; // limit messages per minute run
const SEND_THROTTLE_MS = config.rate.sendThrottleMs; // delay between Telegram sends

// Nitter (Twitter/X) config (optional)
const NITTER_BASE = config.twitter.nitterBase;

// YouTube channels: add channel IDs here to mirror uploads
// Example: 'UCJ5v_MCY6GNUBTO8-D3XoAg' (YouTube channel_id)
const YT_CHANNEL_IDS = [
  // Add channel IDs here, e.g. 'UCxxxxxxxxxxxxxxxx'
  'UCWOA1ZGywLbqmigxE4Qlvuw', // Netflix
  'UCF9imwPMSGz4Vq1NiTWCC7g',
  'UC_976xMxPgzIa290Hqtk-9g',
  'UCq7OHvWO6Z3u-LztFdrcU-g',
  'UCFR6sruqEq52xEqjE84tq4A'
];

// Twitter/X usernames to mirror (via Nitter RSS)
// Example: 'Variety' (without @)
const TWITTER_USERNAMES = [
  // 'Variety',
  // 'THR',
  // 'DEADLINE',
];

// Sources: add RSS feeds here. For non-RSS sites, add custom scrapers below
// Each source can be a string (feed URL) or an object { feed, allow(item) }
// We use per-site allow filters to keep only "news" items.
const RSS_SOURCES = [
  {
    feed: 'https://deadline.com/feed/',
    allow: (item) => isNewsItem(item, 'deadline.com')
  },
  {
    feed: 'https://variety.com/feed/',
    allow: (item) => isNewsItem(item, 'variety.com')
  },
  {
    feed: 'https://www.hollywoodreporter.com/feed/',
    allow: (item) => isNewsItem(item, 'hollywoodreporter.com')
  }
];

// Expand with YouTube upload feeds
for (const chId of YT_CHANNEL_IDS) {
  const feed = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(chId)}`;
  RSS_SOURCES.push({
    feed,
    allow: (item) => isYouTubeVideo(item)
  });
}

// Expand with Twitter/X feeds via Nitter
for (const u of TWITTER_USERNAMES) {
  const feed = `${NITTER_BASE}/${encodeURIComponent(u)}/rss`;
  RSS_SOURCES.push({
    feed,
    allow: (item) => isTweetItem(item)
  });
}

// HTML scrapers are imported from lib/scrapers.js

// Storage for deduplication
// Use POSTED_PATH to keep history on cloud persistent disks (e.g., /data/posted.json)
const STORE_PATH = config.storePath;
const postedStore = loadPostedStore(STORE_PATH);
const postedIds = postedStore.set;

const bot = new TelegramBot(BOT_TOKEN, { polling: false });
const rssParser = new Parser({ timeout: 15000 });
let isRunning = false; // prevent overlapping runs

function normalizeItem(item) {
  const id = item.id || item.guid || item.link || item.url;
  const title = item.title || item.text || '';
  let url = item.link || item.url || '';
  // Map Nitter tweet URLs to x.com for better preview and durability
  url = mapNitterToX(url);
  // Canonicalize URL to improve de-duplication across sources
  const canonicalUrl = canonicalizeUrl(url);
  const publishedAt = item.isoDate || item.pubDate || item.publishedAt || undefined;
  const categories = Array.isArray(item.categories) ? item.categories : [];
  return { id, title: title.trim(), url, publishedAt, categories, canonicalUrl };
}

function isNewsItem(item, domain) {
  try {
    const u = new URL(item.url);
    const host = u.hostname.replace(/^www\./, '');
    const path = (u.pathname || '').toLowerCase();
    const cats = (item.categories || []).map(c => String(c).toLowerCase());

    // 1) If RSS categories include "news", accept
    if (cats.some(c => c === 'news' || c.includes(' news') || c.includes('news '))) return true;

    // 2) Common URL patterns for news sections
    // Accept /news/ or /category/news/ or /tag/news/
    if (path.includes('/news/')) return true;
    if (path.includes('/category/news')) return true;
    if (path.includes('/tag/news')) return true;

    // 3) Domain-specific heuristics (keep conservative)
    if (host.endsWith('variety.com')) {
      // Variety often uses /2025/..../ style; keep only if path contains /news-
      if (/\/news[-\//]/.test(path)) return true;
    }
    if (host.endsWith('hollywoodreporter.com')) {
      // THR commonly exposes /news/ in paths
      // already covered by /news/
    }
    if (host.endsWith('deadline.com')) {
      // Deadline may include /news/ or /breaking-news/
      if (path.includes('/breaking-news/')) return true;
    }

    return false;
  } catch {
    return false;
  }
}

function isYouTubeVideo(item) {
  try {
    const u = new URL(item.url);
    const host = u.hostname.replace(/^www\./, '');
    const path = (u.pathname || '').toLowerCase();
    // Accept only classic video links
    return host.endsWith('youtube.com') && path === '/watch' && u.searchParams.has('v');
  } catch {
    return false;
  }
}

function isTweetItem(item) {
  // Basic guard: must link to a tweet
  try {
    const u = new URL(item.url);
    const host = u.hostname.replace(/^www\./, '');
    const path = (u.pathname || '').toLowerCase();
    // Accept nitter or x.com tweet URLs
    if (host.endsWith('nitter.net')) {
      return /\/[^/]+\/status\/[0-9]+/.test(path);
    }
    if (host === 'x.com' || host === 'twitter.com') {
      return /\/[^/]+\/status\/[0-9]+/.test(path) || path.startsWith('/i/web/status/');
    }
  } catch {}
  return false;
}

async function fetchRssItems() {
  const tasks = RSS_SOURCES.map(source => {
    const feedUrl = typeof source === 'string' ? source : source.feed;
    const allow = typeof source === 'object' && typeof source.allow === 'function' ? source.allow : null;
    return (async () => {
      try {
        const feed = await rssParser.parseURL(feedUrl);
        const out = [];
        for (const it of feed.items || []) {
          const norm = normalizeItem(it);
          if (!allow || allow(norm)) out.push(norm);
        }
        return out;
      } catch (err) {
        console.error('RSS fetch failed:', feedUrl, err?.message || err);
        return [];
      }
    })();
  });
  const settled = await Promise.allSettled(tasks);
  const all = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && Array.isArray(s.value)) all.push(...s.value);
  }
  return all;
}

async function fetchHtmlItems() {
  const tasks = htmlScrapers.map(scraper => (async () => {
    try {
      const items = await scraper();
      return (items || []).map(normalizeItem);
    } catch (err) {
      console.error('HTML scraper failed:', err?.message || err);
      return [];
    }
  })());
  const settled = await Promise.allSettled(tasks);
  const all = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && Array.isArray(s.value)) all.push(...s.value);
  }
  return all;
}

async function translateToRussian(text) {
  if (!TRANSLATE_ENABLED) return text;
  if (!text || containsCyrillic(text)) return text; // already RU or empty
  try {
    const endpoint = new URL('/translate', TRANSLATE_API_URL).toString();
    const body = {
      q: text,
      source: 'auto',
      target: 'ru',
      format: 'text'
    };
    if (TRANSLATE_API_KEY) body.api_key = TRANSLATE_API_KEY;
    const res = await axios.post(endpoint, body, { timeout: 12000, headers: { 'Content-Type': 'application/json' } });
    const translated = res?.data?.translatedText || '';
    return translated || text;
  } catch (err) {
    console.error('Translation failed:', err?.message || err);
    return text;
  }
}

const sender = createSender({
  bot,
  channelId: CHANNEL_ID,
  rate: { maxSendPerRun: MAX_SEND_PER_RUN, sendThrottleMs: SEND_THROTTLE_MS, titleDedupWindowMinutes: TITLE_DEDUP_WINDOW_MINUTES },
  postedIds,
  normalizeTitleForKey,
  translateTitleIfNeeded: async (title) => {
    if (!TRANSLATE_ENABLED) return title;
    return translateToRussian(title);
  },
  saveStore: () => postedStore.save()
});

async function runOnce() {
  if (isRunning) return;
  isRunning = true;
  try {
    const [rss, html] = await Promise.all([fetchRssItems(), fetchHtmlItems()]);
    // Sort by time (desc) when available to prefer newest first
    let all = [...rss, ...html].filter(x => x && x.id && x.title && x.url);
    all.sort((a, b) => {
      const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return tb - ta;
    });
    // Apply age filter here (was inside sender before)
    if (MAX_ITEM_AGE_HOURS > 0) {
      const cutoff = Date.now() - MAX_ITEM_AGE_HOURS * 3600 * 1000;
      const next = [];
      for (const item of all) {
        const ts = item.publishedAt ? new Date(item.publishedAt).getTime() : undefined;
        if (ts && ts < cutoff) {
          if (item.id) postedIds.add(item.id);
          if (item.canonicalUrl) postedIds.add(`url:${item.canonicalUrl}`);
          continue;
        }
        next.push(item);
      }
      all = next;
    }
    const before = postedIds.size;
    await sender.sendToChannel(all);
    postedStore.save();
    const after = postedIds.size;
    console.log(`[${new Date().toISOString()}] Processed ${all.length} items, sent: ${after - before} new keys added`);
  } catch (err) {
    console.error('runOnce failed:', err?.message || err);
  } finally {
    isRunning = false;
  }
}

// Schedule: every 1 minute
cron.schedule('* * * * *', async () => {
  console.log(`[${new Date().toISOString()}] Running fetch...`);
  await runOnce();
});

// Run immediately at start, with optional bootstrap behavior
(async () => {
  try {
    if (postedIds.size === 0 && SKIP_HISTORY_ON_FIRST_RUN) {
      const [rss, html] = await Promise.all([fetchRssItems(), fetchHtmlItems()]);
      const all = [...rss, ...html].filter(x => x && x.id);
      for (const it of all) postedIds.add(it.id);
      postedStore.save();
      console.log('[bootstrap] History skipped: marked current items as seen.');
    } else {
      await runOnce();
    }
  } catch (err) {
    console.error(err);
  }
})();


