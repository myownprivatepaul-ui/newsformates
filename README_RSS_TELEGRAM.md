## Telegram News Channel Bridge (Deadline, Variety, THR)

### 1) What this does
Pulls RSS from:
- https://deadline.com/feed/
- https://variety.com/feed/
- https://www.hollywoodreporter.com/feed/

Every minute it posts new items to your Telegram channel.

### 2) One-time setup
1. Create a Telegram bot via @BotFather and copy the token.
2. Create a Telegram channel (or use an existing one).
3. Add your bot to the channel as admin with permission to post messages.
4. Create a `.env` file in this folder with:

```
BOT_TOKEN=xxxxxxxx:yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy
CHANNEL_ID=@your_channel_username
```

Notes:
- You may use a numeric chat id instead of `@username` (e.g. `-1001234567890`).
- Keep `.env` private.

### 3) Run locally
```
npm start
```
This will run `bot.js`. It will fetch immediately and then every minute.

### 4) Customize
- Sources: edit `RSS_SOURCES` in `bot.js`.
- Interval: change the cron expression near the bottom of `bot.js`.
- Message format: adjust `formatMessage` in `bot.js`.

### 5) Deduplication
Sent IDs are stored in `posted.json`. You can delete this file to re-post from scratch (not recommended for production).

### 6) Add YouTube channels (optional)
- Open `bot.js` and add channel IDs to `YT_CHANNEL_IDS`:
```
const YT_CHANNEL_IDS = [
  'UCxxxxxxxxxxxxxxxx',
  'UCyyyyyyyyyyyyyyyy'
];
```
- The bot pulls each channel's uploads via
  `https://www.youtube.com/feeds/videos.xml?channel_id=CHANNEL_ID` and posts new videos.
- How to find a channel_id: on a channel page, View Source and search for `"channelId"`, or use any online tool that converts a channel URL to `channel_id`.

### 7) Auto-translate titles to Russian (optional)
- Enable translation by adding to `.env`:
```
TRANSLATE_ENABLED=true
TRANSLATE_API_URL=https://libretranslate.de
# TRANSLATE_API_KEY=your_key_if_required
```
- When enabled, the bot will translate non-Cyrillic titles to Russian via LibreTranslate before posting. If translation fails, it posts the original title.
- You can point `TRANSLATE_API_URL` to your own LibreTranslate instance or another compatible endpoint.

### 8) Avoid posting old backlog (optional)
- Skip history on first run (useful after adding new feeds like YouTube):
```
SKIP_HISTORY_ON_FIRST_RUN=true
```
On first launch with an empty store, the bot will mark current items as already seen and start posting only new ones.

- Drop items older than N hours:
```
MAX_ITEM_AGE_HOURS=24
```
Items older than the threshold will be ignored and marked as seen.

### 9) Twitter/X via Nitter (optional)
- In `bot.js`, add usernames (without @) to `TWITTER_USERNAMES`:
```
const TWITTER_USERNAMES = [
  'Variety',
  'THR',
  'DEADLINE'
];
```
- The bot fetches `NITTER_BASE/<username>/rss` and converts tweet links to `https://x.com/<username>/status/<id>`.
- Optional env to change Nitter instance:
```
NITTER_BASE=https://nitter.net
```
Caveats: Nitter instances can be rate-limited or unstable; if your chosen instance is down, switch `NITTER_BASE` to another public instance or host your own.

### 10) Deploy to Render (24/7, recommended)
- This repo contains `render.yaml`. Steps:
  1. Push the repo to GitHub.
  2. On Render → New → Blueprint → connect your repo.
  3. Set env vars in the service:
     - `BOT_TOKEN`, `CHANNEL_ID` (required)
     - optional: `TRANSLATE_*`, `SKIP_HISTORY_ON_FIRST_RUN`, `MAX_ITEM_AGE_HOURS`, `NITTER_BASE`
  4. A persistent disk is configured in `render.yaml`; history is kept at `/data/posted.json` via env `POSTED_PATH`.
  5. Deploy. The service runs as a Background Worker.

### 11) Deploy to Railway (alternative)
- Steps:
  1. Push the repo to GitHub.
  2. On Railway → New Project → Deploy from GitHub.
  3. Service settings:
     - Start Command: `node bot.js`
     - Node runtime auto-detected (Nixpacks)
  4. Add env vars: `BOT_TOKEN`, `CHANNEL_ID` (and `TRANSLATE_*`, `SKIP_HISTORY_ON_FIRST_RUN`, `MAX_ITEM_AGE_HOURS`, `NITTER_BASE` if used).
  5. For dedupe persistence, add a Volume and set env `POSTED_PATH=/data/posted.json`, mount the volume at `/data`.
