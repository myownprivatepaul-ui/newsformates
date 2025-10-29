'use strict';

const fs = require('fs');

function loadPostedStore(storePath) {
  let set;
  try {
    const raw = fs.readFileSync(storePath, 'utf8');
    const json = JSON.parse(raw);
    set = new Set(json?.postedIds || []);
  } catch {
    set = new Set();
  }
  function save() {
    const payload = { postedIds: Array.from(set) };
    fs.writeFileSync(storePath, JSON.stringify(payload, null, 2), 'utf8');
    console.log(`[store-save] Saved ${set.size} keys to ${storePath}`);
  }
  return {
    set,
    add(key) { if (key) set.add(key); },
    has(key) { return key ? set.has(key) : false; },
    addMany(keys) { for (const k of keys) if (k) set.add(k); },
    save
  };
}

module.exports = { loadPostedStore };
