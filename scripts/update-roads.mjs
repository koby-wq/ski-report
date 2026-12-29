// Saves MDT's reported condition for the state highways in and around Bozeman to roads.json,
// for the "Is it dry?" checks in index.html. The feed is one MDT lists for public use at
// https://www.mdt.mt.gov/mdt/rss.aspx, but browsers on other sites can't read it directly.
import { writeFile } from "node:fs/promises";
const OUT = new URL("../roads.json", import.meta.url), URL_ = "https://mt.cdn.iteris-atis.com/kml/mdt_conditions.kml";
// [key, lat, lon, miles]: a highway counts if any point on it comes this close
const SPOTS = [["town", 45.679, -111.038, 1.5], ["canyon", 45.722, -110.975, 1.5]];
const mi = (a, b, c, d) => Math.hypot((a - c) * 69, (b - d) * 48.2);
const words = s => s.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/([0-9])([A-Z])/g, "$1 $2").replace(/\s+/g, " ").trim().slice(0, 90);
export const parse = kml => kml.split(/<Placemark\b/).slice(1).map(p => {
  const un = v => v.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&(?:quot|ldquo|rdquo);/g, '"').replace(/&#39;/g, "'");
  const t = un(un(p));
  // the feed's quote marks are curly and change around, so skip whatever sits between the name and the value
  const val = k => (new RegExp(`name=[^a-zA-Z]{1,12}${k}[^a-zA-Z<]{0,12}>\\s*<value>([^<]*)<`).exec(t) || [])[1] || "";
  const pts = [...t.matchAll(/<LineString[^>]*>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g)].flatMap(m => m[1].trim().split(/\s+/)).map(c => c.split(",").map(Number));
  return { where: words(val("location")), cond: words(val("condition")).toLowerCase(), at: SPOTS.filter(([, la, lo, r]) => pts.some(([x, y]) => mi(y, x, la, lo) <= r)).map(s => s[0]) };
}).filter(r => r.at.length && r.cond);
if (process.argv[1]?.endsWith("update-roads.mjs")) {
  const r = await fetch(URL_, { headers: { "user-agent": "koby-wq-ski-report/1.0 (personal ski page; +https://github.com/koby-wq/ski-report)" }, signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const kml = await r.text(), roads = parse(kml);
  if (!roads.length) { const i = kml.indexOf("<Placemark"); console.log(kml.length, JSON.stringify(kml.slice(i, i + 1500))); throw new Error("no Bozeman roads in the feed"); }
  console.log(roads);
  await writeFile(OUT, JSON.stringify({ checked: new Date().toISOString(), modified: r.headers.get("last-modified") || "", roads }) + "\n");
}
