// Secondhand-søgning – søg på tværs af secondhand-sider (lokal udgave)
//
// Serveren kører på din egen computer, så alle opslag mod Vinted, DBA, Sellpy osv.
// går direkte fra din egen IP-adresse. Der er ingen central backend, proxy eller database.

import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import express from "express";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// .env er valgfri (kun til platforme der kræver egne API-nøgler, se .env.example).
// Den skal indlæses FØR services importeres, da de læser process.env ved import.
dotenv.config({ path: path.join(__dirname, ".env") });

// Sikr at intet sendes gennem en tredjeparts-proxy: opslag skal gå via brugerens egen IP.
delete process.env.SCRAPERAPI_KEY;

const { allServices, isConfigured, listPlatforms, listCategories, normalizeFilters, searchAll } =
  await import("./src/search.js");

const app = express();
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/platforms", (req, res) => res.json(listPlatforms()));

app.get("/api/categories", (req, res) => res.json(listCategories()));

app.get("/api/search", async (req, res) => {
  const filters = normalizeFilters(req.query);
  if (!filters.q && !filters.brand) {
    return res.status(400).json({ error: "Skriv et søgeord." });
  }
  const sources = req.query.sources ? String(req.query.sources).split(",") : [];
  res.json(await searchAll(filters, sources));
});

const PORT = Number(process.env.PORT) || 4321;
// Kun tilgængelig fra din egen maskine
app.listen(PORT, "127.0.0.1", () => {
  const active = allServices.filter(({ name }) => isConfigured(name)).map(({ name }) => name);
  console.log(`\n🔎 Secondhand-søgning kører på http://localhost:${PORT}`);
  console.log(`   Aktive platforme: ${active.join(", ")}`);
  console.log(`   Alle opslag går direkte fra din egen IP.\n`);
});
