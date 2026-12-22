// Reads the public Crosscut and BSF event calendars once a day and saves the
// dates (plus Crosscut's announcement bar) to events.json for index.html.
import { readFile, writeFile } from "node:fs/promises";
const OUT = new URL("../events.json", import.meta.url);
const UA = "koby-wq-ski-report/1.0 (personal ski page; +https://github.com/koby-wq/ski-report)";
const CC = "https://www.crosscutmt.org/events-calendar";
const BS = "https://www.bridgerskifoundation.org/events/main";
const MON = ["january","february","march","april","may","june","july","august","september","october","november","december"];
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

export const text = s => String(s ?? "").replace(/<[^>]+>/g, " ")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m)
  .replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\s+/g, " ").trim();
const iso = (s, year) => {
  const m = /([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?/.exec(s || "");
  const i = m ? MON.indexOf(m[1].toLowerCase()) : -1;
  const y = m && (m[3] || year);
  return i < 0 || !y ? "" : `${y}-${String(i + 1).padStart(2, "0")}-${m[2].padStart(2, "0")}`;
};
const clock = s => text(s).replace(/:00/g, "").replace(/\s*([AP])M/gi, (_, a) => a.toLowerCase() + "m").replace(/\s*[–-]\s*/g, " to ");
const link = (href, base) => { try { const u = new URL(href, base); return u.protocol === "https:" && !u.pathname.endsWith("/undefined") ? u.href : base; } catch { return base; } };

export function crosscut(html) {
  const events = html.split(/<div[^>]*class="[^"]*\bsummary-item[\s"]/).slice(1).map(b => {
    const d = text(/summary-metadata-item--date"[^>]*>([\s\S]*?)<\/time>/.exec(b)?.[1]).split("–");
    const a = /<a\b([^>]*summary-title-link[^>]*)>([\s\S]*?)<\/a>/.exec(b);
    const start = iso(d[0]);
    let end = d[1] ? iso(d[1], start.slice(0, 4)) : "";
    if (end <= start) end = "";
    let time = clock(/event-time-12hr"[^>]*>([\s\S]*?)<\/span>/.exec(b)?.[1]);
    if (/^12am/.test(time)) time = "";
    return { start, end, title: text(a?.[2]).slice(0, 90), time, url: link(/href="([^"]+)"/.exec(a?.[1] || "")?.[1], CC) };
  }).filter(e => e.start && e.title);
  if (!events.length) throw new Error("no Crosscut events found");
  let notice = "";
  if (/"showAnnouncementBar":true/.test(html)) {
    const m = /"announcementBarSettings":\{[^{}]*?"text":("(?:[^"\\]|\\.)*")/.exec(html);
    if (m) notice = text(JSON.parse(m[1])).slice(0, 240);
  }
  return { events, notice };
}

export function bsf(html) {
  const events = html.split(/<div[^>]*class="[^"]*\bw-dyn-item\b[^"]*"/).slice(1).map(b => {
    const ds = [...b.matchAll(/<h5[^>]*h5-event-date[^>]*>([\s\S]*?)<\/h5>/g)].map(m => text(m[1]));
    const start = iso(ds[0]);
    let end = iso(ds[1], start.slice(0, 4));
    if (end <= start) end = "";
    const title = text(/<h4[^>]*h4-events[^>]*>([\s\S]*?)<\/h4>/.exec(b)?.[1]);
    const place = text(/<p[^>]*\blocation\b[^>]*>([\s\S]*?)<\/p>/.exec(b)?.[1]);
    const info = [...b.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].find(m => /class="link"/.test(m[1]) && !/w-condition-invisible/.test(m[1]) && /info/i.test(text(m[2])));
    return { start, end, title: (title + (place && place.length < 45 && !title.includes(place) ? ", " + place : "")).slice(0, 110),
      time: clock(/\d{1,2}:\d{2}\s*[AP]M/i.exec(ds[0] || "")?.[0]), url: link(/href="([^"]+)"/.exec(info?.[1] || "")?.[1], BS), online: /online/i.test(title + place) };
  }).filter(e => e.start && e.title && !e.online).map(({ online, ...e }) => e);
  if (!events.length) throw new Error("no BSF events found");
  return { events };
}

async function main() {
  let old = {};
  try { old = JSON.parse(await readFile(OUT, "utf8")); } catch {}
  const next = { ...old };
  for (const [key, url, parse] of [["crosscut", CC, crosscut], ["bsf", BS, bsf]]) {
    try {
      const r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      next[key] = { checked: new Date().toISOString(), ...parse(await r.text()) };
      console.log(key, "ok,", next[key].events.length, "events", next[key].notice ? "| notice: " + next[key].notice : "");
    } catch (e) { console.log(`::warning::${key} not updated, keeping the last good copy: ${e.message}`); }
  }
  await writeFile(OUT, JSON.stringify(next, null, 1) + "\n");
}
if (process.argv[1] && import.meta.url.endsWith("/scripts/update-events.mjs") && process.argv[1].endsWith("update-events.mjs")) await main();
