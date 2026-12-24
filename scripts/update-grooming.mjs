// Reads the public Nordic Pulse grooming pages a few times a day and saves when each
// trail was last groomed to grooming.json, for the "What changed" box in index.html.
import { readFile, writeFile } from "node:fs/promises";
const OUT = new URL("../grooming.json", import.meta.url);
const UA = "koby-wq-ski-report/1.0 (personal ski page; +https://github.com/koby-wq/ski-report)";
const AREAS = [["Lindley", "BSF-Sunset-Hills"], ["Highland Glen / Painted Hills", "BSF-Highland-Glen"], ["Golf Course", "BSF-Bridger-Creek"],
  ["Sourdough", "BSF-Sourdough"], ["Hyalite", "BSF-Hyalite"], ["Crosscut", "Crosscut-Nordic-Ski"], ["Lone Mountain Ranch", "Lone-Mountain-Ranch"],
  ["West Yellowstone Rendezvous", "West-Yellowstone"], ["West Yellowstone Boundary", "Boundary-Trail"]];
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"], p2 = n => String(n).padStart(2, "0");

const strip = s => s.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ")
  .replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
// "Dec 22, 3:34 PM" (Mountain time, no year) to "2026-12-22T15:34"
export const when = (s, now = new Date()) => {
  const m = /([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?, (\d{1,2}):(\d{2}) ([AP])M/.exec(s || "");
  if (!m || !MON.includes(m[1])) return "";
  const mk = y => `${y}-${p2(MON.indexOf(m[1]) + 1)}-${p2(m[2])}T${p2(m[4] % 12 + (m[6] === "P" ? 12 : 0))}:${m[5]}`;
  const y = m[3] ? +m[3] : now.getUTCFullYear(), t = mk(y);
  return !m[3] && Date.parse(t + "Z") > now.getTime() + 2 * 864e5 ? mk(y - 1) : t;
};
export const trails = (html, now) => html.split(/<tr\b/).slice(1).map(r => strip("<tr" + r.split("</tr>")[0]))
  .map(t => /^(.+?) ([\d.]+) ?km\b(.*)$/.exec(t)).filter(Boolean).map(m => ({ name: m[1].slice(0, 80), at: when(m[3], now) }));

async function main() {
  let old = {};
  try { old = JSON.parse(await readFile(OUT, "utf8")); } catch {}
  const next = {};
  for (const [name, slug] of AREAS) {
    if (old[name]) next[name] = old[name];
    try {
      const r = await fetch("https://nordic-pulse.com/ski-areas/US/MT/" + slug, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const t = trails(await r.text());
      if (!t.length) throw new Error("no trails found");
      next[name] = { checked: new Date().toISOString(), trails: t };
      console.log(name, "ok,", t.length, "trails, latest", t.map(x => x.at).sort().pop() || "none");
    } catch (e) { console.log(`::warning::${name} not updated, keeping the last good copy: ${e.message}`); }
    await new Promise(r => setTimeout(r, 2000));
  }
  await writeFile(OUT, JSON.stringify(next) + "\n");
}
if (process.argv[1]?.endsWith("update-grooming.mjs")) await main();
