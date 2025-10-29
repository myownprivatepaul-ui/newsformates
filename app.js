const STORAGE_KEY = "music_map_tags_v1";

function loadTags() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveTags(tags) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tags));
}

function generateId() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function detectService(url) {
  const u = url.toLowerCase();
  if (u.includes("music.yandex")) return "Yandex Music";
  if (u.includes("spotify.com")) return "Spotify";
  if (u.includes("vk.com/music") || u.includes("music.vk.com")) return "VK Music";
  if (u.includes("youtube.com") || u.includes("youtu.be")) return "YouTube";
  if (u.includes("soundcloud.com")) return "SoundCloud";
  return "Другое";
}

function createPopupContent(tag, onDelete) {
  const tpl = document.getElementById("popupTemplate");
  const node = tpl.content.cloneNode(true);
  const container = document.createElement("div");
  container.appendChild(node);
  const title = container.querySelector(".title");
  const service = container.querySelector(".service");
  const comment = container.querySelector(".comment");
  const link = container.querySelector(".open-link");
  const del = container.querySelector(".delete-tag");
  const displayTitle = tag.title || "Трек";
  title.textContent = tag.artist ? `${displayTitle} — ${tag.artist}` : displayTitle;
  const precisionLabel = tag.precision === "city" ? "≈ город" : tag.precision === "district" ? "≈ район" : "точно";
  const visibilityLabel = tag.visibility === "public" ? "публичный" : tag.visibility === "link" ? "по ссылке" : "приватный";
  const byUser = tag.user ? ` • от ${tag.user}` : "";
  service.textContent = `${tag.service} • ${formatDisplayTime(tag)} • ${precisionLabel} • ${visibilityLabel}${byUser}`;
  comment.textContent = tag.comment || "";
  if (!tag.comment) comment.style.display = "none";
  link.href = tag.url;
  del.addEventListener("click", () => onDelete(tag.id));
  return container.firstElementChild;
}

function markerEmoji(service) {
  switch (service) {
    case "Yandex Music": return "🎧";
    case "Spotify": return "🟢";
    case "VK Music": return "🔵";
    case "YouTube": return "🔴";
    case "SoundCloud": return "🟠";
    default: return "🎵";
  }
}

function createDivIcon(service) {
  const el = document.createElement("div");
  el.textContent = markerEmoji(service);
  el.style.fontSize = "20px";
  el.style.filter = "drop-shadow(0 1px 2px rgba(0,0,0,0.6))";
  return L.divIcon({ className: "", html: el, iconSize: [24, 24], iconAnchor: [12, 12] });
}

const map = L.map("map", { zoomControl: true, attributionControl: false }).setView([20, 0], 2);

// Modern basemaps (no key): Carto basemaps light/dark
const lightTiles = L.tileLayer(
  "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
  {
    maxZoom: 20,
    attribution:
      '&copy; OSM contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
  }
);
const darkTiles = L.tileLayer(
  "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
  {
    maxZoom: 20,
    attribution:
      '&copy; OSM contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
  }
);

let currentTheme = "light"; // default to light theme
lightTiles.addTo(map);

let allTags = loadTags();
const markers = new Map(); // id -> L.Marker

function quantizeCoord(value, step) {
  return Math.round(value / step) * step;
}

function hashString(str) {
  let h = 2166136261 >>> 0; // FNV-like
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRandomPair(seed) {
  // xorshift32
  let x = seed || 123456789;
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  const r1 = ((x >>> 0) / 0xffffffff);
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
  const r2 = ((x >>> 0) / 0xffffffff);
  return [r1, r2];
}

function metersToDegrees(lat, dxMeters, dyMeters) {
  const latDeg = dyMeters / 111320;
  const lngDeg = dxMeters / (111320 * Math.cos((lat * Math.PI) / 180));
  return { dLat: latDeg, dLng: lngDeg };
}

function jitterCoords(lat, lng, radiusMeters, seedStr) {
  if (radiusMeters <= 0) return { lat, lng };
  const seed = hashString(seedStr);
  const [u, v] = seededRandomPair(seed);
  const theta = 2 * Math.PI * u;
  const r = Math.sqrt(v) * radiusMeters; // uniform in circle
  const dx = r * Math.cos(theta);
  const dy = r * Math.sin(theta);
  const { dLat, dLng } = metersToDegrees(lat, dx, dy);
  return { lat: lat + dLat, lng: lng + dLng };
}

function getDisplayCoordsFor(tag) {
  const precision = tag.precision || "exact";
  let d = { lat: tag.lat, lng: tag.lng };
  if (precision === "district") {
    d = { lat: quantizeCoord(tag.lat, 0.01), lng: quantizeCoord(tag.lng, 0.01) };
    // add ~200m jitter for non-private public/link
    if (tag.visibility && tag.visibility !== "private") d = jitterCoords(d.lat, d.lng, 200, tag.id);
  } else if (precision === "city") {
    d = { lat: quantizeCoord(tag.lat, 0.1), lng: quantizeCoord(tag.lng, 0.1) };
    // add ~2km jitter for non-private public/link
    if (tag.visibility && tag.visibility !== "private") d = jitterCoords(d.lat, d.lng, 2000, tag.id);
  } else {
    // exact: add small jitter if public/link (~50m)
    if (tag.visibility && tag.visibility !== "private") d = jitterCoords(d.lat, d.lng, 50, tag.id);
  }
  return d;
}

function formatDisplayTime(tag) {
  const date = new Date(tag.createdAt);
  if (tag.visibility && tag.visibility !== "private") {
    // round to nearest hour for non-private
    date.setMinutes(0, 0, 0);
  }
  return date.toLocaleString();
}

function addMarker(tag) {
  const d = getDisplayCoordsFor(tag);
  const marker = L.marker([d.lat, d.lng], { icon: createDivIcon(tag.service) });
  marker.bindPopup(createPopupContent(tag, handleDelete));
  marker.addTo(map);
  markers.set(tag.id, marker);
}

function removeMarker(id) {
  const m = markers.get(id);
  if (m) {
    map.removeLayer(m);
    markers.delete(id);
  }
}

function renderAll(tags) {
  // Clear existing
  for (const [id] of markers) removeMarker(id);
  // Add
  for (const t of tags) addMarker(t);
}

function handleDelete(id) {
  allTags = allTags.filter(t => t.id !== id);
  saveTags(allTags);
  removeMarker(id);
  refreshPopular();
}

// Initial render
renderAll(allTags);

// Map click -> open dialog
const dialog = document.getElementById("tagDialog");
const form = document.getElementById("tagForm");
let lastClickedLat = null;
let lastClickedLng = null;
const urlInput = document.getElementById("urlInput");
const titleInput = document.getElementById("titleInput");
const artistInput = document.getElementById("artistInput");
const commentInput = document.getElementById("commentInput");
const precisionInput = document.getElementById("precisionInput");
const visibilityInput = document.getElementById("visibilityInput");
const precisionHint = document.getElementById("precisionHint");
const metaPreview = document.getElementById("metaPreview");
let lastParsedMeta = { artist: "", title: "" };
function normalizeUrlMaybe(raw) {
  try { new URL(raw); return raw; } catch {
    if (/^\w+\.\w+/.test(raw)) return `https://${raw}`;
    return raw;
  }
}

map.on("click", (e) => {
  const { lat, lng } = e.latlng;
  lastClickedLat = lat;
  lastClickedLng = lng;
  form.reset();
  dialog.showModal();
});

document.getElementById("cancelBtn").addEventListener("click", () => dialog.close());

async function fetchOEmbedTitle(url) {
  try {
    const u = new URL(url);
    if (u.hostname.includes("spotify.com")) {
      const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(url)}`);
      if (res.ok) { const data = await res.json(); return data.title || ""; }
    } else if (u.hostname.includes("youtube.com") || u.hostname === "youtu.be") {
      const apiUrl = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`;
      const res = await fetch(apiUrl);
      if (res.ok) { const data = await res.json(); return data.title || ""; }
    } else if (u.hostname.includes("soundcloud.com")) {
      const res = await fetch(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`);
      if (res.ok) { const data = await res.json(); return data.title || ""; }
    }
  } catch {}
  return "";
}

function splitArtistTitle(raw) {
  const s = raw.replace(/\s+/g, " ").trim();
  const parts = s.split(/\s+[-–—]\s+/);
  if (parts.length === 2) return { artist: parts[0].trim(), title: parts[1].trim() };
  return { artist: "", title: s };
}

function fallbackParseFromUrl(url) {
  try {
    const u = new URL(url);
    const segs = u.pathname.split("/").filter(Boolean);
    const last = decodeURIComponent(segs[segs.length - 1] || "");
    return splitArtistTitle(last);
  } catch {
    return { artist: "", title: "" };
  }

function jsonp(url, callbackParam = "callback") {
  return new Promise((resolve, reject) => {
    const cbName = `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,8)}`;
    const script = document.createElement("script");
    const sep = url.includes("?") ? "&" : "?";
    script.src = `${url}${sep}${callbackParam}=${cbName}`;
    let done = false;
    window[cbName] = (data) => { done = true; resolve(data); cleanup(); };
    script.onerror = () => { if (!done) { reject(new Error("JSONP failed")); cleanup(); } };
    function cleanup() { delete window[cbName]; script.remove(); }
    document.body.appendChild(script);
    setTimeout(() => { if (!done) { reject(new Error("JSONP timeout")); cleanup(); } }, 8000);
  });
}

async function getTrackMeta(url) {
  try {
    const u = new URL(url);
    const host = u.hostname;
    if (host.includes("youtube.com") || host === "youtu.be") {
      try {
        const data = await jsonp(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
        const title = data?.title || "";
        return splitArtistTitle(title);
      } catch {}
    }
    if (host.includes("soundcloud.com")) {
      try {
        const data = await jsonp(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`);
        const title = data?.title || "";
        return splitArtistTitle(title);
      } catch {}
    }
    // Fallback: universal oEmbed proxy (JSONP)
    try {
      const nb = await jsonp(`https://noembed.com/embed?url=${encodeURIComponent(url)}`);
      const title = nb?.title || "";
      if (title) return splitArtistTitle(title);
    } catch {}
    if (host.includes("music.yandex") || host.includes("yandex.ru")) {
      // Heuristic from slug if present
      const segs = u.pathname.split("/").filter(Boolean);
      const last = decodeURIComponent(segs[segs.length - 1] || "").replace(/_/g, " ").replace(/-/g, " ");
      if (last) return splitArtistTitle(last);
    }
    if (host.includes("vk.com") || host.includes("music.vk.com")) {
      const segs = u.pathname.split("/").filter(Boolean);
      const last = decodeURIComponent(segs[segs.length - 1] || "").replace(/_/g, " ").replace(/-/g, " ");
      if (last) return splitArtistTitle(last);
    }
    if (host.includes("spotify.com")) {
      // Spotify requires API token; fallback to heuristics
      const segs = u.pathname.split("/").filter(Boolean);
      const last = decodeURIComponent(segs[segs.length - 1] || "");
      if (last && !/^[A-Za-z0-9]+$/.test(last)) return splitArtistTitle(last.replace(/-/g, " "));
    }
  } catch {}
  return { artist: "", title: "" };
}

async function updateMetaPreview() {
  const url = normalizeUrlMaybe(urlInput.value.trim());
  if (!url) { metaPreview.textContent = ""; lastParsedMeta = { artist: "", title: "" }; return; }
  const meta = await getTrackMeta(url);
  lastParsedMeta = meta;
  if (meta.artist || meta.title) {
    metaPreview.textContent = meta.artist ? `${meta.artist} — ${meta.title}` : meta.title;
    // Prefill inputs only if user hasn't typed anything yet
    if (titleInput && !titleInput.value) titleInput.value = meta.title || "";
    if (artistInput && !artistInput.value) artistInput.value = meta.artist || "";
  } else {
    metaPreview.textContent = "";
  }
}
urlInput.addEventListener("change", updateMetaPreview);
urlInput.addEventListener("blur", updateMetaPreview);
}

function isCommentAllowed(text) {
  const t = (text || "").toLowerCase();
  const banned = ["хуй", "пизд", "ебан", "сука", "пидор", "наци", "фаш", "террор", "пропаганд", "убей", "ненавист"];
  return !banned.some(w => t.includes(w));
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const lat = lastClickedLat;
  const lng = lastClickedLng;
  let url = normalizeUrlMaybe(urlInput.value.trim());
  const comment = commentInput.value.trim();
  const precision = precisionInput ? precisionInput.value : "exact";
  const visibility = visibilityInput ? visibilityInput.value : "public";
  const user = (document.getElementById("userInput")?.value || "").trim();

  if (!url || lat == null || lng == null) { alert("Сначала выберите точку на карте и вставьте ссылку"); return; }
  try { new URL(url); } catch { alert("Некорректная ссылка"); return; }
  if (!isCommentAllowed(comment)) { alert("Комментарий нарушает правила этики и не будет сохранён"); return; }

  let parsed = lastParsedMeta;
  if (!parsed.artist && !parsed.title) {
    try {
      parsed = await Promise.race([
        getTrackMeta(url),
        new Promise(res => setTimeout(() => res({ artist: "", title: "" }), 1200))
      ]);
    } catch { parsed = { artist: "", title: "" }; }
  }
  if (!parsed.artist && !parsed.title) parsed = fallbackParseFromUrl(url);
  const manualTitle = (titleInput?.value || "").trim();
  const manualArtist = (artistInput?.value || "").trim();
  const finalTitle = manualTitle || parsed.title || "";
  const finalArtist = manualArtist || parsed.artist || "";

  const service = detectService(url);
  const tag = {
    id: generateId(),
    lat, lng,
    title: finalTitle,
    artist: finalArtist,
    url, service,
    comment,
    precision,
    visibility,
    user,
    createdAt: Date.now()
  };
  allTags.push(tag);
  saveTags(allTags);
  addMarker(tag);
  dialog.close();
  refreshPopular();
});

// Show warning on exact precision
if (precisionInput && precisionHint) {
  const updateHint = () => {
    const isExact = precisionInput.value === "exact";
    precisionHint.hidden = !isExact;
  };
  precisionInput.addEventListener("change", updateHint);
  updateHint();
}

// Search/filter
const searchInput = document.getElementById("searchInput");
searchInput.addEventListener("input", () => {
  const q = searchInput.value.trim().toLowerCase();
  if (!q) { renderAll(allTags); return; }
  const filtered = allTags.filter(t =>
    (t.title && t.title.toLowerCase().includes(q)) ||
    (t.artist && t.artist.toLowerCase().includes(q)) ||
    (t.service && t.service.toLowerCase().includes(q)) ||
    (t.comment && t.comment.toLowerCase().includes(q))
  );
  renderAll(filtered);
});

// Geolocation
document.getElementById("locateBtn").addEventListener("click", () => {
  if (!navigator.geolocation) { alert("Геолокация недоступна"); return; }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude, accuracy } = pos.coords;
      showMyLocation(latitude, longitude, accuracy);
      map.setView([latitude, longitude], Math.max(map.getZoom(), 15));
    },
    () => alert("Не удалось получить геопозицию")
  );
});

// Export/Import
const exportBtn = document.getElementById("exportBtn");
if (exportBtn) {
  exportBtn.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(allTags, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `music-tags-${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
  });
}

// Popular: Dropdown Top-100 artists
const popularBtn = document.getElementById("popularBtn");
const popularDropdown = document.getElementById("popularDropdown");
const artistsDropdownList = document.getElementById("artistsDropdownList");

function roundCoord(value) {
  return Math.round(value * 100) / 100; // ~1km buckets
}

function computeTopArtists(tags) {
  const counts = new Map();
  for (const t of tags) {
    const name = (t.artist || "").trim();
    if (!name) continue; // skip empty artist
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([artist, count]) => ({ artist, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 100);
}

function renderArtistDropdown() {
  const artists = computeTopArtists(allTags);
  artistsDropdownList.innerHTML = "";
  artists.forEach((a, idx) => {
    const li = document.createElement("li");
    li.className = "rank-item";
    li.innerHTML = `<span>${idx + 1}. ${a.artist} <span class=\"meta\">(${a.count})</span></span>`;
    const btn = document.createElement("button");
    btn.textContent = "Фильтр";
    btn.addEventListener("click", () => {
      searchInput.value = a.artist;
      searchInput.dispatchEvent(new Event("input"));
      popularDropdown.setAttribute("aria-hidden", "true");
    });
    li.appendChild(btn);
    artistsDropdownList.appendChild(li);
  });
}

function refreshPopular() {
  if (popularDropdown.getAttribute("aria-hidden") === "false") renderArtistDropdown();
}

if (popularBtn) {
  popularBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const hidden = popularDropdown.getAttribute("aria-hidden") !== "false";
    if (hidden) {
      renderArtistDropdown();
      popularDropdown.setAttribute("aria-hidden", "false");
    } else {
      popularDropdown.setAttribute("aria-hidden", "true");
    }
  });
}

document.addEventListener("click", (e) => {
  if (popularDropdown.getAttribute("aria-hidden") === "false") {
    // close if click outside dropdown and button
    const within = popularDropdown.contains(e.target) || popularBtn.contains(e.target);
    if (!within) popularDropdown.setAttribute("aria-hidden", "true");
  }
});

// Tabs interaction
// removed tabs logic (replaced by dropdown)

const importInput = document.getElementById("importInput");
if (importInput) {
  importInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = JSON.parse(text);
      if (!Array.isArray(imported)) throw new Error("Формат не поддерживается");
      const byId = new Map(allTags.map(t => [t.id, t]));
      for (const t of imported) {
        if (!t.id) t.id = generateId();
        const existed = byId.get(t.id);
        if (!existed || (t.createdAt || 0) > (existed.createdAt || 0)) {
          byId.set(t.id, t);
        }
      }
      allTags = Array.from(byId.values());
      saveTags(allTags);
      renderAll(allTags);
      alert("Импорт завершён");
    } catch (err) {
      alert("Ошибка импорта: " + (err?.message || err));
    } finally {
      e.target.value = "";
    }
  });
}

// Map theme toggle
document.getElementById("mapThemeBtn").addEventListener("click", () => {
  if (currentTheme === "dark") {
    map.removeLayer(darkTiles);
    lightTiles.addTo(map);
    currentTheme = "light";
  } else {
    map.removeLayer(lightTiles);
    darkTiles.addTo(map);
    currentTheme = "dark";
  }
});

// Precise user position marker
let meMarker = null;
let meAccuracyCircle = null;
function showMyLocation(lat, lng, accuracyMeters) {
  const icon = L.divIcon({
    className: "",
    html: (() => { const d = document.createElement("div"); d.className = "me-dot"; return d; })(),
    iconSize: [18, 18],
    iconAnchor: [9, 9]
  });
  if (!meMarker) {
    meMarker = L.marker([lat, lng], { icon }).addTo(map);
  } else {
    meMarker.setLatLng([lat, lng]);
  }
  if (typeof accuracyMeters === "number" && !Number.isNaN(accuracyMeters)) {
    if (!meAccuracyCircle) {
      meAccuracyCircle = L.circle([lat, lng], { radius: accuracyMeters, color: "#4f8cff", weight: 1, fillColor: "#4f8cff", fillOpacity: 0.15 }).addTo(map);
    } else {
      meAccuracyCircle.setLatLng([lat, lng]);
      meAccuracyCircle.setRadius(accuracyMeters);
    }
  }
}



