'use strict';

function containsCyrillic(text) {
  return /[\u0400-\u04FF]/.test(text || '');
}

function normalizeTitleForKey(title) {
  const t = (title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t;
}

function mapNitterToX(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (host.endsWith('nitter.net')) {
      const m = u.pathname.match(/^\/([^/]+)\/status\/(\d+)/);
      if (m) return `https://x.com/${m[1]}/status/${m[2]}`;
    }
  } catch {}
  return url;
}

function canonicalizeUrl(raw) {
  try {
    if (!raw) return '';
    const u = new URL(raw);
    u.hostname = u.hostname.replace(/^www\./, '').toLowerCase();
    u.protocol = 'https:';
    if (u.hostname === 'twitter.com' || u.hostname === 'mobile.twitter.com' || u.hostname === 'm.twitter.com') {
      u.hostname = 'x.com';
    }
    if (u.hostname === 'youtu.be') {
      const id = u.pathname.replace(/^\//, '');
      if (id) return canonicalizeUrl(`https://youtube.com/watch?v=${id}`);
    }
    if (u.hostname === 'm.youtube.com') u.hostname = 'youtube.com';
    const paramsToDrop = new Set(['utm_source','utm_medium','utm_campaign','utm_term','utm_content','utm_id','fbclid','gclid','mc_cid','mc_eid','ref','igshid']);
    for (const key of Array.from(u.searchParams.keys())) {
      if (paramsToDrop.has(key.toLowerCase())) u.searchParams.delete(key);
    }
    const publisherHosts = new Set(['deadline.com','variety.com','hollywoodreporter.com','collider.com']);
    if (publisherHosts.has(u.hostname)) u.search = '';
    if (u.hostname === 'x.com') u.search = '';
    if (u.hostname.endsWith('youtube.com') && u.pathname === '/watch') {
      const v = u.searchParams.get('v');
      u.search = '';
      if (v) u.searchParams.set('v', v);
    }
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
    const mapped = mapNitterToX(u.toString());
    if (mapped !== raw) return canonicalizeUrl(mapped);
    return u.toString();
  } catch {
    return raw || '';
  }
}

module.exports = { containsCyrillic, normalizeTitleForKey, mapNitterToX, canonicalizeUrl };
