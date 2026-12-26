// Saves the basics from Big Sky Resort's public conditions feed (the one behind its
// Current Conditions page) to bigsky.json for index.html: snow, lifts, trails and acres.
import { readFile, writeFile } from "node:fs/promises";
const OUT = new URL("../bigsky.json", import.meta.url);
const URL_ = "https://www.bigskyresort.com/api/reportpal?resortName=bigsky&useReportPal=true";
const UA = "koby-wq-ski-report/1.0 (personal ski page; +https://github.com/koby-wq/ski-report)";
const str = (x, n) => typeof x === "string" ? x.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, n) : "";
const num = (x, hi) => { const v = x == null || x === "" ? NaN : +x; return v >= 0 && v <= hi ? v : null; };
const inches = (x, hi) => num(x?.inches, hi);

export function parse(j) {
  const r = j?.currentConditions?.resortwide, s = [].concat(j?.currentConditions?.resortLocations?.location ?? [])[0];
  if (!r || !s) throw new Error("conditions not found");
  const lifts = [].concat(j.facilities?.areas?.area ?? []).flatMap(a => [].concat(a?.lifts?.lift ?? []))
    .map(l => ({ name: str(l?.name, 40), status: str(l?.status, 20).toLowerCase() })).filter(l => l.name && l.status);
  const out = { updated: str(j.updated, 30), liftsUpdated: str(j.liftsUpdated, 30), status: str(j.operations?.resortStatus, 20),
    snow: { h24: inches(s.snow24Hours, 80), h48: inches(s.snow48Hours, 120), h72: inches(s.snow72Hours, 160), d7: inches(s.snow7Days, 250) },
    acres: [num(r.areaOpen?.acres, 1e4), num(r.totalTrailArea?.acres, 1e4)], trails: [num(r.numTrailsOpen, 999), num(r.numTrailsTotal, 999)], groomed: num(r.numTrailsGroomed, 999),
    liftCount: [num(r.numLiftsOpen, 99), num(r.numLiftsTotal, 99)], lifts };
  out.runs = [].concat(j.facilities?.areas?.area ?? []).flatMap(a => [].concat(a?.trails?.trail ?? []))
    .map(q => ({ name: str(q?.name, 60), status: str(q?.status, 20).toLowerCase() })).filter(q => q.name && q.status);
  if (!out.updated || (!lifts.length && out.liftCount[0] == null)) throw new Error("feed looks empty");
  return out;
}

// Rare openings, for Paul Rarevere on the page. A run (or having every lift spin) only counts as
// newly open if we hadn't seen it open for two weeks. A run we've never seen open counts from the first check.
const WATCH = { snowfield: /^north summit snowfield/i, couloir: /^big couloir$/i, az: /\ba-?z chutes/i }, WAIT = 14 * 864e5;
export function rare(d, old, now = new Date()) {
  const o = {}, at = now.toISOString(), step = (k, open) => {
    const p = old?.[k];
    if (open == null) { if (p) o[k] = p; return; }
    if (!p) { o[k] = { open, seen: at, opened: null }; return; }
    o[k] = { open, seen: open ? at : p.seen, opened: open && now - new Date(p.seen) >= WAIT ? at : p.opened };
  };
  for (const [k, re] of Object.entries(WATCH)) { const q = d.runs.filter(x => re.test(x.name)); step(k, q.length ? q.some(x => x.status.startsWith("open")) : null); }
  step("lifts", d.lifts.length > 10 ? d.lifts.every(l => l.status.startsWith("open")) : null);
  return o;
}

if (process.argv[1]?.endsWith("update-bigsky.mjs")) {
  let old = null;
  try { old = JSON.parse(await readFile(OUT, "utf8")); } catch {}
  try {
    const r = await fetch(URL_, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(45000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const { runs, ...d } = parse(await r.json());
    await writeFile(OUT, JSON.stringify({ checked: new Date().toISOString(), ...d, rare: rare({ ...d, runs }, old?.rare) }) + "\n");
    console.log("Big Sky ok, updated", d.updated, "lifts", d.liftCount.join("/"), "snow", JSON.stringify(d.snow));
  } catch (e) { console.log(`::warning::Big Sky not updated, keeping the last good copy: ${e.message}`); if (!old) process.exitCode = 1; }
}
