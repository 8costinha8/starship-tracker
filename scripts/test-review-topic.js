/* Review-sources topic rule (30 Nov 2026): replay of the 15:01 UK leak, where an FAA airport "Traffic Report" X post
   (2127413834294214756) was stored in data/review-sources.json. Offline: frozen fixture, no X/API call, temp store only.
   The trust check below is check-road.js isTrustedReviewSource's URL path (trustForUrl → official/trusted), which is the
   line that admitted the post. Expected: (a) the leak is rejected, (b) real Starship / Starbase sources are kept,
   (c) near-misses (Starbase traffic / road closure naming a vehicle or a pad event) are kept,
   (d) anchor rule: generic event words alone (static fire, cryo) don't admit other companies' articles; Starbase-local authors (RGVaerialphotos, Blobifie, TrackingTheSB) count with an event / site word;
   a pad name next to LC-n / Launch Complex (Rocket Lab) is not an anchor.
   node scripts/test-review-topic.js */
const fs = require("fs"), path = require("path"), os = require("os");
global.fetch = async () => { throw new Error("network blocked (test)"); };
const RS = require("./review-sources.js");
const CR = require("./check-road.js");
let pass = 0, fail = 0; const check = (ok, m) => { ok ? pass++ : fail++; console.log(`${ok ? "✅" : "❌"} ${m}`); };
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "review-topic-xf.json"), "utf8"));
const trusted = (s) => { const t = CR.trustForUrl(s.url); if (t && (t.tier === "official" || t.tier === "trusted")) return true; return ["official", "trusted", "1"].includes(String(s.tier || "").toLowerCase()); };
const meta = { nowIso: "2026-11-30T15:01:42.283Z", flight: 16 };
const incoming = RS.collectAlreadyRead(FX.xf, FX.items, meta, { isTrustedItem: trusted });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rs-topic-")), file = path.join(tmp, "review-sources.json");
const pack = RS.appendAndPrune(RS.load(file), incoming, { road: { flight: 16, hardware_flights: {} }, nowIso: meta.nowIso });
RS.save(file, pack.store);
const stored = new Set(JSON.parse(fs.readFileSync(file, "utf8")).sources.map((s) => RS.normalizeUrl(s.url)));
for (const e of [...FX.xf.posts, ...FX.items]) {
  const has = stored.has(RS.normalizeUrl(e.url));
  check(e._expect === "keep" ? has : !has, `${e._expect === "keep" ? "kept" : "rejected"}: @${(e.author && e.author.username) || e.src} — ${e._why} (${has ? "stored" : "not stored"})`);
}
check(typeof RS.onTopic === "function" && RS.onTopic({ text: "Ship 44 rolled out to Pad 1" }) && RS.onTopic({ text: "Fly-over of Starbase" }) && !RS.onTopic({ text: "two flyovers" }) && !RS.onTopic({ text: "Flying over Boston" }) && !RS.onTopic({ text: "Stage 2 static fire at Moses Lake" }) && RS.onTopic({ text: "SpaceX completed a static fire." }) && !RS.onTopic({ text: "Blue Origin cryo test. SpaceX has 11,200 Starlink satellites." }) && !RS.onTopic({ text: "Electron lifts off from Pad 2 at Launch Complex 1" }) && RS.onTopic({ text: "Pad 1 construction continues" }) && RS.onTopic({ handle_or_outlet: "Blobifie", text: "Road closed ahead of static fire test." }) && !RS.onTopic({ handle_or_outlet: "Blobifie", text: "Cant say much today" }) && !RS.onTopic({ handle_or_outlet: "SpaceflightNow", text: "Road closed ahead of static fire test." }) && !RS.onTopic({ text: "Low clouds may slow traffic at LAX" }), "review-sources.js exports the anchor rule (onTopic: anchor needed; event words, SpaceX or a local author alone are not enough; Pad N next to LC-n is not an anchor)");
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${fail ? "❌" : "✅"} ${pass} passed, ${fail} failed (offline — nothing fetched, sent or committed)`);
process.exit(fail ? 1 : 0);
