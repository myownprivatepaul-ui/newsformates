require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const cron = require('node-cron');
const { loadPostedStore } = require('./lib/store');
const { createSender } = require('./lib/sender');
const { fetchTrendingTweets } = require('./lib/twitter_scraper');

// Config
const BOT_TOKEN = process.env.BOT_TOKEN;
const CHANNEL_ID = process.env.CHANNEL_ID;
const STORE_PATH = process.env.STORE_PATH || './posted_tweets.json';

// Параметры фильтрации популярности
const MIN_LIKES = parseInt(process.env.MIN_LIKES) || 10000; // минимум лайков
const MIN_RETWEETS = parseInt(process.env.MIN_RETWEETS) || 1000; // минимум ретвитов
const MAX_TWEETS_PER_RUN = parseInt(process.env.MAX_TWEETS_PER_RUN) || 10;
const CHECK_INTERVAL_MINUTES = parseInt(process.env.CHECK_INTERVAL_MINUTES) || 5; // Оперативная проверка каждые 5 минут
const MAX_TWEET_AGE_HOURS = parseInt(process.env.MAX_TWEET_AGE_HOURS) || 24; // Публикуем только свежие твиты

// Twitter API метод (можно выбрать разные способы получения данных)
const FETCH_METHOD = process.env.FETCH_METHOD || 'nitter'; // 'nitter', 'api', 'rss'

if (!BOT_TOKEN || !CHANNEL_ID) {
  console.error('❌ Необходимо указать BOT_TOKEN и CHANNEL_ID в .env файле');
  process.exit(1);
}

console.log('🤖 Запуск бота для популярных твитов...');
console.log(`📊 Минимум лайков: ${MIN_LIKES}`);
console.log(`🔄 Минимум ретвитов: ${MIN_RETWEETS}`);
console.log(`⏱️  Интервал проверки: каждые ${CHECK_INTERVAL_MINUTES} минут`);

const bot = new TelegramBot(BOT_TOKEN, { polling: false });
const postedStore = loadPostedStore(STORE_PATH);
const postedIds = postedStore.set;

const sender = createSender({
  bot,
  channelId: CHANNEL_ID,
  rate: {
    maxSendPerRun: MAX_TWEETS_PER_RUN,
    sendThrottleMs: 2000,
    titleDedupWindowMinutes: 0
  },
  postedIds,
  normalizeTitleForKey: (text) => text.toLowerCase().replace(/\s+/g, ' ').trim(),
  translateTitleIfNeeded: async (text) => text, // без перевода
  saveStore: () => postedStore.save()
});

let isRunning = false;

async function runOnce() {
  if (isRunning) {
    console.log('⚠️  Предыдущая проверка еще выполняется, пропускаем...');
    return;
  }
  
  isRunning = true;
  const startTime = Date.now();
  
  try {
    console.log(`\n[${new Date().toISOString()}] 🔍 Поиск популярных твитов...`);
    
    const tweets = await fetchTrendingTweets({
      method: FETCH_METHOD,
      minLikes: MIN_LIKES,
      minRetweets: MIN_RETWEETS,
      limit: MAX_TWEETS_PER_RUN * 5, // берем больше с запасом
      maxAgeHours: MAX_TWEET_AGE_HOURS
    });
    
    if (!tweets || tweets.length === 0) {
      console.log('ℹ️  Популярные твиты не найдены');
      return;
    }
    
    console.log(`✅ Найдено ${tweets.length} твитов`);
    
    // Фильтруем уже отправленные
    const newTweets = tweets.filter(t => !postedIds.has(t.id));
    console.log(`📨 Новых твитов для отправки: ${newTweets.length}`);
    
    if (newTweets.length > 0) {
      // Сортируем по времени публикации (самые новые первыми)
      newTweets.sort((a, b) => {
        const timeA = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
        const timeB = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
        return timeB - timeA;
      });
      
      await sender.sendToChannel(newTweets);
      postedStore.save();
      
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(`✅ Отправка завершена за ${elapsed}с`);
    }
    
  } catch (err) {
    console.error('❌ Ошибка при выполнении:', err?.message || err);
    console.error(err.stack);
  } finally {
    isRunning = false;
  }
}

// Планировщик - запускаем каждые N минут
const cronExpression = `*/${CHECK_INTERVAL_MINUTES} * * * *`;
console.log(`⏰ Настроен cron: ${cronExpression}`);

cron.schedule(cronExpression, async () => {
  await runOnce();
});

// Первый запуск сразу при старте
(async () => {
  console.log('🚀 Первоначальная проверка...');
  await runOnce();
})();

console.log('✅ Бот запущен и работает!');


