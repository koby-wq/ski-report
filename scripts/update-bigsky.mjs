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
  if (!out.updated || (!lifts.length && out.liftCount[0] == null)) throw new Error("feed looks empty");
  return out;
}

if (process.argv[1]?.endsWith("update-bigsky.mjs")) {
  let old = null;
  try { old = JSON.parse(await readFile(OUT, "utf8")); } catch {}
  try {
    const r = await fetch(URL_, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(45000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d = parse(await r.json());
    await writeFile(OUT, JSON.stringify({ checked: new Date().toISOString(), ...d }) + "\n");
    console.log("Big Sky ok, updated", d.updated, "lifts", d.liftCount.join("/"), "snow", JSON.stringify(d.snow));
  } catch (e) { console.log(`::warning::Big Sky not updated, keeping the last good copy: ${e.message}`); if (!old) process.exitCode = 1; }
}
