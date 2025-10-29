# 🤖 Telegram Бот для Популярных Твитов

Телеграм-бот, который автоматически находит и публикует популярные твиты в ваш канал.

## ✨ Возможности

- 🔥 Автоматический поиск популярных твитов
- 📊 Фильтрация по количеству лайков и ретвитов
- ⏰ Настраиваемый интервал проверки
- 🎯 Дедупликация (не публикует дважды)
- 📈 Красивое форматирование с метриками
- 🔄 Несколько методов получения данных (Nitter, Twitter API)

## 🚀 Быстрый старт

### 1. Установка зависимостей

```bash
cd twitter-bot
npm install
```

### 2. Настройка бота

Создайте файл `.env` на основе `.env.example`:

```bash
cp .env.example .env
```

Отредактируйте `.env` и укажите:

```env
BOT_TOKEN=ваш_токен_от_BotFather
CHANNEL_ID=@ваш_канал
```

### 3. Создание Telegram бота

1. Напишите [@BotFather](https://t.me/BotFather) в Telegram
2. Отправьте команду `/newbot`
3. Следуйте инструкциям и получите токен
4. Создайте канал и добавьте бота как администратора

### 4. Запуск

```bash
npm start
```

## ⚙️ Настройки

### Основные параметры

| Параметр | Описание | По умолчанию |
|----------|----------|--------------|
| `MIN_LIKES` | Минимум лайков | 10000 |
| `MIN_RETWEETS` | Минимум ретвитов | 1000 |
| `MAX_TWEETS_PER_RUN` | Максимум твитов за раз | 5 |
| `CHECK_INTERVAL_MINUTES` | Интервал проверки (мин) | 30 |

### Методы получения данных

#### Метод 1: Nitter (рекомендуется для начала)

**Плюсы:**
- ✅ Бесплатно
- ✅ Не нужны API ключи
- ✅ Работает сразу

**Минусы:**
- ⚠️ Метрики могут быть неточными
- ⚠️ Зависит от доступности Nitter серверов

```env
FETCH_METHOD=nitter
TWITTER_ACCOUNTS=elonmusk,BillGates,BarackObama
```

#### Метод 2: Twitter API

**Плюсы:**
- ✅ Точные метрики
- ✅ Официальный API
- ✅ Больше возможностей поиска

**Минусы:**
- ⚠️ Требует регистрации на developer.twitter.com
- ⚠️ Может быть платным при больших объемах

```env
FETCH_METHOD=api
TWITTER_BEARER_TOKEN=ваш_bearer_token
```

### Получение Twitter API ключа

1. Зарегистрируйтесь на [developer.twitter.com](https://developer.twitter.com/)
2. Создайте приложение
3. Получите Bearer Token
4. Добавьте его в `.env`

## 📝 Примеры использования

### Пример 1: Популярные твиты на английском

```env
MIN_LIKES=10000
MIN_RETWEETS=1000
FETCH_METHOD=nitter
TWITTER_ACCOUNTS=elonmusk,BillGates,BarackObama,NASA,SpaceX
```

### Пример 2: Только мега-вирусные твиты

```env
MIN_LIKES=100000
MIN_RETWEETS=10000
CHECK_INTERVAL_MINUTES=60
```

### Пример 3: С Twitter API

```env
FETCH_METHOD=api
TWITTER_BEARER_TOKEN=ваш_токен
TWITTER_SEARCH_QUERY=min_faves:50000 -is:retweet lang:en
```

## 🔧 Расширенная настройка

### Изменение списка аккаунтов

Отредактируйте `TWITTER_ACCOUNTS` в `.env`:

```env
TWITTER_ACCOUNTS=username1,username2,username3
```

### Настройка формата сообщений

Отредактируйте функцию `formatTweetMessage` в `lib/sender.js`.

### Изменение критериев популярности

В `twitter_bot.js` можно настроить сложную формулу популярности:

```javascript
// Пример: учитывать не только количество, но и соотношение
const isPopular = tweet.likes >= MIN_LIKES && 
                  tweet.retweets >= MIN_RETWEETS &&
                  (tweet.likes / tweet.retweets) > 5;
```

## 📦 Деплой на сервер

### Вариант 1: Railway

1. Создайте аккаунт на [Railway](https://railway.app/)
2. Нажмите "New Project" → "Deploy from GitHub"
3. Выберите репозиторий
4. Добавьте переменные окружения из `.env`
5. Деплой!

### Вариант 2: Render

1. Создайте `render.yaml`:

```yaml
services:
  - type: worker
    name: twitter-bot
    env: node
    buildCommand: npm install
    startCommand: npm start
    envVars:
      - key: BOT_TOKEN
        sync: false
      - key: CHANNEL_ID
        sync: false
```

2. Подключите к [Render](https://render.com/)

### Вариант 3: VPS

```bash
# На сервере
git clone ваш_репозиторий
cd twitter-bot
npm install
npm install -g pm2

# Запуск с автоперезапуском
pm2 start twitter_bot.js --name twitter-bot
pm2 save
pm2 startup
```

## 🐛 Решение проблем

### Бот не находит популярные твиты

- Проверьте, что Nitter сервер доступен
- Попробуйте изменить `NITTER_BASE` на другой сервер
- Уменьшите `MIN_LIKES` и `MIN_RETWEETS`

### Ошибка "429 Too Many Requests"

- Увеличьте `CHECK_INTERVAL_MINUTES`
- Уменьшите количество аккаунтов в `TWITTER_ACCOUNTS`

### Твиты не отправляются в канал

- Убедитесь, что бот добавлен в канал как администратор
- Проверьте правильность `CHANNEL_ID`
- Проверьте права бота (должна быть возможность постить)

## 📊 Мониторинг

Бот логирует всю активность в консоль:

```
🤖 Запуск бота для популярных твитов...
📊 Минимум лайков: 10000
🔄 Минимум ретвитов: 1000
⏱️  Интервал проверки: каждые 30 минут
✅ Найдено 15 твитов
📨 Новых твитов для отправки: 3
✅ Отправлен твит: 1234567890 (❤️  15.2K 🔄 3.4K)
```

## 🤝 Вклад

Если вы хотите улучшить бота:

1. Форкните репозиторий
2. Создайте ветку для фичи
3. Сделайте изменения
4. Создайте Pull Request

## 📄 Лицензия

ISC

## 🆘 Поддержка

При возникновении проблем:
- Проверьте логи бота
- Убедитесь, что все зависимости установлены
- Проверьте правильность `.env` файла


