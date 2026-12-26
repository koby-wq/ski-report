// Reads Bridger Bowl's public snow report page and saves today's message, any posted
// alerts (delayed openings, closures) and lift status to bridger.json for index.html.
import { readFile, writeFile } from "node:fs/promises";
const OUT = new URL("../bridger.json", import.meta.url);
const UA = "koby-wq-ski-report/1.0 (personal ski page; +https://github.com/koby-wq/ski-report)";
const isObj = x => x && typeof x === "object" && !Array.isArray(x);
const str = (x, n) => typeof x === "string" ? x.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, n) : "";

/* ---- everything on the page's data list, with the wrappers taken off ---- */
export function unpack(html, key) {
  const m = /<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error("page data not found");
  const A = JSON.parse(m[1]);
  const at = (i, d = 0) => { let x = A[i], n = 0; while (Array.isArray(x) && x.length === 2 && typeof x[0] === "string" && n++ < 5) x = A[x[1]];
    if (d > 7) return null; return Array.isArray(x) ? x.map(j => at(j, d + 1)) : isObj(x) ? Object.fromEntries(Object.entries(x).map(([k, j]) => [k, at(j, d + 1)])) : x; };
  const root = A.find(x => isObj(x) && key in x);
  if (!root) throw new Error(key + " not found");
  return at(root[key]);
}
const num = (x, lo, hi) => typeof x === "number" && x >= lo && x <= hi ? x : null;
/* one weather reading: [temp, wind, gust, direction, humidity, new snow, depth, water]. Broken sensors report things like -32 mph, so those become null */
export const reading = q => [num(q.temperature, -60, 110), num(q.wind, 0, 200), num(q.gusts, 0, 200), num(q.wind, 0, 200) == null ? null : num(q.wind_direction, 0, 360), num(q.humidity, 0, 100), num(q.new_snow, 0, 80), num(q.total_snow, 0, 400), num(q.water_content, 0, 40)];
export function stations(html) {
  return unpack(html, "weather-live-stations").filter(s => isObj(s) && s.latest?.length).map(s => ({ id: str(s.name, 20), name: str(s.display_name, 30), now: reading(s.latest[0]) }));
}
export function groomed(html) {
  const g = unpack(html, "weather-grooming-report").grooming_report, o = { date: str(g.friendly_date, 40), message: str(g.message, 400), AM: [], PM: [], no: [] };
  for (const q of g.trails || []) { const s = str(q.status, 20).toUpperCase(), n = str(q.name, 40); if (n) o[s === "AM" || s === "PM" ? s : "no"].push(n); }
  for (const k of ["AM", "PM", "no"]) o[k].sort();
  return o;
}
/* five-minute readings to one row an hour: average temp and wind, top gust, latest snow */
export function hourly(list) {
  const H = {};
  for (const q of list) (H[q.date.slice(0, 13)] ??= []).push(reading(q));
  const avg = a => a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null;
  return Object.keys(H).sort().reverse().slice(0, 24).map(h => {
    const R = H[h], col = i => R.map(x => x[i]).filter(x => x != null); let u = 0, v = 0;
    for (const x of R) if (x[1] != null && x[3] != null) { u += x[1] * Math.sin(x[3] * Math.PI / 180); v += x[1] * Math.cos(x[3] * Math.PI / 180); }
    return [h, avg(col(0)), avg(col(1)), col(2).length ? Math.max(...col(2)) : null, u || v ? Math.round((Math.atan2(u, v) * 180 / Math.PI + 360) % 360) : null, avg(col(4)), col(5)[0] ?? null, col(6)[0] ?? null, col(7)[0] ?? null];
  });
}
const CAMS = ["ridge_south", "ridge_east", "ridge_west", "bridger_lift", "alpine_cabin", "apron", "dpc", "quad", "parking_lot", "RidgeParkingLot"];
const get = async (u, o = {}) => { const r = await fetch(u, { ...o, headers: { "user-agent": UA, ...(o.headers || {}) }, signal: AbortSignal.timeout(45000) }); if (!r.ok) throw new Error("HTTP " + r.status); return r; };
const stamp = d => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Denver", dateStyle: "short", timeStyle: "medium" }).format(d);
const QUERY = `query WeatherReadings($station: String!, $dateRange: DateRange, $first: Int) { weather_readings(station: $station, date_range: $dateRange, first: $first) { data { date temperature wind wind_direction gusts humidity new_snow total_snow water_content } } }`;
/* each extra is on its own: if one breaks, the others still update and the old copy stays with its own time on it */
async function extras(old) {
  const x = { ...(old || {}) }, step = async (name, f) => { try { x[name] = { at: new Date().toISOString(), ...(await f()) }; console.log("  ok", name); } catch (e) { console.log(`::warning::Bridger ${name} kept from last time: ${e.message}`); } };
  await step("live", async () => { const list = stations(await (await get("https://bridgerbowl.com/weather/live")).text()); if (!list.length) throw new Error("no stations"); return { list }; });
  await step("groom", async () => { const g = groomed(await (await get("https://bridgerbowl.com/weather/grooming-report")).text()); if (!g.AM.length && !g.PM.length && !g.no.length) throw new Error("no runs listed"); return g; });
  await step("hours", async () => {
    const by = {}, now = Date.now();
    for (const s of x.live?.list || []) try {
      const j = await (await get("https://bridgerbowl.com/api/bridgerbowl-graphql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: QUERY, variables: { station: s.id, first: 500, dateRange: { from: stamp(new Date(now - 864e5)), to: stamp(new Date(now)) } } }) })).json();
      const h = hourly(j.data.weather_readings.data); if (h.length) by[s.id] = h;
    } catch (e) { console.log("  no history for", s.id, e.message); }
    if (!Object.keys(by).length) throw new Error("no hourly history"); return { by };
  });
  await step("cams", async () => { const by = {}; await Promise.all(CAMS.map(async c => { try { const r = await get(`https://webcam-images.s3-us-west-1.amazonaws.com/${c}.jpg`, { method: "HEAD" }), m = r.headers.get("last-modified"); if (m) by[c] = new Date(m).toISOString(); } catch {} })); if (!Object.keys(by).length) throw new Error("no cams"); return { by }; });
  return x;
}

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
    // Schlasman's first opening of the season: open after at least 60 days without seeing it open
    let schl = old?.schl ?? null;
    if (sch && day === today) { const at = new Date().toISOString(), open = sch.status.startsWith("open"), gap = schl ? Date.now() - new Date(schl.seen) : 0;
      schl = { open, seen: open || !schl ? at : schl.seen, opened: open && gap >= 60 * 864e5 ? at : schl?.opened ?? null }; }
    // keep anything Bridger writes about the Ridge itself, by day
    const ridge = { ...(old?.ridge || {}) }, live = d.alerts.filter(a => !a.ends || new Date(a.ends) > new Date());
    const said = [d.message, ...live.map(a => a.text)].flatMap(x => x.split(/(?<=[.!?])\s+/)).filter(x => /\bridge\b/i.test(x)).join(" ").slice(0, 300);
    if (said && day === today) ridge[day] = said;
    for (const k of Object.keys(ridge).sort().slice(0, -30)) delete ridge[k];
    await writeFile(OUT, JSON.stringify({ checked: new Date().toISOString(), ...d, days, ridge, schl, more: await extras(old?.more) }) + "\n");
    console.log("Bridger ok, posted", d.posted, "alerts", d.alerts.length, "lifts", d.lifts.map(l => l.name + " " + l.status).join(", "));
  } catch (e) { console.log(`::warning::Bridger not updated, keeping the last good copy: ${e.message}`); if (!old) process.exitCode = 1; }
}
if (process.argv[1]?.endsWith("update-bridger.mjs")) await main();
