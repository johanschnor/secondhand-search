// Test af MCP-serveren: starter mcp/server.js over stdio, som Claude gør, og kalder værktøjerne.
// Kører uden netværk. LIVE=1 laver også en rigtig søgning mod platformene.
// SERVER=/sti/til/mcp/server.js tester en installeret kopi (fx fra npm) i stedet for denne mappe.
//   npm test
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let failures = 0;
const ok = (cond, msg) => { console.log((cond ? "OK  " : "FAIL") + "  " + msg); if (!cond) failures++; };

const entry = process.env.SERVER || path.join(root, "mcp", "server.js");
const client = new Client({ name: "test", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], cwd: path.dirname(entry), stderr: "ignore" }));

async function ask(name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content?.[0]?.text || "";
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { data, isError: !!r.isError };
}

const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
ok(JSON.stringify(names) === JSON.stringify(["list_categories", "list_platforms", "search"]), `værktøjer: ${names.join(", ")}`);
ok(tools.every((t) => t.annotations?.readOnlyHint === true), "alle værktøjer er markeret som kun-læsning");
// Claudes API accepterer kun værktøjs- og parameternavne efter dette mønster (ingen æ, ø, å).
const API_NAME = /^[a-zA-Z0-9_.-]{1,64}$/;
const bad = tools.flatMap((t) => [t.name, ...Object.keys(t.inputSchema?.properties || {})]).filter((n) => !API_NAME.test(n));
ok(!bad.length, `navne er gyldige for Claudes API${bad.length ? ": " + bad.join(", ") : ""}`);
const search = tools.find((t) => t.name === "search");
ok(search?.inputSchema?.required?.join() === "query", "search kræver kun query");

let r = await ask("list_platforms");
ok(!r.isError && r.data.length === 12, `list_platforms: ${r.data.length} platforme`);
ok(r.data.filter((p) => p.enabled).length >= 9, `aktive: ${r.data.filter((p) => p.enabled).map((p) => p.name).join(", ")}`);

r = await ask("list_categories");
ok(!r.isError && r.data.categories.some((c) => c.name === "Overtøj") && r.data.sizes.clothing.includes("M"), `list_categories: ${r.data.categories.length} kategorier`);

r = await ask("search", { query: "jakke", platforms: ["Findes ikke"] });
ok(r.isError && /Unknown platform/.test(r.data), "search afviser ukendt platform");

r = await ask("search", { query: "jakke", category: "Findes ikke" });
ok(r.isError, "search afviser ukendt kategori");

if (process.env.LIVE) {
  const t = Date.now();
  r = await ask("search", { query: "carhartt jacket", sort: "price_asc", max_results: 10 });
  const counts = Object.entries(r.data.platforms || {}).map(([n, s]) => `${n} ${s.count}${s.error ? "!" : ""}`).join(", ");
  ok(!r.isError && r.data.total_matches > 0 && r.data.items.every((i) => i.url && i.platform), `live: ${r.data.total_matches} fund på ${((Date.now() - t) / 1000).toFixed(1)}s (${counts})`);
  const prices = r.data.items.map((i) => i.price_dkk ?? i.price ?? 0);
  ok(prices.every((p, i) => i === 0 || prices[i - 1] <= p), "live: sorteret efter pris i DKK");
}

await client.close();

// Den lokale side starter stadig og bruger det fælles søgemodul.
const port = 43210 + Math.floor(Math.random() * 1000);
const web = spawn(process.execPath, [path.join(root, "server.js")], { env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
let platforms = null;
for (let i = 0; i < 50 && !platforms; i++) {
  await new Promise((res) => setTimeout(res, 200));
  try { platforms = await (await fetch(`http://127.0.0.1:${port}/api/platforms`)).json(); } catch { /* starter stadig */ }
}
const empty = platforms && (await fetch(`http://127.0.0.1:${port}/api/search`)).status;
web.kill();
ok(platforms?.length === 12, "lokal side: /api/platforms svarer");
ok(empty === 400, "lokal side: søgning uden søgeord giver 400");

console.log(failures ? `\n${failures} fejl` : "\nAlt OK");
process.exit(failures ? 1 : 0);
