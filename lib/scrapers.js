'use strict';

const cheerio = require('cheerio');
const { httpGet } = require('./http');

// Collider movie news: https://collider.com/movie-news/
async function colliderMovieNews() {
  const base = 'https://collider.com';
  const { data } = await httpGet(`${base}/movie-news/`);
  const $ = cheerio.load(data);
  const items = [];
  // Common article cards
  $("article a[href]").each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    const url = new URL(href, base).toString();
    // Keep only /movie-news/ articles
    if (!/\/movie-news\//.test(new URL(url).pathname)) return;
    const title = ($(el).attr('title') || $(el).text() || '').trim();
    if (!title) return;
    const id = url;
    items.push({ id, title, url });
  });
  // De-dup within scraper by URL
  const seen = new Set();
  return items.filter(it => !seen.has(it.url) && seen.add(it.url));
}

const htmlScrapers = [colliderMovieNews];

module.exports = { htmlScrapers };
