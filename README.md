# Secondhand-søgning

<a href="https://mcprush.com/to/secondhand-search-mcp?ref=badge"><img width="380" height="200" src="https://mcprush.com/badge/secondhand-search-mcp/card.svg" alt="Secondhand Search MCP server" /></a>

[![Secondhand Search MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/johanschnor/secondhand-search/badges/card.svg)](https://glama.ai/mcp/servers/johanschnor/secondhand-search)

En lille lokal side, der søger på én gang på Vinted, DBA, Sellpy, Grailed, Vestiaire, Kleinanzeigen, Marrkt, Second Football Shirts og Supersælger.

Den kører **på din egen computer**. Alle opslag sendes direkte fra din egen internetforbindelse (din egen IP) til de enkelte sider. Der er ingen central server, ingen proxy, ingen database, ingen konto og ingen tracking.

## Start med Claude

Download eller klon mappen, åbn den i Claude Code (desktop-appen eller terminalen) og skriv:

> Start secondhand-søgningen

Claude læser `CLAUDE.md`, installerer det nødvendige og åbner siden på http://localhost:4321.

## Brug den direkte i Claude (MCP)

Secondhand Search findes også som MCP-server, så Claude selv kan søge for dig. Opslagene går stadig fra din egen computer og IP. Kræver [Node.js](https://nodejs.org) 18 eller nyere.

```bash
claude mcp add secondhand-search -- npx -y secondhand-search
```

I Claude desktop eller andre MCP-klienter: tilføj en stdio-server med kommandoen `npx` og argumenterne `-y secondhand-search`.

Værktøjer:

- `search`: søg på alle platforme på én gang, med køn, kategori, størrelse, mærke, stand, pris i DKK og sortering
- `list_platforms`: hvilke platforme der er aktive
- `list_categories`: gyldige kategorier og størrelser

Egne API-nøgler (se `.env.example`) kan sættes som miljøvariabler på serveren.

## Start selv

Kræver [Node.js](https://nodejs.org) 18 eller nyere.

```bash
npm install
npm start
```

Åbn derefter http://localhost:4321.

## Filtre

- **Køn, kategori og størrelse** sendes videre til hver platform og oversættes til platformens egne kategori- og størrelses-ID'er via `src/controllers/categoryMap.js` og `src/controllers/sizeMap.js`. Vælger du ingen kategori, gætter siden den ud fra søgeordet (fx "jacket" → Overtøj).
- **Pris og sortering** sker lokalt i browseren, efter alle priser er omregnet til DKK.
- **Platforme** kan slås til og fra. Valget huskes i din browser.

## eBay, Tradera og Momox

De tre bruger officielle API'er, der kræver nøgler. I stedet for at lægge nøglerne i repoet henter den lokale app dem via projektets API-relay (`relay/server.js`). Kun søgeordet og filtrene sendes dertil. Alle andre platforme scrapes stadig direkte fra din egen IP.

Har du dine egne nøgler, kan du indsætte dem i `.env` (se `.env.example`). Så bruges de lokalt, og relayen springes over. Sæt `RELAY_URL=off` for at slå relayen helt fra.


## Test

```bash
npm test
```

Starter MCP-serveren og den lokale side og tjekker værktøjerne. Kører uden netværk. `LIVE=1 npm test` laver også en rigtig søgning.

Med den lokale side kørende (`npm start`) kører denne nogle søgninger og viser antal resultater pr. platform:

```bash
npm run test:live
```

## Struktur

```
server.js                 Lokal Express-server (kun tilgængelig fra 127.0.0.1)
mcp/server.js             MCP-server (stdio) til Claude
src/search.js             Fælles søgelogik for siden og MCP-serveren
relay/server.js           API-relay til eBay/Tradera/Momox (hostes af projektets ejer)
public/                   Selve siden (ren HTML/CSS/JS, intet build-trin)
src/services/             Én scraper pr. platform
src/controllers/          Kategori-/størrelses-maps og fælles filtrering
scripts/mcp.test.mjs      Test af MCP-serveren og siden (npm test)
scripts/smoke-test.js     Hurtig test af alle platforme (npm run test:live)
```

## God skik

Siden laver de samme opslag, som din browser ville lave, hvis du søgte på hver side for sig. Brug den til personlig søgning, og respektér de enkelte siders vilkår. Sider ændrer jævnligt deres HTML, så en platform kan pludselig give 0 resultater, indtil dens scraper i `src/services/` er opdateret.
