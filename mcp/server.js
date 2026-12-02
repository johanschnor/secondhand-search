#!/usr/bin/env node
// Secondhand Search som MCP-server (stdio): lader Claude søge på tværs af secondhand-sider.
//
// Kører på brugerens egen computer, så alle opslag mod Vinted, DBA, Sellpy osv. går direkte
// fra brugerens egen IP – præcis som den lokale side (server.js). eBay, Tradera og Momox går
// via projektets relay, medmindre brugeren selv har sat API-nøgler i miljøet.
//
// NOTE: stdout er MCP-kanalen. Services logger med console.log, så al logning sendes til stderr.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

for (const level of ["log", "info", "debug", "warn"]) console[level] = (...args) => console.error(...args);

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

// .env er valgfri. Den skal indlæses FØR services importeres, da de læser process.env ved import.
dotenv.config({ path: path.join(root, ".env"), quiet: true });
// MCP-klienter kan sende tomme værdier eller uudfyldte "${...}"-pladsholdere for valgfrie felter.
const OPTIONAL_ENV = ["RELAY_URL", "EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET", "TRADERA_APP_ID", "TRADERA_APP_KEY", "CONSTRUCTOR_KEY"];
for (const k of OPTIONAL_ENV) {
  const v = process.env[k];
  if (v !== undefined && (v.trim() === "" || v.startsWith("${"))) delete process.env[k];
}
// Intet må gå gennem en tredjeparts-proxy: opslag skal gå via brugerens egen IP.
delete process.env.SCRAPERAPI_KEY;

const { allServices, CATEGORY_MAP, listPlatforms, listCategories, normalizeFilters, searchAll, detectCategoryFromQuery } =
  await import("../src/search.js");

const PLATFORMS = allServices.map(({ name }) => name);
const CATEGORIES = Object.keys(CATEGORY_MAP).filter((c) => c !== "Alle");

// Valutakurser (1 DKK = rates[X] X) fra samme gratis kilde som siden bruger. Caches i 6 timer.
let ratesCache = { at: 0, rates: null };
async function getRates() {
  if (ratesCache.rates && Date.now() - ratesCache.at < 6 * 3600_000) return ratesCache.rates;
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/DKK", { signal: AbortSignal.timeout(8000) });
    const d = await res.json();
    if (d?.rates) ratesCache = { at: Date.now(), rates: d.rates };
  } catch {
    /* uden kurser vises kun originalpriser */
  }
  return ratesCache.rates;
}
const toDKK = (price, currency, rates) => {
  if (!price) return null;
  if (!currency || currency === "DKK") return Math.round(price);
  const rate = rates?.[currency];
  return rate ? Math.round(price / rate) : null;
};

const json = (data) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
const fail = (message) => ({ content: [{ type: "text", text: message }], isError: true });
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const server = new McpServer(
  { name: "secondhand-search", version: pkg.version },
  {
    instructions:
      "Secondhand Search searches Vinted, DBA, Sellpy, Grailed, Vestiaire Collective, Kleinanzeigen, eBay, Tradera, Momox Fashion, " +
      "Marrkt, Second Football Shirts and Supersælger at once, from the user's own computer and IP. Use search for anything the user " +
      "wants to find or buy secondhand. Prices are converted to DKK where possible. Always give the listing links. If a platform " +
      "returns an error or 0 results, say so rather than guessing; the site may have changed. Category and size values are listed by list_categories.",
  }
);

server.registerTool(
  "search",
  {
    title: "Search secondhand sites",
    description:
      "Search for secondhand items across all supported marketplaces in parallel. Returns listings with title, price (original and DKK), " +
      "platform and link, plus how many results each platform gave. A search typically takes 5–30 seconds.",
    inputSchema: {
      query: z.string().min(1).describe('What to look for, e.g. "carhartt jacket" or "nike air max".'),
      gender: z.enum(["men", "women"]).optional().describe("Filter to men's or women's items."),
      category: z
        .enum(CATEGORIES)
        .optional()
        .describe("Category (Danish names). Guessed from the query when omitted, e.g. 'jacket' → Overtøj."),
      size: z
        .string()
        .optional()
        .describe('Size, e.g. "M", "XL", "42", "38.5" (shoes) or "32" (jeans). See list_categories for valid values.'),
      brand: z.string().optional().describe("Brand name, where the platform supports a brand filter."),
      condition: z.enum(["new", "good", "used"]).optional().describe("Condition, where the platform supports it."),
      platforms: z
        .array(z.string())
        .optional()
        .describe(`Only search these platforms. Default: all available. Names: ${PLATFORMS.join(", ")}.`),
      min_price_dkk: z.number().nonnegative().optional().describe("Minimum price in DKK."),
      max_price_dkk: z.number().nonnegative().optional().describe("Maximum price in DKK."),
      sort: z
        .enum(["newest", "price_asc", "price_desc"])
        .optional()
        .describe("newest (default, as each platform sorts), price_asc or price_desc (in DKK)."),
      max_results: z.number().int().min(1).max(200).optional().describe("Maximum listings to return (default 30)."),
    },
    annotations: { title: "Search secondhand sites", ...readOnly },
  },
  async (args) => {
    const unknown = (args.platforms || []).filter((p) => !PLATFORMS.some((n) => n.toLowerCase() === p.toLowerCase().trim()));
    if (unknown.length) return fail(`Unknown platform(s): ${unknown.join(", ")}. Valid: ${PLATFORMS.join(", ")}.`);

    const sortBy = args.sort === "price_asc" || args.sort === "price_desc" ? args.sort : "newly_listed";
    const filters = normalizeFilters({
      q: args.query,
      sortBy,
      kon: args.gender === "men" ? "Men" : args.gender === "women" ? "Female" : "",
      kategori: args.category || detectCategoryFromQuery(args.query),
      size: args.size,
      brand: args.brand,
      condition: args.condition,
    });

    let result, rates;
    try {
      [result, rates] = await Promise.all([searchAll(filters, args.platforms || []), getRates()]);
    } catch (err) {
      return fail(err.message);
    }

    let items = result.items.map((i) => ({ ...i, price_dkk: toDKK(i.price, i.currency, rates) }));
    const priceOf = (i) => i.price_dkk ?? (i.price || 0);
    if (args.min_price_dkk !== undefined) items = items.filter((i) => priceOf(i) >= args.min_price_dkk);
    if (args.max_price_dkk !== undefined) items = items.filter((i) => priceOf(i) <= args.max_price_dkk);
    if (sortBy === "price_asc") items.sort((a, b) => priceOf(a) - priceOf(b));
    if (sortBy === "price_desc") items.sort((a, b) => priceOf(b) - priceOf(a));

    const limit = args.max_results ?? 30;
    const pick = (i) =>
      Object.fromEntries(
        Object.entries({
          title: i.title,
          price: i.price,
          currency: i.currency,
          price_dkk: i.price_dkk,
          platform: i.source,
          url: i.url,
          image: i.image,
          brand: i.brand,
          size: i.size,
          condition: i.condition,
        }).filter(([, v]) => v !== undefined && v !== null && v !== "")
      );

    return json({
      query: args.query,
      category_used: filters.kategori || null,
      total_matches: items.length,
      shown: Math.min(limit, items.length),
      platforms: result.sources,
      items: items.slice(0, limit).map(pick),
    });
  }
);

server.registerTool(
  "list_platforms",
  {
    title: "List platforms",
    description: "List the secondhand platforms and whether each is available (eBay, Tradera and Momox need the relay or your own API keys).",
    inputSchema: {},
    annotations: { title: "List platforms", ...readOnly, openWorldHint: false },
  },
  async () => json(listPlatforms())
);

server.registerTool(
  "list_categories",
  {
    title: "List categories and sizes",
    description: "List the category names, which genders each applies to, and the valid sizes per size type, for use with search.",
    inputSchema: {},
    annotations: { title: "List categories and sizes", ...readOnly, openWorldHint: false },
  },
  async () => json(listCategories())
);

await server.connect(new StdioServerTransport());
