// Reads Bridger Bowl's public snow report page and saves today's message, any posted
// alerts (delayed openings, closures) and lift status to bridger.json for index.html.
import { readFile, writeFile } from "node:fs/promises";
const OUT = new URL("../bridger.json", import.meta.url);
const UA = "koby-wq-ski-report/1.0 (personal ski page; +https://github.com/koby-wq/ski-report)";
const isObj = x => x && typeof x === "object" && !Array.isArray(x);
const str = (x, n) => typeof x === "string" ? x.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, n) : "";

export function parse(html) {
  const m = /<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("page data not found");
  const A = JSON.parse(m[1]);
  // every value in the page data is an index into one big list; some are wrapped as ["Reactive", index]
  const at = i => { let x = A[i], n = 0; while (Array.isArray(x) && x.length === 2 && typeof x[0] === "string" && n++ < 5) x = A[x[1]]; return x; };
  const all = i => { const x = at(i); return Array.isArray(x) ? x : []; };
  const rep = A.filter(x => isObj(x) && "message" in x && "conditions_primary" in x)
    .sort((a, b) => String(at(b.date)).localeCompare(String(at(a.date))))[0];
  if (!rep) throw new Error("snow report not found");
  const lifts = new Map();
  for (const x of A) if (isObj(x) && "display_name" in x && "status" in x) {
    const n = str(at(x.display_name), 40), s = str(at(x.status), 20).toLowerCase();
    if (n && s && !lifts.has(n)) lifts.set(n, s);
  }
  const alerts = new Map(), set = A.find(x => isObj(x) && "globalAlerts" in x);
  if (set) for (const k of ["globalAlerts", "homeWeatherAlerts"]) for (const i of all(set[k])) {
    const a = at(i);
    if (!isObj(a) || ("enabled" in a && at(a.enabled) !== true)) continue;
    const text = all(a.messageBlocks).map(b => all(at(b)?.children).map(c => at(at(c)?.text) ?? "").join("")).map(s => str(s, 400)).filter(Boolean).join(" ").slice(0, 600);
    const title = str(at(a.subject), 120) || str(at(a.internalName), 80);
    if (title || text) alerts.set(title + text, { title, text, starts: str(at(a.startsAt), 40), ends: str(at(a.endsAt), 40) });
  }
  return { posted: str(at(rep.date), 30), message: str(at(rep.message), 700), surface: [at(rep.conditions_primary), at(rep.conditions_secondary)].map(s => str(s, 40)).filter(Boolean),
    week: all(rep.weekly_snow).map(i => at(i)).filter(isObj).map(x => ({ date: str(at(x.date), 10), snow: at(x.snow) })).filter(x => x.date && typeof x.snow === "number"),
    alerts: [...alerts.values()], lifts: [...lifts].map(([name, status]) => ({ name, status })) };
}

async function main() {
  let old = null;
  try { old = JSON.parse(await readFile(OUT, "utf8")); } catch {}
  try {
    const r = await fetch("https://bridgerbowl.com/weather", { headers: { "user-agent": UA }, signal: AbortSignal.timeout(45000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d = parse(await r.text());
    // remember whether Schlasman's (Ridge terrain) was open at any check each day, for the last 30 days
    const days = { ...(old?.days || {}) }, day = d.posted.slice(0, 10), sch = d.lifts.find(l => /schlasman/i.test(l.name));
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(new Date());
    if (sch && day === today && days[day] !== "open") days[day] = sch.status;
    for (const k of Object.keys(days).sort().slice(0, -30)) delete days[k];
    // keep anything Bridger writes about the Ridge itself, by day
    const ridge = { ...(old?.ridge || {}) }, live = d.alerts.filter(a => !a.ends || new Date(a.ends) > new Date());
    const said = [d.message, ...live.map(a => a.text)].flatMap(x => x.split(/(?<=[.!?])\s+/)).filter(x => /\bridge\b/i.test(x)).join(" ").slice(0, 300);
    if (said && day === today) ridge[day] = said;
    for (const k of Object.keys(ridge).sort().slice(0, -30)) delete ridge[k];
    await writeFile(OUT, JSON.stringify({ checked: new Date().toISOString(), ...d, days, ridge }) + "\n");
    console.log("Bridger ok, posted", d.posted, "alerts", d.alerts.length, "lifts", d.lifts.map(l => l.name + " " + l.status).join(", "));
  } catch (e) { console.log(`::warning::Bridger not updated, keeping the last good copy: ${e.message}`); if (!old) process.exitCode = 1; }
}
if (process.argv[1]?.endsWith("update-bridger.mjs")) await main();
