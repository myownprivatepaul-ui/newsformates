'use strict';

const axios = require('axios');
const Parser = require('rss-parser');
const cheerio = require('cheerio');

const rssParser = new Parser({ timeout: 15000 });

/**
 * Получает популярные твиты разными методами
 * @param {Object} options
 * @param {string} options.method - метод получения ('nitter', 'api', 'rss', 'scrape')
 * @param {number} options.minLikes - минимум лайков
 * @param {number} options.minRetweets - минимум ретвитов
 * @param {number} options.limit - максимум твитов
 * @param {number} options.maxAgeHours - максимальный возраст твита в часах
 */
async function fetchTrendingTweets({ method = 'nitter', minLikes = 10000, minRetweets = 1000, limit = 20, maxAgeHours = 24 }) {
  console.log(`📡 Метод получения: ${method}`);
  
  switch (method) {
    case 'nitter':
      return fetchViaMultipleNitterAccounts({ minLikes, minRetweets, limit, maxAgeHours });
    
    case 'api':
      return fetchViaTwitterAPI({ minLikes, minRetweets, limit, maxAgeHours });
    
    case 'scrape':
      return fetchViaNitterScraping({ minLikes, minRetweets, limit, maxAgeHours });
    
    case 'rss':
      return fetchViaRSS({ minLikes, minRetweets, limit, maxAgeHours });
    
    default:
      throw new Error(`Неизвестный метод: ${method}`);
  }
}

/**
 * Метод 1: Получение через Nitter RSS (ПАРАЛЛЕЛЬНО для скорости)
 * Мониторит несколько популярных аккаунтов и фильтрует по метрикам
 */
async function fetchViaMultipleNitterAccounts({ minLikes, minRetweets, limit, maxAgeHours }) {
  // Список популярных Twitter аккаунтов для мониторинга
  const popularAccounts = process.env.TWITTER_ACCOUNTS 
    ? process.env.TWITTER_ACCOUNTS.split(',').map(a => a.trim())
    : [
        'elonmusk',
        'BillGates',
        'BarackObama',
        'Cristiano',
        'justinbieber',
        'katyperry',
        'rihanna',
        'taylorswift13',
        'ladygaga',
        'TheEllenShow',
        'kanyewest',
        'KimKardashian',
        'selenagomez',
        'ArianaGrande',
        'beyonce'
      ];
  
  const nitterBase = process.env.NITTER_BASE || 'https://nitter.net';
  
  console.log(`📋 Мониторинг ${popularAccounts.length} аккаунтов через Nitter (параллельно)...`);
  
  const cutoffTime = maxAgeHours ? Date.now() - (maxAgeHours * 60 * 60 * 1000) : 0;
  
  // ПАРАЛЛЕЛЬНАЯ обработка для скорости!
  const fetchPromises = popularAccounts.map(async (account) => {
    try {
      const feedUrl = `${nitterBase}/${account}/rss`;
      const feed = await rssParser.parseURL(feedUrl);
      
      const tweets = [];
      for (const item of feed.items || []) {
        const tweet = parseTweetFromRSS(item);
        if (!tweet) continue;
        
        // Фильтр по времени
        if (tweet.publishedAt && cutoffTime) {
          const tweetTime = new Date(tweet.publishedAt).getTime();
          if (tweetTime < cutoffTime) continue;
        }
        
        // Фильтр по популярности (мягкий - RSS может не иметь точных метрик)
        if (tweet.likes >= minLikes * 0.1 || tweet.retweets >= minRetweets * 0.1) {
          tweets.push(tweet);
        }
      }
      
      if (tweets.length > 0) {
        console.log(`  ✓ @${account}: ${tweets.length} твитов`);
      }
      
      return tweets;
      
    } catch (err) {
      console.error(`  ✗ @${account}: ${err?.message}`);
      return [];
    }
  });
  
  // Ждем все параллельные запросы
  const results = await Promise.allSettled(fetchPromises);
  const allTweets = results
    .filter(r => r.status === 'fulfilled')
    .flatMap(r => r.value);
  
  console.log(`📊 Собрано ${allTweets.length} твитов из RSS`);
  
  // Сортируем: сначала по времени (новые первыми), затем по популярности
  allTweets.sort((a, b) => {
    const timeA = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const timeB = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    
    // Если разница во времени больше 1 часа, сортируем по времени
    if (Math.abs(timeA - timeB) > 3600000) {
      return timeB - timeA;
    }
    
    // Иначе по популярности
    const scoreA = a.likes + a.retweets * 2;
    const scoreB = b.likes + b.retweets * 2;
    return scoreB - scoreA;
  });
  
  return allTweets.slice(0, limit);
}

/**
 * Парсит твит из RSS элемента Nitter
 */
function parseTweetFromRSS(item) {
  try {
    const title = item.title || '';
    const url = item.link || '';
    
    if (!url.includes('/status/')) return null;
    
    // Извлекаем ID твита из URL
    const match = url.match(/\/status\/(\d+)/);
    if (!match) return null;
    
    const tweetId = match[1];
    
    // Время публикации
    const publishedAt = item.pubDate || item.isoDate || null;
    
    // Nitter RSS содержит метрики в описании или контенте
    const content = item.contentSnippet || item.content || '';
    
    // Пытаемся извлечь метрики (формат может варьироваться)
    let likes = 0;
    let retweets = 0;
    
    // Ищем паттерны для лайков (более гибкие регулярки)
    const likesMatch = content.match(/❤️?\s*([\d,]+)|(\d+)\s*likes?|likes?\s*(\d+)/i);
    if (likesMatch) {
      likes = parseInt((likesMatch[1] || likesMatch[2] || likesMatch[3]).replace(/,/g, ''), 10) || 0;
    }
    
    // Ищем паттерны для ретвитов
    const retweetsMatch = content.match(/🔄\s*([\d,]+)|(\d+)\s*retweets?|retweets?\s*(\d+)/i);
    if (retweetsMatch) {
      retweets = parseInt((retweetsMatch[1] || retweetsMatch[2] || retweetsMatch[3]).replace(/,/g, ''), 10) || 0;
    }
    
    // Конвертируем Nitter URL в X.com URL
    const xUrl = url.replace(/https?:\/\/[^/]+/, 'https://x.com');
    
    return {
      id: tweetId,
      title: title.trim(),
      url: xUrl,
      likes,
      retweets,
      author: extractAuthorFromUrl(url),
      publishedAt: publishedAt ? new Date(publishedAt).toISOString() : null
    };
    
  } catch (err) {
    console.error('Ошибка парсинга твита:', err);
    return null;
  }
}

/**
 * Метод 1.5: Прямой скрапинг Nitter страниц (САМЫЙ ТОЧНЫЙ)
 * Парсит HTML страницы для получения точных метрик в реальном времени
 */
async function fetchViaNitterScraping({ minLikes, minRetweets, limit, maxAgeHours }) {
  const popularAccounts = process.env.TWITTER_ACCOUNTS 
    ? process.env.TWITTER_ACCOUNTS.split(',').map(a => a.trim())
    : [
        'elonmusk',
        'BillGates',
        'BarackObama',
        'Cristiano',
        'justinbieber',
        'katyperry',
        'rihanna',
        'taylorswift13'
      ];
  
  const nitterBase = process.env.NITTER_BASE || 'https://nitter.net';
  console.log(`🔍 Прямой скрапинг ${popularAccounts.length} аккаунтов через Nitter...`);
  
  const cutoffTime = maxAgeHours ? Date.now() - (maxAgeHours * 60 * 60 * 1000) : 0;
  
  // Параллельный скрапинг
  const scrapePromises = popularAccounts.map(async (account) => {
    try {
      const url = `${nitterBase}/${account}`;
      const response = await axios.get(url, { timeout: 10000 });
      const $ = cheerio.load(response.data);
      
      const tweets = [];
      
      // Парсим каждый твит на странице
      $('.timeline-item').each((_, elem) => {
        try {
          const $tweet = $(elem);
          
          // Получаем ссылку на твит
          const tweetLink = $tweet.find('.tweet-link').attr('href');
          if (!tweetLink || !tweetLink.includes('/status/')) return;
          
          const tweetId = tweetLink.match(/\/status\/(\d+)/)?.[1];
          if (!tweetId) return;
          
          // Текст твита
          const tweetText = $tweet.find('.tweet-content').text().trim();
          
          // Метрики (точные!)
          const statsDiv = $tweet.find('.tweet-stats');
          const likesText = statsDiv.find('.icon-heart').parent().text().trim();
          const retweetsText = statsDiv.find('.icon-retweet').parent().text().trim();
          
          const likes = parseMetric(likesText);
          const retweets = parseMetric(retweetsText);
          
          // Время публикации
          const timeElem = $tweet.find('.tweet-date a');
          const timeStr = timeElem.attr('title') || timeElem.text();
          const publishedAt = parseNitterDate(timeStr);
          
          // Фильтр по времени
          if (publishedAt && cutoffTime) {
            const tweetTime = new Date(publishedAt).getTime();
            if (tweetTime < cutoffTime) return;
          }
          
          // Фильтр по популярности
          if (likes >= minLikes && retweets >= minRetweets) {
            tweets.push({
              id: tweetId,
              title: tweetText || `Tweet from @${account}`,
              url: `https://x.com/${account}/status/${tweetId}`,
              likes,
              retweets,
              author: account,
              publishedAt
            });
          }
          
        } catch (err) {
          // Пропускаем проблемные твиты
        }
      });
      
      if (tweets.length > 0) {
        console.log(`  ✓ @${account}: ${tweets.length} популярных твитов`);
      }
      
      return tweets;
      
    } catch (err) {
      console.error(`  ✗ @${account}: ${err?.message}`);
      return [];
    }
  });
  
  const results = await Promise.allSettled(scrapePromises);
  const allTweets = results
    .filter(r => r.status === 'fulfilled')
    .flatMap(r => r.value);
  
  console.log(`📊 Найдено ${allTweets.length} популярных твитов через скрапинг`);
  
  // Сортируем по времени (новые первыми)
  allTweets.sort((a, b) => {
    const timeA = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
    const timeB = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
    return timeB - timeA;
  });
  
  return allTweets.slice(0, limit);
}

/**
 * Парсит метрику из текста Nitter (например: "1.2K", "15M", "234")
 */
function parseMetric(text) {
  if (!text) return 0;
  
  const cleaned = text.replace(/[^\d.KMkm]/g, '');
  if (!cleaned) return 0;
  
  if (cleaned.includes('K') || cleaned.includes('k')) {
    return Math.floor(parseFloat(cleaned) * 1000);
  }
  if (cleaned.includes('M') || cleaned.includes('m')) {
    return Math.floor(parseFloat(cleaned) * 1000000);
  }
  
  return parseInt(cleaned, 10) || 0;
}

/**
 * Парсит дату из Nitter формата
 */
function parseNitterDate(dateStr) {
  if (!dateStr) return null;
  
  try {
    // Пробуем стандартный парсинг
    const date = new Date(dateStr);
    if (!isNaN(date.getTime())) {
      return date.toISOString();
    }
    
    // Парсим относительные даты типа "2h", "5m", "3d"
    const relativeMatch = dateStr.match(/(\d+)([smhd])/);
    if (relativeMatch) {
      const value = parseInt(relativeMatch[1], 10);
      const unit = relativeMatch[2];
      
      let ms = 0;
      switch (unit) {
        case 's': ms = value * 1000; break;
        case 'm': ms = value * 60 * 1000; break;
        case 'h': ms = value * 60 * 60 * 1000; break;
        case 'd': ms = value * 24 * 60 * 60 * 1000; break;
      }
      
      return new Date(Date.now() - ms).toISOString();
    }
    
    return null;
  } catch {
    return null;
  }
}

/**
 * Метод 2: Через Twitter API (требует API ключи)
 */
async function fetchViaTwitterAPI({ minLikes, minRetweets, limit, maxAgeHours }) {
  const apiKey = process.env.TWITTER_API_KEY;
  const apiSecret = process.env.TWITTER_API_SECRET;
  const bearerToken = process.env.TWITTER_BEARER_TOKEN;
  
  if (!bearerToken && (!apiKey || !apiSecret)) {
    throw new Error('❌ Не указаны Twitter API ключи в .env файле');
  }
  
  console.log('🔑 Используем Twitter API v2...');
  
  // Динамический поисковый запрос на основе параметров
  let searchQuery = process.env.TWITTER_SEARCH_QUERY;
  if (!searchQuery) {
    // Автоматически создаем запрос на основе минимальных метрик
    searchQuery = `min_faves:${minLikes} min_retweets:${minRetweets} -is:retweet`;
  }
  
  console.log(`🔎 Запрос: ${searchQuery}`);
  
  try {
    const response = await axios.get('https://api.twitter.com/2/tweets/search/recent', {
      headers: {
        'Authorization': `Bearer ${bearerToken}`
      },
      params: {
        query: searchQuery,
        max_results: Math.min(limit * 2, 100), // API лимит 100
        'tweet.fields': 'public_metrics,created_at,author_id',
        'expansions': 'author_id',
        'user.fields': 'username',
        'sort_order': 'recency' // Самые свежие первыми
      },
      timeout: 10000
    });
    
    const tweets = [];
    const users = {};
    
    // Индексируем пользователей
    if (response.data.includes?.users) {
      for (const user of response.data.includes.users) {
        users[user.id] = user;
      }
    }
    
    const cutoffTime = maxAgeHours ? Date.now() - (maxAgeHours * 60 * 60 * 1000) : 0;
    
    for (const tweet of response.data.data || []) {
      const metrics = tweet.public_metrics || {};
      const likes = metrics.like_count || 0;
      const retweets = metrics.retweet_count || 0;
      const createdAt = tweet.created_at;
      
      // Фильтр по времени
      if (createdAt && cutoffTime) {
        const tweetTime = new Date(createdAt).getTime();
        if (tweetTime < cutoffTime) continue;
      }
      
      // Фильтр по популярности
      if (likes >= minLikes && retweets >= minRetweets) {
        const author = users[tweet.author_id];
        tweets.push({
          id: tweet.id,
          title: tweet.text,
          url: `https://x.com/${author?.username || 'i/web'}/status/${tweet.id}`,
          likes,
          retweets,
          author: author?.username || 'unknown',
          publishedAt: createdAt ? new Date(createdAt).toISOString() : null
        });
      }
    }
    
    console.log(`✅ Twitter API: ${tweets.length} популярных твитов`);
    
    // Сортируем по времени (свежие первыми)
    tweets.sort((a, b) => {
      const timeA = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const timeB = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return timeB - timeA;
    });
    
    return tweets.slice(0, limit);
    
  } catch (err) {
    console.error('❌ Ошибка Twitter API:', err?.response?.data || err?.message);
    throw err;
  }
}

/**
 * Метод 3: Через RSS агрегаторы
 */
async function fetchViaRSS({ minLikes, minRetweets, limit }) {
  console.log('📰 Используем RSS агрегаторы...');
  
  // Можно использовать сторонние сервисы, которые агрегируют популярные твиты
  // Например, некоторые новостные агрегаторы или специализированные сервисы
  
  throw new Error('Метод RSS пока не реализован. Используйте "nitter" или "api".');
}

function extractAuthorFromUrl(url) {
  try {
    const match = url.match(/\/([^/]+)\/status\//);
    return match ? match[1] : 'unknown';
  } catch {
    return 'unknown';
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { fetchTrendingTweets };


