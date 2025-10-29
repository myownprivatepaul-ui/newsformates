require('dotenv').config();
const fs = require('fs');
const path = require('path');
const Parser = require('rss-parser');
const axios = require('axios');
const cheerio = require('cheerio');
const cron = require('node-cron');
const TelegramBot = require('node-telegram-bot-api');

// Config
const BOT_TOKEN = process.env.BOT_TOKEN;
const CHANNEL_ID = process.env.CHANNEL_ID; // e.g. @my_channel or numeric id
if (!BOT_TOKEN || !CHANNEL_ID) {
  console.error('Missing BOT_TOKEN or CHANNEL_ID. Create a .env with BOT_TOKEN=... and CHANNEL_ID=...');
  process.exit(1);
}

// Translation config (optional)
const TRANSLATE_ENABLED = String(process.env.TRANSLATE_ENABLED || '').toLowerCase() === 'true';
const TRANSLATE_API_URL = process.env.TRANSLATE_API_URL || 'https://libretranslate.de';
const TRANSLATE_API_KEY = process.env.TRANSLATE_API_KEY || '';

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

// Optional: custom HTML scrapers for sites without RSS
// Each scraper returns array of { id, title, url, publishedAt? }
const htmlScrapers = [
  // async function exampleSiteScraper() {
  //   const { data } = await axios.get('https://example.com/news');
  //   const $ = cheerio.load(data);
  //   const items = [];
  //   $(".news-item").each((_, el) => {
  //     const a = $(el).find('a');
  //     const title = a.text().trim();
  //     const url = new URL(a.attr('href'), 'https://example.com').toString();
  //     const id = url; // or another stable id on page
  //     items.push({ id, title, url });
  //   });
  //   return items;
  // }
];

// Storage for deduplication
// Use POSTED_PATH to keep history on cloud persistent disks (e.g., /data/posted.json)
const STORE_PATH = process.env.POSTED_PATH || path.join(__dirname, 'posted.json');
function loadStore() {
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    return JSON.parse(raw);
  } catch {
    return { postedIds: [] };
  }
}
function saveStore(store) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

const store = loadStore();
const postedIds = new Set(store.postedIds || []);

const bot = new TelegramBot(BOT_TOKEN, { polling: false });
const rssParser = new Parser({ timeout: 15000 });

function normalizeItem(item) {
  const id = item.id || item.guid || item.link || item.url;
  const title = item.title || item.text || '';
  const url = item.link || item.url || '';
  const publishedAt = item.isoDate || item.pubDate || item.publishedAt || undefined;
  const categories = Array.isArray(item.categories) ? item.categories : [];
  return { id, title: title.trim(), url, publishedAt, categories };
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

async function fetchRssItems() {
  const all = [];
  for (const source of RSS_SOURCES) {
    const feedUrl = typeof source === 'string' ? source : source.feed;
    const allow = typeof source === 'object' && typeof source.allow === 'function' ? source.allow : null;
    try {
      const feed = await rssParser.parseURL(feedUrl);
      for (const it of feed.items || []) {
        const norm = normalizeItem(it);
        if (!allow || allow(norm)) {
          all.push(norm);
        }
      }
    } catch (err) {
      console.error('RSS fetch failed:', feedUrl, err?.message || err);
    }
  }
  return all;
}

async function fetchHtmlItems() {
  const all = [];
  for (const scraper of htmlScrapers) {
    try {
      const items = await scraper();
      for (const it of items || []) all.push(normalizeItem(it));
    } catch (err) {
      console.error('HTML scraper failed:', err?.message || err);
    }
  }
  return all;
}

function formatMessage(item) {
  const parts = [];
  if (item.title) parts.push(`📰 ${item.title}`);
  if (item.url) parts.push(item.url);
  return parts.join('\n');
}

function containsCyrillic(text) {
  return /[\u0400-\u04FF]/.test(text || '');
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

async function sendToChannel(items) {
  for (const item of items) {
    if (!item.id || postedIds.has(item.id)) continue;
    try {
      // Translate title to Russian if enabled
      if (item.title) {
        const ru = await translateToRussian(item.title);
        if (ru && ru !== item.title) item.title = ru;
      }
      const text = formatMessage(item);
      if (!text) continue;
      await bot.sendMessage(CHANNEL_ID, text, { disable_web_page_preview: false });
      postedIds.add(item.id);
    } catch (err) {
      console.error('Failed to send message:', err?.message || err);
    }
  }
  saveStore({ postedIds: Array.from(postedIds) });
}

async function runOnce() {
  const [rss, html] = await Promise.all([fetchRssItems(), fetchHtmlItems()]);
  // Sort by time (desc) when available to prefer newest first
  const all = [...rss, ...html].filter(x => x && x.id && x.title && x.url);
  all.sort((a, b) => {
    const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return tb - ta;
  });
  await sendToChannel(all);
}

// Schedule: every 1 minute
cron.schedule('* * * * *', async () => {
  console.log(`[${new Date().toISOString()}] Running fetch...`);
  await runOnce();
});

// Run immediately at start
runOnce().catch(err => console.error(err));


