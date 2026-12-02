// Fælles søgelogik for den lokale side (server.js) og MCP-serveren (mcp/server.js).
//
// VIGTIGT: Indlæs .env og slet SCRAPERAPI_KEY FØR dette modul importeres,
// da services læser process.env ved import.

import { allServices } from "./services/index.js";
import { CATEGORY_MAP } from "./controllers/categoryMap.js";
import { SIZE_MAP } from "./controllers/sizeMap.js";

export { allServices, CATEGORY_MAP, SIZE_MAP };

// Sætter kategori ud fra søgeordet, så services kan slå de rigtige platform-ID'er op i CATEGORY_MAP.
export function detectCategoryFromQuery(q) {
  if (!q) return "";
  const qLower = q.toLowerCase();
  if (qLower.match(/\b(t-shirt|t shirt|tshirt|tee)\b/)) return "T-shirts";
  if (qLower.match(/\b(hoodie|hættetrøje|sweatshirt)\b/)) return "Sweats";
  if (qLower.match(/\b(skjorte|skjorter|shirt|shirts|hemd|hemden)\b/)) return "Skjorter";
  if (qLower.match(/\b(jakke|frakke|coat|jacket|overtøj|outerwear)\b/)) return "Overtøj";
  if (qLower.match(/\b(taske|tasker|wallet|bag|bags|pung|backpack|tasche)\b/)) return "Tasker";
  if (qLower.match(/\b(sko|skor|sneaker|sneakers|boots|støvler|shoes|schuhe)\b/)) return "Sko";
  if (qLower.match(/\b(jeans)\b/)) return "Jeans";
  if (qLower.match(/\b(bukser|pants|trousers|hose)\b/)) return "Bukser";
  if (qLower.match(/\b(strik|knit|knitwear|sweater|pullover)\b/)) return "Strik";
  if (qLower.match(/\b(accessories|tilbehør|accessoarer)\b/)) return "Accessories";
  return "";
}

// Platforme der kun virker med egne API-nøgler i .env
export const REQUIRED_KEYS = {
  eBay: ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET"],
  Tradera: ["TRADERA_APP_ID", "TRADERA_APP_KEY"],
  Momox: ["CONSTRUCTOR_KEY"],
};

const SOURCE_TIMEOUT_MS = 45_000;

// eBay, Tradera og Momox hentes via projektets relay (relay/server.js), som holder API-nøglerne.
// Sæt RELAY_URL i .env for at overskrive, eller til "off" for at slå relayen fra.
const DEFAULT_RELAY_URL = "https://secondhand-search-relay.onrender.com";
const RELAY_URL = (process.env.RELAY_URL || DEFAULT_RELAY_URL).replace(/\/+$/, "");
const RELAY_SOURCES = ["eBay", "Tradera", "Momox"];

const hasLocalKeys = (name) =>
  (REQUIRED_KEYS[name] || []).every((key) => Boolean(process.env[key]));
const useRelay = (name) =>
  RELAY_URL && RELAY_URL !== "off" && RELAY_SOURCES.includes(name) && !hasLocalKeys(name);
export const isConfigured = (name) => hasLocalKeys(name) || useRelay(name);

const relaySearch = (name) => async (q, filters) => {
  const params = new URLSearchParams({ source: name, q });
  for (const k of ["kon", "kategori", "size", "brand", "sortBy", "page", "limit"]) {
    if (filters[k]) params.set(k, filters[k]);
  }
  const res = await fetch(`${RELAY_URL}/api/search?${params}`, { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `relay svarede ${res.status}`);
  return data.items || [];
};
const runSearch = (name, service, q, filters) =>
  useRelay(name) ? relaySearch(name)(q, filters) : service.search(q, filters);

// Momox-links pakkes ind i et affiliate-link. Uden AWIN-id'er ville linket være dødt,
// så vi pakker det ud til det direkte produktlink.
const cleanUrl = (url) => {
  if (!url || !url.includes("awin1.com/cread.php")) return url;
  try {
    const u = new URL(url);
    if (u.searchParams.get("awinmid") && u.searchParams.get("awinmid") !== "undefined") return url;
    return u.searchParams.get("ued") || url;
  } catch {
    return url;
  }
};

const withTimeout = (promise, ms) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout efter ${ms / 1000}s`)), ms)),
  ]);

export function listPlatforms() {
  return allServices.map(({ name }) => ({
    name,
    enabled: isConfigured(name),
    requires: isConfigured(name) ? [] : REQUIRED_KEYS[name] || [],
  }));
}

// Kategorier og størrelser kommer direkte fra CATEGORY_MAP / SIZE_MAP, så frontenden
// altid sender præcis de nøgler services forventer (fx "Overtøj", "M", "42").
export function listCategories() {
  const categories = Object.entries(CATEGORY_MAP)
    .filter(([name]) => name !== "Alle")
    .map(([name, c]) => ({
      name,
      label: c.translations?.dk || name,
      sizeType: c.sizeType || "clothing",
      // Kategorier uden herre-ID'er (fx Kjoler) giver kun mening for kvinder
      genders: ["male", "female"].filter((g) => Object.values(c[g] || {}).some(Boolean)),
    }));
  const sizes = Object.fromEntries(
    Object.entries(SIZE_MAP).map(([type, s]) => [type, Object.keys(s.values || {})])
  );
  return { categories, sizes };
}

// Gør rå parametre (fra en URL eller et MCP-kald) til det filterobjekt, services forventer.
export function normalizeFilters(raw = {}) {
  const {
    q = "",
    page = 1,
    limit = 24,
    priceMin,
    priceMax,
    sortBy = "newly_listed",
    kon,
    kategori,
    size,
    brand,
    condition,
  } = raw;
  const num = (v) => (v === undefined || v === null || v === "" ? null : parseFloat(v));
  return {
    q: String(q).trim(),
    priceMin: num(priceMin),
    priceMax: num(priceMax),
    sortBy: String(sortBy),
    kon: kon ? String(kon) : "",
    kategori: kategori ? String(kategori) : "",
    size: size ? String(size) : "",
    brand: brand ? String(brand) : "",
    condition: condition ? String(condition) : "",
    page: parseInt(page, 10) || 1,
    limit: parseInt(limit, 10) || 24,
  };
}

// Søger på alle valgte (og konfigurerede) platforme parallelt.
// sources: liste af platformnavne (store/små bogstaver er ligegyldige), eller tom for alle.
// Returnerer { items, total, page, sources } – sources viser antal, tid og evt. fejl pr. platform.
export async function searchAll(filters, sources = []) {
  if (!filters.q && !filters.brand) throw new Error("Skriv et søgeord.");
  filters = { ...filters };
  if (!filters.kategori) filters.kategori = detectCategoryFromQuery(filters.q);

  let selected = allServices.filter(({ name }) => isConfigured(name));
  if (sources.length) {
    const wanted = sources.map((s) => String(s).toLowerCase().trim());
    selected = selected.filter(({ name }) => wanted.includes(name.toLowerCase()));
  }

  const perSource = {};
  const results = await Promise.all(
    selected.map(async ({ name, service }) => {
      const started = Date.now();
      try {
        const result = await withTimeout(runSearch(name, service, filters.q, filters), SOURCE_TIMEOUT_MS);
        const items = (Array.isArray(result) ? result : result?.items || [])
          .filter(Boolean)
          .map((item) => ({ ...item, source: item.source || name, url: cleanUrl(item.url) }));
        perSource[name] = { count: items.length, ms: Date.now() - started };
        return items;
      } catch (err) {
        perSource[name] = { count: 0, ms: Date.now() - started, error: err.message };
        console.error(`❌ ${name}: ${err.message}`);
        return [];
      }
    })
  );

  let items = results.flat();
  if (filters.priceMin !== null) items = items.filter((i) => (i.price || 0) >= filters.priceMin);
  if (filters.priceMax !== null) items = items.filter((i) => (i.price || 0) <= filters.priceMax);

  return { items, total: items.length, page: filters.page, sources: perSource };
}
