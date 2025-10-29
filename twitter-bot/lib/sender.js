'use strict';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function createSender({ bot, channelId, rate, postedIds, normalizeTitleForKey, translateTitleIfNeeded, saveStore }) {
  let lastSendAtMs = 0;

  async function sendToChannel(tweets) {
    let sentCount = 0;
    
    for (const tweet of tweets) {
      if (rate.maxSendPerRun > 0 && sentCount >= rate.maxSendPerRun) {
        console.log(`⚠️  Достигнут лимит отправки (${rate.maxSendPerRun} твитов за раз)`);
        break;
      }
      
      if (!tweet.id || !tweet.url) continue;
      
      // Проверяем, не отправляли ли уже
      if (postedIds.has(tweet.id)) continue;
      
      try {
        // Форматируем сообщение
        const message = formatTweetMessage(tweet);
        
        // Throttling между отправками
        const now = Date.now();
        const elapsed = now - lastSendAtMs;
        if (elapsed < rate.sendThrottleMs) {
          await sleep(rate.sendThrottleMs - elapsed);
        }
        
        // Отправляем в канал
        await bot.sendMessage(channelId, message, { 
          disable_web_page_preview: false,
          parse_mode: 'HTML'
        });
        
        lastSendAtMs = Date.now();
        
        // Отмечаем как отправленный
        postedIds.add(tweet.id);
        sentCount++;
        
        console.log(`✅ Отправлен твит: ${tweet.id} (❤️  ${tweet.likes} 🔄 ${tweet.retweets})`);
        
        // Сохраняем после каждой отправки
        if (saveStore) saveStore();
        
      } catch (err) {
        const msg = err?.message || String(err);
        const retryAfter = err?.response?.body?.parameters?.retry_after || err?.response?.parameters?.retry_after;
        
        if (/429/.test(msg) || typeof retryAfter === 'number') {
          const waitSec = Number(retryAfter) || 35;
          console.log(`⏳ Rate limit, ждем ${waitSec} секунд...`);
          await sleep(waitSec * 1000);
          lastSendAtMs = Date.now();
          continue;
        }
        
        console.error('❌ Ошибка отправки:', msg);
      }
    }
    
    return sentCount;
  }

  return { sendToChannel };
}

function formatTweetMessage(tweet) {
  const lines = [];
  
  // Заголовок
  if (tweet.title) {
    lines.push(`<b>${escapeHtml(tweet.title)}</b>`);
    lines.push('');
  }
  
  // Автор
  if (tweet.author) {
    lines.push(`👤 <b>@${escapeHtml(tweet.author)}</b>`);
  }
  
  // Метрики
  const metrics = [];
  if (tweet.likes) metrics.push(`❤️  ${formatNumber(tweet.likes)}`);
  if (tweet.retweets) metrics.push(`🔄 ${formatNumber(tweet.retweets)}`);
  if (metrics.length > 0) {
    lines.push(metrics.join('  '));
  }
  
  // Ссылка
  if (tweet.url) {
    lines.push('');
    lines.push(`🔗 ${tweet.url}`);
  }
  
  return lines.join('\n');
}

function formatNumber(num) {
  if (num >= 1000000) {
    return (num / 1000000).toFixed(1) + 'M';
  }
  if (num >= 1000) {
    return (num / 1000).toFixed(1) + 'K';
  }
  return num.toString();
}

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

module.exports = { createSender };


